import { eachVlan, hasVlan, HOST_PORT, type Box, type Iface, type Net, type Plug } from './model';

/**
 * Cables, bundles, Spanning Tree and VLANs: which interfaces can hear each
 * other. Nothing here knows about IP addresses.
 */

export type MemberState = 'bundled' | 'suspended' | 'down';

/** One end of a cable as the box sees it: a port, or the bundle it belongs to. */
export interface Joint {
  device: string;
  iface: string;
}

export interface Tree {
  root: string | null;
  /** Port keys, and the part each one plays. */
  roles: Map<string, 'root' | 'designated' | 'alternate'>;
  /** The way of each bridge to the root. */
  cost: Map<string, number>;
}

export const portKey = (device: string, iface: string): string => `${device}|${iface}`;

const COST = { single: 20000, bundle: 10000 };

export class Fabric {
  readonly boxes: ReadonlyMap<string, Box>;
  /** Whether a port has a signal, before anything else is asked of it. */
  readonly signal = new Map<string, boolean>();
  readonly members = new Map<string, MemberState>();
  /** Where a port or a bundle leads. A bundle whose cables go to loose ports has several ends. */
  readonly far = new Map<string, Joint[]>();
  readonly tree: Tree;
  /** What is plugged in at the other end, for LLDP. */
  readonly plugs = new Map<string, Plug>();
  private readonly heard = new Map<string, Joint[]>();
  private readonly ready = new Map<string, boolean>();

  constructor(readonly net: Net) {
    this.boxes = new Map(net.boxes.map((box) => [box.id, box]));
    this.connect();
    this.tree = this.grow();
  }

  private running(device: string): boolean {
    return !this.net.off?.has(device);
  }

  private enabled({ device, port }: Plug): boolean {
    if (!this.running(device)) return false;
    const box = this.boxes.get(device);
    if (!box) return port === HOST_PORT;
    const iface = box.ifaces[port];
    return iface !== undefined && iface.enabled && (!iface.member || box.ifaces[iface.member.of]?.enabled !== false);
  }

  private memberOf({ device, port }: Plug): Iface['member'] {
    const box = this.boxes.get(device);
    const member = box?.ifaces[port]?.member;
    return member && box?.ifaces[member.of] ? member : undefined;
  }

  private connect(): void {
    /** With LACP every cable of a bundle has to end at the same partner. */
    const partner = new Map<string, string>();
    for (const link of this.net.links) {
      const live = !this.net.cut?.has(link.id) && this.enabled(link.a) && this.enabled(link.b);
      const ends = [link.a, link.b].map((plug) => ({ plug, member: this.memberOf(plug), key: portKey(plug.device, plug.port) }));
      const [a, b] = ends;
      this.plugs.set(a.key, b.plug);
      this.plugs.set(b.key, a.plug);
      for (const { key, member } of ends) {
        this.signal.set(key, live);
        if (member) this.members.set(key, 'down');
      }
      if (!live) continue;

      const lacp = ends.map(({ member }) => member !== undefined && member.mode !== 'static');
      const joints = ends.map(({ plug, member }): Joint => ({ device: plug.device, iface: member?.of ?? plug.port }));
      const names = joints.map((joint) => portKey(joint.device, joint.iface));
      let works = lacp[0] === lacp[1];
      if (lacp[0] && lacp[1]) {
        works = a.member?.mode === 'active' || b.member?.mode === 'active';
        works &&= (partner.get(names[0]) ?? names[1]) === names[1] && (partner.get(names[1]) ?? names[0]) === names[0];
        if (works) partner.set(names[0], names[1]).set(names[1], names[0]);
      }
      ends.forEach(({ key, member }, index) => {
        // A static bundle never asks: it believes in the cable even when the other side has given up.
        if (member) this.members.set(key, works || !lacp[index] ? 'bundled' : 'suspended');
      });
      if (!works) continue;
      for (const [near, away] of [[0, 1], [1, 0]]) {
        const list = this.far.get(names[near]) ?? [];
        if (!list.some((joint) => joint.device === joints[away].device && joint.iface === joints[away].iface)) list.push(joints[away]);
        this.far.set(names[near], list);
      }
    }
  }

  private isBridgePort({ device, iface }: Joint): boolean {
    const box = this.boxes.get(device);
    return box?.bridge != null && box.ifaces[iface]?.switching !== undefined;
  }

