import { L, same, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type ChallengeDefinition, type StatePanel, type Trace, type TraceLink, type TraceNode } from '@techverse/lab-engine';
import { psqlTable } from '../../psql';
import { decimal, digits, say } from '../../text';
import { seeded, terminal } from '../kafka-junction/kafka';
import { duration, durationText, percentText } from '../microservice-district/services';
import { arrivalTimes, average, countAt, exponential, latency, percentile, replay, type Served, type Work } from './engine';

/**
 * `GET /api/orders?shop=…` on a wholesale marketplace: the 20 newest orders of
 * one shop, out of a table with 12 million. The only useful index is on
 * `created_at`, so PostgreSQL walks it backwards and throws away everybody
 * else's orders until it has found 20. Busy shops are quick, small, new and
 * closed ones are not, and the slow queries occupy the database for everyone.
 *
 * The table, the shops and ten minutes of requests are generated from a seed.
 * For each request a miniature planner picks the cheapest path from the same
 * statistics PostgreSQL keeps, and the rows that path really has to read
 * decide how long it takes. The replay then adds waiting and shared cores.
 *
 * Simplified: the planner knows one path per index and has exact statistics;
 * reading a row costs a fixed time and the table is in memory; other
 * statements appear in `pg_stat_statements` but do not compete for the CPU;
 * the pods' own work is a fixed time per request.
 */

export type HistoryFix = 'bigger-pool' | 'faster-json' | 'statement-timeout' | 'shop-index' | 'shop-time-index';

type Index = 'orders_created_at_idx' | 'orders_shop_id_idx' | 'orders_shop_id_created_at_idx';

interface Variant {
  /** `pool_max_conns` in each pod. */
  pool: number;
  /** The hand-written encoder instead of `encoding/json`. */
  fastJson: boolean;
  statementMs?: number;
  indexes: Index[];
}

/** pgxpool's default is the greater of 4 and the number of CPUs; these pods have two. */
const BASE: Variant = { pool: 4, fastJson: false, indexes: ['orders_created_at_idx'] };
const VARIANTS: Record<HistoryFix, Variant> = {
  'bigger-pool': { ...BASE, pool: 20 },
  'faster-json': { ...BASE, fastJson: true },
  'statement-timeout': { ...BASE, statementMs: 500 },
  'shop-index': { ...BASE, indexes: [...BASE.indexes, 'orders_shop_id_idx'] },
  'shop-time-index': { ...BASE, indexes: [...BASE.indexes, 'orders_shop_id_created_at_idx'] },
};

const PODS = 4;
const CORES = 8;
const CONTENTION = 0.006;
const RATE = 60;
const WINDOW_MS = 600_000;
const PAGE = 20;
export const P99_LIMIT = 100;
export const ERROR_LIMIT = 0.001;

/** A request's own CPU time in the pod: building JSON, and everything else. */
const JSON_MS = 2.3;
const APP_MS = 1.2;
const DB_ROUND_TRIP_MS = 0.2;

// --- The table -----------------------------------------------------------------------------

type Kind = 'busy' | 'regular' | 'small' | 'new' | 'closed';

const KINDS: { kind: Kind; shops: number; orders: (random: () => number) => number; share: number }[] = [
  { kind: 'busy', shops: 25, orders: () => 120_000, share: 0.4 },
  { kind: 'closed', shops: 40, orders: () => 60_000, share: 0.02 },
  { kind: 'regular', shops: 1_000, orders: () => 4_000, share: 0.44 },
  { kind: 'small', shops: 26_000, orders: (random) => 60 + Math.floor(random() * 81), share: 0.115 },
  { kind: 'new', shops: 2_000, orders: (random) => 3 + Math.floor(random() * 13), share: 0.025 },
];
const HISTORY_DAYS = 730;
/** The closed shops placed their last order this many days ago. */
const CLOSED_DAYS = 240;

interface Shop {
  id: number;
  kind: Kind;
  orders: number;
}

const SHOPS: Shop[] = (() => {
  const random = seeded(20_261_224);
  return KINDS.flatMap(({ kind, shops, orders }) => Array.from({ length: shops }, () => ({ kind, orders: orders(random) }))).map((shop, index) => ({ ...shop, id: 101 + index }));
})();

export const ROWS = SHOPS.reduce((sum, shop) => sum + shop.orders, 0);
const HEAP_PAGES = Math.ceil(ROWS / 100);
const LEAF_PAGES = Math.ceil(ROWS / 366);

/** `default_statistics_target = 100`: the 100 most common shops are known by name, all others share one average. */
const COMMON = new Set(
  [...SHOPS]
    .sort((a, b) => b.orders - a.orders || a.id - b.id)
    .slice(0, 100)
    .map((shop) => shop.id),
);
const REST = (ROWS - SHOPS.filter((shop) => COMMON.has(shop.id)).reduce((sum, shop) => sum + shop.orders, 0)) / (SHOPS.length - COMMON.size);
export const estimatedRows = (shop: Shop): number => Math.round(COMMON.has(shop.id) ? shop.orders : REST);

// --- The planner ---------------------------------------------------------------------------

/** PostgreSQL's default cost constants. */
const COST = { seqPage: 1, randomPage: 4, tuple: 0.01, indexTuple: 0.005, operator: 0.0025 };
/** What reading really costs in this model, in milliseconds per row. */
const IN_ORDER_MS = 0.000_15;
const SCATTERED_MS = 0.001;
const DESCEND_MS = 0.05;

/** Reading the whole table and sorting. It loses for every shop here, so `choosePath` leaves it out; the test checks that. */
export const SEQ_SCAN_COST = HEAP_PAGES * COST.seqPage + ROWS * (COST.tuple + COST.operator);

interface Path {
  path: Index;
  /** Estimated cost of the whole node and of the LIMIT on top of it. */
  nodeCost: number;
  limitCost: number;
}

/** Walking the whole of `created_at`, whose order matches the order of the table. */
const FULL_WALK = LEAF_PAGES * COST.randomPage + COST.randomPage + HEAP_PAGES * COST.seqPage + ROWS * (COST.indexTuple + COST.tuple + COST.operator);

export function choosePath(shop: Shop, indexes: Index[]): Path {
  const rows = estimatedRows(shop);
  const fraction = Math.min(1, PAGE / rows);
  const scattered = Math.min(rows, HEAP_PAGES) * COST.randomPage + rows * (COST.indexTuple + COST.tuple);
  const sort = rows * Math.log2(2 * PAGE) * 2 * COST.operator;
  // The planner assumes that a shop's orders are spread evenly over time, so it expects to find 20 after 20/rows of the walk.
  const paths: Path[] = [{ path: 'orders_created_at_idx', nodeCost: FULL_WALK, limitCost: FULL_WALK * fraction }];
  if (indexes.includes('orders_shop_id_idx')) paths.push({ path: 'orders_shop_id_idx', nodeCost: scattered, limitCost: scattered + sort });
  if (indexes.includes('orders_shop_id_created_at_idx')) paths.push({ path: 'orders_shop_id_created_at_idx', nodeCost: scattered, limitCost: COST.randomPage + scattered * fraction });
  return paths.reduce((best, path) => (path.limitCost < best.limitCost ? path : best));
}

