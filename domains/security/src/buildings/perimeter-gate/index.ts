import { theoryUnit, type BuildingContent } from '@techverse/domain-contracts';
import { L } from '@techverse/i18n';
import { loginRateLimitLab } from './rate-limit-lab';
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
  },
};
