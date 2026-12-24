import { L, same, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type LabConfig, type LabDefinition, type StatePanel, type Trace, type TraceLink, type TraceNode } from '@techverse/lab-engine';
import { decimal, digits, join, say } from '../../text';
import { terminal } from '../kafka-junction/kafka';
import { percentText } from './services';

/**
 * Three services stand between a user and the inventory database:
 * `edge-gateway` → `orders-api` → `stock-svc` → `inventory-db`. Each user
 * request costs one query. The replay lasts 120 s:
 *
 * - 0–30 s: normal, 200 requests a second against a database that can do 500;
 * - 30–35 s: the primary fails over; every connection attempt is refused;
 * - 35–60 s: the new primary has a cold buffer cache and manages 250 queries a
 *   second, and 5 % of queries hit a reset connection (`57P01`) as PgBouncer
 *   reconnects;
 * - 60–120 s: full capacity again.
 *
 * The learner chooses which layers retry, how many attempts each makes, a
 * retry budget and deadline propagation.
 *
 * The model is a fluid one, stepped one second at a time. Callers decide how
 * often to retry from the failure rate they saw the second before. Queries
 * wait in `stock-svc`'s connection pool in arrival order; a query counts as a
 * success only if it is served in the second it arrived (the per-try timeout
 * is 1 s), but without deadline propagation the pool keeps a waiting query
 * until HikariCP's `connectionTimeout` (30 s) and the database then runs it
 * for a caller that has gone. Simplified: retries happen within the second;
 * backoff and jitter are not modelled (they spread retries in time but do not
 * reduce how many there are).
 */

export type RetryAt = 'every-layer' | 'edge' | 'leaf' | 'none';

export interface RetrySettings {
  retryAt: RetryAt;
  attempts: number;
  budget: boolean;
  deadline: boolean;
}

export const USERS = 200;
const CAPACITY = 500;
const COLD_CAPACITY = 250;
const OUTAGE_FROM = 30;
const COLD_FROM = 35;
const WARM_FROM = 60;
const END = 120;
const TRANSIENT = 0.05;
const BUDGET = 0.2;
const POOL_TIMEOUT_S = 30;
export const PEAK_LIMIT = 2 * USERS;
const TRANSIENT_WINDOW: [number, number] = [COLD_FROM, WARM_FROM];
const RECOVERY_WINDOW: [number, number] = [70, END];

type Layer = 'gateway' | 'orders' | 'stock';

const RETRYING: Record<RetryAt, Layer[]> = {
  'every-layer': ['gateway', 'orders', 'stock'],
  edge: ['gateway'],
  leaf: ['stock'],
  none: [],
};

export interface Second {
  t: number;
  capacity: number;
  /** Calls per second on each link, from the edge down. */
  rates: [number, number, number];
  /** Queries waiting for a pool connection at the end of the second. */
  backlog: number;
  /** Queries the database ran for callers that had already timed out. */
  wasted: number;
  /** Queries dropped after 30 s in the pool queue. */
  expired: number;
  /** Probability that one database attempt fails. */
  failure: number;
  /** Share of user requests that succeed. */
  success: number;
}

export interface RetryRun {
  settings: RetrySettings;
  seconds: Second[];
  peak: number;
  peakAt: number;
  transientSuccess: number;
  recoveryMin: number;
  recoveredAt: number | undefined;
  wasted: number;
  expired: number;
}

/** Attempts per call and the call's failure probability, for a layer whose callee fails with `q`. */
function layer(q: number, attempts: number, budget: boolean): { m: number; f: number } {
  let retries = 0;
  for (let k = 1; k < attempts; k += 1) retries += q ** k;
  if (budget) retries = Math.min(retries, BUDGET);
  // Each retry is a fresh attempt that succeeds with probability 1 − q.
  return { m: 1 + retries, f: Math.max(0, q - retries * (1 - q)) };
}

