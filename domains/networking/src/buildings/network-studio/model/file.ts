import type { LocalizedText } from '@techverse/i18n';
import type { Addressing, App } from '../../../live/packets';
import { parseCidr, parseIp } from '../../../sim/addr';
import { CATALOG, MAX_VLAN, MODEL_IDS, type ModelId } from './catalog';
import {
  cableId,
  deviceOf,
  macOf,
  portMedia,
  portName,
  type Area,
  type BoxConfig,
  type Cable,
  type Device,
  type HostConfig,
  type Interface,
  type InterfaceKey,
  type Name,
  type Plan,
  type PortMode,
  type PortRef,
  type Route,
  type Rule,
  type Ssid,
  type Tunnel,
} from './plan';

/** More than any browser could draw, and still a number that a file must not go beyond. */
export const MAX_DEVICES = 5000;
export const MAX_TEXT = 200;
const MAX_LIST = 1000;
/** Far outside of any drawing. Beyond this, moving something by a few pixels would get lost in rounding. */
const MAX_AT = 1e6;
/** MAC addresses have room for this many different machines. */
const MAX_NUMBER = 0xffffff;

/** Thrown inside this file only: the first thing that is wrong ends the reading. */
class Broken extends Error {}

type Fields = Record<string, unknown>;

function check(fine: boolean, what: string): asserts fine {
  if (!fine) throw new Broken(what);
}

function fields(value: unknown): Fields {
  check(typeof value === 'object' && value !== null && !Array.isArray(value), 'object');
  return value as Fields;
}

function list<T>(value: unknown, read: (entry: unknown) => T, limit = MAX_LIST): T[] {
  check(Array.isArray(value) && value.length <= limit, 'list');
  return Array.from(value, read);
}

function text(value: unknown, limit = MAX_TEXT): string {
  check(typeof value === 'string' && value.length <= limit, 'text');
  return value;
}

function flag(value: unknown): boolean {
  check(typeof value === 'boolean', 'flag');
  return value;
}

function whole(value: unknown, from: number, to: number): number {
  check(typeof value === 'number' && Number.isInteger(value) && value >= from && value <= to, 'number');
  return value;
}

function place(value: unknown): number {
  check(typeof value === 'number' && Math.abs(value) <= MAX_AT, 'place');
  return value;
}

const vlan = (value: unknown): number => whole(value, 1, MAX_VLAN);

function ip(value: unknown): string {
  const address = text(value).trim();
  check(parseIp(address) !== null, 'ip');
  return address;
}
/** Some addresses may be left open. */
const ipOrNone = (value: unknown): string => (value === '' ? '' : ip(value));

function network(value: unknown): string {
  const cidr = text(value).trim();
  check(/^[\d./]+$/.test(cidr) && parseCidr(cidr) !== null, 'network');
  return cidr;
}

function name(value: unknown): Name {
  if (typeof value === 'string') return text(value);
  const { en, vi } = fields(value);
  return { en: text(en), vi: text(vi) } satisfies LocalizedText;
}

/** Letters first and a number last. The number makes the MAC address. */
function identity(value: unknown): string {
  const id = text(value, 40);
  check(/^[A-Za-z][\w-]*\d$/.test(id), 'id');
  return id;
}
const numberIn = (id: string): number => Number(/\d+$/.exec(id)?.[0]);

// --- Settings ---------------------------------------------------------------------------------

const APPS: readonly string[] = ['web', 'dns', 'print', 'voice', 'video', 'files', 'ping', 'vpn'] satisfies App[];

function portMode(value: unknown): PortMode {
  return value === 'auto' || value === 'trunk' || value === 'routed' ? value : vlan(value);
}

/** Reads a table by the ports the model really has, so nothing else can get in. */
function portModes(value: unknown, model: ModelId): Record<string, PortMode> {
  const known = new Set(CATALOG[model].ports.map((port) => port.name));
  return Object.fromEntries(
    Object.entries(fields(value)).map(([port, mode]) => {
      check(known.has(port), 'port');
      return [port, portMode(mode)];
    }),
  );
}

function interfaceKey(value: unknown, model: ModelId): InterfaceKey {
  const [kind, rest, extra] = text(value).split(':');
  check(extra === undefined && rest !== undefined, 'interface');
  if (kind === 'vlan') {
    const number = vlan(Number(rest));
    check(String(number) === rest, 'interface');
    return `vlan:${number}`;
  }
  check(kind === 'port' && CATALOG[model].ports.some((port) => port.name === rest), 'interface');
  return `port:${rest}`;
}

function readInterface(value: unknown, model: ModelId): Interface {
  const { key, address, outside, dhcp } = fields(value);
  const { mode, ip: own, prefix } = fields(address);
  check(mode === 'dhcp' || mode === 'static', 'address');
  const range = dhcp === undefined ? undefined : fields(dhcp);
  return {
    key: interfaceKey(key, model),
    address: mode === 'dhcp' ? { mode } : { mode, ip: ip(own), prefix: whole(prefix, 1, 32) },
    ...(outside !== undefined && { outside: flag(outside) }),
    ...(range && { dhcp: { first: ip(range.first), last: ip(range.last), dns: ipOrNone(range.dns) } }),
  };
}

function route(value: unknown): Route {
  const { to, via } = fields(value);
  return { to: network(to), via: ip(via) };
}

const ruleEnd = (value: unknown): string => (value === 'any' || value === 'internet' ? value : network(value));

