import { describe, expect, test } from 'vitest';
import type { UnitContent } from '@techverse/domain-contracts';
import type { LabConfig, LabDefinition } from '@techverse/lab-engine';
import { consume, EVENTS, isNewer, KEYS, runsForOneUpload, staleKeys, truth } from './copies';
import { driftScenario, lockedScenario, loopScenario } from './copy-scenarios';
import { content } from './index';

function unit(name: string): UnitContent {
  const found = content.units[`cloud.s3-vaults.${name}`];
  if (!found) throw new Error(`missing unit ${name}`);
  return found;
}

function run(definition: LabDefinition, config: LabConfig) {
  const defaults = Object.fromEntries(definition.params.map((param) => [param.id, param.default])) as LabConfig;
  const merged = { ...defaults, ...config };
  const trace = definition.simulate(merged);
  return { trace, checks: Object.fromEntries(definition.evaluate(trace, merged).map((check) => [check.id, check.passed])) };
}

describe('events', () => {
  test('sequencers of different length are padded on the left', () => {
    expect(isNewer('100', 'FF')).toBe(true);
    expect(isNewer('FF', '100')).toBe(false);
    expect(isNewer('A1', 'A1')).toBe(false);
  });

  test('the sequencer orders the writes of one key as their times do', () => {
    for (const key of KEYS) {
      const writes = EVENTS.filter((event) => event.key === key).sort((a, b) => a.at - b.at);
      expect(isNewer(writes.at(-1)?.sequencer ?? '', writes[0]?.sequencer ?? '')).toBe(true);
    }
  });

  test('each weaker consumer repairs one order only', () => {
    expect(staleKeys(consume('last-arrival'))).toEqual(KEYS);
    expect(staleKeys(consume('sort-batch'))).toEqual(['orders/1042.json', 'orders/1043.json']);
    expect(staleKeys(consume('dedupe'))).toEqual(['orders/1041.json', 'orders/1042.json']);
    expect(staleKeys(consume('sequencer'))).toEqual([]);
    expect(truth('orders/1042.json').status).toBe('refunded');
  });

  test('a loop ends only because Lambda stops it', () => {
    expect(runsForOneUpload(false)).toBe(1);
    expect(runsForOneUpload(true)).toBe(16);
  });
});

describe('the copy scenarios', () => {
  test('end as they are meant to', () => {
    expect(driftScenario().outcome).toMatchObject({ ok: false, code: 'buckets-differ' });
    expect(lockedScenario().outcome).toMatchObject({ ok: true, code: 'version-survived' });
    expect(loopScenario().outcome).toMatchObject({ ok: false, code: 'recursion' });
  });
});

describe('the second vault', () => {
  const found = unit('second-vault');
  if (found.kind !== 'lab') throw new Error('not a lab');
  const { lab } = found;
  const SOLUTION: LabConfig = { backfill: 'batch', kms: 'replica-key', deleteMarkers: false, timeControl: true, lock: 'compliance', lockDays: 365 };

  test('the default fails and a complete, locked, dated copy passes', () => {
    expect(run(lab, {}).trace.outcome).toMatchObject({ ok: false, code: 'incomplete' });
    const solved = run(lab, SOLUTION);
    expect(Object.values(solved.checks).every(Boolean)).toBe(true);
    expect(solved.trace.outcome).toMatchObject({ ok: true, code: 'protected' });
  });

  test.each<[string, LabConfig, string]>([
    ['a rule does not copy old objects', { backfill: 'none' }, 'complete'],
    ['creating the rule again does not either', { backfill: 'new-rule' }, 'complete'],
    ['KMS objects are skipped', { kms: 'skip' }, 'complete'],
    ['the key must be in the destination Region', { kms: 'source-key' }, 'complete'],
    ['replicated markers hide the backup', { deleteMarkers: true }, 'accident'],
    ['no deadline without Time Control', { timeControl: false }, 'on-time'],
    ['an administrator bypasses governance', { lock: 'governance' }, 'attack'],
    ['versioning alone does not stop an administrator', { lock: 'none' }, 'attack'],
    ['a month is too short', { lockDays: 30 }, 'kept'],
    ['the maximum cannot be erased', { lockDays: 3650 }, 'erasable'],
  ])('%s', (_, change, failing) => {
    expect(run(lab, { ...SOLUTION, ...change }).checks[failing]).toBe(false);
  });
});

describe('the stale catalogue', () => {
  const found = unit('stale-catalogue');
  if (found.kind !== 'challenge') throw new Error('not a challenge');
  const { challenge } = found;

  test('only the sequencer solves it', () => {
    expect(challenge.symptom().outcome).toMatchObject({ ok: false, code: 'stale-rows' });
    expect(challenge.fixes.filter((fix) => challenge.attempt(fix.id).solved).map((fix) => fix.id)).toEqual(['sequencer']);
  });

  test('the diagnostics show late and repeated messages', () => {
    const output = Object.fromEntries(challenge.diagnostics.map((entry) => [entry.id, entry.run()]));
    expect(output.compare).toMatch(/orders\/1042\.json\s+paid\s+refunded/);
    expect(output.queue).toMatch(/writes to the bucket\s+6\nmessages handled\s+7/);
    expect(output.messages?.split('\n')).toHaveLength(EVENTS.length + 1);
  });
});
