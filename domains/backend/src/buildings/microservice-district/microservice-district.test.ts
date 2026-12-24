import { describe, expect, test } from 'vitest';
import type { UnitContent } from '@techverse/domain-contracts';
import type { LabConfig, LabDefinition } from '@techverse/lab-engine';
import { grpcTimeout } from './deadline-budget';
import { content } from './index';
import { breakerStats, runBrownout } from './loyalty-brownout';
import { PEAK_LIMIT, runRetries } from './retry-storm';
import { traceparent, traceId, spanId } from './services';

const ID = 'backend.microservice-district';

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

describe('microservice district: wire formats', () => {
  test('grpc-timeout uses at most 8 digits, like grpc-go', () => {
    expect(grpcTimeout(250)).toBe('250000u');
    expect(grpcTimeout(2_963)).toBe('2963000u');
    expect(grpcTimeout(50)).toBe('50000000n');
  });

  test('traceparent is version-traceid-parentid-flags', () => {
    expect(traceparent(traceId(1), spanId(1))).toMatch(/^00-[0-9a-f]{32}-[0-9a-f]{16}-01$/);
  });
});

describe('microservice district: deadline budget', () => {
  const viz = (() => {
    const found = unit('deadline-budget');
    if (found.kind !== 'visualization') throw new Error('not a visualization');
    return found;
  })();
  const traces = Object.fromEntries(viz.scenarios.map((scenario) => [scenario.id, scenario.build()]));

  test('without a deadline the user gets a 504 and the work carries on', () => {
    expect(traces['no-deadline']?.outcome.code).toBe('gateway-timeout');
    expect(traces['no-deadline']?.facts).toMatchObject({ status: 504 });
    expect(Number(traces['no-deadline']?.facts?.wastedMs)).toBeGreaterThan(5_000);
  });

  test('a propagated deadline degrades within budget and wastes nothing', () => {
    expect(traces.deadline?.outcome).toMatchObject({ ok: true, code: 'degraded' });
    expect(traces.deadline?.facts).toMatchObject({ status: 200, wastedMs: 0 });
    expect(Number(traces.deadline?.facts?.userMs)).toBeLessThan(500);
  });

  test('the breaker fails fast, probes once and closes', () => {
    expect(traces.breaker?.facts).toMatchObject({ probes: 1, rejectedInHalfOpen: 1, finalState: 'closed' });
    expect(Number(traces.breaker?.facts?.openRequestMs)).toBeLessThan(100);
  });
});

describe('microservice district: retry storm lab', () => {
  const lab = (() => {
    const found = unit('retry-storm');
    if (found.kind !== 'lab') throw new Error('not a lab');
    return found.lab;
  })();

  test('the default (3 attempts at every layer) amplifies 27× and never recovers', () => {
    const { checks, trace } = run(lab, {});
    expect(trace.facts).toMatchObject({ peak: 5_400, recoveredAt: -1 });
    expect(checks).toEqual({ transient: false, peak: false, recovers: false });
    expect(trace.outcome.code).toBe('metastable');
  });

  test('no retries keeps the load flat but lets 5 % transient errors through', () => {
    const { checks } = run(lab, { retryAt: 'none' });
    expect(checks).toEqual({ transient: false, peak: true, recovers: true });
  });

  test('one retrying layer without a budget still triples the load and stays stuck', () => {
    const { checks, trace } = run(lab, { retryAt: 'leaf' });
    expect(trace.facts?.peak).toBe(600);
    expect(checks).toEqual({ transient: false, peak: false, recovers: false });
  });

  test('deadline propagation alone recovers but does not cap the amplification', () => {
    const { checks } = run(lab, { deadline: true });
    expect(checks).toEqual({ transient: false, peak: false, recovers: true });
  });

  test('budgets at every layer cap the load but abandoned work delays recovery', () => {
    const { checks, trace } = run(lab, { budget: true });
    expect(Number(trace.facts?.peak)).toBeLessThanOrEqual(PEAK_LIMIT);
    expect(Number(trace.facts?.wasted)).toBeGreaterThan(0);
    expect(checks).toEqual({ transient: false, peak: true, recovers: false });
  });

  test('budgets at every layer plus deadline propagation pass', () => {
    const { checks, trace } = run(lab, { budget: true, deadline: true });
    expect(Object.values(checks).every(Boolean)).toBe(true);
    expect(trace.outcome.ok).toBe(true);
  });

  test('one retrying layer with a budget passes on its own', () => {
    for (const retryAt of ['leaf', 'edge']) {
      const { checks, trace } = run(lab, { retryAt, budget: true });
      expect(checks).toEqual({ transient: true, peak: true, recovers: true });
      expect(trace.facts).toMatchObject({ peak: 240, wasted: 0 });
    }
  });

  test('a single attempt is the same as no retries', () => {
    expect(runRetries({ retryAt: 'every-layer', attempts: 1, budget: false, deadline: false }).transientSuccess).toBeCloseTo(0.95, 5);
  });
});

describe('microservice district: loyalty brownout', () => {
  const challenge = (() => {
    const found = unit('loyalty-brownout');
    if (found.kind !== 'challenge') throw new Error('not a challenge');
    return found.challenge;
  })();
  const output = (id: string) => String(challenge.diagnostics.find((diagnostic) => diagnostic.id === id)?.run());

  test('the symptom: threads exhausted, every checkout times out, cards charged twice', () => {
    const facts = challenge.symptom().facts ?? {};
    expect(facts.successRate).toBe(0);
    expect(Number(facts.duplicates)).toBeGreaterThan(1_000);
    expect(Number(facts.saturatedAt)).toBeGreaterThan(120);
  });

  test('only isolating loyalty solves it', () => {
    const solved = Object.fromEntries(challenge.fixes.map((fix) => [fix.id, challenge.attempt(fix.id).solved]));
    expect(solved).toEqual({ 'scale-out': false, 'gateway-timeout': false, 'breaker-defaults': false, 'idempotency-key': false, 'isolate-loyalty': true });
    expect(runBrownout('scale-out').saturatedAt).toBeGreaterThan(runBrownout().saturatedAt ?? 0);
    expect(runBrownout('gateway-timeout').p99).toBeGreaterThan(25);
    expect(breakerStats(runBrownout('breaker-defaults'))).toMatchObject({ state: 'CLOSED', slowRate: 0, failureRate: 0 });
    expect(runBrownout('idempotency-key')).toMatchObject({ duplicates: 0, successRate: 0 });
    const fixed = runBrownout('isolate-loyalty');
    expect(fixed).toMatchObject({ duplicates: 0, successRate: 1, bulkheadFull: 0 });
    expect(fixed.p99).toBeLessThan(1);
  });

  test('the diagnostics point at the loyalty call', () => {
    expect(output('envoy')).toMatch(/\d+ 504 UT/);
    expect(output('threads')).toContain('"value":200.0');
    expect(output('thread-dump')).toContain('LoyaltyClient.awardPoints');
    expect(output('trace')).toMatch(/POST \/v1\/points\s+checkout-api\s+\+\d+ ms\s+25\.00 s/);
    expect(output('trace')).toContain('ClientAbortException');
    expect(output('latency')).toContain('{uri="/v1/points"} => 25.004');
    expect(output('config')).toContain('loyalty:   { base-url: http://loyalty:8080 }');
  });
});
