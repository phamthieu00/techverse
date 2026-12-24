import { describe, expect, test } from 'vitest';
import type { UnitContent } from '@techverse/domain-contracts';
import { defaultLabConfig, type LabConfig, type LabDefinition } from '@techverse/lab-engine';
import { content } from './index';
import { at, HOUR, iso, leafAt, opensslTime, outage, renewWithBackoff, span, spiffeId, verifyClient, forgedLeaf, type Policy } from './pki';
import { NOW } from './rotation-challenge';

const ID = 'security.tls-chamber';

function unit(name: string): UnitContent {
  const found = content.units[`${ID}.${name}`];
  if (!found) throw new Error(`missing unit ${name}`);
  return found;
}

describe('pki model', () => {
  test('the simulated clock formats like Go and OpenSSL', () => {
    expect(iso(at(2026, 12, 23, 10, 0))).toBe('2026-12-23T10:00:00Z');
    expect(iso(at(2028, 2, 29, 23, 59))).toBe('2028-02-29T23:59:00Z');
    expect(iso(at(2025, 6, 30))).toBe('2025-06-30T00:00:00Z');
    expect(opensslTime(at(2027, 6, 30))).toBe('Jun 30 00:00:00 2027 GMT');
    expect(span(15 * HOUR + 36)).toBe('15h 36m');
  });

  test('cert-manager backoff: a renewal that starts as the CA goes down succeeds 15 hours later', () => {
    expect(renewWithBackoff(0, 0)).toEqual({ success: 15 * HOUR, attempts: [0, HOUR, 3 * HOUR, 7 * HOUR, 15 * HOUR] });
    expect(renewWithBackoff(-5, 0).success).toBe(-5);
  });

  test('a policy survives the outage only if its renewal window outlasts the backoff', () => {
    const policy = (renewPercent: number): Policy => ({ issuance: 'intermediate', lifetime: 24 * HOUR, renewPercent, revocation: 'none' });
    expect(outage(policy(33)).expired).toBeGreaterThan(0);
    expect(outage(policy(50)).expired).toBeGreaterThan(0);
    expect(outage(policy(70)).expired).toBe(0);
  });

  test('chain verification: anchors, intermediates sent by the client, forgeries', () => {
    const orders = { name: 'orders', namespace: 'orders', firstIssued: at(2026, 10, 23, 18, 0) };
    const leaf = leafAt(orders, NOW);
    expect(leaf.issuer).toBe('g4');
    const allowed = [spiffeId('orders', 'orders')];
    expect(verifyClient({ clientAuth: 'RequireAndVerifyClientCert', pool: ['g3'], allowed }, leaf, NOW)).toMatchObject({ code: 'unknown-authority', alert: 48 });
    expect(verifyClient({ clientAuth: 'RequireAndVerifyClientCert', pool: ['root-r1'], allowed }, leaf, NOW)).toMatchObject({ code: 'ok', accepted: true });
    expect(verifyClient({ clientAuth: 'RequireAndVerifyClientCert', pool: ['root-r1'], allowed: [] }, leaf, NOW)).toMatchObject({ code: 'forbidden', handshake: true });
    const forged = forgedLeaf(spiffeId('orders', 'orders'), NOW);
    expect(verifyClient({ clientAuth: 'RequireAndVerifyClientCert', pool: ['root-r1'], allowed }, forged, NOW).code).toBe('unknown-authority');
    expect(verifyClient({ clientAuth: 'RequireAnyClientCert', pool: ['root-r1'], allowed }, forged, NOW).accepted).toBe(true);
  });
});

describe('client certificate checks', () => {
  test('each scenario ends where it should', () => {
    const viz = unit('client-cert-checks');
    if (viz.kind !== 'visualization') throw new Error('not a visualization');
    const codes = Object.fromEntries(viz.scenarios.map((scenario) => [scenario.id, scenario.build().outcome.code]));
    expect(codes).toEqual({ accepted: 'accepted', revoked: 'revoked', forbidden: 'forbidden' });
  });
});

