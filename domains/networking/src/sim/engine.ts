import type { LocalizedText } from '@techverse/i18n';
import { traceBuilder, type Packet, type PacketLayer, type PacketTone, type StatePanel, type StepInput, type Trace, type TraceOutcome } from '@techverse/lab-engine';
import { contains, formatCidr, formatIp, parseCidr, parseInterfaceAddress, parseIp, parsePortMatch, type Cidr, type Ip } from './addr';
import type { Chain, Device, FirewallRule, Network, RuleAction, SimPacket } from './model';
import { join, say } from './text';

/**
 * The forwarding engine. A packet is walked hop by hop exactly as a Linux
 * box would handle it: reverse NAT and port forwards on the way in, local
 * delivery through the input chain, otherwise TTL check, longest-prefix
 * match, the forward chain, TTL decrement, source NAT, ARP for the next hop,
 * and one frame per link (switches included). Every hop it takes becomes a
 * trace step, so what the learner sees moving is what was computed.
 *
 * Deterministic: no clock, no randomness. The same network and the same
 * calls always produce the same trace.
 */

// --- Compiled view of the network -------------------------------------------

interface CIface {
  device: string;
  name: string;
  ip?: Ip;
  prefix?: number;
  mac: string;
}

interface CRoute {
  dest: Cidr;
  via?: Ip;
  iface: string;
  blackhole: boolean;
  connected: boolean;
  /** As `ip route` prints it. */
  text: string;
}

interface CDevice {
  def: Device;
  index: number;
  ifaces: CIface[];
  routes: CRoute[];
  up: boolean;
}

interface Hop {
  from: string;
  to: string;
  latency: number;
}

interface Endpoint {
  device: string;
  iface: CIface;
  /** Hops from the sender to this endpoint, through any switches. */
  path: Hop[];
}

const mac = (device: number, iface: number) => `02:00:00:00:${device.toString(16).padStart(2, '0')}:${iface.toString(16).padStart(2, '0')}`;
const BROADCAST = 'ff:ff:ff:ff:ff:ff';

function compile(network: Network): Map<string, CDevice> {
  const devices = new Map<string, CDevice>();
  network.devices.forEach((def, index) => {
    const ifaces: CIface[] = def.ifaces.map((iface, slot) => {
      const parsed = iface.address ? parseInterfaceAddress(iface.address) : null;
      return { device: def.id, name: iface.name, mac: mac(index + 1, slot + 1), ...(parsed ? { ip: parsed.ip, prefix: parsed.prefix } : {}) };
    });
    const routes: CRoute[] = [];
    for (const iface of ifaces) {
      if (iface.ip === undefined || iface.prefix === undefined || iface.prefix === 32) continue;
      const dest = parseCidr(`${formatIp(iface.ip)}/${iface.prefix}`);
      if (dest) routes.push({ dest, iface: iface.name, blackhole: false, connected: true, text: `${formatCidr(dest)} dev ${iface.name} proto kernel scope link src ${formatIp(iface.ip)}` });
    }
    for (const route of def.routes ?? []) {
      const dest = parseCidr(route.destination);
      if (!dest) continue;
      const label = dest.prefix === 0 ? 'default' : formatCidr(dest);
      if (route.blackhole) {
        routes.push({ dest, iface: '', blackhole: true, connected: false, text: `blackhole ${label}` });
        continue;
      }
      const via = route.via && route.via.trim() !== '' ? parseIp(route.via) : null;
      if (route.via && route.via.trim() !== '' && via === null) continue;
      // Like the kernel: a gateway must be reachable through a connected route.
      const iface = route.iface ?? (via === null ? undefined : routes.find((candidate) => candidate.connected && contains(candidate.dest, via))?.iface);
      if (!iface || !ifaces.some((candidate) => candidate.name === iface)) continue;
      routes.push({ dest, iface, blackhole: false, connected: false, ...(via === null ? {} : { via }), text: via === null ? `${label} dev ${iface}` : `${label} via ${formatIp(via)} dev ${iface}` });
    }
    devices.set(def.id, { def, index, ifaces, routes, up: def.up !== false });
  });
  return devices;
}

// --- Public types ---------------------------------------------------------------

export type DeliveryCode =
  | 'delivered'
  | 'filtered'
  | 'rejected'
  | 'no-route'
  | 'blackhole'
  | 'host-unreachable'
  | 'ttl-exceeded'
  | 'not-forwarding';

export interface Verdict {
  device: string;
  chain: 'input' | 'forward';
  /** Index of the matching rule; `null` when the chain policy decided. */
  rule: number | null;
  action: RuleAction;
}

export interface Delivery {
  ok: boolean;
  code: DeliveryCode;
  /** Device where the packet's journey ended. */
  at: string;
  /** The packet as it arrived (after any NAT), or as it was when it was dropped. */
  packet: SimPacket;
  /** The ICMP error that came back to the sender, as it was delivered there. */
  icmp?: Delivery;
  verdict?: Verdict;
}

export type PacketInit = Omit<SimPacket, 'id' | 'ttl'> & { ttl?: number };

export interface SendOptions {
  /** Step title for every hop of this packet: `SYN`, `DNS query`. */
  title: LocalizedText;
  /** Why the sender sends it; used for the first hop. */
  detail?: LocalizedText;
  /** Simulated idle time before the packet leaves, e.g. a retransmission timer. */
  wait?: number;
}

export interface SimOptions {
  /** Narrate route lookups, NAT and firewall decisions as their own steps, with state tables. */
  explain?: boolean;
  /** `cold` shows ARP exchanges; `warm` (the default) assumes caches are filled. */
  arp?: 'warm' | 'cold';
  /** Overrides the network's trace id and title. */
  id?: string;
  title?: LocalizedText;
}

export interface NatEntry {
  device: string;
  proto: string;
  inside: string;
  outside: string;
  remote: string;
}

export interface FirewallCounter {
  packets: number;
  bytes: number;
}

// --- Packet rendering ----------------------------------------------------------

