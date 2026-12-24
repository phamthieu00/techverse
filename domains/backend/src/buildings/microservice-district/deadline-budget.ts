import { L, same, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type Label, type Packet, type StatePanel, type Trace, type TraceBuilder, type TraceLink, type TraceNode } from '@techverse/lab-engine';
import { digits, say } from '../../text';
import { duration, durationText, spanId, traceId, traceparent } from './services';

/**
 * One product-page request, three ways of calling an optional dependency.
 * `edge-envoy` gives the route 3 s. `product-api` (Go) needs a price from
 * `pricing` and would like related items from `recommendations`, whose
 * feature store answers in 9 s today.
 *
 * - `no-deadline`: the recommendations call uses `context.Background()`, so it
 *   has no deadline; Envoy gives up at 3 s and the work carries on.
 * - `deadline`: the handler derives its deadline from the edge, gives the
 *   optional call its own 250 ms, and degrades to a cached list.
 * - `breaker`: the feature store is down; a gobreaker circuit breaker is open,
 *   fails fast, then lets one probe through and closes again.
 *
 * Simplified: network hops take a fixed 2–20 ms; the gRPC client and server
 * see the deadline at the same instant; the breaker run leaves out the pricing
 * call.
 */

export type DeadlineScenario = 'no-deadline' | 'deadline' | 'breaker';

const ROUTE_TIMEOUT_MS = 3_000;
const RECS_SLOW_MS = 9_000;
const RECS_BUDGET_MS = 250;
const RESERVE_MS = 200;
const PRICING_MS = 30;
const SKU = 'sku-4411';

const NODES: TraceNode[] = [
  { id: 'browser', kind: 'client', label: L('Browser', 'Trình duyệt'), caption: 'shop.example.com', position: { x: 0, y: 120 } },
  { id: 'envoy', kind: 'loadbalancer', label: same('edge-envoy'), caption: `route timeout ${ROUTE_TIMEOUT_MS / 1000}s`, position: { x: 200, y: 120 } },
  { id: 'product', kind: 'service', label: same('product-api'), caption: 'Go · net/http · grpc-go', position: { x: 400, y: 120 } },
  { id: 'pricing', kind: 'service', label: same('pricing'), caption: 'gRPC · p99 40 ms', position: { x: 620, y: 20 } },
  { id: 'recs', kind: 'service', label: same('recommendations'), caption: L('gRPC · optional', 'gRPC · không bắt buộc'), position: { x: 620, y: 220 } },
];

const LINKS: TraceLink[] = [
  { id: 'browser-envoy', a: 'browser', b: 'envoy', label: 'HTTPS', logical: true },
  { id: 'envoy-product', a: 'envoy', b: 'product', label: 'HTTP/1.1', logical: true },
  { id: 'product-pricing', a: 'product', b: 'pricing', label: 'gRPC', logical: true },
  { id: 'product-recs', a: 'product', b: 'recs', label: 'gRPC', logical: true },
];

interface Span {
  name: string;
  service: string;
  start: number;
  end?: number;
  status: Label;
}

function spansPanel(trace: string, spans: Span[]): StatePanel {
  return {
    id: 'spans',
    title: say('Trace {id}', 'Trace {id}', { id: `${trace.slice(0, 8)}…` }),
    columns: ['span', 'service', L('start', 'bắt đầu'), L('duration', 'thời lượng'), L('status', 'trạng thái')],
    rows: spans.map((span) => [span.name, span.service, `+${span.start} ms`, span.end === undefined ? L('(running)', '(đang chạy)') : duration(span.end - span.start), span.status]),
  };
}

function headers(id: string, summary: string, fields: { name: string; value: string; note?: LocalizedText }[]): Packet {
  return { id, summary, tone: 'http', layers: [{ name: 'Headers', fields }] };
}

/** Encodes a duration the way grpc-go writes the `grpc-timeout` header: at most 8 digits, then the unit. */
export function grpcTimeout(ms: number): string {
  const units: [number, string][] = [
    [1e6, 'n'],
    [1e3, 'u'],
    [1, 'm'],
    [1e-3, 'S'],
  ];
  for (const [perMs, unit] of units) {
    const value = Math.round(ms * perMs);
    if (value <= 99_999_999) return `${value}${unit}`;
  }
  return `${Math.round(ms / 3_600_000)}H`;
}

