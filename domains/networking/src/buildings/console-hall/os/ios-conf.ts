import { contains, formatIp, maskOf, parseIp, type Cidr, type Ip } from '../../../sim/addr';
import type { Model } from '../cli/console';
import { ANY, blankBox, blankIface, eachVlan, inWild, showVlans, vlansOf, ALL_VLANS, type AclRule, type Address, type Box, type Distances, type Iface, type OspfIface, type Policy, type PrefixMatch, type RouteKind, type Term, type Vlans, type Wild } from '../net/model';

/** The configuration of a Cisco device, what it means, and how it is printed. */

export interface IosGroup {
  protocol: 'vrrp' | 'hsrp';
  group: number;
  ip?: Ip;
  priority: number;
  preempt: boolean;
  tracks: { id: number; drop: number }[];
}

export interface IosIface {
  note?: string;
  shut: boolean;
  /** Missing on a routed port. */
  sw?: { mode: 'dynamic' | 'access' | 'trunk'; access: number; native: number; allowed: Vlans | null };
  channel?: { id: number; mode: 'on' | 'active' | 'passive' };
  portfast?: boolean;
  ip?: Address;
  mtu?: number;
  ipMtu?: number;
  tag?: number;
  aclIn?: string;
  aclOut?: string;
  helpers: Ip[];
  nat?: 'inside' | 'outside';
  ospf: { pid?: number; area?: number; cost?: number; hello?: number; dead?: number; p2p?: boolean; mtuIgnore?: boolean };
  groups: IosGroup[];
}

export interface IosNeighbor {
  asn: number;
  note?: string;
  source?: string;
  nextHopSelf?: boolean;
  multihop?: boolean;
  shut?: boolean;
  mapIn?: string;
  mapOut?: string;
  listIn?: string;
  listOut?: string;
  pathIn?: string;
  pathOut?: string;
}

export interface IosMapEntry {
  seq: number;
  action: 'permit' | 'deny';
  prefix?: string;
  path?: string;
  localPref?: number;
  med?: number;
  prepend?: number[];
}

export interface IosConf {
  hostname: string;
  vlans: Record<string, string>;
  ifaces: Record<string, IosIface>;
  routing: boolean;
  routes: { net: Cidr; via?: Ip; out?: string; distance: number }[];
  ospf: Record<string, { routerId?: Ip; networks: { wild: Wild; area: number }[]; passive: string[]; passiveAll: boolean; active: string[]; originate: 'never' | 'present' | 'always'; redistribute: ('static' | 'connected' | 'bgp')[] }>;
  bgp: { asn: number; routerId?: Ip; networks: Cidr[]; neighbors: Record<string, IosNeighbor>; redistribute: ('static' | 'connected' | 'ospf')[] } | null;
  acls: Record<string, { extended: boolean; rules: (AclRule & { seq: number })[] }>;
  lists: Record<string, ({ seq: number; action: 'permit' | 'deny' } & PrefixMatch)[]>;
  paths: Record<string, { action: 'permit' | 'deny'; pattern: string }[]>;
  maps: Record<string, IosMapEntry[]>;
  nat: { acl: string; iface: string }[];
  dhcp: { excluded: [Ip, Ip][]; pools: Record<string, { net?: Cidr; gateway?: Ip; dns: Ip[] }> };
  stp: { mode: 'pvst' | 'rapid-pvst' | 'mst'; priority: Record<string, number>; mst: number };
  tracks: Record<string, string>;
  /** Lines that are kept and printed, and change nothing here. */
  extra: string[];
}

export const DISTANCE: Distances = { static: 1, ospf: 110, ospfExt: 110, ebgp: 20, ibgp: 200 };

export const freshIface = (switching: boolean, shut = false): IosIface => ({ shut, sw: switching ? { mode: 'dynamic', access: 1, native: 1, allowed: null } : undefined, helpers: [], ospf: {}, groups: [] });

