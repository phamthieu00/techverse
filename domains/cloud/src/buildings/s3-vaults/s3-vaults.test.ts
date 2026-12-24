import { describe, expect, test } from 'vitest';
import type { UnitContent } from '@techverse/domain-contracts';
import type { LabConfig, LabDefinition } from '@techverse/lab-engine';
import { content } from './index';
import { getPresigned, lifecycleError, lifeOfALog, monthlyBill, MAX_PRESIGN_SECONDS, type LifecycleRule, type Signer } from './vault';

const ID = 'cloud.s3-vaults';

function unit(name: string): UnitContent {
  const found = content.units[`${ID}.${name}`];
  if (!found) throw new Error(`missing unit ${name}`);
  return found;
}

function run(definition: LabDefinition, config: LabConfig) {
  const defaults = Object.fromEntries(definition.params.map((param) => [param.id, param.default])) as LabConfig;
  const merged = { ...defaults, ...config };
  const trace = definition.simulate(merged);
  return { trace, checks: Object.fromEntries(definition.evaluate(trace, merged).map((check) => [check.id, check.passed])) };
}

const rule = (patch: Partial<LifecycleRule>): LifecycleRule => ({ transitionDays: 30, expirationDays: 0, noncurrentDays: 0, abortDays: 0, ...patch });

describe('the S3 model', () => {
  test('lifecycle validation: STANDARD_IA needs 30 days, Glacier classes do not', () => {
    expect(lifecycleError(rule({ transitionClass: 'STANDARD_IA', transitionDays: 29 }))).toContain("'Days' in Transition action must be greater than or equal to 30 for storageClass 'STANDARD_IA'");
    expect(lifecycleError(rule({ transitionClass: 'STANDARD_IA', transitionDays: 30 }))).toBeUndefined();
    expect(lifecycleError(rule({ transitionClass: 'GLACIER_IR', transitionDays: 0 }))).toBeUndefined();
  });

  test('on a versioned bucket, expiration alone never purges', () => {
    expect(lifeOfALog(rule({ expirationDays: 365 })).purgedAt).toBeUndefined();
    expect(lifeOfALog(rule({ expirationDays: 365, noncurrentDays: 7 })).purgedAt).toBe(372);
  });

  test('minimum storage duration is charged when data leaves early', () => {
    expect(lifeOfALog(rule({ transitionClass: 'GLACIER_IR', transitionDays: 30, expirationDays: 60, noncurrentDays: 1 })).earlyDeleteDays).toBe(59);
    expect(lifeOfALog(rule({ transitionClass: 'GLACIER_IR', transitionDays: 30, expirationDays: 365, noncurrentDays: 7 })).earlyDeleteDays).toBe(0);
  });

  test('without lifecycle the bill grows; with a full rule it settles', () => {
    const none = rule({});
    expect(monthlyBill(none, 730).total).toBeGreaterThan(monthlyBill(none, 360).total * 1.9);
    const full = rule({ transitionClass: 'GLACIER_IR', expirationDays: 365, noncurrentDays: 7, abortDays: 7 });
    expect(monthlyBill(full, 730).total).toBe(monthlyBill(full, 700).total);
    expect(monthlyBill(full, 730).stored.STANDARD).toBe(3084);
  });

  test('presigned URLs: own expiry, signer expiry, the seven-day cap and KMS', () => {
    const session: Signer = { accessKeyId: 'ASIA', expiresAt: 3600, kmsDecrypt: true, arn: 'role' };
    const user: Signer = { accessKeyId: 'AKIA', kmsDecrypt: false, arn: 'user' };
    expect(getPresigned({ signer: session, signedAt: 0, expiresIn: MAX_PRESIGN_SECONDS }, 1800).code).toBe('OK');
    expect(getPresigned({ signer: session, signedAt: 0, expiresIn: MAX_PRESIGN_SECONDS }, 3600).code).toBe('ExpiredToken');
    expect(getPresigned({ signer: session, signedAt: 0, expiresIn: 600 }, 900)).toEqual({ status: 403, code: 'AccessDenied', reason: 'expired' });
    expect(getPresigned({ signer: session, signedAt: 0, expiresIn: MAX_PRESIGN_SECONDS + 1 }, 1).code).toBe('AuthorizationQueryParametersError');
    expect(getPresigned({ signer: user, signedAt: 0, expiresIn: MAX_PRESIGN_SECONDS }, 86_400)).toEqual({ status: 403, code: 'AccessDenied', reason: 'kms' });
  });
});

describe('inside-the-vault visualization', () => {
  test('three scenarios, three endings', () => {
    const viz = unit('inside-the-vault');
    if (viz.kind !== 'visualization') throw new Error('not a visualization');
    const outcomes = Object.fromEntries(viz.scenarios.map((scenario) => [scenario.id, scenario.build().outcome.code]));
    expect(outcomes).toEqual({ 'versioned-delete': 'restored', 'browser-multipart': 'completed', 'abandoned-upload': 'aborted' });
  });
});

