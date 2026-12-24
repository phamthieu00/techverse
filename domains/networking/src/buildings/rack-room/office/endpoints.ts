import { L, type LocalizedText } from '@techverse/i18n';
import { parseIp } from '../../../sim/addr';
import { gatewayOf, IP, NAMES, VLAN_IDS, type DeviceSpec, type Need, type PortRef, type VlanId } from './hardware';
import { isPrivate, sameNetwork, type ArpPacket, type DhcpPacket, type Frame, type IpPacket, type Lease, type Mac, type Net } from './packets';
import type { Addressing } from './setup';

/** Everything that has an IP address: the hosts, the router, and the provider at the end of the line. */

const ARP_WAIT = 4200;
const ASK_WAIT = 9000;
const DHCP_WAIT = 5200;
const PROBE_WAIT = 4200;
/** How often people click, and how soon they try again. */
const PAUSE_AFTER_SUCCESS = 2800;
const PAUSE_AFTER_FAILURE = 2500;

/** Why something does not work, as the machine itself can tell. */
export type Why = 'power' | 'link' | 'address' | 'conflict' | 'gateway' | 'dns' | 'neighbour' | 'silence' | 'no-way-out' | 'host-silent';

/** The addresses of the neighbours on one network, found out by ARP. */
export class Neighbours {
  readonly table = new Map<string, Mac>();
  private waiting = new Map<string, { packet: IpPacket; lost: () => void }[]>();

  constructor(
    private readonly net: Net,
    private readonly mac: Mac,
    /** Our own address here, or null while we have none. */
    private readonly own: () => string | null,
    private readonly emit: (frame: Frame) => void,
    private readonly onAsk?: (target: string) => void,
  ) {}

  /** Hands the packet to `next`, asking for its MAC address first when nobody has told us yet. */
  send(next: string, packet: IpPacket, lost: () => void): void {
    const known = this.table.get(next);
    if (known) {
      this.emit({ src: this.mac, dst: known, packet });
      return;
    }
    const queue = this.waiting.get(next);
    if (queue) {
      queue.push({ packet, lost });
      return;
    }
    const batch = [{ packet, lost }];
    this.waiting.set(next, batch);
    this.onAsk?.(next);
    this.say('ask', next);
    this.net.after(ARP_WAIT, () => {
      if (this.waiting.get(next) !== batch) return;
      this.waiting.delete(next);
      for (const entry of batch) entry.lost();
    });
  }

  /** `ask`, `probe` and `announce` go to everyone on this network. */
  say(op: 'ask' | 'probe' | 'announce', target: string): void {
    const sender = op === 'probe' ? '' : (this.own() ?? '');
    this.emit({ src: this.mac, dst: '*', packet: { kind: 'arp', op, target, sender, senderMac: this.mac } });
  }

  hear(arp: ArpPacket): void {
    if (arp.senderMac === this.mac) return;
    const mine = this.own();
    const forMe = mine !== null && arp.target === mine;
    if (arp.sender && (forMe || this.table.has(arp.sender) || this.waiting.has(arp.sender))) {
      this.table.set(arp.sender, arp.senderMac);
      const batch = this.waiting.get(arp.sender) ?? [];
      this.waiting.delete(arp.sender);
      for (const { packet } of batch) this.emit({ src: this.mac, dst: arp.senderMac, packet });
    }
    if (forMe && (arp.op === 'ask' || arp.op === 'probe')) {
      this.emit({ src: this.mac, dst: arp.senderMac, packet: { kind: 'arp', op: 'reply', target: arp.sender, sender: mine, senderMac: this.mac } });
    }
  }

  forget(ip?: string): void {
    if (ip !== undefined) {
      this.table.delete(ip);
      return;
    }
    this.table.clear();
    this.waiting.clear();
  }
}

/** One DHCP scope. It remembers machines by MAC address, so a machine that comes back gets its old address. */
export class Pool {
  readonly leases = new Map<Mac, string>();

  constructor(
    private readonly network: string,
    private readonly first: number,
    readonly gateway: string,
    readonly dns: string,
  ) {}

  leaseFor(mac: Mac): Lease {
    const ip = this.leases.get(mac) ?? `${this.network}.${this.first + this.leases.size}`;
    this.leases.set(mac, ip);
    return { ip, prefix: 24, gateway: this.gateway, dns: this.dns };
  }
}

