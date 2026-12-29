import { random } from '../../../bench/random';
import { Optimizer } from '../../neuron-workshop/engine/net';

/** The smallest model that can be tuned: one matrix with a row per desk and a column per phrase, and a softmax. */

const BATCH = 32;

export interface Ticket {
  words: readonly number[];
  desk: number;
}

export function softmax(logits: ArrayLike<number>): Float64Array {
  let top = -Infinity;
  for (let i = 0; i < logits.length; i++) top = Math.max(top, logits[i]);
  const out = Float64Array.from(logits, (value) => Math.exp(value - top));
  const sum = out.reduce((a, b) => a + b, 0);
  return out.map((value) => value / sum);
}

export function logitsOf(matrix: Float64Array, desks: number, words: readonly number[]): Float64Array {
  const columns = matrix.length / desks;
  const out = new Float64Array(desks);
  for (let desk = 0; desk < desks; desk++) for (const word of words) out[desk] += matrix[desk * columns + word];
  return out;
}

export function choose(matrix: Float64Array, desks: number, words: readonly number[]): number {
  const logits = logitsOf(matrix, desks, words);
  return logits.reduce((best, value, desk) => (value > logits[best] ? desk : best), 0);
}

/** Adds the gradient of the cross-entropy for one ticket, times `share`, to `into`. */
export function addGradient(matrix: Float64Array, desks: number, { words, desk: right }: Ticket, share: number, into: Float64Array): void {
  const columns = matrix.length / desks;
  const chances = softmax(logitsOf(matrix, desks, words));
  for (let desk = 0; desk < desks; desk++) {
    const error = (chances[desk] - (desk === right ? 1 : 0)) * share;
    for (const word of words) into[desk * columns + word] += error;
  }
}

/** Trains a matrix from zero, 32 tickets at a time. The same tickets always give the same model. */
export function trainRouter(tickets: readonly Ticket[], desks: number, columns: number, steps: number, rate: number, decay = 0): Float64Array {
  const matrix = new Float64Array(desks * columns);
  const gradient = new Float64Array(matrix.length);
  const optimizer = new Optimizer('adam', matrix.length);
  const source = random(17);
  for (let step = 0; step < steps; step++) {
    for (let n = 0; n < matrix.length; n++) gradient[n] = decay * matrix[n];
    for (let k = 0; k < BATCH; k++) addGradient(matrix, desks, tickets[source.int(tickets.length)], 1 / BATCH, gradient);
    optimizer.step(matrix, gradient, rate);
  }
  return matrix;
}

export const rightShare = (matrix: Float64Array, desks: number, tickets: readonly Ticket[]): number => tickets.filter(({ words, desk }) => choose(matrix, desks, words) === desk).length / tickets.length;
