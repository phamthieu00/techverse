import { L, type LocalizedText } from '@techverse/i18n';
import type { Job, Status } from './engine';
import type { DayId, ModelId } from './world';

export const MODEL_NAME: Record<ModelId, string> = { 'main-large': 'main-large', 'main-small': 'main-small', 'spare-large': 'spare-large' };

export const STATUS_NAME: Record<Status, LocalizedText> = {
  ok: L('answered', 'có câu trả lời'),
  'given-up': L('timeout, billed', 'timeout, vẫn tính tiền'),
  silent: L('timeout, not billed', 'timeout, không tính tiền'),
  error: L('error 500', 'lỗi 500'),
  limited: L('rate limit 429', 'giới hạn 429'),
  refused: L('daily cap', 'chạm trần ngày'),
};

export const STATUS_NOTE: Record<Status, LocalizedText> = {
  ok: L('The answer arrived in time.', 'Câu trả lời tới kịp.'),
  'given-up': L(
    'The gateway stopped waiting. The provider did not notice, finished the answer and billed it.',
    'Gateway ngừng chờ. Nhà cung cấp không hay biết, viết xong câu trả lời và tính tiền.',
  ),
  silent: L('The provider never answered. Nothing was billed.', 'Nhà cung cấp không hề trả lời. Không bị tính tiền.'),
  error: L('The provider failed at once. Nothing was billed.', 'Nhà cung cấp báo lỗi ngay. Không bị tính tiền.'),
  limited: L('The account had used up its tokens for this minute. Nothing was billed.', 'Tài khoản đã dùng hết số token của phút này. Không bị tính tiền.'),
  refused: L('The gateway refused the request, because the cap for the day was reached.', 'Gateway từ chối yêu cầu vì đã chạm trần chi tiêu của ngày.'),
};

export const RESULT_NAME: Record<Job['result'], LocalizedText> = {
  done: L('finished', 'hoàn thành'),
  steps: L('stopped by the step limit', 'dừng vì hết số bước'),
  'given-up': L('lost after timeouts', 'mất sau nhiều timeout'),
  silent: L('lost, no answer', 'mất, không có trả lời'),
  error: L('lost after errors', 'mất sau lỗi'),
  limited: L('lost to rate limits', 'mất vì giới hạn tốc độ'),
  refused: L('refused by the cap', 'bị trần chi tiêu từ chối'),
};

export const DAY_NAME: Record<DayId, LocalizedText> = {
  yesterday: L('Yesterday', 'Hôm qua'),
  today: L('Today', 'Hôm nay'),
  tomorrow: L('After your change', 'Sau thay đổi của bạn'),
};

/** What was changed lately, as the teams wrote it down. Not everything here has to do with the bill. */
export const CHANGES: readonly { when: LocalizedText; who: string; what: LocalizedText }[] = [
  { when: L('12 days ago', '12 ngày trước'), who: 'platform', what: L('New client library for all services. It tries again by itself when a request fails.', 'Thư viện client mới cho mọi dịch vụ. Nó tự thử lại khi một yêu cầu hỏng.') },
  { when: L('5 days ago', '5 ngày trước'), who: 'refund-agent', what: L('Step limit raised from 8 to 12, because long cases were cut off.', 'Nâng giới hạn số bước từ 8 lên 12, vì các hồ sơ dài bị cắt ngang.') },
  { when: L('yesterday, 17:10', 'hôm qua, 17:10'), who: 'help-chat', what: L('Prompt version 15 with new opening hours, 300 tokens longer.', 'Prompt phiên bản 15 thêm giờ mở cửa mới, dài hơn 300 token.') },
  { when: L('yesterday, 23:40', 'hôm qua, 23:40'), who: 'platform', what: L('Gateway reacts faster when a provider hangs. Chat users had to wait 45 seconds last month.', 'Gateway phản ứng nhanh hơn khi nhà cung cấp treo. Tháng trước người dùng chat phải chờ 45 giây.') },
  { when: L('today, 08:00', 'hôm nay, 08:00'), who: 'marketing', what: L('Newsletter sent to 20,000 customers.', 'Gửi bản tin tới 20.000 khách hàng.') },
  { when: L('today, 09:24', 'hôm nay, 09:24'), who: 'main provider', what: L('Status page: requests hung for four minutes, resolved.', 'Trang trạng thái: yêu cầu bị treo bốn phút, đã khắc phục.') },
];
