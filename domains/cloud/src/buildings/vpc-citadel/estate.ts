import { L, same, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type Label, type StatePanel, type Trace, type TraceBuilder, type TraceLink, type TraceNode } from '@techverse/lab-engine';
import { say } from '../../text';
import { inCidr, parseCidr } from './network';

/**
 * Several networks and the ways between them. `network.ts` follows packets
 * inside one VPC; here a whole VPC is one node, and the questions are the ones
 * between VPCs:
 *
 *   - a VPC route table picks the most specific route; a peering connection
 *     delivers only to addresses of the peer VPC itself and never further;
 *   - a transit gateway looks a packet up in the one route table its source
 *     attachment is associated with, so a path and its reply can use two
 *     different tables, and both must know the way;
 *   - a gateway endpoint is a route to the addresses of S3; an interface
 *     endpoint is a network interface with a private address, a security group
 *     and, with private DNS, the public name of the service.
 *
 * Service addresses are documentation addresses, not the real ones.
 */

export type SiteId = 'orders' | 'search' | 'staging' | 'shared' | 'office';

export interface Site {
  id: SiteId;
  name: LocalizedText;
  cidr: string;
  /** The machine that sends and answers in this network. */
  host: string;
  attachment: string;
}

export const SITES: Record<SiteId, Site> = {
  orders: { id: 'orders', name: same('orders'), cidr: '10.0.0.0/16', host: '10.0.11.20', attachment: 'tgw-attach-0a1c3e5b7d9f24681' },
  search: { id: 'search', name: same('search'), cidr: '10.1.0.0/16', host: '10.1.11.20', attachment: 'tgw-attach-0b2d4f6a8c1e35792' },
  staging: { id: 'staging', name: same('staging'), cidr: '10.2.0.0/16', host: '10.2.11.20', attachment: 'tgw-attach-0c3e5a7b9d2f46813' },
  shared: { id: 'shared', name: L('shared services', 'dịch vụ dùng chung'), cidr: '10.100.0.0/16', host: '10.100.11.20', attachment: 'tgw-attach-0d4f6b8a1c3e57924' },
  office: { id: 'office', name: L('office', 'văn phòng'), cidr: '192.168.0.0/16', host: '192.168.10.20', attachment: 'tgw-attach-0e5a7c9b2d4f68135' },
};
export const SITE_IDS = Object.keys(SITES) as SiteId[];

export const TGW_ID = 'tgw-0f6b8d1a3c5e79246';
export const S3_PREFIX_LIST = 'pl-6da54004';
const S3_ADDRESSES = '198.51.100.0/24';
export const S3_IP = '198.51.100.40';
export const PAYMENT_IP = '203.0.113.80';
export const SECRETS_NAME = 'secretsmanager.eu-west-1.amazonaws.com';
export const SECRETS_PUBLIC_IP = '203.0.113.90';
export const SECRETS_PRIVATE_IP = '10.0.21.55';

export type Target = 'local' | 'peering' | 'tgw' | 'nat' | 's3-endpoint';

export interface EstateRoute {
  destination: string;
  target: Target;
  /** The VPC on the other end of a peering or VPN connection. */
  via?: SiteId;
}

export interface TgwTable {
  name: string;
  associated: SiteId[];
  /** Attachments whose addresses are propagated into this table. */
  propagated: SiteId[];
}

export interface Estate {
  routes: Record<SiteId, EstateRoute[]>;
  tables: TgwTable[];
}

const bitsOf = (destination: string) => parseCidr(destination === S3_PREFIX_LIST ? S3_ADDRESSES : destination)?.bits ?? -1;
const covers = (destination: string, ip: string) => inCidr(ip, destination === S3_PREFIX_LIST ? S3_ADDRESSES : destination);

/** The most specific route for an address. */
export function lookup(routes: EstateRoute[], ip: string): EstateRoute | undefined {
  return routes.filter((route) => covers(route.destination, ip)).sort((a, b) => bitsOf(b.destination) - bitsOf(a.destination))[0];
}

