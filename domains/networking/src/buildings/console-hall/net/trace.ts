import { contains, type Ip } from '../../../sim/addr';
import { HOST_PORT, inWild, type Box, type Chain, type ChainRule, type ConnState } from './model';
import { lookup, netOf } from './routing';
import type { State } from './solve';

/** One packet and its answer, from box to box. Both ways count: half of all faults are on the way back. */

export type Fail =
  | 'no-link'
  | 'no-address'
  | 'no-gateway'
  | 'gateway-silent'
  | 'duplicate'
  | 'no-neighbor'
  | 'no-route'
  | 'not-routing'
  | 'filtered'
  | 'prohibited'
  | 'tunnel'
  | 'loop'
  | 'refused'
  | 'no-session';

export interface Hop {
  device: string;
  in?: string;
  out?: string;
}

export interface Packet {
  proto: 'icmp' | 'tcp' | 'udp';
  src: Ip;
  dst: Ip;
  from?: number;
  to?: number;
  /** On its way back to whoever asked. */
  reply?: boolean;
}

export interface Walk {
  ok: boolean;
  fail?: Fail;
  /** Where the packet ended, well or badly. */
  at: string;
  hops: Hop[];
  packet: Packet;
}

export interface Probe {
  ok: boolean;
  fail?: Fail;
  at: string;
  there: Walk;
  back: Walk | null;
}

export interface Question {
  proto?: Packet['proto'];
  port?: number;
  source?: Ip;
}

interface Flow {
  origin: string;
  nat: Map<string, { inside: Ip; outside: Ip }>;
  seen: Set<string>;
}

const CLIENT_PORT = 51514;
const SERVICE_NAMES: Record<number, string> = { 22: 'ssh', 23: 'telnet', 80: 'http', 443: 'https', 8291: 'winbox' };

const inRange = (range: readonly [number, number] | undefined, port: number | undefined): boolean => !range || (port !== undefined && port >= range[0] && port <= range[1]);

export function aclAllows(box: Box, name: string, packet: Packet): boolean {
  const acl = box.acls[name];
  // A list that does not exist filters nothing.
  if (!acl || acl.rules.length === 0) return true;
  const rule = acl.rules.find(({ proto, src, dst, port, from, established }) => (proto === 'ip' || proto === packet.proto) && inWild(src, packet.src) && inWild(dst, packet.dst) && inRange(port, packet.to) && inRange(from, packet.from) && (!established || packet.reply === true));
  return (rule?.action ?? acl.otherwise) === 'permit';
}

const serves = (services: ChainRule['services'], packet: Packet): boolean => !services || services.some(({ proto, ports }) => proto === packet.proto && (!ports || (packet.to !== undefined && packet.to >= ports[0] && packet.to <= ports[1])));

interface Seen {
  packet: Packet;
  in?: string;
  out?: string;
  state: ConnState;
  secured: boolean;
}

export function chainAllows(chain: Chain, { packet, state, secured, ...way }: Seen): boolean {
  const rule = chain.rules.find(
    (entry) =>
      (!entry.in || (way.in !== undefined && entry.in.includes(way.in))) &&
      (!entry.out || (way.out !== undefined && entry.out.includes(way.out))) &&
      (!entry.src || entry.src.some((net) => contains(net, packet.src))) &&
      (!entry.dst || entry.dst.some((net) => contains(net, packet.dst))) &&
      (!entry.states || entry.states.includes(state)) &&
      (entry.secured === undefined || entry.secured === secured) &&
      serves(entry.services, packet),
  );
  return (rule?.action ?? chain.otherwise) === 'accept';
}

function answers(box: Box, iface: string, packet: Packet): boolean {
  const list = box.ifaces[iface]?.answers;
  if (!list) return true;
  if (packet.proto === 'icmp') return list.includes('ping');
  // The key exchange of a tunnel does not have to be allowed.
  return packet.proto === 'udp' || list.includes(SERVICE_NAMES[packet.to ?? 0] ?? '');
}

