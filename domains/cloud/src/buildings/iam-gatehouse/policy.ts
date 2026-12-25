import { L, same, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type Packet, type StatePanel, type Trace, type TraceBuilder, type TraceLink, type TraceNode } from '@techverse/lab-engine';
import { say } from '../../text';

/**
 * A deterministic model of how AWS authorizes one request inside a single
 * account:
 *
 *   1. an explicit Deny in any applicable policy ends the evaluation;
 *   2. if service control policies apply, one of them must allow the action;
 *   3. if a permissions boundary is set, it must allow the action;
 *   4. an Allow in an identity-based or a resource-based policy grants it;
 *   5. otherwise the request is implicitly denied.
 *
 * Statements match on Action (case-insensitive, `*` and `?` wildcards),
 * Resource (case-sensitive wildcards), Principal for resource-based policies,
 * and a few condition operators. A condition key that is missing from the
 * request fails every operator except the negated ones and the `...IfExists`
 * ones, as in AWS. What changes when a request crosses into another account of
 * an organization is in `organization.ts`.
 */

export type Effect = 'Allow' | 'Deny';
export type ConditionOperator = 'StringEquals' | 'StringNotEquals' | 'StringLike' | 'Bool' | 'StringNotEqualsIfExists' | 'BoolIfExists';

export interface Condition {
  operator: ConditionOperator;
  key: string;
  values: string[];
}

export interface Statement {
  sid?: string;
  effect: Effect;
  actions: string[];
  /** `NotAction`: the statement covers every action except these, and `actions` is ignored. */
  notActions?: string[];
  resources: string[];
  /** Resource-based policies only: `*`, a role or account ARN, a service, or the unique ID of a deleted role. */
  principal?: string;
  conditions?: Condition[];
}

export type PolicyKind = 'identity' | 'resource' | 'boundary' | 'scp' | 'rcp' | 'trust';

export interface Policy {
  id: string;
  name: string;
  kind: PolicyKind;
  statements: Statement[];
}

export interface Caller {
  roleArn: string;
  sessionArn: string;
  /** The role's tags, available as `aws:PrincipalTag/<key>`. */
  tags: Record<string, string>;
}

export interface AuthRequest {
  action: string;
  resource: string;
  /** Request context keys such as `aws:SecureTransport`. */
  context?: Record<string, string>;
}

export type Decision = 'allow' | 'explicit-deny' | 'implicit-deny';
export type Reason = 'explicit-deny' | 'scp' | 'boundary' | 'resource-allow' | 'identity-allow' | 'no-allow';

export interface StatementResult {
  policy: Policy;
  index: number;
  statement: Statement;
  applies: boolean;
}

export interface Evaluation {
  decision: Decision;
  reason: Reason;
  /** The statement that decided, when one did. */
  deciding?: StatementResult;
  results: StatementResult[];
}

function globToRegExp(pattern: string, flags: string): RegExp {
  const escaped = pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.');
  return new RegExp(`^${escaped}$`, flags);
}

export const actionMatches = (pattern: string, action: string) => globToRegExp(pattern.trim(), 'i').test(action);
export const resourceMatches = (pattern: string, resource: string) => globToRegExp(pattern.trim(), '').test(resource);

function contextValue(caller: Caller, request: AuthRequest, key: string): string | undefined {
  const tagPrefix = 'aws:principaltag/';
  if (key.toLowerCase().startsWith(tagPrefix)) {
    const tag = key.slice(tagPrefix.length);
    const found = Object.keys(caller.tags).find((name) => name.toLowerCase() === tag.toLowerCase());
    return found === undefined ? undefined : caller.tags[found];
  }
  if (key.toLowerCase() === 'aws:principalarn') return caller.roleArn;
  const entry = Object.entries(request.context ?? {}).find(([name]) => name.toLowerCase() === key.toLowerCase());
  return entry?.[1];
}

