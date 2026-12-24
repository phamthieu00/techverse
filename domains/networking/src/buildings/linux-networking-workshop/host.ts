import { ADDR, contains, parseCidr, parseIp } from '../../sim';

/**
 * A deterministic model of one Linux host, `forge`, that carries a small
 * network of its own: network namespaces joined by veth pairs to a bridge,
 * and the host's IP stack forwarding between that bridge and its uplink.
 *
 * The shared simulator (`../../sim`) treats a router as one box. This model
 * opens that box: which interface a packet is seen on, which netfilter hook
 * looks at it, with which `-i` and `-o`, and where it stops. It follows the
 * kernel on the points the building teaches:
 *   - PREROUTING, then the routing decision, then `ip_forward`, then FORWARD,
 *     then POSTROUTING; DNAT happens in the first, MASQUERADE in the last;
 *   - the nat rules see only the first packet of a connection, conntrack
 *     translates the rest and undoes the translation for replies;
 *   - a connection dropped before the end of POSTROUTING is never confirmed,
 *     so a retransmitted SYN is NEW again;
 *   - with `ip_forward = 0` a transit packet is discarded without an ICMP error;
 *   - frames between two bridge ports never enter the IP stack, unless
 *     br_netfilter hands them to iptables with `bridge-nf-call-iptables = 1`.
 *
 * Left out: IPv6, VLANs, STP, INPUT and OUTPUT rules, the raw and mangle
 * tables, source-port rewriting, checksum offload, and FDB or ARP ageing.
 * Every probed port is open, and a lost SYN-ACK is retried by the client only.
 */

/** `forge` sits on the office LAN of the island's other buildings, behind the edge router that masquerades it once more. */
export const LAN = { host: '192.168.10.30', router: ADDR.gatewayLan, routerWan: ADDR.edgeWan, laptop: ADDR.laptop, prefix: '192.168.10.0/24' } as const;
export const UPLINK = 'eth0';

export interface Namespace {
  name: string;
  ip: string;
  mac: string;
  /** The end of the veth pair that stays in the host. */
  veth: string;
  /** `ip link set <veth> master <bridge>` and `up` have been done. */
  attached: boolean;
  /** Next hop of the default route inside the namespace. */
  gateway: string | null;
}

/** `iptables` matches; a leading `!` in `in` or `out` negates. An absent field matches everything. */
export interface FilterRule {
  /** ACCEPT, DROP, RETURN or the name of a user chain. */
  target: string;
  in?: string;
  out?: string;
  source?: string;
  destination?: string;
  dport?: number;
  /** `-m conntrack --ctstate RELATED,ESTABLISHED` */
  established?: boolean;
}

export interface NatRule {
  target: 'MASQUERADE' | 'DNAT';
  in?: string;
  out?: string;
  source?: string;
  dport?: number;
  to?: { ip: string; port: number };
}

export interface HostConfig {
  bridge: { name: string; ip: string; prefix: string; mac: string };
  namespaces: Namespace[];
  ipForward: boolean;
  /** br_netfilter is loaded and `net.bridge.bridge-nf-call-iptables` is 1. */
  bridgeNf: boolean;
  forwardPolicy: 'ACCEPT' | 'DROP';
  forward: FilterRule[];
  /** User chains that FORWARD rules can jump to. */
  chains?: Record<string, FilterRule[]>;
  prerouting: NatRule[];
  postrouting: NatRule[];
}

// --- Packets, captures and events -------------------------------------------------------

export type PacketKind = 'SYN' | 'SYN-ACK' | 'ACK' | 'echo request' | 'echo reply';

/** Ports are ICMP echo identifiers for pings, which is how conntrack treats them too. */
export interface Pkt {
  kind: PacketKind;
  src: string;
  dst: string;
  sport: number;
  dport: number;
  ttl: number;
  /** ICMP sequence number; 0 for TCP. */
  seq: number;
}

