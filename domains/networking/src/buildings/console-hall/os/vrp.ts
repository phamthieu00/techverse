import { formatIp, maskOf, parseIp, type Ip } from '../../../sim/addr';
import { address, delay, echoOf, filter, listHelp, mask, number, pipe, rest, stops, word, type Console, type Machine, type Model, type Tells, type World } from '../cli/console';
import { commands, finish, parse, suggest, type Args, type Command, type Kind, type Kinds, type Table } from '../cli/grammar';
import { ALL_VLANS, dropVlans, eachVlan, joinVlans, vlansOf, type AclRule, type Vlans, type Wild } from '../net/model';
import { netOf, sameNet } from '../net/routing';
import { areaText, factory, freshIface, ifaceLines, isBasic, kindOf, lines, mean, type VrpConf, type VrpGroup, type VrpIface } from './vrp-conf';
import * as show from './vrp-show';

/** Huawei VRP 5: `display` instead of `show`, `undo` instead of `no`, and defaults of its own. */

const TYPES = ['GigabitEthernet', 'XGigabitEthernet', 'Eth-Trunk', 'LoopBack', 'Vlanif', 'NULL'];

type Mode = 'user' | 'system' | 'if' | 'vlan' | 'ospf' | 'area' | 'acl' | 'pool';

function readIface(words: readonly string[], at: number): { name: string; used: number } | null {
  const match = /^([a-z-]+)([\d/.]*)$/i.exec(words[at] ?? '');
  if (!match) return null;
  const wanted = match[1].toLowerCase();
  const types = wanted === 'ge' ? ['GigabitEthernet'] : wanted === 'xge' ? ['XGigabitEthernet'] : TYPES.filter((type) => type.toLowerCase().startsWith(wanted));
  if (types.length !== 1) return null;
  if (match[2] !== '') return { name: types[0] + match[2], used: 1 };
  return /^[\d/.]+$/.test(words[at + 1] ?? '') ? { name: types[0] + words[at + 1], used: 2 } : null;
}

/** `10 20 to 30` */
function readList(text: string): Vlans | null {
  const words = text.trim().split(/\s+/);
  const ids: number[] = [];
  for (let at = 0; at < words.length; at += 1) {
    const from = Number(words[at]);
    const range = words[at + 1] === 'to';
    const to = range ? Number(words[at + 2]) : from;
    if (!(from >= 1 && to <= 4094 && from <= to)) return null;
    for (let id = from; id <= to; id += 1) ids.push(id);
    if (range) at += 2;
  }
  return ids.length > 0 ? vlansOf(ids) : null;
}

const PORTS: Record<string, number> = { www: 80, telnet: 23, domain: 53, ftp: 21, smtp: 25 };
const WRONG = "Error: Wrong parameter found at '^' position.";

function readRule(action: AclRule['action'], text: string, basic: boolean): AclRule | null {
  const words = text.split(/\s+/).filter(Boolean);
  const rule: AclRule = { action, proto: 'ip', src: { net: 0, wild: 0xffffffff }, dst: { net: 0, wild: 0xffffffff } };
  let at = 0;
  if (!basic) {
    const proto = (['ip', 'tcp', 'udp', 'icmp'] as const).find((name) => name === words[0]);
    if (!proto) return null;
    rule.proto = proto;
    at = 1;
  }
  while (at < words.length) {
    const key = words[at];
    if ('source'.startsWith(key) || (!basic && key.length > 1 && 'destination'.startsWith(key))) {
      let wild: Wild = { net: 0, wild: 0xffffffff };
      if (words[at + 1] === 'any') at += 2;
      else {
        const ip = parseIp(words[at + 1] ?? '');
        const bits = words[at + 2] === '0' ? 0 : parseIp(words[at + 2] ?? '');
        if (ip === null || bits === null) return null;
        wild = { net: (ip & ~bits) >>> 0, wild: bits };
        at += 3;
      }
      if (key.startsWith('s')) rule.src = wild;
      else rule.dst = wild;
    } else if (!basic && key === 'destination-port' && (rule.proto === 'tcp' || rule.proto === 'udp')) {
      const port = (value: string | undefined) => (value === undefined ? NaN : (PORTS[value] ?? Number(value)));
      if (words[at + 1] === 'eq') {
        rule.port = [port(words[at + 2]), port(words[at + 2])];
        at += 3;
      } else if (words[at + 1] === 'range') {
        rule.port = [port(words[at + 2]), port(words[at + 3])];
        at += 4;
      } else return null;
      if (rule.port.some((value) => !Number.isInteger(value))) return null;
    } else return null;
  }
  return rule;
}

const HELP: Record<string, string> = {
  'system-view': 'Enter the system view', display: 'Display information', save: 'Save current configuration', reboot: 'Reboot system', ping: 'Send echo messages', tracert: 'Trace route to host', quit: 'Exit from current mode and enter prior mode', return: 'Enter the privileged mode', undo: 'Negate a command or set its defaults',
  sysname: 'Specify the host name', vlan: 'Virtual LAN', batch: 'Batch process', interface: 'Specify the interface configuration view', ip: 'Specify IP configurations', 'route-static': 'Establish a static route', ospf: 'OSPF protocol', acl: 'Specify ACL configuration', dhcp: 'DHCP', stp: 'Spanning tree protocol', port: 'Configure port settings', 'link-type': 'Set the link type of the port', 'allow-pass': 'Allow VLANs to pass through the trunk', pvid: 'Specify the default VLAN of the port', default: 'Specify the default VLAN of an access port', 'eth-trunk': 'Join the port to an Eth-Trunk', mode: 'Working mode', lacp: 'LACP mode', manual: 'Manual load-balancing mode', trunkport: 'Add member ports to the Eth-Trunk',
  vrrp: 'Virtual Router Redundancy Protocol', vrid: 'Virtual router identifier', 'virtual-ip': 'Virtual IP address', priority: 'Priority', track: 'Track an interface', description: 'Specify the description', shutdown: 'Shut down the interface', nat: 'Network address translation', 'traffic-filter': 'Filter packets with an ACL', network: 'Specify a network', area: 'Specify an OSPF area', 'silent-interface': 'Do not send hellos on an interface', 'import-route': 'Import external routes', 'default-route-advertise': 'Advertise the default route', rule: 'Specify an ACL rule', 'current-configuration': 'Current configuration', 'saved-configuration': 'Saved configuration', this: 'Configuration of the current view', 'routing-table': 'Routing table', brief: 'Brief information', 'preempt-mode': 'Preemption', all: 'All',
};

