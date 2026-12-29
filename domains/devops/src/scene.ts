import type { IslandScene, ScenePart } from '@techverse/domain-contracts';

const AMBER = '#ff9a3d';
const GOLD = '#ffd166';
const STEEL = '#4f5880';
const STEEL_DARK = '#3b4264';
const BRICK = '#a8553f';
const KUBE = '#4f7dff';
const CONTAINERS = [AMBER, '#4fd1ff', GOLD, '#ff6b6b', '#7df9c9'];

const belt = (points: [number, number][]): ScenePart => ({ type: 'cable', points, color: AMBER, width: 2.2, flow: true });

const ring = (cx: number, cy: number, radius: number, count: number, turn = 0): [number, number][] =>
  Array.from({ length: count }, (_, index) => {
    const angle = turn + (index * 2 * Math.PI) / count;
    return [cx + radius * Math.cos(angle), cy + radius * Math.sin(angle)];
  });

/** Cluster Harbor: a control plane ringed by six worker nodes. */
const CLUSTER: [number, number] = [-0.9, 4.2];
const workers: ScenePart[] = ring(CLUSTER[0], CLUSTER[1], 1.75, 6, 0.5).map(([x, y]) => ({
  type: 'box',
  site: 'cluster-harbor',
  at: [x - 0.35, y - 0.35],
  size: [0.7, 0.7, 0.7],
  color: '#35509c',
  windows: { rows: 1, cols: 1, color: '#9fc0ff' },
}));

/** The foundry's sawtooth roofline: three sheds side by side. */
const sheds: ScenePart[] = [-3.7, -2.0, -0.3].map((x) => ({
  type: 'box',
  site: 'pipeline-foundry',
  at: [x, -6.6],
  size: [1.7, 3.3, 1.7],
  color: STEEL,
  roof: { kind: 'gable', color: '#c9703a', height: 0.9 },
  windows: { rows: 1, cols: 2, color: GOLD },
}));

/**
 * DevOps Kingdom: a forge where commits are struck, a foundry whose conveyor
 * belts carry builds to the container yard, a cluster harbour and the control
 * towers that watch it all.
 */
