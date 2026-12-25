import { describe, expect, test } from 'vitest';
import { defaultLabConfig, type LabConfig } from '@techverse/lab-engine';
import { cookieSent, presentUsedToken, redeemCode, redirectAllowed, visibleChallenge, VERIFIER, type Cookie } from './oauth';
import { codeFlow, craftedLink, stepUp } from './oauth-scenarios';
import { oidcClientLab } from './oidc-client-lab';
import { stateMismatch } from './state-mismatch-challenge';

function run(config: Partial<LabConfig>) {
  const merged = { ...defaultLabConfig(oidcClientLab), ...config } as LabConfig;
  const trace = oidcClientLab.simulate(merged);
  return { trace, failed: oidcClientLab.evaluate(trace, merged).filter((check) => !check.passed).map((check) => check.id) };
}

const GOOD = { flow: 'code', pkce: 'S256', redirect: 'exact', refresh: 'rotation', grace: 10, accessMinutes: 15 };

describe('oauth model', () => {
  test('only S256 survives an observer of the authorization URL', () => {
    expect(redeemCode('none', undefined)).toBe('tokens');
    expect(redeemCode('plain', visibleChallenge('plain'))).toBe('tokens');
    expect(redeemCode('S256', visibleChallenge('S256'))).toBe('invalid_grant');
    expect(redeemCode('S256', VERIFIER)).toBe('tokens');
  });

  test('redirect rules', () => {
    expect(redirectAllowed('prefix', 'https://shop.example.evil.example/callback')).toBe(true);
    expect(redirectAllowed('wildcard', 'https://shop.example.evil.example/callback')).toBe(false);
    expect(redirectAllowed('wildcard', 'https://old-promo.shop.example/callback')).toBe(true);
    expect(redirectAllowed('exact', 'https://shop.example/callback')).toBe(true);
    expect(redirectAllowed('exact', 'https://shop.example/callback/')).toBe(false);
  });

  test('a replaced refresh token works only inside the grace window', () => {
    expect(presentUsedToken('rotation', 3, 3)).toBe('tokens');
    expect(presentUsedToken('rotation', 2, 3)).toBe('family-revoked');
    expect(presentUsedToken('static', 0, 9999)).toBe('tokens');
  });

  test('SameSite: Lax travels with cross-site GET, never with cross-site POST', () => {
    const lax: Cookie = { name: 'c', sameSite: 'Lax', secure: true, maxAge: 600 };
    expect(cookieSent(lax, { method: 'GET', crossSite: true, age: 1 })).toBe(true);
    expect(cookieSent(lax, { method: 'POST', crossSite: true, age: 1 })).toBe(false);
    expect(cookieSent({ ...lax, sameSite: 'None', secure: false }, { method: 'POST', crossSite: true, age: 1 })).toBe(false);
  });
});

test('visualization outcomes', () => {
  expect(codeFlow().outcome).toMatchObject({ ok: true, code: 'logged-in' });
  expect(craftedLink('prefix').outcome).toMatchObject({ ok: false, code: 'account-taken' });
  expect(craftedLink('exact').outcome).toMatchObject({ ok: true, code: 'refused' });
  expect(stepUp().outcome).toMatchObject({ ok: true, code: 'stepped-up' });
});

describe('client hardening lab', () => {
  test('the default fails, the intended configuration passes', () => {
    expect(run({}).failed).toEqual(['crafted', 'logged', 'refresh', 'access']);
    expect(run(GOOD).failed).toEqual([]);
    expect(run(GOOD).trace.outcome.ok).toBe(true);
  });

  test('tempting configurations fail for their own reason', () => {
    expect(run({ ...GOOD, grace: 0 }).failed).toEqual(['shift']);
    expect(run({ ...GOOD, grace: 600 }).failed).toEqual(['refresh']);
    expect(run({ ...GOOD, pkce: 'plain' }).failed).toEqual(['logged']);
    expect(run({ ...GOOD, redirect: 'wildcard' }).failed).toEqual(['crafted']);
    expect(run({ ...GOOD, refresh: 'none' }).failed).toEqual(['shift']);
    expect(run({ ...GOOD, accessMinutes: 480 }).failed).toEqual(['access']);
    expect(run({ ...GOOD, flow: 'implicit' }).failed).toEqual(['shift', 'logged']);
  });
});

describe('state mismatch', () => {
  test('only the transaction cookie may cross sites', () => {
    expect(stateMismatch.symptom().outcome).toMatchObject({ ok: false, code: 'state-missing' });
    expect(Object.fromEntries(stateMismatch.fixes.map((fix) => [fix.id, stateMismatch.attempt(fix.id).trace.outcome.code]))).toEqual({
      'skip-state': 'verifier-missing',
      'longer-cookie': 'state-missing',
      strict: 'state-missing',
      'all-none': 'weakened',
      'txn-none': 'logged-in',
    });
  });

  test('diagnostics come from the broken world', () => {
    const output = (id: string) => String(stateMismatch.diagnostics.find((diagnostic) => diagnostic.id === id)?.run());
    expect(output('callback-har')).toContain('"cookies": []');
    expect(output('login-headers')).toContain('samesite=lax');
    expect(output('cookie-matrix')).toMatch(/Lax\s+sent\s+withheld/);
  });
});
