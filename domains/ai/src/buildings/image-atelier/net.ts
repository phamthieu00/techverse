import { random } from '../../bench';

/**
 * Two classifiers small enough to train while you watch.
 *
 *   linear   pixels → one score per class
 *   cnn      conv 3×3 → ReLU → max pool 2 → conv 3×3 → ReLU → max pool 2 → one score per class
 *
 * Both end in softmax and learn with cross-entropy and Adam. All weights sit in one array,
 * so copying a network is copying an array and a training step can return a new one.
 */

interface NetShape {
  /** Side of the square picture; a multiple of 4 for a CNN. */
  size: number;
  classes: number;
  /** Filters of the two convolutions, or `null` for the linear model. */
  filters: readonly [number, number] | null;
}

export interface Net {
  shape: NetShape;
  /** Number of weights and biases. */
  count: number;
  init(seed: number): Float64Array;
  /** Probabilities, one per class. The array is new each time. */
  predict(weights: Float64Array, x: Float64Array): Float64Array;
  /** Outputs of the first layer after ReLU, one map per filter; empty for the linear model. */
  maps(weights: Float64Array, x: Float64Array): Float64Array[];
  /** Adds the gradient for one example to `gradient` and returns its loss. */
  learn(weights: Float64Array, x: Float64Array, label: number, gradient: Float64Array): number;
  /** How the score of one class would change with each pixel: the raw material of a saliency map. */
  pixelGradient(weights: Float64Array, x: Float64Array, label: number): Float64Array;
}

const K = 3;

/** out += every kernel laid over every input channel, one pixel of zeros around. */
function convForward(input: Float64Array, output: Float64Array, weights: Float64Array, at: number, inputs: number, outputs: number, n: number): void {
  const cells = n * n;
  const biases = at + inputs * outputs * K * K;
  for (let o = 0; o < outputs; o++) {
    output.fill(weights[biases + o], o * cells, (o + 1) * cells);
    for (let i = 0; i < inputs; i++) {
      for (let j = 0; j < K * K; j++) {
        const w = weights[at + (o * inputs + i) * K * K + j];
        const dy = Math.floor(j / K) - 1;
        const dx = (j % K) - 1;
        for (let y = Math.max(0, -dy); y < Math.min(n, n - dy); y++) {
          const to = o * cells + y * n;
          const from = i * cells + (y + dy) * n + dx;
          for (let x = Math.max(0, -dx); x < Math.min(n, n - dx); x++) output[to + x] += w * input[from + x];
        }
      }
    }
  }
}

/** The way back: from the gradient at the output to the gradients of the weights and, if wanted, of the input. */
function convBackward(input: Float64Array, outputGradient: Float64Array, weights: Float64Array, at: number, inputs: number, outputs: number, n: number, gradient: Float64Array | null, inputGradient: Float64Array | null): void {
  const cells = n * n;
  const biases = at + inputs * outputs * K * K;
  inputGradient?.fill(0);
  for (let o = 0; o < outputs; o++) {
    if (gradient) for (let c = 0; c < cells; c++) gradient[biases + o] += outputGradient[o * cells + c];
    for (let i = 0; i < inputs; i++) {
      for (let j = 0; j < K * K; j++) {
        const index = at + (o * inputs + i) * K * K + j;
        const w = weights[index];
        const dy = Math.floor(j / K) - 1;
        const dx = (j % K) - 1;
        let sum = 0;
        for (let y = Math.max(0, -dy); y < Math.min(n, n - dy); y++) {
          const to = o * cells + y * n;
          const from = i * cells + (y + dy) * n + dx;
          for (let x = Math.max(0, -dx); x < Math.min(n, n - dx); x++) {
            const g = outputGradient[to + x];
            sum += g * input[from + x];
            if (inputGradient) inputGradient[from + x] += g * w;
          }
        }
        if (gradient) gradient[index] += sum;
      }
    }
  }
}

/** ReLU and max pooling in one go; `winner` remembers which cell won, or -1 where nothing got through. */
function poolForward(input: Float64Array, output: Float64Array, winner: Int32Array, channels: number, n: number): void {
  const half = n / 2;
  for (let c = 0; c < channels; c++) {
    for (let y = 0; y < half; y++) {
      for (let x = 0; x < half; x++) {
        const corner = c * n * n + 2 * y * n + 2 * x;
        let best = 0;
        let from = -1;
        for (const cell of [corner, corner + 1, corner + n, corner + n + 1]) {
          if (input[cell] > best) {
            best = input[cell];
            from = cell;
          }
        }
        output[c * half * half + y * half + x] = best;
        winner[c * half * half + y * half + x] = from;
      }
    }
  }
}

function poolBackward(outputGradient: Float64Array, inputGradient: Float64Array, winner: Int32Array): void {
  inputGradient.fill(0);
  winner.forEach((cell, index) => {
    if (cell >= 0) inputGradient[cell] = outputGradient[index];
  });
}

export function softmax(scores: Float64Array): Float64Array {
  const top = scores.reduce((a, b) => Math.max(a, b));
  const powers = scores.map((score) => Math.exp(score - top));
  const total = powers.reduce((a, b) => a + b);
  return powers.map((power) => power / total);
}

