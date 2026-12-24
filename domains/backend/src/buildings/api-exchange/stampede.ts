import { L, same, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type ChallengeDefinition, type StatePanel, type Trace, type TraceLink, type TraceNode } from '@techverse/lab-engine';
import { psqlTable, wallClock } from '../../psql';
import { decimal, join, say } from '../../text';

/**
 * A flash sale: 800 requests per second for `GET /api/home`, served by four
 * API instances from one hot Redis key. When the key expires, every request
 * that arrives before somebody refills it runs the same 120 ms query.
 * PostgreSQL has 8 cores and `max_connections = 100`; the simulation runs on a
 * 1 ms clock and shares CPU evenly between running queries.
 */

export type StampedeFix = 'bigger-pool' | 'max-connections' | 'longer-ttl' | 'ttl-jitter' | 'single-flight';

const KEY = 'home:featured';
const LOCK = `lock:${KEY}`;
const RPS = 800;
const WINDOW_MS = 10_000;
const REQUESTS = (WINDOW_MS / 1000) * RPS;
const INSTANCES = 4;
const WARM_CONNECTIONS = 2;
const OTHER_CONNECTIONS = { 'order-worker': 8, metabase: 4 } as const;
const RESERVED = 3;
const CORES = 8;
const QUERY_WORK_MS = 120;
const CONNECT_MS = 5;
const HIT_MS = 2;
const POLL_MS = 50;
const POOL_TIMEOUT_MS = 2000;
export const P99_TARGET_MS = 500;
/** Wall clock of the last refill: noon, when the sale started. */
const FILLED_AT = 12 * 3600;

const FEATURED_SQL =
  'SELECT p.id, p.name, p.price, p.image_url, round(avg(r.rating), 1) AS rating FROM featured_slots f JOIN products p ON p.id = f.product_id LEFT JOIN reviews r ON r.product_id = p.id WHERE now() BETWEEN f.starts_at AND f.ends_at GROUP BY p.id, f.position ORDER BY f.position LIMIT 24';

interface Variant {
  pool: number;
  maxConnections: number;
  ttl: number;
  singleFlight: boolean;
}

const BASE: Variant = { pool: 25, maxConnections: 100, ttl: 300, singleFlight: false };

function variantFor(fix?: string): Variant {
  switch (fix) {
    case 'bigger-pool':
      return { ...BASE, pool: 50 };
    case 'max-connections':
      return { ...BASE, maxConnections: 300 };
    case 'longer-ttl':
      return { ...BASE, ttl: 3600 };
    case 'ttl-jitter':
      // SETEX home:featured (300 + random 0–60): this time the draw was 37.
      return { ...BASE, ttl: 337 };
    case 'single-flight':
      return { ...BASE, singleFlight: true };
    default:
      return BASE;
  }
}

// --- Simulation ----------------------------------------------------------------------------

interface Req {
  id: number;
  arrival: number;
  instance: number;
  done: number;
  status: 0 | 200 | 500 | 503;
}

interface Running {
  req: Req;
  startAt: number;
  remaining: number;
}

interface Snapshot {
  t: number;
  arrived: number;
  hits: number;
  misses: number;
  running: number;
  queued: number;
  apiConnections: number;
  fatal: number;
  timeouts: number;
  cached: boolean;
}

export interface StampedeRun {
  variant: Variant;
  /** Offset of the expiry from the last refill, in seconds. */
  expiresAfter: number;
  requests: number;
  ok200: number;
  fatal: number;
  timeouts: number;
  p99: number;
  p50: number;
  dbQueries: number;
  redisHits: number;
  redisMisses: number;
  refilledAt: number | null;
  firstFatal: number | null;
  firstTimeout: number | null;
  peak: { at: number; active: number; idle: number };
  perSecond: { second: number; requests: number; errors: number; p99: number; queries: number }[];
  snapshots: Snapshot[];
}

const SNAP_TIMES = [10, 50, 100, 200, 400, 700, 1000, 1500, 2000, 3000, 5000, 8000];

function quantile(sorted: number[], q: number): number {
  if (sorted.length === 0) return 0;
  return sorted[Math.max(0, Math.ceil(q * sorted.length) - 1)] ?? 0;
}

const memo = new Map<string, StampedeRun>();

export function runStampede(fix?: string): StampedeRun {
  const cacheKey = fix ?? '';
  const cached = memo.get(cacheKey);
  if (cached) return cached;
  const run = simulate(variantFor(fix));
  memo.set(cacheKey, run);
  return run;
}

