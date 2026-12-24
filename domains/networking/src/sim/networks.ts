import { L } from '@techverse/i18n';
import type { Chain, Device, Link, Listener, Network, Route } from './model';

/**
 * The example networks every building shares. Addresses match the lessons:
 * the laptop 192.168.10.20/24 behind an edge router (LAN 192.168.10.1, WAN
 * 203.0.113.10, NAT), the shop at 198.51.100.80, the API at 198.51.100.81,
 * the recursive resolver 198.51.100.53, the root server 192.0.2.1, the
 * `.example` TLD server 192.0.2.10 and ns1.techverse.example at 192.0.2.53.
 *
 * "The internet" is one router with a point-to-point link to each server:
 * enough to show routing and NAT, not a model of transit networks.
 */

export const ADDR = {
  laptop: '192.168.10.20',
  gatewayLan: '192.168.10.1',
  edgeWan: '203.0.113.10',
  isp: '203.0.113.1',
  web: '198.51.100.80',
  api: '198.51.100.81',
  resolver: '198.51.100.53',
  root: '192.0.2.1',
  tld: '192.0.2.10',
  auth: '192.0.2.53',
  outsider: '192.0.2.200',
  r2: '192.168.10.2',
  r3: '192.168.10.3',
  far99: '10.20.99.7',
  host12: '10.20.30.12',
  host40: '10.20.30.40',
} as const;

const WAN_LATENCY = 8;
const SERVER_LATENCY = 6;

export const EDGE_FORWARD: Chain = {
  policy: 'drop',
  rules: [
    { action: 'allow', protocol: 'any', source: 'any', port: 'any', state: 'established' },
    { action: 'allow', protocol: 'any', source: '192.168.10.0/24', port: 'any' },
  ],
};

/** The INPUT chain of the web server, as in the firewall lesson. */
export const WEB_INPUT: Chain = {
  policy: 'drop',
  rules: [
    { action: 'allow', protocol: 'any', source: 'any', port: 'any', state: 'established' },
    { action: 'allow', protocol: 'tcp', source: 'any', port: '443' },
    { action: 'allow', protocol: 'tcp', source: 'any', port: '80' },
    { action: 'allow', protocol: 'tcp', source: ADDR.edgeWan, port: '22' },
    { action: 'allow', protocol: 'icmp', source: 'any', port: 'any' },
  ],
};

export type ServerId = 'web' | 'api' | 'resolver' | 'root' | 'tld' | 'auth' | 'outsider';

export interface HomeOptions {
  id: string;
  title: { en: string; vi: string };
  /** Which machines beyond the edge router to include. */
  servers: ServerId[];
  /** Per-device changes: listeners, firewall chains, power. */
  overrides?: Partial<Record<'laptop' | 'edge' | ServerId, Partial<Device>>>;
  edgeRoutes?: Route[];
  lanes?: string[];
}

interface ServerSpec {
  device: Omit<Device, 'ifaces' | 'routes'>;
  address: string;
  gateway: string;
}

const listeners = (...entries: [number, string][]): Listener[] => entries.map(([port, service]) => ({ port, service }));

const SERVERS: Record<ServerId, ServerSpec> = {
  web: {
    device: { id: 'web', kind: 'server', label: L('Web server', 'Máy chủ web'), caption: 'shop.techverse.example', position: { x: 720, y: 90 }, listen: { tcp: listeners([80, 'nginx'], [443, 'nginx'], [22, 'sshd']) } },
    address: `${ADDR.web}/24`,
    gateway: '198.51.100.1',
  },
  api: {
    device: { id: 'api', kind: 'server', label: L('API server', 'Máy chủ API'), caption: 'api.techverse.example', position: { x: 720, y: 220 }, listen: { tcp: listeners([443, 'api']) } },
    address: `${ADDR.api}/24`,
    gateway: '198.51.100.1',
  },
  resolver: {
    device: { id: 'resolver', kind: 'dns', label: L('Recursive resolver', 'Resolver đệ quy'), caption: ADDR.resolver, position: { x: 470, y: -40 }, listen: { udp: listeners([53, 'unbound']) } },
    address: `${ADDR.resolver}/24`,
    gateway: '198.51.100.1',
  },
  root: {
    device: { id: 'root', kind: 'dns', label: L('Root server', 'Máy chủ gốc'), caption: ADDR.root, position: { x: 720, y: -280 }, listen: { udp: listeners([53, 'nsd']) } },
    address: `${ADDR.root}/24`,
    gateway: '192.0.2.254',
  },
  tld: {
    device: { id: 'tld', kind: 'dns', label: L('.example TLD server', 'Máy chủ TLD .example'), caption: ADDR.tld, position: { x: 720, y: -170 }, listen: { udp: listeners([53, 'nsd']) } },
    address: `${ADDR.tld}/24`,
    gateway: '192.0.2.254',
  },
  auth: {
    device: { id: 'auth', kind: 'dns', label: L('ns1.techverse.example', 'ns1.techverse.example'), caption: ADDR.auth, position: { x: 720, y: -60 }, listen: { udp: listeners([53, 'nsd']) } },
    address: `${ADDR.auth}/24`,
    gateway: '192.0.2.254',
  },
  outsider: {
    device: { id: 'outsider', kind: 'client', label: L('Café laptop', 'Laptop ở quán cà phê'), caption: ADDR.outsider, position: { x: 230, y: 330 } },
    address: `${ADDR.outsider}/24`,
    gateway: '192.0.2.254',
  },
};

