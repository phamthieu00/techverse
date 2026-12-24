import { L, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type ChallengeDefinition, type Trace } from '@techverse/lab-engine';
import {
  ACCOUNT,
  apiCall,
  evaluate,
  httpFor,
  iamTopology,
  policyArn,
  policyDocument,
  roleArn,
  statusFor,
  workloadIdentity,
  type ApiCall,
  type Policy,
  type Principal,
} from './iam';

/**
 * Challenge: the nightly export job has written its CSV to reports-prod for a
 * year with a broad legacy policy. Yesterday the security team attached a
 * permissions boundary to every data-job role. Reads still work; the write
 * now fails with AccessDenied, because the boundary never allowed it.
 */

const ROLE = 'report-exporter';
const SESSION = 'nightly-export-28911';

const LEGACY: Policy = {
  name: 'exporter-legacy',
  statements: [{ sid: 'LegacyFullAccess', effect: 'Allow', action: ['s3:*'], resource: ['arn:aws:s3:::reports-prod', 'arn:aws:s3:::reports-prod/*'] }],
};

const BOUNDARY: Policy = {
  name: 'data-jobs-boundary',
  statements: [
    { sid: 'ReadRaw', effect: 'Allow', action: ['s3:GetObject'], resource: ['arn:aws:s3:::reports-prod/raw/*'] },
    { sid: 'ListBucket', effect: 'Allow', action: ['s3:ListBucket'], resource: ['arn:aws:s3:::reports-prod'] },
  ],
};

const ADMIN: Policy = { name: 'AdministratorAccess', statements: [{ sid: 'Admin', effect: 'Allow', action: ['*'], resource: ['*'] }] };

export type ExportFix = 'restart-job' | 'attach-admin' | 'remove-boundary' | 'boundary-s3-all' | 'boundary-put-exports';

function principalFor(fix?: string): Principal {
  const base: Principal = { role: ROLE, policies: [LEGACY], boundary: BOUNDARY };
  switch (fix) {
    case 'attach-admin':
      return { ...base, policies: [LEGACY, ADMIN] };
    case 'remove-boundary':
      return { role: ROLE, policies: [LEGACY] };
    case 'boundary-s3-all':
      return { ...base, boundary: { ...BOUNDARY, statements: [...BOUNDARY.statements, { sid: 'AllReports', effect: 'Allow', action: ['s3:*'], resource: ['arn:aws:s3:::reports-prod/*'] }] } };
    case 'boundary-put-exports':
      return { ...base, boundary: { ...BOUNDARY, statements: [...BOUNDARY.statements, { sid: 'WriteExports', effect: 'Allow', action: ['s3:PutObject'], resource: ['arn:aws:s3:::reports-prod/exports/*'] }] } };
    default:
      return base;
  }
}

interface Probe extends ApiCall {
  want: 'allow' | 'deny';
  label: LocalizedText;
}

const PROBES: Probe[] = [
  {
    id: 'read-raw',
    action: 's3:GetObject',
    resource: 'arn:aws:s3:::reports-prod/raw/2026-12-22.parquet',
    want: 'allow',
    label: L('Read yesterday\'s raw data', 'Đọc dữ liệu thô của hôm qua'),
    detail: L('The job reads yesterday\'s raw events.', 'Job đọc các sự kiện thô của hôm qua.'),
  },
  {
    id: 'write-export',
    action: 's3:PutObject',
    resource: 'arn:aws:s3:::reports-prod/exports/2026-12-22.csv',
    want: 'allow',
    label: L('Write the export', 'Ghi tệp xuất'),
    detail: L('The job uploads the finished CSV.', 'Job tải tệp CSV đã hoàn tất lên.'),
  },
  {
    id: 'delete-export',
    action: 's3:DeleteObject',
    resource: 'arn:aws:s3:::reports-prod/exports/2026-12-21.csv',
    want: 'deny',
    label: L('Guardrail: deleting an old export', 'Hàng rào: xoá một tệp xuất cũ'),
    detail: L('The security team\'s check: data jobs must never delete exports, which auditors rely on.', 'Bài kiểm tra của nhóm bảo mật: job dữ liệu không bao giờ được xoá tệp xuất, thứ mà kiểm toán viên dựa vào.'),
  },
];

