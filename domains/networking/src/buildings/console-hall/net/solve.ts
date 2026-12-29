import { contains, type Ip } from '../../../sim/addr';
import { bgpRoutes, solveBgp, type BgpView } from './bgp';
import { Fabric, portKey, type Joint } from './fabric';
import { HOST_PORT, type Address, type Box, type Net, type Pool, type Proposal, type SharedGateway, type Tunnel } from './model';
import { basics, choose, lookup, neighborsOf, netOf, ospfRoutes, sameNet, type Neighbor, type Route, type Table } from './routing';
import { aclAllows, probe, type Packet, type Probe, type Question } from './trace';

/**
 * What a network comes to rest at. `new State(net)` is a pure function of the
 * configurations and the cables: no clock, no history. The same question can
 * therefore be asked again with one cable pulled out or one box switched off.
 */

export interface HostAddress extends Address {
  gateway: Ip | null;
  dns: Ip[];
  /** The box that gave it out; missing when somebody typed it in. */
  server?: string;
}

export interface GatewayState {
  iface: string;
  shared: SharedGateway;
  priority: number;
  role: 'master' | 'backup' | 'init';
  /** The address of whoever holds it, if this box can hear them. */
  holder: Ip | null;
}

export type TunnelTrouble = 'disabled' | 'no-answer' | 'no-peer' | 'version' | 'ike-proposal' | 'key' | 'selectors' | 'esp-proposal' | 'pfs';

export interface TunnelState {
  tunnel: Tunnel;
  /** The two have proved who they are. */
  met: boolean;
  /** They have also agreed on what goes through. */
  up: boolean;
  why?: TunnelTrouble;
  peer: Joint | null;
}

/** A DHCP request: from nobody, to everybody. */
const ASKING: Packet = { proto: 'udp', src: 0, dst: 0xffffffff, from: 68, to: 67 };

const common = (a: Proposal[], b: Proposal[]): Proposal | undefined => a.find((own) => b.some((other) => other.enc === own.enc && other.hash === own.hash));

export class State {
  readonly fabric: Fabric;
  readonly neighbors = new Map<string, Neighbor[]>();
  bgp = new Map<string, BgpView>();
  readonly gateways = new Map<string, GatewayState[]>();
  private tables = new Map<string, Table>();
  private readonly tunnels = new Map<string, TunnelState>();
  private readonly tunnelIfaces = new Set<string>();
  private readonly addresses = new Map<string, HostAddress>();

  constructor(readonly net: Net) {
    this.fabric = new Fabric(net);
    for (const host of net.hosts) if (host.address.mode === 'static') this.addresses.set(host.id, { ...host.address, dns: [] });
    for (const box of net.boxes) this.gateways.set(box.id, this.elect(box));
    for (const box of net.boxes) this.neighbors.set(box.id, neighborsOf(this.fabric, box.id));
    this.route();
    if (net.boxes.some((box) => box.tunnels.length > 0)) {
      this.dig();
      this.route();
    }
    this.lease();
  }

  isUp(device: string, iface: string): boolean {
    return this.fabric.isUp(device, iface) || this.tunnelIfaces.has(portKey(device, iface));
  }

  tableOf(device: string): Table {
    return this.tables.get(device) ?? [];
  }

  addressOf(host: string): HostAddress | undefined {
    return this.net.off?.has(host) ? undefined : this.addresses.get(host);
  }

  tunnelOf(device: string, name: string): TunnelState | undefined {
    return this.tunnels.get(`${device}|${name}`);
  }

  /** Whether a box answers to an address: its own, or a shared one that it holds right now. */
  holder(device: string, ip: Ip): { iface: string; pings: boolean } | null {
    const box = this.fabric.boxes.get(device);
    for (const iface of Object.values(box?.ifaces ?? {})) if (iface.ips.some((address) => address.ip === ip) && this.isUp(device, iface.id)) return { iface: iface.id, pings: true };
    const held = this.gateways.get(device)?.find((entry) => entry.role === 'master' && entry.shared.ip === ip);
    return held ? { iface: held.iface, pings: held.shared.pings } : null;
  }

