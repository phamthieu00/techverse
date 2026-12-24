import type { IslandBase, ScenePart } from '@techverse/domain-contracts';

/**
 * Isometric projection and geometry helpers. Pure functions only: everything
 * here is deterministic, so the same scene always draws the same island.
 */
export type Point = readonly [number, number];

/** Screen pixels per grid unit along a tile's half-width. */
export const TILE = 24;
/** Screen pixels per grid unit of height. */
export const RISE = 23;
/** A circle of radius r on the ground projects to an ellipse this wide (per r). */
export const ELLIPSE_RX = TILE * Math.SQRT2;

export function project(x: number, y: number, z = 0): Point {
  return [(x - y) * TILE, (x + y) * TILE * 0.5 - z * RISE];
}

const round = (value: number) => Math.round(value * 10) / 10;

/** `points` attribute for a polygon or polyline. */
export function poly(...points: Point[]): string {
  return points.map(([x, y]) => `${round(x)},${round(y)}`).join(' ');
}

// --- Colour ------------------------------------------------------------------

function parseHex(hex: string): [number, number, number] {
  const value = hex.replace('#', '');
  const full = value.length === 3 ? [...value].map((c) => c + c).join('') : value;
  return [0, 2, 4].map((i) => parseInt(full.slice(i, i + 2), 16)) as [number, number, number];
}

export function mix(a: string, b: string, t: number): string {
  const [ar, ag, ab] = parseHex(a);
  const [br, bg, bb] = parseHex(b);
  const channel = (from: number, to: number) =>
    Math.round(from + (to - from) * Math.min(1, Math.max(0, t)))
      .toString(16)
      .padStart(2, '0');
  return `#${channel(ar, br)}${channel(ag, bg)}${channel(ab, bb)}`;
}

/** Twilight shading: shadows fall toward deep indigo, highlights toward pale moonlight. */
const SHADOW = '#0b0d2a';
const LIGHT = '#eef0ff';

export function shade(color: string, amount: number): string {
  return amount < 0 ? mix(color, SHADOW, -amount) : mix(color, LIGHT, amount);
}

// --- Landmass ----------------------------------------------------------------

const DEFAULT_LOBES = [
  [0.09, 2, 0.6],
  [0.06, 3, 2.1],
  [0.035, 5, 4.0],
] as const;

/** The coastline in grid coordinates, as a ring of points around the origin. */
export function landOutline(base: IslandBase, samples = 64): Point[] {
  const [sx, sy] = base.stretch ?? [1, 1];
  const lobes = base.lobes ?? DEFAULT_LOBES;
  return Array.from({ length: samples }, (_, index) => {
    const angle = (index / samples) * Math.PI * 2;
    let radius = base.radius;
    for (const [amplitude, frequency, phase] of lobes) {
      radius += base.radius * amplitude * Math.sin(frequency * angle + phase);
    }
    return [Math.cos(angle) * radius * sx, Math.sin(angle) * radius * sy] as const;
  });
}

/** A closed smooth path through the points (Catmull-Rom converted to Béziers). */
export function closedPath(points: readonly Point[]): string {
  const n = points.length;
  if (n < 3) return '';
  const at = (index: number) => points[((index % n) + n) % n];
  let d = `M${round(at(0)[0])} ${round(at(0)[1])}`;
  for (let i = 0; i < n; i++) {
    const [p0, p1, p2, p3] = [at(i - 1), at(i), at(i + 1), at(i + 2)];
    const c1: Point = [p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6];
    const c2: Point = [p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6];
    d += ` C${round(c1[0])} ${round(c1[1])} ${round(c2[0])} ${round(c2[1])} ${round(p2[0])} ${round(p2[1])}`;
  }
  return `${d} Z`;
}

/**
 * The part of a projected outline that faces the viewer: from its leftmost
 * point to its rightmost point, passing through the bottom.
 */
