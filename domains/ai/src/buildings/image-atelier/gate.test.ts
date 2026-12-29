import { describe, expect, it } from 'vitest';
import { chanceBlocked, EVENING, evidence, FIRST_SETUP, MEASURES, normalised, NO_PHOTOS, NOON, photograph, PHOTO_BUDGET, photosNeeded, shareBlocked, SITUATIONS, WEEK, type Setup } from './gate';
import { answerWith, CAUSES, explainDay, gateTask, isTraining, keepGate, passed, RIGHT_CAUSE, refute, retrain, sendToGate, startGate, train, type GateState } from './gate-task';

const goal = (id: string) => gateTask.goals.find((entry) => entry.id === id)!;
const settle = (state: GateState): GateState => {
  let now = state;
  while (isTraining(now)) now = train(now, 100);
  return now;
};
const opened = settle(startGate());
const attempt = (setup: Partial<Setup>, cameraNormalises = false): GateState => sendToGate(settle(retrain({ ...opened, cameraNormalises, setup: { ...FIRST_SETUP, ...setup } })));
const plan = (sunClear: number, sunBlocked: number, rainClear: number, rainBlocked: number): Setup['plan'] => ({ 'sun-clear': sunClear, 'sun-blocked': sunBlocked, 'rain-clear': rainClear, 'rain-blocked': rainBlocked });

describe('the camera', () => {
  it('measures pictures as defined', () => {
    // Columns alternate between 0.2 and 0.6: mean 0.4, every step to the left neighbour 0.4, every pixel 0.2 off the mean.
    const stripes = Float64Array.from({ length: 256 }, (_, p) => (p % 2 === 0 ? 0.2 : 0.6));
    expect(MEASURES.light(stripes)).toBeCloseTo(0.4, 12);
    expect(MEASURES.detail(stripes)).toBeCloseTo(1, 12);
    expect(MEASURES.contrast(stripes)).toBeCloseTo(0.5, 12);
  });

  it('shows the same scene in other light', () => {
    const scene = { seed: 5, blocked: false, rain: false };
    const noon = photograph({ ...scene, light: 1 }).data;
    const dusk = photograph({ ...scene, light: 0.5 }).data;
    const mean = (x: Float64Array) => x.reduce((a, b) => a + b) / x.length;
    expect(mean(dusk) / mean(noon)).toBeCloseTo(0.5, 1);
  });

  it('normalises light away', () => {
    const x = NOON[0].x;
    const once = normalised(x);
    normalised(x.map((value) => 0.4 * value)).forEach((value, p) => expect(value).toBeCloseTo(once[p], 9));
    expect(once.reduce((a, b) => a + b) / once.length).toBeCloseTo(0.5, 9);
  });
});

