import { describe, expect, test } from 'vitest';
import type { LabDefinition } from '@techverse/lab-engine';
import type { UnitContent } from '@techverse/domain-contracts';
import { content } from './index';
import { BROKEN, runWorld, sample, worldFor } from './idle-backends';
import { buildRing, hash32, REQUESTS, ringLookup, runTier, TIER } from './ring';
import { leastconnPick } from './scenarios';

const ID = 'networking.load-balancer-plaza';

function unit(name: string): UnitContent {
  const found = content.units[`${ID}.${name}`];
  if (!found) throw new Error(`missing unit ${name}`);
  return found;
}

function run(definition: LabDefinition, config: Record<string, unknown>) {
  const defaults = Object.fromEntries(definition.params.map((param) => [param.id, param.default]));
  const merged = { ...defaults, ...config } as Parameters<LabDefinition['simulate']>[0];
  const trace = definition.simulate(merged);
  const checks = Object.fromEntries(definition.evaluate(trace, merged).map((check) => [check.id, check.passed]));
  return { trace, checks, passed: Object.values(checks).every(Boolean) };
}

describe('load balancer plaza', () => {
  test('every visualization scenario succeeds', () => {
    const viz = unit('request-paths');
    if (viz.kind !== 'visualization') throw new Error('not a visualization');
    const traces = Object.fromEntries(viz.scenarios.map((scenario) => [scenario.id, scenario.build()]));
    for (const [id, trace] of Object.entries(traces)) expect(trace.outcome.ok, `${id}: ${trace.outcome.summary.en}`).toBe(true);
    expect(Object.fromEntries(Object.entries(traces).map(([id, trace]) => [id, trace.outcome.code]))).toEqual({ l4: 'pinned', l7: 'spread', health: 'drained' });
    // L4: leastconn picks the server with the fewest connections, and all three requests follow the connection.
    expect(leastconnPick([3, 2, 4])).toBe(1);
    expect(traces.l4?.facts).toEqual({ app1: 0, app2: 3, app3: 0 });
    // L7: the same three requests, one per server.
    expect(traces.l7?.facts).toEqual({ app1: 1, app2: 1, app3: 1 });
    // fall 3 at inter 2 s: DOWN 4 s after the first failed check.
    expect(traces.health?.facts).toMatchObject({ failedChecks: 3, detectMs: 4000 });
  });

  test('the ring model is deterministic and a lookup wraps around', () => {
    expect(hash32('/img/1.webp')).toBe(hash32('/img/1.webp'));
    expect(REQUESTS).toHaveLength(TIER.urls * TIER.requestsPerUrl);
    const ring = buildRing(3, 4);
    expect(ring.hashes).toHaveLength(12);
    expect([...ring.hashes].sort((a, b) => a - b)).toEqual(ring.hashes);
    expect(ringLookup(ring, 0xffffffff)).toBe(ring.owners[0]);
    expect(JSON.stringify(runTier({ algorithm: 'consistent', points: 160 }))).toBe(JSON.stringify(runTier({ algorithm: 'consistent', points: 160 })));
  });

  test('mod-N hashing moves about 80% of keys from 4 to 5 nodes, a ring about 20%', () => {
    const modulo = runTier({ algorithm: 'hash', points: 1 });
    expect(modulo.moved / TIER.urls).toBeGreaterThan(0.77);
    expect(modulo.moved / TIER.urls).toBeLessThan(0.83);
    const ring = runTier({ algorithm: 'consistent', points: 160 });
    expect(ring.moved / TIER.urls).toBeGreaterThan(0.15);
    expect(ring.moved / TIER.urls).toBeLessThan(0.25);
    // On a ring every moved key moves to the new node; nothing shuffles between the old ones.
    expect(ring.movedBetweenOld).toBe(0);
    expect(ring.hitRatioAfter).toBeGreaterThan(modulo.hitRatioAfter);
  });

  test('cache tier lab: the defaults fail and only a ring with enough points passes', () => {
    const found = unit('hash-ring-lab');
    if (found.kind !== 'lab') throw new Error('not a lab');
    const lab = found.lab;

    // Default: `hash $request_uri` without `consistent`: sticky and even, but a fifth node reshuffles 80% of URLs.
    expect(run(lab, {}).checks).toEqual({ sticky: true, moved: false, even: true });
    expect(run(lab, {}).passed).toBe(false);

    expect(run(lab, { algorithm: 'consistent', points: 160 }).passed).toBe(true);
    expect(run(lab, { algorithm: 'consistent', points: 200 }).passed).toBe(true);

    // Per-request methods do not keep a URL on one node.
    expect(run(lab, { algorithm: 'round-robin' }).checks).toEqual({ sticky: false, moved: false, even: true });
    expect(run(lab, { algorithm: 'least-conn' }).checks.sticky).toBe(false);
    // A ring with one point per server: a few huge arcs, and cache-5 steals more than its share.
    expect(run(lab, { algorithm: 'consistent', points: 1 }).checks).toEqual({ sticky: true, moved: false, even: false });
    // Ten points: few keys move, but the busiest node is far above average.
    expect(run(lab, { algorithm: 'consistent', points: 10 }).checks).toEqual({ sticky: true, moved: true, even: false });
  });

  test('the idle backends: the model pins every call to the first three servers', () => {
    const now = sample(BROKEN, 0);
    expect(now.servers.map((server) => server.conns)).toEqual([4, 4, 4, 0, 0, 0]);
    expect(now.servers.map((server) => server.rps)).toEqual([1200, 1200, 1200, 0, 0, 0]);
    expect(now.idle).toEqual(['pay-4', 'pay-5', 'pay-6']);
    // Reconnecting through L4 spreads connections once, then the 14:20 servers sit idle and the rest run at 90%.
    const reconnected = runWorld(worldFor('roundrobin'));
    expect(reconnected[1]?.ok).toBe(true);
    expect(reconnected[2]?.idle).toEqual(['pay-7', 'pay-8']);
    expect(reconnected[2]?.hottest.utilisation).toBeCloseTo(0.9);
    // L7 balances every call over every server that is up.
    expect(runWorld(worldFor('l7-h2')).map((entry) => Math.max(...entry.servers.map((server) => server.rps)))).toEqual([1200, 600, 675]);
  });

  test('the idle backends: only per-request balancing fixes it for good', () => {
    const found = unit('the-idle-backends');
    if (found.kind !== 'challenge') throw new Error('not a challenge');
    const challenge = found.challenge;
    expect(challenge.symptom().outcome.ok).toBe(false);
    expect(challenge.symptom().outcome.code).toBe('idle-servers');
    expect(challenge.diagnostics.length).toBeGreaterThanOrEqual(4);
    expect(challenge.diagnostics.length).toBeLessThanOrEqual(7);
    expect(challenge.hints).toHaveLength(3);
    expect(challenge.fixes.length).toBeGreaterThanOrEqual(4);
    expect(challenge.fixes.length).toBeLessThanOrEqual(5);

    const solved = Object.fromEntries(challenge.fixes.map((fix) => [fix.id, challenge.attempt(fix.id).solved]));
    expect(solved).toEqual({ 'scale-out': false, weights: false, roundrobin: false, deadline: false, 'l7-h2': true });
    expect(challenge.attempt('roundrobin').trace.facts).toMatchObject({ idleAt15: 0, idleAt25: 2 });
    expect(challenge.attempt('scale-out').trace.facts).toMatchObject({ idleAt15: 6 });

    const output = (id: string) => String(challenge.diagnostics.find((diagnostic) => diagnostic.id === id)?.run());
    expect(output('show-stat')).toContain('be_pay,pay-1,4,4,UP');
    expect(output('show-stat')).toContain('be_pay,pay-4,0,0,UP');
    expect(output('journal')).toContain('Server be_pay/pay-6 is UP, reason: Layer4 check passed');
    expect(output('ss').match(/10\.20\.2\.11:50051/g)).toHaveLength(4);
    expect(output('ss')).not.toContain('10.20.2.14:50051');
    expect(output('prometheus')).toContain('{instance="10.20.2.11:9090"}  1000.0');
    expect(output('prometheus')).toContain('{instance="10.20.2.14:9090"}  0.0');
    // 3 servers × 200 excess calls/s × 60 s.
    expect(output('pod-logs').split('\n')[1]).toBe('36000');
    expect(output('config')).toContain('    mode tcp');
  });
});
