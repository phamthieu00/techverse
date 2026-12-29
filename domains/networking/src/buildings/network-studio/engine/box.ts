import { L, type LocalizedText } from '@techverse/i18n';
import type { Host } from '../../../live/host';
import { isPrivate, sameNetwork, type DhcpPacket, type Frame as LiveFrame, type IpPacket, type Mac, type Net, type Packet, type Refusal } from '../../../live/packets';
import { Pool, Station, type Why } from '../../../live/station';
import { contains, formatCidr, parseCidr, parseIp, type Cidr } from '../../../sim/addr';
import { NATIVE_VLAN } from '../model/catalog';
import { cidrOf, macOf, type BoxConfig, type Interface, type InterfaceKey, type PortMode, type PortRef } from '../model/plan';
import { Ospf, type Mouth, type OspfPacket } from './ospf';

/**
 * Everything that passes frames on, from a plain switch to a firewall. All of
 * them are the same machine: a bridge that works with MAC addresses, with legs
 * that have IP addresses, and with a routing table between the legs. A switch
 * is a box without legs, a router one with few ports.
 */

const SWITCHING = 40;
/** Long enough to watch it happen, short enough to see a changed DHCP server heal the network. */
export const RENEWAL = 25_000;
/** An address whose owner has not renewed it for so long can be given to somebody else. */
const EXPIRED = 3 * RENEWAL;
/** How many routers a packet may pass. */
const TTL = 16;
/** Longer than any answer needs, shorter than what a machine that asks us has patience for. */
const RELAY_WAIT = 6000;
const CONNECTION_MEMORY = 20_000;
const FIRST_PORT = 49_152;
const PORTS = 16_384;
/** The same complaint is not repeated before this. */
const QUIET = 20_000;
export const STORM_MEMORY = 2500;
/** Frames a box in a storm can have on its way at the same moment. */
export const STORM_CAPACITY = 40;

export interface Frame extends LiveFrame {
  /** The boxes this frame has crossed, and in which VLAN. Whoever finds itself here stands in a circle. */
  trail?: readonly string[];
}

/** What a box needs from the studio around it. */
export interface Site extends Net {
  boxOf(id: string): Box | undefined;
  nameOf(id: string): LocalizedText;
  /** Goes up whenever a routing table may have changed. */
  readonly era: number;
  reroute(): void;
  /** So many frames are under way that copies nobody would read are left out. */
  readonly crowded: boolean;
  launch(box: Box, port: PortRef, frame: Frame): void;
  looped(box: Box): void;
}

/** A port with a live cable in it. */
export interface Socket {
  readonly port: PortRef;
  readonly mode: Exclude<PortMode, 'auto'>;
  /** The machine at the other end, or null when it is another box. */
  readonly host: Host | null;
  /** The switch at the other end, when both ends switch. */
  readonly peer: Box | null;
  state: 'forwarding' | 'listening' | 'blocked';
}

export type RouteSource = 'connected' | 'static' | 'tunnel' | 'ospf' | 'provider';
export interface RouteEntry {
  /** `192.168.20.0/24`, `0.0.0.0/0` */
  to: string;
  source: RouteSource;
  /** The next router; null when the network is right here, or inside a tunnel. */
  via: string | null;
  /** The interface it leaves through, or the id of the peer for a tunnel. */
  through: string;
}

interface Way extends RouteEntry {
  net: Cidr;
  leg: Leg | null;
}

export interface Connection {
  flow: number;
  app: string;
  src: string;
  dst: string;
  /** The interface, or the id of the peer for a tunnel. */
  from: string;
  to: string;
  /** Behind NAT: the port number on the public address. */
  port?: number;
}

/** Where a packet came in: a leg, or a tunnel. */
interface Gate {
  readonly key: string;
  readonly outside: boolean;
}

const DEFAULT = '0.0.0.0/0';

// --- Legs ------------------------------------------------------------------------

