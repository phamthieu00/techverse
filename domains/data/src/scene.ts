import type { IslandScene, ScenePart } from '@techverse/domain-contracts';

const TEAL = '#2ee6c8';
const AQUA = '#8ef0ff';
const SAND = '#c9b78a';
const TIMBER = '#8a6f52';
const CONCRETE = '#4a6a7a';

const pipe = (points: [number, number][]): ScenePart => ({ type: 'cable', points, color: TEAL, width: 2.2, flow: true });

/** Warehouse Row: three identical halls, one per subject area. */
const warehouses: ScenePart[] = [0, 1, 2].map((index) => ({
  type: 'box',
  site: 'warehouse-row',
  at: [2.6 + index * 1.5, 2.6 - index * 1.5],
  size: [1.3, 2.4, 1.2],
  color: '#3a7f8a',
  roof: { kind: 'gable', color: index === 1 ? AQUA : '#5fc4c0', height: 0.8 },
  windows: { rows: 1, cols: 1, color: '#ffe9a8' },
}));

/** Viz Pavilion: a bar chart you can walk around. */
const bars: ScenePart[] = [0.7, 1.4, 1.0, 1.9, 1.5].map((height, index) => ({
  type: 'box',
  site: 'viz-pavilion',
  at: [-1.6 + index * 0.62, 6.0 - index * 0.2],
  size: [0.46, 0.46, height],
  color: [TEAL, AQUA, '#ffd166', '#ff9a3d', '#c4a1ff'][index],
}));

/**
 * Data Continent: wide and low. Raw data pools in the lake on the west shore,
 * the ETL factory refines it in the middle, and the warehouses, observatory and
 * chart pavilion turn it into answers.
 */
