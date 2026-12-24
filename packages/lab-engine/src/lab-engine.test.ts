import { describe, expect, it } from 'vitest';
import { L } from '@techverse/i18n';
import { traceBuilder, type TraceInit } from './builder';
import {
  CHALLENGE_MAX_SCORE,
  CHALLENGE_MIN_SCORE,
  defaultLabConfig,
  labTransition,
  sanitizeLabConfig,
  scoreChallenge,
  type LabDefinition,
} from './lab';
import { initialPlayerState, isFinished, playerReducer, stepScreenMs, type PlayerAction, type PlayerState } from './player';
import { traceLanes, totalDuration, validateTrace, type Trace } from './trace';

const text = L('x', 'x');

const init: TraceInit = {
  id: 'demo',
  title: text,
  nodes: [
    { id: 'a', kind: 'client', label: text, position: { x: 0, y: 0 } },
    { id: 'b', kind: 'router', label: text, position: { x: 1, y: 0 } },
    { id: 'c', kind: 'server', label: text, position: { x: 2, y: 0 } },
  ],
  links: [
    { id: 'ab', a: 'a', b: 'b' },
    { id: 'bc', a: 'b', b: 'c' },
  ],
};

function demoTrace(): Trace {
  return traceBuilder(init)
    .hop('a', 'b', { title: text, detail: text })
    .local('b', { title: text, detail: text, duration: 2 })
    .hop('c', 'b', { title: text, detail: text, wait: 100, duration: 5 })
    .build({ ok: true, summary: text, code: 'done' });
}

describe('traceBuilder', () => {
  it('keeps a simulated clock with defaults, waits and explicit durations', () => {
    const trace = demoTrace();
    expect(trace.steps.map((step) => [step.at, step.duration])).toEqual([
      [0, 20],
      [20, 2],
      [122, 5],
    ]);
    expect(totalDuration(trace)).toBe(127);
    expect(validateTrace(trace)).toEqual([]);
  });

  it('resolves the link a hop travels over, in either direction', () => {
    const back = demoTrace().steps[2];
    expect(back).toMatchObject({ kind: 'hop', from: 'c', to: 'b', linkId: 'bc', status: 'delivered' });
  });

  it('throws on authoring mistakes instead of producing a broken animation', () => {
    expect(() => traceBuilder(init).hop('a', 'c', { title: text, detail: text })).toThrow(/no link joins a and c/);
    expect(() => traceBuilder(init).local('z', { title: text, detail: text })).toThrow(/unknown node z/);
    expect(() => traceBuilder(init).annotate({ status: 'error' })).toThrow(/nothing to annotate/);
  });

  it('annotates the most recent step and tags steps with the current phase', () => {
    const phase = L('Handshake', 'Bắt tay');
    const trace = traceBuilder(init)
      .phase(phase)
      .hop('a', 'b', { title: text, detail: text })
      .annotate({ status: 'dropped' })
      .phase(undefined)
      .local('b', { title: text, detail: text })
      .build({ ok: false, summary: text, code: 'drop' });
    expect(trace.steps[0]).toMatchObject({ status: 'dropped', phase });
    expect(trace.steps[1]).not.toHaveProperty('phase');
  });

  it('orders ladder lanes by first appearance unless lanes are given', () => {
    expect(traceLanes(demoTrace())).toEqual(['a', 'b', 'c']);
    const custom = traceBuilder({ ...init, lanes: ['c', 'b', 'a'] }).build({ ok: true, summary: text, code: 'x' });
    expect(traceLanes(custom)).toEqual(['c', 'b', 'a']);
  });
});

