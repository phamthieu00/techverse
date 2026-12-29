import { random } from '../../../bench/random';
import { linear, linearBack, rmsNorm, rmsNormBack, rotate, softmax } from './kernels';

/** A small GPT with its own backpropagation: pre-norm blocks, RMSNorm, multi-head attention, an MLP with ReLU. */

export type Positions = 'none' | 'learned' | 'rotary';

export interface GptConfig {
  vocab: number;
  /** The longest text the model sees at once, in tokens. */
  context: number;
  width: number;
  heads: number;
  layers: number;
  positions: Positions;
  /** Off, every position also sees what comes after it. */
  causal: boolean;
}

interface BlockAt {
  normA: number;
  q: number;
  k: number;
  v: number;
  o: number;
  normM: number;
  up: number;
  down: number;
}

/** Where each matrix starts in the one flat array of parameters. */
interface Layout {
  tokens: number;
  positions: number;
  blocks: BlockAt[];
  normF: number;
  out: number;
  size: number;
}

/** The MLP is four times as wide as the model, as in the original paper. */
const MLP_FACTOR = 4;
const ROTARY_BASE = 100;

function layoutOf({ vocab, context, width, layers, positions }: GptConfig): Layout {
  let size = 0;
  const take = (count: number) => {
    const at = size;
    size += count;
    return at;
  };
  const square = width * width;
  const tokens = take(vocab * width);
  const learned = take(positions === 'learned' ? context * width : 0);
  const blocks = Array.from({ length: layers }, () => ({
    normA: take(width),
    q: take(square),
    k: take(square),
    v: take(square),
    o: take(square),
    normM: take(width),
    up: take(MLP_FACTOR * square),
    down: take(MLP_FACTOR * square),
  }));
  const normF = take(width);
  const out = take(vocab * width);
  return { tokens, positions: learned, blocks, normF, out, size };
}

/** Counted part by part; the sum is the length of the array the model is trained in. */
export function parameterCount({ vocab, context, width, layers, positions }: GptConfig): number {
  const tables = 2 * vocab * width + (positions === 'learned' ? context * width : 0);
  const attention = 4 * width * width;
  const mlp = 2 * MLP_FACTOR * width * width;
  return tables + layers * (attention + mlp + 2 * width) + width;
}

interface BlockWork {
  input: Float64Array;
  normedA: Float64Array;
  q: Float64Array;
  k: Float64Array;
  v: Float64Array;
  /** Attention weights: head × query × key. */
  weights: Float64Array;
  mixed: Float64Array;
  attended: Float64Array;
  middle: Float64Array;
  normedM: Float64Array;
  hidden: Float64Array;
  output: Float64Array;
}

interface Work {
  blocks: BlockWork[];
  /** The stream after the last block, normed, and the scores for the next token. */
  normed: Float64Array;
  logits: Float64Array;
  /** Gradients of the values above; reused by every block. */
  dStream: Float64Array;
  dNormed: Float64Array;
  dLogits: Float64Array;
  dq: Float64Array;
  dk: Float64Array;
  dv: Float64Array;
  dMixed: Float64Array;
  dOut: Float64Array;
  dHidden: Float64Array;
}

export interface Gpt {
  config: GptConfig;
  params: Float64Array;
  grads: Float64Array;
  at: Layout;
  work: Work;
  cos: Float64Array;
  sin: Float64Array;
}

function blockWork({ context, width, heads }: GptConfig): BlockWork {
  const rows = () => new Float64Array(context * width);
  return {
    input: rows(),
    normedA: rows(),
    q: rows(),
    k: rows(),
    v: rows(),
    weights: new Float64Array(heads * context * context),
    mixed: rows(),
    attended: rows(),
    middle: rows(),
    normedM: rows(),
    hidden: new Float64Array(context * width * MLP_FACTOR),
    output: rows(),
  };
}

