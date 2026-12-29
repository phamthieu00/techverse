import type { Cidr, Ip } from '../../../sim/addr';

/**
 * What a configuration means, whatever language it was written in. Every
 * operating system in `os/` translates its own configuration into a `Box`,
 * and everything in `net/` works on boxes only. That is how a Cisco switch
 * and a Huawei switch can disagree here the way they do on a real cable.
 */

export type OsId = 'ios' | 'vrp' | 'junos' | 'routeros' | 'fortios';

// --- VLANs ----------------------------------------------------------------------------------

/** Ranges, in order and without overlaps. */
export type Vlans = readonly (readonly [number, number])[];
export const ALL_VLANS: Vlans = [[1, 4094]];

export const hasVlan = (set: Vlans, vlan: number): boolean => set.some(([from, to]) => vlan >= from && vlan <= to);

export function vlansOf(ids: Iterable<number>): Vlans {
  const out: [number, number][] = [];
  for (const id of [...new Set(ids)].sort((a, b) => a - b)) {
    const last = out.at(-1);
    if (last && last[1] === id - 1) last[1] = id;
    else out.push([id, id]);
  }
  return out;
}

export const eachVlan = (set: Vlans): number[] => set.flatMap(([from, to]) => Array.from({ length: to - from + 1 }, (_, index) => from + index));
export const joinVlans = (a: Vlans, b: Vlans): Vlans => vlansOf([...eachVlan(a), ...eachVlan(b)]);
export const dropVlans = (a: Vlans, b: Vlans): Vlans => vlansOf(eachVlan(a).filter((id) => !hasVlan(b, id)));
/** `10,20,30-39` */
export const showVlans = (set: Vlans, dash = '-', comma = ','): string => set.map(([from, to]) => (from === to ? `${from}` : `${from}${dash}${to}`)).join(comma);

export function readVlans(text: string): Vlans | null {
  const ids: number[] = [];
  for (const part of text.split(',')) {
    const match = /^(\d{1,4})(?:-(\d{1,4}))?$/.exec(part);
    if (!match) return null;
    const [from, to] = [Number(match[1]), Number(match[2] ?? match[1])];
    if (from < 1 || to > 4094 || from > to) return null;
    for (let id = from; id <= to; id += 1) ids.push(id);
  }
  return vlansOf(ids);
}

// --- Interfaces -------------------------------------------------------------------------------

export interface Address {
  ip: Ip;
  prefix: number;
}

/** A port that switches. Frames without a tag belong to `untagged`; `null` drops them. */
export interface Switching {
  untagged: number | null;
  carries: Vlans;
}

export interface SharedGateway {
  protocol: 'vrrp' | 'hsrp';
  group: number;
  ip: Ip;
  priority: number;
  /** Lowers the priority while an interface is down. */
  track: { iface: string; drop: number }[];
  /** Whether the holder answers a ping to the shared address. Junos does not, unless it is told to. */
  pings: boolean;
}

export interface Iface {
  id: string;
  kind: 'port' | 'svi' | 'sub' | 'bundle' | 'loopback' | 'tunnel';
  enabled: boolean;
  note?: string;
  switching?: Switching;
  /** The port under a `sub`, and its tag. */
  parent?: string;
  tag?: number;
  /** The VLAN a `svi` stands in. */
  vlan?: number;
  /** The bundle this port is a member of. */
  member?: { of: string; mode: 'static' | 'active' | 'passive' };
  ips: Address[];
  /** The largest IP packet, without the Ethernet header. */
  mtu: number;
  aclIn?: string;
  aclOut?: string;
  relay: Ip[];
  shared: SharedGateway[];
  /** What the box itself answers here. Missing means everything. */
  answers?: readonly string[];
}

// --- Filters ------------------------------------------------------------------------------------

export interface Wild {
  net: Ip;
  /** Bits that do not matter. */
  wild: Ip;
}

export interface AclRule {
  action: 'permit' | 'deny';
  proto: 'ip' | 'tcp' | 'udp' | 'icmp';
  src: Wild;
  dst: Wild;
  /** Destination ports. */
  port?: readonly [number, number];
  /** Source ports. */
  from?: readonly [number, number];
  /** Only answers within a TCP connection. */
  established?: boolean;
}

export interface Acl {
  rules: AclRule[];
  /** What happens to a packet that no rule mentions. Here the manufacturers differ. */
  otherwise: 'permit' | 'deny';
}

export type ConnState = 'new' | 'established';

export interface ChainRule {
  action: 'accept' | 'drop';
  in?: readonly string[];
  out?: readonly string[];
  src?: readonly Cidr[];
  dst?: readonly Cidr[];
  /** Alternatives; missing means any traffic. */
  services?: readonly { proto: 'icmp' | 'tcp' | 'udp'; ports?: readonly [number, number] }[];
  states?: readonly ConnState[];
  /** Only packets that arrived through a tunnel, or only those that did not. */
  secured?: boolean;
  name?: string;
}

export interface Chain {
  rules: ChainRule[];
  otherwise: 'accept' | 'drop';
}

export interface NatRule {
  action: 'masquerade' | 'accept';
  in?: readonly string[];
  out?: readonly string[];
  src?: readonly Cidr[];
  dst?: readonly Cidr[];
  services?: ChainRule['services'];
  /** An access list decides which sources are translated. */
  acl?: string;
  /** Only packets that a tunnel is about to take, or only those that none will. */
  tunnelled?: boolean;
}

// --- Routing ---------------------------------------------------------------------------------------

export type RouteKind = 'connected' | 'static' | 'ospf' | 'ospf-ext' | 'ebgp' | 'ibgp';

