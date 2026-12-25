import { L, type LocalizedText } from '@techverse/i18n';
import type { ChallengeDefinition, Trace } from '@techverse/lab-engine';
import { organization, PROD_ID, TOOLING_ID } from './accounts';
import { accountPrincipal, assumeRequest, authorize, finishOrg, orgCall, orgStage, refusal, role, type OrgLevel, type Party, type Target } from './organization';
import { policyJson, type Policy } from './policy';

/**
 * Challenge: the pipeline cannot assume orders-deployer any more. Its role
 * was deleted and created again with the same name, so it has a new unique
 * ID, while the trust policy in production still holds the ID of the old one.
 */

type FixId = 'widen-identity' | 'detach-scp' | 'recreate-role' | 'trust-account' | 'rename-trust';

const DEPLOYER_ARN = `arn:aws:iam::${PROD_ID}:role/orders-deployer`;
const CI_ARN = `arn:aws:iam::${TOOLING_ID}:role/ci-deploy`;
const OLD_ID = 'AROA4XEXAMPLEK7QZT2LM';
const NEW_ID = 'AROA4XEXAMPLEW9HNC5RD';
const NEWEST_ID = 'AROA4XEXAMPLEB3VYJ8SF';

const REGION_GUARD: Policy = {
  id: 'p-r4k8w2m1',
  name: 'workloads-region-guard',
  kind: 'scp',
  statements: [{ sid: 'HomeRegionOnly', effect: 'Deny', actions: ['*'], notActions: ['iam:*', 'sts:*', 'organizations:*', 'route53:*', 'cloudfront:*', 'support:*'], resources: ['*'], conditions: [{ operator: 'StringNotEquals', key: 'aws:RequestedRegion', values: ['eu-west-1'] }] }],
};

interface Setup {
  ci: Party;
  sandbox: Party;
  target: Target;
  path: OrgLevel[];
}

function setup(fix?: FixId): Setup {
  const org = organization({ workloads: fix === 'detach-scp' ? [] : [REGION_GUARD] });
  const roleId = fix === 'recreate-role' ? NEWEST_ID : NEW_ID;
  const assume: Policy = {
    id: 'ci-deploy-policy',
    name: 'ci-deploy-policy',
    kind: 'identity',
    statements: [
      { sid: 'AssumeDeployer', effect: 'Allow', actions: ['sts:AssumeRole'], resources: [DEPLOYER_ARN] },
      { sid: 'Artifacts', effect: 'Allow', actions: ['s3:GetObject', 's3:PutObject'], resources: ['arn:aws:s3:::orders-artifacts/*'] },
    ],
  };
  const wide: Policy = { id: 'assume-everything', name: 'assume-everything', kind: 'identity', statements: [{ sid: 'AssumeAll', effect: 'Allow', actions: ['sts:*'], resources: ['*'] }] };
  // IAM turns a role ARN into the role's unique ID when a trust policy is saved.
  const trusted = fix === 'trust-account' ? accountPrincipal(TOOLING_ID) : fix === 'rename-trust' ? roleId : OLD_ID;
  return {
    ci: role(org.tooling, 'ci-deploy', 'run-8127', roleId, fix === 'widen-identity' ? [assume, wide] : [assume]),
    sandbox: role(org.tooling, 'sandbox', 'intern', 'AROA4XEXAMPLES6PKD1QA', [wide]),
    target: { arn: DEPLOYER_ARN, account: org.prod, policy: { id: 'trust', name: 'orders-deployer trust', kind: 'trust', statements: [{ sid: 'PipelineOnly', effect: 'Allow', principal: trusted, actions: ['sts:AssumeRole'], resources: ['*'] }] } },
    path: org.prod.levels,
  };
}