/** One address of a box, on a VLAN or on a routed port. */
export class Leg extends Station implements Mouth, Gate {
  readonly key: InterfaceKey;
  readonly outside: boolean;
  pool: Pool | null = null;
  /** Another box here that says it has our address. */
  rival: Mac | null = null;
  /** When the last machine was sent away because every address was taken. */
  fullAt = -Infinity;
  private readonly vlan: number | null;
  /** When each machine last asked for its address. */
  private readonly heard = new Map<Mac, number>();
  /** Who had which address, also while DHCP is off. */
  private memory: [Mac, string][] = [];

  constructor(
    site: Site,
    private readonly box: Box,
    public spec: Interface,
  ) {
    super(site, box.id, box.mac, () => (spec.address.mode === 'dhcp' ? spec.address : { ...spec.address, gateway: '', dns: '' }), RENEWAL);
    this.key = spec.key;
    this.outside = spec.outside ?? false;
    this.vlan = spec.key.startsWith('vlan:') ? Number(spec.key.slice(5)) : null;
    this.setDhcp(spec);
  }

  get prefix(): number {
    return this.address.state === 'bound' ? this.address.prefix : 32;
  }

  /** Only the DHCP server changes. The address stays in use, and so does every lease that still fits. */
  setDhcp(spec: Interface, memory: [Mac, string][] = this.leases()): void {
    this.spec = spec;
    this.memory = memory;
    this.pool = null;
    if (!spec.dhcp || spec.address.mode !== 'static') return;
    const { ip, prefix } = spec.address;
    this.pool = new Pool(spec.dhcp.first, spec.dhcp.last, prefix, ip, spec.dhcp.dns || ip);
    for (const [mac, lease] of memory) this.pool.keep(mac, lease);
  }

  /** Who has which address, for the pool that comes after this one. */
  leases(): [Mac, string][] {
    return this.pool ? [...this.pool.leases] : this.memory;
  }

  /** The machine is gone: its address is free, and nobody has to look for it any more. */
  forgetClient(mac: Mac): void {
    this.pool?.release(mac);
    this.heard.delete(mac);
    for (const [ip, holder] of this.neighbours.table) if (holder === mac) this.neighbours.forget(ip);
    this.memory = this.memory.filter(([client]) => client !== mac);
  }

  protected emit(frame: LiveFrame): void {
    if (this.vlan === null) this.box.emit(this.key.slice(5), frame);
    else this.box.transmit(this.vlan, { ...frame, trail: [`${this.id}/${this.vlan}`] });
  }

  speak(packet: OspfPacket, to: Mac | '*'): void {
    // OSPF does not travel inside IP packets that a laptop would understand, so the live frames know nothing of it.
    this.emit({ src: this.mac, dst: to, packet: packet as unknown as Packet });
  }

  protected onBound(): void {
    this.box.onLeg();
  }

  protected onTrouble(): void {
    this.rival = null;
    this.box.onLeg(this.key);
  }

  take(frame: LiveFrame): void {
    const packet = frame.packet as Packet | OspfPacket;
    switch (packet.kind) {
      case 'arp':
        if (this.ip !== null && packet.sender === this.ip && packet.senderMac !== this.mac) this.meetRival(packet.senderMac);
        this.hearArp(packet);
        break;
      case 'dhcp':
        if (packet.op === 'discover' || packet.op === 'request') this.serve(packet, frame.dst === this.mac);
        else this.hearDhcp(packet, frame.src);
        break;
      case 'ospf':
        if (!this.outside) this.box.ospf.hear(this, packet, frame.src);
        break;
      case 'ip':
        if (this.ip !== null && frame.dst === this.mac) this.box.arrive(packet, this);
        break;
    }
  }

  private meetRival(mac: Mac): void {
    this.rival = mac;
    this.box.complain(`rival ${this.key}`, L(`Somebody else here (${mac}) says that ${this.ip} is theirs. One of us has to change.`, `Ở đây có thiết bị khác (${mac}) cũng nhận ${this.ip} là của mình. Một trong hai phải đổi.`), 'bad');
  }

  // --- Handing out addresses ---------------------------------------------------------