export interface Request {
  shop: Shop;
  /** Rows between the newest order in the table and this shop's 20th newest, or the whole table if it has fewer. */
  walk: number;
}

/** Rows the chosen path reads, and how long that takes on an idle core. */
export function readRows(request: Request, path: Path['path']): { rows: number; ms: number } {
  switch (path) {
    case 'orders_created_at_idx':
      return { rows: request.walk, ms: DESCEND_MS + request.walk * IN_ORDER_MS };
    case 'orders_shop_id_idx':
      return { rows: request.shop.orders, ms: DESCEND_MS + request.shop.orders * SCATTERED_MS };
    case 'orders_shop_id_created_at_idx': {
      const rows = Math.min(PAGE, request.shop.orders);
      return { rows, ms: DESCEND_MS + rows * SCATTERED_MS };
    }
  }
}

// --- Ten minutes of traffic ----------------------------------------------------------------

const TRAFFIC: { at: number; request: Request }[] = (() => {
  const random = seeded(77);
  const byKind = new Map(KINDS.map(({ kind }) => [kind, SHOPS.filter((shop) => shop.kind === kind)]));
  return arrivalTimes(RATE, 0, WINDOW_MS, random).map((at) => {
    let draw = random();
    const { kind } = KINDS.find(({ share }) => (draw -= share) < 0) ?? (KINDS[0] as (typeof KINDS)[number]);
    const shops = byKind.get(kind) as Shop[];
    const shop = shops[Math.floor(random() * shops.length)] as Shop;
    // Twenty random gaps between the shop's orders. A closed shop has all of them behind the last 240 days.
    let gaps = 0;
    for (let i = 0; i < PAGE; i += 1) gaps += exponential(1, random);
    const newer = shop.kind === 'closed' ? (ROWS * CLOSED_DAYS) / HISTORY_DAYS : 0;
    const walk = shop.orders < PAGE ? ROWS : Math.min(ROWS, Math.round(newer + ((ROWS - newer) * gaps) / shop.orders));
    return { at, request: { shop, walk } };
  });
})();

interface Answer {
  request: Request;
  served: Served;
  /** What the shop owner waits: the pod's own work, the pool and the database. */
  ms: number;
}

export interface HistoryRun {
  variant: Variant;
  answers: Answer[];
  busyCores: number;
  mean: number;
  p50: number;
  p95: number;
  p99: number;
  max: number;
  errorShare: number;
  /** Share of requests that found no free connection. */
  waitedShare: number;
  meanExec: number;
}

const memo = new Map<string, HistoryRun>();

export function runHistory(fix?: HistoryFix): HistoryRun {
  const key = fix ?? 'none';
  const cached = memo.get(key);
  if (cached) return cached;
  const variant = fix ? VARIANTS[fix] : BASE;
  const work = TRAFFIC.map(({ at, request }, id): Work => {
    const { path } = choosePath(request.shop, variant.indexes);
    return { id, pod: id % PODS, at, ioMs: DB_ROUND_TRIP_MS, cpuMs: readRows(request, path).ms };
  });
  const { served, busyCores } = replay(
    { pods: PODS, pool: variant.pool, maxWaiting: Infinity, waitMs: Infinity, cores: CORES, contention: CONTENTION, ...(variant.statementMs === undefined ? {} : { statementMs: variant.statementMs }) },
    work,
  );
  const own = APP_MS + (variant.fastJson ? 0 : JSON_MS);
  const answers = served.map((item): Answer => ({ request: (TRAFFIC[item.id] as (typeof TRAFFIC)[number]).request, served: item, ms: latency(item) + own }));
  const ok = answers.filter((answer) => answer.served.status === 'ok').map((answer) => answer.ms);
  const run: HistoryRun = {
    variant,
    answers,
    busyCores: average(busyCores.slice(0, WINDOW_MS / 1_000)),
    mean: average(ok),
    p50: percentile(ok, 0.5),
    p95: percentile(ok, 0.95),
    p99: percentile(ok, 0.99),
    max: percentile(ok, 1),
    errorShare: 1 - ok.length / answers.length,
    waitedShare: served.filter((item) => (item.startedAt ?? item.doneAt) > item.at).length / served.length,
    meanExec: average(served.map((item) => item.doneAt - (item.startedAt ?? item.doneAt))),
  };
  memo.set(key, run);
  return run;
}

export function historyVerdict(run: HistoryRun) {
  const fast = run.p99 <= P99_LIMIT;
  const complete = run.errorShare <= ERROR_LIMIT;
  return { ok: fast && complete, fast, complete, code: !complete ? 'cancelled-queries' : !fast ? 'slow-tail' : 'fast-for-everyone' };
}

export function answersOf(run: HistoryRun, kind: Kind): Answer[] {
  return run.answers.filter((answer) => answer.request.shop.kind === kind);
}

// --- EXPLAIN -------------------------------------------------------------------------------

/** A request in the middle of its kind: half of them read more rows, half read fewer. */
function typical(kind: Kind): number {
  const own = TRAFFIC.map((item, id) => ({ id, ...item.request })).filter((item) => item.shop.kind === kind);
  return (own.sort((a, b) => a.walk - b.walk || a.id - b.id)[Math.floor(own.length / 2)] as { id: number }).id;
}
export const TYPICAL: Record<Kind, number> = { busy: typical('busy'), regular: typical('regular'), small: typical('small'), new: typical('new'), closed: typical('closed') };
export const requestOf = (kind: Kind): Request => (TRAFFIC[TYPICAL[kind]] as (typeof TRAFFIC)[number]).request;

const historySql = (shop: number | string) => `SELECT id, status, total_cents, created_at FROM orders WHERE shop_id = ${shop} ORDER BY created_at DESC LIMIT ${PAGE}`;

