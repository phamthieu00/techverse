import type { LocalizedText } from '@techverse/i18n';
import type { PacketLayer, PacketTone, TraceNodeKind } from '@techverse/lab-engine';
import { parseCidr, parseInterfaceAddress, parseIp, parsePortMatch } from './addr';

/**
 * A network is plain data: devices with interfaces, routes, listeners and
 * firewall chains, joined by links. Labs edit this data; the engine never
 * mutates it.
 */
export interface Iface {
  name: string;
  /** `192.168.10.1/24`. Switch ports have none. */
  address?: string;
}

export interface Route {
  /** `0.0.0.0/0`, `default`, `10.20.0.0/16` */
  destination: string;
  /** Next-hop address. Absent: the destination is on-link through `iface`. */
  via?: string;
  /** Required when `via` is absent; otherwise derived from the connected route to `via`. */
  iface?: string;
  /** Silently discards matching packets, like `ip route add blackhole …`. */
  blackhole?: boolean;
}

export type RuleAction = 'allow' | 'drop' | 'reject';
export type RuleProtocol = 'tcp' | 'udp' | 'icmp' | 'any';

export interface FirewallRule {
  action: RuleAction;
  protocol: RuleProtocol;
  /** CIDR, address or `any`. */
  source: string;
  destination?: string;
  /** Destination port: `any`, `443`, `8000-8099`. Ignored for ICMP. */
  port: string;
  /** `established` matches packets of connections conntrack has already seen, and their ICMP errors. */
  state?: 'any' | 'established';
}

export interface Chain {
  policy: 'allow' | 'drop';
  rules: FirewallRule[];
}

export interface PortForward {
  protocol: 'tcp' | 'udp';
  port: number;
  to: string;
  toPort: number;
}

export interface Listener {
  port: number;
  /** Bound address; `0.0.0.0` (the default) accepts on every address of the host. */
  address?: string;
  /** `nginx`, `sshd`, `postgres`: shown by `ss`. */
  service: string;
}

export interface Device {
  id: string;
  kind: TraceNodeKind;
  label: LocalizedText;
  caption?: string;
  position: { x: number; y: number };
  ifaces: Iface[];
  routes?: Route[];
  /** Routers forward packets that are not addressed to them; hosts drop them. */
  forwarding?: boolean;
  /** A powered-off device answers nothing, not even ARP. */
  up?: boolean;
  firewall?: { input?: Chain; forward?: Chain };
  /** Source NAT (masquerade) for traffic leaving `outside`, plus inbound port forwards. */
  nat?: { outside: string; forwards?: PortForward[] };
  listen?: { tcp?: Listener[]; udp?: Listener[] };
}

export interface Link {
  id: string;
  a: readonly [device: string, iface: string];
  b: readonly [device: string, iface: string];
  /** One-way latency in milliseconds. */
  latency?: number;
  up?: boolean;
  label?: string;
}

export interface Network {
  id: string;
  title: LocalizedText;
  devices: Device[];
  links: Link[];
  /** Ladder lanes, left to right. */
  lanes?: string[];
}

// --- Packets as the simulator sees them ---------------------------------------

export type Proto = 'tcp' | 'udp' | 'icmp';
export type TcpFlag = 'SYN' | 'ACK' | 'FIN' | 'RST' | 'PSH';

export interface TcpHeader {
  flags: TcpFlag[];
  seq: number;
  ack: number;
  window: number;
}

export interface IcmpHeader {
  type: number;
  code: number;
  /** Echo identifier and sequence. */
  id?: number;
  sequence?: number;
  /** For errors: the header of the packet that caused it. */
  inner?: SimPacket;
}

/** What the application put inside: shown as the top layers in the inspector. */
export interface AppPayload {
  tone: PacketTone;
  /** Appended to the one-line summary. */
  summary: string;
  layers: PacketLayer[];
}

export interface SimPacket {
  src: number;
  dst: number;
  ttl: number;
  proto: Proto;
  id: number;
  sport?: number;
  dport?: number;
  tcp?: TcpHeader;
  icmp?: IcmpHeader;
  /** Payload bytes carried above the transport header. */
  length: number;
  app?: AppPayload;
}

// --- Validation of learner-edited data -----------------------------------------

export function routeProblems(route: Route): LocalizedText[] {
  const problems: LocalizedText[] = [];
  if (!parseCidr(route.destination)) {
    problems.push({ en: `“${route.destination}” is not a destination prefix such as 10.20.30.0/24.`, vi: `“${route.destination}” không phải tiền tố đích hợp lệ, ví dụ 10.20.30.0/24.` });
  }
  if (route.via !== undefined && route.via.trim() !== '' && parseIp(route.via) === null) {
    problems.push({ en: `“${route.via}” is not an IPv4 next hop.`, vi: `“${route.via}” không phải địa chỉ next hop IPv4.` });
  }
  return problems;
}

export function ruleProblems(rule: FirewallRule): LocalizedText[] {
  const problems: LocalizedText[] = [];
  if (!parseCidr(rule.source)) problems.push({ en: `Source “${rule.source}” is not an address, a prefix or “any”.`, vi: `Nguồn “${rule.source}” không phải địa chỉ, tiền tố hay “any”.` });
  if (rule.destination !== undefined && !parseCidr(rule.destination)) {
    problems.push({ en: `Destination “${rule.destination}” is not an address, a prefix or “any”.`, vi: `Đích “${rule.destination}” không phải địa chỉ, tiền tố hay “any”.` });
  }
  if (!parsePortMatch(rule.port)) problems.push({ en: `Port “${rule.port}” is not a port, a range such as 8000-8099, or “any”.`, vi: `Cổng “${rule.port}” không phải cổng, dải cổng như 8000-8099, hay “any”.` });
  return problems;
}

export function networkProblems(network: Network): string[] {
  const problems: string[] = [];
  const ids = new Set<string>();
  for (const device of network.devices) {
    if (ids.has(device.id)) problems.push(`duplicate device ${device.id}`);
    ids.add(device.id);
    for (const iface of device.ifaces) {
      if (iface.address !== undefined && !parseInterfaceAddress(iface.address)) problems.push(`${device.id}/${iface.name}: bad address ${iface.address}`);
    }
  }
  for (const link of network.links) {
    for (const [device, iface] of [link.a, link.b]) {
      const owner = network.devices.find((candidate) => candidate.id === device);
      if (!owner) problems.push(`link ${link.id}: unknown device ${device}`);
      else if (!owner.ifaces.some((candidate) => candidate.name === iface)) problems.push(`link ${link.id}: ${device} has no interface ${iface}`);
    }
  }
  return problems;
}