export function createNet(shape: NetShape): Net {
  const { size, classes, filters } = shape;
  const [c1, c2] = filters ?? [0, 0];
  const half = size / 2;
  const quarter = size / 4;
  const features = filters ? c2 * quarter * quarter : size * size;
  // Where each layer begins in the array of weights.
  const conv2 = filters ? c1 * K * K + c1 : 0;
  const dense = filters ? conv2 + c1 * c2 * K * K + c2 : 0;
  const count = dense + classes * features + classes;

  const buffer = (length: number) => new Float64Array(length);
  const a1 = buffer(c1 * size * size);
  const g1 = buffer(c1 * size * size);
  const p1 = buffer(c1 * half * half);
  const q1 = buffer(c1 * half * half);
  const w1 = new Int32Array(c1 * half * half);
  const a2 = buffer(c2 * half * half);
  const g2 = buffer(c2 * half * half);
  const p2 = buffer(features);
  const q2 = buffer(features);
  const w2 = new Int32Array(filters ? features : 0);
  const scores = buffer(classes);

  /** Fills the buffers and returns what the last layer reads. */
  const forward = (weights: Float64Array, x: Float64Array): Float64Array => {
    let last = x;
    if (filters) {
      convForward(x, a1, weights, 0, 1, c1, size);
      poolForward(a1, p1, w1, c1, size);
      convForward(p1, a2, weights, conv2, c1, c2, half);
      poolForward(a2, p2, w2, c2, half);
      last = p2;
    }
    for (let k = 0; k < classes; k++) {
      let sum = weights[dense + classes * features + k];
      const row = dense + k * features;
      for (let f = 0; f < features; f++) sum += weights[row + f] * last[f];
      scores[k] = sum;
    }
    return last;
  };

  /** From the gradient at the scores back to the weights (`gradient`) or to the pixels (`pixels`). */
  const backward = (weights: Float64Array, x: Float64Array, last: Float64Array, atScores: ArrayLike<number>, gradient: Float64Array | null, pixels: Float64Array | null) => {
    const below = filters ? q2 : pixels;
    below?.fill(0);
    for (let k = 0; k < classes; k++) {
      const g = atScores[k];
      const row = dense + k * features;
      if (gradient) {
        gradient[dense + classes * features + k] += g;
        for (let f = 0; f < features; f++) gradient[row + f] += g * last[f];
      }
      if (below) for (let f = 0; f < features; f++) below[f] += g * weights[row + f];
    }
    if (!filters) return;
    poolBackward(q2, g2, w2);
    convBackward(p1, g2, weights, conv2, c1, c2, half, gradient, q1);
    poolBackward(q1, g1, w1);
    convBackward(x, g1, weights, 0, 1, c1, size, gradient, pixels);
  };

  return {
    shape,
    count,
    init(seed) {
      const source = random(seed);
      const weights = buffer(count);
      if (!filters) return weights;
      // Kaiming: the spread of each layer follows from the number of values one unit adds up.
      const spread = (from: number, length: number, inputs: number) => {
        for (let i = 0; i < length; i++) weights[from + i] = source.normal() * Math.sqrt(2 / inputs);
      };
      spread(0, c1 * K * K, K * K);
      spread(conv2, c1 * c2 * K * K, c1 * K * K);
      for (let i = 0; i < classes * features; i++) weights[dense + i] = source.normal() / Math.sqrt(features);
      return weights;
    },
    predict(weights, x) {
      forward(weights, x);
      return softmax(scores);
    },
    maps(weights, x) {
      if (!filters) return [];
      convForward(x, a1, weights, 0, 1, c1, size);
      return Array.from({ length: c1 }, (_, c) => a1.slice(c * size * size, (c + 1) * size * size).map((value) => Math.max(0, value)));
    },
    learn(weights, x, label, gradient) {
      const last = forward(weights, x);
      const chances = softmax(scores);
      const loss = -Math.log(Math.max(1e-12, chances[label]));
      chances[label] -= 1;
      backward(weights, x, last, chances, gradient, null);
      return loss;
    },
    pixelGradient(weights, x, label) {
      const last = forward(weights, x);
      const pixels = buffer(size * size);
      backward(weights, x, last, Array.from({ length: classes }, (_, k) => (k === label ? 1 : 0)), null, pixels);
      return pixels;
    },
  };
}

/** Everything the optimiser carries from step to step. */
export interface Learner {
  weights: Float64Array;
  mean: Float64Array;
  square: Float64Array;
  step: number;
}

export function newLearner(net: Net, seed: number): Learner {
  return { weights: net.init(seed), mean: new Float64Array(net.count), square: new Float64Array(net.count), step: 0 };
}

/** One step of Adam on one batch. Returns a new learner, so an old one can still be read or trained again. */
export function trainBatch(net: Net, learner: Learner, batch: readonly { x: Float64Array; label: number }[], rate: number): { learner: Learner; loss: number } {
  const gradient = new Float64Array(net.count);
  let loss = 0;
  for (const { x, label } of batch) loss += net.learn(learner.weights, x, label, gradient);
  const step = learner.step + 1;
  const weights = learner.weights.slice();
  const mean = learner.mean.slice();
  const square = learner.square.slice();
  const meanFix = 1 - 0.9 ** step;
  const squareFix = 1 - 0.999 ** step;
  for (let i = 0; i < weights.length; i++) {
    const g = gradient[i] / batch.length;
    mean[i] = 0.9 * mean[i] + 0.1 * g;
    square[i] = 0.999 * square[i] + 0.001 * g * g;
    weights[i] -= (rate * (mean[i] / meanFix)) / (Math.sqrt(square[i] / squareFix) + 1e-8);
  }
  return { learner: { weights, mean, square, step }, loss: loss / batch.length };
}
