import { describe, expect, test } from 'vitest';
import type { UnitContent } from '@techverse/domain-contracts';
import { defaultLabConfig, type LabConfig, type LabDefinition } from '@techverse/lab-engine';
import { DAY, parseHsts, preloadEligible, scriptRuns, sendsCookie, upgrades } from './browser';
import { CSP, HSTS } from './headers-lab';
import { content } from './index';
import { addressKind, BOUND_WHERE, concatenatedWhere, encodeHtml, METADATA_IP, PARTNER_HOST, PARTNER_IP, preview, runWhere, safeHref, scriptElements } from './server';

const ID = 'security.owasp-proving-ground';

function unit(name: string): UnitContent {
  const found = content.units[`${ID}.${name}`];
  if (!found) throw new Error(`missing unit ${name}`);
  return found;
}

const ids = (result: { rows: { id: number }[] }) => result.rows.map((row) => row.id);

describe('toy SQL parser', () => {
  test('AND binds tighter than OR, and doubled quotes stay inside a literal', () => {
    expect(ids(runWhere("account_id = 1007 AND customer = '' OR '1'='1'"))).toHaveLength(4);
    expect(ids(runWhere("account_id = 1007 AND customer = 'O''Brien'"))).toEqual([50231]);
  });

  test('errors read like the ones Postgres prints', () => {
    expect(runWhere(concatenatedWhere("O'Brien")).error).toBe('ERROR:  syntax error at or near "Brien"');
    expect(runWhere("customer = 'open").error).toBe(`ERROR:  unterminated quoted string at or near "'open"`);
    expect(runWhere('account_id = ').error).toBe('ERROR:  syntax error at end of input');
    expect(runWhere('acount = 1').error).toBe('ERROR:  column "acount" does not exist');
  });

  test('a bound value is compared and never parsed', () => {
    expect(ids(runWhere(BOUND_WHERE, [1007, "' OR '1'='1"]))).toEqual([]);
    expect(ids(runWhere(BOUND_WHERE, [1007, "O'Brien"]))).toEqual([50231]);
  });
});

