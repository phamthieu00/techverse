import { L, type LocalizedText } from '@techverse/i18n';
import { Host, Internet, Router, type NeedStatus, type Why } from './endpoints';
import {
  deviceOf,
  DEVICE_IDS,
  DEVICES,
  HOST_IDS,
  isSwitch,
  POE_BUDGET,
  portLabel,
  portName,
  portSpec,
  RACK_IDS,
  SWITCH_IDS,
  throughPanel,
  type DeviceId,
  type Media,
  type PortMode,
  type PortRef,
  type SwitchId,
  type VlanId,
} from './hardware';
import type { Frame, Mac, Net, Tone } from './packets';
import { AIR, cable, type Addressing, type Cable, type Setup } from './setup';

/**
 * The office, running. Time only moves in `advance`, and nothing is random, so
 * the same actions at the same moments always give the same result.
 *
 * Every frame crosses every cable on its way, one after the other. Real frames
 * need microseconds for that; here they need a fraction of a second, so that
 * one can watch. The order of things is real, the speed is not.
 */

const CROSSING: Record<Media | 'wall', number> = { copper: 220, fibre: 170, air: 300, wall: 200 };
const SWITCHING = 40;
const LINK_UP = 700;
/** How long a switch listens before it lets traffic through a port that leads to another switch. */
const LISTENING = 900;
/** Frames the switches can handle at the same moment. Only a loop ever gets there. */
export const CAPACITY = 150;
const STORM_MEMORY = 2500;
/** How long people wait for a network that never comes before they complain. */
const PATIENCE = 12_000;

const BATTERY_WH = 160;
/** On battery, time runs this much faster, or a power cut would take half an hour to watch. */
const BATTERY_SPEED = 30;
const BATTERY_TICK = 500;

/** One stretch of a frame's way: a cable, or `wall:3`, the one behind hole 3 of the patch panel. */
export interface Wire {
  id: string;
  forward: boolean;
}

export interface Link {
  a: PortRef;
  b: PortRef;
  /** From `a` to `b`. */
  wires: Wire[];
  up: boolean;
}

export interface Flight {
  frame: Frame;
  link: Link;
  to: PortRef;
  wires: Wire[];
  /** When the frame leaves each of the wires. */
  marks: number[];
  from: number;
  until: number;
}

export interface Entry {
  id: number;
  at: number;
  device: DeviceId;
  text: LocalizedText;
  tone: Tone;
  how?: 'aloud' | 'minor';
}

export type Lamp = 'dark' | 'waking' | 'blocked' | 'up';
type StpState = 'listening' | 'forwarding' | 'blocked';

export interface PingResult {
  id: number;
  from: DeviceId;
  to: string;
  state: 'sent' | 'ok' | 'lost';
  why?: Why;
}

const AP_PORTS: Record<string, PortMode> = { eth0: 'trunk', air1: 10, air2: 50 };
const LOG_LENGTH = 160;

interface Timer {
  at: number;
  run: () => void;
}

export class World implements Net {
  now = 0;
  /** Goes up whenever there is something new to draw, apart from frames on the move. */
  version = 0;
  battery = 1;
  flights = new Set<Flight>();
  readonly log: Entry[] = [];
  readonly pings: PingResult[] = [];
  readonly hosts = new Map<DeviceId, Host>();
  readonly router: Router;
  readonly internet: Internet;
  /** When a frame last passed a port: what makes its light blink. */
  readonly activity = new Map<PortRef, number>();
  /** Per switch: VLAN and MAC address to the port behind which that machine was last heard. */
  readonly macTables = new Map<DeviceId, Map<string, { vlan: VlanId; mac: Mac; port: PortRef }>>();
  /** Which switch port feeds a device through its cable. */
  readonly poe = new Map<DeviceId, PortRef>();

  private power = new Map<DeviceId, 'off' | 'booting' | 'on'>();
  private boots = new Map<DeviceId, number>();
  private links = new Map<PortRef, Link>();
  private stp = new Map<PortRef, StpState>();
  private timers: Timer[] = [];
  private counter = 0;
  private chokedAt = -Infinity;
  private stormy = false;