export const scene: IslandScene = {
  base: {
    radius: 9,
    style: 'rock',
    top: '#1d5a5a',
    topAccent: '#26756c',
    side: '#274a66',
    depth: 6.5,
    stretch: [1.12, 0.94],
    lobes: [[0.06, 3, 2.0], [0.035, 5, 0.6]],
  },
  parts: [
    // Pipelines: lake → factory → warehouses → pavilion and observatory.
    pipe([[-4.4, 1.0], [-2.8, -0.4], [-1.6, -1.0]]),
    pipe([[1.2, -0.6], [2.4, 0.8], [3.2, 2.2]]),
    pipe([[3.0, 3.6], [1.2, 5.2], [0.4, 5.6]]),
    pipe([[1.4, -2.2], [3.4, -4.0]]),
    pipe([[-3.4, -4.2], [-1.8, -2.6]]),

    // Data Lake.
    { type: 'ground', site: 'data-lake', shape: [[-8.0, -0.6], [-6.0, -1.8], [-4.2, -0.6], [-3.6, 1.6], [-4.6, 3.8], [-6.6, 4.4], [-8.2, 2.6]], color: '#1c6fa8', water: true },
    { type: 'box', site: 'data-lake', at: [-5.4, 1.0], size: [0.4, 1.8, 0.16], color: TIMBER },
    { type: 'box', site: 'data-lake', at: [-4.2, 3.0], size: [1.2, 1.0, 0.8], color: '#3a7f8a', roof: { kind: 'gable', color: AQUA, height: 0.6 } },
    { type: 'beacon', site: 'data-lake', at: [-6.4, 1.2], z: 0.3, color: AQUA },

    // Airflow Windmill.
    { type: 'cyl', site: 'airflow-windmill', at: [-4.4, -5.0], r: 0.75, h: 2.8, color: SAND, bands: 2, bandColor: TIMBER, cap: { kind: 'cone', color: '#d9785a', height: 1.1 } },
    { type: 'crane', site: 'airflow-windmill', at: [-4.4, -5.0], h: 3.3, reach: 1.7, color: '#f1ead8' },
    { type: 'flag', site: 'airflow-windmill', at: [-4.4, -5.0], z: 3.9, color: TEAL },

    // SQL Academy.
    { type: 'box', site: 'sql-academy', at: [-1.6, -6.8], size: [3.0, 2.0, 1.6], color: '#e3dcc8', roof: { kind: 'gable', color: '#5fc4c0', height: 1.0 }, windows: { rows: 1, cols: 4, color: '#ffe9a8' }, door: true },
    { type: 'cyl', site: 'sql-academy', at: [-1.7, -4.4], r: 0.32, h: 1.5, color: '#f1ead8' },
    { type: 'cyl', site: 'sql-academy', at: [1.5, -4.5], r: 0.32, h: 1.5, color: '#f1ead8' },

    // BigQuery Observatory.
    { type: 'box', site: 'bigquery-observatory', at: [3.6, -6.2], size: [2.2, 2.2, 1.3], color: CONCRETE, roof: { kind: 'dome', color: '#6f9fe8', height: 1.3 }, windows: { rows: 1, cols: 2, color: AQUA } },
    { type: 'dish', site: 'bigquery-observatory', at: [6.4, -4.4], size: 1.1, color: '#e8ecff' },
    { type: 'beacon', site: 'bigquery-observatory', at: [4.7, -5.1], z: 2.7, color: AQUA },

    // ETL Factory.
    { type: 'box', site: 'etl-factory', at: [-1.8, -2.6], size: [1.6, 2.6, 1.7], color: CONCRETE, roof: { kind: 'gable', color: '#3fb8a8', height: 0.9 }, windows: { rows: 1, cols: 2, color: '#ffe9a8' } },
    { type: 'box', site: 'etl-factory', at: [-0.2, -2.6], size: [1.6, 2.6, 1.7], color: CONCRETE, roof: { kind: 'gable', color: '#3fb8a8', height: 0.9 }, windows: { rows: 1, cols: 2, color: '#ffe9a8' }, door: true },
    { type: 'chimney', site: 'etl-factory', at: [-1.2, -2.2], z: 1.7, h: 2.0, color: '#5c7c8c', smoke: true },
    { type: 'cyl', site: 'etl-factory', at: [2.0, -1.4], r: 0.6, h: 1.5, color: '#5c7c8c', bands: 2, bandColor: TEAL, cap: { kind: 'dome', color: '#7fa6b4', height: 0.4 } },

    // Stream River: a winding channel, a mill and a footbridge, and buoys that mark the windows.
    { type: 'ground', site: 'stream-river', shape: [[-2.9, 1.5], [-1.5, 1.2], [-0.2, 1.9], [1.5, 2.1], [1.9, 3.0], [0.7, 3.4], [-0.8, 3.1], [-1.8, 2.4], [-3.0, 2.6]], color: '#2391c4', water: true },
    { type: 'box', site: 'stream-river', at: [0.5, 1.15], size: [0.95, 0.8, 0.75], color: '#e3dcc8', roof: { kind: 'gable', color: '#2f9fc9', height: 0.5 }, windows: { rows: 1, cols: 1, color: '#ffe9a8' } },
    { type: 'box', site: 'stream-river', at: [-1.7, 1.3], size: [0.35, 1.5, 0.24], color: TIMBER },
    { type: 'cyl', site: 'stream-river', at: [-2.4, 2.0], r: 0.14, h: 0.35, color: '#ff9a3d' },
    { type: 'cyl', site: 'stream-river', at: [-0.4, 2.5], r: 0.14, h: 0.35, color: '#ffd166' },
    { type: 'cyl', site: 'stream-river', at: [1.2, 2.8], r: 0.14, h: 0.35, color: '#ff9a3d' },
    { type: 'beacon', site: 'stream-river', at: [0.95, 1.55], z: 1.35, color: AQUA },

    // Warehouse Row.
    ...warehouses,

    // Viz Pavilion.
    { type: 'ground', site: 'viz-pavilion', shape: [[-2.2, 5.0], [1.6, 4.4], [2.0, 6.4], [-1.8, 7.2]], color: '#17474a' },
    ...bars,
    { type: 'box', site: 'viz-pavilion', at: [-3.4, 5.4], size: [1.0, 0.7, 1.1], color: '#17363a', screen: TEAL },

    // Reeds, palms and stones.
    { type: 'tree', at: [-7.0, -3.0], kind: 'round', color: '#3fb88a' },
    { type: 'tree', at: [5.2, 4.9], kind: 'round', color: '#3fb88a', size: 0.9 },
    { type: 'tree', at: [-7.6, -2.0], kind: 'round', color: '#3fb88a', size: 0.7 },
    { type: 'tree', at: [6.8, 1.4], kind: 'round', color: '#3fb88a', size: 0.9 },
    { type: 'tree', at: [7.2, -2.4], kind: 'pine', color: '#2f8f7f', size: 0.9 },
    { type: 'tree', at: [1.6, -7.4], kind: 'pine', color: '#2f8f7f', size: 0.8 },
    { type: 'mast', at: [5.8, 4.4], h: 2.2, color: '#cfd8ff', signal: TEAL },
    { type: 'rock', at: [-6.6, 5.4], size: 0.8, color: CONCRETE },
    { type: 'rock', at: [4.6, 6.2], size: 0.7, color: CONCRETE },
  ],
};
