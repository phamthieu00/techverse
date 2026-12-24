import { describe, expect, test } from 'vitest';
import type { UnitContent } from '@techverse/domain-contracts';
import { defaultLabConfig, type LabConfig, type LabDefinition } from '@techverse/lab-engine';
import { content } from './index';
import { callByName, describePolicy, judge, PODS, storefrontEgress, TO_DNS, TO_LOCAL_DNS, TO_ORDERS, type NetworkPolicy } from './network-policy';
import { admissionError, effectiveUid, podSecurity, RESTRICTED, startContainer, type PodSpec } from './pod-security';
import { authorize, bind, canIList, EDIT_RULES, forbiddenMessage, STOREFRONT, VIEW_RULES, type ApiRequest } from './rbac';
import { BRANCH_BUILD, LOOSE_POLICY, PUBLISHED, RELEASE_POLICY, TAG_MOVED, verifyImage, REPOSITORY, DIGEST } from './signatures';

const ID = 'security.container-ramparts';

function unit(name: string): UnitContent {
  const found = content.units[`${ID}.${name}`];
  if (!found) throw new Error(`missing unit ${name}`);
  return found;
}

const pod = (changes: Partial<PodSpec> = {}): PodSpec => ({ name: 'web-1', namespace: 'shop', container: 'web', imageUser: '', security: {}, emptyDirs: [], ...changes });

describe('pod security', () => {
  test('restricted names every missing field, in the order of the real message', () => {
    expect(admissionError('restricted', pod())).toBe(
      'pods "web-1" is forbidden: violates PodSecurity "restricted:latest": allowPrivilegeEscalation != false (container "web" must set securityContext.allowPrivilegeEscalation=false), unrestricted capabilities (container "web" must set securityContext.capabilities.drop=["ALL"]), runAsNonRoot != true (pod or container "web" must set securityContext.runAsNonRoot=true), seccompProfile (pod or container "web" must set securityContext.seccompProfile.type to "RuntimeDefault" or "Localhost")',
    );
    expect(podSecurity('restricted', pod({ security: RESTRICTED }))).toEqual([]);
  });

  test('baseline accepts a root container and refuses a privileged one', () => {
    expect(podSecurity('baseline', pod())).toEqual([]);
    expect(podSecurity('baseline', pod({ hostPID: true, security: { privileged: true } })).map((violation) => violation.reason)).toEqual(['host namespaces', 'privileged']);
    expect(podSecurity('privileged', pod({ hostPID: true, security: { privileged: true } }))).toEqual([]);
  });

  test('restricted does not ask for a read-only root filesystem', () => {
    expect(podSecurity('restricted', pod({ security: { ...RESTRICTED, readOnlyRootFilesystem: false } }))).toEqual([]);
  });

  test('the kubelet verifies numbers, not names, and runAsUser wins over the image', () => {
    const start = (imageUser: string, security: PodSpec['security']) => startContainer(pod({ imageUser, security }));
    expect(start('', { runAsNonRoot: true }).error).toContain('container has runAsNonRoot and image will run as root (pod: "web-1_shop(');
    expect(start('0', { runAsNonRoot: true }).status).toBe('CreateContainerConfigError');
    expect(start('node', { runAsNonRoot: true }).error).toContain('image has non-numeric user (node), cannot verify user is non-root');
    expect(start('node', {})).toEqual({ status: 'Running', uid: 1000 });
    expect(start('1000', { runAsNonRoot: true }).status).toBe('Running');
    expect(start('', { runAsNonRoot: true, runAsUser: 1000 })).toEqual({ status: 'Running', uid: 1000 });
    expect(start('1000', { runAsNonRoot: true, runAsUser: 0 }).error).toContain("container's runAsUser breaks non-root policy");
    expect(effectiveUid(pod())).toBe(0);
  });

  test('a read-only disk needs an emptyDir on the path that is written', () => {
    const readOnly = (emptyDirs: string[]) => startContainer(pod({ security: { readOnlyRootFilesystem: true }, writesTo: '/tmp/cache', emptyDirs })).status;
    expect([readOnly([]), readOnly(['/tm']), readOnly(['/var/cache']), readOnly(['/tmp'])]).toEqual(['CrashLoopBackOff', 'CrashLoopBackOff', 'CrashLoopBackOff', 'Running']);
  });
});