  constructor(readonly setup: Setup) {
    for (const id of HOST_IDS) this.hosts.set(id, new Host(this, DEVICES[id], () => this.addressing(id)));
    this.router = new Router(this, DEVICES.router);
    this.internet = new Internet(this, DEVICES.internet);
    for (const id of [...SWITCH_IDS, 'ap'] as DeviceId[]) this.macTables.set(id, new Map());
    this.settle();
    this.drain();
    this.after(PATIENCE, () => {
      for (const [id, host] of this.hosts) {
        if (id !== 'laptop' && !this.isUp(this.portOf(id))) host.stop(this.powerOf(id) === 'on' ? 'link' : 'power');
      }
    });
  }

  // --- Time ------------------------------------------------------------------

  after(ms: number, run: () => void): void {
    const at = this.now + ms;
    let index = this.timers.length;
    while (index > 0 && this.timers[index - 1].at > at) index -= 1;
    this.timers.splice(index, 0, { at, run });
  }

  advance(ms: number): void {
    const end = this.now + ms;
    while (this.timers.length > 0 && this.timers[0].at <= end) {
      const { at, run } = this.timers.shift() as Timer;
      this.now = at;
      run();
    }
    this.now = end;
    if (this.stormy !== this.storming) {
      this.stormy = this.storming;
      this.touch();
      if (this.stormy) this.say('core', L('I am drowning. The same frames keep coming back, faster than I can forward them.', 'Tôi ngộp mất. Vẫn những khung tin đó cứ quay lại, nhanh hơn tôi kịp chuyển đi.'), 'bad', 'aloud');
      else this.say('core', L('The storm is over.', 'Cơn bão đã tan.'), 'good', 'aloud');
    }
  }

  touch(): void {
    this.version += 1;
  }

  nextFlow(): number {
    return (this.counter += 1);
  }

  say(device: DeviceId, text: LocalizedText, tone: Tone = 'info', how?: Entry['how']): void {
    this.log.push({ id: (this.counter += 1), at: this.now, device, text, tone, how });
    if (this.log.length > LOG_LENGTH) this.log.shift();
    this.touch();
  }

  get storming(): boolean {
    return this.now - this.chokedAt < STORM_MEMORY;
  }

  // --- What a person can do ----------------------------------------------------

  cableAt(port: PortRef): Cable | undefined {
    return this.setup.cables.find((entry) => entry.a === port || entry.b === port);
  }

  /** Why these two holes cannot be joined, or null when they can. */
  refusal(a: PortRef, b: PortRef): LocalizedText | null {
    const [left, right] = [portSpec(a), portSpec(b)];
    if (!left || !right || a === b) return L('A cable has two ends: pick another hole.', 'Dây có hai đầu: hãy chọn một lỗ khác.');
    if (left.media === 'air' || right.media === 'air') return L('That one is radio. There is nothing to plug in.', 'Cái đó là sóng radio, không có gì để cắm.');
    if (this.cableAt(a) || this.cableAt(b)) return L('There is already a cable in that hole.', 'Lỗ đó đã có dây rồi.');
    if (left.media !== right.media) return L('It does not fit. A fibre plug (LC) is small and carries light; this socket (RJ45) is for copper.', 'Không vừa. Đầu cắm quang (LC) nhỏ và chở ánh sáng, còn cổng RJ45 dành cho dây đồng.');
    return null;
  }

  plug(a: PortRef, b: PortRef): LocalizedText | null {
    const refusal = this.refusal(a, b);
    if (refusal) return refusal;
    this.setup.cables.push(cable(a, b, portSpec(a)?.media));
    const [from, to] = [portLabel(a), portLabel(b)];
    this.say(deviceOf(b), L(`Plugged in: ${from.en} to ${to.en}.`, `Cắm dây: ${from.vi} với ${to.vi}.`));
    this.settle();
    return null;
  }

  unplug(id: string): void {
    const index = this.setup.cables.findIndex((entry) => entry.id === id);
    if (index < 0) return;
    const [{ a, b }] = this.setup.cables.splice(index, 1);
    const [from, to] = [portLabel(a), portLabel(b)];
    this.say(deviceOf(a), L(`Pulled out: ${from.en} to ${to.en}.`, `Rút dây: ${from.vi} với ${to.vi}.`), 'warn');
    this.settle();
  }

