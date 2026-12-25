import { L, same, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type StatePanel, type StepStatus, type TraceBuilder, type TraceLink, type TraceNode } from '@techverse/lab-engine';
import { say } from '../../text';

/**
 * One order as a saga across three services. The order service is the
 * orchestrator: it reserves stock, takes the money and books the parcel, each
 * step a local transaction in somebody else's database, and it has to live
 * with declined cards, answers that come too late and its own restarts.
 *
 * Simplified: orders run one at a time, a request that reaches a service is
 * always carried out, compensations succeed at the first attempt, and the
 * waiting time between attempts doubles from 1 s to 30 s without jitter.
 */

export type Flow = 'capture-first' | 'ship-first' | 'authorize-first';
/** What the orchestrator does when a request gets no answer in time. */
export type TimeoutPolicy = 'compensate' | 'cancel-first' | 'retry-new-id' | 'retry-same-id';
type StepId = 'reserve' | 'authorize' | 'capture' | 'ship';

export const FLOWS: Record<Flow, StepId[]> = {
  'capture-first': ['reserve', 'capture', 'ship'],
  'ship-first': ['reserve', 'ship', 'capture'],
  'authorize-first': ['reserve', 'authorize', 'ship', 'capture'],
};

export interface SagaDesign {
  flow: Flow;
  onTimeout: TimeoutPolicy;
  /** How long a step before the point of no return may be repeated while its service refuses work. */
  deadlineS: number;
  /** The state of each saga is written to the database before every step. */
  durable: boolean;
  /** Client timeout of one request. */
  timeoutS: number;
}

export interface OrderCase {
  id: string;
  what: LocalizedText;
  cardDeclined?: boolean;
  /** Seconds the payment service needs for one request. */
  paymentS?: number;
  /** The payment service answers 503 for a while, counted from the first request of that step. */
  paymentDown?: { step: 'first' | 'after-shipping'; seconds: number };
  /** Seconds the carrier needs for the first booking request of this order; later ones take 0.8 s. */
  carrierS?: number;
  carrierRefuses?: boolean;
  /** The first booking request never reaches the carrier. */
  firstBookingLost?: boolean;
  /** The order service is redeployed while the booking request is on its way. */
  restart?: boolean;
}

export type Party = 'customer' | 'orders' | 'inventory' | 'payments' | 'carrier';

export interface SagaEvent {
  at: number;
  from: Party;
  to: Party;
  title: LocalizedText;
  detail: LocalizedText;
  status: StepStatus;
  change?: Partial<Record<Row, string>>;
}

type Row = 'order' | 'stock' | 'payment' | 'parcel';

export interface SagaRun {
  order: OrderCase;
  events: SagaEvent[];
  captured: number;
  refunded: number;
  parcels: number;
  status: 'CONFIRMED' | 'REJECTED' | 'STUCK';
  /** When the customer learns whether the order stands, in seconds. */
  answeredAt: number;
}

const RESTART_S = 20;
const MAX_WAIT_S = 30;
const GIVE_UP_S = 3_600;

type Reply = { kind: 'ok' | 'refused' | 'unavailable' | 'in-progress' | 'timeout'; seconds: number };

const WIRE: Record<StepId, { to: Party; request: string; undo: string }> = {
  reserve: { to: 'inventory', request: 'POST /reservations', undo: 'DELETE /reservations' },
  authorize: { to: 'payments', request: 'POST /payments/authorize', undo: 'POST /payments/void' },
  capture: { to: 'payments', request: 'POST /payments/capture', undo: 'POST /payments/refund' },
  ship: { to: 'carrier', request: 'POST /shipments', undo: 'DELETE /shipments' },
};

const DOING: Record<StepId, LocalizedText> = {
  reserve: L('Set the items aside for this order. A release undoes it.', 'Để riêng món hàng cho đơn này. Có thể hoàn tác bằng cách nhả ra.'),
  authorize: L('Ask the bank to hold the amount. No money moves yet, and the hold can be dropped.', 'Nhờ ngân hàng giữ sẵn số tiền. Tiền chưa di chuyển, và có thể bỏ lệnh giữ này.'),
  capture: L('Take the money. Undoing this is a second payment in the other direction.', 'Thu tiền. Hoàn tác việc này là một khoản thanh toán thứ hai theo chiều ngược lại.'),
  ship: L('Book the parcel. Once the carrier has it, nobody can take it back.', 'Đặt gửi kiện hàng. Khi đơn vị vận chuyển đã nhận, không ai lấy lại được nữa.'),
};