const INTRO: Record<DeadlineScenario, LocalizedText> = {
  'no-deadline': L(
    'The handler calls recommendations with `context.Background()` because someone wanted the call to “finish even if the user leaves”. A gRPC call without a deadline waits for ever, and the feature store behind recommendations takes 9 s today.',
    'Handler gọi recommendations bằng `context.Background()` vì ai đó muốn lời gọi “chạy xong kể cả khi người dùng bỏ đi”. Một lời gọi gRPC không có deadline sẽ chờ mãi mãi, và hôm nay feature store phía sau recommendations mất 9 giây mới trả lời.',
  ),
  deadline: L(
    'The handler reads the deadline Envoy announces in `x-envoy-expected-rq-timeout-ms`, derives every call from `r.Context()`, and gives the optional recommendations call its own, much smaller budget. grpc-go sends whatever time is left in the `grpc-timeout` header.',
    'Handler đọc deadline mà Envoy thông báo trong `x-envoy-expected-rq-timeout-ms`, tạo mọi lời gọi từ `r.Context()`, và cấp cho lời gọi recommendations (không bắt buộc) một ngân sách riêng nhỏ hơn nhiều. grpc-go gửi phần thời gian còn lại trong header `grpc-timeout`.',
  ),
  breaker: L(
    'The feature store has been down since 14:02. The recommendations call goes through a `gobreaker` circuit breaker that trips after more than 5 consecutive failures, stays open for `Timeout: 30s` and then lets `MaxRequests: 1` probe through. The pricing call is left out of this run.',
    'Feature store đã sập từ 14:02. Lời gọi recommendations đi qua một circuit breaker `gobreaker`, ngắt khi có hơn 5 lỗi liên tiếp, giữ trạng thái mở trong `Timeout: 30s` rồi cho `MaxRequests: 1` lời gọi thăm dò đi qua. Lần chạy này bỏ qua lời gọi pricing.',
  ),
};

function arrive(t: TraceBuilder, trace: string, rootSpan: string, label: LocalizedText): void {
  t.hop('browser', 'envoy', {
    duration: 20,
    title: same(`GET /products/${SKU}`),
    detail: label,
  });
  t.local('envoy', {
    title: L('Route matched, trace started', 'Khớp route, bắt đầu trace'),
    detail: say(
      'The route has `timeout: 3s`, so Envoy will answer the browser itself if `product-api` has not responded by then. The request carried no `traceparent`, so Envoy’s tracer starts trace `{trace}` and becomes its root span.',
      'Route có `timeout: 3s`, nên Envoy sẽ tự trả lời trình duyệt nếu tới lúc đó `product-api` chưa phản hồi. Request không mang `traceparent`, nên tracer của Envoy khởi tạo trace `{trace}` và trở thành span gốc.',
      { trace },
    ),
  });
  t.hop('envoy', 'product', {
    duration: 2,
    title: same(`GET /products/${SKU}`),
    detail: L('Envoy forwards the request with the trace context, a request id and the time it is willing to wait.', 'Envoy chuyển tiếp request kèm ngữ cảnh trace, một request id và khoảng thời gian nó sẵn lòng chờ.'),
    packet: headers('edge-headers', `GET /products/${SKU} HTTP/1.1`, [
      { name: 'traceparent', value: traceparent(trace, rootSpan), note: L('version-traceid-parentid-flags: the parent is Envoy’s span; flags 01 means sampled', 'version-traceid-parentid-flags: parent là span của Envoy; flags 01 nghĩa là được lấy mẫu') },
      { name: 'x-request-id', value: `${trace.slice(0, 8)}-${trace.slice(8, 12)}-4${trace.slice(13, 16)}-a${trace.slice(17, 20)}-${trace.slice(20, 32)}`, note: L('Envoy’s correlation id, also written to its access log', 'Correlation id của Envoy, cũng được ghi vào access log của nó') },
      { name: 'x-envoy-expected-rq-timeout-ms', value: String(ROUTE_TIMEOUT_MS), note: L('How long the caller will wait: the start of the timeout budget', 'Bên gọi sẽ chờ bao lâu: điểm khởi đầu của ngân sách timeout') },
    ]),
  });
}

