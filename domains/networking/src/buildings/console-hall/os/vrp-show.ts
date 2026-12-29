import { formatIp, maskOf, type Ip } from '../../../sim/addr';
import { columns, dashed, lead, nearby, pad, type Model, type World } from '../cli/console';
import { portKey, portOrder } from '../net/fabric';
import { lookup, shownMetric, type Route } from '../net/routing';
import { areaText, isBasic, kindOf, ruleText, vlanList, type VrpConf } from './vrp-conf';

/** The `display` commands of Huawei VRP. */

export interface VrpView {
  id: string;
  mac: string;
  model: Model;
  conf: VrpConf;
  world: World;
}

const byName = (a: string, b: string): number => (portOrder(a) < portOrder(b) ? -1 : 1);
const names = (view: VrpView, ...kinds: string[]): string[] => Object.keys(view.conf.ifaces).filter((name) => kinds.includes(kindOf(name))).sort(byName);
export const short = (name: string): string => name.replace('XGigabitEthernet', 'XGE').replace('GigabitEthernet', 'GE');
const memberOf = (view: VrpView, name: string) => view.world.state().fabric.members.get(portKey(view.id, name));

/** The cable, and what is spoken over it. */
export function status(view: VrpView, name: string): { physical: string; protocol: string } {
  const state = view.world.state();
  const own = view.conf.ifaces[name];
  if (own.shut) return { physical: '*down', protocol: 'down' };
  const kind = kindOf(name);
  const signal = state.fabric.signal.get(portKey(view.id, name)) === true;
  const up = kind === 'port' ? signal : state.isUp(view.id, name);
  if (kind === 'port' && own.trunk !== undefined) return { physical: up ? 'up' : 'down', protocol: memberOf(view, name) === 'bundled' ? 'up' : 'down' };
  const layer3 = kind !== 'bundle' && !own.l2;
  return { physical: up ? 'up' : 'down', protocol: up && (!layer3 || own.ip) ? (kind === 'loopback' ? 'up(s)' : 'up') : 'down' };
}

export const version = ({ model, conf }: VrpView): string[] => [
  'Huawei Versatile Routing Platform Software',
  `VRP (R) software, Version 5.170 (${model.name.split('-')[0]} V200R022C00SPC500)`,
  'Copyright (C) 2000-2022 HUAWEI TECH Co., Ltd.',
  `HUAWEI ${model.name} Routing Switch uptime is 3 weeks, 2 days, 4 hours, 11 minutes`,
  `Sysname: ${conf.sysname}`,
];

export function ipBrief(view: VrpView): string[] {
  const list = names(view, 'svi', 'loopback', 'sub').concat(names(view, 'port', 'bundle').filter((name) => !view.conf.ifaces[name].l2 && view.conf.ifaces[name].trunk === undefined));
  const rows = list.map((name) => {
    const { ip } = view.conf.ifaces[name];
    const { physical, protocol } = status(view, name);
    return [name, ip ? `${formatIp(ip.ip)}/${ip.prefix}` : 'unassigned', physical, protocol];
  });
  const ups = (at: number) => rows.filter((row) => row[at].startsWith('up')).length;
  return ['*down: administratively down', '^down: standby', '(l): loopback', '(s): spoofing', `The number of interface that is UP in Physical is ${ups(2)}`, `The number of interface that is DOWN in Physical is ${rows.length - ups(2)}`, `The number of interface that is UP in Protocol is ${ups(3)}`, `The number of interface that is DOWN in Protocol is ${rows.length - ups(3)}`, '', ...columns([34, 21, 11, 11], [['Interface', 'IP Address/Mask', 'Physical', 'Protocol'], ...rows])];
}

export function brief(view: VrpView): string[] {
  const row = (name: string, indent = '') => {
    const { physical, protocol } = status(view, name);
    return [indent + name, physical, protocol, physical === 'up' ? '0.01%' : '0%', physical === 'up' ? '0.01%' : '0%', 0, 0];
  };
  const free = names(view, 'port', 'sub').filter((name) => view.conf.ifaces[name].trunk === undefined);
  const trunks = names(view, 'bundle').flatMap((name) => [row(name), ...names(view, 'port').filter((port) => `Eth-Trunk${view.conf.ifaces[port].trunk}` === name).map((port) => row(port, '  '))]);
  return ['PHY: Physical', '*down: administratively down', '^down: standby', '(s): spoofing', 'InUti/OutUti: input utility/output utility', ...columns([28, 7, 9, 7, 8, 11], [['Interface', 'PHY', 'Protocol', 'InUti', 'OutUti', 'inErrors', 'outErrors'], ...trunks, ...free.map((name) => row(name)), ...names(view, 'svi', 'loopback').map((name) => row(name))])];
}

