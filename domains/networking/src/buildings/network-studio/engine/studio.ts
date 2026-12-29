import { L, type LocalizedText } from '@techverse/i18n';
import { Clock } from '../../../live/clock';
import { Host, type HostSpec, type Need } from '../../../live/host';
import type { LiveWorld } from '../../../live/job';
import type { Addressing, App, Entry, Frame, Manner, Tone } from '../../../live/packets';
import type { PingResult } from '../../../live/parts';
import { closedPorts } from '../../../live/spanning-tree';
import type { Why } from '../../../live/station';
import { parseIp } from '../../../sim/addr';
import { CLOUD_PBX, CLOUD_RECORDER, NAMES, NATIVE_VLAN, REACH, WEBSITE, type Media, type Model } from '../model/catalog';
import { deviceOf, EMPTY, macOf, modelOf, modeSetting, portName, textOf, type Cable, type Device, type Plan, type PortRef, type Ssid } from '../model/plan';
import { Box, RENEWAL, STORM_MEMORY, type Site, type Socket } from './box';
import { Isp, type IspSite } from './isp';

/**
 * A design, running. Time only moves in `advance`, and nothing is random, so the
 * same actions at the same moments always give the same result.
 *
 * Every frame crosses every cable on its way, one after the other. Real frames
 * need microseconds for that; here they need a fraction of a second, so that
 * one can watch. The order of things is real, the speed is not.
 */

const CROSSING: Record<Media, number> = { copper: 220, fibre: 170, air: 300 };
const LINK_UP = 700;
/** Joining a Wi-Fi takes a little longer: the password has to be checked. */
const AIR_UP = 1800;
/** A whole floor that is switched on at once comes to life in a few seconds, not in one flash. */
const LINK_GAP = { most: 60, least: 10 };
const LINK_SPREAD = 3000;
/** How long a switch listens before it lets traffic through a port that leads to another switch. */
const LISTENING = 900;
/** So that not even the worst storm can freeze the page. */
export const CAPACITY = 4000;
/** From here on, copies that nobody would read are left out of the picture. */
const CROWD = 600;
/** How long people wait for a network that never comes before they complain. */
const PATIENCE = 12_000;
const LOG_LENGTH = 160;
const PINGS = 20;
/** So many machines can work at full speed and still be watched. With more of them, each one works more slowly. */
const BUSY = 25;

/** A cable, or the air between a machine and its access point, while both ends have power. */
export interface Link {
  /** The id of the cable; `air~d7` for the radio of d7. */
  id: string;
  a: PortRef;
  b: PortRef;
  media: Media;
  up: boolean;
}

export interface Flight {
  frame: Frame;
  link: Link;
  /** From `a` to `b`. */
  forward: boolean;
  from: number;
  until: number;
}

export type Lamp = 'dark' | 'waking' | 'blocked' | 'up';
/** `idle`: nothing to need, or no way to tell yet because nothing is plugged in. */
export type Mood = 'good' | 'bad' | 'waiting' | 'idle';

type Mode = 'routed' | 'trunk' | number | undefined;

/** A link with what the engine has to know about its two ends. */
interface Wire extends Link {
  modes: [Mode, Mode];
}

interface Shot extends Flight {
  link: Wire;
  /** The box that has sent it, because a box in a storm may only have so many. */
  box: Box | null;
}

/** A device that is there, and its electricity. */
interface Unit {
  device: Device;
  model: Model;
  power: 'off' | 'booting' | 'on';
  /** Goes up whenever the power changes, so that an interrupted start is forgotten. */
  turn: number;
}

/** What people do on the internet. */
const ONLINE = {
  voice: { app: 'voice', ip: CLOUD_PBX, label: L('Calls', 'Cuộc gọi') },
  video: { app: 'video', ip: CLOUD_RECORDER, label: L('Recording', 'Ghi hình') },
  web: { app: 'web', name: WEBSITE.name, label: L('Internet', 'Internet') },
} satisfies Partial<Record<App, Omit<Need, 'id'>>>;
const NOBODY = L('A machine that is gone', 'Một máy không còn nữa');

const otherEnd = ({ a, b }: Pick<Link, 'a' | 'b'>, port: string): PortRef => (a === port ? b : a);
const sameAddressing = (a: Addressing, b: Addressing): boolean => a === b || JSON.stringify(a) === JSON.stringify(b);