function simulate(variant: Variant): StampedeRun {
  const available = variant.maxConnections - RESERVED - OTHER_CONNECTIONS['order-worker'] - OTHER_CONNECTIONS.metabase;
  const instances = Array.from({ length: INSTANCES }, () => ({ open: WARM_CONNECTIONS, idle: WARM_CONNECTIONS, queue: [] as { req: Req; since: number }[] }));
  let apiOpen = WARM_CONNECTIONS * INSTANCES;
  const requests: Req[] = [];
  const connecting: Running[] = [];
  let active: Running[] = [];
  const polls = new Map<number, Req[]>();
  let refilledAt: number | null = null;
  let lockHeld = false;
  let hits = 0;
  let misses = 0;
  let fatal = 0;
  let timeouts = 0;
  let dbQueries = 0;
  let firstFatal: number | null = null;
  let firstTimeout: number | null = null;
  let finished = 0;
  let peak = { at: 0, active: 0, idle: 0 };
  const queriesBySecond = new Map<number, number>();
  const snapshots: Snapshot[] = [];

  const finish = (req: Req, at: number, status: 200 | 500 | 503) => {
    req.done = at;
    req.status = status;
    finished += 1;
  };
  const startQuery = (req: Req, at: number) => {
    connecting.push({ req, startAt: at, remaining: QUERY_WORK_MS });
    dbQueries += 1;
    const second = Math.floor(at / 1000);
    queriesBySecond.set(second, (queriesBySecond.get(second) ?? 0) + 1);
  };
  const acquire = (req: Req, t: number) => {
    const inst = instances[req.instance];
    if (!inst) return;
    if (inst.idle > 0) {
      inst.idle -= 1;
      startQuery(req, t + 1);
    } else if (inst.open < variant.pool) {
      if (apiOpen < available) {
        inst.open += 1;
        apiOpen += 1;
        startQuery(req, t + CONNECT_MS);
      } else {
        // The server refuses the new backend: FATAL 53300.
        fatal += 1;
        firstFatal ??= t;
        finish(req, t + 3, 500);
      }
    } else {
      inst.queue.push({ req, since: t });
    }
  };
  const lookup = (req: Req, t: number) => {
    if (refilledAt !== null && refilledAt <= t) {
      hits += 1;
      finish(req, t + HIT_MS, 200);
      return;
    }
    misses += 1;
    if (!variant.singleFlight) {
      acquire(req, t);
    } else if (!lockHeld) {
      // SET lock:home:featured <token> NX PX 5000 → OK
      lockHeld = true;
      acquire(req, t + 1);
    } else {
      // → (nil): somebody else is rebuilding. Sleep, then GET again.
      const at = t + POLL_MS;
      polls.set(at, [...(polls.get(at) ?? []), req]);
    }
  };

  let next = 0;
  const arrivalAt = (index: number) => Math.floor((index * 1000) / RPS);
  for (let t = 0; t < 120_000; t += 1) {
    // Queries whose connection is ready start running.
    for (let i = connecting.length - 1; i >= 0; i -= 1) {
      const job = connecting[i];
      if (job && job.startAt <= t) {
        active.push(job);
        connecting.splice(i, 1);
      }
    }
    // Processor sharing: 8 cores split between every running query.
    if (active.length > 0) {
      const rate = Math.min(1, CORES / active.length);
      const still: Running[] = [];
      const done: Running[] = [];
      for (const job of active) {
        job.remaining -= rate;
        (job.remaining <= 1e-9 ? done : still).push(job);
      }
      active = still;
      for (const job of done) {
        refilledAt ??= t; // SETEX lands…
        if (variant.singleFlight) lockHeld = false; // …then DEL lock
        finish(job.req, t + 1, 200);
        const inst = instances[job.req.instance];
        if (!inst) continue;
        const waiter = inst.queue.shift();
        if (waiter) startQuery(waiter.req, t);
        else inst.idle += 1;
      }
    }
    while (next < REQUESTS && arrivalAt(next) === t) {
      const req: Req = { id: next, arrival: t, instance: next % INSTANCES, done: 0, status: 0 };
      requests.push(req);
      next += 1;
      lookup(req, t);
    }
    const due = polls.get(t);
    if (due) {
      polls.delete(t);
      for (const req of due) lookup(req, t);
    }
    for (const inst of instances) {
      while (inst.queue[0] && t - inst.queue[0].since >= POOL_TIMEOUT_MS) {
        const waiter = inst.queue.shift();
        if (!waiter) break;
        timeouts += 1;
        firstTimeout ??= t;
        finish(waiter.req, t, 503);
      }
    }
    const inUse = active.length + connecting.length;
    if (inUse > peak.active) peak = { at: t, active: inUse, idle: apiOpen - inUse };
    if (SNAP_TIMES.includes(t)) {
      snapshots.push({
        t,
        arrived: next,
        hits,
        misses,
        running: inUse,
        queued: instances.reduce((sum, inst) => sum + inst.queue.length, 0),
        apiConnections: apiOpen,
        fatal,
        timeouts,
        cached: refilledAt !== null && refilledAt <= t,
      });
    }
    if (next >= REQUESTS && finished === requests.length) break;
  }

  const latencies = requests.map((req) => req.done - req.arrival).sort((a, b) => a - b);
  const perSecond = Array.from({ length: WINDOW_MS / 1000 }, (_, second) => {
    const inSecond = requests.filter((req) => Math.floor(req.arrival / 1000) === second);
    return {
      second,
      requests: inSecond.length,
      errors: inSecond.filter((req) => req.status !== 200).length,
      p99: quantile(inSecond.map((req) => req.done - req.arrival).sort((a, b) => a - b), 0.99),
      queries: queriesBySecond.get(second) ?? 0,
    };
  });
  return {
    variant,
    expiresAfter: variant.ttl,
    requests: requests.length,
    ok200: requests.filter((req) => req.status === 200).length,
    fatal,
    timeouts,
    p99: quantile(latencies, 0.99),
    p50: quantile(latencies, 0.5),
    dbQueries,
    redisHits: hits,
    redisMisses: misses,
    refilledAt,
    firstFatal,
    firstTimeout,
    peak,
    perSecond,
    snapshots,
  };
}