export function createGpt(config: GptConfig, seed: number): Gpt {
  const { vocab, context, width, heads, layers } = config;
  if (width % heads !== 0 || (width / heads) % 2 !== 0) throw new Error(`${heads} heads do not divide a width of ${width} into even parts`);
  const at = layoutOf(config);
  const params = new Float64Array(at.size);
  const source = random(seed);
  const fill = (from: number, count: number, deviation: number) => {
    for (let i = 0; i < count; i++) params[from + i] = source.normal() * deviation;
  };
  const square = width * width;
  // Weights that write into the stream start smaller, because every block adds to it.
  const calm = 1 / Math.sqrt(2 * layers);
  fill(at.tokens, vocab * width, 0.2);
  if (config.positions === 'learned') fill(at.positions, context * width, 0.2);
  for (const block of at.blocks) {
    params.fill(1, block.normA, block.normA + width);
    params.fill(1, block.normM, block.normM + width);
    for (const matrix of [block.q, block.k, block.v]) fill(matrix, square, 1 / Math.sqrt(width));
    fill(block.o, square, calm / Math.sqrt(width));
    fill(block.up, MLP_FACTOR * square, Math.SQRT2 / Math.sqrt(width));
    fill(block.down, MLP_FACTOR * square, calm / Math.sqrt(MLP_FACTOR * width));
  }
  params.fill(1, at.normF, at.normF + width);
  fill(at.out, vocab * width, 0.02);

  const pairs = width / heads / 2;
  const cos = new Float64Array(context * pairs);
  const sin = new Float64Array(context * pairs);
  for (let t = 0; t < context; t++) {
    for (let pair = 0; pair < pairs; pair++) {
      const angle = t * ROTARY_BASE ** (-pair / pairs);
      cos[t * pairs + pair] = Math.cos(angle);
      sin[t * pairs + pair] = Math.sin(angle);
    }
  }
  const rows = () => new Float64Array(context * width);
  return {
    config,
    params,
    grads: new Float64Array(at.size),
    at,
    work: {
      blocks: Array.from({ length: layers }, () => blockWork(config)),
      normed: rows(),
      logits: new Float64Array(context * vocab),
      dStream: rows(),
      dNormed: rows(),
      dLogits: new Float64Array(context * vocab),
      dq: rows(),
      dk: rows(),
      dv: rows(),
      dMixed: rows(),
      dOut: rows(),
      dHidden: new Float64Array(context * width * MLP_FACTOR),
    },
    cos,
    sin,
  };
}

/** Each query row mixes the value rows it may see, by how well its query fits their keys. */
function attend(gpt: Gpt, block: BlockWork, length: number): void {
  const { width, heads, context, causal } = gpt.config;
  const size = width / heads;
  const scale = 1 / Math.sqrt(size);
  const { q, k, v, weights, mixed } = block;
  mixed.fill(0, 0, length * width);
  for (let head = 0; head < heads; head++) {
    const shift = head * size;
    for (let i = 0; i < length; i++) {
      const row = (head * context + i) * context;
      const seen = causal ? i + 1 : length;
      const from = i * width + shift;
      for (let j = 0; j < seen; j++) {
        const key = j * width + shift;
        let score = 0;
        for (let n = 0; n < size; n++) score += q[from + n] * k[key + n];
        weights[row + j] = score * scale;
      }
      softmax(weights, row, seen);
      weights.fill(0, row + seen, row + length);
      for (let j = 0; j < seen; j++) {
        const share = weights[row + j];
        const value = j * width + shift;
        for (let n = 0; n < size; n++) mixed[from + n] += share * v[value + n];
      }
    }
  }
}

function attendBack(gpt: Gpt, block: BlockWork, length: number): void {
  const { width, heads, context, causal } = gpt.config;
  const size = width / heads;
  const scale = 1 / Math.sqrt(size);
  const { q, k, v, weights } = block;
  const { dq, dk, dv, dMixed } = gpt.work;
  dq.fill(0, 0, length * width);
  dk.fill(0, 0, length * width);
  dv.fill(0, 0, length * width);
  const pull = new Float64Array(length);
  for (let head = 0; head < heads; head++) {
    const shift = head * size;
    for (let i = 0; i < length; i++) {
      const row = (head * context + i) * context;
      const seen = causal ? i + 1 : length;
      const from = i * width + shift;
      let mean = 0;
      for (let j = 0; j < seen; j++) {
        const share = weights[row + j];
        const value = j * width + shift;
        let along = 0;
        for (let n = 0; n < size; n++) {
          along += dMixed[from + n] * v[value + n];
          dv[value + n] += share * dMixed[from + n];
        }
        pull[j] = along;
        mean += share * along;
      }
      for (let j = 0; j < seen; j++) {
        const g = weights[row + j] * (pull[j] - mean) * scale;
        const key = j * width + shift;
        for (let n = 0; n < size; n++) {
          dq[from + n] += g * k[key + n];
          dk[key + n] += g * q[from + n];
        }
      }
    }
  }
}

