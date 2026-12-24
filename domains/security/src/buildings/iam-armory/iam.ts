import { L, same, type LocalizedText } from '@techverse/i18n';
import { type Packet, type StatePanel, type TraceBuilder, type TraceLink, type TraceNode } from '@techverse/lab-engine';

/**
 * A small, faithful model of AWS-style IAM policy evaluation for one account:
 * identity-based policies plus an optional permissions boundary. No SCPs,
 * resource-based policies or session policies; the lessons say so.
 *
 *   1. An explicit Deny in any applicable policy wins.
 *   2. Otherwise the request needs an Allow from an identity-based policy
 *      AND, if a boundary is attached, an Allow from the boundary.
 *   3. Anything else is an implicit deny.
 *
 * Action names match case-insensitively, resources case-sensitively; both
 * accept the `*` and `?` wildcards.
 */

export const ACCOUNT = '111122223333';
export const REGION = 'eu-west-1';

export type Effect = 'Allow' | 'Deny';

export interface Statement {
  sid: string;
  effect: Effect;
  action: string[];
  resource: string[];
}

export interface Policy {
  name: string;
  statements: Statement[];
}

export interface Principal {
  role: string;
  policies: Policy[];
  boundary?: Policy;
}

export type Decision = 'allow' | 'explicit-deny' | 'implicit-deny';

export interface StatementMatch {
  policy: string;
  layer: 'identity' | 'boundary';
  statement: Statement;
  matches: boolean;
}

export interface Evaluation {
  decision: Decision;
  matches: StatementMatch[];
  identityAllows: boolean;
  /** `null` when no boundary is attached. */
  boundaryAllows: boolean | null;
  deniedBy?: StatementMatch;
}

export function globMatch(pattern: string, value: string, ignoreCase: boolean): boolean {
  const source = pattern
    .split('')
    .map((char) => (char === '*' ? '.*' : char === '?' ? '.' : char.replace(/[.+^${}()|[\]\\]/g, '\\$&')))
    .join('');
  return new RegExp(`^${source}$`, ignoreCase ? 'i' : '').test(value);
}

export function statementMatches(statement: Statement, action: string, resource: string): boolean {
  return statement.action.some((pattern) => globMatch(pattern, action, true)) && statement.resource.some((pattern) => globMatch(pattern, resource, false));
}

export function evaluate(principal: Principal, action: string, resource: string): Evaluation {
  const matches: StatementMatch[] = [
    ...principal.policies.flatMap((policy) => policy.statements.map((statement) => ({ policy: policy.name, layer: 'identity' as const, statement, matches: statementMatches(statement, action, resource) }))),
    ...(principal.boundary
      ? principal.boundary.statements.map((statement) => ({ policy: principal.boundary?.name ?? '', layer: 'boundary' as const, statement, matches: statementMatches(statement, action, resource) }))
      : []),
  ];
  const identityAllows = matches.some((match) => match.layer === 'identity' && match.matches && match.statement.effect === 'Allow');
  const boundaryAllows = principal.boundary ? matches.some((match) => match.layer === 'boundary' && match.matches && match.statement.effect === 'Allow') : null;
  const deniedBy = matches.find((match) => match.matches && match.statement.effect === 'Deny');
  if (deniedBy) return { decision: 'explicit-deny', matches, identityAllows, boundaryAllows, deniedBy };
  const decision: Decision = identityAllows && boundaryAllows !== false ? 'allow' : 'implicit-deny';
  return { decision, matches, identityAllows, boundaryAllows };
}

export function roleArn(role: string): string {
  return `arn:aws:iam::${ACCOUNT}:role/${role}`;
}

export function policyArn(name: string): string {
  return `arn:aws:iam::${ACCOUNT}:policy/${name}`;
}

export function policyDocument(policy: Policy): string {
  return JSON.stringify(
    {
      Version: '2012-10-17',
      Statement: policy.statements.map((statement) => ({
        Sid: statement.sid,
        Effect: statement.effect,
        Action: statement.action.length === 1 ? statement.action[0] : statement.action,
        Resource: statement.resource.length === 1 ? statement.resource[0] : statement.resource,
      })),
    },
    null,
    2,
  );
}

export function describeStatement(statement: Statement): string {
  return `${statement.effect} ${statement.action.join(', ')} on ${statement.resource.join(', ')}`;
}

// --- HTTP shape of an API call -------------------------------------------------------

interface HttpCall {
  method: string;
  host: string;
  path: string;
  service: 's3' | 'iam';
  ok: number;
}

const S3_METHOD: Record<string, [string, number]> = {
  getobject: ['GET', 200],
  putobject: ['PUT', 200],
  deleteobject: ['DELETE', 204],
};

