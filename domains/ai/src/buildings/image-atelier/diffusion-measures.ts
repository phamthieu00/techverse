import { PIXELS, toSample, TRAINING } from './diffusion';
import { drawGlyph, GLYPHS, type Glyph, type Pose } from './glyphs';

/** What a batch of pictures is worth, measured instead of judged by eye. */

/** Root of the mean squared difference, as a share of the way from dark to light. */
export function difference(a: ArrayLike<number>, b: ArrayLike<number>): number {
  let sum = 0;
  for (let p = 0; p < a.length; p++) sum += (a[p] - b[p]) ** 2;
  return Math.sqrt(sum / a.length) / 2;
}

/** The training picture most like this one. */
export function nearestTraining(x: Float64Array): { index: number; distance: number } {
  let index = 0;
  let distance = Infinity;
  TRAINING.forEach((entry, i) => {
    const d = difference(x, entry.x);
    if (d < distance) {
      index = i;
      distance = d;
    }
  });
  return { index, distance };
}

const COARSE: readonly { glyph: Glyph; pose: Pose; x: Float64Array }[] = GLYPHS.flatMap((glyph) =>
  [3.6, 4.5].flatMap((radius) =>
    [-1, 0, 1].flatMap((dx) =>
      [-1, 0, 1].map((dy) => {
        const pose: Pose = { radius, turn: 0, dx, dy, half: 0.85 };
        return { glyph, pose, x: toSample(drawGlyph(glyph, pose).data) };
      }),
    ),
  ),
);

/** First moves of the search, and the limits of a drawing that still belongs to the family the training set was drawn from. */
const MOVES: readonly { key: keyof Pose; size: number; low: number; high: number }[] = [
  { key: 'dx', size: 0.5, low: -1.5, high: 1.5 },
  { key: 'dy', size: 0.5, low: -1.5, high: 1.5 },
  { key: 'radius', size: 0.4, low: 3.2, high: 5 },
  { key: 'turn', size: 0.1, low: -0.2, high: 0.2 },
  { key: 'half', size: 0.2, low: 0.5, high: 1.2 },
];

function refine(x: Float64Array, glyph: Glyph, start: Pose): { pose: Pose; distance: number } {
  let pose = start;
  let distance = difference(x, toSample(drawGlyph(glyph, pose).data));
  for (const scale of [1, 0.5, 0.25]) {
    for (const { key, size, low, high } of MOVES) {
      for (const step of [size * scale, -size * scale]) {
        const tried = { ...pose, [key]: Math.min(high, Math.max(low, pose[key] + step)) };
        const d = difference(x, toSample(drawGlyph(glyph, tried).data));
        if (d < distance) {
          pose = tried;
          distance = d;
        }
      }
    }
  }
  return { pose, distance };
}

/**
 * The most similar sign that could be drawn at all, whether or not it is in the training set.
 * We can only ask this because we know how the training pictures were made; nobody knows it for photographs.
 */
export function bestDrawing(x: Float64Array): { glyph: Glyph; pose: Pose; distance: number } {
  const ranked = COARSE.map((entry) => ({ ...entry, distance: difference(x, entry.x) })).sort((a, b) => a.distance - b.distance);
  const others = ranked.find((entry) => entry.glyph !== ranked[0].glyph);
  const tries = (others ? [ranked[0], others] : [ranked[0]]).map(({ glyph, pose }) => ({ glyph, ...refine(x, glyph, pose) }));
  return tries.reduce((a, b) => (b.distance < a.distance ? b : a));
}

/** Closer than this to a training picture is a copy. */
export const COPY = 0.05;
/** Further than this from every possible drawing is a malformed sign. */
export const CLEAN = 0.12;

export interface Verdict {
  /** Index of the nearest training picture. */
  nearest: number;
  toTraining: number;
  glyph: Glyph;
  toDrawing: number;
}

export function judge(x: Float64Array): Verdict {
  const near = nearestTraining(x);
  // A copy of a training picture shows what that picture shows; there is nothing to search for.
  if (near.distance < COPY) return { nearest: near.index, toTraining: near.distance, glyph: TRAINING[near.index].glyph, toDrawing: near.distance };
  const best = bestDrawing(x);
  return { nearest: near.index, toTraining: near.distance, glyph: best.glyph, toDrawing: best.distance };
}

export interface Report {
  count: number;
  /** Mean distance to the nearest training picture, and how many are copies. */
  toTraining: number;
  copies: number;
  /** Signs without a visible fault, and those among them that are no copies. */
  wellFormed: number;
  original: number;
  /** Mean distance to the nearest sign that could be drawn at all: blur, holes and broken lines raise it. */
  fault: number;
  /** Pictures that show the sign asked for, or `null` without a wish. */
  right: number | null;
  /** How many different training pictures the batch leans on. With a wish, only pictures that fulfil it count. */
  different: number;
  /** Mean difference between two pictures of the batch. */
  variety: number;
}

export function report(pictures: readonly Float64Array[], verdicts: readonly Verdict[], wish: Glyph | null): Report {
  let apart = 0;
  let pairs = 0;
  pictures.forEach((a, i) => {
    for (const b of pictures.slice(i + 1)) {
      apart += difference(a, b);
      pairs += 1;
    }
  });
  const mean = (of: (verdict: Verdict) => number) => verdicts.reduce((sum, verdict) => sum + of(verdict), 0) / verdicts.length;
  const wellFormed = verdicts.filter((verdict) => verdict.toDrawing <= CLEAN);
  const fulfilled = wish === null ? verdicts : verdicts.filter((verdict) => verdict.glyph === wish);
  return {
    count: pictures.length,
    toTraining: mean((verdict) => verdict.toTraining),
    copies: verdicts.filter((verdict) => verdict.toTraining < COPY).length,
    wellFormed: wellFormed.length,
    original: wellFormed.filter((verdict) => verdict.toTraining >= COPY).length,
    fault: mean((verdict) => verdict.toDrawing),
    right: wish === null ? null : fulfilled.length,
    different: new Set(fulfilled.map((verdict) => verdict.nearest)).size,
    variety: pairs === 0 ? 0 : apart / pairs,
  };
}

/** Difference on some pixels only, for a picture that was given in part. */
export function differenceWhere(a: ArrayLike<number>, b: ArrayLike<number>, wanted: (pixel: number) => boolean): number {
  let sum = 0;
  let count = 0;
  for (let p = 0; p < PIXELS; p++) {
    if (!wanted(p)) continue;
    sum += (a[p] - b[p]) ** 2;
    count += 1;
  }
  return count === 0 ? 0 : Math.sqrt(sum / count) / 2;
}
