import { describe, expect, test } from 'vitest';
import type { UnitContent } from '@techverse/domain-contracts';
import type { LabConfig, LabDefinition } from '@techverse/lab-engine';
import { content } from './index';
import { finishedAt, INSTALLATION, simulateNight, type TaskSpec } from './slots';

function unit(name: string): UnitContent {
  const found = content.units[`data.airflow-windmill.${name}`];
  if (!found) throw new Error(`missing unit ${name}`);
  return found;
}

const jobs = (dag: string, count: number, more: Partial<TaskSpec> = {}): TaskSpec[] => Array.from({ length: count }, (_, index) => ({ dag, task: 'work', index, minutes: 10, priority: 1, after: [], ...more }));

describe('the scheduler model', () => {
  test('the smallest limit decides', () => {
    const running = (dags: number, change: Partial<typeof INSTALLATION>, more?: Partial<TaskSpec>) => simulateNight(Array.from({ length: dags }, (_, index) => ({ created: 0, tasks: jobs(`dag_${index}`, 20, more) })), { ...INSTALLATION, parallelism: 32, ...change }, 100).timeline[0].running;
    expect(running(1, {})).toBe(16);
    expect(running(3, {})).toBe(32);
    expect(running(3, { pools: { default_pool: 128, db: 5 } }, { pool: 'db' })).toBe(5);
  });

  test('priority orders the queue but never interrupts a running task', () => {
    const night = simulateNight([{ created: 0, tasks: jobs('early', 2) }, { created: 1, tasks: jobs('late', 1, { priority: 100 }) }, { created: 0, tasks: jobs('other', 1) }], { ...INSTALLATION, parallelism: 2 }, 100);
    expect(finishedAt(night, 'early')).toBe(10);
    expect(finishedAt(night, 'late')).toBe(20);
  });

  test('a waiting sensor costs a slot only in poke mode, and a deferred one needs a triggerer', () => {
    const night = (change: Partial<typeof INSTALLATION>) => simulateNight([{ created: 0, tasks: [{ dag: 'wait', task: 'sensor', minutes: 1, priority: 1, after: [], waitsFor: 60 }] }], { ...INSTALLATION, ...change }, 200);
    const slots = (change: Partial<typeof INSTALLATION>) => night(change).tasks[0].slotMinutes;
    expect(slots({ mode: 'poke' })).toBe(60);
    expect(slots({ mode: 'reschedule' })).toBeLessThan(15);
    expect(slots({ mode: 'deferrable' })).toBe(2);
    expect(night({ mode: 'deferrable', triggerer: false }).tasks[0].state).toBe('deferred');
  });
});

test('sharing-slots: limits, waiting and a consumer that never starts', () => {
  const viz = unit('sharing-slots');
  if (viz.kind !== 'visualization') throw new Error('not a visualization');
  const traces = Object.fromEntries(viz.scenarios.map((scenario) => [scenario.id, scenario.build()]));
  expect(traces.limits.facts).toEqual({ perRun: 16, overall: 32, pooled: 8 });
  expect(Number(traces.waiting.facts?.poke)).toBeGreaterThan(Number(traces.waiting.facts?.reschedule));
  expect(traces.assets.outcome).toMatchObject({ ok: false, code: 'never-triggered' });
  expect(traces.assets.facts).toEqual({ monday: 35, tuesday: -1 });
});

describe('fleet lab', () => {
  const found = unit('thirty-four-dags');
  if (found.kind !== 'lab') throw new Error('not a lab');
  const lab: LabDefinition = found.lab;
  const run = (config: LabConfig) => {
    const merged = { ...Object.fromEntries(lab.params.map((param) => [param.id, param.default])), ...config } as LabConfig;
    const trace = lab.simulate(merged);
    const failed = lab.evaluate(trace, merged).filter((check) => !check.passed).map((check) => check.id);
    expect(trace.outcome.ok, JSON.stringify(config)).toBe(failed.length === 0);
    return { code: trace.outcome.code, failed };
  };
  const passing: LabConfig = { mode: 'deferrable', parallelism: '32', filesPerTask: '50', warehouseSlots: '8', financeFirst: true };

  test('by default the sensors starve the ingest', () => {
    expect(run({}).code).toBe('starved');
  });

  test('the named setup passes, with either way of giving slots back', () => {
    expect(run(passing).failed).toEqual([]);
    expect(run({ ...passing, parallelism: '16' }).failed).toEqual([]);
    expect(run({ ...passing, mode: 'reschedule' }).failed).toEqual([]);
  });

  test('each other choice breaks a promise', () => {
    expect(run({ ...passing, mode: 'poke', parallelism: '64' }).failed).toEqual(['waiting']);
    expect(run({ ...passing, filesPerTask: '1' }).failed).toContain('no-failures');
    expect(run({ ...passing, filesPerTask: '500' }).failed).toContain('finance');
    expect(run({ ...passing, warehouseSlots: '3' }).failed).toContain('marts');
    expect(run({ ...passing, warehouseSlots: '128', parallelism: '64' }).failed).toEqual(['warehouse']);
    expect(run({ ...passing, financeFirst: false }).failed).toEqual(['finance']);
  });
});

describe('sensor jam challenge', () => {
  const found = unit('everyone-is-waiting');
  if (found.kind !== 'challenge') throw new Error('not a challenge');
  const challenge = found.challenge;
  const output = (id: string) => String(challenge.diagnostics.find((diagnostic) => diagnostic.id === id)?.run());

  test('only reschedule mode clears the jam on this installation', () => {
    expect(challenge.symptom().outcome.code).toBe('deadlock');
    const codes = Object.fromEntries(challenge.fixes.map((fix) => [fix.id, challenge.attempt(fix.id).trace.outcome.code]));
    expect(codes).toEqual({ 'more-slots': 'deadlock', priority: 'deadlock', deferrable: 'never-woken', reschedule: 'on-time', 'short-timeout': 'incomplete' });
    expect(challenge.fixes.filter((fix) => challenge.attempt(fix.id).solved).map((fix) => fix.id)).toEqual(['reschedule']);
  });

  test('diagnostics show sixteen sensors on sixteen slots, and no triggerer', () => {
    expect(output('instances')).toMatch(/running\s+\| ExternalTaskSensor\s+\|\s+16/);
    expect(output('parallelism')).toBe('16');
    expect(output('ingest')).toMatch(/load_orders\s+\| scheduled/);
    expect(output('triggerer')).toBe('No alive jobs found.');
  });
});