function run(fix?: FixId): Trace {
  const s = setup(fix);
  const { tooling, prod } = organization();
  const stage = orgStage({
    id: fix ? `cloud-iam-stranger-role-${fix}` : 'cloud-iam-stranger-role',
    title: L('The pipeline is a stranger', 'Pipeline thành người lạ'),
    actors: [
      { node: 'ci', kind: 'process', label: L('CI pipeline', 'Pipeline CI'), caption: 'role ci-deploy' },
      { node: 'sandbox', kind: 'user', label: L('Sandbox role', 'Role sandbox'), caption: 'role sandbox' },
    ],
    near: tooling,
    far: prod,
  });
  stage.t.phase(L('The deployment', 'Lần triển khai'));
  const deploy = orgCall(stage, {
    actor: 'ci',
    party: s.ci,
    target: s.target,
    request: assumeRequest(DEPLOYER_ARN),
    id: 'ci',
    detail: L('The deploy job assumes `orders-deployer` in the production account, as it did every day until Friday.', 'Job deploy assume `orders-deployer` trong tài khoản production, như nó vẫn làm mỗi ngày cho tới thứ Sáu.'),
    success: L('The pipeline has production credentials and the release goes out.', 'Pipeline có credential của production và bản phát hành được triển khai.'),
  });
  stage.t.phase(L('Who else gets in', 'Còn ai vào được nữa'));
  const intruder = orgCall(stage, {
    actor: 'sandbox',
    party: s.sandbox,
    target: s.target,
    request: assumeRequest(DEPLOYER_ARN),
    id: 'sandbox',
    detail: L('The tooling account also has a `sandbox` role for experiments, with a generous policy of its own. It must never reach production.', 'Tài khoản tooling còn có role `sandbox` để thử nghiệm, với một policy khá rộng tay. Nó không bao giờ được chạm tới production.'),
    success: L('An experiment now has the pipeline\'s access to production.', 'Một thứ để thử nghiệm giờ có quyền của pipeline trên production.'),
    shouldFail: true,
  });
  stage.t.phase(undefined);
  const ok = deploy.allowed && !intruder.allowed;
  return finishOrg(
    stage,
    {
      ok,
      code: ok ? 'deployed' : deploy.allowed ? 'too-open' : 'refused',
      summary: ok
        ? L('The pipeline deploys again, and it is the only one that can.', 'Pipeline triển khai được trở lại, và chỉ mình nó làm được.')
        : deploy.allowed
          ? L('The pipeline deploys, but so could every role in the tooling account that may call sts:AssumeRole.', 'Pipeline triển khai được, nhưng mọi role trong tài khoản tooling được gọi sts:AssumeRole cũng vậy.')
          : L('The pipeline cannot assume orders-deployer. No release goes out.', 'Pipeline không assume được orders-deployer. Không bản phát hành nào ra được.'),
    },
    { pipeline: deploy.allowed, sandbox: intruder.allowed, failedAt: deploy.failed?.id ?? 'none' },
  );
}

// --- Diagnostics ----------------------------------------------------------------------------

function jobLog(): string {
  const s = setup();
  const request = assumeRequest(DEPLOYER_ARN);
  const verdict = authorize(s.ci, s.target, request);
  return ['$ aws sts assume-role --role-arn ' + DEPLOYER_ARN + ' --role-session-name run-8127', verdict.allowed ? '(credentials)' : `An error occurred (AccessDenied) when calling the AssumeRole operation: ${refusal(s.ci, request, verdict)}`].join('\n');
}

function whoAmI(): string {
  const { ci } = setup();
  return JSON.stringify({ UserId: `${ci.roleId ?? ''}:run-8127`, Account: TOOLING_ID, Arn: ci.sessionArn }, null, 4);
}

function identityPolicy(): string {
  return setup().ci.identity.map(policyJson).join('\n');
}

function trustPolicy(): string {
  const policy = setup().target.policy;
  return policy ? policyJson(policy) : '';
}

/** Every SCP between the root and the production account. */
function scps(): string {
  return setup()
    .path.map((level) => [`# ${level.name}`, ...level.scps.map((policy) => `${policy.id.padEnd(18)}${policy.name}`)].join('\n'))
    .join('\n');
}

function history(): string {
  const { ci } = setup();
  // lookup-events prints the newest event first.
  const rows = [
    ['2026-12-18T16:43:54Z', 'PutRolePolicy', '-'],
    ['2026-12-18T16:43:52Z', 'CreateRole', ci.roleId ?? ''],
    ['2026-12-18T16:41:07Z', 'DeleteRole', '-'],
  ];
  return rows.map(([time = '', name = '', id = '']) => `${time}    ${name.padEnd(16)}${id}`).join('\n');
}