function pricing(t: TraceBuilder, trace: string, spans: Span[], base: number, grpcHeader: string | undefined): void {
  const start = t.now - base;
  t.hop('product', 'pricing', {
    duration: 2,
    title: same('pricing.v1.Pricing/GetPrice'),
    detail: grpcHeader
      ? say('A required call, made with the request’s context: grpc-go turns the remaining deadline into `grpc-timeout: {h}`.', 'Một lời gọi bắt buộc, dùng context của request: grpc-go chuyển phần deadline còn lại thành `grpc-timeout: {h}`.', { h: grpcHeader })
      : L('A required call. It happens to be fast, so its missing deadline does no harm today.', 'Một lời gọi bắt buộc. Nó tình cờ nhanh, nên hôm nay việc thiếu deadline chưa gây hại gì.'),
    packet: headers('pricing-headers', 'POST /pricing.v1.Pricing/GetPrice HTTP/2', [
      { name: 'traceparent', value: traceparent(trace, spanId(31)), note: L('Same trace id, new parent id: product-api’s client span', 'Cùng trace id, parent id mới: client span của product-api') },
      { name: 'grpc-timeout', value: grpcHeader ?? '(absent)', note: grpcHeader ? L('Remaining deadline, in microseconds', 'Deadline còn lại, tính bằng micro giây') : L('No deadline on the context, so none on the wire', 'Context không có deadline, nên trên đường truyền cũng không có') },
    ]),
  });
  t.local('pricing', { duration: PRICING_MS, title: same(`SELECT amount FROM prices WHERE sku = '${SKU}'`), detail: L('A primary-key lookup, answered from the buffer cache.', 'Một lượt tra theo khoá chính, trả lời ngay từ buffer cache.') });
  t.hop('pricing', 'product', { duration: 2, status: 'success', title: same('OK · 2,490,000 VND'), detail: L('The price is the part of the page that cannot be faked, so this call has no fallback: if it fails, the page fails.', 'Giá là phần không thể làm giả trên trang, nên lời gọi này không có fallback: nó lỗi thì trang lỗi.') });
  spans.push({ name: 'GetPrice', service: 'pricing', start, end: t.now - base, status: 'OK' });
}