describe('RBAC', () => {
  const secrets: ApiRequest = { verb: 'list', group: '', resource: 'secrets', namespace: 'shop' };

  test('edit reads Secrets, view does not, and a RoleBinding ends at its namespace', () => {
    expect(authorize([bind('edit', EDIT_RULES)], STOREFRONT, secrets)).toBe(true);
    expect(authorize([bind('view', VIEW_RULES)], STOREFRONT, secrets)).toBe(false);
    expect(authorize([bind('edit', EDIT_RULES)], STOREFRONT, { ...secrets, namespace: 'payments' })).toBe(false);
    expect(authorize([bind('edit', EDIT_RULES)], 'system:anonymous', secrets)).toBe(false);
  });

  test('resourceNames limits get to one object and never matches a create or a plain list', () => {
    const one = [bind('one', [{ apiGroups: [''], resources: ['configmaps'], resourceNames: ['flags'], verbs: ['*'] }])];
    const request = (verb: string, name?: string): ApiRequest => ({ verb, group: '', resource: 'configmaps', namespace: 'shop', ...(name === undefined ? {} : { name }) });
    expect([request('get', 'flags'), request('get', 'other'), request('list'), request('create')].map((entry) => authorize(one, STOREFRONT, entry))).toEqual([true, false, false, false]);
  });

  test('messages and tables read like kubectl', () => {
    expect(forbiddenMessage(STOREFRONT, secrets)).toBe('secrets is forbidden: User "system:serviceaccount:shop:storefront" cannot list resource "secrets" in API group "" in the namespace "shop"');
    expect(canIList([bind('view', VIEW_RULES)], STOREFRONT, 'shop')).toContainEqual(expect.stringMatching(/^deployments\.apps +\[\] +\[\] +\[get list watch\]$/));
  });
});

describe('NetworkPolicy', () => {
  const connect = (policies: NetworkPolicy[], enforced = true) => judge({ enforced, policies }, { from: PODS.storefront, to: PODS.orders, protocol: 'TCP', port: 8080 });
  const denyAll: NetworkPolicy = { name: 'deny', namespace: 'shop', podSelector: {}, policyTypes: ['Ingress', 'Egress'] };

  test('everything is open until a policy selects the pod, and policies add up', () => {
    expect(connect([]).allowed).toBe(true);
    expect(connect([denyAll]).allowed).toBe(false);
    expect(connect([denyAll], false).allowed).toBe(true);
    expect(connect([denyAll, storefrontEgress([TO_ORDERS])])).toMatchObject({ allowed: false, egress: { allowed: true }, ingress: { allowed: false } });
    const admit: NetworkPolicy = { name: 'orders-ingress', namespace: 'shop', podSelector: PODS.orders.labels, policyTypes: ['Ingress'], ingress: [{ peers: [{ podSelector: PODS.storefront.labels }], ports: [] }] };
    expect(connect([denyAll, storefrontEgress([TO_ORDERS]), admit]).allowed).toBe(true);
  });

  test('a podSelector alone looks in its own namespace, and two peers mean "or"', () => {
    const order = (egress: Parameters<typeof storefrontEgress>[0]) => callByName({ enforced: true, policies: [storefrontEgress(egress)] }, PODS.storefront, PODS.orders, 8080);
    expect(order([TO_ORDERS])).toBe('no-dns');
    expect(order([TO_ORDERS, TO_LOCAL_DNS])).toBe('no-dns');
    expect(order([TO_ORDERS, TO_DNS])).toBe('ok');
    expect(order([TO_DNS])).toBe('timeout');
    const [both] = TO_DNS.peers;
    const split = { ...TO_DNS, peers: [{ namespaceSelector: both?.namespaceSelector ?? {} }, { podSelector: both?.podSelector ?? {} }] };
    expect(order([TO_ORDERS, split])).toBe('ok');
  });

  test('an address range matches addresses outside the cluster', () => {
    const out = (cidr: string) => judge({ enforced: true, policies: [storefrontEgress([{ peers: [{ cidr }], ports: [] }])] }, { from: PODS.storefront, to: PODS.internet, protocol: 'TCP', port: 443 }).allowed;
    expect([out('203.0.113.0/24'), out('198.51.100.0/24')]).toEqual([true, false]);
  });

  test('describe prints an empty rule list as isolation', () => {
    expect(describePolicy({ ...denyAll, ingress: [], egress: [] })).toContain('    <none> (Selected pods are isolated for egress connectivity)');
    expect(describePolicy(storefrontEgress([TO_DNS]))).toEqual(expect.arrayContaining(['  Not affecting ingress traffic', '    To Port: 53/UDP', '      NamespaceSelector: kubernetes.io/metadata.name=kube-system', '      PodSelector: k8s-app=kube-dns']));
  });
});

