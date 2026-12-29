import { formatIp, maskOf, type Cidr, type Ip } from '../../../sim/addr';
import { columns, dotted, lead, nearby, pad, type Model, type World } from '../cli/console';
import type { BgpPath } from '../net/bgp';
import { portKey, portOrder } from '../net/fabric';
import { ALL_VLANS, eachVlan, hasVlan, showVlans, vlansOf } from '../net/model';
import { lookup, shownMetric, type Route } from '../net/routing';
import { ifaceLines, isSvi, kindOf, listText, ruleText, type IosConf } from './ios-conf';

/** The `show` commands of Cisco IOS XE. */

export interface IosView {
  id: string;
  mac: string;
  model: Model;
  conf: IosConf;
  world: World;
}

const SHORT: readonly (readonly [string, string])[] = [['TenGigabitEthernet', 'Te'], ['GigabitEthernet', 'Gi'], ['Port-channel', 'Po'], ['Loopback', 'Lo'], ['Vlan', 'Vl']];
export const short = (name: string): string => {
  const known = SHORT.find(([long]) => name.startsWith(long));
  return known ? known[1] + name.slice(known[0].length) : name;
};

const byName = (a: string, b: string): number => (portOrder(a) < portOrder(b) ? -1 : 1);
const dots = (net: Cidr): string => `${formatIp(net.network)}/${net.prefix}`;

const memberOf = ({ world, id }: IosView, name: string) => world.state().fabric.members.get(portKey(id, name));
/** A port may have a signal and still be out of work, when its bundle does not want it. */
export function lineUp(view: IosView, name: string): boolean {
  const state = world(view);
  if (view.conf.ifaces[name]?.channel) return memberOf(view, name) === 'bundled';
  return state.isUp(view.id, name) || (state.fabric.signal.get(portKey(view.id, name)) === true && kindOf(name) === 'port');
}
const world = (view: IosView) => view.world.state();

export function version({ conf, model, mac }: IosView): string[] {
  return [
    'Cisco IOS XE Software, Version 17.12.04',
    `Cisco IOS Software [Dublin], ${model.role === 'switch' ? 'Catalyst L3 Switch Software (CAT9K_IOSXE)' : 'ISR Software (X86_64_LINUX_IOSD-UNIVERSALK9-M)'}, Version 17.12.4, RELEASE SOFTWARE (fc3)`,
    '',
    `${conf.hostname} uptime is 3 weeks, 2 days, 4 hours, 11 minutes`,
    'System returned to ROM by Power Failure or Unknown',
    '',
    `cisco ${model.name} processor with 1390912K/6147K bytes of memory.`,
    `${model.ports.length} Ethernet interfaces`,
    `Base Ethernet MAC Address          : ${mac}`,
    'Configuration register is 0x102',
  ];
}

export function ipBrief(view: IosView): string[] {
  const names = Object.keys(view.conf.ifaces).sort(byName);
  return columns([23, 16, 4, 7, 22], [
    ['Interface', 'IP-Address', 'OK?', 'Method', 'Status', 'Protocol'],
    ...names.map((name) => {
      const { ip, shut } = view.conf.ifaces[name];
      const up = lineUp(view, name);
      return [name, ip ? formatIp(ip.ip) : 'unassigned', 'YES', ip ? 'manual' : 'unset', shut ? 'administratively down' : up || isSvi(name) ? 'up' : 'down', up ? 'up' : 'down'];
    }),
  ]);
}

export function status(view: IosView): string[] {
  const names = Object.keys(view.conf.ifaces).filter((name) => ['port', 'bundle'].includes(kindOf(name))).sort(byName);
  return [
    '',
    ...columns([10, 19, 13, 11, 7, 6], [
      ['Port', 'Name', 'Status', 'Vlan', 'Duplex', 'Speed', 'Type'],
      ...names.map((name) => {
        const own = view.conf.ifaces[name];
        const state = own.shut ? 'disabled' : memberOf(view, name) === 'suspended' ? 'suspended' : lineUp(view, name) ? 'connected' : 'notconnect';
        const live = state === 'connected';
        return [short(name), (own.note ?? '').slice(0, 18), state, own.sw ? (own.sw.mode === 'trunk' ? 'trunk' : own.sw.access) : 'routed', live ? 'a-full' : 'auto', live ? 'a-1000' : 'auto', kindOf(name) === 'bundle' ? 'N/A' : '10/100/1000BaseTX'];
      }),
    ]),
  ];
}

