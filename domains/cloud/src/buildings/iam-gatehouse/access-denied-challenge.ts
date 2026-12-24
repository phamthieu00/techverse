import { L, same, type LocalizedText } from '@techverse/i18n';
import type { ChallengeDefinition } from '@techverse/lab-engine';
import { say } from '../../text';
import { ACCOUNT, call, evaluate, finish, iamStage, policyJson, REGION, type AuthRequest, type Caller, type Evaluation, type Policy } from './policy';

/**
 * Challenge: billing-export gets AccessDenied reading its own exports. The
 * security team meant to keep the payroll/ prefix for finance only, but their
 * bucket-policy Deny covers the whole bucket. No Allow anywhere can beat it.
 */

type FixId = 'attach-admin' | 'bucket-allow' | 'retag-finance' | 'remove-deny' | 'scope-deny';

const ROLE_ARN = `arn:aws:iam::${ACCOUNT}:role/billing-export`;
const EXPORT_OBJECT = 'arn:aws:s3:::techverse-reports/exports/2026-12-22.parquet';
const PAYROLL_OBJECT = 'arn:aws:s3:::techverse-reports/payroll/2026-12.csv';
const CONTEXT = { 'aws:SecureTransport': 'true' };

interface Scenario {
  caller: Caller;
  policies: Policy[];
}

function scenario(fix?: FixId): Scenario {
  const caller: Caller = {
    roleArn: ROLE_ARN,
    sessionArn: `arn:aws:sts::${ACCOUNT}:assumed-role/billing-export/billing-export-fn`,
    tags: { team: fix === 'retag-finance' ? 'finance' : 'billing' },
  };
  const identity: Policy = {
    id: 'billing-export-read',
    name: 'billing-export-read',
    kind: 'identity',
    statements: [{ sid: 'ReadReports', effect: 'Allow', actions: ['s3:GetObject', 's3:ListBucket'], resources: ['arn:aws:s3:::techverse-reports', 'arn:aws:s3:::techverse-reports/*'] }],
  };
  const admin: Policy = { id: 'AdministratorAccess', name: 'AdministratorAccess', kind: 'identity', statements: [{ effect: 'Allow', actions: ['*'], resources: ['*'] }] };
  const bucket: Policy = {
    id: 'techverse-reports',
    name: 'techverse-reports bucket policy',
    kind: 'resource',
    statements: [
      {
        sid: 'DenyInsecureTransport',
        effect: 'Deny',
        principal: '*',
        actions: ['s3:*'],
        resources: ['arn:aws:s3:::techverse-reports', 'arn:aws:s3:::techverse-reports/*'],
        conditions: [{ operator: 'Bool', key: 'aws:SecureTransport', values: ['false'] }],
      },
      ...(fix === 'remove-deny'
        ? []
        : [
            {
              sid: 'PayrollFinanceOnly',
              effect: 'Deny' as const,
              principal: '*',
              actions: ['s3:GetObject'],
              resources: [fix === 'scope-deny' ? 'arn:aws:s3:::techverse-reports/payroll/*' : 'arn:aws:s3:::techverse-reports/*'],
              conditions: [{ operator: 'StringNotEquals' as const, key: 'aws:PrincipalTag/team', values: ['finance'] }],
            },
          ]),
      ...(fix === 'bucket-allow'
        ? [{ sid: 'AllowBillingExport', effect: 'Allow' as const, principal: ROLE_ARN, actions: ['s3:GetObject'], resources: ['arn:aws:s3:::techverse-reports/exports/*'] }]
        : []),
    ],
  };
  return { caller, policies: [identity, ...(fix === 'attach-admin' ? [admin] : []), bucket] };
}

const EXPORT_REQUEST: AuthRequest = { action: 's3:GetObject', resource: EXPORT_OBJECT, context: CONTEXT };
const PAYROLL_REQUEST: AuthRequest = { action: 's3:GetObject', resource: PAYROLL_OBJECT, context: CONTEXT };

