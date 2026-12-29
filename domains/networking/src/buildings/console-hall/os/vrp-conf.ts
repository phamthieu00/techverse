import { formatIp, maskOf, type Cidr, type Ip } from '../../../sim/addr';
import type { Model } from '../cli/console';
import { blankBox, blankIface, inWild, showVlans, vlansOf, type AclRule, type Address, type Box, type Distances, type Iface, type OspfIface, type RouteKind, type Vlans, type Wild } from '../net/model';
import { netOf } from '../net/routing';

/** The configuration of a Huawei device, what it means, and how it is printed. */

export interface VrpGroup {
  group: number;
  ip?: Ip;
  priority: number;
  preempt: boolean;
  tracks: { iface: string; drop: number }[];
}

export interface VrpIface {
  note?: string;
  shut: boolean;
  /** Missing on a routed port. An untouched port behaves like `hybrid` in VLAN 1. */
  l2?: { type: 'hybrid' | 'access' | 'trunk'; pvid: number; allow: Vlans };
  /** The Eth-Trunk this port belongs to. */
  trunk?: number;
  /** Of an Eth-Trunk itself. */
  mode?: 'manual' | 'lacp';
  ip?: Address;
  mtu?: number;
  tag?: number;
  dhcp?: 'interface' | 'global' | 'relay';
  relay: Ip[];
  dns: Ip[];
  excluded: [Ip, Ip][];
  filterIn?: string;
  filterOut?: string;
  nat?: string;
  ospf: { pid?: number; area?: number; cost?: number; hello?: number; dead?: number; p2p?: boolean; mtu?: boolean };
  groups: VrpGroup[];
}

export interface VrpConf {
  sysname: string;
  vlans: Record<string, string>;
  ifaces: Record<string, VrpIface>;
  routes: { net: Cidr; via?: Ip; out?: string; preference: number }[];
  ospf: Record<string, { routerId?: Ip; areas: Record<string, Wild[]>; silent: string[]; originate: 'never' | 'present' | 'always'; imports: ('static' | 'direct')[] }>;
  acls: Record<string, (AclRule & { id: number })[]>;
  pools: Record<string, { net?: Cidr; gateway?: Ip; dns: Ip[]; excluded: [Ip, Ip][] }>;
  dhcp: boolean;
  stp: { mode: 'stp' | 'rstp' | 'mstp'; priority: number };
  extra: string[];
}

/** Lower than Cisco for OSPF, and much higher for a static route. */
export const PREFERENCE: Distances = { static: 60, ospf: 10, ospfExt: 150, ebgp: 255, ibgp: 255 };

export const freshIface = (switching: boolean): VrpIface => ({ shut: false, l2: switching ? { type: 'hybrid', pvid: 1, allow: [[1, 1]] } : undefined, relay: [], dns: [], excluded: [], ospf: {}, groups: [] });

export function factory(model: Model): VrpConf {
  const isSwitch = model.role === 'switch';
  return {
    sysname: 'HUAWEI',
    vlans: { 1: '' },
    ifaces: Object.fromEntries([...(isSwitch ? [['Vlanif1', freshIface(false)] as const] : []), ...model.ports.map((port) => [port.name, freshIface(isSwitch)] as const)]),
    routes: [],
    ospf: {},
    acls: {},
    pools: {},
    dhcp: false,
    stp: { mode: 'mstp', priority: 32768 },
    extra: [],
  };
}

export const kindOf = (name: string): Iface['kind'] => (name.startsWith('Vlanif') ? 'svi' : name.startsWith('LoopBack') ? 'loopback' : name.includes('.') ? 'sub' : name.startsWith('Eth-Trunk') ? 'bundle' : 'port');

// --- Meaning -----------------------------------------------------------------------------------------

