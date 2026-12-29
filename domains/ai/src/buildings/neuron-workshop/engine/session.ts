import { random, type Random } from '../../../bench/random';
import { Net, Optimizer, lossOf, type Gradients, type NetSpec, type OptimizerKind } from './net';

export interface Example {
  input: readonly number[];
  label: 0 | 1;
}

export interface TrainingSpec extends NetSpec {
  optimizer: OptimizerKind;
  rate: number;
  /** Strength of weight decay. */
  decay: number;
  batch: number;
}

export interface Score {
  loss: number;
  accuracy: number;
}

export interface Moment {
  step: number;
  train: number;
  test: number;
}

/** What a doctor would look at: one entry per layer of weights, from the first to the last. */
export interface Vitals {
  /** Mean size of the gradient that arrives at the layer. */
  gradients: number[];
  /** Per hidden layer: share of neurons that pass on no gradient for any example. */
  silent: number[];
  /** Per hidden layer: do all neurons say the same for every example? */
  identical: boolean[];
}

/** One network in training on one set of examples. It changes in place; `history` is what charts read. */
export class Session {
  readonly net: Net;
  readonly history: Moment[] = [];
  step = 0;
  private readonly weights: Optimizer[];
  private readonly biases: Optimizer[];
  private readonly source: Random;
  private order: number[] = [];
  private gradients: Gradients;

  constructor(
    readonly spec: TrainingSpec,
    readonly train: readonly Example[],
    readonly test: readonly Example[],
  ) {
    this.net = new Net(spec);
    this.weights = this.net.weights.map((w) => new Optimizer(spec.optimizer, w.length));
    this.biases = this.net.biases.map((b) => new Optimizer(spec.optimizer, b.length));
    this.gradients = this.net.zeros();
    this.source = random(spec.seed + 1);
    this.record();
  }

  /** Runs `count` steps, each on one batch. Goes on through every example before it sees one again. */
  run(count: number): this {
    for (let i = 0; i < count; i++) {
      const size = Math.min(this.spec.batch, this.train.length);
      this.clear();
      for (let k = 0; k < size; k++) {
        if (this.order.length === 0) this.order = this.source.shuffle(this.train.map((_, index) => index));
        const example = this.train[this.order.pop() ?? 0];
        this.net.forward(example.input);
        this.net.backward(example.label, 1 / size, this.gradients);
      }
      this.net.weights.forEach((values, l) => {
        const gradient = this.gradients.weights[l];
        if (this.spec.decay > 0) for (let n = 0; n < values.length; n++) gradient[n] += this.spec.decay * values[n];
        this.weights[l].step(values, gradient, this.spec.rate);
        this.biases[l].step(this.net.biases[l], this.gradients.biases[l], this.spec.rate);
      });
      this.step += 1;
      if (this.step % RECORD_EVERY === 0) this.record();
    }
    return this;
  }

  score(examples: readonly Example[]): Score {
    let loss = 0;
    let right = 0;
    for (const { input, label } of examples) {
      const logit = this.net.forward(input);
      loss += lossOf(logit, label);
      if (logit > 0 === (label === 1)) right += 1;
    }
    return { loss: loss / examples.length, accuracy: right / examples.length };
  }

  vitals(): Vitals {
    const { net, train } = this;
    this.clear();
    const hidden = net.sizes.slice(1, -1);
    const alive = hidden.map((size) => new Array<boolean>(size).fill(false));
    const identical = hidden.map(() => true);
    for (const { input, label } of train) {
      net.forward(input);
      net.backward(label, 1 / train.length, this.gradients);
      hidden.forEach((_, h) => {
        const out = net.outputs[h + 1];
        const delta = net.delta(h + 1);
        for (let n = 0; n < out.length; n++) {
          if (Math.abs(delta[n]) > 1e-12) alive[h][n] = true;
          if (Math.abs(out[n] - out[0]) > 1e-9) identical[h] = false;
        }
      });
    }
    const size = (values: Float64Array) => Math.sqrt(values.reduce((sum, value) => sum + value * value, 0) / values.length);
    return { gradients: this.gradients.weights.map(size), silent: alive.map((layer) => layer.filter((on) => !on).length / layer.length), identical };
  }

  /** Training has blown up and no number means anything any more. */
  get broken(): boolean {
    return this.net.weights.some((layer) => layer.some((value) => !Number.isFinite(value)));
  }

  private clear(): void {
    for (const layer of this.gradients.weights) layer.fill(0);
    for (const layer of this.gradients.biases) layer.fill(0);
    this.gradients.loss = 0;
  }

  private record(): void {
    this.history.push({ step: this.step, train: this.score(this.train).loss, test: this.score(this.test).loss });
  }
}

export const RECORD_EVERY = 10;