const FEEDBACK: Record<FixId, LocalizedText> = {
  'widen-identity': L(
    'Still refused. The caller\'s side already allowed `sts:AssumeRole` on this role; allowing more of the same changes nothing. The other account is the one that says no, and nothing you attach in tooling can answer for production. Remove the wide policy again.',
    'Vẫn bị từ chối. Phía bên gọi vốn đã cho phép `sts:AssumeRole` trên role này; cho phép thêm nữa không thay đổi gì. Bên nói không là tài khoản kia, và không thứ gì bạn gắn ở tooling trả lời thay được cho production. Hãy gỡ policy rộng đó ra.',
  ),
  'detach-scp': L(
    'Still refused, and production has lost its region guardrail. An SCP limits the principals **of the accounts below it**. The caller lives in tooling, so the SCP on the Workloads OU was never asked about this request.',
    'Vẫn bị từ chối, và production mất luôn hàng rào region. SCP giới hạn các principal **của những tài khoản nằm dưới nó**. Bên gọi ở trong tooling, nên SCP trên Workloads OU chưa từng được hỏi về yêu cầu này.',
  ),
  'recreate-role': L(
    `Still refused. The new role has the same name and yet another unique ID, \`${NEWEST_ID}\`. The trust policy still holds \`${OLD_ID}\`, which no role will ever have again.`,
    `Vẫn bị từ chối. Role mới có cùng tên và lại một unique ID khác, \`${NEWEST_ID}\`. Trust policy vẫn giữ \`${OLD_ID}\`, thứ mà không role nào còn có lại được nữa.`,
  ),
  'trust-account': L(
    'The release goes out, and so could anyone\'s: `:root` in a trust policy does not mean the root user, it means "whoever that account lets". The `sandbox` role may call `sts:AssumeRole` on everything, so it now walks into production too.',
    'Bản phát hành ra được, và của ai cũng vậy: `:root` trong trust policy không có nghĩa là root user, mà là "bất kỳ ai tài khoản đó cho phép". Role `sandbox` được gọi `sts:AssumeRole` trên mọi thứ, nên giờ nó cũng bước được vào production.',
  ),
  'rename-trust': L(
    'Saving the trust policy with the ARN made IAM look the role up and store its current unique ID. The pipeline matches again, and the sandbox role still does not.',
    'Lưu trust policy với ARN khiến IAM tra role đó và lưu unique ID hiện tại của nó. Pipeline lại khớp, còn role sandbox vẫn không.',
  ),
};