type Row = Table<VrpConsole>;

const DISPLAY: Row = {
  'display version': (c) => show.version(c.view),
  'display ip interface brief': (c) => show.ipBrief(c.view),
  'display interface brief': (c) => show.brief(c.view),
  'display interface <iface:iface>': (c, a) => show.oneInterface(c.view, a.str('iface')),
  'display vlan': (c) => show.vlans(c.view),
  'display vlan <id:vlan>': (c, a) => show.vlans(c.view, a.num('id')),
  'display port vlan': (c) => show.portVlan(c.view),
  'display eth-trunk': (c) => show.ethTrunk(c.view),
  'display eth-trunk <id:trunk>': (c, a) => show.ethTrunk(c.view, a.num('id')),
  'display mac-address': (c) => show.macTable(c.view),
  'display stp': (c) => show.stp(c.view),
  'display stp brief': (c) => show.stpBrief(c.view),
  'display ip routing-table': (c) => show.routes(c.view),
  'display ip routing-table <ip:ip>': (c, a) => show.routes(c.view, a.num('ip')),
  'display ospf peer': (c) => show.ospfPeers(c.view, false),
  'display ospf peer brief': (c) => show.ospfPeers(c.view, true),
  'display ospf interface': (c) => show.ospfInterfaces(c.view),
  'display ospf interface <iface:iface>': (c, a) => show.ospfInterfaces(c.view, a.str('iface')),
  'display vrrp': (c) => show.vrrp(c.view),
  'display vrrp brief': (c) => show.vrrpBrief(c.view),
  'display acl all': (c) => show.acls(c.view),
  'display acl <id:acl>': (c, a) => show.acls(c.view, String(a.num('id'))),
  'display lldp neighbor brief': (c) => show.lldp(c.view),
  'display ip pool': (c) => show.leases(c.view),
  'display current-configuration': (c) => c.machine.text(),
  'display current-configuration interface <iface:iface>': (c, a) => ['#', ...ifaceLines(a.str('iface'), c.conf.ifaces[a.str('iface')]), '#', 'return'],
  'display saved-configuration': (c) => c.machine.storedText() ?? ['Info: The device has not saved the configuration.'],
  'display this': (c) => c.here(),
  'ping <ip:ip>': (c, a) => c.ping(a.num('ip')),
  'ping -a <from:ip> <ip:ip>': (c, a) => c.ping(a.num('ip'), a.num('from')),
  'tracert <ip:ip>': (c, a) => c.trace(a.num('ip')),
};

const USER: Row = {
  ...DISPLAY,
  'system-view': (c) => {
    c.enter('system');
    return ['Enter system view, return user view with Ctrl+Z.'];
  },
  save: (c) => {
    c.ask('The current configuration will be written to the device.\nAre you sure to continue?[Y/N]', (answer) => {
      if (!/^y/i.test(answer)) return [];
      c.machine.store();
      return ['Now saving the current configuration to the slot 0.', 'Save the configuration successfully.'];
    });
  },
  reboot: (c) => {
    c.ask('System will reboot! Continue?[Y/N]', (answer) => {
      if (!/^y/i.test(answer)) return [];
      c.machine.restart();
      return ['', '*** The device restarts and reads its saved configuration ***', ''];
    });
  },
  quit: () => [],
  return: () => [],
  'terminal monitor': () => ['Info: Current terminal monitor is on.'],
  'undo terminal monitor': () => ['Info: Current terminal monitor is off.'],
  'screen-length 0 temporary': () => ['Info: The configuration takes effect on the current user terminal interface only.'],
};

const each = (change: (iface: VrpIface, a: Args, name: string, c: VrpConsole) => string[] | void) => (c: VrpConsole, a: Args): string[] | void => {
  for (const name of c.targets) {
    const problem = change(c.conf.ifaces[name], a, name, c);
    if (problem) return problem;
  }
};

const switched = (change: (l2: NonNullable<VrpIface['l2']>, a: Args, c: VrpConsole) => string[] | void) =>
  each((iface, a, _, c) => {
    if (iface.trunk !== undefined) return [`Error: The port is a member of Eth-Trunk${iface.trunk}. Configure the Eth-Trunk instead.`];
    return iface.l2 ? change(iface.l2, a, c) : ["Error: Unrecognized command found at '^' position."];
  });

function linkType(type: 'access' | 'trunk' | 'hybrid') {
  return switched((l2) => {
    if (l2.type === type) return;
    const touched = l2.pvid !== 1 || l2.allow.length !== 1 || l2.allow[0][1] !== 1;
    if (touched) return ['Error: Please renew the default configurations.'];
    l2.type = type;
  });
}

function route(c: VrpConsole, a: Args): string[] | void {
  const net = { network: (a.num('net') & maskOf(a.num('mask'))) >>> 0, prefix: a.num('mask') };
  const via = a.has('via') ? a.num('via') : undefined;
  const out = a.has('out') ? a.str('out') : undefined;
  if (via !== undefined && Object.values(c.conf.ifaces).some((iface) => iface.ip?.ip === via)) return ['Error: The next hop address is invalid.'];
  c.conf.routes = [...c.conf.routes.filter((other) => !(sameNet(other.net, net) && other.via === via && other.out === out)), { net, via, out, preference: a.has('preference') ? a.num('preference') : 60 }];
}

