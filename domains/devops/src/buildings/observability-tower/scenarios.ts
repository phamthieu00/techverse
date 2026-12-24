import { L, same } from '@techverse/i18n';
import { traceBuilder, type Label, type StatePanel, type Trace, type TraceLink, type TraceNode } from '@techverse/lab-engine';
import { APP, APP_PORT, table, terminalPanel } from '../cluster-harbor/kube';
import { at } from '../gitops-tower/argo';
import { hex } from '../terraform-hall/terraform';
import { addSeries, append, formatMetric, instantLines, markStale, query, unix, valueOf, type Labels, type Series, type Tsdb } from './promql';
import { hhmm, instantPanel, JOB, num, ON_CALL, pct, PODS, PROMETHEUS, rangePanel, ratioLines, roll, utc } from './story';

/**
 * Three stories told with generated samples: one failed checkout followed from
 * a page to a log line through metrics, a trace and logs; three counters, a
 * restart and a lost scrape; and a p95 that is averaged, merged and measured.
 * Every query result comes out of `promql.ts`.
 */

const HISTOGRAM = 'http_request_duration_seconds';
const COUNT = `${HISTOGRAM}_count`;
const BUCKET = `${HISTOGRAM}_bucket`;

/** What Prometheus client libraries use when you do not choose. */
const DEFAULT_BUCKETS = [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10, Infinity];

/** Prometheus 3 stores `le` in one normalized form: 1.0, not 1. */
const le = (bound: number) => (bound === Infinity ? '+Inf' : Number.isInteger(bound) ? bound.toFixed(1) : String(bound));

// --- 1. From a page to a log line ----------------------------------------------------------------

const FAULT_AT = at(22, 14, 0);
const TRAIL_END = at(22, 14, 15);
const TRAIL_RPS = 4;
const SCRAPE_S = 15;
const HEAD_RATE = 0.05;
const ROUTES = [
  { route: '/products', method: 'GET', below: 0.45 },
  { route: '/cart', method: 'GET', below: 0.7 },
  { route: '/checkout', method: 'POST', below: 1 },
];

interface Request {
  /** When the answer went out, which is when it is counted. */
  t: number;
  route: string;
  method: string;
  code: string;
  ms: number;
  traceId: string;
}

/** Every request from 14:00 on. One checkout in three waits for inventory-api until its 3-second deadline. */
function requests(): Request[] {
  const out: Request[] = [];
  for (let i = 0; i < (TRAIL_END - FAULT_AT) * TRAIL_RPS; i += 1) {
    const pick = roll(`route:${i}`);
    const { route, method } = ROUTES.find(({ below }) => pick < below) ?? { route: '/products', method: 'GET' };
    const failed = route === '/checkout' && roll(`fault:${i}`) < 0.33;
    const slow = roll(`slow:${i}`) < 0.003;
    const ms = failed ? 3009 + Math.floor(roll(`ms:${i}`) * 30) : slow ? 1200 + Math.floor(roll(`ms:${i}`) * 900) : 18 + Math.floor(roll(`ms:${i}`) ** 3 * 170);
    out.push({ t: FAULT_AT + i / TRAIL_RPS, route, method, code: failed ? '500' : '200', ms, traceId: hex(`trace:${i}`, 32) });
  }
  return out;
}

/** The sampler hashes nothing: it reads the random part of the trace id, so every service decides alike. */
const headKeeps = ({ traceId }: Request) => parseInt(traceId.slice(18, 26), 16) / 2 ** 32 >= 1 - HEAD_RATE;
const tailKeeps = (request: Request) => request.code === '500' || request.ms >= 1000 || headKeeps(request);

/** `_count` per route and status code, scraped every 15 seconds, with a quiet hour before the fault. */
function trailMetrics(all: readonly Request[]): Tsdb {
  const db: Tsdb = new Map();
  for (const [index, { route, method, below }] of ROUTES.entries()) {
    const share = below - (ROUTES[index - 1]?.below ?? 0);
    for (const code of ['200', '500']) {
      const series = addSeries(db, COUNT, { job: JOB, method, route, code });
      let total = code === '200' ? 90_000 * share : 0;
      for (let t = FAULT_AT - 3900; t <= FAULT_AT; t += SCRAPE_S) {
        append(series, t, Math.round(total));
        if (code === '200' && t < FAULT_AT) total += TRAIL_RPS * SCRAPE_S * share;
      }
      const mine = all.filter((request) => request.route === route && request.code === code);
      for (let t = FAULT_AT + SCRAPE_S; t <= TRAIL_END; t += SCRAPE_S) append(series, t, Math.round(total) + mine.filter((request) => request.t < t).length);
    }
  }
  return db;
}