  /** One tree for all VLANs. The root is the bridge with the lowest priority, then the lowest MAC address. */
  private grow(): Tree {
    const rank = (id: string): string => {
      const box = this.boxes.get(id) as Box;
      return `${String(box.bridge?.priority ?? 0).padStart(6, '0')}.${box.mac}`;
    };
    const bridges = this.net.boxes.filter((box) => box.bridge && this.running(box.id)).map((box) => box.id);
    const wires: { a: Joint; b: Joint; cost: number }[] = [];
    for (const box of this.net.boxes) {
      for (const iface of Object.values(box.ifaces)) {
        const a = { device: box.id, iface: iface.id };
        if (!this.isBridgePort(a)) continue;
        for (const b of this.far.get(portKey(a.device, a.iface)) ?? []) {
          if (!this.isBridgePort(b) || portKey(a.device, a.iface) > portKey(b.device, b.iface)) continue;
          wires.push({ a, b, cost: iface.kind === 'bundle' ? COST.bundle : COST.single });
        }
      }
    }
    const joined = new Set(wires.flatMap(({ a, b }) => [a.device, b.device]));
    const root = [...(joined.size > 0 ? joined : bridges)].sort((x, y) => (rank(x) < rank(y) ? -1 : 1))[0] ?? null;
    const cost = new Map<string, number>();
    if (root !== null) cost.set(root, 0);
    // A few rounds are enough: no design here has more bridges than that in a row.
    for (let round = 0; round < bridges.length; round += 1) {
      for (const { a, b, cost: step } of wires) {
        for (const [near, away] of [[a, b], [b, a]]) {
          const reach = (cost.get(near.device) ?? Infinity) + step;
          if (reach < (cost.get(away.device) ?? Infinity)) cost.set(away.device, reach);
        }
      }
    }
    const roles: Tree['roles'] = new Map();
    const up = new Map<string, { sort: string; port: string }>();
    const claim = (own: Joint, other: Joint, step: number) => {
      if (own.device === root) return;
      const sort = `${String((cost.get(other.device) ?? Infinity) + step).padStart(9, '0')}|${rank(other.device)}|${portOrder(other.iface)}|${portOrder(own.iface)}`;
      const best = up.get(own.device);
      if (!best || sort < best.sort) up.set(own.device, { sort, port: portKey(own.device, own.iface) });
    };
    for (const { a, b, cost: step } of wires) {
      claim(a, b, step);
      claim(b, a, step);
    }
    for (const { a, b } of wires) {
      const standing = (joint: Joint) => `${String(cost.get(joint.device) ?? Infinity).padStart(9, '0')}|${rank(joint.device)}|${portOrder(joint.iface)}`;
      const [first, second] = standing(a) < standing(b) ? [a, b] : [b, a];
      const [firstKey, secondKey] = [portKey(first.device, first.iface), portKey(second.device, second.iface)];
      roles.set(firstKey, 'designated');
      roles.set(secondKey, up.get(second.device)?.port === secondKey ? 'root' : 'alternate');
    }
    return { root, roles, cost };
  }

  blocked(device: string, iface: string): boolean {
    return this.tree.roles.get(portKey(device, iface)) === 'alternate';
  }

  /** Whether a port or a bundle carries anything at all. */
  isLive(device: string, iface: string): boolean {
    return this.running(device) && (this.far.get(portKey(device, iface))?.length ?? 0) > 0;
  }

  /** Whether an interface is up, as every `show interfaces` would say. */
  isUp(device: string, id: string): boolean {
    const key = portKey(device, id);
    const known = this.ready.get(key);
    if (known !== undefined) return known;
    const up = this.judge(device, id);
    this.ready.set(key, up);
    return up;
  }

  private judge(device: string, id: string): boolean {
    const box = this.boxes.get(device);
    if (!box) return id === HOST_PORT && this.isLive(device, id);
    const iface = box.ifaces[id];
    if (!iface?.enabled || !this.running(device)) return false;
    switch (iface.kind) {
      case 'loopback':
        return true;
      case 'tunnel':
        // The tunnels are judged later, when it is known who reaches whom.
        return false;
      case 'sub':
        return iface.parent !== undefined && this.isUp(device, iface.parent);
      case 'svi': {
        const vlan = iface.vlan as number;
        if (!hasVlan(box.vlans, vlan)) return false;
        return Object.values(box.ifaces).some((port) => port.switching && hasVlan(port.switching.carries, vlan) && this.isLive(device, port.id) && !this.blocked(device, port.id));
      }
      default:
        return this.isLive(device, id);
    }
  }