function unroute(c: VrpConsole, a: Args): string[] | void {
  const net = { network: (a.num('net') & maskOf(a.num('mask'))) >>> 0, prefix: a.num('mask') };
  const before = c.conf.routes.length;
  c.conf.routes = c.conf.routes.filter((other) => !(sameNet(other.net, net) && (!a.has('via') || other.via === a.num('via'))));
  if (c.conf.routes.length === before) return ['Error: The route does not exist.'];
}

const openAcl = (c: VrpConsole, a: Args) => {
  c.conf.acls[a.num('id')] ??= [];
  c.enter('acl', [String(a.num('id'))]);
};

const extra = (line: string) => (c: VrpConsole) => {
  if (!c.conf.extra.includes(line)) c.conf.extra.push(line);
};

const priority = (c: VrpConsole, value: number): string[] | void => {
  if (value % 4096 !== 0) return ['Error: The priority must be a multiple of 4096.'];
  c.conf.stp.priority = value;
};

const SYSTEM: Row = {
  ...DISPLAY,
  quit: (c) => c.enter('user'),
  return: (c) => c.enter('user'),
  'sysname <name:word>': (c, a) => void (c.conf.sysname = a.str('name')),
  'vlan batch <list:list>': (c, a) => {
    for (const id of eachVlan(a.get<Vlans>('list'))) c.conf.vlans[id] ??= '';
    return ['Info: This operation may take a few seconds. Please wait for a moment...done.'];
  },
  'undo vlan batch <list:list>': (c, a) => {
    for (const id of eachVlan(a.get<Vlans>('list'))) if (id !== 1) delete c.conf.vlans[id];
  },
  'vlan <id:vlan>': (c, a) => {
    c.conf.vlans[a.num('id')] ??= '';
    c.enter('vlan', [String(a.num('id'))]);
  },
  'undo vlan <id:vlan>': (c, a) => {
    if (a.num('id') === 1) return ['Error: The default VLAN cannot be deleted.'];
    if (c.conf.ifaces[`Vlanif${a.num('id')}`]) return ['Error: The VLAN has a L3 interface. Please delete it first.'];
    delete c.conf.vlans[a.num('id')];
  },
  'interface <iface:newiface>': (c, a) => {
    const name = a.str('iface');
    if (kindOf(name) === 'svi' && c.conf.vlans[name.slice(6)] === undefined) return ['Error: The VLAN does not exist.'];
    c.conf.ifaces[name] ??= { ...freshIface(name.startsWith('Eth-Trunk') && !name.includes('.') && c.machine.model.role === 'switch'), ...(kindOf(name) === 'bundle' ? { mode: 'manual' as const } : {}) };
    c.enter('if', [name]);
  },
  'undo interface <iface:iface>': (c, a) => {
    const name = a.str('iface');
    if (kindOf(name) === 'port') return ['Error: The interface cannot be deleted.'];
    if (Object.values(c.conf.ifaces).some((iface) => `Eth-Trunk${iface.trunk}` === name)) return ['Error: The trunk has member ports. Remove them first.'];
    delete c.conf.ifaces[name];
  },
  'port-group group-member <from:iface> to <to:iface>': (c, a) => {
    const all = c.machine.model.ports.map((port) => port.name);
    c.enter('if', all.slice(all.indexOf(a.str('from')), all.indexOf(a.str('to')) + 1));
    if (c.targets.length === 0) {
      c.enter('system');
      return [WRONG];
    }
  },
  'ip route-static <net:ip> <mask:mask> <via:ip>': route,
  'ip route-static <net:ip> <mask:mask> <via:ip> preference <preference:byte>': route,
  'ip route-static <net:ip> <mask:mask> <out:anyiface>': route,
  'ip route-static <net:ip> <mask:mask> <out:anyiface> <via:ip>': route,
  'undo ip route-static <net:ip> <mask:mask>': unroute,
  'undo ip route-static <net:ip> <mask:mask> <via:ip>': unroute,
  'undo ip route-static <net:ip> <mask:mask> <via:ip> preference <preference:byte>': unroute,
  ospf: (c) => c.openOspf(1),
  'ospf <pid:pid>': (c, a) => c.openOspf(a.num('pid')),
  'ospf <pid:pid> router-id <id:ip>': (c, a) => c.openOspf(a.num('pid'), a.num('id')),
  'undo ospf <pid:pid>': (c, a) => void delete c.conf.ospf[a.num('pid')],
  'acl <id:acl>': openAcl,
  'acl number <id:acl>': openAcl,
  'undo acl <id:acl>': (c, a) => void delete c.conf.acls[a.num('id')],
  'undo acl number <id:acl>': (c, a) => void delete c.conf.acls[a.num('id')],
  'dhcp enable': (c) => {
    c.conf.dhcp = true;
    return ['Info: The operation may take a few seconds. Please wait for a moment.done.'];
  },
  'undo dhcp enable': (c) => void (c.conf.dhcp = false),
  'ip pool <name:word>': (c, a) => {
    c.conf.pools[a.str('name')] ??= { dns: [], excluded: [] };
    c.enter('pool', [a.str('name')]);
    return ['Info: It is successful to create an IP address pool.'];
  },
  'undo ip pool <name:word>': (c, a) => void delete c.conf.pools[a.str('name')],
  'stp enable': () => {},
  'stp mode <mode:stpmode>': (c, a) => {
    c.conf.stp.mode = a.str('mode') as VrpConf['stp']['mode'];
    return ['Info: This operation may take a few seconds. Please wait for a moment...done.'];
  },
  'stp priority <value:bridge>': (c, a) => priority(c, a.num('value')),
  'stp instance 0 priority <value:bridge>': (c, a) => priority(c, a.num('value')),
  'stp root primary': (c) => priority(c, 0),
  'stp root secondary': (c) => priority(c, 4096),
  'stp instance 0 root primary': (c) => priority(c, 0),
  'stp instance 0 root secondary': (c) => priority(c, 4096),
  'undo stp priority': (c) => priority(c, 32768),
  'undo stp root': (c) => priority(c, 32768),
  'lldp enable': extra('lldp enable'),
  'undo info-center enable': (c) => {
    extra('undo info-center enable')(c);
    return ['Info: Information center is disabled.'];
  },
  'info-center enable': (c) => void (c.conf.extra = c.conf.extra.filter((line) => line !== 'undo info-center enable')),
};

