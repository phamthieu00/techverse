import { random, type Random } from '../../bench';
import { SIZE } from './glyphs';
import { blank, type Img } from './image';
import { createNet, newLearner, trainBatch, type Learner } from './net';

/** A camera at the gate of a depot, the photos it was trained with, and what can be changed about the training. */

export type Situation = 'sun-clear' | 'sun-blocked' | 'rain-clear' | 'rain-blocked';
export const SITUATIONS: readonly Situation[] = ['sun-clear', 'sun-blocked', 'rain-clear', 'rain-blocked'];

const CLEAR = 0;
const BLOCKED = 1;

export interface Photo {
  x: Float64Array;
  label: number;
}

interface Scene {
  /** Position, size and colour of what is there, all from one seed, so that a scene can be shown again in other light. */
  seed: number;
  blocked: boolean;
  light: number;
  rain: boolean;
}

/** The lane seen by the camera: a wall, a road with two white lines, a puddle, and perhaps something in the way. */
export function photograph({ seed, blocked, light, rain }: Scene): Img {
  const source = random(seed);
  const between = (low: number, high: number) => low + (high - low) * source.next();
  const img = blank(SIZE);
  const { data } = img;
  const wall = between(0.5, 0.62);
  const road = between(0.34, 0.44);
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) data[y * SIZE + x] = y === 5 ? 0.25 : y < 5 ? wall : x === 3 || x === 12 ? 0.72 : road;
  }
  const puddleY = 7 + source.int(8);
  const puddleX = source.int(12);
  for (let x = puddleX; x < puddleX + 4; x++) data[puddleY * SIZE + x] *= 0.8;

  // Drawn from the source even when nothing is there, so that both versions of a scene share everything else.
  const width = 4 + source.int(3);
  const height = 3 + source.int(3);
  const left = 4 + source.int(9 - width);
  const top = 6 + source.int(10 - height);
  const body = source.next() < 0.5 ? between(0.75, 0.95) : between(0.02, 0.12);
  if (blocked) {
    for (let y = top; y < top + height; y++) for (let x = left; x < left + width; x++) data[y * SIZE + x] = y === top + height - 1 ? body * 0.5 : body;
  }
  for (let p = 0; p < data.length; p++) data[p] *= light;
  if (rain) addStreaks(data, source);
  for (let p = 0; p < data.length; p++) data[p] = Math.min(1, Math.max(0, data[p] + 0.02 * source.normal()));
  return img;
}

function addStreaks(data: Float64Array, source: Random): void {
  for (let k = 0; k < 9; k++) {
    let x = source.int(SIZE);
    const y = source.int(SIZE);
    const length = 3 + source.int(4);
    for (let i = 0; i < length && y + i < SIZE && x < SIZE; i++) {
      data[(y + i) * SIZE + x] = Math.min(1, data[(y + i) * SIZE + x] + 0.16);
      if (i % 3 === 2) x += 1;
    }
  }
}

/** Daylight at the gate. Rain clouds, like the evening, leave less than half of it. */
const sunLight = (source: Random) => 0.9 + 0.15 * source.next();
const dullLight = (source: Random) => 0.38 + 0.14 * source.next();

function scenes(seed: number, count: number, blocked: boolean, dull: boolean, rain: boolean): Scene[] {
  const source = random(seed);
  return Array.from({ length: count }, (_, i) => ({ seed: seed * 1000 + i, blocked, light: dull ? dullLight(source) : sunLight(source), rain }));
}

const develop = (scene: Scene): Photo => ({ label: scene.blocked ? BLOCKED : CLEAR, x: photograph(scene).data });

function shoot(...what: Parameters<typeof scenes>): Photo[] {
  return scenes(...what).map(develop);
}

/** How the team took its photos: the free lane at noon, the staged obstacles after work. */
export const NOON = shoot(11, 120, false, false, false);
export const EVENING = shoot(12, 120, true, true, false);
/** One week at the gate: 40 scenes of each situation. */
const WEEK_SCENES: Record<Situation, readonly Scene[]> = atGate(90, 40);
export const WEEK: Record<Situation, readonly Photo[]> = {
  'sun-clear': WEEK_SCENES['sun-clear'].map(develop),
  'sun-blocked': WEEK_SCENES['sun-blocked'].map(develop),
  'rain-clear': WEEK_SCENES['rain-clear'].map(develop),
  'rain-blocked': WEEK_SCENES['rain-blocked'].map(develop),
};

