import { contains, formatCidr, maskOf, type Cidr, type Ip } from '../../../sim/addr';
import type { Fabric } from './fabric';
import type { Address, Box, OspfIface, RouteKind } from './model';

/** Routing tables, and OSPF as every router works it out for itself. */

export interface NextHop {
  /** Missing when the destination is on the network of the interface itself. */
  via: Ip | null;
  iface: string;
}

export interface Route {
  net: Cidr;
  kind: RouteKind;
  distance: number;
  metric: number;
  hops: NextHop[];
  discard?: boolean;
}

/** One router's table: the best routes, longest prefix first. */
export type Table = Route[];

export const netOf = ({ ip, prefix }: Address): Cidr => ({ network: (ip & maskOf(prefix)) >>> 0, prefix });
export const sameNet = (a: Cidr, b: Cidr): boolean => a.network === b.network && a.prefix === b.prefix;
/** Whether every address of the second network also lies in the first. */
export const covers = (outer: Cidr, inner: Cidr): boolean => outer.prefix <= inner.prefix && contains(outer, inner.network);

export const lookup = (table: Table, ip: Ip): Route | undefined => table.find((route) => contains(route.net, ip));

/** Of several ways to the same network the smaller distance wins, then the smaller metric. Equals share the work. */
export function choose(candidates: Route[]): Table {
  const best = new Map<string, Route>();
  for (const route of candidates) {
    const key = formatCidr(route.net);
    const known = best.get(key);
    if (!known || route.distance < known.distance || (route.distance === known.distance && route.metric < known.metric)) best.set(key, { ...route, hops: [...route.hops] });
    else if (route.distance === known.distance && route.metric === known.metric && route.kind === known.kind) {
      for (const hop of route.hops) if (!known.hops.some((other) => other.iface === hop.iface && other.via === hop.via)) known.hops.push(hop);
    }
  }
  return [...best.values()].sort((a, b) => b.net.prefix - a.net.prefix || a.net.network - b.net.network);
}

/** Networks of its own, and whatever somebody has written down by hand. */
export function basics(box: Box, isUp: (iface: string) => boolean): Route[] {
  const connected: Route[] = [];
  for (const iface of Object.values(box.ifaces)) {
    if (!isUp(iface.id)) continue;
    for (const address of iface.ips) connected.push({ net: netOf(address), kind: 'connected', distance: 0, metric: 0, hops: [{ via: null, iface: iface.id }] });
  }
  const direct = choose(connected);
  const statics = box.routes.flatMap((route): Route[] => {
    const base = { net: route.dst, kind: 'static' as const, distance: route.distance, metric: 0 };
    if (route.discard) return [{ ...base, hops: [], discard: true }];
    if (route.out !== undefined && !isUp(route.out)) return [];
    if (route.via === undefined) return route.out === undefined ? [] : [{ ...base, hops: [{ via: null, iface: route.out }] }];
    const out = route.out ?? lookup(direct, route.via)?.hops[0].iface;
    return out === undefined ? [] : [{ ...base, hops: [{ via: route.via, iface: out }] }];
  });
  return [...connected, ...statics];
}

// --- OSPF ----------------------------------------------------------------------------------------------

export interface Neighbor {
  iface: string;
  device: string;
  /** The interface of the other router, and its address there. */
  far: string;
  ip: Ip;
  routerId: Ip;
  state: 'Full' | 'ExStart' | 'Exchange';
  /** Full, and yet nothing is learned: the two describe their network in different ways. */
  mute: boolean;
  role: 'DR' | 'BDR' | 'DROther' | null;
}

export function routerIdOf(box: Box, own: Ip | null | undefined, isUp: (iface: string) => boolean): Ip {
  if (own != null) return own;
  const pick = (loopback: boolean) =>
    Object.values(box.ifaces)
      .filter((iface) => (iface.kind === 'loopback') === loopback && isUp(iface.id))
      .flatMap((iface) => iface.ips.map(({ ip }) => ip));
  const loopbacks = pick(true);
  return Math.max(0, ...(loopbacks.length > 0 ? loopbacks : pick(false)));
}

interface Side {
  box: Box;
  iface: string;
  ospf: OspfIface;
  address: Address;
  mtu: number;
  id: Ip;
}

function sideOf(fabric: Fabric, device: string, iface: string): Side | null {
  const box = fabric.boxes.get(device);
  const ospf = box?.ospf?.ifaces[iface];
  const address = box?.ifaces[iface]?.ips[0];
  if (!box || !ospf || !address || !fabric.isUp(device, iface)) return null;
  return { box, iface, ospf, address, mtu: box.ifaces[iface].mtu, id: routerIdOf(box, box.ospf?.routerId, (id) => fabric.isUp(device, id)) };
}

