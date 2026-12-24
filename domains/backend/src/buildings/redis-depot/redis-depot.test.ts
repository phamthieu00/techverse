import { describe, expect, test } from 'vitest';
import type { UnitContent } from '@techverse/domain-contracts';
import { localize } from '@techverse/i18n';
import type { LabConfig, LabDefinition } from '@techverse/lab-engine';
import { content } from './index';
import { runLimiter } from './login-limiter';
import { cli } from './redis';

const ID = 'backend.redis-depot';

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

describe('redis depot: redis-cli replies', () => {
  test('nested arrays are numbered and indented like redis-cli', () => {
    expect(cli(['0', ['sess:a', 'sess:b']])).toEqual(['1) "0"', '2) 1) "sess:a"', '   2) "sess:b"']);
    expect(cli(null)).toEqual(['(nil)']);
    expect(cli(3)).toEqual(['(integer) 3']);
  });
});

describe('redis depot: one thread', () => {
  const viz = (() => {
    const found = unit('one-thread');
    if (found.kind !== 'visualization') throw new Error('not a visualization');
    return found;
  })();
  const facts = Object.fromEntries(viz.scenarios.map((scenario) => [scenario.id, scenario.build().facts]));

  test('ordinary commands barely wait', () => {
    expect(facts.interleaved).toMatchObject({ timeouts: 0, slowCommands: 0 });
    expect(Number(facts.interleaved?.maxApiWaitUs)).toBeLessThan(10);
  });

  test('KEYS over 12M keys blocks everyone past their socket timeout', () => {
    expect(facts['keys-stall']).toMatchObject({ keysMs: 480, timeouts: 4, slowCommands: 1 });
  });

  test('SCAN keeps every API wait under 100 µs', () => {
    expect(facts.scan).toMatchObject({ timeouts: 0, slowCommands: 0 });
    expect(Number(facts.scan?.maxApiWaitUs)).toBeLessThan(100);
  });
});

describe('redis depot: login limiter lab', () => {
  const lab = (() => {
    const found = unit('login-limiter');
    if (found.kind !== 'lab') throw new Error('not a lab');
    return found.lab;
  })();

  test('the default (fixed window, separate round trips) fails every check', () => {
    const { checks, trace } = run(lab, {});
    expect(trace.facts).toMatchObject({ aliceMaxPerWindow: 12, bobRejected: 2 });
    expect(checks).toEqual({ 'limit-holds': false, 'bob-not-locked': false, 'always-ttl': false });
    expect(trace.outcome.ok).toBe(false);
  });

  test('an atomic fixed window still lets a burst through across the boundary', () => {
    for (const execution of ['multi', 'lua']) {
      const { checks, trace } = run(lab, { execution });
      expect(trace.facts).toMatchObject({ aliceMaxPerWindow: 9 });
      expect(checks).toEqual({ 'limit-holds': false, 'bob-not-locked': true, 'always-ttl': true });
    }
  });

  test('a sliding log with separate commands races and leaks a key without TTL', () => {
    const { checks, trace } = run(lab, { algorithm: 'sliding' });
    expect(trace.facts).toMatchObject({ aliceMaxPerWindow: 7, bobRejected: 0 });
    expect(checks).toEqual({ 'limit-holds': false, 'bob-not-locked': true, 'always-ttl': false });
  });

  test('a sliding log done atomically passes, with MULTI or with Lua', () => {
    for (const execution of ['multi', 'lua']) {
      const { checks, trace } = run(lab, { algorithm: 'sliding', execution });
      expect(Object.values(checks).every(Boolean)).toBe(true);
      expect(trace.outcome.ok).toBe(true);
      expect(trace.facts).toMatchObject({ aliceMaxPerWindow: 5, bobRejected: 0, maxNoTtlMs: 0 });
    }
  });

  test('the crash leaves bob’s fixed-window counter without a TTL until he is locked out', () => {
    expect(localize(runLimiter('fixed', 'round-trips').finalKeys.bob, 'en')).toBe('5 · TTL -1 (none)');
  });
});

describe('redis depot: vanishing sessions', () => {
  const challenge = (() => {
    const found = unit('vanishing-sessions');
    if (found.kind !== 'challenge') throw new Error('not a challenge');
    return found.challenge;
  })();
  const output = (id: string) => String(challenge.diagnostics.find((diagnostic) => diagnostic.id === id)?.run());

  test('the symptom: sessions evicted after about four idle minutes', () => {
    const facts = challenge.symptom().facts ?? {};
    expect(Number(facts.horizonS)).toBeGreaterThan(200);
    expect(Number(facts.horizonS)).toBeLessThan(300);
    expect(Number(facts.affectedUsers)).toBeGreaterThan(5_000);
    expect(facts.failedLoginsPerHour).toBe(0);
  });

  test('only separating sessions from the cache solves it', () => {
    const solved = Object.fromEntries(challenge.fixes.map((fix) => [fix.id, challenge.attempt(fix.id).solved]));
    expect(solved).toEqual({ 'volatile-lru': false, noeviction: false, 'more-memory': false, appendonly: false, split: true });
    const base = challenge.symptom().facts ?? {};
    expect(challenge.attempt('volatile-lru').trace.facts?.affectedUsers).toBe(base.affectedUsers);
    expect(challenge.attempt('appendonly').trace.facts?.affectedUsers).toBe(base.affectedUsers);
    expect(Number(challenge.attempt('noeviction').trace.facts?.failedLoginsPerHour)).toBeGreaterThan(0);
    const more = challenge.attempt('more-memory').trace.facts ?? {};
    expect(Number(more.horizonS)).toBeGreaterThan(Number(base.horizonS));
    expect(Number(more.affectedUsers)).toBeGreaterThan(0);
    expect(challenge.attempt('split').trace.facts).toMatchObject({ affectedUsers: 0, failedLoginsPerHour: 0 });
  });

  test('the diagnostics point at eviction, not expiry', () => {
    expect(output('info-memory')).toContain('maxmemory_policy:allkeys-lru');
    expect(output('info-memory')).toContain('used_memory_human:2.00G');
    expect(output('info-stats')).toMatch(/evicted_keys:\d{6,}/);
    expect(output('config')).toContain('"allkeys-lru"');
    expect(output('app-log')).toContain('not found (cookie last_seen');
    expect(output('key-mix')).toContain('auth_active_users{window="30m"} 60000');
  });
});
