import { PIXELS, paintStep, pureNoise, TRAINING, type Recipe } from './diffusion';
import { COPY, difference, differenceWhere, judge, report, type Report, type Verdict } from './diffusion-measures';

/** One batch of the diffusion studio, worked off in small pieces so that the page stays smooth. */

export const BATCH_SIZE = 24;

/** Everything about a run except the picture to repair, which the bench holds as an index and a mask. */
export type Settings = Omit<Recipe, 'keep'>;

export interface Batch {
  recipe: Recipe;
  /** Index of the training picture that is being repaired, or `null`. */
  source: number | null;
  /** Steps that are complete for all pictures. */
  step: number;
  /** Pictures that have already taken the next step. */
  cursor: number;
  x: readonly Float64Array[];
  guess: readonly Float64Array[];
  /** The brightest value any estimate has asked for so far. White is 1, so more than that cannot be shown. */
  brightest: number;
  verdicts: readonly Verdict[];
  /** `null` until every picture is finished and judged. */
  report: Report | null;
  /** Repaired pictures whose hidden part came back exactly as it was in the training picture. */
  restored: number;
}

export function startBatch(settings: Settings, repair: { source: number; hidden: readonly boolean[] } | null): Batch {
  const keep = repair ? { mask: repair.hidden.map((hidden) => !hidden), picture: TRAINING[repair.source].x } : null;
  const x = Array.from({ length: BATCH_SIZE }, (_, picture) => pureNoise(settings.seed, picture));
  return { recipe: { ...settings, keep }, source: repair?.source ?? null, step: 0, cursor: 0, x, guess: x.map(() => new Float64Array(PIXELS)), brightest: 0, verdicts: [], report: null, restored: 0 };
}

/** How many picture-steps fit into one frame. A denoiser with a window does several times the work of one without. */
export function frameLoad({ reach }: Pick<Recipe, 'reach'>): number {
  return reach === null ? BATCH_SIZE : 8;
}

/** Takes up to `load` pictures one step further. After the last step it judges them, a few at a time. */
export function workOn(batch: Batch, load: number): Batch {
  if (batch.report) return batch;
  if (batch.step >= batch.recipe.steps) return judgeSome(batch, 6);
  const x = [...batch.x];
  const guess = [...batch.guess];
  let { brightest } = batch;
  const end = Math.min(BATCH_SIZE, batch.cursor + load);
  for (let picture = batch.cursor; picture < end; picture++) {
    const next = paintStep(x[picture], picture, batch.step, batch.recipe);
    x[picture] = next.x;
    guess[picture] = next.guess;
    brightest = next.guess.reduce((most, value) => Math.max(most, value), brightest);
  }
  const complete = end === BATCH_SIZE;
  return { ...batch, x, guess, brightest, step: batch.step + (complete ? 1 : 0), cursor: complete ? 0 : end };
}

function judgeSome(batch: Batch, count: number): Batch {
  const from = batch.verdicts.length;
  const verdicts = [...batch.verdicts, ...batch.x.slice(from, from + count).map(judge)];
  if (verdicts.length < BATCH_SIZE) return { ...batch, verdicts };
  return { ...batch, verdicts, report: report(batch.x, verdicts, batch.recipe.glyph), restored: countRestored(batch) };
}

/** The hidden part has to come back within 2% of the way from dark to light. */
const RESTORED = 0.02;

function countRestored({ recipe: { keep }, x }: Batch): number {
  if (!keep) return 0;
  return x.filter((picture) => differenceWhere(picture, keep.picture, (pixel) => !keep.mask[pixel]) < RESTORED).length;
}

export function finishBatch(batch: Batch): Batch {
  let now = batch;
  while (!now.report) now = workOn(now, BATCH_SIZE);
  return now;
}

/** Pictures that two batches have in common, place by place. */
export function inCommon(a: Batch, b: Batch): number {
  return a.x.filter((picture, index) => difference(picture, b.x[index]) < COPY).length;
}