  /** Pulls out whatever is in this hole. */
  pull(port: PortRef): void {
    const entry = this.cableAt(port);
    if (entry) this.unplug(entry.id);
  }

  setPlug(id: DeviceId, plugged: boolean): void {
    const { unplugged } = this.setup;
    if (plugged === !unplugged.includes(id)) return;
    if (plugged) unplugged.splice(unplugged.indexOf(id), 1);
    else unplugged.push(id);
    this.say(id, plugged ? L('Power plug in.', 'Đã cắm điện.') : L('Power plug out.', 'Đã rút điện.'), plugged ? 'info' : 'warn');
    this.settle();
  }

  setMains(on: boolean): void {
    if (this.setup.mains === on) return;
    this.setup.mains = on;
    this.say('ups', on ? L('The power is back. Charging.', 'Có điện lại rồi. Đang sạc.') : L('Power cut! The rack runs on my battery now.', 'Cúp điện! Giờ cả tủ sống nhờ pin của tôi.'), on ? 'good' : 'bad', 'aloud');
    this.settle();
  }

  setStp(id: SwitchId, on: boolean): void {
    if (this.setup.stp[id] === on) return;
    this.setup.stp[id] = on;
    this.say(id, on ? L('Spanning Tree on.', 'Đã bật Spanning Tree.') : L('Spanning Tree off. Nobody watches for loops now.', 'Đã tắt Spanning Tree. Không còn ai canh vòng lặp nữa.'), on ? 'good' : 'warn');
    this.runStp();
  }

  setPortMode(port: PortRef, mode: PortMode): void {
    const id = deviceOf(port);
    if (!isSwitch(id) || this.setup.ports[id][portName(port)] === mode) return;
    this.setup.ports[id][portName(port)] = mode;
    this.say(id, mode === 'trunk' ? L(`Port ${portName(port)} is a trunk now.`, `Cổng ${portName(port)} giờ là trunk.`) : L(`Port ${portName(port)} is in VLAN ${mode} now.`, `Cổng ${portName(port)} giờ thuộc VLAN ${mode}.`));
    this.bounce(port);
  }

  setAddressing(id: DeviceId, addressing: Addressing): void {
    this.setup.addressing[id] = addressing;
    const host = this.hosts.get(id);
    if (!host || !this.isUp(this.portOf(id))) {
      this.touch();
      return;
    }
    host.stop('address');
    host.start();
  }

  addressing(id: DeviceId): Addressing {
    return this.setup.addressing[id] ?? { mode: 'dhcp' };
  }

  ping(from: DeviceId, to: string): void {
    const result: PingResult = { id: this.nextFlow(), from, to, state: 'sent' };
    this.pings.push(result);
    if (this.pings.length > 20) this.pings.shift();
    this.hosts.get(from)?.ask({ dst: to, app: 'ping' }, (answer, why) => {
      result.state = answer ? 'ok' : 'lost';
      result.why = why;
      this.touch();
    });
    this.touch();
  }

  // --- What can be seen --------------------------------------------------------

  portOf(id: DeviceId): PortRef {
    return `${id}:${DEVICES[id].ports[0].name}`;
  }

  powerOf(id: DeviceId): 'off' | 'booting' | 'on' {
    return DEVICES[id].kind === 'panel' ? 'on' : (this.power.get(id) ?? 'off');
  }

  isUp(port: PortRef): boolean {
    return this.links.get(port)?.up ?? false;
  }

  linkAt(port: PortRef): Link | undefined {
    return this.links.get(port);
  }

  lamp(port: PortRef): Lamp {
    const link = this.links.get(port);
    if (!link) return 'dark';
    if (!link.up) return 'waking';
    const state = this.stp.get(port);
    return state === 'blocked' ? 'blocked' : state === 'listening' ? 'waking' : 'up';
  }

  need(id: DeviceId, need: string): NeedStatus | undefined {
    return this.hosts.get(id)?.needs.find((entry) => entry.need.id === need);
  }