function cascade(q: number, settings: RetrySettings) {
  const retrying = RETRYING[settings.retryAt];
  const attempts = (name: Layer) => (retrying.includes(name) ? settings.attempts : 1);
  const stock = layer(q, attempts('stock'), settings.budget);
  const orders = layer(stock.f, attempts('orders'), settings.budget);
  const gateway = layer(orders.f, attempts('gateway'), settings.budget);
  const toOrders = USERS * gateway.m;
  const toStock = toOrders * orders.m;
  return { rates: [toOrders, toStock, toStock * stock.m] as [number, number, number], userFailure: gateway.f };
}

const capacityAt = (t: number) => (t < OUTAGE_FROM ? CAPACITY : t < COLD_FROM ? 0 : t < WARM_FROM ? COLD_CAPACITY : CAPACITY);
const transientAt = (t: number) => (t >= COLD_FROM && t < WARM_FROM ? TRANSIENT : 0);

const memo = new Map<string, RetryRun>();

export function runRetries(settings: RetrySettings): RetryRun {
  const key = `${settings.retryAt}/${settings.attempts}/${settings.budget}/${settings.deadline}`;
  const cached = memo.get(key);
  if (cached) return cached;

  const seconds: Second[] = [];
  let queue: { at: number; n: number }[] = [];
  let previous = 0;
  for (let t = 0; t < END; t += 1) {
    const capacity = capacityAt(t);
    const { rates } = cascade(previous, settings);
    const arrivals = rates[2];
    let wasted = 0;
    let expired: number;
    let failure: number;
    if (capacity === 0) {
      // Connection refused: everything fails at once and the pool queue is flushed.
      expired = queue.reduce((sum, cohort) => sum + cohort.n, 0);
      queue = [];
      failure = 1;
    } else {
      const keepFrom = settings.deadline ? t : t - POOL_TIMEOUT_S + 1;
      expired = queue.filter((cohort) => cohort.at < keepFrom).reduce((sum, cohort) => sum + cohort.n, 0);
      queue = queue.filter((cohort) => cohort.at >= keepFrom);
      queue.push({ at: t, n: arrivals });
      let free = capacity;
      let fresh = 0;
      for (const cohort of queue) {
        const served = Math.min(free, cohort.n);
        cohort.n -= served;
        free -= served;
        if (cohort.at === t) fresh += served;
        else wasted += served;
        if (free <= 0) break;
      }
      queue = queue.filter((cohort) => cohort.n > 1e-9);
      failure = 1 - (arrivals > 0 ? fresh / arrivals : 1) * (1 - transientAt(t));
    }
    if (settings.deadline) {
      // Whatever is still waiting has outlived its caller's deadline: cancelled, not run.
      expired += queue.reduce((sum, cohort) => sum + cohort.n, 0);
      queue = [];
    }
    const { userFailure } = cascade(failure, settings);
    seconds.push({
      t,
      capacity,
      rates,
      backlog: queue.reduce((sum, cohort) => sum + cohort.n, 0),
      wasted,
      expired,
      failure,
      success: 1 - userFailure,
    });
    previous = failure;
  }

  const within = ([from, to]: [number, number]) => seconds.filter((second) => second.t >= from && second.t < to);
  const peakSecond = seconds.reduce((best, second) => (second.rates[2] > best.rates[2] ? second : best), seconds[0] as Second);
  const transient = within(TRANSIENT_WINDOW);
  const recovery = within(RECOVERY_WINDOW);
  let recoveredAt: number | undefined;
  for (let i = seconds.length - 1; i >= 0; i -= 1) {
    const second = seconds[i] as Second;
    if (second.t < WARM_FROM || second.success < 0.99) break;
    recoveredAt = second.t;
  }
  const run: RetryRun = {
    settings,
    seconds,
    peak: Math.round(peakSecond.rates[2]),
    peakAt: peakSecond.t,
    transientSuccess: transient.reduce((sum, second) => sum + second.success, 0) / transient.length,
    recoveryMin: Math.min(...recovery.map((second) => second.success)),
    recoveredAt,
    wasted: Math.round(seconds.reduce((sum, second) => sum + second.wasted, 0)),
    expired: Math.round(seconds.reduce((sum, second) => sum + second.expired, 0)),
  };
  memo.set(key, run);
  return run;
}

// --- Trace ---------------------------------------------------------------------------------

