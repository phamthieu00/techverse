import { formatCidr, type Cidr, type Ip } from '../../../sim/addr';
import type { Fabric } from './fabric';
import type { Bgp, BgpNeighbor, Box, Policy, PrefixMatch, RouteKind, Term } from './model';
import { covers, lookup, routerIdOf, sameNet, type Route, type Table } from './routing';

/** BGP: who talks to whom, what each one says, and which of the answers wins. */

export interface BgpPath {
  net: Cidr;
  /** The networks on the way, nearest first. */
  path: readonly number[];
  localPref: number;
  med: number;
  /** `null` for a network of its own. */
  nextHop: Ip | null;
  from: { kind: 'own' | 'ebgp' | 'ibgp'; ip: Ip; routerId: Ip };
  source: RouteKind;
  /** Whether the router knows a way to the next hop. Without one the path is useless. */
  usable: boolean;
  best: boolean;
}

export interface Session {
  neighbor: BgpNeighbor;
  state: 'Established' | 'Active' | 'Idle';
  /** The device at the other end, once the two have found each other. */
  peer: string | null;
  /** The address the other side sees. */
  own: Ip | null;
}

export interface BgpView {
  sessions: Session[];
  paths: BgpPath[];
  /** What was sent to each neighbour, by address. */
  sent: Map<Ip, BgpPath[]>;
  /** What came in from each neighbour, before any filter. */
  received: Map<Ip, BgpPath[]>;
}

const matches = (list: readonly PrefixMatch[], net: Cidr): boolean =>
  list.some(({ net: outer, ge, le }) => {
    if (ge === undefined && le === undefined) return sameNet(outer, net);
    return covers(outer, net) && net.prefix >= (ge ?? outer.prefix) && net.prefix <= (le ?? 32);
  });

function pathMatches(patterns: NonNullable<Term['paths']>, path: readonly number[]): boolean {
  const text = path.join(' ');
  for (const { action, pattern } of patterns) {
    try {
      // `_` stands for a space, or for either end.
      if (new RegExp(pattern.replaceAll('_', '(?:^|$| )')).test(text)) return action === 'permit';
    } catch {
      // Half a bracket matches nothing.
    }
  }
  return false;
}

const word = (kind: RouteKind): NonNullable<Term['sources']>[number] => (kind === 'ebgp' || kind === 'ibgp' ? 'bgp' : kind === 'ospf-ext' ? 'ospf' : kind);

const applyAll = (policies: readonly Policy[], path: BgpPath, own: Ip | null): BgpPath | null => policies.reduce<BgpPath | null>((kept, policy) => kept && applyPolicy(policy, kept, own), path);

/** Sends a path through a policy. Returns the changed path, or `null` when it is refused. */
function applyPolicy(policy: Policy, path: BgpPath, own: Ip | null): BgpPath | null {
  let out = path;
  for (const term of policy.terms) {
    if (term.prefixes && !matches(term.prefixes, path.net)) continue;
    if (term.except && matches(term.except, path.net)) continue;
    if (term.sources && !term.sources.includes(word(path.source))) continue;
    if (term.paths && !pathMatches(term.paths, path.path)) continue;
    if (term.action === 'reject') return null;
    out = { ...out, localPref: term.localPref ?? out.localPref, med: term.med ?? out.med, path: [...(term.prepend ?? []), ...out.path], nextHop: term.nextHopSelf ? own : out.nextHop };
    if (term.action === 'accept') return out;
  }
  if (policy.otherwise === 'usual') return word(path.source) === 'bgp' ? out : null;
  return policy.otherwise === 'accept' ? out : null;
}

function better(a: BgpPath, b: BgpPath): number {
  const outside = (path: BgpPath) => (path.from.kind === 'ibgp' ? 1 : 0);
  return Number(b.from.kind === 'own') - Number(a.from.kind === 'own') || b.localPref - a.localPref || a.path.length - b.path.length || a.med - b.med || outside(a) - outside(b) || a.from.routerId - b.from.routerId || a.from.ip - b.from.ip;
}