function carry(state: State, from: string, start: Packet, flow: Flow, reply: boolean): Walk {
  const { fabric } = state;
  const hops: Hop[] = [];
  let packet = start;
  let at = from;
  let entry: string | null = null;
  let secured = false;
  const end = (fail?: Fail): Walk => ({ ok: fail === undefined, fail, at, hops, packet });

  for (let ttl = 0; ttl < 24; ttl += 1) {
    const box = fabric.boxes.get(at);
    const hop: Hop = { device: at };
    if (entry !== null) hop.in = entry;
    hops.push(hop);

    if (!box) {
      const own = state.addressOf(at);
      if (entry !== null) {
        if (own?.ip !== packet.dst) return end('no-neighbor');
        if (reply || packet.proto === 'icmp') return end();
        const host = fabric.net.hosts.find(({ id }) => id === at);
        return end(host?.services.some((service) => service.proto === packet.proto && service.port === packet.to) ? undefined : 'refused');
      }
      if (!fabric.isUp(at, HOST_PORT)) return end('no-link');
      if (!own) return end('no-address');
      const near = contains(netOf(own), packet.dst);
      const next = near ? packet.dst : own.gateway;
      if (next === null) return end('no-gateway');
      hop.out = HOST_PORT;
      const found = state.owners(at, HOST_PORT, next);
      if (found.length !== 1) return end(found.length > 1 ? 'duplicate' : near ? 'no-neighbor' : 'gateway-silent');
      [{ device: at, iface: entry }] = found;
      continue;
    }

    const refusal: Fail = box.prohibits ? 'prohibited' : 'filtered';
    const known = flow.seen.has(at) || flow.origin === at;
    if (entry !== null) {
      const iface = box.ifaces[entry];
      if (iface?.aclIn && !aclAllows(box, iface.aclIn, packet)) return end(refusal);
      const session = reply ? flow.nat.get(at) : undefined;
      if (session && session.outside === packet.dst) packet = { ...packet, dst: session.inside };
      const holder = state.holder(at, packet.dst);
      if (holder) {
        const seen: Seen = { packet, in: entry, state: reply ? 'established' : 'new', secured };
        if (reply) return end(at !== flow.origin ? 'no-session' : box.stateful || chainAllows(box.input, seen) ? undefined : 'filtered');
        return end(holder.pings && answers(box, holder.iface, packet) && chainAllows(box.input, seen) ? undefined : 'filtered');
      }
      if (!box.routing) return end('not-routing');
      if (reply && box.stateful && !known) return end('no-session');
    } else if (state.holder(at, packet.dst)) return end();

    const route = lookup(state.tableOf(at), packet.dst);
    if (!route || route.discard || route.hops.length === 0) return end('no-route');
    const next = route.hops[0];
    hop.out = next.iface;
    if (entry !== null && !(reply && box.stateful) && !chainAllows(box.forward, { packet, in: entry, out: next.iface, state: reply && known ? 'established' : 'new', secured })) return end('filtered');

    const fits = (tunnel: Box['tunnels'][number]) => tunnel.selectors.some(({ local, remote }) => contains(local, packet.src) && contains(remote, packet.dst));
    if (!reply) {
      flow.seen.add(at);
      const from = entry;
      const { src, dst } = packet;
      const grabbed = box.tunnels.some((tunnel) => tunnel.enabled && tunnel.iface === undefined && fits(tunnel));
      const rule = box.nat.find((nat) => (nat.tunnelled === undefined || nat.tunnelled === grabbed) && (!nat.in || (from !== null && nat.in.includes(from))) && (!nat.out || nat.out.includes(next.iface)) && (!nat.src || nat.src.some((net) => contains(net, src))) && (!nat.dst || nat.dst.some((net) => contains(net, dst))) && serves(nat.services, packet) && (!nat.acl || (box.acls[nat.acl] !== undefined && aclAllows(box, nat.acl, packet))));
      const outside = box.ifaces[next.iface]?.ips[0]?.ip;
      if (rule?.action === 'masquerade' && outside !== undefined && outside !== src) {
        flow.nat.set(at, { inside: src, outside });
        packet = { ...packet, src: outside };
      }
    }

    const own = box.tunnels.find((tunnel) => tunnel.iface === next.iface);
    const tunnel = own ?? box.tunnels.find((entry) => entry.enabled && entry.iface === undefined && fits(entry));
    if (tunnel) {
      const status = state.tunnelOf(at, tunnel.name);
      if (!status?.up || status.peer === null || !fits(tunnel)) return end('tunnel');
      at = status.peer.device;
      entry = status.peer.iface;
      secured = true;
      continue;
    }
    secured = false;

    const outgoing = box.ifaces[next.iface]?.aclOut;
    if (outgoing && entry !== null && !aclAllows(box, outgoing, packet)) return end(refusal);
    const found = state.owners(at, next.iface, next.via ?? packet.dst);
    if (found.length !== 1) return end(found.length > 1 ? 'duplicate' : 'no-neighbor');
    [{ device: at, iface: entry }] = found;
  }
  return end('loop');
}

/** Asks and waits for the answer. */
export function probe(state: State, from: string, dst: Ip, { proto = 'icmp', port, source }: Question = {}): Probe {
  const src = source ?? state.sourceFor(from, dst);
  const flow: Flow = { origin: from, nat: new Map(), seen: new Set() };
  const there = carry(state, from, { proto, src: src ?? 0, dst, from: CLIENT_PORT, to: port }, flow, false);
  if (!there.ok) return { ok: false, fail: there.fail, at: there.at, there, back: null };
  if (there.at === from) return { ok: true, at: from, there, back: null };
  const back = carry(state, there.at, { proto, src: dst, dst: there.packet.src, from: port, to: CLIENT_PORT, reply: true }, flow, true);
  return { ok: back.ok, fail: back.fail, at: back.at, there, back };
}
