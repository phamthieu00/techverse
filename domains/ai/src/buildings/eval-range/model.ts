/**
 * The Evaluation Range's toy world: production traffic for the Nimbus support
 * assistant, five versions of that assistant, and four ways of grading an
 * answer. No real model is called. Whether an answer is right, how long it is
 * and what a grader says about it are seeded random draws from the
 * probabilities below, which are invented for teaching.
 *
 * Because the probabilities are written down, the true pass rate of every
 * version is known exactly. Real teams never have that number; here it is the
 * answer key that shows whether an evaluation reached the right conclusion.
 *
 * No Date, no Math.random: the same example always gets the same answer.
 */
import { L, type LocalizedText } from '@techverse/i18n';
import { seededRandom } from '../llm-core/model';
import { mcnemar, wilson, type Interval } from './stats';

// --- Traffic --------------------------------------------------------------------------

export const SLICES = ['how-to', 'errors', 'billing', 'vietnamese'] as const;
export type Slice = (typeof SLICES)[number];

/** The share of production questions in each slice. */
export const SHARE: Record<Slice, number> = { 'how-to': 0.55, errors: 0.28, billing: 0.14, vietnamese: 0.03 };

export interface Example {
  id: string;
  slice: Slice;
  /** Picked by hand because it demos well: only a quarter of the usual failures. */
  easy: boolean;
  /** Was in front of the author while the prompt was being written. */
  tuned: boolean;
  seed: number;
}

/** Spreads a few small integers over the 32-bit seed space. */
export function seedOf(...parts: number[]): number {
  return parts.reduce((hash, part) => Math.imul(hash ^ part, 0x9e3779b1) ^ (hash >>> 15), 0x2545f491) >>> 0;
}

function sliceFor(u: number, share: Record<Slice, number>): Slice {
  let sum = 0;
  for (const slice of SLICES) {
    sum += share[slice];
    if (u < sum) return slice;
  }
  return 'how-to';
}

/** `n` questions drawn at random from production logs. A larger sample starts with the smaller one. */
export function sampleTraffic(n: number, seed: number, options: { share?: Record<Slice, number>; easy?: boolean; tuned?: boolean } = {}): Example[] {
  return Array.from({ length: n }, (_, index) => {
    const exampleSeed = seedOf(seed, index);
    const slice = sliceFor(seededRandom(exampleSeed)(), options.share ?? SHARE);
    return { id: `q${seed}-${index + 1}`, slice, easy: options.easy ?? false, tuned: options.tuned ?? false, seed: exampleSeed };
  });
}

/** Extra questions for every slice that has fewer than `minimum` in `examples`. */
export function topUp(examples: Example[], minimum: number, seed: number): Example[] {
  return SLICES.flatMap((slice, sliceIndex) => {
    const missing = Math.max(0, minimum - examples.filter((example) => example.slice === slice).length);
    return Array.from({ length: missing }, (_, index) => ({ id: `${slice}-${index + 1}`, slice, easy: false, tuned: examples[0]?.tuned ?? false, seed: seedOf(seed, 7000 + sliceIndex, index) }));
  });
}

// --- Versions of the assistant ------------------------------------------------------------

export type VersionId = 'v12' | 'rerank' | 'verbose' | 'few-shot' | 'compact';

export interface Version {
  id: VersionId;
  /** What changed, as a short phrase. */
  change: LocalizedText;
  /** The true probability of a correct answer, per slice. */
  quality: Record<Slice, number>;
  /** The probability on examples the author tuned the prompt on, when it differs. */
  onTuned?: number;
  /** Share of answers that are long. */
  long: number;
}

const V12: Record<Slice, number> = { 'how-to': 0.88, errors: 0.8, billing: 0.8, vietnamese: 0.8 };

export const VERSIONS: Record<VersionId, Version> = {
  v12: { id: 'v12', change: L('in production', 'đang chạy trên production'), quality: V12, long: 0.2 },
  rerank: { id: 'rerank', change: L('rerank retrieved passages', 'xếp hạng lại đoạn văn truy xuất được'), quality: { 'how-to': 0.95, errors: 0.9, billing: 0.87, vietnamese: 0.87 }, long: 0.2 },
  verbose: { id: 'verbose', change: L('ask for detailed answers', 'yêu cầu trả lời chi tiết'), quality: V12, long: 1 },
  'few-shot': { id: 'few-shot', change: L('add six solved examples', 'thêm sáu ví dụ đã giải'), quality: V12, onTuned: 0.98, long: 0.2 },
  compact: { id: 'compact', change: L('shorten the system prompt', 'rút gọn system prompt'), quality: { 'how-to': 0.95, errors: 0.91, billing: 0.8, vietnamese: 0.5 }, long: 0.2 },
};

export type CandidateId = Exclude<VersionId, 'v12'>;
export const CANDIDATES: CandidateId[] = ['rerank', 'verbose', 'few-shot', 'compact'];
const ORDER: VersionId[] = ['v12', ...CANDIDATES];