describe('blind in the rain', () => {
  it('has a model that looks perfect in the test and is right half of the time at the gate', () => {
    const { examFirst } = attempt({}).trial!;
    expect(examFirst).toBe(1);
    const right = Object.fromEntries(SITUATIONS.map((id) => [id, WEEK[id].filter(({ x, label }) => chanceBlocked(opened.first, x, false) > 0.5 === (label === 1)).length]));
    expect(right).toEqual({ 'sun-clear': 40, 'sun-blocked': 0, 'rain-clear': 0, 'rain-blocked': 40 });
  });

  it('lets the evidence point at the light and at nothing else', () => {
    expect(shareBlocked(opened.first, 'rain-clear', { rain: false })).toBe(1);
    expect(shareBlocked(opened.first, 'sun-clear', { rain: true })).toBeLessThan(0.1);
    expect(shareBlocked(opened.first, 'rain-clear', { light: 1 })).toBeLessThan(0.1);
    const map = evidence(opened.first, WEEK['rain-clear'][0].x, false).data;
    expect(Math.max(...map.map(Math.abs))).toBeCloseTo(1, 9);
  });

  it('separates the training photos by brightness alone, while rain stands out by its fine detail', () => {
    const by = (id: keyof typeof MEASURES, photos: readonly { x: Float64Array }[]) => photos.map(({ x }) => MEASURES[id](x));
    const rain = [...WEEK['rain-clear'], ...WEEK['rain-blocked']];
    const sun = [...WEEK['sun-clear'], ...WEEK['sun-blocked']];
    expect(Math.min(...by('light', NOON))).toBeGreaterThan(Math.max(...by('light', EVENING)) + 0.1);
    expect(Math.max(...by('light', rain))).toBeLessThan(Math.min(...by('light', NOON)));
    expect(Math.min(...by('light', sun))).toBeGreaterThan(Math.max(...by('light', EVENING)));
    expect(Math.min(...by('contrast', EVENING))).toBeLessThan(Math.max(...by('contrast', NOON)));
    expect(Math.min(...by('detail', rain))).toBeGreaterThan(Math.max(...by('detail', NOON)));
  });

  it('starts unsolved', () => {
    for (const { id, done } of gateTask.goals) expect(done(opened), id).toBe(false);
  });

  it('answers every wrong cause with a reason, and only the right one counts', () => {
    for (const { id } of CAUSES) {
      const state = answerWith(opened, id);
      expect(goal('cause').done(state)).toBe(id === RIGHT_CAUSE);
      if (id === RIGHT_CAUSE) continue;
      const why = refute(id, opened.first);
      expect(why.en.length).toBeGreaterThan(60);
      expect(why.vi).not.toMatch(/\{\w+\}/);
      expect(answerWith(state, RIGHT_CAUSE).refuted).toEqual([id]);
    }
  });

  it('can be solved with new photos and variety, and with normalised pictures', () => {
    const first = answerWith(attempt({ plan: plan(0, 20, 40, 20), brightness: true, streaks: true, exam: 'gate' }), RIGHT_CAUSE);
    const second = answerWith(attempt({ plan: plan(0, 20, 40, 20), normalise: true, streaks: true, exam: 'gate' }, true), RIGHT_CAUSE);
    for (const state of [first, second]) for (const { id, done } of gateTask.goals) expect(done(state), id).toBe(true);
  });

  it.each<[string, Partial<Setup>, boolean]>([
    ['training the same again', {}, false],
    ['drawn-in rain alone', { streaks: true }, false],
    ['only rainy photos of a blocked lane', { plan: plan(0, 0, 0, 80) }, false],
    ['variety in brightness alone', { brightness: true }, false],
    ['normalising in training but not in the camera', { normalise: true, streaks: true }, false],
    ['normalising in the camera only', { streaks: true, brightness: true }, true],
  ])('is not solved by %s', (_, setup, cameraNormalises) => {
    const { trial } = attempt(setup, cameraNormalises);
    expect(passed(trial!.day)).toBe(false);
    expect(explainDay(trial!).length).toBeGreaterThan(0);
  });

  it.each(['split', 'evening'] as const)('does not accept the %s test, which carries the same shortcut', (exam) => {
    const state = attempt({ plan: plan(0, 20, 40, 20), brightness: true, streaks: true, exam });
    expect(state.trial!.examFirst).toBeGreaterThan(0.9);
    expect(goal('exam').done(state)).toBe(false);
  });

  it('keeps to the budget of photos', () => {
    const setup: Setup = { ...FIRST_SETUP, plan: plan(0, 40, 40, 10), exam: 'gate' };
    expect(photosNeeded(setup)).toBe(PHOTO_BUDGET + 10);
    expect(retrain({ ...opened, setup }).candidate).toBeNull();
    expect(photosNeeded({ plan: NO_PHOTOS, exam: 'split' })).toBe(0);
  });

  it('comes back from storage, and refuses what does not fit', () => {
    const state: GateState = { ...answerWith(answerWith(startGate(), 'streaks'), RIGHT_CAUSE), cameraNormalises: true, setup: { ...FIRST_SETUP, plan: plan(0, 10, 0, 20), exam: 'gate' } };
    expect(keepGate.unpack(JSON.parse(JSON.stringify(keepGate.pack(state))))).toEqual(state);
    expect(keepGate.unpack({ ...(keepGate.pack(state) as object), setup: { ...FIRST_SETUP, plan: plan(80, 80, 80, 80) } })).toBeNull();
  });
});