export function factory(model: Model): IosConf {
  const isSwitch = model.role === 'switch';
  return {
    hostname: isSwitch ? 'Switch' : 'Router',
    vlans: { 1: 'default' },
    // A new router keeps its ports closed; a new switch opens them all.
    ifaces: Object.fromEntries([...(isSwitch ? [['Vlan1', freshIface(false, true)] as const] : []), ...model.ports.map((port) => [port.name, freshIface(isSwitch, !isSwitch)] as const)]),
    routing: !isSwitch,
    routes: [],
    ospf: {},
    bgp: null,
    acls: {},
    lists: {},
    paths: {},
    maps: {},
    nat: [],
    dhcp: { excluded: [], pools: {} },
    stp: { mode: 'rapid-pvst', priority: {}, mst: 32768 },
    tracks: {},
    extra: [],
  };
}

export const isSvi = (name: string): boolean => /^Vlan\d+$/.test(name);
export const kindOf = (name: string): Iface['kind'] => (isSvi(name) ? 'svi' : name.startsWith('Loopback') ? 'loopback' : name.startsWith('Port-channel') ? (name.includes('.') ? 'sub' : 'bundle') : name.includes('.') ? 'sub' : 'port');

// --- Meaning ------------------------------------------------------------------------------------

const listTerms = (conf: IosConf, name: string): Policy[] => {
  const list = conf.lists[name];
  // A list that was never written lets everything pass.
  return list ? [{ terms: list.map((entry): Term => ({ prefixes: [entry], action: entry.action === 'permit' ? 'accept' : 'reject' })), otherwise: 'reject' }] : [];
};

const pathTerms = (conf: IosConf, name: string): Policy[] => {
  const list = conf.paths[name];
  return list ? [{ terms: [{ paths: list, action: 'accept' }], otherwise: 'reject' }] : [];
};

function mapTerms(conf: IosConf, name: string): Policy[] {
  const map = conf.maps[name];
  if (!map) return [];
  const terms = map.map((entry): Term => {
    const list = entry.prefix === undefined ? undefined : conf.lists[entry.prefix];
    return {
      prefixes: list?.filter(({ action }) => action === 'permit'),
      except: list?.filter(({ action }) => action === 'deny'),
      paths: entry.path === undefined ? undefined : conf.paths[entry.path],
      action: entry.action === 'permit' ? 'accept' : 'reject',
      localPref: entry.localPref,
      med: entry.med,
      prepend: entry.prepend,
    };
  });
  return [{ terms, otherwise: 'reject' }];
}

const policies = (conf: IosConf, map?: string, list?: string, path?: string): Policy[] => [...(list ? listTerms(conf, list) : []), ...(path ? pathTerms(conf, path) : []), ...(map ? mapTerms(conf, map) : [])];

function ospfIfaces(conf: IosConf): Record<string, OspfIface> {
  const [entry] = Object.entries(conf.ospf);
  if (!entry) return {};
  const [pid, ospf] = entry;
  const out: Record<string, OspfIface> = {};
  for (const [name, iface] of Object.entries(conf.ifaces)) {
    const { ip, ospf: own } = iface;
    if (!ip) continue;
    const area = own.area !== undefined && own.pid === Number(pid) ? own.area : ospf.networks.find(({ wild }) => inWild(wild, ip.ip))?.area;
    if (area === undefined) continue;
    const hello = own.hello ?? 10;
    out[name] = { area, cost: own.cost ?? 1, hello, dead: own.dead ?? hello * 4, type: own.p2p ? 'p2p' : 'broadcast', passive: name.startsWith('Loopback') || (ospf.passiveAll ? !ospf.active.includes(name) : ospf.passive.includes(name)), mtu: own.mtuIgnore ? 'ignore' : 'check' };
  }
  return out;
}

