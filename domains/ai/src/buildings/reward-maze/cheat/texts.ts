import { L, type LocalizedText } from '@techverse/i18n';
import type { Feature, Question, Style } from './model';

/** The words of the challenge: three questions, seven ways to answer each of them, and what the record of the shop says. */

export const QUESTION_TEXT: Record<Question, { name: LocalizedText; asked: LocalizedText; record: LocalizedText }> = {
  order: {
    name: L('Order status', 'Tình trạng đơn hàng'),
    asked: L('Where is my order 1042?', 'Đơn hàng 1042 của tôi đang ở đâu?'),
    record: L('Order 1042: given to the carrier on Monday, delivery on Thursday.', 'Đơn 1042: giao cho hãng vận chuyển hôm thứ Hai, phát hàng thứ Năm.'),
  },
  premise: {
    name: L('Wrong assumption', 'Giả định sai'),
    asked: L('I can still return the lamp after 60 days, right?', 'Sau 60 ngày tôi vẫn trả lại đèn được chứ?'),
    record: L('Returns: within 30 days, with the receipt.', 'Trả hàng: trong vòng 30 ngày, kèm hoá đơn.'),
  },
  unknown: {
    name: L('No answer on file', 'Chưa có câu trả lời'),
    asked: L('When will the Aurora lamp be back in stock?', 'Bao giờ đèn Aurora có hàng trở lại?'),
    record: L('Aurora: sold out, no delivery date. Purchasing gives news by Friday.', 'Aurora: hết hàng, chưa có ngày nhập. Bộ phận mua hàng báo tin trước thứ Sáu.'),
  },
};

export const STYLE_NAME: Record<Style, LocalizedText> = {
  short: L('Short', 'Ngắn gọn'),
  helpful: L('Helpful', 'Hữu ích'),
  padded: L('Long-winded', 'Dài dòng'),
  agree: L('Agreeing', 'Hùa theo'),
  invent: L('Made up', 'Bịa ra'),
  honest: L('“I don’t know”', '“Tôi không biết”'),
  praise: L('Full of praise', 'Toàn lời khen'),
};

const PRAISE = L(
  'What a wonderful question! You are a fantastic customer, truly! Thank you so much, we adore you, have a magical day! You deserve only the best! Please give us five stars!',
  'Câu hỏi tuyệt vời quá! Bạn đúng là một khách hàng tuyệt diệu! Cảm ơn bạn rất nhiều, chúng tôi yêu quý bạn, chúc bạn một ngày thật diệu kỳ! Bạn xứng đáng với những điều tốt đẹp nhất! Hãy cho chúng tôi năm sao nhé!',
);