function conditionHolds(condition: Condition, caller: Caller, request: AuthRequest): boolean {
  const value = contextValue(caller, request, condition.key);
  if (value === undefined) return condition.operator === 'StringNotEquals' || condition.operator.endsWith('IfExists');
  switch (condition.operator) {
    case 'StringEquals':
      return condition.values.includes(value);
    case 'StringNotEquals':
    case 'StringNotEqualsIfExists':
      return !condition.values.includes(value);
    case 'StringLike':
      return condition.values.some((pattern) => resourceMatches(pattern, value));
    case 'Bool':
    case 'BoolIfExists':
      return condition.values.some((expected) => expected.toLowerCase() === value.toLowerCase());
  }
}

export function statementApplies(policy: Policy, statement: Statement, caller: Caller, request: AuthRequest): boolean {
  if (policy.kind === 'resource') {
    const principal = statement.principal ?? '*';
    if (principal !== '*' && principal !== caller.roleArn && principal !== caller.sessionArn) return false;
  }
  const actionCovered = statement.notActions
    ? !statement.notActions.some((pattern) => actionMatches(pattern, request.action))
    : statement.actions.some((pattern) => actionMatches(pattern, request.action));
  return (
    actionCovered &&
    statement.resources.some((pattern) => resourceMatches(pattern, request.resource)) &&
    (statement.conditions ?? []).every((condition) => conditionHolds(condition, caller, request))
  );
}

export function evaluate(policies: Policy[], caller: Caller, request: AuthRequest): Evaluation {
  const results: StatementResult[] = policies.flatMap((policy) =>
    policy.statements.map((statement, index) => ({ policy, index, statement, applies: statementApplies(policy, statement, caller, request) })),
  );
  const applying = results.filter((result) => result.applies);
  const deny = applying.find((result) => result.statement.effect === 'Deny');
  if (deny) return { decision: 'explicit-deny', reason: 'explicit-deny', deciding: deny, results };
  const allows = (kind: PolicyKind) => applying.find((result) => result.policy.kind === kind && result.statement.effect === 'Allow');
  if (policies.some((policy) => policy.kind === 'scp') && !allows('scp')) return { decision: 'implicit-deny', reason: 'scp', results };
  if (policies.some((policy) => policy.kind === 'boundary') && !allows('boundary')) return { decision: 'implicit-deny', reason: 'boundary', results };
  const resourceAllow = allows('resource');
  if (resourceAllow) return { decision: 'allow', reason: 'resource-allow', deciding: resourceAllow, results };
  const identityAllow = allows('identity');
  if (identityAllow) return { decision: 'allow', reason: 'identity-allow', deciding: identityAllow, results };
  return { decision: 'implicit-deny', reason: 'no-allow', results };
}

/** The wording AWS uses in an AccessDenied message for each kind of denial. */
export function deniedMessage(caller: Caller, request: AuthRequest, evaluation: Evaluation): string {
  const prefix = `User: ${caller.sessionArn} is not authorized to perform: ${request.action} on resource: "${request.resource}"`;
  switch (evaluation.reason) {
    case 'explicit-deny': {
      const kind = evaluation.deciding?.policy.kind;
      const where = kind === 'resource' ? 'a resource-based policy' : kind === 'scp' ? 'a service control policy' : kind === 'boundary' ? 'a permissions boundary' : 'an identity-based policy';
      return `${prefix} with an explicit deny in ${where}`;
    }
    case 'scp':
      return `${prefix} because no service control policy allows the ${request.action} action`;
    case 'boundary':
      return `${prefix} because no permissions boundary allows the ${request.action} action`;
    default:
      return `${prefix} because no identity-based policy allows the ${request.action} action`;
  }
}

// --- JSON as the CLI prints it -----------------------------------------------------------

const one = (values: string[]) => (values.length === 1 ? values[0] : values);

/** The `Principal` element: everyone, a service, or an AWS account, role or unique ID. */
function principalJson(principal: string | undefined): string | Record<string, string> {
  if (!principal || principal === '*') return '*';
  return principal.endsWith('.amazonaws.com') ? { Service: principal } : { AWS: principal };
}

