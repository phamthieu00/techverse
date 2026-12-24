/**
 * The arithmetic of the Evaluation Range: retrieval metrics, the Wilson
 * interval, McNemar's exact test, the unpaired two-proportion test, Cohen's
 * kappa and sample sizes. These are the textbook formulas, written out so
 * that every number shown in this building can be checked by hand.
 *
 * This module has no imports so it can be reasoned about (and run) on its own.
 */

// --- Retrieval metrics --------------------------------------------------------------

/** Relevance grades by document id, given by a person. An id that is missing is not relevant (grade 0). */
export type Grades = Readonly<Record<string, number>>;

const gradeOf = (grades: Grades, id: string) => grades[id] ?? 0;

function relevantCount(grades: Grades): number {
  const count = Object.values(grades).filter((grade) => grade > 0).length;
  if (count === 0) throw new Error('recall and nDCG are undefined for a query without a relevant document');
  return count;
}

const hitsAtK = (ranked: readonly string[], grades: Grades, k: number) => ranked.slice(0, k).filter((id) => gradeOf(grades, id) > 0).length;

/** The share of the first k results that are relevant. Divides by k even when fewer than k came back. */
export function precisionAtK(ranked: readonly string[], grades: Grades, k: number): number {
  return hitsAtK(ranked, grades, k) / k;
}

/** The share of all relevant documents that made it into the first k results. */
export function recallAtK(ranked: readonly string[], grades: Grades, k: number): number {
  return hitsAtK(ranked, grades, k) / relevantCount(grades);
}

/** 1 / rank of the first relevant result; 0 when there is none. The mean over queries is MRR. */
export function reciprocalRank(ranked: readonly string[], grades: Grades): number {
  const index = ranked.findIndex((id) => gradeOf(grades, id) > 0);
  return index < 0 ? 0 : 1 / (index + 1);
}

/** The discount for a rank, counted from 1: 1 / log2(rank + 1). */
export const discount = (rank: number) => 1 / Math.log2(rank + 1);

/** Discounted cumulative gain with linear gains, as in Järvelin and Kekäläinen's nDCG and scikit-learn's `ndcg_score`. */
export function dcg(gains: readonly number[]): number {
  return gains.reduce((sum, gain, index) => sum + gain * discount(index + 1), 0);
}

/** DCG of the first k results divided by the DCG of the best possible first k. */
export function ndcgAtK(ranked: readonly string[], grades: Grades, k: number): number {
  relevantCount(grades);
  const gains = ranked.slice(0, k).map((id) => gradeOf(grades, id));
  const ideal = Object.values(grades).sort((a, b) => b - a).slice(0, k);
  return dcg(gains) / dcg(ideal);
}

export const mean = (values: readonly number[]) => (values.length === 0 ? 0 : values.reduce((sum, value) => sum + value, 0) / values.length);

// --- A pass rate and its uncertainty --------------------------------------------------

/** The two-sided 95% quantile of the standard normal distribution. */
export const Z95 = 1.959963984540054;
/** The one-sided 80% quantile, for a power of 80%. */
export const Z80 = 0.8416212335729143;

export interface Interval {
  rate: number;
  low: number;
  high: number;
}

/** The Wilson score interval for `passed` out of `n`. Unlike p ± z·SE, it stays inside 0…1 and behaves at small n. */
export function wilson(passed: number, n: number, z = Z95): Interval {
  if (n === 0) return { rate: 0, low: 0, high: 1 };
  const rate = passed / n;
  const zz = z * z;
  const centre = (rate + zz / (2 * n)) / (1 + zz / n);
  const half = (z / (1 + zz / n)) * Math.sqrt((rate * (1 - rate)) / n + zz / (4 * n * n));
  return { rate, low: Math.max(0, centre - half), high: Math.min(1, centre + half) };
}

// --- Comparing two versions -------------------------------------------------------------

/**
 * Two-sided exact binomial test against a fair coin: how often would `n`
 * flips be at least as lopsided as `k` heads? Works in logarithms, so large
 * `n` does not underflow.
 */