// --- Trace ---------------------------------------------------------------------------------

const NODES: TraceNode[] = [
  { id: 'shoppers', kind: 'user', label: L('Shoppers', 'Người mua'), caption: '800 req/s', position: { x: 0, y: 140 } },
  { id: 'api', kind: 'service', label: L('Home API ×4', 'API trang chủ ×4'), caption: L('api-1…api-4 · pool max 25', 'api-1…api-4 · pool tối đa 25'), position: { x: 220, y: 140 } },
  { id: 'redis', kind: 'cache', label: same('Redis'), caption: '10.0.2.5:6379', position: { x: 440, y: 0 } },
  { id: 'postgres', kind: 'database', label: same('PostgreSQL'), caption: '10.0.3.7:5432 · 8 vCPU', position: { x: 440, y: 280 } },
];

const LINKS: TraceLink[] = [
  { id: 'shoppers-api', a: 'shoppers', b: 'api', label: 'HTTPS', logical: true },
  { id: 'api-redis', a: 'api', b: 'redis', label: 'RESP', logical: true },
  { id: 'api-postgres', a: 'api', b: 'postgres', label: 'SQL', logical: true },
];

/** The trace starts 20 ms before the expiry so that a normal hit can be shown first. */
const LEAD_MS = 20;

function snapshotPanel(run: StampedeRun, s: Snapshot): StatePanel {
  const available = run.variant.maxConnections - RESERVED - OTHER_CONNECTIONS['order-worker'] - OTHER_CONNECTIONS.metabase;
  return {
    id: 'stampede',
    title: say('{t} ms after the key expired', '{t} ms sau khi key hết hạn', { t: s.t }),
    rows: [
      { label: L('requests arrived', 'yêu cầu đã tới'), value: String(s.arrived) },
      { label: `GET ${KEY}: hits / misses`, value: `${s.hits} / ${s.misses}`, changed: true },
      { label: L('featured queries running', 'query sản phẩm nổi bật đang chạy'), value: String(s.running), changed: s.running > CORES },
      { label: L('waiting for a pool connection', 'đang chờ kết nối trong pool'), value: String(s.queued), changed: s.queued > 0 },
      { label: L('API connections / allowed', 'kết nối của API / được phép'),value: `${s.apiConnections} / ${available}`, changed: s.apiConnections >= available },
      { label: '500 (too many clients)', value: String(s.fatal), changed: s.fatal > 0 },
      { label: '503 (pool timeout)', value: String(s.timeouts), changed: s.timeouts > 0 },
      { label: KEY, value: s.cached ? L('cached', 'đã có trong cache') : '(nil)' },
    ],
  };
}

function expiryClock(run: StampedeRun, offsetMs: number): string {
  return wallClock(FILLED_AT + run.expiresAfter, offsetMs);
}

