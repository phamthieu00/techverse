import { L, same, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type Label, type StatePanel, type StepStatus, type Trace, type TraceBuilder, type TraceLink, type TraceNode } from '@techverse/lab-engine';
import { say } from '../../text';
import { REGION, statementApplies, type AuthRequest, type Caller, type Policy, type Statement } from './policy';

/**
 * A deterministic model of a request inside an AWS organization, built on the
 * statement matching of `policy.ts`:
 *
 *   - service control policies are checked in the caller's account, resource
 *     control policies in the account that owns the resource, and each needs an
 *     Allow at every level from the root to the account and a Deny at none;
 *   - neither touches the management account;
 *   - within one account, an identity policy or a resource policy is enough;
 *     across accounts both sides must allow;
 *   - a trust policy always has to name the caller. Naming an account
 *     delegates the choice to that account's identity policies;
 *   - a role named in a trust policy is stored by its unique ID, so a role that
 *     was deleted and created again is a stranger.
 */

export const ORG_ID = 'o-a1b2c3d4e5';
export const FULL_ACCESS: Policy = { id: 'p-FullAWSAccess', name: 'FullAWSAccess', kind: 'scp', statements: [{ effect: 'Allow', actions: ['*'], resources: ['*'] }] };

/** The root, one OU or one account, with the policies attached to it. `RCPFullAWSAccess` is implied: it cannot be detached. */
export interface OrgLevel {
  name: string;
  scps: Policy[];
  rcps?: Policy[];
}

export interface Account {
  id: string;
  name: string;
  orgId?: string;
  management?: boolean;
  /** From the root down to the account itself. Empty for an account outside the organization. */
  levels: OrgLevel[];
}

/** A role session, or an AWS service calling on its own behalf (no account, no identity policy). */
export interface Party extends Caller {
  account?: Account;
  /** The unique ID that trust policies store, such as `AROA…`. */
  roleId?: string;
  identity: Policy[];
  boundary?: Policy;
}

export interface Target {
  arn: string;
  account: Account;
  /** Bucket policy or role trust policy. */
  policy?: Policy;
}

export type GateId = 'scp' | 'identity' | 'boundary' | 'rcp' | 'resource' | 'trust';
/** `silent` is an implicit deny; `skipped` means that this kind of policy does not apply here. */
export type GateVerdict = 'allow' | 'deny' | 'silent' | 'skipped';

export interface Gate {
  id: GateId;
  verdict: GateVerdict;
  /** The policy that decided, or the level where an Allow is missing. */
  by?: string;
}

export interface Verdict {
  allowed: boolean;
  crossAccount: boolean;
  /** What the caller's account said, and what the resource's account said. */
  near: Gate[];
  far: Gate[];
  /** The gate that decided against the request. */
  failed?: Gate;
}

function withOrgContext(party: Party, request: AuthRequest): AuthRequest {
  return {
    ...request,
    context: {
      ...(party.account ? { 'aws:PrincipalAccount': party.account.id, 'aws:PrincipalIsAWSService': 'false' } : { 'aws:PrincipalIsAWSService': 'true' }),
      ...(party.account?.orgId ? { 'aws:PrincipalOrgID': party.account.orgId } : {}),
      ...request.context,
    },
  };
}

/** Does the `Principal` element cover this caller, and does it do so by name or through its account? */
function principalMatch(statement: Statement, party: Party): 'direct' | 'account' | undefined {
  const principal = statement.principal ?? '*';
  if (principal === '*' || principal === party.sessionArn || principal === party.roleArn) return 'direct';
  if (party.roleId !== undefined && principal === party.roleId) return 'direct';
  if (party.account && principal === accountPrincipal(party.account.id)) return 'account';
  return undefined;
}

export const accountPrincipal = (id: string) => `arn:aws:iam::${id}:root`;

const label = (policy: Policy, statement: Statement) => (statement.sid ? `${policy.name} · ${statement.sid}` : policy.name);

/** Identity policies, a boundary, or the policies attached to one level. */
function weigh(policies: Policy[], party: Party, request: AuthRequest): { verdict: 'allow' | 'deny' | 'silent'; by?: string } {
  const applying = policies.flatMap((policy) => policy.statements.filter((statement) => statementApplies(policy, statement, party, request)).map((statement) => ({ policy, statement })));
  const deny = applying.find(({ statement }) => statement.effect === 'Deny');
  if (deny) return { verdict: 'deny', by: label(deny.policy, deny.statement) };
  const allow = applying.find(({ statement }) => statement.effect === 'Allow');
  return allow ? { verdict: 'allow', by: label(allow.policy, allow.statement) } : { verdict: 'silent' };
}