export function coinTest(k: number, n: number): number {
  if (n === 0) return 1;
  const smaller = Math.min(k, n - k);
  let logTerm = -n * Math.LN2;
  let tail = 0;
  for (let i = 0; i <= smaller; i += 1) {
    tail += Math.exp(logTerm);
    logTerm += Math.log((n - i) / (i + 1));
  }
  return Math.min(1, 2 * tail);
}

/**
 * McNemar's exact test for two versions run on the same examples. Only the
 * examples on which they disagree carry information: `fixed` went from fail
 * to pass, `broken` from pass to fail.
 */
export const mcnemar = (fixed: number, broken: number) => coinTest(broken, fixed + broken);

/** Complementary error function, Numerical Recipes `erfcc`: relative error below 1.2e-7. */
function erfc(x: number): number {
  const t = 1 / (1 + 0.5 * Math.abs(x));
  const tail =
    t *
    Math.exp(
      -x * x - 1.26551223 + t * (1.00002368 + t * (0.37409196 + t * (0.09678418 + t * (-0.18628806 + t * (0.27886807 + t * (-1.13520398 + t * (1.48851587 + t * (-0.82215223 + t * 0.17087277)))))))),
    );
  return x >= 0 ? tail : 2 - tail;
}

/** Two-sided p-value of a standard normal statistic. */
export const normalP = (z: number) => Math.min(1, erfc(Math.abs(z) / Math.SQRT2));

/** The pooled two-proportion z-test, for two versions that were run on *different* examples. */
export function unpairedTest(passedA: number, nA: number, passedB: number, nB: number): number {
  const pooled = (passedA + passedB) / (nA + nB);
  const se = Math.sqrt(pooled * (1 - pooled) * (1 / nA + 1 / nB));
  return se === 0 ? 1 : normalP((passedB / nB - passedA / nA) / se);
}

/** Examples per version needed to detect `pA` against `pB` on different examples (5% two-sided, 80% power). */
export function sampleSizeUnpaired(pA: number, pB: number): number {
  const variance = pA * (1 - pA) + pB * (1 - pB);
  return Math.ceil(((Z95 + Z80) ** 2 * variance) / (pB - pA) ** 2);
}

/**
 * Examples needed when both versions run on the same ones (Connor 1987):
 * `disagreement` is the share of examples on which they differ, `difference`
 * the change in pass rate.
 */
export function sampleSizePaired(disagreement: number, difference: number): number {
  const root = Z95 * Math.sqrt(disagreement) + Z80 * Math.sqrt(disagreement - difference ** 2);
  return Math.ceil(root ** 2 / difference ** 2);
}

// --- Agreement between two graders --------------------------------------------------------

/** Counts of pass/fail verdicts: the first word is the reference (a person), the second the grader under test. */
export interface Agreement {
  passPass: number;
  passFail: number;
  failPass: number;
  failFail: number;
}

export interface Kappa {
  /** Observed agreement. */
  observed: number;
  /** Agreement expected if both graded at random with their own pass rates. */
  expected: number;
  kappa: number;
}

/** Cohen's kappa: (observed − expected) / (1 − expected). */
export function cohenKappa({ passPass, passFail, failPass, failFail }: Agreement): Kappa {
  const n = passPass + passFail + failPass + failFail;
  const observed = (passPass + failFail) / n;
  const reference = (passPass + passFail) / n;
  const grader = (passPass + failPass) / n;
  const expected = reference * grader + (1 - reference) * (1 - grader);
  // Both graders used a single label throughout: chance alone explains everything, so kappa says nothing. Report 0.
  return { observed, expected, kappa: expected === 1 ? 0 : (observed - expected) / (1 - expected) };
}

export function agreementOf(reference: readonly boolean[], grader: readonly boolean[]): Agreement {
  const count = (a: boolean, b: boolean) => reference.filter((verdict, index) => verdict === a && grader[index] === b).length;
  return { passPass: count(true, true), passFail: count(true, false), failPass: count(false, true), failFail: count(false, false) };
}
