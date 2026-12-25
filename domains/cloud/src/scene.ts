import type { IslandScene, ScenePart } from '@techverse/domain-contracts';

const SKY = '#7fd4ff';
const MIST = '#eef2ff';
const MARBLE = '#dfe6ff';
const MARBLE_SHADE = '#b9c6f5';
const AZURE = '#5f7fe0';
const SUN = '#ffd98a';

const link = (points: [number, number][]): ScenePart => ({ type: 'cable', points, color: SKY, width: 1.6, flow: true });

/** EC2 Foundry: rows of identical instances. */
const instances: ScenePart[] = [
  [4.4, -2.6],
  [5.6, -1.8],
  [4.0, -1.2],
  [5.2, -0.4],
].map(([x, y], index) => ({
  type: 'box',
  site: 'ec2-foundry',
  at: [x, y],
  size: [0.95, 0.95, 1.2 + (index % 2) * 0.5],
  color: '#8698d8',
  windows: { rows: 2 + (index % 2), cols: 2, color: SUN },
}));

/** S3 Vaults: buckets of every size. */
const buckets: ScenePart[] = [
  { at: [-6.2, -0.6] as const, r: 0.8, h: 1.5 },
  { at: [-4.7, 0.6] as const, r: 0.6, h: 1.1 },
  { at: [-6.4, 1.4] as const, r: 0.5, h: 0.8 },
].map(({ at, r, h }) => ({
  type: 'cyl',
  site: 's3-vaults',
  at,
  r,
  h,
  color: '#e8a86a',
  bands: 2,
  bandColor: '#b9763c',
  cap: { kind: 'dome', color: '#f6cf9c', height: r * 0.4 },
}));

/**
 * Cloud Kingdom: a city riding on clouds. A walled virtual network sits at the
 * centre with its public and private subnets; around it stand the identity
 * gate, the instance foundry, storage buckets, a database reservoir and a port
 * for functions.
 */