function atGate(seed: number, each: number): Record<Situation, readonly Scene[]> {
  return {
    'sun-clear': scenes(seed + 1, each, false, false, false),
    'sun-blocked': scenes(seed + 2, each, true, false, false),
    'rain-clear': scenes(seed + 3, each, false, true, true),
    'rain-blocked': scenes(seed + 4, each, true, true, true),
  };
}

// --- What can be changed --------------------------------------------------------------------

export type ExamId = 'split' | 'evening' | 'gate';

export interface Setup {
  /** New training photos per situation. */
  plan: Readonly<Record<Situation, number>>;
  /** Makes each training photo darker or brighter, by a new factor every time it is shown. */
  brightness: boolean;
  /** Draws streaks of rain over every second training photo. */
  streaks: boolean;
  /** Brings every photo to the same mean and spread before it enters the network, in training. */
  normalise: boolean;
  exam: ExamId;
}

export const EXAM_PHOTOS = 40;
export const PHOTO_BUDGET = 120;
export const NO_PHOTOS: Setup['plan'] = { 'sun-clear': 0, 'sun-blocked': 0, 'rain-clear': 0, 'rain-blocked': 0 };
export const FIRST_SETUP: Setup = { plan: NO_PHOTOS, brightness: false, streaks: false, normalise: false, exam: 'split' };

/** Photos that somebody has to take at the gate. */
export function photosNeeded({ plan, exam }: Pick<Setup, 'plan' | 'exam'>): number {
  return SITUATIONS.reduce((sum, id) => sum + plan[id], 0) + (exam === 'split' ? 0 : EXAM_PHOTOS);
}

/** Mean 0.5 and the same spread for every picture, whatever the light was. */
export function normalised(x: Float64Array): Float64Array {
  const mean = meanOf(x);
  const spread = MEASURES.contrast(x) * mean || 1;
  return x.map((value) => 0.5 + (value - mean) / (4 * spread));
}

function trainingPhotos({ plan, exam }: Setup): { train: readonly Photo[]; held: readonly Photo[] } {
  const all = random(7).shuffle([
    ...NOON,
    ...EVENING,
    ...shoot(13, plan['sun-clear'], false, false, false),
    ...shoot(14, plan['sun-blocked'], true, false, false),
    ...shoot(15, plan['rain-clear'], false, true, true),
    ...shoot(16, plan['rain-blocked'], true, true, true),
  ]);
  return exam === 'split' ? { held: all.slice(0, EXAM_PHOTOS), train: all.slice(EXAM_PHOTOS) } : { held: [], train: all };
}

const EXAM_EVENING = shoot(17, EXAM_PHOTOS, true, true, false);
const EXAM_GATE = Object.values(atGate(30, EXAM_PHOTOS / SITUATIONS.length)).flat().map(develop);

// --- Training -------------------------------------------------------------------------------

const NET = createNet({ size: SIZE, classes: 2, filters: [6, 8] });
export const BATCH = 16;
export const STEPS = 600;
/** The first model had an easier job and was done sooner. */
export const FIRST_STEPS = 240;

export interface Candidate {
  setup: Setup;
  learner: Learner;
  total: number;
  loss: [number, number][];
}

export function newCandidate(setup: Setup, total: number): Candidate {
  return { setup, total, learner: newLearner(NET, 3), loss: [] };
}

export const isReady = (candidate: Candidate | null): candidate is Candidate => candidate !== null && candidate.learner.step >= candidate.total;

function prepare(x: Float64Array, setup: Setup, source: Random): Float64Array {
  let out = x;
  if (setup.brightness) {
    const factor = 0.35 * (2.6 / 0.35) ** source.next();
    out = out.map((value) => Math.min(1, value * factor));
  }
  if (setup.streaks && source.next() < 0.5) {
    out = out.slice();
    addStreaks(out, source);
  }
  return setup.normalise ? normalised(out) : out;
}