function noDeadline(): Trace {
  const trace = traceId(101);
  const t = traceBuilder({ id: 'backend-ms-no-deadline', title: L('A product page with no deadline', 'Trang sản phẩm không có deadline'), nodes: NODES, links: LINKS, lanes: ['browser', 'envoy', 'product', 'pricing', 'recs'] });
  t.phase(L('Request', 'Request'));
  arrive(t, trace, spanId(11), INTRO['no-deadline']);
  const base = 20;
  const spans: Span[] = [
    { name: 'ingress', service: 'edge-envoy', start: 0, status: '…' },
    { name: 'GET /products/{sku}', service: 'product-api', start: t.now - base, status: '…' },
  ];
  pricing(t, trace, spans, base, undefined);

  t.phase(L('Optional call without a deadline', 'Lời gọi không bắt buộc, không deadline'));
  const recsStart = t.now - base;
  t.hop('product', 'recs', {
    duration: 2,
    title: same('recs.v1.Recommender/Related'),
    detail: L('`ctx := context.Background()`: this context is never cancelled and has no deadline, so grpc-go sends no `grpc-timeout` and will wait as long as the server takes.', '`ctx := context.Background()`: context này không bao giờ bị huỷ và không có deadline, nên grpc-go không gửi `grpc-timeout` và sẽ chờ server bao lâu cũng được.'),
    packet: headers('recs-headers', 'POST /recs.v1.Recommender/Related HTTP/2', [
      { name: 'traceparent', value: traceparent(trace, spanId(41)), note: L('Propagated by the otelgrpc interceptor even though the context is new', 'Vẫn được interceptor otelgrpc truyền đi dù context là mới') },
      { name: 'grpc-timeout', value: '(absent)', note: L('No deadline: the server cannot know nobody is waiting', 'Không deadline: server không thể biết là chẳng còn ai chờ') },
    ]),
  });
  spans.push({ name: 'Related', service: 'recommendations', start: recsStart, status: '…' });
  t.local('recs', { duration: 1, title: L('Feature-store query starts', 'Truy vấn feature store bắt đầu'), detail: L('The feature store is reindexing and answers in about 9 s. Nothing here is broken, only slow, which is exactly what makes it dangerous: no error, no fast failure.', 'Feature store đang reindex và mất khoảng 9 giây mới trả lời. Không có gì hỏng, chỉ chậm, và chính điều đó mới nguy hiểm: không lỗi, không thất bại nhanh.'), state: [spansPanel(trace, spans)] });

  t.phase(L('The edge gives up', 'Biên mạng bỏ cuộc'));
  t.local('envoy', {
    wait: Math.max(0, ROUTE_TIMEOUT_MS - t.now),
    status: 'error',
    title: same('upstream request timeout'),
    detail: L('3 s since the request arrived. Envoy stops waiting, writes `504 UT` (upstream request timeout) to its access log and answers the browser itself.', 'Đã 3 giây kể từ khi request tới. Envoy thôi chờ, ghi `504 UT` (upstream request timeout) vào access log và tự trả lời trình duyệt.'),
  });
  const gaveUpAt = t.now;
  t.hop('envoy', 'browser', { duration: 20, status: 'error', title: same('HTTP/1.1 504 Gateway Timeout'), detail: L('Body: `upstream request timeout`. The user sees an error page after 3 s.', 'Body: `upstream request timeout`. Người dùng thấy trang lỗi sau 3 giây.') });
  t.hop('envoy', 'product', {
    duration: 2,
    status: 'dropped',
    title: L('Upstream stream reset', 'Reset luồng tới upstream'),
    detail: L('Envoy closes the connection to `product-api`. Go cancels `r.Context()` with `context canceled`, but the recommendations call is not derived from it, so nothing stops.', 'Envoy đóng kết nối tới `product-api`. Go huỷ `r.Context()` với `context canceled`, nhưng lời gọi recommendations không được tạo từ nó, nên chẳng có gì dừng lại.'),
  });
  spans[0] = { name: 'ingress', service: 'edge-envoy', start: 0, end: gaveUpAt, status: '504 UT' };
  t.local('product', { duration: 1, title: L('Still waiting on recommendations', 'Vẫn đang chờ recommendations'), detail: L('A goroutine, a gRPC stream and the response buffers stay allocated for a user who has already left. Under load, this is how memory and connection pools fill up.', 'Một goroutine, một luồng gRPC và các buffer phản hồi vẫn bị giữ cho một người dùng đã bỏ đi. Khi tải cao, đây chính là cách bộ nhớ và connection pool bị lấp đầy.'), state: [spansPanel(trace, spans)] });

  t.phase(L('Work nobody wants', 'Công việc không ai cần'));
  t.local('recs', { wait: Math.max(0, base + recsStart + 2 + RECS_SLOW_MS - t.now), title: L('Query returns after 9,000 ms', 'Truy vấn trả về sau 9.000 ms'), detail: L('The feature store did all of the work.', 'Feature store đã làm trọn công việc.') });
  t.hop('recs', 'product', { duration: 2, title: same('OK · 24 items'), detail: L('Recommendations answers successfully, to a caller whose caller is gone.', 'Recommendations trả lời thành công, cho một bên gọi mà bên gọi của nó đã đi mất.') });
  const end = t.now - base;
  spans[1] = { name: 'GET /products/{sku}', service: 'product-api', start: spans[1]?.start ?? 0, end: end + 1, status: L('client gone', 'client đã bỏ đi') };
  spans[spans.length - 1] = { name: 'Related', service: 'recommendations', start: recsStart, end, status: 'OK' };
  const wasted = end - (gaveUpAt - base);
  const summary = say(
    'The user got a 504 after 3 s, and product-api plus recommendations kept working for another {wasted} for nobody. A timeout has to exist at every hop and be derived from the caller’s: here the inner call outlived the outer one by six seconds.',
    'Người dùng nhận 504 sau 3 giây, còn product-api cùng recommendations tiếp tục làm việc thêm {wasted} cho chẳng ai cả. Mỗi chặng đều phải có timeout và nó phải được suy ra từ timeout của bên gọi: ở đây lời gọi bên trong sống lâu hơn lời gọi bên ngoài sáu giây.',
    { wasted: durationText(wasted) },
  );
  t.local('product', {
    duration: 1,
    status: 'error',
    title: same('write: broken pipe'),
    detail: L('The handler renders the page and `w.Write` fails with `write tcp 10.0.4.17:8080->10.0.1.5:51234: write: broken pipe`. The span closes with a status that only a trace can explain.', 'Handler render trang và `w.Write` thất bại với `write tcp 10.0.4.17:8080->10.0.1.5:51234: write: broken pipe`. Span đóng lại với một trạng thái mà chỉ trace mới giải thích được.'),
    state: [spansPanel(trace, spans)],
  });
  t.phase(L('Result', 'Kết quả'));
  t.local('browser', { duration: 1, status: 'error', title: L('504 after 3 s, 6 s of wasted work', '504 sau 3 giây, 6 giây công việc bỏ phí'), detail: summary });
  return t.build({ ok: false, code: 'gateway-timeout', summary }, { status: 504, userMs: gaveUpAt + 20, wastedMs: wasted });
}