export function stampedeTrace(run: StampedeRun, id: string): Trace {
  const t = traceBuilder({ id, title: L('The noon stampede', 'Cơn stampede lúc giữa trưa'), nodes: NODES, links: LINKS, lanes: ['shoppers', 'api', 'redis', 'postgres'] });
  const at = (ms: number) => Math.max(0, ms + LEAD_MS - t.now);

  t.phase(L('Before the expiry', 'Trước khi hết hạn'));
  t.hop('shoppers', 'api', { duration: 1, title: same('GET /api/home'), detail: L('Flash-sale traffic: 800 requests per second, spread over four API instances.', 'Lưu lượng flash sale: 800 yêu cầu mỗi giây, chia cho bốn instance API.') });
  t.hop('api', 'redis', { duration: 1, title: same(`GET ${KEY} → "[{…24 products…}]"`), detail: L('A hit: Redis answers from memory and PostgreSQL is not involved.', 'Một lượt hit: Redis trả lời từ bộ nhớ và PostgreSQL không phải làm gì.') });
  t.hop('api', 'shoppers', { duration: 1, title: same('200 OK'), detail: say('About {ms} ms end to end inside the data centre.', 'Khoảng {ms} ms từ đầu đến cuối bên trong trung tâm dữ liệu.', { ms: HIT_MS }), status: 'success' });

  t.phase(L('The key expires', 'Key hết hạn'));
  t.local('redis', {
    wait: at(0),
    title: say('{key} expires at {clock}', '{key} hết hạn lúc {clock}', { key: KEY, clock: expiryClock(run, 0) }),
    detail: say('The key was written with SETEX {key} {ttl} at {filled}. Its TTL has run out, so the next GET returns (nil) on every instance at once.', 'Key được ghi bằng SETEX {key} {ttl} lúc {filled}. TTL của nó đã hết, nên lệnh GET kế tiếp trên mọi instance đều nhận (nil) cùng lúc.', { key: KEY, ttl: run.variant.ttl, filled: wallClock(FILLED_AT, 0) }),
  });
  t.hop('api', 'redis', { wait: at(0), duration: 1, title: same(`GET ${KEY} → (nil)`), detail: L('The first request after the expiry misses.', 'Yêu cầu đầu tiên sau khi hết hạn bị miss.') });
  if (run.variant.singleFlight) {
    t.hop('api', 'redis', {
      duration: 1,
      title: same(`SET ${LOCK} 7f3a… NX PX 5000 → OK`),
      detail: L('This request wins the per-key lock and becomes the only one allowed to rebuild the entry. Every request that misses after it gets (nil) from the SET NX, sleeps 50 ms and reads the cache again.', 'Yêu cầu này giành được khoá theo key và trở thành yêu cầu duy nhất được phép dựng lại entry. Mọi yêu cầu bị miss sau nó đều nhận (nil) từ SET NX, ngủ 50 ms rồi đọc lại cache.'),
    });
  }
  t.hop('api', 'postgres', { duration: 1, title: L('SELECT featured products', 'SELECT các sản phẩm nổi bật'), detail: say('Cache-aside falls back to the database: {sql}', 'Cache-aside quay về cơ sở dữ liệu: {sql}', { sql: FEATURED_SQL }) });

  t.phase(run.variant.singleFlight ? L('One rebuild', 'Một lượt dựng lại') : L('Everyone rebuilds', 'Ai cũng dựng lại'));
  let previous = '';
  const events: { ms: number; kind: 'snap' | 'fatal' | 'timeout' | 'refill'; snap?: Snapshot }[] = [
    ...run.snapshots.map((snap) => ({ ms: snap.t, kind: 'snap' as const, snap })),
    ...(run.firstFatal !== null ? [{ ms: run.firstFatal, kind: 'fatal' as const }] : []),
    ...(run.firstTimeout !== null ? [{ ms: run.firstTimeout, kind: 'timeout' as const }] : []),
    ...(run.refilledAt !== null ? [{ ms: run.refilledAt, kind: 'refill' as const }] : []),
  ].sort((a, b) => a.ms - b.ms);
  for (const event of events) {
    if (event.kind === 'fatal') {
      t.hop('postgres', 'api', {
        wait: at(event.ms),
        status: 'error',
        title: same('FATAL: sorry, too many clients already'),
        detail: say('{ms} ms in, a pool tries to open one more connection and PostgreSQL refuses it (SQLSTATE 53300): every non-reserved slot of max_connections is taken. The API answers 500.', 'Sau {ms} ms, một pool cố mở thêm kết nối và PostgreSQL từ chối (SQLSTATE 53300): mọi slot không dành riêng của max_connections đã kín. API trả về 500.', { ms: event.ms }),
      });
    } else if (event.kind === 'timeout') {
      t.local('api', {
        wait: at(event.ms),
        status: 'error',
        title: same('Error: timeout exceeded when trying to connect'),
        detail: say('{ms} ms in, a request has waited {limit} ms for a free connection from its pool and gives up. The API answers 503.', 'Sau {ms} ms, một yêu cầu đã chờ {limit} ms để có kết nối rảnh trong pool và bỏ cuộc. API trả về 503.', { ms: event.ms, limit: POOL_TIMEOUT_MS }),
      });
    } else if (event.kind === 'refill') {
      t.hop('api', 'redis', {
        wait: at(event.ms),
        title: same(`SETEX ${KEY} ${run.variant.ttl} "[{…}]"`),
        detail: say('{ms} ms in, the first query finally finishes and the entry is back. New requests hit again, but every request that already missed still runs its own copy of the query.', 'Sau {ms} ms, query đầu tiên cuối cùng cũng xong và entry đã trở lại. Các yêu cầu mới lại hit, nhưng mọi yêu cầu đã miss trước đó vẫn chạy bản query của riêng nó.', { ms: event.ms }),
        status: 'success',
      });
    } else if (event.snap) {
      const s = event.snap;
      const signature = `${s.running}|${s.queued}|${s.fatal}|${s.timeouts}|${s.cached}`;
      if (signature === previous) continue;
      previous = signature;
      const busy = s.running > CORES;
      t.local('postgres', {
        wait: at(event.ms),
        status: busy || s.queued > 0 ? 'error' : 'info',
        title: say('+{t} ms: {n} queries running', '+{t} ms: {n} query đang chạy', { t: s.t, n: s.running }),
        detail: busy
          ? say('{n} identical queries share {cores} cores, so each one runs about {x}× slower than alone. The more requests miss, the longer the key stays empty.', '{n} query giống hệt nhau chia nhau {cores} core, nên mỗi query chạy chậm hơn khoảng {x} lần so với khi chạy một mình. Càng nhiều yêu cầu miss thì key càng trống lâu.', { n: s.running, cores: CORES, x: decimal(Math.round((s.running / CORES) * 10) / 10) })
          : say('{n} queries running, {q} requests waiting for a connection.', '{n} query đang chạy, {q} yêu cầu đang chờ kết nối.', { n: s.running, q: s.queued }),
        state: [snapshotPanel(run, s)],
      });
    }
  }

  const errors = run.fatal + run.timeouts;
  const ok = errors === 0 && run.p99 < P99_TARGET_MS;
  t.phase(L('Result', 'Kết quả'));
  t.local('api', {
    wait: 1,
    status: ok ? 'success' : 'error',
    title: L('Ten seconds after the expiry', 'Mười giây sau khi hết hạn'),
    detail: join(
      say('{n} requests: {e} errors (500: {f}, 503: {to}), p50 {p50} ms, p99 {p99} ms. PostgreSQL ran the featured query {q} times for a result that only needed computing once.', '{n} yêu cầu: {e} lỗi (500: {f}, 503: {to}), p50 {p50} ms, p99 {p99} ms. PostgreSQL đã chạy query sản phẩm nổi bật {q} lần cho một kết quả chỉ cần tính một lần.', { n: run.requests, e: errors, f: run.fatal, to: run.timeouts, p50: run.p50, p99: run.p99, q: run.dbQueries }),
    ),
    state: [
      {
        id: 'result',
        title: L('After the expiry', 'Sau khi hết hạn'),
        rows: [
          { label: L('requests', 'yêu cầu'), value: String(run.requests) },
          { label: '5xx', value: String(errors), changed: errors > 0 },
          { label: L('p99 latency', 'độ trễ p99'), value: `${run.p99} ms`, changed: run.p99 >= P99_TARGET_MS },
          { label: L('featured queries in PostgreSQL', 'query sản phẩm nổi bật trong PostgreSQL'), value: String(run.dbQueries), changed: run.dbQueries > 1 },
          { label: L('peak queries running', 'số query chạy cùng lúc, lúc cao nhất'),value: String(run.peak.active) },
        ],
      },
    ],
  });
  return t.build(
    {
      ok,
      code: ok ? 'absorbed' : 'stampede',
      summary: say('{e} errors, p99 {p99} ms, {q} copies of the same query.', '{e} lỗi, p99 {p99} ms, {q} bản sao của cùng một query.', { e: errors, p99: run.p99, q: run.dbQueries }),
    },
    { errors, fatal: run.fatal, timeouts: run.timeouts, p99: run.p99, dbQueries: run.dbQueries },
  );
}