  /** Every need of every host works. A laptop that is not plugged in anywhere does not count. */
  allWell(except: DeviceId[] = []): boolean {
    return HOST_IDS.every((id) => except.includes(id) || (id === 'laptop' && !this.cableAt('laptop:eth0')) || (this.hosts.get(id) as Host).needs.every((entry) => entry.state === 'ok'));
  }

  poeLoad(id: DeviceId): number {
    return [...this.poe].reduce((sum, [fed, port]) => sum + (deviceOf(port) === id ? DEVICES[fed].watts : 0), 0);
  }

  /** What the battery has to carry. */
  load(): number {
    return RACK_IDS.reduce((sum, id) => sum + (this.powerOf(id) === 'off' ? 0 : DEVICES[id].watts + this.poeLoad(id)), 0);
  }

  /** Real minutes left at this load. */
  minutesLeft(): number {
    const load = this.load();
    return load === 0 ? Infinity : (this.battery * BATTERY_WH * 60) / load;
  }

  /** Follows a cable from a port, straight through the patch panel, to the machine at the other end. */
  follow(start: PortRef): { peer: PortRef | null; end: PortRef; wires: Wire[] } {
    const wires: Wire[] = [];
    let port = start;
    for (let step = 0; step < 24; step += 1) {
      const found = this.cableAt(port) ?? AIR.find((entry) => entry.a === port || entry.b === port);
      if (!found) break;
      const forward = found.a === port;
      wires.push({ id: found.id, forward });
      port = forward ? found.b : found.a;
      if (deviceOf(port) !== 'panel') return { peer: port, end: port, wires };
      const behind = throughPanel(port);
      if (!behind) break;
      const name = portName(port);
      wires.push({ id: `wall:${name.replace('j', '')}`, forward: !name.startsWith('j') });
      port = behind;
    }
    return { peer: null, end: port, wires };
  }

  // --- Electricity and links -----------------------------------------------------

  private hasPower(id: DeviceId): boolean {
    if (this.setup.unplugged.includes(id)) return false;
    switch (DEVICES[id].power) {
      case 'own':
        return true;
      case 'mains':
        return this.setup.mains;
      case 'ups':
        return this.setup.mains || this.battery > 0;
      case 'poe':
        return this.poe.has(id);
      case 'none':
        return false;
    }
  }

  /** Something was plugged, pulled or switched: work out who has electricity and which cables are alive. */
  private settle(): void {
    let changed = true;
    while (changed) {
      changed = false;
      for (const id of DEVICE_IDS) {
        if (DEVICES[id].kind === 'panel') continue;
        const state = this.powerOf(id);
        if (this.hasPower(id) === (state !== 'off')) continue;
        changed = true;
        const boot = (this.boots.get(id) ?? 0) + 1;
        this.boots.set(id, boot);
        if (state !== 'off') this.goDark(id);
        else if (DEVICES[id].boot === 0) this.power.set(id, 'on');
        else this.startUp(id, boot);
      }
      if (this.feed()) changed = true;
    }
    this.connect();
    this.touch();
  }

  private startUp(id: DeviceId, boot: number): void {
    this.power.set(id, 'booting');
    this.after(DEVICES[id].boot, () => {
      if (this.boots.get(id) !== boot) return;
      this.power.set(id, 'on');
      this.settle();
    });
  }

  private goDark(id: DeviceId): void {
    this.power.set(id, 'off');
    this.macTables.get(id)?.clear();
    if (id === 'router') this.router.stop();
    this.say(id, L('Goes dark.', 'Tắt ngóm.'), 'bad');
  }

  /** Power over Ethernet: a switch feeds what hangs on its ports, in order, until its budget is spent. */
  private feed(): boolean {
    const before = JSON.stringify([...this.poe]);
    this.poe.clear();
    for (const id of SWITCH_IDS) {
      const budget = POE_BUDGET[id];
      if (budget === undefined || this.powerOf(id) !== 'on') continue;
      let left = budget;
      for (const { name, media } of DEVICES[id].ports) {
        if (media !== 'copper') continue;
        const port: PortRef = `${id}:${name}`;
        const { peer } = this.follow(port);
        if (!peer || DEVICES[deviceOf(peer)].power !== 'poe' || this.poe.has(deviceOf(peer)) || DEVICES[deviceOf(peer)].watts > left) continue;
        left -= DEVICES[deviceOf(peer)].watts;
        this.poe.set(deviceOf(peer), port);
      }
    }
    return JSON.stringify([...this.poe]) !== before;
  }

