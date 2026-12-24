import { describe, expect, test } from 'vitest';
import type { UnitContent } from '@techverse/domain-contracts';
import { defaultLabConfig, type LabConfig, type LabDefinition } from '@techverse/lab-engine';
import { BROKEN_WAF, clientAddress, inCidr, inspect, take, type Bucket } from './edge';
import { content } from './index';
import { forged, LB_ADDR, TRUSTED } from './rate-limit-lab';

const ID = 'security.perimeter-gate';

function unit(name: string): UnitContent {
  const found = content.units[`${ID}.${name}`];
  if (!found) throw new Error(`missing unit ${name}`);
  return found;
}

describe('edge model', () => {
  test('CIDR matching and the real client address', () => {
    expect(inCidr('10.0.200.7', '10.0.0.0/16')).toBe(true);
    expect(inCidr('10.1.0.1', '10.0.0.0/16')).toBe(false);
    expect(inCidr('unknown', '10.0.0.0/16')).toBe(false);
    const xff = '1.2.3.4, 198.51.100.4';
    expect(clientAddress('remote-addr', LB_ADDR, xff, TRUSTED)).toBe(LB_ADDR);
    expect(clientAddress('xff-leftmost', LB_ADDR, xff, TRUSTED)).toBe('1.2.3.4');
    expect(clientAddress('xff-trusted', LB_ADDR, xff, TRUSTED)).toBe('198.51.100.4');
    // A peer we do not trust: its header is ignored entirely.
    expect(clientAddress('xff-trusted', '192.0.2.66', '10.0.0.9', TRUSTED)).toBe('192.0.2.66');
  });

  test('token bucket: burst 10, 6 per minute', () => {
    const buckets = new Map<string, Bucket>();
    for (let index = 0; index < 10; index += 1) expect(take(buckets, 'k', 0, 10, 6).allowed).toBe(true);
    expect(take(buckets, 'k', 5_000, 10, 6)).toEqual({ allowed: false, remaining: 0, retryAfter: 5 });
    expect(take(buckets, 'k', 10_000, 10, 6).allowed).toBe(true);
  });

  test('CRS-style scoring: one critical match reaches the default threshold', () => {
    expect(inspect(BROKEN_WAF, { method: 'POST', path: '/api/login', args: { email: "a' OR '1'='1" } })).toMatchObject({ score: 5, blocked: true });
    expect(inspect(BROKEN_WAF, { method: 'GET', path: '/api/search', args: { q: 'running shoes' } })).toMatchObject({ score: 0, blocked: false });
  });

  test('forged addresses are all different', () => {
    expect(new Set(Array.from({ length: 120 }, (_, index) => forged(index))).size).toBe(120);
  });
});

describe('edge layers', () => {
  test('each scenario is stopped by the layer it is about', () => {
    const viz = unit('edge-layers');
    if (viz.kind !== 'visualization') throw new Error('not a visualization');
    const results = Object.fromEntries(viz.scenarios.map((scenario) => {
      const trace = scenario.build();
      expect(trace.outcome.ok).toBe(true);
      return [scenario.id, trace.outcome.code];
    }));
    expect(results).toEqual({ clean: 'served', sqli: 'waf-blocked', burst: 'rate-limited' });
    const burst = viz.scenarios.find((scenario) => scenario.id === 'burst')?.build();
    expect(burst?.facts).toEqual({ allowed: 5, limited: 2, retryAfter: 9 });
  });
});