  /** Who answers an ARP request for an address on this network. More than one is trouble. */
  owners(device: string, iface: string, ip: Ip): Joint[] {
    return this.fabric.segment(device, iface).filter((joint) => {
      const box = this.fabric.boxes.get(joint.device);
      if (!box) return this.addressOf(joint.device)?.ip === ip;
      if (box.ifaces[joint.iface]?.ips.some((address) => address.ip === ip)) return true;
      return this.gateways.get(joint.device)?.some((entry) => entry.iface === joint.iface && entry.role === 'master' && entry.shared.ip === ip) === true;
    });
  }

  sourceFor(device: string, dst: Ip): Ip | null {
    const box = this.fabric.boxes.get(device);
    if (!box) return this.addressOf(device)?.ip ?? null;
    if (this.holder(device, dst)) return dst;
    const hop = lookup(this.tableOf(device), dst)?.hops[0];
    return (hop && box.ifaces[hop.iface]?.ips[0]?.ip) ?? Object.values(box.ifaces).find((iface) => iface.ips.length > 0 && this.isUp(device, iface.id))?.ips[0].ip ?? null;
  }

  probe(from: string, dst: Ip, question?: Question): Probe {
    return probe(this, from, dst, question);
  }

  private elect(box: Box): GatewayState[] {
    const worth = (owner: Box, shared: SharedGateway) => Math.max(1, shared.priority - shared.track.reduce((sum, { iface, drop }) => sum + (this.fabric.isUp(owner.id, iface) ? 0 : drop), 0));
    return Object.values(box.ifaces).flatMap((iface) =>
      iface.shared.map((shared): GatewayState => {
        const priority = worth(box, shared);
        const own = iface.ips[0]?.ip ?? 0;
        if (!this.fabric.isUp(box.id, iface.id) || iface.ips.length === 0) return { iface: iface.id, shared, priority, role: 'init', holder: null };
        const rivals = this.fabric.segment(box.id, iface.id).flatMap((joint) => {
          const other = this.fabric.boxes.get(joint.device);
          const far = other?.ifaces[joint.iface];
          return (far?.shared ?? []).filter((entry) => entry.protocol === shared.protocol && entry.group === shared.group).map((entry) => ({ priority: worth(other as Box, entry), ip: far?.ips[0]?.ip ?? 0 }));
        });
        const [first] = [{ priority, ip: own }, ...rivals].sort((a, b) => b.priority - a.priority || b.ip - a.ip);
        return { iface: iface.id, shared, priority, role: first.ip === own ? 'master' : 'backup', holder: first.ip };
      }),
    );
  }

  private route(): void {
    const boxes = this.net.boxes.filter((box) => !this.net.off?.has(box.id));
    const own = new Map(boxes.map((box) => [box.id, basics(box, (iface) => this.isUp(box.id, iface))]));
    let learned = new Map<string, Route[]>();
    let before = '';
    // What BGP learns may be passed on by OSPF, and OSPF tells BGP where its neighbours are.
    for (let round = 0; round < 8; round += 1) {
      const without = new Map(boxes.map((box) => [box.id, choose([...(own.get(box.id) ?? []), ...(learned.get(box.id) ?? [])])]));
      const ospf = new Map(boxes.map((box) => [box.id, ospfRoutes(this.fabric, this.neighbors, without, box.id)]));
      const inner = new Map(boxes.map((box) => [box.id, choose([...(own.get(box.id) ?? []), ...(ospf.get(box.id) ?? [])])]));
      this.bgp = solveBgp(this.fabric, inner);
      learned = new Map(boxes.map((box) => [box.id, bgpRoutes(box, this.bgp.get(box.id), inner.get(box.id) as Table)]));
      this.tables = new Map(boxes.map((box) => [box.id, choose([...(own.get(box.id) ?? []), ...(ospf.get(box.id) ?? []), ...(learned.get(box.id) ?? [])])]));
      const now = JSON.stringify([...this.tables]);
      if (now === before) return;
      before = now;
    }
  }

  // --- Tunnels ------------------------------------------------------------------------------------

  private dig(): void {
    for (const box of this.net.boxes) {
      for (const tunnel of box.tunnels) {
        const state = this.negotiate(box, tunnel);
        this.tunnels.set(`${box.id}|${tunnel.name}`, state);
        if (state.up && tunnel.iface !== undefined && box.ifaces[tunnel.iface]?.enabled) this.tunnelIfaces.add(portKey(box.id, tunnel.iface));
      }
    }
  }