const DONE: Record<StepId, Partial<Record<Row, string>>> = {
  reserve: { stock: 'reserved' },
  authorize: { payment: 'authorized' },
  capture: { payment: 'captured' },
  ship: { parcel: 'booked' },
};

const seconds = (value: number): LocalizedText => {
  const text = String(Math.round(value * 10) / 10);
  return { en: text, vi: text.replace('.', ',') };
};

export function runSaga(order: OrderCase, design: SagaDesign): SagaRun {
  const events: SagaEvent[] = [];
  const push = (event: SagaEvent) => void events.push(event);
  /** Request id → when the service finished it. This is the table behind an idempotency key. */
  const known = new Map<string, number>();
  const outage = new Map<StepId, number>();
  const run: SagaRun = { order, events, captured: 0, refunded: 0, parcels: 0, status: 'STUCK', answeredAt: Number.POSITIVE_INFINITY };
  const steps = FLOWS[design.flow];
  const pivot = steps.indexOf('ship');
  const firstPayment = steps.find((step) => step === 'authorize' || step === 'capture');
  let t = 0;
  let bookings = 0;

  const send = (step: StepId, requestId: string): Reply => {
    const { to } = WIRE[step];
    if (to === 'payments' && order.paymentDown) {
      const applies = order.paymentDown.step === 'first' ? step === firstPayment : step === 'capture' && steps.indexOf('capture') > pivot;
      if (applies) {
        const until = outage.get(step) ?? t + order.paymentDown.seconds;
        outage.set(step, until);
        if (t < until) return { kind: 'unavailable', seconds: 0.1 };
      }
    }
    const finished = known.get(requestId);
    if (finished !== undefined) return finished <= t ? { kind: 'ok', seconds: 0.1 } : { kind: 'in-progress', seconds: 0.1 };
    if (step === firstPayment && order.cardDeclined) return { kind: 'refused', seconds: 0.3 };
    if (step === 'ship') {
      bookings += 1;
      if (order.carrierRefuses) return { kind: 'refused', seconds: 0.4 };
      if (order.firstBookingLost && bookings === 1) return { kind: 'timeout', seconds: design.timeoutS };
    }
    const needs = to === 'payments' ? (order.paymentS ?? 0.3) : to === 'carrier' ? bookings > 1 ? 0.8 : (order.carrierS ?? 0.8) : 0.1;
    known.set(requestId, t + needs);
    if (step === 'capture') run.captured += 1;
    if (step === 'ship') run.parcels += 1;
    if (needs <= design.timeoutS) return { kind: 'ok', seconds: needs };
    push({
      at: t + needs,
      from: to,
      to,
      status: 'info',
      title: step === 'ship' ? L('The carrier finishes the booking', 'Đơn vị vận chuyển hoàn tất việc đặt gửi') : L('The money is taken', 'Tiền đã được thu'),
      detail: say('It needed {s} s. The connection it should answer on was closed after {w} s, so nobody hears about it.', 'Nó cần {s} giây. Kết nối để trả lời đã đóng sau {w} giây, nên không ai hay biết.', { s: seconds(needs), w: design.timeoutS }),
      change: DONE[step],
    });
    return { kind: 'timeout', seconds: design.timeoutS };
  };

  const undo = (done: StepId[], reason: LocalizedText) => {
    push({ at: t, from: 'orders', to: 'orders', status: 'info', title: L('Compensate', 'Bù trừ'), detail: reason, change: { order: 'COMPENSATING' } });
    for (const step of [...done].reverse()) {
      t += 0.1;
      if (step === 'capture') run.refunded += 1;
      push({
        at: t,
        from: 'orders',
        to: WIRE[step].to,
        status: 'delivered',
        title: same(`${WIRE[step].undo}/${order.id}`),
        detail:
          step === 'capture'
            ? L('A refund. The bank statement shows both movements, and the fee for the first one is usually not returned.', 'Hoàn tiền. Sao kê ngân hàng hiện cả hai lần chuyển, và phí của lần đầu thường không được trả lại.')
            : step === 'authorize'
              ? L('Drop the hold on the card. No money ever moved.', 'Bỏ lệnh giữ tiền trên thẻ. Chưa hề có tiền nào di chuyển.')
              : L('Put the items back on sale.', 'Đưa món hàng trở lại quầy bán.'),
        change: step === 'capture' ? { payment: 'refunded' } : step === 'authorize' ? { payment: 'voided' } : { stock: 'released' },
      });
    }
    t += 0.1;
    run.status = 'REJECTED';
    run.answeredAt = t;
    push({ at: t, from: 'orders', to: 'customer', status: 'error', title: L('Order rejected', 'Đơn hàng bị từ chối'), detail: L('The customer is told that nothing will be delivered.', 'Khách được báo là sẽ không có gì được giao.'), change: { order: 'REJECTED' } });
    events.sort((a, b) => a.at - b.at);
    return run;
  };

  push({ at: 0, from: 'customer', to: 'orders', status: 'delivered', title: same('POST /orders'), detail: L('The order service writes the order as PENDING. That row is the start of the saga.', 'Dịch vụ đơn hàng ghi đơn ở trạng thái PENDING. Dòng dữ liệu này là điểm bắt đầu của saga.'), change: { order: 'PENDING' } });
  t = 0.1;
  const done: StepId[] = [];
  for (const [index, step] of steps.entries()) {
    const started = t;
    const { to, request } = WIRE[step];
    let wait = 1;
    for (let attempt = 1; ; attempt += 1) {
      const requestId = design.onTimeout === 'retry-same-id' ? `${order.id}-${step}` : `${order.id}-${step}-${attempt}`;
      push({ at: t, from: 'orders', to, status: 'delivered', title: attempt === 1 ? same(`${request} ${order.id}`) : say('{r} {o}, attempt {n}', '{r} {o}, lần thử {n}', { r: request, o: order.id, n: attempt }), detail: attempt === 1 ? DOING[step] : say('Request id `{id}`.', 'Mã yêu cầu `{id}`.', { id: requestId }) });
      let reply = send(step, requestId);
      if (step === 'ship' && order.restart && attempt === 1) {
        push({ at: t + 0.2, from: 'orders', to: 'orders', status: 'error', title: L('The order service is redeployed', 'Dịch vụ đơn hàng được deploy lại'), detail: L('The process that was waiting for the answer is gone. The request itself is already on its way.', 'Tiến trình đang chờ câu trả lời đã biến mất. Bản thân yêu cầu thì đã lên đường.') });
        if (!design.durable) {
          push({ at: t + RESTART_S, from: 'orders', to: 'orders', status: 'error', title: L('Nobody continues this saga', 'Không ai chạy tiếp saga này'), detail: L('Its state lived in the memory of the old process. The order stays PENDING until a customer complains.', 'Trạng thái của nó nằm trong bộ nhớ của tiến trình cũ. Đơn cứ ở PENDING cho tới khi khách phàn nàn.') });
          events.sort((a, b) => a.at - b.at);
          return run;
        }
        t += RESTART_S;
        push({ at: t, from: 'orders', to: 'orders', status: 'info', title: L('A new process picks the saga up', 'Một tiến trình mới nhận lại saga'), detail: L('It reads "booking requested, no answer" from its database. That is the same knowledge as after a timeout.', 'Nó đọc được từ cơ sở dữ liệu của mình: "đã yêu cầu đặt gửi, chưa có câu trả lời". Nó biết đúng bằng lúc sau một timeout.') });
        reply = { kind: 'timeout', seconds: 0 };
      }
      t += reply.seconds;
      if (reply.kind === 'ok') {
        push({ at: t, from: to, to: 'orders', status: 'success', title: same(attempt > 1 && design.onTimeout === 'retry-same-id' && known.get(requestId) !== t ? '200 OK' : '201 Created'), detail: attempt > 1 && design.onTimeout === 'retry-same-id' ? L('The service recognises the request id and reports the result of the first attempt, or does the work if it never arrived.', 'Dịch vụ nhận ra mã yêu cầu và báo lại kết quả của lần đầu, hoặc làm việc đó nếu yêu cầu chưa từng tới nơi.') : L('Done and committed in the database of that service.', 'Đã xong và đã commit trong cơ sở dữ liệu của dịch vụ đó.'), change: DONE[step] });
        break;
      }
      if (reply.kind === 'refused') {
        push({ at: t, from: to, to: 'orders', status: 'error', title: step === 'ship' ? L('422 address not served', '422 không giao tới địa chỉ này') : L('402 card declined', '402 thẻ bị từ chối'), detail: L('A definite no. Nothing happened there, and asking again will not change it.', 'Một lời từ chối dứt khoát. Ở đó chưa có gì xảy ra, và hỏi lại cũng không đổi được gì.') });
        return undo(done, index > pivot ? L('Too late: the parcel is already with the carrier.', 'Quá muộn: kiện hàng đã nằm ở đơn vị vận chuyển.') : L('Undo what has been committed so far, last step first.', 'Hoàn tác những gì đã commit, bước cuối trước.'));
      }
      if (reply.kind === 'timeout') {
        if (reply.seconds > 0) push({ at: t, from: 'orders', to: 'orders', status: 'error', title: say('No answer after {s} s', 'Không có câu trả lời sau {s} giây', { s: design.timeoutS }), detail: L('Done, not done, or still running: the order service cannot tell which.', 'Đã xong, chưa xong, hay còn đang chạy: dịch vụ đơn hàng không thể biết.') });
        if (design.onTimeout === 'cancel-first' && step === 'ship') {
          t += 0.1;
          const finished = known.get(requestId);
          const found = finished !== undefined && finished <= t;
          if (found) run.parcels -= 1;
          push({ at: t, from: 'orders', to: 'carrier', status: found ? 'success' : 'error', title: same(`${WIRE.ship.undo}/${order.id} → ${found ? '204' : '404 Not Found'}`), detail: found ? L('The booking exists and is cancelled in time.', 'Đặt gửi đã tồn tại và được huỷ kịp.') : L('There is no such booking yet, so there is nothing to cancel. The compensation has overtaken the action.', 'Chưa có đặt gửi nào như vậy, nên không có gì để huỷ. Bước bù trừ đã vượt lên trước hành động.'), ...(found ? { change: { parcel: 'cancelled' } } : {}) });
        }
        if (design.onTimeout === 'compensate' || design.onTimeout === 'cancel-first') return undo(done, L('The missing answer is taken for a failure.', 'Việc không có câu trả lời bị coi là thất bại.'));
      } else {
        push({ at: t, from: to, to: 'orders', status: 'error', title: same(reply.kind === 'in-progress' ? '409 Conflict' : '503 Service Unavailable'), detail: reply.kind === 'in-progress' ? L('The first request with this id is still running. Ask again later.', 'Yêu cầu đầu tiên với mã này vẫn đang chạy. Hãy hỏi lại sau.') : L('A clear answer: nothing was done, try later.', 'Một câu trả lời rõ ràng: chưa làm gì cả, hãy thử lại sau.') });
      }
      const limit = index < pivot ? design.deadlineS : GIVE_UP_S;
      if (t + wait - started > limit) return undo(done, say('{s} s are up. Nothing irreversible has happened yet, so giving up is still possible.', 'Đã hết {s} giây. Chưa có gì không thể đảo ngược xảy ra, nên vẫn còn bỏ cuộc được.', { s: limit }));
      t += wait;
      wait = Math.min(MAX_WAIT_S, wait * 2);
    }
    done.push(step);
    if (index === pivot && design.flow === 'authorize-first') run.answeredAt = t;
  }
  t += 0.1;
  run.status = 'CONFIRMED';
  run.answeredAt = Math.min(run.answeredAt, t);
  push({ at: t, from: 'orders', to: 'customer', status: 'success', title: L('Order confirmed', 'Đơn hàng được xác nhận'), detail: L('Every step is committed, and the saga is closed.', 'Mọi bước đã được commit, và saga khép lại.'), change: { order: 'CONFIRMED' } });
  events.sort((a, b) => a.at - b.at);
  return run;
}

