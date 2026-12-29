import { describe, expect, it } from 'vitest';
import { random } from '../../bench';
import { addNoise, ALPHA_BAR, CAPTIONED, denoise, denoiseLocally, PER_GLYPH, PIXELS, posterior, pureNoise, stepNoise, stepTowards, timesteps, TRAINING } from './diffusion';
import { bestDrawing, difference, judge, nearestTraining } from './diffusion-measures';
import { drawGlyph, PLAIN, SIZE } from './glyphs';
import { finishBatch, startBatch, workOn, type Settings } from './studio';
import { begin, keepStudio, PLAIN_SETTINGS, SOURCES, startStudio, studioTask, type StudioState } from './studio-task';
import { toSample } from './diffusion';

const run = (settings: Partial<Settings>) => finishBatch(startBatch({ ...PLAIN_SETTINGS, ...settings }, null));
const done = (id: string, state: StudioState) => studioTask.goals.find((goal) => goal.id === id)!.done(state);
const finished = (settings: Partial<Settings>, extra: Partial<StudioState> = {}): StudioState => ({ ...startStudio(), batch: run(settings), ...extra });

describe('noise schedules', () => {
  it('start clean, end in noise and never rise', () => {
    for (const kept of Object.values(ALPHA_BAR)) {
      expect(kept).toHaveLength(1001);
      expect(kept[0]).toBe(1);
      expect(kept[1000]).toBeLessThan(0.0001);
      kept.slice(1).forEach((value, t) => expect(value).toBeLessThan(kept[t]));
    }
  });

  it('have the values printed in the lesson', () => {
    expect([100, 300, 500, 750].map((t) => ALPHA_BAR.linear[t].toFixed(3))).toEqual(['0.897', '0.396', '0.079', '0.003']);
    expect([100, 300, 500, 750, 1000].map((t) => ALPHA_BAR.cosine[t].toFixed(3))).toEqual(['0.972', '0.787', '0.494', '0.144', '0.000']);
    expect(ALPHA_BAR.linear[1000].toFixed(5)).toBe('0.00004');
    const [signal, noise] = [Math.sqrt(ALPHA_BAR.linear[300]), Math.sqrt(1 - ALPHA_BAR.linear[300])];
    const x = signal * 0.8 - noise * 0.5;
    expect(x.toFixed(3)).toBe('0.115');
    expect(((x + noise * 0.4) / signal).toFixed(2)).toBe('0.68');
    expect(Math.round((0.1 * Math.sqrt(1 - ALPHA_BAR.linear[900])) / Math.sqrt(ALPHA_BAR.linear[900]))).toBe(6);
  });

  it('are visited from noise to clean', () => {
    expect(timesteps(4)).toEqual([1000, 750, 500, 250, 0]);
  });
});

describe('the denoiser', () => {
  it('mixes picture and noise by the formula', () => {
    expect([...addNoise([0.5, -1], 0.64, [1, 0])].map((value) => +value.toFixed(12))).toEqual([1, -0.8]);
  });

  it('weighs candidates like Bayes', () => {
    // Distances 0 and 2·ln 3 at a variance of 1: the first is three times as likely.
    expect(posterior([0, 2 * Math.log(3)], 0, [1, 1])[0]).toBeCloseTo(0.75, 12);
    expect(posterior([0, 2 * Math.log(3)], 0, [1, 3])[0]).toBeCloseTo(0.5, 12);
    expect(denoise([0], 0.5, [{ x: [1] }, { x: [-1] }], [1, 1])[0]).toBeCloseTo(0, 12);
    // Two pictures 1 and −1: the exact mean is tanh(√ᾱ·x / (1 − ᾱ)).
    expect(denoise([0.3], 0.5, [{ x: [1] }, { x: [-1] }], [1, 1])[0]).toBeCloseTo(Math.tanh((Math.sqrt(0.5) * 0.3) / 0.5), 12);
  });

  it('with a window over the whole picture equals the one without', () => {
    const x = addNoise(TRAINING[3].x, 0.2, pureNoise(1, 0));
    const prior = TRAINING.map(() => 1);
    const whole = denoise(x, 0.2, TRAINING, prior);
    denoiseLocally(x, 0.2, TRAINING, prior, SIZE).forEach((value, p) => expect(value).toBeCloseTo(whole[p], 9));
  });

  it('adds as much fresh noise as DDPM for eta 1 and none for eta 0', () => {
    const kept = ALPHA_BAR.linear;
    const beta = 1 - kept[500] / kept[499];
    expect(stepNoise(kept[500], kept[499], 1).fresh ** 2).toBeCloseTo((beta * (1 - kept[499])) / (1 - kept[500]), 12);
    expect(stepNoise(kept[500], kept[499], 0)).toEqual({ fresh: 0, predicted: Math.sqrt(1 - kept[499]) });
  });

  it('follows a straight line back when the guess is right', () => {
    const clean = Float64Array.from([0.5, -0.5]);
    const noise = Float64Array.from([1, -2]);
    const x = addNoise(clean, 0.3, noise);
    stepTowards(x, clean, 0.3, 0.8, 0, random(1)).forEach((value, p) => expect(value).toBeCloseTo(addNoise(clean, 0.8, noise)[p], 12));
  });
});

