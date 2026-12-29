import { random } from '../../../bench/random';

/**
 * Test-time compute on a mixed stream of tasks. Two models, a router between them, several samples per task and a way
 * to pick one of them. Whether a sample is right is a throw of the dice with a chance that depends on the task; everything
 * after that (votes, checks, tokens, waiting time, cost) is counted.
 */

export type Kind = 'lookup' | 'maths' | 'facts';
export const KINDS: readonly Kind[] = ['lookup', 'maths', 'facts'];

export interface KindInfo {
  share: number;
  /** Chance of a right answer: at once, and after thinking to the end. */
  quick: number;
  thought: number;
  /** Share of the wrong answers that are the same wrong answer. */
  stuck: number;
  /** How far the tasks of this kind lie apart: 0 means that all are equally hard. */
  spread: number;
  /** Median number of thinking tokens until the model is done. */
  need: number;
  /** How well a checker can judge this kind, 0..1. Without a source it cannot check a fact. */
  checkable: number;
  /** Where the router sees this kind on its scale from easy to hard. */
  looksHard: number;
}

export const KIND_INFO: Record<Kind, KindInfo> = {
  lookup: { share: 0.5, quick: 0.97, thought: 0.97, stuck: 0.6, spread: 0.8, need: 300, checkable: 0.8, looksHard: 0.2 },
  maths: { share: 0.3, quick: 0.38, thought: 0.94, stuck: 0.45, spread: 1.2, need: 1800, checkable: 1, looksHard: 0.75 },
  facts: { share: 0.2, quick: 0.6, thought: 0.62, stuck: 0.95, spread: 1.5, need: 1000, checkable: 0.1, looksHard: 0.45 },
};

export const TASKS = 1000;
export const MAX_SAMPLES = 15;
/** Invented prices and speeds of this lab: dollars per million output tokens, tokens per second. */
export const MODEL = {
  quick: { price: 1, speed: 150, answer: 150 },
  thinking: { price: 8, speed: 100, answer: 150 },
  check: { price: 8, speed: 100, tokens: 200 },
} as const;

export type Picker = 'vote' | 'check';

export interface Setup {
  /** Tasks that look harder than this go to the thinking model; 0 sends everything there, 1 nothing. */
  threshold: number;
  /** Samples per task at the quick and at the thinking model. */
  quickSamples: number;
  thinkSamples: number;
  /** Thinking tokens after which the model has to answer. */
  budget: number;
  picker: Picker;
  /** Chance that the checker turns down a wrong answer, 0.5..1, for a task it can judge. */
  checker: number;
}

interface Task {
  kind: Kind;
  /** How hard this one is within its kind, normally distributed. */
  hardness: number;
  looks: number;
  need: number;
  /** One row of dice per possible sample. */
  dice: { luck: number; wrong: number; other: number; pace: number; check: number }[];
}

const RIGHT = 0;
const POPULAR = 1;
const OTHERS = 12;
/** A right answer gets past the checker this often. */
const PASSES = 0.95;

const logit = (p: number) => Math.log(p / (1 - p));
const logistic = (x: number) => 1 / (1 + Math.exp(-x));

function makeTasks(): Task[] {
  const kindOf = (index: number): Kind => {
    const place = (index % 10) / 10;
    if (place < KIND_INFO.lookup.share) return 'lookup';
    return place < KIND_INFO.lookup.share + KIND_INFO.maths.share ? 'maths' : 'facts';
  };
  return Array.from({ length: TASKS }, (_, index) => {
    const source = random(5000 + index);
    const kind = kindOf(index);
    const info = KIND_INFO[kind];
    return {
      kind,
      hardness: source.normal(),
      looks: Math.min(0.99, Math.max(0.01, info.looksHard + 0.12 * source.normal())),
      need: info.need * Math.exp(0.6 * source.normal()),
      dice: Array.from({ length: MAX_SAMPLES }, () => ({ luck: source.next(), wrong: source.next(), other: source.int(OTHERS), pace: Math.exp(0.25 * source.normal()), check: source.next() })),
    };
  });
}

const STREAM = makeTasks();