export function trunks(view: IosView): string[] {
  const state = world(view);
  const names = Object.keys(view.conf.ifaces).filter((name) => view.conf.ifaces[name].sw?.mode === 'trunk' && !view.conf.ifaces[name].channel && lineUp(view, name)).sort(byName);
  if (names.length === 0) return [];
  const own = vlansOf(Object.keys(view.conf.vlans).map(Number));
  const allowed = (name: string) => view.conf.ifaces[name].sw?.allowed ?? ALL_VLANS;
  const active = (name: string) => vlansOf(eachVlan(own).filter((vlan) => hasVlan(allowed(name), vlan)));
  const table = (title: string, cell: (name: string) => string) => ['', ...columns([12], [['Port', title], ...names.map((name) => [short(name), cell(name)])])];
  return [
    '',
    ...columns([12, 13, 15, 14], [['Port', 'Mode', 'Encapsulation', 'Status', 'Native vlan'], ...names.map((name) => [short(name), 'on', '802.1q', 'trunking', view.conf.ifaces[name].sw?.native ?? 1])]),
    ...table('Vlans allowed on trunk', (name) => showVlans(allowed(name)) || 'none'),
    ...table('Vlans allowed and active in management domain', (name) => showVlans(active(name)) || 'none'),
    ...table('Vlans in spanning tree forwarding state and not pruned', (name) => (state.fabric.blocked(view.id, name) ? 'none' : showVlans(active(name)) || 'none')),
  ];
}

export function vlanBrief({ conf }: IosView): string[] {
  const out = ['', 'VLAN Name                             Status    Ports', '---- -------------------------------- --------- -------------------------------'];
  for (const [id, name] of Object.entries(conf.vlans).sort(([a], [b]) => Number(a) - Number(b))) {
    const ports = Object.keys(conf.ifaces).filter((port) => kindOf(port) === 'port' && !conf.ifaces[port].channel && conf.ifaces[port].sw?.mode !== 'trunk' && conf.ifaces[port].sw?.access === Number(id)).sort(byName).map(short);
    const rows = [...Array(Math.max(1, Math.ceil(ports.length / 4)))].map((_, row) => ports.slice(row * 4, row * 4 + 4).join(', '));
    rows.forEach((row, index) => out.push((index === 0 ? `${pad(id, 5)}${pad(name || `VLAN${id.padStart(4, '0')}`, 33)}${pad('active', 10)}${row}` : `${pad('', 48)}${row}`).trimEnd()));
  }
  return [...out, ...['1002 fddi-default', '1003 token-ring-default', '1004 fddinet-default', '1005 trnet-default'].map((line) => `${pad(line, 38)}act/unsup`)];
}

export function channels(view: IosView): string[] {
  const groups = Object.keys(view.conf.ifaces).filter((name) => kindOf(name) === 'bundle').sort(byName);
  return [
    'Flags:  D - down        P - bundled in port-channel',
    '        I - stand-alone s - suspended',
    '        H - Hot-standby (LACP only)',
    '        R - Layer3      S - Layer2',
    '        U - in use      f - failed to allocate aggregator',
    '',
    `Number of channel-groups in use: ${groups.length}`,
    `Number of aggregators:           ${groups.length}`,
    '',
    'Group  Port-channel  Protocol    Ports',
    '------+-------------+-----------+-----------------------------------------------',
    ...groups.map((name) => {
      const id = Number(name.slice(12));
      const ports = Object.keys(view.conf.ifaces).filter((port) => view.conf.ifaces[port].channel?.id === id).sort(byName);
      const layer = view.conf.ifaces[name].sw ? 'S' : 'R';
      const flags = ports.map((port) => `${short(port)}(${{ bundled: 'P', suspended: 's', down: 'D' }[memberOf(view, port) ?? 'down']})`).join('  ');
      const lacp = ports.some((port) => view.conf.ifaces[port].channel?.mode !== 'on');
      return `${pad(id, 7)}${pad(`${short(name)}(${layer}${world(view).isUp(view.id, name) ? 'U' : 'D'})`, 14)}${pad(lacp ? 'LACP' : '-', 12)}${flags}`;
    }),
  ];
}