const VLAN: Row = {
  ...DISPLAY,
  quit: (c) => c.enter('system'),
  return: (c) => c.enter('user'),
  'description <text:line>': (c, a) => void (c.conf.vlans[c.targets[0]] = a.str('text')),
  'name <text:word>': (c, a) => void (c.conf.vlans[c.targets[0]] = a.str('text')),
  'undo description': (c) => void (c.conf.vlans[c.targets[0]] = ''),
};

const group = (change: (own: VrpGroup, a: Args) => string[] | void, check?: (iface: VrpIface, a: Args) => string[] | void) =>
  each((iface, a) => {
    const problem = check?.(iface, a);
    if (problem) return problem;
    let own = iface.groups.find((entry) => entry.group === a.num('vrid'));
    if (!own) {
      if (!a.has('ip')) return ['Error: The virtual router does not exist.'];
      own = { group: a.num('vrid'), priority: 100, preempt: true, tracks: [] };
      iface.groups.push(own);
    }
    return change(own, a);
  });

const timers: Row = Object.fromEntries(
  ([['cost', 'cost'], ['timer hello', 'hello'], ['timer dead', 'dead']] as const).flatMap(([text, key]) => [
    [`ospf ${text} <value:pid>`, each((iface, a) => void (iface.ospf[key] = a.num('value')))],
    [`undo ospf ${text}`, each((iface) => void delete iface.ospf[key])],
  ]),
);

const needsDhcp = (mode: NonNullable<VrpIface['dhcp']>) =>
  each((iface, _, __, c) => {
    if (!c.conf.dhcp) return ['Error: Please enable DHCP in the system view first.'];
    if (mode === 'interface' && !iface.ip) return ['Error: Please configure the IP address of the interface first.'];
    iface.dhcp = mode;
  });

