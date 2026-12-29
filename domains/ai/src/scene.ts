import type { IslandScene, ScenePart } from '@techverse/domain-contracts';

const MAGENTA = '#f472d0';
const LILAC = '#c4a1ff';
const CYAN = '#8ef0ff';
const SHELL = '#3f2f6c';
const SHELL_DARK = '#2e2352';
const PEARL = '#ece6ff';

const synapse = (points: [number, number][], color = LILAC): ScenePart => ({ type: 'cable', points, color, width: 1.6, flow: true });

/** Eval Range: a row of targets, each scored. */
const targets: ScenePart[] = [0, 1, 2, 3].map((index) => ({
  type: 'box',
  site: 'eval-range',
  at: [-0.8 + index * 0.8, 5.6 - index * 0.25],
  size: [0.42, 0.42, 0.5 + (index % 2) * 0.4],
  color: index === 2 ? '#ff6b8b' : '#7df9c9',
}));

const wall = (x: number, y: number, width: number, depth: number): ScenePart => ({ type: 'box', site: 'reward-maze', at: [x, y], size: [width, depth, 0.45], color: '#6a5aa8' });

/** Reward Maze: hedges around a flag. */
const maze: ScenePart[] = [
  { type: 'ground', site: 'reward-maze', shape: [[-0.2, 7.8], [4.4, 7.4], [4.8, 10.6], [0.4, 11.2]], color: '#243a4e' },
  wall(0.3, 8.0, 3.9, 0.2),
  wall(0.3, 8.2, 0.2, 2.6),
  wall(1.1, 8.9, 1.7, 0.2),
  wall(3.4, 8.2, 0.2, 1.5),
  wall(1.1, 9.7, 0.2, 1.1),
  wall(1.9, 9.6, 2.3, 0.2),
  { type: 'flag', site: 'reward-maze', at: [2.6, 10.3], color: '#ffd166' },
  { type: 'orb', site: 'reward-maze', at: [1.6, 10.4], z: 0.3, r: 0.2, color: CYAN },
];

/** Field Station: beds of samples in rows, each row a class. */
const beds: ScenePart[] = [0, 1, 2].flatMap((row): ScenePart[] =>
  [0, 1, 2].map((col) => ({ type: 'tree', site: 'field-station', at: [-8.6 + col * 0.75, 5.9 + row * 0.65], kind: 'round', color: ['#7df9c9', '#ffd166', '#f472d0'][row], size: 0.34 })),
);

/** Transformer Theatre: rows of seats around a lit stage, every seat with a view of all the others. */
const seats: ScenePart[] = [0, 1, 2].map((ring) => ({ type: 'cyl', site: 'transformer-theatre', at: [3.0, -9.6], z: ring * 0.35, r: 2.0 - ring * 0.45, h: 0.35, color: ['#4a3a86', '#5a4798', '#6d58b0'][ring] }));

/**
 * AI Laboratory: the model core hums at the centre under a floating orb.
 * Around it: an archive of knowledge, an observatory mapping meaning into
 * space, a studio for prompts, a control centre for agents, a dock where tools
 * plug in and a forge where a model is reshaped. On the outer ring stand the
 * places where learning itself is studied, the machines, the workshop where
 * agents are built, and a wall that guards the shore.
 */