export function spanningTree(view: IosView): string[] {
  const { fabric } = world(view);
  const { tree } = fabric;
  const box = fabric.boxes.get(view.id);
  const root = tree.root === null ? undefined : fabric.boxes.get(tree.root);
  if (!box?.bridge || !root?.bridge) return ['', 'No spanning tree instances exist.'];
  const ports = Object.keys(view.conf.ifaces).filter((name) => view.conf.ifaces[name].sw && !view.conf.ifaces[name].channel && lineUp(view, name)).sort(byName);
  const up = ports.find((name) => tree.roles.get(portKey(view.id, name)) === 'root');
  const mine = tree.root === view.id;
  return [
    '',
    view.conf.stp.mode === 'mst' ? 'MST0' : 'VLAN0001',
    `  Spanning tree enabled protocol ${view.conf.stp.mode === 'mst' ? 'mstp' : view.conf.stp.mode === 'pvst' ? 'ieee' : 'rstp'}`,
    `  Root ID    Priority    ${root.bridge.priority}`,
    `             Address     ${dotted(root.mac)}`,
    ...(mine ? ['             This bridge is the root'] : [`             Cost        ${(tree.cost.get(view.id) ?? 0) / 5000}`, `             Port        ${short(up ?? '-')}`]),
    '             Hello Time   2 sec  Max Age 20 sec  Forward Delay 15 sec',
    '',
    `  Bridge ID  Priority    ${box.bridge.priority}`,
    `             Address     ${dotted(view.mac)}`,
    '',
    'Interface           Role Sts Cost      Prio.Nbr Type',
    '------------------- ---- --- --------- -------- --------------------------------',
    ...ports.map((name, index) => {
      const role = { root: 'Root', designated: 'Desg', alternate: 'Altn' }[tree.roles.get(portKey(view.id, name)) ?? 'designated'];
      return `${pad(short(name), 20)}${role} ${role === 'Altn' ? 'BLK' : 'FWD'} ${pad(kindOf(name) === 'bundle' ? 3 : 4, 10)}${pad(`128.${index + 1}`, 9)}P2p${view.conf.ifaces[name].portfast ? ' Edge' : ''}`;
    }),
    '',
    'All VLANs share one tree in this lab: the one that other manufacturers hear, which is VLAN 1.',
  ];
}

const CODE: Record<Route['kind'], string> = { connected: 'C', static: 'S', ospf: 'O', 'ospf-ext': 'O E2', ebgp: 'B', ibgp: 'B' };

