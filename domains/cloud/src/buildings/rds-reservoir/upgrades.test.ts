import { describe, expect, test } from 'vitest';
import type { UnitContent } from '@techverse/domain-contracts';
import type { LabConfig, LabDefinition } from '@techverse/lab-engine';
import { content } from './index';
import { degradedScenario, quorumScenario, READERS, tierScenario } from './upgrade-scenarios';
import { ARCHIVE, explain, planHistory, promoted, READ_QUORUM, storage, WRITE_QUORUM, COPIES } from './upgrades';

function unit(name: string): UnitContent {
  const found = content.units[`cloud.rds-reservoir.${name}`];
  if (!found) throw new Error(`missing unit ${name}`);
  return found;
}

function run(definition: LabDefinition, config: LabConfig) {
  const defaults = Object.fromEntries(definition.params.map((param) => [param.id, param.default])) as LabConfig;
  const merged = { ...defaults, ...config };
  const trace = definition.simulate(merged);
  return { trace, checks: Object.fromEntries(definition.evaluate(trace, merged).map((check) => [check.id, check.passed])) };
}

describe('Aurora', () => {
  test('the quorums overlap and survive a zone plus one copy', () => {
    expect(WRITE_QUORUM + READ_QUORUM).toBeGreaterThan(COPIES);
    expect(storage(2)).toMatchObject({ canWrite: true, canRead: true });
    expect(storage(3)).toMatchObject({ canWrite: false, canRead: true });
  });

  test('the tier decides before the size', () => {
    expect(promoted(READERS).id).toBe('orders-reporting');
    expect(promoted(READERS.map((reader) => ({ ...reader, tier: 1 }))).id).toBe('orders-reader-1');
  });
});

describe('the planner', () => {
  test('without statistics it expects 200 distinct customers and scans', () => {
    expect(planHistory(true)).toMatchObject({ kind: 'nested-loop', estimatedOrders: 12 });
    const blind = planHistory(false);
    expect(blind).toMatchObject({ kind: 'hash-join', estimatedOrders: ARCHIVE.orders / 200 });
    expect(blind.cost).toBeLessThan(blind.otherCost);
    expect(blind.ms / planHistory(true).ms).toBeGreaterThan(1000);
    expect(explain(blind).join('\n')).toContain('(rows=200000) (actual rows=12 loops=1)');
  });
});

describe('the upgrade scenarios', () => {
  test('end as they are meant to', () => {
    expect(quorumScenario().outcome).toMatchObject({ ok: true, code: 'zone-plus-one' });
    expect(tierScenario().outcome).toMatchObject({ ok: false, code: 'promoted-too-small' });
    expect(degradedScenario().outcome).toMatchObject({ ok: false, code: 'replication-degraded' });
  });
});

describe('the upgrade lab', () => {
  const found = unit('switchover-night');
  if (found.kind !== 'lab') throw new Error('not a lab');
  const { lab } = found;
  const SOLUTION: LabConfig = { method: 'blue-green', hour: 'night', keys: true, freeze: true, greenTest: 'reads', analyze: 'before' };

  test('the default is a long outage, the prepared switchover passes', () => {
    expect(run(lab, {}).trace.outcome).toMatchObject({ ok: false, code: 'long-outage' });
    const solved = run(lab, SOLUTION);
    expect(Object.values(solved.checks).every(Boolean)).toBe(true);
    expect(solved.trace.outcome).toMatchObject({ ok: true, code: 'upgraded' });
  });

  test.each<[string, LabConfig, string]>([
    ['an upgrade in place stops writes too long', { method: 'in-place' }, 'outage'],
    ['the lag of the evening exceeds the timeout', { hour: 'evening' }, 'upgraded'],
    ['a migration degrades replication', { freeze: false }, 'consistent'],
    ['a table without a key degrades it too', { keys: false }, 'consistent'],
    ['test orders on green collide', { greenTest: 'writes' }, 'consistent'],
    ['a green side nobody read is cold', { greenTest: 'none' }, 'speed'],
    ['statistics after the switch are late', { analyze: 'after' }, 'speed'],
    ['autovacuum is later still', { analyze: 'never' }, 'speed'],
  ])('%s', (_, change, failing) => {
    expect(run(lab, { ...SOLUTION, ...change }).checks[failing]).toBe(false);
  });
});

describe('the morning after the upgrade', () => {
  const found = unit('slow-after-upgrade');
  if (found.kind !== 'challenge') throw new Error('not a challenge');
  const { challenge } = found;

  test('only ANALYZE solves it, a restore is fast and loses orders', () => {
    expect(challenge.symptom().outcome).toMatchObject({ ok: false, code: 'full-scan' });
    expect(challenge.fixes.filter((fix) => challenge.attempt(fix.id).solved).map((fix) => fix.id)).toEqual(['analyze']);
    expect(challenge.attempt('restore').trace.outcome.code).toBe('orders-lost');
  });

  test('the diagnostics show the estimate and the tables without statistics', () => {
    const output = Object.fromEntries(challenge.diagnostics.map((entry) => [entry.id, entry.run()]));
    expect(output.explain).toContain('Seq Scan on order_archive_items');
    expect(output.activity).toMatch(/order_archive\s+0\s+never/);
    expect(output.statistics).not.toContain('archive');
    expect(output.indexes).not.toMatch(/\| f/);
  });
});
