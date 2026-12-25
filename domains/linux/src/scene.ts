import type { IslandScene, ScenePart } from '@techverse/domain-contracts';

const PHOSPHOR = '#8be36b';
const LIME = '#d6ff7a';
const SLATE = '#3d4a5c';
const SLATE_DARK = '#2e3848';
const MOSS = '#35604a';

const bus = (points: [number, number][]): ScenePart => ({ type: 'cable', points, color: PHOSPHOR, width: 1.6, flow: true });

/** Namespace Vaults: three sealed rooms that cannot see each other. */
const vaults: ScenePart[] = [
  { at: [-7.1, -1.6] as const, color: '#3f7a5a' },
  { at: [-6.0, -0.1] as const, color: '#4a8f6a' },
  { at: [-7.2, 1.2] as const, color: '#57a47a' },
].map(({ at, color }) => ({
  type: 'box',
  site: 'namespace-vaults',
  at,
  size: [1.2, 1.2, 0.9],
  color,
  roof: { kind: 'dome', color: LIME, height: 0.5 },
}));

/** Process Hall's children: forked off the hall, one after another. */
const children: ScenePart[] = [0, 1, 2].map((index) => ({
  type: 'box',
  site: 'process-hall',
  at: [5.4 + index * 0.75, 2.2 - index * 0.2],
  size: [0.55, 0.55, 0.5 + index * 0.25],
  color: '#4a8f6a',
  windows: { rows: 1, cols: 1, color: LIME },
}));

/**
 * Linux Citadel: the kernel keep at the centre, ringed by the buildings that
 * speak to it — the shell at the gate, the filesystem library, the process
 * hall, systemd's clock tower, the storage dockyard and the sealed namespace vaults.
 */