  private serve({ op, client, server, wants }: DhcpPacket, addressed: boolean): void {
    const { pool, ip } = this;
    if (!pool || ip === null || client === this.mac) return;
    // A machine that would like to keep an address of an earlier time, when this box had another one itself.
    const stranger = op === 'request' && server !== ip;
    if (stranger && !(addressed && wants !== undefined)) return;
    if (stranger || (wants !== undefined && !pool.keep(client, wants))) {
      this.reply({ kind: 'dhcp', op: 'nak', client, server });
      return;
    }
    // Somebody has typed in the address that this machine had last time, and is using it now.
    const holder = this.neighbours.table.get(pool.leases.get(client) ?? '');
    if (op === 'discover' && holder !== undefined && holder !== client) pool.release(client);
    const lease = pool.leaseFor(client, this.neighbours.table) ?? (this.reclaim(pool) ? pool.leaseFor(client, this.neighbours.table) : null);
    if (!lease) {
      this.fullAt = this.net.now;
      this.box.complain(`full ${this.key}`, L(`I have no address left to give: all ${pool.size} are taken.`, `Tôi hết địa chỉ để cấp rồi: cả ${pool.size} cái đều có người dùng.`), 'bad');
      return;
    }
    this.heard.set(client, this.net.now);
    if (op === 'discover') this.tell(L(`You may have ${lease.ip}. Leave through me: ${lease.gateway}.`, `Bạn dùng ${lease.ip} nhé. Muốn ra ngoài thì qua tôi: ${lease.gateway}.`), 'info', 'aloud');
    this.reply({ kind: 'dhcp', op: op === 'discover' ? 'offer' : 'ack', client, server: ip, lease });
  }

  private reply(packet: DhcpPacket): void {
    this.net.touch();
    this.later(150, () => this.emit({ src: this.mac, dst: packet.client, packet }));
  }

  /** Takes back the address that has gone without a sign of life for the longest time. */
  private reclaim(pool: Pool): boolean {
    let oldest: Mac | null = null;
    let since = this.net.now - EXPIRED;
    for (const mac of pool.leases.keys()) {
      const at = this.heard.get(mac) ?? -Infinity;
      if (at >= since) continue;
      oldest = mac;
      since = at;
    }
    if (oldest === null) return false;
    this.forgetClient(oldest);
    return true;
  }
}

// --- Boxes ------------------------------------------------------------------------------

interface ParsedRule {
  from: Cidr | 'any' | 'internet' | null;
  to: Cidr | 'any' | 'internet' | null;
  app: string;
  allow: boolean;
}

const endOf = (text: string): ParsedRule['from'] => (text === 'any' || text === 'internet' ? text : parseCidr(text));

export class Box {
  readonly mac: Mac;
  /** Key `${vlan}/${mac}`: the port behind which that machine was last heard. */
  readonly macTable = new Map<string, { vlan: number; mac: Mac; port: string }>();
  readonly legs = new Map<InterfaceKey, Leg>();
  /** The latest conversations, newest last. */
  readonly connections = new Map<number, Connection>();
  readonly ospf: Ospf;
  readonly sockets = new Map<PortRef, Socket>();
  /** Frames of ours on their way. */
  underWay = 0;
  loopedAt = -Infinity;

  /** How many ports are in each VLAN, not counting trunks. */
  private readonly members = new Map<number, number>();
  private trunks = 0;
  private running = false;
  private ways: Way[] = [];
  private waysOf = -1;
  private rules: ParsedRule[] = [];
  private readonly since = new Map<number, number>();
  /** Questions we have asked ourselves, such as a name we look up for somebody. */
  private readonly own = new Map<number, (answer: IpPacket | null, why?: Why) => void>();
  private readonly complaints = new Map<string, number>();
  private ports = 0;

  constructor(
    private readonly site: Site,
    readonly id: string,
    private config: BoxConfig,
  ) {
    this.mac = macOf(id);
    this.ospf = new Ospf(site, {
      id,
      mouths: () => [...this.legs.values()].filter((leg) => !leg.outside && leg.ip !== null),
      offers: () => this.offers(),
      nameOf: (router) => site.nameOf(router),
      changed: () => site.reroute(),
    });
    this.setRules();
    for (const spec of config.interfaces) this.legs.set(spec.key, new Leg(site, this, spec));
  }