export function vlans(view: VrpView, only?: number): string[] {
  const { conf } = view;
  const state = view.world.state();
  const ids = Object.keys(conf.vlans).map(Number).filter((id) => only === undefined || id === only).sort((a, b) => a - b);
  if (ids.length === 0) return ['Error: The VLAN does not exist.'];
  const rows = ids.flatMap((id) => {
    const ports = names(view, 'port', 'bundle').flatMap((name) => {
      const own = conf.ifaces[name];
      if (!own.l2 || own.trunk !== undefined) return [];
      const carried = own.l2.type === 'trunk' ? own.l2.allow.some(([from, to]) => id >= from && id <= to) : own.l2.pvid === id;
      return carried ? [{ tagged: own.l2.pvid !== id, text: `${short(name)}(${state.fabric.isLive(view.id, name) ? 'U' : 'D'})` }] : [];
    });
    const groups = [['UT:', ports.filter((port) => !port.tagged)], ['TG:', ports.filter((port) => port.tagged)]] as const;
    const lines = groups.flatMap(([label, list]) => [...Array(Math.ceil(list.length / 4))].map((_, row) => `${row === 0 ? label : '   '}${list.slice(row * 4, row * 4 + 4).map(({ text }) => pad(text, 16)).join('')}`));
    return (lines.length > 0 ? lines : ['']).map((line, index) => `${pad(index === 0 ? id : '', 6)}${pad(index === 0 ? 'common' : '', 8)}${line}`.trimEnd());
  });
  return [`The total number of VLANs is : ${ids.length}`, '--------------------------------------------------------------------------------', 'U: Up;         D: Down;         TG: Tagged;         UT: Untagged;', '--------------------------------------------------------------------------------', '', 'VID   Type    Ports', '--------------------------------------------------------------------------------', ...rows, '', 'VID   Status  Property      MAC-LRN Statistics Description', '--------------------------------------------------------------------------------', ...ids.map((id) => `${pad(id, 6)}enable  default       enable  disable    ${conf.vlans[id] || `VLAN ${String(id).padStart(4, '0')}`}`)];
}

export const portVlan = (view: VrpView): string[] => [
  ...columns([24, 14, 6], [['Port', 'Link Type', 'PVID', 'Trunk VLAN List'], ['-------------------------------------------------------------------------------'], ...names(view, 'port', 'bundle').flatMap((name) => {
    const { l2, trunk } = view.conf.ifaces[name];
    return l2 && trunk === undefined ? [[name, l2.type, l2.pvid, l2.type === 'trunk' ? vlanList(l2.allow) : '-']] : [];
  })]),
];

export function ethTrunk(view: VrpView, only?: number): string[] {
  const list = names(view, 'bundle').filter((name) => only === undefined || name === `Eth-Trunk${only}`);
  if (list.length === 0) return ['Error: The trunk does not exist.'];
  const state = view.world.state();
  return list.flatMap((name) => {
    const id = Number(name.slice(9));
    const lacp = view.conf.ifaces[name].mode === 'lacp';
    const ports = names(view, 'port').filter((port) => view.conf.ifaces[port].trunk === id);
    const chosen = (port: string) => memberOf(view, port) === 'bundled';
    const up = state.isUp(view.id, name) ? 'up' : 'down';
    if (!lacp) {
      return [`Eth-Trunk${id}'s state information is:`, 'WorkingMode: NORMAL         Hash arithmetic: According to SIP-XOR-DIP', 'Least Active-linknumber: 1  Max Bandwidth-affected-linknumber: 8', `Operate status: ${pad(up, 12)}Number Of Up Port In Trunk: ${ports.filter(chosen).length}`, '--------------------------------------------------------------------------------', ...columns([30, 12], [['PortName', 'Status', 'Weight'], ...ports.map((port) => [port, chosen(port) ? 'Up' : 'Down', 1])])];
    }
    return [`Eth-Trunk${id}'s state information is:`, 'Local:', `LAG ID: ${pad(id, 20)}WorkingMode: LACP`, 'Preempt Delay: Disabled     Hash arithmetic: According to SIP-XOR-DIP', `System Priority: 32768      System ID: ${dashed(view.mac)}`, 'Least Active-linknumber: 1  Max Active-linknumber: 8', `Operate status: ${pad(up, 12)}Number Of Up Port In Trunk: ${ports.filter(chosen).length}`, '--------------------------------------------------------------------------------', ...columns([24, 10, 10, 9, 8, 8, 10], [['ActorPortName', 'Status', 'PortType', 'PortPri', 'PortNo', 'PortKey', 'PortState', 'Weight'], ...ports.map((port, index) => [port, chosen(port) ? 'Selected' : 'Unselect', '1GE', 32768, index + 1, 305, chosen(port) ? '10111100' : '10100010', 1])])];
  });
}