const PROTOCOL_NUMBER = { tcp: 6, udp: 17, icmp: 1 } as const;
const ICMP_NAMES: Record<string, string> = {
  '0:0': 'echo reply',
  '8:0': 'echo request',
  '3:0': 'destination unreachable (net unreachable)',
  '3:1': 'destination unreachable (host unreachable)',
  '3:3': 'destination unreachable (port unreachable)',
  '3:13': 'destination unreachable (administratively prohibited)',
  '11:0': 'time exceeded (TTL expired in transit)',
};

export const icmpName = (type: number, code: number) => ICMP_NAMES[`${type}:${code}`] ?? `type ${type} code ${code}`;
export const isIcmpError = (type: number) => type === 3 || type === 11;

const endpoint = (ip: Ip, port?: number) => (port === undefined ? formatIp(ip) : `${formatIp(ip)}:${port}`);

export function packetSummary(packet: SimPacket): string {
  const route = `${endpoint(packet.src, packet.sport)} → ${endpoint(packet.dst, packet.dport)}`;
  let line: string;
  if (packet.proto === 'tcp' && packet.tcp) {
    const { flags, seq, ack, window } = packet.tcp;
    line = `${route} TCP [${flags.join(', ')}] seq=${seq}${flags.includes('ACK') ? ` ack=${ack}` : ''} win=${window} len=${packet.length}`;
  } else if (packet.proto === 'udp') {
    line = `${route} UDP len=${packet.length}`;
  } else {
    const icmp = packet.icmp;
    line = `${route} ICMP ${icmp ? icmpName(icmp.type, icmp.code) : ''}`;
    if (icmp && (icmp.type === 0 || icmp.type === 8)) line += ` id=${icmp.id ?? 0} seq=${icmp.sequence ?? 0}`;
  }
  return packet.app ? `${line} · ${packet.app.summary}` : line;
}

function transportLayer(packet: SimPacket): PacketLayer {
  if (packet.proto === 'tcp' && packet.tcp) {
    return {
      name: 'TCP',
      summary: `[${packet.tcp.flags.join(', ')}]`,
      fields: [
        { name: 'Source port', value: String(packet.sport ?? 0) },
        { name: 'Destination port', value: String(packet.dport ?? 0) },
        { name: 'Sequence number', value: String(packet.tcp.seq) },
        { name: 'Acknowledgment number', value: packet.tcp.flags.includes('ACK') ? String(packet.tcp.ack) : '0' },
        { name: 'Flags', value: packet.tcp.flags.join(', ') },
        { name: 'Window', value: String(packet.tcp.window) },
        { name: 'Payload', value: `${packet.length} bytes` },
      ],
    };
  }
  if (packet.proto === 'udp') {
    return {
      name: 'UDP',
      fields: [
        { name: 'Source port', value: String(packet.sport ?? 0) },
        { name: 'Destination port', value: String(packet.dport ?? 0) },
        { name: 'Length', value: String(packet.length + 8) },
      ],
    };
  }
  const icmp = packet.icmp;
  const fields = [
    { name: 'Type', value: String(icmp?.type ?? 0) },
    { name: 'Code', value: String(icmp?.code ?? 0) },
  ];
  if (icmp && (icmp.type === 0 || icmp.type === 8)) fields.push({ name: 'Identifier', value: String(icmp.id ?? 0) }, { name: 'Sequence', value: String(icmp.sequence ?? 0) });
  if (icmp?.inner) fields.push({ name: 'Original packet', value: packetSummary({ ...icmp.inner, app: undefined }) });
  return { name: 'ICMP', summary: icmp ? icmpName(icmp.type, icmp.code) : '', fields };
}

const headerBytes = (packet: SimPacket) => 20 + (packet.proto === 'tcp' ? 20 : 8);

function renderPacket(id: string, packet: SimPacket, srcMac: string, dstMac: string): Packet {
  const tone: PacketTone = packet.app?.tone ?? (packet.proto === 'icmp' ? 'icmp' : packet.proto === 'udp' ? 'udp' : packet.tcp?.flags.includes('RST') ? 'control' : 'tcp');
  return {
    id,
    summary: packetSummary(packet),
    tone,
    layers: [
      {
        name: 'Ethernet',
        fields: [
          { name: 'Source MAC', value: srcMac },
          { name: 'Destination MAC', value: dstMac },
          { name: 'EtherType', value: '0x0800 (IPv4)' },
        ],
      },
      {
        name: 'IPv4',
        summary: `${formatIp(packet.src)} → ${formatIp(packet.dst)}`,
        fields: [
          { name: 'Source', value: formatIp(packet.src) },
          { name: 'Destination', value: formatIp(packet.dst) },
          { name: 'TTL', value: String(packet.ttl) },
          { name: 'Protocol', value: `${PROTOCOL_NUMBER[packet.proto]} (${packet.proto.toUpperCase()})` },
          { name: 'Identification', value: `0x${packet.id.toString(16).padStart(4, '0')}` },
          { name: 'Total length', value: String(headerBytes(packet) + packet.length) },
        ],
      },
      transportLayer(packet),
      ...(packet.app?.layers ?? []),
    ],
  };
}

function renderArp(id: string, op: 'request' | 'reply', sender: CIface, target: { ip: Ip; mac?: string }): Packet {
  const summary =
    op === 'request' ? `ARP who-has ${formatIp(target.ip)} tell ${formatIp(sender.ip ?? 0)}` : `ARP ${formatIp(sender.ip ?? 0)} is-at ${sender.mac}`;
  return {
    id,
    summary,
    tone: 'arp',
    layers: [
      {
        name: 'Ethernet',
        fields: [
          { name: 'Source MAC', value: sender.mac },
          { name: 'Destination MAC', value: op === 'request' ? BROADCAST : (target.mac ?? BROADCAST) },
          { name: 'EtherType', value: '0x0806 (ARP)' },
        ],
      },
      {
        name: 'ARP',
        summary: op,
        fields: [
          { name: 'Operation', value: op === 'request' ? '1 (request)' : '2 (reply)' },
          { name: 'Sender MAC', value: sender.mac },
          { name: 'Sender IP', value: formatIp(sender.ip ?? 0) },
          { name: 'Target MAC', value: op === 'request' ? '00:00:00:00:00:00' : (target.mac ?? '') },
          { name: 'Target IP', value: formatIp(target.ip) },
        ],
      },
    ],
  };
}

