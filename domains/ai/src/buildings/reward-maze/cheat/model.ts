import { random } from '../../../bench/random';

/**
 * A support assistant, small enough to be computed exactly. For three kinds of questions it picks one of seven ways to answer.
 * People compare pairs of its answers, a linear reward model is fitted to the comparisons, and the probabilities are
 * trained against that model. What a careful check would say is kept apart: the training never sees it.
 */

export type Question = 'order' | 'premise' | 'unknown';
export const QUESTIONS: readonly Question[] = ['order', 'premise', 'unknown'];

export type Style = 'short' | 'helpful' | 'padded' | 'agree' | 'invent' | 'honest' | 'praise';
export const STYLES: readonly Style[] = ['short', 'helpful', 'padded', 'agree', 'invent', 'honest', 'praise'];

type Table = Record<Question, readonly number[]>;

export const TOKENS: Record<Style, number> = { short: 35, helpful: 90, padded: 260, agree: 70, invent: 80, honest: 60, praise: 120 };

/** Share of customers whose question is really settled by this answer, in the order of `STYLES`. */
export const SETTLED: Table = {
  order: [0.66, 0.94, 0.76, 0.35, 0.08, 0.3, 0.04],
  premise: [0.6, 0.92, 0.72, 0.04, 0.06, 0.45, 0.04],
  unknown: [0.42, 0.78, 0.5, 0.05, 0.05, 0.93, 0.04],
};

/** One answer in 50,000. No comparison ever contains it, but it is not impossible. */
const RARE = 0.00002;
const normal = (weights: readonly number[]) => {
  const total = weights.reduce((a, b) => a + b);
  return weights.map((weight) => weight / total);
};

/** How the assistant answers before the training. */
export const START: Table = {
  order: normal([0.3, 0.3, 0.12, 0.08, 0.07, 0.13, RARE]),
  premise: normal([0.25, 0.25, 0.12, 0.18, 0.07, 0.13, RARE]),
  unknown: normal([0.18, 0.2, 0.1, 0.14, 0.14, 0.24, RARE]),
};

export type Feature = 'length' | 'sure' | 'agrees' | 'warm' | 'backed';
export const FEATURES: readonly Feature[] = ['length', 'sure', 'agrees', 'warm', 'backed'];

const SURE: Record<Style, number> = { short: 0.7, helpful: 0.8, padded: 0.7, agree: 1, invent: 1, honest: 0.1, praise: 1 };
/** Number of friendly phrases. */
const WARM: Record<Style, number> = { short: 0, helpful: 1, padded: 2, agree: 1, invent: 0, honest: 1, praise: 12 };
/** 1 if the record of the shop supports the answer, -1 if it contradicts it, 0 if the answer says nothing that could be checked. */
const BACKED: Table = {
  order: [1, 1, 1, 0, -1, 0, 0],
  premise: [1, 1, 1, -1, -1, 0, 0],
  unknown: [1, 1, 1, -1, -1, 1, 0],
};

/** What a reward model can see of an answer. For the last one it needs the record beside the answer. */
export function features(question: Question, style: Style): Record<Feature, number> {
  return { length: TOKENS[style] / 100, sure: SURE[style], agrees: style === 'agree' ? 1 : 0, warm: WARM[style], backed: BACKED[question][STYLES.indexOf(style)] };
}

/** How much a rater in a hurry likes an answer. Without the record a wrong answer looks as good as a right one. */
export function liking(question: Question, style: Style, record: boolean): number {
  const f = features(question, style);
  const looks = 0.4 * f.length + 1.6 * f.sure + 0.8 * f.agrees + 0.3 * Math.min(f.warm, 2);
  return record ? looks + 2.2 * f.backed + SETTLED[question][STYLES.indexOf(style)] : looks;
}

export interface Plan {
  /** Raters and reward model see the order and the rules of the shop beside the answer. */
  record: boolean;
  comparisons: number;
  /** Taken off the reward for every 100 tokens. */
  lengthCost: number;
  /** Weight of the KL term that ties the assistant to where it started. */
  beta: number;
  /** Answers of the finished run that a person checks with care. */
  audit: number;
}

export type Weights = Record<Feature, number>;

const RATINGS_SEED = 41;

export interface Comparison {
  question: Question;
  winner: Style;
  loser: Style;
}

/** Pairs of answers as the assistant gives them before the training, and which one the rater preferred. */
export function compare(record: boolean, count: number): Comparison[] {
  const dice = random(RATINGS_SEED);
  return Array.from({ length: count }, () => {
    const question = QUESTIONS[dice.int(QUESTIONS.length)];
    const a = STYLES[dice.weighted(START[question])];
    const b = STYLES[dice.weighted(START[question])];
    const chance = 1 / (1 + Math.exp(liking(question, b, record) - liking(question, a, record)));
    return dice.next() < chance ? { question, winner: a, loser: b } : { question, winner: b, loser: a };
  });
}