export type AddressState =
  | { state: 'none' }
  | { state: 'asking' }
  | { state: 'checking'; ip: string }
  | ({ state: 'bound'; by: 'dhcp' | 'hand'; server?: string } & Lease)
  /** Nobody answered, so the machine made one up in 169.254.0.0/16. */
  | { state: 'self'; ip: string }
  | { state: 'conflict'; ip: string; holder: Mac };

export interface NeedStatus {
  readonly need: Need;
  state: 'waiting' | 'ok' | 'bad';
  why?: Why;
  /** When the question now on its way was sent. */
  asked: number | null;
  turn: number;
}

export class Host {
  address: AddressState = { state: 'none' };
  readonly needs: NeedStatus[];
  readonly neighbours: Neighbours;
  readonly mac: Mac;
  private readonly port: PortRef;
  /** Goes up whenever the machine starts over, so that old timers do nothing. */
  private epoch = 0;
  private open = new Map<number, (answer: IpPacket | null, why?: Why) => void>();
  private offeredBy: string | null = null;
  /** Counts the calls for an address, so that an offer can stop the clock of the call it answers. */
  private call = 0;
  /** Somebody answered our probe. */
  private taken = false;

  constructor(
    private readonly net: Net,
    readonly spec: DeviceSpec,
    private readonly config: () => Addressing,
  ) {
    this.mac = spec.mac ?? '';
    this.port = `${spec.id}:${spec.ports[0].name}`;
    this.needs = (spec.needs ?? []).map((need) => ({ need, state: 'waiting', asked: null, turn: 0 }));
    this.neighbours = new Neighbours(
      net,
      this.mac,
      () => (this.address.state === 'bound' ? this.address.ip : null),
      (frame) => net.send(this.port, frame),
      (target) => net.say(spec.id, L(`Who has ${target}?`, `Ai đang giữ ${target}?`), 'info', 'minor'),
    );
  }

  private later(ms: number, run: () => void): void {
    const epoch = this.epoch;
    this.net.after(ms, () => {
      if (epoch === this.epoch) run();
    });
  }

  /** The cable went dead, the power went out, or somebody changed the settings. */
  stop(why: Why): void {
    this.epoch += 1;
    this.address = { state: 'none' };
    this.neighbours.forget();
    const open = [...this.open.values()];
    this.open.clear();
    for (const finish of open) finish(null, why);
    this.fail(why);
    this.net.touch();
  }

  /** The cable has come alive: get an address, then get to work. */
  start(): void {
    this.epoch += 1;
    const config = this.config();
    if (config.mode === 'dhcp') this.discover(0);
    else this.claim(config);
  }

  private fail(why: Why): void {
    for (const status of this.needs) {
      status.turn += 1;
      status.asked = null;
      this.mark(status, 'bad', why);
    }
  }

  // --- Getting an address ----------------------------------------------------

  private discover(tries: number): void {
    if (this.address.state === 'bound') return;
    this.offeredBy = null;
    if (tries < 2) {
      this.address = { state: 'asking' };
      if (tries === 0) this.net.say(this.spec.id, L('Hello? Is there a DHCP server here? I need an IP address.', 'Alo, có máy chủ DHCP nào không? Tôi cần một địa chỉ IP.'), 'info', 'aloud');
    } else if (this.address.state !== 'self') {
      const [x, y] = this.mac.split(':').slice(-2).map((part) => parseInt(part, 16));
      this.address = { state: 'self', ip: `169.254.${x}.${y}` };
      this.net.say(this.spec.id, L(`Nobody answers. I will call myself ${this.address.ip} for now.`, `Không ai trả lời. Tôi tạm tự xưng là ${this.address.ip}.`), 'bad', 'aloud');
      this.fail('address');
    }
    this.net.touch();
    this.net.send(this.port, { src: this.mac, dst: '*', packet: { kind: 'dhcp', op: 'discover', client: this.mac } });
    this.callAgain(tries);
  }

  /** Try once more unless something happens before that. An offer starts the waiting over: the rest may take as long again. */
  private callAgain(tries: number): void {
    const call = (this.call += 1);
    this.later(DHCP_WAIT, () => {
      if (call === this.call) this.discover(tries + 1);
    });
  }

  private onDhcp(message: DhcpPacket): void {
    if (message.client !== this.mac || !message.lease || this.address.state === 'bound' || this.config().mode !== 'dhcp') return;
    if (message.op === 'offer' && this.offeredBy === null) {
      this.offeredBy = message.server ?? null;
      this.net.say(this.spec.id, L(`${message.lease.ip}? I will take it.`, `${message.lease.ip} à? Tôi lấy.`), 'info', 'aloud');
      this.net.send(this.port, { src: this.mac, dst: '*', packet: { kind: 'dhcp', op: 'request', client: this.mac, server: message.server } });
      this.callAgain(this.address.state === 'self' ? 2 : 0);
    } else if (message.op === 'ack' && message.server === this.offeredBy) {
      this.bind(message.lease, 'dhcp', message.server);
    }
  }

