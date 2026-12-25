import { L, same, type LocalizedText } from '@techverse/i18n';
import type { ChallengeDefinition, Trace } from '@techverse/lab-engine';
import { shell, table } from '../cluster-harbor/kube';
import { failed, fateOf, judge, LOST_INVOICE, REQUESTS, runDay, spansOf, traceIdOf, traceLines, traceparent, type Carry, type Sampler } from './journey';
import { BY_TRACE, decisionPanel, journeyTrace, spanOf, viewPanel } from './journey-scenarios';

/**
 * Challenge: every service is instrumented, errors are always sampled, and
 * still no failed invoice leads back to its order. Every fix changes the
 * context on the message or the sampler and runs the same day again.
 */

interface Setup {
  carry: Carry;
  sampler: Sampler;
}
const NOW: Setup = { carry: 'none', sampler: BY_TRACE };

function replay(id: string, setup: Setup, fix?: { title: LocalizedText; detail: LocalizedText }): Trace {
  const spans = spansOf(LOST_INVOICE, setup.carry);
  const worker = spanOf(spans, 'process orders');
  const day = runDay(setup.carry, setup.sampler);
  const lone = Array.from({ length: REQUESTS }, (_, index) => index).filter((index) => fateOf(index) === 'card').length;
  const ok = day.explained === day.failed;
  const t = journeyTrace(`trail-${id}`, L('Looking for the order behind a failed invoice', 'Tìm đơn hàng đằng sau một hoá đơn lỗi'));
  if (fix) {
    t.phase(L('Your fix', 'Cách sửa của bạn'));
    t.local(setup.carry === NOW.carry ? 'collector' : 'relay', { duration: 1000, ...fix });
  }
  t.phase(L('One order', 'Một đơn hàng'));
  t.hop('api', 'outbox', { duration: 180, title: L(`Order o-${LOST_INVOICE} is accepted`, `Đơn o-${LOST_INVOICE} được nhận`), detail: L(`Trace \`${traceIdOf(LOST_INVOICE)}\`.`, `Trace \`${traceIdOf(LOST_INVOICE)}\`.`) });
  t.hop('relay', 'queue', { duration: 400, title: L('The relay publishes it', 'Relay đăng nó lên'), detail: L('The table is read every 500 ms.', 'Bảng được đọc mỗi 500 ms.') });
  t.hop('queue', 'worker', { duration: Math.round(worker.start * 1000), status: 'error', title: L('The invoice fails', 'Hoá đơn thất bại'), detail: L(`The log line of the worker names trace \`${worker.traceId}\`.`, `Dòng log của worker ghi trace \`${worker.traceId}\`.`) });
  t.hop('worker', 'collector', { duration: 5000, title: L('The Collectors decide', 'Các Collector quyết định'), detail: L('Errors are always kept.', 'Lỗi luôn được giữ.'), state: [decisionPanel(judge(spans, setup.sampler))] });
  t.phase(L('Support opens the trace', 'Bộ phận hỗ trợ mở trace'));
  t.local('tempo', { duration: 1000, status: ok ? 'success' : 'error', title: ok ? L('From the click to the error', 'Từ cú bấm tới lỗi') : L('No checkout in this trace', 'Không có checkout trong trace này'), detail: L(`Failed orders with one complete trace today: ${day.explained} of ${day.failed}. (${lone} failed at the card payment and never reached the queue.)`, `Số đơn lỗi có một trace đầy đủ hôm nay: ${day.explained} trên ${day.failed}. (${lone} đơn lỗi ngay ở bước thanh toán thẻ và chưa từng tới hàng đợi.)`), state: [viewPanel(spans, worker.traceId)] });
  return t.build({ ok, code: ok ? 'connected' : 'disconnected', summary: ok ? L('Each failed invoice leads back to the request that ordered it.', 'Mỗi hoá đơn lỗi đều dẫn ngược về request đã đặt nó.') : L(`${day.failed - day.explained} failed orders of the day have no complete trace.`, `${day.failed - day.explained} đơn lỗi trong ngày không có trace đầy đủ.`) }, { explained: day.explained, failed: day.failed });
}

