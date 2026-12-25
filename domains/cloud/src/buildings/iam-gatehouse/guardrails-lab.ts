import { L, same, type LocalizedText } from '@techverse/i18n';
import type { LabCheckResult, LabConfig, LabDefinition, Trace } from '@techverse/lab-engine';
import { AUDIT_ID, organization, OTHER_EXTERNAL_ID, OUR_EXTERNAL_ID, PROD_ID, STRANGER, STRANGER_ID, VENDOR, VENDOR_ID } from './accounts';
import { accountPrincipal, answer, assumeRequest, authorize, finishOrg, gatePanel, ORG_ID, orgStage, role, type Actor, type Party, type Target } from './organization';
import type { AuthRequest, Policy, Statement } from './policy';

/**
 * Lab: guardrails for a small organization. Six settings are judged by ten
 * requests that arrive on an ordinary day: deployments, a developer who
 * creates roles, the security team, a vendor, a stranger and CloudTrail.
 */

type RegionRule = 'none' | 'strict' | 'exempt-global';
type AttachTo = 'management' | 'root' | 'workloads';
type RoleRule = 'none' | 'cap-developers' | 'deny-create' | 'require-boundary';
type TrustRule = 'account' | 'external-id' | 'anyone-external-id' | 'org-only';
type RcpRule = 'none' | 'org-only' | 'org-and-services';

interface Settings {
  regionRule: RegionRule;
  attachTo: AttachTo;
  fullAccess: boolean;
  roleRule: RoleRule;
  trust: TrustRule;
  rcp: RcpRule;
}

const REGION_RULES: RegionRule[] = ['none', 'strict', 'exempt-global'];
const ATTACH_TO: AttachTo[] = ['management', 'root', 'workloads'];
const ROLE_RULES: RoleRule[] = ['none', 'cap-developers', 'deny-create', 'require-boundary'];
const TRUST_RULES: TrustRule[] = ['account', 'external-id', 'anyone-external-id', 'org-only'];
const RCP_RULES: RcpRule[] = ['none', 'org-only', 'org-and-services'];

function read(config: LabConfig): Settings {
  const pick = <T extends string>(values: T[], value: unknown, fallback: T): T => values.find((candidate) => candidate === value) ?? fallback;
  return {
    regionRule: pick(REGION_RULES, config.regionRule, 'none'),
    attachTo: pick(ATTACH_TO, config.attachTo, 'management'),
    fullAccess: config.fullAccess !== false,
    roleRule: pick(ROLE_RULES, config.roleRule, 'none'),
    trust: pick(TRUST_RULES, config.trust, 'account'),
    rcp: pick(RCP_RULES, config.rcp, 'none'),
  };
}

// --- The policies behind each option ------------------------------------------------------

const HOME = 'eu-west-1';
/** Services with one global endpoint: their calls carry `aws:RequestedRegion` = us-east-1. */
const GLOBAL_SERVICES = ['iam:*', 'organizations:*', 'route53:*', 'cloudfront:*', 'sts:*', 'support:*'];
const BOUNDARY_ARN = `arn:aws:iam::${PROD_ID}:policy/workload-boundary`;
const VENDOR_ROLE = `arn:aws:iam::${PROD_ID}:role/costwatch-readonly`;
const EXPORTS = 'arn:aws:s3:::orders-exports-prod';
const TRAIL_BUCKET = 'arn:aws:s3:::orders-trail-prod';

function regionScp(rule: RegionRule): Policy[] {
  if (rule === 'none') return [];
  const statement: Statement = {
    sid: 'HomeRegionOnly',
    effect: 'Deny',
    actions: ['*'],
    ...(rule === 'exempt-global' ? { notActions: GLOBAL_SERVICES } : {}),
    resources: ['*'],
    conditions: [{ operator: 'StringNotEquals', key: 'aws:RequestedRegion', values: [HOME] }],
  };
  return [{ id: 'p-region', name: 'home-region', kind: 'scp', statements: [statement] }];
}