export function routes(view: IosView, ip?: Ip): string[] {
  const table = world(view).tableOf(view.id);
  const way = (route: Route, via: Ip | null, iface: string) => (via === null ? ` is directly connected, ${iface}` : ` [${route.distance}/${shownMetric(route)}] via ${formatIp(via)}${route.kind === 'static' || route.kind === 'ebgp' || route.kind === 'ibgp' ? '' : `, 00:14:22, ${iface}`}`);
  if (ip !== undefined) {
    const route = lookup(table, ip);
    if (!route) return ['% Network not in table'];
    return [`Routing entry for ${dots(route.net)}`, `  Known via "${{ connected: 'connected', static: 'static', ospf: 'ospf 1', 'ospf-ext': 'ospf 1', ebgp: 'bgp', ibgp: 'bgp' }[route.kind]}", distance ${route.distance}, metric ${shownMetric(route)}`, '  Routing Descriptor Blocks:', ...(route.discard ? ['  * directly connected, via Null0'] : route.hops.map((hop, index) => `  ${index === 0 ? '*' : ' '} ${hop.via === null ? 'directly connected' : formatIp(hop.via)}, via ${hop.iface}`))];
  }
  const gateway = table.find((route) => route.net.prefix === 0);
  const rows: { sort: string; text: string[] }[] = [];
  for (const route of table) {
    const code = pad(route.net.prefix === 0 ? `${CODE[route.kind].replace(' ', '*')}${CODE[route.kind].includes(' ') ? '' : '*'}` : CODE[route.kind], 9);
    const name = dots(route.net);
    const text = route.discard ? [`${code}${name} is directly connected, Null0`] : route.hops.map((hop, index) => `${index === 0 ? code + name : pad('', 9 + name.length)}${way(route, hop.via, hop.iface)}`);
    rows.push({ sort: `${String(route.net.network).padStart(10, '0')}${route.net.prefix}`, text });
    if (route.kind === 'connected') for (const { iface } of route.hops) {
      const own = view.conf.ifaces[iface]?.ip;
      if (own && own.prefix < 32) rows.push({ sort: `${String(own.ip).padStart(10, '0')}99`, text: [`${pad('L', 9)}${formatIp(own.ip)}/32 is directly connected, ${iface}`] });
    }
  }
  return [
    'Codes: L - local, C - connected, S - static, B - BGP',
    '       O - OSPF, E2 - OSPF external type 2, * - candidate default',
    '',
    gateway?.hops[0]?.via != null ? `Gateway of last resort is ${formatIp(gateway.hops[0].via)} to network 0.0.0.0` : 'Gateway of last resort is not set',
    '',
    ...rows.sort((a, b) => (a.sort < b.sort ? -1 : 1)).flatMap(({ text }) => text),
  ];
}

export function ospfNeighbors(view: IosView): string[] {
  const list = world(view).neighbors.get(view.id) ?? [];
  if (list.length === 0) return [];
  return ['', ...columns([16, 6, 17, 12, 16], [
    ['Neighbor ID', 'Pri', 'State', 'Dead Time', 'Address', 'Interface'],
    ...list.map((entry) => [formatIp(entry.routerId), entry.role === null ? 0 : 1, `${entry.state.toUpperCase()}/${entry.role === null ? '  -' : entry.role.toUpperCase()}`, '00:00:3' + (entry.ip % 10), formatIp(entry.ip), entry.iface]),
  ])];
}

export function ospfInterfaces(view: IosView, name?: string): string[] {
  const state = world(view);
  const box = state.fabric.boxes.get(view.id);
  const own = Object.entries(box?.ospf?.ifaces ?? {}).filter(([iface]) => name === undefined || iface === name).sort(([a], [b]) => byName(a, b));
  const pid = Object.keys(view.conf.ospf)[0] ?? '1';
  const near = (iface: string) => (state.neighbors.get(view.id) ?? []).filter((entry) => entry.iface === iface);
  const address = (iface: string) => `${formatIp(view.conf.ifaces[iface].ip?.ip ?? 0)}/${view.conf.ifaces[iface].ip?.prefix ?? 0}`;
  if (name === undefined) {
    return columns([13, 6, 16, 19, 6, 6], [['Interface', 'PID', 'Area', 'IP Address/Mask', 'Cost', 'State', 'Nbrs F/C'], ...own.map(([iface, ospf]) => [short(iface), pid, ospf.area, address(iface), ospf.cost, !state.isUp(view.id, iface) ? 'DOWN' : ospf.type === 'p2p' ? 'P2P' : 'DR', `${near(iface).filter((entry) => entry.state === 'Full').length}/${near(iface).length}`])]);
  }
  return own.flatMap(([iface, ospf]) => [
    `${iface} is up, line protocol is ${state.isUp(view.id, iface) ? 'up' : 'down'}`,
    `  Internet Address ${address(iface)}, Area ${ospf.area}, Attached via ${view.conf.ifaces[iface].ospf.area === undefined ? 'Network Statement' : 'Interface Enable'}`,
    `  Process ID ${pid}, Network Type ${ospf.type === 'p2p' ? 'POINT_TO_POINT' : 'BROADCAST'}, Cost: ${ospf.cost}`,
    `  Timer intervals configured, Hello ${ospf.hello}, Dead ${ospf.dead}, Wait ${ospf.dead}, Retransmit 5`,
    ...(ospf.passive ? ['    No Hellos (Passive interface)'] : ['    Hello due in 00:00:04']),
    `  Neighbor Count is ${near(iface).length}, Adjacent neighbor count is ${near(iface).filter((entry) => entry.state === 'Full').length}`,
  ]);
}

