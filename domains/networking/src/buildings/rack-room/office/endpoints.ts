import { L, type LocalizedText } from '@techverse/i18n';
import { isPrivate, sameNetwork, type DhcpPacket, type Frame as LiveFrame, type IpPacket, type Mac, type Net } from '../../../live/packets';
import { Neighbours, Pool } from '../../../live/station';
import { gatewayOf, IP, NAMES, VLAN_IDS, type DeviceSpec, type PortRef, type VlanId } from './hardware';
import type { Frame } from './packets';

/** The two ends of the line: the router of the office, and the provider. The machines on the desks are ordinary hosts (`live/host.ts`). */

export type Side = VlanId | 'wan';

/** One line of the router's table of connections. Behind NAT it is also the way back. */
export interface Connection {
  flow: number;
  app: IpPacket['app'];
  src: string;
  dst: string;
  from: Side;
  to: Side;
  /** The port number on the public address that stands for this connection. */
  port?: number;
}

/** Who may start a conversation with whom. Answers always find their way back. */
function allowed(from: Side, to: Side): boolean {
  switch (from) {
    case 'wan':
      return false;
    case 50:
      return to === 'wan';
    case 40:
      return to === 20;
    case 30:
      return to === 20 || to === 'wan';
    default:
      return true;
  }
}

export const POLICY: { from: LocalizedText; to: LocalizedText; ok: boolean }[] = [
  { from: L('Office, servers', 'Văn phòng, máy chủ'), to: L('everything', 'mọi nơi'), ok: true },
  { from: L('Phones', 'Điện thoại'), to: L('servers, internet', 'máy chủ, Internet'), ok: true },
  { from: L('Cameras', 'Camera'), to: L('servers only', 'chỉ máy chủ'), ok: true },
  { from: L('Guests', 'Khách'), to: L('internet only', 'chỉ Internet'), ok: true },
  { from: L('Internet', 'Internet'), to: L('anything inside', 'bất cứ đâu bên trong'), ok: false },
];

export class Router {
  readonly pools = new Map<VlanId, Pool>(VLAN_IDS.map((vlan) => [vlan, new Pool(`192.168.${vlan}.21`, `192.168.${vlan}.254`, 24, gatewayOf(vlan), vlan === 50 ? gatewayOf(50) : IP.server)]));
  /** The latest connections, newest last. */
  readonly connections = new Map<number, Connection>();
  readonly neighbours: Map<Side, Neighbours>;
  readonly mac: Mac;
  private refused = new Map<string, number>();
  private port = 49152;

  constructor(
    private readonly net: Net,
    spec: DeviceSpec,
  ) {
    this.mac = spec.mac ?? '';
    const sides: Side[] = [...VLAN_IDS, 'wan'];
    this.neighbours = new Map(sides.map((side) => [side, new Neighbours(net, this.mac, () => this.addressOn(side), (frame) => this.emit(side, frame))]));
  }

  addressOn(side: Side): string {
    return side === 'wan' ? IP.wan : gatewayOf(side);
  }

  private emit(side: Side, frame: LiveFrame): void {
    if (side === 'wan') this.net.send('router:wan', frame);
    else this.net.send('router:lan', { ...frame, vlan: side });
  }

  /** Power off: the tables are gone. The list of leases is kept on flash, as real routers do. */
  stop(): void {
    this.connections.clear();
    for (const table of this.neighbours.values()) table.forget();
  }

  receive(port: PortRef, frame: Frame): void {
    // The LAN port is a trunk: a frame without a tag belongs nowhere. The WAN port knows no tags.
    const side: Side | undefined = port === 'router:wan' ? (frame.vlan === undefined ? 'wan' : undefined) : port === 'router:lan' ? frame.vlan : undefined;
    if (side === undefined || (frame.dst !== '*' && frame.dst !== this.mac)) return;
    const { packet } = frame;
    if (packet.kind === 'arp') this.neighbours.get(side)?.hear(packet);
    else if (packet.kind === 'dhcp') this.onDhcp(side, packet);
    else this.onIp(side, packet);
  }

  private onDhcp(side: Side, message: DhcpPacket): void {
    const pool = side === 'wan' ? undefined : this.pools.get(side);
    if (!pool || (message.op !== 'discover' && message.op !== 'request')) return;
    if (message.op === 'request' && message.server !== pool.gateway) return;
    const lease = pool.leaseFor(message.client);
    if (!lease) return;
    const offer = message.op === 'discover';
    if (offer) this.net.say('router', L(`You may have ${lease.ip}. Leave through me: ${lease.gateway}.`, `Bạn dùng ${lease.ip} nhé. Muốn ra ngoài thì qua tôi: ${lease.gateway}.`), 'info', 'aloud');
    this.net.touch();
    this.net.after(150, () => this.emit(side, { src: this.mac, dst: message.client, packet: { kind: 'dhcp', op: offer ? 'offer' : 'ack', client: message.client, server: pool.gateway, lease } }));
  }

