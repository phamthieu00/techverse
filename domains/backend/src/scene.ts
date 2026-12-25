import type { IslandScene, ScenePart } from '@techverse/domain-contracts';

const VIOLET = '#a78bfa';
const PINK = '#f0abfc';
const GLASS = '#5a55b0';
const GLASS_DARK = '#423f8c';
const LIT = '#ffe9a8';
const ASPHALT = '#262452';

const road = (points: [number, number][]): ScenePart => ({ type: 'cable', points, color: '#8f88d8', width: 2.6 });
const stream = (points: [number, number][], color = PINK): ScenePart => ({ type: 'cable', points, color, width: 1.6, flow: true });

/** Microservice District: many small towers, each doing one thing. */
const services: ScenePart[] = [
  { at: [3.0, -6.6], h: 1.6, color: '#6a64c8' },
  { at: [4.2, -6.2], h: 2.6, color: '#7d6fe0' },
  { at: [5.4, -5.4], h: 1.9, color: '#5a55b0' },
  { at: [3.4, -5.2], h: 2.2, color: '#8b7bff' },
  { at: [4.6, -4.6], h: 1.3, color: '#6a64c8' },
  { at: [5.8, -3.8], h: 2.4, color: '#7d6fe0' },
].map(({ at, h, color }) => ({
  type: 'box',
  site: 'microservice-district',
  at: at as [number, number],
  size: [0.9, 0.9, h],
  color,
  windows: { rows: Math.max(1, Math.round(h * 1.6)), cols: 2, color: LIT },
}));

/** Kafka Junction: brokers along a track, with records streaming past. */
const brokers: ScenePart[] = [0, 1, 2].map((index) => ({
  type: 'cyl',
  site: 'kafka-junction',
  at: [3.6 + index * 1.2, 3.2 - index * 1.2],
  r: 0.45,
  h: 1.1,
  color: '#3a3460',
  bands: 3,
  bandColor: PINK,
}));

/**
 * Backend City: a skyline. The API exchange faces the avenue; behind it rise
 * the database tower, the microservice district and the design atelier, with
 * the Redis depot and the Kafka junction working the streets.
 */