const IF: Row = {
  ...DISPLAY,
  quit: (c) => c.enter('system'),
  return: (c) => c.enter('user'),
  'description <text:line>': each((iface, a) => void (iface.note = a.str('text'))),
  'undo description': each((iface) => void delete iface.note),
  shutdown: each((iface) => void (iface.shut = true)),
  'undo shutdown': each((iface) => void (iface.shut = false)),
  'port link-type access': linkType('access'),
  'port link-type trunk': linkType('trunk'),
  'port link-type hybrid': linkType('hybrid'),
  'undo port link-type': switched((l2) => void Object.assign(l2, { type: 'hybrid', pvid: 1, allow: [[1, 1]] })),
  'port default vlan <id:vlan>': switched((l2, a, c) => {
    if (l2.type !== 'access') return ['Error: The link type of the interface is not access. Set it with "port link-type access" first.'];
    if (c.conf.vlans[a.num('id')] === undefined) return ['Error: The VLAN does not exist.'];
    l2.pvid = a.num('id');
  }),
  'undo port default vlan': switched((l2) => void (l2.pvid = 1)),
  'port trunk pvid vlan <id:vlan>': switched((l2, a) => {
    if (l2.type !== 'trunk') return ['Error: The link type of the interface is not trunk. Set it with "port link-type trunk" first.'];
    l2.pvid = a.num('id');
  }),
  'undo port trunk pvid vlan': switched((l2) => void (l2.pvid = 1)),
  'port trunk allow-pass vlan all': switched((l2) => {
    if (l2.type !== 'trunk') return ['Error: The link type of the interface is not trunk. Set it with "port link-type trunk" first.'];
    l2.allow = ALL_VLANS;
  }),
  'port trunk allow-pass vlan <list:list>': switched((l2, a) => {
    if (l2.type !== 'trunk') return ['Error: The link type of the interface is not trunk. Set it with "port link-type trunk" first.'];
    // Unlike on Cisco, this adds to what is already there.
    l2.allow = joinVlans(l2.allow, a.get<Vlans>('list'));
  }),
  'undo port trunk allow-pass vlan all': switched((l2) => void (l2.allow = [])),
  'undo port trunk allow-pass vlan <list:list>': switched((l2, a) => void (l2.allow = dropVlans(l2.allow, a.get<Vlans>('list')))),
  'eth-trunk <id:trunk>': each((iface, a, name, c) => {
    if (kindOf(name) !== 'port') return [WRONG];
    if (!c.conf.ifaces[`Eth-Trunk${a.num('id')}`]) return ['Error: The trunk does not exist.'];
    if (iface.trunk !== undefined && iface.trunk !== a.num('id')) return ['Error: The port is already a member of another trunk.'];
    iface.trunk = a.num('id');
    if (iface.l2) iface.l2 = freshIface(true).l2;
    return ['Info: This operation may take a few seconds. Please wait for a moment...done.'];
  }),
  'undo eth-trunk': each((iface) => void delete iface.trunk),
  'trunkport <from:iface>': (c, a) => c.addMembers([a.str('from')]),
  'trunkport gigabitethernet <from:portno> to <to:portno>': (c, a) => {
    const all = c.machine.model.ports.map((port) => port.name);
    const [from, to] = [all.indexOf(`GigabitEthernet${a.str('from')}`), all.indexOf(`GigabitEthernet${a.str('to')}`)];
    return from < 0 || to < from ? [WRONG] : c.addMembers(all.slice(from, to + 1));
  },
  'mode lacp': (c) => c.setMode('lacp'),
  'mode lacp-static': (c) => c.setMode('lacp'),
  'mode manual load-balance': (c) => c.setMode('manual'),
  'ip address <ip:ip> <mask:mask>': each((iface, a, name, c) => {
    if (iface.l2) return ["Error: Unrecognized command found at '^' position."];
    const own = { ip: a.num('ip'), prefix: a.num('mask') };
    const net = netOf(own);
    if (own.prefix < 31 && (own.ip === net.network || own.ip === net.network + 2 ** (32 - own.prefix) - 1)) return ['Error: The specified IP address is invalid.'];
    const other = Object.entries(c.conf.ifaces).find(([id, { ip }]) => id !== name && ip && (netOf(ip).network & maskOf(Math.min(ip.prefix, own.prefix))) >>> 0 === (net.network & maskOf(Math.min(ip.prefix, own.prefix))) >>> 0);
    if (other) return ['Error: The specified address conflicts with another address.'];
    iface.ip = own;
  }),
  'undo ip address': each((iface) => void delete iface.ip),
  'undo ip address <ip:ip> <mask:mask>': each((iface) => void delete iface.ip),
  'mtu <size:mtu>': each((iface, a) => void (iface.mtu = a.num('size'))),
  'undo mtu': each((iface) => void delete iface.mtu),
  'dot1q termination vid <id:vlan>': each((iface, a, name) => {
    if (kindOf(name) !== 'sub') return [WRONG];
    iface.tag = a.num('id');
  }),
  'arp broadcast enable': () => {},
  'dhcp select interface': needsDhcp('interface'),
  'dhcp select global': needsDhcp('global'),
  'dhcp select relay': needsDhcp('relay'),
  'undo dhcp select interface': each((iface) => void delete iface.dhcp),
  'undo dhcp select global': each((iface) => void delete iface.dhcp),
  'undo dhcp select relay': each((iface) => void delete iface.dhcp),
  'dhcp relay server-ip <ip:ip>': each((iface, a) => void (iface.relay = [...new Set([...iface.relay, a.num('ip')])])),
  'undo dhcp relay server-ip <ip:ip>': each((iface, a) => void (iface.relay = iface.relay.filter((ip) => ip !== a.num('ip')))),
  'dhcp server dns-list <ip:ip>': each((iface, a) => void (iface.dns = [a.num('ip')])),
  'dhcp server dns-list <ip:ip> <second:ip>': each((iface, a) => void (iface.dns = [a.num('ip'), a.num('second')])),
  'dhcp server excluded-ip-address <from:ip>': each((iface, a) => void iface.excluded.push([a.num('from'), a.num('from')])),
  'dhcp server excluded-ip-address <from:ip> <to:ip>': each((iface, a) => void iface.excluded.push([a.num('from'), a.num('to')])),
  'nat outbound <acl:acl>': each((iface, a, _, c) => {
    if (c.machine.model.role === 'switch' || iface.l2) return ["Error: Unrecognized command found at '^' position."];
    iface.nat = String(a.num('acl'));
  }),
  'undo nat outbound <acl:acl>': each((iface) => void delete iface.nat),
  'traffic-filter inbound acl <acl:acl>': each((iface, a) => void (iface.filterIn = String(a.num('acl')))),
  'traffic-filter outbound acl <acl:acl>': each((iface, a) => void (iface.filterOut = String(a.num('acl')))),
  'undo traffic-filter inbound': each((iface) => void delete iface.filterIn),
  'undo traffic-filter outbound': each((iface) => void delete iface.filterOut),
  ...timers,
  'ospf enable <pid:pid> area <area:area>': each((iface, a, _, c) => {
    if (!c.conf.ospf[a.num('pid')]) return ['Error: The OSPF process does not exist.'];
    iface.ospf.pid = a.num('pid');
    iface.ospf.area = a.num('area');
  }),
  'undo ospf enable <pid:pid> area <area:area>': each((iface) => void delete iface.ospf.area),
  'ospf network-type p2p': each((iface) => void (iface.ospf.p2p = true)),
  'ospf network-type broadcast': each((iface) => void delete iface.ospf.p2p),
  'undo ospf network-type': each((iface) => void delete iface.ospf.p2p),
  'ospf mtu-enable': each((iface) => void (iface.ospf.mtu = true)),
  'undo ospf mtu-enable': each((iface) => void delete iface.ospf.mtu),
  'vrrp vrid <vrid:byte> virtual-ip <ip:ip>': group(
    (own, a) => void (own.ip = a.num('ip')),
    (iface, a) => {
      if (!iface.ip || netOf(iface.ip).network !== (a.num('ip') & maskOf(iface.ip.prefix)) >>> 0) return ['Error: The virtual IP address is not within the subnet of the interface.'];
    },
  ),
  'vrrp vrid <vrid:byte> priority <value:byte>': group((own, a) => void (own.priority = a.num('value'))),
  'vrrp vrid <vrid:byte> preempt-mode disable': group((own) => void (own.preempt = false)),
  'vrrp vrid <vrid:byte> preempt-mode timer delay <value:pid>': group((own) => void (own.preempt = true)),
  'vrrp vrid <vrid:byte> track interface <iface:iface> reduced <drop:byte>': group((own, a) => void (own.tracks = [...own.tracks.filter(({ iface }) => iface !== a.str('iface')), { iface: a.str('iface'), drop: a.num('drop') }])),
  'vrrp vrid <vrid:byte> track interface <iface:iface>': group((own, a) => void (own.tracks = [...own.tracks.filter(({ iface }) => iface !== a.str('iface')), { iface: a.str('iface'), drop: 10 }])),
  'undo vrrp vrid <vrid:byte> track interface <iface:iface>': group((own, a) => void (own.tracks = own.tracks.filter(({ iface }) => iface !== a.str('iface')))),
  'undo vrrp vrid <vrid:byte>': each((iface, a) => void (iface.groups = iface.groups.filter((own) => own.group !== a.num('vrid')))),
  'undo vrrp vrid <vrid:byte> virtual-ip <ip:ip>': each((iface, a) => void (iface.groups = iface.groups.filter((own) => own.group !== a.num('vrid')))),
};

