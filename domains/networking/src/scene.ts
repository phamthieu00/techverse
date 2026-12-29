import type { IslandScene, ScenePart } from '@techverse/domain-contracts';

const FIBER = '#4fd1ff';
const MINT = '#7df9c9';
const STONE = '#444d7c';
const STONE_DARK = '#3d4672';

/** The seven OSI layers, physical at the bottom, as a striped tower. */
const OSI_COLORS = ['#ff6b6b', '#ff9a3d', '#ffd166', '#7df9c9', '#4fd1ff', '#7c8cff', '#c4a1ff'];
const osiTower: ScenePart[] = OSI_COLORS.map((color, layer) => ({
  type: 'box',
  site: 'osi-gatehouse',
  at: [-0.9 + layer * 0.06, -2.6 + layer * 0.06],
  z: layer * 0.36,
  size: [1.9 - layer * 0.12, 1.9 - layer * 0.12, 0.34],
  color,
}));

/** One rack for each manufacturer whose consoles stand in the hall. */
const CONSOLES = ['#56c7f5', '#ff8a8a', '#8edb7c', '#c3a5ff', '#ffb454'];

const fiber = (points: [number, number][]): ScenePart => ({ type: 'cable', points, color: FIBER, width: 1.8, flow: true });

/**
 * Networking Island: a mountain of routers at the back, a castle for TCP, a
 * harbour where names are resolved, a lighthouse for TLS, a bastion of
 * firewalls, a yard where networks are put together and a hall where they are
 * configured by hand, all wired with fibre.
 */
