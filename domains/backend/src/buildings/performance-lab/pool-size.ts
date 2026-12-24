import { L, same, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type LabConfig, type LabDefinition, type StatePanel, type Trace, type TraceLink, type TraceNode } from '@techverse/lab-engine';
import { decimal, digits, join, say } from '../../text';
import { seeded } from '../kafka-junction/kafka';
import { duration, durationText } from '../microservice-district/services';
import { arrivalTimes, average, countAt, exponential, latency, percentile, replay, type Served, type Work } from './engine';

/**
 * Four pods of `catalog-api` share a PostgreSQL server with 8 cores. Every
 * request runs one query: 4 ms of CPU and 4 ms of waiting for the disk on
 * average. 1,000 requests a second is a normal evening; for five seconds a
 * campaign sends 3,000. The learner sizes the pool, the queue in front of it
 * and the wait.
 *
 * Simplified: the disk serves any number of reads at once; the cost of running
 * more queries than there are cores is one constant; pods are perfectly
 * balanced; refusing a request costs nothing; and clients do not retry.
 */

export const PODS = 4;
export const CORES = 8;
export const CPU_MS = 4;
export const DISK_MS = 4;
/** Each runnable query beyond the number of cores makes all of them 0.6 % slower: context switches, cache misses, lock contention. */
export const CONTENTION = 0.006;
export const DB_CAPACITY = (CORES / CPU_MS) * 1_000;

const NORMAL = 1_000;
const BURST = 3_000;
const BURST_FROM = 10_000;
const BURST_TO = 15_000;
const END = 25_000;
/** The first second fills the pools and is not judged. */
const WARM_UP = 1_000;

const STEADY_LIMIT = 50;
const ANSWER_LIMIT = 200;
const GOODPUT = 1_800;
const RECOVERY_LIMIT = 1;

export interface PoolDesign {
  /** Connections per pod. */
  pool: number;
  /** Requests that may wait for a connection, per pod. */
  waiting: number;
  /** How long one of them waits, in milliseconds. */
  timeout: number;
}

interface Second {
  second: number;
  arrived: number;
  answered: number;
  refused: number;
  p99: number;
  waiting: number;
}

export interface PoolRun {
  design: PoolDesign;
  served: Served[];
  busyCores: number[];
  seconds: Second[];
  steadyP99: number;
  steadyRefused: number;
  /** 200s per second while the burst lasts. */
  goodput: number;
  burstP50: number;
  burstP99: number;
  refused: number;
  timedOut: number;
  /** The longest any request waited to be told no. */
  slowestNo: number;
  /** Mean time a query spends on its connection during the burst. */
  inDatabase: number;
  /** Seconds after the burst until everything is normal again; undefined if that does not happen before the end. */
  recovery: number | undefined;
  /** Queue and connections half-way through the burst. */
  peak: { waiting: number; running: number };
}

function requests(): Work[] {
  const random = seeded(2_026);
  const times = [...arrivalTimes(NORMAL, 0, BURST_FROM, random), ...arrivalTimes(BURST, BURST_FROM, BURST_TO, random), ...arrivalTimes(NORMAL, BURST_TO, END, random)];
  return times.map((at, id) => ({ id, pod: id % PODS, at, ioMs: exponential(DISK_MS, random), cpuMs: exponential(CPU_MS, random) }));
}

const memo = new Map<string, PoolRun>();