export type LegCode = 'delivered' | 'internet' | 's3-endpoint' | 'no-route' | 'not-transitive' | 'tgw-no-route' | 'private-to-internet';

export interface Leg {
  from: SiteId;
  ip: string;
  code: LegCode;
  route?: EstateRoute;
  table?: TgwTable;
  /** Where the packet arrived, or where it was dropped. */
  at: SiteId | 'tgw' | 'nat' | 's3';
}

const isPrivate = (ip: string) => ['10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16'].some((cidr) => inCidr(ip, cidr));

export function send(estate: Estate, from: SiteId, ip: string): Leg {
  const route = lookup(estate.routes[from], ip);
  const leg = (code: LegCode, at: Leg['at'], table?: TgwTable): Leg => ({ from, ip, code, at, ...(route ? { route } : {}), ...(table ? { table } : {}) });
  if (!route) return leg('no-route', from);
  switch (route.target) {
    case 'local':
      return leg('delivered', from);
    case 's3-endpoint':
      return leg('s3-endpoint', 's3');
    case 'nat':
      return isPrivate(ip) ? leg('private-to-internet', 'nat') : leg('internet', 'nat');
    case 'peering': {
      const peer = route.via ?? from;
      return inCidr(ip, SITES[peer].cidr) ? leg('delivered', peer) : leg('not-transitive', peer);
    }
    case 'tgw': {
      const table = estate.tables.find((entry) => entry.associated.includes(from));
      const to = table?.propagated.find((site) => inCidr(ip, SITES[site].cidr));
      return to ? leg('delivered', to, table) : leg('tgw-no-route', 'tgw', table);
    }
  }
}

export interface RoundTrip {
  ok: boolean;
  forward: Leg;
  back?: Leg;
}

/** A connection needs a way there and a way back. */
export function roundTrip(estate: Estate, from: SiteId, to: SiteId): RoundTrip {
  const forward = send(estate, from, SITES[to].host);
  if (forward.code !== 'delivered') return { ok: false, forward };
  const back = send(estate, to, SITES[from].host);
  return { ok: back.code === 'delivered', forward, back };
}

// --- Endpoints --------------------------------------------------------------------------------

export type S3Policy = 'full' | 'org' | 'org-and-ecr';
export type BucketOwner = 'own' | 'foreign' | 'aws';

/** What the policy of the S3 endpoint says about a bucket. It is asked only when traffic uses the endpoint. */
export const policyAllows = (policy: S3Policy, owner: BucketOwner) => policy === 'full' || owner === 'own' || (policy === 'org-and-ecr' && owner === 'aws');

export function s3Call(estate: Estate, policy: S3Policy, owner: BucketOwner): { path: 'endpoint' | 'nat' | 'none'; ok: boolean } {
  const leg = send(estate, 'orders', S3_IP);
  if (leg.code === 's3-endpoint') return { path: 'endpoint', ok: policyAllows(policy, owner) };
  return leg.code === 'internet' ? { path: 'nat', ok: true } : { path: 'none', ok: false };
}

export interface InterfaceEndpoint {
  privateDns: boolean;
  /** Sources that may connect to port 443 of the endpoint. */
  allowFrom: string[];
}

export interface SecretCall {
  ip: string;
  path: 'private' | 'nat' | 'none';
  ok: boolean;
}

/** One HTTPS call to Secrets Manager by its normal name, from an address in the orders VPC. */
export function secretCall(estate: Estate, endpoint: InterfaceEndpoint | undefined, source: string): SecretCall {
  if (endpoint?.privateDns) return { ip: SECRETS_PRIVATE_IP, path: 'private', ok: endpoint.allowFrom.some((cidr) => inCidr(source, cidr)) };
  const out = send(estate, 'orders', SECRETS_PUBLIC_IP).code === 'internet';
  return { ip: SECRETS_PUBLIC_IP, path: out ? 'nat' : 'none', ok: out };
}

// --- Traces -----------------------------------------------------------------------------------

