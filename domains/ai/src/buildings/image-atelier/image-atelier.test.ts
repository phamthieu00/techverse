import { describe, expect, it } from 'vitest';
import { random, type Keep, type Task } from '../../bench';
import { auditBuilding } from '../../testing';
import { augment, NETS } from './classifier';
import { beginRun, classifierTask, continueRun, isMoved, keepClassifier, startClassifier, type ClassifierState } from './classifier-task';
import { PICTURE, products, UPRIGHT } from './convolution-scenarios';
import { SCENARIOS, TINY, walkBack } from './diffusion-scenarios';
import { drawGlyph, GLYPHS, PLAIN } from './glyphs';
import { blank, convolve, fromRows, maxPool, mirrorImg, outputSize, receptiveField, relu, shiftImg, toRows } from './image';
import { keepKernels, kernelTask, layer, type KernelState } from './kernel-task';
import { fieldOf, KERNELS, mapSide, probe } from './kernels';
import { building } from './meta';
import { createNet, newLearner, trainBatch, type Net } from './net';

const goalOf = <S,>(task: Task<S>, id: string) => {
  const goal = task.goals.find((entry) => entry.id === id);
  if (!goal) throw new Error(id);
  return goal;
};

const roundTrip = <S,>(keep: Keep<S>, state: S): S | null => keep.unpack(JSON.parse(JSON.stringify(keep.pack(state))));

