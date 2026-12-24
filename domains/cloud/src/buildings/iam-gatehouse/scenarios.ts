import { L, same, type LocalizedText } from '@techverse/i18n';
import type { Trace } from '@techverse/lab-engine';
import { ACCOUNT, assumeRole, call, finish, iamStage, REGION, type AuthRequest, type Caller, type Policy } from './policy';

/**
 * Visualization: one role session, three S3 requests, three different
 * verdicts. The identity policy allows everything in the reports bucket; the
 * bucket policy denies deletes without MFA; the payroll bucket is mentioned
 * by no policy at all.
 */

const CALLER: Caller = {
  roleArn: `arn:aws:iam::${ACCOUNT}:role/reports-analyst`,
  sessionArn: `arn:aws:sts::${ACCOUNT}:assumed-role/reports-analyst/linh.nguyen`,
  tags: { team: 'analytics' },
};

const POLICIES: Policy[] = [
  {
    id: 'reports-analyst',
    name: 'reports-analyst (identity)',
    kind: 'identity',
    statements: [{ sid: 'ReportsBucket', effect: 'Allow', actions: ['s3:*'], resources: ['arn:aws:s3:::techverse-reports', 'arn:aws:s3:::techverse-reports/*'] }],
  },
  {
    id: 'techverse-reports-policy',
    name: 'techverse-reports (bucket policy)',
    kind: 'resource',
    statements: [
      {
        sid: 'RequireMfaForDelete',
        effect: 'Deny',
        principal: '*',
        actions: ['s3:DeleteObject'],
        resources: ['arn:aws:s3:::techverse-reports/*'],
        conditions: [{ operator: 'Bool', key: 'aws:MultiFactorAuthPresent', values: ['false'] }],
      },
    ],
  },
];

const CONTEXT = { 'aws:SecureTransport': 'true', 'aws:MultiFactorAuthPresent': 'false' };

type Kind = 'identity-allow' | 'explicit-deny' | 'implicit-deny';

const REQUESTS: Record<Kind, AuthRequest> = {
  'identity-allow': { action: 's3:GetObject', resource: 'arn:aws:s3:::techverse-reports/exports/2026-12.csv', context: CONTEXT },
  'explicit-deny': { action: 's3:DeleteObject', resource: 'arn:aws:s3:::techverse-reports/exports/2026-12.csv', context: CONTEXT },
  'implicit-deny': { action: 's3:GetObject', resource: 'arn:aws:s3:::techverse-payroll/2026-12.csv', context: CONTEXT },
};

const DETAIL: Record<Kind, LocalizedText> = {
  'identity-allow': L('`aws s3 cp s3://techverse-reports/exports/2026-12.csv .` sends a signed GetObject request.', '`aws s3 cp s3://techverse-reports/exports/2026-12.csv .` gửi một yêu cầu GetObject đã ký.'),
  'explicit-deny': L('`aws s3 rm s3://techverse-reports/exports/2026-12.csv` sends a signed DeleteObject request. The session was started without MFA.', '`aws s3 rm s3://techverse-reports/exports/2026-12.csv` gửi một yêu cầu DeleteObject đã ký. Session này được tạo mà không dùng MFA.'),
  'implicit-deny': L('`aws s3 cp s3://techverse-payroll/2026-12.csv .` asks for an object in a bucket that no policy of this role mentions.', '`aws s3 cp s3://techverse-payroll/2026-12.csv .` xin một object trong bucket mà không policy nào của role này nhắc tới.'),
};

const SUMMARY: Record<Kind, LocalizedText> = {
  'identity-allow': L('Allowed: no Deny applied and the identity policy allows s3:* on the reports bucket.', 'Được phép: không có Deny nào áp dụng và identity policy cho phép s3:* trên bucket reports.'),
  'explicit-deny': L('Denied: the identity policy allows s3:*, yet the bucket policy\'s Deny matches a session without MFA, and an explicit deny always wins.', 'Bị từ chối: identity policy cho phép s3:*, nhưng Deny trong bucket policy khớp với một session không có MFA, và explicit deny luôn thắng.'),
  'implicit-deny': L('Denied by default: nothing denies the payroll bucket, but nothing allows it either. In IAM, silence means no.', 'Bị từ chối mặc định: không gì chặn bucket payroll, nhưng cũng không gì cho phép. Trong IAM, im lặng nghĩa là không.'),
};

export function policyScenario(kind: Kind): Trace {
  const stage = iamStage({
    id: `cloud-iam-evaluation-${kind}`,
    title: L('How AWS decides one request', 'AWS quyết định một yêu cầu như thế nào'),
    caller: { node: 'analyst', label: L('Analyst\'s AWS CLI', 'AWS CLI của chuyên viên phân tích'), caption: 'reports-analyst' },
    services: [{ node: 's3', kind: 'storage', label: same('Amazon S3'), endpoint: `s3.${REGION}.amazonaws.com` }],
    sts: true,
  });
  stage.t.phase(L('Get credentials', 'Lấy thông tin xác thực'));
  assumeRole(stage, CALLER, L('`aws sts assume-role` asks STS for temporary credentials for the reports-analyst role. The analyst never holds a long-lived key for it.', '`aws sts assume-role` xin STS thông tin xác thực tạm thời cho role reports-analyst. Chuyên viên phân tích không bao giờ giữ một key dài hạn cho role này.'));
  stage.t.phase(L('Make the call', 'Thực hiện lời gọi'));
  const result = call(stage, POLICIES, CALLER, 's3', REQUESTS[kind], kind, DETAIL[kind]);
  return finish(
    stage,
    { ok: result.evaluation.decision === 'allow', code: result.evaluation.decision, summary: SUMMARY[kind] },
    { decision: result.evaluation.decision, reason: result.evaluation.reason },
  );
}
