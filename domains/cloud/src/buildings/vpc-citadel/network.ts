import { L, same, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type Packet, type StatePanel, type StepStatus, type Trace, type TraceBuilder, type TraceLink, type TraceNode, type TraceOutcome } from '@techverse/lab-engine';
import { say } from '../../text';

/**
 * A small, deterministic model of one VPC, faithful to how AWS forwards a
 * packet:
 *
 * - every subnet uses one route table, and the most specific matching route
 *   wins; the `local` route covers the whole VPC;
 * - a network ACL is checked whenever a packet crosses a subnet boundary, in
 *   both directions, rule by rule in number order, with an implicit deny at
 *   the end; it is stateless, so replies need their own rules;
 * - a security group is checked when a new connection arrives at an
 *   interface; it holds allow rules only and is stateful, so replies always
 *   pass (outbound is left at the AWS default: allow all);
 * - the internet gateway translates between an interface's public IPv4
 *   address and its private one, and drops traffic from interfaces that have
 *   none;
 * - a NAT gateway rewrites the source of outbound connections and then uses
 *   the route table of the subnet it lives in. It has no security group.
 *
 * All traffic in the model is TCP. Every packet between two nodes of the VPC
 * passes through the implied VPC router, which is where routes and network
 * ACLs are applied.
 */

// --- Addresses ------------------------------------------------------------------

export interface Cidr {
  base: number;
  bits: number;
  mask: number;
}

export function parseIp(text: string): number | undefined {
  const match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(text.trim());
  if (!match) return undefined;
  const parts = match.slice(1).map(Number);
  if (parts.some((part) => part > 255)) return undefined;
  return parts.reduce((value, part) => value * 256 + part, 0);
}

export function parseCidr(text: string): Cidr | undefined {
  const trimmed = text.trim();
  const [address = '', bitsText = '32', extra] = trimmed.split('/');
  if (extra !== undefined || !/^\d{1,2}$/.test(bitsText)) return undefined;
  const ip = parseIp(address);
  const bits = Number(bitsText);
  if (ip === undefined || bits > 32) return undefined;
  const mask = bits === 0 ? 0 : (0xffffffff << (32 - bits)) >>> 0;
  return { base: (ip & mask) >>> 0, bits, mask };
}

export function inCidr(ip: string, cidr: string): boolean {
  const address = parseIp(ip);
  const block = parseCidr(cidr);
  if (address === undefined || !block) return false;
  return ((address & block.mask) >>> 0) === block.base;
}

export interface PortRange {
  from: number;
  to: number;
}

export const ALL_PORTS: PortRange = { from: 0, to: 65535 };

/** `443`, `1024-65535`, or `all`. */
export function parsePorts(text: string): PortRange | undefined {
  const trimmed = text.trim().toLowerCase();
  if (trimmed === 'all' || trimmed === 'any' || trimmed === '*') return ALL_PORTS;
  const match = /^(\d{1,5})(?:\s*-\s*(\d{1,5}))?$/.exec(trimmed);
  if (!match) return undefined;
  const from = Number(match[1]);
  const to = match[2] === undefined ? from : Number(match[2]);
  if (from > 65535 || to > 65535 || from > to) return undefined;
  return { from, to };
}

export function portsText(range: PortRange): string {
  if (range.from === 0 && range.to === 65535) return 'all';
  return range.from === range.to ? String(range.from) : `${range.from}-${range.to}`;
}

const inRange = (port: number, range: PortRange) => port >= range.from && port <= range.to;

// --- The network ----------------------------------------------------------------

export interface NaclRule {
  number: number;
  direction: 'in' | 'out';
  ports: PortRange;
  /** Source for inbound rules, destination for outbound rules. */
  cidr: string;
  action: 'allow' | 'deny';
}

export interface Nacl {
  id: string;
  rules: NaclRule[];
}

export interface Route {
  destination: string;
  /** `local`, the internet gateway id or a NAT gateway id. */
  target: string;
}

export interface Subnet {
  id: string;
  name: string;
  cidr: string;
  routeTable: string;
  routes: Route[];
  nacl: Nacl;
}

export interface SgRule {
  ports: PortRange;
  source: string;
}

export interface SecurityGroup {
  id: string;
  name: string;
  inbound: SgRule[];
}

export interface Host {
  node: string;
  kind: 'instance' | 'nat';
  /** The resource id shown in diagnostics: an instance id or a NAT gateway id. */
  resource: string;
  ip: string;
  subnet: string;
  publicIp?: string;
  /** Instances only; NAT gateways have no security group. */
  sg?: SecurityGroup;
  listens: number[];
  label: LocalizedText;
  position: { x: number; y: number };
}

export interface External {
  node: string;
  ip: string;
  listens: number[];
  label: LocalizedText;
  name?: string;
  position: { x: number; y: number };
}

export interface VpcNetwork {
  id: string;
  title: LocalizedText;
  vpcId: string;
  cidr: string;
  igw: string;
  subnets: Subnet[];
  hosts: Host[];
  externals: External[];
  lanes?: string[];
}