describe('playerReducer', () => {
  const trace = demoTrace();
  const run = (state: PlayerState, ...actions: PlayerAction[]) =>
    actions.reduce((current, action) => playerReducer(current, action, trace), state);

  it('starts at the first step and advances with clock ticks', () => {
    const playing = run(initialPlayerState, { type: 'play' });
    expect(playing).toMatchObject({ stepIndex: 0, progress: 0, playing: true });
    const half = run(playing, { type: 'tick', elapsedMs: stepScreenMs(trace, 0) / 2 });
    expect(half.stepIndex).toBe(0);
    expect(half.progress).toBeCloseTo(0.5);
  });

  it('crosses several steps in one long frame and stops at the end', () => {
    const playing = run(initialPlayerState, { type: 'play' });
    expect(run(playing, { type: 'tick', elapsedMs: stepScreenMs(trace, 0) + 10 }).stepIndex).toBe(1);
    const done = run(playing, { type: 'tick', elapsedMs: 60_000 });
    expect(done).toMatchObject({ stepIndex: 2, progress: 1, playing: false });
    expect(isFinished(done, trace)).toBe(true);
    // Play from the end starts over.
    expect(run(done, { type: 'play' })).toMatchObject({ stepIndex: 0, progress: 0, playing: true });
  });

  it('applies speed to elapsed time and ignores invalid speeds', () => {
    const fast = run(initialPlayerState, { type: 'speed', speed: 2 }, { type: 'play' }, { type: 'tick', elapsedMs: 100 });
    const normal = run(initialPlayerState, { type: 'play' }, { type: 'tick', elapsedMs: 200 });
    expect(fast.progress).toBeCloseTo(normal.progress);
    expect(run(initialPlayerState, { type: 'speed', speed: 0 }).speed).toBe(1);
  });

  it('steps, seeks and restarts while paused', () => {
    expect(run(initialPlayerState, { type: 'next' })).toMatchObject({ stepIndex: 0, playing: false });
    expect(run(initialPlayerState, { type: 'seek', stepIndex: 99 }).stepIndex).toBe(2);
    expect(run(initialPlayerState, { type: 'seek', stepIndex: -4 }).stepIndex).toBe(0);
    expect(run(initialPlayerState, { type: 'seek', stepIndex: 2 }, { type: 'previous' }).stepIndex).toBe(1);
    expect(run(initialPlayerState, { type: 'seek', stepIndex: 2 }, { type: 'restart' })).toEqual(initialPlayerState);
    // Ticks do nothing while paused.
    const paused = run(initialPlayerState, { type: 'seek', stepIndex: 1 });
    expect(run(paused, { type: 'tick', elapsedMs: 5000 })).toEqual(paused);
  });

  it('does nothing on an empty trace', () => {
    const empty = { ...trace, steps: [] };
    expect(playerReducer(initialPlayerState, { type: 'play' }, empty)).toEqual(initialPlayerState);
    expect(isFinished(initialPlayerState, empty)).toBe(true);
  });
});

describe('lab lifecycle', () => {
  it('moves through the shared phases', () => {
    let phase = labTransition('idle', { type: 'configure' });
    expect(phase).toBe('ready');
    phase = labTransition(phase, { type: 'run' });
    expect(phase).toBe('running');
    // Editing cannot interrupt a run.
    expect(labTransition(phase, { type: 'configure' })).toBe('running');
    expect(labTransition(phase, { type: 'finish', passed: false })).toBe('failed');
    phase = labTransition(phase, { type: 'finish', passed: true });
    expect(phase).toBe('succeeded');
    // A late "finish" from an earlier run is ignored.
    expect(labTransition('ready', { type: 'finish', passed: true })).toBe('ready');
    expect(labTransition(phase, { type: 'reset' })).toBe('idle');
  });
});

describe('lab configuration', () => {
  const lab = {
    params: [
      { kind: 'toggle', id: 'on', label: text, default: true },
      { kind: 'select', id: 'mode', label: text, default: 'a', options: [{ value: 'a', label: text }, { value: 'b', label: text }] },
      { kind: 'number', id: 'prefix', label: text, default: 24, min: 16, max: 30 },
      { kind: 'table', id: 'routes', label: text, maxRows: 2, columns: [{ id: 'dest', label: text }], default: [{ dest: '0.0.0.0/0' }] },
    ],
  } as unknown as LabDefinition;

  it('copies table defaults so edits never mutate the definition', () => {
    const config = defaultLabConfig(lab);
    (config.routes as { dest: string }[])[0].dest = 'changed';
    expect(defaultLabConfig(lab).routes).toEqual([{ dest: '0.0.0.0/0' }]);
  });

  it('keeps only stored values that fit the parameters', () => {
    expect(sanitizeLabConfig(lab, 'garbage')).toEqual(defaultLabConfig(lab));
    const config = sanitizeLabConfig(lab, {
      on: 'yes',
      mode: 'z',
      prefix: 99,
      routes: [{ dest: '10.0.0.0/8', extra: 1 }, null, { dest: 5 }, { dest: 'third' }],
    });
    expect(config).toEqual({ on: true, mode: 'a', prefix: 30, routes: [{ dest: '10.0.0.0/8' }, { dest: '5' }] });
  });
});

describe('scoreChallenge', () => {
  it('subtracts for hints and wrong fixes, with a floor', () => {
    expect(scoreChallenge(0, 0)).toBe(CHALLENGE_MAX_SCORE);
    expect(scoreChallenge(1, 1)).toBe(65);
    expect(scoreChallenge(10, 10)).toBe(CHALLENGE_MIN_SCORE);
    expect(scoreChallenge(-3, -1)).toBe(CHALLENGE_MAX_SCORE);
  });
});
