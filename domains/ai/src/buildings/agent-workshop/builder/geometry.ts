import { PORTS, type Block, type Flow, type Place, type Places } from './flow';
import { BLOCK, BOARD } from './patterns';

/** Where things are on the board, in its own pixels. */

export const GRID = 10;

export function heightOf(block: Block): number {
  return PORTS[block.type].length > 2 ? 92 : BLOCK.height;
}

export function exitPoint(place: Place, block: Block, port: string): Place {
  const ports = PORTS[block.type];
  return { x: place.x + BLOCK.width, y: place.y + (heightOf(block) * (ports.indexOf(port) + 1)) / (ports.length + 1) };
}

export function entryPoint(place: Place, block: Block): Place {
  return { x: place.x, y: place.y + heightOf(block) / 2 };
}

export type Curve = readonly [Place, Place, Place, Place];

/** Forward wires swing gently. A wire that leads back runs in an arc below the blocks. */
export function curve(from: Place, to: Place): Curve {
  if (to.x >= from.x) {
    const reach = Math.max(24, (to.x - from.x) / 2);
    return [from, { x: from.x + reach, y: from.y }, { x: to.x - reach, y: to.y }, to];
  }
  const low = Math.min(BOARD.height + 20, Math.max(from.y, to.y) + 105);
  return [from, { x: from.x + 70, y: low }, { x: to.x - 70, y: low }, to];
}

export const pathOf = ([a, b, c, d]: Curve) => `M ${a.x} ${a.y} C ${b.x} ${b.y}, ${c.x} ${c.y}, ${d.x} ${d.y}`;

export function pointAt([a, b, c, d]: Curve, t: number): Place {
  const u = 1 - t;
  const mix = (axis: 'x' | 'y') => u ** 3 * a[axis] + 3 * u * u * t * b[axis] + 3 * u * t * t * c[axis] + t ** 3 * d[axis];
  return { x: mix('x'), y: mix('y') };
}

export function clampPlace(place: Place, block: Block): Place {
  const snap = (value: number, most: number) => Math.min(most, Math.max(0, Math.round(value / GRID) * GRID));
  return { x: snap(place.x, BOARD.width - BLOCK.width), y: snap(place.y, BOARD.height - heightOf(block)) };
}

/** The first spot where a new block covers no other one; the middle of the board comes first. */
export function freePlace(flow: Flow, places: Places, block: Block): Place {
  const spots: Place[] = [];
  for (let y = 10; y <= BOARD.height - heightOf(block); y += 20) for (let x = 170; x <= BOARD.width - BLOCK.width; x += 20) spots.push({ x, y });
  const far = ({ x, y }: Place) => Math.hypot(x - BOARD.width / 2 + BLOCK.width / 2, y - BOARD.height / 2 + BLOCK.height / 2);
  const free = spots.filter((spot) =>
    flow.blocks.every((other) => {
      const at = places[other.id];
      return !at || spot.x >= at.x + BLOCK.width + 14 || at.x >= spot.x + BLOCK.width + 14 || spot.y >= at.y + heightOf(other) + 10 || at.y >= spot.y + heightOf(block) + 10;
    }),
  );
  return free.reduce((best, spot) => (far(spot) < far(best) ? spot : best), free[0] ?? { x: 170, y: 10 });
}