export const DEFAULT_NACL_RULES: NaclRule[] = [
  { number: 100, direction: 'in', ports: ALL_PORTS, cidr: '0.0.0.0/0', action: 'allow' },
  { number: 100, direction: 'out', ports: ALL_PORTS, cidr: '0.0.0.0/0', action: 'allow' },
];

export function routeLookup(subnet: Subnet, ip: string): Route | undefined {
  let best: Route | undefined;
  let bestBits = -1;
  for (const route of subnet.routes) {
    const block = parseCidr(route.destination);
    if (block && inCidr(ip, route.destination) && block.bits > bestBits) {
      best = route;
      bestBits = block.bits;
    }
  }
  return best;
}

export interface NaclVerdict {
  allowed: boolean;
  rule?: NaclRule;
}

export function naclCheck(nacl: Nacl, direction: 'in' | 'out', remoteIp: string, port: number): NaclVerdict {
  const rules = nacl.rules.filter((rule) => rule.direction === direction).sort((a, b) => a.number - b.number);
  const rule = rules.find((candidate) => inRange(port, candidate.ports) && inCidr(remoteIp, candidate.cidr));
  return rule ? { allowed: rule.action === 'allow', rule } : { allowed: false };
}

export function sgAllows(sg: SecurityGroup, sourceIp: string, port: number): SgRule | undefined {
  return sg.inbound.find((rule) => inRange(port, rule.ports) && inCidr(sourceIp, rule.source));
}

// --- Simulation -----------------------------------------------------------------

const ROUTER = 'router';
const NET_INTERNET = 18;
const NET_VPC = 1;
export const CONNECT_TIMEOUT_MS = 10_000;

interface Pkt {
  src: string;
  dst: string;
  sport: number;
  dport: number;
  flags: 'SYN' | 'SYN, ACK';
  reply: boolean;
}

export type DropCode = 'no-route' | 'nacl' | 'sg' | 'no-public-ip' | 'nat-loop' | 'no-host' | 'no-translation';

export interface Drop {
  code: DropCode;
  /** The resource that discarded the packet: an ACL, a security group, a route table, the gateway. */
  component: string;
  packet: 'SYN' | 'SYN, ACK';
}

export interface Sim {
  readonly net: VpcNetwork;
  readonly t: TraceBuilder;
  /** Components a packet passed through, in order: what a reachability analysis lists. */
  readonly path: string[];
  natPorts: Map<number, { ip: string; port: number }>;
  nextNatPort: number;
}

export function createSim(net: VpcNetwork): Sim {
  const nodes: TraceNode[] = [
    ...net.externals.map((external): TraceNode => ({ id: external.node, kind: 'client', label: external.label, caption: external.name ? `${external.name} · ${external.ip}` : external.ip, position: external.position })),
    { id: 'igw', kind: 'router', label: same('Internet gateway'), caption: net.igw, position: { x: 220, y: 160 } },
    { id: ROUTER, kind: 'router', label: L('VPC router', 'Router của VPC'), caption: `${net.vpcId} · ${net.cidr}`, position: { x: 440, y: 160 } },
    ...net.hosts.map((host): TraceNode => {
      const subnet = subnetOf(net, host);
      return {
        id: host.node,
        kind: host.kind === 'nat' ? 'nat' : 'server',
        label: host.label,
        caption: `${host.ip}${host.publicIp ? ` / ${host.publicIp}` : ''} · ${subnet.name} ${subnet.cidr}`,
        position: host.position,
      };
    }),
  ];
  const links: TraceLink[] = [
    ...net.externals.map((external): TraceLink => ({ id: `${external.node}-igw`, a: external.node, b: 'igw', label: 'internet' })),
    { id: 'igw-router', a: 'igw', b: ROUTER },
    ...net.hosts.map((host): TraceLink => ({ id: `router-${host.node}`, a: ROUTER, b: host.node, label: subnetOf(net, host).name })),
  ];
  const t = traceBuilder({ id: net.id, title: net.title, nodes, links, ...(net.lanes ? { lanes: net.lanes } : {}) });
  return { net, t, path: [], natPorts: new Map(), nextNatPort: 41870 };
}

export function subnetOf(net: VpcNetwork, host: Host): Subnet {
  const subnet = net.subnets.find((candidate) => candidate.id === host.subnet);
  if (!subnet) throw new Error(`${net.id}: host ${host.node} is in unknown subnet ${host.subnet}`);
  return subnet;
}

export function nodeIp(net: VpcNetwork, node: string): string {
  const found = net.hosts.find((host) => host.node === node) ?? net.externals.find((external) => external.node === node);
  if (!found) throw new Error(`${net.id}: unknown node ${node}`);
  return found.ip;
}