test('signatures: the digest must be signed, and by the expected workflow', () => {
  const image = `${REPOSITORY}:2.5.0`;
  expect(verifyImage(PUBLISHED, RELEASE_POLICY, image)).toEqual({ digest: DIGEST.release, admitted: true, pinned: `${REPOSITORY}@${DIGEST.release}` });
  expect(verifyImage(TAG_MOVED, RELEASE_POLICY, image).error).toBe('no signatures found');
  expect(verifyImage(TAG_MOVED, RELEASE_POLICY, `${REPOSITORY}@${DIGEST.release}`).admitted).toBe(true);
  expect(verifyImage(BRANCH_BUILD, LOOSE_POLICY, image).admitted).toBe(true);
  expect(verifyImage(BRANCH_BUILD, RELEASE_POLICY, image).error).toContain('none of the expected identities matched what was in the certificate, got subjects [https://github.com/example-org/storefront/.github/workflows/preview.yml@refs/heads/try-new-cart]');
  expect(verifyImage(PUBLISHED, { ...RELEASE_POLICY, issuer: 'https://gitlab.com' }, image).admitted).toBe(false);
});

describe('three gates', () => {
  const viz = unit('three-gates');
  if (viz.kind !== 'visualization') throw new Error('not a visualization');
  const facts = Object.fromEntries(viz.scenarios.map((scenario) => [scenario.id, scenario.build().facts]));

  test('admission: each stage fails in its own place, and the last one runs', () => {
    expect(facts.admission).toEqual({ violations: 4, warned: 'Running', enforced: 'FailedCreate', 'root-image': 'CreateContainerConfigError', 'named-user': 'CreateContainerConfigError', 'read-only': 'CrashLoopBackOff', hardened: 'Running' });
  });

  test('token: the application keeps working while the intruder loses ground', () => {
    expect(facts.token).toEqual({
      'wildcard:get-configmaps': 'allowed',
      'wildcard:list-secrets': 'allowed',
      'wildcard:create-pods': 'allowed',
      'wildcard:list-secrets@payments': 'forbidden',
      'read-only:list-secrets': 'allowed',
      'read-only:create-pods': 'forbidden',
      'scoped:get-configmaps': 'allowed',
      'scoped:list-secrets': 'forbidden',
      'scoped:create-pods': 'forbidden',
      'no-token:list-secrets': 'forbidden',
    });
  });

  test('signature: only the release from the release workflow gets through the strict policy', () => {
    expect(facts.signature).toMatchObject({ release: true, moved: false, 'branch-loose': true, 'branch-strict': false, 'moved-error': 'no signatures found' });
  });
});

