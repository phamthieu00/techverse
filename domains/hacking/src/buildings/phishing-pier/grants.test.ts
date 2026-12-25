import type { UnitContent } from '@techverse/domain-contracts';
import { defaultLabConfig, type LabConfig } from '@techverse/lab-engine';
import { describe, expect, test } from 'vitest';
import { inspectTenant, tenantAfter } from './consent-challenge';
import { CALENDAR_APP, decideConsent, EVIL_APP, refreshAccepted, revokeGrant, tokenAccepted, type Tenant } from './grants';
import { content } from './index';
import { FRAUDS, HONEST_PAYMENTS, judgeFraud, monthlyChecks, type Controls } from './payments';

function unit(name: string): UnitContent {
  const found = content.units[`hacking.phishing-pier.${name}`];
  if (!found) throw new Error(`missing unit ${name}`);
  return found;
}

describe('grants and tokens', () => {
  const tenant: Tenant = { policy: 'anyone', blockedApps: [], grants: [{ user: 'a', appId: EVIL_APP.id, scopes: EVIL_APP.scopes, grantedAt: '' }, { user: 'b', appId: EVIL_APP.id, scopes: EVIL_APP.scopes, grantedAt: '' }] };

  test('a refresh token lives and dies with its grant', () => {
    expect(refreshAccepted(tenant, 'a', EVIL_APP.id)).toBe(true);
    const one = revokeGrant(tenant, EVIL_APP.id, 'a');
    expect([refreshAccepted(one, 'a', EVIL_APP.id), refreshAccepted(one, 'b', EVIL_APP.id)]).toEqual([false, true]);
    expect(revokeGrant(tenant, EVIL_APP.id).grants).toEqual([]);
    expect(refreshAccepted({ ...tenant, blockedApps: [EVIL_APP.id] }, 'a', EVIL_APP.id)).toBe(false);
  });

  test('an access token works until it expires', () => {
    expect([tokenAccepted(80, 139), tokenAccepted(80, 140)]).toEqual([true, false]);
  });

  test('the consent policy looks at publisher and permissions', () => {
    expect(decideConsent('verified-low', EVIL_APP)).toBe('sent-to-admin');
    expect(decideConsent('verified-low', CALENDAR_APP)).toBe('user-may-accept');
    expect(decideConsent('verified-low', { ...EVIL_APP, verifiedPublisher: true })).toBe('sent-to-admin');
    expect(decideConsent('nobody', CALENDAR_APP)).toBe('refused');
  });
});

test('three reactions to the same consent', () => {
  const viz = unit('consent-grant');
  if (viz.kind !== 'visualization') throw new Error('not a visualization');
  const results = viz.scenarios.map((scenario) => {
    const trace = scenario.build();
    expect(trace.steps.length).toBeGreaterThanOrEqual(6);
    expect(trace.steps.length).toBeLessThanOrEqual(14);
    return [scenario.id, trace.outcome.ok, trace.outcome.code];
  });
  expect(results).toEqual([
    ['password', false, 'still-reading'],
    ['revoked', true, 'grant-revoked'],
    ['policy', true, 'consent-blocked'],
  ]);
});

describe('payment controls lab', () => {
  const found = unit('payment-controls');
  if (found.kind !== 'lab') throw new Error('not a lab');
  const { lab } = found;
  const solution: LabConfig = { channel: 'number-on-file', scope: 'change-or-new', dualFrom: 5_000, forwarding: 'approved-only', consent: 'verified-low' };
  const failed = (config: Partial<LabConfig>) => {
    const merged = { ...defaultLabConfig(lab), ...config } as LabConfig;
    const trace = lab.simulate(merged);
    const checks = lab.evaluate(trace, merged);
    expect(checks.every((check) => check.passed)).toBe(trace.outcome.ok);
    return checks.filter((check) => !check.passed).map((check) => check.id);
  };

  test('the default pays every fraud, the solution none', () => {
    expect(failed({})).toEqual(['mail-fraud', 'director', 'inside-system', 'forwarding', 'consent']);
    expect(failed(solution)).toEqual([]);
  });

  test('every part is needed', () => {
    expect(failed({ ...solution, channel: 'reply' })).toEqual(['mail-fraud', 'director']);
    expect(failed({ ...solution, channel: 'number-in-mail' })).toEqual(['mail-fraud', 'director']);
    expect(failed({ ...solution, scope: 'bank-change' })).toEqual(['director']);
    expect(failed({ ...solution, dualFrom: 10_000 })).toEqual(['inside-system']);
    expect(failed({ ...solution, forwarding: 'block-all' })).toEqual(['forwarding']);
    expect(failed({ ...solution, consent: 'nobody' })).toEqual(['consent']);
  });

  test('checking everything drowns the people who check', () => {
    expect(failed({ ...solution, scope: 'every' })).toEqual(['workload']);
    expect(failed({ ...solution, dualFrom: 0 })).toEqual(['workload']);
    const maximum: Controls = { channel: 'number-on-file', scope: 'every', dualFrom: 0, forwarding: 'block-all', consent: 'nobody' };
    expect(HONEST_PAYMENTS).toBe(116);
    expect(monthlyChecks(maximum)).toEqual({ calls: 116, approvals: 116 });
    expect(FRAUDS.map((fraud) => judgeFraud(maximum, fraud))).toEqual(['call', 'call', 'call', 'second-person']);
  });
});

describe('new password, same reader', () => {
  const found = unit('mail-still-read');
  if (found.kind !== 'challenge') throw new Error('not a challenge');
  const { challenge } = found;

  test('only blocking the application everywhere ends it', () => {
    expect(challenge.fixes.filter((fix) => challenge.attempt(fix.id).solved).map((fix) => fix.id)).toEqual(['block-app']);
    const state = Object.fromEntries(challenge.fixes.map((fix) => {
      const { readable, canSpread, plannerWorks } = inspectTenant(tenantAfter(fix.id));
      return [fix.id, [readable.length, canSpread, plannerWorks]];
    }));
    expect(state).toEqual({
      'reset-again': [3, true, true],
      passkeys: [3, true, true],
      'block-address': [3, true, true],
      'revoke-one': [2, true, true],
      'policy-only': [3, false, true],
      'block-app': [0, false, true],
    });
  });

  test('diagnostics show the clues', () => {
    const output = (id: string) => String(challenge.diagnostics.find((diagnostic) => diagnostic.id === id)?.run());
    expect(output('sessions')).not.toContain('203.0.113');
    expect(output('audit')).toContain('api app-7f3c');
    expect(output('grants').match(/Invoice Viewer/g)).toHaveLength(3);
    expect(output('policy')).toContain('Invoice Viewer: user-may-accept');
  });
});
