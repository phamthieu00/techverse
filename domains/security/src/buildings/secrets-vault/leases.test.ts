import { describe, expect, test } from 'vitest';
import { defaultLabConfig, type LabConfig } from '@techverse/lab-engine';
import { sealedVaultLab } from './lease-lab';
import { sealedNight, transitRotation, wrappedHandover } from './lease-scenarios';
import { DAY, duration, endOfCredential, HOUR, live, outageMargin, pathAllowed, renewals, transitDecrypt, type Leasing } from './leases';
import { lostLogin } from './lost-login-challenge';

const lease: Leasing = { tokenTtl: HOUR, tokenMax: 8 * HOUR, leaseTtl: HOUR, leaseMax: 24 * HOUR, renewAt: 2 / 3, atCap: 'keep' };

describe('lease model', () => {
  test('the shorter of the two maxima ends the credential', () => {
    expect(endOfCredential(lease)).toEqual({ at: 8 * HOUR, because: 'token' });
    expect(endOfCredential({ ...lease, tokenMax: 72 * HOUR })).toEqual({ at: 24 * HOUR, because: 'lease' });
  });

  test('near the maximum the token is granted less, the lease is not', () => {
    const last = renewals(lease).at(-1);
    expect(last?.at).toBeCloseTo(440);
    expect(last?.tokenGranted).toBeCloseTo(40);
    expect(last?.leaseGranted).toBe(60);
  });

  test('only a client that replaces its credential outlives the maximum', () => {
    expect(live(lease, 7 * DAY)).toMatchObject({ lostAt: 8 * HOUR, because: 'token' });
    expect(live({ ...lease, atCap: 'replace' }, 7 * DAY)).toMatchObject({ restarts: 0 });
    expect(live({ ...lease, atCap: 'replace' }, 7 * DAY).lostAt).toBeUndefined();
    expect(live({ ...lease, atCap: 'restart' }, 7 * DAY).restarts).toBeGreaterThan(20);
  });

  test('outage margin, durations, policies and transit versions', () => {
    expect(outageMargin({ ...lease, tokenTtl: 12 * HOUR, leaseTtl: 12 * HOUR, renewAt: 0.5 })).toBe(6 * HOUR);
    expect([duration(480), duration(40), duration(0.5)]).toEqual(['8h0m0s', '40m0s', '30s']);
    expect(pathAllowed(['database/creds/*'], 'database/creds/admin')).toBe(true);
    expect(pathAllowed(['database/creds/orders'], 'database/creds/orders-admin')).toBe(false);
    expect(transitDecrypt({ latest: 2, minDecryption: 2 }, 'vault:v1:abc').error).toContain('too old');
  });
});

test('visualization outcomes', () => {
  expect(wrappedHandover().outcome).toMatchObject({ ok: false, code: 'intercepted' });
  expect(sealedNight().outcome).toMatchObject({ ok: false, code: 'some-lost' });
  expect(sealedNight().outcome.summary.en).toContain('3h20m0s');
  expect(transitRotation()).toMatchObject({ outcome: { ok: true, code: 'rotated' }, facts: { oldReadable: false, newReadable: true } });
});

describe('a week on leases', () => {
  const GOOD = { login: 'kubernetes', ttl: 24, maxTtl: 24, renewAt: '0.67', atCap: 'replace', policy: 'exact' };
  const failed = (config: Partial<LabConfig>) => {
    const merged = { ...defaultLabConfig(sealedVaultLab), ...config } as LabConfig;
    return sealedVaultLab.evaluate(sealedVaultLab.simulate(merged), merged).filter((check) => !check.passed).map((check) => check.id);
  };

  test('the default fails, the intended configurations pass', () => {
    expect(failed({})).toEqual(['first-secret', 'outage', 'copy', 'policy']);
    expect(failed(GOOD)).toEqual([]);
    expect(failed({ ...GOOD, ttl: 8, renewAt: '0.33' })).toEqual([]);
  });

  test('tempting configurations fail for their own reason', () => {
    expect(failed({ ...GOOD, ttl: 1 })).toEqual(['outage']);
    expect(failed({ ...GOOD, renewAt: '0.9' })).toEqual(['outage']);
    expect(failed({ ...GOOD, ttl: 72, maxTtl: 768 })).toEqual(['copy']);
    expect(failed({ ...GOOD, atCap: 'keep' })).toEqual(['login', 'orders']);
    expect(failed({ ...GOOD, atCap: 'restart' })).toEqual(['orders']);
    expect(failed({ ...GOOD, login: 'secret-id' })).toEqual(['first-secret']);
    expect(failed({ ...GOOD, policy: 'creds' })).toEqual(['policy']);
  });
});

describe('lost login', () => {
  const output = (id: string) => String(lostLogin.diagnostics.find((diagnostic) => diagnostic.id === id)?.run());

  test('only replacing the credential solves it', () => {
    expect(Object.fromEntries(lostLogin.fixes.map((fix) => [fix.id, lostLogin.attempt(fix.id).solved]))).toEqual({ 'lease-max': false, often: false, 'token-max': false, static: false, reauth: true });
    expect(lostLogin.attempt('lease-max').trace.facts).toMatchObject({ lostAt: 480 });
    expect(lostLogin.attempt('token-max').trace.facts).toMatchObject({ lostAt: 1440 });
    expect(lostLogin.attempt('static').trace.outcome.code).toBe('never-ends');
  });

  test('diagnostics are computed', () => {
    expect(output('app-log')).toContain('2026-12-15T06:10:00Z orders-app started\n2026-12-15T14:10:00Z FATAL');
    expect(output('renewals')).toMatch(/2026-12-15T13:30:00Z renewed token .*granted=40m0s\n.*granted=1h0m0s$/);
    expect(output('auth-role')).toContain('8h0m0s');
    expect(output('db-role')).toContain('86400');
  });
});
