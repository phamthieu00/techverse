import { ANSWER_COST, CANDIDATES, compareVersions, grade, GRADERS, improved, regressed, sampleTraffic, SLICES, topUp, trueRate, type CandidateId, type Comparison, type Example, type GraderId, type Slice, type VersionId } from './model';
import { wilson, type Interval } from './stats';

/**
 * A release gate: it runs the version in production and a candidate on the
 * same examples, grades both and decides whether the candidate ships. The lab
 * lets the learner configure it, and `trueRate` says whether it was right.
 */

export type Sampling = 'favourites' | 'traffic' | 'topped-up';
export type Split = 'tuning' | 'held-out';
export type Rule = 'higher' | 'significant' | 'slices';

export interface GateConfig {
  sampling: Sampling;
  size: number;
  split: Split;
  grader: GraderId;
  rule: Rule;
}

/** The fewest examples per slice in a topped-up set. */
export const SLICE_MINIMUM = 100;
/** Demo questions: mostly how-to, a few error messages, no billing and no Vietnamese. */
const FAVOURITES_SHARE: Record<Slice, number> = { 'how-to': 0.85, errors: 0.15, billing: 0, vietnamese: 0 };
/**
 * One fixed sample of traffic, picked because it shows what most samples
 * show. Over 200 other seeds, a sound gate with 500 examples was right about
 * all four candidates (and the pass rate) in roughly nine out of ten, and
 * each unsound setting made its mistake in more than half of them.
 */
const SAMPLE_SEED = 139;

export interface EvalSet {
  /** The random sample: the headline pass rate and its test use only these. */
  headline: Example[];
  /** Added so that small slices can be judged. They would distort the headline rate. */
  extra: Example[];
}

export function buildEvalSet({ sampling, size, split }: Pick<GateConfig, 'sampling' | 'size' | 'split'>, seed = SAMPLE_SEED): EvalSet {
  const tuned = split === 'tuning';
  const headline = sampleTraffic(size, seed, sampling === 'favourites' ? { share: FAVOURITES_SHARE, easy: true, tuned } : { tuned });
  return { headline, extra: sampling === 'topped-up' ? topUp(headline, SLICE_MINIMUM, seed) : [] };
}

export type Reason = 'improved' | 'higher' | 'not-higher' | 'not-significant' | 'slice-regression';

export interface GateDecision {
  version: CandidateId;
  overall: Comparison;
  slices: Record<Slice, Comparison>;
  /** Slices that got significantly worse, whether or not the rule looks at them. */
  regressions: Slice[];
  ship: boolean;
  reason: Reason;
}

export interface GateRun {
  config: GateConfig;
  set: EvalSet;
  /** Answers generated and graded: every example once per version. */
  answers: number;
  cost: number;
  /** The measured pass rate of the version in production. */
  estimate: Interval;
  decisions: GateDecision[];
}

export function decideRelease(rule: Rule, overall: Comparison, regressions: Slice[]): { ship: boolean; reason: Reason } {
  if (overall.passed.candidate <= overall.passed.base) return { ship: false, reason: 'not-higher' };
  if (rule === 'higher') return { ship: true, reason: 'higher' };
  if (!improved(overall)) return { ship: false, reason: 'not-significant' };
  if (rule === 'slices' && regressions.length > 0) return { ship: false, reason: 'slice-regression' };
  return { ship: true, reason: 'improved' };
}

export function runGate(config: GateConfig, seed = SAMPLE_SEED): GateRun {
  const set = buildEvalSet(config, seed);
  const all = [...set.headline, ...set.extra];
  const verdict = (version: VersionId, example: Example) => grade(config.grader, version, example);
  const decisions = CANDIDATES.map((version): GateDecision => {
    const overall = compareVersions('v12', version, set.headline, verdict);
    const slices = Object.fromEntries(SLICES.map((slice) => [slice, compareVersions('v12', version, all.filter((example) => example.slice === slice), verdict)])) as Record<Slice, Comparison>;
    const regressions = SLICES.filter((slice) => regressed(slices[slice]));
    return { version, overall, slices, regressions, ...decideRelease(config.rule, overall, regressions) };
  });
  const answers = all.length * (CANDIDATES.length + 1);
  const passed = set.headline.filter((example) => verdict('v12', example)).length;
  return { config, set, answers, cost: answers * (ANSWER_COST + GRADERS[config.grader].cost), estimate: wilson(passed, set.headline.length), decisions };
}

/** Which candidates deserve to ship: better overall, and no slice made worse. */
export const deservesToShip = (version: VersionId) => trueRate(version) > trueRate('v12') && SLICES.every((slice) => trueRate(version, slice) >= trueRate('v12', slice));
