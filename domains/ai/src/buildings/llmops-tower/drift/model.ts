import { coded, FEATURES, LABEL_DELAY, ORDERS, sigmoid, TRAINING_WEEKS, weekOf, type FeatureId, type Week } from './world';

/** A logistic regression, really trained on the orders, and what the shop gains and loses with it. */

export interface Model {
  id: number;
  /** Finished weeks when it went into service. */
  since: number;
  /** The weeks it was trained on, and whether fraud reports were still missing for some of them. */
  from: number;
  to: number;
  complete: boolean;
  bias: number;
  weights: Record<FeatureId, number>;
}

/** Which weeks reached the model with the broken column. */
export type Broken = (week: number) => boolean;

/** The account age as the pipeline delivered it. */
export function delivered(data: Week, feature: FeatureId, i: number, broken: boolean): number {
  return feature === 'age' && broken && data.lost[i] === 1 ? 0 : data[feature][i];
}

const SIZE = FEATURES.length + 1;

/** Solves a small symmetric system by elimination. */
function solve(matrix: number[][], right: number[]): number[] {
  const a = matrix.map((row, i) => [...row, right[i]]);
  for (let column = 0; column < SIZE; column++) {
    for (let row = column + 1; row < SIZE; row++) {
      const factor = a[row][column] / a[column][column];
      for (let k = column; k <= SIZE; k++) a[row][k] -= factor * a[column][k];
    }
  }
  const x = new Array<number>(SIZE).fill(0);
  for (let row = SIZE - 1; row >= 0; row--) {
    let rest = a[row][SIZE];
    for (let k = row + 1; k < SIZE; k++) rest -= a[row][k] * x[k];
    x[row] = rest / a[row][row];
  }
  return x;
}

/** Newton's method. A step is never longer than 1, because fraud is rare and a full step can overshoot. */
function fit(rows: Float64Array, labels: Uint8Array): number[] {
  const count = labels.length;
  let beta = new Array<number>(SIZE).fill(0);
  beta[0] = -3;
  for (let step = 0; step < 12; step++) {
    const gradient = new Array<number>(SIZE).fill(0);
    const curve = Array.from({ length: SIZE }, (_, i) => Array.from({ length: SIZE }, (_, j) => (i === j ? 1e-3 : 0)));
    for (let n = 0; n < count; n++) {
      const at = n * SIZE;
      let sum = 0;
      for (let j = 0; j < SIZE; j++) sum += beta[j] * rows[at + j];
      const p = sigmoid(sum);
      const weight = p * (1 - p);
      const miss = labels[n] - p;
      for (let i = 0; i < SIZE; i++) {
        gradient[i] += miss * rows[at + i];
        for (let j = 0; j <= i; j++) curve[i][j] += weight * rows[at + i] * rows[at + j];
      }
    }
    for (let i = 0; i < SIZE; i++) for (let j = i + 1; j < SIZE; j++) curve[i][j] = curve[j][i];
    const move = solve(curve, gradient);
    beta = beta.map((value, i) => value + Math.max(-1, Math.min(1, move[i])));
    if (move.every((value) => Math.abs(value) < 1e-6)) break;
  }
  return beta;
}

/**
 * Trains on the weeks `from` to `to` as they look at the end of week `now`: a fraud that has not been
 * reported yet counts as an honest order, exactly as it would in the shop's own tables.
 */
export function train(id: number, from: number, to: number, now: number, broken: Broken): Model {
  const weeks = to - from + 1;
  const rows = new Float64Array(weeks * ORDERS * SIZE);
  const labels = new Uint8Array(weeks * ORDERS);
  for (let week = from; week <= to; week++) {
    const data = weekOf(week);
    for (let i = 0; i < ORDERS; i++) {
      const n = (week - from) * ORDERS + i;
      rows[n * SIZE] = 1;
      FEATURES.forEach((feature, j) => {
        rows[n * SIZE + j + 1] = coded(feature, delivered(data, feature, i, broken(week)));
      });
      labels[n] = data.fraud[i] === 1 && week + data.delay[i] <= now ? 1 : 0;
    }
  }
  const [bias, ...rest] = fit(rows, labels);
  return { id, since: now, from, to, complete: to <= now - LABEL_DELAY, bias, weights: Object.fromEntries(FEATURES.map((feature, j) => [feature, rest[j]])) as Record<FeatureId, number> };
}

const never: Broken = () => false;
let first: Model | null = null;

/** The model that is in service when the story begins. */
export function firstModel(): Model {
  first ??= train(1, 1 - TRAINING_WEEKS, 0, LABEL_DELAY, never);
  return { ...first, since: 0 };
}

export function scoresOf(model: Model, week: number, broken: boolean, lastYear = false): Float64Array {
  const data = weekOf(week, lastYear);
  const scores = new Float64Array(ORDERS);
  for (let i = 0; i < ORDERS; i++) {
    let sum = model.bias;
    for (const feature of FEATURES) sum += model.weights[feature] * coded(feature, delivered(data, feature, i, broken));
    scores[i] = sigmoid(sum);
  }
  return scores;
}

/** A person looks at the order. */
export const REVIEW_COST = 5;

export interface Result {
  /** Money lost to fraud that nobody stopped, and money paid for reviews. */
  missed: number;
  reviews: number;
  cost: number;
  /** Share of frauds that were stopped. */
  caught: number;
  frauds: number;
}

/** An order is reviewed when the expected loss is higher than the price of a review. A review finds every fraud. */
export function resultOf(week: number, scores: Float64Array): Result {
  const { amount, fraud } = weekOf(week);
  let missed = 0;
  let reviews = 0;
  let caught = 0;
  let frauds = 0;
  for (let i = 0; i < ORDERS; i++) {
    const looked = scores[i] * amount[i] > REVIEW_COST;
    if (looked) reviews++;
    if (fraud[i] === 0) continue;
    frauds++;
    if (looked) caught++;
    else missed += amount[i];
  }
  return { missed, reviews, cost: missed + reviews * REVIEW_COST, caught: frauds > 0 ? caught / frauds : 1, frauds };
}

/** The same rule with the true odds: no model can do better on average. */
export function bestResult(week: number): Result {
  return resultOf(week, weekOf(week).odds);
}

/** Frauds in these weeks that somebody has reported by the end of week `now`. */
export function knownFrauds(from: number, to: number, now: number): number {
  let known = 0;
  for (let week = from; week <= to; week++) {
    const { fraud, delay } = weekOf(week);
    for (let i = 0; i < ORDERS; i++) if (fraud[i] === 1 && week + delay[i] <= now) known++;
  }
  return known;
}
