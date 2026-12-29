import { random, type Random } from '../../../bench/random';
import { ARROW, CHARACTERS, encode, HELD_OUT, lineOf, phraseText, TAUGHT, type Phrase } from './corpus';
import { adamStep, backward, createAdam, createGpt, forward, lossOf, parameterCount, type Adam, type Gpt, type GptConfig, type Positions } from './model';

/** Trains a tiny GPT in small pieces of work, so that a page can do a few of them per frame. The result does not depend on the pace. */

export interface TrainingSpec {
  context: 8 | 16 | 32 | 64;
  width: number;
  heads: number;
  layers: number;
  positions: Positions;
  /** Hide what comes after a character. Every working training script does. */
  causal: boolean;
  /** How far the target lies behind the input: 1 means the next character. */
  shift: number;
}

export const SOUND: TrainingSpec = { context: 64, width: 32, heads: 4, layers: 1, positions: 'rotary', causal: true, shift: 1 };

/** Characters per step, whatever the context: four windows of 64 or thirty-two of 8. */
export const BATCH = 256;
/** Steps between two looks at the held-out phrases. */
const CHECK_EVERY = 25;
const WARM_UP = 50;
const CLIP = 1;
const VALIDATION_WINDOWS = 1024;

const TRAINING_TEXT = phraseText(TAUGHT, 40, 5);
const VALIDATION_TEXT = phraseText(HELD_OUT, 6, 6);

export function modelOf(spec: TrainingSpec): GptConfig {
  const { context, width, heads, layers, positions, causal } = spec;
  return { vocab: CHARACTERS.length, context, width, heads, layers, positions, causal };
}

/**
 * Floating-point operations to train on one character: 6 for every parameter (2 forwards, 4 backwards),
 * and the same threefold count for attention, where a query meets half the context on average.
 */
function flopsPerToken(spec: TrainingSpec): number {
  return 6 * parameterCount(modelOf(spec)) + 6 * spec.layers * spec.width * spec.context;
}

/** What nobody can know in advance: which phrase comes next. In nats per character of the training text. */
export function unpredictable(): number {
  return Math.log(TAUGHT.length) / (TAUGHT.reduce((sum, phrase) => sum + encode(`${lineOf(phrase)}\n`).length, 0) / TAUGHT.length);
}

/** Where a head looks from the gap before each Vietnamese word: shares of its attention, averaged over the held-out phrases. */
export interface Gaze {
  thing: number;
  quality: number;
}

export interface Check {
  step: number;
  /** One entry per held-out phrase: written without a mistake? */
  right: readonly boolean[];
  /** Per head, block after block. */
  gaze: readonly Gaze[];
}

export interface Sample {
  step: number;
  text: string;
}

/** What the page may show. A new object each time, while the trainer itself is changed in place. */
export interface Report {
  step: number;
  /** Floating-point operations spent on training so far. */
  flops: number;
  train: readonly (readonly [number, number])[];
  validation: readonly (readonly [number, number])[];
  check: Check | null;
  samples: readonly Sample[];
}

export const EMPTY: Report = { step: 0, flops: 0, train: [], validation: [], check: null, samples: [] };

/** True once a run of this length has its last check and its last sample. */
export function isComplete(report: Report, steps: number): boolean {
  return (report.check?.step ?? 0) >= steps && (report.samples[report.samples.length - 1]?.step ?? 0) >= steps;
}

type Phase = 'train' | 'validate' | 'examine' | 'write';

export interface Trainer {
  spec: TrainingSpec;
  gpt: Gpt;
  adam: Adam;
  source: Random;
  step: number;
  phase: Phase;
  /** How much of the current phase is done. */
  done: number;
  sum: number;
  recent: number;
  recentSteps: number;
  right: boolean[];
  gaze: Gaze[];
  writing: number[];
  pen: Random;
  report: Report;
}

export function createTrainer(spec: TrainingSpec, seed = 1): Trainer {
  const gpt = createGpt(modelOf(spec), seed);
  return {
    spec,
    gpt,
    adam: createAdam(gpt.params.length),
    source: random(seed + 100),
    step: 0,
    // The untrained model writes first, so that there is something to compare with.
    phase: 'write',
    done: 0,
    sum: 0,
    recent: 0,
    recentSteps: 0,
    right: [],
    gaze: [],
    writing: [],
    pen: random(1),
    report: EMPTY,
  };
}

/** The most likely next character after the last one the model has just read. */
function favourite(gpt: Gpt, position: number): number {
  const { vocab } = gpt.config;
  const row = position * vocab;
  let best = 0;
  for (let i = 1; i < vocab; i++) if (gpt.work.logits[row + i] > gpt.work.logits[row + best]) best = i;
  return best;
}

/** Runs the model on the end of a text, as much of it as fits, and returns the index of the last position. */
export function read(gpt: Gpt, tokens: ArrayLike<number>, end = tokens.length): number {
  const from = Math.max(0, end - gpt.config.context);
  forward(gpt, tokens, from, end - from);
  return end - from - 1;
}

/**
 * Does the model write the Vietnamese side without a mistake if it always takes its favourite character?
 * It only ever gets what it has written itself, never a look at the solution.
 */
export function translates(gpt: Gpt, phrase: Phrase): boolean {
  const line = encode(`\n${lineOf(phrase)}\n`);
  const answer = encode(`\n${phrase.english}${ARROW}`).length;
  if (gpt.config.causal && line.length <= gpt.config.context) {
    // With a mask one pass answers for all characters: up to the first mistake, solution and own text are the same.
    forward(gpt, line, 0, line.length);
    for (let at = answer; at < line.length; at++) if (favourite(gpt, at - 1) !== line[at]) return false;
    return true;
  }
  for (let at = answer; at < line.length; at++) if (favourite(gpt, read(gpt, line, at)) !== line[at]) return false;
  return true;
}

