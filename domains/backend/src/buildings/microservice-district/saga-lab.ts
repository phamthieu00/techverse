import { L, type LocalizedText } from '@techverse/i18n';
import type { LabCheckResult, LabConfig, LabDefinition, Trace } from '@techverse/lab-engine';
import { decimal, say } from '../../text';
import { terminal } from '../kafka-junction/kafka';
import { endingText, FLOWS, lastUnit, runSaga, sagaLog, sagaStage, whole, type Flow, type OrderCase, type SagaDesign, type StockPolicy, type TimeoutPolicy } from './saga';

/** Lab: design the order saga against one bad evening of eight orders and a last unit on the shelf. */

export const PATIENCE_S = 60;
const TIMEOUT_S = 5;

export const EVENING: OrderCase[] = [
  { id: '8101', what: L('an ordinary order', 'một đơn bình thường') },
  { id: '8102', what: L('the card is declined', 'thẻ bị từ chối'), cardDeclined: true },
  { id: '8103', what: L('the carrier does not serve the address', 'đơn vị vận chuyển không giao tới địa chỉ này'), carrierRefuses: true },
  { id: '8104', what: L('the carrier needs 9 s to book', 'đơn vị vận chuyển cần 9 giây để đặt gửi'), carrierS: 9 },
  { id: '8105', what: L('the payment service is down for 20 s', 'dịch vụ thanh toán ngừng 20 giây'), paymentDown: { step: 'first', seconds: 20 } },
  { id: '8106', what: L('the payment service is down for 10 minutes', 'dịch vụ thanh toán ngừng 10 phút'), paymentDown: { step: 'first', seconds: 600 } },
  { id: '8107', what: L('payments fail for 90 s after the parcel was booked', 'thanh toán lỗi 90 giây sau khi đã đặt gửi'), paymentDown: { step: 'after-shipping', seconds: 90 } },
  { id: '8108', what: L('the order service is redeployed in the middle', 'dịch vụ đơn hàng được deploy lại giữa chừng'), restart: true },
];

interface Setup {
  design: SagaDesign;
  stock: StockPolicy;
}

function read(config: LabConfig): Setup {
  const flow = (Object.keys(FLOWS) as Flow[]).find((id) => id === config.flow) ?? 'capture-first';
  const policies: TimeoutPolicy[] = ['compensate', 'retry-new-id', 'retry-same-id'];
  const stocks: StockPolicy[] = ['check', 'deduct', 'hold'];
  const deadline = typeof config.deadline === 'number' && Number.isFinite(config.deadline) ? Math.min(600, Math.max(5, Math.round(config.deadline))) : 10;
  return {
    design: { flow, onTimeout: policies.find((id) => id === config.onTimeout) ?? 'compensate', deadlineS: deadline, durable: config.state === 'database', timeoutS: TIMEOUT_S },
    stock: stocks.find((id) => id === config.stock) ?? 'check',
  };
}

const STOCK_TEXT: Record<StockPolicy, LocalizedText> = {
  check: L('Both customers read "1 left" and both went on.', 'Cả hai khách đều đọc thấy "còn 1" và đều đi tiếp.'),
  deduct: L('The second customer read "sold out" while the first order was still unfinished, and left for good.', 'Khách thứ hai đọc thấy "hết hàng" trong khi đơn đầu còn dở dang, và bỏ đi hẳn.'),
  hold: L('The second customer read "in another checkout" and got a true answer three seconds later.', 'Khách thứ hai đọc thấy "đang nằm trong một lượt thanh toán khác" và ba giây sau nhận được câu trả lời đúng.'),
};

