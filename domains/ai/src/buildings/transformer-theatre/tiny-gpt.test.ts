import { describe, expect, it } from 'vitest';
import { advance, FRESH } from '../../bench/task';
import { createTrainer, work } from './gpt/trainer';
import { BUDGET, gflop, NEVER, progress, rateAt, rebuild, rightCount, thingHead, TINY_KEEP, TINY_TASK, type TinyState } from './tiny-gpt/task';

/** Real training runs, a few seconds each. */
const LONG = 90_000;

describe('the tiny GPT', () => {
  /** Trains as the page does, until the run stops by itself. */
  function train(state: TinyState): TinyState {
    const trainer = createTrainer(state.spec);
    let now = { ...state, running: true };
    while (now.running) if (work(trainer, rateAt(now, trainer.report))) now = progress(now, now.run, trainer.report);
    return now;
  }
  const finished = (state: TinyState) => advance(TINY_TASK, FRESH, state).finished;
  const [phrases, budget, head] = TINY_TASK.goals;

  it('translates phrases it has never read within the budget, and one head finds the thing', { timeout: LONG }, () => {
    const start = TINY_TASK.start();
    expect(finished(start)).toBe(false);
    const planned = phrases.show!(start);
    expect(planned.running).toBe(true);
    const trained = train(planned);
    expect(gflop(trained.report)).toBeLessThan(BUDGET);
    expect(phrases.done(trained)).toBe(true);
    expect(budget.done(trained)).toBe(true);
    expect(head.done(trained)).toBe(false);
    expect(finished(head.show!(trained))).toBe(true);
    // Another head looks elsewhere, so pinning any one of them is not enough.
    const gaze = trained.report.check!.gaze;
    const other = gaze.findIndex((_, i) => i !== thingHead(trained.report) && gaze[i].thing < 0.6);
    expect(other).toBeGreaterThanOrEqual(0);
    expect(finished({ ...trained, pin: other })).toBe(false);
    expect(phrases.show!(trained).run).toBe(trained.run);
  });

  it.each<[string, (state: TinyState) => TinyState]>([
    ['the first setting', (state) => state],
    ['no positions', (state) => rebuild(state, { positions: 'none' })],
    ['a rate that never falls', (state) => ({ ...state, coolAt: NEVER })],
  ])('does not get there with %s', { timeout: LONG }, (name, change) => {
    const start = name === 'the first setting' ? TINY_TASK.start() : phrases.show!(TINY_TASK.start());
    const trained = train(change(start));
    expect(phrases.done(trained) && budget.done(trained)).toBe(false);
  });

  it('keeps the plan but not the weights', () => {
    const state = phrases.show!(TINY_TASK.start());
    const back = TINY_KEEP.unpack(JSON.parse(JSON.stringify(TINY_KEEP.pack(state))));
    expect(back).toMatchObject({ spec: state.spec, rate: 0.02, coolAt: 10, running: false });
    expect(rightCount(back!.report)).toBe(0);
    for (const raw of [null, 1, {}, { spec: { context: 7 } }, { spec: state.spec, rate: 5, coolAt: 1, past: [] }]) expect(TINY_KEEP.unpack(raw)).toBeNull();
  });
});