const ospfOf = (c: VrpConsole) => c.conf.ospf[c.targets[0]];
const OSPF: Row = {
  ...DISPLAY,
  quit: (c) => c.enter('system'),
  return: (c) => c.enter('user'),
  'area <area:area>': (c, a) => {
    ospfOf(c).areas[a.num('area')] ??= [];
    c.enter('area', [c.targets[0], String(a.num('area'))]);
  },
  'undo area <area:area>': (c, a) => void delete ospfOf(c).areas[a.num('area')],
  'silent-interface <iface:iface>': (c, a) => void (ospfOf(c).silent = [...new Set([...ospfOf(c).silent, a.str('iface')])]),
  'silent-interface all': (c) => void (ospfOf(c).silent = [...new Set([...ospfOf(c).silent, 'all'])]),
  'undo silent-interface <iface:iface>': (c, a) => void (ospfOf(c).silent = ospfOf(c).silent.filter((name) => name !== a.str('iface'))),
  'undo silent-interface all': (c) => void (ospfOf(c).silent = []),
  'default-route-advertise': (c) => void (ospfOf(c).originate = 'present'),
  'default-route-advertise always': (c) => void (ospfOf(c).originate = 'always'),
  'undo default-route-advertise': (c) => void (ospfOf(c).originate = 'never'),
  'import-route static': (c) => void (ospfOf(c).imports = [...new Set([...ospfOf(c).imports, 'static' as const])]),
  'import-route direct': (c) => void (ospfOf(c).imports = [...new Set([...ospfOf(c).imports, 'direct' as const])]),
  'undo import-route static': (c) => void (ospfOf(c).imports = ospfOf(c).imports.filter((source) => source !== 'static')),
  'undo import-route direct': (c) => void (ospfOf(c).imports = ospfOf(c).imports.filter((source) => source !== 'direct')),
};

const wildFrom = (a: Args): Wild => ({ net: (a.num('net') & ~a.num('wild')) >>> 0, wild: a.num('wild') });
const AREA: Row = {
  ...DISPLAY,
  quit: (c) => c.enter('ospf', [c.targets[0]]),
  return: (c) => c.enter('user'),
  'network <net:ip> <wild:ip>': (c, a) => {
    const list = ospfOf(c).areas[c.targets[1]];
    const wild = wildFrom(a);
    if (!list.some((other) => other.net === wild.net && other.wild === wild.wild)) list.push(wild);
  },
  'undo network <net:ip> <wild:ip>': (c, a) => {
    const wild = wildFrom(a);
    ospfOf(c).areas[c.targets[1]] = ospfOf(c).areas[c.targets[1]].filter((other) => other.net !== wild.net || other.wild !== wild.wild);
  },
};

const rule = (action: AclRule['action']) => (c: VrpConsole, a: Args): string[] | void => {
  const [name] = c.targets;
  const text = readRule(action, a.has('rule') ? a.str('rule') : '', isBasic(name));
  if (!text) return [WRONG];
  const list = c.conf.acls[name];
  const id = a.has('id') ? a.num('id') : (Math.floor((list.at(-1)?.id ?? 0) / 5) + 1) * 5;
  c.conf.acls[name] = [...list.filter((other) => other.id !== id), { id, ...text }].sort((x, y) => x.id - y.id);
};
const ACL: Row = {
  ...DISPLAY,
  quit: (c) => c.enter('system'),
  return: (c) => c.enter('user'),
  'rule permit <rule:line>': rule('permit'),
  'rule deny <rule:line>': rule('deny'),
  'rule permit': rule('permit'),
  'rule deny': rule('deny'),
  'rule <id:pid> permit <rule:line>': rule('permit'),
  'rule <id:pid> deny <rule:line>': rule('deny'),
  'undo rule <id:pid>': (c, a) => void (c.conf.acls[c.targets[0]] = c.conf.acls[c.targets[0]].filter(({ id }) => id !== a.num('id'))),
};

const poolOf = (c: VrpConsole) => c.conf.pools[c.targets[0]];
const POOL: Row = {
  ...DISPLAY,
  quit: (c) => c.enter('system'),
  return: (c) => c.enter('user'),
  'network <net:ip> mask <mask:mask>': (c, a) => void (poolOf(c).net = { network: (a.num('net') & maskOf(a.num('mask'))) >>> 0, prefix: a.num('mask') }),
  'gateway-list <ip:ip>': (c, a) => void (poolOf(c).gateway = a.num('ip')),
  'dns-list <ip:ip>': (c, a) => void (poolOf(c).dns = [a.num('ip')]),
  'dns-list <ip:ip> <second:ip>': (c, a) => void (poolOf(c).dns = [a.num('ip'), a.num('second')]),
  'excluded-ip-address <from:ip>': (c, a) => void poolOf(c).excluded.push([a.num('from'), a.num('from')]),
  'excluded-ip-address <from:ip> <to:ip>': (c, a) => void poolOf(c).excluded.push([a.num('from'), a.num('to')]),
};

export class VrpMachine implements Machine {
  conf: VrpConf;
  private stored: VrpConf | null = null;