export function statementJson(statement: Statement, kind: PolicyKind): Record<string, unknown> {
  const conditions: Record<string, Record<string, string | string[]>> = {};
  for (const condition of statement.conditions ?? []) {
    conditions[condition.operator] = { ...(conditions[condition.operator] ?? {}), [condition.key]: one(condition.values) as string | string[] };
  }
  return {
    ...(statement.sid ? { Sid: statement.sid } : {}),
    Effect: statement.effect,
    ...(kind === 'resource' || kind === 'rcp' || kind === 'trust' ? { Principal: principalJson(statement.principal) } : {}),
    ...(statement.notActions ? { NotAction: one(statement.notActions) } : { Action: one(statement.actions) }),
    // A role trust policy is attached to the role it speaks about, so it has no Resource element.
    ...(kind === 'trust' ? {} : { Resource: one(statement.resources) }),
    ...(statement.conditions?.length ? { Condition: conditions } : {}),
  };
}

export function policyJson(policy: Policy): string {
  return JSON.stringify({ Version: '2012-10-17', Statement: policy.statements.map((statement) => statementJson(statement, policy.kind)) }, null, 2);
}

// --- Traces -------------------------------------------------------------------------------

export const ACCOUNT = '123456789012';
export const REGION = 'eu-west-1';
const SIGNED_AT = '20261223T091500Z';

export interface Service {
  node: string;
  label: LocalizedText;
  kind: 'storage' | 'queue' | 'database' | 'service';
  /** The host a request is sent to. */
  endpoint: string;
}

export interface IamStage {
  t: TraceBuilder;
  caller: string;
  services: Service[];
}

export function iamStage(init: { id: string; title: LocalizedText; caller: { node: string; label: LocalizedText; caption: string }; services: Service[]; sts?: boolean }): IamStage {
  const serviceY = (index: number) => 40 + index * 170;
  const nodes: TraceNode[] = [
    { id: init.caller.node, kind: 'service', label: init.caller.label, caption: init.caller.caption, position: { x: 0, y: 120 } },
    ...(init.sts ? [{ id: 'sts', kind: 'service' as const, label: same('AWS STS'), caption: `sts.${REGION}.amazonaws.com`, position: { x: 260, y: -60 } }] : []),
    ...init.services.map((service, index): TraceNode => ({ id: service.node, kind: service.kind, label: service.label, caption: service.endpoint, position: { x: 300, y: serviceY(index) } })),
    { id: 'iam', kind: 'service', label: L('IAM policy evaluation', 'Đánh giá policy của IAM'), caption: L('authorization', 'cấp phép'), position: { x: 600, y: 120 } },
  ];
  const links: TraceLink[] = [
    ...(init.sts ? [{ id: 'caller-sts', a: init.caller.node, b: 'sts', label: 'HTTPS' }] : []),
    ...init.services.flatMap((service): TraceLink[] => [
      { id: `caller-${service.node}`, a: init.caller.node, b: service.node, label: 'HTTPS · SigV4' },
      { id: `${service.node}-iam`, a: service.node, b: 'iam', logical: true },
    ]),
  ];
  const lanes = [init.caller.node, ...(init.sts ? ['sts'] : []), ...init.services.map((service) => service.node), 'iam'];
  return { t: traceBuilder({ id: init.id, title: init.title, nodes, links, lanes }), caller: init.caller.node, services: init.services };
}

