import { theoryUnit, type BuildingContent } from '@techverse/domain-contracts';
import { L } from '@techverse/i18n';
import { exportAccessDenied } from './export-challenge';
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
  },
};