export function trainCandidate(candidate: Candidate, batches: number): Candidate {
  const { setup, total } = candidate;
  const { train } = trainingPhotos(setup);
  let { learner } = candidate;
  const loss = [...candidate.loss];
  for (let i = 0; i < batches && learner.step < total; i++) {
    const source = random(8000 + learner.step);
    const batch = Array.from({ length: BATCH }, () => {
      const { x, label } = train[source.int(train.length)];
      return { label, x: prepare(x, setup, source) };
    });
    // The rate falls to a tenth towards the end, so that the last few batches do not decide the result.
    const result = trainBatch(NET, learner, batch, 0.004 * (1 - (0.9 * learner.step) / total));
    learner = result.learner;
    const before = loss.at(-1)?.[1] ?? result.loss;
    loss.push([learner.step, 0.9 * before + 0.1 * result.loss]);
  }
  return { ...candidate, learner, loss };
}

// --- Judging --------------------------------------------------------------------------------

/** Chance of "blocked" for one picture as it comes from the sensor. */
export function chanceBlocked(candidate: Candidate, x: Float64Array, normalise: boolean): number {
  return NET.predict(candidate.learner.weights, normalise ? normalised(x) : x)[BLOCKED];
}

function shareRight(candidate: Candidate, photos: readonly Photo[], normalise: boolean): number {
  return photos.filter(({ x, label }) => (chanceBlocked(candidate, x, normalise) > 0.5 ? BLOCKED : CLEAR) === label).length / photos.length;
}

/** Shows the scenes of one situation again with something changed, and counts how many are called blocked. */
export function shareBlocked(candidate: Candidate, situation: Situation, change: Partial<Scene>): number {
  const list = WEEK_SCENES[situation];
  return list.filter((scene) => chanceBlocked(candidate, photograph({ ...scene, ...change }).data, false) > 0.5).length / list.length;
}

/** What each pixel adds to the score for "blocked", scaled to -1..1. */
export function evidence(candidate: Candidate, x: Float64Array, normalise: boolean): Img {
  const seen = normalise ? normalised(x) : x;
  const towards = NET.pixelGradient(candidate.learner.weights, seen, BLOCKED);
  const away = NET.pixelGradient(candidate.learner.weights, seen, CLEAR);
  const product = towards.map((value, p) => (value - away[p]) * seen[p]);
  const top = product.reduce((most, value) => Math.max(most, Math.abs(value)), 1e-9);
  return { w: SIZE, h: SIZE, data: product.map((value) => value / top) };
}

/** The score in the laboratory. Only the photos from the gate go through the camera's own software; the others use the training code. */
export function examScore(candidate: Candidate, exam: ExamId, cameraNormalises: boolean): number {
  if (exam === 'gate') return shareRight(candidate, EXAM_GATE, cameraNormalises);
  const photos = exam === 'evening' ? EXAM_EVENING : trainingPhotos({ ...candidate.setup, exam }).held;
  return shareRight(candidate, photos, candidate.setup.normalise);
}

export type Day = Record<Situation, number>;

/** A day at the gate: the share of right decisions in each situation. */
export function trialDay(candidate: Candidate, cameraNormalises: boolean): Day {
  return Object.fromEntries(SITUATIONS.map((id) => [id, shareRight(candidate, WEEK[id], cameraNormalises)])) as Day;
}

export const dayMean = (day: Day): number => SITUATIONS.reduce((sum, id) => sum + day[id], 0) / SITUATIONS.length;

// --- Comparing groups of pictures -----------------------------------------------------------

export type MeasureId = 'detail' | 'contrast' | 'light';

const meanOf = (x: Float64Array) => x.reduce((a, b) => a + b) / x.length;

/** One number per picture, to see in what the groups differ. The first two are taken relative to the brightness. */
export const MEASURES: Record<MeasureId, (x: Float64Array) => number> = {
  detail(x) {
    let sum = 0;
    for (let p = 0; p < x.length; p++) if (p % SIZE > 0) sum += Math.abs(x[p] - x[p - 1]);
    return sum / (SIZE * (SIZE - 1)) / meanOf(x);
  },
  contrast(x) {
    const mean = meanOf(x);
    return Math.sqrt(x.reduce((sum, value) => sum + (value - mean) ** 2, 0) / x.length) / mean;
  },
  light: meanOf,
};
