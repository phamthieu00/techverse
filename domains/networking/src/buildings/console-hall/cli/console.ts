import { formatIp, maskOf, parseIp, type Ip } from '../../../sim/addr';
import type { Box, OsId } from '../net/model';
import type { Fail, Hop, Probe } from '../net/trace';
import type { State } from '../net/solve';
import type { Kind, Suggestion } from './grammar';

/** What every console has in common, whatever language it speaks. */

export interface PortSpec {
  name: string;
  /** Megabit per second. */
  speed: number;
}

export interface Model {
  os: OsId;
  /** As the manufacturer writes it. */
  name: string;
  role: 'switch' | 'router' | 'firewall';
  ports: PortSpec[];
}

/** What a device may ask of the network it stands in. */
export interface World {
  /** The network at rest, with the configurations that are active right now. */
  state(): State;
  /** What a device would say about itself. */
  about(device: string): About | null;
}

/** Protocols in which a device announces itself to whoever is at the other end of the cable. */
export type Tells = 'lldp' | 'cdp';

export interface About {
  name: string;
  model: string;
  os: OsId | 'host';
  mac: string;
  tells: readonly Tells[];
}

export interface Console {
  readonly prompt: string;
  /** Handles one line and returns what the device prints. */
  run(line: string): string[];
  help(line: string): string[];
  complete(line: string): { line: string; options: string[] };
  /** What somebody would type to get back to where work begins. */
  home(): string[];
}

export interface Machine {
  readonly id: string;
  readonly model: Model;
  readonly name: string;
  readonly tells: readonly Tells[];
  /** What the active configuration means. */
  box(): Box;
  /** What would be left of it after a power cut. */
  savedBox(): Box;
  /** Whether a power cut would change anything. */
  readonly saved: boolean;
  /** The whole configuration as this device prints it. */
  text(): string[];
  /** Comes back with what was saved. */
  restart(): void;
  open(): Console;
}

// --- Reading values ---------------------------------------------------------------------------------

const single = (label: string, help: string, read: (word: string) => unknown): Kind => ({
  label,
  help,
  read: (words, at) => {
    const value = read(words[at]);
    return value === null || value === undefined ? null : { value, used: 1 };
  },
});

export const word = (label = 'WORD', help = ''): Kind => single(label, help, (text) => text);
export const number = (from: number, to: number, help = '', label = `<${from}-${to}>`): Kind => single(label, help, (text) => (/^\d+$/.test(text) && Number(text) >= from && Number(text) <= to ? Number(text) : null));
export const address = (label = 'A.B.C.D', help = 'IP address'): Kind => single(label, help, parseIp);
export const rest = (label = 'LINE', help = ''): Kind => ({ label, help, read: (words, at) => ({ value: words.slice(at).join(' '), used: words.length - at }) });

export function prefixOfMask(mask: Ip): number | null {
  for (let prefix = 0; prefix <= 32; prefix += 1) if (maskOf(prefix) === mask) return prefix;
  return null;
}

/** `255.255.255.0`, or `24` where the device accepts that too. */
export const mask = (label = 'A.B.C.D', short = false): Kind =>
  single(label, 'IP subnet mask', (text) => {
    if (short && /^\d{1,2}$/.test(text)) return Number(text) <= 32 ? Number(text) : null;
    const ip = parseIp(text);
    return ip === null ? null : prefixOfMask(ip);
  });

/** `10.0.0.1/24`; the part of the host is kept. */
export const slashed = (label = 'A.B.C.D/M'): Kind =>
  single(label, 'Address with prefix length', (text) => {
    const [ip, length, more] = text.split('/');
    const value = parseIp(ip);
    return value === null || more !== undefined || !/^\d{1,2}$/.test(length ?? '') || Number(length) > 32 ? null : { ip: value, prefix: Number(length) };
  });

// --- Printing --------------------------------------------------------------------------------------------

export const pad = (text: string | number, width: number): string => String(text).padEnd(width);
export const lead = (text: string | number, width: number): string => String(text).padStart(width);

/** Columns with fixed widths; the last one may run on. */
export const columns = (widths: readonly number[], rows: readonly (readonly (string | number)[])[]): string[] => rows.map((row) => row.map((cell, index) => pad(cell, widths[index] ?? 0)).join('').trimEnd());

export const listHelp = (found: readonly Suggestion[], indent = '  '): string[] => {
  const width = Math.max(0, ...found.map(({ word: text }) => text.length)) + 2;
  return found.map(({ word: text, help }) => `${indent}${pad(text, width)}${help}`.trimEnd());
};

