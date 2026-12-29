import { formatIp, type Ip } from '../../../sim/addr';
import { colons, columns, lead, nearby, pad, type Model, type World } from '../cli/console';
import type { BgpPath } from '../net/bgp';
import { portKey, portOrder } from '../net/fabric';
import type { Iface } from '../net/model';
import { lookup, shownMetric, type Route } from '../net/routing';
import { at, kids, str, unitName, vlanIds, type Tree } from './junos-conf';

/** The operational `show` commands of Junos. */

export interface JunosView {
  id: string;
  mac: string;
  model: Model;
  tree: Tree;
  world: World;
}

const byName = (a: string, b: string): number => (portOrder(a) < portOrder(b) ? -1 : 1);
const boxOf = (view: JunosView) => view.world.state().fabric.boxes.get(view.id);
const ifaces = (view: JunosView): Iface[] => Object.values(boxOf(view)?.ifaces ?? {}).sort((a, b) => byName(a.id, b.id));
const routerId = (view: JunosView): Ip => boxOf(view)?.ospf?.routerId ?? boxOf(view)?.bgp?.routerId ?? Math.max(0, ...ifaces(view).flatMap((iface) => iface.ips.map(({ ip }) => ip)));

export const version = ({ tree, model }: JunosView): string[] => [`Hostname: ${str(tree, 'system', 'host-name') ?? ''}`, `Model: ${model.name.toLowerCase()}`, 'Junos: 23.4R2-S3.9', 'JUNOS OS Kernel 64-bit  [20241115.c95dd35_builder_stable_12_234]', 'JUNOS OS libs [20241115.c95dd35_builder_stable_12_234]', 'JUNOS OS runtime [20241115.c95dd35_builder_stable_12_234]'];

export function terse(view: JunosView, only?: string): string[] {
  const state = view.world.state();
  const rows = ifaces(view).filter((iface) => only === undefined || iface.id === only || iface.id.startsWith(`${only}.`)).flatMap((iface) => {
    const signal = state.fabric.signal.get(portKey(view.id, iface.id)) === true;
    const up = iface.kind === 'port' ? signal : state.isUp(view.id, iface.id);
    const words = (name: string, more: string[] = []) => [name, iface.enabled ? 'up' : 'down', up ? 'up' : 'down', ...more];
    const address = iface.ips.map((own) => `${formatIp(own.ip)}/${own.prefix}`);
    const shared = iface.shared.map((group) => `${formatIp(group.ip)}/${iface.ips[0]?.prefix ?? 32}`);
    const inet = [...address, ...shared].map((text, index) => (index === 0 ? [...words(unitName(iface.id)), 'inet', text] : ['', '', '', '', text]));
    if (iface.kind === 'svi' || iface.kind === 'sub') return inet.length > 0 ? inet : [words(iface.id, ['inet'])];
    return [words(iface.id), ...inet, ...(iface.switching ? [words(unitName(iface.id), ['eth-switch'])] : []), ...(iface.member ? [words(unitName(iface.id), ['aenet', `--> ${unitName(iface.member.of)}`])] : [])];
  });
  return columns([24, 6, 5, 9, 22], [['Interface', 'Admin', 'Link', 'Proto', 'Local', 'Remote'], ...rows]);
}

export function oneInterface(view: JunosView, name: string): string[] {
  const iface = boxOf(view)?.ifaces[name];
  if (!iface) return [`error: device ${name} not found`];
  const state = view.world.state();
  const up = state.isUp(view.id, name) || state.fabric.signal.get(portKey(view.id, name)) === true;
  return [
    `Physical interface: ${name}, ${iface.enabled ? 'Enabled' : 'Administratively down'}, Physical link is ${up ? 'Up' : 'Down'}`,
    ...(iface.note ? [`  Description: ${iface.note}`] : []),
    `  Link-level type: Ethernet, MTU: ${iface.mtu + 14}, Speed: 1000mbps, Loopback: Disabled, Source filtering: Disabled`,
    `  Current address: ${colons(view.mac)}, Hardware address: ${colons(view.mac)}`,
    ...(iface.ips.length > 0 ? ['', `  Logical interface ${unitName(name)}`, `    Protocol inet, MTU: ${iface.mtu}`, ...iface.ips.map((own) => `      Destination: ${formatIp(own.ip)}/${own.prefix}, Local: ${formatIp(own.ip)}`)] : []),
    ...(iface.switching ? ['', `  Logical interface ${unitName(name)}`, '    Protocol eth-switch, MTU: 1514'] : []),
  ];
}