export function homeNetwork(options: HomeOptions): Network {
  const overrides = options.overrides ?? {};
  const laptop: Device = {
    id: 'laptop',
    kind: 'client',
    label: L('Laptop', 'Laptop'),
    position: { x: 0, y: 150 },
    ifaces: [{ name: 'eth0', address: `${ADDR.laptop}/24` }],
    routes: [{ destination: 'default', via: ADDR.gatewayLan }],
    ...overrides.laptop,
  };
  const edge: Device = {
    id: 'edge',
    kind: 'router',
    label: L('Edge router', 'Router biên'),
    caption: `${ADDR.gatewayLan} · ${ADDR.edgeWan}`,
    position: { x: 230, y: 150 },
    ifaces: [
      { name: 'lan0', address: `${ADDR.gatewayLan}/24` },
      { name: 'wan0', address: `${ADDR.edgeWan}/24` },
    ],
    routes: options.edgeRoutes ?? [{ destination: 'default', via: ADDR.isp }],
    forwarding: true,
    nat: { outside: 'wan0' },
    firewall: { forward: EDGE_FORWARD },
    ...overrides.edge,
  };
  const internet: Device = {
    id: 'internet',
    kind: 'internet',
    label: L('Internet', 'Internet'),
    caption: 'ISP · transit',
    position: { x: 470, y: 150 },
    ifaces: [{ name: 'to-edge', address: `${ADDR.isp}/24` }],
    routes: [],
    forwarding: true,
  };
  const devices: Device[] = [laptop, edge, internet];
  const links: Link[] = [
    { id: 'laptop-edge', a: ['laptop', 'eth0'], b: ['edge', 'lan0'], latency: 1 },
    { id: 'edge-internet', a: ['edge', 'wan0'], b: ['internet', 'to-edge'], latency: WAN_LATENCY },
  ];
  for (const id of options.servers) {
    const spec = SERVERS[id];
    const port = `to-${id}`;
    internet.ifaces.push({ name: port, address: `${spec.gateway}/32` });
    internet.routes?.push({ destination: `${spec.address.split('/')[0]}/32`, iface: port });
    devices.push({ ...spec.device, ifaces: [{ name: 'eth0', address: spec.address }], routes: [{ destination: 'default', via: spec.gateway }], ...overrides[id] });
    links.push({ id: `internet-${id}`, a: ['internet', port], b: [id, 'eth0'], latency: SERVER_LATENCY });
  }
  return { id: options.id, title: options.title, devices, links, ...(options.lanes ? { lanes: options.lanes } : {}) };
}

export interface CampusOptions {
  id: string;
  title: { en: string; vi: string };
  edgeRoutes?: Route[];
  /** Adds the internet and the web server behind the edge router. */
  internet?: boolean;
  overrides?: Partial<Record<'edge' | 'r2' | 'r3', Partial<Device>>>;
  lanes?: string[];
}

/** The edge routing table from the routing lesson. */
export const CAMPUS_EDGE_ROUTES: Route[] = [
  { destination: 'default', via: ADDR.isp },
  { destination: '10.20.0.0/16', via: ADDR.r2 },
  { destination: '10.20.30.0/24', via: ADDR.r3 },
];

/**
 * One office LAN behind a switch, with two more routers on it: R2 leads to
 * 10.20.0.0/16 (host 10.20.99.7) and R3 to 10.20.30.0/24 (hosts .12 and .40).
 */
