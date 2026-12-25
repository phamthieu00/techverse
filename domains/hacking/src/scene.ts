import type { IslandScene, ScenePart } from '@techverse/domain-contracts';

const NEON = '#e3ff4f';
const RED = '#ff4f6d';
const BLUE = '#4f9bff';
const SCREEN = '#9dff6a';
const STEEL = '#3b3f63';
const DARK = '#23264a';
const PLANK = '#6d5847';

/** One flight of the Root Stairs: each block is higher and further back than the last. */
const step = (index: number): ScenePart => ({
  type: 'box',
  site: 'root-stairs',
  at: [1.4 + index * 0.95, -3.4 - index * 0.55],
  size: [0.95, 2.2, 0.55 + index * 0.62],
  color: index === 4 ? '#7a5a2a' : STEEL,
});

/**
 * Hacking Island: a workshop where things are broken on purpose. Attackers
 * arrive by the pier and the dock on the left; the watchtower on the right
 * sees them coming. The Hacker Room in the middle is wired to everything.
 */
export const scene: IslandScene = {
  base: {
    radius: 8.8,
    style: 'rock',
    top: '#1f2747',
    topAccent: '#2b3560',
    side: '#1a1f42',
    depth: 7.5,
    lobes: [[0.05, 3, 1.1], [0.03, 5, 0.4], [0.02, 9, 2.0]],
  },
  parts: [
    // Everything is wired to the Hacker Room: red lines carry attacks in, blue ones carry evidence out.
    { type: 'cable', points: [[-5.0, -4.6], [-2.6, -2.4], [-0.6, -0.6]], color: RED, width: 1.8, flow: true },
    { type: 'cable', points: [[-5.2, 2.0], [-3.0, 1.4], [-1.0, 0.8]], color: RED, width: 1.8, flow: true },
    { type: 'cable', points: [[-2.6, 6.2], [-1.4, 4.2], [-0.4, 2.2]], color: RED, width: 1.8, flow: true },
    { type: 'cable', points: [[2.2, 0.4], [4.4, 0.2]], color: NEON, width: 1.8, flow: true },
    { type: 'cable', points: [[1.0, -0.8], [2.0, -2.6]], color: NEON, width: 1.8, flow: true },
    { type: 'cable', points: [[1.6, 1.8], [3.2, 3.6], [4.0, 4.6]], color: BLUE, width: 2.2, flow: true },

    // Scout Tower: tall, thin, and all eyes.
    { type: 'cyl', site: 'scout-tower', at: [-4.9, -4.7], r: 1.0, h: 0.6, color: DARK },
    { type: 'cyl', site: 'scout-tower', at: [-4.9, -4.7], z: 0.6, r: 0.55, h: 2.9, color: STEEL, bands: 3, bandColor: NEON },
    { type: 'box', site: 'scout-tower', at: [-5.6, -5.4], z: 3.5, size: [1.4, 1.4, 0.7], color: DARK, windows: { rows: 1, cols: 3, color: NEON }, roof: { kind: 'hip', color: STEEL, height: 0.5 } },
    { type: 'mast', site: 'scout-tower', at: [-4.9, -4.7], z: 4.7, h: 1.6, color: '#c9cdf0', signal: NEON },
    { type: 'dish', site: 'scout-tower', at: [-3.4, -5.4], size: 0.9, color: '#c9cdf0' },

    // Root Stairs: five steps to the throne.
    step(4),
    step(3),
    step(2),
    step(1),
    step(0),
    { type: 'flag', site: 'root-stairs', at: [5.7, -4.6], z: 3.05, color: NEON },
    { type: 'beacon', site: 'root-stairs', at: [5.4, -5.2], z: 3.1, color: '#ffd166' },

    // Breach Dock: cargo that was never declared.
    { type: 'ground', site: 'breach-dock', shape: [[-7.0, 0.4], [-4.0, 0.6], [-3.8, 3.2], [-6.4, 3.8]], color: '#2f2a45' },
    { type: 'stack', site: 'breach-dock', at: [-6.2, 0.9], cols: 2, rows: 2, levels: 2, colors: [RED, STEEL, '#8a5bff'] },
    { type: 'crane', site: 'breach-dock', at: [-4.4, 3.0], h: 2.8, reach: 2.0, color: RED },

    // Hacker Room: windows on the front, a wall of light inside.
    { type: 'box', site: 'hacker-room', at: [-1.6, -1.4], size: [3.8, 3.4, 1.7], color: DARK, windows: { rows: 1, cols: 4, color: SCREEN }, screen: SCREEN, door: true },
    { type: 'box', site: 'hacker-room', at: [-1.0, -0.8], z: 1.7, size: [2.0, 1.8, 0.9], color: STEEL, windows: { rows: 1, cols: 3, color: NEON } },
    { type: 'mast', site: 'hacker-room', at: [1.7, -0.9], z: 1.7, h: 1.7, color: '#c9cdf0', signal: SCREEN },
    { type: 'dish', site: 'hacker-room', at: [1.5, 1.2], z: 1.7, size: 0.7, color: '#c9cdf0' },
    { type: 'orb', site: 'hacker-room', at: [0, 0.1], z: 3.2, r: 0.36, color: NEON },

    // Password Forge.
    { type: 'box', site: 'password-forge', at: [4.6, -0.9], size: [2.2, 2.0, 1.3], color: '#5b3a3f', roof: { kind: 'gable', color: '#8a4a3a', height: 0.9 }, windows: { rows: 1, cols: 2, color: '#ff9a3d' }, door: true },
    { type: 'chimney', site: 'password-forge', at: [6.4, -0.5], h: 2.9, color: '#6a4a4c', smoke: true },
    { type: 'orb', site: 'password-forge', at: [4.5, 1.6], z: 0.4, r: 0.3, color: '#ff9a3d' },

    // Phishing Pier: planks over the water, one hut, one very long line.
    { type: 'ground', shape: [[-4.6, 5.0], [-1.0, 5.6], [-1.6, 8.2], [-4.4, 7.8]], color: '#1b3f6e', water: true },
    { type: 'box', site: 'phishing-pier', at: [-3.2, 4.8], size: [0.9, 3.0, 0.22], color: PLANK },
    { type: 'box', site: 'phishing-pier', at: [-3.5, 4.4], z: 0.1, size: [1.5, 1.2, 1.0], color: '#4c5a8a', roof: { kind: 'gable', color: RED, height: 0.6 }, windows: { rows: 1, cols: 1, color: '#ffd166' } },
    { type: 'mast', site: 'phishing-pier', at: [-2.7, 7.4], z: 0.2, h: 1.5, color: '#c9cdf0' },
    { type: 'beacon', site: 'phishing-pier', at: [-2.7, 7.4], z: 1.8, color: RED },

    // Directory Keep: a wall in front, a tower behind, and one gold flag on top.
    { type: 'cyl', site: 'directory-keep', at: [0.2, 4.7], r: 0.42, h: 1.7, color: '#4c5a8a', cap: { kind: 'cone', color: BLUE, height: 0.6 } },
    { type: 'box', site: 'directory-keep', at: [0.5, 4.5], size: [1.7, 1.5, 1.1], color: STEEL, roof: { kind: 'crenel', color: '#4c5a8a' }, windows: { rows: 1, cols: 2, color: '#ffd166' }, door: true },
    { type: 'box', site: 'directory-keep', at: [0.9, 4.8], z: 1.1, size: [0.8, 0.8, 0.9], color: '#4c5a8a', roof: { kind: 'crenel', color: STEEL }, windows: { rows: 1, cols: 1, color: '#ffd166' } },
    { type: 'cyl', site: 'directory-keep', at: [2.2, 6.0], r: 0.42, h: 1.5, color: '#4c5a8a', cap: { kind: 'cone', color: BLUE, height: 0.6 } },
    { type: 'flag', site: 'directory-keep', at: [1.3, 5.2], z: 2.2, color: '#ffd166' },

    // Night Watch: the light that never goes out.
    { type: 'cyl', site: 'night-watch', at: [4.3, 5.0], r: 1.05, h: 0.5, color: DARK },
    { type: 'cyl', site: 'night-watch', at: [4.3, 5.0], z: 0.5, r: 0.7, h: 2.6, color: '#d5dcff', bands: 2, bandColor: BLUE, cap: { kind: 'dome', color: BLUE, height: 0.7 } },
    { type: 'beacon', site: 'night-watch', at: [4.3, 5.0], z: 3.3, color: BLUE, beam: true },
    { type: 'box', site: 'night-watch', at: [5.2, 4.0], size: [1.2, 1.2, 0.8], color: STEEL, screen: BLUE },

    // Scrub and scrap.
    { type: 'tree', at: [-6.8, -1.8], kind: 'pine', color: '#2b4a4a', size: 0.9 },
    { type: 'tree', at: [-6.2, -2.8], kind: 'pine', color: '#2b4a4a' },
    { type: 'tree', at: [0.6, 7.2], kind: 'crystal', color: NEON, size: 0.7 },
    { type: 'tree', at: [7.2, 2.6], kind: 'crystal', color: NEON, size: 0.8 },
    { type: 'rock', at: [-0.8, -7.0], size: 0.9, color: STEEL },
    { type: 'rock', at: [7.4, 1.4], size: 0.7, color: STEEL },
    { type: 'rock', at: [2.6, 7.3], size: 0.6, color: STEEL },
  ],
};
