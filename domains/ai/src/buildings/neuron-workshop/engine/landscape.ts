import { Optimizer, type OptimizerKind } from './net';

/** Loss surfaces with two parameters, so that a whole training run can be drawn on a map. */

export type SurfaceId = 'ravine' | 'valleys' | 'saddle';
export const SURFACES: readonly SurfaceId[] = ['ravine', 'valleys', 'saddle'];

export interface Surface {
  /** The map shows -REACH..REACH on both axes. */
  height(x: number, y: number): number;
  gradient(x: number, y: number): readonly [number, number];
  /** The lowest point there is. */
  best: readonly [number, number];
  start: readonly [number, number];
}

export const REACH = 2;

/** Newton's method on the slope of the valley floor, for the exact bottom. */
function bottom(x: number): number {
  for (let i = 0; i < 40; i++) x -= (4 * x * (x * x - 1) + 0.3) / (12 * x * x - 4);
  return x;
}

export const surface: Record<SurfaceId, Surface> = {
  /** 100 times steeper across than along. */
  ravine: {
    height: (x, y) => 0.5 * (x * x + 100 * y * y),
    gradient: (x, y) => [x, 100 * y],
    best: [0, 0],
    start: [-1.8, 0.6],
  },
  /** A shallow valley on the right, a deeper one on the left. */
  valleys: {
    height: (x, y) => (x * x - 1) ** 2 + 0.3 * x + y * y + 0.4,
    gradient: (x, y) => [4 * x * (x * x - 1) + 0.3, 2 * y],
    best: [bottom(-1), 0],
    start: [1.7, 1.2],
  },
  /** Flat in the middle: uphill to the sides, downhill to the front and the back. */
  saddle: {
    height: (x, y) => x * x - y * y + 0.25 * y ** 4 + 1,
    gradient: (x, y) => [2 * x, -2 * y + y ** 3],
    best: [0, Math.SQRT2],
    start: [-1.6, 0.001],
  },
};

export interface Walk {
  path: (readonly [number, number])[];
  /** `lost`: it left the map for good. `there`: at the lowest point. `resting`: it stopped somewhere else. `walking`: out of steps. */
  end: 'there' | 'resting' | 'lost' | 'walking';
}

export const MAX_STEPS = 200;

/** Close enough to a bottom to call it reached: the height is within this of the lowest. */
const NEAR = 0.01;

export function walk(id: SurfaceId, kind: OptimizerKind, rate: number, start: readonly [number, number], limit = MAX_STEPS): Walk {
  const { height, gradient, best } = surface[id];
  const at = Float64Array.from(start);
  const optimizer = new Optimizer(kind, 2);
  const path: [number, number][] = [[at[0], at[1]]];
  // The saddle has two equally deep ends, so what counts is the height, not the place.
  const low = height(best[0], best[1]) + NEAR;
  for (let step = 0; step < limit; step++) {
    const before: [number, number] = [at[0], at[1]];
    const slope = gradient(at[0], at[1]);
    optimizer.step(at, slope, rate);
    path.push([at[0], at[1]]);
    if (Math.hypot(at[0], at[1]) > 6 || !Number.isFinite(at[0] + at[1])) return { path, end: 'lost' };
    const moved = Math.hypot(at[0] - before[0], at[1] - before[1]);
    const flat = Math.hypot(...gradient(at[0], at[1]));
    // Momentum may pass through a bottom at speed; it has arrived when it is low and slow.
    if (height(at[0], at[1]) < low && moved < 0.05) return { path, end: 'there' };
    if (moved < 1e-4 && flat < 1e-3) return { path, end: 'resting' };
  }
  return { path, end: 'walking' };
}