  // --- Power and settings ---------------------------------------------------------------

  start(): void {
    this.running = true;
    // A leg on a VLAN lives as long as the box. One on a port of its own lives as long as the cable does.
    for (const leg of this.legs.values()) if (leg.key.startsWith('vlan:')) leg.start();
    if (this.config.ospf) this.ospf.start();
  }

  /** The tables are gone. The list of leases is kept on flash, as real routers do. */
  stop(): void {
    this.running = false;
    this.ospf.stop();
    for (const leg of this.legs.values()) if (leg.address.state !== 'none') leg.stop('power');
    this.macTable.clear();
    this.connections.clear();
    this.since.clear();
    this.own.clear();
    this.complaints.clear();
    this.loopedAt = -Infinity;
    this.site.reroute();
  }

  /** Takes in new settings while running. Only a leg with another address starts over; everything else goes on. */
  configure(config: BoxConfig): void {
    const before = this.config;
    this.config = config;
    if (config.interfaces !== before.interfaces) this.setLegs(config.interfaces);
    if (config.rules !== before.rules) {
      this.setRules();
      this.review();
    }
    if (config.ospf !== before.ospf && this.running) {
      if (config.ospf) this.ospf.start();
      else this.ospf.stop();
    }
    this.site.reroute();
    this.ospf.refresh();
  }

  private setLegs(specs: Interface[]): void {
    const old = new Map(this.legs);
    this.legs.clear();
    const fresh: Leg[] = [];
    for (const spec of specs) {
      const leg = old.get(spec.key);
      const same = leg && leg.outside === (spec.outside ?? false) && JSON.stringify(leg.spec.address) === JSON.stringify(spec.address);
      if (same) {
        if (leg.spec !== spec) leg.setDhcp(spec);
        this.legs.set(spec.key, leg);
        old.delete(spec.key);
        continue;
      }
      const next = new Leg(this.site, this, spec);
      if (leg) next.setDhcp(spec, leg.leases());
      this.legs.set(spec.key, next);
      fresh.push(next);
    }
    // The old one has to fall silent before the new one speaks.
    for (const leg of old.values()) if (leg.address.state !== 'none') leg.stop('address');
    for (const leg of fresh) if (this.isLive(leg)) leg.start();
  }

  private isLive({ key }: Leg): boolean {
    return this.running && (key.startsWith('vlan:') || this.sockets.get(`${this.id}:${key.slice(5)}`)?.mode === 'routed');
  }

  private setRules(): void {
    this.rules = this.config.rules.map(({ from, to, app, allow }) => ({ from: endOf(from), to: endOf(to), app, allow }));
  }

  /** New rules end the conversations they forbid. The others go on. */
  private review(): void {
    for (const [flow, { src, dst, app }] of this.connections) {
      const way = this.lookup(dst);
      if (way && !this.permits(src, dst, app, false, way)) this.dropConnection(flow);
    }
  }

  plug(socket: Socket): void {
    this.sockets.set(socket.port, socket);
    this.count(socket, 1);
    if (socket.mode === 'routed') this.legs.get(`port:${socket.port.slice(this.id.length + 1)}`)?.start();
  }

  unplug(port: PortRef): void {
    const socket = this.sockets.get(port);
    if (!socket) return;
    this.sockets.delete(port);
    this.count(socket, -1);
    for (const [key, entry] of this.macTable) if (entry.port === port) this.macTable.delete(key);
    if (socket.mode === 'routed') this.legs.get(`port:${port.slice(this.id.length + 1)}`)?.stop('link');
  }

  private count({ mode }: Socket, by: 1 | -1): void {
    if (mode === 'trunk') this.trunks += by;
    else if (mode !== 'routed') this.members.set(mode, (this.members.get(mode) ?? 0) + by);
  }

  /** Is there anybody behind this box, or in it, for whom a broadcast in this VLAN could matter? */
  private cares(vlan: number): boolean {
    return this.trunks > 1 || (this.members.get(vlan) ?? 0) > 0 || this.legs.has(`vlan:${vlan}`);
  }