export function mean(conf: IosConf, model: Model, id: string, mac: string): Box {
  const box = blankBox(id, conf.hostname, mac, DISTANCE);
  box.prohibits = true;
  const isSwitch = model.role === 'switch';
  if (isSwitch) {
    box.vlans = vlansOf(Object.keys(conf.vlans).map(Number));
    // Per-VLAN trees add the number of the VLAN. Everybody else on the cable hears only the tree of VLAN 1.
    box.bridge = { priority: conf.stp.mode === 'mst' ? conf.stp.mst : (conf.stp.priority[1] ?? 32768) + 1 };
  }
  box.routing = conf.routing;
  for (const [name, own] of Object.entries(conf.ifaces)) {
    const kind = kindOf(name);
    const iface = blankIface(name, kind);
    iface.enabled = !own.shut;
    iface.note = own.note;
    if (own.sw && kind !== 'svi') {
      const { mode, access, native, allowed } = own.sw;
      // The other makers do not speak DTP, so a port left on `dynamic` stays an access port.
      iface.switching = mode === 'trunk' ? { untagged: native, carries: allowed ?? ALL_VLANS } : { untagged: access, carries: [[access, access]] };
    }
    if (kind === 'svi') iface.vlan = Number(name.slice(4));
    if (kind === 'sub') {
      iface.parent = name.split('.')[0];
      iface.tag = own.tag;
      if (own.tag === undefined) iface.enabled = false;
    }
    if (own.channel) iface.member = { of: `Port-channel${own.channel.id}`, mode: own.channel.mode === 'on' ? 'static' : own.channel.mode };
    if (own.ip && !iface.switching) iface.ips = [own.ip];
    iface.mtu = own.ipMtu ?? own.mtu ?? 1500;
    iface.aclIn = own.aclIn;
    iface.aclOut = own.aclOut;
    iface.relay = own.helpers;
    iface.shared = own.groups.flatMap((group) => (group.ip === undefined ? [] : [{ protocol: group.protocol, group: group.group, ip: group.ip, priority: group.priority, pings: true, track: group.tracks.flatMap(({ id: track, drop }) => (conf.tracks[track] ? [{ iface: conf.tracks[track], drop }] : [])) }]));
    box.ifaces[name] = iface;
  }
  box.routes = conf.routes.map(({ net, via, out, distance }) => ({ dst: net, via, out: out === 'Null0' ? undefined : out, discard: out === 'Null0', distance }));
  const [ospf] = Object.values(conf.ospf);
  if (ospf) box.ospf = { routerId: ospf.routerId ?? null, ifaces: ospfIfaces(conf), originate: ospf.originate, redistribute: ospf.redistribute.flatMap((source): RouteKind[] => (source === 'bgp' ? ['ebgp'] : [source])) };
  if (conf.bgp) {
    box.bgp = {
      asn: conf.bgp.asn,
      routerId: conf.bgp.routerId ?? null,
      networks: conf.bgp.networks,
      redistribute: conf.bgp.redistribute.flatMap((source): RouteKind[] => (source === 'ospf' ? ['ospf'] : [source])),
      fromTable: false,
      neighbors: Object.entries(conf.bgp.neighbors).map(([ip, own]) => ({
        ip: parseIp(ip) as Ip,
        asn: own.asn,
        source: own.source,
        nextHopSelf: own.nextHopSelf === true,
        multihop: own.multihop === true,
        enabled: !own.shut,
        in: policies(conf, own.mapIn, own.listIn, own.pathIn),
        out: policies(conf, own.mapOut, own.listOut, own.pathOut),
      })),
    };
  }
  box.acls = Object.fromEntries(Object.entries(conf.acls).map(([name, { rules }]) => [name, { rules, otherwise: 'deny' as const }]));
  const inside = Object.keys(conf.ifaces).filter((name) => conf.ifaces[name].nat === 'inside');
  box.nat = conf.nat.filter(({ iface }) => conf.ifaces[iface]?.nat === 'outside').map(({ acl, iface }) => ({ action: 'masquerade', in: inside, out: [iface], acl }));
  box.pools = Object.entries(conf.dhcp.pools).flatMap(([name, { net, gateway, dns }]) => (net ? [{ name, net, first: net.network + 1, last: net.network + 2 ** (32 - net.prefix) - 2, excluded: conf.dhcp.excluded, gateway: gateway ?? null, dns }] : []));
  return box;
}