export const scene: IslandScene = {
  base: {
    radius: 12,
    style: 'rock',
    top: '#3a2456',
    topAccent: '#4d2f70',
    side: '#2f2752',
    depth: 9,
    lobes: [[0.035, 5, 0.8], [0.025, 3, 2.2]],
  },
  parts: [
    // Everything feeds the core.
    synapse([[-4.2, 0.6], [-2.6, -0.4], [-1.4, -1.0]], CYAN),
    synapse([[-3.6, -4.4], [-1.8, -2.6]]),
    synapse([[3.8, -1.4], [1.6, -1.2]], MAGENTA),
    synapse([[-2.2, 4.0], [-0.8, 1.2]]),
    synapse([[4.2, 3.4], [1.4, 0.8]], CYAN),
    synapse([[0.4, 5.0], [0.2, 1.6]], MAGENTA),
    synapse([[0.4, -4.9], [0.2, -3.2]], '#ff9f6b'),
    synapse([[-7.0, -7.2], [-3.4, -4.2], [-1.6, -2.4]], '#7df9c9'),
    synapse([[-2.4, -8.6], [-1.4, -6.0], [-0.6, -3.2]], CYAN),
    synapse([[3.0, -7.6], [2.4, -5.0], [1.0, -2.6]]),
    synapse([[7.6, -4.6], [4.2, -2.2], [1.8, -1.4]], '#7df9c9'),
    synapse([[8.6, 0.4], [4.6, 0.4], [2.0, -0.4]], MAGENTA),
    synapse([[8.0, 5.0], [4.4, 1.0], [1.8, 0.2]], '#ffd166'),
    synapse([[2.2, 7.6], [1.0, 4.0], [0.6, 1.8]], '#ffd166'),
    synapse([[-4.6, 7.4], [-2.8, 3.4], [-1.2, 1.2]], MAGENTA),
    synapse([[-7.6, 3.6], [-4.2, 1.4], [-1.8, 0.2]], '#7df9c9'),

    // LLM Core.
    { type: 'ground', site: 'llm-core', shape: [[-2.4, -1.4], [-1.2, -3.2], [0.8, -3.4], [2.2, -2.0], [2.0, 0.2], [0.6, 1.6], [-1.4, 1.2]], color: '#2a1a44' },
    { type: 'cyl', site: 'llm-core', at: [0.0, -1.0], r: 1.5, h: 1.6, color: SHELL, bands: 3, bandColor: MAGENTA, cap: { kind: 'dome', color: '#6a4aa8', height: 1.1 } },
    { type: 'orb', site: 'llm-core', at: [0.0, -1.0], z: 4.6, r: 0.9, color: MAGENTA },
    { type: 'cyl', site: 'llm-core', at: [-1.9, -2.6], r: 0.35, h: 2.4, color: SHELL_DARK, cap: { kind: 'cone', color: LILAC, height: 0.6 } },
    { type: 'cyl', site: 'llm-core', at: [1.9, 0.6], r: 0.35, h: 2.4, color: SHELL_DARK, cap: { kind: 'cone', color: LILAC, height: 0.6 } },

    // Embedding Observatory.
    { type: 'box', site: 'embedding-observatory', at: [-5.6, -6.0], size: [2.2, 2.2, 1.3], color: SHELL, roof: { kind: 'dome', color: CYAN, height: 1.3 }, windows: { rows: 1, cols: 2, color: CYAN } },
    { type: 'dish', site: 'embedding-observatory', at: [-2.8, -5.8], size: 1.0, color: PEARL },
    { type: 'lattice', site: 'embedding-observatory', at: [-6.4, -3.2], layers: [3, 4, 3], width: 1.8, height: 1.6, color: CYAN },

    // Agent Control Center.
    { type: 'box', site: 'agent-control-center', at: [3.4, -3.4], size: [2.4, 2.0, 1.4], color: '#4a3a86', windows: { rows: 1, cols: 3, color: '#ffe9a8' }, door: true },
    { type: 'cyl', site: 'agent-control-center', at: [5.0, -3.9], z: 1.4, r: 0.6, h: 2.2, color: SHELL_DARK, bands: 2, bandColor: MAGENTA, cap: { kind: 'dome', color: '#6a4aa8', height: 0.5 } },
    { type: 'mast', site: 'agent-control-center', at: [5.0, -3.9], z: 4.1, h: 1.2, color: PEARL, signal: MAGENTA },
    { type: 'lattice', site: 'agent-control-center', at: [2.6, -6.2], layers: [2, 3, 3, 1], width: 2.0, height: 1.5, color: MAGENTA },

    // Tuning Forge: a furnace at the back, its finished adapters stacked beside it.
    { type: 'ground', site: 'tuning-forge', shape: [[-1.0, -7.0], [1.4, -7.2], [2.0, -5.2], [-0.6, -4.8]], color: '#2a1a44' },
    { type: 'box', site: 'tuning-forge', at: [-0.6, -6.8], size: [1.5, 1.4, 1.1], color: '#5b2f63', roof: { kind: 'hip', color: '#ff9f6b', height: 0.6 }, windows: { rows: 1, cols: 2, color: '#ffb36b' }, door: true },
    { type: 'chimney', site: 'tuning-forge', at: [-0.2, -6.5], z: 1.3, h: 1.3, color: '#4a3a70', smoke: true },
    { type: 'stack', site: 'tuning-forge', at: [1.1, -6.0], cols: 1, rows: 1, levels: 2, colors: ['#ff9f6b', LILAC] },
    { type: 'orb', site: 'tuning-forge', at: [0.2, -5.1], z: 0.5, r: 0.28, color: '#ff9f6b' },

    // RAG Archive.
    { type: 'box', site: 'rag-archive', at: [-7.0, -0.4], size: [3.0, 2.2, 1.6], color: '#5a3f8c', roof: { kind: 'gable', color: LILAC, height: 1.0 }, windows: { rows: 1, cols: 4, color: '#ffe9a8' }, door: true },
    { type: 'stack', site: 'rag-archive', at: [-4.6, 2.4], cols: 2, rows: 2, levels: 3, colors: [LILAC, CYAN, MAGENTA, PEARL] },
    { type: 'beacon', site: 'rag-archive', at: [-5.5, 0.7], z: 2.7, color: CYAN },

    // Prompt Studio.
    { type: 'box', site: 'prompt-studio', at: [-3.4, 3.8], size: [2.2, 1.6, 1.3], color: '#241a3e', screen: MAGENTA },
    { type: 'chimney', site: 'prompt-studio', at: [-1.6, 4.1], z: 1.3, h: 0.8, color: '#4a3a70' },

    // MCP Dock.
    { type: 'ground', site: 'mcp-dock', shape: [[3.6, 2.2], [6.6, 1.6], [7.2, 3.6], [5.0, 5.4], [3.2, 4.4]], color: '#1f3a6a', water: true },
    { type: 'box', site: 'mcp-dock', at: [3.4, 1.4], size: [2.8, 0.5, 0.2], color: '#8a7aa8' },
    { type: 'box', site: 'mcp-dock', at: [4.4, 1.9], size: [0.5, 1.8, 0.2], color: '#8a7aa8' },
    { type: 'stack', site: 'mcp-dock', at: [2.2, 2.2], cols: 1, rows: 2, levels: 2, colors: [CYAN, LILAC, '#ffd166'] },
    { type: 'beacon', site: 'mcp-dock', at: [4.65, 3.5], z: 0.4, color: CYAN },

    // Eval Range.
    { type: 'ground', site: 'eval-range', shape: [[-1.4, 4.8], [2.4, 4.2], [2.8, 5.8], [-1.0, 6.8]], color: '#2a1a44' },
    ...targets,
    { type: 'flag', site: 'eval-range', at: [2.2, 5.2], color: '#7df9c9' },

    // LLMOps Tower: the tallest thing on the island, watching all traffic.
    { type: 'box', site: 'llmops-tower', at: [-8.6, -8.4], size: [2.2, 2.2, 0.7], color: SHELL, windows: { rows: 1, cols: 4, color: '#7df9c9' }, door: true },
    { type: 'cyl', site: 'llmops-tower', at: [-7.5, -7.3], z: 0.7, r: 0.75, h: 3.0, color: SHELL_DARK, bands: 4, bandColor: '#7df9c9', cap: { kind: 'dome', color: '#6a4aa8', height: 0.7 } },
    { type: 'mast', site: 'llmops-tower', at: [-7.5, -7.3], z: 4.4, h: 0.8, color: PEARL, signal: '#7df9c9' },

    // Neuron Workshop: a network large enough to read from the shore.
    { type: 'ground', site: 'neuron-workshop', shape: [[-4.6, -10.6], [-1.0, -10.9], [-0.8, -8.6], [-4.4, -8.2]], color: '#2a1a44' },
    { type: 'box', site: 'neuron-workshop', at: [-4.3, -10.4], size: [1.6, 1.5, 1.2], color: '#3b4a96', roof: { kind: 'gable', color: CYAN, height: 0.7 }, windows: { rows: 1, cols: 2, color: '#ffe9a8' }, door: true },
    { type: 'lattice', site: 'neuron-workshop', at: [-1.9, -9.6], layers: [2, 4, 4, 1], width: 2.6, height: 2.3, color: CYAN },

    // Transformer Theatre.
    ...seats,
    { type: 'orb', site: 'transformer-theatre', at: [3.0, -9.6], z: 2.0, r: 0.42, color: '#ffd166' },
    { type: 'mast', site: 'transformer-theatre', at: [1.3, -10.4], h: 2.4, color: PEARL },
    { type: 'mast', site: 'transformer-theatre', at: [4.7, -10.2], h: 2.4, color: PEARL },

    // GPU Hall: a long hall of machines with its cooling.
    { type: 'box', site: 'gpu-hall', at: [6.4, -7.6], size: [3.4, 1.7, 1.3], color: '#2c3a72', windows: { rows: 2, cols: 6, color: '#7df9c9' }, door: true },
    { type: 'cyl', site: 'gpu-hall', at: [7.1, -6.8], z: 1.3, r: 0.38, h: 0.5, color: PEARL, bands: 1, bandColor: CYAN },
    { type: 'cyl', site: 'gpu-hall', at: [8.2, -6.8], z: 1.3, r: 0.38, h: 0.5, color: PEARL, bands: 1, bandColor: CYAN },
    { type: 'chimney', site: 'gpu-hall', at: [9.1, -6.9], z: 1.3, h: 0.9, color: '#4a3a70', smoke: true },
    { type: 'stack', site: 'gpu-hall', at: [6.7, -5.4], cols: 2, rows: 1, levels: 2, colors: ['#7df9c9', LILAC, CYAN] },

    // Agent Workshop: a hall with a crane that puts agents together.
    { type: 'box', site: 'agent-workshop', at: [8.2, -1.6], size: [2.0, 1.9, 1.2], color: '#5b3f8c', roof: { kind: 'hip', color: MAGENTA, height: 0.7 }, windows: { rows: 1, cols: 3, color: '#ffe9a8' }, door: true },
    { type: 'crane', site: 'agent-workshop', at: [9.6, 1.4], h: 2.6, reach: 1.7, color: '#ffd166' },
    { type: 'cyl', site: 'agent-workshop', at: [7.6, 1.3], r: 0.28, h: 0.7, color: PEARL, cap: { kind: 'dome', color: CYAN, height: 0.3 } },
    { type: 'cyl', site: 'agent-workshop', at: [8.5, 1.9], r: 0.28, h: 0.7, color: PEARL, cap: { kind: 'dome', color: MAGENTA, height: 0.3 } },

    // Guardian Wall: the shore side is walled, with a gate that is watched.
    { type: 'cyl', site: 'guardian-wall', at: [9.6, 3.9], r: 0.55, h: 2.0, color: '#4b4488', cap: { kind: 'cone', color: '#ff9f6b', height: 0.8 } },
    { type: 'box', site: 'guardian-wall', at: [8.9, 4.2], size: [0.6, 2.2, 1.1], color: '#5a529c', roof: { kind: 'crenel', color: '#7a70c0' }, door: true },
    { type: 'cyl', site: 'guardian-wall', at: [9.0, 6.6], r: 0.55, h: 2.0, color: '#4b4488', cap: { kind: 'cone', color: '#ff9f6b', height: 0.8 } },
    { type: 'box', site: 'guardian-wall', at: [6.8, 6.8], size: [1.9, 0.6, 1.1], color: '#5a529c', roof: { kind: 'crenel', color: '#7a70c0' } },
    { type: 'cyl', site: 'guardian-wall', at: [6.6, 7.2], r: 0.55, h: 2.0, color: '#4b4488', cap: { kind: 'cone', color: '#ff9f6b', height: 0.8 } },
    { type: 'beacon', site: 'guardian-wall', at: [9.0, 6.6], z: 2.9, color: '#ffd166', beam: true },

    ...maze,

    // Image Atelier: a studio with an easel, and frames drying outside.
    { type: 'box', site: 'image-atelier', at: [-6.0, 7.6], size: [2.2, 1.7, 1.3], color: '#6b3f7e', roof: { kind: 'gable', color: '#ff9f6b', height: 0.8 }, windows: { rows: 1, cols: 3, color: '#ffe9a8' }, door: true },
    { type: 'box', site: 'image-atelier', at: [-3.4, 8.2], size: [1.3, 0.25, 1.1], color: '#241a3e', screen: CYAN },
    { type: 'box', site: 'image-atelier', at: [-3.6, 9.3], size: [0.7, 0.2, 0.7], color: '#ff9f6b' },
    { type: 'box', site: 'image-atelier', at: [-2.6, 9.2], size: [0.7, 0.2, 0.7], color: '#7df9c9' },

    // Field Station: a glass house and its beds.
    { type: 'ground', site: 'field-station', shape: [[-9.4, 5.2], [-6.6, 5.2], [-6.4, 7.6], [-8.6, 7.8]], color: '#2f4a52' },
    { type: 'box', site: 'field-station', at: [-10.4, 2.4], size: [1.8, 1.8, 0.9], color: '#3b6a7a', roof: { kind: 'dome', color: '#7df9c9', height: 0.9 }, windows: { rows: 1, cols: 3, color: '#d7fff0' }, door: true },
    ...beds,

    // Crystal gardens.
    { type: 'tree', at: [6.4, -0.6], kind: 'crystal', color: MAGENTA },
    { type: 'tree', at: [6.9, 0.4], kind: 'crystal', color: LILAC, size: 0.8 },
    { type: 'tree', at: [-6.6, 3.6], kind: 'crystal', color: CYAN },
    { type: 'tree', at: [-10.2, -2.6], kind: 'crystal', color: LILAC },
    { type: 'tree', at: [-10.8, -0.8], kind: 'crystal', color: CYAN, size: 0.8 },
    { type: 'tree', at: [-9.6, -4.2], kind: 'crystal', color: MAGENTA, size: 0.7 },
    { type: 'tree', at: [6.0, -9.4], kind: 'crystal', color: MAGENTA, size: 0.8 },
    { type: 'tree', at: [10.8, -3.2], kind: 'crystal', color: LILAC, size: 0.8 },
    { type: 'tree', at: [-1.2, 9.8], kind: 'crystal', color: LILAC, size: 0.8 },
    { type: 'tree', at: [5.6, 9.0], kind: 'crystal', color: CYAN, size: 0.7 },
    { type: 'orb', at: [6.2, -5.2], z: 1.6, r: 0.4, color: CYAN },
    { type: 'rock', at: [-8.2, -3.6], size: 0.8, color: SHELL },
    { type: 'rock', at: [5.2, 7.4], size: 0.7, color: SHELL },
    { type: 'rock', at: [-10.8, 0.8], size: 0.7, color: SHELL },
  ],
};
