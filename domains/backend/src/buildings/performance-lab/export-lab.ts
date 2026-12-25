import { L, same } from '@techverse/i18n';
import { traceBuilder, type LabCheckResult, type LabConfig, type LabDefinition, type Trace, type TraceLink, type TraceNode } from '@techverse/lab-engine';
import { decimal, say } from '../../text';
import { flamePanel, type Segment } from './profile';

/**
 * Lab: make one expensive page cheap. Where the time goes is computed from
 * the design: how many queries, how many rows come back, what is encoded and
 * what the collector has to clean up.
 *
 * Simplified: arrivals are random, the two cores share one queue (M/M/2), one
 * collection costs 1 ms of CPU per live megabyte, and the heap may grow to
 * live x (1 + GOGC/100) before the next one.
 */

type Queries = 'per-order' | 'join' | 'batch';

export interface PageDesign {
  queries: Queries;
  parallel: number;
  encoder: 'reflect' | 'generated';
  body: 'buffer' | 'stream';
  gogc: number;
}

const RATE = 40;
const CORES = 2;
const ORDERS = 100;
/** Items and tracking events of one order. */
const ITEMS = 5;
const EVENTS = 4;
/** Requests in progress at the busiest moment. */
const PEAK = 8;
const BASE_LIVE_MB = 90;
export const LIMITS = { latencyMs: 30, cpuPercent: 35, connections: 5, memoryMB: 400 };

export interface PageCost {
  /** CPU-side and waiting segments of one request, without the collector. */
  segments: Segment[];
  queries: number;
  rows: number;
  /** Share of both cores, collector included. */
  cpuPercent: number;
  gcPercent: number;
  cyclesPerSecond: number;
  /** Infinite if more work arrives than the cores can do. */
  latencyMs: number;
  /** Connections in use on average (Little's law). */
  connections: number;
  peakMB: number;
}

export function costOf(design: PageDesign): PageCost {
  const inTurn = (count: number, each: number) => Math.ceil(count / design.parallel) * each;
  const perOrder = design.queries === 'per-order';
  const queries = perOrder ? 1 + 2 * ORDERS : design.queries === 'join' ? 1 : 3;
  // A join of two independent lists returns every item with every event.
  const rows = design.queries === 'join' ? ORDERS * ITEMS * EVENTS : ORDERS * (1 + ITEMS + EVENTS);
  const waitMs = design.queries === 'join' ? 16 : 6 + inTurn(queries - 1, perOrder ? 1.2 : 4);
  /** Time during which connections are busy, however the queries overlap. */
  const busyMs = design.queries === 'join' ? 16 : 6 + (queries - 1) * (perOrder ? 1.2 : 4);
  const decodeMs = (rows * (design.queries === 'join' ? 5 : 2)) / 1_000;
  const segments: Segment[] = [
    { stack: ['export.Handler', 'store.Query'], cpuMs: 1 + 0.04 * queries, waitMs },
    { stack: ['export.Handler', 'store.scanRows'], cpuMs: decodeMs, waitMs: 0 },
    { stack: ['export.Handler', design.encoder === 'reflect' ? 'encoding/json.Marshal' : 'export.appendJSON'], cpuMs: design.encoder === 'reflect' ? 14 : 4, waitMs: 0 },
    { stack: ['export.Handler', 'compress/gzip.(*Writer).Write'], cpuMs: 3, waitMs: 0 },
  ];
  const cpuMs = segments.reduce((sum, segment) => sum + segment.cpuMs, 0);
  const allocMB = rows * 0.0012 + (design.encoder === 'reflect' ? 1.5 : 0.3) + (design.body === 'buffer' ? 12 : 0.4);
  const liveMB = BASE_LIVE_MB + PEAK * (design.body === 'buffer' ? 6 : 0.2);
  const cyclesPerSecond = (RATE * allocMB) / (liveMB * (design.gogc / 100));
  const gcCores = (cyclesPerSecond * liveMB) / 1_000;
  const load = ((RATE * cpuMs) / 1_000 + gcCores) / CORES;
  return {
    segments,
    queries,
    rows,
    cpuPercent: Math.round(Math.min(1, load) * 100),
    gcPercent: Math.round((gcCores / CORES) * 100),
    cyclesPerSecond: Math.round(cyclesPerSecond * 10) / 10,
    latencyMs: load < 1 ? Math.round((waitMs + cpuMs / (1 - load * load)) * 10) / 10 : Number.POSITIVE_INFINITY,
    connections: Math.round((RATE * busyMs) / 100) / 10,
    peakMB: Math.round(liveMB * (1 + design.gogc / 100) + 40),
  };
}

