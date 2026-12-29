import { random, type Random } from '../../bench';
import { drawGlyph, GLYPHS, SIZE, somePose, type Glyph } from './glyphs';

/**
 * Diffusion without a trained network. A network for diffusion learns one thing: the average of all clean
 * pictures that could hide behind a noisy one. For a small data set that average has a closed form, a weighted
 * mean over the training pictures, so the sampler below is the real one and only the network is replaced.
 */

/** A training picture with pixels from -1 (dark) to 1 (light), the usual range for diffusion models. */
interface Sample {
  x: Float64Array;
  glyph: Glyph;
}

export const PIXELS = SIZE * SIZE;
export const PER_GLYPH = 16;

export function toSample(brightness: Float64Array): Float64Array {
  return brightness.map((value) => 2 * value - 1);
}

export const TRAINING: readonly Sample[] = (() => {
  const source = random(2026);
  return GLYPHS.flatMap((glyph) =>
    Array.from({ length: PER_GLYPH }, () => {
      const pose = somePose(source);
      const drift = () => (source.next() - 0.5) * 2;
      return { glyph, x: toSample(drawGlyph(glyph, { ...pose, dx: drift(), dy: drift() }).data) };
    }),
  );
})();

/**
 * Captions from the web are sloppy. The word somebody asks for stands under 60% of the pictures that show it,
 * and also under 8% of the pictures that show something else.
 */
export const CAPTIONED = { right: 0.6, wrong: 0.08 };

// --- Noise schedules ------------------------------------------------------------------------

export type Schedule = 'linear' | 'cosine';
export const T = 1000;

/** What is left of the signal's variance after t of 1000 noising steps, for t = 0 (clean) to 1000. */
export const ALPHA_BAR: Record<Schedule, readonly number[]> = {
  linear: (() => {
    const kept = [1];
    for (let t = 1; t <= T; t++) kept.push(kept[t - 1] * (1 - (0.0001 + ((0.02 - 0.0001) * (t - 1)) / (T - 1))));
    return kept;
  })(),
  cosine: (() => {
    const f = (t: number) => Math.cos(((t / T + 0.008) / 1.008) * (Math.PI / 2)) ** 2;
    const kept = [1];
    // The cap on one step's noise is part of the published schedule; without it the last step would erase everything.
    for (let t = 1; t <= T; t++) kept.push(kept[t - 1] * (1 - Math.min(0.999, 1 - f(t) / f(t - 1))));
    return kept;
  })(),
};

/** The times a sampler visits when it may take only `steps` of the 1000, from pure noise to the clean picture. */
export function timesteps(steps: number): number[] {
  return Array.from({ length: steps + 1 }, (_, i) => Math.round((T * (steps - i)) / steps));
}

export function addNoise(x0: ArrayLike<number>, alphaBar: number, noise: ArrayLike<number>): Float64Array {
  const signal = Math.sqrt(alphaBar);
  const spread = Math.sqrt(1 - alphaBar);
  return Float64Array.from({ length: x0.length }, (_, i) => signal * x0[i] + spread * noise[i]);
}

// --- The ideal denoiser ---------------------------------------------------------------------

/**
 * How much each training picture could be the one behind the noise: weights that add up to 1.
 * The nearer, the heavier, and the less noise is left the more strictly. `prior` is what was known before looking.
 */
export function posterior(distances: readonly number[], alphaBar: number, prior: readonly number[]): number[] {
  const nearest = Math.min(...distances);
  const powers = distances.map((d, i) => prior[i] * Math.exp(-(d - nearest) / (2 * Math.max(1e-9, 1 - alphaBar))));
  const total = powers.reduce((a, b) => a + b);
  return powers.map((power) => power / total);
}