// --- Diagnostics ---------------------------------------------------------------------------

function errorLog(run: StampedeRun): string {
  const lines = [
    run.fatal > 0 ? `${String(run.fatal).padStart(7)} error: sorry, too many clients already` : '',
    run.timeouts > 0 ? `${String(run.timeouts).padStart(7)} Error: timeout exceeded when trying to connect` : '',
  ].filter(Boolean);
  return [`$ grep -h ERROR /var/log/home-api/api-*.log | grep '${expiryClock(run, 0).slice(0, 5)}' | cut -d' ' -f4- | sort | uniq -c | sort -rn`, ...(lines.length > 0 ? lines : ['(no output)'])].join('\n');
}

function requestStats(run: StampedeRun): string {
  const rows = [
    `${wallClock(FILLED_AT + run.expiresAfter - 1, 0).slice(0, 8)}  ${String(RPS).padStart(8)}  ${'0'.padStart(5)}  ${`${HIT_MS} ms`.padStart(8)}  ${'0'.padStart(9)}`,
    ...run.perSecond.map((row) => `${expiryClock(run, row.second * 1000).slice(0, 8)}  ${String(row.requests).padStart(8)}  ${String(row.errors).padStart(5)}  ${`${row.p99} ms`.padStart(8)}  ${String(row.queries).padStart(9)}`),
  ];
  return [`$ req-stats --route /api/home --from ${wallClock(FILLED_AT + run.expiresAfter - 1, 0).slice(0, 8)} --step 1s`, 'second    requests    5xx       p99  db queries', ...rows].join('\n');
}