describe('output, addresses and the browser', () => {
  test('encoding removes markup from text and does nothing to a javascript: URL', () => {
    const text = '<script>alert(1)</script>';
    expect(scriptElements(`<p>${text}</p>`)).toEqual(['alert(1)']);
    expect(scriptElements(`<p>${encodeHtml(text)}</p>`)).toEqual([]);
    expect(encodeHtml('javascript:alert(1)')).toBe('javascript:alert(1)');
    expect(safeHref('javascript:alert(1)')).toBeNull();
    expect(safeHref('https://books.example/me')).toBe('https://books.example/me');
  });

  test('only public addresses count as public', () => {
    expect(['127.0.0.1', '10.0.3.21', '172.16.0.1', '172.32.0.1', '192.168.1.1', METADATA_IP, PARTNER_IP].map(addressKind)).toEqual(['loopback', 'private', 'private', 'public', 'private', 'link-local', 'public']);
  });

  test('checking a name is not checking a connection', () => {
    expect(preview('check-then-connect', 'cdn.attacker.example')).toMatchObject({ checked: '198.51.100.66', connected: METADATA_IP });
    expect(preview('pinned', 'cdn.attacker.example')).toMatchObject({ checked: '198.51.100.66', connected: '198.51.100.66' });
    expect(preview('pinned', METADATA_IP).refusedBecause).toBe('address-not-public');
    expect(preview('allow-list', 'cdn.attacker.example')).toEqual({ lookups: [], refusedBecause: 'host-not-allowed' });
    expect(preview('allow-list', PARTNER_HOST)).toMatchObject({ connected: PARTNER_IP, status: 200 });
    expect(preview('none', METADATA_IP, true).status).toBe(401);
  });

  test('SameSite: Lax lets a navigation through and holds back a POST', () => {
    const navigation = { method: 'GET', crossSite: true, topLevel: true } as const;
    const form = { method: 'POST', crossSite: true, topLevel: true } as const;
    const image = { method: 'GET', crossSite: true, topLevel: false } as const;
    expect([navigation, form, image].map((request) => sendsCookie('None', request))).toEqual([true, true, true]);
    expect([navigation, form, image].map((request) => sendsCookie('Lax', request))).toEqual([true, false, false]);
    expect([navigation, form, image].map((request) => sendsCookie('Strict', request))).toEqual([false, false, false]);
    expect(sendsCookie('Strict', { ...form, crossSite: false })).toBe(true);
  });

  test('CSP: a nonce switches unsafe-inline off, and default-src is the fallback', () => {
    expect(scriptRuns("script-src 'unsafe-inline' 'nonce-abc'", { source: 'inline' })).toBe(false);
    expect(scriptRuns("script-src 'unsafe-inline' 'nonce-abc'", { source: 'inline', nonce: 'abc' })).toBe(true);
    expect(scriptRuns("default-src 'self'", { source: 'inline' })).toBe(false);
    expect(scriptRuns("object-src 'none'", { source: 'other' })).toBe(true);
  });

  test('HSTS: expiry, subdomains and preload eligibility', () => {
    const plain = parseHsts('max-age=86400');
    expect(upgrades(plain, 'shop.example', 'shop.example', 0)).toBe(true);
    expect(upgrades(plain, 'shop.example', 'shop.example', 1)).toBe(false);
    expect(upgrades(plain, 'shop.example', 'shop.example', null)).toBe(false);
    expect(upgrades(plain, 'shop.example', 'stores.shop.example', 0)).toBe(false);
    expect(upgrades(parseHsts('max-age=86400; includeSubDomains'), 'shop.example', 'stores.shop.example', 0)).toBe(true);
    expect(upgrades(parseHsts('max-age=86400; includeSubDomains'), 'shop.example', 'notshop.example', 0)).toBe(false);
    expect(preloadEligible(parseHsts('max-age=86400; includeSubDomains; preload'))).toBe(false);
    expect(preloadEligible(parseHsts(HSTS.preload ?? null))).toBe(true);
    expect(DAY).toBe(86_400);
  });
});

describe('untrusted input', () => {
  const viz = unit('untrusted-input');
  if (viz.kind !== 'visualization') throw new Error('not a visualization');
  const facts = Object.fromEntries(viz.scenarios.map((scenario) => [scenario.id, scenario.build()]));

  test('SQL: concatenation leaks, hand escaping misses a position, binding holds', () => {
    expect(facts.sql?.facts).toEqual({ 'concat-error': 'ERROR:  syntax error at or near "Brien"', 'concat-rows': 4, 'escaped-rows': 0, 'numeric-rows': 4, 'bound-rows': 0, 'bound-brien': 1 });
  });

  test('HTML: raw output runs, encoding stops it, the link needs its own check', () => {
    expect(facts.xss?.facts).toEqual({ 'raw-scripts': 1, 'encoded-scripts': 0, 'href-unchanged': true, 'csp-blocked': true });
  });

  test('URLs: the second lookup reaches the metadata address, pinning does not', () => {
    expect(facts.ssrf?.facts).toEqual({
      'naked-status': 200,
      'rebound-checked': '198.51.100.66',
      'rebound-connected': METADATA_IP,
      'pinned-connected': '198.51.100.66',
      'literal-refused': 'address-not-public',
      'allow-list-refused': 'host-not-allowed',
      'imdsv2-status': 401,
    });
  });
});