export function stpBrief(view: VrpView): string[] {
  const { fabric } = view.world.state();
  const ports = names(view, 'port', 'bundle').filter((name) => view.conf.ifaces[name].l2 && view.conf.ifaces[name].trunk === undefined && fabric.isLive(view.id, name));
  return columns([7, 28, 6, 12], [[' MSTID', '  Port', 'Role', 'STP State', 'Protection'], ...ports.map((name) => {
    const role = fabric.tree.roles.get(portKey(view.id, name)) ?? 'designated';
    return ['   0', `  ${name}`, { root: 'ROOT', designated: 'DESI', alternate: 'ALTE' }[role], role === 'alternate' ? 'DISCARDING' : 'FORWARDING', '  NONE'];
  })]);
}

export function stp(view: VrpView): string[] {
  const { fabric } = view.world.state();
  const root = fabric.tree.root === null ? undefined : fabric.boxes.get(fabric.tree.root);
  const up = names(view, 'port', 'bundle').find((name) => fabric.tree.roles.get(portKey(view.id, name)) === 'root');
  const cost = fabric.tree.cost.get(view.id) ?? 0;
  return [`-------[CIST Global Info][Mode ${view.conf.stp.mode.toUpperCase()}]-------`, `CIST Bridge         :${pad(view.conf.stp.priority, 5)}.${dashed(view.mac)}`, 'Config Times        :Hello 2s MaxAge 20s FwDly 15s MaxHop 20', 'Active Times        :Hello 2s MaxAge 20s FwDly 15s MaxHop 20', `CIST Root/ERPC      :${pad(root?.bridge?.priority ?? 0, 5)}.${dashed(root?.mac ?? '')} / ${cost}`, `CIST RegRoot/IRPC   :${pad(view.conf.stp.priority, 5)}.${dashed(view.mac)} / 0`, `CIST RootPortId     :${up ? `128.${names(view, 'port', 'bundle').indexOf(up) + 1} (${up})` : '0.0 (This bridge is the root)'}`, 'BPDU-Protection     :Disabled'];
}

const PROTO: Record<Route['kind'], string> = { connected: 'Direct', static: 'Static', ospf: 'OSPF', 'ospf-ext': 'O_ASE', ebgp: 'EBGP', ibgp: 'IBGP' };

export function routes(view: VrpView, ip?: Ip): string[] {
  const table = view.world.state().tableOf(view.id);
  const wanted = ip === undefined ? table : [lookup(table, ip)].filter((route) => route !== undefined);
  if (wanted.length === 0) return [];
  const own = (iface: string) => formatIp(view.conf.ifaces[iface]?.ip?.ip ?? 0);
  const rows = [...wanted].sort((a, b) => a.net.network - b.net.network || a.net.prefix - b.net.prefix).flatMap((route) => {
    const name = `${formatIp(route.net.network)}/${route.net.prefix}`;
    if (route.discard) return [[name, 'Static', route.distance, 0, 'DB', '0.0.0.0', 'NULL0']];
    const lines = route.hops.map((hop, index) => [index === 0 ? name : '', PROTO[route.kind], route.distance, shownMetric(route), route.kind === 'static' ? 'RD' : 'D', hop.via === null ? own(hop.iface) : formatIp(hop.via), hop.iface]);
    if (route.kind === 'connected' && route.net.prefix < 32 && ip === undefined) for (const { iface } of route.hops) lines.push([`${own(iface)}/32`, 'Direct', 0, 0, 'D', '127.0.0.1', iface]);
    return lines;
  });
  return ['Route Flags: R - relay, D - download to fib', '------------------------------------------------------------------------------', 'Routing Tables: Public', `         Destinations : ${rows.length}       Routes : ${rows.length}`, '', ...columns([20, 7, 6, 11, 6, 16], [['Destination/Mask', 'Proto', 'Pre', 'Cost', 'Flags', 'NextHop', 'Interface'], [''], ...rows])];
}

