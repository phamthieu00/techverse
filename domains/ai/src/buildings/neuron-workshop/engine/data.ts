import { random } from '../../../bench/random';

/** Points on a plane with two classes, drawn from known shapes, so that right and wrong are never in doubt. */

export interface Point {
  x: number;
  y: number;
  label: 0 | 1;
}

export type Shape = 'halves' | 'rings' | 'corners' | 'spirals';
export const SHAPES: readonly Shape[] = ['halves', 'rings', 'corners', 'spirals'];

/** `noise` moves every point; the plane reaches from -1 to 1 on both axes. */
export function sample(shape: Shape, count: number, noise: number, seed: number): Point[] {
  const source = random(seed);
  return Array.from({ length: count }, (_, index) => {
    const label = (index % 2) as 0 | 1;
    let x: number;
    let y: number;
    if (shape === 'halves') {
      // Two clouds on either side of a slanted line.
      const side = label ? 1 : -1;
      x = side * 0.42 + source.normal() * 0.17;
      y = side * 0.3 + source.normal() * 0.17;
    } else if (shape === 'rings') {
      const radius = label ? 0.62 + source.next() * 0.28 : source.next() * 0.38;
      const angle = source.next() * 2 * Math.PI;
      x = radius * Math.cos(angle);
      y = radius * Math.sin(angle);
    } else if (shape === 'corners') {
      // Opposite corners belong together: neither axis alone says anything.
      const right = source.next() < 0.5 ? 1 : -1;
      const top = label ? -right : right;
      x = right * (0.12 + source.next() * 0.78);
      y = top * (0.12 + source.next() * 0.78);
    } else {
      const along = source.next();
      const radius = 0.08 + along * 0.85;
      const angle = along * 1.6 * 2 * Math.PI + (label ? Math.PI : 0);
      x = radius * Math.sin(angle);
      y = radius * Math.cos(angle);
    }
    return { x: x + source.normal() * noise, y: y + source.normal() * noise, label };
  });
}

/** Ready-made combinations of the two coordinates, for a network that is not allowed to find them itself. */
export type Feature = 'x' | 'y' | 'xx' | 'yy' | 'xy';
export const FEATURES: readonly Feature[] = ['x', 'y', 'xx', 'yy', 'xy'];

export const featureOf: Record<Feature, (x: number, y: number) => number> = {
  x: (x) => x,
  y: (_, y) => y,
  xx: (x) => x * x,
  yy: (_, y) => y * y,
  xy: (x, y) => x * y,
};