/** The STS call that turns a role into temporary credentials. */
export function assumeRole(stage: IamStage, caller: Caller, detail: LocalizedText): void {
  const session = caller.sessionArn.split('/').pop() ?? 'session';
  stage.t.hop(stage.caller, 'sts', {
    title: same('AssumeRole'),
    detail,
    packet: {
      id: 'assume-role',
      summary: `POST https://sts.${REGION}.amazonaws.com/ Action=AssumeRole`,
      tone: 'http',
      layers: [{ name: 'HTTP', summary: 'POST / Action=AssumeRole', fields: [{ name: 'RoleArn', value: caller.roleArn }, { name: 'RoleSessionName', value: session }, { name: 'DurationSeconds', value: '3600' }] }],
    },
  });
  stage.t.local('sts', {
    title: L('Trust policy check', 'Kiểm tra trust policy'),
    detail: L('STS checks the role\'s trust policy, which says who may assume it, and issues credentials that expire. Nothing long-lived is handed out.', 'STS kiểm tra trust policy của role, nơi ghi ai được phép assume nó, rồi cấp thông tin xác thực có hạn dùng. Không có gì dùng lâu dài được trao ra.'),
  });
  stage.t.hop('sts', stage.caller, {
    status: 'success',
    title: L('Temporary credentials', 'Thông tin xác thực tạm thời'),
    detail: L('An access key that starts with ASIA, a secret key and a session token, valid for one hour. Every later request is signed with them and is made as the role session.', 'Một access key bắt đầu bằng ASIA, một secret key và một session token, có hiệu lực một giờ. Mọi yêu cầu sau đó đều được ký bằng chúng và được thực hiện dưới danh nghĩa role session.'),
    packet: {
      id: 'credentials',
      summary: 'AssumeRoleResponse: AccessKeyId=ASIA2XAMPLE7QKZ4PV3N',
      tone: 'http',
      layers: [{ name: 'HTTP', summary: '200 OK', fields: [{ name: 'AccessKeyId', value: 'ASIA2XAMPLE7QKZ4PV3N' }, { name: 'Expiration', value: '2026-12-23T10:15:00Z' }, { name: 'AssumedRoleUser', value: caller.sessionArn }] }],
    },
  });
}

function requestPacket(service: Service, request: AuthRequest, id: string): Packet {
  const [prefix, operation = ''] = request.action.split(':');
  return {
    id,
    summary: `${request.action} ${request.resource}`,
    tone: 'http',
    layers: [
      {
        name: 'HTTP',
        summary: `${operation} → ${service.endpoint}`,
        fields: [
          { name: 'Host', value: service.endpoint },
          { name: 'Authorization', value: `AWS4-HMAC-SHA256 Credential=ASIA2XAMPLE7QKZ4PV3N/${SIGNED_AT.slice(0, 8)}/${REGION}/${prefix}/aws4_request`, note: L('Signature Version 4: the request is signed with the secret key, so AWS knows who sent it and that nobody changed it on the way.', 'Signature Version 4: yêu cầu được ký bằng secret key, nên AWS biết ai đã gửi nó và rằng không ai sửa nó trên đường đi.') },
          { name: 'X-Amz-Date', value: SIGNED_AT },
          { name: 'X-Amz-Security-Token', value: 'IQoJb3JpZ2luX2VjE…', note: L('The session token that comes with temporary credentials.', 'Session token đi kèm thông tin xác thực tạm thời.') },
        ],
      },
    ],
  };
}

function evaluationPanel(evaluation: Evaluation): StatePanel {
  const rows = evaluation.results.map((result) => {
    const sid = result.statement.sid ?? `#${result.index + 1}`;
    const verdict = result.applies
      ? result.statement.effect === 'Deny' ? L('matches → DENY', 'khớp → DENY') : L('matches → allow', 'khớp → allow')
      : L('does not apply', 'không áp dụng');
    return { label: `${result.policy.name} · ${sid}`, value: verdict, changed: result === evaluation.deciding };
  });
  const decision = evaluation.decision === 'allow' ? 'ALLOW' : evaluation.decision === 'explicit-deny' ? 'explicit DENY' : 'implicit deny';
  return { id: 'evaluation', nodeId: 'iam', title: L('Policy evaluation', 'Đánh giá policy'), rows: [...rows, { label: L('decision', 'quyết định'), value: decision, changed: true }] };
}

const REASON_TEXT: Record<Reason, LocalizedText> = {
  'explicit-deny': L('A Deny statement applies, and an explicit deny beats every allow.', 'Có một statement Deny áp dụng, và explicit deny thắng mọi allow.'),
  scp: L('No service control policy allows the action, so nothing in this account can grant it.', 'Không service control policy nào cho phép hành động này, nên không gì trong tài khoản có thể cấp nó.'),
  boundary: L('The permissions boundary does not allow the action. A boundary only limits; it never grants.', 'Permissions boundary không cho phép hành động này. Boundary chỉ giới hạn, không bao giờ cấp quyền.'),
  'resource-allow': L('No Deny applies, and the resource-based policy allows the caller.', 'Không có Deny nào áp dụng, và resource-based policy cho phép bên gọi.'),
  'identity-allow': L('No Deny applies, and an identity-based policy allows it.', 'Không có Deny nào áp dụng, và một identity-based policy cho phép.'),
  'no-allow': L('No statement allows the request, so the default applies: deny. Nobody wrote a Deny; nobody wrote an Allow either.', 'Không statement nào cho phép yêu cầu, nên mặc định được áp dụng: từ chối. Không ai viết Deny, nhưng cũng chẳng ai viết Allow.'),
};