/** IP total length, as the iptables byte counters add it up. */
export const PACKET_BYTES: Record<PacketKind, number> = { SYN: 60, 'SYN-ACK': 60, ACK: 52, 'echo request': 84, 'echo reply': 84 };

export const isIcmp = (kind: PacketKind) => kind === 'echo request' || kind === 'echo reply';

/** One line of `tcpdump -ni any`: `P` is a frame addressed to another MAC, as on a bridge port. */
export interface CaptureLine {
  /** Microseconds. */
  at: number;
  iface: string;
  dir: 'P' | 'In' | 'Out';
  pkt: Pkt;
}

export type DropReason = 'no-route' | 'no-arp' | 'no-forwarding' | 'forward' | 'no-way-back';

export interface Drop {
  reason: DropReason;
  /** Node the packet stopped at. */
  where: string;
  pkt: Pkt;
  in?: string;
  out?: string;
  /** The rule or policy that dropped it, in `iptables -S` syntax. */
  rule?: string;
  /** A frame between two bridge ports that br_netfilter passed to iptables. */
  bridged?: boolean;
  /** Interface of the last capture line that shows this packet. */
  lastSeen: string | null;
}

export interface ConnTuple {
  src: string;
  dst: string;
  sport: number;
  dport: number;
}

export interface Connection {
  original: ConnTuple;
  /** What the first reply packet will look like: this is where NAT is recorded. */
  reply: ConnTuple;
  replied: boolean;
}

export type Hook = 'PREROUTING' | 'FORWARD' | 'POSTROUTING';

interface EventBase {
  /** Microseconds. */
  at: number;
  /** Numbers the packets of a run, so that a renderer can group what happens to one. */
  packet: number;
  /** How many capture lines existed once this event had happened. */
  captured: number;
}

export type HostEvent = EventBase &
  (
    | { type: 'route'; ns: string; dst: string; via: string | null; ok: boolean }
    /** `asker` is a namespace or `host`; `owner` a namespace, `bridge` (the host's own address on it) or null when nobody answers. */
    | { type: 'arp'; asker: string; target: string; owner: string | null; fdb: string[][] }
    | { type: 'hop'; from: string; to: string; pkt: Pkt }
    | { type: 'hook'; hook: Hook; in: string; out: string; before: Pkt; after: Pkt; rule: string; verdict: 'ACCEPT' | 'DROP'; bridged: boolean; connection: Connection }
    | { type: 'drop'; drop: Drop }
    | { type: 'answered'; by: string; pkt: Pkt; connection: Connection | null }
    | { type: 'gave-up'; ns: string; attempts: number; waited: number }
  );

export interface Probe {
  kind: 'connect' | 'ping';
  from: string;
  to: string;
  port: number;
  ok: boolean;
  /** The request arrived at its destination, whether or not the answer came back. */
  reached: boolean;
  drop: Drop | null;
  sent: number;
  /** Round-trip times in microseconds, one per answered request. */
  rtts: number[];
}

export interface Counter {
  packets: number;
  bytes: number;
}

type HostRule = FilterRule | NatRule;

export interface HostSim {
  readonly config: HostConfig;
  readonly events: HostEvent[];
  readonly capture: CaptureLine[];
  readonly connections: Connection[];
  /** Learned entries, as `[mac, port]`. */
  fdb(): string[][];
  neighbours(ns: string): { ip: string; mac: string }[];
  counter(rule: HostRule): Counter;
  policyCounter(): Counter;
  /** `nc -vz -w <seconds>`: SYNs until an answer or the timeout. */
  connect(from: string, to: string, port: number, seconds?: number): Probe;
  /** `ping -c <count> -W 1`. */
  ping(from: string, to: string, count?: number): Probe;
}

const within = (prefix: string, ip: string): boolean => {
  const cidr = parseCidr(prefix);
  const address = parseIp(ip);
  return cidr !== null && address !== null && contains(cidr, address);
};