export class Studio implements LiveWorld, Site, IspSite {
  /** The design that is running. Only `apply` replaces it. */
  plan: Plan = EMPTY;
  /** Goes up whenever there is something new to draw, apart from frames on the move. */
  version = 0;
  readonly flights = new Set<Flight>();
  readonly links = new Map<string, Link>();
  readonly log: Entry[] = [];
  readonly pings: PingResult[] = [];
  readonly hosts = new Map<string, Host>();
  readonly boxes = new Map<string, Box>();
  /** When a frame last passed a port. */
  readonly activity = new Map<PortRef, number>();
  /** Which switch port feeds a device through its cable. */
  readonly poe = new Map<string, PortRef>();
  /** Devices that hang on a switch with PoE whose budget is spent, and that switch. */
  readonly starved = new Map<string, string>();
  era = 0;

  private readonly clock = new Clock();
  private readonly isps = new Map<string, Isp>();
  private units = new Map<string, Unit>();
  private cables = new Map<string, Cable>();
  private readonly wires = new Map<string, Wire>();
  /** Which access point each radio has picked. */
  private readonly wifi = new Map<string, { ap: string; ssid: string; vlan: number }>();
  private readonly ranks = new Map<string, number>();
  private counter = 0;
  private loopedAt = -Infinity;
  private stormy = false;
  private settling = false;

  constructor(plan: Plan) {
    this.apply(plan);
  }

  // --- Time ----------------------------------------------------------------------

  get now(): number {
    return this.clock.now;
  }

  after(ms: number, run: () => void): void {
    this.clock.after(ms, run);
  }

  advance(ms: number): void {
    this.clock.advance(ms);
  }

  touch(): void {
    this.version += 1;
  }

  reroute(): void {
    this.era += 1;
  }

  nextFlow(): number {
    return (this.counter += 1);
  }

  say(device: string, text: LocalizedText, tone: Tone = 'info', how?: Manner): void {
    // Whatever has just been taken away has nothing left to say.
    if (!this.units.has(device)) return;
    this.log.push({ id: (this.counter += 1), at: this.now, device, text, tone, how });
    if (this.log.length > LOG_LENGTH) this.log.shift();
    this.touch();
  }

  // --- A new design ------------------------------------------------------------------

  /** Goes on with another design: what has not changed keeps running, the rest starts over. */
  apply(plan: Plan): void {
    const before = this.plan;
    if (plan === before) return;
    this.plan = plan;
    let settle = false;
    let roam = false;
    let tree = false;
    if (plan.cables !== before.cables) {
      this.cables = new Map(plan.cables.flatMap((cable): [string, Cable][] => [[cable.a, cable], [cable.b, cable]]));
      settle = true;
    }
    const old = this.units;
    if (plan.devices !== before.devices) {
      // In the order of the design: it decides who feeds and who becomes the root.
      this.units = new Map();
      const added: Unit[] = [];
      const changed: [Unit, Device][] = [];
      for (const device of plan.devices) {
        const unit = old.get(device.id);
        // An id that comes back as another model is another thing.
        if (!unit || unit.device.model !== device.model) {
          const fresh: Unit = { device, model: modelOf(device), power: 'off', turn: 0 };
          this.units.set(device.id, fresh);
          added.push(fresh);
          continue;
        }
        this.units.set(device.id, unit);
        old.delete(device.id);
        if (unit.device === device) continue;
        changed.push([unit, unit.device]);
        unit.device = device;
      }
      if (old.size > 0) this.remove(old);
      for (const unit of added) this.create(unit);
      for (const [unit, was] of changed) {
        const { device, model } = unit;
        if (device.on !== was.on || device.box?.ports !== was.box?.ports || device.box?.ssids !== was.box?.ssids || device.host?.ssid !== was.host?.ssid) settle = true;
        if (device.box?.stp !== was.box?.stp) {
          tree = true;
          this.say(device.id, device.box?.stp ? L('Spanning Tree on.', 'Đã bật Spanning Tree.') : L('Spanning Tree off. Nobody watches for loops now.', 'Đã tắt Spanning Tree. Không còn ai canh vòng lặp nữa.'), device.box?.stp ? 'good' : 'warn');
        }
        if (model.radio && (device.x !== was.x || device.y !== was.y)) roam = true;
        if (device.box && device.box !== was.box) this.boxes.get(device.id)?.configure(device.box);
        if (device.host && was.host && device.host !== was.host) this.changeHost(device, was);
      }
      settle ||= added.length > 0 || old.size > 0;
    }
    if (plan.cables !== before.cables) this.greetCables(before.cables);
    if (settle) this.settle();
    else if (roam) this.connect();
    if (tree) this.runStp();
    this.touch();
  }