describe('the measures', () => {
  it('know a copy, a new sign and rubbish', () => {
    expect(difference([1, 1], [-1, -1])).toBe(1);
    expect(nearestTraining(TRAINING[17].x)).toEqual({ index: 17, distance: 0 });
    const fresh = toSample(drawGlyph('square', { ...PLAIN, radius: 4.9, dx: 1.4, dy: -1.4 }).data);
    const verdict = judge(fresh);
    expect(verdict).toMatchObject({ glyph: 'square' });
    expect(verdict.toTraining).toBeGreaterThan(0.05);
    expect(verdict.toDrawing).toBeLessThan(0.12);
    expect(bestDrawing(pureNoise(1, 1)).distance).toBeGreaterThan(0.3);
  });

  it('count captions as described', () => {
    expect(TRAINING).toHaveLength(96);
    const share = (CAPTIONED.right * PER_GLYPH) / (CAPTIONED.right * PER_GLYPH + CAPTIONED.wrong * 5 * PER_GLYPH);
    expect(share).toBeCloseTo(0.6, 2);
  });
});

describe('the studio', () => {
  it('starts unsolved, and every goal can be reached the way the bench shows', () => {
    const start = startStudio();
    for (const goal of studioTask.goals) {
      expect(goal.done(start), goal.id).toBe(false);
      expect(goal.done(goal.show!(start)), goal.id).toBe(true);
    }
  });

  it('paints the same in small portions as in one go', () => {
    const settings: Settings = { ...PLAIN_SETTINGS, steps: 6, eta: 1 };
    let batch = startBatch(settings, null);
    while (!batch.report) batch = workOn(batch, 5);
    expect(batch.x).toEqual(run(settings).x);
  });

  it('wants the cosine schedule for a draft in four steps', () => {
    expect(done('quick', finished({ steps: 4, schedule: 'linear', eta: 0 }))).toBe(false);
    expect(done('quick', finished({ steps: 20, schedule: 'cosine', eta: 0 }))).toBe(false);
  });

  it('fulfils a wish neither without guidance nor with too much of it', () => {
    const plain = { schedule: 'cosine', eta: 0, glyph: 'left' } as const;
    expect(done('wish', finished({ ...plain, guidance: 1 }))).toBe(false);
    expect(done('wish', finished({ ...plain, guidance: 12 }))).toBe(false);
  });

  it('repeats a picture only without fresh noise', () => {
    const slow = run({ schedule: 'cosine', eta: 0, steps: 50 });
    expect(done('same', finished({ schedule: 'cosine', eta: 1, steps: 10 }, { pinned: slow }))).toBe(false);
    expect(done('same', finished({ schedule: 'cosine', eta: 0, steps: 10, seed: 2 }, { pinned: slow }))).toBe(false);
  });

  it('does not recite from an empty margin', () => {
    const hidden = Array.from({ length: PIXELS }, (_, p) => p % SIZE >= 4);
    const state = begin({ ...startStudio(), settings: { ...PLAIN_SETTINGS, schedule: 'cosine', eta: 0 }, repair: { on: true, source: SOURCES[5], hidden } });
    expect(done('recite', { ...state, batch: finishBatch(state.batch!) })).toBe(false);
  });

  it('copies with a view of the whole picture and invents with a window, as the lesson says', () => {
    const settings = { schedule: 'cosine', eta: 0, glyph: 'right', guidance: 3 } as const;
    expect(run({ ...settings, reach: null }).report).toMatchObject({ copies: 24, original: 0 });
    expect(run({ ...settings, reach: 3 }).report).toMatchObject({ original: 19 });
    expect(run({ ...settings, reach: 5 }).report).toMatchObject({ original: 2 });
    expect(done('original', finished({ ...settings, reach: null }))).toBe(false);
    expect(done('original', finished({ ...settings, reach: 5 }))).toBe(false);
  });

  it('measures the table on guidance that the lesson prints', () => {
    const row = (guidance: number) => {
      const batches = [1, 2, 3, 4].map((seed) => run({ schedule: 'cosine', eta: 0, glyph: 'left', guidance, seed }));
      const sum = (of: (batch: (typeof batches)[number]) => number) => batches.reduce((total, batch) => total + of(batch), 0);
      return [sum((batch) => batch.report!.right!), sum((batch) => batch.report!.different) / 4, Math.max(...batches.map((batch) => batch.brightest)).toFixed(1)];
    };
    expect([1, 3, 6, 12].map(row)).toEqual([
      [57, 9.25, '1.0'],
      [93, 13, '2.3'],
      [96, 11.25, '4.3'],
      [96, 9.25, '8.0'],
    ]);
  });

  it('comes back from storage, and refuses what does not fit', () => {
    const state: StudioState = { ...startStudio(), settings: { ...PLAIN_SETTINGS, glyph: 'cross', guidance: 4, reach: 3 } };
    expect(keepStudio.unpack(JSON.parse(JSON.stringify(keepStudio.pack(state))))).toEqual(state);
    expect(keepStudio.unpack({ settings: { ...PLAIN_SETTINGS, steps: 5000 }, repair: state.repair })).toBeNull();
  });
});