const TRAIL_NODES: TraceNode[] = [
  { id: 'customer', kind: 'client', label: L('Customer', 'Khách hàng'), caption: 'POST /checkout', position: { x: 0, y: 0 } },
  { id: 'api', kind: 'service', label: same(APP), caption: 'OpenTelemetry SDK · /metrics', position: { x: 220, y: 0 } },
  { id: 'collector', kind: 'process', label: same('OTel Collector'), caption: 'otlp :4317 · tail_sampling', position: { x: 460, y: -140 } },
  { ...PROMETHEUS, position: { x: 460, y: 140 } },
  { id: 'traces', kind: 'storage', label: L('Trace store', 'Kho trace'), caption: 'Tempo', position: { x: 700, y: -200 } },
  { id: 'logs', kind: 'storage', label: L('Log store', 'Kho log'), caption: 'Loki', position: { x: 700, y: -40 } },
  { ...ON_CALL, position: { x: 940, y: 40 } },
];
const TRAIL_LINKS: TraceLink[] = [
  { id: 'customer-api', a: 'customer', b: 'api', label: 'HTTPS' },
  { id: 'api-collector', a: 'api', b: 'collector', label: 'OTLP push' },
  { id: 'prom-api', a: 'prom', b: 'api', label: 'GET /metrics' },
  { id: 'collector-traces', a: 'collector', b: 'traces', label: 'OTLP' },
  { id: 'collector-logs', a: 'collector', b: 'logs', label: 'OTLP' },
  { id: 'prom-oncall', a: 'prom', b: 'oncall', label: 'PromQL', logical: true },
  { id: 'traces-oncall', a: 'traces', b: 'oncall', label: 'TraceQL', logical: true },
  { id: 'logs-oncall', a: 'logs', b: 'oncall', label: 'LogQL', logical: true },
];

