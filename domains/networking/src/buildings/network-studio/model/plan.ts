import { L, type LocalizedText } from '@techverse/i18n';
import type { Addressing, App } from '../../../live/packets';
import { contains, formatIp, maskOf, parseCidr, parseIp, subnetInfo, type Cidr } from '../../../sim/addr';
import { CATALOG, NATIVE_VLAN, type Media, type Model, type ModelId } from './catalog';

/**
 * A design: what stands where, what is plugged into what, and how it is set up.
 * It is plain data and never changes in place; `edits.ts` makes a new one for
 * every change, which is also what undo and saving live on. What follows from it
 * (lights, addresses, who is online) belongs to the running `Studio`.
 */

export type PortRef = `${string}:${string}`;
export const deviceOf = (port: string): string => port.slice(0, port.indexOf(':'));
export const portName = (port: string): string => port.slice(port.indexOf(':') + 1);

/** A name typed by the learner, or one from a template that exists in every language. */
export type Name = string | LocalizedText;
export const textOf = (name: Name): LocalizedText => (typeof name === 'string' ? L(name, name) : name);

/**
 * What a port of a box is for.
 * `auto`: a trunk when another box is at the far end, an ordinary port in VLAN 1 otherwise.
 * A number: an access port in that VLAN. `routed`: no switching, the port has an address of its own.
 */
export type PortMode = 'auto' | 'trunk' | 'routed' | number;

/** An address of a box: `vlan:20` answers in a whole VLAN, `port:wan1` on one routed port. */
export type InterfaceKey = `vlan:${number}` | `port:${string}`;

export interface Interface {
  key: InterfaceKey;
  address: { mode: 'dhcp' } | { mode: 'static'; ip: string; prefix: number };
  /** Leads to the internet: private addresses are swapped for ours (NAT), and nobody out there may start a conversation. */
  outside?: boolean;
  /** Hands out addresses here. An empty `dns` means: ask me. */
  dhcp?: { first: string; last: string; dns: string };
}

export interface Route {
  to: string;
  via: string;
}

/** The ends of a rule are `any`, `internet` or a network such as `192.168.20.0/24`. */
export interface Rule {
  from: string;
  to: string;
  app: App | 'any';
  allow: boolean;
}

/** One end of a VPN. It works when the other router has the matching one. */
export interface Tunnel {
  peer: string;
  /** What lies behind the other end. */
  networks: string[];
}

export interface Ssid {
  name: string;
  vlan: number;
}

export interface BoxConfig {
  /** Ports that are not listed are `auto`. */
  ports: Record<string, PortMode>;
  stp: boolean;
  interfaces: Interface[];
  routes: Route[];
  ospf: boolean;
  rules: Rule[];
  tunnels: Tunnel[];
  ssids: Ssid[];
}

export interface HostConfig {
  addressing: Addressing;
  /** What it needs: `internet`, or the id of another machine. */
  uses: string[];
  /** The Wi-Fi it looks for. Empty: whichever is nearest. */
  ssid: string;
}

export interface Device {
  id: string;
  model: ModelId;
  name: Name;
  /** The middle of its drawing. */
  x: number;
  y: number;
  area: string | null;
  on: boolean;
  box?: BoxConfig;
  host?: HostConfig;
}

/** A department, a floor, a branch. It is as large as what stands in it. */
export interface Area {
  id: string;
  name: Name;
  color: string;
  /** The VLAN its machines are meant to be in, if it has one of its own. */
  vlan: number | null;
  /** Where it is while nothing stands in it. */
  x: number;
  y: number;
}

export interface Cable {
  id: string;
  a: PortRef;
  b: PortRef;
  media: Media;
}

export interface Plan {
  version: 1;
  name: Name;
  /** Numbers the ids, so that one is never used twice. */
  counter: number;
  devices: Device[];
  areas: Area[];
  cables: Cable[];
}

export const EMPTY: Plan = { version: 1, name: '', counter: 0, devices: [], areas: [], cables: [] };

export const modelOf = (device: Device): Model => CATALOG[device.model];
export const find = (plan: Plan, id: string): Device | undefined => plan.devices.find((entry) => entry.id === id);
export const cableId = (a: string, b: string): string => [a, b].sort().join('~');
export const cableAt = (plan: Plan, port: string): Cable | undefined => plan.cables.find((entry) => entry.a === port || entry.b === port);
export const cablesOf = (plan: Plan, id: string): Cable[] => plan.cables.filter((entry) => deviceOf(entry.a) === id || deviceOf(entry.b) === id);
export const farPort = (cable: Cable, id: string): PortRef => (deviceOf(cable.a) === id ? cable.b : cable.a);
/** The number in an id. MAC addresses are made from it. */
const numberOf = (id: string): number => Number(/\d+$/.exec(id)?.[0] ?? 0);

/** `02:` marks an address that no manufacturer has given out. */
export function macOf(id: string): string {
  const n = numberOf(id);
  return ['02', '4e', '53', (n >> 16) & 255, (n >> 8) & 255, n & 255].map((part) => (typeof part === 'string' ? part : part.toString(16).padStart(2, '0'))).join(':');
}

export function portMedia(device: Device, port: string): Media | undefined {
  return modelOf(device).ports.find((entry) => entry.name === port)?.media;
}

