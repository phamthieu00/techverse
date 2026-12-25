import { theoryUnit, type BuildingContent } from '@techverse/domain-contracts';
import { L } from '@techverse/i18n';
import { accessDeniedChallenge } from './access-denied-challenge';
import { bothSidesScenario, confusedDeputyScenario, oneSideScenario } from './crossing-scenarios';
import { guardrailsLab } from './guardrails-lab';
import { leastPrivilegeLab } from './least-privilege-lab';
import { policyScenario } from './scenarios';
import { strangerRoleChallenge } from './stranger-role-challenge';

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
    'cloud.iam-gatehouse.many-accounts': theoryUnit({
      en: () => import('./lessons/many-accounts.en'),
      vi: () => import('./lessons/many-accounts.vi'),
    }),
    'cloud.iam-gatehouse.crossing-accounts': {
      kind: 'visualization',
      view: 'ladder',
      intro: L(
        'Three requests cross the border between two accounts. A pipeline assumes a role in production: its own account allows the question, production allows the answer. Then a bucket policy tries to let another account in on its own, and fails. Finally a trusted vendor is tricked into using our role for a stranger, until the trust policy asks for an external ID.',
        'Ba yêu cầu đi qua biên giới giữa hai tài khoản. Một pipeline assume role trong production: tài khoản của nó cho phép câu hỏi, production cho phép câu trả lời. Rồi một bucket policy thử một mình mở cửa cho tài khoản khác, và thất bại. Cuối cùng, một nhà cung cấp đáng tin bị lừa dùng role của ta cho người lạ, cho tới khi trust policy đòi external ID.',
      ),
      scenarios: [
        { id: 'both-sides', label: L('Both accounts allow', 'Cả hai tài khoản cho phép'), description: L('AssumeRole into production, then a write as a principal of production.', 'AssumeRole sang production, rồi ghi với tư cách principal của production.'), build: bothSidesScenario },
        { id: 'one-side', label: L('Only the bucket policy allows', 'Chỉ bucket policy cho phép'), description: L('Enough within one account, not enough from another one.', 'Đủ trong cùng một tài khoản, không đủ khi đến từ tài khoản khác.'), build: oneSideScenario },
        { id: 'confused-deputy', label: L('The confused deputy', 'Confused deputy'), description: L('A stranger borrows a vendor\'s access, and the external ID that stops it.', 'Một người lạ mượn quyền của nhà cung cấp, và external ID chặn chuyện đó.'), build: confusedDeputyScenario },
      ],
    },
    'cloud.iam-gatehouse.organization-guardrails': { kind: 'lab', lab: guardrailsLab },
    'cloud.iam-gatehouse.stranger-role': { kind: 'challenge', challenge: strangerRoleChallenge },
  },
};