  constructor(
    readonly id: string,
    readonly model: Model,
    readonly mac: string,
    readonly world: World,
  ) {
    this.conf = factory(model);
  }

  get name(): string {
    return this.conf.sysname;
  }
  get tells(): Tells[] {
    return this.conf.extra.includes('lldp enable') ? ['lldp'] : [];
  }
  get saved(): boolean {
    return JSON.stringify(this.stored ?? factory(this.model)) === JSON.stringify(this.conf);
  }
  box = () => mean(this.conf, this.model, this.id, this.mac);
  savedBox = () => mean(this.stored ?? factory(this.model), this.model, this.id, this.mac);
  text = () => lines(this.conf, this.model);
  storedText = () => this.stored && lines(this.stored, this.model);
  store(): void {
    this.stored = structuredClone(this.conf);
  }
  restart(): void {
    this.conf = structuredClone(this.stored ?? factory(this.model));
  }
  open(): VrpConsole {
    return new VrpConsole(this);
  }
}

export class VrpConsole implements Console {
  mode: Mode = 'user';
  targets: string[] = [];
  private question: { text: string; then: (answer: string) => string[] } | null = null;
  private readonly rows: Record<Mode, Command<VrpConsole>[]>;

  constructor(readonly machine: VrpMachine) {
    const kinds = this.kinds();
    const make = (table: Row) => commands(kinds, table);
    this.rows = { user: make(USER), system: make(SYSTEM), if: make(IF), vlan: make(VLAN), ospf: make(OSPF), area: make(AREA), acl: make(ACL), pool: make(POOL) };
  }

  get conf(): VrpConf {
    return this.machine.conf;
  }
  get view(): show.VrpView {
    const { id, mac, model, world } = this.machine;
    return { id, mac, model, world, conf: this.conf };
  }

  private kinds(): Kinds {
    const exists = (name: string) => this.conf.ifaces[name] !== undefined;
    const isSwitch = this.machine.model.role === 'switch';
    const fresh = (name: string) => (isSwitch && /^Vlanif([1-9]\d{0,3})$/.test(name) && Number(name.slice(6)) <= 4094) || /^LoopBack\d{1,3}$/.test(name) || /^Eth-Trunk\d{1,3}$/.test(name) || (!isSwitch && /\.\d+$/.test(name) && exists(name.split('.')[0]));
    const iface = (allow: (name: string) => boolean): Kind => ({
      label: 'STRING',
      help: 'Interface name, such as GigabitEthernet0/0/1 or g0/0/1',
      read: (words, at) => {
        const found = readIface(words, at);
        return found && allow(found.name) ? { value: found.name, used: found.used } : null;
      },
      names: () => Object.keys(this.conf.ifaces),
    });
    return {
      iface: iface(exists),
      newiface: iface((name) => exists(name) || fresh(name)),
      anyiface: iface((name) => exists(name) || name === 'NULL0'),
      ip: address('X.X.X.X'),
      mask: mask('X.X.X.X', true),
      word: word('STRING'),
      line: rest('TEXT'),
      portno: { label: 'X/X/X', help: 'Port number', read: (words, at) => (/^\d+\/\d+\/\d+$/.test(words[at]) ? { value: words[at], used: 1 } : null) },
      list: { label: 'INTEGER<1-4094>', help: 'VLAN IDs, such as 10 20 30 to 39', read: (words, at) => { const value = readList(words.slice(at).join(' ')); return value && { value, used: words.length - at }; } },
      vlan: number(1, 4094, 'VLAN ID', 'INTEGER<1-4094>'),
      trunk: number(0, 127, 'Eth-Trunk number', 'INTEGER<0-127>'),
      byte: number(1, 255, '', 'INTEGER<1-255>'),
      pid: number(1, 65535, '', 'INTEGER<1-65535>'),
      acl: number(2000, 3999, 'Basic 2000-2999, advanced 3000-3999', 'INTEGER<2000-3999>'),
      mtu: number(46, 9600, 'MTU in bytes', 'INTEGER<46-9600>'),
      bridge: number(0, 61440, 'Bridge priority in steps of 4096', 'INTEGER<0-61440>'),
      area: { label: 'X.X.X.X', help: 'Area ID, as a number or an address', read: (words, at) => { const value = /^\d+$/.test(words[at]) ? Number(words[at]) : parseIp(words[at]); return value === null ? null : { value, used: 1 }; } },
      stpmode: { label: 'mstp|rstp|stp', help: 'Mode', read: (words, at) => (['mstp', 'rstp', 'stp'].includes(words[at]) ? { value: words[at], used: 1 } : null), names: () => ['mstp', 'rstp', 'stp'] },
    };
  }

  get prompt(): string {
    if (this.question) return this.question.text;
    const name = this.conf.sysname;
    switch (this.mode) {
      case 'user':
        return `<${name}>`;
      case 'system':
        return `[${name}]`;
      case 'if':
        return this.targets.length > 1 ? `[${name}-port-group]` : `[${name}-${this.targets[0]}]`;
      case 'vlan':
        return `[${name}-vlan${this.targets[0]}]`;
      case 'ospf':
        return `[${name}-ospf-${this.targets[0]}]`;
      case 'area':
        return `[${name}-ospf-${this.targets[0]}-area-${areaText(this.targets[1])}]`;
      case 'acl':
        return `[${name}-acl-${isBasic(this.targets[0]) ? 'basic' : 'adv'}-${this.targets[0]}]`;
      case 'pool':
        return `[${name}-ip-pool-${this.targets[0]}]`;
    }
  }

  // --- What the commands use -----------------------------------------------------------------------------

