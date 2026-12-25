import { theoryUnit, type BuildingContent } from '@techverse/domain-contracts';
import { L } from '@techverse/i18n';
import { ciTrustOpen } from './ci-trust-challenge';
import { exportAccessDenied } from './export-challenge';
import { ciFederation, samlLogin } from './federation-scenarios';
import { offboardingLab } from './offboarding-lab';
import { leastPrivilegeLab } from './policy-lab';
import { evaluationScenario } from './scenarios';

export const content: BuildingContent = {
  units: {
    'security.iam-armory.iam-primer': theoryUnit({
      en: () => import('./lessons/iam-primer.en'),
      vi: () => import('./lessons/iam-primer.vi'),
    }),
    'security.iam-armory.policy-evaluation': {
      kind: 'visualization',
      view: 'ladder',
      intro: L(
        'An invoice worker runs in Kubernetes with no stored keys. It trades its service-account token for temporary role credentials, then makes three calls to the same bucket. The same three policies judge each one, with three different results.',
        'Một worker xử lý hoá đơn chạy trong Kubernetes mà không lưu sẵn key nào. Nó đổi token service account lấy thông tin xác thực tạm thời của role, rồi thực hiện ba lời gọi tới cùng một bucket. Cùng ba policy phán xử từng lời gọi, với ba kết quả khác nhau.',
      ),
      scenarios: [
        {
          id: 'allowed',
          label: L('Allow', 'Allow'),
          description: L('An identity policy allows the read and nothing denies it.', 'Một identity policy cho phép việc đọc và không gì từ chối nó.'),
          build: () => evaluationScenario('allowed'),
        },
        {
          id: 'implicit-deny',
          label: L('Implicit deny', 'Implicit deny'),
          description: L('No statement allows a delete.', 'Không statement nào cho phép xoá.'),
          build: () => evaluationScenario('implicit'),
        },
        {
          id: 'explicit-deny',
          label: L('Explicit deny', 'Explicit deny'),
          description: L('An Allow matches, but so does a Deny, and Deny wins.', 'Có một Allow khớp, nhưng một Deny cũng khớp, và Deny thắng.'),
          build: () => evaluationScenario('explicit'),
        },
      ],
    },
    'security.iam-armory.least-privilege': { kind: 'lab', lab: leastPrivilegeLab },
    'security.iam-armory.export-access-denied': { kind: 'challenge', challenge: exportAccessDenied },
    'security.iam-armory.federation-primer': theoryUnit({
      en: () => import('./lessons/federation-primer.en'),
      vi: () => import('./lessons/federation-primer.vi'),
    }),
    'security.iam-armory.identity-handshakes': {
      kind: 'visualization',
      view: 'ladder',
      intro: L(
        'Two ways for an identity to cross a border. Linh signs in to a reports application with SAML, and a clock that runs 40 seconds slow almost spoils it. Then a CI job trades its OIDC token for cloud credentials, with no key stored anywhere. Finally a job from a repository you have never heard of does the same, against a trust policy with one misplaced asterisk.',
        'Hai cách để một danh tính vượt qua biên giới. Linh đăng nhập vào ứng dụng báo cáo bằng SAML, và một chiếc đồng hồ chậm 40 giây suýt làm hỏng việc. Sau đó một job CI đổi OIDC token lấy thông tin xác thực của cloud mà không lưu khoá ở đâu cả. Cuối cùng, một job từ repository bạn chưa từng nghe tên làm y hệt, trước một trust policy có dấu sao đặt sai chỗ.',
      ),
      scenarios: [
        { id: 'saml', label: L('SAML single sign-on', 'Đăng nhập một lần bằng SAML'), description: L('Assertion, audience, signature and a tolerated clock difference.', 'Assertion, audience, chữ ký và độ lệch đồng hồ chấp nhận được.'), build: samlLogin },
        { id: 'ci-deploy', label: L('A deploy without a stored key', 'Deploy không cần khoá lưu sẵn'), description: L('The trust policy names one repository and one environment.', 'Trust policy nêu đúng một repository và một environment.'), build: () => ciFederation('deploy') },
        { id: 'ci-stranger', label: L('A loose subject lets a stranger in', 'Subject lỏng lẻo để người lạ lọt vào'), description: L('Same platform, same valid signature, another organization.', 'Cùng nền tảng, chữ ký cũng hợp lệ, nhưng là tổ chức khác.'), build: () => ciFederation('stranger') },
      ],
    },
    'security.iam-armory.offboarding': { kind: 'lab', lab: offboardingLab },
    'security.iam-armory.ci-trust-open': { kind: 'challenge', challenge: ciTrustOpen },
  },
};