describe('lifecycle ledger lab', () => {
  const found = unit('lifecycle-ledger');
  if (found.kind !== 'lab') throw new Error('not a lab');
  const lab = found.lab;
  const passing = { transitionClass: 'GLACIER_IR', transitionDays: 30, expirationDays: 365, noncurrentDays: 7, abortDays: 7 };

  test('the defaults fail: nothing ever ends and the bill keeps growing', () => {
    const { trace, checks } = run(lab, {});
    expect(checks).toEqual({ valid: true, retention: true, 'fast-reads': true, purged: false, multipart: false, 'no-early-delete': true, budget: false });
    expect(trace.outcome.code).toBe('growing');
    expect(trace.outcome.ok).toBe(false);
  });

  test('GLACIER_IR after 30 days, expiry at a year, a week for versions and parts passes', () => {
    const { trace, checks } = run(lab, passing);
    expect(Object.values(checks).every(Boolean)).toBe(true);
    expect(trace.outcome.ok).toBe(true);
    expect(Number(trace.facts?.steady)).toBeLessThanOrEqual(250);
    expect(run(lab, { ...passing, transitionDays: 7 }).trace.outcome.ok).toBe(true);
    expect(run(lab, { ...passing, expirationDays: 393 }).trace.outcome.ok).toBe(true);
  });

  test('STANDARD_IA before day 30 is rejected by the API', () => {
    const { trace, checks } = run(lab, { ...passing, transitionClass: 'STANDARD_IA', transitionDays: 10 });
    expect(trace.outcome.code).toBe('rejected');
    expect(Object.values(checks).some(Boolean)).toBe(false);
  });

  test('STANDARD_IA at 30 days is valid but too expensive', () => {
    const { checks } = run(lab, { ...passing, transitionClass: 'STANDARD_IA' });
    expect(checks).toMatchObject({ valid: true, purged: true, budget: false });
  });

  test('Glacier Flexible Retrieval before day 90 breaks incident reviews', () => {
    expect(run(lab, { ...passing, transitionClass: 'GLACIER' }).checks['fast-reads']).toBe(false);
  });

  test('Deep Archive at day 90 is fast enough but 90 days of STANDARD blow the budget', () => {
    const { checks } = run(lab, { ...passing, transitionClass: 'DEEP_ARCHIVE', transitionDays: 90 });
    expect(checks).toMatchObject({ 'fast-reads': true, 'no-early-delete': true, budget: false });
  });

  test('GLACIER_IR from day 0 pays retrieval on every dashboard read', () => {
    const { trace, checks } = run(lab, { ...passing, transitionDays: 0 });
    expect(checks.budget).toBe(false);
    expect(Number(trace.facts?.steady)).toBeGreaterThan(250);
  });

  test('expiration without noncurrent expiration never purges', () => {
    const { checks } = run(lab, { ...passing, noncurrentDays: 0 });
    expect(checks).toMatchObject({ retention: true, purged: false, budget: false });
  });

  test('no abort rule leaves the parts to grow', () => {
    expect(run(lab, { ...passing, abortDays: 0 }).checks).toMatchObject({ multipart: false, budget: false });
  });

  test('a late transition into GLACIER_IR pays its 90-day minimum', () => {
    const { checks } = run(lab, { ...passing, transitionDays: 300 });
    expect(checks).toMatchObject({ 'no-early-delete': false, budget: false });
  });

  test('retention and purge window bound the expiration', () => {
    expect(run(lab, { ...passing, expirationDays: 300 }).checks.retention).toBe(false);
    expect(run(lab, { ...passing, expirationDays: 395 }).checks.purged).toBe(false);
  });
});

describe('expired links challenge', () => {
  const found = unit('expired-links');
  if (found.kind !== 'challenge') throw new Error('not a challenge');
  const challenge = found.challenge;
  const output = (id: string) => String(challenge.diagnostics.find((diagnostic) => diagnostic.id === id)?.run());

  test('the symptom: only the click inside the first hour works', () => {
    expect(challenge.symptom().facts).toMatchObject({ served: 1, wanted: 4, closedAfterWeek: true, firstError: 400 });
  });

  test('only signing on demand solves it', () => {
    const solved = Object.fromEntries(challenge.fixes.map((fix) => [fix.id, challenge.attempt(fix.id).solved]));
    expect(solved).toEqual({ 'expires-30d': false, 'longer-session': false, 'iam-user': false, 'public-policy': false, 'on-demand': true });
    expect(challenge.attempt('expires-30d').trace.facts).toMatchObject({ served: 0 });
    expect(challenge.attempt('longer-session').trace.facts).toMatchObject({ served: 2 });
    expect(challenge.attempt('iam-user').trace.facts).toMatchObject({ served: 0, firstError: 403 });
    expect(challenge.attempt('public-policy').trace.facts).toMatchObject({ served: 1 });
    expect(challenge.attempt('on-demand').trace.facts).toMatchObject({ served: 4, closedAfterWeek: true });
  });

  test('diagnostics are computed from the broken job', () => {
    expect(output('url')).toContain('X-Amz-Expires=604800');
    expect(output('url')).toContain('X-Amz-Credential=ASIA');
    expect(output('url')).toContain('X-Amz-Security-Token=');
    expect(output('curl')).toContain('<Code>ExpiredToken</Code>');
    expect(output('cloudtrail')).toContain('"expiration": "Dec 21, 2026, 3:00:00 AM"');
    expect(output('cloudtrail')).not.toContain('durationSeconds');
    expect(() => JSON.parse(output('cloudtrail')) as unknown).not.toThrow();
    expect(output('role')).toContain('"MaxSessionDuration": 3600');
    expect(output('head-object')).toContain('"ServerSideEncryption": "aws:kms"');
    expect(output('public-access')).toContain('"BlockPublicPolicy": true');
  });
});