export function trailScenario(): Trace {
  const all = requests();
  const db = trailMetrics(all);
  const ratio = (window: '5m' | '1h') => ratioLines(COUNT, window).join(' ');
  // The burn-rate alert of the lab: 14.4 times the budget over one hour and over five minutes.
  let paged = FAULT_AT;
  while (paged < TRAIL_END && !((valueOf(db, ratio('1h'), paged) ?? 0) > 0.0144 && (valueOf(db, ratio('5m'), paged) ?? 0) > 0.0144)) paged += 60;

  const scrape = paged - SCRAPE_S;
  const failed = all.filter((request) => request.code === '500');
  const ours = failed.filter((request) => request.t < scrape - 2).at(-1) ?? failed[0];
  if (!ours) throw new Error('no failed request to follow');
  const spanId = (name: string) => hex(`${ours.traceId}:${name}`, 16);
  /** RFC 3339 with milliseconds, counted from the start of the request. */
  const stamp = (offsetMs: number) => {
    const ms = Math.round(ours.t * 1000) - ours.ms + offsetMs;
    return `${utc(Math.floor(ms / 1000)).slice(0, 19).replace(' ', 'T')}.${String(ms % 1000).padStart(3, '0')}Z`;
  };

  const t = traceBuilder({ id: 'observability-trail', title: L('One failed checkout, three signals', 'Một lần thanh toán lỗi, ba loại tín hiệu'), nodes: TRAIL_NODES, links: TRAIL_LINKS, lanes: TRAIL_NODES.map((node) => node.id) });

  t.phase(L('What the service records', 'Service ghi lại những gì'));
  t.hop('customer', 'api', {
    duration: ours.ms,
    status: 'error',
    title: L(`POST /checkout: 500 after ${ours.ms} ms`, `POST /checkout: 500 sau ${ours.ms} ms`),
    detail: L(
      'One request leaves three records. The **counters** go up by one and forget who it was. The **spans** remember every step it took. The **log line** says what the code thought. All that ties them together is the trace id, so it has to be written into the log line as well.',
      'Một request để lại ba dấu vết. Các **counter** tăng thêm một rồi quên ngay đó là ai. Các **span** nhớ từng bước nó đã đi qua. **Dòng log** cho biết lúc đó mã nguồn nghĩ gì. Thứ duy nhất nối chúng lại là trace id, nên nó phải được ghi cả vào dòng log.',
    ),
    state: [terminalPanel('api', `kubectl logs deploy/${APP} --tail=1`, [JSON.stringify({ time: stamp(ours.ms), level: 'ERROR', msg: 'checkout failed', route: ours.route, error: 'inventory-api: deadline exceeded after 3000ms', trace_id: ours.traceId, span_id: spanId('root') })])],
  });
  t.hop('api', 'collector', {
    duration: 5000,
    title: L('Spans and logs are pushed', 'Span và log được đẩy đi'),
    detail: L(
      'The SDK batches finished spans and sends them over OTLP every 5 seconds, or as soon as 512 are waiting. The service knows only one address, its Collector. Which backend stores the data is the Collector\'s business.',
      'SDK gom các span đã kết thúc thành lô và gửi qua OTLP mỗi 5 giây, hoặc ngay khi có đủ 512 span đang chờ. Service chỉ biết một địa chỉ duy nhất là Collector của nó. Dữ liệu được lưu ở backend nào là việc của Collector.',
    ),
  });
  const keptBy = (keep: (request: Request) => boolean) => [`${all.filter(keep).length} / ${all.length}`, `${failed.filter(keep).length} / ${failed.length}`];
  const sampling: StatePanel = {
    id: 'sampling',
    nodeId: 'collector',
    title: L('What each way of sampling would keep', 'Mỗi cách lấy mẫu giữ lại những gì'),
    columns: ['sampler', L('traces', 'trace'), L('failed traces', 'trace lỗi')],
    rows: [
      ['head: traceidratio 0.05', ...keptBy(headKeeps)],
      ['tail: ERROR, >= 1 s, 5%', ...keptBy(tailKeeps)],
    ],
  };
  t.local('collector', {
    duration: 10_000,
    title: L('Tail sampling: keep it, it failed', 'Tail sampling: giữ lại, vì nó lỗi'),
    detail: L(
      `Storing every trace is expensive. **Head** sampling decides at the first span, before anyone knows how the request ends, and it would have ${headKeeps(ours) ? 'kept this one by luck' : 'thrown this trace away'}. **Tail** sampling holds all spans of a trace in memory for \`decision_wait\` (10 seconds here, 30 by default) and decides afterwards: every error, everything slow, and 5% of the rest.`,
      `Lưu mọi trace thì đắt. **Head** sampling quyết định ngay ở span đầu tiên, khi chưa ai biết request sẽ kết thúc ra sao, và nó đã ${headKeeps(ours) ? 'may mắn giữ lại trace này' : 'vứt trace này đi'}. **Tail** sampling giữ mọi span của một trace trong bộ nhớ suốt \`decision_wait\` (ở đây là 10 giây, mặc định 30) rồi mới quyết định: giữ mọi lỗi, mọi request chậm, và 5% số còn lại.`,
    ),
    state: [sampling],
  });
  t.hop('collector', 'traces', { duration: 200, title: L('The trace is stored', 'Trace được lưu'), detail: L('All spans of the trace had to reach the same Collector for this decision. With several Collectors, a first layer routes by trace id to a second one that samples.', 'Để ra được quyết định này, mọi span của trace phải tới cùng một Collector. Khi có nhiều Collector, một lớp phía trước định tuyến theo trace id tới lớp thứ hai làm việc lấy mẫu.') });
  t.hop('collector', 'logs', { duration: 200, title: L('The log line is stored', 'Dòng log được lưu'), detail: L('Logs are not sampled here. They are the bulkiest signal, so most teams keep them for days and metrics for months.', 'Ở đây log không bị lấy mẫu. Log là loại tín hiệu cồng kềnh nhất, nên phần lớn các đội giữ log vài ngày và giữ metric vài tháng.') });

  t.phase(L('Which request is it?', 'Request nào đây?'));
  const buckets = failed.filter((request) => request.t < scrape - 2).length;
  const labels: Labels = { code: '500', method: ours.method, route: ours.route, le: le(5) };
  t.hop('prom', 'api', {
    duration: 40,
    title: L('Metrics are pulled, with an exemplar', 'Metric được kéo về, kèm một exemplar'),
    detail: L(
      'Prometheus fetches `/metrics` every 15 seconds. A bucket holds only a count, but in the OpenMetrics format it may carry one **exemplar**: a recent observation with its trace id. Prometheus keeps exemplars only when it is started with `--enable-feature=exemplar-storage`.',
      'Prometheus lấy `/metrics` mỗi 15 giây. Một bucket chỉ chứa một con số đếm, nhưng ở định dạng OpenMetrics nó có thể mang theo một **exemplar**: một quan sát gần đây kèm trace id. Prometheus chỉ giữ exemplar khi được khởi động với `--enable-feature=exemplar-storage`.',
    ),
    state: [terminalPanel('prom', `curl -sH 'Accept: application/openmetrics-text' ${APP}:${APP_PORT}/metrics | grep 'code="500",le="5.0"'`, [`${formatMetric(BUCKET, labels, ',')} ${buckets} # {trace_id="${ours.traceId}"} ${(ours.ms / 1000).toFixed(3)} ${(unix(Math.floor(ours.t)) + (ours.t % 1)).toFixed(3)}`])],
  });
  t.hop('prom', 'oncall', {
    duration: 30_000,
    status: 'error',
    title: L(`${hhmm(paged)} Page: the error budget is burning`, `${hhmm(paged)} Cảnh báo: error budget đang cháy`),
    detail: L(
      `Metrics answer **is something wrong, and how much?** They are cheap enough to keep for every request: ${num(all.length).en} requests cost a handful of numbers.`,
      `Metric trả lời câu hỏi **có gì sai không, và sai tới mức nào?** Chúng đủ rẻ để tính trên mọi request: ${num(all.length).vi} request chỉ tốn vài con số.`,
    ),
    state: [instantPanel(db, ratio('5m'), paged)],
  });
  const byRoute = `sum by (route) (rate(${COUNT}{job="${JOB}", code=~"5.."}[5m])) / sum by (route) (rate(${COUNT}{job="${JOB}"}[5m]))`;
  t.hop('oncall', 'prom', {
    duration: 800,
    title: L('Which part? Only /checkout', 'Phần nào? Chỉ /checkout'),
    detail: L('Labels split the number. `route` and `code` have a few values each, so they are good labels. A user id is not, however tempting it is right now.', 'Label chia nhỏ con số ra. `route` và `code` mỗi cái chỉ có vài giá trị, nên là label tốt. User id thì không, dù lúc này nó hấp dẫn tới đâu.'),
    state: [instantPanel(db, byRoute, paged)],
  });
  const exemplars = `curl -sg '${PROMETHEUS.caption}/api/v1/query_exemplars?query=${BUCKET}{route="/checkout",code="500"}&start=${unix(paged - 60)}&end=${unix(paged)}' | jq -c '.data[].exemplars[]'`;
  t.hop('prom', 'oncall', {
    duration: 800,
    title: L('Show me one of them', 'Cho xem một request như vậy'),
    detail: L('The exemplar turns "a third of checkouts" into one concrete request. In Grafana it is a dot on the graph with a link to the trace.', 'Exemplar biến "một phần ba số lần thanh toán" thành một request cụ thể. Trong Grafana, nó là một chấm trên biểu đồ kèm đường dẫn tới trace.'),
    state: [terminalPanel('oncall', exemplars, [JSON.stringify({ labels: { trace_id: ours.traceId }, value: (ours.ms / 1000).toFixed(3), timestamp: unix(Math.floor(ours.t)) + (ours.t % 1) })], 'exemplars')],
  });

  t.phase(L('Where, then why', 'Ở đâu, rồi vì sao'));
  const spans = [
    [APP, 'POST /checkout', '0 ms', `${ours.ms} ms`, 'ERROR'],
    [APP, '  SELECT cart_items', '2 ms', '4 ms', 'OK'],
    [APP, '  POST inventory-api', '7 ms', '3000 ms', 'ERROR'],
    ['inventory-api', '    POST /reservations', '8 ms', '3391 ms', 'OK'],
    ['inventory-api', '      pool.acquire', '9 ms', '3376 ms', 'OK'],
    ['inventory-api', '      INSERT reservations', '3386 ms', '11 ms', 'OK'],
  ];
  t.hop('traces', 'oncall', {
    duration: 600,
    title: L('Where: 3.4 seconds waiting for a connection', 'Ở đâu: 3,4 giây chờ một connection'),
    detail: L(
      'A trace answers **where did the time go?** The database is fast: 11 ms. `inventory-api` spent the rest waiting for a free connection from its own pool, and `checkout-api` had given up by then. `inventory-api` even reports success, so its own error graph is flat.',
      'Trace trả lời câu hỏi **thời gian đã trôi đi đâu?** Cơ sở dữ liệu nhanh: 11 ms. Phần còn lại, `inventory-api` ngồi chờ một connection rảnh trong pool của chính nó, và lúc đó `checkout-api` đã bỏ cuộc. `inventory-api` thậm chí báo thành công, nên biểu đồ lỗi của riêng nó phẳng lì.',
    ),
    state: [{ id: 'waterfall', nodeId: 'traces', title: same(`Trace ${ours.traceId}`), columns: ['service', 'span', L('start', 'bắt đầu'), L('duration', 'thời lượng'), 'status'], rows: spans }],
  });
  const logQuery = `{service_name="inventory-api"} | json | trace_id="${ours.traceId}"`;
  t.hop('logs', 'oncall', {
    duration: 900,
    status: 'success',
    title: L('Why: an export holds every connection', 'Vì sao: một job export giữ hết connection'),
    detail: L(
      'Logs answer **what exactly happened?** Searching all of them for "error" would have returned nothing from this service. With the trace id it takes one query, and the answer is in the fields.',
      'Log trả lời câu hỏi **chính xác thì chuyện gì đã xảy ra?** Tìm chữ "error" trong toàn bộ log sẽ không thấy gì từ service này. Có trace id thì chỉ cần một câu truy vấn, và câu trả lời nằm ngay trong các trường.',
    ),
    state: [
      terminalPanel(
        'logs',
        `logcli query --output=raw '${logQuery}'`,
        [JSON.stringify({ time: stamp(10), level: 'WARN', msg: 'no free database connection', pool_max: 10, in_use: 10, waiting: 41, held_by: { 'stock-export': 10 }, trace_id: ours.traceId, span_id: spanId('acquire') })],
        'logcli',
      ),
    ],
  });

  return t.build(
    { ok: true, code: 'found', summary: L('Metrics said how bad it was, the exemplar picked one request, the trace showed where it waited and the log line said why. The trace id made every step a lookup instead of a search.', 'Metric cho biết mức độ, exemplar chọn ra một request, trace chỉ ra nó chờ ở đâu và dòng log nói vì sao. Nhờ trace id, mỗi bước là tra cứu chứ không phải mò tìm.') },
    { headKeptOurs: headKeeps(ours), tailKeptOurs: tailKeeps(ours), failed: failed.length, failedHead: failed.filter(headKeeps).length, failedTail: failed.filter(tailKeeps).length, pagedAfterS: paged - FAULT_AT },
  );
}