/** Runs the model on `length` tokens. The scores for the token after each one are left in `work.logits`. */
export function forward(gpt: Gpt, tokens: ArrayLike<number>, start: number, length: number): void {
  const { config, params, at, work } = gpt;
  const { vocab, width, heads, positions } = config;
  const cells = length * width;
  let stream = work.blocks[0].input;
  for (let t = 0; t < length; t++) {
    const token = at.tokens + tokens[start + t] * width;
    const position = at.positions + t * width;
    for (let i = 0; i < width; i++) stream[t * width + i] = params[token + i] + (positions === 'learned' ? params[position + i] : 0);
  }
  work.blocks.forEach((block, index) => {
    const where = at.blocks[index];
    if (block.input !== stream) block.input.set(stream.subarray(0, cells));
    rmsNorm(block.normedA, block.input, length, width, params, where.normA);
    linear(block.q, 0, block.normedA, 0, length, params, where.q, width, width);
    linear(block.k, 0, block.normedA, 0, length, params, where.k, width, width);
    linear(block.v, 0, block.normedA, 0, length, params, where.v, width, width);
    if (positions === 'rotary') {
      rotate(block.q, length, width, heads, gpt.cos, gpt.sin, 1);
      rotate(block.k, length, width, heads, gpt.cos, gpt.sin, 1);
    }
    attend(gpt, block, length);
    linear(block.attended, 0, block.mixed, 0, length, params, where.o, width, width);
    for (let i = 0; i < cells; i++) block.middle[i] = block.input[i] + block.attended[i];
    rmsNorm(block.normedM, block.middle, length, width, params, where.normM);
    linear(block.hidden, 0, block.normedM, 0, length, params, where.up, width, MLP_FACTOR * width);
    for (let i = 0; i < cells * MLP_FACTOR; i++) if (block.hidden[i] < 0) block.hidden[i] = 0;
    linear(block.output, 0, block.hidden, 0, length, params, where.down, MLP_FACTOR * width, width);
    for (let i = 0; i < cells; i++) block.output[i] += block.middle[i];
    stream = block.output;
  });
  rmsNorm(work.normed, stream, length, width, params, at.normF);
  linear(work.logits, 0, work.normed, 0, length, params, at.out, width, vocab);
}

/**
 * Compares the scores of the last `forward` with the right answers and returns the summed loss in nats.
 * The gradients of all parameters are added to `grads`.
 */
