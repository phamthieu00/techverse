/**
 * The formulas that the lessons, the traces and the benches of this building share.
 * Every price in this building is invented and round, so that sums can be checked in the head.
 */

/** Dollars per million tokens. */
export interface Price {
  input: number;
  /** Input read from the provider's prompt cache. */
  cached: number;
  /** Visible output and thinking tokens alike. */
  output: number;
}

export const LARGE: Price = { input: 4, cached: 0.4, output: 20 };
export const SMALL: Price = { input: 0.4, cached: 0.04, output: 2 };

export interface Usage {
  input: number;
  /** Part of `input` that came from the prompt cache. */
  cached?: number;
  output: number;
}

export function costOf(price: Price, { input, cached = 0, output }: Usage): number {
  return ((input - cached) * price.input + cached * price.cached + output * price.output) / 1e6;
}

/** Nearest rank: the smallest value that at least `share` of all values do not exceed. */
export function percentile(values: readonly number[], share: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(share * sorted.length) - 1))];
}

/** A token bucket: it fills steadily, and a request takes out as many tokens as it needs. */
export interface Bucket {
  capacity: number;
  perSecond: number;
  level: number;
  /** When `level` was true, in seconds. */
  at: number;
}

export function bucket(perMinute: number, burst = perMinute): Bucket {
  return { capacity: burst, perSecond: perMinute / 60, level: burst, at: 0 };
}

/** Takes tokens if there are enough. If not, nothing is taken, and `wait` says when there would be enough. */
export function take(from: Bucket, tokens: number, now: number): { bucket: Bucket; ok: boolean; wait: number } {
  const level = Math.min(from.capacity, from.level + Math.max(0, now - from.at) * from.perSecond);
  const ok = tokens <= level;
  return { bucket: { ...from, at: now, level: ok ? level - tokens : level }, ok, wait: ok ? 0 : (tokens - level) / from.perSecond };
}

export const BACKOFF_BASE = 0.5;
export const BACKOFF_CAP = 8;

/** The longest wait before retry `n` (from 0), in seconds. */
export function backoffCeiling(n: number): number {
  return Math.min(BACKOFF_CAP, BACKOFF_BASE * 2 ** n);
}

/** Exponential backoff with full jitter: anywhere between zero and the ceiling. `draw` is 0..1. */
export function backoff(n: number, draw: number): number {
  return draw * backoffCeiling(n);
}

/** What each bin adds to the population stability index. Shares, not counts. */
export function psiParts(expected: readonly number[], actual: readonly number[]): number[] {
  // An empty bin would divide by zero, so it counts as a hundredth of a percent.
  const floor = (share: number) => Math.max(1e-4, share);
  return expected.map((e, i) => (floor(actual[i]) - floor(e)) * Math.log(floor(actual[i]) / floor(e)));
}

export function psi(expected: readonly number[], actual: readonly number[]): number {
  return psiParts(expected, actual).reduce((sum, part) => sum + part, 0);
}

export interface Cascade {
  /** Share of questions the small model gets right, and the large one on those that reach it. */
  smallRight: number;
  largeRightOnHard: number;
  /** Share of wrong small answers the check catches, and of right ones it doubts for nothing. */
  caught: number;
  doubted: number;
  smallCost: number;
  checkCost: number;
  largeCost: number;
}

/** The small model answers first; what fails the check goes to the large one. */
export function cascade(c: Cascade): { escalated: number; right: number; cost: number } {
  const escalated = (1 - c.smallRight) * c.caught + c.smallRight * c.doubted;
  return {
    escalated,
    right: c.smallRight * (1 - c.doubted) + escalated * c.largeRightOnHard,
    cost: c.smallCost + c.checkCost + escalated * c.largeCost,
  };
}

/** Cosine of the angle between two embeddings: 1 for the same direction, 0 for nothing in common. */
export function cosine(a: readonly number[], b: readonly number[]): number {
  const dot = a.reduce((sum, value, i) => sum + value * b[i], 0);
  return dot / (Math.hypot(...a) * Math.hypot(...b));
}
