import { random, type Random } from '../../../bench/random';

/**
 * A mixture of experts that really learns: a router scores the experts for every input, the best `active` ones compute,
 * and their answers are added, each times its router probability. That product is what lets the router learn (Switch Transformer).
 */

export interface MixtureConfig {
  experts: number;
  /** Hidden neurons of each expert. */
  width: number;
  /** Experts that compute for one input. */
  active: number;
  /** Weight of the loss that punishes uneven load. */
  balance: number;
}

/** The task: the height of a landscape above a point of the square from -1 to 1. */
export function landscape(x: number, y: number): number {
  return Math.sin(3.2 * x + 0.6) * Math.cos(2.6 * y - 0.4) + 0.5 * Math.sin(5 * (x + y));
}

/** Inputs are not spread evenly: two of three come from one busy corner, as common words do in a text. */
function place(source: Random): [number, number] {
  const inside = (value: number) => Math.max(-1, Math.min(1, value));
  if (source.next() < 0.65) return [inside(0.5 + 0.22 * source.normal()), inside(0.45 + 0.22 * source.normal())];
  return [source.next() * 2 - 1, source.next() * 2 - 1];
}

export const BATCH = 96;
/** Fixed inputs to measure with, drawn like the training inputs. */
const EXAM = (() => {
  const source = random(77);
  return Array.from({ length: 600 }, () => place(source));
})();

export interface Mixture {
  config: MixtureConfig;
  /** Router: three numbers per expert. Experts: 3 per hidden neuron going in, 1 per neuron and a bias going out. */
  params: Float64Array;
  grads: Float64Array;
  first: Float64Array;
  second: Float64Array;
  step: number;
  source: Random;
}

const expertSize = (width: number) => width * 4 + 1;

export function parameterCount({ experts, width }: MixtureConfig): number {
  return experts * (3 + expertSize(width));
}

/** Multiplications for one input: the router asks every expert, only the active ones compute. */
export function workPerInput({ experts, width, active }: MixtureConfig): number {
  return 2 * experts + active * (3 * width + 1);
}

export function createMixture(config: MixtureConfig, seed = 1): Mixture {
  const source = random(seed);
  const size = parameterCount(config);
  const params = new Float64Array(size);
  for (let i = 0; i < config.experts * 3; i++) params[i] = 0.3 * source.normal();
  for (let i = config.experts * 3; i < size; i++) params[i] = source.normal() * 0.8;
  return { config, params, grads: new Float64Array(size), first: new Float64Array(size), second: new Float64Array(size), step: 0, source };
}

interface Routing {
  chances: number[];
  /** The experts that compute, best first. */
  chosen: number[];
}

/** `noise` is only used in training, so that every expert is tried now and then. */
export function route({ config, params }: Mixture, x: number, y: number, noise?: () => number): Routing {
  const scores = Array.from({ length: config.experts }, (_, e) => params[3 * e] * x + params[3 * e + 1] * y + params[3 * e + 2]);
  const top = Math.max(...scores);
  const weights = scores.map((score) => Math.exp(score - top));
  const sum = weights.reduce((a, b) => a + b, 0);
  const order = noise ? scores.map((score) => score + noise()) : scores;
  const chosen = order.map((_, e) => e).sort((a, b) => order[b] - order[a] || a - b).slice(0, config.active);
  return { chances: weights.map((weight) => weight / sum), chosen };
}

/** One expert: two numbers in, a layer of ReLU neurons, one number out. */
function ask({ config, params }: Mixture, expert: number, x: number, y: number, hidden: Float64Array): number {
  const { width } = config;
  const at = config.experts * 3 + expert * expertSize(width);
  let out = params[at + width * 4];
  for (let h = 0; h < width; h++) {
    const sum = params[at + 3 * h] * x + params[at + 3 * h + 1] * y + params[at + 3 * h + 2];
    hidden[h] = sum > 0 ? sum : 0;
    out += hidden[h] * params[at + width * 3 + h];
  }
  return out;
}