function ttlNow(run: StampedeRun): string {
  // Run two minutes and five seconds after the incident began.
  const elapsed = 125;
  const refilled = (run.refilledAt ?? 0) / 1000;
  const left = Math.max(0, Math.ceil(run.variant.ttl - (elapsed - refilled)));
  return [
    `$ redis-cli TTL ${KEY}`,
    `(integer) ${left}`,
    `$ grep -n "${KEY}" src/home/featured.ts`,
    `18:  const cached = await redis.get('${KEY}');`,
    `27:  await redis.setex('${KEY}', ${run.variant.ttl}, JSON.stringify(rows));`,
  ].join('\n');
}

function keyspace(run: StampedeRun): string {
  return [`$ redis-cli INFO stats | grep -E 'keyspace_(hits|misses)'   # delta over the 10 s after ${expiryClock(run, 0).slice(0, 8)}`, `keyspace_hits:${run.redisHits}`, `keyspace_misses:${run.redisMisses}`].join('\n');
}

function activity(run: StampedeRun): string {
  const rows: (string | number)[][] = [
    ['home-api', 'active', `${FEATURED_SQL.slice(0, 44)}…`, run.peak.active],
    ...(run.peak.idle > 0 ? [['home-api', 'idle', 'SELECT 1', run.peak.idle]] : []),
    ['order-worker', 'idle', 'COMMIT', OTHER_CONNECTIONS['order-worker']],
    ['metabase', 'idle', 'SELECT 1', OTHER_CONNECTIONS.metabase],
  ];
  return [
    `-- sampled at ${expiryClock(run, run.peak.at)}`,
    "=# SELECT application_name, state, left(query, 45) AS query, count(*) FROM pg_stat_activity WHERE backend_type = 'client backend' GROUP BY 1, 2, 3 ORDER BY 4 DESC;",
    psqlTable(['application_name', 'state', 'query', 'count'], rows),
  ].join('\n');
}

function limits(run: StampedeRun): string {
  return [
    '=# SHOW max_connections;',
    psqlTable(['max_connections'], [[String(run.variant.maxConnections)]]),
    '=# SHOW superuser_reserved_connections;',
    psqlTable(['superuser_reserved_connections'], [[String(RESERVED)]]),
    '$ grep -E "^(max|connectionTimeoutMillis)" /etc/home-api/pool.conf',
    `max=${run.variant.pool}`,
    `connectionTimeoutMillis=${POOL_TIMEOUT_MS}`,
  ].join('\n');
}

// --- Challenge -----------------------------------------------------------------------------

