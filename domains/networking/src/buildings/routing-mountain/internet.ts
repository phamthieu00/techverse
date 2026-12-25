import { L, type LocalizedText } from '@techverse/i18n';
import type { StatePanel, TraceLink, TraceNode } from '@techverse/lab-engine';
import { compareRoutes, converge, forward, type Reason, type Rib, type Roa, type Route, type Speaker, type World } from './bgp';

/**
 * The piece of internet used by the BGP units: the shop (AS 64500, routers
 * edge1 and edge2) buys transit from Northline (AS 64501, flat rate) and
 * Meridian (AS 64502, billed by volume). Both buy from Backbone (AS 64503).
 */
export const ASN = { shop: 64500, northline: 64501, meridian: 64502, backbone: 64503, optimizer: 64505, metro: 64506, campus: 64507, partner: 64508, hijacker: 64511 } as const;

export const PREFIX = { shop: '2001:db8:4000::/36', metro: '2001:db8:6000::/36', campus: '2001:db8:7000::/36', partner: '2001:db8:a000::/36' } as const;
/** One host in each network. */
export const HOST = { shop: '2001:db8:4100::80', metro: '2001:db8:6001::7', campus: '2001:db8:7001::7', partner: '2001:db8:a123::10' } as const;

export const ROAS: Roa[] = [
  { prefix: PREFIX.shop, maxLength: 36, asn: ASN.shop },
  { prefix: PREFIX.partner, maxLength: 36, asn: ASN.partner },
];

export const ISP: TraceNode[] = [
  { id: 'edge1', kind: 'router', label: L('edge1', 'edge1'), caption: 'AS 64500', position: { x: 0, y: 60 } },
  { id: 'edge2', kind: 'router', label: L('edge2', 'edge2'), caption: 'AS 64500', position: { x: 0, y: 260 } },
  { id: 'northline', kind: 'internet', label: L('Northline', 'Northline'), caption: L('AS 64501, flat rate', 'AS 64501, giá cố định'), position: { x: 260, y: 60 } },
  { id: 'meridian', kind: 'internet', label: L('Meridian', 'Meridian'), caption: L('AS 64502, metered', 'AS 64502, tính theo lưu lượng'), position: { x: 260, y: 260 } },
  { id: 'backbone', kind: 'internet', label: L('Backbone', 'Backbone'), caption: 'AS 64503', position: { x: 520, y: 160 } },
];
export const METRO_NODE: TraceNode = { id: 'metro', kind: 'client', label: L('Metro Mobile', 'Metro Mobile'), caption: 'AS 64506', position: { x: 520, y: 0 } };
export const CAMPUS_NODE: TraceNode = { id: 'campus', kind: 'client', label: L('Campus Net', 'Campus Net'), caption: 'AS 64507', position: { x: 520, y: 330 } };
export const PARTNER_NODE: TraceNode = { id: 'partner', kind: 'server', label: L('Card partner', 'Đối tác thẻ'), caption: 'AS 64508', position: { x: 780, y: 160 } };

/** Speakers that have a node on the canvas become links; the rest of the world stays invisible. */
export function linksFor(world: World, nodes: readonly TraceNode[]): TraceLink[] {
  const shown = new Set(nodes.map((node) => node.id));
  return world.sessions
    .filter((session) => shown.has(session.a) && shown.has(session.b))
    .map((session) => ({ id: `${session.a}-${session.b}`, a: session.a, b: session.b, label: session.kind === 'ibgp' ? 'iBGP' : 'eBGP' }));
}

export interface ShopPolicy {
  localPrefA: number;
  localPrefB: number;
  nextHopSelf: boolean;
  exportFilter: 'own' | 'none';
  prependB: number;
  announce: 'both' | 'a-only' | 'split';
}

export const SOUND_POLICY: ShopPolicy = { localPrefA: 200, localPrefB: 100, nextHopSelf: true, exportFilter: 'own', prependB: 2, announce: 'both' };

export const SPLIT = ['2001:db8:4000::/37', '2001:db8:4800::/37'] as const;

const speaker = (id: keyof typeof ASN | 'edge1' | 'edge2', routerId: number, prefixes: string[], rov: boolean): Speaker => ({
  id,
  asn: id === 'edge1' || id === 'edge2' ? ASN.shop : ASN[id],
  routerId,
  originates: prefixes.map((prefix) => ({ prefix })),
  rov,
});

export function internet(policy: ShopPolicy): World {
  const edges = [speaker('edge1', 1, [], false), speaker('edge2', 2, [], false)].map((edge) => ({
    ...edge,
    originates: [
      { prefix: PREFIX.shop, ...(policy.announce === 'a-only' ? { onlyTo: ['northline'] } : {}) },
      ...(policy.announce === 'split' ? SPLIT.map((prefix) => ({ prefix, onlyTo: ['northline'] })) : []),
    ],
  }));
  return {
    speakers: [
      ...edges,
      speaker('northline', 30, [], true),
      speaker('meridian', 20, [], false),
      speaker('backbone', 40, [], true),
      speaker('metro', 50, [PREFIX.metro], false),
      speaker('campus', 60, [PREFIX.campus], false),
      speaker('partner', 70, [PREFIX.partner], false),
    ],
    sessions: [
      { a: 'edge1', b: 'edge2', kind: 'ibgp' },
      { a: 'northline', b: 'edge1', kind: 'customer' },
      { a: 'meridian', b: 'edge2', kind: 'customer' },
      { a: 'backbone', b: 'northline', kind: 'customer' },
      { a: 'backbone', b: 'meridian', kind: 'customer' },
      { a: 'northline', b: 'metro', kind: 'customer' },
      { a: 'meridian', b: 'campus', kind: 'customer' },
      { a: 'backbone', b: 'partner', kind: 'customer' },
    ],
    roas: ROAS,
    shop: { asn: ASN.shop, localPref: { northline: policy.localPrefA, meridian: policy.localPrefB }, nextHopSelf: policy.nextHopSelf, exportFilter: policy.exportFilter, prepend: { meridian: policy.prependB } },
  };
}