  enter(mode: Mode, targets: string[] = []): void {
    this.mode = mode;
    this.targets = targets;
  }
  ask(text: string, then: (answer: string) => string[]): void {
    this.question = { text, then };
  }
  openOspf(pid: number, routerId?: Ip): void {
    const own = (this.conf.ospf[pid] ??= { areas: {}, silent: [], originate: 'never', imports: [] });
    if (routerId !== undefined) own.routerId = routerId;
    this.enter('ospf', [String(pid)]);
  }
  setMode(mode: 'manual' | 'lacp'): string[] | void {
    const [name] = this.targets;
    const own = this.conf.ifaces[name];
    if (kindOf(name) !== 'bundle') return ["Error: Unrecognized command found at '^' position."];
    if (own.mode === mode) return;
    if (Object.values(this.conf.ifaces).some((iface) => `Eth-Trunk${iface.trunk}` === name)) return ['Error: The working mode cannot be changed while the trunk has member ports. Remove them first.'];
    own.mode = mode;
  }
  addMembers(ports: string[]): string[] | void {
    const [name] = this.targets;
    if (kindOf(name) !== 'bundle') return ["Error: Unrecognized command found at '^' position."];
    for (const port of ports) {
      const own = this.conf.ifaces[port];
      if (own.trunk !== undefined && `Eth-Trunk${own.trunk}` !== name) return ['Error: The port is already a member of another trunk.'];
      own.trunk = Number(name.slice(9));
      if (own.l2) own.l2 = freshIface(true).l2;
    }
    return ['Info: This operation may take a few seconds. Please wait for a moment...done.'];
  }
  here(): string[] {
    const [first, second] = this.targets;
    const all = this.machine.text();
    if (this.mode === 'if') return ['#', ...ifaceLines(first, this.conf.ifaces[first]), '#', 'return'];
    const start = { user: '', system: 'sysname', vlan: `vlan ${first}`, ospf: `ospf ${first}`, area: `ospf ${first}`, acl: `acl number ${first}`, pool: `ip pool ${first}` }[this.mode];
    const from = all.findIndex((line) => line.startsWith(start));
    const block = all.slice(from, all.indexOf('#', from));
    if (this.mode !== 'area') return ['#', ...block, '#', 'return'];
    const at = block.indexOf(` area ${areaText(second)}`);
    const tail = block.slice(at + 1);
    const next = tail.findIndex((line) => !line.startsWith('  '));
    return ['#', block[at], ...(next < 0 ? tail : tail.slice(0, next)), '#', 'return'];
  }

  ping(ip: Ip, source?: Ip): string[] {
    const echo = echoOf(this.machine.world.state().probe(this.machine.id, ip, { source }));
    const target = formatIp(ip);
    const line = { reply: `Reply from ${target}: bytes=56 Sequence=N ttl=254 time=1 ms`, silence: 'Request time out', expired: 'Request time out', prohibited: 'Request time out', 'net-unreachable': 'Request time out', 'host-unreachable': 'Request time out', 'local-unreachable': 'Request time out', 'own-unreachable': 'Request time out' }[echo];
    const ok = echo === 'reply';
    return [`  PING ${target}: 56  data bytes, press CTRL_C to break`, ...[1, 2, 3, 4, 5].map((n) => `    ${line.replace('N', String(n))}`), '', `  --- ${target} ping statistics ---`, '    5 packet(s) transmitted', `    ${ok ? 5 : 0} packet(s) received`, `    ${ok ? '0.00' : '100.00'}% packet loss`, ...(ok ? ['    round-trip min/avg/max = 1/1/2 ms'] : [])];
  }

  trace(ip: Ip): string[] {
    const state = this.machine.world.state();
    const probe = state.probe(this.machine.id, ip);
    const way = stops(state, probe, ip);
    return [` traceroute to  ${formatIp(ip)}(${formatIp(ip)}), max hops: 30 ,packet length: 40,press CTRL_C to break`, ...way.map((stop, index) => ` ${index + 1} ${stop.ip} ${[0, 1, 2].map((turn) => `${delay(index, turn)} ms`).join('  ')}`), ...(probe.ok ? [] : [` ${way.length + 1}  *  *  *`, ` ${way.length + 2}  *  *  *`])];
  }

  home(): string[] {
    return this.question ? ['n'] : this.mode === 'user' ? [] : ['return'];
  }

  // --- Reading a line ----------------------------------------------------------------------------------------

  run(line: string): string[] {
    if (this.question) {
      const { then } = this.question;
      this.question = null;
      return then(line.trim());
    }
    const { command, filters } = pipe(line.trim());
    if (command === '' || command.startsWith('#')) return [];
    let parsed = parse(this.rows[this.mode], command);
    // A command of the system view also works in a view below it, and leaves that view.
    if (!parsed.ok && this.mode !== 'user' && this.mode !== 'system') {
      const outer = parse(this.rows.system, command);
      if (outer.ok || (parsed.index === 0 && outer.index > 0)) {
        if (outer.ok) this.enter('system');
        parsed = outer;
      }
    }
    if (!parsed.ok) {
      const what = { unknown: parsed.index === 0 ? 'Unrecognized command' : 'Wrong parameter', ambiguous: 'Ambiguous command', incomplete: 'Incomplete command' }[parsed.why];
      return [`${' '.repeat(this.prompt.length + line.length - line.trimStart().length + parsed.at)}^`, `Error: ${what} found at '^' position.`];
    }
    let out = parsed.command.run(this, parsed.args) ?? [];
    for (const part of filters) out = filter(out, part) ?? [WRONG];
    return out;
  }

  help(line: string): string[] {
    if (this.question) return [];
    const found = suggest(this.rows[this.mode], line, HELP);
    return found.length > 0 ? listHelp(found) : ["Error: Unrecognized command found at '^' position."];
  }

  complete(line: string): { line: string; options: string[] } {
    if (this.question) return { line, options: [] };
    return finish(line, suggest(this.rows[this.mode], line, HELP).flatMap((entry) => (entry.literal ? [entry.word] : [])));
  }
}