/** The mode a port is set to. */
export function modeSetting(device: Device, port: string): PortMode {
  return device.box?.ports[port] ?? (modelOf(device).wan?.includes(port) ? 'routed' : 'auto');
}

// --- Networks --------------------------------------------------------------------

export const cidrOf = (ip: string, prefix: number): string => `${formatIp(((parseIp(ip) ?? 0) & maskOf(prefix)) >>> 0)}/${prefix}`;

export const overlap = (a: Cidr, b: Cidr): boolean => (a.prefix <= b.prefix ? contains(a, b.network) : contains(b, a.network));

/** Every network that some box has an address in. */
export function networksOf(plan: Plan): { device: Device; key: InterfaceKey; cidr: string }[] {
  return plan.devices.flatMap((device) =>
    (device.box?.interfaces ?? []).flatMap(({ key, address }) => (address.mode === 'static' ? [{ device, key, cidr: cidrOf(address.ip, address.prefix) }] : [])),
  );
}

/** A /24 that nobody uses yet. VLAN 20 likes to be 192.168.20.0/24, because people can remember that. */
export function freeNetwork(plan: Plan, wish?: number): string {
  const taken = networksOf(plan).map(({ cidr }) => parseCidr(cidr) as Cidr);
  const free = (base: string) => taken.every((entry) => !overlap(entry, parseCidr(`${base}.0/24`) as Cidr));
  if (wish !== undefined && wish > 0 && wish < 255 && free(`192.168.${wish}`)) return `192.168.${wish}`;
  // In a range of its own, so that the friendly numbers stay free for the VLANs that want them.
  for (let site = 1; site < 256; site += 1) {
    for (let net = 1; net < 255; net += 1) if (free(`10.${site}.${net}`)) return `10.${site}.${net}`;
  }
  return '172.16.0';
}

/** The start of a network of any size from /16 on that nobody uses yet, for those who have outgrown a /24. */
export function freeBlock(plan: Plan, prefix: number, wish?: number): string {
  if (prefix === 24) return `${freeNetwork(plan, wish)}.0`;
  const taken = networksOf(plan).map(({ cidr }) => parseCidr(cidr) as Cidr);
  const sites = Array.from({ length: 254 }, (_, index) => index + 1);
  for (const site of wish !== undefined && wish > 0 && wish < 255 ? [wish, ...sites] : sites) {
    for (let at = 0; at < 65536; at += 2 ** (32 - prefix)) {
      const network = ((10 << 24) | (site << 16)) + at;
      if (taken.every((entry) => !overlap(entry, { network, prefix }))) return formatIp(network);
    }
  }
  return '172.16.0.0';
}

/** Like `gatewayIn`, for a network of any size. The lowest addresses stay free for machines with a fixed one. */
export function gatewayAt(network: string, prefix: number, key: InterfaceKey, dhcp = true): Interface {
  const { firstHost, lastHost } = subnetInfo(parseIp(network) ?? 0, prefix);
  const [low, high] = prefix <= 25 ? [19, 4] : [1, 0];
  return { key, address: { mode: 'static', ip: formatIp(firstHost), prefix }, ...(dhcp && prefix < 31 && { dhcp: { first: formatIp(firstHost + low), last: formatIp(lastHost - high), dns: '' } }) };
}

/** A new address for a box in a network of its own, handing out the rest of it. */
export function gatewayIn(base: string, key: InterfaceKey, dhcp = true): Interface {
  return { key, address: { mode: 'static', ip: `${base}.1`, prefix: 24 }, ...(dhcp && { dhcp: { first: `${base}.20`, last: `${base}.250`, dns: '' } }) };
}

/** What a device is set to when it comes out of its box. */
export function freshBox(plan: Plan, model: Model): BoxConfig {
  const wan: Interface[] = (model.wan ?? []).map((port) => ({ key: `port:${port}`, address: { mode: 'dhcp' }, outside: true }));
  // Routers for the street door hand out addresses at once. A core switch waits for its plan.
  const lan = model.wan ? [gatewayIn(freeNetwork(plan, nextHome(plan)), `vlan:${NATIVE_VLAN}`)] : [];
  return {
    ports: {},
    stp: true,
    interfaces: [...wan, ...lan],
    routes: [],
    ospf: model.id !== 'wifi-router' && model.routes === true,
    rules: model.id === 'firewall' ? [{ from: 'any', to: 'internet', app: 'any', allow: true }, { from: 'any', to: 'any', app: 'any', allow: false }] : [],
    tunnels: [],
    ssids: model.radio ? [{ name: 'Office', vlan: NATIVE_VLAN }] : [],
  };
}

/** 192.168.1.0/24, 192.168.2.0/24, … for one router after the other. */
const nextHome = (plan: Plan): number => plan.devices.filter((device) => modelOf(device).wan).length + 1;

/** What a machine needs before anybody has said anything. */
export function usualNeeds(plan: Plan, model: Model): string[] {
  const serving = (...ids: ModelId[]) => ids.flatMap((id) => plan.devices.filter((device) => device.model === id)).slice(0, 1).map((device) => device.id);
  if (model.does === 'voice') return serving('server').length > 0 ? serving('server') : ['internet'];
  if (model.does === 'video') return serving('nas', 'server').length > 0 ? serving('nas', 'server') : ['internet'];
  return model.does ? ['internet'] : [];
}