export function runPool(design: PoolDesign): PoolRun {
  const key = `${design.pool}/${design.waiting}/${design.timeout}`;
  const cached = memo.get(key);
  if (cached) return cached;
  const { served, busyCores } = replay({ pods: PODS, pool: design.pool, maxWaiting: design.waiting, waitMs: design.timeout, cores: CORES, contention: CONTENTION }, requests());
  const arrivedIn = (from: number, to: number) => served.filter((item) => item.at >= from && item.at < to);
  const times = (items: Served[]) => items.filter((item) => item.status === 'ok').map(latency);
  const refusals = (items: Served[]) => items.filter((item) => item.status !== 'ok');

  const seconds = Array.from({ length: END / 1_000 }, (_, second): Second => {
    const arrived = arrivedIn(second * 1_000, (second + 1) * 1_000);
    return {
      second,
      arrived: arrived.length,
      answered: served.filter((item) => item.status === 'ok' && Math.floor(item.doneAt / 1_000) === second).length,
      refused: refusals(arrived).length,
      p99: percentile(times(arrived), 0.99),
      waiting: countAt(served, (second + 1) * 1_000 - 0.001).waiting,
    };
  });
  let recovery: number | undefined;
  for (let second = END / 1_000 - 1; second >= BURST_TO / 1_000; second -= 1) {
    const row = seconds[second] as Second;
    if (row.refused > 0 || row.p99 > STEADY_LIMIT) break;
    recovery = second - BURST_TO / 1_000;
  }

  const steady = arrivedIn(WARM_UP, BURST_FROM);
  const burst = arrivedIn(BURST_FROM, BURST_TO);
  const run: PoolRun = {
    design,
    served,
    busyCores,
    seconds,
    steadyP99: percentile(times(steady), 0.99),
    steadyRefused: refusals(steady).length,
    goodput: served.filter((item) => item.status === 'ok' && item.doneAt >= BURST_FROM && item.doneAt < BURST_TO).length / ((BURST_TO - BURST_FROM) / 1_000),
    burstP50: percentile(times(burst), 0.5),
    burstP99: percentile(times(burst), 0.99),
    refused: served.filter((item) => item.status === 'rejected').length,
    timedOut: served.filter((item) => item.status === 'timeout').length,
    slowestNo: percentile(refusals(served).map(latency), 1),
    inDatabase: average(served.filter((item) => item.startedAt !== undefined && item.startedAt >= BURST_FROM && item.startedAt < BURST_TO).map((item) => item.doneAt - (item.startedAt ?? 0))),
    recovery,
    peak: countAt(served, (BURST_FROM + BURST_TO) / 2),
  };
  memo.set(key, run);
  return run;
}

export function poolVerdict(run: PoolRun) {
  const steady = run.steadyP99 <= STEADY_LIMIT && run.steadyRefused === 0;
  const goodput = run.goodput >= GOODPUT;
  const quick = run.burstP99 <= ANSWER_LIMIT && run.slowestNo <= ANSWER_LIMIT;
  const recovers = run.recovery !== undefined && run.recovery <= RECOVERY_LIMIT;
  return { ok: steady && goodput && quick && recovers, steady, goodput, quick, recovers, code: !steady ? 'starved' : !goodput ? 'wasted-capacity' : !quick ? 'long-queue' : !recovers ? 'slow-recovery' : 'sized' };
}

// --- Trace ---------------------------------------------------------------------------------

function nodesFor({ pool, waiting, timeout }: PoolDesign): TraceNode[] {
  return [
    { id: 'users', kind: 'user', label: L('Shoppers', 'Người mua'), caption: say('{normal}/s, then {burst}/s', '{normal}/s, rồi {burst}/s', { normal: NORMAL, burst: BURST }), position: { x: 0, y: 100 } },
    { id: 'api', kind: 'service', label: same(`catalog-api ×${PODS}`), caption: waiting >= UNBOUNDED ? L('no limit on waiting', 'không giới hạn số request chờ') : say('at most {n} waiting per pod', 'tối đa {n} request chờ mỗi pod', { n: waiting }), position: { x: 230, y: 100 } },
    { id: 'pool', kind: 'queue', label: same('HikariCP'), caption: say('{pool} connections per pod · {timeout} ms', '{pool} kết nối mỗi pod · {timeout} ms', { pool, timeout }), position: { x: 460, y: 100 } },
    { id: 'db', kind: 'database', label: same('PostgreSQL'), caption: say('{cores} cores · {n} connections', '{cores} core · {n} kết nối', { cores: CORES, n: pool * PODS }), position: { x: 690, y: 100 } },
  ];
}

const LINKS: TraceLink[] = [
  { id: 'users-api', a: 'users', b: 'api', label: 'HTTPS', logical: true },
  { id: 'api-pool', a: 'api', b: 'pool', label: 'getConnection()', logical: true },
  { id: 'pool-db', a: 'pool', b: 'db', label: 'SQL', logical: true },
];