const holds = (box: Box, isUp: (iface: string) => boolean, ip: Ip): string | undefined => Object.values(box.ifaces).find((iface) => isUp(iface.id) && iface.ips.some((address) => address.ip === ip))?.id;

/** The address a router uses when it speaks to a neighbour. */
function sourceFor(box: Box, neighbor: BgpNeighbor, table: Table): Ip | null {
  const iface = neighbor.source ?? lookup(table, neighbor.ip)?.hops[0]?.iface;
  return (iface !== undefined && box.ifaces[iface]?.ips[0]?.ip) || null;
}

export function solveBgp(fabric: Fabric, tables: ReadonlyMap<string, Table>): Map<string, BgpView> {
  const speakers = fabric.net.boxes.filter((box): box is Box & { bgp: Bgp } => box.bgp !== null && !fabric.net.off?.has(box.id));
  const views = new Map<string, BgpView>();
  const up = (box: Box) => (iface: string) => fabric.isUp(box.id, iface);
  const ids = new Map(speakers.map((box) => [box.id, routerIdOf(box, box.bgp.routerId, up(box))]));

  for (const box of speakers) {
    const table = tables.get(box.id) ?? [];
    const sessions = box.bgp.neighbors.map((neighbor): Session => {
      const route = lookup(table, neighbor.ip);
      const own = sourceFor(box, neighbor, table);
      const idle: Session = { neighbor, state: 'Idle', peer: null, own };
      if (!neighbor.enabled || !route || route.discard || own === null) return idle;
      const peer = speakers.find((other) => other !== box && holds(other, up(other), neighbor.ip));
      const back = peer?.bgp.neighbors.find((entry) => entry.ip === own && entry.enabled);
      const direct = route.kind === 'connected' && fabric.segment(box.id, route.hops[0].iface).some((joint) => joint.device === peer?.id);
      const inside = neighbor.asn === box.bgp.asn;
      if (!inside && !neighbor.multihop && route.kind !== 'connected') return idle;
      if (!peer || !back || (route.kind === 'connected' && !direct)) return { ...idle, state: 'Active' };
      if (peer.bgp.asn !== neighbor.asn || back.asn !== box.bgp.asn) return idle;
      const theirs = tables.get(peer.id) ?? [];
      return sourceFor(peer, back, theirs) === neighbor.ip ? { neighbor, state: 'Established', peer: peer.id, own } : { ...idle, state: 'Active' };
    });
    views.set(box.id, { sessions, paths: [], sent: new Map(), received: new Map() });
  }

  const own = new Map(
    speakers.map((box) => {
      const table = tables.get(box.id) ?? [];
      const id = ids.get(box.id) as Ip;
      const make = (route: Route): BgpPath => ({ net: route.net, path: [], localPref: 100, med: 0, nextHop: null, from: { kind: 'own', ip: 0, routerId: id }, source: route.kind, usable: true, best: false });
      const announced = table.filter((route) => box.bgp.networks.some((net) => sameNet(net, route.net)) || box.bgp.redistribute.includes(route.kind));
      return [box.id, { announced: announced.map(make), table: box.bgp.fromTable ? table.map(make) : [] }];
    }),
  );

  // Everybody tells everybody, until nobody has anything new to say.
  let before = '';
  for (let round = 0; round < 16; round += 1) {
    for (const box of speakers) {
      const view = views.get(box.id) as BgpView;
      const table = tables.get(box.id) ?? [];
      const learned = view.sessions.flatMap(({ neighbor, state, own: self }) =>
        state !== 'Established'
          ? []
          : (view.received.get(neighbor.ip) ?? []).flatMap((path) => {
              const kept = applyAll(neighbor.in, path, self);
              return kept ? [{ ...kept, usable: kept.nextHop !== null && reachable(table, kept.nextHop) }] : [];
            }),
      );
      const groups = new Map<string, BgpPath[]>();
      for (const path of [...(own.get(box.id)?.announced ?? []), ...learned]) {
        const key = formatCidr(path.net);
        groups.set(key, [...(groups.get(key) ?? []), path]);
      }
      view.paths = [...groups.values()].flatMap((group) => {
        const best = group.filter((path) => path.usable).sort(better)[0];
        return group.map((path) => ({ ...path, best: path === best }));
      });
    }
    for (const box of speakers) {
      const view = views.get(box.id) as BgpView;
      for (const { neighbor, state, peer, own: self } of view.sessions) {
        if (state !== 'Established' || peer === null) continue;
        const inside = neighbor.asn === box.bgp.asn;
        const candidates = [...view.paths.filter((path) => path.best && active(box, path, tables.get(box.id) ?? [])), ...(own.get(box.id)?.table ?? [])];
        const sent = candidates.flatMap((path): BgpPath[] => {
          // What came from inside is not told inside again, and nobody is told what they said themselves.
          if (path.from.kind === 'ibgp' && inside) return [];
          if (path.from.kind !== 'own' && path.from.ip === neighbor.ip) return [];
          const told = applyAll(neighbor.out, path, self);
          if (!told) return [];
          const hop = !inside || neighbor.nextHopSelf || told.nextHop === null ? self : told.nextHop;
          return [{ ...told, path: inside ? told.path : [box.bgp.asn, ...told.path], nextHop: hop, localPref: inside ? told.localPref : 100, med: inside || path.from.kind === 'own' || told.med !== path.med ? told.med : 0 }];
        });
        view.sent.set(neighbor.ip, sent);
        const target = views.get(peer) as BgpView;
        const targetAsn = fabric.boxes.get(peer)?.bgp?.asn as number;
        const from = { kind: inside ? ('ibgp' as const) : ('ebgp' as const), ip: self as Ip, routerId: ids.get(box.id) as Ip };
        const heard = sent.filter((path) => inside || !path.path.includes(targetAsn)).map((path): BgpPath => ({ ...path, from, source: from.kind, best: false }));
        target.received.set(self as Ip, heard);
      }
    }
    const now = JSON.stringify([...views].map(([id, view]) => [id, view.paths]));
    if (now === before) break;
    before = now;
  }
  return views;
}

