import { L, type LocalizedText } from '@techverse/i18n';
import { drawGlyph, drawLine, PLAIN, SIZE } from './glyphs';
import { blank, convolve, maxPool, outputSize, peak, receptiveField, relu, type Img } from './image';

/** A tiny vision system set by hand: up to two layers of one kernel each, and pictures that test what it reacts to. */

export type Kernel = readonly number[];

export interface Layer {
  kernel: Kernel;
  stride: 1 | 2;
  /** Max pooling 2×2 after ReLU. */
  pool: boolean;
}

export interface Stage {
  /** Convolution before ReLU, then after it, then after pooling (the same map where there is no pooling). */
  raw: Img;
  active: Img;
  out: Img;
}

export function runLayers(img: Img, layers: readonly Layer[]): Stage[] {
  const stages: Stage[] = [];
  let input = img;
  for (const { kernel, stride, pool } of layers) {
    const raw = convolve(input, kernel, { stride });
    const active = relu(raw);
    const out = pool ? maxPool(active, 2) : active;
    stages.push({ raw, active, out });
    input = out;
  }
  return stages;
}

/** The strongest answer anywhere in the last map. */
export function answer(img: Img, layers: readonly Layer[]): number {
  return peak(runLayers(img, layers).at(-1)!.out);
}

/** Side of the last map for the 16×16 picture. */
export function mapSide(layers: readonly Layer[]): number {
  return layers.reduce((side, { stride, pool }) => {
    const after = outputSize(side, 3, 0, stride);
    return pool ? outputSize(after, 2, 0, 2) : after;
  }, SIZE);
}

/** How many pixels of the picture, along one side, a single output number can see. */
export function fieldOf(layers: readonly Layer[]): number {
  return receptiveField(layers.flatMap(({ stride, pool }) => [{ size: 3, stride }, ...(pool ? [{ size: 2, stride: 2 }] : [])]));
}

export const KERNELS: readonly { id: string; name: LocalizedText; kernel: Kernel }[] = [
  { id: 'copy', name: L('Copy', 'Giữ nguyên'), kernel: [0, 0, 0, 0, 1, 0, 0, 0, 0] },
  { id: 'sum', name: L('Sum of nine (blur)', 'Tổng chín ô (làm mờ)'), kernel: [1, 1, 1, 1, 1, 1, 1, 1, 1] },
  { id: 'sobel', name: L('Sobel, light to the right', 'Sobel, sáng về bên phải'), kernel: [-1, 0, 1, -2, 0, 2, -1, 0, 1] },
  { id: 'upright', name: L('Upright line', 'Nét đứng'), kernel: [-1, 2, -1, -1, 2, -1, -1, 2, -1] },
  { id: 'diagonal', name: L('Diagonal line', 'Nét chéo'), kernel: [2, -1, -1, -1, 2, -1, -1, -1, 2] },
  { id: 'sharpen', name: L('Sharpen', 'Làm nét'), kernel: [0, -1, 0, -1, 5, -1, 0, -1, 0] },
];

// --- Pictures to look at --------------------------------------------------------------------

const DARK = 0.2;
const LIGHT = 0.8;

const paintRect = (img: Img, x0: number, y0: number, x1: number, y1: number, value: number) => {
  for (let y = Math.max(0, y0); y < Math.min(img.h, y1); y++) for (let x = Math.max(0, x0); x < Math.min(img.w, x1); x++) img.data[y * img.w + x] = value;
  return img;
};

