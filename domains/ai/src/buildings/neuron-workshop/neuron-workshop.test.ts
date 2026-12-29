import { describe, expect, it } from 'vitest';
import { advance, FRESH } from '../../bench/task';
import { auditBuilding } from '../../testing';
import { clinicTask, cured, examine, PATIENTS, TREATMENTS, type TreatmentId } from './clinic';
import { descentTask, onSurface, walked } from './descent';
import { surface, SURFACES, walk } from './engine/landscape';
import { activate, lossOf, Net, Optimizer, sigmoid, type Activation } from './engine/net';
import { building } from './meta';
import { begin, playgroundTask } from './playground';
import { fadingSignal, hops, trainingStep } from './scenarios';

it('honours the content contract', async () => {
  expect(await auditBuilding(building)).toEqual([]);
});

describe('the network', () => {
  it('agrees with the neuron worked out in the lesson', () => {
    const net = new Net({ inputs: 2, hidden: [], activation: 'tanh', init: 'zero', seed: 1 });
    net.weights[0].set([0.5, -0.25]);
    net.biases[0].set([0.1]);
    const z = net.forward([1, 2]);
    expect(z).toBeCloseTo(0.1, 10);
    expect(lossOf(z, 1)).toBeCloseTo(0.644, 3);
    const gradient = net.zeros();
    net.backward(1, 1, gradient);
    expect(gradient.weights[0][0]).toBeCloseTo(-0.475, 3);
    expect(gradient.weights[0][1]).toBeCloseTo(-0.95, 3);
    new Optimizer('sgd', 2).step(net.weights[0], gradient.weights[0], 0.5);
    new Optimizer('sgd', 1).step(net.biases[0], gradient.biases[0], 0.5);
    expect([...net.weights[0], ...net.biases[0]].map((value) => Number(value.toFixed(3)))).toEqual([0.738, 0.225, 0.338]);
    expect(sigmoid(net.forward([1, 2]))).toBeCloseTo(0.821, 3);
    expect(net.parameters).toBe(3);
  });

  it.each<Activation>(['tanh', 'sigmoid', 'relu'])('computes the same gradients as nudging every weight (%s)', (activation) => {
    const net = new Net({ inputs: 3, hidden: [4, 3], activation, init: 'scaled', seed: 9 });
    const input = [0.3, -0.8, 0.5];
    for (const label of [0, 1]) {
      net.forward(input);
      const gradient = net.zeros();
      net.backward(label, 1, gradient);
      const nudge = 1e-5;
      const check = (values: Float64Array, index: number, expected: number) => {
        const kept = values[index];
        values[index] = kept + nudge;
        const up = lossOf(net.forward(input), label);
        values[index] = kept - nudge;
        const down = lossOf(net.forward(input), label);
        values[index] = kept;
        expect(expected).toBeCloseTo((up - down) / (2 * nudge), 6);
      };
      net.weights.forEach((layer, l) => layer.forEach((_, i) => check(layer, i, gradient.weights[l][i])));
      net.biases.forEach((layer, l) => layer.forEach((_, i) => check(layer, i, gradient.biases[l][i])));
    }
  });

  it('keeps the loss finite for extreme answers', () => {
    expect(lossOf(800, 1)).toBeCloseTo(0, 10);
    expect(lossOf(800, 0)).toBeCloseTo(800, 6);
    expect(activate('relu', -3)).toBe(0);
  });
});

describe('the landscapes', () => {
  it('have slopes that match their heights', () => {
    for (const id of SURFACES) {
      const { height, gradient, best } = surface[id];
      for (const [x, y] of [[0.4, -0.7], [-1.3, 0.2]]) {
        const [gx, gy] = gradient(x, y);
        expect(gx).toBeCloseTo((height(x + 1e-5, y) - height(x - 1e-5, y)) / 2e-5, 4);
        expect(gy).toBeCloseTo((height(x, y + 1e-5) - height(x, y - 1e-5)) / 2e-5, 4);
      }
      expect(Math.hypot(...gradient(best[0], best[1]))).toBeLessThan(1e-6);
    }
  });

  it('SGD breaks above 2 / curvature, and momentum needs far fewer steps', () => {
    const { start } = surface.ravine;
    expect(walk('ravine', 'sgd', 0.015, start).end).toBe('there');
    expect(walk('ravine', 'sgd', 0.021, start, 2000).end).toBe('lost');
    const plain = walk('ravine', 'sgd', 0.015, start).path.length;
    const heavy = walk('ravine', 'momentum', 0.005, start);
    expect(heavy.end).toBe('there');
    expect(heavy.path.length * 3).toBeLessThan(plain);
  });

  it('small steps end in the nearer valley, not in the deeper one', () => {
    expect(walk('valleys', 'sgd', 0.05, surface.valleys.start).end).toBe('resting');
  });
});