  private sideOf(ip: string): Side | null {
    const vlan = VLAN_IDS.find((id) => sameNetwork(ip, gatewayOf(id), 24));
    if (vlan) return vlan;
    return isPrivate(ip) ? null : 'wan';
  }

  private onIp(from: Side, packet: IpPacket): void {
    if (from === 'wan') {
      const connection = this.connections.get(packet.flow);
      // Whatever nobody inside has asked for ends here.
      if (packet.dst !== IP.wan || packet.op === 'ask' || !connection) this.refuse(packet);
      else this.forward({ ...packet, dst: connection.src }, from);
      return;
    }
    if (packet.op === 'ask' && [...this.neighbours.keys()].some((side) => packet.dst === this.addressOn(side))) {
      // For the router itself: a ping, or a guest asking for a name.
      if (packet.app === 'ping') this.answer(from, packet, { op: 'reply' });
      else if (packet.app === 'dns' && from === 50) this.answer(from, packet, this.net.isUp('router:wan') ? { op: 'reply', answer: NAMES[packet.name ?? ''] } : { op: 'error', code: 'no-way-out' });
      return;
    }
    this.forward(packet, from);
  }

  private forward(packet: IpPacket, from: Side): void {
    const to = this.sideOf(packet.dst);
    if (to === null) {
      this.answer(from, packet, { op: 'error', code: 'no-way-out' });
      return;
    }
    if (packet.op === 'ask') {
      if (!allowed(from, to)) {
        this.refuse(packet);
        return;
      }
      const port = to === 'wan' ? this.port++ : undefined;
      this.connections.set(packet.flow, { flow: packet.flow, app: packet.app, src: packet.src, dst: packet.dst, from, to, port });
      if (this.connections.size > 40) this.connections.delete(this.connections.keys().next().value as number);
    } else if (!this.connections.has(packet.flow)) {
      return;
    }
    if (to === 'wan' && !this.net.isUp('router:wan')) {
      this.answer(from, packet, { op: 'error', code: 'no-way-out' });
      return;
    }
    const sent = to === 'wan' ? { ...packet, src: IP.wan } : packet;
    const next = to === 'wan' && !sameNetwork(packet.dst, IP.wan, 24) ? IP.isp : packet.dst;
    this.neighbours.get(to)?.send(next, sent, () => {
      if (packet.op === 'ask') this.answer(from, packet, { op: 'error', code: to === 'wan' ? 'no-way-out' : 'host-silent' });
    });
  }

  private answer(side: Side, packet: IpPacket, answer: Pick<IpPacket, 'op' | 'answer' | 'code'>): void {
    if (packet.op !== 'ask') return;
    this.neighbours.get(side)?.send(packet.src, { ...packet, src: this.addressOn(side), dst: packet.src, ...answer }, () => {});
  }

  /** A firewall says nothing to the sender. It only writes a line in its own log. */
  private refuse(packet: IpPacket): void {
    const key = `${packet.src}>${packet.dst}:${packet.app}`;
    if (this.net.now - (this.refused.get(key) ?? -Infinity) < 20_000) return;
    this.refused.set(key, this.net.now);
    this.net.say('router', L(`Blocked: ${packet.src} may not talk to ${packet.dst}.`, `Đã chặn: ${packet.src} không được nói chuyện với ${packet.dst}.`), 'warn', 'aloud');
  }
}

/** The provider: one address, a DHCP server for whoever is plugged straight into the modem, and every website there is. */
export class Internet {
  private readonly pool = new Pool('203.0.113.50', '203.0.113.254', 24, IP.isp, IP.isp);
  private readonly neighbours: Neighbours;
  private readonly mac: Mac;

  constructor(
    private readonly net: Net,
    spec: DeviceSpec,
  ) {
    this.mac = spec.mac ?? '';
    this.neighbours = new Neighbours(net, this.mac, () => IP.isp, (frame) => net.send('internet:line', frame));
  }

  receive(frame: Frame): void {
    if (frame.vlan !== undefined || (frame.dst !== '*' && frame.dst !== this.mac)) return;
    const { packet } = frame;
    if (packet.kind === 'arp') {
      this.neighbours.hear(packet);
    } else if (packet.kind === 'dhcp') {
      if (packet.op === 'discover' || (packet.op === 'request' && packet.server === IP.isp)) {
        const lease = this.pool.leaseFor(packet.client);
        if (!lease) return;
        const reply: DhcpPacket = { kind: 'dhcp', op: packet.op === 'discover' ? 'offer' : 'ack', client: packet.client, server: IP.isp, lease };
        this.net.after(150, () => this.net.send('internet:line', { src: this.mac, dst: packet.client, packet: reply }));
      }
    } else if (packet.op === 'ask' && !isPrivate(packet.src) && (packet.dst === IP.isp || !sameNetwork(packet.dst, IP.isp, 24)) && !isPrivate(packet.dst)) {
      const answer = packet.app === 'dns' ? NAMES[packet.name ?? ''] : undefined;
      this.net.after(250, () => this.neighbours.send(packet.src, { ...packet, op: 'reply', src: packet.dst, dst: packet.src, answer }, () => {}));
    }
  }
}
