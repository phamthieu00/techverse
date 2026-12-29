/** Scores for models that answer with a number between 0 and 1. A higher score means "more likely 1". */

export interface Confusion {
  tp: number;
  fp: number;
  fn: number;
  tn: number;
}

/** Everything at or above the threshold counts as a yes. */
export function confusionAt(scores: ArrayLike<number>, y: ArrayLike<number>, threshold: number): Confusion {
  const count = { tp: 0, fp: 0, fn: 0, tn: 0 };
  for (let i = 0; i < y.length; i++) {
    if (scores[i] >= threshold) count[y[i] ? 'tp' : 'fp']++;
    else count[y[i] ? 'fn' : 'tn']++;
  }
  return count;
}

const ratio = (part: number, whole: number) => (whole === 0 ? 0 : part / whole);
export const accuracy = ({ tp, fp, fn, tn }: Confusion) => ratio(tp + tn, tp + fp + fn + tn);
export const precision = ({ tp, fp }: Confusion) => ratio(tp, tp + fp);
export const recall = ({ tp, fn }: Confusion) => ratio(tp, tp + fn);

function ranking(scores: ArrayLike<number>): Int32Array {
  return Int32Array.from({ length: scores.length }, (_, i) => i).sort((a, b) => scores[a] - scores[b]);
}

/** Rank of every value from 1 up; equal values share the mean of their ranks. */
function midranks(values: ArrayLike<number>): Float64Array {
  const order = ranking(values);
  const ranks = new Float64Array(values.length);
  for (let start = 0; start < order.length; ) {
    let end = start;
    while (end < order.length && values[order[end]] === values[order[start]]) end++;
    for (let i = start; i < end; i++) ranks[order[i]] = (start + 1 + end) / 2;
    start = end;
  }
  return ranks;
}

export interface Auc {
  value: number;
  /** Standard error after DeLong, DeLong and Clarke-Pearson (1988). */
  error: number;
}

/** Chance that a random 1 scores higher than a random 0, with half a point for a tie: the area under the ROC curve. */
export function rocAuc(scores: ArrayLike<number>, y: ArrayLike<number>): Auc {
  const ones: number[] = [];
  const zeros: number[] = [];
  for (let i = 0; i < y.length; i++) (y[i] ? ones : zeros).push(i);
  if (ones.length === 0 || zeros.length === 0) return { value: 0.5, error: 0 };
  const all = midranks(scores);
  const above = (group: number[], others: number): number[] => {
    const inside = midranks(group.map((i) => scores[i]));
    return group.map((row, i) => (all[row] - inside[i]) / others);
  };
  // For each 1 the share of zeros below it, and for each 0 the share of ones below it.
  const placed = [above(ones, zeros.length), above(zeros, ones.length)];
  const mean = (values: number[]) => values.reduce((a, b) => a + b, 0) / values.length;
  const spread = (values: number[]) => {
    const middle = mean(values);
    return values.length < 2 ? 0 : values.reduce((sum, value) => sum + (value - middle) ** 2, 0) / (values.length - 1);
  };
  return { value: mean(placed[0]), error: Math.sqrt(spread(placed[0]) / ones.length + spread(placed[1]) / zeros.length) };
}

export interface CurvePoint {
  threshold: number;
  tp: number;
  fp: number;
}

/** How many of the rows at or above each distinct score are right, from the highest score down. */
export function thresholdCurve(scores: ArrayLike<number>, y: ArrayLike<number>): CurvePoint[] {
  const order = ranking(scores);
  const points: CurvePoint[] = [];
  let tp = 0;
  let fp = 0;
  for (let i = order.length - 1; i >= 0; i--) {
    if (y[order[i]]) tp++;
    else fp++;
    if (i === 0 || scores[order[i - 1]] !== scores[order[i]]) points.push({ threshold: scores[order[i]], tp, fp });
  }
  return points;
}

/** Area under the precision-recall curve as average precision: the mean precision, weighted by each gain in recall. */
export function averagePrecision(scores: ArrayLike<number>, y: ArrayLike<number>): number {
  const points = thresholdCurve(scores, y);
  const ones = points.at(-1)?.tp ?? 0;
  if (ones === 0) return 0;
  let before = 0;
  let sum = 0;
  for (const { tp, fp } of points) {
    sum += ((tp - before) / ones) * (tp / (tp + fp));
    before = tp;
  }
  return sum;
}

/** Pearson correlation. */
export function correlation(a: ArrayLike<number>, b: ArrayLike<number>): number {
  const n = a.length;
  let meanA = 0;
  let meanB = 0;
  for (let i = 0; i < n; i++) {
    meanA += a[i] / n;
    meanB += b[i] / n;
  }
  let ab = 0;
  let aa = 0;
  let bb = 0;
  for (let i = 0; i < n; i++) {
    ab += (a[i] - meanA) * (b[i] - meanB);
    aa += (a[i] - meanA) ** 2;
    bb += (b[i] - meanB) ** 2;
  }
  return aa === 0 || bb === 0 ? 0 : ab / Math.sqrt(aa * bb);
}