// --- Firewall ------------------------------------------------------------------

function flowKey(packet: SimPacket, reverse = false): string {
  const echo = packet.proto === 'icmp' ? (packet.icmp?.id ?? 0) : undefined;
  const a = `${packet.src}:${echo ?? packet.sport ?? 0}`;
  const b = `${packet.dst}:${echo ?? packet.dport ?? 0}`;
  return reverse ? `${packet.proto}|${b}|${a}` : `${packet.proto}|${a}|${b}`;
}

function ruleMatches(rule: FirewallRule, packet: SimPacket, established: boolean): boolean {
  if (rule.protocol !== 'any' && rule.protocol !== packet.proto) return false;
  if (rule.state === 'established' && !established) return false;
  const source = parseCidr(rule.source);
  if (!source || !contains(source, packet.src)) return false;
  if (rule.destination !== undefined) {
    const destination = parseCidr(rule.destination);
    if (!destination || !contains(destination, packet.dst)) return false;
  }
  const ports = parsePortMatch(rule.port);
  if (!ports) return false;
  const anyPort = ports.from === 0 && ports.to === 65535;
  if (anyPort) return true;
  if (packet.proto === 'icmp' || packet.dport === undefined) return false;
  return packet.dport >= ports.from && packet.dport <= ports.to;
}

export function describeRule(rule: FirewallRule): string {
  const parts = [rule.action.toUpperCase(), rule.protocol];
  if (rule.state === 'established') parts.push('state ESTABLISHED,RELATED');
  parts.push(`from ${rule.source}`);
  if (rule.destination) parts.push(`to ${rule.destination}`);
  if (rule.port.trim().toLowerCase() !== 'any') parts.push(`port ${rule.port}`);
  return parts.join(' ');
}

// --- The simulator ------------------------------------------------------------

export interface Sim {
  readonly network: Network;
  readonly now: number;
  readonly explain: boolean;
  phase(label: LocalizedText | undefined): void;
  local(device: string, step: StepInput): void;
  /** Attaches state to the step just recorded. */
  annotate(patch: { state?: StatePanel[]; detail?: LocalizedText }): void;
  send(from: string, packet: PacketInit, options: SendOptions): Delivery;
  /** Sends an ICMP error about `offending` from `device` back to its source. */
  icmpError(device: string, offending: SimPacket, type: number, code: number, reason?: LocalizedText): Delivery | undefined;
  device(id: string): Device;
  label(id: string): LocalizedText;
  /** The first configured address of a device. */
  ip(id: string): Ip;
  /** Every address the device owns. */
  owns(id: string, ip: Ip): boolean;
  /** `ip route` as the device would print it. */
  routeTable(id: string): string[];
  /** The route the device would use, as `ip route get` prints it, or `null`. */
  routeGet(id: string, ip: Ip): { route: string; via?: Ip; iface?: string; blackhole: boolean } | null;
  counters(device: string, chain: 'input' | 'forward'): { rules: FirewallCounter[]; policy: FirewallCounter };
  natTable(): NatEntry[];
  build(outcome: TraceOutcome, facts?: Trace['facts']): Trace;
}

const LAN_LATENCY = 1;