function rule(value: unknown): Rule {
  const { from, to, app, allow } = fields(value);
  check(app === 'any' || APPS.includes(app as string), 'app');
  return { from: ruleEnd(from), to: ruleEnd(to), app: app as Rule['app'], allow: flag(allow) };
}

function tunnel(value: unknown): Tunnel {
  const { peer, networks } = fields(value);
  return { peer: identity(peer), networks: list(networks, network) };
}

function ssid(value: unknown): Ssid {
  const entry = fields(value);
  const wave = text(entry.name, MAX_TEXT);
  check(wave !== '', 'ssid');
  return { name: wave, vlan: vlan(entry.vlan) };
}

const unique = (values: readonly unknown[]): boolean => new Set(values).size === values.length;

function boxConfig(value: unknown, model: ModelId): BoxConfig {
  const box = fields(value);
  const interfaces = list(box.interfaces, (entry) => readInterface(entry, model), MAX_VLAN + 100);
  const tunnels = list(box.tunnels, tunnel);
  check(unique(interfaces.map((entry) => entry.key)), 'interfaces');
  check(unique(tunnels.map((entry) => entry.peer)), 'tunnels');
  return {
    ports: portModes(box.ports, model),
    stp: flag(box.stp),
    interfaces,
    routes: list(box.routes, route),
    ospf: flag(box.ospf),
    rules: list(box.rules, rule, 5 * MAX_LIST),
    tunnels,
    ssids: list(box.ssids, ssid, 100),
  };
}

function addressing(value: unknown): Addressing {
  const { mode, ip: own, prefix, gateway, dns } = fields(value);
  if (mode === 'dhcp') return { mode };
  check(mode === 'static', 'address');
  return { mode, ip: ip(own), prefix: whole(prefix, 1, 32), gateway: ipOrNone(gateway), dns: ipOrNone(dns) };
}

function hostConfig(value: unknown): HostConfig {
  const host = fields(value);
  const uses = list(host.uses, (use) => (use === 'internet' ? use : identity(use)), MAX_DEVICES);
  check(unique(uses), 'uses');
  return { addressing: addressing(host.addressing), uses, ssid: text(host.ssid) };
}

// --- The whole ----------------------------------------------------------------------------------

function device(value: unknown): Device {
  const entry = fields(value);
  check(MODEL_IDS.includes(entry.model as ModelId), 'model');
  const model = entry.model as ModelId;
  const { kind } = CATALOG[model];
  return {
    id: identity(entry.id),
    model,
    name: name(entry.name),
    x: place(entry.x),
    y: place(entry.y),
    area: entry.area === null ? null : identity(entry.area),
    on: flag(entry.on),
    ...(kind === 'box' && { box: boxConfig(entry.box, model) }),
    ...(kind === 'host' && { host: hostConfig(entry.host) }),
  };
}

function area(value: unknown): Area {
  const entry = fields(value);
  const color = text(entry.color, 9);
  // It goes into the style of the page, so it is a colour and nothing else.
  check(/^#[\da-f]{3,8}$/i.test(color), 'color');
  return { id: identity(entry.id), name: name(entry.name), color, vlan: entry.vlan === null ? null : vlan(entry.vlan), x: place(entry.x), y: place(entry.y) };
}

function cable(value: unknown, devices: ReadonlyMap<string, Device>): Cable {
  const entry = fields(value);
  const ends = [entry.a, entry.b].map((end) => text(end)) as [PortRef, PortRef];
  const [a, b] = ends.map((end) => {
    const found = devices.get(deviceOf(end));
    return found && portMedia(found, portName(end));
  });
  check(a !== undefined && a === b && a === entry.media, 'cable');
  check(deviceOf(ends[0]) !== deviceOf(ends[1]), 'cable');
  return { id: cableId(...ends), a: ends[0], b: ends[1], media: a };
}

function plan(value: unknown): Plan {
  const entry = fields(value);
  check(entry.version === 1, 'version');
  const counter = whole(entry.counter, 0, MAX_NUMBER);
  const devices = list(entry.devices, device, MAX_DEVICES);
  const areas = list(entry.areas, area, MAX_DEVICES);
  const byId = new Map(devices.map((item) => [item.id, item]));
  const ids = [...devices, ...areas].map((item) => item.id);
  check(unique(ids), 'ids');
  check(unique(devices.map((item) => macOf(item.id))), 'macs');
  // The next device gets the next number, and it must not be one that exists.
  check(ids.every((id) => numberIn(id) <= counter), 'counter');
  const rooms = new Set(areas.map((item) => item.id));
  for (const { id, area: room, host, box } of devices) {
    check(room === null || rooms.has(room), 'area');
    check(host?.uses.every((use) => use === 'internet' || (use !== id && byId.has(use))) !== false, 'uses');
    check(box?.tunnels.every(({ peer }) => peer !== id && byId.get(peer)?.box !== undefined) !== false, 'peer');
  }
  const cables = list(entry.cables, (item) => cable(item, byId), 60 * MAX_DEVICES);
  check(unique(cables.flatMap(({ a, b }) => [a, b])), 'plugs');
  return { version: 1, name: name(entry.name), counter, devices, areas, cables };
}

/** Reads a design from a file or from storage. Everything in it is checked, because anybody may have written it. */
export function readPlan(value: unknown): Plan | null {
  try {
    return plan(typeof value === 'string' ? JSON.parse(value) : value);
  } catch {
    // A broken design is no design. There is nobody here who could be told which line of the file is wrong.
    return null;
  }
}

/** The text of a file that `readPlan` understands. */
export function writePlan(design: Plan): string {
  return `${JSON.stringify(design, null, 2)}\n`;
}
