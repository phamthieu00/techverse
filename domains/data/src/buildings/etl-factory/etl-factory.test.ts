import { describe, expect, test } from 'vitest';
import type { UnitContent } from '@techverse/domain-contracts';
import type { LabDefinition } from '@techverse/lab-engine';
import { content } from './index';
import { reconcile } from './timezone-challenge';

const ID = 'data.etl-factory';

function unit(name: string): UnitContent {
  const found = content.units[`${ID}.${name}`];
  if (!found) throw new Error(`missing unit ${name}`);
  return found;
}

function lab(): LabDefinition {
  const found = unit('incremental-load');
  if (found.kind !== 'lab') throw new Error('not a lab');
  return found.lab;
}

function run(config: Record<string, string>) {
  const definition = lab();
  const defaults = Object.fromEntries(definition.params.map((param) => [param.id, param.default]));
  const merged = { ...defaults, ...config } as Parameters<LabDefinition['simulate']>[0];
  const trace = definition.simulate(merged);
  return { trace, facts: trace.facts ?? {}, checks: Object.fromEntries(definition.evaluate(trace, merged).map((check) => [check.id, check.passed])) };
}

describe('etl factory: incremental load lab', () => {
  test('the default (created_at + append) duplicates the retry and misses the refund', () => {
    const { trace, facts, checks } = run({});
    expect(trace.outcome.ok).toBe(false);
    expect(facts).toMatchObject({ rows: 12, orders: 10, duplicates: 2, stale: 2, missing: 0, retryChanged: true });
    expect(checks).toEqual({ 'no-duplicates': false, fresh: false, 'retry-safe': false, incremental: true });
  });

  test('updated_at + MERGE is the only configuration that passes every check', () => {
    const passing: string[] = [];
    for (const filter of ['full', 'created', 'updated']) {
      for (const mode of ['append', 'merge', 'replace-day']) {
        const { trace, checks } = run({ filter, mode });
        const all = Object.values(checks).every(Boolean);
        expect(all, `${filter}/${mode}`).toBe(trace.outcome.ok);
        if (all) passing.push(`${filter}/${mode}`);
      }
    }
    expect(passing).toEqual(['updated/merge']);
    const { facts } = run({ filter: 'updated', mode: 'merge' });
    expect(facts).toMatchObject({ rows: 10, duplicates: 0, stale: 0, scanned: 11, windowChanges: 11, revenue: 1635000, expectedRevenue: 1635000 });
  });

  test('wrong choices fail for the right reason', () => {
    expect(run({ filter: 'full', mode: 'merge' }).facts).toMatchObject({ duplicates: 0, stale: 0, fullScan: true, scanned: 28 });
    expect(run({ filter: 'created', mode: 'merge' }).facts).toMatchObject({ duplicates: 0, stale: 2, retryChanged: false });
    // Deleting the run's order_date cannot remove the older orders that changed today: they pile up on every try.
    expect(run({ filter: 'updated', mode: 'replace-day' }).facts).toMatchObject({ rows: 14, duplicates: 4, retryChanged: true });
  });
});

describe('etl factory: midnight in Hanoi', () => {
  const found = unit('midnight-in-hanoi');
  if (found.kind !== 'challenge') throw new Error('not a challenge');
  const challenge = found.challenge;

  test('the symptom: 14 March is off by the orders placed after midnight in Hanoi', () => {
    const symptom = challenge.symptom();
    expect(symptom.outcome.ok).toBe(false);
    expect(symptom.facts).toMatchObject({ dashboard14: 2530000, ledger14: 2635000, mismatchedDays: 3 });
    expect(reconcile().map((day) => [day.day, day.dashboard.revenue, day.ledger.revenue])).toEqual([
      ['2026-03-13', 2294000, 1884000],
      ['2026-03-14', 2530000, 2635000],
      ['2026-03-15', 1340000, 2110000],
    ]);
  });

  test('only deriving order_date in the business time zone reconciles', () => {
    const solved = Object.fromEntries(challenge.fixes.map((fix) => [fix.id, challenge.attempt(fix.id).solved]));
    expect(solved).toEqual({ rerun: false, distinct: false, 'shift-window': false, 'dashboard-tz': false, 'local-date': true });
    expect(challenge.attempt('shift-window').trace.facts).toMatchObject({ dashboard14: 2530000 });
  });

  test('diagnostics are computed from the broken pipeline', () => {
    const output = (id: string) => String(challenge.diagnostics.find((diagnostic) => diagnostic.id === id)?.run());
    expect(output('counts')).toMatch(/^\s+19 \|\s+19$/m);
    expect(output('dashboard')).toMatch(/2026-03-14\s+\|\s+7 \|\s+2530000/);
    expect(output('ledger')).toMatch(/2026-03-14\s+\|\s+7 \|\s+2635000/);
    const diff = output('diff');
    expect(diff).toContain('(6 rows)');
    expect(diff).toMatch(/2007 \| 2026-03-13 17:45:00\+00 \| 2026-03-13 \| 2026-03-14/);
    expect(output('run-log')).not.toMatch(/\|\s+(\d+) \|\s+(?!\1)\d+$/m);
  });
});