  /**
   * Both phases of IPsec. The model looks past the first renewal of the keys, so with IKEv2 as well
   * a difference in PFS keeps the tunnel down. A real one would work for an hour first.
   */
  private negotiate(box: Box, tunnel: Tunnel): TunnelState {
    const down = (why: TunnelTrouble, met = false, peer: Joint | null = null): TunnelState => ({ tunnel, met, up: false, why, peer });
    if (!tunnel.enabled) return down('disabled');
    const ask = this.probe(box.id, tunnel.peer, { proto: 'udp', port: 500 });
    if (!ask.ok) return down('no-answer');
    const far = this.fabric.boxes.get(ask.there.at);
    const own = ask.there.packet.src;
    const other = far?.tunnels.find((entry) => entry.enabled && entry.peer === own);
    if (!far || !other) return down('no-peer');
    // Either side may begin, so the other one has to get through as well.
    if (!this.probe(far.id, own, { proto: 'udp', port: 500 }).ok) return down('no-answer');
    if (tunnel.ike.version !== other.ike.version) return down('version');
    if (!common(tunnel.ike.proposals, other.ike.proposals) || !tunnel.ike.groups.some((group) => other.ike.groups.includes(group))) return down('ike-proposal');
    if (tunnel.ike.key !== other.ike.key || tunnel.ike.key === '') return down('key');
    const mirrored = tunnel.selectors.some((ours) => other.selectors.some((theirs) => sameNet(ours.local, theirs.remote) && sameNet(ours.remote, theirs.local)));
    const peer: Joint = { device: far.id, iface: other.iface ?? this.holder(far.id, tunnel.peer)?.iface ?? '' };
    if (!mirrored) return down('selectors', true, peer);
    if (!common(tunnel.esp.proposals, other.esp.proposals)) return down('esp-proposal', true, peer);
    const [mine, theirs] = [tunnel.esp.pfs, other.esp.pfs];
    if ((mine === null) !== (theirs === null) || (mine && theirs && !mine.some((group) => theirs.includes(group)))) return down('pfs', true, peer);
    return { tunnel, met: true, up: true, peer };
  }

  // --- DHCP ------------------------------------------------------------------------------------------

  private lease(): void {
    const taken = new Set<Ip>([...this.addresses.values()].map(({ ip }) => ip));
    for (const box of this.net.boxes) for (const iface of Object.values(box.ifaces)) for (const { ip } of [...iface.ips, ...iface.shared]) taken.add(ip);
    for (const host of this.net.hosts) {
      if (host.address.mode !== 'dhcp' || !this.fabric.isUp(host.id, HOST_PORT)) continue;
      const offer = this.offerFor(host.id);
      if (!offer) continue;
      const { box, pool } = offer;
      for (let ip = pool.first; ip <= pool.last; ip += 1) {
        if (taken.has(ip) || pool.excluded.some(([from, to]) => ip >= from && ip <= to)) continue;
        taken.add(ip);
        this.addresses.set(host.id, { ip, prefix: pool.net.prefix, gateway: pool.gateway, dns: pool.dns, server: box });
        break;
      }
    }
  }

  private offerFor(host: string): { box: string; pool: Pool } | null {
    const heard = this.fabric.segment(host, HOST_PORT).flatMap((joint) => {
      const box = this.fabric.boxes.get(joint.device);
      const iface = box?.ifaces[joint.iface];
      if (!box || !iface || !this.isUp(box.id, iface.id)) return [];
      // The request of a machine without an address has to get past the access list like any other packet.
      return iface.aclIn && !aclAllows(box, iface.aclIn, ASKING) ? [] : [{ box, iface }];
    });
    for (const { box, iface } of heard) {
      const pool = box.pools.find((entry) => (entry.iface === undefined || entry.iface === iface.id) && iface.ips.some(({ ip }) => contains(entry.net, ip)));
      if (pool) return { box: box.id, pool };
    }
    for (const { box, iface } of heard) {
      for (const server of iface.relay) {
        const own = iface.ips[0];
        if (!own) continue;
        const ask = this.probe(box.id, server, { proto: 'udp', port: 67, source: own.ip });
        const far = this.fabric.boxes.get(ask.there.at);
        const pool = ask.ok ? far?.pools.find((entry) => entry.iface === undefined && sameNet(entry.net, netOf(own))) : undefined;
        if (far && pool) return { box: far.id, pool };
      }
    }
    return null;
  }
}