/** All of it or none of it: paid and delivered, or neither. */
export function whole(run: SagaRun): boolean {
  const paid = run.captured - run.refunded;
  return (run.status === 'CONFIRMED' && paid === 1 && run.parcels === 1) || (run.status === 'REJECTED' && paid === 0 && run.parcels === 0);
}

// --- The last unit on the shelf ---------------------------------------------------------------

/** How a step of an unfinished saga is shown to everybody else. */
export type StockPolicy = 'check' | 'deduct' | 'hold';

/**
 * Order A reserves the last unit at second 0 and knows at second 3 whether
 * it is paid. Customer B asks for the same unit at second 1.
 */
export function lastUnit(policy: StockPolicy, firstPays: boolean): { sold: number; turnedAway: boolean } {
  if (policy === 'check') return { sold: firstPays ? 2 : 1, turnedAway: false };
  if (policy === 'deduct') return { sold: firstPays ? 1 : 0, turnedAway: true };
  // Held, not gone: B is asked to wait and gets a true answer at second 3.
  return { sold: 1, turnedAway: firstPays };
}

// --- Trace ------------------------------------------------------------------------------------

const NODES: TraceNode[] = [
  { id: 'customer', kind: 'user', label: L('Customer', 'Khách hàng'), caption: 'shop.example', position: { x: 0, y: 150 } },
  { id: 'orders', kind: 'service', label: L('Order service', 'Dịch vụ đơn hàng'), caption: L('orchestrator of the saga', 'điều phối saga'), position: { x: 280, y: 150 } },
  { id: 'inventory', kind: 'service', label: L('Inventory', 'Kho hàng'), caption: L('own database', 'cơ sở dữ liệu riêng'), position: { x: 600, y: 0 } },
  { id: 'payments', kind: 'service', label: L('Payments', 'Thanh toán'), caption: L('own database', 'cơ sở dữ liệu riêng'), position: { x: 600, y: 150 } },
  { id: 'carrier', kind: 'service', label: L('Carrier API', 'API vận chuyển'), caption: L('another company', 'một công ty khác'), position: { x: 600, y: 300 } },
];
const LINKS: TraceLink[] = [
  { id: 'c-o', a: 'customer', b: 'orders', label: 'HTTPS' },
  { id: 'o-i', a: 'orders', b: 'inventory', label: 'HTTP' },
  { id: 'o-p', a: 'orders', b: 'payments', label: 'HTTP' },
  { id: 'o-s', a: 'orders', b: 'carrier', label: 'HTTPS' },
];