function ospfIfaces(conf: VrpConf): Record<string, OspfIface> {
  const [entry] = Object.entries(conf.ospf);
  if (!entry) return {};
  const [pid, ospf] = entry;
  const out: Record<string, OspfIface> = {};
  for (const [name, { ip, ospf: own }] of Object.entries(conf.ifaces)) {
    if (!ip) continue;
    const listed = Object.entries(ospf.areas).find(([, wilds]) => wilds.some((wild) => inWild(wild, ip.ip)))?.[0];
    const area = own.area !== undefined && own.pid === Number(pid) ? own.area : listed === undefined ? undefined : Number(listed);
    if (area === undefined) continue;
    const hello = own.hello ?? 10;
    out[name] = { area, cost: own.cost ?? 1, hello, dead: own.dead ?? hello * 4, type: own.p2p ? 'p2p' : 'broadcast', passive: name.startsWith('LoopBack') || ospf.silent.includes(name) || ospf.silent.includes('all'), mtu: own.mtu ? 'check' : 'zero' };
  }
  return out;
}

const top = (net: Cidr): Ip => net.network + 2 ** (32 - net.prefix) - 2;

export function mean(conf: VrpConf, model: Model, id: string, mac: string): Box {
  const box = blankBox(id, conf.sysname, mac, PREFERENCE);
  if (model.role === 'switch') {
    box.vlans = vlansOf(Object.keys(conf.vlans).map(Number));
    box.bridge = { priority: conf.stp.priority };
  }
  for (const [name, own] of Object.entries(conf.ifaces)) {
    const kind = kindOf(name);
    const iface = blankIface(name, kind);
    iface.enabled = !own.shut;
    iface.note = own.note;
    if (own.l2 && kind !== 'svi') {
      const { type, pvid, allow } = own.l2;
      iface.switching = { untagged: pvid, carries: type === 'trunk' ? allow : [[pvid, pvid]] };
    }
    if (kind === 'svi') iface.vlan = Number(name.slice(6));
    if (kind === 'sub') {
      iface.parent = name.split('.')[0];
      iface.tag = own.tag;
      if (own.tag === undefined) iface.enabled = false;
    }
    if (own.trunk !== undefined) {
      const bundle = `Eth-Trunk${own.trunk}`;
      iface.member = { of: bundle, mode: conf.ifaces[bundle]?.mode === 'lacp' ? 'active' : 'static' };
    }
    if (own.ip && !iface.switching) iface.ips = [own.ip];
    iface.mtu = own.mtu ?? 1500;
    iface.aclIn = own.filterIn;
    iface.aclOut = own.filterOut;
    if (conf.dhcp && own.dhcp === 'relay') iface.relay = own.relay;
    iface.shared = own.groups.flatMap((group) => (group.ip === undefined ? [] : [{ protocol: 'vrrp' as const, group: group.group, ip: group.ip, priority: group.priority, track: group.tracks, pings: true }]));
    if (conf.dhcp && own.dhcp === 'interface' && own.ip) {
      const net = netOf(own.ip);
      box.pools.push({ name, iface: name, net, first: net.network + 1, last: top(net), excluded: own.excluded, gateway: own.ip.ip, dns: own.dns });
    }
    if (own.nat !== undefined) box.nat.push({ action: 'masquerade', out: [name], acl: `nat:${own.nat}` });
    box.ifaces[name] = iface;
  }
  if (conf.dhcp) {
    // A global pool answers only where the interface was told to ask it, and relays.
    const asking = Object.keys(conf.ifaces).filter((name) => conf.ifaces[name].dhcp === 'global');
    for (const [name, { net, gateway, dns, excluded }] of Object.entries(conf.pools)) {
      if (net && asking.length > 0) box.pools.push({ name, net, first: net.network + 1, last: top(net), excluded, gateway: gateway ?? null, dns });
    }
  }
  box.routes = conf.routes.map(({ net, via, out, preference }) => ({ dst: net, via, out: out === 'NULL0' ? undefined : out, discard: out === 'NULL0', distance: preference }));
  const [ospf] = Object.values(conf.ospf);
  if (ospf) box.ospf = { routerId: ospf.routerId ?? null, ifaces: ospfIfaces(conf), originate: ospf.originate, redistribute: ospf.imports.map((source): RouteKind => (source === 'direct' ? 'connected' : 'static')) };
  for (const [name, rules] of Object.entries(conf.acls)) {
    // As a filter a list lets pass what it does not mention. As a choice of sources for NAT it does not.
    box.acls[name] = { rules, otherwise: 'permit' };
    box.acls[`nat:${name}`] = { rules, otherwise: 'deny' };
  }
  return box;
}

