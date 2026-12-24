import { theoryUnit, type BuildingContent } from '@techverse/domain-contracts';
import { L } from '@techverse/i18n';
import { accessDeniedChallenge } from './access-denied-challenge';
import { leastPrivilegeLab } from './least-privilege-lab';
import { policyScenario } from './scenarios';

export const content: BuildingContent = {
  units: {
    'cloud.iam-gatehouse.iam-primer': theoryUnit({
      en: () => import('./lessons/iam-primer.en'),
      vi: () => import('./lessons/iam-primer.vi'),
    }),
    'cloud.iam-gatehouse.policy-evaluation': {
      kind: 'visualization',
      view: 'ladder',
      intro: L(
        'An analyst assumes the reports-analyst role and makes three S3 requests with the same temporary credentials. Its identity policy allows `s3:*` on the reports bucket; the bucket policy denies deletes without MFA. Watch IAM weigh every statement and reach three different verdicts.',
        'Một chuyên viên phân tích assume role reports-analyst rồi gửi ba yêu cầu S3 bằng cùng một bộ thông tin xác thực tạm thời. Identity policy của role cho phép `s3:*` trên bucket reports; bucket policy chặn thao tác xoá khi không có MFA. Hãy xem IAM cân nhắc từng statement và đi tới ba phán quyết khác nhau.',
      ),
      scenarios: [
        { id: 'identity-allow', label: L('Allowed by the identity policy', 'Được identity policy cho phép'), description: L('GetObject on the reports bucket: nothing denies it and an Allow matches.', 'GetObject trên bucket reports: không gì chặn và có một Allow khớp.'), build: () => policyScenario('identity-allow') },
        { id: 'explicit-deny', label: L('Explicit deny beats allow', 'Explicit deny thắng allow'), description: L('DeleteObject without MFA: the Allow matches too, and loses.', 'DeleteObject khi không có MFA: Allow cũng khớp, nhưng thua.'), build: () => policyScenario('explicit-deny') },
        { id: 'implicit-deny', label: L('Implicit deny', 'Implicit deny'), description: L('GetObject on the payroll bucket: no statement mentions it.', 'GetObject trên bucket payroll: không statement nào nhắc tới nó.'), build: () => policyScenario('implicit-deny') },
      ],
    },
    'cloud.iam-gatehouse.least-privilege': { kind: 'lab', lab: leastPrivilegeLab },
    'cloud.iam-gatehouse.access-denied': { kind: 'challenge', challenge: accessDeniedChallenge },
  },
};
