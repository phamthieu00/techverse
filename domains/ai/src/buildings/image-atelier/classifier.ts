import { random } from '../../bench';
import { drawGlyph, GLYPHS, SIZE, somePose, type Glyph } from './glyphs';
import { mirrorImg, shiftImg, type Img } from './image';
import { createNet, newLearner, trainBatch, type Learner, type Net } from './net';

/** Two classifiers that learn the six signs in the browser, and the pictures they are tested with. */

export type ModelId = 'linear' | 'cnn';

export const NETS: Record<ModelId, Net> = {
  linear: createNet({ size: SIZE, classes: GLYPHS.length, filters: null }),
  cnn: createNet({ size: SIZE, classes: GLYPHS.length, filters: [6, 10] }),
};

interface Example {
  x: Float64Array;
  label: number;
}

const GRAIN = 0.1;

/** Signs in the middle of the picture, or with `away` moved by 2 to `away` pixels, with some grain as from a camera. */
function examples(seed: number, perGlyph: number, away: number): Example[] {
  const source = random(seed);
  const list: Example[] = [];
  for (let i = 0; i < perGlyph; i++) {
    GLYPHS.forEach((glyph, label) => {
      const pose = somePose(source);
      let dx = 0;
      let dy = 0;
      while (away > 0 && Math.max(Math.abs(dx), Math.abs(dy)) < 2) {
        dx = source.int(2 * away + 1) - away;
        dy = source.int(2 * away + 1) - away;
      }
      const img = drawGlyph(glyph, { ...pose, dx: pose.dx + dx, dy: pose.dy + dy });
      list.push({ label, x: img.data.map((value) => value + GRAIN * source.normal()) });
    });
  }
  return list;
}

const TRAIN_SET = examples(1, 40, 0);
/** New signs in the middle, as in training. */
const CENTRED_SET = examples(901, 20, 0);
/** New signs, moved by 2 to 4 pixels. */
const MOVED_SET = examples(902, 20, 4);

export interface Augment {
  /** Moves each training picture by up to this many pixels, differently every time it is shown. */
  shift: number;
  /** Mirrors every second picture and keeps its label. */
  mirror: boolean;
}

export function augment(img: Img, { shift, mirror }: Augment, source: { int(below: number): number; next(): number }): Img {
  let out = img;
  if (mirror && source.next() < 0.5) out = mirrorImg(out);
  if (shift > 0) out = shiftImg(out, source.int(2 * shift + 1) - shift, source.int(2 * shift + 1) - shift);
  return out;
}

export const BATCH = 16;
const RATE = 0.004;

/** The batch that training sees at one step. It depends on the step alone, so a run can be repeated exactly. */
export function batchAt(step: number, how: Augment): Example[] {
  const source = random(5000 + step);
  return Array.from({ length: BATCH }, () => {
    const { x, label } = TRAIN_SET[source.int(TRAIN_SET.length)];
    return { label, x: augment({ w: SIZE, h: SIZE, data: x }, how, source).data };
  });
}

export interface Score {
  /** Shares of right answers. */
  centred: number;
  moved: number;
  /** For the moved signs, one share per glyph. */
  perGlyph: number[];
}

function evaluate(net: Net, weights: Float64Array): Score {
  const hits = (set: readonly Example[]) => {
    const right = GLYPHS.map(() => 0);
    for (const { x, label } of set) if (best(net.predict(weights, x)) === label) right[label] += 1;
    return right.map((count) => (count * GLYPHS.length) / set.length);
  };
  const mean = (list: number[]) => list.reduce((a, b) => a + b) / list.length;
  const perGlyph = hits(MOVED_SET);
  return { centred: mean(hits(CENTRED_SET)), moved: mean(perGlyph), perGlyph };
}

export function best(chances: ArrayLike<number>): number {
  let top = 0;
  for (let k = 1; k < chances.length; k++) if (chances[k] > chances[top]) top = k;
  return top;
}

export interface Training {
  model: ModelId;
  how: Augment;
  learner: Learner;
  /** Steps done of the steps planned. */
  total: number;
  /** Step and loss, smoothed a little, for the chart. */
  loss: [number, number][];
  /** `null` until the last step is done. */
  score: Score | null;
}

