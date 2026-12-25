import { describe, expect, test } from 'vitest';
import type { UnitContent } from '@techverse/domain-contracts';
import type { LabConfig } from '@techverse/lab-engine';
import { deferredRefs, HISTORY_DAYS, incrementalRun, NIGHTS, runNights, sourceAt, sourceOrders, withChildren, type Plan } from './dbt';
import { content } from './index';

function unit(name: string): UnitContent {
  const found = content.units[`data.warehouse-row.${name}`];
  if (!found) throw new Error(`missing unit ${name}`);
  return found;
}

const FAITHFUL: Plan = { materialized: 'incremental', filter: 'updated', lookback: 3, uniqueKey: true, weeklyFullRefresh: true };

describe('the dbt model', () => {
  test('the graph selects children and defers the other parents', () => {
    expect(withChildren('stg_orders')).toEqual(['stg_orders', 'int_order_refunds', 'fct_orders', 'mart_revenue']);
    expect(deferredRefs(['fct_orders', 'mart_revenue'], 'pr', 'prod')).toEqual([
      { model: 'mart_revenue', ref: 'fct_orders', schema: 'pr' },
      { model: 'mart_revenue', ref: 'dim_customers', schema: 'prod' },
    ]);
  });

  test('unique_key replaces a changed row, and without it the row is added again', () => {
    const before = [{ order_id: 1, ordered: 1, updated: 1, amount: 100 }];
    const source = [{ order_id: 1, ordered: 1, updated: 2, amount: 0 }];
    expect(incrementalRun(before, source, { filter: 'updated', lookback: 0, uniqueKey: true }).target).toEqual(source);
    expect(incrementalRun(before, source, { filter: 'updated', lookback: 0, uniqueKey: false }).target).toHaveLength(2);
    expect(incrementalRun(before, source, { filter: 'ordered', lookback: 0, uniqueKey: true }).selected).toEqual([]);
  });

  test('a table is always equal to its source, and an incremental model keeps deleted orders', () => {
    expect(runNights({ ...FAITHFUL, materialized: 'table' }).every((night) => night.shown === night.truth)).toBe(true);
    const never = runNights({ ...FAITHFUL, weeklyFullRefresh: false })[NIGHTS - 1];
    expect(never.rows - sourceAt(sourceOrders(), NIGHTS).length).toBe(3);
    expect(never.daysRead).toBe(4);
    expect(runNights({ ...FAITHFUL, weeklyFullRefresh: false })[0].daysRead).toBe(HISTORY_DAYS + 1);
  });
});

test('build-the-graph: a test stops the build, a late row is lost, CI leaves a gap', () => {
  const viz = unit('build-the-graph');
  if (viz.kind !== 'visualization') throw new Error('not a visualization');
  const traces = Object.fromEntries(viz.scenarios.map((scenario) => [scenario.id, scenario.build()]));
  expect(traces.build.facts).toEqual({ skipped: 2 });
  expect(traces['late-row'].outcome).toMatchObject({ ok: false, code: 'late-row-lost' });
  expect(traces['late-row'].facts).toEqual({ missing: 900_000, missingWithLookback: 0 });
  expect(traces['slim-ci'].facts).toEqual({ selected: 2, deferred: 1 });
});

describe('fourteen nights lab', () => {
  const found = unit('fourteen-nights');
  if (found.kind !== 'lab') throw new Error('not a lab');
  const lab = found.lab;
  const run = (config: LabConfig) => {
    const merged = { ...Object.fromEntries(lab.params.map((param) => [param.id, param.default])), ...config } as LabConfig;
    const trace = lab.simulate(merged);
    const failed = lab.evaluate(trace, merged).filter((check) => !check.passed).map((check) => check.id);
    expect(trace.outcome.ok, JSON.stringify(config)).toBe(failed.length === 0);
    return { code: trace.outcome.code, failed };
  };
  const passing: LabConfig = { materialized: 'incremental', filter: 'updated', lookback: '3', uniqueKey: true, weeklyFullRefresh: true };

  test('the default drifts and the named setup passes', () => {
    expect(run({})).toEqual({ code: 'drifted', failed: ['mornings', 'exact'] });
    expect(run(passing).failed).toEqual([]);
  });

  test('each other choice breaks something', () => {
    expect(run({ ...passing, uniqueKey: false }).code).toBe('duplicates');
    expect(run({ ...passing, lookback: '1' }).failed).toEqual(['mornings']);
    expect(run({ ...passing, filter: 'ordered' }).failed).toEqual(['mornings']);
    expect(run({ ...passing, lookback: '90' }).failed).toEqual(['cost']);
    expect(run({ ...passing, weeklyFullRefresh: false }).failed).toEqual(['exact']);
    expect(run({ ...passing, materialized: 'table' }).failed).toEqual(['cost']);
    expect(run({ ...passing, materialized: 'view' }).failed).toEqual(['cost']);
  });
});

describe('slowly drifting challenge', () => {
  const found = unit('slowly-drifting');
  if (found.kind !== 'challenge') throw new Error('not a challenge');
  const challenge = found.challenge;
  const output = (id: string) => String(challenge.diagnostics.find((diagnostic) => diagnostic.id === id)?.run());

  test('only a filter that follows refunds stays right', () => {
    expect(challenge.symptom().outcome.code).toBe('drifting');
    const codes = Object.fromEntries(challenge.fixes.map((fix) => [fix.id, challenge.attempt(fix.id).trace.outcome.code]));
    expect(codes).toEqual({ 'refresh-once': 'drifting', lookback: 'drifting', 'more-tests': 'drifting', 'follow-refunds': 'reconciled', 'nightly-refresh': 'too-late' });
  });

  test('diagnostics show old weeks worst, a clean grain and refunds after the last update', () => {
    const differences = [...output('weeks').matchAll(/\| +(\d+)$/gm)].map((match) => Number(match[1]));
    expect(differences).toHaveLength(4);
    expect(differences[0]).toBeGreaterThan(differences[3]);
    expect(output('grain')).toMatch(/700 \| +700/);
    expect(output('results')).not.toMatch(/fail|error/);
    expect(output('delay')).toContain('15-28 days');
  });
});