describe('harden the namespace', () => {
  const found = unit('harden-namespace');
  if (found.kind !== 'lab') throw new Error('not a lab');
  const lab: LabDefinition = found.lab;
  const run = (config: Partial<LabConfig>) => {
    const merged = { ...defaultLabConfig(lab), ...config } as LabConfig;
    const trace = lab.simulate(merged);
    const checks = Object.fromEntries(lab.evaluate(trace, merged).map((check) => [check.id, check.passed]));
    expect(trace.outcome.ok).toBe(Object.values(checks).every(Boolean));
    return checks;
  };
  const GOOD = { user: '1000', context: 'restricted', rootfs: 'read-only-tmp', namespace: 'baseline', rbac: 'none', network: 'orders-dns' };
  const failing = (config: Partial<LabConfig>) =>
    Object.entries(run({ ...GOOD, ...config }))
      .filter(([, passed]) => !passed)
      .map(([id]) => id);

  test('the defaults work for customers and leave everything open', () => {
    expect(run({})).toEqual({ runs: true, order: true, container: false, api: false, network: false, namespace: false });
  });

  test('each tempting value breaks what it should', () => {
    expect(failing({})).toEqual([]);
    expect(failing({ user: 'none' })).toEqual(['runs', 'container']);
    expect(failing({ user: 'node' })).toEqual(['runs', 'container']);
    expect(failing({ user: 'node', context: 'restricted-uid' })).toEqual([]);
    expect(failing({ context: 'nonroot' })).toEqual(['container']);
    expect(failing({ rootfs: 'writable' })).toEqual(['container']);
    expect(failing({ rootfs: 'read-only' })).toEqual(['runs', 'container']);
    expect(failing({ namespace: 'warn' })).toEqual(['namespace']);
    expect(failing({ namespace: 'restricted' })).toEqual(['namespace']);
    expect(failing({ rbac: 'edit' })).toEqual(['api']);
    expect(failing({ rbac: 'view' })).toEqual(['api']);
    expect(failing({ network: 'ingress' })).toEqual(['network']);
    expect(failing({ network: 'orders' })).toEqual(['order']);
  });

  test('enforcing restricted refuses a pod that is not ready, and the old one keeps serving', () => {
    const trace = lab.simulate({ ...defaultLabConfig(lab), namespace: 'restricted' });
    expect(trace.facts).toMatchObject({ running: false, order: 'ok', 'printer-restarts': false, 'debug-refused': true });
    expect(JSON.stringify(trace.steps)).toContain('violates PodSecurity \\"restricted:latest\\"');
  });

  test('of all combinations, only these pass', () => {
    const values = Object.fromEntries(lab.params.map((param) => [param.id, param.kind === 'select' ? param.options.map((option) => option.value) : []]));
    const combinations = Object.entries(values).reduce<LabConfig[]>((all, [id, options]) => all.flatMap((config) => options.map((value) => ({ ...config, [id]: value }))), [{}]);
    expect(combinations).toHaveLength(3 * 4 * 3 * 4 * 3 * 4);
    const passing = combinations.filter((config) => lab.simulate(config).outcome.ok).map((config) => Object.values(config).join(' '));
    expect(passing).toEqual([
      'none restricted-uid read-only-tmp baseline none orders-dns',
      'node restricted-uid read-only-tmp baseline none orders-dns',
      '1000 restricted read-only-tmp baseline none orders-dns',
      '1000 restricted-uid read-only-tmp baseline none orders-dns',
    ]);
  });
});

describe('the policy that changes nothing', () => {
  const found = unit('paper-policy');
  if (found.kind !== 'challenge') throw new Error('not a challenge');
  const challenge = found.challenge;
  const facts = (fix: string) => {
    const { 'db-open': db, 'internet-open': internet, order, payment } = challenge.attempt(fix).trace.facts ?? {};
    return [db, internet, order, payment];
  };

  test('the symptom: the tester gets through and nothing else is wrong', () => {
    expect(challenge.symptom().facts).toEqual({ 'db-open': true, 'internet-open': true, order: 'ok', payment: 'ok' });
  });

  test('only enforcement together with a working DNS rule solves it', () => {
    expect(challenge.fixes.filter((fix) => challenge.attempt(fix.id).solved).map((fix) => fix.id)).toEqual(['enforce-dns']);
    expect(facts('deny-all')).toEqual([true, true, 'ok', 'ok']);
    expect(facts('token')).toEqual([true, true, 'ok', 'ok']);
    expect(facts('enforce')).toEqual([false, false, 'no-dns', 'ok']);
    expect(facts('enforce-local-dns')).toEqual([false, false, 'no-dns', 'ok']);
    expect(facts('enforce-dns')).toEqual([false, false, 'ok', 'ok']);
  });

  test('diagnostics are computed from the model', () => {
    const output = (id: string) => String(challenge.diagnostics.find((diagnostic) => diagnostic.id === id)?.run());
    expect(output('probe')).toContain('10.244.2.17 (10.244.2.17:5432) open');
    expect(output('policies')).toMatch(/payments +ledger-db-ingress +app=ledger-db +121d/);
    expect(output('describe')).toContain('To Port: 8080/TCP');
    expect(output('describe')).not.toContain('53/UDP');
    expect(output('plugin')).toMatch(/kube-flannel-ds[\s\S]*\nfalse$/);
    expect(output('dns')).toContain('No resources found in shop namespace.');
    expect(output('rbac')).toMatch(/configmaps +\[\] +\[storefront-flags\] +\[get watch\]/);
  });
});
