import { L, type LocalizedText } from '@techverse/i18n';
import type { Random } from '../../bench';
import { blank, type Img } from './image';

/** Six signs drawn in code. The classifier learns to read them, the diffusion studio learns to paint them. */

export const SIZE = 16;

export const GLYPHS = ['ring', 'cross', 'triangle', 'square', 'left', 'right'] as const;
export type Glyph = (typeof GLYPHS)[number];

export const GLYPH_NAME: Record<Glyph, LocalizedText> = {
  ring: L('ring', 'vòng tròn'),
  cross: L('cross', 'dấu nhân'),
  triangle: L('triangle', 'tam giác'),
  square: L('square', 'hình vuông'),
  left: L('left arrow', 'mũi tên trái'),
  right: L('right arrow', 'mũi tên phải'),
};

/** x and y. */
export type Point = readonly [number, number];
type Stroke = readonly Point[];

const circle: Stroke = Array.from({ length: 21 }, (_, i) => [Math.cos((i / 20) * 2 * Math.PI) * 0.95, Math.sin((i / 20) * 2 * Math.PI) * 0.95] as const);

/** Strokes in a square from -1 to 1, y pointing down. */
const STROKES: Record<Glyph, readonly Stroke[]> = {
  ring: [circle],
  cross: [
    [[-0.9, -0.9], [0.9, 0.9]],
    [[0.9, -0.9], [-0.9, 0.9]],
  ],
  triangle: [[[0, -1], [1, 0.8], [-1, 0.8], [0, -1]]],
  square: [[[-0.9, -0.9], [0.9, -0.9], [0.9, 0.9], [-0.9, 0.9], [-0.9, -0.9]]],
  left: [
    [[1, 0], [-1, 0]],
    [[-0.1, -0.85], [-1, 0], [-0.1, 0.85]],
  ],
  right: [
    [[-1, 0], [1, 0]],
    [[0.1, -0.85], [1, 0], [0.1, 0.85]],
  ],
};

export interface Pose {
  /** Pixels from the centre of the sign to its edge. */
  radius: number;
  /** Radians, clockwise. */
  turn: number;
  dx: number;
  dy: number;
  /** Half the width of the line, in pixels. */
  half: number;
}

export const PLAIN: Pose = { radius: 4.2, turn: 0, dx: 0, dy: 0, half: 0.8 };

function distance(px: number, py: number, [ax, ay]: Point, [bx, by]: Point): number {
  const vx = bx - ax;
  const vy = by - ay;
  const length = vx * vx + vy * vy;
  const along = length === 0 ? 0 : Math.min(1, Math.max(0, ((px - ax) * vx + (py - ay) * vy) / length));
  return Math.hypot(px - ax - along * vx, py - ay - along * vy);
}

/** Calls `touch` for every pixel near a line, with the share of it that the line covers. Coordinates are pixels; pixel 0 reaches from 0 to 1. */
function alongLine(img: Img, from: Point, to: Point, half: number, touch: (index: number, cover: number) => void): void {
  const reach = half + 1;
  const x0 = Math.max(0, Math.floor(Math.min(from[0], to[0]) - reach));
  const x1 = Math.min(img.w - 1, Math.ceil(Math.max(from[0], to[0]) + reach));
  const y0 = Math.max(0, Math.floor(Math.min(from[1], to[1]) - reach));
  const y1 = Math.min(img.h - 1, Math.ceil(Math.max(from[1], to[1]) + reach));
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const cover = Math.min(1, half + 0.5 - distance(x + 0.5, y + 0.5, from, to));
      if (cover > 0) touch(y * img.w + x, cover);
    }
  }
}

/** Draws a line with a soft edge into `img`, keeping what is brighter. */
export function drawLine(img: Img, from: Point, to: Point, half: number, value = 1): void {
  alongLine(img, from, to, half, (index, cover) => {
    img.data[index] = Math.max(img.data[index], cover * value);
  });
}

/** A new picture with a brush stroke that covers what was there, light or dark. */
export function brush(img: Img, from: Point, to: Point, half: number, value: number): Img {
  const out: Img = { ...img, data: img.data.slice() };
  alongLine(out, from, to, half, (index, cover) => {
    out.data[index] += (value - out.data[index]) * cover;
  });
  return out;
}

export function drawGlyph(glyph: Glyph, pose: Pose = PLAIN, size = SIZE): Img {
  const img = blank(size);
  const sin = Math.sin(pose.turn);
  const cos = Math.cos(pose.turn);
  const place = ([x, y]: Point): Point => [size / 2 + pose.dx + pose.radius * (x * cos - y * sin), size / 2 + pose.dy + pose.radius * (x * sin + y * cos)];
  for (const stroke of STROKES[glyph]) {
    for (let i = 1; i < stroke.length; i++) drawLine(img, place(stroke[i - 1]), place(stroke[i]), pose.half);
  }
  return img;
}

/** No two hands draw alike: size, slant and thickness vary, and the centre by less than half a pixel. */
export function somePose(source: Random): Pose {
  const between = (low: number, high: number) => low + (high - low) * source.next();
  return { radius: between(3.4, 4.8), turn: between(-0.16, 0.16), dx: between(-0.4, 0.4), dy: between(-0.4, 0.4), half: between(0.6, 1.1) };
}