/** Routers that say hello to each other and agree on what a hello has to contain. */
function agree(a: Side, b: Side): boolean {
  if (a.ospf.passive || b.ospf.passive || a.id === b.id) return false;
  if (a.ospf.area !== b.ospf.area || a.ospf.hello !== b.ospf.hello || a.ospf.dead !== b.ospf.dead) return false;
  if (!contains(netOf(a.address), b.address.ip) || !contains(netOf(b.address), a.address.ip)) return false;
  return a.ospf.type === 'p2p' || b.ospf.type === 'p2p' || a.address.prefix === b.address.prefix;
}

/** Refuses the summary of a neighbour that may send packets larger than fit here. */
const refuses = (own: Side, other: Side): boolean => own.ospf.mtu === 'check' && other.ospf.mtu !== 'zero' && other.mtu > own.mtu;

export function neighborsOf(fabric: Fabric, device: string): Neighbor[] {
  const box = fabric.boxes.get(device);
  return Object.keys(box?.ospf?.ifaces ?? {}).flatMap((iface) => {
    const own = sideOf(fabric, device, iface);
    if (!own) return [];
    const others = fabric.segment(device, iface).flatMap((joint) => {
      const side = sideOf(fabric, joint.device, joint.iface);
      return side && agree(own, side) ? [side] : [];
    });
    // Everybody started at the same time, so the highest router ID speaks for the network.
    const order = [own, ...others].map(({ id }) => id).sort((a, b) => b - a);
    return others.map((side): Neighbor => {
      const stuck = refuses(own, side) ? 'ExStart' : refuses(side, own) ? 'Exchange' : null;
      const place = order.indexOf(side.id);
      return {
        iface,
        device: side.box.id,
        far: side.iface,
        ip: side.address.ip,
        routerId: side.id,
        state: stuck ?? 'Full',
        mute: own.ospf.type !== side.ospf.type,
        role: own.ospf.type === 'p2p' ? null : place === 0 ? 'DR' : place === 1 ? 'BDR' : 'DROther',
      };
    });
  });
}

/** What the routers learn from each other. `tables` are the tables without OSPF, for what they pass on. */
export function ospfRoutes(fabric: Fabric, neighbors: ReadonlyMap<string, Neighbor[]>, tables: ReadonlyMap<string, Table>, device: string): Route[] {
  const box = fabric.boxes.get(device);
  if (!box?.ospf) return [];
  const dist = new Map<string, number>([[device, 0]]);
  const hops = new Map<string, NextHop[]>([[device, []]]);
  const open = new Set([device]);
  while (open.size > 0) {
    const at = [...open].sort((a, b) => (dist.get(a) as number) - (dist.get(b) as number))[0];
    open.delete(at);
    for (const neighbor of neighbors.get(at) ?? []) {
      if (neighbor.state !== 'Full' || neighbor.mute) continue;
      const reach = (dist.get(at) as number) + (fabric.boxes.get(at)?.ospf?.ifaces[neighbor.iface].cost ?? 1);
      const known = dist.get(neighbor.device) ?? Infinity;
      if (reach > known) continue;
      const first = at === device ? [{ via: neighbor.ip, iface: neighbor.iface }] : (hops.get(at) as NextHop[]);
      if (reach < known) {
        dist.set(neighbor.device, reach);
        hops.set(neighbor.device, [...first]);
        open.add(neighbor.device);
      } else {
        const list = hops.get(neighbor.device) as NextHop[];
        for (const hop of first) if (!list.some((other) => other.via === hop.via && other.iface === hop.iface)) list.push(hop);
      }
    }
  }
  const out: Route[] = [];
  for (const [id, cost] of dist) {
    if (id === device) continue;
    const far = fabric.boxes.get(id) as Box;
    const way = hops.get(id) as NextHop[];
    for (const [iface, ospf] of Object.entries(far.ospf?.ifaces ?? {})) {
      if (!fabric.isUp(id, iface)) continue;
      for (const address of far.ifaces[iface].ips) out.push({ net: netOf(address), kind: 'ospf', distance: box.distance.ospf, metric: cost + ospf.cost, hops: way });
    }
    const table = tables.get(id) ?? [];
    const external = (net: Cidr, metric: number) => out.push({ net, kind: 'ospf-ext', distance: box.distance.ospfExt, metric: metric * 100000 + cost, hops: way });
    const hasDefault = table.some((route) => route.net.prefix === 0 && route.kind !== 'ospf-ext');
    if (far.ospf?.originate === 'always' || (far.ospf?.originate === 'present' && hasDefault)) external({ network: 0, prefix: 0 }, 1);
    for (const route of table) if (route.net.prefix > 0 && far.ospf?.redistribute.includes(route.kind)) external(route.net, 20);
  }
  return out;
}

/** The metric as a router prints it: that of an external route does not grow on the way. */
export const shownMetric = (route: Route): number => (route.kind === 'ospf-ext' ? Math.floor(route.metric / 100000) : route.metric);