/** `EXPLAIN (ANALYZE, BUFFERS)` for one shop, laid out as PostgreSQL 17 prints it. */
export function explain(request: Request, indexes: Index[]): string[] {
  const { path, nodeCost, limitCost } = choosePath(request.shop, indexes);
  const { rows: read, ms } = readRows(request, path);
  const found = Math.min(PAGE, request.shop.orders);
  const estimate = estimatedRows(request.shop);
  const n = (value: number, places = 2) => value.toFixed(places);
  const node = (name: string, cost: [number, number], planned: number, time: [number, number], rows: number) => `${name}  (cost=${n(cost[0])}..${n(cost[1])} rows=${planned} width=32) (actual time=${n(time[0], 3)}..${n(time[1], 3)} rows=${rows} loops=1)`;
  // The first matching row turns up after about a twentieth of the walk.
  const first = DESCEND_MS / 2 + (ms - DESCEND_MS) / PAGE;
  const buffers = (pages: number) => `Buffers: shared hit=${pages}`;
  const footer = [`Planning Time: ${n(0.118, 3)} ms`, `Execution Time: ${n(ms + 0.021, 3)} ms`];
  const start = 0.43;
  if (path === 'orders_created_at_idx') {
    const pages = 3 + Math.ceil(read / 100) + Math.ceil(read / 366);
    return [
      node('Limit', [start, limitCost], PAGE, [first, ms], found),
      `  ${buffers(pages)}`,
      `  ->  ${node('Index Scan Backward using orders_created_at_idx on orders', [start, nodeCost], estimate, [first - 0.001, ms - 0.005], found)}`,
      `        Filter: (shop_id = ${request.shop.id})`,
      `        Rows Removed by Filter: ${read - found}`,
      `        ${buffers(pages)}`,
      ...footer,
    ];
  }
  if (path === 'orders_shop_id_idx') {
    return [
      node('Limit', [limitCost - 0.05, limitCost], PAGE, [ms - 0.004, ms], found),
      `  ${buffers(read + 3)}`,
      `  ->  ${node('Sort', [limitCost - 0.05, limitCost + 0.51], estimate, [ms - 0.005, ms - 0.003], found)}`,
      '        Sort Key: created_at DESC',
      `        Sort Method: ${read > PAGE * 2 ? 'top-N heapsort  Memory: 27kB' : 'quicksort  Memory: 25kB'}`,
      `        ${buffers(read + 3)}`,
      `        ->  ${node('Index Scan using orders_shop_id_idx on orders', [start, nodeCost], estimate, [DESCEND_MS / 2, ms - 0.01], read)}`,
      `              Index Cond: (shop_id = ${request.shop.id})`,
      `              ${buffers(read + 3)}`,
      ...footer,
    ];
  }
  return [
    node('Limit', [0.56, limitCost], PAGE, [DESCEND_MS / 2, ms], found),
    `  ${buffers(read + 4)}`,
    `  ->  ${node('Index Scan using orders_shop_id_created_at_idx on orders', [0.56, nodeCost], estimate, [DESCEND_MS / 2 - 0.001, ms - 0.003], found)}`,
    `        Index Cond: (shop_id = ${request.shop.id})`,
    `        ${buffers(read + 4)}`,
    ...footer,
  ];
}

const explainCommand = (shop: number) => `psql orders -c "EXPLAIN (ANALYZE, BUFFERS) ${historySql(shop)}"`;
const explainOutput = (request: Request, indexes: Index[]) => psqlTable(['QUERY PLAN'], explain(request, indexes).map((line) => [line]));

// --- Diagnostics (always the system as it is) ----------------------------------------------

const baseline = () => runHistory();

/** The aligned `--opprint` layout of Miller: columns padded to their widest cell, one space apart. */
function pprint(rows: string[][]): string {
  const widths = (rows[0] ?? []).map((_, column) => Math.max(...rows.map((row) => (row[column] ?? '').length)));
  return rows.map((row) => row.map((cell, column) => cell.padEnd(widths[column] ?? 0)).join(' ').trimEnd()).join('\n');
}

const one = (value: number) => value.toFixed(1);

function latencyOutput(run: HistoryRun): string {
  return [
    '$ mlr --ijson --opprint --ofmt %.1f stats1 -a count,mean,p50,p95,p99,max -f ms orders-api.access.json   # the last ten minutes',
    pprint([
      ['ms_count', 'ms_mean', 'ms_p50', 'ms_p95', 'ms_p99', 'ms_max'],
      [String(run.answers.length), one(run.mean), one(run.p50), one(run.p95), one(run.p99), one(run.max)],
    ]),
  ].join('\n');
}

interface ShopStats {
  shop: Shop;
  count: number;
  p50: number;
}

function shopStats(run: HistoryRun): ShopStats[] {
  const byShop = new Map<number, { shop: Shop; ms: number[] }>();
  for (const { request, ms } of run.answers) {
    const entry = byShop.get(request.shop.id) ?? { shop: request.shop, ms: [] };
    entry.ms.push(ms);
    byShop.set(request.shop.id, entry);
  }
  return [...byShop.values()].map(({ shop, ms }) => ({ shop, count: ms.length, p50: percentile(ms, 0.5) }));
}

/** `created_at` of a shop's newest order. */
function lastOrder({ kind }: Shop): string {
  return kind === 'closed' ? '2026-04-28' : kind === 'busy' || kind === 'regular' ? '2026-12-24' : '2026-12-19';
}

function shopsOutput(run: HistoryRun): string {
  const stats = shopStats(run);
  const table = (rows: ShopStats[]) => pprint([['shop_id', 'ms_count', 'ms_p50'], ...rows.map(({ shop, count, p50 }) => [String(shop.id), String(count), one(p50)])]);
  const frequent = stats
    .filter(({ count }) => count >= 10)
    .sort((a, b) => b.p50 - a.p50 || a.shop.id - b.shop.id)
    .slice(0, 4);
  const slowest = [...stats].sort((a, b) => b.p50 - a.p50 || a.shop.id - b.shop.id).slice(0, 4);
  const busiest = [...stats].sort((a, b) => b.count - a.count || a.shop.id - b.shop.id).slice(0, 4);
  const listed = [...new Map([...slowest, ...frequent, ...busiest].map(({ shop }) => [shop.id, shop])).values()].sort((a, b) => a.id - b.id);
  const base = 'mlr --ijson --opprint --ofmt %.1f stats1 -a count,p50 -f ms -g shop_id';
  return [
    `$ ${base} then sort -nr ms_p50 then head -n 4 orders-api.access.json   # slowest`,
    table(slowest),
    `$ ${base} then filter '$ms_count >= 10' then sort -nr ms_p50 then head -n 4 orders-api.access.json   # slowest of those who ask often`,
    table(frequent),
    `$ ${base} then sort -nr ms_count then head -n 4 orders-api.access.json   # who asks most`,
    table(busiest),
    `$ psql orders -c "SELECT shop_id, count(*) AS orders, max(created_at)::date AS last_order FROM orders WHERE shop_id IN (${listed.map((shop) => shop.id).join(', ')}) GROUP BY shop_id ORDER BY shop_id"`,
    psqlTable(['shop_id', 'orders', 'last_order'], listed.map((shop) => [shop.id, shop.orders, lastOrder(shop)])),
  ].join('\n');
}