/** The average training picture behind `x`, weighted by how well each one, faded to `alphaBar`, explains the whole of `x`. */
export function denoise(x: ArrayLike<number>, alphaBar: number, data: readonly { x: ArrayLike<number> }[], prior: readonly number[]): Float64Array {
  const signal = Math.sqrt(alphaBar);
  const distances = data.map((entry) => {
    let sum = 0;
    for (let p = 0; p < x.length; p++) sum += (x[p] - signal * entry.x[p]) ** 2;
    return sum;
  });
  const weights = posterior(distances, alphaBar, prior);
  const mean = new Float64Array(x.length);
  weights.forEach((weight, i) => {
    if (weight > 1e-12) for (let p = 0; p < x.length; p++) mean[p] += weight * data[i].x[p];
  });
  return mean;
}

/** Sums a square window around every pixel of a SIZE×SIZE map, first along rows, then along columns. */
function windowSums(map: Float64Array, reach: number, scratch: Float64Array, out: Float64Array): void {
  for (let line = 0; line < SIZE; line++) {
    let sum = 0;
    for (let i = 0; i < Math.min(reach, SIZE); i++) sum += map[line * SIZE + i];
    for (let i = 0; i < SIZE; i++) {
      if (i + reach < SIZE) sum += map[line * SIZE + i + reach];
      if (i - reach - 1 >= 0) sum -= map[line * SIZE + i - reach - 1];
      scratch[line * SIZE + i] = sum;
    }
  }
  for (let line = 0; line < SIZE; line++) {
    let sum = 0;
    for (let i = 0; i < Math.min(reach, SIZE); i++) sum += scratch[i * SIZE + line];
    for (let i = 0; i < SIZE; i++) {
      if (i + reach < SIZE) sum += scratch[(i + reach) * SIZE + line];
      if (i - reach - 1 >= 0) sum -= scratch[(i - reach - 1) * SIZE + line];
      out[i * SIZE + line] = sum;
    }
  }
}

/**
 * The same average, but every pixel judges the training pictures only by a window of (2·reach + 1)² pixels around itself.
 * Neighbouring pixels may then follow different pictures, which is how new combinations arise.
 */
export function denoiseLocally(x: Float64Array, alphaBar: number, data: readonly Sample[], prior: readonly number[], reach: number): Float64Array {
  const signal = Math.sqrt(alphaBar);
  const spread = 2 * Math.max(1e-9, 1 - alphaBar);
  const square = new Float64Array(PIXELS);
  const scratch = new Float64Array(PIXELS);
  const nearest = new Float64Array(PIXELS).fill(Infinity);
  const distances = data.map((entry) => {
    for (let p = 0; p < PIXELS; p++) square[p] = (x[p] - signal * entry.x[p]) ** 2;
    const sums = new Float64Array(PIXELS);
    windowSums(square, reach, scratch, sums);
    for (let p = 0; p < PIXELS; p++) if (sums[p] < nearest[p]) nearest[p] = sums[p];
    return sums;
  });
  const mean = new Float64Array(PIXELS);
  const total = new Float64Array(PIXELS);
  distances.forEach((sums, i) => {
    const picture = data[i].x;
    for (let p = 0; p < PIXELS; p++) {
      const weight = prior[i] * Math.exp(-(sums[p] - nearest[p]) / spread);
      total[p] += weight;
      mean[p] += weight * picture[p];
    }
  });
  return mean.map((sum, p) => sum / total[p]);
}

// --- Sampling -------------------------------------------------------------------------------

export interface Recipe {
  steps: number;
  schedule: Schedule;
  /** 0: DDIM, no new noise on the way. 1: DDPM, as much as the forward process added. */
  eta: number;
  /** `null` paints without a condition. */
  glyph: Glyph | null;
  /** Classifier-free guidance; 1 means the condition alone. */
  guidance: number;
  seed: number;
  /** Half the window of the denoiser, or `null` to let it see the whole picture. */
  reach: number | null;
  /** Pixels to keep from a given picture; `null` paints everything. */
  keep: { mask: readonly boolean[]; picture: Float64Array } | null;
}

export interface Canvas {
  /** The picture as it is now, noise included. */
  x: Float64Array;
  /** What the denoiser believes the clean picture to be. */
  guess: Float64Array;
}