function momentPanel(run: PoolRun, at: number): StatePanel {
  const { waiting, running } = countAt(run.served, at);
  const total = run.design.pool * PODS;
  const second = run.seconds[Math.floor(at / 1_000)] as Second;
  const busyCores = (run.busyCores[Math.floor(at / 1_000)] ?? 0).toFixed(1);
  return {
    id: 'moment',
    title: say('At second {s}', 'Ở giây {s}', { s: decimal(at / 1_000) }),
    rows: [
      { label: L('connections in use', 'kết nối đang dùng'), value: say('{n} of {total}', '{n} trên {total}', { n: running, total }), changed: running === total },
      { label: L('waiting for a connection', 'đang chờ kết nối'), value: String(waiting), changed: waiting > 0 },
      { label: L('database cores busy', 'core cơ sở dữ liệu đang bận'), value: say('{n} of {total}', '{n} trên {total}', { n: L(busyCores, busyCores.replace('.', ',')), total: CORES }) },
      { label: L('200s in this second', 'số phản hồi 200 trong giây này'), value: String(second.answered) },
      { label: L('p99 of requests sent in this second', 'p99 của request gửi trong giây này'),value: second.p99 === 0 ? '-' : duration(second.p99), changed: second.p99 > ANSWER_LIMIT },
    ],
  };
}

function secondsPanel(run: PoolRun): StatePanel {
  return {
    id: 'seconds',
    title: L('Second by second', 'Theo từng giây'),
    columns: [L('second', 'giây'), L('arrived', 'đã tới'), '200', L('refused', 'bị từ chối'), L('p99 of the 200s', 'p99 của phản hồi 200'), L('waiting at the end', 'còn chờ lúc cuối')],
    rows: run.seconds.filter(({ second }) => second >= 8 && second < 22).map((row) => [`${row.second} s`, String(row.arrived), String(row.answered), String(row.refused), row.p99 === 0 ? '-' : duration(row.p99), String(row.waiting)]),
  };
}

function resultPanel(run: PoolRun): StatePanel {
  const verdict = poolVerdict(run);
  return {
    id: 'result',
    title: L('Measured against the goal', 'Đối chiếu với mục tiêu'),
    rows: [
      { label: say('p99 before the burst (max {max} ms)', 'p99 trước đợt tăng tải (tối đa {max} ms)', { max: STEADY_LIMIT }), value: duration(run.steadyP99), changed: !verdict.steady },
      { label: say('200s per second in the burst (min {min})', 'số phản hồi 200 mỗi giây trong đợt tăng tải (tối thiểu {min})', { min: GOODPUT }), value: String(Math.round(run.goodput)), changed: !verdict.goodput },
      { label: say('p99 in the burst (max {max} ms)', 'p99 trong đợt tăng tải (tối đa {max} ms)', { max: ANSWER_LIMIT }), value: duration(run.burstP99), changed: run.burstP99 > ANSWER_LIMIT },
      { label: say('slowest refusal (max {max} ms)', 'lần từ chối chậm nhất (tối đa {max} ms)', { max: ANSWER_LIMIT }), value: run.refused + run.timedOut === 0 ? '-' : duration(run.slowestNo), changed: run.slowestNo > ANSWER_LIMIT },
      { label: say('back to normal after (max {max} s)', 'trở lại bình thường sau (tối đa {max} giây)', { max: RECOVERY_LIMIT }), value: run.recovery === undefined ? say('more than {s} s', 'hơn {s} giây', { s: (END - BURST_TO) / 1_000 }) : `${run.recovery} s`, changed: !verdict.recovers },
    ],
  };
}

/** What the database makes of this many connections, measured during the burst. */
function databaseNote(run: PoolRun): LocalizedText {
  const total = run.design.pool * PODS;
  const vars = { n: total, ms: durationText(run.inDatabase), good: digits(run.goodput), cap: digits(DB_CAPACITY), alone: CPU_MS + DISK_MS };
  if (run.goodput >= GOODPUT) {
    return say('{n} connections keep all cores busy: while some queries wait for the disk, enough others have work for the CPU. A query takes {ms} and {good} finish every second, close to the {cap} that 8 cores can do.', '{n} kết nối giữ cho mọi core đều bận: trong lúc vài truy vấn chờ ổ đĩa, vẫn đủ truy vấn khác có việc cho CPU. Mỗi truy vấn mất {ms} và mỗi giây hoàn thành {good}, gần với mức {cap} mà 8 core làm được.', vars);
  }
  if (total < CORES * (1 + DISK_MS / CPU_MS)) {
    return say('{n} connections are too few. Half of a query’s time is spent waiting for the disk, so cores sit idle while requests queue in the pods: {good} a second out of a possible {cap}.', '{n} kết nối là quá ít. Một nửa thời gian của truy vấn là chờ ổ đĩa, nên các core ngồi không trong khi request xếp hàng ở pod: {good} mỗi giây trên mức có thể là {cap}.', vars);
  }
  return say('{n} queries at once on 8 cores. They take turns, so each needs {ms} instead of {alone} ms, and switching between them costs work of its own: {good} finish every second out of a possible {cap}. The queue has not gone away: part of it has moved into the database, where waiting is most expensive.', '{n} truy vấn cùng lúc trên 8 core. Chúng phải thay phiên nhau, nên mỗi truy vấn cần {ms} thay vì {alone} ms, và việc chuyển qua lại giữa chúng cũng tốn công: mỗi giây chỉ xong {good} trên mức có thể là {cap}. Hàng đợi không biến mất: một phần của nó đã dời vào trong cơ sở dữ liệu, nơi việc chờ đợi đắt đỏ nhất.', vars);
}

