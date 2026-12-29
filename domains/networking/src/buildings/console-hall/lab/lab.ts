import type { LocalizedText } from '@techverse/i18n';
import { parseIp, type Ip } from '../../../sim/addr';
import type { About, Console, Machine, Model, World } from '../cli/console';
import type { Host, Link, Net, OsId, Service } from '../net/model';
import { State } from '../net/solve';
import type { Probe } from '../net/trace';
import { HostConsole } from '../os/host';
import { build, macOf, MODELS, type ModelId } from './hardware';
import { notices } from './notices';

/** Devices on a table, cables between them, and a console on each. */

export interface DeviceSpec {
  id: string;
  model: ModelId;
  /** Where it stands in the drawing. */
  at: readonly [number, number];
  /** Configuration it already has, typed in configuration mode and saved. */
  boot?: readonly string[];
  /** Typed after that and not saved. On Junos it stays a candidate. */
  later?: readonly string[];
  /** Belongs to somebody else: it can be looked at in the drawing, but not opened. */
  locked?: LocalizedText;
  mac?: string;
}

export interface HostSpec {
  id: string;
  name: string;
  at: readonly [number, number];
  /** `dhcp`, or `10.0.10.11/24 via 10.0.10.1`. */
  address: string;
  services?: readonly Service[];
  kind?: 'pc' | 'server' | 'cloud';
}

/** Somebody who wants to reach something. */
export interface Check {
  id: string;
  label: LocalizedText;
  from: string;
  /** An address, or the id of a computer. */
  to: string;
  proto?: 'icmp' | 'tcp' | 'udp';
  port?: number;
  /** This must not work. */
  blocked?: boolean;
  /** Worked before the learner came. Breaking it on the way costs points. */
  watch?: boolean;
}

export interface Blueprint {
  devices: readonly DeviceSpec[];
  hosts: readonly HostSpec[];
  /** `sw1:GigabitEthernet1/0/1`, the same for the other end. A computer needs no port. */
  links: readonly (readonly [string, string])[];
  checks: readonly Check[];
  size?: readonly [number, number];
}

/** What happened, in order. Played back after a reload. */
export type Event = { device: string; line: string } | { cable: string } | { power: string };

export interface Entry {
  prompt?: string;
  line?: string;
  out: readonly string[];
}

export interface What {
  off?: readonly string[];
  cut?: readonly string[];
  /** Every device comes back with what it has saved. */
  reboot?: boolean;
}

/** How a line of configuration is refused, in five languages. */
const REFUSED: Record<OsId, RegExp> = {
  ios: /^% |^%(Invalid|Error)|rejected|^\s*\^$/m,
  vrp: /^Error|^\s*\^$/m,
  junos: /syntax error|unknown command|^error:|missing argument|is ambiguous|statement not found/m,
  routeros: /^(bad command|expected end|invalid value|input does not|failure|no such item|missing value|syntax error)/m,
  fortios: /Command fail/,
};

export const refused = (os: OsId, out: readonly string[]): boolean => REFUSED[os].test(out.join('\n'));

const ENTER: Record<OsId, readonly string[]> = { ios: ['configure terminal'], vrp: ['system-view'], junos: [], routeros: [], fortios: [] };
const LEAVE: Record<OsId, readonly string[]> = { ios: ['end'], vrp: ['return'], junos: ['commit and-quit'], routeros: [], fortios: [] };
const KEEP: Record<OsId, readonly string[]> = { ios: ['write memory'], vrp: ['save', 'y'], junos: [], routeros: [], fortios: [] };

const HISTORY = 300;