export const scene: IslandScene = {
  base: {
    radius: 9,
    style: 'rock',
    top: '#2c2a5e',
    topAccent: '#3a377c',
    side: '#3a2f6e',
    depth: 7.5,
    lobes: [[0.045, 3, 1.4], [0.03, 6, 0.3]],
  },
  parts: [
    // Avenues.
    { type: 'ground', shape: [[-6.6, 0.2], [6.4, 0.2], [6.4, 1.2], [-6.6, 1.2]], color: ASPHALT },
    { type: 'ground', shape: [[0.6, -6.6], [1.6, -6.6], [1.6, 6.4], [0.6, 6.4]], color: ASPHALT },
    road([[-6.4, 0.7], [6.2, 0.7]]),
    road([[1.1, -6.4], [1.1, 6.2]]),
    // Calls leaving the exchange: to the cache, the database and the queue.
    stream([[-1.4, 2.2], [-4.0, 2.6]], '#ff8a8a'),
    stream([[-2.0, 1.6], [-3.6, -1.6]], '#7fb6ff'),
    stream([[0.4, 3.4], [3.4, 3.2], [6.2, 0.6]]),

    // PostgreSQL Tower.
    { type: 'cyl', site: 'postgres-tower', at: [-4.2, -3.6], r: 1.15, h: 4.2, color: '#336791', bands: 5, bandColor: '#9fd0ff', cap: { kind: 'dome', color: '#5f9fd0', height: 0.7 } },
    { type: 'cyl', site: 'postgres-tower', at: [-6.2, -2.0], r: 0.6, h: 1.6, color: '#2c5880', bands: 2, bandColor: '#9fd0ff' },
    { type: 'cyl', site: 'postgres-tower', at: [-2.6, -5.6], r: 0.6, h: 2.0, color: '#2c5880', bands: 2, bandColor: '#9fd0ff' },

    // Search Hall: a reading room, and in front of it the drawers of a card catalogue.
    { type: 'ground', site: 'search-hall', shape: [[-2.3, -2.9], [0.3, -2.9], [0.3, -0.1], [-2.3, -0.1]], color: '#231f48' },
    { type: 'box', site: 'search-hall', at: [-2.1, -2.7], size: [2.2, 1.4, 1.2], color: '#2f7f86', windows: { rows: 1, cols: 4, color: LIT } },
    { type: 'box', site: 'search-hall', at: [-1.6, -2.4], z: 1.2, size: [1.2, 0.8, 0.4], color: '#276b72', roof: { kind: 'dome', color: '#7fe3d8', height: 0.6 } },
    { type: 'orb', site: 'search-hall', at: [-1.0, -2.0], z: 2.6, r: 0.22, color: LIT },
    { type: 'stack', site: 'search-hall', at: [-2.0, -0.9], cols: 2, rows: 1, levels: 2, colors: ['#e0b27a', '#c9955b'] },

    // System Design Atelier.
    { type: 'box', site: 'system-design-atelier', at: [-1.6, -6.6], size: [1.7, 1.7, 3.6], color: GLASS, windows: { rows: 5, cols: 2, color: LIT } },
    { type: 'box', site: 'system-design-atelier', at: [-1.3, -6.3], z: 3.6, size: [1.1, 1.1, 1.2], color: GLASS_DARK, roof: { kind: 'dome', color: VIOLET, height: 0.6 } },
    { type: 'lattice', site: 'system-design-atelier', at: [-0.9, -4.4], layers: [2, 3, 2], width: 1.6, height: 1.3, color: PINK },

    // Microservice District.
    ...services,

    // Performance Lab.
    { type: 'box', site: 'performance-lab', at: [3.2, -2.6], size: [2.2, 1.7, 1.3], color: '#34306c', screen: '#7df9c9' },
    { type: 'dish', site: 'performance-lab', at: [5.9, -1.6], size: 0.9, color: '#e8ecff' },
    { type: 'mast', site: 'performance-lab', at: [6.6, -0.6], h: 2.4, color: '#cfd8ff', signal: '#7df9c9' },

    // Redis Depot.
    { type: 'box', site: 'redis-depot', at: [-6.4, 2.2], size: [2.4, 1.6, 1.2], color: '#b83a3a', roof: { kind: 'gable', color: '#e85c5c', height: 0.8 }, windows: { rows: 1, cols: 3, color: LIT }, door: true },
    { type: 'stack', site: 'redis-depot', at: [-5.6, 4.4], cols: 2, rows: 1, levels: 2, colors: ['#e85c5c', '#ff9a8a'] },

    // API Exchange.
    { type: 'box', site: 'api-exchange', at: [-2.8, 1.8], size: [3.2, 2.4, 2.2], color: '#6d5fd8', roof: { kind: 'gable', color: VIOLET, height: 1.1 }, windows: { rows: 2, cols: 4, color: LIT }, door: true },
    { type: 'mast', site: 'api-exchange', at: [-1.2, 3.0], z: 3.3, h: 1.2, color: '#e8ecff', signal: PINK },
    { type: 'box', site: 'api-exchange', at: [-2.4, 4.6], size: [0.7, 0.5, 0.9], color: GLASS_DARK, screen: PINK },

    // Kafka Junction.
    { type: 'ground', site: 'kafka-junction', shape: [[2.6, 2.2], [6.6, -0.4], [7.2, 0.6], [3.6, 4.6]], color: '#231f48' },
    ...brokers,
    { type: 'box', site: 'kafka-junction', at: [2.6, 4.4], size: [1.1, 0.9, 0.8], color: '#3a3460', roof: { kind: 'gable', color: PINK, height: 0.5 } },

    // Street life.
    { type: 'box', at: [2.4, 6.0], size: [1.0, 0.9, 1.4], color: GLASS, windows: { rows: 2, cols: 2, color: LIT } },
    { type: 'box', at: [-0.8, 5.8], size: [0.9, 0.9, 0.9], color: GLASS_DARK, windows: { rows: 1, cols: 2, color: LIT } },
    { type: 'tree', at: [-3.8, 5.6], kind: 'round', color: '#6f6ad0' },
    { type: 'tree', at: [-7.0, 0.6], kind: 'round', color: '#6f6ad0', size: 0.8 },
    { type: 'tree', at: [6.6, 2.6], kind: 'round', color: '#6f6ad0', size: 0.9 },
    { type: 'tree', at: [2.2, -1.0], kind: 'round', color: '#6f6ad0', size: 0.8 },
    { type: 'rock', at: [-7.2, -4.2], size: 0.8, color: '#48447c' },
    { type: 'rock', at: [7.2, -2.8], size: 0.7, color: '#48447c' },
  ],
};