const PATH_LEGEND = ['Status codes: s suppressed, d damped, h history, * valid, > best, i - internal', 'Origin codes: i - IGP, e - EGP, ? - incomplete', ''];

function pathRows(paths: readonly BgpPath[], hopFor: (path: BgpPath) => string): string[] {
  let last = '';
  return paths.map((path) => {
    const name = dots(path.net);
    const shown = name === last ? '' : name;
    last = name;
    const flags = `${path.usable ? '*' : ' '}${path.best ? '>' : ' '}${path.from.kind === 'ibgp' ? 'i' : ' '}`;
    return ` ${flags} ${pad(shown, 17)}${pad(hopFor(path), 20)}${lead(path.med, 6)} ${lead(path.from.kind === 'ebgp' ? '' : path.localPref, 6)} ${lead(path.from.kind === 'own' ? 32768 : 0, 6)} ${[...path.path, 'i'].join(' ')}`;
  });
}

const sorted = (paths: readonly BgpPath[]): BgpPath[] => [...paths].sort((a, b) => a.net.network - b.net.network || a.net.prefix - b.net.prefix || Number(b.best) - Number(a.best));

export function bgpTable(view: IosView): string[] {
  const bgp = world(view).bgp.get(view.id);
  if (!bgp || !view.conf.bgp) return ['% BGP not active'];
  if (bgp.paths.length === 0) return [];
  return [`BGP table version is ${bgp.paths.length + 1}, local router ID is ${formatIp(routerId(view))}`, ...PATH_LEGEND, `     ${pad('Network', 17)}${pad('Next Hop', 20)}Metric LocPrf Weight Path`, ...pathRows(sorted(bgp.paths), (path) => formatIp(path.nextHop ?? 0))];
}

const routerId = (view: IosView): Ip => view.conf.bgp?.routerId ?? Math.max(0, ...Object.values(view.conf.ifaces).map((iface) => iface.ip?.ip ?? 0));

export function bgpSummary(view: IosView): string[] {
  const bgp = world(view).bgp.get(view.id);
  if (!bgp || !view.conf.bgp) return ['% BGP not active'];
  return [
    `BGP router identifier ${formatIp(routerId(view))}, local AS number ${view.conf.bgp.asn}`,
    '',
    ...columns([16, 2, 13, 8, 8, 9, 5, 5, 9], [
      ['Neighbor', 'V', '          AS', ' MsgRcvd', ' MsgSent', '   TblVer', ' InQ', ' OutQ', ' Up/Down', '  State/PfxRcd'],
      ...bgp.sessions.map(({ neighbor, state }) => {
        const on = state === 'Established';
        return [formatIp(neighbor.ip), '4', lead(neighbor.asn, 12), lead(on ? 214 : 0, 8), lead(on ? 211 : 0, 8), lead(bgp.paths.length + 1, 9), lead(0, 4), lead(0, 5), lead(on ? '03:21:40' : 'never', 8), `  ${on ? (bgp.received.get(neighbor.ip) ?? []).length : neighbor.enabled ? state : 'Idle (Admin)'}`];
      }),
    ]),
  ];
}

export function bgpSent(view: IosView, ip: Ip, sent: boolean): string[] {
  const bgp = world(view).bgp.get(view.id);
  const session = bgp?.sessions.find(({ neighbor }) => neighbor.ip === ip);
  if (!bgp || !session) return ['% No such neighbor or address family'];
  const paths = sorted((sent ? bgp.sent : bgp.received).get(ip) ?? []);
  // The router's own number is put in front on the way out, so this table does not show it yet.
  const shown = sent ? paths.map((path) => ({ ...path, best: true, path: path.path.slice(session.neighbor.asn === view.conf.bgp?.asn ? 0 : 1) })) : paths.map((path) => ({ ...path, usable: true, best: bgp.paths.some((other) => other.best && other.from.ip === ip && other.net.network === path.net.network && other.net.prefix === path.net.prefix) }));
  return [...PATH_LEGEND, `     ${pad('Network', 17)}${pad('Next Hop', 20)}Metric LocPrf Weight Path`, ...pathRows(shown, (path) => formatIp(path.nextHop ?? 0)), '', `Total number of prefixes ${paths.length}`];
}

