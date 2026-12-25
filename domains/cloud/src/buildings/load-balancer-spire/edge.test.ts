import { describe, expect, test } from 'vitest';
import type { UnitContent } from '@techverse/domain-contracts';
import type { LabConfig, LabDefinition } from '@techverse/lab-engine';
import { ALIAS_TTL, createEdge, detection, DISABLED, flapsOn, lifetime, OPTIMIZED, recovery, USE_ORIGIN, type FailoverSetup, type Origin } from './edge';
import { failoverScenario, originErrorScenario, staleAssetScenario } from './edge-scenarios';
import { content } from './index';

const ID = 'cloud.load-balancer-spire';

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

describe('the cache at the edge', () => {
  test('a policy clamps what the origin asks for, and its minimum beats no-store', () => {
    expect(lifetime(OPTIMIZED)).toBe(86_400);
    expect(lifetime(OPTIMIZED, 'private, no-store')).toBe(1);
    expect(lifetime(USE_ORIGIN, 'private, no-store')).toBe(0);
    expect(lifetime(USE_ORIGIN, 'max-age=0, s-maxage=60')).toBe(60);
    expect(lifetime(DISABLED, 'public, max-age=3600')).toBe(0);
  });

  test('the key decides who shares a copy', () => {
    const page: Origin = (_, { session }) => ({ status: 200, body: session ?? '', cacheControl: 's-maxage=60' });
    const shared = createEdge(OPTIMIZED, page);
    shared.get(0, { path: '/', session: 'a' });
    expect(shared.get(1, { path: '/', session: 'b' })).toMatchObject({ body: 'a', xCache: 'Hit from cloudfront', age: 1 });
    const separate = createEdge(USE_ORIGIN, page);
    separate.get(0, { path: '/', session: 'a' });
    expect(separate.get(1, { path: '/', session: 'b' })).toMatchObject({ body: 'b', fromOrigin: true });
  });

  test('a failing origin is hidden by an old copy, and its error is cached without one', () => {
    const origin: Origin = (at) => (at >= 100 && at < 110 ? { status: 503, body: 'down' } : { status: 200, body: 'up', cacheControl: 's-maxage=60' });
    const warm = createEdge(OPTIMIZED, origin);
    warm.get(0, { path: '/' });
    expect(warm.get(100, { path: '/' })).toMatchObject({ status: 200, stale: true });
    const cold = createEdge(OPTIMIZED, origin);
    expect(cold.get(109, { path: '/' }).status).toBe(503);
    expect(cold.get(118, { path: '/' })).toMatchObject({ status: 503, fromOrigin: false });
    expect(cold.get(119, { path: '/' }).status).toBe(200);
  });
});

describe('failover', () => {
  const setup: FailoverSetup = { source: 'checkout', interval: 10, threshold: 3, ttl: 60 };

  test('takes detection plus the TTL, and never starts when the check sees nothing', () => {
    expect(recovery(setup)).toBe(90);
    expect(recovery({ ...setup, interval: 30, ttl: 300 })).toBe(390);
    expect(detection({ ...setup, source: 'ping' })).toBeUndefined();
    expect(recovery({ ...setup, source: 'target-health' })).toBeUndefined();
    expect(ALIAS_TTL).toBe(60);
  });

  test('one failed check is enough for a false alarm', () => {
    expect(flapsOn({ ...setup, threshold: 1 }, 12)).toBe(true);
    expect(flapsOn(setup, 12)).toBe(false);
  });
});

describe('the scenarios', () => {
  test('end as they are meant to', () => {
    expect(staleAssetScenario()).toMatchObject({ outcome: { ok: true, code: 'versioned' }, facts: { staleAge: 3660, body: '/* release 41 */' } });
    expect(originErrorScenario()).toMatchObject({ outcome: { ok: true, code: 'recovered' }, facts: { cachedError: 503 } });
    expect(failoverScenario()).toMatchObject({ outcome: { ok: false, code: 'no-failover' }, facts: { withDeepCheck: 150 } });
  });

  test('have a readable length', () => {
    for (const build of [staleAssetScenario, originErrorScenario, failoverScenario]) {
      const { steps } = build();
      expect(steps.length).toBeGreaterThanOrEqual(6);
      expect(steps.length).toBeLessThanOrEqual(14);
    }
  });
});

describe('the edge lab', () => {
  const found = unit('ready-at-the-edge');
  if (found.kind !== 'lab') throw new Error('not a lab');
  const { lab } = found;
  const SOLUTION: LabConfig = { account: 'disabled', html: 'short', versioned: true, source: 'checkout', checks: '10x3', ttl: 60 };

  test('the defaults leak a page, the recommended setup passes', () => {
    expect(run(lab, {}).trace.outcome).toMatchObject({ ok: false, code: 'leak' });
    for (const account of ['disabled', 'use-origin']) {
      const solved = run(lab, { ...SOLUTION, account });
      expect(solved.trace.outcome).toMatchObject({ ok: true, code: 'ready' });
      expect(Object.values(solved.checks).every(Boolean)).toBe(true);
    }
  });

  test.each<[string, LabConfig, string]>([
    ['a minimum TTL of one second is enough to leak', { account: 'optimized' }, 'no-leak'],
    ['a shield for the origin leaks', { account: 'shield' }, 'no-leak'],
    ['a home page without a header hides the release', { html: 'none' }, 'fresh'],
    ['fixed names hide the release', { versioned: false }, 'fresh'],
    ['no-store sends the home page traffic to the origin', { html: 'no-store' }, 'hit-ratio'],
    ['the load balancer does not see the outage', { source: 'target-health' }, 'failover'],
    ['/ping does not see the outage', { source: 'ping' }, 'failover'],
    ['slow checks take too long', { checks: '30x3' }, 'failover'],
    ['a long TTL takes too long', { ttl: 300 }, 'failover'],
    ['the fastest settings fail over on a blip', { checks: '10x1', ttl: 10 }, 'steady'],
  ])('%s', (_, change, failing) => {
    expect(run(lab, { ...SOLUTION, ...change }).checks[failing]).toBe(false);
  });
});

describe('somebody else\'s orders', () => {
  const found = unit('wrong-page');
  if (found.kind !== 'challenge') throw new Error('not a challenge');
  const { challenge } = found;

  test('Ben gets the page of Anna', () => {
    expect(challenge.symptom()).toMatchObject({ outcome: { ok: false, code: 'wrong-customer' }, facts: { wrong: true } });
  });

  test('only disabling the cache gives everybody a current page of their own', () => {
    expect(challenge.fixes.filter((fix) => challenge.attempt(fix.id).solved).map((fix) => fix.id)).toEqual(['caching-disabled']);
    expect(challenge.attempt('cookie-in-key').trace.outcome.code).toBe('outdated');
  });

  test('the diagnostics show the cause', () => {
    const output = Object.fromEntries(challenge.diagnostics.map((entry) => [entry.id, entry.run()]));
    expect(output.edge).toContain('Hit from cloudfront');
    expect(output.edge).toContain('Anna');
    expect(output.direct).toContain('Ben');
    expect(output.log).toContain('1 of 3 requests');
    expect(output.policy).toContain('"MinTTL": 60');
  });
});