export function vlans(view: JunosView): string[] {
  const state = view.world.state();
  const rows = [...vlanIds(view.tree)].sort(([a], [b]) => byName(a, b)).flatMap(([name, id]) => {
    const ports = ifaces(view).filter((iface) => iface.switching?.carries.some(([from, to]) => id >= from && id <= to)).map((iface) => `${unitName(iface.id)}${state.fabric.isLive(view.id, iface.id) ? '*' : ''}`);
    return (ports.length > 0 ? ports : ['']).map((port, index) => (index === 0 ? ['default-switch', name, id, port] : ['', '', '', port]));
  });
  return ['', ...columns([25, 22, 11], [['Routing instance', 'VLAN name', 'Tag', 'Interfaces'], ...rows])];
}

export function lacp(view: JunosView): string[] {
  const { members } = view.world.state().fabric;
  const bundles = ifaces(view).filter((iface) => iface.kind === 'bundle');
  return bundles.flatMap((bundle) => {
    const ports = ifaces(view).filter((iface) => iface.member?.of === bundle.id);
    if (ports.every((port) => port.member?.mode === 'static')) return [];
    const on = (port: Iface) => members.get(portKey(view.id, port.id)) === 'bundled';
    return [`Aggregated interface: ${bundle.id}`, '    LACP state:       Role   Exp   Def  Dist  Col  Syn  Aggr  Timeout  Activity', ...ports.flatMap((port) => {
      const flags = on(port) ? ['No', 'No', 'Yes', 'Yes', 'Yes', 'Yes'] : ['No', 'Yes', 'No', 'No', 'No', 'Yes'];
      const row = (role: string, activity: string) => `      ${pad(port.id, 12)}${lead(role, 8)}${lead(flags[0], 6)}${lead(flags[1], 6)}${lead(flags[2], 6)}${lead(flags[3], 5)}${lead(flags[4], 5)}${lead(flags[5], 6)}     Fast    ${activity}`;
      return [row('Actor', port.member?.mode === 'passive' ? 'Passive' : 'Active'), row('Partner', on(port) ? 'Active' : 'Passive')];
    }), '    LACP protocol:        Receive State  Transmit State          Mux State', ...ports.map((port) => `      ${pad(port.id, 22)}${on(port) ? 'Current   Fast periodic Collecting distributing' : 'Defaulted   Fast periodic           Detached'}`)];
  });
}

export function lldp(view: JunosView): string[] {
  if (at(view.tree, ['protocols', 'lldp']) === undefined) return [];
  return columns([19, 20, 20, 24], [['Local Interface', 'Parent Interface', 'Chassis Id', 'Port info', 'System Name'], ...nearby(view, 'lldp').map(({ port, far, about }) => [port, boxOf(view)?.ifaces[port]?.member?.of ?? '-', colons(about.mac), far, about.name])]);
}

const PROTO: Record<Route['kind'], string> = { connected: 'Direct', static: 'Static', ospf: 'OSPF', 'ospf-ext': 'OSPF', ebgp: 'BGP', ibgp: 'BGP' };