export const sagaStage = (id: string, title: LocalizedText): TraceBuilder => traceBuilder({ id, title, nodes: NODES, links: LINKS, lanes: NODES.map((node) => node.id) });

const ROWS: { id: Row; label: LocalizedText; start: string }[] = [
  { id: 'order', label: L('Order', 'Đơn hàng'), start: '-' },
  { id: 'stock', label: L('Stock', 'Tồn kho'), start: 'on sale' },
  { id: 'payment', label: L('Payment', 'Thanh toán'), start: '-' },
  { id: 'parcel', label: L('Parcel', 'Kiện hàng'), start: '-' },
];

/** Plays every event of one saga, with the state of all four databases beside it. */
export function playSaga(t: TraceBuilder, run: SagaRun): void {
  const base = t.now;
  const now: Record<Row, string> = { order: '-', stock: 'on sale', payment: '-', parcel: '-' };
  for (const event of run.events) {
    const change = event.change;
    if (change) Object.assign(now, change);
    const panel: StatePanel = { id: 'saga', nodeId: 'orders', title: say('Order {o}, across four databases', 'Đơn {o}, trên bốn cơ sở dữ liệu', { o: run.order.id }), rows: ROWS.map((row) => ({ label: row.label, value: now[row.id], ...(change && row.id in change ? { changed: true } : {}) })) };
    const input = { title: event.title, detail: event.detail, status: event.status, duration: 10, wait: Math.max(0, base + Math.round(event.at * 1000) - t.now), state: [panel] };
    if (event.from === event.to) t.local(event.from, input);
    else t.hop(event.from, event.to, input);
  }
}

/** The events of a saga as the order service logs them. */
export function sagaLog(run: SagaRun): string[] {
  return run.events.map((event) => `${`+${event.at.toFixed(1)}s`.padStart(8)}  ${event.from === event.to ? event.from : `${event.from} > ${event.to}`}: ${event.title.en}`);
}

export function endingText(run: SagaRun): LocalizedText {
  return say('{s}, captured {c}, refunded {r}, parcels {p}', '{s}, thu tiền {c}, hoàn tiền {r}, kiện hàng {p}', { s: run.status, c: run.captured, r: run.refunded, p: run.parcels });
}