/** The estimate of the clean picture that the sampler acts on, with guidance applied. */
export function estimate(x: Float64Array, alphaBar: number, recipe: Pick<Recipe, 'glyph' | 'guidance' | 'reach'>): Float64Array {
  const by = (prior: readonly number[]) => (recipe.reach === null ? denoise(x, alphaBar, TRAINING, prior) : denoiseLocally(x, alphaBar, TRAINING, prior, recipe.reach));
  const { glyph, guidance } = recipe;
  const anything = TRAINING.map(() => 1);
  if (glyph === null) return by(anything);
  const conditional = by(TRAINING.map((entry) => (entry.glyph === glyph ? CAPTIONED.right : CAPTIONED.wrong)));
  if (guidance === 1) return conditional;
  const free = by(anything);
  // Guidance is defined on the predicted noise. Noise and clean picture are tied by a straight line, so the same formula holds here.
  return conditional.map((value, p) => free[p] + guidance * (value - free[p]));
}

/** The size of the fresh noise in one step, and what remains for the predicted noise. */
export function stepNoise(now: number, next: number, eta: number): { fresh: number; predicted: number } {
  const fresh = now >= next ? 0 : eta * Math.sqrt((1 - next) / (1 - now)) * Math.sqrt(1 - now / next);
  return { fresh, predicted: Math.sqrt(Math.max(0, 1 - next - fresh * fresh)) };
}

/**
 * Random numbers for one picture at one step. Each has a source of its own, so a run can stop, go on
 * or repeat a step and still give the same pictures. Step 0 is the noise that a picture starts from.
 */
function noiseFor(seed: number, picture: number, step: number): Random {
  return random(((seed * 7919 + picture) * 1009 + step) >>> 0);
}

export function pureNoise(seed: number, picture: number): Float64Array {
  const source = noiseFor(seed, picture, 0);
  return Float64Array.from({ length: PIXELS }, () => source.normal());
}

/** From noise level `now` to `next`: the guess, plus the noise that the guess implies, plus fresh noise for eta above 0. */
export function stepTowards(x: Float64Array, guess: Float64Array, now: number, next: number, eta: number, source: Random): Float64Array {
  const { fresh, predicted } = stepNoise(now, next, eta);
  return guess.map((clean, p) => {
    const noise = (x[p] - Math.sqrt(now) * clean) / Math.sqrt(1 - now);
    return Math.sqrt(next) * clean + predicted * noise + (fresh > 0 ? fresh * source.normal() : 0);
  });
}

/** One step of DDIM (eta 0), DDPM (eta 1) or anything between, with the training pictures and the settings of a recipe. */
function denoiseStep(x: Float64Array, now: number, next: number, recipe: Recipe, source: Random): Canvas {
  const guess = estimate(x, now, recipe);
  const out = stepTowards(x, guess, now, next, recipe.eta, source);
  if (recipe.keep) {
    const { mask, picture } = recipe.keep;
    // Known pixels are not guessed: they come from the given picture, noised to the level of this step.
    for (let p = 0; p < out.length; p++) if (mask[p]) out[p] = Math.sqrt(next) * picture[p] + Math.sqrt(1 - next) * source.normal();
  }
  return { x: out, guess };
}

/** Step number `index` (from 0) of a recipe for one picture of the batch. */
export function paintStep(x: Float64Array, picture: number, index: number, recipe: Recipe): Canvas {
  const times = timesteps(recipe.steps);
  const kept = ALPHA_BAR[recipe.schedule];
  return denoiseStep(x, kept[times[index]], kept[times[index + 1]], recipe, noiseFor(recipe.seed, picture, index + 1));
}

/** The whole way from noise to picture. */
export function paint(recipe: Recipe, picture: number): Float64Array {
  let x = pureNoise(recipe.seed, picture);
  for (let index = 0; index < recipe.steps; index++) x = paintStep(x, picture, index, recipe).x;
  return x;
}
