import { L, type LocalizedText } from '@techverse/i18n';
import { formatIp, parseIp } from '../sim/addr';
import type { Addressing, ArpPacket, DhcpPacket, Frame, IpPacket, Lease, Mac, Manner, Net, Refusal, Tone } from './packets';

/** Whatever has an address on a network: a laptop, a printer, or one leg of a router. */

const ARP_WAIT = 4200;
const DHCP_WAIT = 5200;
const PROBE_WAIT = 4200;

/** Why something does not work, as the machine itself can tell. */
export type Why = 'power' | 'link' | 'address' | 'conflict' | 'gateway' | 'dns' | 'neighbour' | 'silence' | 'target' | Refusal;

/** The addresses of the neighbours on one network, found out by ARP. */
export class Neighbours {
  readonly table = new Map<string, Mac>();
  private waiting = new Map<string, { packet: IpPacket; lost: () => void }[]>();

  constructor(
    private readonly net: Pick<Net, 'after'>,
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
  private readonly given = new Set<number>();
  private readonly from: number;
  private readonly to: number;

  constructor(
    first: string,
    last: string,
    private readonly prefix: number,
    readonly gateway: string,
    readonly dns: string,
  ) {
    this.from = parseIp(first) ?? 0;
    this.to = parseIp(last) ?? -1;
  }

  get size(): number {
    return Math.max(0, this.to - this.from + 1);
  }

  /** The lease of this machine, or null when every address is taken. `inUse` are addresses somebody else is seen with. */
  leaseFor(mac: Mac, inUse?: ReadonlyMap<string, Mac>): Lease | null {
    let ip = this.leases.get(mac);
    for (let next = this.from; ip === undefined && next <= this.to; next += 1) {
      if (this.given.has(next)) continue;
      const text = formatIp(next);
      const holder = inUse?.get(text);
      if (text === this.gateway || (holder !== undefined && holder !== mac)) continue;
      ip = text;
      this.given.add(next);
      this.leases.set(mac, text);
    }
    return ip === undefined ? null : { ip, prefix: this.prefix, gateway: this.gateway, dns: this.dns };
  }

  /** May this machine go on using the address it has? Only if it lies in the range and nobody else was given it. */
  keep(mac: Mac, ip: string): boolean {
    const held = this.leases.get(mac);
    if (held !== undefined) return held === ip;
    const wish = parseIp(ip);
    if (wish === null || wish < this.from || wish > this.to || ip === this.gateway || this.given.has(wish)) return false;
    this.given.add(wish);
    this.leases.set(mac, ip);
    return true;
  }

  /** The machine is gone, and somebody else may have its address. */
  release(mac: Mac): void {
    const ip = this.leases.get(mac);
    if (ip === undefined) return;
    this.leases.delete(mac);
    this.given.delete(parseIp(ip) as number);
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

export abstract class Station {
  address: AddressState = { state: 'none' };
  readonly neighbours: Neighbours;
  /** Goes up whenever the machine starts over, so that old timers do nothing. */
  private epoch = 0;
  private offeredBy: string | null = null;
  /** Counts the calls for an address, so that an offer can stop the clock of the call it answers. */
  private call = 0;
  /** Somebody answered our probe. */
  private taken = false;
  /** The DHCP server's own MAC address, for the question whether we may keep what it gave us. */
  private serverMac: Mac = '*';
  private confirmed = 0;

  constructor(
    protected readonly net: Net,
    readonly id: string,
    readonly mac: Mac,
    private readonly config: () => Addressing,
    /** How long a lease is used before the server is asked again. Without it a lease never runs out. */
    private readonly renewal?: number,
  ) {
    this.neighbours = new Neighbours(
      net,
      mac,
      () => this.ip,
      (frame) => this.emit(frame),
      (target) => this.tell(L(`Who has ${target}?`, `Ai đang giữ ${target}?`), 'info', 'minor'),
    );
  }

  protected abstract emit(frame: Frame): void;
  protected abstract onBound(): void;
  protected abstract onTrouble(why: Why): void;

  protected tell(text: LocalizedText, tone?: Tone, how?: Manner): void {
    this.net.say(this.id, text, tone, how);
  }

  /** The address in use, if there is a proper one. */
  get ip(): string | null {
    return this.address.state === 'bound' ? this.address.ip : null;
  }

  protected later(ms: number, run: () => void): void {
    const { epoch } = this;
    this.net.after(ms, () => {
      if (epoch === this.epoch) run();
    });
  }

  /** The cable went dead, the power went out, or somebody changed the settings. */
  stop(why: Why): void {
    this.epoch += 1;
    this.address = { state: 'none' };
    this.neighbours.forget();
    this.onTrouble(why);
    this.net.touch();
  }

  /** The cable has come alive: get an address, then get to work. */
  start(): void {
    this.epoch += 1;
    const config = this.config();
    if (config.mode === 'dhcp') this.discover(0);
    else this.claim(config);
  }

  private discover(tries: number): void {
    if (this.address.state === 'bound') return;
    this.offeredBy = null;
    if (tries < 2) {
      this.address = { state: 'asking' };
      if (tries === 0) this.tell(L('Hello? Is there a DHCP server here? I need an IP address.', 'Alo, có máy chủ DHCP nào không? Tôi cần một địa chỉ IP.'), 'info', 'aloud');
    } else if (this.address.state !== 'self') {
      const [x, y] = this.mac.split(':').slice(-2).map((part) => parseInt(part, 16));
      this.address = { state: 'self', ip: `169.254.${x}.${y}` };
      this.tell(L(`Nobody answers. I will call myself ${this.address.ip} for now.`, `Không ai trả lời. Tôi tạm tự xưng là ${this.address.ip}.`), 'bad', 'aloud');
      this.onTrouble('address');
    }
    this.net.touch();
    this.emit({ src: this.mac, dst: '*', packet: { kind: 'dhcp', op: 'discover', client: this.mac } });
    this.callAgain(tries);
  }

  /** Try once more unless something happens before that. An offer starts the waiting over: the rest may take as long again. */
  private callAgain(tries: number): void {
    const call = (this.call += 1);
    this.later(DHCP_WAIT, () => {
      if (call === this.call) this.discover(tries + 1);
    });
  }

  hearDhcp(message: DhcpPacket, from: Mac): void {
    if (message.client !== this.mac || this.config().mode !== 'dhcp') return;
    if (this.address.state === 'bound') {
      this.onRenewal(message);
      return;
    }
    if (!message.lease) return;
    if (message.op === 'offer' && this.offeredBy === null) {
      this.offeredBy = message.server ?? null;
      this.tell(L(`${message.lease.ip}? I will take it.`, `${message.lease.ip} à? Tôi lấy.`), 'info', 'aloud');
      this.emit({ src: this.mac, dst: '*', packet: { kind: 'dhcp', op: 'request', client: this.mac, server: message.server } });
      this.callAgain(this.address.state === 'self' ? 2 : 0);
    } else if (message.op === 'ack' && message.server === this.offeredBy) {
      this.serverMac = from;
      this.bind(message.lease, 'dhcp', message.server);
    }
  }

  // --- Keeping a lease ---------------------------------------------------------

  private renew(misses: number): void {
    const { address } = this;
    if (address.state !== 'bound' || this.renewal === undefined) return;
    if (misses >= 3) {
      this.tell(L(`The lease of ${address.ip} has run out, and the DHCP server is gone.`, `Hạn thuê ${address.ip} đã hết, mà máy chủ DHCP thì không còn.`), 'bad', 'aloud');
      this.startOver();
      return;
    }
    const { confirmed } = this;
    this.emit({ src: this.mac, dst: this.serverMac, packet: { kind: 'dhcp', op: 'request', client: this.mac, server: address.server, wants: address.ip } });
    this.later(DHCP_WAIT, () => {
      if (this.confirmed === confirmed) this.renew(misses + 1);
    });
  }

  private onRenewal(message: DhcpPacket): void {
    const { address } = this;
    if (address.state !== 'bound' || address.by !== 'dhcp' || message.server !== address.server) return;
    if (message.op === 'nak') {
      this.tell(L(`I may not keep ${address.ip}. Starting over.`, `Tôi không được giữ ${address.ip} nữa. Xin lại từ đầu.`), 'warn', 'aloud');
      this.startOver();
    } else if (message.op === 'ack' && message.lease?.ip === address.ip) {
      this.confirmed += 1;
      const { gateway, dns, prefix } = message.lease;
      if (gateway !== address.gateway || dns !== address.dns || prefix !== address.prefix) {
        this.address = { ...address, gateway, dns, prefix };
        this.net.touch();
      }
      if (this.renewal !== undefined) this.later(this.renewal, () => this.renew(0));
    }
  }

  private startOver(): void {
    this.stop('address');
    this.start();
  }

  // --- An address typed in by hand -----------------------------------------------

  /** Ask around first whether somebody else is using it. */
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
    this.tell(L(`My address is ${lease.ip} now.`, `Địa chỉ của tôi giờ là ${lease.ip}.`), 'good', 'aloud');
    this.neighbours.say('announce', lease.ip);
    this.net.touch();
    if (by === 'dhcp' && this.renewal !== undefined) this.later(this.renewal, () => this.renew(0));
    this.onBound();
  }

  hearArp(arp: ArpPacket): void {
    const { address } = this;
    if ((address.state === 'checking' || address.state === 'conflict') && arp.senderMac !== this.mac && arp.sender === address.ip) {
      this.taken = true;
      if (address.state === 'conflict') return;
      this.address = { state: 'conflict', ip: address.ip, holder: arp.senderMac };
      this.tell(L(`${address.ip} already belongs to ${arp.senderMac}. I must not use it.`, `${address.ip} đã thuộc về ${arp.senderMac}. Tôi không được dùng nó.`), 'bad', 'aloud');
      this.onTrouble('conflict');
      this.net.touch();
      return;
    }
    this.neighbours.hear(arp);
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
  target: L('The machine it wants to reach has no address itself.', 'Chính máy mà nó cần tới cũng chưa có địa chỉ.'),
  'no-way-out': L('The router says it has no way to get there.', 'Router báo rằng nó không có đường tới đó.'),
  'host-silent': L('The router looked for that machine and it does not answer.', 'Router đã đi tìm máy đó mà nó không trả lời.'),
  loop: L('The packet went round in circles between routers until its time to live ran out.', 'Gói tin chạy vòng quanh giữa các router cho tới khi hết TTL.'),
};