// --- 2. Counters, a restart and a lost scrape ----------------------------------------------------

const COUNTER = 'http_requests_total';
const SELECTOR = `${COUNTER}{job="${JOB}"}`;
const INSTANCES = ['10.244.1.23:3000', '10.244.2.31:3000', '10.244.1.24:3000'] as const;
const RATES = [21, 20, 19] as const;
const BEFORE = [1_204_310, 1_198_772, 1_201_045] as const;
const COUNTER_START = at(22, 9, 50);
const CRASH = at(22, 10, 2, 7);
const LOST = at(22, 10, 4, 45);

function counters(): Tsdb {
  const db: Tsdb = new Map();
  INSTANCES.forEach((instance, pod) => {
    const series = addSeries(db, COUNTER, { job: JOB, instance });
    const up = addSeries(db, 'up', { job: JOB, instance });
    let total: number = BEFORE[pod] ?? 0;
    let since = COUNTER_START;
    for (let now = COUNTER_START; now <= at(22, 10, 6); now += SCRAPE_S) {
      const rate = (RATES[pod] ?? 0) * (0.98 + 0.04 * roll(`${instance}:${now}`));
      if (pod === 1 && since < CRASH && now >= CRASH) {
        // The process lost what it had counted, and served nobody for the 4 seconds it took to start.
        total = 0;
        since = CRASH + 4;
      }
      total += Math.round(rate * (now - since));
      since = now;
      const lost = pod === 2 && now === LOST;
      append(up, now, lost ? 0 : 1);
      if (lost) markStale(series, now);
      else append(series, now, total);
    }
  });
  return db;
}

