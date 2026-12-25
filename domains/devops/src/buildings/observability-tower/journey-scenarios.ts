import { L, same, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type Label, type StatePanel, type Trace, type TraceBuilder, type TraceLink, type TraceNode } from '@techverse/lab-engine';
import { terminalPanel } from '../cluster-harbor/kube';
import { judge, LOST_INVOICE, spansOf, traceIdOf, traceLines, traceparent, type Carry, type Fragment, type Sampler, type Span } from './journey';

/**
 * The same failed invoice three times: with the context stored next to the
 * order, without any context on the message, and with two Collectors that each
 * judge half of the trace.
 */

export const JOURNEY_NODES: TraceNode[] = [
  { id: 'api', kind: 'server', label: same('checkout-api'), caption: L('answers in 180 ms', 'trả lời trong 180 ms'), position: { x: 0, y: 0 } },
  { id: 'outbox', kind: 'database', label: L('Orders and outbox', 'Bảng orders và outbox'), caption: 'PostgreSQL', position: { x: 210, y: 0 } },
  { id: 'relay', kind: 'process', label: same('outbox-relay'), caption: L('reads the table, publishes', 'đọc bảng, đăng message'), position: { x: 420, y: 0 } },
  { id: 'queue', kind: 'queue', label: L('Topic orders', 'Topic orders'), caption: 'Kafka', position: { x: 630, y: 0 } },
  { id: 'worker', kind: 'server', label: same('invoice-worker'), caption: L('calls pdf-service', 'gọi pdf-service'), position: { x: 840, y: 0 } },
  { id: 'collector', kind: 'process', label: L('Collectors', 'Các Collector'), caption: 'tail_sampling', position: { x: 420, y: 190 } },
  { id: 'tempo', kind: 'storage', label: L('Trace store', 'Kho trace'), caption: 'Tempo', position: { x: 740, y: 190 } },
];
export const JOURNEY_LINKS: TraceLink[] = [
  { id: 'api-outbox', a: 'api', b: 'outbox', label: 'INSERT' },
  { id: 'outbox-relay', a: 'outbox', b: 'relay', label: 'SELECT' },
  { id: 'relay-queue', a: 'relay', b: 'queue', label: L('message and headers', 'message và header') },
  { id: 'queue-worker', a: 'queue', b: 'worker', label: L('consume', 'nhận') },
  { id: 'api-collector', a: 'api', b: 'collector', label: 'OTLP', logical: true },
  { id: 'relay-collector', a: 'relay', b: 'collector', label: 'OTLP', logical: true },
  { id: 'worker-collector', a: 'worker', b: 'collector', label: 'OTLP', logical: true },
  { id: 'collector-tempo', a: 'collector', b: 'tempo', label: L('kept traces', 'trace được giữ') },
];

export function journeyTrace(id: string, title: LocalizedText): TraceBuilder {
  return traceBuilder({ id: `observability-journey-${id}`, title, nodes: JOURNEY_NODES, links: JOURNEY_LINKS, lanes: JOURNEY_NODES.map((node) => node.id) });
}

export const BY_TRACE: Sampler = { kind: 'tail', share: 0.01, routing: 'trace', wait: 60 };

export function spanOf(spans: Span[], name: string): Span {
  const span = spans.find((one) => one.name === name);
  if (!span) throw new Error(`no span ${name}`);
  return span;
}

/** What Tempo shows for a trace id. */
export function viewPanel(spans: Span[], traceId: string, id = 'view'): StatePanel {
  return terminalPanel('tempo', `Tempo: ${traceId}`, traceLines(spans, traceId), id);
}

export function decisionPanel(fragments: Fragment[]): StatePanel {
  const reason: Record<Fragment['reason'], Label> = { error: L('keep: an error', 'giữ: có lỗi'), slow: L('keep: slow', 'giữ: chậm'), share: L('keep: random share', 'giữ: trúng tỷ lệ ngẫu nhiên'), 'not sampled': L('drop', 'bỏ'), evicted: L('evicted before the decision', 'bị đẩy ra trước khi quyết định') };
  return {
    id: 'decisions',
    nodeId: 'collector',
    title: L('Decisions of the Collectors', 'Quyết định của các Collector'),
    columns: ['collector', 'trace', L('spans', 'span'), L('decision', 'quyết định')],
    rows: fragments.map((one) => [`collector-${one.collector}`, `${one.traceId.slice(0, 8)}…`, one.spans.map((span) => span.name).join(', '), reason[one.reason]]),
  };
}