// --- Diagnostics ------------------------------------------------------------------------------

const incident = () => spansOf(LOST_INVOICE, NOW.carry);
const workerSpan = () => spanOf(incident(), 'process orders');
const show = (traceId: string) => [`Tempo, trace ${traceId}`, ...traceLines(incident(), traceId)].join('\n');

/** For each service: does its first span of the request have a parent, and in which trace is it? */
function entryRows(): string[][] {
  const counts = new Map<string, { roots: number; all: number }>();
  for (let request = 0; request < REQUESTS; request += 1) {
    if (!failed(request)) continue;
    const services = new Set<string>();
    for (const span of spansOf(request, NOW.carry)) {
      if (services.has(span.service)) continue;
      services.add(span.service);
      const count = counts.get(span.service) ?? { roots: 0, all: 0 };
      count.all += 1;
      if (!span.parentId) count.roots += 1;
      counts.set(span.service, count);
    }
  }
  return [...counts].map(([service, count]) => [service, String(count.all), String(count.roots)]);
}

const HEADERS = "kcat -C -b kafka:9092 -t orders -o -1 -c 1 -f 'Key: %k\\nHeaders: %h\\n'";
const LOG = "kubectl logs deploy/invoice-worker | jq -c 'select(.level==\"ERROR\")' | head -1";

const FIXES: Record<string, { setup: Setup; title: LocalizedText; detail: LocalizedText; feedback: LocalizedText }> = {
  wait: {
    setup: { ...NOW, sampler: { ...BY_TRACE, wait: 120 } },
    title: same('decision_wait: 120s'),
    detail: L('Twice as long, for the slowest invoices.', 'Lâu gấp đôi, dành cho các hoá đơn chậm nhất.'),
    feedback: L('The Collectors now wait longer for more spans with the same trace id. There are none: the worker writes a different id.', 'Giờ các Collector chờ lâu hơn để có thêm span mang cùng trace id. Không có span nào như vậy: worker ghi một id khác.'),
  },
  'keep-all': {
    setup: { ...NOW, sampler: { ...BY_TRACE, share: 1 } },
    title: L('Keep 100% of the traces', 'Giữ 100% trace'),
    detail: L('Nothing is thrown away any more.', 'Không còn gì bị vứt đi.'),
    feedback: L('Now both halves are in the store, and the bill with them. But they are still two traces, and nothing in one of them names the other.', 'Giờ cả hai nửa đều nằm trong kho, kèm theo hoá đơn lưu trữ. Nhưng chúng vẫn là hai trace, và không có gì ở nửa này nhắc tới nửa kia.'),
  },
  relay: {
    setup: { ...NOW, carry: 'relay' },
    title: L('The relay injects its current context', 'Relay ghi context hiện tại của nó'),
    detail: L('One line before the message is published.', 'Một dòng lệnh trước khi đăng message.'),
    feedback: L('There is a header now, and it is the wrong one. The current context of the relay is its polling loop, so twenty unrelated orders hang in one trace, and the checkout is still not among them.', 'Giờ đã có header, nhưng là header sai. Context hiện tại của relay là vòng lặp đọc bảng, nên hai mươi đơn chẳng liên quan bị treo chung một trace, và lượt checkout vẫn không có mặt.'),
  },
  worker: {
    setup: NOW,
    title: L('The worker extracts the context from the headers', 'Worker đọc context từ header'),
    detail: L('With the propagator of the SDK, before it starts its span.', 'Bằng propagator của SDK, trước khi mở span.'),
    feedback: L('Necessary, and it was already so: the instrumentation of the Kafka client does it. There is no `traceparent` in the headers that it could read.', 'Cần thiết, và vốn đã như vậy: bộ instrumentation của Kafka client làm việc đó. Chỉ là trong header không có `traceparent` nào để đọc.'),
  },
  row: {
    setup: { ...NOW, carry: 'row' },
    title: L('traceparent becomes a column of the outbox', 'traceparent trở thành một cột của outbox'),
    detail: L('checkout-api writes it in the same transaction, and the relay uses it as the parent of its send span.', 'checkout-api ghi nó trong cùng transaction, và relay dùng nó làm cha cho span gửi của mình.'),
    feedback: L('Fixed. The context waits in the table together with the message and goes on with it. The error at the end now keeps the whole trace, checkout included.', 'Đã sửa xong. Context nằm chờ trong bảng cùng với message rồi đi tiếp cùng nó. Lỗi ở cuối giờ giữ lại cả trace, gồm cả lượt checkout.'),
  },
};