export function httpFor(action: string, resource: string): HttpCall {
  const [service = '', name = ''] = action.split(':');
  if (service === 'iam') {
    const user = resource.split('/').pop() ?? '';
    return { method: 'POST', host: 'iam.amazonaws.com', path: `/?Action=${name}&UserName=${user}`, service: 'iam', ok: 200 };
  }
  const object = resource.replace(/^arn:aws:s3:::/, '');
  const slash = object.indexOf('/');
  const bucket = slash === -1 ? object : object.slice(0, slash);
  const key = slash === -1 ? '' : object.slice(slash + 1);
  const [method, ok] = S3_METHOD[name.toLowerCase()] ?? ['GET', 200];
  return { method, host: `${bucket}.s3.${REGION}.amazonaws.com`, path: `/${key}`, service: 's3', ok };
}

export function statusFor(action: string, resource: string, decision: Decision): number {
  return decision === 'allow' ? httpFor(action, resource).ok : 403;
}

/** The error text the service returns. S3 says only "Access Denied"; IAM names the layer. */
export function denialMessage(principal: Principal, action: string, resource: string, evaluation: Evaluation, session: string): string {
  const call = httpFor(action, resource);
  if (call.service === 's3') return '<Error><Code>AccessDenied</Code><Message>Access Denied</Message></Error>';
  const who = `arn:aws:sts::${ACCOUNT}:assumed-role/${principal.role}/${session}`;
  const because =
    evaluation.decision === 'explicit-deny'
      ? 'with an explicit deny in an identity-based policy'
      : evaluation.identityAllows
        ? `because no permissions boundary allows the ${action} action`
        : `because no identity-based policy allows the ${action} action`;
  return `User: ${who} is not authorized to perform: ${action} on resource: ${resource} ${because}`;
}

// --- Trace pieces -------------------------------------------------------------------

export interface Endpoint {
  label: LocalizedText;
  caption: string;
}

export function iamTopology(workload: Endpoint, target: Endpoint): { nodes: TraceNode[]; links: TraceLink[]; lanes: string[] } {
  return {
    nodes: [
      { id: 'workload', kind: 'process', label: workload.label, caption: workload.caption, position: { x: 0, y: 140 } },
      { id: 'sts', kind: 'service', label: L('Token service (STS)', 'Dịch vụ token (STS)'), caption: 'sts.amazonaws.com', position: { x: 240, y: 0 } },
      { id: 'api', kind: 'storage', label: target.label, caption: target.caption, position: { x: 240, y: 280 } },
      { id: 'evaluator', kind: 'service', label: L('Policy evaluator', 'Bộ đánh giá policy'), caption: 'IAM', position: { x: 480, y: 280 } },
    ],
    links: [
      { id: 'workload-sts', a: 'workload', b: 'sts', label: 'HTTPS' },
      { id: 'workload-api', a: 'workload', b: 'api', label: 'HTTPS · SigV4' },
      { id: 'api-evaluator', a: 'api', b: 'evaluator', label: L('authorize', 'phân quyền'), logical: true },
    ],
    lanes: ['workload', 'sts', 'api', 'evaluator'],
  };
}

const ACCESS_KEY = 'ASIAQ3EXAMPLE7RTLW2K';

/**
 * The pod's projected service-account token is exchanged for role
 * credentials with AssumeRoleWithWebIdentity, as IRSA and other workload
 * identity schemes do.
 */