export const sagaLab: LabDefinition = {
  driver: 'frontend-simulation',
  goal: L(
    `Every order ends whole or not at all, nobody pays for an order that is then cancelled, and every customer has an answer within ${PATIENCE_S} s.`,
    `Mọi đơn hàng kết thúc trọn vẹn hoặc không có gì, không ai trả tiền cho một đơn rồi bị huỷ, và khách nào cũng có câu trả lời trong ${PATIENCE_S} giây.`,
  ),
  brief: L(
    `You own the order service. An order needs stock, money and a parcel, and each lives in the database of another service. The carrier is another company: once it has a parcel, there is no way back. Every request has a timeout of ${TIMEOUT_S} s, and a refused request is repeated after 1, 2, 4, 8, 16 and then every 30 s. Each run plays the same evening: ${EVENING.length} orders, each with its own trouble, and twice a race for the last unit of a lamp, once with a card that works and once with a card that is declined. Decide in which order the steps run, what a missing answer means, how long a step may be repeated **before** the parcel is booked (after that, it is repeated until it succeeds), how others see reserved stock, and where the saga keeps its state.`,
    `Bạn phụ trách dịch vụ đơn hàng. Một đơn cần hàng, tiền và một kiện hàng, mỗi thứ nằm trong cơ sở dữ liệu của một dịch vụ khác. Đơn vị vận chuyển là một công ty khác: khi họ đã nhận kiện hàng thì không có đường lui. Mỗi yêu cầu có timeout ${TIMEOUT_S} giây, và yêu cầu bị từ chối được lặp lại sau 1, 2, 4, 8, 16 rồi cứ mỗi 30 giây. Mỗi lần chạy phát lại cùng một buổi tối: ${EVENING.length} đơn hàng, mỗi đơn một rắc rối riêng, và hai lần tranh chiếc đèn cuối cùng, một lần thẻ dùng được và một lần thẻ bị từ chối. Hãy quyết định các bước chạy theo thứ tự nào, không có câu trả lời nghĩa là gì, một bước được lặp lại bao lâu **trước** khi đặt gửi kiện hàng (sau đó thì lặp cho tới khi thành công), người khác nhìn thấy hàng đang giữ ra sao, và saga giữ trạng thái ở đâu.`,
  ),
  params: [
    {
      id: 'flow',
      kind: 'select',
      label: L('Order of the steps', 'Thứ tự các bước'),
      options: [
        { value: 'capture-first', label: L('reserve, capture the money, book the parcel', 'giữ hàng, thu tiền, đặt gửi') },
        { value: 'ship-first', label: L('reserve, book the parcel, capture the money', 'giữ hàng, đặt gửi, thu tiền') },
        { value: 'authorize-first', label: L('reserve, authorize the card, book the parcel, capture', 'giữ hàng, giữ tiền trên thẻ, đặt gửi, thu tiền') },
      ],
      default: 'capture-first',
    },
    {
      id: 'onTimeout',
      kind: 'select',
      label: L('When a request gets no answer', 'Khi một yêu cầu không có câu trả lời'),
      options: [
        { value: 'compensate', label: L('treat it as failed and compensate', 'coi là thất bại và bù trừ') },
        { value: 'retry-new-id', label: L('repeat it as a new request', 'gửi lại như một yêu cầu mới') },
        { value: 'retry-same-id', label: L('repeat it with the same request id', 'gửi lại với cùng mã yêu cầu') },
      ],
      default: 'compensate',
    },
    { id: 'deadline', kind: 'number', label: L('Repeat a step before the booking for at most', 'Lặp lại một bước trước khi đặt gửi tối đa'), min: 5, max: 600, step: 5, unit: 's', default: 10 },
    {
      id: 'stock',
      kind: 'select',
      label: L('What the reserve step does', 'Bước giữ hàng làm gì'),
      options: [
        { value: 'check', label: L('only check that stock is left, deduct at the end', 'chỉ kiểm tra còn hàng, cuối cùng mới trừ') },
        { value: 'deduct', label: L('deduct at once, add back if the order fails', 'trừ ngay, cộng lại nếu đơn thất bại') },
        { value: 'hold', label: L('mark the unit as held by this order, visible to others', 'đánh dấu món hàng đang được đơn này giữ, người khác thấy được') },
      ],
      default: 'check',
    },
    {
      id: 'state',
      kind: 'select',
      label: L('Where the saga keeps its state', 'Saga giữ trạng thái ở đâu'),
      options: [
        { value: 'memory', label: L('in the memory of the order service', 'trong bộ nhớ của dịch vụ đơn hàng') },
        { value: 'database', label: L('in its database, written before every step', 'trong cơ sở dữ liệu của nó, ghi trước mỗi bước') },
      ],
      default: 'memory',
    },
  ],
  simulate(config): Trace {
    const { design, stock } = read(config);
    const runs = EVENING.map((order) => runSaga(order, design));
    const t = sagaStage('backend-saga-lab', L('One evening of orders', 'Một buổi tối bán hàng'));
    for (const run of runs) {
      const good = whole(run);
      t.phase(say('Order {o}', 'Đơn {o}', { o: run.order.id }));
      t.local('orders', {
        status: good ? 'success' : 'error',
        title: say('{o}: {w}', '{o}: {w}', { o: run.order.id, w: run.order.what }),
        detail: endingText(run),
        state: [terminal(`log-${run.order.id}`, 'orders', L('Saga log', 'Log của saga'), `saga-log ${run.order.id}`, sagaLog(run))],
      });
    }
    t.phase(L('The last lamp', 'Chiếc đèn cuối cùng'));
    const races = [true, false].map((pays) => lastUnit(stock, pays));
    const sold = races.map((race) => race.sold);
    t.local('inventory', { status: sold.every((n) => n === 1) ? 'success' : 'error', title: say('One lamp, sold {a} and {b} times', 'Một chiếc đèn, bán được {a} và {b} lần', { a: sold[0] ?? 0, b: sold[1] ?? 0 }), detail: STOCK_TEXT[stock] });

    const broken = runs.filter((run) => run.status !== 'STUCK' && !whole(run)).length;
    const stuck = runs.filter((run) => run.status === 'STUCK').length;
    const twice = runs.filter((run) => run.captured > 1 || run.parcels > 1).length;
    const refunds = runs.reduce((sum, run) => sum + run.refunded, 0);
    const slowest = Math.max(...runs.filter((run) => run.status !== 'STUCK').map((run) => run.answeredAt));
    const shortOutage = runs.find((run) => run.order.id === '8105')?.status === 'CONFIRMED';
    const stockRight = sold.every((n) => n === 1);
    const ok = broken + stuck + twice + refunds === 0 && slowest <= PATIENCE_S && shortOutage && stockRight;
    const summary = say('{b} orders ended half done, {s} are stuck, {r} customers were charged and refunded, and the slowest answer took {t} s.', '{b} đơn kết thúc dở dang, {s} đơn bị kẹt, {r} khách bị thu tiền rồi hoàn lại, và câu trả lời chậm nhất mất {t} giây.', { b: broken, s: stuck, r: refunds, t: decimal(Math.round(slowest * 10) / 10) });
    t.phase(L('Result', 'Kết quả'));
    t.local('orders', { status: ok ? 'success' : 'error', title: L('The evening in numbers', 'Buổi tối qua các con số'), detail: summary });
    return t.build({ ok, code: ok ? 'consistent' : stuck > 0 ? 'stuck' : broken > 0 ? 'half-done' : 'costly', summary }, { broken, stuck, twice, refunds, slowest: Math.round(slowest * 10) / 10, shortOutage, stockRight });
  },
  evaluate(trace): LabCheckResult[] {
    const facts = trace.facts ?? {};
    const n = (id: string) => Number(facts[id] ?? 0);
    return [
      { id: 'whole', label: L('Every finished order is paid and shipped, or neither', 'Mọi đơn đã kết thúc đều vừa thu tiền vừa gửi hàng, hoặc không có gì'), passed: n('broken') === 0, detail: say('{n} half done', '{n} đơn dở dang', { n: n('broken') }) },
      { id: 'finished', label: L('No order is left between two states', 'Không đơn nào mắc kẹt giữa hai trạng thái'), passed: n('stuck') === 0, detail: say('{n} stuck', '{n} đơn bị kẹt', { n: n('stuck') }) },
      { id: 'once', label: L('Nobody is charged twice or gets two parcels', 'Không ai bị thu tiền hai lần hay nhận hai kiện hàng'), passed: n('twice') === 0 },
      { id: 'refunds', label: L('No customer is charged and then refunded', 'Không khách nào bị thu tiền rồi được hoàn lại'), passed: n('refunds') === 0, detail: say('{n} refunds', '{n} lần hoàn tiền', { n: n('refunds') }) },
      { id: 'outage', label: L('A payment outage of 20 s does not cost an order', 'Thanh toán ngừng 20 giây không làm mất đơn nào'), passed: facts.shortOutage === true },
      { id: 'answer', label: say('Every customer has an answer within {s} s', 'Khách nào cũng có câu trả lời trong {s} giây', { s: PATIENCE_S }), passed: n('slowest') <= PATIENCE_S, detail: say('slowest: {s} s', 'chậm nhất: {s} giây', { s: decimal(n('slowest')) }) },
      { id: 'stock', label: L('The last unit is sold exactly once, whoever pays', 'Món cuối cùng được bán đúng một lần, dù ai là người trả tiền'), passed: facts.stockRight === true },
    ];
  },
};
