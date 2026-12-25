import { describe, expect, test } from 'vitest';
import { defaultLabConfig, type LabConfig } from '@techverse/lab-engine';
import { ciTrustOpen } from './ci-trust-challenge';
import { aftermath, STS_AUDIENCE, trusts, validateAssertion, type Assertion, type ServiceProvider } from './federation';
import { ciFederation, LOOSE, samlLogin } from './federation-scenarios';
import { offboardingLab } from './offboarding-lab';

function run(config: Partial<LabConfig>) {
  const merged = { ...defaultLabConfig(offboardingLab), ...config } as LabConfig;
  const trace = offboardingLab.simulate(merged);
  return { trace, failed: offboardingLab.evaluate(trace, merged).filter((check) => !check.passed).map((check) => check.id) };
}

const GOOD = { provisioning: 'scim', onLeave: 'revoke', sessionHours: 12, groups: 'authoritative', elevationHours: 4, breakGlass: 'local' };

describe('federation model', () => {
  const assertion: Assertion = { issuer: 'idp', signedBy: 'cert', audience: 'app', notBefore: 100, notOnOrAfter: 400, inResponseTo: 'r1' };
  const sp: ServiceProvider = { issuer: 'idp', certificate: 'cert', entityId: 'app', skew: 60, pendingRequest: 'r1' };

  test('assertion checks', () => {
    expect(validateAssertion(assertion, sp, 40)).toBe('ok');
    expect(validateAssertion(assertion, sp, 39)).toBe('not-yet-valid');
    expect(validateAssertion(assertion, sp, 459)).toBe('ok');
    expect(validateAssertion(assertion, sp, 460)).toBe('expired');
    expect(validateAssertion({ ...assertion, audience: 'other' }, sp, 200)).toBe('wrong-audience');
    expect(validateAssertion({ ...assertion, signedBy: 'old' }, sp, 200)).toBe('bad-signature');
    expect(validateAssertion({ ...assertion, inResponseTo: 'r2' }, sp, 200)).toBe('unsolicited');
  });

  test('StringEquals does not expand wildcards, StringLike does', () => {
    const token = { aud: STS_AUDIENCE, sub: 'repo:shop-example-labs/x:ref:refs/heads/main' };
    expect(trusts(LOOSE, token)).toBe(true);
    expect(trusts({ ...LOOSE, operator: 'StringEquals' }, token)).toBe(false);
    expect(trusts(LOOSE, { ...token, aud: 'other' })).toBe(false);
  });

  test('without SCIM nothing but the session timeout ends a session, and nothing ends a token', () => {
    const result = aftermath({ provisioning: 'jit', onLeave: 'revoke', sessionHours: 12, groups: 'authoritative', elevationHours: 4, breakGlass: 'local' });
    expect(result).toMatchObject({ leaverSession: 600, leaverToken: Number.POSITIVE_INFINITY, moverRole: 600 });
  });
});

test('visualization outcomes', () => {
  expect(samlLogin().outcome).toMatchObject({ ok: true, code: 'signed-in' });
  expect(ciFederation('deploy').outcome).toMatchObject({ ok: true, code: 'deployed' });
  expect(ciFederation('stranger').outcome).toMatchObject({ ok: false, code: 'stranger-in' });
});

describe('offboarding lab', () => {
  test('the default fails, the intended configuration passes', () => {
    expect(run({}).failed).toEqual(['leaver-session', 'leaver-token', 'mover', 'elevation', 'outage']);
    expect(run(GOOD).failed).toEqual([]);
    expect(run(GOOD).trace.outcome.ok).toBe(true);
  });

  test('tempting configurations fail for their own reason', () => {
    expect(run({ ...GOOD, provisioning: 'jit' }).failed).toEqual(['leaver-session', 'leaver-token']);
    expect(run({ ...GOOD, onLeave: 'block' }).failed).toEqual(['leaver-session', 'leaver-token']);
    expect(run({ ...GOOD, onLeave: 'delete' }).failed).toEqual(['history']);
    expect(run({ ...GOOD, sessionHours: 1 }).failed).toEqual(['outage']);
    expect(run({ ...GOOD, elevationHours: 1 }).failed).toEqual(['elevation']);
    expect(run({ ...GOOD, elevationHours: 24 }).failed).toEqual(['elevation']);
    expect(run({ ...GOOD, groups: 'additive' }).failed).toEqual(['mover']);
    expect(run({ ...GOOD, breakGlass: 'federated' }).failed).toEqual(['outage']);
  });
});

describe('ci trust', () => {
  test('only the two complete subjects solve it', () => {
    expect(ciTrustOpen.symptom().facts).toEqual({ intruders: 'pull-request,hackday,stranger', broken: '' });
    expect(Object.fromEntries(ciTrustOpen.fixes.map((fix) => [fix.id, ciTrustOpen.attempt(fix.id).solved]))).toEqual({ 'max-session': false, 'org-slash': false, 'org-both': false, 'main-branch': false, exact: true });
    expect(ciTrustOpen.attempt('org-slash').trace.facts).toEqual({ intruders: 'pull-request,hackday', broken: 'payments' });
    expect(ciTrustOpen.attempt('main-branch').trace.facts).toEqual({ intruders: '', broken: 'orders,payments' });
  });

  test('diagnostics are computed', () => {
    const output = (id: string) => String(ciTrustOpen.diagnostics.find((diagnostic) => diagnostic.id === id)?.run());
    expect(output('cloudtrail').split('\n')[1]).toMatch(/^03:12:44 +203\.0\.113\.150 +ok +repo:shop-example-labs/);
    expect(output('workflow')).toContain('environment: production');
    expect(output('repos')).toMatch(/shop-example\/payments-app +repo:shop-example@8812034\/payments-app@991204417:/);
  });
});