function read(config: LabConfig): PageDesign {
  const number = (value: unknown, fallback: number, min: number, max: number) => (typeof value === 'number' && Number.isFinite(value) ? Math.min(max, Math.max(min, Math.round(value))) : fallback);
  const queries: Queries[] = ['per-order', 'join', 'batch'];
  return {
    queries: queries.find((id) => id === config.queries) ?? 'per-order',
    parallel: number(config.parallel, 1, 1, 16),
    encoder: config.encoder === 'generated' ? 'generated' : 'reflect',
    body: config.body === 'stream' ? 'stream' : 'buffer',
    gogc: number(config.gogc, 100, 50, 800),
  };
}

const NODES: TraceNode[] = [
  { id: 'client', kind: 'client', label: L('Warehouse screens', 'Màn hình ở kho'), caption: say('{n} requests/s', '{n} request/giây', { n: RATE }), position: { x: 0, y: 0 } },
  { id: 'api', kind: 'server', label: same('export-api'), caption: say('{n} cores, 512 MB', '{n} core, 512 MB', { n: CORES }), position: { x: 300, y: 0 } },
  { id: 'db', kind: 'database', label: same('PostgreSQL'), caption: L('shared with the shop', 'dùng chung với cửa hàng'), position: { x: 600, y: 0 } },
];
const LINKS: TraceLink[] = [
  { id: 'c-a', a: 'client', b: 'api', label: 'HTTP' },
  { id: 'a-d', a: 'api', b: 'db', label: 'SQL' },
];