const NODES: TraceNode[] = [
  { id: 'users', kind: 'user', label: L('Users', 'Người dùng'), caption: `${USERS} req/s`, position: { x: 0, y: 120 } },
  { id: 'gateway', kind: 'loadbalancer', label: same('edge-gateway'), caption: L('retries orders-api', 'retry orders-api'), position: { x: 180, y: 120 } },
  { id: 'orders', kind: 'service', label: same('orders-api'), caption: L('retries stock-svc', 'retry stock-svc'), position: { x: 360, y: 120 } },
  { id: 'stock', kind: 'service', label: same('stock-svc'), caption: L('HikariCP pool · retries the query', 'pool HikariCP · retry truy vấn'), position: { x: 540, y: 120 } },
  { id: 'db', kind: 'database', label: same('inventory-db'), caption: `PostgreSQL · ${CAPACITY} q/s`, position: { x: 720, y: 120 } },
];
const LINKS: TraceLink[] = [
  { id: 'users-gateway', a: 'users', b: 'gateway', label: 'HTTPS', logical: true },
  { id: 'gateway-orders', a: 'gateway', b: 'orders', label: 'HTTP', logical: true },
  { id: 'orders-stock', a: 'orders', b: 'stock', label: 'gRPC', logical: true },
  { id: 'stock-db', a: 'stock', b: 'db', label: 'SQL', logical: true },
];

const pct = (value: number) => `${(Math.round(value * 1000) / 10).toFixed(1)}%`;
const rate = (value: number) => `${Math.round(value)}/s`;

function ratesPanel(second: Second): StatePanel {
  return {
    id: 'rates',
    title: say('At {t} s', 'Tại giây {t}', { t: second.t }),
    rows: [
      { label: L('users → edge-gateway', 'người dùng → edge-gateway'), value: rate(USERS) },
      { label: 'edge-gateway → orders-api', value: rate(second.rates[0]), changed: second.rates[0] > USERS * 1.01 },
      { label: 'orders-api → stock-svc', value: rate(second.rates[1]), changed: second.rates[1] > USERS * 1.01 },
      { label: 'stock-svc → inventory-db', value: rate(second.rates[2]), changed: second.rates[2] > USERS * 1.01 },
      { label: L('inventory-db capacity', 'công suất của inventory-db'), value: second.capacity === 0 ? L('down (failover)', 'ngừng (đang failover)') : rate(second.capacity), changed: second.capacity < CAPACITY },
      { label: L('waiting for a pool connection', 'đang chờ connection trong pool'), value: String(Math.round(second.backlog)), changed: second.backlog > 0 },
      { label: L('queries run for callers that gave up', 'truy vấn chạy cho bên gọi đã bỏ cuộc'), value: rate(second.wasted), changed: second.wasted > 0 },
      { label: L('user requests that succeed', 'request của người dùng thành công'),value: pct(second.success), changed: second.success < 0.99 },
    ],
  };
}

function historyPanel(run: RetryRun): StatePanel {
  return {
    id: 'history',
    title: L('Every 5 seconds', 'Mỗi 5 giây'),
    columns: ['t', 'db q/s', L('capacity', 'công suất'), L('pool queue', 'hàng đợi pool'), L('users OK', 'người dùng OK')],
    rows: run.seconds.filter((second) => second.t % 5 === 0 || second.t === COLD_FROM - 1).map((second) => [`${second.t}s`, String(Math.round(second.rates[2])), second.capacity === 0 ? L('down', 'ngừng') : String(second.capacity), String(Math.round(second.backlog)), pct(second.success)]),
  };
}

function poolLog(run: RetryRun): string[] {
  if (run.expired === 0) return [];
  const count = String(run.expired).padStart(7);
  if (run.settings.deadline) {
    return [`${count} WARN  c.s.stock.StockRepository - query skipped: caller deadline expired while waiting for a connection (io.grpc.Context)`];
  }
  return [`${count} ERROR c.s.stock.StockRepository - java.sql.SQLTransientConnectionException: stock-pool - Connection is not available, request timed out after 30000ms.`];
}

const SAMPLES = [0, 15, 29, 30, 32, 34, 35, 36, 37, 38, 40, 45, 50, 55, 59, 60, 61, 62, 64, 66, 70, 80, 90, 100, 110, 119];