export function workloadIdentity(t: TraceBuilder, principal: Principal, namespace: string, serviceAccount: string, session: string): void {
  const subject = `system:serviceaccount:${namespace}:${serviceAccount}`;
  t.phase(L('Workload identity', 'Workload identity'));
  t.local('workload', {
    title: L('Read the projected token', 'Đọc token được chiếu vào pod'),
    detail: {
      en: `The kubelet mounts a short-lived JWT for the service account ${serviceAccount} into the pod. Its iss is the cluster's OIDC issuer, its sub is ${subject} and its aud is sts.amazonaws.com. No long-lived access key exists anywhere in the image or the environment.`,
      vi: `Kubelet gắn vào pod một JWT ngắn hạn cho service account ${serviceAccount}. iss của nó là OIDC issuer của cluster, sub là ${subject} và aud là sts.amazonaws.com. Không có access key dài hạn nào nằm trong image hay biến môi trường.`,
    },
    state: [
      {
        id: 'sa-token',
        nodeId: 'workload',
        title: L('Projected service-account token', 'Token service account được chiếu vào'),
        rows: [
          { label: L('path', 'đường dẫn'), value: '/var/run/secrets/eks.amazonaws.com/serviceaccount/token' },
          { label: 'iss', value: 'https://oidc.cluster.example.com' },
          { label: 'sub', value: subject },
          { label: 'aud', value: 'sts.amazonaws.com' },
          { label: L('expires in', 'hết hạn sau'), value: L('86400 s (rotated by the kubelet)', '86400 s (kubelet tự xoay vòng)') },
        ],
      },
    ],
  });
  t.hop('workload', 'sts', {
    duration: 12,
    title: same('AssumeRoleWithWebIdentity'),
    detail: {
      en: `The SDK sends the token to STS and asks for the role ${principal.role}. This call needs no AWS credentials: the signed JWT is the proof of identity.`,
      vi: `SDK gửi token cho STS và xin role ${principal.role}. Lời gọi này không cần thông tin xác thực AWS nào: chính JWT đã ký là bằng chứng danh tính.`,
    },
    packet: {
      id: `${session}-assume`,
      summary: `POST https://sts.amazonaws.com/ Action=AssumeRoleWithWebIdentity RoleArn=${roleArn(principal.role)}`,
      tone: 'tls',
      layers: [
        {
          name: 'HTTP (inside TLS)',
          fields: [
            { name: 'Action', value: 'AssumeRoleWithWebIdentity' },
            { name: 'RoleArn', value: roleArn(principal.role) },
            { name: 'RoleSessionName', value: session },
            { name: 'WebIdentityToken', value: 'eyJhbGciOiJSUzI1NiIs… (projected token)' },
            { name: 'DurationSeconds', value: '3600' },
          ],
        },
      ],
    },
  });
  t.local('sts', {
    status: 'success',
    title: L('Check the trust policy', 'Kiểm tra trust policy'),
    detail: L(
      'STS verifies the JWT against the cluster\'s OIDC keys, then checks the role\'s trust policy: who may assume this role. Only this one service account in this one namespace matches the condition.',
      'STS kiểm tra JWT bằng các khoá OIDC của cluster, rồi kiểm tra trust policy của role: ai được phép assume role này. Chỉ đúng service account này trong đúng namespace này khớp với điều kiện.',
    ),
    state: [
      {
        id: 'trust-policy',
        nodeId: 'sts',
        title: L('Trust policy of the role', 'Trust policy của role'),
        rows: [
          { label: 'Principal.Federated', value: `arn:aws:iam::${ACCOUNT}:oidc-provider/oidc.cluster.example.com` },
          { label: 'Action', value: 'sts:AssumeRoleWithWebIdentity' },
          { label: 'Condition sub', value: `StringEquals ${subject} ✓`, changed: true },
          { label: 'Condition aud', value: 'StringEquals sts.amazonaws.com ✓', changed: true },
        ],
      },
    ],
  });
  t.hop('sts', 'workload', {
    duration: 12,
    title: L('Temporary credentials', 'Thông tin xác thực tạm thời'),
    detail: L(
      'STS returns an access key, a secret key and a session token that expire in one hour. Keys that start with ASIA are temporary; the SDK refreshes them on its own before they run out.',
      'STS trả về access key, secret key và session token, hết hạn sau một giờ. Key bắt đầu bằng ASIA là key tạm thời; SDK tự làm mới chúng trước khi hết hạn.',
    ),
    packet: {
      id: `${session}-credentials`,
      summary: `Credentials AccessKeyId=${ACCESS_KEY} (expires in 3600 s)`,
      tone: 'tls',
      layers: [
        {
          name: 'AssumeRoleWithWebIdentityResult',
          fields: [
            { name: 'AccessKeyId', value: ACCESS_KEY },
            { name: 'SecretAccessKey', value: '(secret)' },
            { name: 'SessionToken', value: '(opaque, about 1 KB)' },
            { name: 'AssumedRoleUser', value: `arn:aws:sts::${ACCOUNT}:assumed-role/${principal.role}/${session}` },
          ],
        },
      ],
    },
  });
}

function evaluationPanel(evaluation: Evaluation): StatePanel {
  const mark = (match: StatementMatch) => (match.matches ? (match.statement.effect === 'Deny' ? 'DENY' : 'ALLOW') : '—');
  return {
    id: 'evaluation',
    nodeId: 'evaluator',
    title: L('Statements that apply', 'Các statement được xét'),
    columns: ['policy', 'statement', L('match', 'khớp')],
    rows: [
      ...evaluation.matches.map((match) => [`${match.layer === 'boundary' ? 'boundary ' : ''}${match.policy}`, `${match.statement.sid}: ${describeStatement(match.statement)}`, mark(match)]),
      [L('identity allows', 'identity policy cho phép'), evaluation.identityAllows ? L('yes', 'có') : L('no', 'không'), ''],
      [L('boundary allows', 'boundary cho phép'), evaluation.boundaryAllows === null ? L('no boundary', 'không có boundary') : evaluation.boundaryAllows ? L('yes', 'có') : L('no', 'không'), ''],
      [L('decision', 'quyết định'), evaluation.decision, evaluation.decision === 'allow' ? '✓' : '✗'],
    ],
  };
}

