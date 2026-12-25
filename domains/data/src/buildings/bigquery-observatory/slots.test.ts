import { describe, expect, test } from 'vitest';
import type { UnitContent } from '@techverse/domain-contracts';
import type { LabConfig } from '@techverse/lab-engine';
import { content } from './index';
import { fairShare } from './reservation-lab';
import { joinStages, runStages, splitStages, timelineAt, type JoinQuery } from './slots';

function unit(name: string): UnitContent {
  const found = content.units[`data.bigquery-observatory.${name}`];
  if (!found) throw new Error(`missing unit ${name}`);
  return found;
}

const EVEN: JoinQuery = { factTable: 'orders', fact: 600, dimension: 40, kind: 'hash', slices: 200, hotShare: 0 };

describe('the slot model', () => {
  test('more slots shorten an even query and not a skewed one', () => {
    const seconds = (hotShare: number, slots: number) => runStages(joinStages({ ...EVEN, hotShare }), slots).seconds;
    expect(seconds(0, 200)).toBeLessThan(seconds(0, 50) / 2);
    expect(seconds(0.5, 800)).toBeGreaterThan(seconds(0.5, 200) * 0.95);
  });

  test('skew moves work into one task and does not add any', () => {
    const even = runStages(joinStages(EVEN), 200);
    const skewed = runStages(joinStages({ ...EVEN, hotShare: 0.5 }), 200);
    expect(skewed.slotSeconds).toBeCloseTo(even.slotSeconds, 5);
    expect(timelineAt(skewed, skewed.seconds / 2)).toEqual({ active: 1, runnable: 0 });
    expect(skewed.stages[1].stage.spilled).toBeGreaterThan(0);
    expect(runStages(splitStages({ ...EVEN, hotShare: 0.5 }), 200).seconds).toBeLessThan(30);
  });

  test('fair sharing is per project, and leftovers go round', () => {
    expect(fairShare(900, [2000, 2000, 2000])).toEqual([300, 300, 300]);
    expect(fairShare(1000, [100, 2000])).toEqual([100, 900]);
    expect(fairShare(1000, [0, 200])).toEqual([0, 200]);
  });
});

test('where-the-time-goes: two joins, a hot key and contention', () => {
  const viz = unit('where-the-time-goes');
  if (viz.kind !== 'visualization') throw new Error('not a visualization');
  const traces = Object.fromEntries(viz.scenarios.map((scenario) => [scenario.id, scenario.build()]));
  expect(traces.joins.facts).toEqual({ broadcast: 9, hash: 13 });
  expect(traces['hot-key'].outcome).toMatchObject({ ok: false, code: 'skewed' });
  expect(traces['hot-key'].facts).toEqual({ even: 11, skewed: 409, fourTimes: 407, split: 13 });
  expect(traces.contention.facts).toEqual({ alone: 21, busy: 76, sameWork: true });
});

describe('three projects lab', () => {
  const found = unit('three-projects');
  if (found.kind !== 'lab') throw new Error('not a lab');
  const lab = found.lab;
  const run = (config: LabConfig) => {
    const merged = { ...Object.fromEntries(lab.params.map((param) => [param.id, param.default])), ...config } as LabConfig;
    const trace = lab.simulate(merged);
    const failed = lab.evaluate(trace, merged).filter((check) => !check.passed).map((check) => check.id);
    expect(trace.outcome.ok, JSON.stringify(config)).toBe(failed.length === 0);
    return failed;
  };
  const passing: LabConfig = { separate: true, maxSlots: '800', baseline: '0', analystMax: '100', aggregateFirst: true };

  test('the default fails and the named setup passes', () => {
    expect(run({})).toEqual(['build', 'cost']);
    expect(run(passing)).toEqual([]);
    expect(run({ ...passing, maxSlots: '1600' })).toEqual([]);
  });

  test('each other choice breaks something', () => {
    expect(run({ ...passing, separate: false })).toEqual(['cost']);
    expect(run({ ...passing, separate: false, maxSlots: '400' })).toEqual(['build', 'dashboards']);
    expect(run({ ...passing, maxSlots: '400' })).toEqual(['build']);
    expect(run({ ...passing, baseline: '100' })).toEqual(['cost']);
    expect(run({ ...passing, analystMax: '400' })).toEqual(['cost']);
    expect(run({ ...passing, aggregateFirst: false, maxSlots: '1600' })).toEqual(['build', 'cost']);
  });
});

describe('one task left challenge', () => {
  const found = unit('one-task-left');
  if (found.kind !== 'challenge') throw new Error('not a challenge');
  const challenge = found.challenge;
  const output = (id: string) => String(challenge.diagnostics.find((diagnostic) => diagnostic.id === id)?.run());

  test('only splitting off the hot key is both fast and complete', () => {
    expect(challenge.symptom().outcome.code).toBe('one-slow-task');
    const codes = Object.fromEntries(challenge.fixes.map((fix) => [fix.id, challenge.attempt(fix.id).trace.outcome.code]));
    expect(codes).toEqual({ 'more-slots': 'one-slow-task', split: 'balanced', cluster: 'one-slow-task', 'swap-sides': 'one-slow-task', 'filter-guests': 'rows-missing' });
  });

  test('diagnostics show constant work, one long task, no waiting and the key 0', () => {
    expect([...output('history').matchAll(/ 3781 /g)]).toHaveLength(6);
    expect(output('stages')).toMatch(/S02: Join\+ .* 6\.3 \| +1203\.3/);
    expect(output('timeline')).toMatch(/ 600 \| +1 \| +0 /);
    expect(output('top-keys')).toContain('600000000');
  });
});