export interface Sample {
  /** 0 is right, 1 the popular mistake, higher numbers are other mistakes. */
  answer: number;
  /** What the checker said; `null` without a checker. */
  accepted: boolean | null;
}

export interface Outcome {
  kind: Kind;
  thinking: boolean;
  /** How hard the task looked to the router, 0..1. */
  looks: number;
  samples: Sample[];
  chosen: number;
  right: boolean;
  tokens: number;
  dollars: number;
  seconds: number;
}

/** The answer with the most votes; among equals the one that appeared first. */
export function majority(answers: readonly number[]): number {
  const votes = new Map<number, number>();
  for (const answer of answers) votes.set(answer, (votes.get(answer) ?? 0) + 1);
  let best = answers[0];
  for (const [answer, count] of votes) if (count > (votes.get(best) ?? 0)) best = answer;
  return best;
}

export function solve(index: number, setup: Setup): Outcome {
  const task = STREAM[index];
  const info = KIND_INFO[task.kind];
  const thinking = task.looks > setup.threshold;
  const count = thinking ? setup.thinkSamples : setup.quickSamples;
  const model = thinking ? MODEL.thinking : MODEL.quick;
  let tokens = 0;
  let slowest = 0;
  const samples = task.dice.slice(0, count).map((dice): Sample => {
    const need = task.need * dice.pace;
    const thought = thinking ? Math.min(setup.budget, need) : 0;
    // Thinking that is cut off helps in proportion to how far it came.
    const base = info.quick + (info.thought - info.quick) * (thought / need);
    const right = dice.luck < logistic(logit(base) - info.spread * task.hardness);
    const answer = right ? RIGHT : dice.wrong < info.stuck ? POPULAR : 2 + dice.other;
    const used = thought + model.answer;
    tokens += used;
    slowest = Math.max(slowest, used / model.speed);
    // Where it cannot judge, the checker treats right and wrong answers alike.
    const turnedDown = right ? 1 - PASSES : (setup.checker - (1 - PASSES)) * info.checkable + (1 - PASSES);
    return { answer, accepted: setup.picker === 'check' ? dice.check >= turnedDown : null };
  });
  const passed = samples.filter((sample) => sample.accepted !== false);
  const chosen = majority((passed.length > 0 ? passed : samples).map((sample) => sample.answer));
  const checks = setup.picker === 'check' ? count : 0;
  return {
    kind: task.kind,
    thinking,
    looks: task.looks,
    samples,
    chosen,
    right: chosen === RIGHT,
    tokens: tokens + checks * MODEL.check.tokens,
    dollars: (tokens * model.price + checks * MODEL.check.tokens * MODEL.check.price) / 1e6,
    // Samples and checks run side by side, so the slowest one counts.
    seconds: slowest + (checks > 0 ? MODEL.check.tokens / MODEL.check.speed : 0),
  };
}

export interface Report {
  outcomes: readonly Outcome[];
  accuracy: number;
  perKind: Record<Kind, number>;
  /** Share of each kind that went to the thinking model. */
  routed: Record<Kind, number>;
  /** Dollars for 1,000 tasks. */
  cost: number;
  /** Seconds within which 95% of the tasks are answered. */
  p95: number;
}

const shareOf = <T,>(items: readonly T[], test: (item: T) => boolean) => (items.length === 0 ? 0 : items.filter(test).length / items.length);

export function runStream(setup: Setup): Report {
  const outcomes = STREAM.map((_, index) => solve(index, setup));
  const by = (test: (outcome: Outcome) => boolean) => Object.fromEntries(KINDS.map((kind) => [kind, shareOf(outcomes.filter((outcome) => outcome.kind === kind), test)])) as Record<Kind, number>;
  const seconds = outcomes.map((outcome) => outcome.seconds).sort((a, b) => a - b);
  return {
    outcomes,
    accuracy: shareOf(outcomes, (outcome) => outcome.right),
    perKind: by((outcome) => outcome.right),
    routed: by((outcome) => outcome.thinking),
    cost: (outcomes.reduce((sum, outcome) => sum + outcome.dollars, 0) / outcomes.length) * 1000,
    p95: seconds[Math.ceil(0.95 * seconds.length) - 1],
  };
}