export function routes(view: JunosView, ip?: Ip): string[] {
  const state = view.world.state();
  const table = state.tableOf(view.id);
  const wanted = ip === undefined ? table : [lookup(table, ip)].filter((route) => route !== undefined);
  if (wanted.length === 0) return [];
  const paths = state.bgp.get(view.id)?.paths ?? [];
  const rows = [...wanted].sort((a, b) => a.net.network - b.net.network || a.net.prefix - b.net.prefix).flatMap((route) => {
    const path = paths.find((entry) => entry.best && entry.net.network === route.net.network && entry.net.prefix === route.net.prefix);
    const isBgp = route.kind === 'ebgp' || route.kind === 'ibgp';
    const about = isBgp ? `, localpref ${path?.localPref ?? 100}` : route.kind.startsWith('ospf') ? `, metric ${shownMetric(route)}${route.kind === 'ospf-ext' ? ', tag 0' : ''}` : '';
    const lines = [`${pad(`${formatIp(route.net.network)}/${route.net.prefix}`, 19)}*[${PROTO[route.kind]}/${route.distance}] 03:12:44${about}`];
    if (isBgp && path) lines.push(`${pad('', 21)}AS path: ${[...path.path, 'I'].join(' ')}, validation-state: unverified`);
    if (route.discard) lines.push(`${pad('', 21)}Discard`);
    route.hops.forEach((hop, index) => lines.push(`${pad('', 19)}${index === 0 ? '> ' : '  '}${hop.via === null ? '' : `to ${formatIp(hop.via)} `}via ${unitName(hop.iface)}`));
    const own = route.kind === 'connected' && ip === undefined ? route.hops.flatMap((hop) => boxOf(view)?.ifaces[hop.iface]?.ips.map((address) => [`${pad(`${formatIp(address.ip)}/32`, 19)}*[Local/0] 03:12:44`, `${pad('', 21)}Local via ${unitName(hop.iface)}`]) ?? []) : [];
    return [...lines, ...(route.net.prefix === 32 ? [] : own.flat())];
  });
  const count = rows.filter((line) => line.includes('*[')).length;
  return ['', `inet.0: ${count} destinations, ${count} routes (${count} active, 0 holddown, 0 hidden)`, '+ = Active Route, - = Last Active, * = Both', '', ...rows];
}

export function ospfNeighbors(view: JunosView): string[] {
  const state = view.world.state();
  if (!boxOf(view)?.ospf) return ['OSPF instance is not running'];
  const list = state.neighbors.get(view.id) ?? [];
  return list.length === 0 ? [] : columns([17, 23, 10, 17, 5], [['Address', 'Interface', 'State', 'ID', 'Pri', 'Dead'], ...list.map((entry) => [formatIp(entry.ip), unitName(entry.iface), entry.state, formatIp(entry.routerId), entry.role === null ? 0 : 128, 30 + (entry.ip % 9)])]);
}

export function ospfInterfaces(view: JunosView, detail: boolean): string[] {
  const state = view.world.state();
  const own = Object.entries(boxOf(view)?.ospf?.ifaces ?? {}).sort(([a], [b]) => byName(a, b));
  if (own.length === 0) return ['OSPF instance is not running'];
  const near = (iface: string) => (state.neighbors.get(view.id) ?? []).filter((entry) => entry.iface === iface);
  const rows = own.map(([iface, ospf]) => [unitName(iface), !state.isUp(view.id, iface) ? 'Down' : ospf.passive ? 'DRother' : ospf.type === 'p2p' ? 'PtToPt' : near(iface)[0]?.role === 'DR' ? 'BDR' : 'DR', formatIp(ospf.area), near(iface)[0]?.role === 'DR' ? formatIp(near(iface)[0].routerId) : formatIp(routerId(view)), '0.0.0.0', near(iface).length]);
  const head = ['Interface', 'State', 'Area', 'DR ID', 'BDR ID', 'Nbrs'];
  if (!detail) return columns([20, 8, 16, 16, 16], [head, ...rows]);
  return own.flatMap(([iface, ospf], index) => [...columns([20, 8, 16, 16, 16], [head, rows[index]]), `  Type: ${ospf.type === 'p2p' ? 'P2P' : 'LAN'}, Address: ${formatIp(boxOf(view)?.ifaces[iface]?.ips[0]?.ip ?? 0)}, MTU: ${boxOf(view)?.ifaces[iface]?.mtu}, Cost: ${ospf.cost}`, `  Adj count: ${near(iface).filter((entry) => entry.state === 'Full').length}${ospf.passive ? ', Passive' : ''}`, `  Hello: ${ospf.hello}, Dead: ${ospf.dead}, ReXmit: 5, Not Stub`]);
}