const DECISION_TEXT: Record<Decision, LocalizedText> = {
  allow: L('Allowed: an identity policy allows it, nothing denies it, and the boundary (if any) allows it too.', 'Được phép: một identity policy cho phép, không gì từ chối, và boundary (nếu có) cũng cho phép.'),
  'explicit-deny': L('Explicit deny: a matching Deny statement wins over every Allow.', 'Explicit deny: một statement Deny khớp sẽ thắng mọi Allow.'),
  'implicit-deny': L('Implicit deny: nothing denied it, but the Allows it needs are missing.', 'Implicit deny: không có gì từ chối, nhưng thiếu những Allow cần thiết.'),
};

export interface ApiCall {
  id: string;
  action: string;
  resource: string;
  detail: LocalizedText;
}

/** One signed API call, judged by the evaluator. Returns the evaluation and the HTTP status. */
export function apiCall(t: TraceBuilder, principal: Principal, call: ApiCall, session: string, first: boolean): { evaluation: Evaluation; status: number } {
  const http = httpFor(call.action, call.resource);
  const evaluation = evaluate(principal, call.action, call.resource);
  const status = statusFor(call.action, call.resource, evaluation.decision);
  const packet: Packet = {
    id: `${call.id}-request`,
    summary: `${http.method} https://${http.host}${http.path}`,
    tone: 'tls',
    layers: [
      {
        name: 'HTTP (inside TLS)',
        fields: [
          { name: 'Request', value: `${http.method} ${http.path} HTTP/1.1` },
          { name: 'Host', value: http.host },
          {
            name: 'Authorization',
            value: `AWS4-HMAC-SHA256 Credential=${ACCESS_KEY}/20261223/${http.service === 'iam' ? 'us-east-1' : REGION}/${http.service}/aws4_request, SignedHeaders=host;x-amz-date;x-amz-security-token, Signature=…`,
            note: L('Signature Version 4: an HMAC over the request made with the secret key, which itself never leaves the pod.', 'Signature Version 4: một HMAC trên yêu cầu, tạo bằng secret key, còn bản thân secret key không bao giờ rời khỏi pod.'),
          },
          { name: 'X-Amz-Security-Token', value: '(session token)' },
        ],
      },
    ],
  };
  t.hop('workload', 'api', { duration: 10, wait: first ? 0 : 120, title: same(call.action), detail: call.detail, packet });
  t.hop('api', 'evaluator', {
    duration: 1,
    title: L('Request context', 'Ngữ cảnh yêu cầu'),
    detail: {
      en: `After checking the SigV4 signature, the service asks: may assumed-role/${principal.role} perform ${call.action} on ${call.resource}?`,
      vi: `Sau khi kiểm tra chữ ký SigV4, service hỏi: assumed-role/${principal.role} có được thực hiện ${call.action} trên ${call.resource} không?`,
    },
  });
  t.local('evaluator', {
    status: evaluation.decision === 'allow' ? 'success' : 'error',
    title: same(evaluation.decision),
    detail: DECISION_TEXT[evaluation.decision],
    state: [evaluationPanel(evaluation)],
  });
  t.hop('evaluator', 'api', { duration: 1, title: same(evaluation.decision === 'allow' ? 'allow' : 'deny'), detail: L('The service enforces the decision.', 'Service thực thi quyết định.') });
  t.hop('api', 'workload', {
    duration: 10,
    title: same(status === 403 ? '403 AccessDenied' : `${status} ${status === 204 ? 'No Content' : 'OK'}`),
    detail: status === 403
      ? L('The caller learns only that access was denied. Which statement decided it is recorded in the audit log, not sent back.', 'Bên gọi chỉ biết là bị từ chối truy cập. Statement nào quyết định điều đó được ghi vào audit log chứ không gửi lại.')
      : L('The call succeeds.', 'Lời gọi thành công.'),
    packet: {
      id: `${call.id}-response`,
      summary: `HTTP/1.1 ${status}`,
      tone: 'http',
      layers: [{ name: 'HTTP', fields: [{ name: 'Status', value: String(status) }, ...(status === 403 ? [{ name: 'Body', value: denialMessage(principal, call.action, call.resource, evaluation, session) }] : [])] }],
    },
  });
  return { evaluation, status };
}