/** The true pass rate in production: per-slice quality weighted by traffic. */
export const trueRate = (version: VersionId, slice?: Slice) => (slice ? VERSIONS[version].quality[slice] : SLICES.reduce((sum, name) => sum + SHARE[name] * VERSIONS[version].quality[name], 0));

/**
 * On this share of the examples, both versions succeed or fail for the same
 * reason (the question is easy, or the documentation has a gap), so their
 * results move together. On the rest they draw independently.
 */
export const COUPLED = 0.75;

/** Does a version that is right with probability `chance` get this example right? `stream` tells versions apart. */
export function succeeds(example: Example, chance: number, stream: number): boolean {
  const shared = seededRandom(seedOf(example.seed, 1));
  const difficulty = shared();
  const coupled = shared() < COUPLED;
  return (coupled ? difficulty : seededRandom(seedOf(example.seed, 2, stream))()) < chance;
}

export interface Answer {
  correct: boolean;
  long: boolean;
}

export function answer(version: VersionId, example: Example): Answer {
  const { quality, onTuned, long } = VERSIONS[version];
  const stream = ORDER.indexOf(version);
  const base = example.tuned && onTuned !== undefined ? onTuned : quality[example.slice];
  const chance = example.easy ? 1 - (1 - base) / 4 : base;
  return { correct: succeeds(example, chance, stream), long: seededRandom(seedOf(example.seed, 4, stream))() < long };
}

// --- Graders -----------------------------------------------------------------------------------

export type GraderId = 'exact' | 'judge-vague' | 'judge-rubric' | 'people';

export interface Grader {
  id: GraderId;
  /** Probability that a correct answer is graded "fail". */
  falseFail: number;
  /** Probability that a wrong answer is graded "pass", by length. */
  falsePass: { short: number; long: number };
  /** US dollars to grade one answer. */
  cost: number;
}

export const GRADERS: Record<GraderId, Grader> = {
  // A correct free-text answer rarely has the same words as the reference answer.
  exact: { id: 'exact', falseFail: 0.65, falsePass: { short: 0, long: 0 }, cost: 0 },
  // "Is this a good answer?": lenient, and impressed by length.
  'judge-vague': { id: 'judge-vague', falseFail: 0.04, falsePass: { short: 0.35, long: 0.8 }, cost: 0.012 },
  // A rubric with the reference answer and one yes/no question per criterion.
  'judge-rubric': { id: 'judge-rubric', falseFail: 0.03, falsePass: { short: 0.1, long: 0.1 }, cost: 0.012 },
  // Three minutes per answer at $30 an hour.
  people: { id: 'people', falseFail: 0.02, falsePass: { short: 0.03, long: 0.03 }, cost: 1.5 },
};
const GRADER_ORDER: GraderId[] = ['exact', 'judge-vague', 'judge-rubric', 'people'];

/** Generating one answer costs this much, whoever grades it. */
export const ANSWER_COST = 0.008;

/** One grader's verdict on one answer. `rater` tells two people apart. */
export function grade(graderId: GraderId, version: VersionId, example: Example, rater = 0): boolean {
  const { correct, long } = answer(version, example);
  const grader = GRADERS[graderId];
  const u = seededRandom(seedOf(example.seed, 3, ORDER.indexOf(version), GRADER_ORDER.indexOf(graderId), rater))();
  return correct ? u >= grader.falseFail : u < grader.falsePass[long ? 'long' : 'short'];
}

// --- Comparing two versions on the same examples ---------------------------------------------------

export interface Comparison {
  n: number;
  base: Interval;
  candidate: Interval;
  passed: { base: number; candidate: number };
  /** Examples that failed before and pass now. */
  fixed: number;
  /** Examples that passed before and fail now. */
  broken: number;
  /** McNemar's exact two-sided p-value. */
  p: number;
}

export function compare(base: readonly boolean[], candidate: readonly boolean[]): Comparison {
  const n = base.length;
  const passed = { base: base.filter(Boolean).length, candidate: candidate.filter(Boolean).length };
  const fixed = base.filter((verdict, index) => !verdict && candidate[index]).length;
  const broken = base.filter((verdict, index) => verdict && !candidate[index]).length;
  return { n, base: wilson(passed.base, n), candidate: wilson(passed.candidate, n), passed, fixed, broken, p: mcnemar(fixed, broken) };
}

export const ALPHA = 0.05;
export const improved = (comparison: Comparison) => comparison.fixed > comparison.broken && comparison.p < ALPHA;
export const regressed = (comparison: Comparison) => comparison.broken > comparison.fixed && comparison.p < ALPHA;

/** Runs and grades two versions on the same examples. */
export function compareVersions(base: VersionId, candidate: VersionId, examples: Example[], verdict: (version: VersionId, example: Example) => boolean): Comparison {
  return compare(examples.map((example) => verdict(base, example)), examples.map((example) => verdict(candidate, example)));
}

/** The answer key: is the answer really correct? */
export const truth = (version: VersionId, example: Example) => answer(version, example).correct;
