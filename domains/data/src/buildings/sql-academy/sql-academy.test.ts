import { describe, expect, test } from 'vitest';
import type { UnitContent } from '@techverse/domain-contracts';
import type { LabDefinition } from '@techverse/lab-engine';
import { report } from './fan-out-challenge';
import { content } from './index';

const ID = 'data.sql-academy';

function unit(name: string): UnitContent {
  const found = content.units[`${ID}.${name}`];
  if (!found) throw new Error(`missing unit ${name}`);
  return found;
}

function run(definition: LabDefinition, config: Record<string, string>) {
  const defaults = Object.fromEntries(definition.params.map((param) => [param.id, param.default]));
  const merged = { ...defaults, ...config } as Parameters<LabDefinition['simulate']>[0];
  const trace = definition.simulate(merged);
  return { trace, facts: trace.facts ?? {}, checks: Object.fromEntries(definition.evaluate(trace, merged).map((check) => [check.id, check.passed])) };
}

describe('sql academy', () => {
  test('query order: row counts at each clause, and WHERE undoing a LEFT JOIN', () => {
    const viz = unit('query-order');
    if (viz.kind !== 'visualization') throw new Error('not a visualization');
    const traces = Object.fromEntries(viz.scenarios.map((scenario) => [scenario.id, scenario.build()]));
    expect(traces['logical-order'].facts).toEqual({ joined: 8, paid: 7, groups: 3, kept: 2 });
    expect(traces['left-join-where'].outcome).toMatchObject({ ok: false, code: 'customers-lost' });
    expect(traces['left-join-where'].facts).toEqual({ rows: 6, customers: 3 });
    expect(traces['left-join-on'].outcome).toMatchObject({ ok: true, code: 'all-customers' });
    expect(traces['left-join-on'].facts).toEqual({ rows: 8, customers: 5 });
  });

  test('left join lab: only LEFT JOIN + condition in ON + COUNT(column) is right', () => {
    const found = unit('left-join-lab');
    if (found.kind !== 'lab') throw new Error('not a lab');
    const lab = found.lab;
    const byDefault = run(lab, {});
    expect(byDefault.facts).toMatchObject({ rows: 3, count_1: 3, count_2: 2, count_3: -1, count_4: 1, count_5: -1 });
    expect(byDefault.checks).toEqual({ 'all-customers': false, zeros: false, 'march-counts': true });

    const passing: string[] = [];
    for (const join of ['inner', 'left']) {
      for (const filter of ['on', 'where', 'none']) {
        for (const count of ['star', 'column']) {
          const result = run(lab, { join, filter, count });
          const all = Object.values(result.checks).every(Boolean);
          expect(all, `${join}/${filter}/${count}`).toBe(result.trace.outcome.ok);
          if (all) passing.push(`${join}/${filter}/${count}`);
        }
      }
    }
    expect(passing).toEqual(['left/on/column']);
    expect(run(lab, { join: 'left', filter: 'on', count: 'star' }).facts).toMatchObject({ count_3: 1, count_5: 1 });
    expect(run(lab, { join: 'left', filter: 'none', count: 'column' }).facts).toMatchObject({ count_1: 4, count_3: 1, count_5: 0 });
  });

  test('fan-out: the shipments join inflates revenue; only pre-aggregating fixes it', () => {
    const found = unit('fan-out');
    if (found.kind !== 'challenge') throw new Error('not a challenge');
    const challenge = found.challenge;
    expect(challenge.symptom().facts).toMatchObject({ total: 2600000, booked: 1580000, joinedRows: 8 });
    expect(report('broken').map((row) => [row['c.name'], row.revenue, row.packages])).toEqual([
      ['An', 610000, 3],
      ['Bình', 1680000, 4],
      ['Dũng', 310000, 1],
    ]);
    expect(report('sum-distinct').map((row) => row.revenue)).toEqual([430000, 420000, 310000]);

    const solved = Object.fromEntries(challenge.fixes.map((fix) => [fix.id, challenge.attempt(fix.id).solved]));
    expect(solved).toEqual({ 'select-distinct': false, 'sum-distinct': false, 'left-join': false, 'count-distinct': false, 'pre-aggregate': true });

    const output = (id: string) => String(challenge.diagnostics.find((diagnostic) => diagnostic.id === id)?.run());
    expect(output('orders-unique')).toMatch(/^\s+8 \|\s+8$/m);
    expect(output('joined')).toContain('(8 rows)');
    expect(output('report')).toMatch(/Bình \| 1680000 \|\s+4/);
    expect(output('ledger')).toMatch(/Bình \|\s+840000/);
  });
});