function exportRun(fix?: string): Trace {
  const principal = principalFor(fix);
  const topology = iamTopology(
    { label: L('nightly-export job', 'Job nightly-export'), caption: 'data/report-exporter' },
    { label: L('S3 bucket', 'Bucket S3'), caption: 'reports-prod' },
  );
  const t = traceBuilder({ id: fix ? `security-export-${fix}` : 'security-export-denied', title: L('Nightly export', 'Job xuất báo cáo hằng đêm'), ...topology });
  workloadIdentity(t, principal, 'data', ROLE, SESSION);
  const facts: Record<string, string | number | boolean> = { boundary: principal.boundary ? principal.boundary.name : 'none' };
  PROBES.forEach((probe, index) => {
    t.phase(probe.label);
    const { evaluation, status } = apiCall(t, principal, probe, SESSION, index === 0);
    facts[probe.id] = evaluation.decision === 'allow' ? 'allow' : 'deny';
    facts[`${probe.id}-status`] = status;
  });
  const wrong = PROBES.filter((probe) => facts[probe.id] !== probe.want);
  const ok = wrong.length === 0;
  return t.build(
    {
      ok,
      code: ok ? 'export-written' : 'not-fixed',
      summary: {
        en: PROBES.map((probe) => `${probe.label.en}: ${facts[`${probe.id}-status`]}${facts[probe.id] === probe.want ? '' : ' ✗'}`).join(' · '),
        vi: PROBES.map((probe) => `${probe.label.vi}: ${facts[`${probe.id}-status`]}${facts[probe.id] === probe.want ? '' : ' ✗'}`).join(' · '),
      },
    },
    facts,
  );
}

// --- Diagnostics, computed from the broken role ---------------------------------------

function jobLogs(): string {
  const principal = principalFor();
  const lines = PROBES.filter((probe) => probe.want === 'allow').map((probe, index) => {
    const http = httpFor(probe.action, probe.resource);
    const status = statusFor(probe.action, probe.resource, evaluate(principal, probe.action, probe.resource).decision);
    const time = `2026-12-23T02:00:${String(4 + index * 37).padStart(2, '0')}Z`;
    return status === 403
      ? `${time} ERROR ${http.method} s3://reports-prod${http.path} failed: AccessDenied: Access Denied (status 403)`
      : `${time} INFO  ${http.method} s3://reports-prod${http.path} -> ${status}`;
  });
  return ['$ kubectl logs -n data job/nightly-export', '2026-12-23T02:00:01Z INFO  credentials: web identity, role report-exporter', ...lines].join('\n');
}

function callerIdentity(): string {
  return ['$ aws sts get-caller-identity', JSON.stringify({ UserId: `AROAQ3EXAMPLEB2N7XZ4:${SESSION}`, Account: ACCOUNT, Arn: `arn:aws:sts::${ACCOUNT}:assumed-role/${ROLE}/${SESSION}` }, null, 2)].join('\n');
}

function getRole(): string {
  const principal = principalFor();
  const role: Record<string, unknown> = { RoleName: ROLE, Arn: roleArn(ROLE), CreateDate: '2025-11-04T09:12:44Z' };
  if (principal.boundary) role.PermissionsBoundary = { PermissionsBoundaryType: 'Policy', PermissionsBoundaryArn: policyArn(principal.boundary.name) };
  return [`$ aws iam get-role --role-name ${ROLE}`, JSON.stringify({ Role: role }, null, 2)].join('\n');
}

function attachedPolicies(): string {
  const principal = principalFor();
  return [
    `$ aws iam list-attached-role-policies --role-name ${ROLE}`,
    JSON.stringify({ AttachedPolicies: principal.policies.map((policy) => ({ PolicyName: policy.name, PolicyArn: policyArn(policy.name) })) }, null, 2),
  ].join('\n');
}

function showPolicy(policy: Policy, version: string): string {
  return [`$ aws iam get-policy-version --policy-arn ${policyArn(policy.name)} --version-id ${version} --query PolicyVersion.Document`, policyDocument(policy)].join('\n');
}