const PROFILE_S = 30;
/** Where a request spends its CPU time in the pod: self time and time including callees, in milliseconds. */
const PROFILE: [flat: number, cum: number, name: string][] = [
  [0.92, JSON_MS, 'encoding/json.(*encodeState).reflectValue'],
  [0.55, 0.62, 'encoding/json.appendString[go.shape.string]'],
  [0.41, 0.58, 'runtime.mallocgc'],
  [0.33, 0.33, 'internal/runtime/syscall.Syscall6'],
  [0.21, 0.21, 'reflect.Value.Field'],
  [0.12, 0.31, 'github.com/jackc/pgx/v5.(*baseRows).Scan'],
  [0.03, JSON_MS + 0.9, 'main.(*server).orderHistory'],
  [0.02, JSON_MS + APP_MS, 'net/http.(*conn).serve'],
];

/** `go tool pprof -top` on one pod. The profile counts CPU time only: waiting for the database is invisible in it. */
function profileOutput(run: HistoryRun): string {
  const from = 300_000;
  const requests = run.answers.filter(({ served }) => served.pod === 0 && served.at >= from && served.at < from + PROFILE_S * 1_000).length;
  const sampled = (ms: number) => Math.round((requests * ms) / 10) / 100;
  const total = sampled(JSON_MS + APP_MS);
  const share = (value: number) => (value / total >= 0.9995 ? '100%' : `${((value / total) * 100).toFixed(2)}%`);
  const shown = PROFILE.reduce((sum, [flat]) => sum + sampled(flat), 0);
  let sum = 0;
  const rows = PROFILE.map(([flat, cum, name]) => {
    sum += sampled(flat);
    return `${`${sampled(flat).toFixed(2)}s`.padStart(10)} ${share(sampled(flat)).padStart(6)} ${share(sum).padStart(6)} ${`${sampled(cum).toFixed(2)}s`.padStart(10)} ${share(sampled(cum)).padStart(6)}  ${name}`;
  });
  return [
    `$ go tool pprof -top 'http://orders-api-0:6060/debug/pprof/profile?seconds=${PROFILE_S}'`,
    'File: orders-api',
    'Type: cpu',
    `Duration: ${PROFILE_S}.10s, Total samples = ${total.toFixed(2)}s (${((total / (PROFILE_S + 0.1)) * 100).toFixed(2)}%)`,
    `Showing nodes accounting for ${shown.toFixed(2)}s, ${share(shown)} of ${total.toFixed(2)}s total`,
    '      flat  flat%   sum%        cum   cum%',
    ...rows,
  ].join('\n');
}

function poolOutput(run: HistoryRun): string {
  const lines = Array.from({ length: PODS }, (_, pod) => {
    const own = run.answers.filter(({ served }) => served.pod === pod).map(({ served }) => served);
    const waits = own.map((item) => (item.startedAt ?? item.doneAt) - item.at).filter((ms) => ms > 0);
    const { running } = countAt(own, WINDOW_MS - 1_000);
    return JSON.stringify({ max_conns: run.variant.pool, acquired_conns: running, idle_conns: run.variant.pool - running, acquire_count: own.length, empty_acquire_count: waits.length, longest_wait_ms: Math.round(percentile(waits, 1)) });
  });
  return ["$ for i in 0 1 2 3; do curl -s http://orders-api-$i:6060/debug/vars | jq -c .pgxpool; done", ...lines].join('\n');
}

/** Everything else the database did since the statistics were reset: calls in ten minutes and mean time in milliseconds. */
const OTHER_STATEMENTS: { query: string; calls: number; mean: number; max: number }[] = [
  { query: 'SELECT date_trunc($1, created_at) AS day, sum(total_cents) FROM orders WHERE created_at >= $2 GROUP BY 1', calls: 2, mean: 9_412.6, max: 9_655.1 },
  { query: 'SELECT id, name, plan FROM shops WHERE id = $1', calls: RATE * (WINDOW_MS / 1_000), mean: 0.03, max: 1.9 },
  { query: 'INSERT INTO orders (shop_id, status, total_cents) VALUES ($1, $2, $3) RETURNING id', calls: 588, mean: 0.21, max: 6.4 },
];

function statementsOutput(run: HistoryRun): string {
  const times = run.answers.map(({ served }) => served.doneAt - (served.startedAt ?? served.doneAt));
  const mean = average(times);
  const history = { query: historySql('$1').replace(`LIMIT ${PAGE}`, 'LIMIT $2'), calls: times.length, mean, max: percentile(times, 1) };
  const all = [history, ...OTHER_STATEMENTS].map((item) => ({ ...item, total: item.calls * item.mean }));
  const everything = all.reduce((sum, item) => sum + item.total, 0);
  const names = ['calls', 'total_ms', 'pct', 'mean_ms', 'max_ms', 'query'];
  const cells = all.sort((a, b) => b.total - a.total).map((item) => [String(item.calls), item.total.toFixed(0), ((item.total / everything) * 100).toFixed(1), item.mean.toFixed(2), item.max.toFixed(0), item.query]);
  // `numeric` keeps its trailing zeros, so these cells are strings; psql aligns them to the right all the same.
  const widths = names.map((name, column) => Math.max(name.length, ...cells.map((row) => (row[column] ?? '').length)));
  const rows = cells.map((row) => row.map((cell, column) => (names[column] === 'query' ? cell : cell.padStart(widths[column] ?? 0))));
  return [
    '$ psql orders -c "SELECT calls, round(total_exec_time) AS total_ms, round((100 * total_exec_time / sum(total_exec_time) OVER ())::numeric, 1) AS pct, round(mean_exec_time::numeric, 2) AS mean_ms, round(max_exec_time) AS max_ms, query FROM pg_stat_statements ORDER BY total_exec_time DESC LIMIT 4"',
    psqlTable(names, rows),
  ].join('\n');
}

function plansOutput(run: HistoryRun): string {
  return (['busy', 'small'] as const)
    .map((kind) => requestOf(kind))
    .flatMap((request) => [`$ ${explainCommand(request.shop.id)}`, explainOutput(request, run.variant.indexes)])
    .join('\n');
}

const INDEX_SQL: Record<Index, string> = {
  orders_created_at_idx: 'btree (created_at)',
  orders_shop_id_idx: 'btree (shop_id)',
  orders_shop_id_created_at_idx: 'btree (shop_id, created_at DESC)',
};

function tableOutput(run: HistoryRun): string {
  const columns = psqlTable(
    ['Column', 'Type', 'Collation', 'Nullable', 'Default'],
    [
      ['id', 'bigint', '', 'not null', 'generated always as identity'],
      ['shop_id', 'bigint', '', 'not null', ''],
      ['status', 'text', '', 'not null', ''],
      ['total_cents', 'bigint', '', 'not null', ''],
      ['created_at', 'timestamp with time zone', '', 'not null', 'now()'],
    ],
  )
    .split('\n')
    .slice(0, -1);
  return [
    "$ psql orders -c '\\d orders'",
    '                                   Table "public.orders"',
    ...columns,
    'Indexes:',
    '    "orders_pkey" PRIMARY KEY, btree (id)',
    ...run.variant.indexes.map((index) => `    "${index}" ${INDEX_SQL[index]}`),
    'Foreign-key constraints:',
    '    "orders_shop_id_fkey" FOREIGN KEY (shop_id) REFERENCES shops(id)',
    '$ psql orders -Atc "SELECT reltuples::bigint FROM pg_class WHERE relname = \'orders\'"',
    String(ROWS),
  ].join('\n');
}