function burstTitle(run: PoolRun): LocalizedText {
  return say('{r} running, {w} waiting', '{r} đang chạy, {w} đang chờ', { r: run.peak.running, w: digits(run.peak.waiting) });
}

export function poolTrace(run: PoolRun, id: string): Trace {
  const { design } = run;
  const verdict = poolVerdict(run);
  const refusals = run.refused + run.timedOut;
  const t = traceBuilder({ id, title: L('A burst meets a connection pool', 'Đợt tăng tải gặp connection pool'), nodes: nodesFor(design), links: LINKS, lanes: ['users', 'api', 'pool', 'db'] });
  const until = (ms: number) => Math.max(0, ms - t.now);
  const middle = (BURST_FROM + BURST_TO) / 2;

  t.phase(L('1 · A normal evening', '1 · Một buổi tối bình thường'));
  t.hop('users', 'api', { wait: 5_000, title: say('{n} requests a second', '{n} request mỗi giây', { n: digits(NORMAL) }), detail: say('Half of what the database can do: 8 cores ÷ {cpu} ms of CPU per query = {cap} queries a second.', 'Bằng một nửa khả năng của cơ sở dữ liệu: 8 core ÷ {cpu} ms CPU mỗi truy vấn = {cap} truy vấn mỗi giây.', { cpu: CPU_MS, cap: digits(DB_CAPACITY) }) });
  t.hop('api', 'pool', { duration: 1, title: same('getConnection()'), detail: L('A request needs a connection before it can ask the database anything.', 'Một request phải có kết nối thì mới hỏi được cơ sở dữ liệu.') });
  t.hop('pool', 'db', {
    duration: CPU_MS + DISK_MS,
    status: verdict.steady ? 'success' : 'error',
    title: say('p99 {ms}', 'p99 {ms}', { ms: durationText(run.steadyP99) }),
    detail: verdict.steady
      ? L('At this load almost any pool size looks fine. This is why a wrong size survives until the first busy day.', 'Ở mức tải này, pool cỡ nào trông cũng gần như ổn. Vì vậy một cỡ sai vẫn sống sót tới ngày đông khách đầu tiên.')
      : say('Too few connections even for a normal evening: {n} at a time, {ms} ms each, is not enough for {rate} a second.', 'Quá ít kết nối ngay cả cho một buổi tối bình thường: {n} truy vấn cùng lúc, mỗi truy vấn {ms} ms, không đủ cho {rate} mỗi giây.', { n: design.pool * PODS, ms: CPU_MS + DISK_MS, rate: digits(NORMAL) }),
    state: [momentPanel(run, 6_000)],
  });

  t.phase(L('2 · The campaign', '2 · Chiến dịch bắt đầu'));
  t.hop('users', 'api', { wait: until(BURST_FROM), title: say('{n} requests a second', '{n} request mỗi giây', { n: digits(BURST) }), detail: say('For five seconds, half as many again as the database can answer. No setting changes that: at least {n} requests a second have to wait or be refused.', 'Trong năm giây, lượng request gấp rưỡi mức cơ sở dữ liệu trả lời được. Không cấu hình nào thay đổi được điều đó: ít nhất {n} request mỗi giây phải chờ hoặc bị từ chối.', { n: digits(BURST - DB_CAPACITY) }) });
  t.hop('api', 'pool', { wait: until(middle), duration: 1, status: run.peak.waiting > 0 ? 'info' : 'delivered', title: burstTitle(run), detail: L('Half-way through the burst, over all four pods.', 'Giữa đợt tăng tải, tính trên cả bốn pod.'), state: [momentPanel(run, middle)] });
  t.hop('pool', 'db', { duration: Math.max(1, Math.round(run.inDatabase)), status: verdict.goodput ? 'success' : 'error', title: say('{n} answered a second', '{n} câu trả lời mỗi giây', { n: digits(run.goodput) }), detail: databaseNote(run) });
  if (refusals > 0) {
    t.hop('api', 'users', {
      duration: 1,
      status: run.slowestNo > ANSWER_LIMIT ? 'error' : 'dropped',
      title: say('503 for {n} requests', '503 cho {n} request', { n: digits(refusals) }),
      detail: join(
        run.refused > 0 && say('{n} were turned away on arrival because enough were already waiting. A quick `503` with `Retry-After` costs almost nothing and tells the caller the truth.', '{n} request bị từ chối ngay khi đến vì đã có đủ người chờ. Một `503` trả ngay kèm `Retry-After` gần như không tốn gì và nói thật với bên gọi.', { n: digits(run.refused) }),
        run.timedOut > 0 && say('{n} waited {ms} ms and then failed with `Connection is not available, request timed out after {ms}ms`: they paid for the queue and got nothing.', '{n} request chờ {ms} ms rồi thất bại với `Connection is not available, request timed out after {ms}ms`: chúng trả giá cho hàng đợi mà không nhận được gì.', { n: digits(run.timedOut), ms: design.timeout }),
      ),
    });
  }

  t.phase(L('3 · After the campaign', '3 · Sau chiến dịch'));
  const leftOver = countAt(run.served, BURST_TO).waiting;
  t.hop('pool', 'db', {
    wait: until(BURST_TO),
    duration: Math.max(1, (run.recovery ?? (END - BURST_TO) / 1_000) * 1_000),
    status: verdict.recovers ? 'success' : 'error',
    title: run.recovery === undefined ? L('Not back to normal ten seconds later', 'Mười giây sau vẫn chưa trở lại bình thường') : run.recovery === 0 ? L('Back to normal at once', 'Trở lại bình thường ngay lập tức') : say('Back to normal after {s} s', 'Trở lại bình thường sau {s} giây', { s: run.recovery }),
    detail:
      leftOver === 0
        ? L('Nobody was left waiting when the campaign ended.', 'Khi chiến dịch kết thúc, không còn ai phải chờ.')
        : verdict.recovers
          ? say('The {n} requests still waiting are served almost immediately. A short queue is quickly forgotten.', '{n} request còn chờ được phục vụ gần như ngay lập tức. Hàng đợi ngắn thì mau quên.', { n: digits(leftOver) })
          : join(
              say('{n} requests are still waiting when the campaign ends, and everyone who arrives now stands behind them. The burst is over, the outage is not.', 'Khi chiến dịch kết thúc vẫn còn {n} request đang chờ, và ai đến lúc này cũng phải đứng sau chúng. Đợt tăng tải đã hết, sự cố thì chưa.', { n: digits(leftOver) }),
              run.goodput < NORMAL && say('It cannot end by itself either: with this pool {good} queries finish every second, fewer than the {rate} that a normal evening brings.', 'Nó cũng không thể tự hết: với pool này, mỗi giây chỉ xong {good} truy vấn, ít hơn {rate} request mà một buổi tối bình thường mang tới.', { good: digits(run.goodput), rate: digits(NORMAL) }),
            ),
    state: [secondsPanel(run)],
  });

  const summary = join(
    say('{pool} connections per pod: {good} answers a second during the burst, p99 {p99}.', '{pool} kết nối mỗi pod: {good} câu trả lời mỗi giây trong đợt tăng tải, p99 {p99}.', { pool: design.pool, good: digits(run.goodput), p99: durationText(run.burstP99) }),
    refusals === 0
      ? L('Nobody was refused; everybody waited.', 'Không ai bị từ chối; ai cũng phải chờ.')
      : run.slowestNo < 1
        ? say('{n} requests refused, all of them immediately.', '{n} request bị từ chối, tất cả đều ngay lập tức.', { n: digits(refusals) })
        : say('{n} requests refused, the slowest after {ms}.', '{n} request bị từ chối, chậm nhất sau {ms}.', { n: digits(refusals), ms: durationText(run.slowestNo) }),
    verdict.ok ? say('About one request in three cannot be served, and it is told so immediately. The others hardly notice the campaign.', 'Khoảng một phần ba số request không thể được phục vụ, và chúng được báo ngay. Những request còn lại gần như không nhận ra chiến dịch.') : undefined,
  );
  t.phase(L('4 · Result', '4 · Kết quả'));
  t.local('db', { wait: until(END), status: verdict.ok ? 'success' : 'error', title: L('The pool against the goal', 'Pool đối chiếu với mục tiêu'), detail: summary, state: [resultPanel(run)] });

  return t.build(
    { ok: verdict.ok, code: verdict.code, summary },
    {
      steadyP99: Math.round(run.steadyP99),
      steadyRefused: run.steadyRefused,
      goodput: Math.round(run.goodput),
      burstP99: Math.round(run.burstP99),
      slowestNo: Math.round(run.slowestNo),
      refused: run.refused,
      timedOut: run.timedOut,
      recovery: run.recovery ?? -1,
    },
  );
}