  /** An address has come or gone. */
  onLeg(lost?: InterfaceKey): void {
    this.site.reroute();
    if (lost !== undefined) this.ospf.lost(lost);
    this.ospf.refresh();
  }

  /** Says it once, and then not again for a while. */
  complain(key: string, text: LocalizedText, tone: 'warn' | 'bad' = 'warn'): void {
    if (this.site.now - (this.complaints.get(key) ?? -Infinity) < QUIET) return;
    if (this.complaints.size > 200) this.complaints.clear();
    this.complaints.set(key, this.site.now);
    this.site.say(this.id, text, tone, 'aloud');
  }

  // --- The switch in it ----------------------------------------------------------------------

  get storming(): boolean {
    return this.site.now - this.loopedAt < STORM_MEMORY;
  }

  receive(port: PortRef, frame: Frame): void {
    const socket = this.sockets.get(port);
    if (!socket || !this.running) return;
    if (socket.mode === 'routed') {
      if (frame.vlan === undefined && (frame.dst === '*' || frame.dst === this.mac)) this.legs.get(`port:${port.slice(this.id.length + 1)}`)?.take(frame);
      return;
    }
    if (socket.state !== 'forwarding') return;
    // An access port takes frames without a tag. On a trunk only VLAN 1 travels without one.
    const vlan = socket.mode === 'trunk' ? (frame.vlan ?? NATIVE_VLAN) : frame.vlan === undefined ? socket.mode : undefined;
    if (vlan === undefined) return;
    const step = `${this.id}/${vlan}`;
    let trail = frame.trail ?? [];
    if (trail.includes(step)) {
      this.loopedAt = this.site.now;
      this.site.looped(this);
    } else {
      trail = [...trail, step];
    }
    if (frame.src !== this.mac) {
      const key = `${vlan}/${frame.src}`;
      if (this.macTable.get(key)?.port !== port) this.macTable.set(key, { vlan, mac: frame.src, port });
    }
    if (frame.dst === '*' || frame.dst === this.mac) this.legs.get(`vlan:${vlan}`)?.take(frame);
    if (frame.dst === this.mac) return;
    this.site.after(SWITCHING, () => this.transmit(vlan, { ...frame, trail }, port));
  }

  /** Sends a frame on inside its VLAN: through the one port where its receiver lives, or through all of them. */
  transmit(vlan: number, frame: Frame, from?: PortRef): void {
    if (!this.running) return;
    const plain: Frame = { ...frame, vlan: undefined };
    const tagged: Frame = vlan === NATIVE_VLAN ? plain : { ...frame, vlan };
    const put = (socket: Socket) => {
      if (socket.port === from || socket.state !== 'forwarding' || (socket.mode !== 'trunk' && socket.mode !== vlan)) return;
      if (socket.host ? isPointless(socket.host, frame, this.site.crowded) : this.site.crowded && socket.peer?.cares(vlan) === false) return;
      if (this.underWay >= STORM_CAPACITY && this.storming) return;
      this.site.launch(this, socket.port, socket.mode === 'trunk' ? tagged : plain);
    };
    const known = frame.dst === '*' ? undefined : this.macTable.get(`${vlan}/${frame.dst}`);
    const target = known && this.sockets.get(known.port as PortRef);
    if (target) put(target);
    else for (const socket of this.sockets.values()) put(socket);
  }

  /** Through a routed port, past the switch. */
  emit(port: string, frame: Frame): void {
    const ref: PortRef = `${this.id}:${port}`;
    if (this.sockets.get(ref)?.mode === 'routed') this.site.launch(this, ref, frame);
  }

  // --- The router in it ------------------------------------------------------------------------

  /** The address others on the internet see. */
  get publicIp(): string | null {
    for (const leg of this.legs.values()) if (leg.outside && leg.ip !== null && !isPrivate(leg.ip)) return leg.ip;
    return null;
  }

  routes(): RouteEntry[] {
    return this.table().map(({ to, source, via, through }) => ({ to, source, via, through }));
  }

  ospfNeighbours(): { id: string; ip: string }[] {
    return this.ospf.neighbours();
  }