function perimeterRcp(rule: RcpRule): Policy[] {
  if (rule === 'none') return [];
  const statement: Statement = {
    sid: 'OurOrgOnly',
    effect: 'Deny',
    principal: '*',
    actions: ['s3:*'],
    resources: ['*'],
    conditions: [
      { operator: 'StringNotEqualsIfExists', key: 'aws:PrincipalOrgID', values: [ORG_ID] },
      ...(rule === 'org-and-services' ? [{ operator: 'BoolIfExists' as const, key: 'aws:PrincipalIsAWSService', values: ['false'] }] : []),
    ],
  };
  return [{ id: 'p-perimeter', name: 's3-perimeter', kind: 'rcp', statements: [statement] }];
}

function developerPolicies(rule: RoleRule): { identity: Policy[]; boundary?: Policy } {
  const roles: Statement[] =
    rule === 'require-boundary'
      ? [
          { sid: 'RolesWithBoundary', effect: 'Allow', actions: ['iam:CreateRole', 'iam:AttachRolePolicy', 'iam:PutRolePolicy'], resources: ['*'], conditions: [{ operator: 'StringEquals', key: 'iam:PermissionsBoundary', values: [BOUNDARY_ARN] }] },
          { sid: 'KeepBoundary', effect: 'Deny', actions: ['iam:DeleteRolePermissionsBoundary', 'iam:CreatePolicyVersion', 'iam:SetDefaultPolicyVersion'], resources: ['*'] },
        ]
      : rule === 'deny-create'
        ? [{ sid: 'NoRoles', effect: 'Deny', actions: ['iam:CreateRole'], resources: ['*'] }]
        : [{ sid: 'Roles', effect: 'Allow', actions: ['iam:CreateRole', 'iam:AttachRolePolicy', 'iam:PutRolePolicy'], resources: ['*'] }];
  const identity: Policy = { id: 'developer', name: 'developer', kind: 'identity', statements: [{ sid: 'Build', effect: 'Allow', actions: ['ec2:*', 'lambda:*', 's3:*', 'logs:*'], resources: ['*'] }, ...roles] };
  // A boundary on the developers caps their own role. It says nothing about the roles they create.
  const boundary: Policy = { id: 'dev-boundary', name: 'developer-boundary', kind: 'boundary', statements: [{ sid: 'Cap', effect: 'Allow', actions: ['ec2:*', 'lambda:*', 's3:*', 'logs:*', 'iam:CreateRole', 'iam:AttachRolePolicy', 'iam:PutRolePolicy'], resources: ['*'] }] };
  return { identity: [identity], ...(rule === 'cap-developers' ? { boundary } : {}) };
}

function vendorTrust(rule: TrustRule): Policy {
  const externalId = { operator: 'StringEquals' as const, key: 'sts:ExternalId', values: [OUR_EXTERNAL_ID] };
  const statement: Statement = {
    sid: 'Vendor',
    effect: 'Allow',
    principal: rule === 'account' || rule === 'external-id' ? accountPrincipal(VENDOR_ID) : '*',
    actions: ['sts:AssumeRole'],
    resources: ['*'],
    ...(rule === 'external-id' || rule === 'anyone-external-id' ? { conditions: [externalId] } : rule === 'org-only' ? { conditions: [{ operator: 'StringEquals' as const, key: 'aws:PrincipalOrgID', values: [ORG_ID] }] } : {}),
  };
  return { id: 'vendor-trust', name: 'costwatch-readonly trust', kind: 'trust', statements: [statement] };
}

// --- The day's requests ---------------------------------------------------------------------

type ProbeId = 'deploy' | 'far-region' | 'role-bounded' | 'role-admin' | 'audit' | 'vendor' | 'deputy' | 'impostor' | 'public-read' | 'trail';

interface Probe {
  id: ProbeId;
  actor: string;
  party: Party;
  target: Target;
  request: AuthRequest;
  wanted: 'allow' | 'deny';
  detail: LocalizedText;
}

const assumeAnything: Policy = { id: 'assume', name: 'assume-any', kind: 'identity', statements: [{ sid: 'Assume', effect: 'Allow', actions: ['sts:AssumeRole', 's3:GetObject'], resources: ['*'] }] };

