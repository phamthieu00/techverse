import { L, type LocalizedText } from '@techverse/i18n';
import type { Trace } from '@techverse/lab-engine';
import { playSaga, runSaga, sagaStage, whole, type OrderCase, type SagaDesign } from './saga';

/** Visualization: a clean compensation, a timeout mistaken for a failure, and the same timeout asked again. */

const GOOD: SagaDesign = { flow: 'authorize-first', onTimeout: 'retry-same-id', deadlineS: 45, durable: true, timeoutS: 5 };

function play(id: string, title: LocalizedText, order: OrderCase, design: SagaDesign, ok: LocalizedText, bad: LocalizedText): Trace {
  const run = runSaga(order, design);
  const t = sagaStage(id, title);
  t.phase(L('One order', 'Một đơn hàng'));
  playSaga(t, run);
  const good = whole(run);
  t.phase(L('Result', 'Kết quả'));
  t.local('orders', { status: good ? 'success' : 'error', title: good ? L('All or nothing', 'Tất cả hoặc không gì cả') : L('Half an order', 'Một nửa đơn hàng'), detail: good ? ok : bad });
  return t.build({ ok: good, code: good ? (run.status === 'CONFIRMED' ? 'confirmed' : 'compensated') : 'half-done', summary: good ? ok : bad }, { captured: run.captured, refunded: run.refunded, parcels: run.parcels, status: run.status });
}

export const refusedParcel = (): Trace =>
  play(
    'backend-saga-refused',
    L('The carrier says no', 'Đơn vị vận chuyển từ chối'),
    { id: '7301', what: L('an address the carrier does not serve', 'một địa chỉ không được giao tới'), carrierRefuses: true },
    GOOD,
    L('Two committed steps were undone by two new steps. In between, everybody could see an order that was half finished. That is what a saga gives up compared with a transaction.', 'Hai bước đã commit được hoàn tác bằng hai bước mới. Ở giữa, ai cũng nhìn thấy một đơn hàng dở dang. Đó là thứ saga phải từ bỏ so với một transaction.'),
    L('The compensation did not restore both sides.', 'Bước bù trừ không khôi phục được cả hai phía.'),
  );

const SLOW_BANK: OrderCase = { id: '7302', what: L('a slow bank', 'một ngân hàng chậm'), paymentS: 7 };

const slowBank = (id: string, title: LocalizedText, onTimeout: SagaDesign['onTimeout']): Trace =>
  play(
    id,
    title,
    SLOW_BANK,
    { ...GOOD, flow: 'capture-first', onTimeout },
    L('The second request carried the same id, so asking again was harmless, and the answer to the first one came to light. The order goes forward.', 'Yêu cầu thứ hai mang cùng mã, nên hỏi lại là vô hại, và câu trả lời cho yêu cầu đầu tiên lộ ra. Đơn hàng đi tiếp.'),
    L('The customer paid for an order that was rejected, and no refund is on its way, because the order service believes that the payment never happened.', 'Khách đã trả tiền cho một đơn bị từ chối, và không có khoản hoàn nào sắp tới, vì dịch vụ đơn hàng tin rằng khoản thanh toán chưa từng diễn ra.'),
  );

export const assumedFailure = (): Trace => slowBank('backend-saga-assumed', L('A timeout taken for a no', 'Timeout bị hiểu là lời từ chối'), 'compensate');
export const askedAgain = (): Trace => slowBank('backend-saga-asked', L('The same timeout, asked again', 'Cũng timeout đó, nhưng hỏi lại'), 'retry-same-id');
