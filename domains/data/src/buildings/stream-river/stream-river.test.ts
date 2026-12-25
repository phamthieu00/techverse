import { describe, expect, test } from 'vitest';
import type { UnitContent } from '@techverse/domain-contracts';
import type { LabConfig } from '@techverse/lab-engine';
import { content } from './index';
import { runStream, sessions, slidingStarts, type StreamEvent } from './stream';

function unit(name: string): UnitContent {
  const found = content.units[`data.stream-river.${name}`];
  if (!found) throw new Error(`missing unit ${name}`);
  return found;
}

const event = (id: number, eventTime: number, arrival = eventTime, partition = 0): StreamEvent => ({ id, partition, eventTime, arrival });
const BASE = { size: 60, bound: 5, allowedLateness: 0, partitions: 1, from: 0, until: 300 };

describe('the stream model', () => {
  test('a window fires when the watermark reaches its end, not when the clock does', () => {
    expect(runStream([event(1, 10), event(2, 64)], BASE).firings).toEqual([]);
    expect(runStream([event(1, 10), event(2, 65)], BASE).firings).toMatchObject([{ start: 0, count: 1, at: 65, update: false }]);
  });

  test('a late event is dropped, or corrects the result within the allowed lateness', () => {
    const events = [event(1, 10), event(2, 70), event(3, 20, 80)];
    const strict = runStream(events, BASE);
    expect(strict.tooLate.map((late) => late.id)).toEqual([3]);
    const lenient = runStream(events, { ...BASE, allowedLateness: 60 });
    expect(lenient.tooLate).toEqual([]);
    expect(lenient.firings.map((firing) => [firing.count, firing.update])).toEqual([[1, false], [2, true]]);
  });

  test('a silent partition stops event time until it is marked idle', () => {
    const events = [event(1, 10, 10, 1), ...Array.from({ length: 28 }, (_, index) => event(index + 2, (index + 1) * 10))];
    const stuck = runStream(events, { ...BASE, partitions: 2 });
    expect(stuck.firings).toEqual([]);
    expect(stuck.watermark).toBe(5);
    expect(runStream(events, { ...BASE, partitions: 2, idleAfter: 30 }).firings.map((firing) => firing.start)).toEqual([0, 60, 120, 180]);
  });

  test('event time gives the same counts in a replay, processing time does not', () => {
    const events = Array.from({ length: 30 }, (_, index) => event(index, index * 10));
    const replay = events.map((entry) => ({ ...entry, arrival: 299 }));
    const counts = (list: StreamEvent[], processingTime: boolean) => runStream(list, { ...BASE, until: 400, processingTime }).firings.map((firing) => firing.count);
    expect(counts(replay, false)).toEqual(counts(events, false));
    expect(counts(replay, true)).not.toEqual(counts(events, true));
  });

  test('sliding windows overlap and sessions end after a gap', () => {
    expect(slidingStarts(65, 60, 20)).toEqual([20, 40, 60]);
    expect(slidingStarts(65, 60, 60)).toEqual([60]);
    expect(sessions([5, 0, 40, 100], 30)).toEqual([{ start: 0, end: 35, count: 2 }, { start: 40, end: 70, count: 1 }, { start: 100, end: 130, count: 1 }]);
    // A late click at 20 joins the first two.
    expect(sessions([5, 0, 40, 100, 20], 30)).toHaveLength(2);
  });
});

test('follow-the-watermark: a corrected minute, three groupings, and rows written twice', () => {
  const viz = unit('follow-the-watermark');
  if (viz.kind !== 'visualization') throw new Error('not a visualization');
  const traces = Object.fromEntries(viz.scenarios.map((scenario) => [scenario.id, scenario.build()]));
  expect(traces.late.facts).toEqual({ firstCount: 3, updated: 4, tooLate: 1, clockFirst: 3 });
  expect(traces.windows.facts).toEqual({ tumbling: 3, sliding: 10, slidingSum: 24, sessions: 3 });
  expect(traces.crash.outcome).toMatchObject({ ok: false, code: 'written-twice' });
  expect(traces.crash.facts).toEqual({ truth: 55, append: 81, upsert: 55, transactional: 55 });
});

describe('live counter lab', () => {
  const found = unit('live-counter');
  if (found.kind !== 'lab') throw new Error('not a lab');
  const lab = found.lab;
  const run = (config: LabConfig) => {
    const merged = { ...Object.fromEntries(lab.params.map((param) => [param.id, param.default])), ...config } as LabConfig;
    const trace = lab.simulate(merged);
    const failed = lab.evaluate(trace, merged).filter((check) => !check.passed).map((check) => check.id);
    expect(trace.outcome.ok, JSON.stringify(config)).toBe(failed.length === 0);
    return failed;
  };
  const passing: LabConfig = { bound: '10', lateness: '180', sideOutput: true, idle: '30', checkpoint: '60', sink: 'upsert' };

  test('the default fails and the named setup passes', () => {
    expect(run({})).toEqual(['delay', 'complete', 'single', 'state']);
    expect(run(passing)).toEqual([]);
    expect(run({ ...passing, checkpoint: '10' })).toEqual([]);
  });

  test('each other choice breaks something', () => {
    expect(run({ ...passing, bound: '120' })).toEqual(['delay']);
    expect(run({ ...passing, lateness: '0' })).toEqual(['complete']);
    expect(run({ ...passing, lateness: '3600' })).toEqual(['state']);
    expect(run({ ...passing, sideOutput: false })).toEqual(['complete']);
    expect(run({ ...passing, idle: 'off' })).toContain('delay');
    expect(run({ ...passing, idle: '600' })).toContain('delay');
    expect(run({ ...passing, checkpoint: '600' })).toEqual(['delay']);
    expect(run({ ...passing, sink: 'append' })).toEqual(['single']);
    expect(run({ ...passing, checkpoint: '10', sink: 'transactional' })).toEqual(['single']);
  });
});

describe('the clock that stopped challenge', () => {
  const found = unit('the-clock-that-stopped');
  if (found.kind !== 'challenge') throw new Error('not a challenge');
  const challenge = found.challenge;
  const output = (id: string) => String(challenge.diagnostics.find((diagnostic) => diagnostic.id === id)?.run());

  test('only idleness lets event time move without losing a minute', () => {
    expect(challenge.symptom().outcome.code).toBe('stalled');
    const codes = Object.fromEntries(challenge.fixes.map((fix) => [fix.id, challenge.attempt(fix.id).trace.outcome.code]));
    expect(codes).toEqual({ restart: 'stalled', parallelism: 'stalled', bound: 'stalled', idleness: 'flowing', 'processing-time': 'wrong-minutes' });
  });

  test('no lag, a frozen watermark, a growing state and one silent partition', () => {
    expect(output('lag')).toMatch(/ 0$/m);
    expect(new Set([...output('watermark').matchAll(/\| (\d\d:\d\d:\d\d)$/gm)].map((match) => match[1])).size).toBe(1);
    expect(output('state')).toMatch(/22:45 .* 46/);
    expect(output('splits')).toMatch(/hue .* 21:59:\d\d/);
  });
});