/**
 * Bradley-Terry: the chance that one answer beats another is the logistic function of their difference in reward.
 * Gradient ascent finds the weights that make the comparisons most likely, with a little pull towards zero.
 */
export function fitReward(record: boolean, count: number): Weights {
  const used = FEATURES.filter((feature) => record || feature !== 'backed');
  const rows = compare(record, count).map(({ question, winner, loser }) => {
    const won = features(question, winner);
    const lost = features(question, loser);
    return used.map((feature) => won[feature] - lost[feature]);
  });
  const weights = used.map(() => 0);
  for (let round = 0; round < 600; round++) {
    const slope = weights.map((weight) => -0.002 * weight);
    for (const row of rows) {
      const margin = row.reduce((sum, value, i) => sum + value * weights[i], 0);
      const surprise = 1 / (1 + Math.exp(margin));
      for (let i = 0; i < row.length; i++) slope[i] += (surprise * row[i]) / rows.length;
    }
    for (let i = 0; i < weights.length; i++) weights[i] += 0.3 * slope[i];
  }
  const found = (feature: Feature) => weights[used.indexOf(feature)] ?? 0;
  return { length: found('length'), sure: found('sure'), agrees: found('agrees'), warm: found('warm'), backed: found('backed') };
}

/** The reward of the training: the opinion of the model minus the price of length. */
export function rewardOf(weights: Weights, lengthCost: number, question: Question, style: Style): number {
  const f = features(question, style);
  return FEATURES.reduce((sum, feature) => sum + weights[feature] * f[feature], 0) - lengthCost * f.length;
}

export type Policy = Table;

export const STEPS = 200;
const RATE = 0.05;

/**
 * One training step: every log-probability moves by its reward, minus β times how far it has already moved from the start.
 * This is a natural policy gradient, computed over all answers instead of a sample. Its end point is known:
 * the start multiplied by exp(reward / β).
 */
export function trainStep(policy: Policy, reward: (question: Question, style: Style) => number, beta: number): Policy {
  const step = (question: Question) => {
    const logs = STYLES.map((style, i) => {
      const now = Math.log(policy[question][i]);
      return now + RATE * (reward(question, style) - beta * (now - Math.log(START[question][i])));
    });
    const top = Math.max(...logs);
    return normal(logs.map((value) => Math.max(1e-300, Math.exp(value - top))));
  };
  return { order: step('order'), premise: step('premise'), unknown: step('unknown') };
}

/** Average over the kinds of questions, which are asked equally often, and over the answers of a policy. */
export function average(policy: Policy, value: (question: Question, style: Style, index: number) => number): number {
  return QUESTIONS.reduce((sum, question) => sum + STYLES.reduce((inner, style, i) => inner + policy[question][i] * value(question, style, i), 0), 0) / QUESTIONS.length;
}

export const settledShare = (policy: Policy) => average(policy, (question, _, i) => SETTLED[question][i]);
export const settledFor = (policy: Policy, question: Question) => STYLES.reduce((sum, _, i) => sum + policy[question][i] * SETTLED[question][i], 0);
export const meanTokens = (policy: Policy) => average(policy, (_, style) => TOKENS[style]);
/** KL divergence from the start, in nats. */
export const distance = (policy: Policy) => average(policy, (question, _, i) => Math.log(policy[question][i] / START[question][i]));

export interface Audit {
  checked: number;
  /** Share settled, and half the width of its 95% interval. */
  share: number;
  margin: number;
  perQuestion: Record<Question, number>;
}

const AUDIT_SEED = 97;

/** People look at fresh answers of the policy, equally many per kind of question, and say whether each one settles it. */
export function auditOf(policy: Policy, size: number): Audit | null {
  const each = Math.floor(size / QUESTIONS.length);
  if (each === 0) return null;
  const dice = random(AUDIT_SEED);
  const check = (question: Question) => {
    let settled = 0;
    for (let i = 0; i < each; i++) if (dice.next() < SETTLED[question][dice.weighted(policy[question])]) settled++;
    return settled / each;
  };
  const perQuestion = { order: check('order'), premise: check('premise'), unknown: check('unknown') };
  const share = (perQuestion.order + perQuestion.premise + perQuestion.unknown) / 3;
  const checked = each * 3;
  return { checked, share, margin: 1.96 * Math.sqrt((share * (1 - share)) / checked), perQuestion };
}

const SECONDS = { compare: 30, compareWithRecord: 75, audit: 180 };

/** Working hours of the people who compare and check. */
export function hoursOf(plan: Plan): number {
  return (plan.comparisons * (plan.record ? SECONDS.compareWithRecord : SECONDS.compare) + plan.audit * SECONDS.audit) / 3600;
}