export const scene: IslandScene = {
  base: {
    radius: 9,
    style: 'rock',
    top: '#3b3656',
    topAccent: '#4c446f',
    side: '#4a3560',
    depth: 7,
    lobes: [[0.05, 3, 0.4], [0.03, 5, 1.3]],
  },
  parts: [
    // Conveyor belts: forge → foundry → yard → harbour, and out to the hall.
    belt([[-5.0, -2.4], [-3.6, -3.0], [-2.0, -3.1]]),
    belt([[-1.2, -3.1], [-2.8, 0.0], [-4.6, 1.4]]),
    belt([[-4.0, 2.4], [-2.6, 3.4]]),
    belt([[1.2, -3.1], [2.2, -1.6], [3.2, -0.9]]),
    belt([[4.3, -4.9], [4.2, -1.0]]),
    belt([[0.9, 4.9], [2.0, 5.3]]),
    belt([[4.4, 5.0], [4.9, 4.7]]),

    // Git Forge.
    { type: 'box', site: 'git-forge', at: [-7.2, -4.4], size: [2.5, 2.2, 1.5], color: BRICK, roof: { kind: 'hip', color: '#d9785a', height: 1.0 }, windows: { rows: 1, cols: 2, color: AMBER }, door: true },
    { type: 'chimney', site: 'git-forge', at: [-5.5, -4.0], z: 1.5, h: 1.5, color: '#6b4a4a', smoke: true },
    { type: 'box', site: 'git-forge', at: [-6.7, -1.7], size: [1.1, 0.8, 0.6], color: STEEL_DARK, screen: AMBER },

    // Pipeline Foundry.
    ...sheds,
    { type: 'chimney', site: 'pipeline-foundry', at: [-3.0, -6.2], z: 1.7, h: 2.2, color: '#5f5470', smoke: true },
    { type: 'chimney', site: 'pipeline-foundry', at: [-1.2, -6.2], z: 1.7, h: 1.8, color: '#5f5470', smoke: true },
    { type: 'cyl', site: 'pipeline-foundry', at: [2.0, -5.5], r: 0.62, h: 1.7, color: '#6a5a7c', bands: 2, bandColor: AMBER, cap: { kind: 'dome', color: '#8a7a9c', height: 0.4 } },

    // GitOps Tower.
    { type: 'box', site: 'gitops-tower', at: [3.7, -6.5], size: [1.3, 1.3, 3.4], color: '#4a5a9c', windows: { rows: 4, cols: 1, color: GOLD } },
    { type: 'box', site: 'gitops-tower', at: [3.45, -6.75], z: 3.4, size: [1.8, 1.8, 0.7], color: '#2c3360', windows: { rows: 1, cols: 3, color: '#7df9c9' } },
    { type: 'mast', site: 'gitops-tower', at: [4.35, -5.85], z: 4.1, h: 1.1, color: '#cfd8ff', signal: '#7df9c9' },

    // Observability Tower.
    { type: 'box', site: 'observability-tower', at: [5.4, -3.5], size: [1.5, 1.2, 1.0], color: STEEL_DARK, screen: GOLD },
    { type: 'mast', site: 'observability-tower', at: [6.9, -1.9], h: 3.6, color: '#cfd8ff', signal: GOLD },
    { type: 'dish', site: 'observability-tower', at: [6.1, -0.6], size: 1.0, color: '#e8ecff' },

    // Terraform Hall, with the next piece of infrastructure going up beside it.
    { type: 'box', site: 'terraform-hall', at: [2.7, -0.9], size: [2.8, 2.0, 1.4], color: '#5b4bb5', roof: { kind: 'gable', color: '#8b7bff', height: 0.9 }, windows: { rows: 1, cols: 3 }, door: true },
    { type: 'box', site: 'terraform-hall', at: [4.3, 1.8], size: [1.1, 1.1, 0.45], color: STEEL },
    { type: 'box', site: 'terraform-hall', at: [4.4, 1.9], z: 0.45, size: [0.9, 0.9, 0.45], color: '#8b7bff' },
    { type: 'crane', site: 'terraform-hall', at: [6.0, 1.4], h: 2.7, reach: 1.9, color: GOLD },

    // Ansible Yard: a workshop in the middle of the island, wired to a row of servers in front of it.
    { type: 'box', site: 'ansible-yard', at: [-1.2, -1.9], size: [2.2, 1.4, 1.0], color: '#7a3b4a', roof: { kind: 'hip', color: '#ff6b6b', height: 0.7 }, windows: { rows: 1, cols: 2, color: GOLD }, door: true },
    ...[-1.5, -0.4, 0.7].flatMap((x): ScenePart[] => [
      { type: 'cable', site: 'ansible-yard', points: [[-0.1, -0.5], [x + 0.35, 0.3]], color: '#ff6b6b', width: 1.6, flow: true },
      { type: 'box', site: 'ansible-yard', at: [x, 0.3], size: [0.7, 0.6, 0.9], color: STEEL_DARK, windows: { rows: 3, cols: 1, color: '#7df9c9' } },
    ]),

    // Cluster Harbor.
    { type: 'ground', site: 'cluster-harbor', shape: ring(CLUSTER[0], CLUSTER[1], 2.5, 7, 0.2), color: '#263a78' },
    { type: 'cyl', site: 'cluster-harbor', at: CLUSTER, r: 0.75, h: 1.1, color: KUBE, cap: { kind: 'dome', color: '#9fc0ff', height: 0.5 } },
    { type: 'beacon', site: 'cluster-harbor', at: CLUSTER, z: 1.75, color: '#bcd3ff' },
    ...workers,

    // Container Yard.
    { type: 'stack', site: 'container-yard', at: [-7.4, 0.4], cols: 3, rows: 2, levels: 3, colors: CONTAINERS },
    { type: 'stack', site: 'container-yard', at: [-5.8, 3.4], cols: 2, rows: 2, levels: 2, colors: [...CONTAINERS].reverse() },
    { type: 'crane', site: 'container-yard', at: [-4.6, 0.4], h: 3.0, reach: 2.2, color: AMBER },

    // Command Deck: a workshop bench for the whole crew, with its console on the front.
    { type: 'box', site: 'ops-bench', at: [2.0, 4.6], size: [2.4, 1.6, 0.9], color: '#3a4a86', windows: { rows: 1, cols: 3, color: '#7df9c9' }, door: true },
    { type: 'box', site: 'ops-bench', at: [2.3, 4.8], z: 0.9, size: [1.5, 1.1, 0.7], color: '#2c3360', screen: '#7df9c9' },
    { type: 'mast', site: 'ops-bench', at: [4.1, 4.9], z: 0.9, h: 1.3, color: '#cfd8ff', signal: '#7df9c9' },

    // Production Ops Room: dark windows, bright screens, and a red light that means somebody is awake.
    { type: 'box', site: 'ops-room', at: [4.8, 3.3], size: [2.0, 1.6, 1.5], color: '#2a2745', screen: '#ff6b6b' },
    { type: 'box', site: 'ops-room', at: [5.0, 3.5], z: 1.5, size: [1.2, 1.0, 0.6], color: STEEL_DARK, windows: { rows: 1, cols: 2, color: '#ff8f6b' } },
    { type: 'dish', site: 'ops-room', at: [6.5, 3.7], z: 1.5, size: 0.7, color: '#e8ecff' },
    { type: 'beacon', site: 'ops-room', at: [5.6, 4.0], z: 2.3, color: '#ff4f6d' },

    // System Assembly Hall: a room full of racks, and beside it the same system in a cloud, joined by one cable.
    { type: 'cable', site: 'assembly-hall', points: [[1.6, 7.5], [2.7, 7.4]], color: GOLD, width: 2, flow: true },
    { type: 'box', site: 'assembly-hall', at: [-0.4, 6.8], size: [2.0, 1.2, 1.0], color: STEEL, windows: { rows: 3, cols: 4, color: GOLD }, screen: GOLD },
    { type: 'box', site: 'assembly-hall', at: [-0.2, 6.95], z: 1.0, size: [0.7, 0.7, 0.35], color: STEEL_DARK },
    { type: 'cyl', site: 'assembly-hall', at: [2.9, 7.3], r: 0.42, h: 0.7, color: '#4a5a9c', bands: 1, bandColor: '#4fd1ff' },
    { type: 'cloud', site: 'assembly-hall', at: [2.9, 7.3], z: 1.0, size: 0.95, color: '#dfe8ff' },

    // Tanks, sheds and scrap.
    { type: 'cyl', at: [5.3, 6.1], r: 0.42, h: 0.8, color: '#6a5a7c', bands: 2, bandColor: AMBER },
    { type: 'rock', at: [7.4, 3.2], size: 0.8, color: STEEL },
    { type: 'rock', at: [-7.7, -1.4], size: 0.7, color: STEEL },
    { type: 'rock', at: [-3.4, 6.6], size: 0.6, color: STEEL_DARK },
  ],
};