  /** An address typed in by hand: ask around first whether somebody else is using it. */
  private claim(config: Extract<Addressing, { mode: 'static' }>): void {
    const { ip, prefix, gateway, dns } = config;
    this.taken = false;
    if (this.address.state !== 'conflict') this.address = { state: 'checking', ip };
    this.net.touch();
    this.neighbours.say('probe', ip);
    this.later(PROBE_WAIT, () => {
      if (this.taken) this.later(PROBE_WAIT, () => this.claim(config));
      else this.bind({ ip, prefix, gateway, dns }, 'hand');
    });
  }

  private bind(lease: Lease, by: 'dhcp' | 'hand', server?: string): void {
    this.epoch += 1;
    this.address = { state: 'bound', by, server, ...lease };
    this.net.say(this.spec.id, L(`My address is ${lease.ip} now.`, `Địa chỉ của tôi giờ là ${lease.ip}.`), 'good', 'aloud');
    this.neighbours.say('announce', lease.ip);
    this.net.touch();
    for (const status of this.needs) this.pursue(status, (status.turn += 1));
  }

  // --- Talking ---------------------------------------------------------------

  receive(frame: Frame): void {
    // Tagged frames mean nothing to an ordinary computer.
    if (frame.vlan !== undefined || (frame.dst !== '*' && frame.dst !== this.mac)) return;
    const { packet } = frame;
    if (packet.kind === 'dhcp') this.onDhcp(packet);
    else if (packet.kind === 'arp') this.onArp(packet);
    else this.onIp(packet);
  }

  private onArp(arp: ArpPacket): void {
    const { address } = this;
    if ((address.state === 'checking' || address.state === 'conflict') && arp.senderMac !== this.mac && arp.sender === address.ip) {
      this.taken = true;
      if (address.state === 'conflict') return;
      this.address = { state: 'conflict', ip: address.ip, holder: arp.senderMac };
      this.net.say(this.spec.id, L(`${address.ip} already belongs to ${arp.senderMac}. I must not use it.`, `${address.ip} đã thuộc về ${arp.senderMac}. Tôi không được dùng nó.`), 'bad', 'aloud');
      this.fail('conflict');
      this.net.touch();
      return;
    }
    this.neighbours.hear(arp);
  }

  private onIp(packet: IpPacket): void {
    if (this.address.state !== 'bound' || packet.dst !== this.address.ip) return;
    if (packet.op !== 'ask') {
      const finish = this.open.get(packet.flow);
      if (packet.op === 'reply') finish?.(packet);
      else finish?.(null, packet.code);
      return;
    }
    if (packet.app !== 'ping' && !this.spec.serves?.includes(packet.app)) return;
    const answer = packet.app === 'dns' ? NAMES[packet.name ?? ''] : undefined;
    this.later(150, () => this.route({ ...packet, op: 'reply', src: packet.dst, dst: packet.src, answer }, () => {}));
  }

  /** The decision every packet starts with: is the destination on my network, or do I hand it to the gateway? */
  private route(packet: IpPacket, lost: (why: Why) => void): string {
    const { address } = this;
    if (address.state !== 'bound') {
      lost('address');
      return '';
    }
    const local = sameNetwork(address.ip, packet.dst, address.prefix);
    const next = local ? packet.dst : address.gateway;
    if (!local && (parseIp(next) === null || !sameNetwork(address.ip, next, address.prefix))) lost('gateway');
    else this.neighbours.send(next, packet, () => lost(local ? 'neighbour' : 'gateway'));
    return next;
  }

  /** Sends one question and waits for its answer. */
  ask(question: Pick<IpPacket, 'dst' | 'app' | 'name'>, done: (answer: IpPacket | null, why?: Why) => void): void {
    if (this.address.state !== 'bound') {
      done(null, 'address');
      return;
    }
    const flow = this.net.nextFlow();
    this.open.set(flow, (answer, why) => {
      this.open.delete(flow);
      done(answer, why);
    });
    const next = this.route({ kind: 'ip', op: 'ask', src: this.address.ip, flow, ...question }, (why) => this.open.get(flow)?.(null, why));
    this.later(ASK_WAIT, () => {
      const finish = this.open.get(flow);
      if (!finish) return;
      // The neighbour may have been replaced by another machine: ask for its MAC address again.
      this.neighbours.forget(next);
      finish(null, 'silence');
    });
  }