function scpGate(party: Party, request: AuthRequest): Gate {
  const account = party.account;
  if (!account || account.management || account.levels.length === 0) return { id: 'scp', verdict: 'skipped' };
  const levels = account.levels.map((level) => ({ level, result: weigh(level.scps, party, request) }));
  const denied = levels.find(({ result }) => result.verdict === 'deny');
  if (denied) return { id: 'scp', verdict: 'deny', by: `${denied.result.by ?? ''} @ ${denied.level.name}` };
  const silent = levels.find(({ result }) => result.verdict === 'silent');
  if (silent) return { id: 'scp', verdict: 'silent', by: silent.level.name };
  return { id: 'scp', verdict: 'allow' };
}

function rcpGate(target: Target, party: Party, request: AuthRequest): Gate {
  const attached = target.account.management ? [] : target.account.levels.flatMap((level) => (level.rcps ?? []).map((policy) => ({ level, policy })));
  if (attached.length === 0) return { id: 'rcp', verdict: 'skipped' };
  for (const { level, policy } of attached) {
    const result = weigh([policy], party, request);
    if (result.verdict === 'deny') return { id: 'rcp', verdict: 'deny', by: `${result.by ?? ''} @ ${level.name}` };
  }
  return { id: 'rcp', verdict: 'allow', by: 'RCPFullAWSAccess' };
}

function targetGate(target: Target, party: Party, request: AuthRequest): { gate: Gate; direct: boolean } {
  const policy = target.policy;
  const id: GateId = policy?.kind === 'trust' ? 'trust' : 'resource';
  if (!policy) return { gate: { id, verdict: 'skipped' }, direct: false };
  // The principal is matched here, so the statement matcher sees a policy without one.
  const applying = policy.statements
    .map((statement) => ({ statement, match: principalMatch(statement, party) }))
    .filter(({ statement, match }) => match !== undefined && statementApplies({ ...policy, kind: 'identity' }, statement, party, request));
  const deny = applying.find(({ statement }) => statement.effect === 'Deny');
  if (deny) return { gate: { id, verdict: 'deny', by: label(policy, deny.statement) }, direct: false };
  const allow = applying.find(({ match }) => match === 'direct') ?? applying[0];
  if (!allow) return { gate: { id, verdict: 'silent', by: policy.name }, direct: false };
  return { gate: { id, verdict: 'allow', by: label(policy, allow.statement) }, direct: allow.match === 'direct' };
}

export function authorize(party: Party, target: Target, original: AuthRequest): Verdict {
  const request = withOrgContext(party, original);
  const crossAccount = party.account === undefined || party.account.id !== target.account.id;
  const scp = scpGate(party, request);
  const identity: Gate = party.account ? { id: 'identity', ...weigh(party.identity, party, request) } : { id: 'identity', verdict: 'skipped' };
  const boundary: Gate = party.boundary ? { id: 'boundary', ...weigh([party.boundary], party, request) } : { id: 'boundary', verdict: 'skipped' };
  const rcp = rcpGate(target, party, request);
  const { gate: resource, direct } = targetGate(target, party, request);
  const near = [scp, identity, boundary];
  const far = [rcp, resource];
  const verdict = (failed?: Gate): Verdict => ({ allowed: failed === undefined, crossAccount, near, far, ...(failed ? { failed } : {}) });

  const denied = [...near, ...far].find((gate) => gate.verdict === 'deny');
  if (denied) return verdict(denied);
  if (scp.verdict === 'silent') return verdict(scp);
  if (boundary.verdict === 'silent') return verdict(boundary);
  const granted = resource.verdict === 'allow';
  if (resource.id === 'trust') {
    if (!granted) return verdict(resource);
    // Same account and named directly: the trust policy is enough on its own.
    return !crossAccount && direct ? verdict() : verdict(identity.verdict === 'silent' ? identity : undefined);
  }
  if (!party.account) return verdict(granted ? undefined : resource);
  if (!crossAccount) return verdict(granted || identity.verdict === 'allow' ? undefined : identity);
  if (identity.verdict === 'silent') return verdict(identity);
  return verdict(granted ? undefined : { ...resource, verdict: 'silent' });
}

const GATE_WORDING: Record<GateId, string> = {
  scp: 'service control policy',
  identity: 'identity-based policy',
  boundary: 'permissions boundary',
  rcp: 'resource control policy',
  resource: 'resource-based policy',
  trust: 'role trust policy',
};