  tunnelState(peer: string): 'up' | 'one-sided' | 'no-address' {
    const other = this.site.boxOf(peer);
    if (this.publicIp === null || !other || other.publicIp === null) return 'no-address';
    return other.config.tunnels.some((tunnel) => tunnel.peer === this.id) ? 'up' : 'one-sided';
  }

  /** The provider that gave us an address, if one did. The first one wins. */
  private provider(): { leg: Leg; gateway: string; dns: string } | null {
    for (const leg of this.legs.values()) {
      const { address } = leg;
      if (leg.outside && address.state === 'bound' && address.by === 'dhcp' && parseIp(address.gateway) !== null) return { leg, gateway: address.gateway, dns: address.dns };
    }
    return null;
  }

  /** What we tell other routers about: our networks, the ways typed in by hand, tunnels, and the internet if we have it. */
  private offers(): string[] {
    const found = new Set<string>();
    for (const way of this.fixedWays()) if (!way.leg?.outside || way.source === 'static' || way.source === 'provider') found.add(way.to);
    return [...found].sort();
  }

  /** Every way we know of by ourselves, the most trustworthy first. */
  private fixedWays(): Way[] {
    const ways: Way[] = [];
    const add = (to: string, source: RouteSource, via: string | null, through: string, leg: Leg | null) => {
      const net = parseCidr(to);
      if (net) ways.push({ to: formatCidr(net), source, via, through, leg, net });
    };
    const legs = [...this.legs.values()].filter((leg) => leg.ip !== null);
    for (const leg of legs) add(cidrOf(leg.ip as string, leg.prefix), 'connected', null, leg.key, leg);
    for (const { to, via } of this.config.routes) {
      const leg = legs.find((entry) => sameNetwork(entry.ip as string, via, entry.prefix));
      if (leg) add(to, 'static', via, leg.key, leg);
    }
    for (const { peer, networks } of this.config.tunnels) {
      if (this.tunnelState(peer) !== 'no-address') for (const to of networks) add(to, 'tunnel', null, peer, null);
    }
    // Whoever has a line of its own uses it, or two routers would send each other to the internet for ever.
    const provider = this.provider();
    if (provider) add(DEFAULT, 'provider', provider.gateway, provider.leg.key, provider.leg);
    return ways;
  }

  /** For every network the best way, the most precise network first. */
  private table(): Way[] {
    if (this.waysOf === this.site.era) return this.ways;
    this.waysOf = this.site.era;
    const best = new Map<string, Way>();
    for (const way of this.fixedWays()) if (!best.has(way.to)) best.set(way.to, way);
    for (const { to, via, through } of this.ospf.routes()) {
      const leg = this.legs.get(through as InterfaceKey);
      if (leg && leg.ip !== null && !best.has(to)) best.set(to, { to, source: 'ospf', via, through, leg, net: parseCidr(to) as Cidr });
    }
    return (this.ways = [...best.values()].sort((a, b) => b.net.prefix - a.net.prefix));
  }

  private lookup(dst: string): Way | null {
    const ip = parseIp(dst);
    if (ip === null) return null;
    const way = this.table().find((entry) => contains(entry.net, ip));
    // A provider knows nothing of private addresses, so there is no point in sending them there.
    if (!way || (way.source !== 'connected' && way.leg?.outside && isPrivate(dst) && !isPrivate(way.leg.ip ?? ''))) return null;
    return way;
  }

  private isMine(ip: string): boolean {
    for (const leg of this.legs.values()) if (leg.ip === ip) return true;
    return false;
  }

  arrive(packet: IpPacket, gate: Gate): void {
    if (!this.isMine(packet.dst)) {
      // Nobody outside knows our inner addresses, so this is either a mistake or an attempt.
      if (!gate.outside) this.forward(packet, gate);
      else if (packet.op === 'ask') this.refuse(packet);
      return;
    }
    if (packet.app === 'vpn') {
      this.unwrap(packet);
    } else if (packet.op !== 'ask') {
      const mine = this.own.get(packet.flow);
      const known = this.connections.get(packet.flow);
      if (mine) mine(packet.op === 'reply' ? packet : null, packet.code);
      else if (known?.port !== undefined) this.forward({ ...packet, dst: known.src }, gate);
    } else if (gate.outside) {
      this.refuse(packet);
    } else if (packet.app === 'ping') {
      this.answer(packet, { op: 'reply' });
    } else if (packet.app === 'dns') {
      this.relay(packet);
    }
  }

