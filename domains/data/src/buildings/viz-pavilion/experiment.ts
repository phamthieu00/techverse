/**
 * The arithmetic behind an A/B test on a conversion rate: intervals, the
 * z-test, sample sizes, the check of the split, and what repeated looks do to
 * the error rate. Textbook formulas, written out; the only "randomness" is a
 * seeded generator, so every number on screen is reproducible.
 */

/** The two-sided 95% quantile of the standard normal distribution. */
export const Z95 = 1.959963984540054;
/** The one-sided 80% quantile, for a power of 80%. */
export const Z80 = 0.8416212335729143;

export interface Arm {
  visitors: number;
  orders: number;
}

export const rateOf = (arm: Arm) => arm.orders / arm.visitors;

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

/** P(Z > z) for a standard normal Z. */
export const upperTail = (z: number) => erfc(z / Math.SQRT2) / 2;
/** Two-sided p-value of a standard normal statistic. */
export const twoSided = (z: number) => Math.min(1, 2 * upperTail(Math.abs(z)));

export interface Comparison {
  diff: number;
  low: number;
  high: number;
  p: number;
}

/** B minus A with its 95% interval (unpooled), and the p-value of the pooled two-proportion z-test. */
export function compare(a: Arm, b: Arm): Comparison {
  const [pA, pB] = [rateOf(a), rateOf(b)];
  const diff = pB - pA;
  const se = Math.sqrt((pA * (1 - pA)) / a.visitors + (pB * (1 - pB)) / b.visitors);
  const pooled = (a.orders + b.orders) / (a.visitors + b.visitors);
  const pooledSe = Math.sqrt(pooled * (1 - pooled) * (1 / a.visitors + 1 / b.visitors));
  return { diff, low: diff - Z95 * se, high: diff + Z95 * se, p: twoSided(diff / pooledSe) };
}

/** One rate with its 95% interval, normal approximation. Fine for the thousands of visitors used here. */
export function interval(arm: Arm): { low: number; high: number } {
  const p = rateOf(arm);
  const half = Z95 * Math.sqrt((p * (1 - p)) / arm.visitors);
  return { low: p - half, high: p + half };
}

/** Visitors per arm to detect `effect` on top of `base` with 80% power, 5% two-sided. */
export function sampleSize(base: number, effect: number): number {
  const other = base + effect;
  return Math.ceil(((Z95 + Z80) ** 2 * (base * (1 - base) + other * (1 - other))) / effect ** 2);
}

/** Chi-square test (one degree of freedom) of the visitor counts against a planned share for A. */
export function splitP(a: number, b: number, shareA = 0.5): number {
  const total = a + b;
  return twoSided((a - total * shareA) / Math.sqrt(total * shareA * (1 - shareA)));
}

/**
 * The chance that a test which is looked at `looks` times, at equal
 * distances, has crossed `critical` in either direction by each look.
 * `drift` is the expected z-value at the last look: 0 if A and B are equal.
 * Numerical integration over the sum of the data, as in Armitage, McPherson
 * and Rowe (1969).
 */
export function crossedBy(looks: number, critical: number, drift = 0): number[] {
  const POINTS = 160;
  const step = drift / Math.sqrt(looks);
  const density = (x: number) => Math.exp((-x * x) / 2) / Math.sqrt(2 * Math.PI);
  let points: number[] = [0];
  let weights: number[] = [1];
  let crossed = 0;
  const result: number[] = [];
  for (let look = 1; look <= looks; look += 1) {
    const limit = critical * Math.sqrt(look);
    crossed += points.reduce((sum, point, index) => sum + weights[index] * (upperTail(limit - point - step) + upperTail(limit + point + step)), 0);
    result.push(crossed);
    const width = (2 * limit) / POINTS;
    const next = Array.from({ length: POINTS }, (_, index) => -limit + (index + 0.5) * width);
    const from = points;
    const mass = weights;
    weights = next.map((x) => width * from.reduce((sum, point, index) => sum + mass[index] * density(x - point - step), 0));
    points = next;
  }
  return result;
}

/** The constant threshold that keeps the total false alarm rate at 5% over all looks (Pocock 1977). */
export function constantBoundary(looks: number): number {
  let low = Z95;
  let high = 4;
  for (let i = 0; i < 24; i += 1) {
    const middle = (low + high) / 2;
    if ((crossedBy(looks, middle).at(-1) ?? 0) > 0.05) low = middle;
    else high = middle;
  }
  return high;
}

/** mulberry32: a small seeded generator of numbers from 0 to 1. */
function random(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Running totals per day for two arms, visitor by visitor. */
export function simulateDays(options: { days: number; perArm: number; rateA: number; rateB: number; seed: number }): { a: Arm; b: Arm }[] {
  const next = random(options.seed);
  const a = { visitors: 0, orders: 0 };
  const b = { visitors: 0, orders: 0 };
  return Array.from({ length: options.days }, () => {
    for (let i = 0; i < options.perArm; i += 1) {
      a.orders += next() < options.rateA ? 1 : 0;
      b.orders += next() < options.rateB ? 1 : 0;
    }
    a.visitors += options.perArm;
    b.visitors += options.perArm;
    return { a: { ...a }, b: { ...b } };
  });
}

export const percent = (value: number, digits = 2) => `${(value * 100).toFixed(digits)}%`;
export const points = (value: number, digits = 2) => `${value < 0 ? '-' : '+'}${Math.abs(value * 100).toFixed(digits)}`;
export const pText = (p: number) => (p < 0.001 ? '<0.001' : p.toFixed(3));
export const count = (value: number) => String(Math.round(value)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');

/** An interval on a text axis: `|` marks `zero`, `●` the estimate. */
export function errorBar(low: number, middle: number, high: number, from: number, to: number, zero?: number): string {
  const WIDTH = 41;
  const at = (value: number) => Math.min(WIDTH - 1, Math.max(0, Math.round(((value - from) / (to - from)) * (WIDTH - 1))));
  return Array.from({ length: WIDTH }, (_, index) => {
    if (index === at(middle)) return '●';
    if (index === at(low)) return '├';
    if (index === at(high)) return '┤';
    if (zero !== undefined && index === at(zero)) return '|';
    return index > at(low) && index < at(high) ? '─' : ' ';
  }).join('');
}