function packet(pkt: Pkt, note?: LocalizedText): Packet {
  return {
    id: `${pkt.src}:${pkt.sport}>${pkt.dst}:${pkt.dport}:${pkt.flags}`,
    summary: `${pkt.src}:${pkt.sport} → ${pkt.dst}:${pkt.dport} [${pkt.flags}]`,
    tone: 'tcp',
    layers: [
      {
        name: 'TCP',
        summary: `${pkt.sport} → ${pkt.dport} [${pkt.flags}]`,
        fields: [
          { name: 'Source port', value: String(pkt.sport) },
          { name: 'Destination port', value: String(pkt.dport) },
          { name: 'Flags', value: pkt.flags },
        ],
      },
      {
        name: 'IPv4',
        summary: `${pkt.src} → ${pkt.dst}`,
        fields: [
          { name: 'Source', value: pkt.src, ...(note ? { note } : {}) },
          { name: 'Destination', value: pkt.dst },
        ],
      },
    ],
  };
}

// --- State panels ---------------------------------------------------------------

const matchedBy = (text: string) => L(`${text} ← match`, `${text} ← khớp`);

export function routePanel(subnet: Subnet, matched?: Route): StatePanel {
  return {
    id: `routes-${subnet.routeTable}`,
    nodeId: ROUTER,
    title: say('Route table {rt} ({name})', 'Bảng định tuyến {rt} ({name})', { rt: subnet.routeTable, name: subnet.name }),
    rows: [
      ...subnet.routes.map((route) => ({ label: route.destination, value: route === matched ? matchedBy(route.target) : route.target, changed: route === matched })),
      ...(matched ? [] : [{ label: L('no match', 'không khớp'), value: 'drop', changed: true }]),
    ],
  };
}

export function naclRuleText(rule: NaclRule): LocalizedText {
  const text = (preposition: string) => `#${rule.number} ${rule.direction === 'in' ? 'in ' : 'out'} tcp ${portsText(rule.ports)} ${preposition} ${rule.cidr}`;
  return rule.direction === 'in' ? L(text('from'), text('từ')) : L(text('to'), text('tới'));
}

function naclPanel(subnet: Subnet, direction: 'in' | 'out', verdict: NaclVerdict): StatePanel {
  const rules = subnet.nacl.rules.filter((rule) => rule.direction === direction).sort((a, b) => a.number - b.number);
  return {
    id: `nacl-${subnet.nacl.id}-${direction}`,
    nodeId: ROUTER,
    title: direction === 'in'
      ? say('Network ACL {acl}: inbound to {name}', 'Network ACL {acl}: inbound vào {name}', { acl: subnet.nacl.id, name: subnet.name })
      : say('Network ACL {acl}: outbound from {name}', 'Network ACL {acl}: outbound ra khỏi {name}', { acl: subnet.nacl.id, name: subnet.name }),
    rows: [
      ...rules.map((rule) => ({ label: naclRuleText(rule), value: rule === verdict.rule ? matchedBy(rule.action.toUpperCase()) : rule.action.toUpperCase(), changed: rule === verdict.rule })),
      { label: L('* all', '* tất cả'), value: verdict.rule ? 'DENY' : matchedBy('DENY'), changed: !verdict.rule },
    ],
  };
}

function sgPanel(sg: SecurityGroup, matched: SgRule | undefined, nodeId: string): StatePanel {
  return {
    id: `sg-${sg.id}`,
    nodeId,
    title: say('Security group {name} ({id}): inbound', 'Security group {name} ({id}): inbound', { name: sg.name, id: sg.id }),
    rows: [
      ...sg.inbound.map((rule) => ({ label: L(`tcp ${portsText(rule.ports)} from ${rule.source}`, `tcp ${portsText(rule.ports)} từ ${rule.source}`), value: rule === matched ? matchedBy('ALLOW') : 'ALLOW', changed: rule === matched })),
      { label: L('anything else', 'mọi thứ khác'), value: matched ? 'drop' : L('drop ← no rule matched', 'drop ← không luật nào khớp'), changed: !matched },
    ],
  };
}

// --- Walking one packet -----------------------------------------------------------

type Walk = { delivered: true; node: string; pkt: Pkt } | { delivered: false; drop: Drop };

const describePkt = (pkt: Pkt) => `${pkt.src}:${pkt.sport} → ${pkt.dst}:${pkt.dport}`;

function dropAt(sim: Sim, node: string, pkt: Pkt, code: DropCode, component: string, title: LocalizedText, detail: LocalizedText, state?: StatePanel[]): Walk {
  sim.t.local(node, { status: 'dropped', title, detail, ...(state ? { state } : {}) });
  sim.path.push(`${component} ✗`);
  return { delivered: false, drop: { code, component, packet: pkt.flags } };
}

interface Crossing {
  subnet: Subnet;
  direction: 'in' | 'out';
  remote: string;
}