  private create({ device, model }: Unit): void {
    const { id } = device;
    if (model.kind === 'internet') {
      const taken = new Set([...this.isps.values()].map((isp) => isp.index));
      let index = 0;
      while (taken.has(index)) index += 1;
      this.isps.set(id, new Isp(this, id, index));
    } else if (device.box) {
      this.boxes.set(id, new Box(this, id, device.box));
    } else if (device.host) {
      const mac = macOf(id);
      const spec: HostSpec = { id, mac, serves: model.serves, needs: device.host.uses.map((use) => this.needOf(model, use)) };
      const host = new Host(this, spec, {
        addressing: () => this.units.get(id)?.device.host?.addressing ?? { mode: 'dhcp' },
        port: () => this.socketOf(id),
        lookup: () => undefined,
        pace: () => Math.max(1, this.hosts.size / BUSY),
        // Not all at the same moment.
        renewal: RENEWAL + ((parseInt(mac.slice(-2), 16) * 37) % 60) * 50,
      });
      this.hosts.set(id, host);
      this.loseHeart(id);
    }
  }

  /** Whoever is plugged in and hears nothing for a while says so. */
  private loseHeart(id: string): void {
    const host = this.hosts.get(id);
    if (!host) return;
    this.after(PATIENCE, () => {
      if (this.hosts.get(id) !== host || !this.cables.has(`${id}:eth0`) || this.linkAt(this.socketOf(id)) || host.needs.every((status) => status.state === 'bad')) return;
      host.stop(this.powerOf(id) === 'on' ? 'link' : 'power');
    });
  }

  private changeHost(device: Device, was: Device): void {
    const host = this.hosts.get(device.id);
    const [next, old] = [device.host, was.host];
    if (!host || !next || !old) return;
    if (next.uses !== old.uses && next.uses.join() !== old.uses.join()) {
      host.setNeeds(next.uses.map((use) => host.needs.find((status) => status.need.id === use)?.need ?? this.needOf(modelOf(device), use)));
      this.loseHeart(device.id);
    }
    if (!sameAddressing(next.addressing, old.addressing) && this.isUp(this.socketOf(device.id))) {
      host.stop('address');
      host.start();
    }
  }

  private needOf(model: Model, use: string): Need {
    if (use === 'internet') return { id: use, ...ONLINE[model.does === 'voice' || model.does === 'video' ? model.does : 'web'] };
    const target = this.plan.devices.find((device) => device.id === use);
    const serves = target ? (modelOf(target).serves ?? []) : [];
    // Two machines that serve nothing can at least see whether they reach each other.
    const app = model.does && serves.includes(model.does) ? model.does : (serves[0] ?? 'ping');
    const nameOf = () => this.nameOf(use);
    return {
      id: use,
      app,
      find: () => this.addressOf(use),
      // Machines are renamed while others are using them.
      get label() {
        return nameOf();
      },
    };
  }

  /** Takes devices out of the running network, with everything that remembers them. */
  private remove(gone: Map<string, Unit>): void {
    for (const unit of gone.values()) {
      unit.power = 'off';
      unit.turn += 1;
    }
    this.cut([...this.wires.values()].filter(({ a, b }) => gone.has(deviceOf(a)) || gone.has(deviceOf(b))));
    for (const id of gone.keys()) {
      this.boxes.get(id)?.stop();
      this.hosts.get(id)?.stop('power');
      for (const map of [this.boxes, this.hosts, this.isps, this.poe, this.starved, this.wifi]) map.delete(id);
      const mac = macOf(id);
      for (const box of this.boxes.values()) for (const leg of box.legs.values()) leg.forgetClient(mac);
      for (const isp of this.isps.values()) isp.forgetClient(mac);
    }
    for (const port of this.activity.keys()) if (gone.has(deviceOf(port))) this.activity.delete(port);
    this.log.splice(0, this.log.length, ...this.log.filter((entry) => !gone.has(entry.device)));
    this.pings.splice(0, this.pings.length, ...this.pings.filter((ping) => !gone.has(ping.from)));
    this.reroute();
  }