export const brokenTrail: ChallengeDefinition = {
  brief: L(
    'Some customers pay and never get an invoice. All services send traces, and the Collectors keep **every trace with an error**. But whoever opens the trace of a failed invoice finds a worker, a call to `pdf-service` and nothing before it. Nobody can tell which checkout it belongs to or what was special about it. The trail ends somewhere between the shop and the worker.',
    'Vài khách đã trả tiền mà không bao giờ nhận được hoá đơn. Mọi service đều gửi trace, và các Collector giữ **mọi trace có lỗi**. Nhưng ai mở trace của một hoá đơn lỗi cũng chỉ thấy worker, một lần gọi `pdf-service` và không có gì trước đó. Không ai biết nó thuộc lượt checkout nào hay có gì đặc biệt. Dấu vết đứt ở đâu đó giữa cửa hàng và worker.',
  ),
  objective: L('Every failed order of the day has one complete trace that starts at POST /checkout.', 'Mọi đơn lỗi trong ngày có một trace đầy đủ, bắt đầu từ POST /checkout.'),
  symptom: () => replay('symptom', NOW),
  diagnostics: [
    { id: 'log', label: L('The log line of the failed invoice', 'Dòng log của hoá đơn lỗi'), command: LOG, run: () => shell(LOG, [JSON.stringify({ level: 'ERROR', msg: 'invoice failed', order_id: `o-${LOST_INVOICE}`, error: 'pdf-service: 500', trace_id: workerSpan().traceId, span_id: workerSpan().spanId })]) },
    { id: 'worker-trace', label: L('The trace named in that log line', 'Trace được ghi trong dòng log đó'), command: 'Tempo: trace_id of the worker', run: () => show(workerSpan().traceId) },
    { id: 'checkout-trace', label: L('What checkout-api sent for the same order', 'Thứ checkout-api đã gửi cho cùng đơn hàng'), command: 'Tempo: trace_id of the checkout', run: () => show(traceIdOf(LOST_INVOICE)) },
    { id: 'headers', label: L('The newest message on the topic', 'Message mới nhất trên topic'), command: HEADERS, run: () => { const send = spanOf(incident(), 'send orders'); const names = NOW.carry === 'none' ? [] : [`traceparent=${traceparent(send)}`]; return shell(HEADERS, [`Key: o-${LOST_INVOICE}`, `Headers: ${['event=order-created', ...names].join(',')}`]); } },
    { id: 'outbox', label: L('The outbox table', 'Bảng outbox'), command: 'psql shop -c "\\d outbox"', run: () => shell('psql shop -c "\\d outbox"', table([['Column', '| Type', '| Nullable'], ['id', '| bigint', '| not null'], ['topic', '| text', '| not null'], ['key', '| text', '| not null'], ['event', '| text', '| not null'], ['payload', '| jsonb', '| not null'], ['sent_at', '| timestamptz', '|']])) },
    { id: 'entries', label: L('Where failed orders start a new trace', 'Đơn lỗi mở trace mới ở đâu'), command: 'first span of each service, failed orders of today', run: () => table([['SERVICE', 'FAILED ORDERS', 'SPAN WITHOUT PARENT'], ...entryRows()]).join('\n') },
  ],
  fixes: [
    { id: 'wait', label: L('Raise decision_wait to 120 seconds', 'Tăng decision_wait lên 120 giây') },
    { id: 'relay', label: L('Let the relay inject its current context into the headers', 'Để relay ghi context hiện tại của nó vào header') },
    { id: 'row', label: L('Store the traceparent in the outbox row, and let the relay continue it', 'Lưu traceparent trong dòng outbox, và để relay nối tiếp nó') },
    { id: 'keep-all', label: L('Keep all traces instead of a sample', 'Giữ mọi trace thay vì lấy mẫu') },
    { id: 'worker', label: L('Extract the context from the message headers in the worker', 'Đọc context từ header của message trong worker') },
  ],
  attempt(fixId) {
    const fix = FIXES[fixId];
    if (!fix) return { solved: false, trace: replay('none', NOW), feedback: L('Nothing changed.', 'Không có gì thay đổi.') };
    const trace = replay(fixId, fix.setup, { title: fix.title, detail: fix.detail });
    return { solved: trace.outcome.ok, trace, feedback: fix.feedback };
  },
  hints: [
    L('Sampling can only keep or drop a trace. First find out whether checkout and invoice are one trace at all.', 'Việc lấy mẫu chỉ giữ hoặc bỏ một trace. Trước hết hãy xem checkout và hoá đơn có phải là một trace hay không.'),
    L('Follow the trace id from process to process. Which of them hands the order over, and what exactly does it hand over?', 'Hãy theo trace id từ tiến trình này sang tiến trình kia. Tiến trình nào trao tay đơn hàng, và nó trao chính xác những gì?'),
    L('The relay runs half a second later, in another process. A context in the memory of checkout-api is gone by then. Where could it wait?', 'Relay chạy sau đó nửa giây, ở một tiến trình khác. Lúc ấy context trong bộ nhớ của checkout-api đã mất. Nó có thể nằm chờ ở đâu?'),
  ],
  solution: L(
    'Trace context lives in the memory of one process. Libraries copy it into HTTP headers by themselves, but a **table in between** is a gap that no library knows about. `checkout-api` wrote the order, the relay read it in a loop of its own, and the message left without a `traceparent`. So the worker started a new trace, and the sampler judged the parts separately. The context has to be **stored with the message**: a column `traceparent` in the outbox, written in the same transaction. The relay extracts it, starts `send orders` as its child and injects that into the headers. The same gap exists at every hand-over that is not a plain call: thread pools, scheduled jobs, batch files. A consumer that handles many messages in one span cannot have many parents, and there **span links** are the right tool. To notice the next gap early, count the root spans of services that should never start a trace.',
    'Trace context sống trong bộ nhớ của một tiến trình. Thư viện tự chép nó vào header HTTP, nhưng một **cái bảng ở giữa** là khoảng trống mà không thư viện nào biết. `checkout-api` ghi đơn hàng, relay đọc nó trong vòng lặp riêng, và message ra đi không có `traceparent`. Thế là worker mở một trace mới, và bộ lấy mẫu xét từng phần riêng rẽ. Context phải được **lưu cùng message**: một cột `traceparent` trong outbox, ghi trong cùng transaction. Relay đọc nó ra, mở `send orders` làm con của nó rồi ghi vào header. Khoảng trống này có ở mọi chỗ trao tay không phải lời gọi thông thường: thread pool, tác vụ theo lịch, file theo lô. Một consumer xử lý nhiều message trong một span thì không thể có nhiều cha, và khi đó **span link** là công cụ đúng. Để sớm nhận ra khoảng trống kế tiếp, hãy đếm các span gốc của những service đáng lẽ không bao giờ mở trace.',
  ),
};
