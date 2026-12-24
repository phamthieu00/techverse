/**
 * The declarative vocabulary a domain uses to draw its island. A scene is plain
 * data: the world map renders it with one shared isometric renderer, so a new
 * territory gets a distinct look without writing any drawing code.
 *
 * Coordinates are island-local grid units. `x` runs down-right on screen, `y`
 * down-left, `z` up. (0, 0) is the centre of the landmass.
 */
export type Vec2 = readonly [number, number];
export type Vec3 = readonly [number, number, number];

export interface IslandBase {
  /** Mean radius of the landmass. */
  radius: number;
  /** Coastline irregularity as [amplitude, frequency, phase] sine lobes. */
  lobes?: readonly Vec3[];
  /** Stretch along the grid axes; default [1, 1]. */
  stretch?: Vec2;
  /** `rock` hangs a tapering cliff below; `cloud` rides on cloud puffs. */
  style: 'rock' | 'cloud';
  top: string;
  topAccent: string;
  side: string;
  /** How far the underside hangs, in grid units. */
  depth?: number;
}

interface PartBase {
  /** Parts sharing a `site` form one building: they highlight and are entered together. */
  site?: string;
}

export interface BoxPart extends PartBase {
  type: 'box';
  /** Back corner (smallest x and y). */
  at: Vec2;
  z?: number;
  /** Width (x), depth (y), height (z). */
  size: Vec3;
  color: string;
  roof?: { kind: 'gable' | 'hip' | 'crenel' | 'dome'; color?: string; height?: number };
  windows?: { rows: number; cols: number; color?: string };
  /** A terminal-style display on the left-facing wall. */
  screen?: string;
  door?: boolean;
}

export interface CylinderPart extends PartBase {
  type: 'cyl';
  /** Centre. */
  at: Vec2;
  z?: number;
  r: number;
  h: number;
  color: string;
  cap?: { kind: 'cone' | 'dome'; color?: string; height?: number };
  /** Horizontal bands, as on a tank or a database drum. */
  bands?: number;
  bandColor?: string;
}

export interface MastPart extends PartBase {
  type: 'mast';
  at: Vec2;
  z?: number;
  h: number;
  color: string;
  /** Pulsing rings at the tip: a transmitting tower. */
  signal?: string;
}

export interface DishPart extends PartBase {
  type: 'dish';
  at: Vec2;
  z?: number;
  size: number;
  color: string;
}

export interface TreePart extends PartBase {
  type: 'tree';
  at: Vec2;
  kind: 'pine' | 'round' | 'crystal';
  color: string;
  size?: number;
}

export interface RockPart extends PartBase {
  type: 'rock';
  at: Vec2;
  size: number;
  color: string;
}

/** A yard of shipping containers. */
export interface StackPart extends PartBase {
  type: 'stack';
  at: Vec2;
  cols: number;
  rows: number;
  levels: number;
  colors: readonly string[];
}

export interface CranePart extends PartBase {
  type: 'crane';
  at: Vec2;
  h: number;
  reach: number;
  color: string;
}

export interface ChimneyPart extends PartBase {
  type: 'chimney';
  at: Vec2;
  z?: number;
  h: number;
  color: string;
  smoke?: boolean;
}

/** A light on top of something; `beam` sweeps like a lighthouse. */
export interface BeaconPart extends PartBase {
  type: 'beacon';
  at: Vec2;
  z: number;
  color: string;
  beam?: boolean;
}

/** A glowing sphere: an AI core, a data orb. */
export interface OrbPart extends PartBase {
  type: 'orb';
  at: Vec2;
  z: number;
  r: number;
  color: string;
}

/** A standing lattice of nodes and links: a neural network display. */
export interface LatticePart extends PartBase {
  type: 'lattice';
  at: Vec2;
  z?: number;
  /** Node count per layer, e.g. [3, 4, 4, 2]. */
  layers: readonly number[];
  width: number;
  height: number;
  color: string;
}

export interface CloudPart extends PartBase {
  type: 'cloud';
  at: Vec2;
  z?: number;
  size: number;
  color?: string;
}

/** A flat patch on the ground: water, a paved pad, a field. */
export interface GroundPart extends PartBase {
  type: 'ground';
  shape: readonly Vec2[];
  color: string;
  water?: boolean;
}

/** A line on the ground: fibre, a pipeline, a road. `flow` animates along it. */
export interface CablePart extends PartBase {
  type: 'cable';
  points: readonly Vec2[];
  color: string;
  width?: number;
  flow?: boolean;
}

export interface FlagPart extends PartBase {
  type: 'flag';
  at: Vec2;
  z?: number;
  color: string;
}

export type ScenePart =
  | BoxPart
  | CylinderPart
  | MastPart
  | DishPart
  | TreePart
  | RockPart
  | StackPart
  | CranePart
  | ChimneyPart
  | BeaconPart
  | OrbPart
  | LatticePart
  | CloudPart
  | GroundPart
  | CablePart
  | FlagPart;

export interface IslandScene {
  base: IslandBase;
  parts: readonly ScenePart[];
}

/** Every `site` name used in a scene. Buildings must point at one of these. */
export function sceneSites(scene: IslandScene): Set<string> {
  const sites = new Set<string>();
  for (const part of scene.parts) {
    if (part.site) sites.add(part.site);
  }
  return sites;
}