/** The checks the VPC router applies to one packet: the route, then each ACL boundary crossed. */
function routerChecks(sim: Sim, pkt: Pkt, routeSubnet: Subnet | undefined, matched: Route | undefined, crossings: Crossing[], explain: LocalizedText): Walk | undefined {
  const state: StatePanel[] = [];
  if (routeSubnet) {
    state.push(routePanel(routeSubnet, matched));
    sim.path.push(`${routeSubnet.routeTable}: ${matched ? `${matched.destination} → ${matched.target}` : 'no route'}`);
  }
  for (const crossing of crossings) {
    const verdict = naclCheck(crossing.subnet.nacl, crossing.direction, crossing.remote, pkt.dport);
    state.push(naclPanel(crossing.subnet, crossing.direction, verdict));
    if (!verdict.allowed) {
      const rule = verdict.rule ? `#${verdict.rule.number}` : '*';
      return dropAt(
        sim,
        ROUTER,
        pkt,
        'nacl',
        `${crossing.subnet.nacl.id} ${crossing.direction}bound`,
        say('Network ACL {acl} denies ({dir})', 'Network ACL {acl} chặn ({dir})', { acl: crossing.subnet.nacl.id, dir: crossing.direction === 'in' ? 'inbound' : 'outbound' }),
        say(
          '{explain} The packet crosses into or out of {name}, so its network ACL is checked. Rule {rule} decides: deny. ACLs are stateless: they do not know this packet belongs to a connection, they only see TCP port {port} and the address {remote}.',
          '{explain} Gói tin đi vào hoặc ra khỏi {name}, nên network ACL của subnet đó được kiểm tra. Luật {rule} quyết định: chặn. ACL là stateless: nó không biết gói này thuộc về một kết nối, nó chỉ thấy cổng TCP {port} và địa chỉ {remote}.',
          { explain, name: crossing.subnet.name, rule, port: pkt.dport, remote: crossing.remote },
        ),
        state,
      );
    }
    sim.path.push(`${crossing.subnet.nacl.id} ${crossing.direction}bound #${verdict.rule?.number ?? '*'}`);
  }
  if (routeSubnet && !matched) {
    return dropAt(
      sim,
      ROUTER,
      pkt,
      'no-route',
      routeSubnet.routeTable,
      L('No route', 'Không có tuyến'),
      say('{explain} No route in {rt} covers {dst}, so the VPC router has nowhere to send the packet and discards it. Nothing tells the sender.', '{explain} Không tuyến nào trong {rt} bao được {dst}, nên router của VPC không có chỗ nào để gửi gói tin và bỏ nó đi. Không ai báo cho bên gửi biết.', { explain, rt: routeSubnet.routeTable, dst: pkt.dst }),
      state,
    );
  }
  sim.t.local(ROUTER, {
    title: matched ? say('Route {dest} → {target}', 'Tuyến {dest} → {target}', { dest: matched.destination, target: matched.target }) : L('ACL check', 'Kiểm tra ACL'),
    detail: crossings.length > 0
      ? say('{explain} Every network ACL on the way allows it.', '{explain} Mọi network ACL trên đường đều cho qua.', { explain })
      : say('{explain} The packet stays inside one subnet, so no network ACL applies.', '{explain} Gói tin ở trong cùng một subnet, nên không network ACL nào được áp dụng.', { explain }),
    state,
  });
  return undefined;
}

function arriveAtInstance(sim: Sim, host: Host, pkt: Pkt): Walk {
  if (pkt.reply) {
    sim.t.local(host.node, {
      title: L('Tracked reply', 'Gói trả lời được theo dõi'),
      detail: say(
        '{sg} remembers the connection this {flags} belongs to, so it lets it in without looking at any inbound rule. That is what stateful means.',
        '{sg} nhớ kết nối mà gói {flags} này thuộc về, nên cho nó vào mà không cần xét luật inbound nào. Stateful nghĩa là như vậy.',
        { sg: host.sg?.name ?? host.resource, flags: pkt.flags },
      ),
    });
    sim.path.push(`${host.sg?.id ?? host.resource} (tracked)`);
    return { delivered: true, node: host.node, pkt };
  }
  const sg = host.sg;
  const matched = sg ? sgAllows(sg, pkt.src, pkt.dport) : undefined;
  if (sg && !matched) {
    return dropAt(
      sim,
      host.node,
      pkt,
      'sg',
      sg.id,
      say('{sg}: no rule allows it', '{sg}: không luật nào cho phép', { sg: sg.name }),
      say(
        'No inbound rule of {sg} allows TCP {port} from {src}. A security group has no deny rules: whatever is not allowed is dropped, silently.',
        'Không luật inbound nào của {sg} cho phép TCP {port} từ {src}. Security group không có luật chặn: thứ gì không được cho phép thì bị drop, trong im lặng.',
        { sg: sg.name, port: pkt.dport, src: pkt.src },
      ),
      [sgPanel(sg, undefined, host.node)],
    );
  }
  if (sg && matched) {
    sim.t.local(host.node, {
      title: say('{sg} allows TCP {port}', '{sg} cho phép TCP {port}', { sg: sg.name, port: pkt.dport }),
      detail: say('An inbound rule matches, and {sg} starts tracking the connection so that its replies can leave.', 'Một luật inbound khớp, và {sg} bắt đầu theo dõi kết nối để các gói trả lời đi ra được.', { sg: sg.name }),
      state: [sgPanel(sg, matched, host.node)],
    });
    sim.path.push(`${sg.id} inbound`);
  }
  sim.path.push(`${host.resource} (${host.ip}:${pkt.dport})`);
  return { delivered: true, node: host.node, pkt };
}