const TARGET_TEXT: Record<Target, string> = { local: 'local', peering: 'pcx', tgw: TGW_ID, nat: 'nat-0b5e8d1c4a7f93620', 's3-endpoint': 'vpce-0a7c9e2b4d6f81357 (S3)' };

export const routeText = (route: EstateRoute, from?: SiteId): string => (route.target === 'peering' && route.via ? (from === 'office' || route.via === 'office' ? `vpn (${route.via})` : `pcx (${from ?? ''}-${route.via})`) : TARGET_TEXT[route.target]);

export function vpcRoutes(estate: Estate, site: SiteId, used?: EstateRoute): StatePanel {
  return {
    id: `routes-${site}`,
    nodeId: site,
    title: say('Routes of {s}', 'Tuyến của {s}', { s: SITES[site].name }),
    rows: [
      ...estate.routes[site].map((route) => ({ label: route.destination, value: route === used ? L(`${routeText(route, site)} ← match`, `${routeText(route, site)} ← khớp`) : routeText(route, site), changed: route === used })),
      ...(used ? [] : [{ label: L('no match', 'không khớp'), value: 'drop', changed: true }]),
    ],
  };
}

export function tgwRoutes(table: TgwTable, ip: string): StatePanel {
  const hit = table.propagated.find((site) => inCidr(ip, SITES[site].cidr));
  return {
    id: `tgw-${table.name}`,
    nodeId: 'tgw',
    title: say('Transit gateway table {t}', 'Bảng định tuyến {t} của transit gateway', { t: table.name }),
    rows: [
      ...table.propagated.map((site) => ({ label: SITES[site].cidr, value: site === hit ? L(`${site} ← match`, `${site} ← khớp`) : same(site), changed: site === hit })),
      ...(hit ? [] : [{ label: ip, value: L('no route: drop', 'không có tuyến: drop'), changed: true }]),
    ],
  };
}

export interface EstateStage {
  t: TraceBuilder;
  estate: Estate;
}

export interface EstateNodes {
  sites: SiteId[];
  tgw?: boolean;
  /** Nodes outside the company network. */
  outside?: ('nat' | 's3' | 'secrets' | 'internet')[];
}

const POSITION: Record<SiteId, { x: number; y: number }> = { orders: { x: 0, y: 40 }, search: { x: 0, y: 190 }, staging: { x: 0, y: 340 }, shared: { x: 700, y: 190 }, office: { x: 700, y: 340 } };

export function estateStage(id: string, title: LocalizedText, estate: Estate, { sites, tgw, outside = [] }: EstateNodes): EstateStage {
  const outer: Record<'nat' | 's3' | 'secrets' | 'internet', TraceNode> = {
    nat: { id: 'nat', kind: 'nat', label: same('NAT gateway'), caption: L('in orders', 'trong orders'), position: { x: 350, y: 40 } },
    s3: { id: 's3', kind: 'service', label: same('Amazon S3'), caption: S3_PREFIX_LIST, position: { x: 700, y: -60 } },
    secrets: { id: 'secrets', kind: 'service', label: same('Secrets Manager'), caption: SECRETS_NAME, position: { x: 700, y: 60 } },
    internet: { id: 'internet', kind: 'client', label: same('Internet'), caption: 'pay.example', position: { x: 1000, y: 40 } },
  };
  const nodes: TraceNode[] = [
    ...sites.map((site): TraceNode => ({ id: site, kind: site === 'office' ? 'client' : 'server', label: SITES[site].name, caption: `${site === 'office' ? 'VPN' : 'VPC'} · ${SITES[site].cidr}`, position: POSITION[site] })),
    ...(tgw ? [{ id: 'tgw', kind: 'router', label: same('Transit gateway'), caption: TGW_ID, position: { x: 350, y: 190 } } satisfies TraceNode] : []),
    ...outside.map((name) => outer[name]),
  ];
  const links: TraceLink[] = [];
  const join = (a: string, b: string, label: Label) => links.push({ id: `${a}-${b}`, a, b, label });
  if (tgw) sites.forEach((site) => join(site, 'tgw', site === 'office' ? 'Site-to-Site VPN' : 'attachment'));
  else if (sites.includes('shared')) sites.filter((site) => site !== 'shared').forEach((site) => join(site, 'shared', site === 'office' ? 'Site-to-Site VPN' : 'peering'));
  const has = (name: 'nat' | 's3' | 'secrets' | 'internet') => outside.includes(name);
  if (has('nat')) join('orders', 'nat', '0.0.0.0/0');
  if (has('s3')) join('orders', 's3', 'gateway endpoint');
  if (has('secrets')) join('orders', 'secrets', 'interface endpoint');
  for (const name of ['s3', 'secrets', 'internet'] as const) if (has('nat') && has(name)) join('nat', name, L('public path', 'đường công cộng'));
  return { t: traceBuilder({ id, title, nodes, links, lanes: nodes.map((node) => node.id) }), estate };
}