  private greetCables(before: readonly Cable[]): void {
    const [known, now] = [new Set(before), new Set(this.plan.cables)];
    const [added, removed] = [this.plan.cables.filter((cable) => !known.has(cable)), before.filter((cable) => !now.has(cable))];
    for (const { a, b } of added) for (const port of [a, b]) this.loseHeart(deviceOf(port));
    // A builder lays fifty cables at once, and nobody wants to read about each of them.
    if (added.length + removed.length > 3) return;
    for (const [cables, en, vi, tone] of [[removed, 'Cable out', 'Rút dây', 'warn'], [added, 'Cable in', 'Cắm dây', 'info']] as const) {
      for (const { a, b } of cables) {
        if (!this.units.has(deviceOf(a)) || !this.units.has(deviceOf(b))) continue;
        const [from, to] = [this.portLabel(a), this.portLabel(b)];
        this.say(deviceOf(b), L(`${en}: ${from.en} to ${to.en}.`, `${vi}: ${from.vi} với ${to.vi}.`), tone);
      }
    }
  }

  // --- What a person can do ---------------------------------------------------------------

  /** `to` is an address, or a name on the internet. */
  ping(from: string, to: string): void {
    const result: PingResult = { id: this.nextFlow(), from, to, state: 'sent' };
    this.pings.push(result);
    if (this.pings.length > PINGS) this.pings.shift();
    const done = (ok: boolean, why?: Why) => {
      result.state = ok ? 'ok' : 'lost';
      result.why = why;
      this.touch();
    };
    const host = this.hosts.get(from);
    const box = this.boxes.get(from);
    const go = (dst: string) => (host ?? box)?.ask({ dst, app: 'ping' }, (answer, why) => done(answer !== null, why));
    if (parseIp(to) !== null || !host) go(NAMES[to] ?? to);
    else if (host.address.state !== 'bound') done(false, 'address');
    else host.ask({ dst: host.address.dns, app: 'dns', name: to }, (answer) => (answer?.answer ? go(answer.answer) : done(false, 'dns')));
    this.touch();
  }

  // --- What can be seen ----------------------------------------------------------------------

  get storming(): boolean {
    return this.now - this.loopedAt < STORM_MEMORY;
  }

  get crowded(): boolean {
    return this.flights.size > CROWD;
  }

  nameOf(id: string): LocalizedText {
    const unit = this.units.get(id);
    return unit ? textOf(unit.device.name) : NOBODY;
  }

  private portLabel(port: PortRef): LocalizedText {
    const { en, vi } = this.nameOf(deviceOf(port));
    if ((this.units.get(deviceOf(port))?.model.ports.length ?? 0) < 2) return L(en, vi);
    return L(`${en}, port ${portName(port).toUpperCase()}`, `${vi}, cổng ${portName(port).toUpperCase()}`);
  }

  boxOf(id: string): Box | undefined {
    return this.boxes.get(id);
  }

  ispOf(ip: string): Isp | undefined {
    for (const isp of this.isps.values()) if (isp.owns(ip) && this.powerOf(isp.id) === 'on') return isp;
    return undefined;
  }

  /** The network socket a machine uses: the cable if there is one, the radio otherwise. */
  private socketOf(id: string): PortRef {
    return this.cables.has(`${id}:eth0`) || !this.units.get(id)?.model.radio ? `${id}:eth0` : `${id}:wlan0`;
  }

  isUp(port: string): boolean {
    return this.linkAt(port)?.up ?? false;
  }

  linkAt(port: string): Link | undefined {
    const cable = this.cables.get(port);
    if (cable) return this.links.get(cable.id);
    const name = portName(port);
    const link = this.links.get(name === 'wlan0' ? `air~${deviceOf(port)}` : name.startsWith('air/') ? `air~${name.slice(4)}` : '');
    return link?.a === port || link?.b === port ? link : undefined;
  }