/**
 * Junos tells others only about routes it uses itself: a network it is connected to hides the same network heard by BGP.
 * Cisco passes on its best path whether or not the routing table took it.
 */
function active(box: Box & { bgp: Bgp }, path: BgpPath, table: Table): boolean {
  if (!box.bgp.fromTable || path.from.kind === 'own') return true;
  const distance = path.from.kind === 'ibgp' ? box.distance.ibgp : box.distance.ebgp;
  return !table.some((route) => sameNet(route.net, path.net) && route.distance < distance);
}

const reachable = (table: Table, ip: Ip): boolean => {
  const route = lookup(table, ip);
  return route !== undefined && !route.discard && route.kind !== 'ebgp' && route.kind !== 'ibgp' && route.net.prefix > 0;
};

/** The winners as entries of the routing table. */
export function bgpRoutes(box: Box, view: BgpView | undefined, table: Table): Route[] {
  return (view?.paths ?? []).flatMap((path): Route[] => {
    if (!path.best || path.from.kind === 'own' || path.nextHop === null) return [];
    const way = lookup(table, path.nextHop);
    if (!way) return [];
    const inside = path.from.kind === 'ibgp';
    const hops = way.hops.map((hop) => ({ via: hop.via ?? path.nextHop, iface: hop.iface }));
    return [{ net: path.net, kind: inside ? 'ibgp' : 'ebgp', distance: inside ? box.distance.ibgp : box.distance.ebgp, metric: path.med, hops }];
  });
}