/** The caller's error text. Inside one account AWS names the kind of policy; a cross-account refusal is printed here in its short form. */
export function refusal(party: Party, request: AuthRequest, verdict: Verdict): string {
  const base = `User: ${party.sessionArn} is not authorized to perform: ${request.action} on resource: ${request.resource}`;
  const failed = verdict.failed;
  if (!failed || verdict.crossAccount) return base;
  if (failed.verdict === 'deny') return `${base} with an explicit deny in ${failed.id === 'identity' ? 'an' : 'a'} ${GATE_WORDING[failed.id]}`;
  return `${base} because no ${GATE_WORDING[failed.id]} allows the ${request.action} action`;
}

// --- Panels and traces --------------------------------------------------------------------

const GATE_LABEL: Record<GateId, LocalizedText> = {
  scp: L('Service control policies', 'Service control policy'),
  identity: L('Identity policies', 'Identity policy'),
  boundary: L('Permissions boundary', 'Permissions boundary'),
  rcp: L('Resource control policies', 'Resource control policy'),
  resource: L('Resource policy', 'Resource policy'),
  trust: L('Role trust policy', 'Trust policy của role'),
};

function gateText(gate: Gate): Label {
  const by = gate.by ?? '';
  switch (gate.verdict) {
    case 'allow':
      return by ? say('allow: {by}', 'cho phép: {by}', { by }) : L('allow at every level', 'cho phép ở mọi cấp');
    case 'deny':
      return `DENY: ${by}`;
    case 'silent':
      return gate.id === 'scp' ? say('no Allow at {by}', 'không có Allow ở {by}', { by }) : L('no statement matches', 'không statement nào khớp');
    case 'skipped':
      return L('none applies', 'không có');
  }
}

export function gatePanel(id: string, nodeId: string, title: LocalizedText, gates: Gate[], failed?: Gate): StatePanel {
  return { id, nodeId, title, rows: gates.map((gate) => ({ label: GATE_LABEL[gate.id], value: gateText(gate), changed: gate.id === failed?.id })) };
}

export interface Actor {
  node: string;
  kind: TraceNode['kind'];
  label: LocalizedText;
  caption: string;
}

export interface OrgStage {
  t: TraceBuilder;
}

/** Callers on the left, the API in the middle, the two accounts' policies on the right. */
export function orgStage(init: { id: string; title: LocalizedText; actors: Actor[]; near: Account; far: Account }): OrgStage {
  const nodes: TraceNode[] = [
    ...init.actors.map((actor, index): TraceNode => ({ id: actor.node, kind: actor.kind, label: actor.label, caption: actor.caption, position: { x: 0, y: 40 + index * 170 } })),
    { id: 'api', kind: 'service', label: L('AWS service endpoint', 'Endpoint của dịch vụ AWS'), caption: `${REGION}`, position: { x: 320, y: 120 } },
    { id: 'near', kind: 'service', label: L('Caller\'s account', 'Tài khoản của bên gọi'), caption: `${init.near.name} · ${init.near.id}`, position: { x: 660, y: 20 } },
    { id: 'far', kind: 'service', label: L('Resource\'s account', 'Tài khoản chứa tài nguyên'), caption: `${init.far.name} · ${init.far.id}`, position: { x: 660, y: 240 } },
  ];
  const links: TraceLink[] = [
    ...init.actors.map((actor): TraceLink => ({ id: `${actor.node}-api`, a: actor.node, b: 'api', label: 'HTTPS · SigV4' })),
    { id: 'api-near', a: 'api', b: 'near', logical: true },
    { id: 'api-far', a: 'api', b: 'far', logical: true },
  ];
  return { t: traceBuilder({ id: init.id, title: init.title, nodes, links, lanes: [...init.actors.map((actor) => actor.node), 'api', 'near', 'far'] }) };
}

const ok = (gates: Gate[]) => gates.every((gate) => gate.verdict === 'allow' || gate.verdict === 'skipped');

export interface CallSpec {
  actor: string;
  party: Party;
  target: Target;
  request: AuthRequest;
  id: string;
  detail: LocalizedText;
  /** What the caller receives when it is allowed. */
  success: LocalizedText;
  /** True when a refusal is what the account owner wants. */
  shouldFail?: boolean;
}

