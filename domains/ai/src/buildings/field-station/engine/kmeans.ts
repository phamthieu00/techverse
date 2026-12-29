import type { Random } from '../../../bench';

/** k-means after Lloyd: every point joins its nearest centre, every centre moves to the middle of its points, repeat. */

export type Point = readonly [number, number];

const squared = (a: Point, b: Point) => (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2;

export function assign(points: readonly Point[], centres: readonly Point[]): number[] {
  return points.map((point) => centres.reduce((best, centre, i) => (squared(point, centre) < squared(point, centres[best]) ? i : best), 0));
}

/** A centre without points stays where it is. */
export function recentre(points: readonly Point[], groups: readonly number[], centres: readonly Point[]): Point[] {
  return centres.map((centre, i) => {
    const own = points.filter((_, p) => groups[p] === i);
    return own.length === 0 ? centre : [own.reduce((sum, p) => sum + p[0], 0) / own.length, own.reduce((sum, p) => sum + p[1], 0) / own.length];
  });
}

/** Sum of squared distances from every point to its centre: what k-means makes smaller with every move. */
export function inertiaOf(points: readonly Point[], groups: readonly number[], centres: readonly Point[]): number {
  return points.reduce((sum, point, i) => sum + squared(point, centres[groups[i]]), 0);
}

export interface Grouping {
  centres: Point[];
  groups: number[];
  inertia: number;
  rounds: number;
}

export function converge(points: readonly Point[], start: readonly Point[], mostRounds = 100): Grouping {
  let centres = [...start];
  let groups = assign(points, centres);
  let rounds = 0;
  while (rounds < mostRounds) {
    rounds++;
    centres = recentre(points, groups, centres);
    const next = assign(points, centres);
    const same = next.every((group, i) => group === groups[i]);
    groups = next;
    if (same) break;
  }
  return { centres, groups, inertia: inertiaOf(points, groups, centres), rounds };
}

/** k-means++: each further centre is a point drawn with a chance in proportion to its squared distance from the centres so far. */
export function spreadCentres(points: readonly Point[], k: number, random: Random): Point[] {
  const centres = [points[random.int(points.length)]];
  while (centres.length < k) {
    centres.push(points[random.weighted(points.map((point) => Math.min(...centres.map((centre) => squared(point, centre)))))]);
  }
  return centres;
}

/** The best of several starts, by inertia. */
export function bestGrouping(points: readonly Point[], k: number, random: Random, starts = 10): Grouping {
  return Array.from({ length: starts }, () => converge(points, spreadCentres(points, k, random))).reduce((best, next) => (next.inertia < best.inertia ? next : best));
}

/**
 * Mean silhouette. For each point: a is its mean distance to its own group, b to the nearest other group,
 * and the score is (b − a) / max(a, b). A point alone in its group scores 0.
 */
export function silhouette(points: readonly Point[], groups: readonly number[]): number {
  const names = [...new Set(groups)];
  if (names.length < 2) return 0;
  const sizes = new Map(names.map((name) => [name, groups.filter((group) => group === name).length]));
  const total = points.reduce((sum, point, i) => {
    const far = new Map(names.map((name) => [name, 0]));
    points.forEach((other, j) => far.set(groups[j], (far.get(groups[j]) ?? 0) + Math.sqrt(squared(point, other))));
    const own = groups[i];
    const size = sizes.get(own) ?? 0;
    if (size < 2) return sum;
    const a = (far.get(own) ?? 0) / (size - 1);
    const b = Math.min(...names.filter((name) => name !== own).map((name) => (far.get(name) ?? 0) / (sizes.get(name) ?? 1)));
    return sum + (b - a) / Math.max(a, b);
  }, 0);
  return total / points.length;
}

/** How much of the variation in one column the groups account for: 0 is nothing, 1 is everything. */
export function explained(values: readonly number[], groups: readonly number[]): number {
  const mean = values.reduce((a, b) => a + b, 0) / values.length;
  const total = values.reduce((sum, value) => sum + (value - mean) ** 2, 0);
  const within = [...new Set(groups)].reduce((sum, name) => {
    const own = values.filter((_, i) => groups[i] === name);
    const middle = own.reduce((a, b) => a + b, 0) / own.length;
    return sum + own.reduce((part, value) => part + (value - middle) ** 2, 0);
  }, 0);
  return total === 0 ? 0 : 1 - within / total;
}