export function frontEdge(outline: readonly Point[]): Point[] {
  const n = outline.length;
  let left = 0;
  let right = 0;
  outline.forEach(([x], index) => {
    if (x < outline[left][0]) left = index;
    if (x > outline[right][0]) right = index;
  });
  const walk = (step: 1 | -1) => {
    const path: Point[] = [];
    for (let i = left; ; i = (i + step + n) % n) {
      path.push(outline[i]);
      if (i === right) break;
    }
    return path;
  };
  const forward = walk(1);
  const backward = walk(-1);
  const lowest = (path: Point[]) => Math.max(...path.map(([, y]) => y));
  return lowest(forward) >= lowest(backward) ? forward : backward;
}

/**
 * The hanging underside of a floating island: follows the front edge along the
 * top and tapers to a row of stalactites below.
 */
export function cliffPath(front: readonly Point[], depth: number, spikes = 5): string {
  const n = front.length;
  if (n < 2) return '';
  const top = front.map(([x, y]) => `${round(x)} ${round(y)}`).join(' L');
  const bottom: string[] = [];
  for (let i = n - 1; i >= 0; i--) {
    const u = i / (n - 1);
    const taper = Math.pow(Math.sin(Math.PI * u), 0.72);
    // A triangle wave gives pointed rock tips instead of a smooth bowl.
    const wave = Math.abs(((u * spikes + 0.25) % 1) - 0.5) * 2;
    const [x, y] = front[i];
    const inward = (0.5 - u) * depth * 0.45 * taper;
    bottom.push(`${round(x + inward)} ${round(y + depth * taper * (0.55 + 0.45 * wave))}`);
  }
  return `M${top} L${bottom.join(' L')} Z`;
}

// --- Depth sorting -----------------------------------------------------------

export interface Footprint {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  z: number;
}

const around = (at: readonly [number, number], r: number, z = 0): Footprint => ({
  minX: at[0] - r,
  maxX: at[0] + r,
  minY: at[1] - r,
  maxY: at[1] + r,
  z,
});

/** Ground coverage of a solid part; `null` for flat ground decoration. */
export function footprint(part: ScenePart): Footprint | null {
  switch (part.type) {
    case 'ground':
    case 'cable':
      return null;
    case 'box':
      return {
        minX: part.at[0],
        maxX: part.at[0] + part.size[0],
        minY: part.at[1],
        maxY: part.at[1] + part.size[1],
        z: part.z ?? 0,
      };
    case 'cyl':
      return around(part.at, part.r, part.z);
    case 'stack':
      return {
        minX: part.at[0],
        maxX: part.at[0] + part.cols * 1.05,
        minY: part.at[1],
        maxY: part.at[1] + part.rows * 0.55,
        z: 0,
      };
    case 'crane':
      return { minX: part.at[0] - 0.3, maxX: part.at[0] + part.reach, minY: part.at[1] - 0.3, maxY: part.at[1] + 0.3, z: 0 };
    case 'lattice':
      return { minX: part.at[0], maxX: part.at[0] + part.width, minY: part.at[1] - 0.1, maxY: part.at[1] + 0.1, z: part.z ?? 0 };
    case 'cloud':
      return around(part.at, part.size * 0.8, part.z);
    case 'rock':
    case 'dish':
      return around(part.at, part.size * 0.5, 'z' in part ? part.z : 0);
    case 'tree':
      return around(part.at, 0.35);
    case 'orb':
      return around(part.at, part.r, part.z);
    case 'mast':
    case 'chimney':
    case 'beacon':
    case 'flag':
      return around(part.at, 0.25, part.z);
  }
}

/** Is `a` behind `b`, so that `a` must be painted first? `null` when unrelated. */
function behind(a: Footprint, b: Footprint): boolean | null {
  const eps = 1e-6;
  const x = a.maxX <= b.minX + eps ? -1 : b.maxX <= a.minX + eps ? 1 : 0;
  const y = a.maxY <= b.minY + eps ? -1 : b.maxY <= a.minY + eps ? 1 : 0;
  if (x === 0 && y === 0) return a.z === b.z ? null : a.z < b.z;
  if (x <= 0 && y <= 0) return true;
  if (x >= 0 && y >= 0) return false;
  return null;
}

