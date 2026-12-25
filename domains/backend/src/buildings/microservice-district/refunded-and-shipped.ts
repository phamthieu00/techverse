import { L, type LocalizedText } from '@techverse/i18n';
import type { ChallengeDefinition, Trace } from '@techverse/lab-engine';
import { psqlTable } from '../../psql';
import { say } from '../../text';
import { terminal } from '../kafka-junction/kafka';
import { endingText, FLOWS, playSaga, runSaga, sagaLog, sagaStage, whole, type OrderCase, type SagaDesign, type SagaRun } from './saga';

/**
 * Challenge: some customers get their money back and the goods as well. The
 * carrier has become slower than the client timeout, the saga takes the
 * missing answer for a failure and refunds, and the booking goes through a
 * moment later. The step that cannot be undone has to be asked again, with
 * the same id, until there is a definite answer.
 */

export type RefundFix = 'longer-timeout' | 'cancel-first' | 'blind-retry' | 'ship-first' | 'resolve';

const BASE: SagaDesign = { flow: 'capture-first', onTimeout: 'compensate', deadlineS: 30, durable: true, timeoutS: 5 };
const DESIGNS: Record<RefundFix, SagaDesign> = {
  'longer-timeout': { ...BASE, timeoutS: 10 },
  'cancel-first': { ...BASE, onTimeout: 'cancel-first' },
  'blind-retry': { ...BASE, onTimeout: 'retry-new-id' },
  'ship-first': { ...BASE, flow: 'ship-first' },
  resolve: { ...BASE, onTimeout: 'retry-same-id' },
};

export const MORNING: OrderCase[] = [
  { id: '9410', what: L('booked in 1.2 s', 'đặt gửi trong 1,2 giây'), carrierS: 1.2 },
  { id: '9411', what: L('booked in 8 s', 'đặt gửi trong 8 giây'), carrierS: 8 },
  { id: '9412', what: L('card declined', 'thẻ bị từ chối'), cardDeclined: true },
  { id: '9413', what: L('address not served', 'địa chỉ không được giao tới'), carrierRefuses: true },
  { id: '9414', what: L('booked in 14 s', 'đặt gửi trong 14 giây'), carrierS: 14 },
  { id: '9415', what: L('the booking request was lost on the way', 'yêu cầu đặt gửi bị mất trên đường'), firstBookingLost: true },
];

const runs = (fix?: RefundFix): SagaRun[] => MORNING.map((order) => runSaga(order, fix ? DESIGNS[fix] : BASE));

function simulate(fix?: RefundFix): Trace {
  const all = runs(fix);
  const t = sagaStage(fix ? `backend-saga-refunded-${fix}` : 'backend-saga-refunded', L('Six orders on Monday morning', 'Sáu đơn hàng sáng thứ Hai'));
  for (const run of all) {
    t.phase(say('Order {o}: {w}', 'Đơn {o}: {w}', { o: run.order.id, w: run.order.what }));
    if (run.order.id === '9411') playSaga(t, run);
    t.local('orders', { status: whole(run) ? 'success' : 'error', title: say('{o} ended', '{o} kết thúc', { o: run.order.id }), detail: endingText(run), state: [terminal(`log-${run.order.id}`, 'orders', L('Saga log', 'Log của saga'), `saga-log ${run.order.id}`, sagaLog(run))] });
  }
  const freeGoods = all.filter((run) => run.parcels > 0 && run.captured - run.refunded <= 0).length;
  const twoParcels = all.filter((run) => run.parcels > 1).length;
  const lost = all.filter((run) => run.status === 'REJECTED' && !run.order.cardDeclined && !run.order.carrierRefuses).length;
  const ok = all.every(whole) && lost === 0;
  const summary = say('{f} orders were shipped without being paid, {p} got two parcels, and {l} orders that could have been delivered were rejected.', '{f} đơn được gửi đi mà không thu được tiền, {p} đơn nhận hai kiện hàng, và {l} đơn đáng lẽ giao được lại bị từ chối.', { f: freeGoods, p: twoParcels, l: lost });
  t.phase(L('Result', 'Kết quả'));
  t.local('orders', { status: ok ? 'success' : 'error', title: L('The books at noon', 'Sổ sách lúc giữa trưa'), detail: summary });
  return t.build({ ok, code: ok ? 'balanced' : freeGoods > 0 ? 'free-goods' : twoParcels > 0 ? 'two-parcels' : 'lost-orders', summary }, { freeGoods, twoParcels, lost });
}