function natTranslate(sim: Sim, nat: Host, pkt: Pkt): { pkt: Pkt } | { drop: Walk } {
  sim.path.push(nat.resource);
  if (pkt.dst === nat.ip) {
    const original = sim.natPorts.get(pkt.dport);
    if (!original) {
      return { drop: dropAt(sim, nat.node, pkt, 'no-translation', nat.resource, L('No translation', 'Không có bản dịch'), say('Nothing in the translation table matches port {port}, so the NAT gateway drops the packet.', 'Không mục nào trong bảng dịch khớp với cổng {port}, nên NAT gateway drop gói tin.', { port: pkt.dport })) };
    }
    const next = { ...pkt, dst: original.ip, dport: original.port };
    sim.t.local(nat.node, {
      title: L('Translate back', 'Dịch ngược lại'),
      detail: say('The reply is addressed to the NAT gateway\'s port {port}. Its translation table says that port belongs to {ip}:{orig}, so it rewrites the destination and sends the reply on.', 'Gói trả lời được gửi tới cổng {port} của NAT gateway. Bảng dịch cho biết cổng đó thuộc về {ip}:{orig}, nên nó viết lại đích và chuyển gói đi tiếp.', { port: pkt.dport, ip: original.ip, orig: original.port }),
    });
    return { pkt: next };
  }
  const port = sim.nextNatPort;
  sim.nextNatPort += 1;
  sim.natPorts.set(port, { ip: pkt.src, port: pkt.sport });
  sim.t.local(nat.node, {
    title: L('Source NAT', 'NAT địa chỉ nguồn'),
    detail: say(
      'The NAT gateway replaces the source {src}:{sport} with its own address {ip}:{port} and remembers the mapping. From here on it forwards the packet like any other interface in {subnet}, using that subnet\'s route table.',
      'NAT gateway thay nguồn {src}:{sport} bằng địa chỉ của chính nó {ip}:{port} và ghi nhớ ánh xạ đó. Từ đây nó chuyển tiếp gói tin như mọi interface khác trong {subnet}, theo bảng định tuyến của subnet đó.',
      { src: pkt.src, sport: pkt.sport, ip: nat.ip, port, subnet: subnetOf(sim.net, nat).name },
    ),
    state: [{ id: `nat-${nat.resource}`, nodeId: nat.node, title: say('{nat}: translations', '{nat}: bảng dịch', { nat: nat.resource }), rows: [...sim.natPorts.entries()].map(([natPort, original]) => ({ label: `${nat.ip}:${natPort}`, value: `${original.ip}:${original.port}`, changed: natPort === port })) }],
  });
  return { pkt: { ...pkt, src: nat.ip, sport: port } };
}