// --- Lab -----------------------------------------------------------------------------------

/** More than ever waits in this replay, so it works as "no limit". */
const UNBOUNDED = 100_000;
const WAITING = [0, 10, 40, 80, 200, 1_000, UNBOUNDED];
const TIMEOUTS = [250, 500, 1_000, 5_000, 30_000];

export function readPoolDesign(config: LabConfig): PoolDesign {
  const pick = (value: unknown, allowed: number[], fallback: number) => allowed.find((item) => item === Number(value)) ?? fallback;
  const pool = Math.round(Number(config.pool));
  return {
    pool: Number.isFinite(pool) ? Math.min(50, Math.max(1, pool)) : 50,
    waiting: pick(config.waiting, WAITING, UNBOUNDED),
    timeout: pick(config.timeout, TIMEOUTS, 30_000),
  };
}

export const poolSizeLab: LabDefinition = {
  driver: 'frontend-simulation',
  goal: L(
    'Keep a normal evening fast, use at least 90 % of the database’s capacity during the burst, answer everyone within 200 ms, even if the answer is no, and be back to normal within a second.',
    'Giữ buổi tối bình thường chạy nhanh, dùng được ít nhất 90 % khả năng của cơ sở dữ liệu trong đợt tăng tải, trả lời mọi người trong 200 ms, kể cả khi câu trả lời là không, và trở lại bình thường trong vòng một giây.',
  ),
  brief: L(
    'Four pods of `catalog-api` share one PostgreSQL server with **8 cores** (`max_connections = 250`). Each request runs one query that needs **4 ms of CPU** and spends another **4 ms waiting for the disk**. After every incident somebody raised HikariCP’s `maximumPoolSize`, and it now stands at 50 per pod. The replay: 1,000 requests a second for 10 s, a campaign with **3,000 a second for 5 s**, then 1,000 a second again. Choose how many connections each pod keeps, how many requests may wait for one (a limiter in front of the pool; HikariCP itself has no such limit), and `connectionTimeout`, which HikariCP does not accept below 250 ms. Work out first how many queries 8 cores can usefully have in progress.',
    'Bốn pod `catalog-api` dùng chung một máy chủ PostgreSQL **8 core** (`max_connections = 250`). Mỗi request chạy một truy vấn cần **4 ms CPU** và mất thêm **4 ms chờ ổ đĩa**. Sau mỗi sự cố lại có người tăng `maximumPoolSize` của HikariCP, và giờ nó đang ở mức 50 mỗi pod. Kịch bản phát lại: 1.000 request mỗi giây trong 10 giây, một chiến dịch **3.000 request mỗi giây trong 5 giây**, rồi lại 1.000 mỗi giây. Hãy chọn số kết nối mỗi pod giữ, số request được phép chờ kết nối (một bộ giới hạn đặt trước pool; bản thân HikariCP không có giới hạn này), và `connectionTimeout`, thứ mà HikariCP không nhận giá trị dưới 250 ms. Trước hết hãy tính xem 8 core có thể xử lý hiệu quả bao nhiêu truy vấn cùng lúc.',
  ),
  params: [
    { id: 'pool', kind: 'number', label: L('Connections per pod (`maximumPoolSize`)', 'Số kết nối mỗi pod (`maximumPoolSize`)'), help: L('There are four pods, so the database sees four times this number.', 'Có bốn pod, nên cơ sở dữ liệu thấy gấp bốn lần con số này.'), min: 1, max: 50, step: 1, default: 50 },
    {
      id: 'waiting',
      kind: 'select',
      label: L('Requests that may wait for a connection, per pod', 'Số request được phép chờ kết nối, mỗi pod'),
      help: L('One more than this gets `503` immediately.', 'Request vượt quá con số này nhận `503` ngay lập tức.'),
      options: [
        { value: '0', label: L('None: serve now or refuse', 'Không: phục vụ ngay hoặc từ chối') },
        { value: '10', label: same('10') },
        { value: '40', label: same('40') },
        { value: '80', label: same('80') },
        { value: '200', label: same('200') },
        { value: '1000', label: L('1,000', '1.000') },
        { value: String(UNBOUNDED), label: L('No limit', 'Không giới hạn') },
      ],
      default: String(UNBOUNDED),
    },
    {
      id: 'timeout',
      kind: 'select',
      label: L('How long a request waits (`connectionTimeout`)', 'Mỗi request chờ bao lâu (`connectionTimeout`)'),
      options: [
        { value: '250', label: L('250 ms (the minimum)', '250 ms (mức tối thiểu)') },
        { value: '500', label: same('500 ms') },
        { value: '1000', label: L('1 s', '1 giây') },
        { value: '5000', label: L('5 s', '5 giây') },
        { value: '30000', label: L('30 s (the default)', '30 giây (mặc định)') },
      ],
      default: '30000',
    },
  ],
  simulate(config) {
    return poolTrace(runPool(readPoolDesign(config)), 'backend-perf-pool-size');
  },
  evaluate(trace) {
    const facts = trace.facts ?? {};
    const number = (name: string) => Number(facts[name] ?? 0);
    const refusals = number('refused') + number('timedOut');
    const recovery = number('recovery');
    return [
      {
        id: 'steady',
        label: say('Before the burst: p99 at most {ms} ms and nobody refused', 'Trước đợt tăng tải: p99 tối đa {ms} ms và không ai bị từ chối', { ms: STEADY_LIMIT }),
        passed: number('steadyP99') <= STEADY_LIMIT && number('steadyRefused') === 0,
        detail: say('p99 {ms}, {n} refused', 'p99 {ms}, {n} bị từ chối', { ms: durationText(number('steadyP99')), n: digits(number('steadyRefused')) }),
      },
      {
        id: 'goodput',
        label: say('During the burst: at least {n} successful answers a second', 'Trong đợt tăng tải: ít nhất {n} câu trả lời thành công mỗi giây', { n: digits(GOODPUT) }),
        passed: number('goodput') >= GOODPUT,
        detail: say('{n} a second; the database can do {cap}', '{n} mỗi giây; cơ sở dữ liệu làm được {cap}', { n: digits(number('goodput')), cap: digits(DB_CAPACITY) }),
      },
      {
        id: 'quick',
        label: say('During the burst: p99 of the `200`s at most {ms} ms, and no refusal takes longer', 'Trong đợt tăng tải: p99 của các `200` tối đa {ms} ms, và không lượt từ chối nào lâu hơn', { ms: ANSWER_LIMIT }),
        passed: number('burstP99') <= ANSWER_LIMIT && number('slowestNo') <= ANSWER_LIMIT,
        detail:
          refusals === 0
            ? say('p99 {ms}, nobody refused', 'p99 {ms}, không ai bị từ chối', { ms: durationText(number('burstP99')) })
            : number('slowestNo') < 1
              ? say('p99 {ms}, refusals are immediate', 'p99 {ms}, từ chối ngay lập tức', { ms: durationText(number('burstP99')) })
              : say('p99 {ms}, slowest refusal after {no}', 'p99 {ms}, lượt từ chối chậm nhất sau {no}', { ms: durationText(number('burstP99')), no: durationText(number('slowestNo')) }),
      },
      {
        id: 'recovers',
        label: say('After the burst: back to normal within {s} s', 'Sau đợt tăng tải: trở lại bình thường trong {s} giây', { s: RECOVERY_LIMIT }),
        passed: recovery >= 0 && recovery <= RECOVERY_LIMIT,
        detail: recovery < 0 ? L('still not normal after 10 s', 'sau 10 giây vẫn chưa bình thường') : say('after {s} s', 'sau {s} giây', { s: recovery }),
      },
    ];
  },
};