export function answer(mixture: Mixture, x: number, y: number): number {
  const { chances, chosen } = route(mixture, x, y);
  const hidden = new Float64Array(mixture.config.width);
  return chosen.reduce((sum, expert) => sum + chances[expert] * ask(mixture, expert, x, y, hidden), 0);
}

/**
 * Mean squared error of a batch plus the balance loss `balance · n · Σ share · chance`, and the gradients of both.
 * The share of an expert is a count and has no gradient; its mean chance has one.
 */
export function learn(mixture: Mixture, inputs: readonly (readonly [number, number])[], noise?: () => number): number {
  const { config, params, grads } = mixture;
  const { experts, width, balance } = config;
  const hidden = Array.from({ length: config.active }, () => new Float64Array(width));
  const routings = inputs.map(([x, y]) => route(mixture, x, y, noise));
  const share = new Array<number>(experts).fill(0);
  for (const { chosen } of routings) for (const expert of chosen) share[expert] += 1 / (inputs.length * config.active);
  grads.fill(0);
  let loss = 0;
  inputs.forEach(([x, y], i) => {
    const { chances, chosen } = routings[i];
    const answers = chosen.map((expert, k) => ask(mixture, expert, x, y, hidden[k]));
    const error = chosen.reduce((sum, expert, k) => sum + chances[expert] * answers[k], 0) - landscape(x, y);
    loss += (error * error) / inputs.length;
    const pull = (2 * error) / inputs.length;
    // How the loss changes with each chance; softmax passes it on to the scores.
    const wish = share.map((part) => (balance * experts * part) / inputs.length);
    share.forEach((part, e) => (loss += (balance * experts * part * chances[e]) / inputs.length));
    chosen.forEach((expert, k) => {
      wish[expert] += pull * answers[k];
      const at = experts * 3 + expert * expertSize(width);
      const down = pull * chances[expert];
      grads[at + width * 4] += down;
      for (let h = 0; h < width; h++) {
        grads[at + width * 3 + h] += down * hidden[k][h];
        if (hidden[k][h] === 0) continue;
        const back = down * params[at + width * 3 + h];
        grads[at + 3 * h] += back * x;
        grads[at + 3 * h + 1] += back * y;
        grads[at + 3 * h + 2] += back;
      }
    });
    const mean = wish.reduce((sum, value, e) => sum + value * chances[e], 0);
    wish.forEach((value, e) => {
      const score = chances[e] * (value - mean);
      grads[3 * e] += score * x;
      grads[3 * e + 1] += score * y;
      grads[3 * e + 2] += score;
    });
  });
  return loss;
}

/** One step of Adam on a fresh batch. */
export function trainStep(mixture: Mixture, rate: number): void {
  const { params, grads, first, second, source } = mixture;
  const inputs = Array.from({ length: BATCH }, () => place(source));
  learn(mixture, inputs, () => 0.3 * source.normal());
  mixture.step++;
  const { step } = mixture;
  const a = 1 - 0.9 ** step;
  const b = 1 - 0.999 ** step;
  for (let i = 0; i < params.length; i++) {
    first[i] = 0.9 * first[i] + 0.1 * grads[i];
    second[i] = 0.999 * second[i] + 0.001 * grads[i] * grads[i];
    params[i] -= (rate * (first[i] / a)) / (Math.sqrt(second[i] / b) + 1e-8);
  }
}

export interface Exam {
  /** Root of the mean squared error, in units of the height of the landscape. */
  error: number;
  /** Which part of all jobs each expert gets. */
  share: readonly number[];
}

export function examine(mixture: Mixture): Exam {
  const { experts, active } = mixture.config;
  const share = new Array<number>(experts).fill(0);
  let sum = 0;
  for (const [x, y] of EXAM) {
    for (const expert of route(mixture, x, y).chosen) share[expert] += 1 / (EXAM.length * active);
    sum += (answer(mixture, x, y) - landscape(x, y)) ** 2;
  }
  return { error: Math.sqrt(sum / EXAM.length), share };
}
