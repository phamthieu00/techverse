import { describe, expect, test } from 'vitest';
import type { UnitContent } from '@techverse/domain-contracts';
import type { LabDefinition } from '@techverse/lab-engine';
import { statement } from './gift-card-challenge';
import { content } from './index';
import { countOver, denseRank, frameSql, lag, lastValue, rank, rowNumber, sumOver, windowed, type WindowSpec } from './window';

function unit(name: string): UnitContent {
  const found = content.units[`data.sql-academy.${name}`];
  if (!found) throw new Error(`missing unit ${name}`);
  return found;
}

const DAYS = [
  { day: '2026-05-01', v: 900 },
  { day: '2026-05-02', v: 700 },
  { day: '2026-05-02', v: 900 },
  { day: '2026-05-05', v: 100 },
];
const by = (column: string, desc = false): WindowSpec => ({ partitionBy: [], orderBy: [{ column, desc }] });

describe('the window engine', () => {
  test('the default frame ends at the last peer', () => {
    expect(windowed(DAYS, by('day'), { s: sumOver('v'), last: lastValue('v') }).map((row) => [row.s, row.last])).toEqual([[900, 900], [2500, 900], [2500, 900], [2600, 100]]);
  });

  test('ROWS counts rows, RANGE counts days, GROUPS counts distinct days', () => {
    const count = (mode: 'ROWS' | 'RANGE' | 'GROUPS') => windowed(DAYS, { ...by('day'), frame: { mode, start: 1, end: 'current' } }, { n: countOver }).map((row) => row.n);
    expect(count('ROWS')).toEqual([1, 2, 2, 2]);
    expect(count('RANGE')).toEqual([1, 3, 3, 1]);
    expect(count('GROUPS')).toEqual([1, 3, 3, 3]);
  });

  test('without ORDER BY every row is a peer', () => {
    expect(windowed(DAYS, { partitionBy: ['v'], orderBy: [] }, { n: countOver }).map((row) => row.n)).toEqual([1, 1, 2, 2]);
  });

  test('ranking functions and LAG', () => {
    const rows = windowed(DAYS, by('v', true), { rn: rowNumber, r: rank, d: denseRank, before: lag('v') });
    expect(rows.map((row) => [row.rn, row.r, row.d, row.before])).toEqual([[1, 1, 1, null], [2, 1, 1, 900], [3, 3, 2, 900], [4, 4, 3, 700]]);
  });

  test('frames as SQL', () => {
    expect(frameSql(undefined)).toBe('');
    expect(frameSql({ mode: 'RANGE', start: 2, end: 'current' })).toBe("RANGE BETWEEN INTERVAL '2 days' PRECEDING AND CURRENT ROW");
  });
});

test('window-frames: merged peers, top two, three streaks', () => {
  const viz = unit('window-frames');
  if (viz.kind !== 'visualization') throw new Error('not a visualization');
  const traces = Object.fromEntries(viz.scenarios.map((scenario) => [scenario.id, scenario.build()]));
  expect(traces['running-total'].outcome).toMatchObject({ ok: false, code: 'peers-merged' });
  expect(traces['running-total'].facts).toEqual({ rows: 4, wrong: 1 });
  expect(traces['top-per-group'].facts).toEqual({ rows: 8, kept: 6, partitions: 4 });
  expect(traces.islands.facts).toEqual({ streaks: 3, longest: 3 });
});

describe('sales board lab', () => {
  const found = unit('sales-board');
  if (found.kind !== 'lab') throw new Error('not a lab');
  const lab: LabDefinition = found.lab;
  const run = (config: Record<string, string>) => {
    const merged = { ...Object.fromEntries(lab.params.map((param) => [param.id, param.default])), ...config } as Parameters<LabDefinition['simulate']>[0];
    const trace = lab.simulate(merged);
    return { ok: trace.outcome.ok, checks: Object.fromEntries(lab.evaluate(trace, merged).map((check) => [check.id, check.passed])) };
  };
  const passing = { dedupe: 'row_number', newest: 'desc-id', partition: 'branch', frame: 'range', best: 'dense_rank' };

  test('the default fails', () => {
    expect(run({}).checks).toEqual({ 'one-row': false, newest: false, stable: true, rolling: false, best: false });
  });

  test('of all combinations only the two with a unique order, RANGE and DENSE_RANK pass', () => {
    const passed: string[] = [];
    const visit = (index: number, config: Record<string, string>) => {
      const param = lab.params[index];
      if (!param) {
        const result = run(config);
        expect(Object.values(result.checks).every(Boolean), JSON.stringify(config)).toBe(result.ok);
        if (result.ok) passed.push(Object.values(config).join('/'));
        return;
      }
      if (param.kind === 'select') param.options.forEach((option) => visit(index + 1, { ...config, [param.id]: option.value }));
    };
    visit(0, {});
    expect(passed).toEqual(['row_number/desc-id/branch/range/dense_rank', 'rank/desc-id/branch/range/dense_rank']);
  });

  test('each tempting choice fails its own check', () => {
    expect(run({ ...passing, newest: 'desc' }).checks).toMatchObject({ 'one-row': true, stable: false });
    expect(run({ ...passing, newest: 'asc' }).checks).toMatchObject({ newest: false });
    expect(run({ ...passing, dedupe: 'rank', newest: 'desc' }).checks['one-row']).toBe(false);
    expect(run({ ...passing, frame: 'rows' }).checks).toMatchObject({ rolling: false, best: true });
    expect(run({ ...passing, best: 'rank' }).checks).toMatchObject({ rolling: true, best: false });
    expect(run({ ...passing, best: 'row_number' }).checks.best).toBe(false);
  });
});

describe('gift card challenge', () => {
  const found = unit('gift-card-balance');
  if (found.kind !== 'challenge') throw new Error('not a challenge');
  const challenge = found.challenge;
  const output = (id: string) => String(challenge.diagnostics.find((diagnostic) => diagnostic.id === id)?.run());

  test('only a unique window order reconciles the statement', () => {
    expect(challenge.symptom().facts).toEqual({ rows: 9, wrong: 3, negative: 0 });
    const attempts = Object.fromEntries(challenge.fixes.map((fix) => [fix.id, challenge.attempt(fix.id)]));
    expect(Object.fromEntries(Object.entries(attempts).map(([id, attempt]) => [id, attempt.solved]))).toEqual({ 'outer-order': false, 'full-frame': false, 'rows-frame': false, 'partition-day': false, tiebreaker: true });
    expect(attempts['rows-frame'].trace.facts).toMatchObject({ wrong: 5, negative: 1 });
    expect(statement('rows-frame').find((row) => row.entry_id === 4)?.balance).toBe(-120000);
  });

  test('diagnostics come from the broken query', () => {
    expect(output('differences')).toContain('(3 rows)');
    expect(output('frame')).toMatch(/5 \| 2026-04-05 \|\s+4 \|\s+2$/m);
    expect(output('per-day')).toMatch(/GC-204 \| 2026-04-05 \|\s+3/);
    expect(output('heap').split('\n').at(-2)).toContain('(0,11)');
  });
});