describe('rotation policy lab', () => {
  const found = unit('rotation-policy');
  if (found.kind !== 'lab') throw new Error('not a lab');
  const lab: LabDefinition = found.lab;
  const run = (config: Partial<LabConfig>) => {
    const merged = { ...defaultLabConfig(lab), ...config } as LabConfig;
    const trace = lab.simulate(merged);
    return { trace, checks: Object.fromEntries(lab.evaluate(trace, merged).map((check) => [check.id, check.passed])) };
  };

  test('the defaults: root online and a 90-day certificate that a CRL revokes too slowly', () => {
    const { checks, trace } = run({});
    expect(checks).toEqual({ root: false, quota: true, outage: true, availability: true, exposure: false });
    expect(trace.facts).toMatchObject({ 'exposure-minutes': 30 * HOUR });
    expect(trace.outcome.ok).toBe(false);
  });

  test('24-hour certificates with a long renewal window pass, whatever non-blocking revocation is used', () => {
    for (const revocation of ['none', 'crl', 'ocsp-soft']) {
      const { checks, trace } = run({ issuance: 'intermediate', lifetime: '24h', renewPercent: 70, revocation });
      expect(Object.values(checks).every(Boolean)).toBe(true);
      expect(trace.outcome).toMatchObject({ ok: true, code: 'tuned' });
    }
  });

  test('the default renewal window for 24-hour certificates loses certificates in the outage', () => {
    const { checks, trace } = run({ issuance: 'intermediate', lifetime: '24h', renewPercent: 33, revocation: 'none' });
    expect(checks).toMatchObject({ outage: false, exposure: true });
    expect(Number(trace.facts?.expired)).toBeGreaterThan(0);
  });

  test('hard-fail OCSP limits a stolen key but breaks handshakes when the CA is down', () => {
    const { checks, trace } = run({ issuance: 'intermediate', lifetime: '168h', revocation: 'ocsp-hard' });
    expect(checks).toMatchObject({ exposure: true, availability: false });
    expect(trace.facts).toMatchObject({ 'revocation-breaks-minutes': 3 * HOUR, 'exposure-minutes': 10 * HOUR });
  });

  test('soft-fail OCSP does not limit a stolen key, and 1-hour certificates exceed the CA quota', () => {
    expect(run({ issuance: 'intermediate', lifetime: '168h', revocation: 'ocsp-soft' }).checks).toMatchObject({ exposure: false, availability: true });
    expect(run({ issuance: 'intermediate', lifetime: '1h', renewPercent: 90, revocation: 'none' }).checks).toMatchObject({ quota: false });
  });
});

describe('rotation day breaks payments', () => {
  const found = unit('intermediate-rotation');
  if (found.kind !== 'challenge') throw new Error('not a challenge');
  const challenge = found.challenge;

  test('the symptom: only the caller renewed by G4 is rejected', () => {
    expect(challenge.symptom().facts).toMatchObject({
      'orders-now': 'rejected',
      'orders-now-code': 'unknown-authority',
      'billing-now': 'accepted',
      'forged-now': 'rejected',
      'orders-later': 'accepted',
      'billing-later': 'accepted',
    });
  });

  test('only trusting the root solves it, and each wrong fix fails where it should', () => {
    const solved = Object.fromEntries(challenge.fixes.map((fix) => [fix.id, challenge.attempt(fix.id).solved]));
    expect(solved).toEqual({ 'renew-server': false, 'add-g4': false, 'reissue-g3': false, 'require-any': false, 'trust-root': true });
    expect(challenge.attempt('renew-server').trace.facts).toMatchObject({ 'orders-now': 'accepted', 'billing-now': 'rejected' });
    expect(challenge.attempt('add-g4').trace.facts).toMatchObject({ 'orders-now': 'accepted', 'billing-now': 'accepted', 'orders-later': 'rejected' });
    expect(challenge.attempt('reissue-g3').trace.facts).toMatchObject({ 'orders-now': 'accepted', 'orders-later-code': 'expired' });
    expect(challenge.attempt('require-any').trace.facts).toMatchObject({ 'forged-now': 'accepted' });
  });

  test('diagnostics are computed from the broken setup', () => {
    const output = (id: string) => String(challenge.diagnostics.find((diagnostic) => diagnostic.id === id)?.run());
    expect(output('logs')).toContain('10.42.3.17');
    expect(output('logs')).toContain('tls: failed to verify certificate: x509: certificate signed by unknown authority');
    expect(output('curl')).toContain('tlsv1 alert unknown ca');
    expect(output('caller-certs')).toMatch(/issuer=CN = Example Issuing CA G4[\s\S]*issuer=CN = Example Issuing CA G3/);
    expect(output('client-ca')).toContain('subject=CN = Example Issuing CA G3, O = Example Corp');
    expect(output('certificates')).toMatch(/orders\s+orders-tls\s+True\s+2026-12-22T18:00:00Z/);
    expect(output('issuer')).toContain('issuing-ca-g4');
  });
});