export const cut = (world: World, a: string, b: string): World => ({ ...world, sessions: world.sessions.filter((session) => !((session.a === a && session.b === b) || (session.a === b && session.b === a))) });

// --- Traffic -----------------------------------------------------------------------------

/** Share of the shop’s traffic exchanged with each network, in percent. */
export const DEMAND = { metro: 30, campus: 10, partner: 60 } as const;
type Remote = keyof typeof DEMAND;
export const REMOTES = Object.keys(DEMAND) as Remote[];

export interface Report {
  world: World;
  rib: Rib;
  /** Percent of traffic that crosses Meridian’s metered port, and percent that is lost. */
  outViaB: number;
  outLost: number;
  inViaB: number;
  inLost: number;
  /** Pairs of outside networks whose traffic crosses the shop. */
  transit: string[];
}

const usesPort = (hops: string[], a: string, b: string) => hops.some((hop, index) => (hop === a && hops[index + 1] === b) || (hop === b && hops[index + 1] === a));

export function measure(world: World): Report {
  const rib = converge(world);
  const report: Report = { world, rib, outViaB: 0, outLost: 0, inViaB: 0, inLost: 0, transit: [] };
  for (const remote of REMOTES) {
    // Half of the servers sit behind each edge router.
    for (const edge of ['edge1', 'edge2']) {
      const out = forward(world, rib, edge, HOST[remote]);
      if (out.outcome !== 'delivered') report.outLost += DEMAND[remote] / 2;
      else if (usesPort(out.hops, 'edge2', 'meridian')) report.outViaB += DEMAND[remote] / 2;
    }
    const back = forward(world, rib, remote, HOST.shop);
    if (back.outcome !== 'delivered') report.inLost += DEMAND[remote];
    else if (usesPort(back.hops, 'edge2', 'meridian')) report.inViaB += DEMAND[remote];
    for (const other of REMOTES) {
      if (other === remote) continue;
      if (forward(world, rib, remote, HOST[other]).hops.some((hop) => hop === 'edge1' || hop === 'edge2')) report.transit.push(`${remote} > ${other}`);
    }
  }
  return report;
}

// --- Rendering ---------------------------------------------------------------------------

export const pathText = (route: Route) => (route.path.length === 0 ? 'i' : `${route.path.join(' ')} i`);

/** The candidates one router holds for one prefix, best first. */
export function candidatePanel(rib: Rib, at: string, prefix: string): StatePanel {
  const entry = rib[at]?.[prefix];
  const rows = [...(entry?.candidates ?? [])].sort((a, b) => Number(b === entry?.best) - Number(a === entry?.best)).map((route) => [route.from === entry?.best?.from ? '*>' : route.usable ? '*' : '-', route.from, String(route.localPref), pathText(route), route.learned === 'ibgp' ? 'iBGP' : route.learned === 'ebgp' ? 'eBGP' : L('own', 'của mình')]);
  return { id: `bgp-${at}`, nodeId: at, title: { en: `${at}: routes to ${prefix}`, vi: `${at}: các route tới ${prefix}` }, columns: ['', L('learned from', 'học từ'), 'local-pref', 'AS path', L('session', 'phiên')], rows: rows.length > 0 ? rows : [[L('none', 'không có'), '', '', '', '']] };
}

const REASON_TEXT: Record<Reason, LocalizedText> = {
  'only route': L('it is the only route', 'đây là route duy nhất'),
  'next hop reachable': L('the other route has an unreachable next hop', 'route kia có next hop không tới được'),
  'local preference': L('higher local preference', 'local preference cao hơn'),
  'local origin': L('our own prefix', 'prefix của chính mình'),
  'AS path length': L('shorter AS path', 'AS path ngắn hơn'),
  'eBGP over iBGP': L('eBGP is preferred over iBGP', 'eBGP được ưu tiên hơn iBGP'),
  'router ID': L('lowest router ID, the last tie-breaker', 'router ID nhỏ nhất, tiêu chí phân định cuối cùng'),
};

/** Which step of the decision process made the best route win over the runner-up. */
export function decidedBy(world: World, rib: Rib, at: string, prefix: string): LocalizedText {
  const entry = rib[at]?.[prefix];
  const others = entry?.candidates.filter((route) => route !== entry.best) ?? [];
  if (!entry?.best || others.length === 0) return REASON_TEXT['only route'];
  const routerId = (id: string) => world.speakers.find((item) => item.id === id)?.routerId ?? 0;
  const best = entry.best;
  return REASON_TEXT[compareRoutes(best, others.reduce((current, route) => compareRoutes(current, route, routerId).winner), routerId).reason];
}