/** From the click to the published message; every scenario starts like this. */
function untilQueue(t: TraceBuilder, spans: Span[], carry: Carry): void {
  const root = spanOf(spans, 'POST /checkout');
  t.phase(L('The request', 'Request'));
  t.local('api', { duration: 180, title: L('POST /checkout: a new trace', 'POST /checkout: một trace mới'), detail: L('No `traceparent` came in, so the SDK draws a trace id. Every span of this request gets it, and so does every log line.', 'Không có `traceparent` nào gửi tới, nên SDK rút một trace id. Mọi span của request này đều mang nó, và mọi dòng log cũng vậy.'), state: [terminalPanel('api', 'current context', [`traceparent: ${traceparent(root)}`])] });
  t.hop('api', 'outbox', { duration: 20, title: carry === 'row' ? L('Order, message and traceparent in one transaction', 'Đơn hàng, message và traceparent trong một transaction') : L('Order and message in one transaction', 'Đơn hàng và message trong một transaction'), detail: L('The customer has an answer after 180 ms. The invoice is made later, by somebody else.', 'Khách nhận câu trả lời sau 180 ms. Hoá đơn được làm sau, bởi một tiến trình khác.'), state: [terminalPanel('outbox', 'SELECT topic, payload, traceparent FROM outbox', [`orders | {"order":"o-${root.request}"} | ${carry === 'row' ? traceparent(root) : 'NULL'}`])] });
  t.phase(L('Across the queue', 'Qua hàng đợi'));
  t.hop('outbox', 'relay', { duration: 400, title: L('Another process picks it up', 'Một tiến trình khác lấy nó lên'), detail: L('The context lived in the memory of `checkout-api`. A loop that reads a table knows nothing about it.', 'Context sống trong bộ nhớ của `checkout-api`. Một vòng lặp đọc bảng không biết gì về nó.') });
}

export function contextCarried(): Trace {
  const spans = spansOf(LOST_INVOICE, 'row');
  const fragments = judge(spans, BY_TRACE);
  const worker = spanOf(spans, 'process orders');
  const t = journeyTrace('carried', L('One trace across the queue', 'Một trace xuyên qua hàng đợi'));
  untilQueue(t, spans, 'row');
  t.hop('relay', 'queue', { duration: 10, title: L('The stored context goes into the header', 'Context đã lưu đi vào header'), detail: L('The relay reads the column, starts its span `send orders` as a child of it, and injects the new context into the message headers.', 'Relay đọc cột đó, mở span `send orders` làm con của nó, rồi ghi context mới vào header của message.'), state: [terminalPanel('queue', "kcat -C -b kafka:9092 -t orders -c 1 -f 'Headers: %h\\n'", [`Headers: traceparent=${traceparent(spanOf(spans, 'send orders'))}`])] });
  t.hop('queue', 'worker', { duration: Math.round((worker.start - 0.58) * 1000), title: L(`${Math.round(worker.start)} seconds later: the invoice`, `${Math.round(worker.start)} giây sau: hoá đơn`), detail: L('The worker extracts the header and continues the trace. pdf-service answers with an error.', 'Worker đọc header và nối tiếp trace. pdf-service trả về lỗi.'), status: 'error' });
  t.phase(L('What is kept', 'Những gì được giữ'));
  t.hop('worker', 'collector', { duration: 5000, title: L('The last spans arrive within the wait', 'Các span cuối tới trong thời gian chờ'), detail: L('Same trace id, same Collector. It has waited for 60 seconds before it decides, so it sees the error.', 'Cùng trace id, cùng Collector. Nó chờ 60 giây rồi mới quyết định, nên nó thấy lỗi.'), state: [decisionPanel(fragments)] });
  t.hop('collector', 'tempo', { duration: 100, status: 'success', title: L('One trace, from the click to the error', 'Một trace, từ cú bấm tới lỗi'), detail: L('The gap in the middle is the time in the queue. That is an answer too.', 'Khoảng trống ở giữa là thời gian nằm trong hàng đợi. Đó cũng là một câu trả lời.'), state: [viewPanel(spans, traceIdOf(LOST_INVOICE))] });
  return t.build({ ok: true, code: 'whole-trace', summary: L('Six spans of four services under one trace id, and the error at the end explains the missing invoice.', 'Sáu span của bốn service dưới một trace id, và lỗi ở cuối giải thích vì sao thiếu hoá đơn.') }, { traces: new Set(spans.map((span) => span.traceId)).size, kept: fragments.filter((one) => one.reason === 'error').length });
}