// --- Print ----------------------------------------------------------------------------------------------

/** `10 20 to 30` */
export const vlanList = (set: Vlans): string => showVlans(set, ' to ', ' ');
export const areaText = (area: number | string): string => formatIp(Number(area));

const PORT_NAMES: Record<number, string> = { 22: '22', 23: 'telnet', 53: 'domain', 80: 'www' };
export function ruleText({ action, proto, src, dst, port }: AclRule, id: number, basic: boolean): string {
  const side = (word: string, { net, wild }: Wild) => (wild === 0xffffffff ? '' : ` ${word} ${formatIp(net)} ${wild === 0 ? '0' : formatIp(wild)}`);
  const ports = port ? (port[0] === port[1] ? ` destination-port eq ${PORT_NAMES[port[0]] ?? port[0]}` : ` destination-port range ${port[0]} ${port[1]}`) : '';
  return `rule ${id} ${action}${basic ? '' : ` ${proto}`}${side('source', src)}${side('destination', dst)}${ports}`;
}

export const isBasic = (acl: string): boolean => Number(acl) < 3000;

export function ifaceLines(name: string, own: VrpIface): string[] {
  const kind = kindOf(name);
  const out: string[] = [];
  const add = (...lines: string[]) => out.push(...lines.map((line) => ` ${line}`));
  if (own.mtu !== undefined) add(`mtu ${own.mtu}`);
  if (own.note !== undefined) add(`description ${own.note}`);
  if (own.tag !== undefined) add(`dot1q termination vid ${own.tag}`);
  if (own.l2 && kind !== 'svi' && own.trunk === undefined) {
    const { type, pvid, allow } = own.l2;
    if (type !== 'hybrid') add(`port link-type ${type}`);
    if (type === 'access' && pvid !== 1) add(`port default vlan ${pvid}`);
    if (type === 'trunk') {
      if (pvid !== 1) add(`port trunk pvid vlan ${pvid}`);
      const beyond = allow.flatMap(([from, to]): [number, number][] => (from > 1 ? [[from, to]] : to > 1 ? [[2, to]] : []));
      if (!allow.some(([from]) => from === 1)) add('undo port trunk allow-pass vlan 1');
      if (beyond.length > 0) add(`port trunk allow-pass vlan ${vlanList(beyond)}`);
    }
  }
  if (own.mode === 'lacp') add('mode lacp');
  if (own.trunk !== undefined) add(`eth-trunk ${own.trunk}`);
  if (own.ip) add(`ip address ${formatIp(own.ip.ip)} ${formatIp(maskOf(own.ip.prefix))}`);
  for (const group of own.groups) {
    if (group.ip !== undefined) add(`vrrp vrid ${group.group} virtual-ip ${formatIp(group.ip)}`);
    if (group.priority !== 100) add(`vrrp vrid ${group.group} priority ${group.priority}`);
    if (!group.preempt) add(`vrrp vrid ${group.group} preempt-mode disable`);
    for (const { iface, drop } of group.tracks) add(`vrrp vrid ${group.group} track interface ${iface} reduced ${drop}`);
  }
  const { pid, area, cost, hello, dead, p2p, mtu } = own.ospf;
  if (cost !== undefined) add(`ospf cost ${cost}`);
  if (p2p) add('ospf network-type p2p');
  if (hello !== undefined) add(`ospf timer hello ${hello}`);
  if (dead !== undefined) add(`ospf timer dead ${dead}`);
  if (mtu) add('ospf mtu-enable');
  if (area !== undefined) add(`ospf enable ${pid} area ${areaText(area)}`);
  if (own.filterIn) add(`traffic-filter inbound acl ${own.filterIn}`);
  if (own.filterOut) add(`traffic-filter outbound acl ${own.filterOut}`);
  if (own.nat) add(`nat outbound ${own.nat}`);
  if (own.dhcp) add(`dhcp select ${own.dhcp}`);
  for (const ip of own.relay) add(`dhcp relay server-ip ${formatIp(ip)}`);
  for (const [from, to] of own.excluded) add(`dhcp server excluded-ip-address ${formatIp(from)}${from === to ? '' : ` ${formatIp(to)}`}`);
  if (own.dns.length > 0) add(`dhcp server dns-list ${own.dns.map(formatIp).join(' ')}`);
  if (own.shut) add('shutdown');
  return [`interface ${name}`, ...out];
}