const EVENTS: Record<number, { node: string; title: LocalizedText; detail: LocalizedText }> = {
  [OUTAGE_FROM]: {
    node: 'db',
    title: L('Primary fails over: connections refused', 'Primary failover: kết nối bị từ chối'),
    detail: L('For 5 s there is no primary. Every query fails at once with `connection refused`, which is cheap for the database and very visible to every retry loop above it.', 'Trong 5 giây không có primary. Mọi truy vấn thất bại ngay với `connection refused`, việc này rẻ với cơ sở dữ liệu nhưng lại rất lộ liễu với mọi vòng retry phía trên.'),
  },
  [COLD_FROM]: {
    node: 'db',
    title: L('New primary up, cold cache', 'Primary mới đã lên, cache còn nguội'),
    detail: L('The promoted replica serves 250 queries a second until its buffer cache warms, and 5 % of queries hit a connection PgBouncer is still resetting: `FATAL: terminating connection due to administrator command` (`57P01`). Those are exactly the failures a retry should absorb.', 'Replica vừa được nâng cấp chỉ phục vụ 250 truy vấn mỗi giây cho tới khi buffer cache ấm lên, và 5 % truy vấn đụng phải kết nối mà PgBouncer vẫn đang reset: `FATAL: terminating connection due to administrator command` (`57P01`). Đó đúng là loại lỗi mà retry nên hấp thụ.'),
  },
  [WARM_FROM]: {
    node: 'db',
    title: L('Cache warm: 500 queries a second again', 'Cache đã ấm: lại 500 truy vấn mỗi giây'),
    detail: L('The trigger is over. From here on, any failure is the system’s own doing.', 'Tác nhân gây lỗi đã qua. Từ đây trở đi, mọi lỗi đều do chính hệ thống gây ra.'),
  },
};

export function retryVerdict(run: RetryRun) {
  const transient = run.transientSuccess >= 0.99;
  const recovers = run.recoveryMin >= 0.99;
  const peak = run.peak <= PEAK_LIMIT;
  return { ok: transient && recovers && peak, transient, recovers, peak, code: !recovers ? 'metastable' : !peak ? 'amplified' : !transient ? 'transient-errors' : 'resilient' };
}