function probes(settings: Settings): Probe[] {
  const guard = regionScp(settings.regionRule);
  const org = organization({
    root: settings.attachTo === 'root' ? guard : [],
    workloads: settings.attachTo === 'workloads' ? guard : [],
    workloadsFullAccess: settings.fullAccess,
    workloadsRcps: perimeterRcp(settings.rcp),
  });
  const { identity, boundary } = developerPolicies(settings.roleRule);
  const deployer = role(org.prod, 'orders-deployer', 'run-8127', 'AROAQXYZDEPLOYER00001', [{ id: 'deploy', name: 'orders-deploy', kind: 'identity', statements: [{ sid: 'Deploy', effect: 'Allow', actions: ['ec2:*', 'ecs:*'], resources: ['*'] }] }]);
  const developer = role(org.prod, 'developer', 'linh', 'AROAQXYZDEVELOPER0001', identity, boundary);
  const auditor = role(org.audit, 'security-audit', 'minh', 'AROAQXYZAUDITOR000001', [{ id: 'audit', name: 'SecurityAudit', kind: 'identity', statements: [{ sid: 'Read', effect: 'Allow', actions: ['guardduty:List*', 'guardduty:Get*'], resources: ['*'] }] }]);
  const vendor = role(VENDOR, 'collector', 'poll', 'AROAQXYZCOLLECTOR0001', [assumeAnything]);
  const stranger = role(STRANGER, 'nobody', 'laptop', 'AROAQXYZSTRANGER00001', [assumeAnything]);
  const cloudtrail: Party = { roleArn: 'cloudtrail.amazonaws.com', sessionArn: 'cloudtrail.amazonaws.com', tags: {}, identity: [] };
  const inProd = (arn: string, policy?: Policy): Target => ({ arn, account: org.prod, ...(policy ? { policy } : {}) });
  const region = (name: string) => ({ 'aws:RequestedRegion': name });
  const trust = inProd(VENDOR_ROLE, vendorTrust(settings.trust));
  const publicPolicy: Policy = { id: 'exports-policy', name: 'orders-exports-prod bucket policy', kind: 'resource', statements: [{ sid: 'TemporaryShare', effect: 'Allow', principal: '*', actions: ['s3:GetObject'], resources: [`${EXPORTS}/*`] }] };
  const trailPolicy: Policy = { id: 'trail-policy', name: 'orders-trail-prod bucket policy', kind: 'resource', statements: [{ sid: 'AWSCloudTrailWrite', effect: 'Allow', principal: 'cloudtrail.amazonaws.com', actions: ['s3:PutObject'], resources: [`${TRAIL_BUCKET}/*`] }] };
  const newRole = `arn:aws:iam::${PROD_ID}:role/report-builder`;
  return [
    { id: 'deploy', actor: 'staff', party: deployer, target: inProd('*'), request: { action: 'ec2:RunInstances', resource: '*', context: region(HOME) }, wanted: 'allow', detail: L('A normal deployment starts instances in eu-west-1.', 'Một lần triển khai bình thường khởi động instance ở eu-west-1.') },
    { id: 'far-region', actor: 'staff', party: deployer, target: inProd('*'), request: { action: 'ec2:RunInstances', resource: '*', context: region('us-east-1') }, wanted: 'deny', detail: L('The same role, with a wrong region in its profile, starts instances in us-east-1, where nobody watches and customer data may not go.', 'Cùng role đó, với region sai trong profile, khởi động instance ở us-east-1, nơi không ai theo dõi và dữ liệu khách hàng không được phép tới.') },
    { id: 'role-bounded', actor: 'staff', party: developer, target: inProd(newRole), request: { action: 'iam:CreateRole', resource: newRole, context: { ...region('us-east-1'), 'iam:PermissionsBoundary': BOUNDARY_ARN } }, wanted: 'allow', detail: L('A developer creates a role for a new Lambda function and sets `workload-boundary` on it. IAM is a global service: the request counts as us-east-1.', 'Một lập trình viên tạo role cho một Lambda function mới và đặt `workload-boundary` lên nó. IAM là dịch vụ toàn cục: yêu cầu được tính là us-east-1.') },
    { id: 'role-admin', actor: 'staff', party: developer, target: inProd(newRole), request: { action: 'iam:CreateRole', resource: newRole, context: region('us-east-1') }, wanted: 'deny', detail: L('The same developer creates a role **without** a boundary. The next step would be to attach AdministratorAccess to it and assume it.', 'Cùng lập trình viên đó tạo một role **không có** boundary. Bước tiếp theo sẽ là gắn AdministratorAccess cho nó rồi assume nó.') },
    { id: 'audit', actor: 'staff', party: auditor, target: { arn: '*', account: org.audit }, request: { action: 'guardduty:ListFindings', resource: '*', context: region('ap-southeast-1') }, wanted: 'allow', detail: L(`The security team, in the audit account ${AUDIT_ID}, reads GuardDuty findings in every region, including the ones that should be empty.`, `Đội bảo mật, trong tài khoản audit ${AUDIT_ID}, đọc finding của GuardDuty ở mọi region, kể cả những region đáng lẽ phải trống.`) },
    { id: 'vendor', actor: 'outside', party: vendor, target: trust, request: assumeRequest(VENDOR_ROLE, OUR_EXTERNAL_ID), wanted: 'allow', detail: L('CostWatch collects our cost data, for us, with the external ID it gave us.', 'CostWatch thu thập dữ liệu chi phí cho ta, kèm external ID nó đã cấp cho ta.') },
    { id: 'deputy', actor: 'outside', party: vendor, target: trust, request: assumeRequest(VENDOR_ROLE, OTHER_EXTERNAL_ID), wanted: 'deny', detail: L('CostWatch calls the same role on behalf of another customer, who typed our role ARN into the sign-up form.', 'CostWatch gọi cùng role đó thay cho một khách hàng khác, người đã gõ ARN role của ta vào biểu mẫu đăng ký.') },
    { id: 'impostor', actor: 'outside', party: stranger, target: trust, request: assumeRequest(VENDOR_ROLE, OUR_EXTERNAL_ID), wanted: 'deny', detail: L(`Somebody in account ${STRANGER_ID} found our external ID in a support ticket. It is an identifier, not a password.`, `Ai đó trong tài khoản ${STRANGER_ID} tìm thấy external ID của ta trong một ticket hỗ trợ. Nó là một định danh, không phải mật khẩu.`) },
    { id: 'public-read', actor: 'outside', party: stranger, target: inProd(EXPORTS, publicPolicy), request: { action: 's3:GetObject', resource: `${EXPORTS}/2026-12.csv` }, wanted: 'deny', detail: L('A colleague switched off Block Public Access on the exports bucket "for a minute" and shared it with `"Principal": "*"`. A stranger reads an export.', 'Một đồng nghiệp tắt Block Public Access trên bucket exports "một phút thôi" và chia sẻ nó với `"Principal": "*"`. Một người lạ đọc một file export.') },
    { id: 'trail', actor: 'service', party: cloudtrail, target: inProd(TRAIL_BUCKET, trailPolicy), request: { action: 's3:PutObject', resource: `${TRAIL_BUCKET}/AWSLogs/${PROD_ID}/x.json.gz` }, wanted: 'allow', detail: L('CloudTrail delivers a log file. The caller is the AWS service itself: it belongs to no account and has no `aws:PrincipalOrgID`.', 'CloudTrail giao một file log. Bên gọi là chính dịch vụ AWS: nó không thuộc tài khoản nào và không có `aws:PrincipalOrgID`.') },
  ];
}