describe('the tasks', () => {
  it.each([['playground', playgroundTask], ['descent', descentTask]] as const)('every step of %s can be shown, and none is done before', (_, task) => {
    let state: unknown = task.start();
    let run = FRESH;
    const generic = task as unknown as typeof playgroundTask;
    for (const goal of generic.goals) {
      expect(goal.done(state as never), goal.id).toBe(false);
      state = goal.show?.(state as never);
      run = advance(generic, run, state as never);
      expect(run.reached, goal.id).toContain(goal.id);
    }
    expect(run.finished).toBe(true);
  }, 60_000);

  it('the ravine is not solved by starting next to the bottom', () => {
    const near = walked({ ...onSurface('ravine', 'sgd', 0.015), start: [0.05, 0.01] });
    expect(near.walk?.end).toBe('there');
    expect(descentTask.goals[1].done(near)).toBe(false);
  });

  it('noise is memorised without weight decay, and too much decay says nothing', () => {
    const [memorise, restrain] = playgroundTask.goals.slice(4);
    const wild = memorise.show?.(playgroundTask.start());
    const tame = restrain.show?.(playgroundTask.start());
    if (!wild || !tame) throw new Error('both steps can be shown');
    // The numbers quoted in the lesson.
    expect(wild.session.net.parameters).toBe(105);
    expect(wild.session.score(wild.session.train).loss).toBeCloseTo(0.007, 3);
    expect(wild.session.score(wild.session.test).loss).toBeCloseTo(1.79, 2);
    expect(tame.session.score(tame.session.train).loss).toBeCloseTo(0.206, 3);
    expect(tame.session.score(tame.session.test).loss).toBeCloseTo(0.305, 3);
    const numb = begin({ ...tame.setup, decay: 0.03 });
    numb.session.run(3000);
    expect(numb.session.score(numb.session.train).loss).toBeCloseTo(Math.LN2, 2);
  });
});

describe('the clinic', () => {
  const cure = { flat: 'init', loud: 'standardise', deep: 'relu', mixed: 'labels' } as const;

  it('every patient is ill, and exactly one treatment works', () => {
    for (const patient of PATIENTS) {
      expect(examine(patient).test.accuracy, patient).toBeLessThan(0.75);
      const working = TREATMENTS.filter((treatment: TreatmentId) => cured(patient, treatment));
      expect(working, patient).toEqual([cure[patient]]);
    }
  }, 60_000);

  it('the examination shows what the hints speak of', () => {
    const flat = examine('flat').vitals;
    expect(flat.gradients.every((size) => size === 0)).toBe(true);
    expect(flat.identical).toEqual([true, true]);
    expect(examine('loud').columns[0].mean).toBeGreaterThan(400);
    const deep = examine('deep').vitals.gradients;
    expect(deep[deep.length - 1] / deep[0]).toBeGreaterThan(1000);
    expect(examine('mixed').train.loss).toBeLessThan(Math.LN2);
  });

  it('is solved by the four cures together', () => {
    const start = clinicTask.start();
    expect(advance(clinicTask, FRESH, start).reached).toEqual([]);
    expect(advance(clinicTask, FRESH, { ...start, given: { ...cure } }).finished).toBe(true);
  });
});

describe('the pictures', () => {
  it('one step makes the right answer more likely', () => {
    const { before, after } = trainingStep(0.5);
    expect(after.p).toBeGreaterThan(before.p);
    expect(after.loss).toBeLessThan(before.loss);
  });

  it('six sigmoid layers leave less than a thousandth of the signal, ReLU all of it', () => {
    expect(fadingSignal('sigmoid').signal[0]).toBeLessThan(0.001);
    expect(fadingSignal('relu').signal[0]).toBe(1);
  });

  it('the valley with curvature 2 diverges above a rate of 1', () => {
    expect(hops(0.1)[1].w).toBeCloseTo(0.4, 10);
    expect(hops(0.45)[5].loss).toBeLessThan(1e-4);
    expect(hops(1.1)[5].loss).toBeGreaterThan(hops(1.1)[0].loss);
  });
});