export function ospfPeers(view: VrpView, short: boolean): string[] {
  const state = view.world.state();
  const list = state.neighbors.get(view.id) ?? [];
  const [pid] = Object.keys(view.conf.ospf);
  if (pid === undefined) return [];
  const box = state.fabric.boxes.get(view.id);
  const head = ['', `\t OSPF Process ${pid} with Router ID ${formatIp(view.conf.ospf[pid].routerId ?? Math.max(0, ...Object.values(view.conf.ifaces).map((iface) => iface.ip?.ip ?? 0)))}`];
  const area = (iface: string) => areaText(box?.ospf?.ifaces[iface].area ?? 0);
  if (short) return [...head, '\t\t  Peer Statistic Information', ' ----------------------------------------------------------------------------', ...columns([17, 33, 17], [[' Area Id', 'Interface', 'Neighbor id', 'State'], ...list.map((entry) => [` ${area(entry.iface)}`, entry.iface, formatIp(entry.routerId), entry.state])]), ' ----------------------------------------------------------------------------'];
  return [...head, '\t\t Neighbors', ...list.flatMap((entry) => ['', ` Area ${area(entry.iface)} interface ${formatIp(view.conf.ifaces[entry.iface].ip?.ip ?? 0)}(${entry.iface})'s neighbors`, ` Router ID: ${pad(formatIp(entry.routerId), 21)}Address: ${formatIp(entry.ip)}`, `   State: ${entry.state}  Mode:Nbr is  Master  Priority: 1`, `   MTU: ${view.conf.ifaces[entry.iface].ospf.mtu ? (view.conf.ifaces[entry.iface].mtu ?? 1500) : 0}`, '   Dead timer due in 34  sec', '   Neighbor is up for 03:12:44'])];
}

export function ospfInterfaces(view: VrpView, name?: string): string[] {
  const state = view.world.state();
  const box = state.fabric.boxes.get(view.id);
  const list = Object.entries(box?.ospf?.ifaces ?? {}).filter(([iface]) => name === undefined || iface === name).sort(([a], [b]) => byName(a, b));
  const [pid] = Object.keys(view.conf.ospf);
  if (pid === undefined) return [];
  const type = (value: string) => (value === 'p2p' ? 'P2P' : 'Broadcast');
  const address = (iface: string) => formatIp(view.conf.ifaces[iface].ip?.ip ?? 0);
  if (name === undefined) {
    const areas = [...new Set(list.map(([, ospf]) => ospf.area))];
    return ['', `\t OSPF Process ${pid} with Router ID ${formatIp(box?.ospf?.routerId ?? 0)}`, '\t\t Interfaces', ...areas.flatMap((id) => ['', ` Area: ${areaText(id)}`, ...columns([17, 13, 8, 6, 5], [[' IP Address', 'Type', 'State', 'Cost', 'Pri', 'Interface'], ...list.filter(([, ospf]) => ospf.area === id).map(([iface, ospf]) => [` ${address(iface)}`, type(ospf.type), state.isUp(view.id, iface) ? (ospf.type === 'p2p' ? 'P-2-P' : 'DR') : 'Down', ospf.cost, 1, iface])])])];
  }
  return list.flatMap(([iface, ospf]) => ['', ` Interface: ${address(iface)} (${iface})`, ` Cost: ${ospf.cost}       State: ${state.isUp(view.id, iface) ? 'DR' : 'Down'}        Type: ${type(ospf.type)}    MTU: ${view.conf.ifaces[iface].mtu ?? 1500}`, ' Priority: 1', ...(ospf.passive ? [' Silent interface, No hellos'] : []), ` Timers: Hello ${ospf.hello} , Dead ${ospf.dead} , Poll  120 , Retransmit 5 , Transmit Delay 1`]);
}

export function vrrpBrief(view: VrpView): string[] {
  const list = view.world.state().gateways.get(view.id) ?? [];
  const count = (role: string) => list.filter((entry) => entry.role === role).length;
  return [`Total:${pad(list.length, 6)}Master:${pad(count('master'), 6)}Backup:${pad(count('backup'), 6)}Non-active:${count('init')}`, ...columns([6, 14, 25, 9], [['VRID', 'State', 'Interface', 'Type', 'Virtual IP'], ['----------------------------------------------------------------'], ...list.map((entry) => [entry.shared.group, { master: 'Master', backup: 'Backup', init: 'Initialize' }[entry.role], entry.iface, 'Normal', formatIp(entry.shared.ip)])])];
}