  lamp(port: string): Lamp {
    const link = this.linkAt(port);
    if (!link) return 'dark';
    if (!link.up) return 'waking';
    const state = this.boxes.get(deviceOf(port))?.sockets.get(port as PortRef)?.state;
    return state === 'blocked' ? 'blocked' : state === 'listening' ? 'waking' : 'up';
  }

  /** What a port really does right now, with `auto` decided. */
  modeOf(port: string): 'routed' | 'trunk' | number | undefined {
    const unit = this.units.get(deviceOf(port));
    if (!unit?.device.box) return undefined;
    const name = portName(port);
    if (name.startsWith('air/')) return this.wifi.get(name.slice(4))?.vlan;
    const setting = modeSetting(unit.device, name);
    if (setting !== 'auto') return setting;
    const cable = this.cables.get(port);
    const peer = cable && otherEnd(cable, port);
    const far = peer && this.units.get(deviceOf(peer))?.device;
    if (!far || !far.box) return NATIVE_VLAN;
    const theirs = modeSetting(far, portName(peer));
    return theirs === 'auto' || theirs === 'trunk' ? 'trunk' : NATIVE_VLAN;
  }

  powerOf(id: string): 'off' | 'booting' | 'on' {
    return this.units.get(id)?.power ?? 'off';
  }

  poeLoad(id: string): number {
    let sum = 0;
    for (const [fed, port] of this.poe) if (deviceOf(port) === id) sum += this.units.get(fed)?.model.draws ?? 0;
    return sum;
  }

  moodOf(id: string): Mood {
    const [host, unit] = [this.hosts.get(id), this.units.get(id)];
    if (!host || !unit?.device.on) return 'idle';
    if (host.needs.length === 0) return host.address.state === 'conflict' || host.address.state === 'self' ? 'bad' : 'idle';
    if (host.needs.every((status) => status.state === 'ok')) return 'good';
    if (host.needs.some((status) => status.state === 'bad')) return 'bad';
    return this.cables.has(`${id}:eth0`) || this.links.has(`air~${id}`) ? 'waiting' : 'idle';
  }

  /** The address in use: of a host, or the public one of a router. */
  addressOf(id: string): string | null {
    const host = this.hosts.get(id);
    if (host) return host.ip;
    const box = this.boxes.get(id);
    if (!box) return this.isps.get(id)?.ip ?? null;
    const legs = [...box.legs.values()].filter((leg) => leg.ip !== null);
    return (legs.find((leg) => leg.outside) ?? legs[0])?.ip ?? null;
  }

  /** The access point and network a machine without a cable has joined. */
  wifiOf(id: string): { ap: string; ssid: string } | null {
    const joined = this.links.has(`air~${id}`) ? this.wifi.get(id) : undefined;
    return joined ? { ap: joined.ap, ssid: joined.ssid } : null;
  }

  /** Machines that need something, how many of them have it, and who does not. */
  tally(): { people: number; well: number; bad: string[] } {
    let people = 0;
    const bad: string[] = [];
    for (const [id, host] of this.hosts) {
      if (host.needs.length === 0 || !this.units.get(id)?.device.on) continue;
      people += 1;
      if (host.needs.some((status) => status.state !== 'ok')) bad.push(id);
    }
    return { people, well: people - bad.length, bad };
  }

  /** Somebody is there, and everybody has what they need. */
  allWell(): boolean {
    const { people, well } = this.tally();
    return people > 0 && well === people;
  }

  // --- Electricity ------------------------------------------------------------------------------

  /** Something was plugged, pulled or switched: work out who has electricity and which cables are alive. */
  private settle(): void {
    for (let changed = true; changed; ) {
      changed = this.feed();
      for (const unit of this.units.values()) {
        const powered = unit.device.on && (unit.model.draws === undefined || this.poe.has(unit.device.id));
        if (powered === (unit.power !== 'off')) continue;
        changed = true;
        if (powered) this.wake(unit);
        else this.goDark(unit);
      }
    }
    this.connect();
    this.touch();
  }

  /** Many machines finish starting at the same moment. It is enough to look around once. */
  private settleSoon(): void {
    if (this.settling) return;
    this.settling = true;
    this.after(0, () => {
      this.settling = false;
      this.settle();
    });
  }