describe('login rate-limit lab', () => {
  const found = unit('login-rate-limit');
  if (found.kind !== 'lab') throw new Error('not a lab');
  const lab: LabDefinition = found.lab;
  const run = (config: Partial<LabConfig>) => {
    const merged = { ...defaultLabConfig(lab), ...config } as LabConfig;
    const trace = lab.simulate(merged);
    return { trace, checks: Object.fromEntries(lab.evaluate(trace, merged).map((check) => [check.id, check.passed])) };
  };

  test('the default keys on the load balancer and lets the bot through', () => {
    const { checks, trace } = run({});
    expect(checks).toEqual({ customers: true, office: true, bot: false, spoof: true });
    expect(trace.facts).toMatchObject({ 'bot-allowed': 57, buckets: 1 });
    expect(trace.outcome.ok).toBe(false);
  });

  test('tightening the shared bucket locks customers out instead', () => {
    const { checks } = run({ burst: 10, rate: 6 });
    expect(checks).toEqual({ customers: false, office: false, bot: true, spoof: true });
  });

  test('trusting the leftmost X-Forwarded-For gives the bot a fresh bucket every time', () => {
    const { checks, trace } = run({ key: 'xff-leftmost', burst: 10, rate: 6 });
    expect(checks).toEqual({ customers: true, office: true, bot: false, spoof: false });
    expect(trace.facts).toMatchObject({ 'bot-allowed': 120, 'bot-keys': 120 });
  });

  test('the rightmost untrusted address with burst 10 and 6 per minute passes', () => {
    const { checks, trace } = run({ key: 'xff-trusted', burst: 10, rate: 6 });
    expect(Object.values(checks).every(Boolean)).toBe(true);
    expect(trace.outcome).toMatchObject({ ok: true, code: 'tuned' });
    expect(trace.facts).toMatchObject({ 'bot-allowed': 15, 'bot-keys': 1 });
  });

  test('a burst too small for the office NAT, or a rate too generous, still fails', () => {
    expect(run({ key: 'xff-trusted', burst: 5, rate: 6 }).checks).toMatchObject({ office: false, bot: true });
    expect(run({ key: 'xff-trusted', burst: 5, rate: 30 }).checks).toMatchObject({ office: true, bot: false });
    expect(run({ key: 'xff-trusted', burst: 2, rate: 6 }).checks).toMatchObject({ customers: false });
  });
});

describe('the WAF blocks support tickets', () => {
  const found = unit('waf-false-positive');
  if (found.kind !== 'challenge') throw new Error('not a challenge');
  const challenge = found.challenge;

  test('the symptom: pasted HTML is blocked along with the attacks', () => {
    expect(challenge.symptom().facts).toMatchObject({
      'ticket-plain': 'pass',
      'ticket-snippet': 'block',
      'ticket-snippet-score': 10,
      'ticket-subject-xss': 'block',
      'search-xss': 'block',
      'login-sqli': 'block',
      'login-sqli-score': 5,
    });
  });

  test('only the per-argument exclusion solves it', () => {
    const solved = Object.fromEntries(challenge.fixes.map((fix) => [fix.id, challenge.attempt(fix.id).solved]));
    expect(solved).toEqual({ 'detection-only': false, 'raise-threshold': false, 'remove-rules': false, 'exclude-path': false, 'exclude-body': true });
    expect(challenge.attempt('raise-threshold').trace.facts).toMatchObject({ 'search-xss': 'pass', 'login-sqli': 'pass' });
    expect(challenge.attempt('remove-rules').trace.facts).toMatchObject({ 'search-xss': 'pass', 'login-sqli': 'block' });
    expect(challenge.attempt('exclude-path').trace.facts).toMatchObject({ 'search-xss': 'block', 'ticket-subject-xss': 'pass' });
    expect(challenge.attempt('exclude-body').trace.facts).toMatchObject({ 'ticket-snippet': 'pass', 'ticket-subject-xss': 'block' });
  });

  test('diagnostics are computed from the WAF configuration', () => {
    const output = (id: string) => String(challenge.diagnostics.find((diagnostic) => diagnostic.id === id)?.run());
    expect(output('curl')).toContain('HTTP/1.1 403 Forbidden');
    expect(output('error-log')).toMatch(/\[id "941100"\].*found within ARGS:body/);
    expect(output('error-log')).toContain('Inbound Anomaly Score Exceeded (Total Score: 10)');
    expect(output('replay')).toMatch(/^201 {2}score=0 .*ticket-plain$/m);
    expect(output('by-rule')).toContain('/api/tickets ARGS:body 941100');
    expect(output('setup')).toContain('SecRuleEngine On');
    expect(output('setup')).toContain('inbound_anomaly_score_threshold=5');
    expect(output('exclusions')).toContain('no output');
  });
});