export function contextLost(): Trace {
  const spans = spansOf(LOST_INVOICE, 'none');
  const fragments = judge(spans, BY_TRACE);
  const worker = spanOf(spans, 'process orders');
  const t = journeyTrace('lost', L('The trace breaks at the queue', 'Trace gãy ở hàng đợi'));
  untilQueue(t, spans, 'none');
  t.hop('relay', 'queue', { duration: 10, status: 'error', title: L('A message without a traceparent', 'Một message không có traceparent'), detail: L('No error, no warning. A missing header is allowed by the standard.', 'Không lỗi, không cảnh báo. Chuẩn cho phép thiếu header.'), state: [terminalPanel('queue', "kcat -C -b kafka:9092 -t orders -c 1 -f 'Headers: %h\\n'", ['Headers: '])] });
  t.hop('queue', 'worker', { duration: Math.round((worker.start - 0.58) * 1000), status: 'error', title: L('The worker starts a new trace', 'Worker mở một trace mới'), detail: L('Without a parent, `process orders` becomes the root of a trace with its own id.', 'Không có span cha, `process orders` trở thành gốc của một trace với id riêng.') });
  t.phase(L('What is kept', 'Những gì được giữ'));
  t.hop('worker', 'collector', { duration: 5000, status: 'error', title: L('Different traces, different decisions', 'Trace khác nhau, quyết định khác nhau'), detail: L('For the Collectors, these traces have nothing to do with each other. The part with the error is kept. The checkout looks like ten thousand others and is dropped.', 'Với các Collector, những trace này chẳng liên quan gì tới nhau. Phần có lỗi được giữ. Lượt checkout trông như hàng vạn lượt khác và bị bỏ.'), state: [decisionPanel(fragments)] });
  t.hop('collector', 'tempo', { duration: 100, status: 'error', title: L('An error without a beginning', 'Một lỗi không có phần đầu'), detail: L('You see that pdf-service failed. Whose order was it, and what was in the request? The trace does not say.', 'Bạn thấy pdf-service lỗi. Đó là đơn của ai, và request có gì? Trace không nói.'), state: [viewPanel(spans, worker.traceId)] });
  return t.build({ ok: false, code: 'broken-trace', summary: L('The request is spread over several trace ids, and only the last part survived.', 'Request bị rải ra nhiều trace id, và chỉ phần cuối còn lại.') }, { traces: new Set(spans.map((span) => span.traceId)).size });
}

export function halvesJudged(): Trace {
  const spans = spansOf(LOST_INVOICE, 'row');
  const anywhere = judge(spans, { ...BY_TRACE, routing: 'any' });
  const stored = anywhere.filter((one) => one.reason === 'error').flatMap((one) => one.spans);
  const hasty = judge(spans, { ...BY_TRACE, wait: 10 });
  const t = journeyTrace('halves', L('Collectors that see only a part', 'Các Collector chỉ thấy một phần'));
  untilQueue(t, spans, 'row');
  t.hop('relay', 'queue', { duration: 10, title: L('The context travels along', 'Context đi cùng'), detail: L('Propagation is fine this time: one trace id everywhere.', 'Lần này việc truyền context ổn: một trace id ở mọi nơi.') });
  t.hop('queue', 'worker', { duration: Math.round((spanOf(spans, 'process orders').start - 0.58) * 1000), status: 'error', title: L('The invoice fails', 'Hoá đơn thất bại'), detail: L('The error is in the last three spans.', 'Lỗi nằm trong ba span cuối.') });
  t.phase(L('Three Collectors behind one Service', 'Ba Collector sau một Service'));
  t.hop('worker', 'collector', { duration: 5000, status: 'error', title: L('Every pod sends to any Collector', 'Pod gửi tới Collector nào cũng được'), detail: L('Each Collector holds some spans of the trace, takes them for the whole and decides alone.', 'Mỗi Collector giữ vài span của trace, tưởng đó là toàn bộ rồi tự quyết định một mình.'), state: [decisionPanel(anywhere)] });
  t.hop('collector', 'tempo', { duration: 100, status: 'error', title: L(`${stored.length} of ${spans.length} spans are stored`, `${stored.length} trên ${spans.length} span được lưu`), detail: L('Viewers show such a trace with a missing root span.', 'Công cụ xem trace sẽ báo thiếu span gốc.'), state: [viewPanel(stored, traceIdOf(LOST_INVOICE))] });
  t.phase(L('One Collector for the trace, but in a hurry', 'Một Collector cho cả trace, nhưng vội vàng'));
  t.local('collector', { duration: 10_000, status: 'error', title: L('decision_wait: 10s is shorter than the queue', 'decision_wait: 10s ngắn hơn hàng đợi'), detail: L('After 10 seconds the Collector knows a healthy checkout and drops it. The error arrives later and inherits the decision: dropped.', 'Sau 10 giây, Collector chỉ biết một lượt checkout khoẻ mạnh và bỏ nó. Lỗi tới sau và thừa hưởng quyết định đó: bị bỏ.'), state: [decisionPanel(hasty)] });
  return t.build({ ok: false, code: 'fragments', summary: L('Tail sampling needs all spans of a trace in one place, and it needs to wait for the slowest one.', 'Tail sampling cần mọi span của một trace ở cùng một nơi, và cần chờ tới span chậm nhất.') }, { stored: stored.length, hasty: hasty.filter((one) => one.reason === 'error').length });
}