  private connect(): void {
    const seen = new Set<PortRef>();
    for (const id of DEVICE_IDS) {
      if (DEVICES[id].kind === 'panel') continue;
      for (const { name, console: serial } of DEVICES[id].ports) {
        const port: PortRef = `${id}:${name}`;
        if (seen.has(port)) continue;
        const { peer, wires } = this.follow(port);
        if (peer) seen.add(peer);
        const alive = peer !== null && peer !== port && !serial && !portSpec(peer)?.console && this.powerOf(id) === 'on' && this.powerOf(deviceOf(peer)) === 'on';
        const old = this.links.get(port);
        const same = alive && old !== undefined && (old.a === port ? old.b : old.a) === peer && wires.length === old.wires.length && wires.every((wire) => old.wires.some((entry) => entry.id === wire.id));
        if (same) continue;
        if (old) this.cut(old);
        if (alive) this.join({ a: port, b: peer, wires, up: false });
      }
    }
  }

  private join(link: Link): void {
    this.links.set(link.a, link);
    this.links.set(link.b, link);
    this.after(LINK_UP, () => {
      if (this.links.get(link.a) !== link) return;
      link.up = true;
      this.touch();
      for (const port of [link.a, link.b]) {
        if (isSwitch(deviceOf(port)) && !isSwitch(deviceOf(port === link.a ? link.b : link.a))) this.say(deviceOf(port), L(`Port ${portName(port).toUpperCase()}: the light goes green.`, `Cổng ${portName(port).toUpperCase()}: đèn bật xanh.`), 'good', 'minor');
      }
      this.runStp();
      for (const port of [link.a, link.b]) this.hosts.get(deviceOf(port))?.start();
    });
  }

  private cut(link: Link): void {
    for (const port of [link.a, link.b]) {
      if (this.links.get(port) === link) this.links.delete(port);
      this.stp.delete(port);
    }
    if (!link.up) return;
    link.up = false;
    // Whatever was on the wire is lost.
    for (const flight of this.flights) if (flight.link === link) this.flights.delete(flight);
    for (const port of [link.a, link.b]) {
      const id = deviceOf(port);
      this.forgetPort(port);
      this.hosts.get(id)?.stop(this.powerOf(id) === 'on' ? 'link' : 'power');
    }
    this.runStp();
  }

  /** A port that changes its settings goes down and up once, so that whoever hangs on it starts over. */
  private bounce(port: PortRef): void {
    const link = this.links.get(port);
    if (link) this.cut(link);
    this.settle();
  }

  private forgetPort(port: PortRef): void {
    const table = this.macTables.get(deviceOf(port));
    if (!table) return;
    for (const [key, entry] of table) if (entry.port === port) table.delete(key);
  }

  // --- Spanning Tree ---------------------------------------------------------------

  private runStp(): void {
    const between = [...new Set(this.links.values())].filter((link) => link.up && isSwitch(deviceOf(link.a)) && isSwitch(deviceOf(link.b)));
    const blocked = blockedPorts(between, this.setup.stp);
    let changed = false;
    for (const { a, b } of between) {
      const guarded = this.setup.stp[deviceOf(a) as SwitchId] || this.setup.stp[deviceOf(b) as SwitchId];
      for (const port of [a, b]) {
        const state = this.stp.get(port);
        if (blocked.has(port)) {
          if (state === 'blocked') continue;
          this.stp.set(port, 'blocked');
          this.say(deviceOf(port), L(`Port ${portName(port).toUpperCase()} closes a circle. I keep it blocked, in reserve.`, `Cổng ${portName(port).toUpperCase()} tạo thành một vòng tròn. Tôi chặn nó lại, để dành.`), 'warn', 'aloud');
          changed = true;
        } else if (state === undefined || state === 'blocked') {
          changed = true;
          if (state === 'blocked') this.say(deviceOf(port), L(`Port ${portName(port).toUpperCase()} is needed after all. Opening it.`, `Giờ cần tới cổng ${portName(port).toUpperCase()} rồi. Tôi mở nó ra.`), 'good', 'aloud');
          this.stp.set(port, guarded ? 'listening' : 'forwarding');
          if (!guarded) continue;
          this.after(LISTENING, () => {
            if (this.stp.get(port) !== 'listening') return;
            this.stp.set(port, 'forwarding');
            this.touch();
          });
        }
      }
    }
    // The way to a machine may be a different one now: learn everything again.
    if (changed) for (const id of SWITCH_IDS) this.macTables.get(id)?.clear();
    this.touch();
  }

