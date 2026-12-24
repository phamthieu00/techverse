import { describe, expect, test } from 'vitest';
import type { UnitContent } from '@techverse/domain-contracts';
import { defaultLabConfig, type LabConfig, type LabDefinition } from '@techverse/lab-engine';
import { content } from './index';
import { NOW, TOKENS, verify } from './token-lab';

const ID = 'security.identity-gatehouse';

function unit(name: string): UnitContent {
  const found = content.units[`${ID}.${name}`];
  if (!found) throw new Error(`missing unit ${name}`);
  return found;
}

function lab(name: string): LabDefinition {
  const found = unit(name);
  if (found.kind !== 'lab') throw new Error('not a lab');
  return found.lab;
}

function run(definition: LabDefinition, config: Partial<LabConfig>) {
  const merged = { ...defaultLabConfig(definition), ...config } as LabConfig;
  const trace = definition.simulate(merged);
  return { trace, checks: Object.fromEntries(definition.evaluate(trace, merged).map((check) => [check.id, check.passed])) };
}

const INTENDED = { algorithms: 'rs256', checkTime: true, leeway: 30, audience: 'https://api.example.com' };

describe('token verifier lab', () => {
  test('the default verifier trusts the header, ignores aud and has no leeway', () => {
    const { checks, trace } = run(lab('token-verifier'), {});
    expect(checks).toEqual({ fresh: true, expired: true, skewed: false, 'other-audience': false, 'alg-none': false, 'hs256-confusion': false });
    expect(trace.outcome.ok).toBe(false);
  });

  test('RS256 only, time checks with a small leeway and the right audience pass every check', () => {
    const { checks, trace } = run(lab('token-verifier'), INTENDED);
    expect(Object.values(checks).every(Boolean)).toBe(true);
    expect(trace.outcome).toMatchObject({ ok: true, code: 'as-intended' });
    expect(trace.facts).toMatchObject({ expired: 'rejected', 'expired-reason': 'expired', 'other-audience-reason': 'wrong-audience', 'alg-none-reason': 'alg-not-allowed', 'hs256-confusion-reason': 'alg-not-allowed' });
  });

  test('allowing HS256 next to RS256 lets the public-key HMAC token through', () => {
    const { checks } = run(lab('token-verifier'), { ...INTENDED, algorithms: 'rs256-hs256' });
    expect(checks).toMatchObject({ 'alg-none': true, 'hs256-confusion': false });
  });

  test('the leeway window is 25 s to 240 s', () => {
    const verifier = lab('token-verifier');
    expect(run(verifier, { ...INTENDED, leeway: 20 }).checks.skewed).toBe(false);
    expect(run(verifier, { ...INTENDED, leeway: 25 }).checks.skewed).toBe(true);
    // exp is exclusive: at leeway 240, now == exp + leeway, which is already too late.
    expect(run(verifier, { ...INTENDED, leeway: 240 }).checks.expired).toBe(true);
    expect(run(verifier, { ...INTENDED, leeway: 245 }).checks.expired).toBe(false);
    expect(run(verifier, { ...INTENDED, checkTime: false }).checks.expired).toBe(false);
  });

  test('time arithmetic follows RFC 7519: now < exp + leeway and now + leeway >= nbf', () => {
    const expired = TOKENS.find((token) => token.id === 'expired');
    const skewed = TOKENS.find((token) => token.id === 'skewed');
    if (!expired || !skewed) throw new Error('missing tokens');
    expect(NOW - expired.exp).toBe(240);
    expect(skewed.nbf).toBe(NOW + 25);
    expect(verify(expired, { algorithms: 'rs256', checkTime: true, leeway: 0, audience: '' }).reason).toBe('expired');
  });
});

describe('refunds return 403', () => {
  const found = unit('refund-forbidden');
  if (found.kind !== 'challenge') throw new Error('not a challenge');
  const challenge = found.challenge;

  test('the symptom: finance is authenticated but refused, everything else as expected', () => {
    expect(challenge.symptom().facts).toEqual({ 'finance-read': 200, 'finance-refund': 403, 'support-refund': 403, 'finance-delete': 403 });
  });

  test('only correcting the route permission solves it', () => {
    const solved = Object.fromEntries(challenge.fixes.map((fix) => [fix.id, challenge.attempt(fix.id).solved]));
    expect(solved).toEqual({ relogin: false, 'longer-tokens': false, 'role-header': false, 'grant-admin': false, 'fix-route': true });
    expect(challenge.attempt('grant-admin').trace.facts).toMatchObject({ 'finance-refund': 200, 'finance-delete': 200 });
    expect(challenge.attempt('fix-route').trace.facts).toEqual({ 'finance-read': 200, 'finance-refund': 200, 'support-refund': 403, 'finance-delete': 403 });
  });

  test('diagnostics are computed from the broken policy data', () => {
    const output = (id: string) => String(challenge.diagnostics.find((diagnostic) => diagnostic.id === id)?.run());
    expect(output('curl-refund')).toContain('HTTP/1.1 403 Forbidden');
    expect(output('curl-read')).toContain('HTTP/1.1 200 OK');
    expect(output('routes')).toMatch(/POST\s+\/orders\/\{id\}\/refund\s+order:refund/);
    expect(output('roles')).toMatch(/finance\s+orders:read, orders:refund/);
    expect(output('decision-log')).toMatch(/requires=order:refund\s+decision=DENY/);
    expect(output('jwt-decode')).toContain('"finance"');
  });
});
