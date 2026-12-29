import { psi } from '../math';
import { delivered, scoresOf, type Broken, type Model } from './model';
import { FEATURES, ORDERS, weekOf, type FeatureId } from './world';

/** Histograms and the population stability index, computed from the orders themselves. */

/** What is compared week by week: four inputs, and the score that comes out. */
export type SignalId = FeatureId | 'score';
export const SIGNALS: readonly SignalId[] = [...FEATURES, 'score'];

/** What a week is compared with. */
export type ReferenceId = 'training' | 'lastWeek' | 'lastYear';
export const REFERENCES: readonly ReferenceId[] = ['training', 'lastWeek', 'lastYear'];

export interface Histogram {
  /** Upper ends of all bins but the last. */
  edges: number[];
  expected: number[];
  actual: number[];
}

const BINS = 10;
const SAMPLE = 12_000;

/** One column of one week as the model saw it. */
export function column(week: number, signal: SignalId, model: Model, broken: boolean, lastYear = false): Float64Array {
  if (signal === 'score') return scoresOf(model, week, broken, lastYear);
  const data = weekOf(week, lastYear);
  return Float64Array.from({ length: ORDERS }, (_, i) => delivered(data, signal, i, broken));
}

/** Ten bins with a tenth of the reference in each, or fewer where many values are equal. */
function edgesOf(reference: Float64Array): number[] {
  const sorted = reference.slice().sort();
  const top = sorted[sorted.length - 1];
  const cuts = Array.from({ length: BINS - 1 }, (_, i) => sorted[Math.floor(((i + 1) / BINS) * sorted.length)]);
  return [...new Set(cuts)].filter((cut) => cut < top);
}

export function sharesOf(values: Float64Array, edges: readonly number[]): number[] {
  const counts = new Array<number>(edges.length + 1).fill(0);
  for (const value of values) {
    let bin = 0;
    while (bin < edges.length && value > edges[bin]) bin++;
    counts[bin]++;
  }
  return counts.map((count) => count / values.length);
}

/** The training weeks of a model, thinned out to at most 12,000 orders. */
function trainingColumn(model: Model, signal: SignalId, broken: Broken): Float64Array {
  const weeks = model.to - model.from + 1;
  const every = Math.max(1, Math.ceil((weeks * ORDERS) / SAMPLE));
  const values: number[] = [];
  for (let week = model.from; week <= model.to; week++) {
    const all = column(week, signal, model, broken(week));
    for (let i = week - model.from; i < all.length; i += every) values.push(all[i]);
  }
  return Float64Array.from(values);
}

const known = new WeakMap<Model, Map<SignalId, { edges: number[]; expected: number[] }>>();

function trainingShares(model: Model, signal: SignalId, broken: Broken): { edges: number[]; expected: number[] } {
  const own = known.get(model) ?? new Map<SignalId, { edges: number[]; expected: number[] }>();
  known.set(model, own);
  const found = own.get(signal);
  if (found) return found;
  const values = trainingColumn(model, signal, broken);
  const edges = edgesOf(values);
  const made = { edges, expected: sharesOf(values, edges) };
  own.set(signal, made);
  return made;
}

/** The histogram of one week against the chosen reference. `broken` says how the weeks before were delivered. */
export function histogram(week: number, signal: SignalId, reference: ReferenceId, model: Model, broken: Broken): Histogram {
  const values = column(week, signal, model, broken(week));
  if (reference === 'training') {
    const { edges, expected } = trainingShares(model, signal, broken);
    return { edges, expected, actual: sharesOf(values, edges) };
  }
  const past = reference === 'lastWeek' ? column(week - 1, signal, model, broken(week - 1)) : column(week, signal, model, false, true);
  const edges = edgesOf(past);
  return { edges, expected: sharesOf(past, edges), actual: sharesOf(values, edges) };
}

export function shiftOf(week: number, signal: SignalId, reference: ReferenceId, model: Model, broken: Broken): number {
  const { expected, actual } = histogram(week, signal, reference, model, broken);
  return psi(expected, actual);
}

export interface SourceRow {
  app: boolean;
  orders: number;
  median: number;
  /** Share of orders with exactly the value 0. */
  zeros: number;
}

/** The same column, split by where the order came from. */
export function bySource(week: number, signal: SignalId, model: Model, broken: boolean): SourceRow[] {
  const values = column(week, signal, model, broken);
  const { app } = weekOf(week);
  return [false, true].map((fromApp) => {
    const own = values.filter((_, i) => (app[i] === 1) === fromApp).sort();
    return { app: fromApp, orders: own.length, median: own[Math.floor(own.length / 2)], zeros: own.filter((value) => value === 0).length / own.length };
  });
}