export function sharedBrief(view: IosView, protocol: 'vrrp' | 'hsrp'): string[] {
  const list = (world(view).gateways.get(view.id) ?? []).filter((entry) => entry.shared.protocol === protocol);
  if (protocol === 'vrrp') {
    return columns([19, 4, 4, 7, 4, 4, 9, 16], [['Interface', 'Grp', 'Pri', 'Time', 'Own', 'Pre', 'State', 'Master addr', 'Group addr'], ...list.map((entry) => [short(entry.iface), entry.shared.group, entry.priority, 3609, '', 'Y', { master: 'Master', backup: 'Backup', init: 'Init' }[entry.role], entry.holder === null ? '0.0.0.0' : formatIp(entry.holder), formatIp(entry.shared.ip)])]);
  }
  return [
    '                     P indicates configured to preempt.',
    '                     |',
    ...columns([12, 5, 4, 2, 9, 16, 16], [['Interface', 'Grp', 'Pri', 'P', 'State', 'Active', 'Standby', 'Virtual IP'], ...list.map((entry) => {
      const preempt = view.conf.ifaces[entry.iface].groups.find((group) => group.protocol === 'hsrp' && group.group === entry.shared.group)?.preempt;
      return [short(entry.iface), entry.shared.group, entry.priority, preempt ? 'P' : '', { master: 'Active', backup: 'Standby', init: 'Init' }[entry.role], entry.role === 'master' ? 'local' : entry.holder === null ? 'unknown' : formatIp(entry.holder), entry.role === 'backup' ? 'local' : 'unknown', formatIp(entry.shared.ip)];
    })]),
  ];
}

export const accessLists = ({ conf }: IosView, name?: string): string[] =>
  Object.entries(conf.acls).filter(([own]) => name === undefined || own === name).flatMap(([own, { extended, rules }]) => [`${extended ? 'Extended' : 'Standard'} IP access list ${own}`, ...rules.map((rule) => `    ${rule.seq} ${ruleText(rule, extended)}`)]);

export const prefixLists = ({ conf }: IosView): string[] => Object.entries(conf.lists).flatMap(([name, list]) => [`ip prefix-list ${name}: ${list.length} entries`, ...list.map((entry) => `   ${listText(name, entry).slice(`ip prefix-list ${name} `.length)}`)]);

export function bindings(view: IosView): string[] {
  const state = world(view);
  const leased = state.net.hosts.flatMap((host) => {
    const own = state.addressOf(host.id);
    return own?.server === view.id ? [[formatIp(own.ip), `01${host.mac.replaceAll(':', '')}`.match(/.{1,4}/g)?.join('.') ?? '', 'Dec 30 2026 09:00 AM', 'Automatic', 'Active']] : [];
  });
  return ['Bindings from all pools not associated with VRF:', ...columns([17, 28, 25, 11], [['IP address', 'Client-ID/Hardware address', 'Lease expiration', 'Type', 'State'], ...leased])];
}

export function lldp(view: IosView): string[] {
  if (!view.conf.extra.includes('lldp run')) return ['% LLDP is not enabled'];
  const rows = nearby(view, 'lldp').map(({ port, far, about }) => [about.name.slice(0, 19), short(port), 120, 'B,R', far]);
  return ['Capability codes:', '    (R) Router, (B) Bridge, (S) Station, (O) Other', '', ...columns([20, 15, 11, 16], [['Device ID', 'Local Intf', 'Hold-time', 'Capability', 'Port ID'], ...rows]), '', `Total entries displayed: ${rows.length}`];
}