/** Adds the gaze of every head on one phrase to the running sums. */
function watch(gpt: Gpt, phrase: Phrase, gaze: Gaze[]): void {
  const { context, heads, layers } = gpt.config;
  const line = encode(`\n${lineOf(phrase)}`);
  if (line.length > context) return;
  forward(gpt, line, 0, line.length);
  const [quality, thing] = phrase.english.split(' ');
  const beforeThing = encode(`\n${phrase.english}${ARROW}`).length - 1;
  const beforeQuality = 1 + lineOf(phrase).lastIndexOf(' ');
  for (let layer = 0; layer < layers; layer++) {
    for (let head = 0; head < heads; head++) {
      const share = (from: number, at: number, length: number) => {
        let sum = 0;
        for (let i = 0; i < length; i++) sum += gpt.work.blocks[layer].weights[(head * context + from) * context + at + i];
        return sum;
      };
      const entry = gaze[layer * heads + head];
      entry.thing += share(beforeThing, 1 + quality.length + 1, thing.length) / HELD_OUT.length;
      entry.quality += share(beforeQuality, 1, quality.length) / HELD_OUT.length;
    }
  }
}

const SAMPLE_LENGTH = 48;
const SAMPLE_WARMTH = 0.8;
/** Steps after which the model writes a line for the diary: often at first, when it changes quickly. */
const WRITES_AT = [0, 25, 50, 100, 200, 300, 400, 500, 600, 800, 1000, 1200, 1500, 2000];

/** Draws the next character from the scores of the last position. */
export function draw(gpt: Gpt, position: number, warmth: number, pen: Random): number {
  const { vocab } = gpt.config;
  const row = gpt.work.logits.subarray(position * vocab, (position + 1) * vocab);
  const top = row.reduce((a, b) => Math.max(a, b));
  return pen.weighted(row.map((score) => Math.exp((score - top) / warmth)));
}

/**
 * Does one bounded piece of work: one window of training, one step of the optimizer, one look at a phrase.
 * Returns true when a check or a sample has just been completed.
 */
export function work(trainer: Trainer, rate: number): boolean {
  const { gpt, spec } = trainer;
  switch (trainer.phase) {
    case 'train': {
      const { context, shift } = spec;
      const start = trainer.source.int(TRAINING_TEXT.length - context - shift);
      forward(gpt, TRAINING_TEXT, start, context);
      trainer.sum += backward(gpt, TRAINING_TEXT, start, TRAINING_TEXT, start + shift, context);
      trainer.done += context;
      if (trainer.done < BATCH) return false;
      trainer.step++;
      adamStep(gpt, trainer.adam, rate * Math.min(1, trainer.step / WARM_UP), BATCH, CLIP);
      trainer.recent += trainer.sum / BATCH;
      trainer.recentSteps++;
      trainer.sum = 0;
      trainer.done = 0;
      const { step, report } = trainer;
      // One point for every few steps: a single batch is too noisy to read.
      const point = step % 5 === 0;
      trainer.report = {
        ...report,
        step,
        flops: step * BATCH * flopsPerToken(spec),
        train: point ? [...report.train, [step, trainer.recent / trainer.recentSteps]] : report.train,
      };
      if (point) {
        trainer.recent = 0;
        trainer.recentSteps = 0;
      }
      if (step % CHECK_EVERY === 0) trainer.phase = 'validate';
      return false;
    }
    case 'validate': {
      const { context, shift } = spec;
      const windows = VALIDATION_WINDOWS / context;
      const start = Math.floor((trainer.done * (VALIDATION_TEXT.length - context - shift)) / (windows - 1));
      forward(gpt, VALIDATION_TEXT, start, context);
      trainer.sum += lossOf(gpt, VALIDATION_TEXT, start + shift, context);
      if (++trainer.done < windows) return false;
      trainer.report = { ...trainer.report, validation: [...trainer.report.validation, [trainer.step, trainer.sum / VALIDATION_WINDOWS]] };
      Object.assign(trainer, { phase: 'examine', done: 0, sum: 0, right: [], gaze: Array.from({ length: spec.heads * spec.layers }, () => ({ thing: 0, quality: 0 })) });
      return false;
    }
    case 'examine': {
      const phrase = HELD_OUT[trainer.done];
      trainer.right.push(translates(gpt, phrase));
      watch(gpt, phrase, trainer.gaze);
      if (++trainer.done < HELD_OUT.length) return false;
      trainer.report = { ...trainer.report, check: { step: trainer.step, right: trainer.right, gaze: trainer.gaze } };
      trainer.done = 0;
      trainer.phase = WRITES_AT.includes(trainer.step) ? 'write' : 'train';
      return true;
    }
    case 'write': {
      if (trainer.done === 0) Object.assign(trainer, { writing: encode('\n'), pen: random(1) });
      trainer.writing.push(draw(gpt, read(gpt, trainer.writing), SAMPLE_WARMTH, trainer.pen));
      if (++trainer.done < SAMPLE_LENGTH) return false;
      const text = trainer.writing.slice(1).map((token) => CHARACTERS[token]).join('');
      trainer.report = { ...trainer.report, samples: [...trainer.report.samples, { step: trainer.step, text }] };
      trainer.done = 0;
      trainer.phase = 'train';
      return true;
    }
  }
}