const DROP_TEXT: Record<Exclude<LegCode, 'delivered' | 'internet' | 's3-endpoint'>, LocalizedText> = {
  'no-route': L('No route in this VPC covers the address. The packet is dropped at its source.', 'Không tuyến nào trong VPC này phủ địa chỉ đó. Gói tin bị drop ngay tại nguồn.'),
  'not-transitive': L('The packet arrives over a direct connection, and its destination is not an address of this VPC. Such a connection does not forward to a third network, whatever the route tables say.', 'Gói tin tới qua một kết nối trực tiếp, và đích của nó không phải địa chỉ trong VPC này. Kết nối kiểu đó không chuyển tiếp sang mạng thứ ba, dù bảng định tuyến ghi gì.'),
  'tgw-no-route': L('The table of the sending attachment has no route for this address, so the transit gateway drops the packet.', 'Bảng của attachment gửi tới không có tuyến cho địa chỉ này, nên transit gateway drop gói tin.'),
  'private-to-internet': L('A private address does not exist on the internet. The packet leaves for the NAT gateway and is lost.', 'Địa chỉ private không tồn tại trên Internet. Gói tin đi ra NAT gateway rồi mất.'),
};

/** Follows one packet as steps of the trace. */
export function drawLeg(stage: EstateStage, leg: Leg, title: LocalizedText, detail: LocalizedText): void {
  const { t, estate } = stage;
  const routes = vpcRoutes(estate, leg.from, leg.route);
  if (leg.code === 'no-route') {
    t.local(leg.from, { status: 'dropped', title, detail: DROP_TEXT['no-route'], state: [routes] });
    return;
  }
  if (leg.route?.target === 'tgw') {
    t.hop(leg.from, 'tgw', { title, detail, state: [routes] });
    const state = leg.table ? [tgwRoutes(leg.table, leg.ip)] : [];
    if (leg.code === 'delivered') t.hop('tgw', leg.at, { title: say('Table {t} knows the way', 'Bảng {t} biết đường', { t: leg.table?.name ?? '' }), detail: say('The sender\'s attachment is associated with this table, so this one is asked and no other.', 'Attachment của bên gửi được associate với bảng này, nên chỉ bảng này được hỏi.'), state });
    else t.local('tgw', { status: 'dropped', title: L('Dropped by the transit gateway', 'Bị transit gateway drop'), detail: DROP_TEXT['tgw-no-route'], state });
    return;
  }
  if (leg.route?.target === 'peering') {
    t.hop(leg.from, leg.at, { title, detail, state: [routes] });
    if (leg.code === 'not-transitive') t.local(leg.at, { status: 'dropped', title: say('{ip} is not here', '{ip} không ở đây', { ip: leg.ip }), detail: DROP_TEXT['not-transitive'] });
  }
}