export class Lab implements World {
  readonly machines = new Map<string, Machine>();
  readonly hosts = new Map<string, { needs: { need: { id: string }; state: 'ok' | 'bad' }[] }>();
  readonly people: readonly Host[];
  readonly links: readonly Link[];
  readonly events: Event[] = [];
  readonly transcripts = new Map<string, Entry[]>();
  readonly off = new Set<string>();
  readonly cut = new Set<string>();
  /** The network a job begins in is well, or broken in a way that is the job. */
  readonly storming = false;
  /** Counts up with every change, so that a screen knows when to look again. */
  version = 0;
  private readonly listeners = new Set<() => void>();
  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  };
  private readonly macs = new Map<string, string>();
  private readonly consoles = new Map<string, Console>();
  private known: { key: string; state: State } | null = null;
  private stale = true;

  constructor(
    readonly plan: Blueprint,
    events: readonly Event[] = [],
  ) {
    this.people = plan.hosts.map((spec, index) => ({ id: spec.id, name: spec.name, mac: macOf('host', index), address: readAddress(spec.address), services: [...(spec.services ?? [])] }));
    this.links = plan.links.map(([a, b]) => ({ id: `${a}--${b}`, a: plugOf(a), b: plugOf(b) }));
    plan.devices.forEach((spec, index) => {
      const model: Model = MODELS[spec.model];
      const mac = spec.mac ?? macOf(model.os, index);
      this.macs.set(spec.id, mac);
      this.machines.set(spec.id, build(model, spec.id, mac, this));
    });
    for (const spec of plan.devices) this.boot(spec);
    for (const id of [...this.machines.keys(), ...this.people.map((host) => host.id)]) this.transcripts.set(id, []);
    this.settle(false);
    for (const event of events) this.play(event);
  }

  private boot(spec: DeviceSpec): void {
    const machine = this.machines.get(spec.id) as Machine;
    const { os } = machine.model;
    const type = (console: Console, lines: readonly string[]) => {
      for (const line of lines) {
        const out = console.run(line);
        if (refused(os, out)) throw new Error(`${spec.id} refuses "${line}": ${out.join('\n')}`);
      }
    };
    const console = machine.open();
    const go = (lines: readonly string[], leave: readonly string[]) => type(console, [...console.home(), ...ENTER[os], ...lines, ...leave]);
    if (spec.boot) {
      go(spec.boot, LEAVE[os]);
      type(console, KEEP[os]);
    }
    if (spec.later) go(spec.later, os === 'junos' ? ['top'] : LEAVE[os]);
    this.consoles.set(spec.id, machine.open());
  }

  // --- The network -----------------------------------------------------------------------------------------

  private net(what: What = {}): Net {
    return { boxes: [...this.machines.values()].map((machine) => (what.reboot ? machine.savedBox() : machine.box())), hosts: [...this.people], links: [...this.links], off: new Set([...this.off, ...(what.off ?? [])]), cut: new Set([...this.cut, ...(what.cut ?? []).map((id) => this.link(id).id)]) };
  }

  state(): State {
    if (this.stale || !this.known) {
      this.stale = false;
      const net = this.net();
      const key = JSON.stringify([net.boxes, [...this.off], [...this.cut]]);
      if (this.known?.key !== key) this.known = { key, state: new State(net) };
    }
    return this.known.state;
  }

  /** The same network after something has happened to it, without its happening. */
  what(what: What): State {
    return new State(this.net(what));
  }

  about(device: string): About | null {
    const machine = this.machines.get(device);
    if (machine) return { name: machine.name, model: machine.model.name, os: machine.model.os, mac: this.macs.get(device) as string, tells: machine.tells };
    const host = this.people.find((entry) => entry.id === device);
    return host ? { name: host.name, model: 'PC', os: 'host', mac: host.mac, tells: [] } : null;
  }

  /** By its name, or by the two devices it joins: `sw1--sw2`. */
  link(id: string): Link {
    const found = this.links.find((link) => link.id === id || `${link.a.device}--${link.b.device}` === id);
    if (!found) throw new Error(`No cable called ${id}`);
    return found;
  }

  // --- Questions ----------------------------------------------------------------------------------------------

  addressOf(id: string, state = this.state()): Ip | null {
    return parseIp(id) ?? state.addressOf(id)?.ip ?? null;
  }

  probe(from: string, to: string, { proto, port }: Pick<Check, 'proto' | 'port'> = {}, state = this.state()): Probe | null {
    const ip = this.addressOf(to, state);
    return ip === null ? null : state.probe(from, ip, { proto: proto ?? (port === undefined ? 'icmp' : 'tcp'), port });
  }

  /** Whether one can reach the other, after `what` has happened. */
  reaches(from: string, to: string, what?: What, how?: Pick<Check, 'proto' | 'port'>): boolean {
    return this.probe(from, to, how, what ? this.what(what) : undefined)?.ok === true;
  }

  passes(check: Check, state = this.state()): boolean {
    return (this.probe(check.from, check.to, check, state)?.ok === true) !== (check.blocked === true);
  }

  /** Everything on the list that is supposed to work, works. */
  allWell(what?: What, ids?: readonly string[]): boolean {
    const state = what ? this.what(what) : this.state();
    return this.plan.checks.filter((check) => !ids || ids.includes(check.id)).every((check) => this.passes(check, state));
  }

  // --- Hands -------------------------------------------------------------------------------------------------------

  console(id: string): Console {
    let found = this.consoles.get(id);
    if (!found) {
      const host = this.people.find((entry) => entry.id === id);
      if (!host) throw new Error(`Nobody called ${id}`);
      found = new HostConsole(host, this);
      this.consoles.set(id, found);
    }
    return found;
  }

  private play(event: Event): void {
    if ('cable' in event) this.pull(event.cable);
    else if ('power' in event) this.press(event.power);
    else this.type(event.device, event.line);
  }

  type(device: string, line: string): string[] {
    this.events.push({ device, line });
    const console = this.console(device);
    const prompt = console.prompt;
    // A question mark never waits for Enter, not even at the end of a line that was pasted.
    const asks = line.endsWith('?') && this.machines.has(device);
    const out = this.off.has(device) ? [] : asks ? console.help(line.slice(0, -1)) : console.run(line);
    this.write(device, { prompt, line, out });
    this.settle();
    return out;
  }

  /** Pulls a cable out, or puts it back. */
  pull(id: string): void {
    const link = this.link(id);
    this.events.push({ cable: link.id });
    if (!this.cut.delete(link.id)) this.cut.add(link.id);
    this.settle();
  }

  /** Switches a device off, or on again. It comes back with what was saved. */
  press(device: string): void {
    this.events.push({ power: device });
    if (this.off.delete(device)) {
      const machine = this.machines.get(device);
      machine?.restart();
      if (machine) this.consoles.set(device, machine.open());
      this.write(device, { out: ['', `*** ${this.about(device)?.name || device}: power on, configuration loaded from disk ***`, ''] });
    } else {
      this.off.add(device);
      this.write(device, { out: ['', '*** power off ***'] });
    }
    this.settle();
  }

  private write(device: string, entry: Entry): void {
    const list = this.transcripts.get(device) as Entry[];
    list.push(entry);
    if (list.length > HISTORY) list.splice(0, list.length - HISTORY);
  }

  clear(device: string): void {
    this.transcripts.set(device, []);
    this.tell();
  }

  private tell(): void {
    this.version += 1;
    for (const listener of this.listeners) listener();
  }

  /** The network finds its new shape, and the devices say what they noticed. */
  private settle(aloud = true): void {
    const before = this.known?.state;
    this.stale = true;
    const state = this.state();
    if (aloud && before && before !== state) for (const [device, lines] of notices(this.machines, before, state)) if (!this.off.has(device)) this.write(device, { out: lines });
    this.hosts.clear();
    for (const check of this.plan.checks) {
      if (!check.watch) continue;
      const own = this.hosts.get(check.from) ?? { needs: [] };
      own.needs.push({ need: { id: check.id }, state: this.passes(check, state) ? 'ok' : 'bad' });
      this.hosts.set(check.from, own);
    }
    this.tell();
  }

  // --- For the button that shows how ---------------------------------------------------------------------------------

  /** Types configuration the way somebody would who starts from anywhere. */
  configure(device: string, lines: readonly string[]): void {
    const machine = this.machines.get(device) as Machine;
    const { os } = machine.model;
    // `home` can take several steps: answer a question first, then leave a mode.
    for (let step = 0; step < 4; step += 1) {
      const way = this.console(device).home();
      if (way.length === 0) break;
      for (const line of way) this.type(device, line);
      if (os === 'junos' && way[0] === 'configure') break;
    }
    for (const line of [...ENTER[os], ...lines, ...LEAVE[os]]) this.type(device, line);
  }

  save(device: string): void {
    const machine = this.machines.get(device) as Machine;
    if (machine.saved) return;
    for (const line of [...this.console(device).home().filter((line) => line !== 'configure'), ...KEEP[machine.model.os]]) this.type(device, line);
  }
}

function plugOf(text: string): Link['a'] {
  const [device, port] = text.split(/:(.+)/);
  return { device, port: port ?? 'eth0' };
}

function readAddress(text: string): Host['address'] {
  if (text === 'dhcp') return { mode: 'dhcp' };
  const [own, gateway] = text.split(' via ');
  const [ip, prefix] = own.split('/');
  return { mode: 'static', ip: parseIp(ip) as Ip, prefix: Number(prefix), gateway: gateway === undefined ? null : parseIp(gateway) };
}