const MAC = /[0-9a-f]{2}/g;
const pairs = (mac: string): string[] => mac.match(MAC) ?? [];
export const dotted = (mac: string): string => (mac.replaceAll(':', '').match(/.{4}/g) ?? []).join('.');
export const dashed = (mac: string): string => (mac.replaceAll(':', '').match(/.{4}/g) ?? []).join('-');
export const colons = (mac: string): string => pairs(mac).join(':');

/** `| include`, `| begin`, `| section`, `| match`: cuts the output down. Returns `null` for a filter nobody knows. */
export function filter(output: string[], text: string): string[] | null {
  const match = /^(\S+)\s+(.+)$/.exec(text.trim());
  if (!match) return /^(count|no-more)$/.test(text.trim()) ? (text.trim() === 'count' ? [`Count: ${output.length} lines`] : output) : null;
  const [, verb, wanted] = match;
  let test: (line: string) => boolean;
  try {
    const pattern = new RegExp(wanted.replace(/^"|"$/g, ''), 'i');
    test = (line) => pattern.test(line);
  } catch {
    test = (line) => line.includes(wanted);
  }
  const is = (...names: string[]) => names.some((name) => name.startsWith(verb.toLowerCase()));
  if (is('include', 'match', 'grep')) return output.filter(test);
  if (is('exclude', 'except')) return output.filter((line) => !test(line));
  if (is('begin', 'find')) return output.slice(Math.max(0, output.findIndex(test)));
  if (is('section')) {
    let inside = false;
    return output.filter((line) => {
      if (!/^\s/.test(line)) inside = test(line);
      return inside || test(line);
    });
  }
  return null;
}

/** Splits `show run | include vlan`. A bar inside quotes is part of a name. */
export function pipe(line: string): { command: string; filters: string[] } {
  const [command, ...filters] = line.split(/\s*\|\s*(?=(?:[^"]*"[^"]*")*[^"]*$)/);
  return { command, filters };
}

/** Who announces themselves on the cables of a device. */
export function nearby({ id, model, world }: { id: string; model: Model; world: World }, how: Tells): { port: string; far: string; about: About }[] {
  const { fabric } = world.state();
  return model.ports.flatMap(({ name }) => {
    const plug = fabric.plugs.get(`${id}|${name}`);
    const about = plug && fabric.signal.get(`${id}|${name}`) ? world.about(plug.device) : null;
    return plug && about?.tells.includes(how) ? [{ port: name, far: plug.port, about }] : [];
  });
}

// --- Ping and traceroute ----------------------------------------------------------------------------------------

/** What a machine that sends a ping gets to know: an answer, a word from a router, or nothing. */
export type Echo = 'reply' | 'net-unreachable' | 'host-unreachable' | 'prohibited' | 'expired' | 'silence' | 'local-unreachable' | 'own-unreachable';

const LOCAL: readonly Fail[] = ['no-link', 'no-address', 'no-gateway'];

export function echoOf(probe: Probe): Echo {
  if (probe.ok) return 'reply';
  const fail = probe.fail as Fail;
  if (LOCAL.includes(fail)) return 'local-unreachable';
  // Whatever goes wrong on the way back happens out of sight.
  if (probe.back) return 'silence';
  const near = probe.there.hops.length <= 1;
  if (fail === 'no-route') return near ? 'local-unreachable' : 'net-unreachable';
  if (fail === 'no-neighbor' || fail === 'gateway-silent') return near ? 'own-unreachable' : 'host-unreachable';
  if (fail === 'prohibited') return 'prohibited';
  return fail === 'loop' ? 'expired' : 'silence';
}

/** The boxes on the way that would show up in a traceroute, with the address each one answers from. */
export function stops(state: State, probe: Probe, dst: Ip): { name: string; ip: string }[] {
  const { hops, ok } = probe.there;
  const box = (hop: Hop) => state.fabric.boxes.get(hop.device);
  const between = hops.slice(1).flatMap((hop, index) => {
    if (ok && index === hops.length - 2) return [];
    const ip = hop.in === undefined ? undefined : box(hop)?.ifaces[hop.in]?.ips[0]?.ip;
    // The box that throws a packet away silently is the first one that stays dark.
    return index === hops.length - 2 && !ok && !['no-route', 'no-neighbor', 'prohibited'].includes(probe.fail as Fail) ? [] : [{ name: hop.device, ip: ip === undefined ? '*' : formatIp(ip) }];
  });
  return ok && probe.back?.ok !== false ? [...between, { name: probe.there.at, ip: formatIp(dst) }] : between;
}

/** Milliseconds that stay the same from one run to the next. */
export const delay = (hop: number, turn: number): number => 1 + hop + ((hop * 7 + turn * 3) % 3);