  /** Lets a frame loose and notes down who hears it. `begin` says where it comes from. */
  private spread(begin: (inside: (box: Box, vlan: number, from: string | null) => void, arrive: (joint: Joint, tag: number | null) => void, seen: Set<string>) => void): Map<string, Joint> {
    const found = new Map<string, Joint>();
    const seen = new Set<string>();
    const hear = (joint: Joint) => found.set(portKey(joint.device, joint.iface), joint);

    const inside = (box: Box, vlan: number, from: string | null): void => {
      const place = `${box.id}|${vlan}`;
      if (seen.has(place)) return;
      seen.add(place);
      for (const iface of Object.values(box.ifaces)) {
        if (iface.kind === 'svi' && iface.vlan === vlan && iface.enabled) hear({ device: box.id, iface: iface.id });
        if (!iface.switching || iface.id === from || !hasVlan(iface.switching.carries, vlan) || this.blocked(box.id, iface.id)) continue;
        this.leave(box.id, iface.id, iface.switching.untagged === vlan ? null : vlan, arrive);
      }
    };
    const arrive = ({ device: at, iface: port }: Joint, tag: number | null): void => {
      const box = this.boxes.get(at);
      if (!box) {
        if (tag === null) hear({ device: at, iface: port });
        return;
      }
      const iface = box.ifaces[port];
      if (!iface.switching) {
        if (tag === null) hear({ device: at, iface: port });
        else for (const sub of Object.values(box.ifaces)) if (sub.parent === port && sub.tag === tag && sub.enabled) hear({ device: at, iface: sub.id });
        return;
      }
      const vlan = tag ?? iface.switching.untagged;
      if (vlan === null || !hasVlan(iface.switching.carries, vlan) || !hasVlan(box.vlans, vlan) || this.blocked(at, port)) return;
      inside(box, vlan, port);
    };
    begin(inside, arrive, seen);
    return found;
  }

  /** Every interface with an address that hears a broadcast sent from here, without the sender itself. */
  segment(device: string, id: string): Joint[] {
    const key = portKey(device, id);
    const known = this.heard.get(key);
    if (known) return known;
    const box = this.boxes.get(device);
    const iface = box?.ifaces[id];
    const found = this.spread((inside, arrive) => {
      if (iface?.kind === 'svi' && box) {
        if (this.isUp(device, id)) inside(box, iface.vlan as number, null);
      } else if (iface?.kind === 'sub') {
        if (this.isUp(device, id)) this.leave(device, iface.parent as string, iface.tag as number, arrive);
      } else if (!iface?.switching) this.leave(device, id, null, arrive);
    });
    found.delete(key);
    const list = [...found.values()];
    this.heard.set(key, list);
    return list;
  }

  /** Whose frames come in at which port of a switch: what stands in its MAC table. */
  learned(device: string): { vlan: number; iface: string; mac: string }[] {
    const box = this.boxes.get(device);
    if (!box || !this.running(device)) return [];
    const rows = new Map<string, { vlan: number; iface: string; mac: string }>();
    for (const iface of Object.values(box.ifaces).sort((a, b) => (portOrder(a.id) < portOrder(b.id) ? -1 : 1))) {
      const { switching } = iface;
      if (!switching || !this.isLive(device, iface.id) || this.blocked(device, iface.id)) continue;
      for (const vlan of eachVlan(switching.carries)) {
        if (!hasVlan(box.vlans, vlan)) continue;
        const found = this.spread((_inside, arrive, seen) => {
          // Only what is out there: the frame must not come back in and leave by another port.
          seen.add(`${device}|${vlan}`);
          this.leave(device, iface.id, switching.untagged === vlan ? null : vlan, arrive);
        });
        for (const joint of found.values()) {
          const mac = this.boxes.get(joint.device)?.mac ?? this.net.hosts.find((host) => host.id === joint.device)?.mac;
          if (mac !== undefined && mac !== box.mac && !rows.has(`${vlan}|${mac}`)) rows.set(`${vlan}|${mac}`, { vlan, iface: iface.id, mac });
        }
      }
    }
    return [...rows.values()].sort((a, b) => a.vlan - b.vlan);
  }

  private leave(device: string, iface: string, tag: number | null, arrive: (joint: Joint, tag: number | null) => void): void {
    if (!this.running(device)) return;
    for (const joint of this.far.get(portKey(device, iface)) ?? []) arrive(joint, tag);
  }
}

/** So that port 2 comes before port 10. */
export const portOrder = (id: string): string => id.replace(/\d+/g, (digits) => digits.padStart(4, '0'));