export function startTraining(model: ModelId, how: Augment, total: number): Training {
  return { model, how, total, learner: newLearner(NETS[model], 3), loss: [], score: null };
}

/** Does up to `batches` steps, and after the last one the exam. */
export function trainOn(training: Training, batches: number): Training {
  const net = NETS[training.model];
  let { learner } = training;
  const loss = [...training.loss];
  for (let i = 0; i < batches && learner.step < training.total; i++) {
    const result = trainBatch(net, learner, batchAt(learner.step, training.how), RATE);
    learner = result.learner;
    const before = loss.at(-1)?.[1] ?? result.loss;
    loss.push([learner.step, 0.9 * before + 0.1 * result.loss]);
  }
  return { ...training, learner, loss, score: learner.step >= training.total ? evaluate(net, learner.weights) : null };
}

// --- The learner's own drawing --------------------------------------------------------------

/** How far the ink reaches, or `null` for an empty pad. */
function inkBox(img: Img): { x0: number; x1: number; y0: number; y1: number } | null {
  let box: { x0: number; x1: number; y0: number; y1: number } | null = null;
  img.data.forEach((value, index) => {
    if (value < 0.3) return;
    const x = index % img.w;
    const y = Math.floor(index / img.w);
    box = box === null ? { x0: x, x1: x, y0: y, y1: y } : { x0: Math.min(box.x0, x), x1: Math.max(box.x1, x), y0: Math.min(box.y0, y), y1: Math.max(box.y1, y) };
  });
  return box;
}

/** Whole pixels from the middle of the picture to the middle of the ink. */
export function offCentre(img: Img): { dx: number; dy: number } {
  const box = inkBox(img);
  if (!box) return { dx: 0, dy: 0 };
  const away = (low: number, high: number) => Math.round((low + high + 1) / 2 - SIZE / 2);
  return { dx: away(box.x0, box.x1), dy: away(box.y0, box.y1) };
}

export function centred(img: Img): Img {
  const { dx, dy } = offCentre(img);
  return shiftImg(img, -dx, -dy);
}

/** Moves the drawing as long as no ink would leave the pad. */
export function nudge(img: Img, dx: number, dy: number): Img {
  const box = inkBox(img);
  if (!box || box.x0 + dx < 0 || box.x1 + dx >= img.w || box.y0 + dy < 0 || box.y1 + dy >= img.h) return img;
  return shiftImg(img, dx, dy);
}

export interface Reading {
  chances: Float64Array;
  glyph: Glyph;
  chance: number;
}

/** What the trained model makes of a drawing. */
export function read(training: Training, img: Img): Reading {
  const chances = NETS[training.model].predict(training.learner.weights, img.data);
  const top = best(chances);
  return { chances, glyph: GLYPHS[top], chance: chances[top] };
}

/** Pixels that carry the answer: how the score of the winning sign depends on each one, times the pixel itself. Scaled to -1..1. */
export function saliency(training: Training, img: Img): Img {
  const { glyph } = read(training, img);
  const gradient = NETS[training.model].pixelGradient(training.learner.weights, img.data, GLYPHS.indexOf(glyph));
  const product = gradient.map((value, index) => value * img.data[index]);
  const top = product.reduce((most, value) => Math.max(most, Math.abs(value)), 1e-9);
  return { w: SIZE, h: SIZE, data: product.map((value) => value / top) };
}

/** What the first layer passes on for a drawing: six maps of a CNN, or what the linear model holds as a template for each sign. */
export function insides(training: Training, img: Img): Img[] {
  const net = NETS[training.model];
  const { weights } = training.learner;
  const maps = training.model === 'cnn' ? net.maps(weights, img.data) : GLYPHS.map((_, k) => weights.slice(k * SIZE * SIZE, (k + 1) * SIZE * SIZE));
  const top = maps.reduce((most, map) => map.reduce((a, b) => Math.max(a, Math.abs(b)), most), 1e-9);
  return maps.map((map) => ({ w: SIZE, h: SIZE, data: map.map((value) => value / top) }));
}