const podNode = (index: number, caption: Label, y: number): TraceNode => ({ id: `pod-${PODS[index] ?? index}`, kind: 'service', label: same(`${APP}-${PODS[index] ?? index}`), caption, position: { x: 200, y } });
const podLink = (index: number): TraceLink => ({ id: `prom-${PODS[index] ?? index}`, a: 'prom', b: `pod-${PODS[index] ?? index}`, label: 'GET /metrics' });

export function counterScenario(): Trace {
  const db = counters();
  const nodes = [...INSTANCES.map((instance, index) => podNode(index, instance, (index - 1) * 150)), PROMETHEUS, ON_CALL];
  const t = traceBuilder({
    id: 'observability-counter',
    title: L('Three counters, one restart, one lost scrape', 'Ba counter, một lần restart, một lần scrape bị mất'),
    nodes,
    links: [...INSTANCES.map((_, index) => podLink(index)), { id: 'prom-oncall', a: 'prom', b: 'oncall', label: 'PromQL', logical: true }],
    lanes: nodes.map((node) => node.id),
  });
  const quiet = at(22, 10, 1);
  const before = at(22, 10, 2);
  const restarted = at(22, 10, 2, 15);
  const seen = at(22, 10, 2, 30);
  const late = at(22, 10, 5);

  t.phase(L('A counter only goes up', 'Counter chỉ có tăng'));
  t.hop('prom', 'pod-a', {
    duration: 40,
    title: L('Prometheus pulls', 'Prometheus kéo về'),
    detail: L(
      'Prometheus asks every target for its current numbers, here every 15 seconds. The service only counts and never needs to know who is watching. And because Prometheus does the asking, it notices when nobody answers: it records `up` as 1 or 0 for every scrape.',
      'Prometheus hỏi từng target về các con số hiện tại, ở đây là mỗi 15 giây. Service chỉ việc đếm, không cần biết ai đang theo dõi. Và vì chính Prometheus là bên hỏi, nó nhận ra ngay khi không có ai trả lời: mỗi lần scrape nó ghi `up` là 1 hoặc 0.',
    ),
    state: [terminalPanel('prom', `curl -s http://${INSTANCES[0]}/metrics | grep ${COUNTER}`, [`# HELP ${COUNTER} Requests served since the process started.`, `# TYPE ${COUNTER} counter`, `${COUNTER} ${valueOf(db, `${COUNTER}{instance="${INSTANCES[0]}"}`, quiet)}`])],
  });
  t.hop('oncall', 'prom', {
    duration: 300,
    title: L('The raw counters say very little', 'Counter thô nói rất ít'),
    detail: L('Is 1.2 million a lot? It depends on when the process started. A graph of a counter is a line that climbs until the next restart.', '1,2 triệu có nhiều không? Còn tuỳ tiến trình khởi động từ lúc nào. Biểu đồ của một counter là một đường cứ đi lên cho tới lần restart kế tiếp.'),
    state: [instantPanel(db, SELECTOR, quiet)],
  });
  t.hop('oncall', 'prom', {
    duration: 300,
    status: 'success',
    title: L('rate(): requests per second', 'rate(): số request mỗi giây'),
    detail: L('`rate(…[1m])` takes the samples of the last minute and returns the increase per second. This is the number you graph and alert on.', '`rate(…[1m])` lấy các mẫu trong một phút gần nhất và trả về mức tăng mỗi giây. Đây mới là con số để vẽ biểu đồ và đặt cảnh báo.'),
    state: [instantPanel(db, `rate(${SELECTOR}[1m])`, quiet)],
  });

  t.phase(L('10:02 A container restarts', '10:02 Một container khởi động lại'));
  t.local('pod-b', {
    duration: 4000,
    status: 'error',
    title: L('OOMKilled, back after 4 seconds', 'OOMKilled, 4 giây sau chạy lại'),
    detail: L('Same pod, same IP address, new process: the counter starts again at zero in the same series. (A new pod would have a new address, and so a new series next to the old one.)', 'Vẫn pod đó, vẫn địa chỉ IP đó, nhưng là tiến trình mới: counter bắt đầu lại từ 0 trong cùng một series. (Một pod mới sẽ có địa chỉ mới, nên sẽ là một series mới nằm cạnh series cũ.)'),
  });
  t.hop('prom', 'pod-b', {
    duration: 40,
    title: L('The next scrape: the counter fell', 'Lần scrape kế tiếp: counter tụt xuống'),
    detail: L('A counter cannot go down, so `rate()` reads any decrease as a restart from zero and adds back what was lost. Only the few requests between the last scrape and the crash are missing.', 'Counter không thể giảm, nên `rate()` coi mọi lần giảm là khởi động lại từ 0 và cộng bù phần đã mất. Chỉ thiếu vài request nằm giữa lần scrape cuối và lúc tiến trình chết.'),
    state: [rangePanel(db, `${COUNTER}{instance="${INSTANCES[1]}"}`, before, seen, '15s', 'samples'), instantPanel(db, `resets(${SELECTOR}[5m])`, seen, 'resets')],
  });
  const right = `sum(rate(${SELECTOR}[1m]))`;
  const wrong = `rate(sum(${SELECTOR})[1m:15s])`;
  const rateSum = valueOf(db, wrong, seen) ?? 0;
  const sumRate = valueOf(db, right, seen) ?? 0;
  t.hop('oncall', 'prom', {
    duration: 300,
    status: 'success',
    title: L(`rate, then sum: ${num(sumRate).en} per second`, `rate trước, sum sau: ${num(sumRate).vi} mỗi giây`),
    detail: L('Each counter is corrected on its own, then the rates are added. The restart leaves only a small dip, which is what happened: one pod was away for 4 seconds.', 'Từng counter được bù riêng, rồi các rate mới được cộng lại. Lần restart chỉ để lại một vết lõm nhỏ, đúng như những gì đã xảy ra: một pod vắng mặt 4 giây.'),
    state: [instantPanel(db, right, seen)],
  });
  t.hop('oncall', 'prom', {
    duration: 300,
    status: 'error',
    title: L(`sum, then rate: ${num(rateSum).en} per second`, `sum trước, rate sau: ${num(rateSum).vi} mỗi giây`),
    detail: L(
      'The sum fell by a third because one of three counters restarted. `rate()` can no longer see that. It takes the whole sum for one counter that went back to zero, and adds all of it back: a traffic spike that never happened. A recording rule that stores the sum of raw counters causes the same bug, one step further from the graph.',
      'Tổng giảm một phần ba vì một trong ba counter khởi động lại. `rate()` không còn thấy được điều đó. Nó coi cả tổng là một counter vừa về 0, và cộng bù toàn bộ: một đợt tăng tải chưa từng xảy ra. Một recording rule lưu tổng của các counter thô cũng gây đúng lỗi này, chỉ là nằm xa biểu đồ hơn một bước.',
    ),
    state: [rangePanel(db, `sum(${SELECTOR})`, before, restarted, '15s', 'sum'), instantPanel(db, wrong, seen)],
  });

  t.phase(L('10:04 A scrape gets lost', '10:04 Một lần scrape bị mất'));
  t.hop('prom', 'pod-c', {
    duration: 10_000,
    status: 'dropped',
    title: L('Timeout: context deadline exceeded', 'Hết thời gian: context deadline exceeded'),
    detail: L('One slow answer, one missing sample. The counter in the process is fine, so nothing is lost for good: the next scrape includes everything.', 'Một lần trả lời chậm, một mẫu bị thiếu. Counter trong tiến trình vẫn nguyên, nên không có gì mất hẳn: lần scrape sau đã gồm tất cả.'),
    state: [instantPanel(db, `up{job="${JOB}"}`, LOST)],
  });
  const short = `rate(${SELECTOR}[30s])`;
  const long = `rate(${SELECTOR}[1m])`;
  t.hop('oncall', 'prom', {
    duration: 300,
    status: 'error',
    title: L('[30s]: one pod is missing', '[30s]: thiếu một pod'),
    detail: L('A 30-second range holds two samples at best, and `rate()` needs two. With one of them lost, the pod drops out of the result, and the sum drops with it. No error is reported.', 'Khoảng 30 giây chứa nhiều nhất hai mẫu, mà `rate()` cần ít nhất hai. Mất một mẫu là pod biến khỏi kết quả, và tổng tụt theo. Không có lỗi nào được báo.'),
    state: [instantPanel(db, short, late)],
  });
  t.hop('oncall', 'prom', {
    duration: 300,
    status: 'success',
    title: L('[1m]: four intervals survive a lost scrape', '[1m]: bốn chu kỳ chịu được một lần scrape bị mất'),
    detail: L('Use a range of at least four scrape intervals. Grafana\'s `$__rate_interval` does this for you. Longer ranges give smoother graphs that react later.', 'Hãy dùng khoảng thời gian ít nhất bằng bốn lần chu kỳ scrape. `$__rate_interval` của Grafana làm sẵn việc này. Khoảng dài hơn cho biểu đồ mượt hơn nhưng phản ứng chậm hơn.'),
    state: [instantPanel(db, long, late)],
  });

  return t.build(
    { ok: true, code: 'corrected', summary: L(`Take the rate of each counter first, then sum: ${num(sumRate).en} requests per second. The other way round, the same restart shows up as ${num(rateSum).en}.`, `Tính rate cho từng counter trước rồi mới cộng: ${num(sumRate).vi} request mỗi giây. Làm ngược lại, cùng lần restart đó hiện ra thành ${num(rateSum).vi}.`) },
    { sumRate: Number(sumRate.toFixed(1)), rateSum: Number(rateSum.toFixed(1)), podsIn30s: query(db, short, late).length, podsIn1m: query(db, long, late).length },
  );
}