export function bgpSummary(view: JunosView): string[] {
  const bgp = view.world.state().bgp.get(view.id);
  if (!bgp) return ['BGP is not running'];
  const down = bgp.sessions.filter((session) => session.state !== 'Established').length;
  const count = (ip: Ip) => {
    const received = bgp.received.get(ip) ?? [];
    const accepted = bgp.paths.filter((path) => path.from.ip === ip);
    return `${accepted.filter((path) => path.best).length}/${received.length}/${accepted.length}/0`;
  };
  return [
    'Threading mode: BGP I/O',
    `Groups: ${kids(view.tree, 'protocols', 'bgp', 'group').length} Peers: ${bgp.sessions.length} Down peers: ${down}`,
    'Table          Tot Paths  Act Paths Suppressed    History Damp State    Pending',
    `inet.0               ${pad(bgp.paths.filter((path) => path.from.kind !== 'own').length, 10)} ${pad(bgp.paths.filter((path) => path.best && path.from.kind !== 'own').length, 10)}         0          0          0          0`,
    ...columns([22, 11, 11, 11, 8, 8, 12], [['Peer', '        AS', '     InPkt', '    OutPkt', '  OutQ', '  Flaps', ' Last Up/Dwn', ' State|#Active/Received/Accepted/Damped...'], ...bgp.sessions.map(({ neighbor, state }) => [formatIp(neighbor.ip), lead(neighbor.asn, 10), lead(state === 'Established' ? 451 : 0, 10), lead(state === 'Established' ? 448 : 0, 10), lead(0, 6), lead(0, 7), lead('3:21:40', 12), ` ${state === 'Established' ? 'Establ' : state}`])]),
    ...bgp.sessions.filter(({ state }) => state === 'Established').map(({ neighbor }) => `  inet.0 (${formatIp(neighbor.ip)}): ${count(neighbor.ip)}`),
  ];
}

export function bgpPaths(view: JunosView, ip: Ip, sent: boolean): string[] {
  const bgp = view.world.state().bgp.get(view.id);
  const session = bgp?.sessions.find(({ neighbor }) => neighbor.ip === ip);
  if (!bgp || !session) return [];
  const list = (sent ? bgp.sent : bgp.received).get(ip) ?? [];
  if (list.length === 0) return [];
  const inside = session.neighbor.asn === boxOf(view)?.bgp?.asn;
  const row = (path: BgpPath) => [`* ${formatIp(path.net.network)}/${path.net.prefix}`, sent ? 'Self' : formatIp(path.nextHop ?? 0), path.med || '', inside ? path.localPref : '', [...(sent && !inside ? [`[${path.path[0]}]`, ...path.path.slice(1)] : path.path), 'I'].join(' ')];
  return ['', `inet.0: ${view.world.state().tableOf(view.id).length} destinations`, ...columns([26, 21, 8, 11], [['  Prefix', 'Nexthop', 'MED', 'Lclpref', 'AS path'], ...[...list].sort((a, b) => a.net.network - b.net.network).map(row)])];
}

export function vrrp(view: JunosView): string[] {
  const state = view.world.state();
  const list = state.gateways.get(view.id) ?? [];
  if (list.length === 0) return [];
  return columns([14, 9, 8, 11, 9, 5, 18], [['Interface', 'State', 'Group', 'VR state', 'VR Mode', 'Pri', 'Type   Address'], ...list.flatMap((entry) => [[unitName(entry.iface), state.isUp(view.id, entry.iface) ? 'up' : 'down', entry.shared.group, { master: 'master', backup: 'backup', init: 'init' }[entry.role], 'Active', entry.priority, `lcl    ${formatIp(boxOf(view)?.ifaces[entry.iface]?.ips[0]?.ip ?? 0)}`], ['', '', '', '', '', '', `vip    ${formatIp(entry.shared.ip)}`]])]);
}

