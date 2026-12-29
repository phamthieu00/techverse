import { L } from '@techverse/i18n';
import { isPrivate, sameNetwork, type ArpPacket, type DhcpPacket, type Frame, type IpPacket, type Mac, type Net, type Refusal } from '../../../live/packets';
import { Neighbours, Pool } from '../../../live/station';
import { NAMES } from '../model/catalog';
import { macOf, portName, type PortRef } from '../model/plan';

/**
 * A provider, with a cable to each of its customers and all the websites there
 * are behind it. Every provider has public addresses of its own, and they pass
 * packets on to each other.
 */

const DISTANCE = 250;
const QUIET = 20_000;
const WEBSITES = '198.51.100.0';

/** The ranges are reserved for examples (RFC 5737, RFC 2544). */
export const rangeOf = (index: number): string => (index === 0 ? '203.0.113' : index === 1 ? '192.0.2' : `198.18.${index - 2}`);

export interface IspSite extends Net {
  /** The provider an address belongs to, if it is running. */
  ispOf(ip: string): Isp | undefined;
}

export class Isp {
  readonly ip: string;
  readonly mac: Mac;
  private readonly base: string;
  /** Keyed by machine and port: a router with two cables to the same provider gets two addresses. */
  private readonly pool: Pool;
  private readonly lines = new Map<PortRef, Neighbours>();
  /** The line every customer hangs on. */
  private readonly seats = new Map<string, PortRef>();
  private readonly complaints = new Map<string, number>();

  constructor(
    private readonly site: IspSite,
    readonly id: string,
    /** Which of the providers this is, from 0. */
    readonly index: number,
  ) {
    this.base = rangeOf(index);
    this.ip = `${this.base}.1`;
    this.mac = macOf(id);
    this.pool = new Pool(`${this.base}.10`, `${this.base}.254`, 24, this.ip, this.ip);
  }

  owns(ip: string): boolean {
    return sameNetwork(ip, this.ip, 24);
  }

  /** The cable is out: whoever was there is not reachable any more, and comes back with the same address. */
  unplug(port: PortRef): void {
    this.lines.delete(port);
    for (const [ip, seat] of this.seats) if (seat === port) this.seats.delete(ip);
  }

  forgetClient(mac: Mac): void {
    for (const key of [...this.pool.leases.keys()]) if (key.startsWith(`${mac}@`)) this.pool.release(key);
  }

  private line(port: PortRef): Neighbours {
    let line = this.lines.get(port);
    if (!line) {
      line = new Neighbours(this.site, this.mac, () => this.ip, (frame) => this.site.send(port, frame));
      this.lines.set(port, line);
    }
    return line;
  }

  receive(port: PortRef, frame: Frame): void {
    if (frame.vlan !== undefined || (frame.dst !== '*' && frame.dst !== this.mac)) return;
    const { packet } = frame;
    if (packet.kind === 'arp') this.onArp(port, packet);
    else if (packet.kind === 'dhcp') this.onDhcp(port, packet);
    else if (packet.kind === 'ip' && frame.dst === this.mac) this.carry(packet);
  }

  private onArp(port: PortRef, arp: ArpPacket): void {
    if (arp.sender !== '' && arp.sender !== this.ip && this.owns(arp.sender)) this.seats.set(arp.sender, port);
    this.line(port).hear(arp);
    // Customers share a network and no cable, so the provider answers for those on other lines.
    const seat = this.seats.get(arp.target);
    if ((arp.op !== 'ask' && arp.op !== 'probe') || seat === undefined || seat === port) return;
    this.site.send(port, { src: this.mac, dst: arp.senderMac, packet: { kind: 'arp', op: 'reply', target: arp.sender, sender: arp.target, senderMac: this.mac } });
  }

  private onDhcp(port: PortRef, { op, client, server, wants }: DhcpPacket): void {
    if ((op !== 'discover' && op !== 'request') || (op === 'request' && server !== this.ip)) return;
    const key = `${client}@${portName(port)}`;
    const refused = wants !== undefined && !this.pool.keep(key, wants);
    const lease = refused ? null : this.pool.leaseFor(key);
    if (!lease && !refused) return;
    const answer: DhcpPacket = lease ? { kind: 'dhcp', op: op === 'discover' ? 'offer' : 'ack', client, server, lease } : { kind: 'dhcp', op: 'nak', client, server };
    if (lease) this.seats.set(lease.ip, port);
    this.site.after(150, () => this.site.send(port, { src: this.mac, dst: client, packet: { ...answer, server: this.ip } }));
  }

  /** A packet from a customer. */
  private carry(packet: IpPacket): void {
    const { src, dst } = packet;
    if (isPrivate(src)) {
      // Real providers do the same: whoever sends such a packet simply never hears back.
      this.complain(src);
      return;
    }
    const reply = (): IpPacket => ({ ...packet, op: 'reply', src: dst, dst: src, ttl: undefined, answer: packet.app === 'dns' ? NAMES[packet.name ?? ''] : undefined });
    if (sameNetwork(dst, WEBSITES, 24)) {
      if (packet.op === 'ask') this.site.after(DISTANCE, () => this.deliver(reply()));
    } else if (dst === this.ip) {
      if (packet.op === 'ask' && (packet.app === 'ping' || packet.app === 'dns')) this.deliver(reply());
    } else if (this.owns(dst)) {
      this.deliver(packet);
    } else {
      const other = this.site.ispOf(dst);
      if (other) this.site.after(DISTANCE, () => other.deliver(packet));
      else this.refuse(packet, 'no-way-out');
    }
  }

  /** Brings a packet to a customer, or, when it is for somebody else's, to their provider. */
  deliver(packet: IpPacket): void {
    if (!this.owns(packet.dst)) {
      this.site.ispOf(packet.dst)?.deliver(packet);
      return;
    }
    const seat = this.seats.get(packet.dst);
    if (seat === undefined) this.refuse(packet, 'host-silent');
    else this.line(seat).send(packet.dst, packet, () => this.refuse(packet, 'host-silent'));
  }

  private refuse(packet: IpPacket, code: Refusal): void {
    if (packet.op === 'ask') this.deliver({ ...packet, op: 'error', code, src: this.ip, dst: packet.src, ttl: undefined });
  }

  private complain(src: string): void {
    if (this.site.now - (this.complaints.get(src) ?? -Infinity) < QUIET) return;
    if (this.complaints.size > 200) this.complaints.clear();
    this.complaints.set(src, this.site.now);
    this.site.say(this.id, L(`A packet from ${src}? That is a private address, and out here nobody knows where it is. Thrown away.`, `Gói tin từ ${src} à? Đó là địa chỉ riêng, ngoài này không ai biết nó ở đâu. Bỏ.`), 'warn', 'aloud');
  }
}