/** Sends one packet from a node and follows it until it is delivered or dropped. */
function send(sim: Sim, from: string, initial: Pkt, explain: LocalizedText): Walk {
  const net = sim.net;
  let at = from;
  let pkt = initial;
  for (let guard = 0; guard < 6; guard++) {
    const external = net.externals.find((candidate) => candidate.node === at);
    if (external) {
      sim.t.hop(external.node, 'igw', { duration: NET_INTERNET, title: same(pkt.flags), detail: say('{explain} The packet crosses the internet to the VPC\'s internet gateway.', '{explain} Gói tin đi qua Internet tới internet gateway của VPC.', { explain }), packet: packet(pkt) });
      const target = net.hosts.find((host) => host.publicIp === pkt.dst);
      if (!target) {
        return dropAt(sim, 'igw', pkt, 'no-host', net.igw, L('Unknown address', 'Địa chỉ không xác định'), say('No interface in the VPC holds the public address {dst}.', 'Không interface nào trong VPC giữ địa chỉ public {dst}.', { dst: pkt.dst }));
      }
      sim.path.push(`${net.igw}: ${pkt.dst} → ${target.ip}`);
      pkt = { ...pkt, dst: target.ip };
      sim.t.local('igw', { title: L('Public to private', 'Public sang private'), detail: say('The internet gateway maps the public address {pub} to the interface\'s private address {ip}. Instances never see their public address on the wire.', 'Internet gateway ánh xạ địa chỉ public {pub} sang địa chỉ private {ip} của interface. Instance không bao giờ thấy địa chỉ public của nó trên đường truyền.', { pub: target.publicIp ?? '', ip: target.ip }) });
      sim.t.hop('igw', ROUTER, { duration: NET_VPC, title: same(pkt.flags), detail: L('Into the VPC router.', 'Vào router của VPC.'), packet: packet(pkt) });
      const blocked = routerChecks(sim, pkt, undefined, undefined, [{ subnet: subnetOf(net, target), direction: 'in', remote: pkt.src }], L('Inbound from the internet.', 'Inbound từ Internet.'));
      if (blocked) return blocked;
      sim.t.hop(ROUTER, target.node, { duration: NET_VPC, title: same(pkt.flags), detail: say('Delivered to {ip}.', 'Được giao tới {ip}.', { ip: target.ip }), packet: packet(pkt) });
      if (target.kind === 'instance') return arriveAtInstance(sim, target, pkt);
      const translated = natTranslate(sim, target, pkt);
      if ('drop' in translated) return translated.drop;
      pkt = translated.pkt;
      at = target.node;
      continue;
    }

    const host = net.hosts.find((candidate) => candidate.node === at);
    if (!host) throw new Error(`${net.id}: unknown node ${at}`);
    const subnet = subnetOf(net, host);
    sim.t.hop(host.node, ROUTER, { duration: NET_VPC, title: same(pkt.flags), detail: say('{explain} {src} hands the packet to the VPC router.', '{explain} {src} giao gói tin cho router của VPC.', { explain, src: host.ip }), packet: packet(pkt) });
    const route = routeLookup(subnet, pkt.dst);
    const lookup = say('{dst} is looked up in {rt}, the route table of {name}; the most specific route wins.', '{dst} được tra trong {rt}, bảng định tuyến của {name}; tuyến cụ thể nhất sẽ thắng.', { dst: pkt.dst, rt: subnet.routeTable, name: subnet.name });

    if (!route) return routerChecks(sim, pkt, subnet, undefined, [], lookup) ?? { delivered: false, drop: { code: 'no-route', component: subnet.routeTable, packet: pkt.flags } };

    if (route.target === 'local') {
      const dest = net.hosts.find((candidate) => candidate.ip === pkt.dst);
      if (!dest) return dropAt(sim, ROUTER, pkt, 'no-host', subnet.routeTable, L('No such address', 'Không có địa chỉ này'), say('Nothing in the VPC holds {dst}.', 'Không thứ gì trong VPC giữ địa chỉ {dst}.', { dst: pkt.dst }));
      const destSubnet = subnetOf(net, dest);
      const crossings: Crossing[] = destSubnet.id === subnet.id ? [] : [
        { subnet, direction: 'out', remote: pkt.dst },
        { subnet: destSubnet, direction: 'in', remote: pkt.src },
      ];
      const blocked = routerChecks(sim, pkt, subnet, route, crossings, lookup);
      if (blocked) return blocked;
      sim.t.hop(ROUTER, dest.node, { duration: NET_VPC, title: same(pkt.flags), detail: say('Delivered to {ip}.', 'Được giao tới {ip}.', { ip: dest.ip }), packet: packet(pkt) });
      if (dest.kind === 'instance') return arriveAtInstance(sim, dest, pkt);
      const translated = natTranslate(sim, dest, pkt);
      if ('drop' in translated) return translated.drop;
      pkt = translated.pkt;
      at = dest.node;
      continue;
    }

    if (route.target === net.igw) {
      const blocked = routerChecks(sim, pkt, subnet, route, [{ subnet, direction: 'out', remote: pkt.dst }], lookup);
      if (blocked) return blocked;
      sim.t.hop(ROUTER, 'igw', { duration: NET_VPC, title: same(pkt.flags), detail: L('Out to the internet gateway.', 'Ra internet gateway.'), packet: packet(pkt) });
      if (!host.publicIp) {
        return dropAt(
          sim,
          'igw',
          pkt,
          'no-public-ip',
          net.igw,
          L('No public address', 'Không có địa chỉ public'),
          say('The internet gateway only translates for interfaces that have a public IPv4 address. {ip} has none, so a packet from it can never be answered on the internet, and the gateway drops it.', 'Internet gateway chỉ dịch địa chỉ cho những interface có địa chỉ IPv4 public. {ip} không có, nên gói tin từ nó không bao giờ được trả lời trên Internet, và gateway drop nó.', { ip: host.ip }),
        );
      }
      sim.path.push(`${net.igw}: ${pkt.src} → ${host.publicIp}`);
      pkt = { ...pkt, src: host.publicIp };
      const dest = net.externals.find((candidate) => candidate.ip === pkt.dst);
      sim.t.local('igw', { title: L('Private to public', 'Private sang public'), detail: say('The internet gateway rewrites the source {ip} to its public address {pub}.', 'Internet gateway viết lại nguồn {ip} thành địa chỉ public {pub}.', { ip: host.ip, pub: host.publicIp }) });
      if (!dest) return dropAt(sim, 'igw', pkt, 'no-host', net.igw, L('Nobody answers', 'Không ai trả lời'), say('Nothing on the internet answers at {dst}.', 'Không gì trên Internet trả lời tại {dst}.', { dst: pkt.dst }));
      sim.t.hop('igw', dest.node, { duration: NET_INTERNET, title: same(pkt.flags), detail: say('Across the internet to {dst}.', 'Qua Internet tới {dst}.', { dst: dest.name ?? dest.ip }), packet: packet(pkt) });
      sim.path.push(`${dest.name ?? dest.ip} (${dest.ip}:${pkt.dport})`);
      return { delivered: true, node: dest.node, pkt };
    }

    const nat = net.hosts.find((candidate) => candidate.kind === 'nat' && candidate.resource === route.target);
    if (!nat) return dropAt(sim, ROUTER, pkt, 'no-route', subnet.routeTable, L('Blackhole route', 'Tuyến blackhole'), say('{rt} points {dest} at {target}, which does not exist. The route is a blackhole.', '{rt} trỏ {dest} tới {target}, thứ không tồn tại. Tuyến này là blackhole.', { rt: subnet.routeTable, dest: route.destination, target: route.target }));
    if (nat.node === host.node) {
      return dropAt(
        sim,
        ROUTER,
        pkt,
        'nat-loop',
        subnet.routeTable,
        L('Route points back at the NAT gateway', 'Tuyến trỏ ngược về NAT gateway'),
        say('The packet comes from {nat} itself, and {rt} sends {dest} straight back to {nat}. A NAT gateway cannot forward through itself, so the packet never leaves the VPC.', 'Gói tin đến từ chính {nat}, và {rt} lại gửi {dest} ngay về {nat}. NAT gateway không thể chuyển tiếp qua chính nó, nên gói tin không bao giờ ra khỏi VPC.', { nat: nat.resource, rt: subnet.routeTable, dest: route.destination }),
        [routePanel(subnet, route)],
      );
    }
    const natSubnet = subnetOf(net, nat);
    const crossings: Crossing[] = natSubnet.id === subnet.id ? [] : [
      { subnet, direction: 'out', remote: pkt.dst },
      { subnet: natSubnet, direction: 'in', remote: pkt.src },
    ];
    const blocked = routerChecks(sim, pkt, subnet, route, crossings, lookup);
    if (blocked) return blocked;
    sim.t.hop(ROUTER, nat.node, { duration: NET_VPC, title: same(pkt.flags), detail: say('To the NAT gateway {nat}.', 'Tới NAT gateway {nat}.', { nat: nat.resource }), packet: packet(pkt) });
    const translated = natTranslate(sim, nat, pkt);
    if ('drop' in translated) return translated.drop;
    pkt = translated.pkt;
    at = nat.node;
  }
  throw new Error(`${net.id}: packet ${describePkt(initial)} loops`);
}