function simulate(): string {
  const principal = principalFor();
  const probe = PROBES[1] as Probe;
  const evaluation = evaluate(principal, probe.action, probe.resource);
  const decision = { allow: 'allowed', 'explicit-deny': 'explicitDeny', 'implicit-deny': 'implicitDeny' }[evaluation.decision];
  const result: Record<string, unknown> = {
    EvalActionName: probe.action,
    EvalResourceName: probe.resource,
    EvalDecision: decision,
    MatchedStatements: evaluation.matches
      .filter((match) => match.matches && match.layer === 'identity')
      .map((match) => ({ SourcePolicyId: match.policy, SourcePolicyType: 'IAM Policy', StartPosition: { Line: 1, Column: 1 } })),
    MissingContextValues: [],
  };
  if (evaluation.boundaryAllows !== null) result.PermissionsBoundaryDecisionDetail = { AllowedByPermissionsBoundary: evaluation.boundaryAllows };
  return [
    `$ aws iam simulate-principal-policy --policy-source-arn ${roleArn(ROLE)} --action-names ${probe.action} --resource-arns ${probe.resource}`,
    JSON.stringify({ EvaluationResults: [result] }, null, 2),
  ].join('\n');
}

const FEEDBACK: Record<ExportFix, LocalizedText> = {
  'restart-job': L('The job gets fresh credentials for the same role, and the same policies apply to them. The credentials were never the problem: S3 accepted the signature and then refused the action.', 'Job nhận thông tin xác thực mới cho đúng role cũ, và cùng những policy ấy áp lên chúng. Thông tin xác thực chưa bao giờ là vấn đề: S3 đã chấp nhận chữ ký rồi mới từ chối hành động.'),
  'attach-admin': L('Still AccessDenied. A permissions boundary caps the role no matter what its identity policies grant, even AdministratorAccess: effective permissions are the intersection of the two.', 'Vẫn AccessDenied. Permissions boundary giới hạn role bất kể identity policy của nó cấp gì, kể cả AdministratorAccess: quyền thực tế là phần giao của hai bên.'),
  'remove-boundary': L('The export is written, but the guardrail is gone: with only the legacy s3:* policy left, the job can now delete the exports that auditors rely on.', 'Tệp xuất đã được ghi, nhưng hàng rào cũng mất: chỉ còn policy s3:* cũ, nên giờ job xoá được các tệp xuất mà kiểm toán viên dựa vào.'),
  'boundary-s3-all': L('The export is written, but the boundary now allows s3:* on the whole bucket, so it caps nothing and the delete goes through as well. A boundary that is as broad as the policy is not a boundary.', 'Tệp xuất đã được ghi, nhưng boundary giờ cho phép s3:* trên cả bucket, nên nó chẳng giới hạn gì và lệnh xoá cũng lọt qua. Một boundary rộng ngang policy thì không còn là boundary.'),
  'boundary-put-exports': L('The boundary now allows exactly one more thing, s3:PutObject under exports/. The legacy policy already allowed it, so the write succeeds, while the delete is still outside the boundary.', 'Boundary giờ cho phép thêm đúng một việc, s3:PutObject dưới exports/. Policy cũ vốn đã cho phép việc này, nên lệnh ghi thành công, còn lệnh xoá vẫn nằm ngoài boundary.'),
};