// --- Diagnostics ------------------------------------------------------------------------------

function books(): string {
  return psqlTable(
    ['order_id', 'status', 'captures', 'refunds'],
    runs().map((run) => [Number(run.order.id), run.status, run.captured, run.refunded]),
  );
}

function carrierSide(): string {
  return runs()
    .flatMap((run) => {
      const booked = run.events.find((event) => event.change?.parcel === 'booked');
      const asked = run.events.find((event) => event.title.en.startsWith('POST /shipments'));
      if (!asked) return [];
      return [JSON.stringify(booked ? { reference: run.order.id, status: 'BOOKED', took_s: Math.round((booked.at - asked.at) * 10) / 10 } : { reference: run.order.id, status: run.order.carrierRefuses ? 'REFUSED' : 'NOT_FOUND' })];
    })
    .join('\n');
}

const logOf = (id: string): string => {
  const run = runs().find((candidate) => candidate.order.id === id);
  // The order service cannot log what happens inside the carrier.
  return run ? sagaLog({ ...run, events: run.events.filter((event) => event.from !== 'carrier' || event.to !== 'carrier') }).join('\n') : '';
};

const definition = (): string =>
  [
    'saga: place-order',
    'state: postgres            # written before every step',
    'http:',
    `  timeout: ${BASE.timeoutS}s`,
    'steps:',
    ...FLOWS[BASE.flow].map((step) => `  - ${step}${step === 'ship' ? '' : step === 'capture' ? '   # undo: refund' : '   # undo: release'}`),
    'on:',
    '  declined: compensate',
    `  503: retry for ${BASE.deadlineS}s, then compensate`,
    `  timeout: ${BASE.onTimeout}`,
  ].join('\n');

function openapi(): string {
  return ['POST /shipments', '  header Idempotency-Key   optional   repeats with the same key return the first result;', '                                      409 while the first request is still running', '  201 booked   422 address not served', 'DELETE /shipments/{reference}', '  204 cancelled, only before the parcel is collected   404 no such booking'].join('\n');
}