export function createSim(network: Network, options: SimOptions = {}): Sim {
  const devices = compile(network);
  const explain = options.explain === true;
  const coldArp = options.arp === 'cold';
  const builder = traceBuilder({
    id: options.id ?? network.id,
    title: options.title ?? network.title,
    nodes: network.devices.map((device) => {
      const address = device.ifaces.find((iface) => iface.address)?.address?.split('/')[0];
      return { id: device.id, kind: device.kind, label: device.label, position: device.position, ...(device.caption ?? address ? { caption: device.caption ?? address } : {}) };
    }),
    links: network.links.map((link) => ({ id: link.id, a: link.a[0], b: link.b[0], ...(link.label ? { label: link.label } : {}) })),
    ...(network.lanes ? { lanes: network.lanes } : {}),
  });

  const arpCache = new Map<string, Map<Ip, string>>();
  /** Per device: each flow by its original-direction key, and whether a reply has been seen (Linux: NEW until then). */
  const conntrack = new Map<string, Map<string, { replied: boolean }>>();
  const counters = new Map<string, FirewallCounter>();
  const nat: (NatEntry & { protoKey: string; insideIp: Ip; insidePort: number; outsideIp: Ip; outsidePort: number; remoteIp: Ip; remotePort: number })[] = [];
  let packetCount = 0;
  let ipId = 0x1c40;
  let pendingWait = 0;
  /** Route lookups already narrated, per device and destination: the kernel caches them too. */
  const explained = new Set<string>();

  const get = (id: string): CDevice => {
    const device = devices.get(id);
    if (!device) throw new Error(`network ${network.id}: unknown device ${id}`);
    return device;
  };
  const names = (id: string) => get(id).def.label;
  const nextPacketId = () => `p${++packetCount}`;
  const takeWait = () => {
    const wait = pendingWait;
    pendingWait = 0;
    return wait;
  };

  const hop = (from: string, to: string, step: StepInput) => builder.hop(from, to, { ...step, wait: (step.wait ?? 0) + takeWait() });
  const local = (device: string, step: StepInput) => builder.local(device, { ...step, wait: (step.wait ?? 0) + takeWait() });

  // L2 reachability: every non-switch interface on the same broadcast domain.
  const segmentCache = new Map<string, Endpoint[]>();
  function segment(deviceId: string, ifaceName: string): Endpoint[] {
    const key = `${deviceId}/${ifaceName}`;
    const cached = segmentCache.get(key);
    if (cached) return cached;
    const found: Endpoint[] = [];
    const seen = new Set<string>([key]);
    const queue: { device: string; iface: string; path: Hop[] }[] = [{ device: deviceId, iface: ifaceName, path: [] }];
    while (queue.length > 0) {
      const current = queue.shift();
      if (!current) break;
      for (const link of network.links) {
        if (link.up === false) continue;
        const [near, far] =
          link.a[0] === current.device && link.a[1] === current.iface ? [link.a, link.b] : link.b[0] === current.device && link.b[1] === current.iface ? [link.b, link.a] : [null, null];
        if (!near || !far) continue;
        const farKey = `${far[0]}/${far[1]}`;
        if (seen.has(farKey)) continue;
        seen.add(farKey);
        const path = [...current.path, { from: current.device, to: far[0], latency: link.latency ?? LAN_LATENCY }];
        const farDevice = get(far[0]);
        if (farDevice.def.kind === 'switch') {
          for (const port of farDevice.ifaces) {
            const portKey = `${far[0]}/${port.name}`;
            if (seen.has(portKey)) continue;
            seen.add(portKey);
            queue.push({ device: far[0], iface: port.name, path });
          }
        } else {
          const iface = farDevice.ifaces.find((candidate) => candidate.name === far[1]);
          if (iface) found.push({ device: far[0], iface, path });
        }
      }
    }
    segmentCache.set(key, found);
    return found;
  }

  function lookup(device: CDevice, ip: Ip): CRoute | undefined {
    let best: CRoute | undefined;
    for (const route of device.routes) {
      if (contains(route.dest, ip) && (!best || route.dest.prefix > best.dest.prefix)) best = route;
    }
    return best;
  }

  const routePanel = (device: CDevice, chosen?: CRoute): StatePanel => ({
    id: `routes-${device.def.id}`,
    nodeId: device.def.id,
    title: say('Routing table of {name}', 'Bảng định tuyến của {name}', { name: device.def.label }),
    rows: device.routes.map((route) => ({ label: route.dest.prefix === 0 ? 'default' : formatCidr(route.dest), value: route.text.replace(/^\S+\s/, ''), changed: route === chosen })),
  });

  const arpPanel = (device: string): StatePanel => ({
    id: `arp-${device}`,
    nodeId: device,
    title: say('ARP cache of {name}', 'Bộ nhớ ARP của {name}', { name: names(device) }),
    rows: [...(arpCache.get(device) ?? new Map<Ip, string>()).entries()].map(([ip, address]) => ({ label: formatIp(ip), value: address })),
  });

  const natPanel = (device: string, changed?: string): StatePanel => ({
    id: `nat-${device}`,
    nodeId: device,
    title: say('NAT table of {name}', 'Bảng NAT của {name}', { name: names(device) }),
    columns: [say('Proto', 'Giao thức'), say('Inside', 'Bên trong'), say('Outside', 'Bên ngoài'), say('Remote', 'Đầu xa')],
    rows: nat.filter((entry) => entry.device === device).map((entry) => ({ label: `${entry.proto} ${entry.inside}`, value: `→ ${entry.outside} ↔ ${entry.remote}`, changed: entry.inside === changed })),
  });

  // ARP: who owns `ip` on the segment behind `iface`?
  function resolve(device: CDevice, iface: CIface, ip: Ip): Endpoint | null {
    const cache = arpCache.get(device.def.id) ?? new Map<Ip, string>();
    arpCache.set(device.def.id, cache);
    const owner = segment(device.def.id, iface.name).find((candidate) => candidate.iface.ip === ip && get(candidate.device).up);
    if (owner && (cache.has(ip) || !coldArp)) {
      cache.set(ip, owner.iface.mac);
      return owner;
    }
    if (!owner) {
      // Linux sends three probes a second apart before declaring the neighbour FAILED.
      local(device.def.id, {
        title: say('ARP: no answer', 'ARP: không có hồi âm'),
        detail: say(
          '{name} asks “who has {ip}?” on {iface} three times, a second apart. Nobody on that network answers, so the neighbour entry fails and the packet cannot be sent.',
          '{name} hỏi “ai giữ {ip}?” trên {iface} ba lần, mỗi lần cách nhau một giây. Không thiết bị nào trên mạng đó trả lời, nên mục neighbour bị đánh dấu FAILED và gói tin không thể gửi đi.',
          { name: device.def.label, ip: formatIp(ip), iface: iface.name },
        ),
        status: 'dropped',
        duration: 3000,
      });
      return null;
    }
    // Cold cache: show the exchange. The request is broadcast; only the owner replies.
    const request = renderArp(nextPacketId(), 'request', iface, { ip });
    owner.path.forEach((step, index) =>
      hop(step.from, step.to, {
        title: say('ARP request', 'Yêu cầu ARP'),
        detail:
          index === 0
            ? say(
                '{name} knows the next hop is {ip} but not its MAC address, so it broadcasts “who has {ip}?”. Every device on the segment receives it.',
                '{name} biết chặng kế tiếp là {ip} nhưng chưa biết địa chỉ MAC của nó, nên phát quảng bá “ai giữ {ip}?”. Mọi thiết bị trong cùng đoạn mạng đều nhận được.',
                { name: device.def.label, ip: formatIp(ip) },
              )
            : say('The switch floods the broadcast out of every other port.', 'Switch phát tràn bản tin quảng bá ra mọi cổng còn lại.'),
        packet: request,
        duration: step.latency,
      }),
    );
    cache.set(ip, owner.iface.mac);
    const reply = renderArp(nextPacketId(), 'reply', owner.iface, { ip: iface.ip ?? 0, mac: iface.mac });
    [...owner.path].reverse().forEach((step, index) =>
      hop(step.to, step.from, {
        title: say('ARP reply', 'Phản hồi ARP'),
        detail:
          index === 0
            ? say('{owner} owns {ip} and answers directly: “{ip} is at {mac}”.', '{owner} giữ địa chỉ {ip} và trả lời trực tiếp: “{ip} ở {mac}”.', { owner: names(owner.device), ip: formatIp(ip), mac: owner.iface.mac })
            : say('The switch learned where that MAC lives and forwards the reply to one port only.', 'Switch đã học được MAC đó nằm ở đâu nên chỉ chuyển phản hồi ra đúng một cổng.'),
        packet: reply,
        duration: step.latency,
        ...(index === owner.path.length - 1 ? { state: [arpPanel(device.def.id)] } : {}),
      }),
    );
    return owner;
  }

  function filter(device: CDevice, chainName: 'input' | 'forward', packet: SimPacket): Verdict | null {
    const chain: Chain | undefined = device.def.firewall?.[chainName];
    if (!chain) return null;
    const inner = packet.proto === 'icmp' && packet.icmp?.inner && isIcmpError(packet.icmp.type) ? packet.icmp.inner : undefined;
    const flow = lookupFlow(device.def.id, packet);
    // ESTABLISHED: a reply, or a packet of a flow that has been answered. RELATED: an ICMP error about a known flow.
    const established = (flow !== undefined && (flow.direction === 'reply' || flow.entry.replied)) || (inner !== undefined && lookupFlow(device.def.id, inner) !== undefined);
    const index = chain.rules.findIndex((rule) => ruleMatches(rule, packet, established));
    const action: RuleAction = index === -1 ? chain.policy : (chain.rules[index]?.action ?? chain.policy);
    const key = `${device.def.id}:${chainName}:${index === -1 ? 'policy' : index}`;
    const counter = counters.get(key) ?? { packets: 0, bytes: 0 };
    counters.set(key, { packets: counter.packets + 1, bytes: counter.bytes + headerBytes(packet) + packet.length });
    return { device: device.def.id, chain: chainName, rule: index === -1 ? null : index, action };
  }

  function lookupFlow(device: string, packet: SimPacket): { entry: { replied: boolean }; direction: 'original' | 'reply' } | undefined {
    const flows = conntrack.get(device);
    const original = flows?.get(flowKey(packet));
    if (original) return { entry: original, direction: 'original' };
    const reply = flows?.get(flowKey(packet, true));
    return reply ? { entry: reply, direction: 'reply' } : undefined;
  }

  const track = (device: string, packet: SimPacket) => {
    const found = lookupFlow(device, packet);
    if (found?.direction === 'reply') found.entry.replied = true;
    if (found) return;
    const flows = conntrack.get(device) ?? new Map<string, { replied: boolean }>();
    flows.set(flowKey(packet), { replied: false });
    conntrack.set(device, flows);
  };

  const ruleText = (device: CDevice, verdict: Verdict) => {
    const chain = device.def.firewall?.[verdict.chain];
    const rule = verdict.rule === null ? undefined : chain?.rules[verdict.rule];
    return rule
      ? say('rule {n} ({rule})', 'luật {n} ({rule})', { n: (verdict.rule ?? 0) + 1, rule: describeRule(rule) })
      : say('the chain policy ({policy})', 'chính sách mặc định của chain ({policy})', { policy: (chain?.policy ?? 'allow').toUpperCase() });
  };

  // NAT on the outside interface: replies and port forwards go back in.
  function natInbound(device: CDevice, packet: SimPacket): { packet: SimPacket; note: LocalizedText } | null {
    const outsideIface = device.ifaces.find((iface) => iface.name === device.def.nat?.outside);
    if (!outsideIface || packet.dst !== outsideIface.ip) return null;
    if (packet.proto === 'icmp' && packet.icmp?.inner && isIcmpError(packet.icmp.type)) {
      const inner = packet.icmp.inner;
      const echo = inner.proto === 'icmp' ? inner.icmp?.id : undefined;
      const entry = nat.find((candidate) => candidate.device === device.def.id && candidate.protoKey === inner.proto && candidate.outsideIp === inner.src && candidate.outsidePort === (echo ?? inner.sport));
      if (!entry) return null;
      const restored: SimPacket = { ...inner, src: entry.insideIp, ...(echo === undefined ? { sport: entry.insidePort } : {}) };
      return {
        packet: { ...packet, dst: entry.insideIp, icmp: { ...packet.icmp, inner: restored } },
        note: say('NAT finds the connection quoted inside the ICMP error and sends it on to {ip}.', 'NAT tìm thấy kết nối được trích trong thông báo lỗi ICMP và chuyển tiếp về {ip}.', { ip: formatIp(entry.insideIp) }),
      };
    }
    const port = packet.proto === 'icmp' ? packet.icmp?.id : packet.dport;
    const remotePort = packet.proto === 'icmp' ? packet.icmp?.id : packet.sport;
    const entry = nat.find(
      (candidate) => candidate.device === device.def.id && candidate.protoKey === packet.proto && candidate.outsidePort === port && candidate.remoteIp === packet.src && candidate.remotePort === remotePort,
    );
    if (entry) {
      return {
        packet: { ...packet, dst: entry.insideIp, ...(packet.proto === 'icmp' ? {} : { dport: entry.insidePort }) },
        note: say('NAT matches the reply to its table entry and rewrites the destination back to {to}.', 'NAT khớp gói trả lời với một mục trong bảng và đổi đích về lại {to}.', { to: endpoint(entry.insideIp, packet.proto === 'icmp' ? undefined : entry.insidePort) }),
      };
    }
    const forward = device.def.nat?.forwards?.find((candidate) => candidate.protocol === packet.proto && candidate.port === packet.dport);
    const target = forward ? parseIp(forward.to) : null;
    if (!forward || target === null) return null;
    const inside = endpoint(target, forward.toPort);
    nat.push({
      device: device.def.id,
      proto: packet.proto.toUpperCase(),
      protoKey: packet.proto,
      inside,
      outside: endpoint(packet.dst, packet.dport),
      remote: endpoint(packet.src, packet.sport),
      insideIp: target,
      insidePort: forward.toPort,
      outsideIp: packet.dst,
      outsidePort: packet.dport ?? 0,
      remoteIp: packet.src,
      remotePort: packet.sport ?? 0,
    });
    if (explain) {
      local(device.def.id, {
        title: say('Port forward', 'Chuyển tiếp cổng'),
        detail: say('A port-forward rule maps {outside} to {inside}: the destination is rewritten before routing.', 'Luật chuyển tiếp cổng ánh xạ {outside} sang {inside}: địa chỉ đích được viết lại trước khi định tuyến.', {
          outside: endpoint(packet.dst, packet.dport),
          inside,
        }),
        state: [natPanel(device.def.id, inside)],
      });
    }
    return {
      packet: { ...packet, dst: target, dport: forward.toPort },
      note: say('Port forward: {outside} becomes {inside}.', 'Chuyển tiếp cổng: {outside} trở thành {inside}.', { outside: endpoint(packet.dst, packet.dport), inside }),
    };
  }

  function natOutbound(device: CDevice, packet: SimPacket): { packet: SimPacket; note: LocalizedText } | null {
    const outsideIface = device.ifaces.find((iface) => iface.name === device.def.nat?.outside);
    if (!outsideIface?.ip || packet.src === outsideIface.ip) return null;
    const echo = packet.proto === 'icmp' ? packet.icmp?.id : undefined;
    if (packet.proto === 'icmp' && echo === undefined) {
      // An ICMP error from inside: translate it and the header it quotes.
      return { packet: { ...packet, src: outsideIface.ip }, note: say('NAT rewrites the source to {ip}.', 'NAT đổi nguồn thành {ip}.', { ip: formatIp(outsideIface.ip) }) };
    }
    const sport = echo ?? packet.sport ?? 0;
    const dport = echo ?? packet.dport ?? 0;
    let entry = nat.find((candidate) => candidate.device === device.def.id && candidate.protoKey === packet.proto && candidate.insideIp === packet.src && candidate.insidePort === sport && candidate.remoteIp === packet.dst && candidate.remotePort === dport);
    let created = false;
    if (!entry) {
      // Keep the source port when it is free, as Linux does; otherwise take the next free one.
      let port = sport;
      while (nat.some((candidate) => candidate.device === device.def.id && candidate.protoKey === packet.proto && candidate.outsidePort === port && candidate.remoteIp === packet.dst && candidate.remotePort === dport)) port += 1;
      entry = {
        device: device.def.id,
        proto: packet.proto.toUpperCase(),
        protoKey: packet.proto,
        inside: endpoint(packet.src, echo === undefined ? sport : undefined),
        outside: endpoint(outsideIface.ip, echo === undefined ? port : undefined),
        remote: endpoint(packet.dst, echo === undefined ? dport : undefined),
        insideIp: packet.src,
        insidePort: sport,
        outsideIp: outsideIface.ip,
        outsidePort: port,
        remoteIp: packet.dst,
        remotePort: dport,
      };
      nat.push(entry);
      created = true;
    }
    const translated: SimPacket = { ...packet, src: entry.outsideIp, ...(echo === undefined ? { sport: entry.outsidePort } : {}) };
    if (explain && created) {
      local(device.def.id, {
        title: say('Source NAT', 'NAT nguồn'),
        detail: say(
          '{from} is a private address that cannot travel on the internet. Leaving through {iface}, the router rewrites the source to {to} and remembers the mapping so replies can find their way back.',
          '{from} là địa chỉ riêng, không thể đi trên internet. Khi ra khỏi {iface}, router đổi nguồn thành {to} và ghi nhớ ánh xạ này để gói trả lời tìm được đường về.',
          { from: entry.inside, to: entry.outside, iface: outsideIface.name },
        ),
        state: [natPanel(device.def.id, entry.inside)],
      });
    }
    return {
      packet: translated,
      note: created
        ? say('NAT rewrites the source {from} to {to}.', 'NAT đổi nguồn {from} thành {to}.', { from: entry.inside, to: entry.outside })
        : say('NAT rewrites the source to {to}, as for the earlier packets of this connection.', 'NAT đổi nguồn thành {to}, như các gói trước của kết nối này.', { to: entry.outside }),
    };
  }

  function icmpError(deviceId: string, offending: SimPacket, type: number, code: number, reason?: LocalizedText, fromIp?: Ip): Delivery | undefined {
    if (offending.proto === 'icmp' && offending.icmp && isIcmpError(offending.icmp.type)) return undefined;
    const device = get(deviceId);
    const src = fromIp ?? (lookup(device, offending.src) ? device.ifaces.find((iface) => iface.name === lookup(device, offending.src)?.iface)?.ip : undefined) ?? device.ifaces.find((iface) => iface.ip !== undefined)?.ip;
    if (src === undefined) return undefined;
    return send(
      deviceId,
      { src, dst: offending.src, proto: 'icmp', icmp: { type, code, inner: { ...offending, app: undefined } }, length: 28 },
      {
        title: say('ICMP {what}', 'ICMP {what}', { what: icmpName(type, code) }),
        detail: join(reason, say('{name} reports the problem to the sender, {to}, with an ICMP message that quotes the start of the failed packet.', '{name} báo lỗi về cho bên gửi, {to}, bằng một thông điệp ICMP có trích phần đầu của gói tin bị lỗi.', { name: device.def.label, to: formatIp(offending.src) })),
      },
    );
  }

  function send(from: string, init: PacketInit, options: SendOptions): Delivery {
    if (options.wait) pendingWait += options.wait;
    let packet: SimPacket = { ttl: 64, ...init, id: ipId++ };
    let current = get(from);
    let arrivedOn: CIface | null = null;
    let lead: LocalizedText | undefined = options.detail;
    const visits = new Map<string, { ttl: number; at: number }[]>();
    const title = options.title;

    const stop = (code: DeliveryCode, status: 'dropped' | 'error', detail: LocalizedText, extra: Partial<Delivery> = {}): Delivery => {
      local(current.def.id, { title, detail, status, packet: renderPacket(nextPacketId(), packet, arrivedOn?.mac ?? current.ifaces[0]?.mac ?? BROADCAST, current.ifaces[0]?.mac ?? BROADCAST) });
      return { ok: false, code, at: current.def.id, packet, ...extra };
    };

    for (let guard = 0; guard < 512; guard += 1) {
      const here = current.def.id;
      const before: LocalizedText[] = [];
      const after: LocalizedText[] = [];

      if (arrivedOn) {
        if (current.def.nat && arrivedOn.name === current.def.nat.outside) {
          const translated = natInbound(current, packet);
          if (translated) {
            packet = translated.packet;
            before.push(translated.note);
          }
        }
        if (current.ifaces.some((iface) => iface.ip === packet.dst)) {
          const verdict = filter(current, 'input', packet);
          if (verdict && verdict.action !== 'allow') {
            const rule = ruleText(current, verdict);
            const detail = say('{name} filters it on its input chain: {rule} says {action}.', '{name} lọc gói này ở input chain: {rule} quyết định {action}.', { name: current.def.label, rule, action: verdict.action.toUpperCase() });
            if (verdict.action === 'drop') {
              return stop('filtered', 'dropped', join(detail, say('Nothing is sent back: the sender is left waiting.', 'Không có gì được gửi lại: bên gửi cứ thế chờ.')), { verdict });
            }
            const result = stop('rejected', 'dropped', join(detail, say('REJECT answers with an ICMP port unreachable message (the default reply of iptables).', 'REJECT trả lời bằng thông điệp ICMP port unreachable (mặc định của iptables).')), { verdict });
            const icmp = icmpError(here, packet, 3, 3, undefined, packet.dst);
            return { ...result, ...(icmp ? { icmp } : {}) };
          }
          track(here, packet);
          return { ok: true, code: 'delivered', at: here, packet, ...(verdict ? { verdict } : {}) };
        }
        if (!current.def.forwarding) {
          return stop('not-forwarding', 'dropped', say('{name} is a host, not a router: a packet for {dst} is not its business, so it is discarded.', '{name} là máy trạm, không phải router: gói tin gửi cho {dst} không liên quan tới nó, nên bị bỏ đi.', { name: current.def.label, dst: formatIp(packet.dst) }));
        }
      }

      const route = lookup(current, packet.dst);
      const lookupKey = `${here}>${packet.dst}`;
      if (explain && (current.def.forwarding || !arrivedOn) && !explained.has(lookupKey)) {
        explained.add(lookupKey);
        local(here, {
          title: say('Route lookup', 'Tra bảng định tuyến'),
          detail: !route
            ? say('{name} has no route that matches {dst}.', '{name} không có tuyến nào khớp với {dst}.', { name: current.def.label, dst: formatIp(packet.dst) })
            : route.dest.prefix === 0
              ? say('{name} looks up {dst}. No more specific route matches, so the default route wins: {route}.', '{name} tra địa chỉ {dst}. Không tuyến cụ thể hơn nào khớp, nên tuyến mặc định được chọn: {route}.', { name: current.def.label, dst: formatIp(packet.dst), route: route.text })
              : say('{name} looks up {dst}. The longest matching prefix is /{prefix}: {route}.', '{name} tra địa chỉ {dst}. Tiền tố khớp dài nhất là /{prefix}: {route}.', { name: current.def.label, dst: formatIp(packet.dst), prefix: route.dest.prefix, route: route.text }),
          status: route && !route.blackhole ? 'info' : 'error',
          state: [routePanel(current, route)],
        });
      }
      if (!route) {
        if (!arrivedOn) {
          return stop('no-route', 'error', say('{name} has no route to {dst}: the program gets “Network is unreachable” and nothing is sent.', '{name} không có tuyến nào tới {dst}: chương trình nhận lỗi “Network is unreachable” và không có gì được gửi đi.', { name: current.def.label, dst: formatIp(packet.dst) }));
        }
        const result = stop('no-route', 'dropped', say('{name} has no route to {dst} and no default route, so it cannot forward the packet.', '{name} không có tuyến tới {dst} và cũng không có tuyến mặc định, nên không thể chuyển tiếp gói tin.', { name: current.def.label, dst: formatIp(packet.dst) }));
        const icmp = icmpError(here, packet, 3, 0, undefined, arrivedOn.ip);
        return { ...result, ...(icmp ? { icmp } : {}) };
      }
      if (route.blackhole) {
        return stop('blackhole', 'dropped', say('{dst} matches {route}: {name} discards it silently. No error goes back to the sender.', '{dst} khớp với {route}: {name} lặng lẽ huỷ gói tin. Không có lỗi nào được báo về bên gửi.', { dst: formatIp(packet.dst), route: route.text, name: current.def.label }));
      }

      if (arrivedOn) {
        // As in ip_forward(): the route was resolved on input; now the TTL, then the FORWARD hook.
        if (packet.ttl <= 1) {
          const result = stop('ttl-exceeded', 'dropped', say('The TTL has reached {ttl}: {name} may not forward it again. It discards the packet.', 'TTL đã còn {ttl}: {name} không được chuyển tiếp nó thêm nữa. Gói tin bị huỷ.', { ttl: packet.ttl, name: current.def.label }));
          const icmp = icmpError(here, packet, 11, 0, undefined, arrivedOn.ip);
          return { ...result, ...(icmp ? { icmp } : {}) };
        }
        // A routing loop: after the third visit, skip the identical laps arithmetically.
        const seen = visits.get(here) ?? [];
        seen.push({ ttl: packet.ttl, at: builder.now });
        visits.set(here, seen);
        if (seen.length === 3) {
          const [, previous, latest] = seen;
          const perLap = previous && latest ? previous.ttl - latest.ttl : 0;
          const lapTime = previous && latest ? latest.at - previous.at : 0;
          const laps = perLap > 0 ? Math.floor((packet.ttl - 1) / perLap) - 1 : 0;
          if (laps > 0) {
            const ttl = packet.ttl - laps * perLap;
            local(here, {
              title,
              detail: say(
                'The packet is caught in a routing loop: each router sends it to the other. The same lap repeats {laps} more times, each costing {per} from the TTL ({from} → {to}).',
                'Gói tin bị kẹt trong vòng lặp định tuyến: mỗi router lại gửi nó cho router kia. Vòng lặp ấy lặp lại thêm {laps} lần nữa, mỗi lần trừ {per} vào TTL ({from} → {to}).',
                { laps, per: perLap, from: packet.ttl, to: ttl },
              ),
              status: 'error',
              wait: Math.max(0, laps * lapTime - 1),
            });
            packet = { ...packet, ttl };
            visits.clear();
          }
        }
        const verdict = filter(current, 'forward', packet);
        if (verdict && verdict.action !== 'allow') {
          const rule = ruleText(current, verdict);
          const decided = say('{name} filters forwarded traffic: {rule} says {action}.', '{name} lọc lưu lượng chuyển tiếp: {rule} quyết định {action}.', { name: current.def.label, rule, action: verdict.action.toUpperCase() });
          if (verdict.action === 'drop') return stop('filtered', 'dropped', join(decided, say('Nothing is sent back.', 'Không có gì được gửi lại.')), { verdict });
          const result = stop('rejected', 'dropped', decided, { verdict });
          const icmp = icmpError(here, packet, 3, 3, undefined, arrivedOn.ip);
          return { ...result, ...(icmp ? { icmp } : {}) };
        }
        if (verdict && explain) after.push(say('Forward chain: {rule} allows it.', 'Forward chain: {rule} cho phép.', { rule: ruleText(current, verdict) }));
        track(here, packet);
        packet = { ...packet, ttl: packet.ttl - 1 };
      } else {
        track(here, packet);
      }

      if (arrivedOn && current.def.nat && route.iface === current.def.nat.outside) {
        const translated = natOutbound(current, packet);
        if (translated) {
          packet = translated.packet;
          after.push(translated.note);
        }
      }

      const egress = current.ifaces.find((iface) => iface.name === route.iface);
      if (!egress) return stop('no-route', 'error', say('The route points at an interface that does not exist.', 'Tuyến trỏ tới một giao diện không tồn tại.'));
      const nextHop = route.via ?? packet.dst;
      const target = resolve(current, egress, nextHop);
      if (!target) {
        if (!arrivedOn) {
          return { ok: false, code: 'host-unreachable', at: here, packet };
        }
        const icmp = icmpError(here, packet, 3, 1, undefined, arrivedOn.ip);
        return { ok: false, code: 'host-unreachable', at: here, packet, ...(icmp ? { icmp } : {}) };
      }

      const routing = arrivedOn
        ? route.via !== undefined
          ? say('{name} forwards it towards {via} ({route}); TTL {before} → {after}.', '{name} chuyển tiếp gói về phía {via} ({route}); TTL {before} → {after}.', {
              name: current.def.label,
              via: formatIp(route.via),
              route: route.dest.prefix === 0 ? { en: 'default route', vi: 'tuyến mặc định' } : { en: `route ${formatCidr(route.dest)}`, vi: `tuyến ${formatCidr(route.dest)}` },
              before: packet.ttl + 1,
              after: packet.ttl,
            })
          : say('{name} hands it straight to {dst}, which is directly reachable through {iface}; TTL {before} → {after}.', '{name} giao gói thẳng tới {dst}, vốn nối trực tiếp qua {iface}; TTL {before} → {after}.', {
              name: current.def.label,
              dst: formatIp(packet.dst),
              iface: route.iface,
              before: packet.ttl + 1,
              after: packet.ttl,
            })
        : undefined;
      const detail = join(lead, ...before, routing, ...after);
      lead = undefined;
      const rendered = renderPacket(nextPacketId(), packet, egress.mac, target.iface.mac);
      target.path.forEach((step, index) => {
        const switching = index > 0;
        hop(step.from, step.to, {
          title,
          detail: switching
            ? say('{name} forwards the frame out of the port where it learned {mac}.', '{name} chuyển khung tin ra cổng nơi nó đã học được {mac}.', { name: names(step.from), mac: target.iface.mac })
            : detail.en === ''
              ? say('{name} sends it on.', '{name} gửi tiếp gói tin.', { name: names(step.from) })
              : detail,
          packet: rendered,
          duration: step.latency,
        });
      });
      current = get(target.device);
      arrivedOn = target.iface;
    }
    return stop('ttl-exceeded', 'error', say('The simulation stopped a packet that would not settle.', 'Bộ mô phỏng đã dừng một gói tin không thể kết thúc hành trình.'));
  }

  return {
    network,
    get now() {
      return builder.now;
    },
    explain,
    phase: (label) => void builder.phase(label),
    local,
    annotate: (patch) => void builder.annotate(patch),
    send,
    icmpError: (device, offending, type, code, reason) => icmpError(device, offending, type, code, reason),
    device: (id) => get(id).def,
    label: (id) => names(id),
    ip: (id) => get(id).ifaces.find((iface) => iface.ip !== undefined)?.ip ?? 0,
    owns: (id, ip) => get(id).ifaces.some((iface) => iface.ip === ip),
    routeTable: (id) => get(id).routes.map((route) => (route.dest.prefix === 0 && !route.blackhole ? route.text.replace(/^0\.0\.0\.0\/0/, 'default') : route.text)),
    routeGet: (id, ip) => {
      const device = get(id);
      const route = lookup(device, ip);
      if (!route) return null;
      return { route: route.text, blackhole: route.blackhole, ...(route.via !== undefined ? { via: route.via } : {}), ...(route.iface ? { iface: route.iface } : {}) };
    },
    counters: (device, chain) => {
      const rules = get(device).def.firewall?.[chain]?.rules ?? [];
      return {
        rules: rules.map((_, index) => counters.get(`${device}:${chain}:${index}`) ?? { packets: 0, bytes: 0 }),
        policy: counters.get(`${device}:${chain}:policy`) ?? { packets: 0, bytes: 0 },
      };
    },
    natTable: () => nat.map(({ device, proto, inside, outside, remote }) => ({ device, proto, inside, outside, remote })),
    build: (outcome, facts) => builder.build(outcome, facts),
  };
}