/** A connection between two networks: the request, and the reply if the request arrived. */
export function drawTrip(stage: EstateStage, from: SiteId, to: SiteId, detail: LocalizedText, options: { shouldFail?: boolean; showReply?: boolean } = {}): RoundTrip {
  const trip = roundTrip(stage.estate, from, to);
  drawLeg(stage, trip.forward, say('{a} calls {b}', '{a} gọi {b}', { a: SITES[from].name, b: SITES[to].name }), detail);
  if (trip.back && (options.showReply || !trip.ok)) {
    drawLeg(stage, trip.back, say('Reply to {a}', 'Trả lời {a}', { a: SITES[from].name }), say('The reply is a packet of its own. It starts in {b} and needs a route back to {ip}.', 'Gói trả lời là một gói tin riêng. Nó xuất phát từ {b} và cần một tuyến về {ip}.', { b: SITES[to].name, ip: SITES[from].host }));
  }
  if (options.shouldFail && trip.ok) stage.t.local(to, { status: 'error', title: say('{a} got in', '{a} đã vào được', { a: SITES[from].name }), detail: L('These two networks must not talk to each other.', 'Hai mạng này không được phép nói chuyện với nhau.') });
  return trip;
}

export const estateTrace = (stage: EstateStage, outcome: Trace['outcome'], facts?: Trace['facts']): Trace => stage.t.build(outcome, facts);

// --- Ready-made estates -------------------------------------------------------------------------

const LOCAL = (site: SiteId): EstateRoute => ({ destination: SITES[site].cidr, target: 'local' });
export const PRIVATE_RANGES = ['10.0.0.0/8', '192.168.0.0/16'];

export type Hub = 'peering' | 'tgw-one' | 'tgw-one-way' | 'tgw-split';
export type VpcRouting = 'shared' | 'private' | 'all';

const PROD: SiteId[] = ['orders', 'search'];
const TABLES: Record<Exclude<Hub, 'peering'>, TgwTable[]> = {
  'tgw-one': [{ name: 'default', associated: SITE_IDS, propagated: SITE_IDS }],
  'tgw-one-way': [
    { name: 'prod', associated: PROD, propagated: ['orders', 'search', 'shared', 'office'] },
    { name: 'staging', associated: ['staging'], propagated: ['shared'] },
    // The mistake: nothing propagates staging into the table that shared services uses.
    { name: 'shared', associated: ['shared', 'office'], propagated: ['orders', 'search', 'shared', 'office'] },
  ],
  'tgw-split': [
    { name: 'prod', associated: PROD, propagated: ['orders', 'search', 'shared', 'office'] },
    { name: 'staging', associated: ['staging'], propagated: ['shared'] },
    { name: 'shared', associated: ['shared', 'office'], propagated: SITE_IDS },
  ],
};

export function buildEstate(hub: Hub, routing: VpcRouting = 'private', s3Endpoint = false): Estate {
  const target: Pick<EstateRoute, 'target' | 'via'> = hub === 'peering' ? { target: 'peering', via: 'shared' } : { target: 'tgw' };
  const wanted = routing === 'shared' ? [SITES.shared.cidr] : routing === 'private' ? PRIVATE_RANGES : ['0.0.0.0/0'];
  const spoke = (site: SiteId): EstateRoute[] => [
    LOCAL(site),
    ...(s3Endpoint && site === 'orders' ? [{ destination: S3_PREFIX_LIST, target: 's3-endpoint' } satisfies EstateRoute] : []),
    ...wanted.map((destination): EstateRoute => ({ destination, ...target })),
    ...(site === 'orders' && routing !== 'all' ? [{ destination: '0.0.0.0/0', target: 'nat' } satisfies EstateRoute] : []),
  ];
  const others = SITE_IDS.filter((site) => site !== 'shared');
  const shared: EstateRoute[] = [LOCAL('shared'), ...(hub === 'peering' ? others.map((via): EstateRoute => ({ destination: SITES[via].cidr, target: 'peering', via })) : PRIVATE_RANGES.map((destination): EstateRoute => ({ destination, target: 'tgw' })))];
  return {
    routes: { orders: spoke('orders'), search: spoke('search'), staging: spoke('staging'), shared, office: [LOCAL('office'), { destination: '10.0.0.0/8', ...target }] },
    tables: hub === 'peering' ? [] : TABLES[hub],
  };
}