const FEEDBACK: Record<RefundFix, LocalizedText> = {
  'longer-timeout': L(
    'Order 9411 is fine now. Order 9414 took 14 s and was refunded and shipped, exactly as before. Order 9415, whose request got lost, is still rejected although it could have been delivered, and it now keeps the customer waiting twice as long. A longer timeout makes the unknown rarer. It does not say what to do when it happens.',
    'Đơn 9411 giờ đã ổn. Đơn 9414 mất 14 giây và lại vừa được hoàn tiền vừa được gửi hàng, y như trước. Đơn 9415, có yêu cầu bị mất, vẫn bị từ chối dù đáng lẽ giao được, và giờ khách phải chờ lâu gấp đôi. Timeout dài hơn khiến tình huống "không biết" hiếm hơn. Nó không cho biết phải làm gì khi tình huống đó xảy ra.',
  ),
  'cancel-first': L(
    'The cancellation arrives while the carrier is still working on the booking, so the answer is 404: there is nothing to cancel yet. A few seconds later the booking is finished. A compensation can overtake the action it is meant to undo. And even if it came in time, order 9411 would be cancelled although the carrier was about to accept it.',
    'Lệnh huỷ tới khi đơn vị vận chuyển còn đang xử lý việc đặt gửi, nên câu trả lời là 404: chưa có gì để huỷ. Vài giây sau việc đặt gửi hoàn tất. Một bước bù trừ có thể vượt lên trước chính hành động mà nó phải hoàn tác. Và kể cả nếu tới kịp, đơn 9411 cũng bị huỷ dù đơn vị vận chuyển sắp nhận nó.',
  ),
  'blind-retry': L(
    'No refund goes out any more, and nobody keeps goods without paying. Instead, the slow bookings are made twice: for the carrier, a second request without a key is a second parcel. The direction is right, forward instead of back. What is missing is a way for the carrier to recognise the repetition.',
    'Không còn khoản hoàn tiền nào, và không ai giữ hàng mà không trả tiền. Thay vào đó, những lượt đặt gửi chậm bị thực hiện hai lần: với đơn vị vận chuyển, yêu cầu thứ hai không có key là một kiện hàng thứ hai. Hướng đi thì đúng, tiến chứ không lùi. Thứ còn thiếu là cách để đơn vị vận chuyển nhận ra đó là lần lặp lại.',
  ),
  'ship-first': L(
    'Nothing has to be refunded, because nothing has been captured when the booking fails. But the parcel of order 9412 is on its way, and the card is declined a moment later. The slow bookings still go out unpaid as well. A step that cannot be undone must come after every step that can still say no.',
    'Không phải hoàn gì cả, vì khi việc đặt gửi thất bại thì chưa thu đồng nào. Nhưng kiện hàng của đơn 9412 đã lên đường, rồi một lát sau thẻ mới bị từ chối. Những lượt đặt gửi chậm cũng vẫn đi mà không được trả tiền. Một bước không thể hoàn tác phải đứng sau mọi bước còn có thể nói không.',
  ),
  resolve: L(
    'A missing answer is now an open question and not a failure. The saga keeps the order PENDING, asks again with the same `Idempotency-Key`, gets 409 while the carrier is still working and the original result afterwards. The lost request of order 9415 is simply carried out. Money goes back only after a definite refusal, as for order 9413.',
    'Không có câu trả lời giờ là một câu hỏi còn mở chứ không phải một thất bại. Saga giữ đơn ở PENDING, hỏi lại với cùng `Idempotency-Key`, nhận 409 trong lúc đơn vị vận chuyển còn đang xử lý và nhận kết quả ban đầu sau đó. Yêu cầu bị mất của đơn 9415 thì đơn giản là được thực hiện. Tiền chỉ được trả lại sau một lời từ chối dứt khoát, như ở đơn 9413.',
  ),
};