export function vrrp(view: VrpView): string[] {
  const list = view.world.state().gateways.get(view.id) ?? [];
  return list.flatMap((entry) => {
    const own = view.conf.ifaces[entry.iface].groups.find((group) => group.group === entry.shared.group);
    return [`  ${entry.iface} | Virtual Router ${entry.shared.group}`, `    State : ${{ master: 'Master', backup: 'Backup', init: 'Initialize' }[entry.role]}`, `    Virtual IP : ${formatIp(entry.shared.ip)}`, `    Master IP : ${entry.holder === null ? '0.0.0.0' : formatIp(entry.holder)}`, `    PriorityRun : ${entry.priority}`, `    PriorityConfig : ${entry.shared.priority}`, `    Preempt : ${own?.preempt ? 'YES   Delay Time : 0 s' : 'NO'}`, ...(own?.tracks ?? []).map(({ iface, drop }) => `    Track IF : ${iface}   Priority reduced : ${drop}`), ''];
  });
}

export const acls = ({ conf }: VrpView, only?: string): string[] =>
  Object.entries(conf.acls).filter(([name]) => only === undefined || name === only).flatMap(([name, rules]) => [`${isBasic(name) ? 'Basic' : 'Advanced'} ACL ${name}, ${rules.length} rule${rules.length === 1 ? '' : 's'}`, "Acl's step is 5", ...rules.map((rule) => ` ${ruleText(rule, rule.id, isBasic(name))}`), '']);

export function lldp(view: VrpView): string[] {
  if (!view.conf.extra.includes('lldp enable')) return ['Error: Global LLDP is not enabled.'];
  return columns([16, 26, 24], [['Local Intf', 'Neighbor Dev', 'Neighbor Intf', 'Exptime(s)'], ...nearby(view, 'lldp').map(({ port, far, about }) => [short(port), about.name, far, 109])]);
}

export function leases(view: VrpView): string[] {
  const state = view.world.state();
  const pools = state.fabric.boxes.get(view.id)?.pools ?? [];
  return pools.flatMap((pool) => {
    const used = state.net.hosts.filter((host) => {
      const own = state.addressOf(host.id);
      return own?.server === view.id && own.prefix === pool.net.prefix && (own.ip & maskOf(pool.net.prefix)) >>> 0 === pool.net.network;
    });
    return ['-----------------------------------------------------------------------', `Pool-name        : ${pool.name}`, `Gateway-0        : ${pool.gateway === null ? '-' : formatIp(pool.gateway)}`, `Network          : ${formatIp(pool.net.network)}`, `Mask             : ${formatIp(maskOf(pool.net.prefix))}`, `Used             : ${used.length}`, ...used.map((host) => `  ${pad(formatIp(state.addressOf(host.id)?.ip ?? 0), 18)}${dashed(host.mac)}   86012   Used`)];
  });
}

export function macTable(view: VrpView): string[] {
  const rows = view.world.state().fabric.learned(view.id).map(({ vlan, iface, mac }) => [dashed(mac), `${vlan}/-/-`, short(iface), 'dynamic']);
  return ['-------------------------------------------------------------------------------', ...columns([15, 35, 20], [['MAC Address', 'VLAN/VSI/BD', 'Learned-From', 'Type'], ...rows]), '-------------------------------------------------------------------------------', `Total items displayed = ${rows.length}`];
}

export function oneInterface(view: VrpView, name: string): string[] {
  const own = view.conf.ifaces[name];
  const { physical, protocol } = status(view, name);
  return [`${name} current state : ${own.shut ? 'Administratively DOWN' : physical.toUpperCase()}`, `Line protocol current state : ${protocol.toUpperCase()}`, `Description:${own.note ?? ''}`, ...(own.l2 ? [`Switch Port, Link-type : ${own.l2.type}(configured), PVID : ${pad(own.l2.pvid, 5)}, TPID : 8100(Hex), The Maximum Frame Length is 9216`] : [`Route Port,The Maximum Transmit Unit is ${own.mtu ?? 1500}`, own.ip ? `Internet Address is ${formatIp(own.ip.ip)}/${own.ip.prefix}` : 'Internet protocol processing : disabled']), `IP Sending Frames' Format is PKTFMT_ETHNT_2, Hardware address is ${dashed(view.mac)}`, `Speed : 1000,  Loopback: NONE`, `Input:  0 total errors, ${lead(0, 1)} CRC`];
}