export function retryTrace(run: RetryRun, id: string): Trace {
  const t = traceBuilder({ id, title: L('A failover under three layers of retries', 'Một lần failover dưới ba tầng retry'), nodes: NODES, links: LINKS, lanes: ['users', 'gateway', 'orders', 'stock', 'db'] });
  const { retryAt, attempts, budget, deadline } = run.settings;
  const wait = (s: number) => Math.max(0, s * 1000 - t.now);
  const retrying = RETRYING[retryAt];
  const worst = retrying.length === 0 ? 1 : attempts ** retrying.length;

  t.phase(L('Setup', 'Thiết lập'));
  t.local('gateway', {
    title: same(`retries: ${retryAt} · attempts=${attempts} · budget=${budget ? '20%' : 'off'} · deadline=${deadline ? 'propagated' : 'off'}`),
    detail: join(
      retrying.length === 0
        ? L('No layer retries: every failed query reaches the user as an error.', 'Không tầng nào retry: mọi truy vấn lỗi đều tới tay người dùng dưới dạng lỗi.')
        : say('Retrying layers: {layers}. When the database fails every attempt, each user request becomes up to {worst} queries.', 'Các tầng có retry: {layers}. Khi cơ sở dữ liệu làm hỏng mọi lần thử, mỗi request của người dùng biến thành tối đa {worst} truy vấn.', { layers: retrying.join(', '), worst }),
      budget ? L('Each retrying layer keeps a retry budget: retries may add at most 20 % to the calls it makes, however many fail.', 'Mỗi tầng có retry giữ một retry budget: số lần retry chỉ được cộng thêm tối đa 20 % vào số lời gọi nó thực hiện, dù có bao nhiêu lời gọi thất bại.') : undefined,
      deadline ? L('Deadlines are propagated: `stock-svc` stops waiting for a pool connection, and cancels the query, as soon as its caller has given up.', 'Deadline được truyền xuống: `stock-svc` thôi chờ connection trong pool, và huỷ truy vấn, ngay khi bên gọi đã bỏ cuộc.') : L('Deadlines are not propagated: `stock-svc` waits up to HikariCP’s `connectionTimeout` of 30 s for a connection, long after its caller timed out at 1 s.', 'Deadline không được truyền xuống: `stock-svc` chờ connection tới tận `connectionTimeout` 30 giây của HikariCP, rất lâu sau khi bên gọi đã timeout ở giây thứ 1.'),
    ),
    state: [ratesPanel(run.seconds[0] as Second)],
  });

  let lastPhase = -1;
  for (const s of SAMPLES) {
    const second = run.seconds[s] as Second;
    const section = s < OUTAGE_FROM ? 0 : s < COLD_FROM ? 1 : s < WARM_FROM ? 2 : 3;
    if (section !== lastPhase) {
      t.phase([L('0–30 s · normal', '0–30 giây · bình thường'), L('30–35 s · failover', '30–35 giây · failover'), L('35–60 s · cold primary', '35–60 giây · primary còn nguội'), L('60–120 s · full capacity', '60–120 giây · đủ công suất')][section]);
      lastPhase = section;
    }
    const event = EVENTS[s];
    if (event) t.local(event.node, { wait: wait(s), status: s === OUTAGE_FROM ? 'error' : 'info', title: event.title, detail: event.detail });
    const amplification = second.rates[2] / USERS;
    const status = second.success >= 0.99 ? 'success' : second.success >= 0.5 ? 'delivered' : 'error';
    t.hop('stock', 'db', {
      wait: wait(s),
      duration: 20,
      status,
      title: say('{t} s · {q} queries/s · {ok} OK', '{t} giây · {q} truy vấn/giây · {ok} OK', { t: s, q: digits(second.rates[2]), ok: percentText(second.success) }),
      detail: join(
        say('Each user request costs {x} queries right now.', 'Lúc này mỗi request của người dùng tốn {x} truy vấn.', { x: decimal(Math.round(amplification * 100) / 100) }),
        second.capacity > 0 && second.rates[2] > second.capacity ? say('That is more than the {c} the database can serve.', 'Con số đó vượt quá {c} mà cơ sở dữ liệu phục vụ được.', { c: second.capacity }) : undefined,
        second.wasted > 1 ? say('{w} of the queries it runs this second belong to callers that have already timed out.', '{w} truy vấn nó chạy trong giây này thuộc về những bên gọi đã timeout từ trước.', { w: digits(second.wasted) }) : undefined,
        second.t >= WARM_FROM && second.success < 0.99 ? L('The failover is over, yet the system stays down: the retries themselves are now the load.', 'Failover đã xong, vậy mà hệ thống vẫn sập: giờ chính các lần retry mới là tải.') : undefined,
      ),
      state: [ratesPanel(second)],
    });
  }

  const verdict = retryVerdict(run);
  const summary = join(
    say('Peak load on the database: {peak} queries/s at {at} s ({x}× normal). Users served during the cold-primary window: {transient}. Worst second after 70 s: {recovery}.', 'Tải đỉnh lên cơ sở dữ liệu: {peak} truy vấn/giây tại giây {at} (gấp {x} lần bình thường). Tỉ lệ người dùng được phục vụ trong giai đoạn primary còn nguội: {transient}. Giây tệ nhất sau giây 70: {recovery}.', {
      peak: digits(run.peak),
      at: run.peakAt,
      x: decimal(Math.round((run.peak / USERS) * 10) / 10),
      transient: percentText(run.transientSuccess),
      recovery: percentText(run.recoveryMin),
    }),
    run.recoveredAt === undefined ? L('The system never recovered after the trigger ended: a metastable failure.', 'Hệ thống không bao giờ hồi phục sau khi tác nhân kết thúc: một sự cố siêu ổn định (metastable failure).') : run.recoveredAt > WARM_FROM ? say('It recovered at {t} s, {d} s after the database was healthy.', 'Nó hồi phục tại giây {t}, {d} giây sau khi cơ sở dữ liệu đã khoẻ.', { t: run.recoveredAt, d: run.recoveredAt - WARM_FROM }) : undefined,
    run.wasted > 0 ? say('{w} queries were run for callers that had already given up.', '{w} truy vấn đã được chạy cho những bên gọi đã bỏ cuộc.', { w: digits(run.wasted) }) : undefined,
  );
  t.phase(L('Result', 'Kết quả'));
  t.local('gateway', {
    wait: wait(END),
    status: verdict.ok ? 'success' : 'error',
    title: L('Two minutes later', 'Hai phút sau'),
    detail: summary,
    state: [historyPanel(run), terminal('pool-log', 'stock', L('stock-svc log', 'Log của stock-svc'), "kubectl logs deploy/stock-svc --since=2m | grep -E 'WARN|ERROR' | sed -E 's/^[0-9-]+ [0-9:.]+ //' | sort | uniq -c", poolLog(run))],
  });
  return t.build(
    { ok: verdict.ok, code: verdict.code, summary },
    {
      peak: run.peak,
      transientSuccess: Math.round(run.transientSuccess * 10_000) / 10_000,
      recoveryMin: Math.round(run.recoveryMin * 10_000) / 10_000,
      recoveredAt: run.recoveredAt ?? -1,
      wasted: run.wasted,
      expired: run.expired,
    },
  );
}