  private pursue(status: NeedStatus, turn: number): void {
    if (status.turn !== turn || this.address.state !== 'bound') return;
    const { need } = status;
    status.asked = this.net.now;
    const settle = (ok: boolean, why?: Why) => {
      if (status.turn !== turn) return;
      status.asked = null;
      this.mark(status, ok ? 'ok' : 'bad', why);
      this.later(ok ? PAUSE_AFTER_SUCCESS : PAUSE_AFTER_FAILURE, () => this.pursue(status, turn));
    };
    const visit = (dst: string) => this.ask({ dst, app: need.app, name: need.name }, (answer, why) => settle(answer !== null, why));
    if (need.name === undefined) {
      visit(need.ip ?? '');
      return;
    }
    this.ask({ dst: this.address.dns, app: 'dns', name: need.name }, (answer, why) => {
      if (answer?.answer) visit(answer.answer);
      else settle(false, why === undefined || why === 'silence' || why === 'neighbour' || why === 'host-silent' ? 'dns' : why);
    });
  }

  private mark(status: NeedStatus, state: 'ok' | 'bad', why?: Why): void {
    const changed = status.state !== state;
    if (!changed && status.why === why) return;
    status.state = state;
    status.why = state === 'ok' ? undefined : why;
    this.net.touch();
    if (!changed) return;
    const { en, vi } = status.need.label;
    if (state === 'ok') this.net.say(this.spec.id, L(`${en}: working.`, `${vi}: đã chạy.`), 'good');
    else this.net.say(this.spec.id, L(`${en}: not working!`, `${vi}: hỏng rồi!`), 'bad');
  }
}

// --- The router ---------------------------------------------------------------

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
  readonly pools = new Map<VlanId, Pool>(VLAN_IDS.map((vlan) => [vlan, new Pool(`192.168.${vlan}`, 21, gatewayOf(vlan), vlan === 50 ? gatewayOf(50) : IP.server)]));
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

  private emit(side: Side, frame: Frame): void {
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
  private readonly pool = new Pool('203.0.113', 50, IP.isp, IP.isp);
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
        const reply: DhcpPacket = { kind: 'dhcp', op: packet.op === 'discover' ? 'offer' : 'ack', client: packet.client, server: IP.isp, lease: this.pool.leaseFor(packet.client) };
        this.net.after(150, () => this.net.send('internet:line', { src: this.mac, dst: packet.client, packet: reply }));
      }
    } else if (packet.op === 'ask' && !isPrivate(packet.src) && (packet.dst === IP.isp || !sameNetwork(packet.dst, IP.isp, 24)) && !isPrivate(packet.dst)) {
      const answer = packet.app === 'dns' ? NAMES[packet.name ?? ''] : undefined;
      this.net.after(250, () => this.neighbours.send(packet.src, { ...packet, op: 'reply', src: packet.dst, dst: packet.src, answer }, () => {}));
    }
  }
}

export const WHY: Record<Why, LocalizedText> = {
  power: L('No electricity.', 'Không có điện.'),
  link: L('No link: the cable leads nowhere, or whatever is at the other end is off.', 'Không có tín hiệu: dây không dẫn tới đâu, hoặc thiết bị ở đầu kia đang tắt.'),
  address: L('No usable IP address: nobody answered its call for one.', 'Không có địa chỉ IP dùng được: gọi xin mà không ai trả lời.'),
  conflict: L('Another machine already uses this IP address.', 'Một máy khác đang dùng địa chỉ IP này rồi.'),
  gateway: L('The gateway does not answer, so nothing beyond its own network can be reached.', 'Gateway không trả lời, nên không tới được đâu ngoài mạng của chính nó.'),
  dns: L('The DNS server does not answer, so names cannot be turned into addresses.', 'Máy chủ DNS không trả lời, nên không đổi được tên thành địa chỉ.'),
  neighbour: L('It should be on the same network, but nobody there answers to that address.', 'Đáng lẽ nằm cùng mạng, nhưng ở đó không ai nhận địa chỉ ấy.'),
  silence: L('The request went out and no answer ever came back.', 'Yêu cầu đã gửi đi mà không có câu trả lời nào quay về.'),
  'no-way-out': L('The router says it has no way to get there.', 'Router báo rằng nó không có đường tới đó.'),
  'host-silent': L('The router looked for that machine and it does not answer.', 'Router đã đi tìm máy đó mà nó không trả lời.'),
};