export function bridge(view: JunosView): string[] {
  const { fabric } = view.world.state();
  const own = boxOf(view)?.bridge;
  const root = fabric.tree.root === null ? undefined : fabric.boxes.get(fabric.tree.root);
  if (!own || !root?.bridge) return ['Spanning tree is not enabled at global level.'];
  const up = ifaces(view).find((iface) => fabric.tree.roles.get(portKey(view.id, iface.id)) === 'root');
  return ['STP bridge parameters', 'Routing instance name               : GLOBAL', 'Enabled protocol                    : RSTP', `  Root ID                           : ${root.bridge.priority}.${colons(root.mac)}`, ...(up ? [`  Root cost                         : ${fabric.tree.cost.get(view.id) ?? 0}`, `  Root port                         : ${up.id}`] : []), '  Hello time                        : 2 seconds', '  Maximum age                       : 20 seconds', '  Forward delay                     : 15 seconds', '  Local parameters', `    Bridge ID                       : ${own.priority}.${colons(view.mac)}`];
}

export function bridgePorts(view: JunosView): string[] {
  const { fabric } = view.world.state();
  const rows = ifaces(view).filter((iface) => iface.switching && fabric.isLive(view.id, iface.id)).map((iface, index) => {
    const role = fabric.tree.roles.get(portKey(view.id, iface.id)) ?? 'designated';
    return [iface.id, `128:${490 + index}`, `128:${490 + index}`, `${boxOf(view)?.bridge?.priority}.${view.mac.replaceAll(':', '')}`, lead(iface.kind === 'bundle' ? 10000 : 20000, 7), role === 'alternate' ? 'BLK' : 'FWD', { root: 'ROOT', designated: 'DESG', alternate: 'ALT' }[role]];
  });
  return ['', 'Spanning tree interface parameters for instance 0', '', ...columns([15, 10, 13, 21, 11, 8], [['Interface', 'Port ID', 'Designated', 'Designated', '   Port', 'State', 'Role'], ['', '', 'port ID', 'bridge ID', '   Cost'], ...rows])];
}

export function macTable(view: JunosView): string[] {
  const names = new Map([...vlanIds(view.tree)].map(([name, id]) => [id, name]));
  const rows = view.world.state().fabric.learned(view.id).map(({ vlan, iface, mac }) => [`   ${names.get(vlan) ?? vlan}`, colons(mac), 'D', '-', unitName(iface)]);
  return ['', 'MAC flags (S - static MAC, D - dynamic MAC, L - locally learned, P - Persistent static', '           SE - statistics enabled, NM - non configured MAC, R - remote PE MAC, O - ovsdb MAC)', '', `Ethernet switching table : ${rows.length} entries, ${rows.length} learned`, 'Routing instance : default-switch', ...columns([20, 21, 9, 6], [['   Vlan', 'MAC', 'MAC', 'Age', 'Logical'], ['   name', 'address', 'flags', '', 'interface'], ...rows])];
}

export function leases(view: JunosView): string[] {
  const state = view.world.state();
  const rows = state.net.hosts.flatMap((host) => {
    const own = state.addressOf(host.id);
    return own?.server === view.id ? [[formatIp(own.ip), 12, colons(host.mac), 86012, 'BOUND', Object.values(boxOf(view)?.pools ?? {}).find((pool) => pool.gateway === own.gateway)?.iface ?? '']] : [];
  });
  return rows.length === 0 ? [] : ['', ...columns([18, 13, 20, 12, 9], [['IP address', 'Session Id', 'Hardware address', 'Expires', 'State', 'Interface'], ...rows])];
}