// --- A TCP connection ----------------------------------------------------------------

export type ConnectStatus = 'established' | 'timeout';

export interface ConnectResult {
  status: ConnectStatus;
  drop?: Drop;
  elapsed: number;
}

export interface ConnectRequest {
  from: string;
  /** The address the client dials. */
  to: string;
  port: number;
  clientPort: number;
  detail?: LocalizedText;
}

/** A SYN and its SYN-ACK. If either is lost the client retransmits and gives up after its connect timeout. */
export function connect(sim: Sim, request: ConnectRequest): ConnectResult {
  const start = sim.t.now;
  const fromIp = nodeIp(sim.net, request.from);
  const syn: Pkt = { src: fromIp, dst: request.to, sport: request.clientPort, dport: request.port, flags: 'SYN', reply: false };
  const first = send(sim, request.from, syn, request.detail ?? say('{from} opens a TCP connection to {to}:{port}.', '{from} mở một kết nối TCP tới {to}:{port}.', { from: fromIp, to: request.to, port: request.port }));
  const giveUp = (drop: Drop): ConnectResult => {
    sim.t.local(request.from, {
      wait: Math.max(0, start + CONNECT_TIMEOUT_MS - sim.t.now - 1),
      status: 'error',
      title: L('Connection timed out', 'Kết nối hết thời gian chờ'),
      detail: drop.packet === 'SYN'
        ? L('No answer came back. The client retransmitted its SYN at 1, 3 and 7 seconds and gave up after 10. A dropped packet produces no error, only silence.', 'Không có hồi âm nào. Client gửi lại SYN ở giây thứ 1, 3 và 7 rồi bỏ cuộc sau 10 giây. Gói tin bị drop không tạo ra lỗi nào, chỉ có im lặng.')
        : L('The server did answer, but its SYN-ACK was lost on the way back. To the client this looks exactly like a SYN that never arrived: retransmissions, then a timeout.', 'Máy chủ có trả lời, nhưng gói SYN-ACK của nó bị mất trên đường về. Với client, điều này trông y hệt một gói SYN chưa từng tới nơi: gửi lại, rồi hết thời gian chờ.'),
    });
    return { status: 'timeout', drop, elapsed: sim.t.now - start };
  };
  if (!first.delivered) return giveUp(first.drop);
  const synAck: Pkt = { src: first.pkt.dst, dst: first.pkt.src, sport: first.pkt.dport, dport: first.pkt.sport, flags: 'SYN, ACK', reply: true };
  const second = send(sim, first.node, synAck, L('The server answers with SYN-ACK, back to the address the SYN came from.', 'Máy chủ trả lời bằng SYN-ACK, gửi về đúng địa chỉ mà gói SYN đến từ đó.'));
  if (!second.delivered) return giveUp(second.drop);
  if (second.node !== request.from) throw new Error(`${sim.net.id}: SYN-ACK arrived at ${second.node}, not ${request.from}`);
  sim.t.local(request.from, {
    status: 'success',
    title: L('Connected', 'Đã kết nối'),
    detail: say('The SYN-ACK arrives from {to}:{port}, the address the client dialled. The client sends the final ACK and the connection is open.', 'Gói SYN-ACK đến từ {to}:{port}, đúng địa chỉ client đã gọi. Client gửi ACK cuối cùng và kết nối được mở.', { to: request.to, port: request.port }),
  });
  return { status: 'established', elapsed: sim.t.now - start };
}