export const PICTURES: readonly { id: string; name: LocalizedText; draw: () => Img }[] = [
  {
    id: 'house',
    name: L('A house', 'Ngôi nhà'),
    draw: () => {
      const img = paintRect(blank(SIZE, SIZE, 0.15), 0, 13, 16, 16, 0.4);
      paintRect(img, 4, 7, 12, 13, 0.8);
      paintRect(img, 7, 10, 9, 13, 0.25);
      drawLine(img, [3, 7.2], [8, 2.5], 0.7, 0.95);
      drawLine(img, [8, 2.5], [13, 7.2], 0.7, 0.95);
      return paintRect(img, 13, 2, 15, 4, 1);
    },
  },
  {
    id: 'lines',
    name: L('Upright and level lines', 'Nét đứng và nét ngang'),
    draw: () => {
      const img = blank(SIZE, SIZE, DARK);
      paintRect(img, 3, 1, 4, 8, LIGHT);
      paintRect(img, 7, 3, 8, 6, LIGHT);
      paintRect(img, 1, 11, 9, 12, LIGHT);
      paintRect(img, 10, 14, 13, 15, LIGHT);
      return paintRect(img, 12, 2, 13, 11, LIGHT);
    },
  },
  { id: 'spots', name: L('Spots', 'Các đốm'), draw: () => [[3, 3], [8, 5], [12, 2], [5, 10], [11, 12]].reduce((img, [x, y], i) => paintRect(img, x, y, x + (i % 2) + 1, y + (i % 2) + 1, LIGHT), blank(SIZE, SIZE, DARK)) },
  { id: 'ring', name: L('A ring', 'Vòng tròn'), draw: () => drawGlyph('ring', { ...PLAIN, radius: 5.5 }) },
  { id: 'cross', name: L('A cross', 'Dấu nhân'), draw: () => drawGlyph('cross', { ...PLAIN, radius: 5.5 }) },
  { id: 'dark', name: L('Empty and dark', 'Trống và tối'), draw: () => blank(SIZE, SIZE, DARK) },
];

// --- Pictures that test the system ----------------------------------------------------------

/** Edges and lines at many places, because a detector has to work wherever the thing is. */
const EDGE_AT = [5, 6, 7, 8, 9, 10];
const upright = (x: number) => paintRect(blank(SIZE, SIZE, DARK), x, 0, SIZE, SIZE, LIGHT);
const level = (y: number) => paintRect(blank(SIZE, SIZE, DARK), 0, y, SIZE, SIZE, LIGHT);
/** Light above a diagonal that falls to the right, or with `rising` above one that rises. */
const slanted = (shift: number, rising: boolean): Img => {
  const img = blank(SIZE, SIZE, DARK);
  for (let y = 0; y < SIZE; y++) for (let x = 0; x < SIZE; x++) if ((rising ? SIZE - 1 - x : x) >= y + shift) img.data[y * SIZE + x] = LIGHT;
  return img;
};
const inverse = (img: Img): Img => ({ ...img, data: img.data.map((value) => DARK + LIGHT - value) });
const line = (x: number, y: number, length: number) => paintRect(blank(SIZE, SIZE, DARK), x, y, x + 1, y + length, LIGHT);

const TESTS = {
  upright: EDGE_AT.flatMap((x) => [upright(x), inverse(upright(x))]),
  level: EDGE_AT.flatMap((y) => [level(y), inverse(level(y))]),
  slanted: [-2, -1, 0, 1, 2].flatMap((shift) => [false, true].flatMap((rising) => [slanted(shift, rising), inverse(slanted(shift, rising))])),
  flat: [blank(SIZE, SIZE, DARK), blank(SIZE, SIZE, 0.5), blank(SIZE, SIZE, 1)],
  spot: EDGE_AT.map((x) => paintRect(blank(SIZE, SIZE, DARK), x, 7, x + 1, 8, LIGHT)),
  short: EDGE_AT.flatMap((x) => [5, 6, 7].map((y) => line(x, y, 3))),
  long: EDGE_AT.flatMap((x) => [2, 3, 4].map((y) => line(x, y, 9))),
  through: EDGE_AT.map((x) => line(x, 0, SIZE)),
} as const;

interface Probe {
  /** Strongest and weakest answer over all places that were tried. */
  most: number;
  least: number;
}

export function probe(kind: keyof typeof TESTS, layers: readonly Layer[]): Probe {
  const answers = TESTS[kind].map((img) => answer(img, layers));
  return { most: Math.max(...answers), least: Math.min(...answers) };
}

/** Everything the goals and the table on the bench ask. */
export function probeAll(layers: readonly Layer[]): Record<keyof typeof TESTS, Probe> {
  return Object.fromEntries(Object.keys(TESTS).map((kind) => [kind, probe(kind as keyof typeof TESTS, layers)])) as Record<keyof typeof TESTS, Probe>;
}

export type TestKind = keyof typeof TESTS;
/** One example of each test, to show beside its result. */
export const TEST_PICTURE: Record<TestKind, Img> = { upright: upright(8), level: level(8), slanted: slanted(0, true), flat: blank(SIZE, SIZE, 0.5), spot: TESTS.spot[2], short: line(8, 6, 3), long: line(8, 3, 9), through: line(8, 0, SIZE) };