export function campusNetwork(options: CampusOptions): Network {
  const overrides = options.overrides ?? {};
  const host = (id: string, label: { en: string; vi: string }, address: string, gateway: string, position: { x: number; y: number }): Device => ({
    id,
    kind: 'server',
    label,
    position,
    ifaces: [{ name: 'eth0', address }],
    routes: [{ destination: 'default', via: gateway }],
    listen: { tcp: [{ port: 22, service: 'sshd' }] },
  });
  const devices: Device[] = [
    { id: 'laptop', kind: 'client', label: L('Laptop', 'Laptop'), position: { x: 0, y: 160 }, ifaces: [{ name: 'eth0', address: `${ADDR.laptop}/24` }], routes: [{ destination: 'default', via: ADDR.gatewayLan }] },
    { id: 'switch', kind: 'switch', label: L('Office switch', 'Switch văn phòng'), caption: '192.168.10.0/24', position: { x: 210, y: 160 }, ifaces: ['p1', 'p2', 'p3', 'p4'].map((name) => ({ name })) },
    {
      id: 'edge',
      kind: 'router',
      label: L('Edge router', 'Router biên'),
      caption: ADDR.gatewayLan,
      position: { x: 430, y: 30 },
      ifaces: [
        { name: 'lan0', address: `${ADDR.gatewayLan}/24` },
        { name: 'wan0', address: `${ADDR.edgeWan}/24` },
      ],
      routes: options.edgeRoutes ?? CAMPUS_EDGE_ROUTES,
      forwarding: true,
      nat: { outside: 'wan0' },
      ...overrides.edge,
    },
    {
      id: 'r2',
      kind: 'router',
      label: L('R2', 'R2'),
      caption: ADDR.r2,
      position: { x: 430, y: 170 },
      ifaces: [
        { name: 'eth0', address: `${ADDR.r2}/24` },
        { name: 'eth1', address: '10.20.99.1/24' },
      ],
      routes: [{ destination: 'default', via: ADDR.gatewayLan }],
      forwarding: true,
      ...overrides.r2,
    },
    {
      id: 'r3',
      kind: 'router',
      label: L('R3', 'R3'),
      caption: ADDR.r3,
      position: { x: 430, y: 300 },
      ifaces: [
        { name: 'eth0', address: `${ADDR.r3}/24` },
        { name: 'eth1', address: '10.20.30.1/24' },
      ],
      routes: [{ destination: 'default', via: ADDR.gatewayLan }],
      forwarding: true,
      ...overrides.r3,
    },
    host('far99', L('Build server', 'Máy chủ build'), `${ADDR.far99}/24`, '10.20.99.1', { x: 650, y: 170 }),
    { id: 'switch2', kind: 'switch', label: L('Lab switch', 'Switch phòng lab'), caption: '10.20.30.0/24', position: { x: 650, y: 300 }, ifaces: ['p1', 'p2', 'p3'].map((name) => ({ name })) },
    host('host12', L('Lab host .12', 'Máy lab .12'), `${ADDR.host12}/24`, '10.20.30.1', { x: 860, y: 240 }),
    host('host40', L('Lab host .40', 'Máy lab .40'), `${ADDR.host40}/24`, '10.20.30.1', { x: 860, y: 360 }),
  ];
  const links: Link[] = [
    { id: 'laptop-switch', a: ['laptop', 'eth0'], b: ['switch', 'p1'] },
    { id: 'switch-edge', a: ['switch', 'p2'], b: ['edge', 'lan0'] },
    { id: 'switch-r2', a: ['switch', 'p3'], b: ['r2', 'eth0'] },
    { id: 'switch-r3', a: ['switch', 'p4'], b: ['r3', 'eth0'] },
    { id: 'r2-far99', a: ['r2', 'eth1'], b: ['far99', 'eth0'] },
    { id: 'r3-switch2', a: ['r3', 'eth1'], b: ['switch2', 'p1'] },
    { id: 'switch2-host12', a: ['switch2', 'p2'], b: ['host12', 'eth0'] },
    { id: 'switch2-host40', a: ['switch2', 'p3'], b: ['host40', 'eth0'] },
  ];
  if (options.internet) {
    devices.push(
      { id: 'internet', kind: 'internet', label: L('Internet', 'Internet'), caption: 'ISP · transit', position: { x: 650, y: 30 }, ifaces: [{ name: 'to-edge', address: `${ADDR.isp}/24` }, { name: 'to-web', address: '198.51.100.1/32' }], routes: [{ destination: `${ADDR.web}/32`, iface: 'to-web' }], forwarding: true },
      { ...SERVERS.web.device, position: { x: 860, y: 30 }, ifaces: [{ name: 'eth0', address: SERVERS.web.address }], routes: [{ destination: 'default', via: SERVERS.web.gateway }] },
    );
    links.push({ id: 'edge-internet', a: ['edge', 'wan0'], b: ['internet', 'to-edge'], latency: WAN_LATENCY }, { id: 'internet-web', a: ['internet', 'to-web'], b: ['web', 'eth0'], latency: SERVER_LATENCY });
  }
  return { id: options.id, title: options.title, devices, links, ...(options.lanes ? { lanes: options.lanes } : {}) };
}
