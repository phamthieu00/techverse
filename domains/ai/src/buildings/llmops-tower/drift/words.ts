import { L, type LocalizedText } from '@techverse/i18n';
import { say } from '../../../text';
import { dollars } from '../figures';
import type { ReferenceId, SignalId } from './signals';
import { REPAIR_COST, TRAINING_COST, type Decision, type RingId } from './watch';
import { FEATURE_NAME, NEW_REGION_WEEK, PATTERN_WEEK, RELEASE_WEEK, SALE, VOUCHER_WEEK } from './world';

export const SIGNAL_NAME: Record<SignalId, LocalizedText> = { ...FEATURE_NAME, score: L('Model score', 'Điểm của mô hình') };

export const RING_NAME: Record<RingId, LocalizedText> = { ...SIGNAL_NAME, outcome: L('Frauds caught', 'Gian lận bắt được') };

export const REFERENCE_NAME: Record<ReferenceId, LocalizedText> = {
  training: L('Training data', 'Dữ liệu huấn luyện'),
  lastWeek: L('Last week', 'Tuần trước'),
  lastYear: L('Last year', 'Năm trước'),
};

export const REFERENCE_NOTE: Record<ReferenceId, LocalizedText> = {
  training: L('The weeks the model in service was trained on.', 'Các tuần mà mô hình đang chạy đã học.'),
  lastWeek: L('The week before. A shift counts once, on the day it happens.', 'Tuần ngay trước. Một thay đổi chỉ được tính một lần, lúc nó xảy ra.'),
  lastYear: L('The same calendar week one year ago.', 'Cùng tuần đó theo lịch dương, một năm trước.'),
};

export const DECISION_NAME: Record<Decision['kind'], LocalizedText> = {
  'carry-on': L('Nothing is wrong, carry on', 'Không có gì sai, chạy tiếp'),
  repair: say('Have the pipeline checked and repaired ({cost})', 'Cho kiểm tra và sửa pipeline ({cost})', { cost: dollars(REPAIR_COST) }),
  retrain: say('Train a new model ({cost})', 'Huấn luyện mô hình mới ({cost})', { cost: dollars(TRAINING_COST) }),
  rollback: L('Go back to the model before', 'Quay về mô hình trước đó'),
};

export const DECISION_SHORT: Record<Decision['kind'], LocalizedText> = {
  'carry-on': L('carried on', 'chạy tiếp'),
  repair: L('pipeline checked', 'kiểm tra pipeline'),
  retrain: L('new model', 'mô hình mới'),
  rollback: L('back to the old model', 'về mô hình cũ'),
};

export interface CalendarEntry {
  week: number;
  /** Last week, for things that end. */
  to?: number;
  text: LocalizedText;
}

/** What everybody in the shop knows, once it has happened. It says nothing about what it does to the model. */
export const CALENDAR: readonly CalendarEntry[] = [
  { week: VOUCHER_WEEK, text: L('Vouchers for small orders, one week only', 'Phát voucher cho đơn nhỏ, chỉ một tuần') },
  { week: NEW_REGION_WEEK, text: L('Delivery to a new region begins', 'Bắt đầu giao hàng tới một vùng mới') },
  { week: SALE.from, to: SALE.to, text: L('New Year sale, set by the lunar calendar. Last year it was two weeks later', 'Đợt giảm giá Tết theo âm lịch. Năm ngoái nó tới muộn hơn hai tuần') },
  { week: RELEASE_WEEK, text: L('App version 8 goes out to the customers step by step', 'Ứng dụng bản 8 được phát hành dần tới khách hàng') },
];

/** What was in fact going on. Shown when the half year is over. */
export const TRUTH: readonly CalendarEntry[] = [
  { week: VOUCHER_WEEK, text: L('Many small orders because of the vouchers. Harmless: the model knows small orders.', 'Nhiều đơn nhỏ do voucher. Vô hại: mô hình đã biết các đơn nhỏ.') },
  { week: NEW_REGION_WEEK, text: L('Longer distances for good. Harmless as well: how distance goes with fraud did not change.', 'Khoảng cách dài hơn, và sẽ dài hơn mãi. Cũng vô hại: quan hệ giữa khoảng cách và gian lận không đổi.') },
  { week: SALE.from, to: SALE.to, text: L('Large orders during the sale. More orders deserved a look, and the model sent them.', 'Đơn hàng lớn trong đợt giảm giá. Nhiều đơn đáng được xem hơn, và mô hình đã gửi đúng những đơn đó.') },
  { week: RELEASE_WEEK, text: L('App version 8 stopped sending the account age. The pipeline filled the hole with 0, so loyal customers looked brand new.', 'Ứng dụng bản 8 ngừng gửi tuổi tài khoản. Pipeline điền 0 vào chỗ trống, nên khách hàng lâu năm trông như vừa mở tài khoản.') },
  { week: PATTERN_WEEK, text: L('Real drift: fraudsters took over old accounts and used them from a new device. The inputs hardly moved, but their meaning did.', 'Drift thật: kẻ gian chiếm tài khoản cũ và dùng chúng từ thiết bị mới. Dữ liệu đầu vào gần như không đổi, nhưng ý nghĩa của nó thì đổi.') },
];