export function backward(gpt: Gpt, tokens: ArrayLike<number>, start: number, targets: ArrayLike<number>, targetStart: number, length: number): number {
  const { config, params, grads, at, work } = gpt;
  const { vocab, width, heads, positions } = config;
  const cells = length * width;
  const { dStream, dNormed, dLogits, dMixed, dOut, dHidden } = work;

  dLogits.set(work.logits.subarray(0, length * vocab));
  let loss = 0;
  for (let t = 0; t < length; t++) {
    softmax(dLogits, t * vocab, vocab);
    const right = t * vocab + targets[targetStart + t];
    loss -= Math.log(Math.max(dLogits[right], 1e-300));
    // The gradient of softmax and cross-entropy together: what was predicted minus what was right.
    dLogits[right] -= 1;
  }
  dNormed.fill(0, 0, cells);
  linearBack(dLogits, 0, work.normed, dNormed, 0, length, params, grads, at.out, width, vocab);
  dStream.fill(0, 0, cells);
  rmsNormBack(dNormed, work.blocks[config.layers - 1].output, dStream, length, width, params, grads, at.normF);

  for (let index = config.layers - 1; index >= 0; index--) {
    const block = work.blocks[index];
    const where = at.blocks[index];
    // The stream itself passes unchanged; each part adds its own share to the gradient.
    dHidden.fill(0, 0, cells * MLP_FACTOR);
    linearBack(dStream, 0, block.hidden, dHidden, 0, length, params, grads, where.down, MLP_FACTOR * width, width);
    for (let i = 0; i < cells * MLP_FACTOR; i++) if (block.hidden[i] === 0) dHidden[i] = 0;
    dNormed.fill(0, 0, cells);
    linearBack(dHidden, 0, block.normedM, dNormed, 0, length, params, grads, where.up, width, MLP_FACTOR * width);
    rmsNormBack(dNormed, block.middle, dStream, length, width, params, grads, where.normM);

    dOut.set(dStream.subarray(0, cells));
    dMixed.fill(0, 0, cells);
    linearBack(dOut, 0, block.mixed, dMixed, 0, length, params, grads, where.o, width, width);
    attendBack(gpt, block, length);
    if (positions === 'rotary') {
      rotate(work.dq, length, width, heads, gpt.cos, gpt.sin, -1);
      rotate(work.dk, length, width, heads, gpt.cos, gpt.sin, -1);
    }
    dNormed.fill(0, 0, cells);
    linearBack(work.dq, 0, block.normedA, dNormed, 0, length, params, grads, where.q, width, width);
    linearBack(work.dk, 0, block.normedA, dNormed, 0, length, params, grads, where.k, width, width);
    linearBack(work.dv, 0, block.normedA, dNormed, 0, length, params, grads, where.v, width, width);
    rmsNormBack(dNormed, block.input, dStream, length, width, params, grads, where.normA);
  }

  for (let t = 0; t < length; t++) {
    const token = at.tokens + tokens[start + t] * width;
    const position = at.positions + t * width;
    for (let i = 0; i < width; i++) {
      grads[token + i] += dStream[t * width + i];
      if (positions === 'learned') grads[position + i] += dStream[t * width + i];
    }
  }
  return loss;
}

/** The loss of the last `forward` without touching any gradient. */
export function lossOf(gpt: Gpt, targets: ArrayLike<number>, targetStart: number, length: number): number {
  const { vocab } = gpt.config;
  const { logits } = gpt.work;
  let loss = 0;
  for (let t = 0; t < length; t++) {
    let top = -Infinity;
    for (let i = 0; i < vocab; i++) top = Math.max(top, logits[t * vocab + i]);
    let sum = 0;
    for (let i = 0; i < vocab; i++) sum += Math.exp(logits[t * vocab + i] - top);
    loss += Math.log(sum) + top - logits[t * vocab + targets[targetStart + t]];
  }
  return loss;
}

export interface Adam {
  mean: Float64Array;
  square: Float64Array;
  steps: number;
}

export function createAdam(size: number): Adam {
  return { mean: new Float64Array(size), square: new Float64Array(size), steps: 0 };
}

const BETA1 = 0.9;
const BETA2 = 0.99;

/** One step of Adam on gradients that were summed over `count` tokens; then the gradients are cleared. Returns their length. */
export function adamStep(gpt: Gpt, adam: Adam, rate: number, count: number, clip: number): number {
  const { params, grads } = gpt;
  let sum = 0;
  for (let i = 0; i < grads.length; i++) sum += grads[i] * grads[i];
  const length = Math.sqrt(sum) / count;
  const scale = (length > clip ? clip / length : 1) / count;
  adam.steps++;
  const size = rate * (Math.sqrt(1 - BETA2 ** adam.steps) / (1 - BETA1 ** adam.steps));
  for (let i = 0; i < grads.length; i++) {
    const g = grads[i] * scale;
    adam.mean[i] = BETA1 * adam.mean[i] + (1 - BETA1) * g;
    adam.square[i] = BETA2 * adam.square[i] + (1 - BETA2) * g * g;
    params[i] -= (size * adam.mean[i]) / (Math.sqrt(adam.square[i]) + 1e-8);
    grads[i] = 0;
  }
  return length;
}