const order = (name: string): number => ['svi', 'bundle', 'port', 'sub', 'loopback', 'tunnel'].indexOf(kindOf(name));

export function lines(conf: VrpConf, model: Model): string[] {
  const out: string[] = ['!Software Version V200R022C00SPC500', '#', `sysname ${conf.sysname}`, '#'];
  const block = (...text: string[]) => out.push(...text, '#');
  const vlans = vlansOf(Object.keys(conf.vlans).map(Number).filter((id) => id !== 1));
  if (vlans.length > 0) block(`vlan batch ${vlanList(vlans)}`);
  if (model.role === 'switch' && (conf.stp.mode !== 'mstp' || conf.stp.priority !== 32768)) block(...(conf.stp.mode === 'mstp' ? [] : [`stp mode ${conf.stp.mode}`]), ...(conf.stp.priority === 32768 ? [] : [`stp instance 0 priority ${conf.stp.priority}`]));
  if (conf.dhcp) block('dhcp enable');
  if (conf.extra.length > 0) block(...conf.extra);
  for (const [name, rules] of Object.entries(conf.acls)) block(`acl number ${name}`, ...rules.map((rule) => ` ${ruleText(rule, rule.id, isBasic(name))}`));
  for (const [name, { net, gateway, dns, excluded }] of Object.entries(conf.pools)) block(`ip pool ${name}`, ...(gateway === undefined ? [] : [` gateway-list ${formatIp(gateway)}`]), ...(net ? [` network ${formatIp(net.network)} mask ${formatIp(maskOf(net.prefix))}`] : []), ...excluded.map(([from, to]) => ` excluded-ip-address ${formatIp(from)}${from === to ? '' : ` ${formatIp(to)}`}`), ...(dns.length > 0 ? [` dns-list ${dns.map(formatIp).join(' ')}`] : []));
  for (const [id, note] of Object.entries(conf.vlans)) if (note) block(`vlan ${id}`, ` description ${note}`);
  for (const [name, own] of Object.entries(conf.ifaces).sort(([a], [b]) => order(a) - order(b) || a.localeCompare(b, 'en', { numeric: true }))) block(...ifaceLines(name, own));
  for (const [pid, { routerId, areas, silent, originate, imports }] of Object.entries(conf.ospf)) {
    block(
      `ospf ${pid}${routerId === undefined ? '' : ` router-id ${formatIp(routerId)}`}`,
      ...(originate === 'never' ? [] : [` default-route-advertise${originate === 'always' ? ' always' : ''}`]),
      ...imports.map((source) => ` import-route ${source}`),
      ...silent.map((name) => ` silent-interface ${name}`),
      ...Object.entries(areas).flatMap(([area, wilds]) => [` area ${areaText(area)}`, ...wilds.map(({ net, wild }) => `  network ${formatIp(net)} ${formatIp(wild)}`)]),
    );
  }
  for (const { net, via, out: iface, preference } of conf.routes) out.push(`ip route-static ${formatIp(net.network)} ${formatIp(maskOf(net.prefix))}${iface ? ` ${iface}` : ''}${via === undefined ? '' : ` ${formatIp(via)}`}${preference === 60 ? '' : ` preference ${preference}`}`);
  if (conf.routes.length > 0) out.push('#');
  return [...out, 'return'];
}