  // --- Frames ------------------------------------------------------------------------

  send(port: PortRef, frame: Frame): void {
    const link = this.links.get(port);
    if (!link?.up) return;
    if (this.flights.size >= CAPACITY) {
      this.chokedAt = this.now;
      return;
    }
    const outward = link.a === port;
    const wires = outward ? link.wires : [...link.wires].reverse().map(({ id, forward }) => ({ id, forward: !forward }));
    let until = this.now;
    const marks = wires.map(({ id }) => (until += id.startsWith('wall:') ? CROSSING.wall : CROSSING[this.mediaOf(id)]));
    const flight: Flight = { frame, link, to: outward ? link.b : link.a, wires, marks, from: this.now, until };
    this.flights.add(flight);
    this.activity.set(port, this.now);
    this.after(until - this.now, () => {
      if (!this.flights.delete(flight)) return;
      this.activity.set(flight.to, this.now);
      this.receive(flight.to, frame);
    });
  }

  private mediaOf(id: string): Media {
    return (this.setup.cables.find((entry) => entry.id === id) ?? AIR.find((entry) => entry.id === id))?.media ?? 'copper';
  }

  private receive(port: PortRef, frame: Frame): void {
    const id = deviceOf(port);
    switch (DEVICES[id].kind) {
      case 'host':
        this.hosts.get(id)?.receive(frame);
        break;
      case 'router':
        this.router.receive(port, frame);
        break;
      case 'internet':
        this.internet.receive(frame);
        break;
      case 'ont':
        this.send(port === 'ont:pon' ? 'ont:lan' : 'ont:pon', frame);
        break;
      case 'switch':
      case 'ap':
        this.bridge(id, port, frame);
        break;
    }
  }

  modeOf(port: PortRef): PortMode | undefined {
    const id = deviceOf(port);
    return isSwitch(id) ? this.setup.ports[id][portName(port)] : id === 'ap' ? AP_PORTS[portName(port)] : undefined;
  }

  /** What a switch does with a frame: which VLAN is it in, who sent it, where does its receiver live? */
  private bridge(id: DeviceId, port: PortRef, frame: Frame): void {
    const table = this.macTables.get(id);
    const mode = this.modeOf(port);
    if (!table || mode === undefined || (this.stp.get(port) ?? 'forwarding') !== 'forwarding') return;
    // An access port takes frames without a tag, a trunk takes frames with one.
    const vlan = mode === 'trunk' ? frame.vlan : frame.vlan === undefined ? mode : undefined;
    if (vlan === undefined) return;
    table.set(`${vlan}/${frame.src}`, { vlan, mac: frame.src, port });
    const known = frame.dst === '*' ? undefined : table.get(`${vlan}/${frame.dst}`)?.port;
    if (known === port) return;
    const out = known ? [known] : DEVICES[id].ports.map(({ name }): PortRef => `${id}:${name}`).filter((other) => other !== port);
    this.after(SWITCHING, () => {
      for (const target of out) {
        const carries = this.modeOf(target);
        if ((carries !== 'trunk' && carries !== vlan) || (this.stp.get(target) ?? 'forwarding') !== 'forwarding') continue;
        this.send(target, { ...frame, vlan: carries === 'trunk' ? vlan : undefined });
      }
    });
  }