export const scene: IslandScene = {
  base: {
    radius: 8.8,
    style: 'rock',
    top: '#22413a',
    topAccent: '#2c5a48',
    side: '#2f3d4f',
    depth: 7.5,
    lobes: [[0.045, 4, 0.9], [0.03, 6, 0.2]],
  },
  parts: [
    // System-call buses from every building into the keep.
    bus([[-0.4, 4.4], [-0.6, 1.4]]),
    bus([[-4.4, 1.9], [-2.4, 0.2]]),
    bus([[4.2, 1.8], [1.7, 0.1]]),
    bus([[4.0, -4.6], [1.6, -2.6]]),
    bus([[-5.2, -0.6], [-2.6, -1.6]]),
    bus([[-2.4, -5.2], [-1.2, -3.2]]),

    // Kernel Keep.
    { type: 'box', site: 'kernel-keep', at: [-2.6, -3.2], size: [4.2, 4.2, 2.3], color: SLATE, roof: { kind: 'crenel', color: '#56667c' }, windows: { rows: 2, cols: 3, color: PHOSPHOR }, door: true },
    { type: 'cyl', site: 'kernel-keep', at: [-0.5, -1.1], z: 2.3, r: 1.0, h: 2.2, color: SLATE_DARK, bands: 3, bandColor: PHOSPHOR, cap: { kind: 'dome', color: '#56667c', height: 0.7 } },
    { type: 'orb', site: 'kernel-keep', at: [-0.5, -1.1], z: 6.1, r: 0.5, color: PHOSPHOR },
    { type: 'cyl', site: 'kernel-keep', at: [-2.5, -3.1], r: 0.55, h: 3.0, color: SLATE_DARK, cap: { kind: 'cone', color: PHOSPHOR, height: 0.9 } },
    { type: 'cyl', site: 'kernel-keep', at: [1.5, -3.1], r: 0.55, h: 3.0, color: SLATE_DARK, cap: { kind: 'cone', color: PHOSPHOR, height: 0.9 } },
    { type: 'cyl', site: 'kernel-keep', at: [-2.5, 0.9], r: 0.55, h: 3.0, color: SLATE_DARK, cap: { kind: 'cone', color: PHOSPHOR, height: 0.9 } },
    { type: 'cyl', site: 'kernel-keep', at: [1.5, 0.9], r: 0.55, h: 3.0, color: SLATE_DARK, cap: { kind: 'cone', color: PHOSPHOR, height: 0.9 } },

    // Network Barracks.
    { type: 'box', site: 'network-barracks', at: [-4.2, -6.9], size: [3.0, 1.2, 0.9], color: '#44546a', roof: { kind: 'gable', color: '#5d7088', height: 0.5 }, windows: { rows: 1, cols: 4, color: '#4fd1ff' } },
    { type: 'box', site: 'network-barracks', at: [-4.4, -5.3], size: [2.2, 1.0, 0.8], color: '#44546a', roof: { kind: 'gable', color: '#5d7088', height: 0.45 } },
    { type: 'mast', site: 'network-barracks', at: [-0.7, -6.6], h: 2.8, color: '#cfd8ff', signal: '#4fd1ff' },

    // systemd Clockworks.
    { type: 'cyl', site: 'systemd-clockworks', at: [4.6, -5.2], r: 0.85, h: 3.4, color: '#566a52', bands: 4, bandColor: LIME, cap: { kind: 'cone', color: '#2c5a48', height: 1.3 } },
    { type: 'cyl', site: 'systemd-clockworks', at: [3.0, -6.0], r: 0.5, h: 0.5, color: '#8a9a6a', bands: 1, bandColor: SLATE_DARK },
    { type: 'cyl', site: 'systemd-clockworks', at: [6.0, -3.6], r: 0.6, h: 0.4, color: '#8a9a6a', bands: 1, bandColor: SLATE_DARK },
    { type: 'beacon', site: 'systemd-clockworks', at: [4.6, -5.2], z: 2.6, color: LIME },

    // Namespace Vaults.
    { type: 'ground', site: 'namespace-vaults', shape: [[-7.7, -2.2], [-5.3, -2.0], [-4.3, 0.4], [-5.6, 2.9], [-7.8, 2.8]], color: '#1b332e' },
    ...vaults,

    // Filesystem Library: a long hall and a tree of shelves.
    { type: 'box', site: 'filesystem-library', at: [-5.6, 3.4], size: [3.6, 1.8, 1.4], color: '#6b5b45', roof: { kind: 'gable', color: '#a08a5c', height: 0.9 }, windows: { rows: 1, cols: 5, color: '#ffe9a8' }, door: true },
    { type: 'stack', site: 'filesystem-library', at: [-3.6, 5.8], cols: 2, rows: 1, levels: 3, colors: ['#a08a5c', PHOSPHOR, '#ffe9a8'] },

    // Shell Gatehouse: the terminal everyone walks through.
    { type: 'box', site: 'shell-gatehouse', at: [-1.2, 4.6], size: [2.4, 1.6, 1.6], color: '#1c2430', screen: PHOSPHOR },
    { type: 'cyl', site: 'shell-gatehouse', at: [-1.5, 6.5], r: 0.45, h: 2.0, color: SLATE, cap: { kind: 'cone', color: PHOSPHOR, height: 0.7 } },
    { type: 'cyl', site: 'shell-gatehouse', at: [1.5, 4.5], r: 0.45, h: 2.0, color: SLATE, cap: { kind: 'cone', color: PHOSPHOR, height: 0.7 } },

    // Process Hall.
    { type: 'box', site: 'process-hall', at: [3.4, 0.6], size: [2.6, 2.0, 1.5], color: '#3f6a5a', roof: { kind: 'hip', color: '#5fae84', height: 1.0 }, windows: { rows: 1, cols: 3, color: LIME }, door: true },
    { type: 'chimney', site: 'process-hall', at: [5.3, 0.9], z: 1.5, h: 1.2, color: '#4d5c6c', smoke: true },
    ...children,

    // Storage Dockyard: drums of disk platters, a crane and a yard of volumes.
    { type: 'ground', site: 'storage-dockyard', shape: [[2.4, 4.0], [5.3, 3.5], [6.2, 4.5], [5.0, 5.9], [2.7, 6.3]], color: '#243447' },
    { type: 'cyl', site: 'storage-dockyard', at: [3.3, 4.6], r: 0.6, h: 1.5, color: '#51657c', bands: 4, bandColor: '#ffb86b' },
    { type: 'cyl', site: 'storage-dockyard', at: [4.7, 4.3], r: 0.6, h: 1.1, color: '#51657c', bands: 3, bandColor: '#ffb86b' },
    { type: 'crane', site: 'storage-dockyard', at: [3.3, 5.6], h: 1.8, reach: 1.6, color: '#ffb86b' },
    { type: 'stack', site: 'storage-dockyard', at: [4.2, 5.0], cols: 1, rows: 1, levels: 2, colors: ['#ffb86b', '#51657c', LIME] },

    // Terminal pylons and pines.
    { type: 'box', at: [6.4, -1.4], size: [0.8, 0.6, 1.5], color: '#1c2430', screen: PHOSPHOR },
    { type: 'tree', at: [1.7, -6.4], kind: 'pine', color: MOSS },
    { type: 'tree', at: [0.8, -7.2], kind: 'pine', color: MOSS, size: 0.8 },
    { type: 'tree', at: [6.8, 0.4], kind: 'pine', color: MOSS, size: 0.9 },
    { type: 'tree', at: [-6.6, 5.2], kind: 'pine', color: MOSS, size: 0.8 },
    { type: 'tree', at: [0.6, 7.2], kind: 'pine', color: MOSS, size: 0.8 },
    { type: 'rock', at: [-7.4, -4.0], size: 0.9, color: SLATE },
    { type: 'rock', at: [7.0, 3.0], size: 0.7, color: SLATE },
  ],
};