function withDeadline(): Trace {
  const trace = traceId(202);
  const t = traceBuilder({ id: 'backend-ms-deadline', title: L('A product page with a deadline budget', 'Trang sản phẩm với ngân sách deadline'), nodes: NODES, links: LINKS, lanes: ['browser', 'envoy', 'product', 'pricing', 'recs'] });
  t.phase(L('Request', 'Request'));
  arrive(t, trace, spanId(12), INTRO.deadline);
  const base = 20;
  const deadline = base + ROUTE_TIMEOUT_MS;
  const spans: Span[] = [
    { name: 'ingress', service: 'edge-envoy', start: 0, status: '…' },
    { name: 'GET /products/{sku}', service: 'product-api', start: t.now - base, status: '…' },
  ];
  t.local('product', {
    title: L('Deadline set from the edge', 'Đặt deadline theo biên mạng'),
    detail: say(
      '`ctx, cancel := context.WithTimeout(r.Context(), 3000*time.Millisecond)`. The deadline is fixed now; every hop below spends from the same budget instead of starting its own clock. {left} ms remain.',
      '`ctx, cancel := context.WithTimeout(r.Context(), 3000*time.Millisecond)`. Deadline được chốt ngay lúc này; mọi chặng bên dưới tiêu từ cùng một ngân sách thay vì tự bấm đồng hồ riêng. Còn lại {left} ms.',
      { left: digits(deadline - t.now) },
    ),
  });
  pricing(t, trace, spans, base, grpcTimeout(deadline - t.now));

  t.phase(L('Optional call with its own budget', 'Lời gọi không bắt buộc có ngân sách riêng'));
  const remaining = deadline - t.now;
  const budget = Math.min(remaining - RESERVE_MS, RECS_BUDGET_MS);
  t.local('product', {
    title: say('Budget for recommendations: {b} ms', 'Ngân sách cho recommendations: {b} ms', { b: budget }),
    detail: say(
      '{left} ms are left. Recommendations is optional and its p99 is 120 ms on a normal day, so it gets `min(remaining − 200 ms, 250 ms)`: 200 ms stay in reserve to render the page with a fallback.',
      'Còn {left} ms. Recommendations không bắt buộc và p99 của nó ngày thường là 120 ms, nên nó nhận `min(remaining − 200 ms, 250 ms)`: 200 ms được giữ lại để render trang với fallback.',
      { left: digits(remaining) },
    ),
  });
  const recsStart = t.now - base;
  t.hop('product', 'recs', {
    duration: 2,
    title: same('recs.v1.Recommender/Related'),
    detail: say('`rctx, cancel := context.WithTimeout(ctx, {b}*time.Millisecond)`. The deadline travels with the call as `grpc-timeout: {h}`, so the server knows when to stop.', '`rctx, cancel := context.WithTimeout(ctx, {b}*time.Millisecond)`. Deadline đi cùng lời gọi dưới dạng `grpc-timeout: {h}`, nên server biết khi nào cần dừng.', { b: budget, h: grpcTimeout(budget) }),
    packet: headers('recs-headers', 'POST /recs.v1.Recommender/Related HTTP/2', [
      { name: 'traceparent', value: traceparent(trace, spanId(42)), note: L('Same trace, product-api’s client span as parent', 'Cùng trace, client span của product-api làm parent') },
      { name: 'grpc-timeout', value: grpcTimeout(budget), note: L('The server sets its own context deadline from this', 'Server đặt deadline cho context của chính nó dựa trên giá trị này') },
    ]),
  });
  spans.push({ name: 'Related', service: 'recommendations', start: recsStart, status: '…' });
  t.local('recs', { duration: 1, title: L('Feature-store query starts with the request context', 'Truy vấn feature store bắt đầu với context của request'), detail: L('`pool.Query(ctx, …)`: the database driver watches the same context.', '`pool.Query(ctx, …)`: driver cơ sở dữ liệu theo dõi cùng context đó.') });

  t.phase(L('The deadline fires', 'Deadline kích hoạt'));
  t.local('recs', {
    wait: Math.max(0, base + recsStart + budget - t.now),
    status: 'error',
    title: same('ERROR: canceling statement due to user request'),
    detail: L('The server’s context expires; pgx sends a cancel request and PostgreSQL stops the query (SQLSTATE `57014`). The feature store does 250 ms of work instead of 9 s.', 'Context phía server hết hạn; pgx gửi cancel request và PostgreSQL dừng truy vấn (SQLSTATE `57014`). Feature store chỉ làm 250 ms công việc thay vì 9 giây.'),
  });
  t.local('product', {
    status: 'error',
    title: same('code = DeadlineExceeded'),
    detail: L('The client does not wait for the server to agree: `rpc error: code = DeadlineExceeded desc = context deadline exceeded` comes from its own timer.', 'Client không chờ server đồng ý: `rpc error: code = DeadlineExceeded desc = context deadline exceeded` đến từ chính bộ hẹn giờ của nó.'),
  });
  spans[spans.length - 1] = { name: 'Related', service: 'recommendations', start: recsStart, end: t.now - base, status: 'DEADLINE_EXCEEDED' };
  t.local('product', {
    duration: 3,
    status: 'success',
    title: L('Fallback: cached “popular in Audio”', 'Fallback: danh sách “phổ biến trong Audio” đã cache'),
    detail: L('The page renders with a list refreshed every 10 minutes in process memory and a `degraded=recommendations` attribute on the span, so dashboards can count degraded pages.', 'Trang được render với một danh sách làm mới 10 phút một lần trong bộ nhớ tiến trình, kèm thuộc tính `degraded=recommendations` trên span, để dashboard đếm được số trang bị suy giảm.'),
  });
  t.hop('product', 'envoy', { duration: 3, status: 'success', title: same('HTTP/1.1 200 OK'), detail: L('Well inside the 3 s budget.', 'Nằm gọn trong ngân sách 3 giây.') });
  t.hop('envoy', 'browser', { duration: 20, status: 'success', title: same('HTTP/1.1 200 OK'), detail: L('The user sees the full page; only the related-items row is generic.', 'Người dùng thấy trang đầy đủ; chỉ có hàng sản phẩm liên quan là chung chung.') });
  const total = t.now;
  spans[0] = { name: 'ingress', service: 'edge-envoy', start: 0, end: total - 20, status: '200' };
  spans[1] = { name: 'GET /products/{sku}', service: 'product-api', start: spans[1]?.start ?? 0, end: total - 23, status: L('200 degraded', '200, có suy giảm') };
  const summary = say(
    'The page answered in {ms} with a fallback, and no service did work after the user stopped waiting. One deadline set at the edge, inherited by every call, with a smaller budget for the optional one and time reserved to degrade.',
    'Trang trả lời trong {ms} với fallback, và không dịch vụ nào làm việc sau khi người dùng thôi chờ. Một deadline đặt ở biên mạng, được mọi lời gọi kế thừa, với ngân sách nhỏ hơn cho lời gọi không bắt buộc và thời gian dành riêng để suy giảm.',
    { ms: durationText(total) },
  );
  t.phase(L('Result', 'Kết quả'));
  t.local('browser', { duration: 1, status: 'success', title: say('200 in {ms}, degraded', '200 trong {ms}, có suy giảm', { ms: durationText(total) }), detail: summary, state: [spansPanel(trace, spans)] });
  return t.build({ ok: true, code: 'degraded', summary }, { status: 200, userMs: total, wastedMs: 0 });
}

