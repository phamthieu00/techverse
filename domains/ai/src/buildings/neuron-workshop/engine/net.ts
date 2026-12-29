import { random } from '../../../bench/random';

/** A small fully connected network for two classes, written out so that every number can be looked at. */

export type Activation = 'relu' | 'tanh' | 'sigmoid';
export type Init = 'scaled' | 'zero';

export interface NetSpec {
  inputs: number;
  /** Neurons per hidden layer; empty for a plain logistic regression. */
  hidden: readonly number[];
  activation: Activation;
  init: Init;
  seed: number;
}

export const sigmoid = (z: number) => 1 / (1 + Math.exp(-z));

export function activate(kind: Activation, z: number): number {
  return kind === 'relu' ? Math.max(0, z) : kind === 'tanh' ? Math.tanh(z) : sigmoid(z);
}

/** The slope of the activation, expressed through its output `a`. */
export function slope(kind: Activation, a: number): number {
  return kind === 'relu' ? (a > 0 ? 1 : 0) : kind === 'tanh' ? 1 - a * a : a * (1 - a);
}

/** Cross-entropy for one example, from the logit: stays finite where `log(p)` would not. */
export function lossOf(logit: number, label: number): number {
  return Math.max(logit, 0) - logit * label + Math.log1p(Math.exp(-Math.abs(logit)));
}

export interface Gradients {
  weights: Float64Array[];
  biases: Float64Array[];
  loss: number;
}

export class Net {
  readonly sizes: readonly number[];
  readonly activation: Activation;
  /** `weights[l][to * from.length + from]` leads from layer `l` to layer `l + 1`. */
  readonly weights: Float64Array[];
  readonly biases: Float64Array[];
  /** What every layer put out for the last example; the last entry is the logit. */
  readonly outputs: Float64Array[];
  private readonly deltas: Float64Array[];

  constructor(spec: NetSpec) {
    const source = random(spec.seed);
    this.sizes = [spec.inputs, ...spec.hidden, 1];
    this.activation = spec.activation;
    this.outputs = this.sizes.map((size) => new Float64Array(size));
    this.deltas = this.sizes.map((size) => new Float64Array(size));
    this.weights = this.sizes.slice(1).map((to, layer) => {
      const from = this.sizes[layer];
      const last = layer === this.sizes.length - 2;
      // He for ReLU, Xavier for the others: the signal keeps its size from layer to layer.
      const spread = spec.init === 'zero' ? 0 : Math.sqrt((spec.activation === 'relu' && !last ? 2 : 1) / from);
      return Float64Array.from({ length: to * from }, () => source.normal() * spread);
    });
    this.biases = this.sizes.slice(1).map((to) => new Float64Array(to));
  }

  /** The logit for one example: positive means class 1. */
  forward(input: ArrayLike<number>): number {
    this.outputs[0].set(input);
    for (let l = 0; l < this.weights.length; l++) {
      const from = this.outputs[l];
      const to = this.outputs[l + 1];
      const last = l === this.weights.length - 1;
      for (let j = 0; j < to.length; j++) {
        let z = this.biases[l][j];
        const row = j * from.length;
        for (let i = 0; i < from.length; i++) z += this.weights[l][row + i] * from[i];
        to[j] = last ? z : activate(this.activation, z);
      }
    }
    return this.outputs[this.outputs.length - 1][0];
  }

  zeros(): Gradients {
    return { weights: this.weights.map((w) => new Float64Array(w.length)), biases: this.biases.map((b) => new Float64Array(b.length)), loss: 0 };
  }

  /** Adds the gradient of one example, times `share`, to `into`. Call it right after `forward`. */
  backward(label: number, share: number, into: Gradients): void {
    const top = this.weights.length;
    const logit = this.outputs[top][0];
    into.loss += lossOf(logit, label) * share;
    this.deltas[top][0] = sigmoid(logit) - label;
    for (let l = top - 1; l >= 0; l--) {
      const from = this.outputs[l];
      const below = this.deltas[l];
      below.fill(0);
      for (let j = 0; j < this.sizes[l + 1]; j++) {
        const delta = this.deltas[l + 1][j];
        if (delta === 0) continue;
        const row = j * from.length;
        into.biases[l][j] += delta * share;
        for (let i = 0; i < from.length; i++) {
          into.weights[l][row + i] += delta * from[i] * share;
          below[i] += delta * this.weights[l][row + i];
        }
      }
      if (l > 0) for (let i = 0; i < from.length; i++) below[i] *= slope(this.activation, from[i]);
    }
  }

  /** The blame that arrived at each neuron of a layer in the last backward pass. */
  delta(layer: number): Float64Array {
    return this.deltas[layer];
  }

  get parameters(): number {
    return this.weights.reduce((sum, w) => sum + w.length, 0) + this.biases.reduce((sum, b) => sum + b.length, 0);
  }
}

// --- Optimizers --------------------------------------------------------------------

export type OptimizerKind = 'sgd' | 'momentum' | 'adam';

/** Turns a gradient into a step, for one array of numbers. Used by the networks and by the walkers on the landscape. */
export class Optimizer {
  private readonly first: Float64Array;
  private readonly second: Float64Array;
  private count = 0;

  constructor(
    readonly kind: OptimizerKind,
    size: number,
  ) {
    this.first = new Float64Array(size);
    this.second = new Float64Array(size);
  }

  step(values: Float64Array, gradient: ArrayLike<number>, rate: number): void {
    this.count += 1;
    if (this.kind === 'sgd') {
      for (let i = 0; i < values.length; i++) values[i] -= rate * gradient[i];
    } else if (this.kind === 'momentum') {
      for (let i = 0; i < values.length; i++) {
        this.first[i] = 0.9 * this.first[i] + gradient[i];
        values[i] -= rate * this.first[i];
      }
    } else {
      const a = 1 - 0.9 ** this.count;
      const b = 1 - 0.999 ** this.count;
      for (let i = 0; i < values.length; i++) {
        this.first[i] = 0.9 * this.first[i] + 0.1 * gradient[i];
        this.second[i] = 0.999 * this.second[i] + 0.001 * gradient[i] * gradient[i];
        values[i] -= (rate * (this.first[i] / a)) / (Math.sqrt(this.second[i] / b) + 1e-8);
      }
    }
  }
}