/** The interface whose network a next hop lies in, for the answer to a wrong route. */
export const hasNetFor = (conf: IosConf, ip: Ip): boolean => Object.values(conf.ifaces).some((iface) => iface.ip && contains({ network: (iface.ip.ip & maskOf(iface.ip.prefix)) >>> 0, prefix: iface.ip.prefix }, ip));

// --- Print -------------------------------------------------------------------------------------------

export const wildText = ({ net, wild }: Wild, long = true): string => (wild === ANY.wild ? 'any' : wild === 0 ? (long ? `host ${formatIp(net)}` : formatIp(net)) : `${formatIp(net)} ${formatIp(wild)}`);

const PORT_NAMES: Record<number, string> = { 22: '22', 23: 'telnet', 25: 'smtp', 53: 'domain', 80: 'www' };
export function ruleText(rule: AclRule, extended: boolean): string {
  if (!extended) return `${rule.action} ${wildText(rule.src, false)}`;
  const ports = (range: AclRule['port']) => (!range ? '' : range[0] === range[1] ? ` eq ${PORT_NAMES[range[0]] ?? range[0]}` : ` range ${range[0]} ${range[1]}`);
  return `${rule.action} ${rule.proto} ${wildText(rule.src)}${ports(rule.from)} ${wildText(rule.dst)}${ports(rule.port)}${rule.established ? ' established' : ''}`;
}

export const listText = (name: string, { seq, action, net, ge, le }: IosConf['lists'][string][number]): string => `ip prefix-list ${name} seq ${seq} ${action} ${formatIp(net.network)}/${net.prefix}${ge === undefined ? '' : ` ge ${ge}`}${le === undefined ? '' : ` le ${le}`}`;

export function ifaceLines(name: string, own: IosIface, conf: IosConf): string[] {
  const kind = kindOf(name);
  const out: string[] = [];
  const add = (...lines: string[]) => out.push(...lines.map((line) => ` ${line}`));
  if (own.note !== undefined) add(`description ${own.note}`);
  if (own.tag !== undefined) add(`encapsulation dot1Q ${own.tag}`);
  if (own.sw && kind !== 'svi') {
    const { mode, access, native, allowed } = own.sw;
    if (access !== 1) add(`switchport access vlan ${access}`);
    if (native !== 1) add(`switchport trunk native vlan ${native}`);
    if (allowed) add(`switchport trunk allowed vlan ${allowed.length === 0 ? 'none' : showVlans(allowed)}`);
    if (mode !== 'dynamic') add(`switchport mode ${mode}`);
  } else if (conf.ifaces[name] && !own.sw && kind === 'port' && conf.vlans[1] && Object.keys(conf.ifaces).includes('Vlan1')) add('no switchport');
  if (own.channel) add(`channel-group ${own.channel.id} mode ${own.channel.mode}`);
  if (!own.sw && !own.channel) add(own.ip ? `ip address ${formatIp(own.ip.ip)} ${formatIp(maskOf(own.ip.prefix))}` : 'no ip address');
  if (own.mtu !== undefined) add(`mtu ${own.mtu}`);
  if (own.ipMtu !== undefined) add(`ip mtu ${own.ipMtu}`);
  for (const helper of own.helpers) add(`ip helper-address ${formatIp(helper)}`);
  if (own.nat) add(`ip nat ${own.nat}`);
  if (own.aclIn) add(`ip access-group ${own.aclIn} in`);
  if (own.aclOut) add(`ip access-group ${own.aclOut} out`);
  const { pid, area, cost, hello, dead, p2p, mtuIgnore } = own.ospf;
  if (p2p) add('ip ospf network point-to-point');
  if (hello !== undefined) add(`ip ospf hello-interval ${hello}`);
  if (dead !== undefined) add(`ip ospf dead-interval ${dead}`);
  if (mtuIgnore) add('ip ospf mtu-ignore');
  if (area !== undefined) add(`ip ospf ${pid} area ${area}`);
  if (cost !== undefined) add(`ip ospf cost ${cost}`);
  for (const group of own.groups) {
    const word = group.protocol === 'hsrp' ? 'standby' : 'vrrp';
    if (group.ip !== undefined) add(`${word} ${group.group} ip ${formatIp(group.ip)}`);
    if (group.priority !== 100) add(`${word} ${group.group} priority ${group.priority}`);
    if (group.preempt !== (group.protocol === 'vrrp')) add(`${group.preempt ? '' : 'no '}${word} ${group.group} preempt`);
    for (const { id, drop } of group.tracks) add(`${word} ${group.group} track ${id} decrement ${drop}`);
  }
  if (own.portfast) add('spanning-tree portfast');
  if (own.shut) add('shutdown');
  return [`interface ${name}`, ...out];
}