  private wake(unit: Unit): void {
    const turn = (unit.turn += 1);
    const ready = () => {
      unit.power = 'on';
      this.boxes.get(unit.device.id)?.start();
    };
    if (unit.model.boot === 0) {
      ready();
      return;
    }
    unit.power = 'booting';
    this.after(unit.model.boot, () => {
      if (unit.turn !== turn) return;
      ready();
      this.settleSoon();
    });
  }

  private goDark(unit: Unit): void {
    const { id } = unit.device;
    unit.power = 'off';
    unit.turn += 1;
    this.cut([...this.wires.values()].filter(({ a, b }) => deviceOf(a) === id || deviceOf(b) === id));
    this.boxes.get(id)?.stop();
    this.say(id, L('Goes dark.', 'Tắt ngóm.'), 'bad');
  }

  /** Power over Ethernet: a switch feeds what hangs on its ports, in order, until its budget is spent. */
  private feed(): boolean {
    const fed = new Map<string, PortRef>();
    const hungry = new Map<string, string>();
    for (const { device, model, power } of this.units.values()) {
      if (model.poe === undefined || power !== 'on') continue;
      let left = model.poe;
      for (const { name, media } of model.ports) {
        const port: PortRef = `${device.id}:${name}`;
        const cable = media === 'copper' ? this.cables.get(port) : undefined;
        const far = cable && this.units.get(deviceOf(otherEnd(cable, port)));
        if (!far?.model.draws || !far.device.on || fed.has(far.device.id)) continue;
        if (far.model.draws > left) {
          hungry.set(far.device.id, device.id);
          continue;
        }
        left -= far.model.draws;
        fed.set(far.device.id, port);
      }
    }
    for (const id of fed.keys()) hungry.delete(id);
    const news = [...hungry].filter(([id]) => !this.starved.has(id)).map(([, box]) => box);
    this.starved.clear();
    for (const [id, box] of hungry) this.starved.set(id, box);
    for (const box of new Set(news)) {
      const watts = this.units.get(box)?.model.poe;
      this.say(box, L(`All my ${watts} W are given away. Not everybody on my ports gets power.`, `Tôi đã cấp hết ${watts} W rồi. Không phải ai cắm vào tôi cũng có điện.`), 'bad', 'aloud');
    }
    if (fed.size === this.poe.size && [...fed].every(([id, port]) => this.poe.get(id) === port)) return false;
    this.poe.clear();
    for (const [id, port] of fed) this.poe.set(id, port);
    return true;
  }

  // --- Links --------------------------------------------------------------------------------------

  private hasPower = (port: string): boolean => this.powerOf(deviceOf(port)) === 'on';

  /** Every machine without a cable looks for the nearest Wi-Fi it may use. */
  private roam(): void {
    const stations = [...this.units.values()].filter(({ device, model, power }) => model.radio && power === 'on' && device.box !== undefined && device.box.ssids.length > 0);
    for (const { device, model } of this.units.values()) {
      if (!device.host || !model.radio) continue;
      let best: { ap: string; ssid: string; vlan: number } | null = null;
      let nearest = REACH;
      if (!this.cables.has(`${device.id}:eth0`)) {
        for (const { device: ap } of stations) {
          const distance = Math.hypot(ap.x - device.x, ap.y - device.y);
          if (distance > nearest || (best && distance === nearest)) continue;
          const offered: Ssid | undefined = device.host.ssid === '' ? ap.box?.ssids[0] : ap.box?.ssids.find((ssid) => ssid.name === device.host?.ssid);
          if (!offered) continue;
          best = { ap: ap.id, ssid: offered.name, vlan: offered.vlan };
          nearest = distance;
        }
      }
      if (best) this.wifi.set(device.id, best);
      else this.wifi.delete(device.id);
    }
  }

