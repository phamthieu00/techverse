import { L, type LocalizedText } from '@techverse/i18n';
import { parseIp } from '../sim/addr';
import { sameNetwork, type Addressing, type App, type Frame, type IpPacket, type Mac, type Net } from './packets';
import { Station, type Why } from './station';

/** A machine that somebody works with, or that serves others. */

const ASK_WAIT = 9000;
/** How often people click, and how soon they try again. */
const PAUSE_AFTER_SUCCESS = 2800;
const PAUSE_AFTER_FAILURE = 2500;
/** Even in a crowd, nobody whose work has stopped waits for minutes before looking again. */
const PATIENT = 4;

/** Something a person or a machine needs from the network, over and over. */
export interface Need {
  id: string;
  app: App;
  label: LocalizedText;
  /** A name goes through DNS first; an address does not. */
  name?: string;
  ip?: string;
  /** For a machine whose address is not known in advance. */
  find?: () => string | null;
}

export interface HostSpec {
  id: string;
  mac?: Mac;
  needs?: Need[];
  serves?: App[];
}

export interface HostEnv {
  addressing(): Addressing;
  /** The socket in use: a laptop has more than one. */
  port(): string;
  /** What the host answers when it is asked for a name. */
  lookup(name: string): string | undefined;
  /** 1 is the usual speed of work; a crowd works more slowly, so that the picture stays readable. */
  pace?(): number;
  renewal?: number;
}

export interface NeedStatus {
  readonly need: Need;
  state: 'waiting' | 'ok' | 'bad';
  why?: Why;
  /** When the question now on its way was sent. */
  asked: number | null;
  turn: number;
}

export class Host<S extends HostSpec = HostSpec> extends Station {
  needs: NeedStatus[];
  private open = new Map<number, (answer: IpPacket | null, why?: Why) => void>();

  constructor(
    net: Net,
    readonly spec: S,
    private readonly env: HostEnv,
  ) {
    super(net, spec.id, spec.mac ?? '', () => env.addressing(), env.renewal);
    this.needs = (spec.needs ?? []).map(fresh);
  }

  protected emit(frame: Frame): void {
    this.net.send(this.env.port(), frame);
  }

  protected onBound(): void {
    for (const status of this.needs) this.pursue(status, (status.turn += 1));
  }

  protected onTrouble(why: Why): void {
    const open = [...this.open.values()];
    this.open.clear();
    for (const finish of open) finish(null, why);
    for (const status of this.needs) {
      status.turn += 1;
      status.asked = null;
      this.mark(status, 'bad', why);
    }
  }

  /** The work has changed. What is known about the needs that stay is kept. */
  setNeeds(needs: Need[]): void {
    const old = new Map(this.needs.map((status) => [status.need.id, status]));
    // Whoever is still waiting for an answer to the old questions stops here.
    for (const status of old.values()) status.turn += 1;
    this.needs = needs.map((need) => ({ ...(old.get(need.id) ?? fresh(need)), need }));
    const { state } = this.address;
    if (state === 'bound') this.onBound();
    // Without a usable address nothing new can work either.
    else if (state === 'self' || state === 'conflict') for (const status of this.needs) this.mark(status, 'bad', state === 'self' ? 'address' : 'conflict');
    this.net.touch();
  }

  receive(frame: Frame): void {
    // Tagged frames mean nothing to an ordinary computer.
    if (frame.vlan !== undefined || (frame.dst !== '*' && frame.dst !== this.mac)) return;
    const { packet } = frame;
    if (packet.kind === 'dhcp') this.hearDhcp(packet, frame.src);
    else if (packet.kind === 'arp') this.hearArp(packet);
    else this.onIp(packet);
  }

  private onIp(packet: IpPacket): void {
    if (packet.dst !== this.ip) return;
    if (packet.op !== 'ask') {
      const finish = this.open.get(packet.flow);
      if (packet.op === 'reply') finish?.(packet);
      else finish?.(null, packet.code);
      return;
    }
    if (packet.app !== 'ping' && !this.spec.serves?.includes(packet.app)) return;
    const answer = packet.app === 'dns' ? this.env.lookup(packet.name ?? '') : undefined;
    this.later(150, () => this.route({ ...packet, ttl: undefined, op: 'reply', src: packet.dst, dst: packet.src, answer }, () => {}));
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
    const started = this.net.now;
    status.asked = started;
    const settle = (ok: boolean, why?: Why) => {
      if (status.turn !== turn) return;
      status.asked = null;
      this.mark(status, ok ? 'ok' : 'bad', why);
      // A crowd slows down to keep the cables readable. Whoever knew at once that it cannot work has sent nothing.
      const pace = this.net.now === started ? 1 : (this.env.pace?.() ?? 1);
      this.later(ok ? PAUSE_AFTER_SUCCESS * pace : PAUSE_AFTER_FAILURE * Math.min(pace, PATIENT), () => this.pursue(status, turn));
    };
    const visit = (dst: string) => this.ask({ dst, app: need.app, name: need.name }, (answer, why) => settle(answer !== null, why));
    if (need.name === undefined) {
      const dst = need.find ? need.find() : (need.ip ?? '');
      if (dst === null) settle(false, 'target');
      else visit(dst);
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
    if (state === 'ok') this.tell(L(`${en}: working.`, `${vi}: đã chạy.`), 'good');
    else this.tell(L(`${en}: not working!`, `${vi}: hỏng rồi!`), 'bad');
  }
}

const fresh = (need: Need): NeedStatus => ({ need, state: 'waiting', asked: null, turn: 0 });