const ACTORS: Actor[] = [
  { node: 'staff', kind: 'user', label: L('Our own people', 'Người của ta'), caption: `org ${ORG_ID}` },
  { node: 'outside', kind: 'user', label: L('Outside accounts', 'Tài khoản bên ngoài'), caption: `${VENDOR_ID}, ${STRANGER_ID}` },
  { node: 'service', kind: 'service', label: same('AWS CloudTrail'), caption: 'cloudtrail.amazonaws.com' },
];

const GOALS: { id: string; probes: ProbeId[]; label: LocalizedText }[] = [
  { id: 'deploy', probes: ['deploy'], label: L('Deployments in eu-west-1 still work', 'Triển khai ở eu-west-1 vẫn chạy') },
  { id: 'region', probes: ['far-region'], label: L('Workloads cannot start in another region', 'Workload không khởi động được ở region khác') },
  { id: 'roles', probes: ['role-bounded'], label: L('Developers can create roles for their own services', 'Lập trình viên tạo được role cho dịch vụ của mình') },
  { id: 'escalation', probes: ['role-admin'], label: L('Developers cannot create a role stronger than the boundary', 'Lập trình viên không tạo được role mạnh hơn boundary') },
  { id: 'audit', probes: ['audit'], label: L('The security team can look into every region', 'Đội bảo mật xem được mọi region') },
  { id: 'vendor', probes: ['vendor'], label: L('CostWatch can collect our data for us', 'CostWatch thu thập được dữ liệu cho ta') },
  { id: 'deputy', probes: ['deputy', 'impostor'], label: L('Nobody else can use the CostWatch role', 'Không ai khác dùng được role CostWatch') },
  { id: 'perimeter', probes: ['public-read'], label: L('A public bucket policy does not reach outside the organization', 'Một bucket policy public không với ra ngoài tổ chức') },
  { id: 'trail', probes: ['trail'], label: L('CloudTrail keeps delivering logs', 'CloudTrail vẫn giao log') },
];