export const exportLab: LabDefinition = {
  driver: 'frontend-simulation',
  goal: L(
    `The page answers within ${LIMITS.latencyMs} ms, uses at most ${LIMITS.cpuPercent} % of the CPU and ${LIMITS.connections} connections, and stays under ${LIMITS.memoryMB} MB.`,
    `Trang trả lời trong ${LIMITS.latencyMs} ms, dùng tối đa ${LIMITS.cpuPercent} % CPU và ${LIMITS.connections} kết nối, và ở dưới ${LIMITS.memoryMB} MB.`,
  ),
  brief: L(
    `A warehouse page shows ${ORDERS} orders, each with its ${ITEMS} items and ${EVENTS} tracking events, ${RATE} times a second. It was written in an afternoon and is now the busiest page of the company. You have a wall-clock profile, a CPU profile and the numbers of the garbage collector. Change the design, run it, and look at the profile again after every change: the widest frame moves. The other pod must be able to take over all traffic, hence the CPU limit, and the shop needs the remaining database connections.`,
    `Một trang ở kho hiển thị ${ORDERS} đơn hàng, mỗi đơn kèm ${ITEMS} món hàng và ${EVENTS} sự kiện vận chuyển, ${RATE} lần mỗi giây. Nó được viết trong một buổi chiều và giờ là trang bận rộn nhất công ty. Bạn có profile theo thời gian thực, CPU profile và số liệu của bộ gom rác. Hãy đổi thiết kế, chạy thử, rồi xem lại profile sau mỗi thay đổi: frame rộng nhất sẽ dịch chuyển. Pod còn lại phải gánh được toàn bộ lưu lượng, nên mới có giới hạn CPU, và cửa hàng cần phần kết nối cơ sở dữ liệu còn lại.`,
  ),
  params: [
    {
      id: 'queries',
      kind: 'select',
      label: L('Items and events are loaded', 'Món hàng và sự kiện được tải'),
      options: [
        { value: 'per-order', label: L('with two queries for each order', 'bằng hai truy vấn cho mỗi đơn') },
        { value: 'join', label: L('with one query that joins all three tables', 'bằng một truy vấn join cả ba bảng') },
        { value: 'batch', label: L('with one query per table, `WHERE order_id = ANY($1)`', 'bằng một truy vấn mỗi bảng, `WHERE order_id = ANY($1)`') },
      ],
      default: 'per-order',
    },
    { id: 'parallel', kind: 'number', label: L('Queries of one request at the same time', 'Số truy vấn chạy cùng lúc trong một request'), min: 1, max: 16, step: 1, default: 1 },
    {
      id: 'encoder',
      kind: 'select',
      label: L('JSON encoder', 'Bộ mã hoá JSON'),
      options: [
        { value: 'reflect', label: L('`encoding/json` with reflection', '`encoding/json` dùng reflection') },
        { value: 'generated', label: L('generated code for these types', 'mã sinh sẵn cho các kiểu này') },
      ],
      default: 'reflect',
    },
    {
      id: 'body',
      kind: 'select',
      label: L('The response body', 'Phần thân phản hồi'),
      options: [
        { value: 'buffer', label: L('built in memory, then sent', 'dựng trong bộ nhớ rồi mới gửi') },
        { value: 'stream', label: L('encoded order by order into the connection', 'mã hoá từng đơn thẳng vào kết nối') },
      ],
      default: 'buffer',
    },
    { id: 'gogc', kind: 'number', label: same('GOGC'), help: L('100 lets the heap double before the next collection.', '100 cho phép heap tăng gấp đôi trước lần gom rác kế tiếp.'), min: 50, max: 800, step: 50, default: 100 },
  ],
  simulate(config): Trace {
    const design = read(config);
    const cost = costOf(design);
    const t = traceBuilder({ id: 'backend-perf-export-lab', title: L('One request and one busy minute', 'Một request và một phút bận rộn'), nodes: NODES, links: LINKS, lanes: ['client', 'api', 'db'] });
    const good = (ok: boolean) => (ok ? ('success' as const) : ('error' as const));
    const [query] = cost.segments;
    const finite = Number.isFinite(cost.latencyMs);
    t.phase(L('One request', 'Một request'));
    t.hop('client', 'api', { title: same('GET /warehouse/orders'), detail: say('{n} orders.', '{n} đơn hàng.', { n: ORDERS }) });
    t.hop('api', 'db', { title: say('{n} queries', '{n} truy vấn', { n: cost.queries }), detail: design.queries === 'join' ? L('Items and events have nothing to do with each other, so the join returns every item together with every event.', 'Món hàng và sự kiện không liên quan tới nhau, nên phép join trả về mỗi món hàng kèm với mọi sự kiện.') : say('At most {p} at the same time.', 'Tối đa {p} truy vấn cùng lúc.', { p: design.parallel }) });
    t.hop('db', 'api', { duration: Math.max(1, Math.round(query?.waitMs ?? 1)), title: say('{n} rows', '{n} dòng', { n: cost.rows }), detail: say('The request has waited {ms} ms for the database.', 'Request đã chờ cơ sở dữ liệu {ms} ms.', { ms: decimal(Math.round((query?.waitMs ?? 0) * 10) / 10) }) });
    t.local('api', { title: L('Where one request spends its time', 'Một request dành thời gian vào đâu'), detail: L('Wall-clock samples, waiting included.', 'Mẫu theo thời gian thực, tính cả lúc chờ.'), state: [flamePanel(cost.segments, 'wall', 200)] });
    t.phase(L('The busy minute', 'Phút bận rộn'));
    t.local('api', { status: good(cost.cpuPercent <= LIMITS.cpuPercent), title: say('CPU {c} %', 'CPU {c} %', { c: cost.cpuPercent }), detail: say('{g} % of the machine goes to the garbage collector, which runs {n} times a second.', '{g} % sức máy dành cho bộ gom rác, chạy {n} lần mỗi giây.', { g: cost.gcPercent, n: decimal(cost.cyclesPerSecond) }), state: [flamePanel(cost.segments, 'cpu', 200)] });
    t.local('api', { status: good(cost.peakMB <= LIMITS.memoryMB), title: say('Up to {n} MB of memory', 'Tới {n} MB bộ nhớ', { n: cost.peakMB }), detail: cost.peakMB > 512 ? L('More than the container may use. The kernel would kill the process.', 'Nhiều hơn mức container được dùng. Kernel sẽ kill tiến trình.') : L('The heap just before a collection, at the busiest moment.', 'Heap ngay trước một lần gom rác, vào lúc bận nhất.') });
    t.local('db', { status: good(cost.connections <= LIMITS.connections), title: say('{n} connections busy on average', 'Trung bình {n} kết nối bận', { n: decimal(cost.connections) }), detail: L('Queries at the same time finish the request earlier. They do not shorten the time the database works for it.', 'Chạy truy vấn cùng lúc giúp request xong sớm hơn. Nó không rút ngắn thời gian cơ sở dữ liệu làm việc cho request đó.') });
    const ok = finite && cost.latencyMs <= LIMITS.latencyMs && cost.cpuPercent <= LIMITS.cpuPercent && cost.connections <= LIMITS.connections && cost.peakMB <= LIMITS.memoryMB;
    const summary = finite
      ? say('{ms} ms per page, {c} % CPU, {k} connections, {m} MB.', '{ms} ms mỗi trang, {c} % CPU, {k} kết nối, {m} MB.', { ms: decimal(cost.latencyMs), c: cost.cpuPercent, k: decimal(cost.connections), m: cost.peakMB })
      : L('More work arrives than two cores can do. The queue grows until requests time out.', 'Công việc đổ về nhiều hơn sức của hai core. Hàng đợi dài ra cho tới khi request timeout.');
    t.hop('api', 'client', { duration: finite ? Math.max(1, Math.round(cost.latencyMs)) : 1, status: good(ok), title: finite ? say('Answered after {ms} ms', 'Trả lời sau {ms} ms', { ms: decimal(cost.latencyMs) }) : L('No answer in time', 'Không kịp trả lời'), detail: summary });
    return t.build({ ok, code: ok ? 'fast' : finite ? 'wasteful' : 'overloaded', summary }, { latencyMs: finite ? cost.latencyMs : -1, cpuPercent: cost.cpuPercent, connections: cost.connections, peakMB: cost.peakMB });
  },
  evaluate(trace): LabCheckResult[] {
    const { latencyMs = -1, cpuPercent = 100, connections = 99, peakMB = 9_999 } = trace.facts ?? {};
    const latency = Number(latencyMs);
    return [
      { id: 'latency', label: say('The page answers within {n} ms', 'Trang trả lời trong {n} ms', { n: LIMITS.latencyMs }), passed: latency >= 0 && latency <= LIMITS.latencyMs, detail: latency < 0 ? L('overloaded', 'quá tải') : say('{n} ms', '{n} ms', { n: decimal(latency) }) },
      { id: 'cpu', label: say('At most {n} % CPU', 'Tối đa {n} % CPU', { n: LIMITS.cpuPercent }), passed: Number(cpuPercent) <= LIMITS.cpuPercent, detail: same(`${String(cpuPercent)} %`) },
      { id: 'connections', label: say('At most {n} connections busy on average', 'Trung bình tối đa {n} kết nối bận', { n: LIMITS.connections }), passed: Number(connections) <= LIMITS.connections, detail: decimal(Number(connections)) },
      { id: 'memory', label: say('At most {n} MB of memory', 'Tối đa {n} MB bộ nhớ', { n: LIMITS.memoryMB }), passed: Number(peakMB) <= LIMITS.memoryMB, detail: same(`${String(peakMB)} MB`) },
    ];
  },
};