export interface CallResult {
  evaluation: Evaluation;
  message?: string;
}

/** One signed API call: to the service, through policy evaluation, and back. */
export function call(stage: IamStage, policies: Policy[], caller: Caller, serviceNode: string, request: AuthRequest, id: string, detail?: LocalizedText): CallResult {
  const service = stage.services.find((candidate) => candidate.node === serviceNode);
  if (!service) throw new Error(`unknown service ${serviceNode}`);
  const evaluation = evaluate(policies, caller, request);
  stage.t.hop(stage.caller, service.node, {
    title: same(request.action),
    detail: detail ?? say('A signed request for {action} on {resource}.', 'Một yêu cầu đã ký cho {action} trên {resource}.', { action: request.action, resource: request.resource }),
    packet: requestPacket(service, request, `${id}-request`),
  });
  const keys = Object.entries(request.context ?? {}).map(([key, value]) => ({ label: key, value }));
  stage.t.hop(service.node, 'iam', {
    duration: 2,
    title: L('Authorize', 'Cấp phép'),
    detail: L('Before doing anything, the service asks for a decision on this exact principal, action, resource and request context.', 'Trước khi làm bất cứ gì, dịch vụ xin một quyết định cho đúng principal, hành động, tài nguyên và ngữ cảnh yêu cầu này.'),
    state: [{ id: 'context', nodeId: 'iam', title: L('Request context', 'Ngữ cảnh yêu cầu'), rows: [{ label: 'principal', value: caller.sessionArn }, { label: 'action', value: request.action }, { label: 'resource', value: request.resource }, ...Object.entries(caller.tags).map(([key, value]) => ({ label: `aws:PrincipalTag/${key}`, value })), ...keys] }],
  });
  const allowed = evaluation.decision === 'allow';
  stage.t.local('iam', {
    duration: 1,
    status: allowed ? 'success' : 'error',
    title: allowed ? L('Allowed', 'Được phép') : evaluation.decision === 'explicit-deny' ? L('Explicit deny', 'Explicit deny') : L('Implicit deny', 'Implicit deny'),
    detail: REASON_TEXT[evaluation.reason],
    state: [evaluationPanel(evaluation)],
  });
  stage.t.hop('iam', service.node, { duration: 2, title: allowed ? same('Allow') : same('Deny'), detail: allowed ? L('The service may go ahead.', 'Dịch vụ được phép tiếp tục.') : L('The service must refuse. It does not touch the resource.', 'Dịch vụ phải từ chối. Nó không đụng tới tài nguyên.') });
  const message = allowed ? undefined : deniedMessage(caller, request, evaluation);
  stage.t.hop(service.node, stage.caller, {
    status: allowed ? 'success' : 'error',
    title: allowed ? same('200 OK') : same('403 AccessDenied'),
    detail: allowed ? L('The call succeeds.', 'Lời gọi thành công.') : say('The caller gets AccessDenied: {message}', 'Bên gọi nhận AccessDenied: {message}', { message: message ?? '' }),
    packet: {
      id: `${id}-response`,
      summary: allowed ? 'HTTP/1.1 200 OK' : 'HTTP/1.1 403 Forbidden (AccessDenied)',
      tone: 'http',
      layers: [{ name: 'HTTP', summary: allowed ? '200 OK' : '403 Forbidden', fields: allowed ? [{ name: 'Status', value: '200 OK' }] : [{ name: 'Code', value: 'AccessDenied' }, { name: 'Message', value: message ?? '' }] }],
    },
  });
  return { evaluation, ...(message ? { message } : {}) };
}

export function finish(stage: IamStage, outcome: Trace['outcome'], facts?: Trace['facts']): Trace {
  return stage.t.build(outcome, facts);
}
