import { L, type LocalizedText } from '@techverse/i18n';
import type { Random } from '../../../bench/random';

/** Support tickets, reduced to what a classifier needs: which phrases occur in them. */

export interface Desk {
  id: string;
  name: LocalizedText;
  /** Phrases that are typical for the desk, and rare everywhere else. */
  phrases: readonly LocalizedText[];
}

export const PHRASES_PER_DESK = 4;

export const DESKS: readonly Desk[] = [
  { id: 'delivery', name: L('Delivery', 'Giao hàng'), phrases: [L('still not here', 'vẫn chưa tới'), L('tracking number', 'mã vận đơn'), L('wrong address', 'sai địa chỉ'), L('the courier never rang', 'shipper không gọi')] },
  { id: 'damage', name: L('Damage', 'Hàng hỏng'), phrases: [L('arrived broken', 'tới nơi đã vỡ'), L('a crack in the glass', 'kính bị nứt'), L('the box was crushed', 'hộp bị bẹp'), L('a part is missing', 'thiếu một bộ phận')] },
  { id: 'refund', name: L('Refund', 'Hoàn tiền'), phrases: [L('my money back', 'trả lại tiền'), L('cancel the order', 'huỷ đơn'), L('not credited yet', 'chưa thấy tiền về'), L('sent it back', 'đã gửi trả hàng')] },
  { id: 'invoice', name: L('Invoice', 'Hoá đơn'), phrases: [L('the invoice', 'hoá đơn'), L('VAT number', 'mã số thuế'), L('charged twice', 'bị trừ tiền hai lần'), L('wrong company name', 'sai tên công ty')] },
  { id: 'login', name: L('Login', 'Đăng nhập'), phrases: [L('cannot sign in', 'không đăng nhập được'), L('the reset link', 'link đặt lại mật khẩu'), L('the code never arrives', 'mã xác nhận không tới'), L('account locked', 'tài khoản bị khoá')] },
  { id: 'price', name: L('Price', 'Giá'), phrases: [L('cheaper elsewhere', 'chỗ khác rẻ hơn'), L('voucher code', 'mã giảm giá'), L('member discount', 'ưu đãi thành viên'), L('the price changed overnight', 'giá đổi sau một đêm')] },
  { id: 'stock', name: L('Stock', 'Tồn kho'), phrases: [L('back in stock', 'khi nào có hàng lại'), L('another colour', 'màu khác'), L('keep one for me', 'giữ cho tôi một cái'), L('sold out', 'hết hàng')] },
  { id: 'advice', name: L('Advice', 'Tư vấn'), phrases: [L('which one fits', 'loại nào vừa'), L('how do I assemble it', 'lắp thế nào'), L('a spare bulb', 'bóng đèn thay thế'), L('works with my dimmer', 'dùng được với bộ chỉnh sáng')] },
  { id: 'safety', name: L('Safety', 'An toàn'), phrases: [L('smells of burning', 'có mùi khét'), L('an electric shock', 'bị điện giật'), L('too hot to touch', 'nóng không chạm được'), L('my child got hurt', 'con tôi bị thương')] },
  { id: 'legal', name: L('Legal', 'Pháp lý'), phrases: [L('my lawyer', 'luật sư của tôi'), L('consumer protection office', 'hội bảo vệ người tiêu dùng'), L('breach of contract', 'vi phạm hợp đồng'), L('a final deadline', 'thời hạn cuối cùng')] },
  { id: 'privacy', name: L('Privacy', 'Dữ liệu cá nhân'), phrases: [L('delete my data', 'xoá dữ liệu của tôi'), L('who has my address', 'ai có địa chỉ của tôi'), L('stop the e-mails', 'ngừng gửi email'), L('a copy of my records', 'bản sao dữ liệu của tôi')] },
  { id: 'press', name: L('Press', 'Báo chí'), phrases: [L('for an article', 'để viết bài'), L('a request for comment', 'xin ý kiến phản hồi'), L('our readers', 'độc giả của chúng tôi'), L('published on Friday', 'đăng vào thứ Sáu')] },
];

export const PHRASES: readonly LocalizedText[] = DESKS.flatMap((desk) => desk.phrases);

/** One ticket for a desk: its own phrases often, those of the other desks in play now and then. */
export function writeTicket(desk: number, among: readonly number[], source: Random): number[] {
  for (;;) {
    const words = among.flatMap((other) => [0, 1, 2, 3].map((n) => other * PHRASES_PER_DESK + n)).filter((phrase) => source.next() < (Math.floor(phrase / PHRASES_PER_DESK) === desk ? 0.62 : 0.03));
    // Nobody could tell where an empty ticket belongs.
    if (words.length > 0) return words;
  }
}