// --- 3. The p95 of three pods --------------------------------------------------------------------

const QUANTILE_AT = at(22, 11, 5);
/** Requests per pod in five minutes. Pod c shares its node with a noisy neighbour. */
const SERVED = [900, 900, 200] as const;

/** Latencies in seconds. */
function latencies(pod: number): number[] {
  return Array.from({ length: SERVED[pod] ?? 0 }, (_, index) => {
    const x = roll(`latency:${pod}:${index}`);
    if (pod !== 2) return 0.02 + 0.12 * x ** 2;
    return index % 40 === 0 ? 12 + 16 * x : 0.24 + 0.62 * x;
  });
}

function histograms(bounds: readonly number[]): Tsdb {
  const db: Tsdb = new Map();
  PODS.forEach((pod, index) => {
    const seen = latencies(index);
    const write = (name: string, labels: Labels, matching: (seconds: number) => boolean) => {
      const series: Series = addSeries(db, name, { job: JOB, pod, ...labels });
      for (let step = 0; step <= 20; step += 1) append(series, QUANTILE_AT - 300 + step * SCRAPE_S, seen.filter((s, i) => i < (seen.length * step) / 20 && matching(s)).length);
    };
    for (const bound of bounds) write(BUCKET, { le: le(bound) }, (s) => s <= bound);
    write(COUNT, {}, () => true);
  });
  return db;
}

