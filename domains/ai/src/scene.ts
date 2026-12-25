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

/**
 * AI Laboratory: the model core hums at the centre under a floating orb.
 * Around it: an archive of knowledge, an observatory mapping meaning into
 * space, a studio for prompts, a control centre for agents, a dock where tools
 * plug in and a forge where a model is reshaped.
 */
export const scene: IslandScene = {
  base: {
    radius: 8.8,
    style: 'rock',
    top: '#3a2456',
    topAccent: '#4d2f70',
    side: '#2f2752',
    depth: 8,
    lobes: [[0.05, 5, 0.8], [0.035, 3, 2.2]],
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

    // Crystal gardens.
    { type: 'tree', at: [6.4, -0.6], kind: 'crystal', color: MAGENTA },
    { type: 'tree', at: [7.0, 0.4], kind: 'crystal', color: LILAC, size: 0.8 },
    { type: 'tree', at: [-6.6, 3.6], kind: 'crystal', color: CYAN },
    { type: 'tree', at: [-2.0, -7.2], kind: 'crystal', color: LILAC },
    { type: 'tree', at: [2.4, -7.4], kind: 'crystal', color: MAGENTA, size: 0.7 },
    { type: 'tree', at: [-2.6, 6.6], kind: 'crystal', color: LILAC, size: 0.8 },
    { type: 'orb', at: [6.2, -5.2], z: 1.6, r: 0.4, color: CYAN },
    { type: 'rock', at: [-7.4, -2.8], size: 0.8, color: SHELL },
    { type: 'rock', at: [3.6, 6.6], size: 0.7, color: SHELL },
  ],
};