const depthOf = (f: Footprint) => (f.minX + f.maxX + f.minY + f.maxY) / 2 + f.z * 0.01;

/**
 * Painter's order for a scene: flat ground first (as authored), then solids
 * back to front. A topological sort keeps tall neighbours correct where a
 * simple centre-distance sort would not.
 */
export function sortParts(parts: readonly ScenePart[]): ScenePart[] {
  const ground: ScenePart[] = [];
  const solids: { part: ScenePart; fp: Footprint }[] = [];
  for (const part of parts) {
    const fp = footprint(part);
    if (fp) solids.push({ part, fp });
    else ground.push(part);
  }

  const n = solids.length;
  const blockedBy = Array.from({ length: n }, () => new Set<number>());
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      const relation = behind(solids[i].fp, solids[j].fp);
      if (relation === true) blockedBy[j].add(i);
      else if (relation === false) blockedBy[i].add(j);
    }
  }

  const order: ScenePart[] = [];
  const remaining = new Set(solids.map((_, index) => index));
  while (remaining.size > 0) {
    let pick = -1;
    let cyclic = -1;
    for (const index of remaining) {
      const free = [...blockedBy[index]].every((other) => !remaining.has(other));
      if (free && (pick < 0 || depthOf(solids[index].fp) < depthOf(solids[pick].fp))) pick = index;
      if (cyclic < 0 || depthOf(solids[index].fp) < depthOf(solids[cyclic].fp)) cyclic = index;
    }
    // A cycle (three parts in a pinwheel) cannot be ordered exactly; fall back to distance.
    const next = pick >= 0 ? pick : cyclic;
    remaining.delete(next);
    order.push(solids[next].part);
  }
  return [...ground, ...order];
}

/** Height of the highest point of a part, in grid units. Used for bounds and markers. */
export function partTop(part: ScenePart): number {
  switch (part.type) {
    case 'box':
      return (part.z ?? 0) + part.size[2] + (part.roof ? (part.roof.height ?? 0.8) : 0);
    case 'cyl':
      return (part.z ?? 0) + part.h + (part.cap ? (part.cap.height ?? part.r) : 0);
    case 'mast':
    case 'chimney':
      return (part.z ?? 0) + part.h + 0.6;
    case 'crane':
      return part.h + 0.4;
    case 'stack':
      return part.levels * 0.45;
    case 'lattice':
      return (part.z ?? 0) + part.height;
    case 'beacon':
      return part.z + 0.4;
    case 'orb':
      return part.z + part.r;
    case 'dish':
      return (part.z ?? 0) + part.size;
    case 'tree':
      return 1.6 * (part.size ?? 1);
    case 'flag':
      return (part.z ?? 0) + 1.3;
    case 'cloud':
      return (part.z ?? 0) + part.size * 0.5;
    case 'rock':
      return part.size * 0.6;
    case 'ground':
    case 'cable':
      return 0;
  }
}

/** Ground-plane centre of a part, in grid units. */
export function partCentre(part: ScenePart): Point {
  switch (part.type) {
    case 'box':
      return [part.at[0] + part.size[0] / 2, part.at[1] + part.size[1] / 2];
    case 'stack':
      return [part.at[0] + (part.cols * 1.05) / 2, part.at[1] + (part.rows * 0.55) / 2];
    case 'lattice':
      return [part.at[0] + part.width / 2, part.at[1]];
    case 'ground':
    case 'cable': {
      const points = part.type === 'ground' ? part.shape : part.points;
      const sum = points.reduce((acc, [x, y]) => [acc[0] + x, acc[1] + y], [0, 0]);
      return [sum[0] / points.length, sum[1] / points.length];
    }
    default:
      return part.at;
  }
}