/** The value below which a share `q` of all requests really were. */
function exactQuantile(q: number, values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.ceil(q * sorted.length) - 1] ?? NaN;
}

export function quantileScenario(): Trace {
  const db = histograms(DEFAULT_BUCKETS);
  const all = PODS.flatMap((_, index) => latencies(index));
  const ms = (seconds: number) => num(seconds * 1000);
  const served = (index: number) => {
    const count = num(SERVED[index] ?? 0);
    return L(`${count.en} requests / 5 min`, `${count.vi} request / 5 phút`);
  };
  const nodes = [...PODS.map((_, index) => podNode(index, served(index), (index - 1) * 150)), PROMETHEUS, ON_CALL];
  const t = traceBuilder({
    id: 'observability-quantile',
    title: L('Three pods, one p95', 'Ba pod, một p95'),
    nodes,
    links: [...PODS.map((_, index) => podLink(index)), { id: 'prom-oncall', a: 'prom', b: 'oncall', label: 'PromQL', logical: true }],
    lanes: nodes.map((node) => node.id),
  });

  t.phase(L('What a histogram stores', 'Histogram lưu những gì'));
  // The text format prints the boundary as the client wrote it: 1, not 1.0.
  const podBuckets = query(db, `${BUCKET}{pod="c"}`, QUANTILE_AT).map(({ labels, v }) => [`${BUCKET}{le="${(labels.le ?? '').replace(/\.0$/, '')}"}`, String(v)]);
  t.hop('prom', 'pod-c', {
    duration: 40,
    title: L('Buckets, not requests', 'Bucket, không phải request'),
    detail: L(
      'A classic histogram is a set of counters. Each `le` bucket counts the requests that took **at most** that many seconds, so the buckets are cumulative. The individual durations are gone. These are the default boundaries of the client libraries. (Prometheus 3 stores `le="1"` as `le="1.0"`.)',
      'Một classic histogram là một tập các counter. Mỗi bucket `le` đếm số request mất **nhiều nhất** chừng ấy giây, nên các bucket là số cộng dồn. Thời gian của từng request không còn nữa. Đây là các ranh giới mặc định của những thư viện client. (Prometheus 3 lưu `le="1"` thành `le="1.0"`.)',
    ),
    state: [terminalPanel('prom', 'curl -s http://checkout-api-c:3000/metrics | grep _bucket', table(podBuckets, 1))],
  });
  const perPod = `histogram_quantile(0.95, sum by (pod, le) (rate(${BUCKET}[5m])))`;
  t.hop('oncall', 'prom', {
    duration: 300,
    title: L('p95 per pod: one of them is slow', 'p95 của từng pod: có một pod chậm'),
    detail: L(
      'Pod c shares its node with a noisy neighbour, and the load balancer already sends it less traffic. Pods a and b answered every request within 140 ms, yet their p95 reads about 200: Prometheus only knows that the slower ones fell between 100 and 250 ms.',
      'Pod c nằm chung node với một hàng xóm ồn ào, và load balancer đã gửi cho nó ít traffic hơn. Pod a và b trả lời mọi request trong vòng 140 ms, vậy mà p95 của chúng lại hiện khoảng 200: Prometheus chỉ biết những request chậm hơn nằm giữa 100 và 250 ms.',
    ),
    state: [instantPanel(db, perPod, QUANTILE_AT)],
  });

  t.phase(L('One number for the service', 'Một con số cho cả service'));
  const averaged = `avg(${perPod})`;
  const merged = `histogram_quantile(0.95, sum by (le) (rate(${BUCKET}[5m])))`;
  const avgP95 = valueOf(db, averaged, QUANTILE_AT) ?? NaN;
  const mergedP95 = valueOf(db, merged, QUANTILE_AT) ?? NaN;
  const exactP95 = exactQuantile(0.95, all);
  const above = DEFAULT_BUCKETS.find((bound) => bound >= mergedP95) ?? Infinity;
  const below = DEFAULT_BUCKETS[DEFAULT_BUCKETS.indexOf(above) - 1] ?? 0;
  t.hop('oncall', 'prom', {
    duration: 300,
    status: 'error',
    title: L(`Averaging the three: ${ms(avgP95).en} ms, which nobody had`, `Lấy trung bình ba số: ${ms(avgP95).vi} ms, con số không ai trải qua`),
    detail: L(
      `The average ignores that pod c served ${num(SERVED[2]).en} requests and the others ${num(SERVED[0]).en} each, and there is no weighting that would repair it: a percentile says nothing about the requests on either side of it. Sorted by hand, 95% of all requests really took at most ${ms(exactP95).en} ms.`,
      `Phép trung bình bỏ qua việc pod c chỉ phục vụ ${num(SERVED[2]).vi} request còn hai pod kia mỗi pod ${num(SERVED[0]).vi}, và cũng không có trọng số nào sửa được: một percentile không cho biết gì về các request ở hai phía của nó. Đem sắp xếp thật thì 95% tổng số request mất nhiều nhất ${ms(exactP95).vi} ms.`,
    ),
    state: [instantPanel(db, averaged, QUANTILE_AT)],
  });
  t.hop('oncall', 'prom', {
    duration: 300,
    status: 'success',
    title: L(`Merging the buckets: ${ms(mergedP95).en} ms`, `Gộp các bucket: ${ms(mergedP95).vi} ms`),
    detail: L(
      `Bucket counts are plain counters, so they can be added. Keep \`le\` in the \`by\` clause, sum first and take the quantile last. Prometheus knows only that the answer lies between ${ms(below).en} and ${ms(above).en} ms and interpolates in a straight line, so ${ms(mergedP95).en} is an estimate for the true ${ms(exactP95).en}.`,
      `Số đếm trong bucket là counter bình thường, nên cộng được. Hãy giữ \`le\` trong mệnh đề \`by\`, cộng trước rồi mới lấy quantile sau cùng. Prometheus chỉ biết đáp án nằm giữa ${ms(below).vi} và ${ms(above).vi} ms rồi nội suy theo đường thẳng, nên ${ms(mergedP95).vi} là ước lượng cho giá trị thật ${ms(exactP95).vi}.`,
    ),
    state: [instantPanel(db, `sum by (le) (rate(${BUCKET}{le=~"0.1|0.25|0.5|1.0"}[5m]))`, QUANTILE_AT, 'merged'), instantPanel(db, merged, QUANTILE_AT)],
  });
  const p999 = `histogram_quantile(0.999, sum by (le) (rate(${BUCKET}[5m])))`;
  t.hop('oncall', 'prom', {
    duration: 300,
    status: 'error',
    title: L('p99.9: exactly 10 seconds, always', 'p99.9: đúng 10 giây, lần nào cũng vậy'),
    detail: L(
      `The slowest requests are beyond the last finite boundary. Prometheus cannot know how far, so it returns that boundary. The truth is ${ms(exactQuantile(0.999, all)).en} ms. A percentile that sits exactly on a bucket boundary is telling you about your buckets.`,
      `Những request chậm nhất nằm ngoài ranh giới hữu hạn cuối cùng. Prometheus không thể biết chúng xa tới đâu, nên trả về chính ranh giới đó. Giá trị thật là ${ms(exactQuantile(0.999, all)).vi} ms. Một percentile nằm đúng ngay ranh giới bucket là đang nói về bucket của bạn.`,
    ),
    state: [instantPanel(db, p999, QUANTILE_AT)],
  });

  t.phase(L('What the SLO needs', 'SLO cần gì'));
  const share = `sum(rate(${BUCKET}{le="0.3"}[5m])) / sum(rate(${COUNT}[5m]))`;
  t.hop('oncall', 'prom', {
    duration: 300,
    status: 'dropped',
    title: L('"How many were under 300 ms?" No answer', '"Bao nhiêu request dưới 300 ms?" Không có câu trả lời'),
    detail: L('There is no bucket with `le="0.3"`, so the query returns nothing. The buckets at 0.25 and 0.5 only say that the answer is somewhere in between.', 'Không có bucket nào với `le="0.3"`, nên câu truy vấn không trả về gì. Hai bucket 0.25 và 0.5 chỉ cho biết đáp án nằm đâu đó ở giữa.'),
    state: [instantPanel(db, share, QUANTILE_AT)],
  });
  const better = histograms([...DEFAULT_BUCKETS, 0.3].sort((a, b) => a - b));
  const under = valueOf(better, share, QUANTILE_AT) ?? NaN;
  const exactShare = all.filter((s) => s <= 0.3).length / all.length;
  t.hop('oncall', 'prom', {
    duration: 300,
    status: 'success',
    title: L(`With a boundary at 0.3: ${pct(under, 2).en}`, `Với ranh giới tại 0.3: ${pct(under, 2).vi}`),
    detail: L(
      `The application now declares a bucket at the SLO threshold, and the share is exact: no interpolation, and it adds up across pods and over time. That is why a latency SLO is best written as "${pct(0.95, 0).en} of requests under 300 ms" and not as "p95 under 300 ms". Native histograms choose fine-grained buckets by themselves and remove most of this problem.`,
      `Ứng dụng giờ khai báo một bucket ngay tại ngưỡng của SLO, và tỷ lệ này là chính xác: không nội suy, cộng được qua các pod và theo thời gian. Vì vậy một SLO về độ trễ nên viết là "${pct(0.95, 0).vi} request dưới 300 ms" thay vì "p95 dưới 300 ms". Native histogram tự chọn các bucket rất mịn và loại bỏ phần lớn vấn đề này.`,
    ),
    state: [instantPanel(better, share, QUANTILE_AT)],
  });

  return t.build(
    { ok: true, code: 'merged', summary: L(`The average of three p95s was ${ms(avgP95).en} ms, the p95 of the merged buckets ${ms(mergedP95).en} ms, the truth ${ms(exactP95).en} ms. Add buckets, never percentiles, and put a boundary where your SLO is.`, `Trung bình của ba p95 là ${ms(avgP95).vi} ms, p95 của các bucket gộp lại là ${ms(mergedP95).vi} ms, giá trị thật là ${ms(exactP95).vi} ms. Hãy cộng bucket, đừng bao giờ cộng percentile, và đặt một ranh giới ngay tại SLO của bạn.`) },
    { avgMs: Math.round(avgP95 * 1000), mergedMs: Math.round(mergedP95 * 1000), exactMs: Math.round(exactP95 * 1000), p999: valueOf(db, p999, QUANTILE_AT) ?? -1, withoutBoundary: instantLines(db, share, QUANTILE_AT).length, share: under, exactShare },
  );
}