function breakerPanel(state: 'OPEN' | 'HALF-OPEN' | 'CLOSED', failures: number, note: Label): StatePanel {
  return {
    id: 'breaker',
    nodeId: 'product',
    title: L('gobreaker “recommendations”', 'gobreaker “recommendations”'),
    rows: [
      { label: L('State', 'Trạng thái'), value: state, changed: true },
      { label: 'ConsecutiveFailures', value: String(failures) },
      { label: 'ReadyToTrip', value: 'ConsecutiveFailures > 5' },
      { label: 'Timeout (open → half-open)', value: '30s' },
      { label: 'MaxRequests (half-open)', value: '1' },
      { label: L('Note', 'Ghi chú'), value: note },
    ],
  };
}

function breaker(): Trace {
  const trace = traceId(303);
  const t = traceBuilder({ id: 'backend-ms-breaker', title: L('A circuit breaker fails fast and heals', 'Circuit breaker thất bại nhanh rồi tự lành'), nodes: NODES, links: LINKS, lanes: ['browser', 'envoy', 'product', 'pricing', 'recs'] });
  t.phase(L('14:02:11 · breaker opens', '14:02:11 · breaker mở'));
  t.local('product', {
    status: 'error',
    title: L('State change: closed → open', 'Đổi trạng thái: closed → open'),
    detail: L('Six recommendations calls in a row ended in `DeadlineExceeded`. `ReadyToTrip` returns true and every call for the next 30 s is refused without touching the network. That stops `product-api` paying 250 ms per page for a call that cannot succeed, and stops it piling load on a feature store that is trying to recover.', 'Sáu lời gọi recommendations liên tiếp kết thúc bằng `DeadlineExceeded`. `ReadyToTrip` trả về true và mọi lời gọi trong 30 giây tiếp theo bị từ chối mà không chạm tới mạng. Nhờ vậy `product-api` không phải trả 250 ms cho mỗi trang vì một lời gọi không thể thành công, và cũng không dồn thêm tải lên một feature store đang cố hồi phục.'),
    state: [breakerPanel('OPEN', 6, L('opened 14:02:11', 'mở lúc 14:02:11'))],
  });

  t.phase(L('14:02:20 · request A', '14:02:20 · request A'));
  arrive(t, trace, spanId(13), INTRO.breaker);
  t.local('product', {
    status: 'error',
    title: same('circuit breaker is open'),
    detail: L('`cb.Execute(...)` returns `gobreaker.ErrOpenState` in microseconds. No connection, no goroutine waiting, no load on recommendations.', '`cb.Execute(...)` trả về `gobreaker.ErrOpenState` chỉ trong vài micro giây. Không kết nối, không goroutine nào phải chờ, không thêm tải lên recommendations.'),
  });
  t.local('product', { duration: 3, status: 'success', title: L('Fallback: cached list', 'Fallback: danh sách đã cache'), detail: L('The same degraded page as with a timeout, but 250 ms sooner.', 'Cùng một trang suy giảm như khi có timeout, nhưng sớm hơn 250 ms.') });
  t.hop('product', 'envoy', { duration: 3, status: 'success', title: same('HTTP/1.1 200 OK'), detail: L('Degraded but fast.', 'Có suy giảm nhưng nhanh.') });
  t.hop('envoy', 'browser', { duration: 20, status: 'success', title: same('HTTP/1.1 200 OK'), detail: L('Request A done.', 'Request A xong.') });
  const fastMs = t.now;

  t.phase(L('14:02:41 · half-open', '14:02:41 · half-open'));
  t.local('product', {
    wait: 21_000 - fastMs + 60,
    title: L('Timeout elapsed: open → half-open', 'Hết Timeout: open → half-open'),
    detail: L('30 s after opening, the breaker lets a limited number of calls through to find out whether the dependency is back. Everything beyond `MaxRequests` is still refused.', '30 giây sau khi mở, breaker cho một số lượng lời gọi giới hạn đi qua để kiểm tra dependency đã quay lại chưa. Mọi lời gọi vượt quá `MaxRequests` vẫn bị từ chối.'),
    state: [breakerPanel('HALF-OPEN', 0, L('probing', 'đang thăm dò'))],
  });
  t.phase(L('14:02:43 · request B probes', '14:02:43 · request B thăm dò'));
  t.local('product', { wait: 2_000, title: L('Request B is the probe', 'Request B là lời thăm dò'), detail: L('Its recommendations call is allowed through, with the usual 250 ms budget.', 'Lời gọi recommendations của nó được cho qua, với ngân sách 250 ms như thường lệ.') });
  t.hop('product', 'recs', {
    duration: 2,
    title: same('recs.v1.Recommender/Related'),
    detail: say('`grpc-timeout: {h}`, `traceparent` of a new trace.', '`grpc-timeout: {h}`, `traceparent` của một trace mới.', { h: grpcTimeout(RECS_BUDGET_MS) }),
  });
  t.local('product', {
    duration: 1,
    status: 'error',
    title: same('too many requests'),
    detail: L('Request C arrives while the probe is in flight. Half-open admits only `MaxRequests` calls, so C gets `gobreaker.ErrTooManyRequests` and the cached list.', 'Request C tới khi lời thăm dò đang chạy. Half-open chỉ nhận `MaxRequests` lời gọi, nên C nhận `gobreaker.ErrTooManyRequests` và danh sách đã cache.'),
  });
  t.local('recs', { duration: 80, title: L('Feature store answers in 80 ms', 'Feature store trả lời trong 80 ms'), detail: L('The outage is over.', 'Sự cố đã qua.') });
  t.hop('recs', 'product', { duration: 2, status: 'success', title: same('OK · 24 items'), detail: L('The probe succeeds.', 'Lời thăm dò thành công.') });
  t.local('product', {
    status: 'success',
    title: L('State change: half-open → closed', 'Đổi trạng thái: half-open → closed'),
    detail: L('`MaxRequests` consecutive successes close the breaker. A failure here would have reopened it for another 30 s.', '`MaxRequests` lần thành công liên tiếp sẽ đóng breaker. Nếu lần này lỗi, breaker sẽ mở lại thêm 30 giây.'),
    state: [breakerPanel('CLOSED', 0, L('closed 14:02:43', 'đóng lúc 14:02:43'))],
  });
  t.hop('product', 'envoy', { duration: 3, status: 'success', title: same('HTTP/1.1 200 OK'), detail: L('Request B gets real recommendations.', 'Request B nhận gợi ý thật.') });
  t.hop('envoy', 'browser', { duration: 20, status: 'success', title: same('HTTP/1.1 200 OK'), detail: L('Normal service is back.', 'Dịch vụ bình thường trở lại.') });
  const summary = L(
    'While the breaker was open, pages were served in tens of milliseconds and recommendations received no traffic at all; one probe was enough to close it again. A breaker needs a timeout underneath it to have any failures to count, and a fallback above it to have something to serve.',
    'Khi breaker mở, các trang được phục vụ trong vài chục mili giây và recommendations không nhận chút lưu lượng nào; chỉ cần một lời thăm dò là đủ để đóng lại. Breaker cần một timeout bên dưới để có lỗi mà đếm, và một fallback bên trên để có thứ mà phục vụ.',
  );
  t.phase(L('Result', 'Kết quả'));
  t.local('browser', { duration: 1, status: 'success', title: L('Fail fast, then recover', 'Thất bại nhanh, rồi hồi phục'), detail: summary });
  return t.build({ ok: true, code: 'fail-fast', summary }, { openRequestMs: fastMs, probes: 1, rejectedInHalfOpen: 1, finalState: 'closed' });
}

export function deadlineTrace(scenario: DeadlineScenario): Trace {
  return scenario === 'no-deadline' ? noDeadline() : scenario === 'deadline' ? withDeadline() : breaker();
}

export const noDeadlineScenario = () => deadlineTrace('no-deadline');
export const deadlineScenario = () => deadlineTrace('deadline');
export const breakerScenario = () => deadlineTrace('breaker');