  private forward(packet: IpPacket, gate: Gate): void {
    const ttl = (packet.ttl ?? TTL) - 1;
    const way = this.lookup(packet.dst);
    if (ttl <= 0 || !way) {
      if (ttl <= 0) this.complain(`loop ${packet.dst}`, L(`A packet for ${packet.dst} has passed ${TTL} routers and got nowhere. I throw it away. Do two routers send it back and forth?`, `Một gói tới ${packet.dst} đã qua ${TTL} router mà chẳng tới đâu. Tôi bỏ nó đi. Có phải hai router cứ đẩy nó qua lại không?`));
      this.fail(packet, ttl <= 0 ? 'loop' : 'no-way-out');
      return;
    }
    if (packet.op === 'ask') {
      if (!this.permits(packet.src, packet.dst, packet.app, gate.outside, way)) {
        this.refuse(packet);
        return;
      }
      this.remember(packet, gate, way);
    } else if (way.leg?.outside || (this.rules.length > 0 && !this.connections.has(packet.flow))) {
      return;
    }
    this.dispatch({ ...packet, ttl }, way, (code) => this.fail(packet, code));
  }

  /** The first rule that fits decides. Where none does, everything may pass. */
  private permits(src: string, dst: string, app: string, fromOutside: boolean, way: Way): boolean {
    if (this.rules.length === 0) return true;
    const [from, to] = [parseIp(src) ?? 0, parseIp(dst) ?? 0];
    const fits = (end: ParsedRule['from'], ip: number, outside: boolean) => end !== null && (end === 'any' || (end === 'internet' ? outside : contains(end, ip)));
    return this.rules.find((rule) => (rule.app === 'any' || rule.app === app) && fits(rule.from, from, fromOutside) && fits(rule.to, to, way.leg?.outside ?? false))?.allow ?? true;
  }

  private remember({ flow, app, src, dst }: IpPacket, gate: Gate, way: Way): void {
    const port = way.leg?.outside ? FIRST_PORT + (this.ports++ % PORTS) : undefined;
    this.connections.set(flow, { flow, app, src, dst, from: gate.key, to: way.through, port });
    this.since.set(flow, this.site.now);
    for (const [old, at] of this.since) {
      if (this.site.now - at < CONNECTION_MEMORY) break;
      this.dropConnection(old);
    }
  }

  private dropConnection(flow: number): void {
    this.connections.delete(flow);
    this.since.delete(flow);
  }

  private dispatch(packet: IpPacket, way: Way, lost: (code: Refusal) => void): void {
    const { leg, via } = way;
    if (!leg) {
      this.wrap(packet, way.through, lost);
      return;
    }
    // NAT: out there only our own address means anything.
    const sent = leg.outside ? { ...packet, src: leg.ip as string } : packet;
    leg.neighbours.send(via ?? packet.dst, sent, () => lost(via === null ? 'host-silent' : 'no-way-out'));
  }

  /** Tells whoever has asked why it goes no further. Nobody complains about an answer that got lost. */
  private fail(packet: IpPacket, code: Refusal): void {
    if (packet.op !== 'ask') return;
    const mine = this.own.get(packet.flow);
    if (mine) mine(null, code);
    else this.answer(packet, { op: 'error', code });
  }

  private answer(packet: IpPacket, answer: Pick<IpPacket, 'op' | 'answer' | 'code'>): void {
    const way = this.lookup(packet.src);
    if (!way || way.leg?.outside) return;
    const src = this.isMine(packet.dst) ? packet.dst : (way.leg?.ip ?? this.innerIp());
    if (src !== null) this.dispatch({ ...packet, src, dst: packet.src, ttl: undefined, ...answer }, way, () => {});
  }

  private innerIp(): string | null {
    for (const leg of this.legs.values()) if (!leg.outside && leg.ip !== null) return leg.ip;
    return null;
  }