export const scene: IslandScene = {
  base: { radius: 9, style: 'rock', top: '#1f5a66', topAccent: '#2a7a7c', side: '#3b3a73', depth: 7.5 },
  parts: [
    // Fibre backbone, fanning out from the load balancer in the middle.
    fiber([[-4.2, -1.2], [-2.0, -0.2], [0.9, 0.6]]),
    fiber([[1.6, -0.1], [2.6, -1.6], [3.6, -3.1]]),
    fiber([[2.3, 0.4], [4.0, -0.2], [5.6, -0.4]]),
    fiber([[0.9, 1.1], [0.1, 2.9]]),
    fiber([[-3.5, 2.6], [-4.6, 1.6], [-5.0, 1.2]]),
    fiber([[2.4, 1.2], [4.2, 2.6], [5.2, 3.2]]),
    fiber([[1.7, 1.4], [1.6, 4.5]]),

    // Routing Mountain.
    { type: 'box', site: 'routing-mountain', at: [-6.4, -6.0], size: [3.6, 3.6, 1.6], color: STONE, roof: { kind: 'hip', color: '#5f6aa6', height: 3.2 } },
    { type: 'box', site: 'routing-mountain', at: [-2.8, -6.6], size: [2.4, 2.4, 1.0], color: STONE_DARK, roof: { kind: 'hip', color: '#525d96', height: 2.0 } },
    { type: 'box', site: 'routing-mountain', at: [-6.9, -2.4], size: [2.0, 2.0, 0.8], color: STONE_DARK, roof: { kind: 'hip', color: '#525d96', height: 1.5 } },
    { type: 'mast', site: 'routing-mountain', at: [-4.6, -4.2], z: 4.7, h: 1.8, color: '#cfd8ff', signal: FIBER },
    { type: 'box', site: 'routing-mountain', at: [-4.9, -2.3], size: [1.3, 1.0, 0.8], color: '#2f3a70', windows: { rows: 1, cols: 3, color: FIBER } },

    // TCP Castle.
    { type: 'cyl', site: 'tcp-castle', at: [1.9, -6.3], r: 0.62, h: 3.3, color: '#46549c', cap: { kind: 'cone', color: FIBER, height: 1.3 } },
    { type: 'box', site: 'tcp-castle', at: [2.2, -6.0], size: [2.8, 2.8, 2.4], color: '#5a69b5', roof: { kind: 'crenel', color: '#7d8bd6' }, windows: { rows: 2, cols: 2 }, door: true },
    { type: 'cyl', site: 'tcp-castle', at: [5.4, -6.0], r: 0.62, h: 3.3, color: '#46549c', cap: { kind: 'cone', color: FIBER, height: 1.3 } },
    { type: 'cyl', site: 'tcp-castle', at: [2.0, -2.8], r: 0.62, h: 3.3, color: '#46549c', cap: { kind: 'cone', color: FIBER, height: 1.3 } },
    { type: 'cyl', site: 'tcp-castle', at: [5.2, -3.0], r: 0.62, h: 3.3, color: '#46549c', cap: { kind: 'cone', color: FIBER, height: 1.3 } },
    { type: 'cyl', site: 'tcp-castle', at: [3.6, -4.6], z: 2.4, r: 0.7, h: 1.4, color: '#46549c', cap: { kind: 'cone', color: FIBER, height: 1.1 } },
    { type: 'flag', site: 'tcp-castle', at: [3.6, -4.6], z: 4.9, color: MINT },

    ...osiTower,

    // UDP Outpost.
    { type: 'box', site: 'udp-outpost', at: [-0.2, -7.4], size: [1.3, 1.1, 0.9], color: STONE_DARK, roof: { kind: 'gable', color: '#7c8cff' } },
    { type: 'dish', site: 'udp-outpost', at: [0.9, -5.9], size: 0.9, color: '#cfd8ff' },

    // Load Balancer Plaza.
    {
      type: 'ground',
      site: 'load-balancer-plaza',
      shape: [[-0.3, 0.6], [0.3, -0.8], [1.6, -1.3], [2.9, -0.8], [3.5, 0.6], [2.9, 2.0], [1.6, 2.5], [0.3, 2.0]],
      color: '#2f4a6b',
    },
    { type: 'cyl', site: 'load-balancer-plaza', at: [1.6, 0.6], r: 0.7, h: 0.9, color: '#3a8fb0', cap: { kind: 'dome', color: MINT, height: 0.5 } },
    { type: 'box', site: 'load-balancer-plaza', at: [0.1, 1.5], size: [0.6, 0.6, 0.9], color: '#2f3a70', windows: { rows: 2, cols: 1, color: MINT } },
    { type: 'box', site: 'load-balancer-plaza', at: [1.3, 2.0], size: [0.6, 0.6, 0.9], color: '#2f3a70', windows: { rows: 2, cols: 1, color: MINT } },
    { type: 'box', site: 'load-balancer-plaza', at: [2.6, 1.5], size: [0.6, 0.6, 0.9], color: '#2f3a70', windows: { rows: 2, cols: 1, color: MINT } },

    // HTTP Exchange.
    { type: 'box', site: 'http-exchange', at: [-3.4, 2.0], size: [3.2, 2.2, 1.5], color: '#2f7f8f', roof: { kind: 'gable', color: '#3fb8a8', height: 1.0 }, windows: { rows: 1, cols: 4 }, door: true },

    // DNS Harbor.
    { type: 'ground', shape: [[-7.0, 1.6], [-5.2, 1.4], [-4.2, 3.2], [-4.6, 5.2], [-5.9, 4.9]], color: '#1c4f9c', water: true },
    { type: 'box', site: 'dns-harbor', at: [-6.9, -0.6], size: [2.2, 1.8, 1.4], color: '#3566b0', roof: { kind: 'hip', color: FIBER, height: 1.0 }, windows: { rows: 1, cols: 2 } },
    { type: 'box', site: 'dns-harbor', at: [-5.9, 2.0], size: [0.45, 2.2, 0.16], color: '#8f7355' },
    { type: 'box', site: 'dns-harbor', at: [-5.2, 3.4], size: [1.1, 0.55, 0.32], color: '#e8ecff' },
    { type: 'flag', site: 'dns-harbor', at: [-4.65, 3.65], z: 0.32, color: '#ffd166' },
    { type: 'beacon', site: 'dns-harbor', at: [-4.9, 4.7], z: 0.5, color: MINT },
    { type: 'stack', site: 'dns-harbor', at: [-4.4, 0.0], cols: 2, rows: 2, levels: 2, colors: ['#ffd166', FIBER, '#ff9a3d'] },

    // TLS Lighthouse.
    { type: 'box', site: 'tls-lighthouse', at: [5.1, 2.5], size: [1.8, 1.8, 0.5], color: STONE },
    { type: 'cyl', site: 'tls-lighthouse', at: [6.0, 3.4], z: 0.5, r: 0.62, h: 3.6, color: '#eef1ff', bands: 3, bandColor: '#ff6b8b' },
    { type: 'cyl', site: 'tls-lighthouse', at: [6.0, 3.4], z: 4.1, r: 0.5, h: 0.55, color: '#2a2f5c', cap: { kind: 'cone', color: '#ff6b8b', height: 0.8 } },
    { type: 'beacon', site: 'tls-lighthouse', at: [6.0, 3.4], z: 4.4, color: '#ffe9a8', beam: true },
    { type: 'box', site: 'tls-lighthouse', at: [4.0, 4.3], size: [1.3, 1.1, 0.9], color: '#5a69b5', roof: { kind: 'gable', color: '#ff6b8b' }, windows: { rows: 1, cols: 1 } },

    // Firewall Bastion.
    { type: 'box', site: 'firewall-bastion', at: [4.2, -1.6], size: [3.2, 0.7, 1.5], color: '#b5553f', roof: { kind: 'crenel', color: '#d9785a' } },
    { type: 'box', site: 'firewall-bastion', at: [5.2, -2.0], size: [1.3, 1.5, 2.4], color: '#9c4534', roof: { kind: 'crenel', color: '#d9785a' }, windows: { rows: 1, cols: 1, color: '#ffb347' }, door: true },
    { type: 'beacon', site: 'firewall-bastion', at: [4.5, -1.25], z: 1.95, color: '#ff9a3d' },
    { type: 'beacon', site: 'firewall-bastion', at: [7.1, -1.25], z: 1.95, color: '#ff9a3d' },

    // IPv6 Lookout: a slim tower with a glass cabin, between the bastion and the lighthouse.
    fiber([[2.9, 0.9], [4.0, 1.0], [4.9, 1.1]]),
    { type: 'box', site: 'ipv6-lookout', at: [4.9, 0.4], size: [1.6, 1.4, 0.7], color: STONE, windows: { rows: 1, cols: 2, color: '#c4a1ff' }, door: true },
    { type: 'cyl', site: 'ipv6-lookout', at: [5.7, 1.1], z: 0.7, r: 0.36, h: 2.3, color: '#6f62c4', bands: 2, bandColor: '#c4a1ff' },
    { type: 'cyl', site: 'ipv6-lookout', at: [5.7, 1.1], z: 3.0, r: 0.66, h: 0.55, color: FIBER, cap: { kind: 'cone', color: '#c4a1ff', height: 0.6 } },
    { type: 'mast', site: 'ipv6-lookout', at: [5.7, 1.1], z: 4.1, h: 0.9, color: '#cfd8ff', signal: MINT },

    // Linux Networking Workshop.
    { type: 'box', site: 'linux-networking-workshop', at: [0.6, 4.6], size: [2.0, 1.5, 1.2], color: '#2c3a4f', screen: '#8be36b' },
    { type: 'chimney', site: 'linux-networking-workshop', at: [2.2, 4.9], z: 1.2, h: 0.9, color: '#55607a', smoke: true },

    // Rack Room: one tall dark cabinet, its lights in rows, and the crate it came in.
    fiber([[0.1, 2.9], [0.2, 4.0], [-0.4, 4.7]]),
    { type: 'box', site: 'rack-room', at: [-1.5, 4.7], size: [1.5, 1.2, 0.18], color: STONE },
    { type: 'box', site: 'rack-room', at: [-1.35, 4.8], z: 0.18, size: [1.2, 0.95, 2.5], color: '#1b2250', windows: { rows: 6, cols: 3, color: MINT } },
    { type: 'beacon', site: 'rack-room', at: [-0.75, 5.25], z: 2.8, color: FIBER },
    { type: 'box', site: 'rack-room', at: [-0.3, 6.05], size: [0.55, 0.5, 0.4], color: '#8f7355' },

    // Network Studio: a workshop with a crane, and on the yard in front of it a small network that is being put together.
    fiber([[-1.4, 5.9], [-1.9, 6.8], [-2.4, 7.0]]),
    { type: 'ground', site: 'network-studio', shape: [[-5.2, 5.5], [-2.9, 5.5], [-1.9, 7.3], [-2.8, 7.95], [-4.5, 7.3]], color: '#2f4a6b' },
    { type: 'cable', site: 'network-studio', points: [[-3.7, 7.0], [-3.0, 7.5], [-2.4, 7.0]], color: MINT, width: 1.8, flow: true },
    { type: 'box', site: 'network-studio', at: [-5.0, 5.6], size: [1.6, 1.0, 0.9], color: '#3a5fa8', roof: { kind: 'gable', color: MINT, height: 0.55 }, windows: { rows: 1, cols: 3 }, door: true },
    { type: 'crane', site: 'network-studio', at: [-3.25, 6.25], h: 1.6, reach: 0.9, color: '#ffd166' },
    { type: 'box', site: 'network-studio', at: [-3.95, 6.95], size: [0.45, 0.4, 0.35], color: '#2f3a70', windows: { rows: 1, cols: 2, color: MINT } },
    { type: 'box', site: 'network-studio', at: [-3.2, 7.35], size: [0.45, 0.4, 0.35], color: '#2f3a70', windows: { rows: 1, cols: 2, color: MINT } },
    { type: 'box', site: 'network-studio', at: [-2.6, 6.8], size: [0.45, 0.4, 0.35], color: '#2f3a70', windows: { rows: 1, cols: 2, color: MINT } },

    // Console Hall: a long hall, and in front of it five racks in the colours of five manufacturers.
    fiber([[2.0, 5.9], [2.6, 6.6], [3.1, 7.05]]),
    { type: 'ground', site: 'console-hall', shape: [[2.8, 5.75], [5.1, 5.6], [5.5, 6.7], [4.6, 7.55], [2.75, 7.6]], color: '#2f4a6b' },
    { type: 'box', site: 'console-hall', at: [3.05, 5.85], size: [2.0, 0.8, 0.95], color: '#3b3f86', roof: { kind: 'gable', color: '#c3a5ff', height: 0.45 }, windows: { rows: 1, cols: 4, color: MINT }, door: true },
    ...CONSOLES.map((color, index): ScenePart => ({ type: 'box', site: 'console-hall', at: [3.0 + index * 0.44, 7.0], size: [0.3, 0.3, 0.62], color, windows: { rows: 2, cols: 1, color: '#0f1640' } })),
    { type: 'cable', site: 'console-hall', points: [[3.1, 7.42], [4.1, 7.5], [5.0, 7.3]], color: MINT, width: 1.6, flow: true },

    // Network towers and greenery.
    { type: 'mast', at: [-1.35, 6.4], h: 2.2, color: '#cfd8ff', signal: FIBER },
    { type: 'tree', at: [8.1, 1.0], kind: 'pine', color: '#2f8f7f' },
    { type: 'tree', at: [7.9, 1.9], kind: 'pine', color: '#2f8f7f', size: 0.8 },
    { type: 'tree', at: [5.9, 5.6], kind: 'pine', color: '#2f8f7f' },
    { type: 'tree', at: [6.9, -3.7], kind: 'pine', color: '#2f8f7f', size: 0.9 },
    { type: 'tree', at: [-0.6, 7.0], kind: 'pine', color: '#2f8f7f', size: 0.8 },
    { type: 'tree', at: [-2.6, 0.6], kind: 'round', color: '#3aa88f' },
    { type: 'tree', at: [-1.5, 1.1], kind: 'round', color: '#3aa88f', size: 0.8 },
    { type: 'tree', at: [3.3, 3.5], kind: 'round', color: '#3aa88f', size: 0.9 },
    { type: 'rock', at: [-7.4, -3.0], size: 0.9, color: STONE },
    { type: 'rock', at: [7.4, 2.9], size: 0.7, color: STONE },
  ],
};
