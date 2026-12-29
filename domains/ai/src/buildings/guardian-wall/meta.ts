import type { Building } from '@techverse/domain-contracts';
import { L } from '@techverse/i18n';
import { unit } from '../../unit';

const ID = 'guardian-wall';

export const building: Building = {
  id: ID,
  site: ID,
  status: 'open',
  name: L('Guardian Wall', 'Tường Hộ vệ'),
  summary: L('How AI systems are attacked, how to defend them in layers, and how to use them fairly and within the law.', 'Hệ thống AI bị tấn công ra sao, phòng thủ theo lớp thế nào, và làm sao dùng chúng công bằng và đúng luật.'),
  topics: [
    L('Direct and indirect prompt injection', 'Prompt injection trực tiếp và gián tiếp'),
    L('Private data, untrusted text and a way out', 'Dữ liệu riêng tư, văn bản lạ và lối ra'),
    L('The OWASP Top 10 for LLM applications, 2026 edition', 'OWASP Top 10 cho ứng dụng LLM, ấn bản 2026'),
    L('Least privilege, quarantined readers and allow lists', 'Quyền tối thiểu, bộ đọc cách ly và danh sách cho phép'),
    L('Input classifiers, base rates and false alarms', 'Bộ phân loại đầu vào, tỷ lệ nền và báo động nhầm'),
    L('Red teaming, attack trees and success rates with intervals', 'Red teaming, cây tấn công và tỷ lệ thành công có khoảng tin cậy'),
    L('Reading logs after a data leak', 'Đọc log sau một vụ rò rỉ dữ liệu'),
    L('Measures of fairness that contradict each other', 'Những thước đo công bằng mâu thuẫn nhau'),
    L('EU AI Act, the AI and data laws of Vietnam, NIST and ISO 42001', 'EU AI Act, luật AI và luật dữ liệu của Việt Nam, NIST và ISO 42001'),
  ],
  load: () => import('./index').then((m) => m.content),
  units: [
    unit(ID, 'threats-to-ai-systems', 'theory', 16, L('Threats to AI systems', 'Những mối đe doạ với hệ thống AI'), L('Why instructions and data share one channel, how a picture carries data away, poisoned pages and unsafe model files, and the OWASP list as a map.', 'Vì sao chỉ dẫn và dữ liệu đi chung một kênh, một tấm ảnh mang dữ liệu đi thế nào, trang bị đầu độc, tệp mô hình không an toàn, và danh sách OWASP như tấm bản đồ.')),
    unit(ID, 'an-injection-in-slow-motion', 'visualization', 10, L('An injection in slow motion', 'Một vụ injection quay chậm'), L('Follow one mail with a hidden sentence, first through an open assistant and then through a separated one, and see what neither can catch.', 'Đi theo một bức thư có câu ẩn, trước hết qua một trợ lý để ngỏ, rồi qua một trợ lý đã tách riêng, và xem điều gì cả hai đều không bắt được.')),
    unit(ID, 'layers-of-defence', 'theory', 17, L('Layers of defence', 'Các lớp phòng thủ'), L('What a filter can promise and what only code can: rights, separation, allow lists, approval, base rates by hand, and the first hour of an incident.', 'Bộ lọc hứa được gì và điều gì chỉ code mới làm được: quyền hạn, tách riêng, danh sách cho phép, phê duyệt, tính tỷ lệ nền bằng tay, và giờ đầu tiên của một sự cố.')),
    unit(ID, 'defence-range', 'lab', 25, L('The defence range', 'Thao trường phòng thủ'), L('Build a wall of eight layers against six campaigns, and let 600 honest requests through with little friction and few approvals.', 'Dựng bức tường tám lớp trước sáu chiến dịch, mà vẫn để 600 yêu cầu chính đáng đi qua ít vướng víu và ít cần phê duyệt.')),
    unit(ID, 'red-teaming', 'theory', 16, L('Testing like an attacker', 'Kiểm thử như kẻ tấn công'), L('Permission and scope, attack trees, a success rate with its interval, severity, regression tests, and refusing too much as a failure.', 'Sự cho phép và phạm vi, cây tấn công, tỷ lệ thành công kèm khoảng tin cậy, mức nghiêm trọng, kiểm thử hồi quy, và từ chối quá nhiều cũng là thất bại.')),
    unit(ID, 'the-leaking-assistant', 'challenge', 20, L('The leaking assistant', 'Trợ lý bị rò rỉ'), L('A stranger on the phone knows a guest’s passport number, and no server was broken into. Read four logs, count the damage and stop it for good.', 'Một người lạ gọi điện biết cả số hộ chiếu của khách, mà không server nào bị đột nhập. Hãy đọc bốn bản log, đếm thiệt hại và chặn nó tận gốc.')),
    unit(ID, 'trust-and-the-law', 'theory', 18, L('Trust and the law', 'Lòng tin và pháp luật'), L('Personal data in prompts, who answers for a wrong answer, fairness by hand, and the rules in the EU and Vietnam as of December 2026.', 'Dữ liệu cá nhân trong prompt, ai chịu trách nhiệm khi trả lời sai, tính công bằng bằng tay, và quy định ở EU và Việt Nam tính tới tháng 12 năm 2026.')),
    unit(ID, 'fair-enough', 'lab', 18, L('Fair enough', 'Thế nào là công bằng'), L('Move two thresholds over 4,000 applicants, try to satisfy four ideas of fairness at once, and defend the one you choose.', 'Dịch hai ngưỡng trên 4.000 người xin trả góp, thử đáp ứng cùng lúc bốn ý niệm về công bằng, rồi bảo vệ ý niệm mà bạn chọn.')),
  ],
};