  /** A firewall says nothing to the sender. It only writes a line in its own log. */
  private refuse({ src, dst, app }: IpPacket): void {
    this.complain(`${src}>${dst}:${app}`, L(`Blocked: ${src} may not talk to ${dst}.`, `Đã chặn: ${src} không được nói chuyện với ${dst}.`));
  }

  /** Asks something in our own name: for a ping, or for a name somebody wants to know. */
  ask({ dst, app, name, ttl }: Pick<IpPacket, 'dst' | 'app' | 'name' | 'ttl'>, done: (answer: IpPacket | null, why?: Why) => void): void {
    const way = this.running ? this.lookup(dst) : null;
    const src = way?.leg?.ip ?? this.innerIp();
    if (!way || src === null) {
      done(null, this.running ? 'no-way-out' : 'power');
      return;
    }
    const flow = this.site.nextFlow();
    const finish = (answer: IpPacket | null, why?: Why) => {
      if (this.own.delete(flow)) done(answer, why);
    };
    this.own.set(flow, finish);
    this.site.after(RELAY_WAIT, () => finish(null, 'silence'));
    const question: IpPacket = { kind: 'ip', op: 'ask', src, dst, app, name, ttl, flow };
    if (this.isMine(dst)) finish(question);
    else this.dispatch(question, way, (code) => finish(null, code));
  }

  /** We know no names ourselves. We pass the question on to whoever is closer to the internet. */
  private relay(packet: IpPacket): void {
    const ttl = (packet.ttl ?? TTL) - 1;
    const upstream = this.provider()?.dns || this.table().find((way) => way.net.prefix === 0)?.via;
    if (ttl <= 0 || !upstream) {
      this.fail(packet, ttl <= 0 ? 'loop' : 'no-way-out');
      return;
    }
    this.ask({ dst: upstream, app: 'dns', name: packet.name, ttl }, (answer, why) => {
      if (answer) this.answer(packet, { op: 'reply', answer: answer.answer });
      else this.fail(packet, why === 'loop' || why === 'no-way-out' ? why : 'host-silent');
    });
  }

  // --- Tunnels ------------------------------------------------------------------------------------

  /** The whole packet goes into another one, which only says: from our public address to theirs. */
  private wrap(inner: IpPacket, peer: string, lost: (code: Refusal) => void): void {
    const dst = this.site.boxOf(peer)?.publicIp;
    const way = dst ? this.lookup(dst) : null;
    if (!dst || !way?.leg?.outside || way.leg.ip === null) lost('no-way-out');
    else this.dispatch({ kind: 'ip', op: 'ask', app: 'vpn', src: way.leg.ip, dst, flow: inner.flow, inner }, way, lost);
  }

  private unwrap({ op, src, code, inner }: IpPacket): void {
    if (!inner) return;
    if (op === 'error') {
      this.fail(inner, code ?? 'no-way-out');
      return;
    }
    const tunnel = this.config.tunnels.find(({ peer }) => this.site.boxOf(peer)?.publicIp === src);
    if (tunnel) this.arrive(inner, { key: tunnel.peer, outside: false });
    else this.complain(`vpn ${src}`, L(`${src} sends me VPN packets, but I have no tunnel to that address. I do not open them.`, `${src} gửi cho tôi gói VPN, nhưng tôi không có đường hầm nào tới địa chỉ đó. Tôi không mở.`));
  }
}

/** Would this machine throw the frame away unread? Then the picture can do without that copy. */
function isPointless(host: Host, frame: Frame, crowded: boolean): boolean {
  const packet = frame.packet as Packet | OspfPacket;
  // Routers greet each other through a multicast address that no desk listens to.
  if (packet.kind === 'ospf') return true;
  if (!crowded) return false;
  if (frame.dst !== '*') return frame.dst !== host.mac;
  if (packet.kind !== 'arp') return packet.kind === 'dhcp';
  const own = 'ip' in host.address ? host.address.ip : null;
  return packet.target !== own && packet.sender !== own && !host.neighbours.table.has(packet.sender);
}
