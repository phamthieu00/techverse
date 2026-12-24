import { seededRandom, softmax } from '../llm-core/model';
import { ALPHA, sampleTraffic, seedOf, succeeds, type Example } from './model';
import { coinTest, wilson, type Interval } from './stats';

/**
 * A pairwise judge and the release gate built on it. The judge reads a
 * question and two answers and replies with one token, "A" or "B". Its two
 * logits hold what it knows (a correct answer beats a wrong one) and what it
 * should not care about (which answer it read first). The logits are invented;
 * the softmax is the real one from the LLM Core.
 */

/** Added to an answer's logit when the answer is correct. */
export const QUALITY_LOGIT = 4;
/** Added to the logit of whichever answer comes first. */
export const FIRST_LOGIT = 1;
/** What is left of that preference when the prompt asks the judge to ignore the order. */
export const IMPARTIAL_FACTOR = 0.6;

/** The true pass rate of every release of the assistant. Only the weekly review by people can estimate it. */
export const RELEASES = { v24: 0.88, v25: 0.89, v26: 0.87, v27: 0.87, v28: 0.85, v29: 0.84, v30: 0.84, v31: 0.76, v32: 0.92 } as const;
export type Release = keyof typeof RELEASES;
const RELEASE_IDS = Object.keys(RELEASES) as Release[];

export interface GateSetup {
  /** Both orders: judge every pair twice and call it a tie when the two verdicts disagree. */
  order: 'candidate-first' | 'both-orders';
  pairs: number;
  /** Judge calls per pair and order; the majority decides. */
  votes: number;
  impartial: boolean;
  /** The win rate a release must reach, on top of being significantly above 50%. */
  minWinRate: number;
}

export const PRODUCTION: GateSetup = { order: 'candidate-first', pairs: 400, votes: 1, impartial: false, minWinRate: 0.5 };

const SUITE_SEED = 30;
/** The suite: a random, held-out sample of production questions. A larger suite starts with the smaller one. */
export const suite = (pairs: number): Example[] => sampleTraffic(pairs, SUITE_SEED);

export const releaseSucceeds = (release: Release, example: Example) => succeeds(example, RELEASES[release], 20 + RELEASE_IDS.indexOf(release));

/** The probability that the judge answers "A". */
export function chanceOfA(aCorrect: boolean, bCorrect: boolean, impartial: boolean): number {
  const first = FIRST_LOGIT * (impartial ? IMPARTIAL_FACTOR : 1);
  return softmax([(aCorrect ? QUALITY_LOGIT : 0) + first, bCorrect ? QUALITY_LOGIT : 0], 1)[0] ?? 0;
}

/** Whether the judge prefers the candidate in one order, by majority of `votes` calls. */
function prefersCandidate(setup: GateSetup, candidateFirst: boolean, candidate: boolean, baseline: boolean, seed: number): boolean {
  const p = candidateFirst ? chanceOfA(candidate, baseline, setup.impartial) : chanceOfA(baseline, candidate, setup.impartial);
  const random = seededRandom(seedOf(seed, candidateFirst ? 41 : 42));
  let saysA = 0;
  for (let vote = 0; vote < setup.votes; vote += 1) if (random() < p) saysA += 1;
  const a = saysA * 2 > setup.votes;
  return candidateFirst ? a : !a;
}

export type Verdict = 'win' | 'loss' | 'tie';
/** What people say about a pair, and what the judge should say. */
export type Reference = 'candidate' | 'baseline' | 'same';

export interface Pair {
  reference: Reference;
  verdict: Verdict;
}

export interface GateResult {
  candidate: Release;
  baseline: Release;
  setup: GateSetup;
  pairs: Pair[];
  wins: number;
  losses: number;
  ties: number;
  /** Wins among the pairs that were decided. */
  winRate: Interval;
  /** Two-sided sign test against 50%. */
  p: number;
  pass: boolean;
}

export function runPairwise(setup: GateSetup, candidate: Release, baseline: Release): GateResult {
  const pairs = suite(setup.pairs).map((example): Pair => {
    const right = releaseSucceeds(candidate, example);
    const before = releaseSucceeds(baseline, example);
    const seed = seedOf(example.seed, 40, RELEASE_IDS.indexOf(candidate), RELEASE_IDS.indexOf(baseline));
    const first = prefersCandidate(setup, true, right, before, seed);
    const second = setup.order === 'both-orders' ? prefersCandidate(setup, false, right, before, seed) : first;
    return { reference: right === before ? 'same' : right ? 'candidate' : 'baseline', verdict: first !== second ? 'tie' : first ? 'win' : 'loss' };
  });
  const count = (verdict: Verdict) => pairs.filter((pair) => pair.verdict === verdict).length;
  const wins = count('win');
  const losses = count('loss');
  const winRate = wilson(wins, wins + losses);
  const p = coinTest(wins, wins + losses);
  return { candidate, baseline, setup, pairs, wins, losses, ties: count('tie'), winRate, p, pass: winRate.rate > 0.5 && p < ALPHA && winRate.rate >= setup.minWinRate };
}

// --- Production, seen by people and by the thumbs ----------------------------------------------

/** Conversations that people review every week, picked at random. */
export const REVIEWED = 300;
const WEEK = 6000;
/** Unhappy users are much more likely to leave a rating. */
const RATES = { right: 0.008, wrong: 0.06 };

export interface WeekReport {
  release: Release;
  review: Interval;
  passed: number;
  ratings: number;
  thumbsUp: number;
}

export function productionWeek(release: Release): WeekReport {
  const conversations = sampleTraffic(WEEK, 900 + RELEASE_IDS.indexOf(release)).map((example) => ({ correct: releaseSucceeds(release, example), u: seededRandom(seedOf(example.seed, 50))() }));
  const passed = conversations.slice(0, REVIEWED).filter(({ correct }) => correct).length;
  const rated = conversations.filter(({ correct, u }) => u < (correct ? RATES.right : RATES.wrong));
  return { release, review: wilson(passed, REVIEWED), passed, ratings: rated.length, thumbsUp: rated.filter(({ correct }) => correct).length };
}