function run(fix?: FixId) {
  const { caller, policies } = scenario(fix);
  const stage = iamStage({
    id: fix ? `cloud-iam-access-denied-${fix}` : 'cloud-iam-access-denied',
    title: L('AccessDenied on our own exports', 'AccessDenied trên chính file export của mình'),
    caller: { node: 'lambda', label: L('billing-export function', 'Function billing-export'), caption: ROLE_ARN },
    services: [{ node: 's3', kind: 'storage', label: same('Amazon S3'), endpoint: `techverse-reports.s3.${REGION}.amazonaws.com` }],
  });
  stage.t.phase(L('The nightly job reads yesterday\'s export', 'Job hằng đêm đọc file export của hôm qua'));
  const exportRead = call(stage, policies, caller, 's3', EXPORT_REQUEST, 'export', L('The function reads exports/2026-12-22.parquet to build the invoices for billing.', 'Function đọc exports/2026-12-22.parquet để lập hoá đơn cho bộ phận billing.'));
  stage.t.phase(L('The guardrail: payroll stays with finance', 'Hàng rào: payroll chỉ dành cho finance'));
  const payrollRead = call(stage, policies, caller, 's3', PAYROLL_REQUEST, 'payroll', L('The same role tries a payroll file. It must keep failing: payroll data is for the finance team only.', 'Cùng role đó thử đọc một file payroll. Việc này phải tiếp tục thất bại: dữ liệu payroll chỉ dành cho nhóm finance.'));
  stage.t.phase(undefined);
  const exportOk = exportRead.evaluation.decision === 'allow';
  const payrollBlocked = payrollRead.evaluation.decision !== 'allow';
  const ok = exportOk && payrollBlocked;
  const verdict = (evaluation: Evaluation) => (evaluation.decision === 'allow' ? L('allowed', 'được phép') : L('denied', 'bị từ chối'));
  const trace = finish(
    stage,
    {
      ok,
      code: ok ? 'exports-readable' : exportOk ? 'payroll-exposed' : 'access-denied',
      summary: say('Export read: {exp}. Payroll read: {pay}.', 'Đọc export: {exp}. Đọc payroll: {pay}.', { exp: verdict(exportRead.evaluation), pay: verdict(payrollRead.evaluation) }),
    },
    { exportRead: exportRead.evaluation.decision, payrollRead: payrollRead.evaluation.decision },
  );
  return { trace, caller, policies, exportRead };
}

// --- Diagnostics: what the CLI would print for the broken account ----------------------

function lambdaLog(): string {
  const { exportRead } = run();
  const lines = ['2026-12-23T02:00:04.118Z  START RequestId: 4c1d7e9a-2b3f-4a60-9d8e-1f2a3b4c5d6e', '2026-12-23T02:00:04.392Z  INFO  reading s3://techverse-reports/exports/2026-12-22.parquet'];
  if (exportRead.message) lines.push(`2026-12-23T02:00:04.457Z  ERROR AccessDenied: ${exportRead.message}`);
  else lines.push('2026-12-23T02:00:04.981Z  INFO  read 18432 rows');
  lines.push('2026-12-23T02:00:05.002Z  END RequestId: 4c1d7e9a-2b3f-4a60-9d8e-1f2a3b4c5d6e');
  return lines.join('\n');
}

function attachedPolicies(): string {
  const identity = scenario().policies.filter((policy) => policy.kind === 'identity');
  return JSON.stringify({ AttachedPolicies: identity.map((policy) => ({ PolicyName: policy.name, PolicyArn: `arn:aws:iam::${ACCOUNT}:policy/${policy.name}` })) }, null, 2);
}

function identityPolicy(): string {
  const policy = scenario().policies.find((candidate) => candidate.kind === 'identity');
  return policy ? policyJson(policy) : '';
}

function bucketPolicy(): string {
  const policy = scenario().policies.find((candidate) => candidate.kind === 'resource');
  return policy ? policyJson(policy) : '';
}

function roleTags(): string {
  return JSON.stringify({ Tags: Object.entries(scenario().caller.tags).map(([Key, Value]) => ({ Key, Value })) }, null, 2);
}