// --- Lab -----------------------------------------------------------------------------------

const PLACES: RetryAt[] = ['every-layer', 'edge', 'leaf', 'none'];

export function readRetryConfig(config: LabConfig): RetrySettings {
  const attempts = Math.round(Number(config.attempts));
  return {
    retryAt: PLACES.find((value) => value === config.retryAt) ?? 'every-layer',
    attempts: Number.isFinite(attempts) ? Math.min(5, Math.max(1, attempts)) : 3,
    budget: config.budget === true,
    deadline: config.deadline === true,
  };
}


export const retryStormLab: LabDefinition = {
  driver: 'frontend-simulation',
  goal: L(
    'Ride out a database failover: retries absorb the transient errors (at least 99 % of users served while the new primary warms up), the database never sees more than twice its normal load, and the system is back above 99 % within 10 s of the database being healthy.',
    'Vượt qua một lần failover cơ sở dữ liệu: retry hấp thụ được lỗi thoáng qua (ít nhất 99 % người dùng được phục vụ trong lúc primary mới khởi động), cơ sở dữ liệu không bao giờ phải chịu quá hai lần tải bình thường, và hệ thống trở lại trên 99 % trong vòng 10 giây sau khi cơ sở dữ liệu khoẻ lại.',
  ),
  brief: L(
    'A user request crosses `edge-gateway` → `orders-api` → `stock-svc` and costs one query on `inventory-db`, which can serve 500 a second; users send 200. Each team added “3 attempts” to its own client, so today every layer retries. The replay: at 30 s the primary fails over and refuses connections for 5 s; from 35 s the new primary serves only 250 queries a second while its cache warms and 5 % of queries hit a reset connection; at 60 s it is back to full speed. Each call has a 1 s per-try timeout. Choose where retries happen, how many attempts a retrying layer makes, whether retries are capped by a budget, and whether `stock-svc` honours its caller’s deadline while it waits for a pool connection.',
    'Một request của người dùng đi qua `edge-gateway` → `orders-api` → `stock-svc` và tốn một truy vấn trên `inventory-db`, nơi phục vụ được 500 truy vấn mỗi giây; người dùng gửi 200. Mỗi nhóm tự thêm “3 lần thử” vào client của mình, nên hôm nay tầng nào cũng retry. Kịch bản phát lại: tại giây 30 primary failover và từ chối kết nối trong 5 giây; từ giây 35 primary mới chỉ phục vụ 250 truy vấn mỗi giây trong lúc cache ấm lên và 5 % truy vấn đụng phải kết nối bị reset; tại giây 60 nó chạy lại hết tốc lực. Mỗi lời gọi có per-try timeout 1 giây. Hãy chọn nơi retry, số lần thử của mỗi tầng có retry, việc giới hạn retry bằng budget, và việc `stock-svc` có tôn trọng deadline của bên gọi khi chờ connection trong pool hay không.',
  ),
  params: [
    {
      id: 'retryAt',
      kind: 'select',
      label: L('Which layers retry', 'Những tầng nào retry'),
      options: [
        { value: 'every-layer', label: L('Every layer: gateway, orders-api and stock-svc', 'Mọi tầng: gateway, orders-api và stock-svc') },
        { value: 'edge', label: L('Only `edge-gateway` (retries the whole chain)', 'Chỉ `edge-gateway` (retry cả chuỗi)') },
        { value: 'leaf', label: L('Only `stock-svc`, next to the database', 'Chỉ `stock-svc`, sát cơ sở dữ liệu') },
        { value: 'none', label: L('No retries', 'Không retry') },
      ],
      default: 'every-layer',
    },
    {
      id: 'attempts',
      kind: 'number',
      label: L('Attempts per call at a retrying layer', 'Số lần thử mỗi lời gọi ở tầng có retry'),
      help: L('Total attempts, the first one included: 3 means up to 2 retries.', 'Tổng số lần thử, tính cả lần đầu: 3 nghĩa là tối đa 2 lần retry.'),
      min: 1,
      max: 5,
      step: 1,
      default: 3,
    },
    {
      id: 'budget',
      kind: 'toggle',
      label: L('Retry budget: retries ≤ 20 % of calls', 'Retry budget: số retry ≤ 20 % số lời gọi'),
      help: L('Like Envoy’s `retry_budget` or Finagle’s `RetryBudget`: once retries reach 20 % of a layer’s calls, further failures are returned without retrying.', 'Giống `retry_budget` của Envoy hay `RetryBudget` của Finagle: khi số retry chạm 20 % số lời gọi của một tầng, các lỗi tiếp theo được trả về mà không retry.'),
      default: false,
    },
    {
      id: 'deadline',
      kind: 'toggle',
      label: L('Propagate the deadline into `stock-svc`’s pool and query', 'Truyền deadline xuống pool và truy vấn của `stock-svc`'),
      help: L('A query whose caller has timed out is cancelled instead of waiting up to 30 s for a connection and running anyway.', 'Một truy vấn mà bên gọi đã timeout sẽ bị huỷ thay vì chờ connection tới 30 giây rồi vẫn chạy.'),
      default: false,
    },
  ],
  simulate(config) {
    return retryTrace(runRetries(readRetryConfig(config)), 'backend-ms-retry-storm');
  },
  evaluate(trace) {
    const facts = trace.facts ?? {};
    const transient = Number(facts.transientSuccess ?? 0);
    const recovery = Number(facts.recoveryMin ?? 0);
    const peak = Number(facts.peak ?? 0);
    const recoveredAt = Number(facts.recoveredAt ?? -1);
    return [
      {
        id: 'transient',
        label: L('At least 99 % of user requests succeed while the new primary warms up (35–60 s)', 'Ít nhất 99 % request của người dùng thành công trong lúc primary mới khởi động (35–60 giây)'),
        passed: transient >= 0.99,
        detail: say('{p} served', '{p} được phục vụ', { p: percentText(transient) }),
      },
      {
        id: 'peak',
        label: say('`inventory-db` never receives more than {n} queries a second (twice normal)', '`inventory-db` không bao giờ nhận quá {n} truy vấn mỗi giây (gấp đôi bình thường)', { n: PEAK_LIMIT }),
        passed: peak <= PEAK_LIMIT,
        detail: say('peak {n} queries/s', 'đỉnh {n} truy vấn/giây', { n: digits(peak) }),
      },
      {
        id: 'recovers',
        label: L('Back above 99 % within 10 s of full capacity, and stays there (70–120 s)', 'Trở lại trên 99 % trong vòng 10 giây sau khi đủ công suất, và giữ nguyên (70–120 giây)'),
        passed: recovery >= 0.99,
        detail: recoveredAt < 0 ? L('never recovered', 'không bao giờ hồi phục') : say('healthy from {t} s; worst second {p}', 'khoẻ từ giây {t}; giây tệ nhất {p}', { t: recoveredAt, p: percentText(recovery) }),
      },
    ];
  },
};