// --- Trace ---------------------------------------------------------------------------------

function nodesFor(run: HistoryRun): TraceNode[] {
  return [
    { id: 'owner', kind: 'user', label: L('Shop owners', 'Chủ shop'), caption: say('{n} requests/s', '{n} request/giây', { n: RATE }), position: { x: 0, y: 100 } },
    { id: 'api', kind: 'service', label: same(`orders-api ×${PODS}`), caption: say('pgxpool · {n} connections per pod', 'pgxpool · {n} kết nối mỗi pod', { n: run.variant.pool }), position: { x: 260, y: 100 } },
    { id: 'db', kind: 'database', label: same('PostgreSQL 17'), caption: say('{n} cores · orders: 12M rows', '{n} core · orders: 12 triệu dòng', { n: CORES }), position: { x: 540, y: 100 } },
  ];
}

const LINKS: TraceLink[] = [
  { id: 'owner-api', a: 'owner', b: 'api', label: 'HTTPS', logical: true },
  { id: 'api-db', a: 'api', b: 'db', label: 'SQL', logical: true },
];

const spentText = (ms: number): LocalizedText => (ms < 1 ? L('less than 1 ms', 'chưa tới 1 ms') : durationText(ms));
const coresText = (cores: number): LocalizedText => (cores < 0.1 ? L('less than 0.1', 'chưa tới 0,1') : decimal(Math.round(cores * 10) / 10));

const KIND_NAME: Record<Kind, LocalizedText> = {
  busy: L('busy: 120,000 orders', 'đông khách: 120.000 đơn'),
  regular: L('regular: 4,000 orders', 'bình thường: 4.000 đơn'),
  small: L('small: 60 to 140 orders', 'nhỏ: 60 đến 140 đơn'),
  new: L('new: 3 to 15 orders', 'mới mở: 3 đến 15 đơn'),
  closed: L('closed in April: 60,000 orders', 'đóng cửa từ tháng Tư: 60.000 đơn'),
};

function kindsPanel(run: HistoryRun): StatePanel {
  const row = (name: LocalizedText, answers: Answer[]) => {
    const ok = answers.filter(({ served }) => served.status === 'ok').map(({ ms }) => ms);
    return [name, String(answers.length), ok.length === 0 ? '-' : duration(percentile(ok, 0.5)), ok.length === 0 ? '-' : duration(percentile(ok, 0.99)), String(answers.length - ok.length)];
  };
  return {
    id: 'kinds',
    title: L('Ten minutes, by kind of shop', 'Mười phút, theo loại shop'),
    columns: [L('shops', 'loại shop'), L('requests', 'số request'), 'p50', 'p99', L('errors', 'lỗi')],
    rows: [...(Object.keys(KIND_NAME) as Kind[]).map((kind) => row(KIND_NAME[kind], answersOf(run, kind))), row(L('everyone', 'tất cả'), run.answers)],
  };
}

const PATH_TEXT: Record<Path['path'], (vars: { read: LocalizedText; orders: LocalizedText; found: number }) => LocalizedText> = {
  orders_created_at_idx: (vars) => say('The plan walks `orders_created_at_idx` from the newest order backwards and keeps the rows of this shop. It read {read} rows to return {found}.', 'Plan đi ngược `orders_created_at_idx` từ đơn mới nhất và giữ lại các dòng của shop này. Nó đọc {read} dòng để trả về {found}.', vars),
  orders_shop_id_idx: (vars) => say('The plan fetches all {orders} orders of this shop through `orders_shop_id_idx` and sorts them.', 'Plan lấy cả {orders} đơn của shop này qua `orders_shop_id_idx` rồi sắp xếp.', vars),
  orders_shop_id_created_at_idx: (vars) => say('`orders_shop_id_created_at_idx` keeps this shop’s orders side by side, newest first. The plan reads {read} rows and stops.', '`orders_shop_id_created_at_idx` xếp các đơn của shop này cạnh nhau, mới nhất đứng đầu. Plan đọc {read} dòng rồi dừng.', vars),
};

const SCENES: { kind: Kind; phase: LocalizedText; intro: LocalizedText }[] = [
  { kind: 'busy', phase: L('A busy shop', 'Một shop đông khách'), intro: L('Its owner has the page open all day. One order in a hundred belongs to this shop.', 'Chủ shop mở trang này cả ngày. Cứ một trăm đơn thì có một đơn của shop này.') },
  { kind: 'small', phase: L('A small shop', 'Một shop nhỏ'), intro: L('About one order a week, for two years.', 'Khoảng mỗi tuần một đơn, suốt hai năm.') },
  { kind: 'closed', phase: L('A shop that closed in April', 'Một shop đã đóng cửa từ tháng Tư'), intro: L('Once a big one. It is December, and its accountant is collecting the last invoices.', 'Từng là một shop lớn. Đang là tháng Mười hai, và kế toán của họ đi gom những hoá đơn cuối cùng.') },
];