function simulate(): string {
  const { caller, policies } = scenario();
  const identityOnly = policies.filter((policy) => policy.kind === 'identity');
  const rows = [
    ['identity policies only', evaluate(identityOnly, caller, EXPORT_REQUEST)],
    ['with --resource-policy', evaluate(policies, caller, EXPORT_REQUEST)],
  ] as const;
  return rows
    .map(([label, evaluation]) => {
      const decision = evaluation.decision === 'allow' ? 'allowed' : evaluation.decision === 'explicit-deny' ? 'explicitDeny' : 'implicitDeny';
      const matched = evaluation.results.filter((result) => result.applies).map((result) => `      ${result.policy.kind === 'resource' ? 'ResourcePolicy' : result.policy.name} · ${result.statement.sid ?? `#${result.index + 1}`} (${result.statement.effect})`);
      return [`# ${label}`, `EvalActionName:   ${EXPORT_REQUEST.action}`, `EvalResourceName: ${EXPORT_REQUEST.resource}`, `EvalDecision:     ${decision}`, '    MatchedStatements:', ...(matched.length ? matched : ['      (none)'])].join('\n');
    })
    .join('\n\n');
}

const FEEDBACK: Record<FixId, LocalizedText> = {
  'attach-admin': L(
    'Still AccessDenied, now with a role that can do anything else in the account. No Allow, not even `*` on `*`, can override an explicit Deny. Detach AdministratorAccess again.',
    'Vẫn AccessDenied, giờ lại kèm một role làm được mọi thứ khác trong tài khoản. Không Allow nào, kể cả `*` trên `*`, có thể vượt qua một explicit Deny. Hãy gỡ AdministratorAccess ra.',
  ),
  'bucket-allow': L(
    'The new statement does allow billing-export, but evaluation looks for a Deny first, and PayrollFinanceOnly still applies to exports/. Adding allows cannot fix a deny.',
    'Statement mới đúng là cho phép billing-export, nhưng quá trình đánh giá tìm Deny trước tiên, và PayrollFinanceOnly vẫn áp dụng cho exports/. Thêm allow không thể sửa được một deny.',
  ),
  'retag-finance': L(
    'The export reads now, but so does payroll: the condition no longer matches, so the guardrail is gone for this role. Tags that grant access are permissions too; billing-export is not part of finance.',
    'File export đọc được rồi, nhưng payroll cũng vậy: điều kiện không còn khớp, nên hàng rào biến mất với role này. Tag dùng để cấp quyền cũng chính là quyền hạn; billing-export đâu thuộc nhóm finance.',
  ),
  'remove-deny': L(
    'The export reads, and so does payroll, for billing-export and every other role whose identity policy covers the bucket. The guardrail was right to exist; it just covered too much.',
    'File export đọc được, và payroll cũng thế, với billing-export lẫn mọi role khác có identity policy bao trùm bucket này. Hàng rào này tồn tại là đúng; chỉ là nó phủ quá rộng.',
  ),
  'scope-deny': L(
    'The Deny now covers only payroll/*. The export request matches no Deny, the identity policy allows it, and the payroll read is still explicitly denied for anyone outside finance.',
    'Deny giờ chỉ phủ payroll/*. Yêu cầu đọc export không khớp Deny nào, identity policy cho phép nó, còn việc đọc payroll vẫn bị explicit deny với bất kỳ ai ngoài finance.',
  ),
};

export const accessDeniedChallenge: ChallengeDefinition = {
  brief: L(
    'Every night the billing-export Lambda function reads the previous day\'s export from the techverse-reports bucket. Since yesterday it fails with AccessDenied. Nobody touched the function or its role; the only change was a security review that "locked down payroll data" in the same bucket.',
    'Mỗi đêm, Lambda function billing-export đọc file export của ngày hôm trước từ bucket techverse-reports. Từ hôm qua nó thất bại với AccessDenied. Không ai đụng tới function hay role của nó; thay đổi duy nhất là một đợt rà soát bảo mật đã "khoá chặt dữ liệu payroll" trong cùng bucket đó.',
  ),
  objective: L(
    'billing-export reads exports/ again, while payroll/ stays readable only by the finance team.',
    'billing-export đọc lại được exports/, trong khi payroll/ vẫn chỉ nhóm finance mới đọc được.',
  ),
  symptom: () => run().trace,
  diagnostics: [
    { id: 'logs', label: L('Read the function\'s log', 'Đọc log của function'), command: 'aws logs tail /aws/lambda/billing-export --since 1d', run: lambdaLog },
    { id: 'attached', label: L('List the role\'s policies', 'Liệt kê policy của role'), command: 'aws iam list-attached-role-policies --role-name billing-export', run: attachedPolicies },
    { id: 'identity-policy', label: L('Show the identity policy', 'Xem identity policy'), command: `aws iam get-policy-version --policy-arn arn:aws:iam::${ACCOUNT}:policy/billing-export-read --version-id v1`, run: identityPolicy },
    { id: 'tags', label: L('Show the role\'s tags', 'Xem tag của role'), command: 'aws iam list-role-tags --role-name billing-export', run: roleTags },
    { id: 'bucket-policy', label: L('Show the bucket policy', 'Xem bucket policy'), command: 'aws s3api get-bucket-policy --bucket techverse-reports --query Policy --output text | jq .', run: bucketPolicy },
    {
      id: 'simulate',
      label: L('Simulate the request with the policy simulator', 'Mô phỏng yêu cầu bằng policy simulator'),
      command: `aws iam simulate-principal-policy --policy-source-arn ${ROLE_ARN} --action-names s3:GetObject --resource-arns ${EXPORT_OBJECT} [--resource-policy file://bucket-policy.json]`,
      run: simulate,
    },
  ],
  fixes: [
    { id: 'attach-admin', label: L('Attach AdministratorAccess to the billing-export role', 'Gắn AdministratorAccess cho role billing-export') },
    { id: 'bucket-allow', label: L('Add a bucket policy statement that allows billing-export s3:GetObject on exports/*', 'Thêm vào bucket policy một statement cho phép billing-export s3:GetObject trên exports/*') },
    { id: 'retag-finance', label: L('Change the role\'s tag team=billing to team=finance', 'Đổi tag của role từ team=billing thành team=finance') },
    { id: 'remove-deny', label: L('Delete the PayrollFinanceOnly statement from the bucket policy', 'Xoá statement PayrollFinanceOnly khỏi bucket policy') },
    { id: 'scope-deny', label: L('Change PayrollFinanceOnly\'s Resource to arn:aws:s3:::techverse-reports/payroll/*', 'Đổi Resource của PayrollFinanceOnly thành arn:aws:s3:::techverse-reports/payroll/*') },
  ],
  attempt(fixId) {
    const known = (Object.keys(FEEDBACK) as FixId[]).find((id) => id === fixId);
    const { trace } = run(known);
    return { solved: trace.outcome.ok, trace, feedback: known ? FEEDBACK[known] : L('Nothing changed.', 'Không có gì thay đổi.') };
  },
  hints: [
    L('Read the error to the end. AWS says not only that the request was denied, but what kind of policy denied it.', 'Hãy đọc lỗi tới tận cuối. AWS không chỉ nói yêu cầu bị từ chối, mà còn nói loại policy nào đã từ chối nó.'),
    L('An explicit deny cannot be outvoted by any allow. Go through the bucket policy\'s Deny statements one by one and check the action, the resource and the condition against this request.', 'Không allow nào có thể thắng một explicit deny. Hãy xét lần lượt từng statement Deny trong bucket policy, đối chiếu action, resource và điều kiện với yêu cầu này.'),
    L('PayrollFinanceOnly has the right intention and the right condition. Which objects does its Resource actually cover?', 'PayrollFinanceOnly có ý định đúng và điều kiện đúng. Resource của nó thực ra phủ những object nào?'),
  ],
  solution: L(
    'AWS evaluates every applicable policy together, and an explicit Deny anywhere ends the evaluation. The security review added a Deny for s3:GetObject to anyone not tagged team=finance, which was right, but scoped it to `arn:aws:s3:::techverse-reports/*`, the whole bucket, instead of `.../payroll/*`. billing-export is tagged team=billing, so the Deny applied to its exports too. That is why attaching AdministratorAccess or adding an Allow to the bucket policy changes nothing, and why retagging the role or deleting the statement "works" only by giving away payroll data. The error said as much: "with an explicit deny in a resource-based policy". Narrowing the Resource fixes the mistake and keeps the guardrail.',
    'AWS đánh giá mọi policy áp dụng cùng lúc, và một explicit Deny ở bất kỳ đâu sẽ kết thúc việc đánh giá. Đợt rà soát bảo mật đã thêm một Deny cho s3:GetObject với bất kỳ ai không mang tag team=finance, điều đó đúng, nhưng lại đặt phạm vi là `arn:aws:s3:::techverse-reports/*`, tức cả bucket, thay vì `.../payroll/*`. billing-export mang tag team=billing, nên Deny áp dụng cả lên file export của nó. Đó là lý do gắn AdministratorAccess hay thêm Allow vào bucket policy không thay đổi được gì, và vì sao đổi tag của role hay xoá statement chỉ "chạy được" bằng cách để lộ dữ liệu payroll. Thông báo lỗi đã nói rõ: "with an explicit deny in a resource-based policy". Thu hẹp Resource sửa đúng chỗ sai mà vẫn giữ nguyên hàng rào.',
  ),
};