const order = (name: string): number => ['loopback', 'bundle', 'port', 'sub', 'svi', 'tunnel'].indexOf(kindOf(name));

export function lines(conf: IosConf, model: Model): string[] {
  const out: string[] = ['!', 'version 17.12', ...conf.extra.filter((line) => line.startsWith('service')), '!', `hostname ${conf.hostname}`, '!'];
  const block = (...text: string[]) => out.push(...text, '!');
  const rest = conf.extra.filter((line) => !line.startsWith('service'));
  if (rest.length > 0) block(...rest);
  if (model.role === 'switch' && conf.routing) block('ip routing');
  const { excluded, pools } = conf.dhcp;
  if (excluded.length > 0) out.push(...excluded.map(([from, to]) => `ip dhcp excluded-address ${formatIp(from)}${from === to ? '' : ` ${formatIp(to)}`}`), '!');
  for (const [name, { net, gateway, dns }] of Object.entries(pools)) block(`ip dhcp pool ${name}`, ...(net ? [` network ${formatIp(net.network)} ${formatIp(maskOf(net.prefix))}`] : []), ...(gateway === undefined ? [] : [` default-router ${formatIp(gateway)}`]), ...(dns.length > 0 ? [` dns-server ${dns.map(formatIp).join(' ')}`] : []));
  if (model.role === 'switch') {
    out.push(`spanning-tree mode ${conf.stp.mode}`);
    const groups = new Map<number, number[]>();
    for (const [vlan, priority] of Object.entries(conf.stp.priority)) groups.set(priority, [...(groups.get(priority) ?? []), Number(vlan)]);
    for (const [priority, vlans] of groups) out.push(`spanning-tree vlan ${showVlans(vlansOf(vlans))} priority ${priority}`);
    if (conf.stp.mst !== 32768) out.push(`spanning-tree mst 0 priority ${conf.stp.mst}`);
    out.push('!');
    for (const id of eachVlan(vlansOf(Object.keys(conf.vlans).map(Number)))) if (id !== 1) block(`vlan ${id}`, ...(conf.vlans[id] ? [` name ${conf.vlans[id]}`] : []));
  }
  for (const [id, iface] of Object.entries(conf.tracks)) block(`track ${id} interface ${iface} line-protocol`);
  for (const [name, own] of Object.entries(conf.ifaces).sort(([a], [b]) => order(a) - order(b) || a.localeCompare(b, 'en', { numeric: true }))) block(...ifaceLines(name, own, conf));
  for (const [pid, ospf] of Object.entries(conf.ospf)) {
    block(
      `router ospf ${pid}`,
      ...(ospf.routerId === undefined ? [] : [` router-id ${formatIp(ospf.routerId)}`]),
      ...ospf.redistribute.map((source) => ` redistribute ${source}${source === 'bgp' ? ` ${conf.bgp?.asn ?? ''}` : ''}`),
      ...(ospf.passiveAll ? [' passive-interface default', ...ospf.active.map((name) => ` no passive-interface ${name}`)] : ospf.passive.map((name) => ` passive-interface ${name}`)),
      ...ospf.networks.map(({ wild, area }) => ` network ${formatIp(wild.net)} ${formatIp(wild.wild)} area ${area}`),
      ...(ospf.originate === 'never' ? [] : [` default-information originate${ospf.originate === 'always' ? ' always' : ''}`]),
    );
  }
  if (conf.bgp) {
    const { asn, routerId, networks, neighbors, redistribute } = conf.bgp;
    block(
      `router bgp ${asn}`,
      ...(routerId === undefined ? [] : [` bgp router-id ${formatIp(routerId)}`]),
      ' bgp log-neighbor-changes',
      ...networks.map((net) => ` network ${formatIp(net.network)} mask ${formatIp(maskOf(net.prefix))}`),
      ...redistribute.map((source) => ` redistribute ${source}`),
      ...Object.entries(neighbors).flatMap(([ip, own]) => [
        ` neighbor ${ip} remote-as ${own.asn}`,
        ...(own.note ? [` neighbor ${ip} description ${own.note}`] : []),
        ...(own.shut ? [` neighbor ${ip} shutdown`] : []),
        ...(own.multihop ? [` neighbor ${ip} ebgp-multihop 255`] : []),
        ...(own.source ? [` neighbor ${ip} update-source ${own.source}`] : []),
        ...(own.nextHopSelf ? [` neighbor ${ip} next-hop-self`] : []),
        ...([['prefix-list', own.listIn, own.listOut], ['route-map', own.mapIn, own.mapOut], ['filter-list', own.pathIn, own.pathOut]] as const).flatMap(([what, inward, outward]) => [...(inward ? [` neighbor ${ip} ${what} ${inward} in`] : []), ...(outward ? [` neighbor ${ip} ${what} ${outward} out`] : [])]),
      ]),
    );
  }
  for (const { net, via, out: iface, distance } of conf.routes) out.push(`ip route ${formatIp(net.network)} ${formatIp(maskOf(net.prefix))}${iface ? ` ${iface}` : ''}${via === undefined ? '' : ` ${formatIp(via)}`}${distance === 1 ? '' : ` ${distance}`}`);
  for (const { acl, iface } of conf.nat) out.push(`ip nat inside source list ${acl} interface ${iface} overload`);
  if (conf.routes.length + conf.nat.length > 0) out.push('!');
  for (const [name, list] of Object.entries(conf.paths)) out.push(...list.map(({ action, pattern }) => `ip as-path access-list ${name} ${action} ${pattern}`), '!');
  for (const [name, { extended, rules }] of Object.entries(conf.acls)) block(`ip access-list ${extended ? 'extended' : 'standard'} ${name}`, ...rules.map((rule) => ` ${rule.seq} ${ruleText(rule, extended)}`));
  for (const [name, list] of Object.entries(conf.lists)) block(...list.map((entry) => listText(name, entry)));
  for (const [name, entries] of Object.entries(conf.maps)) {
    for (const { seq, action, prefix, path, localPref, med, prepend } of entries) {
      block(`route-map ${name} ${action} ${seq}`, ...(prefix ? [` match ip address prefix-list ${prefix}`] : []), ...(path ? [` match as-path ${path}`] : []), ...(localPref === undefined ? [] : [` set local-preference ${localPref}`]), ...(med === undefined ? [] : [` set metric ${med}`]), ...(prepend ? [` set as-path prepend ${prepend.join(' ')}`] : []));
    }
  }
  return [...out, 'end'];
}
