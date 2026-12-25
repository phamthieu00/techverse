import { theoryUnit, type BuildingContent } from '@techverse/domain-contracts';
import { L } from '@techverse/i18n';
import { amplification, slowRequests, synFlood } from './flood-scenarios';
import { originDown } from './origin-down-challenge';
import { loginRateLimitLab } from './rate-limit-lab';
import { saleFloodLab } from './sale-lab';
import { cleanRequest, loginBurst, sqlInjection } from './scenarios';
import { wafFalsePositive } from './waf-challenge';

export const content: BuildingContent = {
  units: {
    'security.perimeter-gate.edge-defense-primer': theoryUnit({
      en: () => import('./lessons/edge-defense-primer.en'),
      vi: () => import('./lessons/edge-defense-primer.vi'),
    }),
    'security.perimeter-gate.edge-layers': {
      kind: 'visualization',
      view: 'topology',
      intro: L(
        'A shop API behind four layers: a CDN that absorbs floods and terminates TLS, an origin WAF running the OWASP Core Rule Set, an API gateway that rate-limits per client, and the application itself. Follow a normal request through all of them, then an SQL injection probe and a burst of logins, each stopped by a different layer.',
        'Một API bán hàng nằm sau bốn lớp: một CDN hấp thụ các đợt flood và kết thúc TLS, một WAF tại origin chạy OWASP Core Rule Set, một API gateway giới hạn tần suất theo từng client, và chính ứng dụng. Hãy theo một yêu cầu bình thường đi qua tất cả các lớp, rồi một lần dò SQL injection và một loạt đăng nhập dồn dập, mỗi thứ bị một lớp khác nhau chặn lại.',
      ),
      scenarios: [
        {
          id: 'clean',
          label: L('A normal request: 200', 'Yêu cầu bình thường: 200'),
          description: L('The real client address is recovered from X-Forwarded-For, no WAF rule matches, a token is available, and the application decides access.', 'Địa chỉ thật của client được lấy lại từ X-Forwarded-For, không rule WAF nào khớp, còn token, và ứng dụng quyết định quyền truy cập.'),
          build: cleanRequest,
        },
        {
          id: 'sqli',
          label: L('SQL injection: 403 at the WAF', 'SQL injection: 403 tại WAF'),
          description: L('Rule 942100 matches the login form, the anomaly score reaches the threshold, and nothing behind the WAF sees the request.', 'Rule 942100 khớp form đăng nhập, điểm bất thường chạm ngưỡng, và không gì phía sau WAF nhìn thấy yêu cầu.'),
          build: sqlInjection,
        },
        {
          id: 'burst',
          label: L('Login burst: 429 at the gateway', 'Đăng nhập dồn dập: 429 tại gateway'),
          description: L('Seven attempts in 1.2 seconds with forged X-Forwarded-For headers. All count against one bucket; the last two get 429.', 'Bảy lần thử trong 1,2 giây với header X-Forwarded-For giả. Tất cả bị tính vào một bucket; hai lần cuối nhận 429.'),
          build: loginBurst,
        },
      ],
    },
    'security.perimeter-gate.login-rate-limit': { kind: 'lab', lab: loginRateLimitLab },
    'security.perimeter-gate.waf-false-positive': { kind: 'challenge', challenge: wafFalsePositive },
    'security.perimeter-gate.ddos-primer': theoryUnit({
      en: () => import('./lessons/ddos-primer.en'),
      vi: () => import('./lessons/ddos-primer.vi'),
    }),
    'security.perimeter-gate.flood-anatomy': {
      kind: 'visualization',
      view: 'ladder',
      intro: L(
        'Three floods hit the same origin, and each empties a different pool. A reflection attack fills the link, so nothing on the server matters. A SYN flood is stopped by SYN cookies in one table and still wins in the next one. And a few megabits of unfinished requests take every connection slot while all the usual graphs stay green.',
        'Ba đợt lũ đánh vào cùng một origin, và mỗi đợt làm cạn một cái bể khác nhau. Đòn phản xạ làm đầy đường truyền, nên mọi thứ trên server đều vô nghĩa. SYN flood bị SYN cookie chặn ở bảng này nhưng vẫn thắng ở bảng kế tiếp. Còn vài megabit request dở dang thì chiếm hết chỗ kết nối trong khi mọi biểu đồ quen thuộc vẫn xanh.',
      ),
      scenarios: [
        { id: 'amplification', label: L('Reflection: the link is full', 'Phản xạ: đầy đường truyền'), description: L('2 Gbit/s of forged queries become 80 Gbit/s of answers.', '2 Gbit/s truy vấn giả biến thành 80 Gbit/s câu trả lời.'), build: amplification },
        { id: 'syn-flood', label: L('SYN flood: two tables', 'SYN flood: hai cái bảng'), description: L('Cookies save the listener, the firewall table needs its own answer.', 'Cookie cứu được listener, bảng của firewall cần câu trả lời riêng.'), build: synFlood },
        { id: 'slow-requests', label: L('Slow requests: no slot left', 'Request chậm: hết chỗ'), description: L('Hardly any traffic, a 60-second timeout, and 12,000 held connections.', 'Gần như không có lưu lượng, thời gian chờ 60 giây, và 12.000 kết nối bị giữ.'), build: () => slowRequests(60) },
      ],
    },
    'security.perimeter-gate.survive-the-sale': { kind: 'lab', lab: saleFloodLab },
    'security.perimeter-gate.origin-still-down': { kind: 'challenge', challenge: originDown },
  },
};