export const scene: IslandScene = {
  base: {
    radius: 8.6,
    style: 'cloud',
    top: '#c3cffb',
    topAccent: '#dbe3ff',
    side: '#a9b8f2',
    depth: 4,
    stretch: [1.08, 0.96],
    lobes: [[0.05, 5, 0.3], [0.03, 7, 1.1]],
  },
  parts: [
    // Network paths: gate → load balancer → network, and out to compute and storage.
    link([[0.2, 5.2], [0.1, 2.6]]),
    link([[-1.9, -5.0], [-1.0, -2.4]]),
    link([[1.9, -0.4], [4.0, -1.0]]),
    link([[-2.4, 0.4], [-4.1, 0.6]]),
    link([[-1.6, 2.2], [-3.4, 3.6]]),
    link([[2.0, 1.4], [3.4, 2.4]]),

    // VPC Citadel: a walled enclosure with a public and a private subnet.
    { type: 'ground', site: 'vpc-citadel', shape: [[-2.4, -2.4], [2.0, -2.4], [2.0, 0.0], [-2.4, 0.0]], color: '#9cc9f5' },
    { type: 'ground', site: 'vpc-citadel', shape: [[-2.4, 0.0], [2.0, 0.0], [2.0, 2.4], [-2.4, 2.4]], color: '#a99ce8' },
    { type: 'box', site: 'vpc-citadel', at: [-2.6, -2.6], size: [4.8, 0.3, 0.8], color: MARBLE, roof: { kind: 'crenel', color: MIST } },
    { type: 'box', site: 'vpc-citadel', at: [-2.6, -2.3], size: [0.3, 4.9, 0.8], color: MARBLE, roof: { kind: 'crenel', color: MIST } },
    { type: 'box', site: 'vpc-citadel', at: [-1.6, -1.8], size: [1.1, 1.1, 1.5], color: AZURE, windows: { rows: 2, cols: 2, color: SUN } },
    { type: 'box', site: 'vpc-citadel', at: [0.4, -1.7], size: [1.0, 1.0, 1.0], color: '#7d94e6', windows: { rows: 1, cols: 2, color: SUN } },
    { type: 'cyl', site: 'vpc-citadel', at: [-0.2, 0.2], r: 0.7, h: 2.8, color: MARBLE, bands: 3, bandColor: SKY, cap: { kind: 'cone', color: AZURE, height: 1.2 } },
    { type: 'flag', site: 'vpc-citadel', at: [-0.2, 0.2], z: 4.0, color: SUN },
    { type: 'box', site: 'vpc-citadel', at: [-1.7, 0.9], size: [1.0, 1.0, 0.9], color: '#8f84d8', windows: { rows: 1, cols: 2, color: SUN } },
    { type: 'box', site: 'vpc-citadel', at: [0.7, 1.0], size: [0.9, 0.9, 1.2], color: '#8f84d8', windows: { rows: 2, cols: 1, color: SUN } },
    { type: 'box', site: 'vpc-citadel', at: [2.0, -2.3], size: [0.3, 4.9, 0.8], color: MARBLE_SHADE, roof: { kind: 'crenel', color: MIST } },
    { type: 'box', site: 'vpc-citadel', at: [-2.6, 2.4], size: [4.9, 0.3, 0.8], color: MARBLE_SHADE, roof: { kind: 'crenel', color: MIST } },

    // Load Balancer Spire.
    { type: 'cyl', site: 'load-balancer-spire', at: [-2.2, -5.6], r: 0.55, h: 4.2, color: MARBLE, bands: 4, bandColor: SKY, cap: { kind: 'cone', color: SKY, height: 1.5 } },
    { type: 'beacon', site: 'load-balancer-spire', at: [-2.2, -5.6], z: 5.8, color: MIST },
    { type: 'box', site: 'load-balancer-spire', at: [-3.9, -4.6], size: [0.8, 0.8, 0.9], color: '#8698d8', windows: { rows: 1, cols: 1, color: SUN } },
    { type: 'box', site: 'load-balancer-spire', at: [-1.2, -4.4], size: [0.8, 0.8, 0.9], color: '#8698d8', windows: { rows: 1, cols: 1, color: SUN } },

    // Cost Observatory.
    { type: 'box', site: 'cost-observatory', at: [2.2, -6.6], size: [2.0, 2.0, 1.2], color: MARBLE_SHADE, roof: { kind: 'dome', color: SUN, height: 1.1 }, windows: { rows: 1, cols: 2, color: SUN } },
    { type: 'dish', site: 'cost-observatory', at: [4.9, -5.2], size: 0.9, color: MIST },

    // EC2 Foundry.
    ...instances,
    { type: 'chimney', site: 'ec2-foundry', at: [6.5, -2.4], h: 1.6, color: '#93a2d6', smoke: true },

    // S3 Vaults.
    ...buckets,

    // RDS Reservoir.
    { type: 'ground', site: 'rds-reservoir', shape: [[-5.4, 2.8], [-3.2, 2.6], [-2.2, 4.4], [-3.4, 6.2], [-5.4, 5.6], [-6.0, 4.0]], color: '#5f8ee0', water: true },
    { type: 'cyl', site: 'rds-reservoir', at: [-4.0, 4.3], r: 0.85, h: 1.5, color: '#3f6ac0', bands: 3, bandColor: MIST, cap: { kind: 'dome', color: '#7fa6f0', height: 0.35 } },

    // IAM Gatehouse.
    { type: 'box', site: 'iam-gatehouse', at: [-0.7, 5.0], size: [1.8, 1.2, 1.4], color: MARBLE, roof: { kind: 'crenel', color: MIST }, door: true },
    { type: 'cyl', site: 'iam-gatehouse', at: [-1.1, 6.5], r: 0.5, h: 2.2, color: MARBLE_SHADE, cap: { kind: 'cone', color: '#ffb86b', height: 0.9 } },
    { type: 'cyl', site: 'iam-gatehouse', at: [1.5, 5.0], r: 0.5, h: 2.2, color: MARBLE_SHADE, cap: { kind: 'cone', color: '#ffb86b', height: 0.9 } },
    { type: 'flag', site: 'iam-gatehouse', at: [1.5, 5.0], z: 3.1, color: '#ffb86b' },

    // Serverless Skyport: a landing pad, a control tower, and small craft that hover until they are needed.
    { type: 'ground', site: 'serverless-skyport', shape: [[3.0, 2.2], [5.4, 1.8], [6.2, 3.2], [5.2, 4.9], [3.2, 4.7], [2.7, 3.4]], color: '#8b93e8' },
    { type: 'cyl', site: 'serverless-skyport', at: [4.0, 3.2], r: 0.4, h: 1.9, color: MARBLE, bands: 2, bandColor: '#ffb86b', cap: { kind: 'dome', color: SKY, height: 0.5 } },
    { type: 'beacon', site: 'serverless-skyport', at: [4.0, 3.2], z: 2.7, color: '#ffb86b' },
    { type: 'box', site: 'serverless-skyport', at: [4.8, 2.3], size: [1.0, 0.8, 0.6], color: '#6f7be0', windows: { rows: 1, cols: 3, color: SUN } },
    { type: 'orb', site: 'serverless-skyport', at: [3.3, 4.0], z: 0.7, r: 0.26, color: '#ffb86b' },
    { type: 'orb', site: 'serverless-skyport', at: [4.5, 4.4], z: 1.0, r: 0.26, color: SKY },
    { type: 'orb', site: 'serverless-skyport', at: [5.7, 3.2], z: 1.6, r: 0.26, color: SUN },

    // Drifting cloud banks and a few sky gardens.
    { type: 'cloud', at: [7.4, 3.2], size: 1.4 },
    { type: 'cloud', at: [3.4, 6.3], size: 1.2 },
    { type: 'cloud', at: [-7.0, -3.6], size: 1.4 },
    { type: 'cloud', at: [0.4, -7.4], z: 0.4, size: 1.1 },
    { type: 'tree', at: [-5.6, -3.0], kind: 'round', color: '#8fd6b8', size: 0.9 },
    { type: 'mast', at: [6.6, 0.8], h: 2.4, color: '#f3f6ff', signal: SKY },
  ],
};