export function historyTrace(run: HistoryRun, id: string): Trace {
  const t = traceBuilder({ id, title: L('Three shops open the same page', 'Ba shop mở cùng một trang'), nodes: nodesFor(run), links: LINKS, lanes: ['owner', 'api', 'db'] });
  const verdict = historyVerdict(run);
  for (const { kind, phase, intro } of SCENES) {
    const answer = run.answers.find(({ served }) => served.id === TYPICAL[kind]) as Answer;
    const { request, served, ms } = answer;
    const { path } = choosePath(request.shop, run.variant.indexes);
    const { rows } = readRows(request, path);
    const waited = (served.startedAt ?? served.doneAt) - served.at;
    const inDatabase = served.doneAt - (served.startedAt ?? served.doneAt);
    const failed = served.status !== 'ok';
    t.phase(phase);
    t.hop('owner', 'api', { duration: 1, title: same(`GET /api/orders?shop=${request.shop.id}`), detail: intro });
    t.hop('api', 'db', {
      wait: Math.round(waited),
      duration: Math.max(1, Math.round(inDatabase)),
      status: failed || ms > P99_LIMIT ? 'error' : 'success',
      title: failed ? L('Cancelled by the server', 'Bị server huỷ') : say('{n} rows read in {ms}', 'Đọc {n} dòng trong {ms}', { n: digits(rows), ms: spentText(inDatabase) }),
      detail: failed
        ? say('`ERROR:  canceling statement due to statement timeout` (SQLSTATE `57014`). The query needed about {ms}, and it was stopped after {limit} ms with nothing to show for it.', '`ERROR:  canceling statement due to statement timeout` (SQLSTATE `57014`). Truy vấn cần khoảng {ms} và bị dừng sau {limit} ms, không trả về được gì.', { ms: durationText(readRows(request, path).ms), limit: run.variant.statementMs ?? 0 })
        : PATH_TEXT[path]({ read: digits(rows), orders: digits(request.shop.orders), found: Math.min(PAGE, request.shop.orders) }),
      state: [terminal(`plan-${kind}`, 'db', L('The plan for this shop', 'Plan cho shop này'), explainCommand(request.shop.id), explainOutput(request, run.variant.indexes).split('\n'))],
    });
    t.hop('api', 'owner', {
      duration: Math.max(1, Math.round(ms - inDatabase - waited)),
      status: failed || ms > P99_LIMIT ? 'error' : 'success',
      title: failed ? same('500 Internal Server Error') : say('200 OK after {ms}', '200 OK sau {ms}', { ms: durationText(ms) }),
      detail: failed ? L('This shop owner gets an error every time, because the same query always needs longer than the limit.', 'Chủ shop này lần nào cũng gặp lỗi, vì cùng truy vấn đó luôn cần lâu hơn giới hạn.') : waited > 1 ? say('Of that, {w} went to waiting for a free connection.', 'Trong đó {w} là chờ kết nối rảnh.', { w: durationText(waited) }) : L('No waiting for a connection this time.', 'Lần này không phải chờ kết nối.'),
    });
  }

  const summary = verdict.ok
    ? say('p50 {p50}, p99 {p99}, no errors. The database uses {cores} of 8 cores for the same traffic.', 'p50 {p50}, p99 {p99}, không có lỗi. Với cùng lưu lượng, cơ sở dữ liệu chỉ dùng {cores} trên 8 core.', { p50: durationText(run.p50), p99: durationText(run.p99), cores: coresText(run.busyCores) })
    : say('p50 {p50}, average {mean}, p99 {p99}, {err} errors. The database keeps {cores} of 8 cores busy.', 'p50 {p50}, trung bình {mean}, p99 {p99}, {err} lỗi. Cơ sở dữ liệu có {cores} trên 8 core luôn bận.', { p50: durationText(run.p50), mean: durationText(run.mean), p99: durationText(run.p99), err: percentText(run.errorShare), cores: coresText(run.busyCores) });
  t.phase(L('Ten minutes, counted up', 'Tổng kết mười phút'));
  t.local('api', { wait: 1_000, status: verdict.ok ? 'success' : 'error', title: verdict.ok ? L('Fast for every shop', 'Nhanh với mọi shop') : L('Fast for some, slow for others', 'Nhanh với người này, chậm với người khác'), detail: summary, state: [kindsPanel(run)] });
  return t.build(
    { ok: verdict.ok, code: verdict.code, summary },
    { p50: Math.round(run.p50), mean: Math.round(run.mean), p99: Math.round(run.p99), errors: Math.round(run.errorShare * 10_000) / 10_000, busyCores: Math.round(run.busyCores * 10) / 10 },
  );
}

// --- Challenge -----------------------------------------------------------------------------

const p50Of = (run: HistoryRun, kind: Kind) =>
  durationText(
    percentile(
      answersOf(run, kind)
        .filter(({ served }) => served.status === 'ok')
        .map(({ ms }) => ms),
      0.5,
    ),
  );

const FEEDBACK: Record<HistoryFix, (run: HistoryRun, before: HistoryRun) => LocalizedText> = {
  'bigger-pool': (run, before) =>
    say(
      'Before, {waited} of the requests waited for a connection; now none does, and the p99 is still {p99} (it was {old}). The queue was a consequence, not the cause: connections are busy because queries read millions of rows. The same work now runs at the same time on the same 8 cores, so a query spends {exec} in the database on average instead of {oldExec}, and the slowest answer took {max}. A bigger pool only helps when the database has idle capacity and requests cannot reach it.',
      'Trước đây {waited} số request phải chờ kết nối; giờ không request nào phải chờ, mà p99 vẫn là {p99} (trước đó là {old}). Hàng đợi là hệ quả chứ không phải nguyên nhân: kết nối bận vì truy vấn đọc hàng triệu dòng. Giờ cùng khối lượng công việc đó chạy đồng thời trên cùng 8 core, nên trung bình một truy vấn nằm trong cơ sở dữ liệu {exec} thay vì {oldExec}, và câu trả lời chậm nhất mất {max}. Pool lớn hơn chỉ có ích khi cơ sở dữ liệu còn sức mà request không với tới được.',
      { waited: percentText(before.waitedShare), p99: durationText(run.p99), old: durationText(before.p99), exec: durationText(run.meanExec), oldExec: durationText(before.meanExec), max: durationText(run.max) },
    ),
  'faster-json': (run, before) =>
    say(
      'The median improves from {p50Old} ms to {p50} ms, and the p99 stays at {p99}. The CPU profile was right that `encoding/json` is the hottest function, but look at its first lines: in 30 s the pod used the CPU for less than 2 s. A CPU profile only shows time spent computing. A slow request here spends its time waiting for PostgreSQL, which that profile cannot show. You made 2.3 ms faster in requests that take two seconds.',
      'Trung vị giảm từ {p50Old} ms xuống {p50} ms, còn p99 vẫn là {p99}. CPU profile nói đúng rằng `encoding/json` là hàm nóng nhất, nhưng hãy nhìn mấy dòng đầu của nó: trong 30 giây, pod dùng CPU chưa tới 2 giây. CPU profile chỉ cho thấy thời gian tính toán. Một request chậm ở đây dành thời gian để chờ PostgreSQL, thứ mà profile ấy không thể hiện được. Bạn vừa làm nhanh hơn 2,3 ms trong những request kéo dài hai giây.',
      { p50Old: decimal(Math.round(before.p50 * 10) / 10), p50: decimal(Math.round(run.p50 * 10) / 10), p99: durationText(run.p99) },
    ),
  'statement-timeout': (run) =>
    say(
      'The database breathes again ({cores} cores busy instead of about 6) and nothing takes longer than about half a second, but {err} of all requests now fail. It is not random bad luck either: new shops and the shops that closed in April get an error every single time, because their query always needs longer than 500 ms. A timeout is a good safety net and worth keeping at a higher value. It limits the damage a slow query does; it does not make the query fast.',
      'Cơ sở dữ liệu thở được trở lại (bận {cores} core thay vì khoảng 6) và không gì kéo dài quá chừng nửa giây, nhưng giờ {err} tổng số request thất bại. Đó cũng không phải xui xẻo ngẫu nhiên: các shop mới và các shop đóng cửa từ tháng Tư lần nào cũng gặp lỗi, vì truy vấn của họ luôn cần hơn 500 ms. Timeout là một tấm lưới an toàn tốt và nên giữ lại với giá trị cao hơn. Nó giới hạn thiệt hại do truy vấn chậm gây ra; nó không làm truy vấn nhanh lên.',
      { cores: coresText(run.busyCores), err: percentText(run.errorShare) },
    ),
  'shop-index': (run) =>
    say(
      'Much better, and not enough: small shops now get their page in {small}, p95 is {p95}, but the p99 is {p99}. This index finds a shop’s orders, though not in time order, so the planner has to fetch all of them and sort. For a shop with 60,000 orders it estimates that this is dearer than walking `orders_created_at_idx`, where it expects to meet 20 matches within a few thousand rows, because it assumes that a shop’s orders are spread evenly over time. The shops that closed in April have none in the last eight months: the walk passes about four million rows first. You need an index in which no guess is necessary.',
      'Tốt hơn nhiều nhưng chưa đủ: các shop nhỏ giờ mở được trang trong {small}, p95 là {p95}, nhưng p99 vẫn là {p99}. Index này tìm được các đơn của một shop nhưng không theo thứ tự thời gian, nên planner phải lấy hết rồi sắp xếp. Với một shop có 60.000 đơn, nó ước lượng cách đó đắt hơn việc đi dọc `orders_created_at_idx`, nơi nó kỳ vọng gặp đủ 20 đơn sau vài nghìn dòng, vì nó giả định đơn của một shop trải đều theo thời gian. Các shop đóng cửa từ tháng Tư không có đơn nào trong tám tháng qua: lượt đi phải vượt qua khoảng bốn triệu dòng trước đã. Bạn cần một index mà planner không phải đoán gì cả.',
      { small: p50Of(run, 'small'), p95: durationText(run.p95), p99: durationText(run.p99) },
    ),
  'shop-time-index': (run, before) =>
    say(
      'p99 went from {old} to {p99}, for every kind of shop. Entries are sorted by shop and, within a shop, newest first, so PostgreSQL goes to the right place, reads 20 rows and stops, however many orders the shop has and however old they are. The database now keeps {cores} of 8 cores busy instead of {oldCores}, and nobody waits for a connection, with the pool still at 4. The price is one more index to update on every insert, and a few hundred megabytes.',
      'p99 giảm từ {old} xuống {p99}, với mọi loại shop. Các mục được xếp theo shop và, trong mỗi shop, đơn mới nhất đứng trước, nên PostgreSQL đi tới đúng chỗ, đọc 20 dòng rồi dừng, bất kể shop có bao nhiêu đơn và chúng cũ tới đâu. Cơ sở dữ liệu giờ chỉ bận {cores} trên 8 core thay vì {oldCores}, và không ai phải chờ kết nối dù pool vẫn là 4. Cái giá là thêm một index phải cập nhật ở mỗi lượt insert, và vài trăm megabyte.',
      { old: durationText(before.p99), p99: durationText(run.p99), cores: coresText(run.busyCores), oldCores: coresText(before.busyCores) },
    ),
};