describe('browser headers lab', () => {
  const found = unit('browser-headers');
  if (found.kind !== 'lab') throw new Error('not a lab');
  const lab: LabDefinition = found.lab;
  const run = (config: Partial<LabConfig>) => {
    const merged = { ...defaultLabConfig(lab), ...config } as LabConfig;
    const trace = lab.simulate(merged);
    const checks = Object.fromEntries(lab.evaluate(trace, merged).map((check) => [check.id, check.passed]));
    expect(trace.outcome.ok).toBe(Object.values(checks).every(Boolean));
    return checks;
  };
  const GOOD = { csp: 'nonce', samesite: 'Lax', hsts: 'year' };

  test('the defaults fail on the script, the form and the plaintext visit', () => {
    expect(run({})).toEqual({ injected: false, 'own-scripts': true, 'forged-form': false, 'bank-return': true, returning: false, stores: true });
  });

  test('each tempting value breaks exactly one thing', () => {
    const failing = (config: Partial<LabConfig>) =>
      Object.entries(run({ ...GOOD, ...config }))
        .filter(([, passed]) => !passed)
        .map(([id]) => id);
    expect(failing({})).toEqual([]);
    expect(failing({ csp: 'unsafe-inline' })).toEqual(['injected']);
    expect(failing({ csp: 'self' })).toEqual(['own-scripts']);
    expect(failing({ samesite: 'Strict' })).toEqual(['bank-return']);
    expect(failing({ samesite: 'None' })).toEqual(['forged-form']);
    expect(failing({ hsts: 'short' })).toEqual(['returning']);
    expect(failing({ hsts: 'year-sub' })).toEqual(['stores']);
    expect(failing({ hsts: 'preload' })).toEqual(['stores']);
  });

  test('of all combinations, only these pass', () => {
    const passing: string[] = [];
    for (const csp of Object.keys(CSP)) {
      for (const samesite of ['None', 'Lax', 'Strict']) {
        for (const hsts of Object.keys(HSTS)) {
          for (const stores of [false, true]) {
            if (Object.values(run({ csp, samesite, hsts, 'stores-https': stores })).every(Boolean)) passing.push([csp, samesite, hsts, stores ? 'stores-https' : 'stores-http'].join(' '));
          }
        }
      }
    }
    expect(passing).toEqual(['nonce Lax year stores-http', 'nonce Lax year stores-https', 'nonce Lax year-sub stores-https', 'nonce Lax preload stores-https']);
  });
});

describe('someone else\'s invoice', () => {
  const found = unit('invoice-bola');
  if (found.kind !== 'challenge') throw new Error('not a challenge');
  const challenge = found.challenge;
  const statuses = (fix: string) => {
    const facts = challenge.attempt(fix).trace.facts ?? {};
    return ['own-json', 'own-pdf', 'next-number', 'forwarded-link', 'forwarded-pdf'].map((id) => facts[id]);
  };

  test('the symptom: every foreign request succeeds', () => {
    expect(challenge.symptom().facts).toMatchObject({ leaked: 3, 'next-number': 200, 'forwarded-pdf': 200 });
  });

  test('only scoping the query by the session solves it', () => {
    const solved = challenge.fixes.filter((fix) => challenge.attempt(fix.id).solved).map((fix) => fix.id);
    expect(solved).toEqual(['scoped-query']);
    expect(statuses('uuid')).toEqual([200, 200, 404, 200, 200]);
    expect(statuses('role')).toEqual([200, 200, 200, 200, 200]);
    expect(statuses('client-account')).toEqual([200, 200, 404, 200, 200]);
    expect(statuses('handler-check')).toEqual([200, 200, 403, 403, 200]);
    expect(statuses('scoped-query')).toEqual([200, 200, 404, 404, 404]);
  });

  test('diagnostics are computed from the model', () => {
    const output = (id: string) => String(challenge.diagnostics.find((diagnostic) => diagnostic.id === id)?.run());
    expect(output('curl')).toContain('"number":"INV-0233","account_id":1012');
    expect(output('log')).toMatch(/duc +1019 +1012 +200/);
    expect(output('log')).toContain('(4 of 7 invoice reads today)');
    expect(output('queries').match(/WHERE id = \$1'/g)).toHaveLength(2);
    expect(output('queries')).toContain('WHERE account_id = $1 ORDER BY id DESC');
    expect(output('links')).toContain('/invoices/50233');
    expect(output('tests')).toContain('Tests  2 passed (2)');
    expect(output('schema')).toContain('btree (account_id, id)');
  });
});