export function cdp(view: IosView): string[] {
  const rows = nearby(view, 'cdp').map(({ port, far, about }) => [about.name.slice(0, 16), short(port).replace(/(\D+)/, '$1 '), 147, about.model.startsWith('C9') ? 'S I' : 'R', about.model.slice(0, 9), short(far).replace(/^(\D+)/, '$1 ')]);
  return ['Capability Codes: R - Router, T - Trans Bridge, B - Source Route Bridge', '                  S - Switch, H - Host, I - IGMP, r - Repeater, P - Phone', '', ...columns([17, 18, 11, 12, 10], [['Device ID', 'Local Intrfce', 'Holdtme', 'Capability', 'Platform', 'Port ID'], ...rows]), '', `Total cdp entries displayed : ${rows.length}`];
}

export function oneInterface(view: IosView, name: string): string[] {
  const own = view.conf.ifaces[name];
  const up = lineUp(view, name);
  const suspended = memberOf(view, name) === 'suspended';
  return [
    `${name} is ${own.shut ? 'administratively down' : up ? 'up' : 'down'}, line protocol is ${up ? `up${kindOf(name) === 'port' ? ' (connected)' : ''}` : suspended ? 'down (suspended)' : own.shut ? 'down' : kindOf(name) === 'port' ? 'down (notconnect)' : 'down'}`,
    `  Hardware is ${kindOf(name) === 'svi' ? 'Ethernet SVI' : kindOf(name) === 'bundle' ? 'EtherChannel' : 'Gigabit Ethernet'}, address is ${dotted(view.mac)} (bia ${dotted(view.mac)})`,
    ...(own.note ? [`  Description: ${own.note}`] : []),
    ...(own.ip ? [`  Internet address is ${formatIp(own.ip.ip)}/${own.ip.prefix}`] : []),
    `  MTU ${own.mtu ?? 1500} bytes, BW 1000000 Kbit/sec, DLY 10 usec,`,
    `  Encapsulation ${own.tag === undefined ? 'ARPA' : `802.1Q Virtual LAN, Vlan ID  ${own.tag}`}, loopback not set`,
    `  Full-duplex, 1000Mb/s, media type is 10/100/1000BaseTX`,
    '     0 input errors, 0 CRC, 0 frame, 0 overrun, 0 ignored',
  ];
}

export const oneRunning = (view: IosView, name: string): string[] => {
  const text = ['!', ...ifaceLines(name, view.conf.ifaces[name], view.conf), 'end'];
  return ['Building configuration...', '', `Current configuration : ${text.join('\n').length} bytes`, ...text];
};

export function arp(view: IosView): string[] {
  const state = world(view);
  const rows = Object.entries(view.conf.ifaces).flatMap(([name, own]) => {
    if (!own.ip || !state.isUp(view.id, name)) return [];
    const near = state.fabric.segment(view.id, name).flatMap((joint) => {
      const box = state.fabric.boxes.get(joint.device);
      const ip = box ? box.ifaces[joint.iface]?.ips[0]?.ip : state.addressOf(joint.device)?.ip;
      const mac = box?.mac ?? state.net.hosts.find((host) => host.id === joint.device)?.mac;
      return ip === undefined || !mac ? [] : [['Internet', formatIp(ip), '4', dotted(mac), 'ARPA', name]];
    });
    return [['Internet', formatIp(own.ip.ip), '-', dotted(view.mac), 'ARPA', name], ...near];
  });
  return columns([10, 17, 12, 16, 7], [['Protocol', 'Address', 'Age (min)', 'Hardware Addr', 'Type', 'Interface'], ...rows]);
}

export function macTable(view: IosView): string[] {
  const rows = world(view).fabric.learned(view.id).map(({ vlan, iface, mac }) => [lead(vlan, 4), dotted(mac), 'DYNAMIC', short(iface)]);
  return ['          Mac Address Table', '-------------------------------------------', '', ...columns([8, 18, 12], [['Vlan', 'Mac Address', 'Type', 'Ports'], ['----', '-----------', '--------', '-----'], ...rows]), `Total Mac Addresses for this criterion: ${rows.length}`];
}

export const maskText = (prefix: number): string => formatIp(maskOf(prefix));