export const exportAccessDenied: ChallengeDefinition = {
  brief: L(
    'The nightly export job has written reports-prod/exports/<date>.csv every night for a year. Last night it failed with AccessDenied. Yesterday afternoon the security team rolled out a permissions boundary, data-jobs-boundary, to every data-job role. The job\'s own policy has not changed, and the read step before the write still works.',
    'Job xuất báo cáo hằng đêm đã ghi reports-prod/exports/<ngày>.csv mỗi đêm suốt một năm. Đêm qua nó thất bại với AccessDenied. Chiều hôm qua nhóm bảo mật đã áp một permissions boundary, data-jobs-boundary, cho mọi role của job dữ liệu. Policy riêng của job không hề thay đổi, và bước đọc ngay trước bước ghi vẫn chạy tốt.',
  ),
  objective: L('The export is written again, and the job still cannot delete exports.', 'Tệp xuất được ghi trở lại, và job vẫn không xoá được tệp xuất.'),
  symptom: () => exportRun(),
  diagnostics: [
    { id: 'logs', label: L('Job logs', 'Log của job'), command: 'kubectl logs -n data job/nightly-export', run: jobLogs },
    { id: 'whoami', label: L('Which identity the job runs as', 'Job chạy dưới danh tính nào'), command: 'aws sts get-caller-identity', run: callerIdentity },
    { id: 'get-role', label: L('The role', 'Role'), command: `aws iam get-role --role-name ${ROLE}`, run: getRole },
    { id: 'attached', label: L('Policies attached to the role', 'Các policy gắn với role'), command: `aws iam list-attached-role-policies --role-name ${ROLE}`, run: attachedPolicies },
    { id: 'legacy', label: L('The role\'s policy document', 'Nội dung policy của role'), command: `aws iam get-policy-version --policy-arn ${policyArn(LEGACY.name)} --version-id v1`, run: () => showPolicy(LEGACY, 'v1') },
    { id: 'boundary', label: L('The boundary\'s policy document', 'Nội dung policy của boundary'), command: `aws iam get-policy-version --policy-arn ${policyArn(BOUNDARY.name)} --version-id v3`, run: () => showPolicy(BOUNDARY, 'v3') },
    { id: 'simulate', label: L('Simulate the failing write', 'Mô phỏng lệnh ghi bị lỗi'), command: `aws iam simulate-principal-policy --policy-source-arn ${roleArn(ROLE)} --action-names s3:PutObject …`, run: simulate },
  ],
  fixes: [
    { id: 'restart-job', label: L('Restart the job so it fetches fresh credentials', 'Khởi động lại job để nó lấy thông tin xác thực mới') },
    { id: 'attach-admin', label: L('Attach AdministratorAccess to report-exporter', 'Gắn AdministratorAccess vào report-exporter') },
    { id: 'remove-boundary', label: L('Remove the permissions boundary from report-exporter', 'Gỡ permissions boundary khỏi report-exporter') },
    { id: 'boundary-s3-all', label: L('Add Allow s3:* on reports-prod/* to the boundary', 'Thêm Allow s3:* trên reports-prod/* vào boundary') },
    { id: 'boundary-put-exports', label: L('Add Allow s3:PutObject on reports-prod/exports/* to the boundary', 'Thêm Allow s3:PutObject trên reports-prod/exports/* vào boundary') },
  ],
  attempt(fixId) {
    const trace = exportRun(fixId);
    return { solved: trace.outcome.ok, trace, feedback: FEEDBACK[fixId as ExportFix] ?? L('Nothing changed.', 'Không có gì thay đổi.') };
  },
  hints: [
    L('AccessDenied comes after the signature was checked, so this is authorization, not credentials. What changed yesterday?', 'AccessDenied xuất hiện sau khi chữ ký đã được kiểm tra, nên đây là chuyện phân quyền chứ không phải thông tin xác thực. Hôm qua đã thay đổi gì?'),
    L('Run the policy simulator on the failing write. Does the identity policy allow it? What does the boundary say?', 'Chạy bộ mô phỏng policy cho lệnh ghi bị lỗi. Identity policy có cho phép nó không? Boundary nói gì?'),
    L('A request must be allowed by the identity policy and by the boundary. Make the boundary allow the write and only the write.', 'Một yêu cầu phải được cả identity policy lẫn boundary cho phép. Hãy để boundary cho phép lệnh ghi, và chỉ lệnh ghi mà thôi.'),
  ],
  solution: L(
    'A permissions boundary does not grant anything; it sets the maximum a role can ever have. Effective permissions are the **intersection** of the identity policies and the boundary, and data-jobs-boundary allowed only reading raw/ and listing the bucket. The legacy policy\'s s3:* still allowed the write, but the boundary did not, so the result was an implicit deny. S3 says only "Access Denied"; `simulate-principal-policy` shows `AllowedByPermissionsBoundary: false`. Attaching AdministratorAccess cannot get past a boundary, and removing or widening the boundary to s3:* lets the delete through as well. The fix is to allow exactly `s3:PutObject` on `reports-prod/exports/*` in the boundary. Later, replace the legacy s3:* policy with the same narrow statements, so the role no longer depends on the boundary alone.',
    'Permissions boundary không cấp quyền nào cả; nó đặt ra mức tối đa mà một role có thể có. Quyền thực tế là **phần giao** giữa các identity policy và boundary, mà data-jobs-boundary chỉ cho phép đọc raw/ và liệt kê bucket. s3:* của policy cũ vẫn cho phép lệnh ghi, nhưng boundary thì không, nên kết quả là implicit deny. S3 chỉ báo "Access Denied"; `simulate-principal-policy` thì cho thấy `AllowedByPermissionsBoundary: false`. Gắn AdministratorAccess không thể vượt qua boundary, còn gỡ boundary hay nới nó thành s3:* thì để lọt cả lệnh xoá. Cách sửa là cho phép đúng `s3:PutObject` trên `reports-prod/exports/*` trong boundary. Về sau, hãy thay policy s3:* cũ bằng chính những statement hẹp đó, để role không còn chỉ trông cậy vào boundary.',
  ),
};
