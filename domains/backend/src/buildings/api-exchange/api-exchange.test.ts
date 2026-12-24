import { describe, expect, test } from 'vitest';
import type { UnitContent } from '@techverse/domain-contracts';
import type { LabConfig, LabDefinition } from '@techverse/lab-engine';
import { content } from './index';
import { READS, runCache } from './ttl-lab';

const ID = 'backend.api-exchange';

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

function run(definition: LabDefinition, config: LabConfig) {
  const defaults = Object.fromEntries(definition.params.map((param) => [param.id, param.default])) as LabConfig;
  const merged = { ...defaults, ...config };
  const trace = definition.simulate(merged);
  return { trace, checks: Object.fromEntries(definition.evaluate(trace, merged).map((check) => [check.id, check.passed])) };
}

describe('api exchange: TTL and invalidation lab', () => {
  test('the counts add up to one read every 500 ms', () => {
    const result = runCache(600, 'ttl-only');
    expect(READS).toBe(1200);
    expect(result.hits + result.misses).toBe(1200);
  });

  test('a long TTL alone is fast but serves old prices for minutes', () => {
    const { checks, trace } = run(lab('ttl-tuning'), {});
    expect(checks).toEqual({ 'hit-ratio': true, fresh: false, 'safety-net': true });
    expect(Number(trace.facts?.maxStaleMs)).toBeGreaterThan(400_000);
    expect(trace.outcome.ok).toBe(false);
  });

  test('a short TTL alone is fresh but sends one read in eleven to PostgreSQL', () => {
    const result = runCache(5, 'ttl-only');
    expect(result.hitRatio).toBeCloseTo(90.8, 1);
    expect(result.maxStaleMs).toBeLessThanOrEqual(5000);
    expect(run(lab('ttl-tuning'), { ttl: 5 }).checks).toEqual({ 'hit-ratio': false, fresh: true, 'safety-net': true });
  });

  test('deleting after the commit passes; before the commit or overwriting leaves an old price behind', () => {
    const passing = run(lab('ttl-tuning'), { ttl: 300, invalidation: 'delete-after-commit' });
    expect(passing.checks).toEqual({ 'hit-ratio': true, fresh: true, 'safety-net': true });
    expect(passing.trace.outcome.ok).toBe(true);
    expect(passing.trace.facts?.finalCached).toBe(1490000);

    const before = runCache(300, 'delete-before-commit');
    expect(before.finalCached).toBe(1690000);
    expect(before.maxStaleMs).toBeGreaterThan(60_000);

    const overwrite = runCache(300, 'set-after-commit');
    // Operator A's SET lands last although operator B committed last.
    expect(overwrite.finalCached).toBe(1590000);
    expect(overwrite.finalCommitted).toBe(1490000);
    expect(run(lab('ttl-tuning'), { ttl: 300, invalidation: 'set-after-commit' }).checks.fresh).toBe(false);
  });

  test('no TTL fails the safety-net check even when invalidation works', () => {
    const { checks, trace } = run(lab('ttl-tuning'), { ttl: 0, invalidation: 'delete-after-commit' });
    expect(trace.facts?.keyTtl).toBe(-1);
    expect(checks).toEqual({ 'hit-ratio': true, fresh: true, 'safety-net': false });
  });
});

describe('api exchange: noon stampede', () => {
  const found = unit('noon-stampede');
  if (found.kind !== 'challenge') throw new Error('not a challenge');
  const challenge = found.challenge;
  const output = (id: string) => String(challenge.diagnostics.find((diagnostic) => diagnostic.id === id)?.run());

  test('the symptom is a burst of refused connections when the key expires', () => {
    const symptom = challenge.symptom();
    expect(symptom.outcome.ok).toBe(false);
    expect(Number(symptom.facts?.fatal)).toBeGreaterThan(500);
    expect(Number(symptom.facts?.dbQueries)).toBeGreaterThan(80);
  });

  test('only the per-key lock solves it', () => {
    const solved = Object.fromEntries(challenge.fixes.map((fix) => [fix.id, challenge.attempt(fix.id).solved]));
    expect(solved).toEqual({ 'bigger-pool': false, 'max-connections': false, 'longer-ttl': false, 'ttl-jitter': false, 'single-flight': true });
    const lock = challenge.attempt('single-flight').trace.facts;
    expect(lock).toMatchObject({ errors: 0, dbQueries: 1 });
    expect(Number(lock?.p99)).toBeLessThan(500);
    // More connections trades refusals for pool timeouts.
    expect(challenge.attempt('max-connections').trace.facts).toMatchObject({ fatal: 0 });
    expect(Number(challenge.attempt('max-connections').trace.facts?.timeouts)).toBeGreaterThan(0);
  });

  test('diagnostics are computed from the broken run', () => {
    const symptom = challenge.symptom().facts ?? {};
    expect(output('errors')).toContain(`${symptom.fatal} error: sorry, too many clients already`);
    expect(output('activity')).toMatch(/home-api\s+\| active \| SELECT .*\|\s+85$/m);
    expect(output('limits')).toContain('max=25');
    expect(output('ttl')).toContain("redis.setex('home:featured', 300");
    const keyspace = output('keyspace');
    expect(keyspace).toMatch(/keyspace_misses:\d+/);
  });
});