export const refundedAndShipped: ChallengeDefinition = {
  brief: L(
    'Accounting has found customers who got their money back **and** the goods. It started last Monday, a few cases an hour. The order service runs a saga: reserve the stock, capture the payment, book the parcel. If a step fails, the steps before it are undone. The dashboards of the order service look healthy: every saga reaches a final state, and all refunds succeed. Six orders of this morning are typical.',
    'Bộ phận kế toán phát hiện có những khách nhận lại tiền **và** nhận cả hàng. Chuyện bắt đầu từ thứ Hai tuần trước, mỗi giờ vài ca. Dịch vụ đơn hàng chạy một saga: giữ hàng, thu tiền, đặt gửi kiện hàng. Nếu một bước thất bại, các bước trước nó được hoàn tác. Dashboard của dịch vụ đơn hàng trông khoẻ mạnh: saga nào cũng tới trạng thái cuối, và mọi lần hoàn tiền đều thành công. Sáu đơn hàng sáng nay là điển hình.',
  ),
  objective: L('Every order is either paid and shipped once, or neither, and no order that the carrier would accept is rejected.', 'Mỗi đơn hoặc được trả tiền và gửi đúng một lần, hoặc không có gì, và không đơn nào mà đơn vị vận chuyển chấp nhận lại bị từ chối.'),
  symptom: () => simulate(),
  diagnostics: [
    { id: 'books', label: L('Compare orders and payments', 'So đơn hàng với các khoản thanh toán'), command: 'psql orders -c "SELECT order_id, status, captures, refunds FROM order_books WHERE order_id BETWEEN 9410 AND 9415"', run: books },
    { id: 'carrier', label: L('Ask the carrier about the same orders', 'Hỏi đơn vị vận chuyển về các đơn đó'), command: 'for o in $(seq 9410 9415); do curl -s https://api.carrier.example/shipments/$o; done', run: carrierSide },
    { id: 'log', label: L('Read the saga log of order 9411', 'Đọc log saga của đơn 9411'), command: 'saga-log 9411', run: () => logOf('9411') },
    { id: 'log-lost', label: L('Read the saga log of order 9415', 'Đọc log saga của đơn 9415'), command: 'saga-log 9415', run: () => logOf('9415') },
    { id: 'definition', label: L('Look at the definition of the saga', 'Xem định nghĩa của saga'), command: 'cat sagas/place-order.yaml', run: definition },
    { id: 'api', label: L('Look up the booking API of the carrier', 'Tra API đặt gửi của đơn vị vận chuyển'), command: 'cat docs/carrier-api.txt', run: openapi },
  ],
  fixes: [
    { id: 'longer-timeout', label: L('Raise the timeout for the carrier from 5 to 10 seconds', 'Tăng timeout tới đơn vị vận chuyển từ 5 lên 10 giây') },
    { id: 'cancel-first', label: L('On a timeout, send `DELETE /shipments/{order}` before refunding', 'Khi timeout, gửi `DELETE /shipments/{order}` trước khi hoàn tiền') },
    { id: 'blind-retry', label: L('On a timeout, repeat `POST /shipments` until it succeeds', 'Khi timeout, lặp lại `POST /shipments` cho tới khi thành công') },
    { id: 'ship-first', label: L('Book the parcel first and capture the payment afterwards', 'Đặt gửi kiện hàng trước rồi mới thu tiền') },
    { id: 'resolve', label: L('On a timeout, keep the order pending and repeat the booking with the order’s own `Idempotency-Key`; refund only after a 422', 'Khi timeout, giữ đơn ở trạng thái chờ và lặp lại việc đặt gửi với `Idempotency-Key` riêng của đơn; chỉ hoàn tiền sau khi nhận 422') },
  ],
  attempt(fixId) {
    const known = (Object.keys(FEEDBACK) as RefundFix[]).find((id) => id === fixId);
    const trace = simulate(known);
    return { solved: trace.outcome.ok, trace, feedback: known ? FEEDBACK[known] : L('Nothing changed.', 'Không có gì thay đổi.') };
  },
  hints: [
    L('Put the two lists side by side: which orders does the order service call REJECTED while the carrier calls them BOOKED?', 'Đặt hai danh sách cạnh nhau: đơn nào dịch vụ đơn hàng gọi là REJECTED trong khi đơn vị vận chuyển gọi là BOOKED?'),
    L('Compare `took_s` with the timeout in the saga definition. What does the order service know at the moment of the timeout, and what does it only assume?', 'So `took_s` với timeout trong định nghĩa saga. Vào lúc timeout, dịch vụ đơn hàng biết điều gì, và điều gì nó chỉ đoán?'),
    L('A timeout is a question without an answer. Which request can you send to the carrier as often as you like without booking a second parcel?', 'Timeout là một câu hỏi chưa có câu trả lời. Yêu cầu nào có thể gửi tới đơn vị vận chuyển bao nhiêu lần cũng được mà không đặt thêm kiện hàng thứ hai?'),
  ],
  solution: L(
    'Booking the parcel is the **pivot** of this saga: before it everything can be undone, after it the order can only go forward. The saga treated a timeout of the pivot as a failure and compensated, while the carrier was still working. Since Monday the carrier needs more than 5 s for some bookings, so the race is lost several times an hour. For a request without an answer there is only one safe move: ask again in a way that cannot do the work twice, and wait for a definite yes or no. Then add what was missing on the dashboard: a **reconciliation** job that compares the books of both sides every hour, and an alert on sagas that stay pending for too long.',
    'Đặt gửi kiện hàng là bước **pivot** của saga này: trước nó mọi thứ còn hoàn tác được, sau nó đơn hàng chỉ có thể đi tới. Saga đã coi timeout của bước pivot là thất bại và bù trừ, trong khi đơn vị vận chuyển vẫn đang làm việc. Từ thứ Hai, một số lượt đặt gửi cần hơn 5 giây, nên mỗi giờ có vài lần thua cuộc đua này. Với một yêu cầu không có câu trả lời, chỉ có một nước đi an toàn: hỏi lại theo cách không thể làm việc đó hai lần, và chờ một câu có hoặc không dứt khoát. Sau đó hãy bổ sung thứ mà dashboard còn thiếu: một job **đối soát** so sổ của hai bên mỗi giờ, và một cảnh báo cho những saga ở trạng thái chờ quá lâu.',
  ),
};
