import { describe, expect, test } from 'vitest';
import type { UnitContent } from '@techverse/domain-contracts';
import type { LabConfig } from '@techverse/lab-engine';
import { exportLab } from './export-lab';
import { content } from './index';
import { heapDiff, orderPage, pprofTop, sample, total } from './profile';
import { playQuotes } from './wide-frame';

function unit(name: string): UnitContent {
  const found = content.units[`backend.performance-lab.${name}`];
  if (!found) throw new Error(`missing unit ${name}`);
  return found;
}

describe('the profiler model', () => {
  test('samples approach the true shares, and waiting is invisible on the CPU clock', () => {
    const page = orderPage();
    for (const clock of ['cpu', 'wall'] as const) {
      const counts = sample(page, clock, 2_000);
      const all = counts.reduce((sum, count) => sum + count, 0);
      expect(all).toBeCloseTo((total(page, clock) * 2_000) / 10, -1);
    }
    const [cpu, wall] = (['cpu', 'wall'] as const).map((clock) => sample(page, clock, 2_000));
    expect(page[cpu?.indexOf(Math.max(...cpu)) ?? 0]?.stack[1]).toBe('encoding/json.Marshal');
    expect(page[wall?.indexOf(Math.max(...wall)) ?? 0]?.stack[1]).toBe('store.(*Customers).Get');
  });

  test('a diff of two snapshots hides what did not grow', () => {
    expect(heapDiff(0, 1).map((row) => row.name)).toEqual(['bytes.growSlice', 'visits.(*Tracker).Record']);
    expect(heapDiff(1, 2).filter((row) => row.flat > 0).map((row) => row.name)).toEqual(['visits.(*Tracker).Record']);
  });

  test('pprof -top adds up', () => {
    const lines = pprofTop('cpu', 's', [{ name: 'a', flat: 3, cum: 3 }, { name: 'b', flat: 1, cum: 4 }], 4);
    expect(lines.at(-1)).toBe('        1s 25.00%   100%         4s   100%  b');
  });
});

test('two-profilers visualization: wrong fix, right fix, leak', () => {
  const viz = unit('two-profilers');
  if (viz.kind !== 'visualization') throw new Error('not a visualization');
  const traces = viz.scenarios.map((scenario) => scenario.build());
  expect(traces.map((trace) => trace.outcome.code)).toEqual(['still-slow', 'found', 'leak-found']);
  expect(traces[0]?.outcome.ok).toBe(false);
  expect(traces[0]?.facts).toMatchObject({ before: 99.2, after: 93.7, cpuShare: 15 });
  expect(traces[2]?.facts).toMatchObject({ largest: 'catalog.(*Cache).Load', growing: 'visits.(*Tracker).Record' });
});

describe('cheaper page lab', () => {
  const run = (config: LabConfig) => {
    const merged = { ...Object.fromEntries(exportLab.params.map((param) => [param.id, param.default])), ...config } as LabConfig;
    const trace = exportLab.simulate(merged);
    return { trace, checks: Object.fromEntries(exportLab.evaluate(trace, merged).map((check) => [check.id, check.passed])) };
  };
  const pass = { queries: 'batch', parallel: 2, encoder: 'generated', body: 'stream', gogc: 200 };

  test('the default is slow and wasteful, but fits into memory', () => {
    const { trace, checks } = run({});
    expect(trace.outcome.code).toBe('wasteful');
    expect(checks).toEqual({ latency: false, cpu: false, connections: false, memory: true });
  });

  test('batch, generated code and streaming pass', () => {
    expect(run(pass).checks).toEqual({ latency: true, cpu: true, connections: true, memory: true });
    expect(run(pass).trace.outcome.ok).toBe(true);
  });

  test('every other choice fails for its own reason', () => {
    expect(run({ ...pass, queries: 'per-order', parallel: 16 }).checks).toMatchObject({ connections: false, cpu: false });
    expect(run({ ...pass, queries: 'join' }).checks.cpu).toBe(false);
    expect(run({ ...pass, encoder: 'reflect' }).checks.cpu).toBe(false);
    expect(run({ ...pass, gogc: 800 }).checks).toMatchObject({ cpu: true, memory: false });
    for (const gogc of [50, 100, 150, 200, 300, 800]) expect(run({ ...pass, body: 'buffer', gogc }).trace.outcome.ok).toBe(false);
  });
});

describe('the wide frame', () => {
  const found = unit('wide-frame');
  if (found.kind !== 'challenge') throw new Error('not a challenge');
  const { challenge } = found;
  const output = (id: string) => String(challenge.diagnostics.find((diagnostic) => diagnostic.id === id)?.run());

  test('the CPU profile shows JSON, the other profiles show waiting', () => {
    expect(output('cpu').split('\n').find((line) => line.endsWith('marshal'))).toMatch(/^ +\d\.\d\ds 5\d/);
    expect(Number(/Total samples = [\d.]+s \(([\d.]+)%\)/.exec(output('cpu'))?.[1])).toBeLessThan(25);
    expect(Number(/(\d+) \[sync\.Mutex\.Lock\]/.exec(output('goroutines'))?.[1])).toBeGreaterThan(5);
    expect(output('mutex')).toContain('rates.(*Cache).Rate');
  });

  test('requests keep their order at the lock, and refreshes are one at a time', () => {
    const { requests } = playQuotes({ pods: 1, jsonMs: 1, ttlMs: 1_000, shared: false, outside: false });
    for (let i = 1; i < requests.length; i += 1) expect(requests[i]?.gotAt).toBeGreaterThanOrEqual(requests[i - 1]?.gotAt ?? 0);
  });

  test('only a refresh outside the lock solves it', () => {
    expect(challenge.symptom().outcome.code).toBe('long-tail');
    expect(challenge.fixes.filter((fix) => challenge.attempt(fix.id).solved).map((fix) => fix.id)).toEqual(['refresh-outside']);
  });
});