describe('the building', () => {
  it('passes the content audit in both languages', async () => {
    expect(await auditBuilding(building)).toEqual([]);
  });

  it('keeps the English number form out of Vietnamese prose, and backticks out of plain labels', () => {
    for (const { title, summary } of building.units) for (const text of [title.en, title.vi, summary.en, summary.vi]) expect(text).not.toMatch(/[`*]/);
  });
});

describe('operations on pictures', () => {
  const small = fromRows([
    [1, 2, 3],
    [4, 5, 6],
    [7, 8, 9],
  ]);

  it('lay a kernel without flipping it', () => {
    expect(toRows(convolve(small, [1, 0, 0, 0, 0, 0, 0, 0, 2]))).toEqual([[1 + 2 * 9]]);
    expect(toRows(convolve(small, [1, 0, 0, 0, 0, 0, 0, 0, 2], { bias: -4 }))).toEqual([[15]]);
  });

  it('pad with zeros and stride over positions', () => {
    const sum = [1, 1, 1, 1, 1, 1, 1, 1, 1];
    expect(toRows(convolve(small, sum, { pad: 1 }))).toEqual([
      [12, 21, 16],
      [27, 45, 33],
      [24, 39, 28],
    ]);
    expect(toRows(convolve(small, sum, { pad: 1, stride: 2 }))).toEqual([
      [12, 16],
      [24, 28],
    ]);
  });

  it('pool, cut off below zero, move and mirror', () => {
    const four = fromRows([
      [1, -2, 0, 5],
      [3, 0, 1, 1],
      [0, 0, -7, -8],
      [9, 2, -6, -5],
    ]);
    expect(toRows(maxPool(four, 2))).toEqual([[3, 5], [9, -5]]);
    expect(toRows(maxPool(relu(four), 2))).toEqual([[3, 5], [9, 0]]);
    expect(toRows(shiftImg(small, 1, -1))).toEqual([[0, 4, 5], [0, 7, 8], [0, 0, 0]]);
    expect(toRows(mirrorImg(small))[0]).toEqual([3, 2, 1]);
  });

  it('move the map when the picture moves', () => {
    const img = drawGlyph('cross');
    const map = convolve(img, UPRIGHT, { pad: 1 });
    const moved = convolve(shiftImg(img, 2, 1), UPRIGHT, { pad: 1 });
    expect([...moved.data]).toEqual([...shiftImg(map, 2, 1).data]);
  });

  it('give the sizes and fields of view that the first lesson names', () => {
    expect(outputSize(224, 7, 3, 2)).toBe(112);
    expect(outputSize(64, 5, 2, 1)).toBe(64);
    const conv = { size: 3, stride: 1 };
    const pool = { size: 2, stride: 2 };
    const layers = [conv, conv, pool, conv, conv, pool, conv];
    expect(layers.map((_, i) => receptiveField(layers.slice(0, i + 1)))).toEqual([3, 5, 6, 10, 14, 16, 24]);
    const weights = [[3, 16], [16, 16], [16, 32], [32, 32], [32, 64]].map(([from, to]) => to * (9 * from + 1));
    expect(weights).toEqual([448, 2320, 4640, 9248, 18496]);
    expect(weights.reduce((a, b) => a + b) + 64 * 10 + 10).toBe(35802);
  });
});

describe('the step by step pictures', () => {
  const [kernel, padding, noise, back] = SCENARIOS.map((scenario) => scenario.build());

  it('show the sums that a pencil gives', () => {
    expect(products(PICTURE, UPRIGHT, 0, 0).sum).toBe(0);
    expect(products(PICTURE, UPRIGHT, 1, 0)).toEqual({ terms: [-1, 0, 8, -1, 0, 8, -1, 0, 8], sum: 21 });
    expect(kernel.facts).toMatchObject({ first: 0, second: 21, last: -14 });
    expect(Number(kernel.facts?.changedAfter)).toBeLessThan(Number(kernel.facts?.changedBefore));
    expect(padding.facts).toEqual({ plain: 4, padded: 6, strided: 3, field: 5, withPool: 8 });
  });

  it('lose the picture in the noise and find one of the four on the way back', () => {
    expect(noise.facts?.keptAt100).toBeCloseTo(0.897, 3);
    expect(noise.facts?.keptAt600).toBeCloseTo(0.026, 3);
    expect(back.facts?.firstWeight).toBeCloseTo(0.25, 2);
    expect(back.facts?.lastWeight).toBeGreaterThan(0.99);
  });

  it('end at the same picture from any noise that is close enough to it', () => {
    TINY.forEach(({ x }) => {
      const steps = walkBack(Float64Array.from(x, (value) => 0.9 * value));
      [...steps[steps.length - 1].after].forEach((value, p) => expect(value).toBeCloseTo(x[p], 2));
    });
  });
});

describe('the networks', () => {
  const slope = (at: Float64Array, index: number, loss: (values: Float64Array) => number) => {
    const step = 1e-5;
    const up = at.slice();
    const down = at.slice();
    up[index] += step;
    down[index] -= step;
    return (loss(up) - loss(down)) / (2 * step);
  };
  /** Random numbers instead of a drawing: equal neighbours would make the maximum of a pool ambiguous. */
  const noisy = (net: Net) => {
    const source = random(77);
    return { weights: net.init(5).map((value) => value + 0.05 * source.normal()), x: Float64Array.from({ length: net.shape.size ** 2 }, () => source.next()) };
  };

  it.each([
    ['linear', createNet({ size: 8, classes: 3, filters: null })],
    ['cnn', createNet({ size: 8, classes: 3, filters: [2, 3] })],
  ])('%s: the gradient of every weight agrees with a measured slope', (_, net) => {
    const { weights, x } = noisy(net);
    const gradient = new Float64Array(net.count);
    net.learn(weights, x, 1, gradient);
    const loss = (values: Float64Array) => net.learn(values, x, 1, new Float64Array(net.count));
    gradient.forEach((value, index) => expect(value).toBeCloseTo(slope(weights, index, loss), 6));
    expect(gradient.some((value) => Math.abs(value) > 0.01)).toBe(true);
  });

  it.each([
    ['linear', createNet({ size: 8, classes: 3, filters: null })],
    ['cnn', createNet({ size: 8, classes: 3, filters: [2, 3] })],
  ])('%s: the gradient of every pixel agrees with a measured slope', (_, net) => {
    const { weights, x } = noisy(net);
    // The score itself is not public. The difference of two scores is the logarithm of a ratio of chances.
    const towards = net.pixelGradient(weights, x, 2);
    const away = net.pixelGradient(weights, x, 0);
    const lead = (values: Float64Array) => {
      const chances = net.predict(weights, values);
      return Math.log(chances[2] / chances[0]);
    };
    towards.forEach((value, index) => expect(value - away[index]).toBeCloseTo(slope(x, index, lead), 6));
  });

  it('have the size that the bench names', () => {
    expect(NETS.linear.count).toBe(16 * 16 * 6 + 6);
    expect(NETS.cnn.count).toBe(6 * 10 + 10 * (6 * 9 + 1) + 6 * (10 * 4 * 4) + 6);
  });

  it('start at chance and make a first Adam step of one rate per weight', () => {
    const net = createNet({ size: 4, classes: 2, filters: null });
    const learner = newLearner(net, 1);
    const x = Float64Array.from({ length: 16 }, (_, i) => (i + 1) / 16);
    expect([...net.predict(learner.weights, x)]).toEqual([0.5, 0.5]);
    const next = trainBatch(net, learner, [{ x, label: 1 }], 0.01);
    expect(next.loss).toBeCloseTo(Math.LN2, 12);
    [...next.learner.weights].forEach((value, i) => expect(value).toBeCloseTo(i < 16 || i === 32 ? -0.01 : 0.01, 6));
    expect(learner.step).toBe(0);
    expect(learner.weights.every((value) => value === 0)).toBe(true);
  });
});

describe('the kernel bench', () => {
  const start = kernelTask.start();
  const withLayers = (...layers: KernelState['layers']): KernelState => ({ ...start, layers });
  const preset = (id: string) => KERNELS.find((entry) => entry.id === id)!.kernel;
  const done = (id: string, state: KernelState) => goalOf(kernelTask, id).done(state);

  it('starts unsolved, and every goal can be reached the way the bench shows', () => {
    for (const goal of kernelTask.goals) {
      expect(goal.done(start), goal.id).toBe(false);
      expect(goal.done(goal.show!(start)), goal.id).toBe(true);
    }
  });

  it('measures edges as computed by hand', () => {
    // Light 0.8 against dark 0.2: the Sobel weights 1 + 2 + 1 meet a difference of 0.6.
    expect(probe('upright', [layer(preset('sobel'))]).most).toBeCloseTo(2.4, 12);
    expect(probe('level', [layer(preset('sobel'))]).most).toBeCloseTo(0, 12);
    // A spot under the middle weight 4 and nothing under the four −1.
    expect(probe('spot', [layer([0, -1, 0, -1, 4, -1, 0, -1, 0])]).least).toBeCloseTo(2.4, 12);
  });

  it('does not accept the obvious wrong ideas', () => {
    expect(done('upright', withLayers(layer(preset('sum'))))).toBe(false);
    expect(done('upright', withLayers(layer([-1, -2, -1, 0, 0, 0, 1, 2, 1])))).toBe(false);
    // A bright-pixel detector finds spots, and every bright wall as well.
    expect(done('spot', withLayers(layer(preset('copy'))))).toBe(false);
    expect(done('spot', withLayers(layer(preset('diagonal'))))).toBe(false);
    // Halving by stride loses thin lines.
    expect(done('small', withLayers(layer(preset('upright'), false, 2), layer(preset('sum'), false, 2)))).toBe(false);
  });

  it('cannot tell long from short with one layer, whatever the kernel', () => {
    const source = random(4);
    for (let i = 0; i < 40; i++) {
      const kernel = Array.from({ length: 9 }, () => source.int(19) - 9);
      const layers = [layer(kernel)];
      expect(probe('long', layers).most).toBeCloseTo(probe('short', layers).most, 9);
      expect(done('long', withLayers(...layers))).toBe(false);
    }
  });

  it('knows sizes and fields of view', () => {
    const two = [layer(preset('upright'), true), layer(preset('upright'), true)];
    expect(mapSide([layer(preset('copy'))])).toBe(14);
    expect(mapSide(two)).toBe(2);
    expect(fieldOf(two)).toBe(10);
  });

  it('comes back from storage, and refuses what does not fit', () => {
    const state = goalOf(kernelTask, 'small').show!({ ...start, light: 0.25 });
    expect(roundTrip(keepKernels, state)).toEqual(state);
    expect(keepKernels.unpack({ ...(keepKernels.pack(state) as object), layers: [{ kernel: [1, 2], stride: 1, pool: false }] })).toBeNull();
    expect(keepKernels.unpack(null)).toBeNull();
  });
});

describe('the classifier', () => {
  const start = startClassifier();
  const train = (change: Partial<ClassifierState>) => continueRun(beginRun({ ...start, ...change }), 600);
  const anywhere = goalOf(classifierTask, 'anywhere');

  it('augments by moving and mirroring', () => {
    const arrow = drawGlyph('left', PLAIN);
    const never = { next: () => 0.9, int: () => 2 };
    const always = { next: () => 0.1, int: () => 2 };
    expect(augment(arrow, { shift: 0, mirror: true }, never)).toEqual(arrow);
    expect(augment(arrow, { shift: 0, mirror: true }, always)).toEqual(mirrorImg(arrow));
    expect(augment(arrow, { shift: 1, mirror: false }, always)).toEqual(shiftImg(arrow, 1, 1));
  });

  it('can be solved step by step, and no step is done before', () => {
    let state = start;
    for (const goal of classifierTask.goals) {
      expect(goal.done(state), goal.id).toBe(false);
      state = goal.show!(state);
      expect(goal.done(state), goal.id).toBe(true);
    }
  });

  it('needs both the moved pictures and the network that can use them', () => {
    const fixed = train({ model: 'cnn', steps: 600 });
    expect(fixed.training?.score?.centred).toBeGreaterThanOrEqual(0.95);
    expect(fixed.training?.score?.moved).toBeLessThan(0.5);
    const linear = train({ model: 'linear', how: { shift: 4, mirror: false }, steps: 600 });
    expect(linear.training?.score?.moved).toBeLessThan(0.6);
    const mirrored = train({ model: 'cnn', how: { shift: 4, mirror: true }, steps: 600 });
    const arrows = mirrored.training!.score!.perGlyph.filter((_, k) => GLYPHS[k] === 'left' || GLYPHS[k] === 'right');
    expect(Math.min(...arrows)).toBeLessThan(0.8);
    for (const state of [fixed, linear, mirrored]) expect(anywhere.done(state)).toBe(false);
  });

  it('learns the same in small portions as in one go, and does not count an empty pad as moved', () => {
    let state = beginRun({ ...start, steps: 150 });
    while (state.running) state = continueRun(state, 7);
    expect(state.training).toEqual(train({ steps: 150 }).training);
    expect(isMoved(blank(16))).toBe(false);
  });

  it('comes back from storage as a run that is repeated', () => {
    const state = train({ steps: 150, pad: drawGlyph('ring') });
    const back = roundTrip(keepClassifier, state)!;
    expect(back.running).toBe(true);
    expect(continueRun(back, 150).training).toEqual(state.training);
    expect(keepClassifier.unpack({ ...(keepClassifier.pack(state) as object), how: { shift: 9, mirror: false } })).toBeNull();
  });
});
