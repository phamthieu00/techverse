import { random } from '../../../bench/random';

/**
 * Learning from a group of answers to one prompt, the idea behind GRPO, on a policy small enough to print:
 * four ways to answer, each with one logit. Left out are the clipping of large steps and the KL term.
 */

export const WAYS = [
  { id: 'steps', answer: '408', right: true },
  { id: 'direct', answer: '408', right: true },
  { id: 'carry', answer: '398', right: false },
  { id: 'guess', answer: '418', right: false },
] as const;

export const GROUP = 8;
export const RATE = 2;
export const START = [0.2, 0.1, 0.3, 0.4];

export function softmax(logits: readonly number[]): number[] {
  const top = Math.max(...logits);
  const weights = logits.map((logit) => Math.exp(logit - top));
  const sum = weights.reduce((a, b) => a + b, 0);
  return weights.map((weight) => weight / sum);
}

/** How far each reward lies above or below its group, in standard deviations. Equal rewards teach nothing. */
export function advantages(rewards: readonly number[]): number[] {
  const mean = rewards.reduce((a, b) => a + b, 0) / rewards.length;
  const spread = Math.sqrt(rewards.reduce((sum, reward) => sum + (reward - mean) ** 2, 0) / rewards.length);
  return rewards.map((reward) => (spread === 0 ? 0 : (reward - mean) / spread));
}

/** One step uphill on the average of `advantage × log-probability`. */
export function nudge(logits: readonly number[], picks: readonly number[], gains: readonly number[], rate = RATE): number[] {
  const now = softmax(logits);
  return logits.map((logit, way) => logit + (rate / picks.length) * picks.reduce((sum, pick, i) => sum + gains[i] * ((pick === way ? 1 : 0) - now[way]), 0));
}

export interface Round {
  before: number[];
  picks: number[];
  rewards: number[];
  gains: number[];
  after: number[];
}

/** Rounds of sampling a group, scoring it with a rule and taking one step. */
export function rounds(count: number, seed: number): Round[] {
  const dice = random(seed);
  const list: Round[] = [];
  let logits = START.map(Math.log);
  for (let i = 0; i < count; i++) {
    const before = softmax(logits);
    const picks = Array.from({ length: GROUP }, () => dice.weighted(before));
    const rewards = picks.map((pick) => (WAYS[pick].right ? 1 : 0));
    const gains = advantages(rewards);
    logits = nudge(logits, picks, gains);
    list.push({ before, picks, rewards, gains, after: softmax(logits) });
  }
  return list;
}

export const rightShare = (policy: readonly number[]) => policy.reduce((sum, share, way) => sum + (WAYS[way].right ? share : 0), 0);