export function buildTrace(sim: Sim, outcome: TraceOutcome, facts?: Trace['facts']): Trace {
  return sim.t.build(outcome, facts);
}

export function stepStatus(result: ConnectResult): StepStatus {
  return result.status === 'established' ? 'success' : 'error';
}

// --- CLI-style views of the state ---------------------------------------------------------

export function describeRouteTables(net: VpcNetwork): string {
  const lines: string[] = [];
  for (const subnet of net.subnets) {
    lines.push(`ROUTETABLE  ${subnet.routeTable}  ${net.vpcId}`);
    lines.push(`  ASSOCIATION  ${subnet.id}  (${subnet.name} ${subnet.cidr})`);
    for (const route of subnet.routes) {
      lines.push(`  ROUTE  ${route.destination.padEnd(14)} ${route.target.padEnd(24)} active`);
    }
  }
  return lines.join('\n');
}

export function describeNatGateways(net: VpcNetwork): string {
  const nats = net.hosts.filter((host) => host.kind === 'nat');
  if (nats.length === 0) return 'NATGATEWAYS  (none)';
  return nats
    .map((nat) => {
      const subnet = subnetOf(net, nat);
      return [`NATGATEWAY  ${nat.resource}  available  public`, `  VpcId       ${net.vpcId}`, `  SubnetId    ${subnet.id}`, `  PrivateIp   ${nat.ip}`, `  PublicIp    ${nat.publicIp ?? '-'}`].join('\n');
    })
    .join('\n');
}

export function describeSubnets(net: VpcNetwork): string {
  return net.subnets
    .map((subnet) => `SUBNET  ${subnet.id}  ${subnet.cidr.padEnd(13)} Name=${subnet.name.padEnd(8)} RouteTable=${subnet.routeTable}  NetworkAcl=${subnet.nacl.id}`)
    .join('\n');
}

export function describeNetworkAcls(net: VpcNetwork): string {
  const seen = new Set<string>();
  const lines: string[] = [];
  for (const subnet of net.subnets) {
    if (seen.has(subnet.nacl.id)) {
      lines.push(`  ASSOCIATION  ${subnet.id}`);
      continue;
    }
    seen.add(subnet.nacl.id);
    lines.push(`NETWORKACL  ${subnet.nacl.id}`, `  ASSOCIATION  ${subnet.id}`);
    for (const direction of ['in', 'out'] as const) {
      const rules = subnet.nacl.rules.filter((rule) => rule.direction === direction).sort((a, b) => a.number - b.number);
      for (const rule of rules) lines.push(`  ENTRY  ${direction === 'in' ? 'ingress' : 'egress '}  ${String(rule.number).padStart(5)}  tcp  ${portsText(rule.ports).padEnd(11)} ${rule.cidr.padEnd(18)} ${rule.action}`);
      lines.push(`  ENTRY  ${direction === 'in' ? 'ingress' : 'egress '}      *  all  all         0.0.0.0/0          deny`);
    }
  }
  return lines.join('\n');
}

export function describeSecurityGroup(sg: SecurityGroup): string {
  return [
    `SECURITYGROUP  ${sg.id}  ${sg.name}`,
    ...sg.inbound.map((rule) => `  INGRESS  tcp  ${portsText(rule.ports).padEnd(11)} ${rule.source}`),
    '  EGRESS   all  all         0.0.0.0/0',
  ].join('\n');
}

/** What Reachability Analyzer reports for a path: the components the SYN crossed and where it stopped. */
export function reachabilityReport(sim: Sim, result: ConnectResult, source: string, destination: string): string {
  const explanation: Record<DropCode, string> = {
    'no-route': 'NO_ROUTE_TO_DESTINATION',
    nacl: 'NETWORK_ACL_DENIES',
    sg: 'SECURITY_GROUP_DENIES',
    'no-public-ip': 'IGW_REQUIRES_PUBLIC_IP',
    'nat-loop': 'NO_ROUTE_TO_DESTINATION',
    'no-host': 'DESTINATION_UNKNOWN',
    'no-translation': 'NAT_TRANSLATION_MISSING',
  };
  const lines = [`Source:       ${source}`, `Destination:  ${destination}`, `NetworkPathFound: ${result.status === 'established' ? 'true' : 'false'}`, 'Path:'];
  sim.path.forEach((component, index) => lines.push(`  ${String(index + 1).padStart(2)}. ${component}`));
  if (result.drop) lines.push('Explanations:', `  - ${explanation[result.drop.code]}  component=${result.drop.component}  packet=${result.drop.packet}`);
  return lines.join('\n');
}