const FIX_IDS = Object.keys(FEEDBACK) as HistoryFix[];

export const slowForSome: ChallengeDefinition = {
  brief: L(
    'A wholesale marketplace shows every shop its 20 most recent orders. The dashboard looks healthy: the median response is about 12 ms and the pods are nearly idle. Yet support has 40 tickets this week from owners who say that the page “hangs for seconds”, and the team cannot reproduce it with their own test shop. The service is `orders-api`, four Go pods with a `pgxpool` each, on one PostgreSQL 17 server with 8 cores. Three people have three theories: the pool is too small, the JSON encoder is slow, the database needs an index. Measure before you choose.',
    'Một sàn bán sỉ cho mỗi shop xem 20 đơn gần nhất của mình. Dashboard trông khoẻ mạnh: trung vị thời gian phản hồi khoảng 12 ms và các pod gần như ngồi chơi. Vậy mà tuần này bộ phận hỗ trợ nhận 40 ticket từ các chủ shop nói rằng trang “treo mấy giây liền”, còn cả nhóm thì không tái hiện được bằng shop thử nghiệm của mình. Service là `orders-api`, bốn pod Go, mỗi pod một `pgxpool`, dùng chung một máy chủ PostgreSQL 17 có 8 core. Ba người có ba giả thuyết: pool quá nhỏ, bộ mã hoá JSON chậm, cơ sở dữ liệu cần thêm index. Hãy đo trước khi chọn.',
  ),
  objective: L(
    'At the same traffic of 60 requests a second, bring the p99 of the order page under 100 ms with fewer than 0.1 % errors.',
    'Với cùng lưu lượng 60 request mỗi giây, đưa p99 của trang đơn hàng xuống dưới 100 ms và tỉ lệ lỗi dưới 0,1 %.',
  ),
  symptom: () => historyTrace(baseline(), 'backend-perf-order-history'),
  diagnostics: [
    { id: 'latency', label: L('Latency percentiles from the access log', 'Các phân vị độ trễ từ access log'), command: 'mlr … stats1 -a count,mean,p50,p95,p99,max -f ms orders-api.access.json', run: () => latencyOutput(baseline()) },
    { id: 'shops', label: L('The same latencies, shop by shop', 'Cũng độ trễ đó, theo từng shop'), command: 'mlr … stats1 -a count,p50 -f ms -g shop_id orders-api.access.json', run: () => shopsOutput(baseline()) },
    { id: 'profile', label: L('CPU profile of one pod', 'CPU profile của một pod'), command: "go tool pprof -top 'http://orders-api-0:6060/debug/pprof/profile?seconds=30'", run: () => profileOutput(baseline()) },
    { id: 'pool', label: L('Connection pool counters over the last ten minutes', 'Bộ đếm của connection pool trong mười phút qua'), command: 'curl -s http://orders-api-$i:6060/debug/vars | jq -c .pgxpool', run: () => poolOutput(baseline()) },
    { id: 'statements', label: L('What costs the database the most: `pg_stat_statements`', 'Thứ tốn của cơ sở dữ liệu nhiều nhất: `pg_stat_statements`'), command: 'psql orders -c "SELECT calls, total_exec_time, … FROM pg_stat_statements ORDER BY total_exec_time DESC"', run: () => statementsOutput(baseline()) },
    { id: 'plans', label: L('The query plan for a fast shop and for a slow one', 'Query plan cho một shop nhanh và một shop chậm'), command: 'psql orders -c "EXPLAIN (ANALYZE, BUFFERS) SELECT …"', run: () => plansOutput(baseline()) },
    { id: 'table', label: L('The table and its indexes', 'Bảng dữ liệu và các index của nó'), command: "psql orders -c '\\d orders'", run: () => tableOutput(baseline()) },
  ],
  fixes: [
    { id: 'bigger-pool', label: L('Raise `pool_max_conns` from 4 to 20 in every pod', 'Tăng `pool_max_conns` từ 4 lên 20 ở mọi pod') },
    { id: 'faster-json', label: L('Replace `encoding/json`, the hottest code in the CPU profile, with a generated encoder', 'Thay `encoding/json`, đoạn mã nóng nhất trong CPU profile, bằng một encoder sinh sẵn') },
    { id: 'statement-timeout', label: L("Set `statement_timeout = '500ms'` for the API’s role, so that slow queries cannot hog the database", "Đặt `statement_timeout = '500ms'` cho role của API, để truy vấn chậm không chiếm hết cơ sở dữ liệu") },
    { id: 'shop-index', label: L('`CREATE INDEX CONCURRENTLY ON orders (shop_id)`', '`CREATE INDEX CONCURRENTLY ON orders (shop_id)`') },
    { id: 'shop-time-index', label: L('`CREATE INDEX CONCURRENTLY ON orders (shop_id, created_at DESC)`', '`CREATE INDEX CONCURRENTLY ON orders (shop_id, created_at DESC)`') },
  ],
  attempt(fixId) {
    const fix = FIX_IDS.find((id) => id === fixId);
    const run = runHistory(fix);
    const trace = historyTrace(run, `backend-perf-order-history-${fix ?? 'none'}`);
    return { solved: trace.outcome.ok, trace, feedback: fix ? FEEDBACK[fix](run, baseline()) : L('Nothing changed.', 'Không có gì thay đổi.') };
  },
  hints: [
    L('Compare the median with the p99, then group the latencies by shop. What do the slow shops have in common, and what does your test shop have that they lack?', 'So trung vị với p99, rồi nhóm độ trễ theo shop. Các shop chậm có điểm gì chung, và shop thử nghiệm của bạn có gì mà họ không có?'),
    L('In 30 s of wall time, how many seconds of CPU did the pod use? And which statement has the largest `total_ms`, as opposed to the largest `mean_ms`?', 'Trong 30 giây thực, pod đã dùng bao nhiêu giây CPU? Và câu lệnh nào có `total_ms` lớn nhất, chứ không phải `mean_ms` lớn nhất?'),
    L('Both plans use an index. Read `Rows Removed by Filter`. An index for `WHERE a = … ORDER BY b LIMIT n` should lead with `a` and then deliver `b` already sorted, also for a shop with 60,000 old orders.', 'Cả hai plan đều dùng index. Hãy đọc `Rows Removed by Filter`. Một index cho `WHERE a = … ORDER BY b LIMIT n` nên bắt đầu bằng `a` rồi trả về `b` đã xếp sẵn, kể cả với một shop có 60.000 đơn cũ.'),
  ],
  solution: L(
    'The averages hid **two populations**. 84 % of the requests come from shops that order all the time, and their page takes a few milliseconds; the rest come from small, new or closed shops and take from 0.4 s to several seconds. The team’s test shop is a busy one. Both groups run the same statement with the same plan: walk `orders_created_at_idx` backwards, throw away every row that belongs to somebody else, stop at 20 matches. For a busy shop that is some 2,000 rows. For a shop with 100 orders it is over two million, and for one with fewer than 20 it is the whole index, because there is no twentieth match to stop at. **An index in the plan does not mean that the plan is good**; `Rows Removed by Filter` tells you. The order of the investigation is worth keeping. **Percentiles**, then a split by some property of the request, showed who is slow. The **CPU profile** covered only a few percent of the wall time, so the pods were waiting, not computing. **`pg_stat_statements` ordered by total time** put one statement at over 99 % of the load, while ordering by the mean would have pointed at a report that runs twice. **`EXPLAIN (ANALYZE, BUFFERS)`** with the parameters of a slow request, not of your own test account, showed why. The index `(shop_id, created_at DESC)` matches the query: equality column first, then the sort column. B-trees can be read in both directions, so `(shop_id, created_at)` would serve this query just as well; what matters is that `shop_id` comes first. `CREATE INDEX CONCURRENTLY` does not block writes while it builds, but it takes longer, cannot run inside a transaction, and leaves an `INVALID` index behind if it fails. Afterwards, check in `pg_stat_user_indexes` which indexes are still used, keep a `statement_timeout` of a few seconds as a safety net, and add a small and a closed shop to the test data.',
    'Giá trị trung bình đã che mất **hai nhóm khác nhau**. 84 % số request đến từ những shop có đơn liên tục, và trang của họ chỉ mất vài mili giây; phần còn lại đến từ các shop nhỏ, mới hoặc đã đóng cửa và mất từ 0,4 giây tới vài giây. Shop thử nghiệm của nhóm là một shop đông khách. Cả hai nhóm chạy cùng một câu lệnh với cùng một plan: đi ngược `orders_created_at_idx`, bỏ đi mọi dòng của người khác, dừng khi đủ 20 dòng khớp. Với shop đông khách, đó là khoảng 2.000 dòng. Với shop có 100 đơn, đó là hơn hai triệu dòng, còn với shop có dưới 20 đơn thì là toàn bộ index, vì không có dòng khớp thứ hai mươi để dừng lại. **Có index trong plan không có nghĩa là plan tốt**; `Rows Removed by Filter` mới cho bạn biết điều đó. Trình tự điều tra này đáng để ghi nhớ. **Các phân vị**, rồi chia nhỏ theo một thuộc tính của request, cho thấy ai bị chậm. **CPU profile** chỉ chiếm vài phần trăm thời gian thực, nên các pod đang chờ chứ không phải đang tính. **`pg_stat_statements` xếp theo tổng thời gian** chỉ ra một câu lệnh chiếm hơn 99 % tải, trong khi xếp theo trung bình sẽ dẫn bạn tới một báo cáo chỉ chạy hai lần. **`EXPLAIN (ANALYZE, BUFFERS)`** với tham số của một request chậm, chứ không phải của tài khoản thử nghiệm, cho thấy lý do. Index `(shop_id, created_at DESC)` khớp với truy vấn: cột so sánh bằng đứng trước, rồi tới cột sắp xếp. B-tree đọc được theo cả hai chiều, nên `(shop_id, created_at)` cũng phục vụ truy vấn này tốt như vậy; điều quan trọng là `shop_id` đứng đầu. `CREATE INDEX CONCURRENTLY` không chặn lượt ghi trong lúc dựng, nhưng chạy lâu hơn, không chạy được trong transaction, và để lại một index `INVALID` nếu thất bại. Sau đó, hãy xem trong `pg_stat_user_indexes` index nào còn được dùng, giữ một `statement_timeout` vài giây làm lưới an toàn, và thêm một shop nhỏ cùng một shop đã đóng cửa vào dữ liệu thử nghiệm.',
  ),
};