  // --- The battery ----------------------------------------------------------------------

  private drain(): void {
    this.after(BATTERY_TICK, () => {
      const before = Math.ceil(this.battery * 100);
      const hours = ((BATTERY_TICK / 1000) * BATTERY_SPEED) / 3600;
      this.battery = this.setup.mains ? Math.min(1, this.battery + 0.02) : Math.max(0, this.battery - (this.load() * hours) / BATTERY_WH);
      if (Math.ceil(this.battery * 100) !== before) {
        this.touch();
        if (this.battery === 0 && !this.setup.mains) {
          this.say('ups', L('I am empty.', 'Tôi cạn pin rồi.'), 'bad', 'aloud');
          this.settle();
        } else if (before === 0) {
          this.settle();
        }
      }
      this.drain();
    });
  }
}

/**
 * Which ports have to stay closed so that no circle is left. This is the result
 * Spanning Tree arrives at, worked out in one go: the first switch that is
 * there becomes the root, every other switch keeps its cheapest way to it, and
 * of the two ends of any cable left over the one further from the root closes.
 * A switch with Spanning Tree off closes nothing.
 */
export function blockedPorts(links: Pick<Link, 'a' | 'b'>[], stp: Record<SwitchId, boolean>): Set<PortRef> {
  const rank = (id: DeviceId) => SWITCH_IDS.indexOf(id as SwitchId);
  const order = (port: PortRef) => DEVICES[deviceOf(port)].ports.findIndex((entry) => entry.name === portName(port));
  const price = ({ a }: Pick<Link, 'a' | 'b'>) => (portSpec(a)?.media === 'fibre' ? 2 : 4);
  const inner = links.filter(({ a, b }) => deviceOf(a) !== deviceOf(b));

  const cost = new Map<DeviceId, number>();
  const wayUp = new Map<DeviceId, Pick<Link, 'a' | 'b'>>();
  for (const root of SWITCH_IDS) {
    if (cost.has(root)) continue;
    cost.set(root, 0);
    // Three switches: a couple of rounds is enough for the best price to reach everyone.
    for (let round = 0; round < SWITCH_IDS.length; round += 1) {
      for (const link of inner) {
        for (const [near, far] of [[link.a, link.b], [link.b, link.a]]) {
          const [from, to] = [deviceOf(near), deviceOf(far)];
          const base = cost.get(from);
          // A root has a price and no way up, and it stays that way.
          if (base === undefined || (cost.has(to) && !wayUp.has(to))) continue;
          const offer = [base + price(link), rank(from), order(near)];
          const current = wayUp.get(to);
          const currentNear = current ? (deviceOf(current.a) === to ? current.b : current.a) : undefined;
          const held = current && currentNear ? [(cost.get(deviceOf(currentNear)) ?? 0) + price(current), rank(deviceOf(currentNear)), order(currentNear)] : undefined;
          if (held && compare(offer, held) >= 0) continue;
          wayUp.set(to, link);
          cost.set(to, offer[0]);
        }
      }
    }
  }

  const blocked = new Set<PortRef>();
  for (const link of links) {
    const [a, b] = [deviceOf(link.a), deviceOf(link.b)];
    if (a !== b && (wayUp.get(a) === link || wayUp.get(b) === link)) continue;
    const aCloser = compare([cost.get(a) ?? 0, rank(a), order(link.a)], [cost.get(b) ?? 0, rank(b), order(link.b)]) < 0;
    const [near, far] = aCloser ? [link.a, link.b] : [link.b, link.a];
    if (stp[deviceOf(far) as SwitchId]) blocked.add(far);
    else if (stp[deviceOf(near) as SwitchId]) blocked.add(near);
  }
  return blocked;
}

function compare(left: number[], right: number[]): number {
  const index = left.findIndex((value, at) => value !== right[at]);
  return index < 0 ? 0 : left[index] - right[index];
}

/** An office that has been running for a while: everybody has an address and nothing is in the log. */
export function running(setup: Setup, ms = 30_000): World {
  const world = new World(setup);
  world.advance(ms);
  world.log.length = 0;
  world.touch();
  return world;
}