export const strangerRoleChallenge: ChallengeDefinition = {
  brief: L(
    `Deployments to production stopped on Monday. The pipeline runs in the tooling account (${TOOLING_ID}) as \`ci-deploy\` and assumes \`orders-deployer\` in the production account (${PROD_ID}). It worked on Friday morning. Since then nobody has touched the production account. In tooling, a state problem on Friday afternoon was solved by "just recreating" some resources, and the code of \`ci-deploy\` in Git is unchanged. Someone suspects the new region SCP on the Workloads OU.`,
    `Việc triển khai lên production ngừng từ thứ Hai. Pipeline chạy trong tài khoản tooling (${TOOLING_ID}) với role \`ci-deploy\` và assume \`orders-deployer\` trong tài khoản production (${PROD_ID}). Sáng thứ Sáu nó vẫn chạy. Từ đó tới giờ không ai đụng vào tài khoản production. Bên tooling, một trục trặc về state chiều thứ Sáu được xử lý bằng cách "cứ tạo lại" vài tài nguyên, và mã của \`ci-deploy\` trong Git không đổi. Có người nghi SCP region mới trên Workloads OU.`,
  ),
  objective: L('The pipeline can assume `orders-deployer` again, and no other role in the tooling account can.', 'Pipeline lại assume được `orders-deployer`, và không role nào khác trong tài khoản tooling làm được.'),
  symptom: () => run(),
  diagnostics: [
    { id: 'job', label: L('Read the failing step of the pipeline', 'Đọc bước bị lỗi của pipeline'), command: 'gh run view --job deploy --log-failed', run: jobLog },
    { id: 'whoami', label: L('Ask AWS who the pipeline is', 'Hỏi AWS pipeline là ai'), command: 'aws sts get-caller-identity', run: whoAmI },
    { id: 'identity', label: L('Read the policy of ci-deploy (tooling)', 'Đọc policy của ci-deploy (tooling)'), command: 'aws iam get-role-policy --role-name ci-deploy --policy-name ci-deploy-policy --query PolicyDocument', run: identityPolicy },
    { id: 'trust', label: L('Read the trust policy of orders-deployer (production)', 'Đọc trust policy của orders-deployer (production)'), command: "aws iam get-role --role-name orders-deployer --query 'Role.AssumeRolePolicyDocument'", run: trustPolicy },
    { id: 'scps', label: L('List the SCPs above the production account', 'Liệt kê các SCP phía trên tài khoản production'), command: 'for target in "$ROOT" "$WORKLOADS_OU" "$PROD"; do echo "# $target"; aws organizations list-policies-for-target --target-id "$target" --filter SERVICE_CONTROL_POLICY --query \'Policies[].[Id,Name]\' --output text; done', run: scps },
    { id: 'history', label: L('What happened to ci-deploy, according to CloudTrail (tooling)', 'Chuyện gì đã xảy ra với ci-deploy, theo CloudTrail (tooling)'), command: "aws cloudtrail lookup-events --region us-east-1 --lookup-attributes AttributeKey=ResourceName,AttributeValue=ci-deploy --query 'Events[].CloudTrailEvent' | jq -r '.[] | fromjson | [.eventTime, .eventName, .responseElements.role.roleId // \"-\"] | @tsv'", run: history },
  ],
  fixes: [
    { id: 'widen-identity', label: L('In tooling, attach a policy to `ci-deploy` that allows `sts:*` on `*`', 'Ở tooling, gắn cho `ci-deploy` một policy cho phép `sts:*` trên `*`') },
    { id: 'detach-scp', label: L('Detach `workloads-region-guard` from the Workloads OU', 'Gỡ `workloads-region-guard` khỏi Workloads OU') },
    { id: 'recreate-role', label: L('Delete `ci-deploy` and let Terraform create it cleanly once more', 'Xoá `ci-deploy` và để Terraform tạo lại nó cho sạch một lần nữa') },
    { id: 'trust-account', label: L(`In production, trust \`${accountPrincipal(TOOLING_ID)}\``, `Ở production, tin \`${accountPrincipal(TOOLING_ID)}\``) },
    { id: 'rename-trust', label: L(`In production, save the trust policy again with \`"AWS": "${CI_ARN}"\` as its principal`, `Ở production, lưu lại trust policy với principal \`"AWS": "${CI_ARN}"\``) },
  ],
  attempt(fixId) {
    const known = (Object.keys(FEEDBACK) as FixId[]).find((id) => id === fixId);
    const trace = run(known);
    return { solved: trace.outcome.ok, trace, feedback: known ? FEEDBACK[known] : L('Nothing changed.', 'Không có gì thay đổi.') };
  },
  hints: [
    L('A request that crosses accounts needs two yeses. Look at the two halves separately: what does the policy in tooling allow, and whom does the policy in production trust?', 'Một yêu cầu đi xuyên tài khoản cần hai lần đồng ý. Hãy xem riêng từng nửa: policy ở tooling cho phép gì, và policy ở production tin ai?'),
    L('The principal in the trust policy is not an ARN. IAM shows a bare `AROA…` ID only when it can no longer translate it back into a role that exists.', 'Principal trong trust policy không phải là ARN. IAM chỉ hiện một ID `AROA…` trần khi nó không còn dịch ngược được ID đó về một role đang tồn tại.'),
    L('Compare that ID with the `UserId` of the pipeline, and with the CreateRole event from Friday. Same name, different role.', 'Hãy so ID đó với `UserId` của pipeline, và với sự kiện CreateRole hôm thứ Sáu. Cùng tên, khác role.'),
  ],
  solution: L(
    `When a trust policy names a role by ARN, IAM stores the role's unique ID and only shows the ARN for convenience. That is deliberate: if someone deletes a trusted role and creates one with the same name, the newcomer must not inherit the trust. On Friday \`ci-deploy\` was deleted and created again, so production kept trusting \`${OLD_ID}\` while the pipeline now is \`${NEW_ID}\`. More permissions on the caller's side cannot help, the SCP covers principals of the Workloads accounts and not a caller from tooling, and trusting the whole account opens the door to every role there. Saving the policy with the ARN again resolves it to the new ID. If the role is likely to be replaced again, trust the account and pin the name in a condition, \`"ArnEquals": { "aws:PrincipalArn": "${CI_ARN}" }\`: condition values are compared as text and survive a recreation, which is exactly the protection you give up. Best of all, stop recreating roles that others trust.`,
    `Khi trust policy gọi tên một role bằng ARN, IAM lưu unique ID của role và chỉ hiển thị ARN cho tiện. Đó là chủ ý: nếu ai đó xoá một role được tin cậy rồi tạo một role cùng tên, kẻ mới tới không được thừa hưởng niềm tin đó. Hôm thứ Sáu \`ci-deploy\` bị xoá rồi tạo lại, nên production vẫn tin \`${OLD_ID}\` trong khi pipeline giờ là \`${NEW_ID}\`. Thêm quyền ở phía bên gọi không giúp được, SCP chỉ phủ principal của các tài khoản Workloads chứ không phủ bên gọi từ tooling, còn tin cả tài khoản thì mở cửa cho mọi role ở đó. Lưu lại policy với ARN sẽ phân giải nó thành ID mới. Nếu role còn có thể bị thay nữa, hãy tin tài khoản và ghim tên trong một điều kiện, \`"ArnEquals": { "aws:PrincipalArn": "${CI_ARN}" }\`: giá trị trong điều kiện được so như văn bản nên sống sót qua việc tạo lại, và đó cũng chính là lớp bảo vệ bạn từ bỏ. Tốt nhất là đừng tạo lại những role mà nơi khác đang tin.`,
  ),
};