export interface StaticRoute {
  dst: Cidr;
  via?: Ip;
  out?: string;
  discard?: boolean;
  distance: number;
}

export interface OspfIface {
  area: number;
  cost: number;
  hello: number;
  dead: number;
  type: 'broadcast' | 'p2p';
  passive: boolean;
  /** `zero` announces no MTU and checks none, which is what VRP does unless it is told otherwise. */
  mtu: 'check' | 'ignore' | 'zero';
}

export interface Ospf {
  routerId: Ip | null;
  ifaces: Record<string, OspfIface>;
  originate: 'never' | 'present' | 'always';
  redistribute: readonly RouteKind[];
}

export interface PrefixMatch {
  net: Cidr;
  /** Longest and shortest mask that still match; both missing means exactly this one. */
  ge?: number;
  le?: number;
}

export interface Term {
  prefixes?: readonly PrefixMatch[];
  /** An earlier `deny` inside the list that is matched. */
  except?: readonly PrefixMatch[];
  sources?: readonly ('bgp' | 'connected' | 'static' | 'ospf')[];
  /** Regular expressions over the path written as `65010 64500`. */
  paths?: readonly { action: 'permit' | 'deny'; pattern: string }[];
  /** `next` changes the route and goes on to the next term. */
  action: 'accept' | 'reject' | 'next';
  localPref?: number;
  med?: number;
  prepend?: readonly number[];
  nextHopSelf?: boolean;
}

export interface Policy {
  terms: Term[];
  /** `usual`: routes from BGP pass, everything else does not. */
  otherwise: 'accept' | 'reject' | 'usual';
}

export interface BgpNeighbor {
  ip: Ip;
  asn: number;
  source?: string;
  nextHopSelf: boolean;
  multihop: boolean;
  enabled: boolean;
  /** A route has to pass all of them, one after the other. */
  in: readonly Policy[];
  out: readonly Policy[];
}

export interface Bgp {
  asn: number;
  routerId: Ip | null;
  neighbors: BgpNeighbor[];
  /** Announced when exactly this network is in the routing table. */
  networks: Cidr[];
  redistribute: readonly RouteKind[];
  /** Junos: whatever is in the routing table may be announced, if a policy says so. */
  fromTable: boolean;
}

// --- Services ----------------------------------------------------------------------------------------

export interface Pool {
  name: string;
  /** Only for clients on this interface. */
  iface?: string;
  net: Cidr;
  first: Ip;
  last: Ip;
  excluded: readonly (readonly [Ip, Ip])[];
  gateway: Ip | null;
  dns: Ip[];
}

export interface Proposal {
  enc: string;
  hash: string;
}

export interface Tunnel {
  name: string;
  peer: Ip;
  /** The interface the packets of the tunnel leave by. */
  local?: string;
  ike: { version: 1 | 2; proposals: Proposal[]; groups: number[]; key: string };
  esp: { proposals: Proposal[]; pfs: number[] | null };
  selectors: { local: Cidr; remote: Cidr }[];
  /** A tunnel with an interface of its own follows the routing table. The others grab what their selectors describe. */
  iface?: string;
  enabled: boolean;
}

// --- The whole network ---------------------------------------------------------------------------------

export interface Distances {
  static: number;
  ospf: number;
  ospfExt: number;
  ebgp: number;
  ibgp: number;
}

export interface Box {
  id: string;
  name: string;
  mac: string;
  ifaces: Record<string, Iface>;
  /** VLANs that exist on this box. */
  vlans: Vlans;
  /** Its part in Spanning Tree. */
  bridge: { priority: number } | null;
  routing: boolean;
  routes: StaticRoute[];
  distance: Distances;
  ospf: Ospf | null;
  bgp: Bgp | null;
  acls: Record<string, Acl>;
  nat: NatRule[];
  forward: Chain;
  input: Chain;
  /** Tells the sender when an access list throws a packet away. Cisco does, the others keep quiet. */
  prohibits: boolean;
  /** Refuses the answer to a question it has never seen. */
  stateful: boolean;
  pools: Pool[];
  tunnels: Tunnel[];
}

export interface Service {
  proto: 'tcp' | 'udp';
  port: number;
}

export interface Host {
  id: string;
  name: string;
  mac: string;
  address: { mode: 'dhcp' } | { mode: 'static'; ip: Ip; prefix: number; gateway: Ip | null };
  services: Service[];
}

export interface Plug {
  device: string;
  port: string;
}

export interface Link {
  id: string;
  a: Plug;
  b: Plug;
}

export interface Net {
  boxes: Box[];
  hosts: Host[];
  links: Link[];
  /** Devices without power, and cables that were pulled out. */
  off?: ReadonlySet<string>;
  cut?: ReadonlySet<string>;
}

export const HOST_PORT = 'eth0';

// --- Making one ----------------------------------------------------------------------------------------------

export const OPEN: Chain = { rules: [], otherwise: 'accept' };

export function blankBox(id: string, name: string, mac: string, distance: Distances): Box {
  return { id, name, mac, ifaces: {}, vlans: [], bridge: null, routing: true, routes: [], distance, ospf: null, bgp: null, acls: {}, nat: [], forward: OPEN, input: OPEN, prohibits: false, stateful: false, pools: [], tunnels: [] };
}

export const blankIface = (id: string, kind: Iface['kind']): Iface => ({ id, kind, enabled: true, ips: [], mtu: 1500, relay: [], shared: [] });

export const inWild = ({ net, wild }: Wild, ip: Ip): boolean => (ip | wild) >>> 0 === (net | wild) >>> 0;
export const ANY: Wild = { net: 0, wild: 0xffffffff };