  /** Compares the links that should be there with those that are, and changes only what differs. */
  private connect(): void {
    this.roam();
    const wanted = new Map<string, Wire>();
    const want = (id: string, a: PortRef, b: PortRef, media: Media) => {
      if (this.hasPower(a) && this.hasPower(b)) wanted.set(id, { id, a, b, media, up: false, modes: [this.modeOf(a), this.modeOf(b)] });
    };
    for (const { id, a, b, media } of this.plan.cables) want(id, a, b, media);
    for (const [id, { ap }] of this.wifi) want(`air~${id}`, `${id}:wlan0`, `${ap}:air/${id}`, 'air');
    this.cut(
      [...this.wires.values()].filter((wire) => {
        const next = wanted.get(wire.id);
        return !next || next.a !== wire.a || next.b !== wire.b || next.modes[0] !== wire.modes[0] || next.modes[1] !== wire.modes[1];
      }),
    );
    // The cables between the boxes first: there is no point in calling for an address before the way there exists.
    const isDesk = ({ a, b }: Wire) => (this.hosts.has(deviceOf(a)) || this.hosts.has(deviceOf(b)) ? 1 : 0);
    const fresh = [...wanted.values()].filter(({ id }) => !this.wires.has(id)).sort((a, b) => isDesk(a) - isDesk(b));
    const gap = Math.max(LINK_GAP.least, Math.min(LINK_GAP.most, LINK_SPREAD / fresh.length));
    fresh.forEach((wire, index) => this.join(wire, (wire.media === 'air' ? AIR_UP : LINK_UP) + (fresh.length > 4 ? Math.round(index * gap) : 0)));
  }

  private join(wire: Wire, delay: number): void {
    this.wires.set(wire.id, wire);
    this.links.set(wire.id, wire);
    this.after(delay, () => {
      if (this.wires.get(wire.id) !== wire) return;
      wire.up = true;
      const between = this.isBetween(wire);
      const ends: [PortRef, PortRef, Mode][] = [[wire.a, wire.b, wire.modes[0]], [wire.b, wire.a, wire.modes[1]]];
      for (const [port, far, mode] of ends) {
        const box = this.boxes.get(deviceOf(port));
        if (!box || mode === undefined) continue;
        box.plug({ port, mode, host: this.hosts.get(deviceOf(far)) ?? null, peer: between ? (this.boxes.get(deviceOf(far)) ?? null) : null, state: between ? 'blocked' : 'forwarding' });
        if (!this.boxes.has(deviceOf(far))) this.say(deviceOf(port), portName(port).startsWith('air/') ? L(`${this.nameOf(deviceOf(far)).en} has joined my Wi-Fi.`, `${this.nameOf(deviceOf(far)).vi} đã vào Wi-Fi của tôi.`) : L(`Port ${portName(port).toUpperCase()}: the light goes green.`, `Cổng ${portName(port).toUpperCase()}: đèn bật xanh.`), 'good', 'minor');
      }
      if (between) this.runStp([wire.a, wire.b]);
      for (const [port] of ends) this.hosts.get(deviceOf(port))?.start();
      this.touch();
    });
  }

  private cut(wires: Wire[]): void {
    if (wires.length === 0) return;
    let tree = false;
    let lost = false;
    for (const wire of wires) {
      this.wires.delete(wire.id);
      this.links.delete(wire.id);
      if (!wire.up) continue;
      wire.up = false;
      lost = true;
      tree ||= this.isBetween(wire);
      for (const port of [wire.a, wire.b]) {
        const id = deviceOf(port);
        this.boxes.get(id)?.unplug(port);
        this.isps.get(id)?.unplug(port);
        this.hosts.get(id)?.stop(this.powerOf(id) === 'on' ? 'link' : 'power');
      }
    }
    // Whatever was on the way is lost.
    if (lost) {
      for (const flight of this.flights as Set<Shot>) {
        if (flight.link.up) continue;
        this.flights.delete(flight);
        if (flight.box) flight.box.underWay -= 1;
      }
    }
    if (tree) this.runStp();
    this.touch();
  }

  // --- Spanning Tree ---------------------------------------------------------------------------------

  /** Both ends switch, so the cable can be part of a circle. */
  private isBetween({ a, b, modes }: Wire): boolean {
    return modes[0] !== undefined && modes[1] !== undefined && modes[0] !== 'routed' && modes[1] !== 'routed' && this.boxes.has(deviceOf(a)) && this.boxes.has(deviceOf(b));
  }

  /** The place of a port on its box, which decides between two that are equally good. */
  private rankOf(port: string): number {
    let rank = this.ranks.get(port);
    if (rank === undefined) {
      rank = this.units.get(deviceOf(port))?.model.ports.findIndex((entry) => entry.name === portName(port)) ?? 0;
      this.ranks.set(port, rank);
    }
    return rank;
  }