/** One signed call judged on both sides: request, caller's account, resource's account, answer. */
export function orgCall(stage: OrgStage, spec: CallSpec): Verdict {
  const { party, target, request } = spec;
  const verdict = authorize(party, target, request);
  stage.t.hop(spec.actor, 'api', {
    title: same(request.action),
    detail: spec.detail,
    packet: {
      id: `${spec.id}-request`,
      summary: `${request.action} ${request.resource}`,
      tone: 'http',
      layers: [{ name: 'HTTP', summary: request.action, fields: [{ name: 'Caller', value: party.sessionArn }, { name: 'Resource', value: request.resource }, ...Object.entries(request.context ?? {}).map(([name, value]) => ({ name, value }))] }],
    },
  });
  if (verdict.crossAccount) {
    stage.t.hop('api', 'near', {
      duration: 2,
      status: ok(verdict.near) ? 'success' : 'error',
      title: ok(verdict.near) ? L('Caller\'s side: allow', 'Phía bên gọi: cho phép') : L('Caller\'s side: deny', 'Phía bên gọi: từ chối'),
      detail: L('The account that owns the caller is asked first: may this principal ask for this at all? Service control policies, identity policies and a permissions boundary answer.', 'Tài khoản sở hữu bên gọi được hỏi trước: principal này có được phép xin việc này không? Service control policy, identity policy và permissions boundary trả lời.'),
      state: [gatePanel('near', 'near', L('Caller\'s account', 'Tài khoản của bên gọi'), verdict.near, verdict.failed)],
    });
    const far = target.policy === undefined ? [{ id: 'resource', verdict: 'silent' } as Gate] : verdict.far;
    stage.t.hop('api', 'far', {
      duration: 2,
      status: ok(far) ? 'success' : 'error',
      title: ok(far) ? L('Resource\'s side: allow', 'Phía tài nguyên: cho phép') : L('Resource\'s side: deny', 'Phía tài nguyên: từ chối'),
      detail: L('The account that owns the resource decides separately: resource control policies, then the policy on the resource itself. Both answers must be yes.', 'Tài khoản sở hữu tài nguyên quyết định riêng: resource control policy, rồi tới policy trên chính tài nguyên. Cả hai câu trả lời đều phải là có.'),
      state: [gatePanel('far', 'far', L('Resource\'s account', 'Tài khoản chứa tài nguyên'), far, verdict.failed)],
    });
  } else {
    stage.t.hop('api', 'far', {
      duration: 2,
      status: verdict.allowed ? 'success' : 'error',
      title: verdict.allowed ? L('One account: allow', 'Một tài khoản: cho phép') : L('One account: deny', 'Một tài khoản: từ chối'),
      detail: L('Caller and resource live in the same account, so there is one evaluation, and one Allow is enough: from the identity policy or from the resource policy.', 'Bên gọi và tài nguyên ở cùng một tài khoản, nên chỉ có một lần đánh giá, và một Allow là đủ: từ identity policy hoặc từ resource policy.'),
      state: [gatePanel('one', 'far', L('Policies in this account', 'Policy trong tài khoản này'), [...verdict.near, ...verdict.far], verdict.failed)],
    });
  }
  answer(stage, spec, verdict);
  return verdict;
}

/** The answer alone, with every gate in one panel: for scripts of many short requests. */
export function answer(stage: OrgStage, spec: CallSpec, verdict: Verdict, state?: StatePanel[]): void {
  const wanted = verdict.allowed !== (spec.shouldFail ?? false);
  const status: StepStatus = wanted ? 'success' : 'error';
  stage.t.hop('api', spec.actor, {
    status,
    title: verdict.allowed ? same('200 OK') : same('403 AccessDenied'),
    detail: verdict.allowed ? spec.success : same(refusal(spec.party, spec.request, verdict)),
    ...(state ? { state } : {}),
  });
}

export function finishOrg(stage: OrgStage, outcome: Trace['outcome'], facts?: Trace['facts']): Trace {
  return stage.t.build(outcome, facts);
}

/** `arn:aws:iam::<account>:role/<name>` and its session, as one caller. */
export function role(account: Account, name: string, session: string, roleId: string, identity: Policy[], boundary?: Policy): Party {
  return {
    account,
    roleArn: `arn:aws:iam::${account.id}:role/${name}`,
    sessionArn: `arn:aws:sts::${account.id}:assumed-role/${name}/${session}`,
    tags: {},
    roleId,
    identity,
    ...(boundary ? { boundary } : {}),
  };
}

export function assumeRequest(roleArn: string, externalId?: string): AuthRequest {
  return { action: 'sts:AssumeRole', resource: roleArn, ...(externalId ? { context: { 'sts:ExternalId': externalId } } : {}) };
}