const FEEDBACK: Record<StampedeFix, (run: StampedeRun) => LocalizedText> = {
  'bigger-pool': (run) =>
    say(
      'Nothing changes: {f} requests still fail with “too many clients”. The pools never reached 25 connections in the first place; PostgreSQL ran out of slots first. A bigger pool only lets the API ask for connections the server cannot give.',
      'Không có gì thay đổi: vẫn có {f} yêu cầu lỗi “too many clients”. Ngay từ đầu các pool chưa bao giờ chạm tới 25 kết nối; PostgreSQL đã hết slot trước. Pool lớn hơn chỉ khiến API xin những kết nối mà máy chủ không thể cấp.',
      { f: run.fatal },
    ),
  'max-connections': (run) =>
    say(
      'The “too many clients” errors are gone, but now {n} identical queries fight over 8 cores and the pools queue the rest: {to} requests time out with 503 and p99 is {p99} ms. More connections to a saturated database is more contention, not more capacity.',
      'Lỗi “too many clients” đã hết, nhưng giờ {n} query giống hệt nhau giành nhau 8 core và các pool xếp hàng phần còn lại: {to} yêu cầu hết thời gian chờ với mã 503 và p99 là {p99} ms. Thêm kết nối vào một cơ sở dữ liệu đã quá tải chỉ là thêm tranh chấp, không phải thêm năng lực.',
      { n: run.peak.active, to: run.timeouts, p99: run.p99 },
    ),
  'longer-ttl': (run) =>
    say(
      'The key now lives an hour, so the stampede happens at {clock} instead, with the same {e} errors. A longer TTL makes the event rarer (and the data staler); it does not change what happens when the key expires under load.',
      'Giờ key sống một giờ, nên stampede xảy ra vào lúc {clock}, với cùng {e} lỗi. TTL dài hơn khiến sự cố hiếm hơn (và dữ liệu cũ hơn); nó không thay đổi điều xảy ra khi key hết hạn giữa lúc tải cao.',
      { clock: expiryClock(run, 0).slice(0, 8), e: run.fatal + run.timeouts },
    ),
  'ttl-jitter': (run) =>
    say(
      'Jitter spreads out the expiry of many keys written at the same time. Here there is one hot key: it still expires at a single instant ({clock}) and {e} requests fail exactly as before.',
      'Jitter giãn thời điểm hết hạn của nhiều key được ghi cùng lúc. Ở đây chỉ có một key nóng: nó vẫn hết hạn vào một thời điểm duy nhất ({clock}) và {e} yêu cầu lỗi y như trước.',
      { clock: expiryClock(run, 0).slice(0, 8), e: run.fatal + run.timeouts },
    ),
  'single-flight': (run) =>
    say(
      'Only the request that wins SET NX rebuilds the entry; the others wait {poll} ms and read the cache again. PostgreSQL runs the query {q} time, nothing fails, and p99 stays at {p99} ms.',
      'Chỉ yêu cầu thắng SET NX mới dựng lại entry; các yêu cầu khác chờ {poll} ms rồi đọc lại cache. PostgreSQL chạy query {q} lần, không gì lỗi, và p99 chỉ {p99} ms.',
      { poll: POLL_MS, q: run.dbQueries, p99: run.p99 },
    ),
};

const FIX_IDS = Object.keys(FEEDBACK) as StampedeFix[];