const matchIface = (spec: string | undefined, iface: string) => spec === undefined || (spec.startsWith('!') ? spec.slice(1) !== iface : spec === iface);

const SECOND = 1_000_000;
/** One step inside the kernel. Real figures are of this order and vary with the machine. */
const STEP = 6;
/** One way from the uplink to the outside server, and to the laptop on the LAN. */
const WAN = 7_000;
const LAN_WIRE = 180;
/** Linux asks three times, one second apart, before a neighbour is FAILED. */
const ARP_GIVES_UP = 3 * SECOND;

/** A rule in `iptables -S` syntax. */
export function ruleSpec(chain: string, rule: HostRule): string {
  const iface = (flag: string, value: string | undefined) => (value === undefined ? '' : value.startsWith('!') ? `! ${flag} ${value.slice(1)}` : `${flag} ${value}`);
  const filter = rule as FilterRule;
  return [
    `-A ${chain}`,
    rule.source ? `-s ${rule.source}` : '',
    filter.destination ? `-d ${filter.destination}` : '',
    iface('-i', rule.in),
    iface('-o', rule.out),
    rule.dport === undefined ? '' : `-p tcp -m tcp --dport ${rule.dport}`,
    filter.established ? '-m conntrack --ctstate RELATED,ESTABLISHED' : '',
    `-j ${rule.target}`,
    'to' in rule && rule.to ? `--to-destination ${rule.to.ip}:${rule.to.port}` : '',
  ]
    .filter(Boolean)
    .join(' ');
}

