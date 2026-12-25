import type { IslandScene, ScenePart } from '@techverse/domain-contracts';

const EMBER = '#ff6b6b';
const GOLD = '#ffc857';
const WALL = '#8a4a52';
const WALL_DARK = '#6e3a46';
const WALL_LIGHT = '#b0646a';
const IRON = '#3a3350';

const wall = (at: [number, number], size: [number, number, number], site = 'perimeter-gate'): ScenePart => ({
  type: 'box',
  site,
  at,
  size,
  color: WALL,
  roof: { kind: 'crenel', color: WALL_LIGHT },
});

const tower = (at: [number, number], site = 'perimeter-gate', h = 2.4): ScenePart => ({
  type: 'cyl',
  site,
  at,
  r: 0.6,
  h,
  color: WALL_DARK,
  cap: { kind: 'cone', color: EMBER, height: 1.0 },
});

/**
 * Security Fortress: one way in. A perimeter wall and gate, then the identity
 * gatehouse where every request is questioned, with the vault, the armoury
 * and the encryption chamber safe behind them.
 */
export const scene: IslandScene = {
  base: {
    radius: 8.8,
    style: 'rock',
    top: '#4a2c3e',
    topAccent: '#5e3548',
    side: '#3d2a4f',
    depth: 8,
    lobes: [[0.035, 4, 0.2], [0.02, 8, 0.7]],
  },
  parts: [
    // The only road in: perimeter gate → identity gatehouse → vault.
    { type: 'cable', points: [[1.2, 7.0], [0.9, 5.0], [0.6, 2.6], [0.2, -1.0]], color: GOLD, width: 2.4, flow: true },
    { type: 'cable', points: [[-0.8, 1.4], [-3.6, -1.6]], color: GOLD, width: 1.6, flow: true },
    { type: 'cable', points: [[1.9, 1.2], [4.0, 0.2]], color: GOLD, width: 1.6, flow: true },

    // Back walls (drawn first: they stand behind everything).
    wall([-6.0, -6.2], [11.6, 0.5, 1.3]),
    wall([-6.2, -5.7], [0.5, 10.6, 1.3]),
    tower([-6.0, -6.0]),
    tower([5.8, -6.0]),

    // TLS Chamber.
    { type: 'box', site: 'tls-chamber', at: [-5.2, -4.8], size: [2.6, 2.6, 1.5], color: '#5a4a8a', roof: { kind: 'dome', color: '#9a86e0', height: 1.3 }, windows: { rows: 1, cols: 2, color: '#c4b5ff' } },
    { type: 'beacon', site: 'tls-chamber', at: [-3.9, -3.5], z: 2.9, color: '#c4b5ff' },

    // Secrets Vault.
    { type: 'box', site: 'secrets-vault', at: [-1.4, -4.6], size: [3.0, 2.6, 1.7], color: IRON, windows: { rows: 1, cols: 1, color: GOLD }, door: true },
    { type: 'cyl', site: 'secrets-vault', at: [0.1, -3.3], z: 1.7, r: 1.0, h: 0.5, color: '#4c4466', bands: 1, bandColor: GOLD, cap: { kind: 'dome', color: GOLD, height: 0.7 } },

    // Container Ramparts.
    wall([3.0, -4.9], [2.8, 0.6, 1.0], 'container-ramparts'),
    { type: 'stack', site: 'container-ramparts', at: [3.2, -4.0], cols: 2, rows: 2, levels: 2, colors: [EMBER, GOLD, '#7c8cff'] },
    { type: 'beacon', site: 'container-ramparts', at: [5.5, -4.6], z: 1.45, color: EMBER },

    // IAM Armory.
    { type: 'box', site: 'iam-armory', at: [3.6, -1.2], size: [2.4, 2.2, 1.5], color: '#7a4a3a', roof: { kind: 'gable', color: '#c9703a', height: 1.0 }, windows: { rows: 1, cols: 2, color: GOLD }, door: true },
    { type: 'flag', site: 'iam-armory', at: [4.8, -0.1], z: 2.5, color: GOLD },

    // OWASP Proving Ground.
    { type: 'ground', site: 'owasp-proving-ground', shape: [[-5.4, -0.8], [-2.6, -0.6], [-2.0, 1.8], [-3.4, 3.6], [-5.4, 3.0]], color: '#3a2233' },
    { type: 'box', site: 'owasp-proving-ground', at: [-4.9, -0.2], size: [0.5, 0.5, 0.9], color: '#c9c2d8' },
    { type: 'box', site: 'owasp-proving-ground', at: [-3.4, 0.4], size: [0.5, 0.5, 0.6], color: '#c9c2d8' },
    { type: 'box', site: 'owasp-proving-ground', at: [-4.4, 1.6], size: [0.5, 0.5, 1.2], color: '#c9c2d8' },
    { type: 'flag', site: 'owasp-proving-ground', at: [-3.0, 2.4], color: EMBER },

    // Identity Gatehouse.
    { type: 'box', site: 'identity-gatehouse', at: [-0.7, 0.6], size: [2.8, 1.8, 2.0], color: '#9c5560', roof: { kind: 'crenel', color: '#c97a80' }, windows: { rows: 1, cols: 2, color: GOLD }, door: true },
    { type: 'cyl', site: 'identity-gatehouse', at: [-0.9, 2.6], r: 0.6, h: 3.0, color: WALL_DARK, cap: { kind: 'cone', color: GOLD, height: 1.1 } },
    { type: 'cyl', site: 'identity-gatehouse', at: [2.3, 0.6], r: 0.6, h: 3.0, color: WALL_DARK, cap: { kind: 'cone', color: GOLD, height: 1.1 } },
    { type: 'flag', site: 'identity-gatehouse', at: [2.3, 0.6], z: 4.1, color: GOLD },

    // Crypto Workshop: a cipher drum on the roof, tall enough to be seen over the front wall.
    { type: 'box', site: 'crypto-workshop', at: [-4.5, 3.4], size: [1.7, 1.2, 1.9], color: '#3f4a78', windows: { rows: 2, cols: 2, color: '#8be0d4' } },
    { type: 'cyl', site: 'crypto-workshop', at: [-3.5, 4.0], z: 1.9, r: 0.48, h: 0.7, color: '#56639c', bands: 3, bandColor: GOLD, cap: { kind: 'dome', color: '#8be0d4', height: 0.4 } },
    { type: 'orb', site: 'crypto-workshop', at: [-3.5, 4.0], z: 3.3, r: 0.18, color: '#8be0d4' },
    { type: 'chimney', site: 'crypto-workshop', at: [-4.25, 4.15], z: 1.9, h: 0.7, color: WALL_DARK, smoke: true },

    // Front walls and the perimeter gate.
    wall([5.6, -5.7], [0.5, 10.6, 1.3]),
    wall([-5.7, 4.9], [5.4, 0.5, 1.3]),
    wall([2.6, 4.9], [3.0, 0.5, 1.3]),
    tower([-6.0, 5.1]),
    tower([5.8, 5.1]),
    { type: 'box', site: 'perimeter-gate', at: [-0.3, 4.5], size: [2.9, 1.2, 2.2], color: WALL_DARK, roof: { kind: 'crenel', color: WALL_LIGHT }, door: true },
    { type: 'beacon', site: 'perimeter-gate', at: [-0.1, 5.5], z: 2.65, color: '#ff9a3d' },
    { type: 'beacon', site: 'perimeter-gate', at: [2.4, 5.5], z: 2.65, color: '#ff9a3d' },

    // Outside the walls.
    { type: 'mast', at: [6.8, 0.6], h: 2.6, color: '#e8d8e0', signal: EMBER },
    { type: 'tree', at: [-2.4, 6.6], kind: 'pine', color: '#4a3550' },
    { type: 'tree', at: [4.2, 6.4], kind: 'pine', color: '#4a3550', size: 0.8 },
    { type: 'rock', at: [-7.2, 0.4], size: 0.9, color: IRON },
    { type: 'rock', at: [7.0, -2.6], size: 0.8, color: IRON },
    { type: 'rock', at: [0.4, -7.4], size: 0.7, color: IRON },
  ],
};