export const noonStampede: ChallengeDefinition = {
  brief: L(
    'The flash sale started at noon and the home page has been flaky ever since. At 12:05:00 the API returned a burst of 500 errors that lasted about a second; on-call restarted nothing and it went away on its own. Engineers suspect it will happen again. The home page is served by four instances of the home API, each with a node-postgres pool, and caches the featured products in Redis with cache-aside.',
    'Flash sale bắt đầu lúc giữa trưa và trang chủ chập chờn từ đó tới giờ. Lúc 12:05:00 API trả về một loạt lỗi 500 kéo dài chừng một giây; người trực không khởi động lại gì cả và lỗi tự biến mất. Các kỹ sư nghi rằng nó sẽ còn lặp lại. Trang chủ do bốn instance của API trang chủ phục vụ, mỗi instance có một pool node-postgres, và cache danh sách sản phẩm nổi bật trong Redis theo mẫu cache-aside.',
  ),
  objective: L('When the featured-products key expires under full sale traffic, no request fails and p99 latency stays under 500 ms.', 'Khi key sản phẩm nổi bật hết hạn giữa lúc lưu lượng flash sale cao nhất, không yêu cầu nào lỗi và độ trễ p99 dưới 500 ms.'),
  symptom: () => stampedeTrace(runStampede(), 'backend-stampede'),
  diagnostics: [
    { id: 'errors', label: L('Count the API errors at 12:05', 'Đếm lỗi của API lúc 12:05'), command: "grep -h ERROR /var/log/home-api/api-*.log | … | uniq -c", run: () => errorLog(runStampede()) },
    { id: 'req-stats', label: L('Requests, errors and p99 per second', 'Số yêu cầu, lỗi và p99 theo từng giây'), command: 'req-stats --route /api/home --step 1s', run: () => requestStats(runStampede()) },
    { id: 'keyspace', label: L('Redis hits and misses during the burst', 'Hit và miss của Redis trong đợt lỗi'), command: "redis-cli INFO stats | grep keyspace", run: () => keyspace(runStampede()) },
    { id: 'ttl', label: L('Time left on the cached key now', 'Thời gian còn lại của key trong cache lúc này'), command: `redis-cli TTL ${KEY}`, run: () => ttlNow(runStampede()) },
    { id: 'activity', label: L('What PostgreSQL was doing at the peak', 'PostgreSQL đang làm gì lúc cao điểm'), command: 'SELECT … FROM pg_stat_activity GROUP BY …', run: () => activity(runStampede()) },
    { id: 'limits', label: L('Connection limits', 'Giới hạn kết nối'), command: 'SHOW max_connections;', run: () => limits(runStampede()) },
  ],
  fixes: [
    { id: 'bigger-pool', label: L('Raise each API pool from 25 to 50 connections', 'Tăng pool của mỗi API từ 25 lên 50 kết nối') },
    { id: 'max-connections', label: L('Raise PostgreSQL max_connections from 100 to 300', 'Tăng max_connections của PostgreSQL từ 100 lên 300') },
    { id: 'longer-ttl', label: L('Raise the TTL of home:featured from 5 minutes to 1 hour', 'Tăng TTL của home:featured từ 5 phút lên 1 giờ') },
    { id: 'ttl-jitter', label: L('Add 0–60 s of random jitter to the TTL', 'Cộng thêm 0–60 giây jitter ngẫu nhiên vào TTL') },
    {
      id: 'single-flight',
      label: L('On a miss, rebuild only under a per-key lock (SET NX PX); others wait and re-read', 'Khi miss, chỉ dựng lại khi giữ khoá theo key (SET NX PX); các yêu cầu khác chờ rồi đọc lại'),
    },
  ],
  attempt(fixId) {
    const fix = FIX_IDS.find((id) => id === fixId);
    const run = runStampede(fix);
    const trace = stampedeTrace(run, `backend-stampede-${fix ?? 'none'}`);
    return { solved: trace.outcome.ok, trace, feedback: fix ? FEEDBACK[fix](run) : L('Nothing changed.', 'Không có gì thay đổi.') };
  },
  hints: [
    L('The burst came exactly five minutes after the sale started, and stopped by itself. What in this system has a five-minute lifetime?', 'Đợt lỗi tới đúng năm phút sau khi flash sale bắt đầu, rồi tự dừng. Thứ gì trong hệ thống này có vòng đời năm phút?'),
    L('Compare keyspace_misses with the number of featured queries PostgreSQL ran. How many of those queries were actually needed?', 'So sánh keyspace_misses với số lần PostgreSQL chạy query sản phẩm nổi bật. Thật sự cần bao nhiêu lần trong số đó?'),
    L('Connection limits are where it breaks, not why. Look for a fix that makes the other requests wait for the first rebuild instead of repeating it.', 'Giới hạn kết nối là nơi hệ thống gãy, không phải lý do nó gãy. Hãy tìm cách khiến các yêu cầu khác chờ lượt dựng lại đầu tiên thay vì lặp lại nó.'),
  ],
  solution: L(
    'A cache stampede. `home:featured` was written with `SETEX … 300` when the sale began, so at 12:05:00 it expired while 800 requests per second were arriving. Cache-aside has no coordination: every request that missed before the first rebuild finished ran the same 120 ms query. Eight cores shared between dozens of copies made each copy many times slower, which kept the key empty even longer, and once the API held every non-reserved slot of `max_connections`, new connections were refused with `FATAL: sorry, too many clients already`. Bigger pools or a higher `max_connections` only move the failure; a longer TTL or jitter only moves the moment. The fix is to let one request rebuild: `SET lock:home:featured <token> NX PX 5000`, rebuild, `SETEX`, release the lock; everyone else waits briefly and re-reads (or is served the previous value). Refreshing hot keys shortly before they expire achieves the same.',
    'Một cơn cache stampede. `home:featured` được ghi bằng `SETEX … 300` khi flash sale bắt đầu, nên lúc 12:05:00 nó hết hạn đúng lúc 800 yêu cầu mỗi giây đang đổ về. Cache-aside không có cơ chế phối hợp: mọi yêu cầu bị miss trước khi lượt dựng lại đầu tiên xong đều chạy cùng một query 120 ms. Tám core chia cho hàng chục bản sao khiến mỗi bản chạy chậm đi nhiều lần, làm key càng trống lâu hơn, và khi API đã chiếm hết mọi slot không dành riêng của `max_connections`, các kết nối mới bị từ chối với `FATAL: sorry, too many clients already`. Pool lớn hơn hay `max_connections` cao hơn chỉ dời chỗ hỏng; TTL dài hơn hay jitter chỉ dời thời điểm. Cách sửa là chỉ cho một yêu cầu dựng lại: `SET lock:home:featured <token> NX PX 5000`, dựng lại, `SETEX`, nhả khoá; mọi yêu cầu khác chờ một chút rồi đọc lại (hoặc nhận giá trị cũ). Làm mới các key nóng ngay trước khi chúng hết hạn cũng cho kết quả tương tự.',
  ),
};