export function createHost(config: HostConfig, outside: { ip: string }): HostSim {
  const { bridge } = config;
  const events: HostEvent[] = [];
  const capture: CaptureLine[] = [];
  const connections: Connection[] = [];
  const fdb = new Map<string, string>();
  const neighbours = new Map<string, { ip: string; mac: string }[]>();
  const counters = new Map<HostRule, Counter>();
  const policy: Counter = { packets: 0, bytes: 0 };
  let now = 0;
  let packet = 0;
  let quiet = false;
  let lastDrop: Drop | null = null;
  let nextPort = 41872;
  let nextEcho = 4211;

  const byName = (name: string) => config.namespaces.find((ns) => ns.name === name);
  const byIp = (ip: string) => config.namespaces.find((ns) => ns.ip === ip);
  const fdbRows = () => [...fdb.entries()].map(([mac, port]) => [mac, port]);
  type Bare<T> = T extends unknown ? Omit<T, keyof EventBase> : never;
  const emit = (event: Bare<HostEvent>) => {
    if (!quiet) events.push({ ...event, at: now, packet, captured: capture.length } as HostEvent);
  };
  const see = (iface: string, dir: CaptureLine['dir'], pkt: Pkt) => {
    now += STEP;
    capture.push({ at: now, iface, dir, pkt: { ...pkt } });
  };
  const count = (rule: HostRule, pkt: Pkt) => {
    const counter = counters.get(rule) ?? { packets: 0, bytes: 0 };
    counters.set(rule, { packets: counter.packets + 1, bytes: counter.bytes + PACKET_BYTES[pkt.kind] });
  };
  const lost = (drop: Omit<Drop, 'lastSeen'>, seenFrom: number): null => {
    const last = capture.slice(seenFrom).at(-1);
    lastDrop = { ...drop, pkt: { ...drop.pkt }, lastSeen: last?.iface ?? null };
    emit({ type: 'drop', drop: lastDrop });
    return null;
  };

  // --- conntrack ---------------------------------------------------------------------

  const same = (tuple: ConnTuple, pkt: Pkt) => tuple.src === pkt.src && tuple.dst === pkt.dst && tuple.sport === pkt.sport && tuple.dport === pkt.dport;
  const track = (pkt: Pkt): { connection: Connection; direction: 'original' | 'reply'; fresh: boolean } => {
    for (const connection of connections) {
      if (same(connection.original, pkt)) return { connection, direction: 'original', fresh: false };
      if (same(connection.reply, pkt)) {
        connection.replied = true;
        return { connection, direction: 'reply', fresh: false };
      }
    }
    const { src, dst, sport, dport } = pkt;
    return { connection: { original: { src, dst, sport, dport }, reply: { src: dst, dst: src, sport: dport, dport: sport }, replied: false }, direction: 'original', fresh: true };
  };

  // --- the filter table's FORWARD chain ----------------------------------------------

  const matches = (rule: HostRule, pkt: Pkt, inIface: string, outIface: string, established: boolean) => {
    const filter = rule as FilterRule;
    return (
      matchIface(rule.in, inIface) &&
      matchIface(rule.out, outIface) &&
      (rule.source === undefined || within(rule.source, pkt.src)) &&
      (filter.destination === undefined || within(filter.destination, pkt.dst)) &&
      (rule.dport === undefined || (!isIcmp(pkt.kind) && rule.dport === pkt.dport)) &&
      (!filter.established || established)
    );
  };
  const walk = (chain: string, rules: FilterRule[], pkt: Pkt, inIface: string, outIface: string, established: boolean): { verdict: 'ACCEPT' | 'DROP'; rule: string } | null => {
    for (const rule of rules) {
      if (!matches(rule, pkt, inIface, outIface, established)) continue;
      count(rule, pkt);
      if (rule.target === 'ACCEPT' || rule.target === 'DROP') return { verdict: rule.target, rule: ruleSpec(chain, rule) };
      if (rule.target === 'RETURN') return null;
      const inner = walk(rule.target, config.chains?.[rule.target] ?? [], pkt, inIface, outIface, established);
      if (inner) return inner;
    }
    return null;
  };

  /**
   * The three hooks a forwarded packet passes. `route` is asked after
   * PREROUTING, because DNAT may have changed the destination, and answers
   * with the outgoing interface, or null when the packet stops there.
   */
  const traverse = (arrived: Pkt, inIface: string, bridged: boolean, where: string, seenFrom: number, route: (pkt: Pkt) => string | null): { pkt: Pkt; out: string } | null => {
    const { connection, direction, fresh } = track(arrived);
    let pkt = { ...arrived };
    let natRule = '';
    if (direction === 'reply') pkt = { ...pkt, dst: connection.original.src, dport: connection.original.sport };
    else {
      if (fresh) {
        const dnat = config.prerouting.find((rule) => matches(rule, pkt, inIface, '', false));
        if (dnat?.to) {
          count(dnat, pkt);
          natRule = ruleSpec('PREROUTING', dnat);
          connection.reply = { ...connection.reply, src: dnat.to.ip, sport: dnat.to.port };
        }
      }
      pkt = { ...pkt, dst: connection.reply.src, dport: connection.reply.sport };
    }
    const snapshot = () => ({ original: { ...connection.original }, reply: { ...connection.reply }, replied: connection.replied });
    if (!bridged) emit({ type: 'hook', hook: 'PREROUTING', in: inIface, out: '', before: arrived, after: pkt, rule: natRule, verdict: 'ACCEPT', bridged, connection: snapshot() });

    const out = route(pkt);
    if (out === null) return null;
    if (!bridged) pkt = { ...pkt, ttl: pkt.ttl - 1 };

    const established = !fresh && connection.replied;
    const decision = walk('FORWARD', config.forward, pkt, inIface, out, established) ?? { verdict: config.forwardPolicy, rule: `-P FORWARD ${config.forwardPolicy}` };
    if (decision.rule.startsWith('-P')) {
      policy.packets += 1;
      policy.bytes += PACKET_BYTES[pkt.kind];
    }
    now += STEP;
    emit({ type: 'hook', hook: 'FORWARD', in: inIface, out, before: pkt, after: pkt, rule: decision.rule, verdict: decision.verdict, bridged, connection: snapshot() });
    if (decision.verdict === 'DROP') return lost({ reason: 'forward', where, pkt, in: inIface, out, rule: decision.rule, bridged }, seenFrom);

    const before = pkt;
    natRule = '';
    if (direction === 'reply') pkt = { ...pkt, src: connection.original.dst, sport: connection.original.dport };
    else {
      if (fresh) {
        const snat = config.postrouting.find((rule) => matches(rule, pkt, '', out, false));
        if (snat) {
          count(snat, pkt);
          natRule = ruleSpec('POSTROUTING', snat);
          // MASQUERADE takes the address of the outgoing interface; the source port is kept because it is free.
          connection.reply = { ...connection.reply, dst: out === UPLINK ? LAN.host : bridge.ip };
        }
        connections.push(connection);
      }
      pkt = { ...pkt, src: connection.reply.dst, sport: connection.reply.dport };
    }
    if (!bridged) emit({ type: 'hook', hook: 'POSTROUTING', in: '', out, before, after: pkt, rule: natRule, verdict: 'ACCEPT', bridged, connection: snapshot() });
    return { pkt, out };
  };

  // --- layer 2 inside the host ---------------------------------------------------------

  type Arrived = { pkt: Pkt; where: string };

  const deliverToNamespace = (ns: Namespace, pkt: Pkt): Arrived => {
    see(ns.veth, 'Out', pkt);
    emit({ type: 'hop', from: 'bridge', to: ns.name, pkt });
    return { pkt, where: ns.name };
  };

  const learnNeighbour = (who: string, ip: string, mac: string) => {
    const known = neighbours.get(who) ?? [];
    if (!known.some((entry) => entry.ip === ip)) neighbours.set(who, [...known, { ip, mac }]);
  };

  /**
   * ARP for `target` across the bridge, asked by a namespace or by the host's
   * own bridge interface. The request teaches the bridge the asker's port, the
   * answer the owner's port, and each side learns the other's MAC address.
   */
  const resolve = (asker: Namespace | 'host', target: string): string | null => {
    const who = asker === 'host' ? 'host' : asker.name;
    const plugged = asker === 'host' || asker.attached;
    const peer = byIp(target);
    const owner = !plugged ? null : target === bridge.ip ? 'bridge' : peer?.attached ? peer.name : null;
    if (owner !== null && neighbours.get(who)?.some((entry) => entry.ip === target)) return owner;
    if (asker !== 'host' && asker.attached) fdb.set(asker.mac, asker.veth);
    if (owner === null) {
      now += ARP_GIVES_UP;
    } else {
      if (peer) fdb.set(peer.mac, peer.veth);
      learnNeighbour(who, target, peer ? peer.mac : bridge.mac);
      learnNeighbour(peer ? peer.name : 'host', asker === 'host' ? bridge.ip : asker.ip, asker === 'host' ? bridge.mac : asker.mac);
      now += STEP;
    }
    emit({ type: 'arp', asker: who, target, owner, fdb: fdbRows() });
    return owner;
  };

  // --- the host's IP stack ---------------------------------------------------------------

  const leaveUplink = (pkt: Pkt): Arrived | null => {
    const seenFrom = capture.length;
    see(UPLINK, 'Out', pkt);
    if (within(LAN.prefix, pkt.dst)) {
      now += LAN_WIRE;
      emit({ type: 'hop', from: 'host', to: 'laptop', pkt });
      return { pkt, where: 'laptop' };
    }
    emit({ type: 'hop', from: 'host', to: 'router', pkt });
    if (!within(LAN.prefix, pkt.src)) return lost({ reason: 'no-way-back', where: 'router', pkt }, seenFrom);
    now += WAN;
    // The edge router masquerades the office LAN, as in the island's other buildings.
    const beyond = { ...pkt, src: LAN.routerWan, ttl: pkt.ttl - 1 };
    emit({ type: 'hop', from: 'router', to: 'outside', pkt: beyond });
    return { pkt: beyond, where: 'outside' };
  };

  const forwardRouted = (arrived: Pkt, inIface: string, seenFrom: number): Arrived | null => {
    const passed = traverse(arrived, inIface, false, 'host', seenFrom, (pkt) => {
      const out = within(bridge.prefix, pkt.dst) ? bridge.name : UPLINK;
      if (config.ipForward) return out;
      lost({ reason: 'no-forwarding', where: 'host', pkt, in: inIface, out }, seenFrom);
      return null;
    });
    if (!passed) return null;
    if (passed.out === UPLINK) return leaveUplink(passed.pkt);
    const ns = byIp(passed.pkt.dst);
    if (!ns || resolve('host', ns.ip) === null) return lost({ reason: 'no-arp', where: 'host', pkt: passed.pkt, in: inIface, out: passed.out }, seenFrom);
    see(bridge.name, 'Out', passed.pkt);
    emit({ type: 'hop', from: 'host', to: 'bridge', pkt: passed.pkt });
    return deliverToNamespace(ns, passed.pkt);
  };

  // --- one packet from its sender to wherever it stops -------------------------------------

  const fromNamespace = (ns: Namespace, pkt: Pkt, first: boolean): Arrived | null => {
    const local = within(bridge.prefix, pkt.dst);
    const nextHop = local ? pkt.dst : ns.gateway;
    if (nextHop === null) {
      emit({ type: 'route', ns: ns.name, dst: pkt.dst, via: null, ok: false });
      return lost({ reason: 'no-route', where: ns.name, pkt }, capture.length);
    }
    if (first) emit({ type: 'route', ns: ns.name, dst: pkt.dst, via: local ? null : nextHop, ok: true });
    const owner = resolve(ns, nextHop);
    if (owner === null) return lost({ reason: 'no-arp', where: ns.name, pkt }, capture.length);

    const seenFrom = capture.length;
    see(ns.veth, 'P', pkt);
    emit({ type: 'hop', from: ns.name, to: 'bridge', pkt });
    const peer = byName(owner);
    if (peer) {
      if (!config.bridgeNf) return deliverToNamespace(peer, pkt);
      const passed = traverse(pkt, bridge.name, true, 'bridge', seenFrom, () => bridge.name);
      return passed && deliverToNamespace(peer, passed.pkt);
    }
    see(bridge.name, 'In', pkt);
    emit({ type: 'hop', from: 'bridge', to: 'host', pkt });
    if (pkt.dst === bridge.ip) return { pkt, where: 'host' };
    return forwardRouted(pkt, bridge.name, seenFrom);
  };

  const fromHost = (pkt: Pkt): Arrived | null => {
    const ns = byIp(pkt.dst);
    if (!ns || resolve('host', ns.ip) === null) return lost({ reason: 'no-arp', where: 'host', pkt }, capture.length);
    see(bridge.name, 'Out', pkt);
    emit({ type: 'hop', from: 'host', to: 'bridge', pkt });
    return deliverToNamespace(ns, pkt);
  };

  const fromLan = (from: string, pkt: Pkt): Arrived | null => {
    const viaRouter = from === 'outside';
    now += viaRouter ? WAN : LAN_WIRE;
    if (viaRouter) emit({ type: 'hop', from: 'outside', to: 'router', pkt });
    const entering = viaRouter ? { ...pkt, dst: LAN.host, ttl: pkt.ttl - 1 } : pkt;
    const seenFrom = capture.length;
    see(UPLINK, 'In', entering);
    emit({ type: 'hop', from: viaRouter ? 'router' : from, to: 'host', pkt: entering });
    return forwardRouted(entering, UPLINK, seenFrom);
  };

  const send = (from: string, pkt: Pkt, first = false): Arrived | null => {
    packet += 1;
    const ns = byName(from);
    if (ns) return fromNamespace(ns, pkt, first);
    return from === 'host' ? fromHost(pkt) : fromLan(from, pkt);
  };
  const answer = (pkt: Pkt, kind: PacketKind): Pkt => ({ kind, src: pkt.dst, dst: pkt.src, sport: pkt.dport, dport: pkt.sport, ttl: 64, seq: pkt.seq });
  const silently = <T>(run: () => T): T => {
    const before = quiet;
    quiet = true;
    const result = run();
    quiet = before;
    return result;
  };
  const addressOf = (from: string) => byName(from)?.ip ?? (from === 'laptop' ? LAN.laptop : outside.ip);
  const connectionOf = (pkt: Pkt) => connections.find((connection) => same(connection.original, pkt) || same(connection.reply, pkt)) ?? null;

  return {
    config,
    events,
    capture,
    connections,
    fdb: fdbRows,
    neighbours: (ns) => neighbours.get(ns) ?? [],
    counter: (rule) => counters.get(rule) ?? { packets: 0, bytes: 0 },
    policyCounter: () => ({ ...policy }),
    connect(from, to, port, seconds = 2) {
      const started = now;
      const deadline = started + seconds * SECOND;
      const syn: Pkt = { kind: 'SYN', src: addressOf(from), dst: to, sport: nextPort, dport: port, ttl: 64, seq: 0 };
      nextPort += 2;
      const probe: Probe = { kind: 'connect', from, to, port, ok: false, reached: false, drop: null, sent: 0, rtts: [] };
      for (;;) {
        const sentAt = now;
        const attempt = () => {
          probe.sent += 1;
          const arrived = send(from, syn, true);
          if (!arrived) return false;
          probe.reached = true;
          return send(arrived.where, answer(arrived.pkt, 'SYN-ACK')) !== null;
        };
        const answered = probe.sent === 0 ? attempt() : silently(attempt);
        if (answered) {
          probe.ok = true;
          probe.rtts.push(now - sentAt);
          silently(() => send(from, { ...syn, kind: 'ACK' }));
          emit({ type: 'answered', by: from, pkt: syn, connection: connectionOf(syn) });
          return probe;
        }
        probe.drop ??= lastDrop;
        // A local failure comes back as an errno at once; there is nothing to retransmit.
        if (!probe.reached && (probe.drop?.reason === 'no-route' || (probe.drop?.reason === 'no-arp' && probe.drop.where === from))) return probe;
        const next = sentAt + SECOND;
        if (next >= deadline) {
          now = deadline;
          emit({ type: 'gave-up', ns: from, attempts: probe.sent, waited: seconds });
          return probe;
        }
        now = next;
      }
    },
    ping(from, to, times = 1) {
      const probe: Probe = { kind: 'ping', from, to, port: 0, ok: false, reached: false, drop: null, sent: 0, rtts: [] };
      const id = nextEcho;
      nextEcho += 1;
      for (let seq = 1; seq <= times; seq += 1) {
        const sentAt = now;
        const request: Pkt = { kind: 'echo request', src: addressOf(from), dst: to, sport: id, dport: id, ttl: 64, seq };
        const attempt = () => {
          probe.sent += 1;
          const arrived = send(from, request, seq === 1);
          if (!arrived) return false;
          probe.reached = true;
          return send(arrived.where, answer(arrived.pkt, 'echo reply')) !== null;
        };
        const answered = seq === 1 ? attempt() : silently(attempt);
        if (answered) {
          probe.rtts.push(now - sentAt);
          if (seq === 1) emit({ type: 'answered', by: from, pkt: request, connection: connectionOf(request) });
        } else {
          probe.drop ??= lastDrop;
        }
        // The next request leaves a second after this one; so does the verdict on an unanswered one (`-W 1`).
        if (seq < times || !answered) now = Math.max(now, sentAt + SECOND);
      }
      probe.ok = probe.rtts.length === times;
      if (!probe.ok && probe.drop && probe.drop.reason !== 'no-route' && probe.drop.where !== from) emit({ type: 'gave-up', ns: from, attempts: probe.sent, waited: 1 });
      return probe;
    },
  };
}