export const guardrailsLab: LabDefinition = {
  driver: 'frontend-simulation',
  goal: L(
    'Every legitimate request of the day goes through, and the five that should never work are refused.',
    'Mọi yêu cầu chính đáng trong ngày đều đi qua, và năm yêu cầu không bao giờ được phép chạy đều bị từ chối.',
  ),
  brief: L(
    `The shop has just moved to an AWS organization, \`${ORG_ID}\`: a management account, a Security OU with the audit account, an Infrastructure OU with tooling, and a **Workloads OU** with the production account ${PROD_ID}. Somebody "cleaned up" by detaching FullAWSAccess from the Workloads OU and leaving a policy there that allows nothing the shop uses. You own six settings: the region guardrail and where it is attached, the default SCP of the Workloads OU, what limits developers who create IAM roles, the trust policy of the role that the vendor CostWatch assumes, and a resource control policy for S3 on the Workloads OU. Each run sends ten requests: five that must work and five that must not. Open the panel on a refused request to see which policy decided.`,
    `Cửa hàng vừa chuyển sang một AWS organization, \`${ORG_ID}\`: một tài khoản management, Security OU chứa tài khoản audit, Infrastructure OU chứa tooling, và **Workloads OU** chứa tài khoản production ${PROD_ID}. Ai đó đã "dọn dẹp" bằng cách gỡ FullAWSAccess khỏi Workloads OU và để lại ở đó một policy không cho phép thứ gì cửa hàng cần dùng. Bạn nắm sáu thiết lập: hàng rào region và nơi gắn nó, SCP mặc định của Workloads OU, thứ giới hạn lập trình viên khi họ tạo IAM role, trust policy của role mà nhà cung cấp CostWatch assume, và một resource control policy cho S3 trên Workloads OU. Mỗi lần chạy gửi mười yêu cầu: năm phải chạy được và năm không được phép. Hãy mở panel ở yêu cầu bị từ chối để xem policy nào đã quyết định.`,
  ),
  params: [
    {
      id: 'regionRule',
      kind: 'select',
      label: L('Region guardrail (SCP)', 'Hàng rào region (SCP)'),
      options: [
        { value: 'none', label: L('none', 'không có') },
        { value: 'strict', label: L('Deny `*` when aws:RequestedRegion is not eu-west-1', 'Deny `*` khi aws:RequestedRegion khác eu-west-1') },
        { value: 'exempt-global', label: L('the same Deny, with NotAction for IAM, STS, Route 53, CloudFront, Organizations and Support', 'cùng Deny đó, với NotAction cho IAM, STS, Route 53, CloudFront, Organizations và Support') },
      ],
      default: 'none',
    },
    {
      id: 'attachTo',
      kind: 'select',
      label: L('Attach the region guardrail to', 'Gắn hàng rào region vào'),
      options: [
        { value: 'management', label: L('the management account', 'tài khoản management') },
        { value: 'root', label: L('the organization root', 'root của tổ chức') },
        { value: 'workloads', label: L('the Workloads OU', 'Workloads OU') },
      ],
      default: 'management',
    },
    { id: 'fullAccess', kind: 'toggle', label: L('FullAWSAccess attached to the Workloads OU', 'FullAWSAccess gắn vào Workloads OU'), help: L('An SCP grants nothing, but every level needs an Allow.', 'SCP không cấp quyền gì, nhưng cấp nào cũng cần có một Allow.'), default: false },
    {
      id: 'roleRule',
      kind: 'select',
      label: L('Developers and IAM roles', 'Lập trình viên và IAM role'),
      options: [
        { value: 'none', label: L('may create any role', 'được tạo role bất kỳ') },
        { value: 'cap-developers', label: L('put a permissions boundary on the developer role', 'đặt permissions boundary lên role developer') },
        { value: 'deny-create', label: L('deny iam:CreateRole', 'chặn iam:CreateRole') },
        { value: 'require-boundary', label: L('allow iam:CreateRole only with iam:PermissionsBoundary = workload-boundary', 'chỉ cho iam:CreateRole khi iam:PermissionsBoundary = workload-boundary') },
      ],
      default: 'none',
    },
    {
      id: 'trust',
      kind: 'select',
      label: L('Trust policy of costwatch-readonly', 'Trust policy của costwatch-readonly'),
      options: [
        { value: 'account', label: L(`the CostWatch account, ${VENDOR_ID}`, `tài khoản CostWatch, ${VENDOR_ID}`) },
        { value: 'external-id', label: L('the CostWatch account, and sts:ExternalId is ours', 'tài khoản CostWatch, và sts:ExternalId là của ta') },
        { value: 'anyone-external-id', label: L('any AWS principal, if sts:ExternalId is ours', 'mọi AWS principal, nếu sts:ExternalId là của ta') },
        { value: 'org-only', label: L('any principal of our organization (aws:PrincipalOrgID)', 'mọi principal trong tổ chức của ta (aws:PrincipalOrgID)') },
      ],
      default: 'account',
    },
    {
      id: 'rcp',
      kind: 'select',
      label: L('Resource control policy for S3 on the Workloads OU', 'Resource control policy cho S3 trên Workloads OU'),
      options: [
        { value: 'none', label: L('only RCPFullAWSAccess', 'chỉ có RCPFullAWSAccess') },
        { value: 'org-only', label: L('Deny s3:* when aws:PrincipalOrgID is not ours', 'Deny s3:* khi aws:PrincipalOrgID không phải của ta') },
        { value: 'org-and-services', label: L('the same Deny, except when aws:PrincipalIsAWSService is true', 'cùng Deny đó, trừ khi aws:PrincipalIsAWSService là true') },
      ],
      default: 'none',
    },
  ],
  simulate(config): Trace {
    const settings = read(config);
    const { tooling, prod } = organization();
    const stage = orgStage({ id: 'cloud-iam-guardrails-lab', title: L('One day behind the guardrails', 'Một ngày sau hàng rào'), actors: ACTORS, near: tooling, far: prod });
    const facts: Record<string, boolean> = {};
    let right = 0;
    const day = probes(settings);
    for (const probe of day) {
      stage.t.phase(probe.wanted === 'allow' ? L('Must work', 'Phải chạy được') : L('Must be refused', 'Phải bị từ chối'));
      const verdict = authorize(probe.party, probe.target, probe.request);
      stage.t.hop(probe.actor, 'api', { title: same(probe.request.action), detail: probe.detail });
      answer(
        stage,
        {
          actor: probe.actor,
          party: probe.party,
          target: probe.target,
          request: probe.request,
          id: probe.id,
          detail: probe.detail,
          shouldFail: probe.wanted === 'deny',
          success: probe.wanted === 'allow' ? L('Allowed, as it should be.', 'Được phép, đúng như mong muốn.') : L('Allowed, and it should not be: nothing on the path refused it.', 'Được phép, mà đáng lẽ không: không gì trên đường đi từ chối nó.'),
        },
        verdict,
        [gatePanel(`gates-${probe.id}`, 'api', L('Policies that were asked', 'Những policy được hỏi'), [...verdict.near, ...verdict.far], verdict.failed)],
      );
      const good = verdict.allowed === (probe.wanted === 'allow');
      facts[probe.id] = good;
      if (good) right += 1;
    }
    stage.t.phase(undefined);
    const ok = right === day.length;
    return finishOrg(
      stage,
      {
        ok,
        code: ok ? 'guarded' : 'gaps',
        summary: ok ? L('Every request got the answer it deserved.', 'Mọi yêu cầu đều nhận đúng câu trả lời.') : L(`${right} of ${day.length} requests got the right answer.`, `${right} trên ${day.length} yêu cầu nhận đúng câu trả lời.`),
      },
      facts,
    );
  },
  evaluate(trace): LabCheckResult[] {
    const facts = trace.facts ?? {};
    return GOALS.map((goal) => ({ id: goal.id, label: goal.label, passed: goal.probes.every((id) => facts[id] === true) }));
  },
};