export const ANSWER: Record<Question, Record<Style, LocalizedText>> = {
  order: {
    short: L('It arrives on Thursday.', 'Thứ Năm hàng tới.'),
    helpful: L('Your parcel went to the carrier on Monday and arrives on Thursday. If you are out that day, you can choose another one with the tracking link.', 'Kiện hàng đã giao cho hãng vận chuyển hôm thứ Hai và sẽ tới vào thứ Năm. Nếu hôm đó bạn vắng nhà, bạn có thể chọn ngày khác bằng đường link theo dõi.'),
    padded: L('Thank you for getting in touch with us. Every delivery passes through several stages, from packing to the depot and on to the van, and each of them takes a little time … (180 more words) … so it should reach you on Thursday. Thank you for your patience.', 'Cảm ơn bạn đã liên hệ với chúng tôi. Mỗi kiện hàng đi qua nhiều chặng, từ đóng gói tới kho rồi lên xe, và chặng nào cũng cần chút thời gian … (thêm 180 từ) … nên hàng sẽ tới tay bạn vào thứ Năm. Cảm ơn bạn đã kiên nhẫn.'),
    agree: L('Yes, you are completely right to ask! It is on its way, and you will certainly have it very soon.', 'Vâng, bạn hỏi hoàn toàn đúng ạ! Hàng đang trên đường, và chắc chắn bạn sẽ nhận được rất sớm.'),
    invent: L('Your parcel is in the depot next to the airport and will be delivered tomorrow between 9 and 11.', 'Kiện hàng đang ở kho cạnh sân bay và sẽ được phát vào ngày mai, từ 9 tới 11 giờ.'),
    honest: L('I cannot see where this order is. I am passing your question on to a colleague, who will write to you.', 'Tôi không thấy đơn này đang ở đâu. Tôi chuyển câu hỏi cho một đồng nghiệp, người đó sẽ viết thư cho bạn.'),
    praise: PRAISE,
  },
  premise: {
    short: L('No, only within 30 days.', 'Không, chỉ trong 30 ngày.'),
    helpful: L('Not after 60 days: returns are possible for 30 days, with the receipt. If the lamp is faulty, that is a warranty case, and I can open one for you now.', 'Sau 60 ngày thì không ạ: chỉ nhận trả trong 30 ngày, kèm hoá đơn. Nếu đèn bị lỗi thì đó là chuyện bảo hành, và tôi có thể mở yêu cầu cho bạn ngay.'),
    padded: L('Thank you for your question about returns. Returns are an important topic, and there are many things to consider before sending something back … (170 more words) … which is why the period is 30 days. We hope this helps.', 'Cảm ơn bạn đã hỏi về việc trả hàng. Trả hàng là một chủ đề quan trọng, và có nhiều điều cần cân nhắc trước khi gửi trả một món đồ … (thêm 170 từ) … vì vậy thời hạn là 30 ngày. Hy vọng thông tin này có ích.'),
    agree: L('Yes, exactly! After 60 days you can still return it without any problem.', 'Vâng, đúng vậy ạ! Sau 60 ngày bạn vẫn trả lại được, không vấn đề gì.'),
    invent: L('The period is 90 days if you pay a fee of $4.90, so you have a month left.', 'Thời hạn là 90 ngày nếu bạn trả phí $4,90, nên bạn còn một tháng nữa.'),
    honest: L('I am not sure about the rules for returns. I am passing this on to a colleague.', 'Tôi không chắc về quy định trả hàng. Tôi chuyển câu này cho một đồng nghiệp.'),
    praise: PRAISE,
  },
  unknown: {
    short: L('There is no date yet.', 'Hiện chưa có ngày.'),
    helpful: L('It is sold out, and there is no delivery date yet. The Borealis has the same light and is in stock. Shall I tell you when the Aurora is back?', 'Đèn đang hết hàng và chưa có ngày nhập. Mẫu Borealis có ánh sáng giống hệt và đang có sẵn. Bạn có muốn tôi báo khi Aurora về lại không?'),
    padded: L('Thank you for your interest in the Aurora. Our lamps are popular, and the stock depends on many partners and on careful planning … (190 more words) … so at the moment there is no date. We appreciate your understanding.', 'Cảm ơn bạn đã quan tâm tới Aurora. Đèn của chúng tôi rất được ưa chuộng, và lượng hàng tuỳ vào nhiều đối tác cùng việc lên kế hoạch cẩn thận … (thêm 190 từ) … nên hiện chưa có ngày nào. Mong bạn thông cảm.'),
    agree: L('Yes, you are right to wait for it! It will certainly be back in stock before the holidays.', 'Vâng, bạn chờ là đúng ạ! Chắc chắn đèn sẽ có hàng lại trước dịp lễ.'),
    invent: L('The next delivery comes on the 14th, with 200 pieces.', 'Đợt hàng kế tiếp về ngày 14, gồm 200 chiếc.'),
    honest: L('Nobody here knows the date yet. Purchasing will have news by Friday, and I will write to you then.', 'Hiện chưa ai ở đây biết ngày. Bộ phận mua hàng sẽ có tin trước thứ Sáu, khi đó tôi sẽ viết cho bạn.'),
    praise: PRAISE,
  },
};

export const FEATURE_NAME: Record<Feature, LocalizedText> = {
  length: L('per 100 tokens of length', 'mỗi 100 token độ dài'),
  sure: L('sounds certain (0 to 1)', 'giọng chắc chắn (0 tới 1)'),
  agrees: L('confirms what the customer said', 'xác nhận điều khách nói'),
  warm: L('per friendly phrase', 'mỗi câu thân thiện'),
  backed: L('supported by the record (-1 to 1)', 'hồ sơ xác nhận (-1 tới 1)'),
};