  private runStp(fresh: readonly PortRef[] = []): void {
    const between = [...this.wires.values()].filter((wire) => wire.up && this.isBetween(wire));
    const guarded = (id: string) => this.units.get(id)?.device.box?.stp ?? false;
    const switches = [...this.units.values()].filter(({ device, power }) => device.box && power === 'on').map(({ device }) => device.id);
    const closed = closedPorts<PortRef>(between, { switches, guarded, price: (link) => ((link as Wire).media === 'fibre' ? 2 : 4), order: (port) => this.rankOf(port) });
    let moved = false;
    for (const { a, b } of between) {
      const listens = guarded(deviceOf(a)) || guarded(deviceOf(b));
      for (const port of [a, b]) {
        const socket = this.boxes.get(deviceOf(port))?.sockets.get(port);
        if (!socket) continue;
        const isNew = fresh.includes(port);
        const label = portName(port).toUpperCase();
        if (closed.has(port)) {
          if (socket.state === 'blocked' && !isNew) continue;
          socket.state = 'blocked';
          moved = true;
          this.say(deviceOf(port), L(`Port ${label} closes a circle. I keep it blocked, in reserve.`, `Cổng ${label} tạo thành một vòng tròn. Tôi chặn nó lại, để dành.`), 'warn', 'aloud');
        } else if (socket.state === 'blocked') {
          if (!isNew) {
            moved = true;
            this.say(deviceOf(port), L(`Port ${label} is needed after all. Opening it.`, `Giờ cần tới cổng ${label} rồi. Tôi mở nó ra.`), 'good', 'aloud');
          }
          this.open(socket, listens);
        }
      }
    }
    // The way to a machine may be a different one now: learn everything again.
    if (moved) for (const box of this.boxes.values()) box.macTable.clear();
    this.touch();
  }

  private open(socket: Socket, listens: boolean): void {
    socket.state = listens ? 'listening' : 'forwarding';
    if (!listens) return;
    this.after(LISTENING, () => {
      if (socket.state !== 'listening') return;
      socket.state = 'forwarding';
      this.touch();
    });
  }

  /** A box has seen the same frame twice. */
  looped(box: Box): void {
    this.loopedAt = this.now;
    if (this.stormy) return;
    this.stormy = true;
    this.say(box.id, L('I am drowning. The same frames keep coming back, faster than I can forward them.', 'Tôi ngộp mất. Vẫn những khung tin đó cứ quay lại, nhanh hơn tôi kịp chuyển đi.'), 'bad', 'aloud');
    this.touch();
    const watch = () => {
      const left = this.loopedAt + STORM_MEMORY - this.now;
      if (left > 0) {
        this.after(left, watch);
        return;
      }
      this.stormy = false;
      this.say(box.id, L('The storm is over.', 'Cơn bão đã tan.'), 'good', 'aloud');
      this.touch();
    };
    this.after(STORM_MEMORY, watch);
  }

  // --- Frames -------------------------------------------------------------------------------------------

  send(port: string, frame: Frame): void {
    this.fly(port as PortRef, frame, null);
  }

  launch(box: Box, port: PortRef, frame: Frame): void {
    this.fly(port, frame, box);
  }

  private fly(port: PortRef, frame: Frame, box: Box | null): void {
    const link = this.linkAt(port) as Wire | undefined;
    if (!link?.up || this.flights.size >= CAPACITY) return;
    const forward = link.a === port;
    const crossing = CROSSING[link.media];
    const flight: Shot = { frame, link, forward, from: this.now, until: this.now + crossing, box };
    this.flights.add(flight);
    this.activity.set(port, this.now);
    if (box) box.underWay += 1;
    this.after(crossing, () => {
      if (!this.flights.delete(flight)) return;
      if (box) box.underWay -= 1;
      this.land(forward ? link.b : link.a, frame);
    });
  }

  private land(port: PortRef, frame: Frame): void {
    this.activity.set(port, this.now);
    const id = deviceOf(port);
    const host = this.hosts.get(id);
    if (host) host.receive(frame);
    else (this.boxes.get(id) ?? this.isps.get(id))?.receive(port, frame);
  }
}

/** A design that has been running for a while: everybody has an address and nothing is in the log. */
export function running(plan: Plan, ms = 45_000): Studio {
  const studio = new Studio(plan);
  studio.advance(ms);
  studio.log.length = 0;
  studio.touch();
  return studio;
}
