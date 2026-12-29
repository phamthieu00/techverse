import { formatIp, maskOf, parseIp, type Cidr, type Ip } from '../../../sim/addr';
import { address, delay, echoOf, filter, listHelp, mask, number, pipe, rest, stops, word, type Console, type Machine, type Model, type Tells, type World } from '../cli/console';
import { commands, finish, parse, suggest, type Args, type Command, type Kind, type Kinds, type Table } from '../cli/grammar';
import { ALL_VLANS, dropVlans, eachVlan, joinVlans, readVlans, type AclRule, type Vlans, type Wild } from '../net/model';
import { netOf } from '../net/routing';
import { factory, freshIface, kindOf, lines, mean, type IosConf, type IosGroup, type IosIface, type IosMapEntry, type IosNeighbor } from './ios-conf';
import * as show from './ios-show';

/** Cisco IOS XE: a configuration that changes with every line, and a second one that survives a power cut. */

const INVALID = "% Invalid input detected at '^' marker.";
const TYPES = ['GigabitEthernet', 'TenGigabitEthernet', 'Port-channel', 'Loopback', 'Vlan', 'Null'];

type Mode = 'user' | 'exec' | 'config' | 'if' | 'vlan' | 'ospf' | 'bgp' | 'acl' | 'dhcp' | 'map' | 'track';
const SUFFIX: Record<Exclude<Mode, 'user' | 'exec'>, string> = { config: 'config', if: 'config-if', vlan: 'config-vlan', ospf: 'config-router', bgp: 'config-router', acl: 'config-ext-nacl', dhcp: 'dhcp-config', map: 'config-route-map', track: 'config-track' };

function readIface(words: readonly string[], at: number): { name: string; used: number } | null {
  const match = /^([a-z-]+)([\d/.]*)$/i.exec(words[at] ?? '');
  if (!match) return null;
  const types = TYPES.filter((type) => type.toLowerCase().startsWith(match[1].toLowerCase()));
  if (types.length !== 1) return null;
  if (match[2] !== '') return { name: types[0] + match[2], used: 1 };
  return /^[\d/.]+$/.test(words[at + 1] ?? '') ? { name: types[0] + words[at + 1], used: 2 } : null;
}

const wildOf = (words: readonly string[], at: number, extended: boolean): { wild: Wild; used: number } | null => {
  const [first, second] = [words[at]?.toLowerCase(), words[at + 1]];
  if (first === undefined) return null;
  if ('any'.startsWith(first)) return { wild: { net: 0, wild: 0xffffffff }, used: 1 };
  if ('host'.startsWith(first)) {
    const ip = parseIp(second ?? '');
    return ip === null ? null : { wild: { net: ip, wild: 0 }, used: 2 };
  }
  const [ip, wild] = [parseIp(first), parseIp(second ?? '')];
  if (ip === null) return null;
  if (wild === null) return extended ? null : { wild: { net: ip, wild: 0 }, used: 1 };
  return { wild: { net: (ip & ~wild) >>> 0, wild }, used: 2 };
};

const PORTS: Record<string, number> = { www: 80, http: 80, https: 443, telnet: 23, smtp: 25, domain: 53, ssh: 22, bootps: 67, bootpc: 68 };
const portOf = (text: string | undefined): number | null => (text === undefined ? null : /^\d+$/.test(text) && Number(text) < 65536 ? Number(text) : (PORTS[text] ?? null));

function readRule(action: AclRule['action'], text: string, extended: boolean): AclRule | null {
  const words = text.split(/\s+/).filter(Boolean);
  if (!extended) {
    const src = wildOf(words, 0, false);
    return src && src.used === words.length ? { action, proto: 'ip', src: src.wild, dst: { net: 0, wild: 0xffffffff } } : null;
  }
  const proto = (['ip', 'tcp', 'udp', 'icmp'] as const).find((name) => name === words[0]?.toLowerCase());
  if (!proto) return null;
  const src = wildOf(words, 1, true);
  if (!src) return null;
  let at = 1 + src.used;
  const rule: AclRule = { action, proto, src: src.wild, dst: { net: 0, wild: 0 } };
  const ports = (): readonly [number, number] | undefined | null => {
    if (words[at] !== 'eq' && words[at] !== 'range') return undefined;
    const [from, to] = [portOf(words[at + 1]), portOf(words[at + (words[at] === 'eq' ? 1 : 2)])];
    at += words[at] === 'eq' ? 2 : 3;
    return (proto === 'tcp' || proto === 'udp') && from !== null && to !== null ? [from, to] : null;
  };
  const from = ports();
  const dst = wildOf(words, at, true);
  if (from === null || !dst) return null;
  at += dst.used;
  const port = ports();
  if (port === null) return null;
  if (words[at] === 'established' && proto === 'tcp') {
    rule.established = true;
    at += 1;
  }
  return at === words.length ? { ...rule, dst: dst.wild, ...(from ? { from } : {}), ...(port ? { port } : {}) } : null;
}

const HELP: Record<string, string> = {
  configure: 'Enter configuration mode', terminal: 'Configure from the terminal', show: 'Show running system information', enable: 'Turn on privileged commands', disable: 'Turn off privileged commands', exit: 'Exit from the current mode', end: 'Exit from configure mode', ping: 'Send echo messages', traceroute: 'Trace route to destination', write: 'Write running configuration to memory', copy: 'Copy from one file to another', reload: 'Halt and perform a cold restart',
  interface: 'Select an interface to configure', vlan: 'VLAN commands', hostname: "Set system's network name", ip: 'Global IP configuration subcommands', router: 'Enable a routing process', 'spanning-tree': 'Spanning Tree Subsystem', no: 'Negate a command or set its defaults', do: 'To run exec commands in config mode', 'access-list': 'Add an access list entry', 'route-map': 'Create route-map or enter route-map command mode', track: 'Object tracking configuration commands', lldp: 'Global LLDP configuration subcommands',
  switchport: 'Set switching mode characteristics', description: 'Interface specific description', shutdown: 'Shutdown the selected interface', 'channel-group': 'Etherchannel/port bundling configuration', standby: 'HSRP interface configuration commands', vrrp: 'VRRP interface configuration commands', encapsulation: 'Set encapsulation type for an interface', mtu: 'Set the interface Maximum Transmission Unit (MTU)', mode: 'Set trunking mode of the interface', access: 'Set access mode characteristics of the interface', trunk: 'Set trunking characteristics of the interface', allowed: 'Set allowed VLAN characteristics when interface is in trunking mode', native: 'Set trunking native characteristics when interface is in trunking mode',
  add: 'add VLANs to the current list', remove: 'remove VLANs from the current list', all: 'all VLANs', none: 'no VLANs', except: 'all VLANs except the following', address: 'Set the IP address of an interface', nat: 'NAT interface commands', ospf: 'OSPF interface commands', 'access-group': 'Specify access control for packets', 'helper-address': 'Specify a destination address for UDP broadcasts', network: 'Enable routing on an IP network', neighbor: 'Specify a neighbor router', 'passive-interface': 'Suppress routing updates on an interface', 'router-id': 'router-id for this process', redistribute: 'Redistribute information from another routing protocol', 'default-information': 'Control distribution of default information',
  brief: 'Brief summary', 'running-config': 'Current operating configuration', 'startup-config': 'Contents of startup configuration', version: 'System hardware and software status', interfaces: 'Interface status and configuration', etherchannel: 'EtherChannel information', route: 'IP routing table', bgp: 'BGP information', active: 'Enable LACP unconditionally', passive: 'Enable LACP only if a LACP device is detected', on: 'Enable Etherchannel only', permit: 'Specify packets to forward', deny: 'Specify packets to reject', match: 'Match values from routing table', set: 'Set values in destination routing protocol',
};

type Row = Table<IosConsole>;

const SHOWS: Row = {
  'show version': (c) => show.version(c.view),
  'show ip interface brief': (c) => show.ipBrief(c.view),
  'show interfaces status': (c) => c.forSwitch(show.status),
  'show interfaces trunk': (c) => c.forSwitch(show.trunks),
  'show interfaces <iface:iface>': (c, a) => show.oneInterface(c.view, a.str('iface')),
  'show interfaces <iface:iface> switchport': (c, a) => c.switchport(a.str('iface')),
  'show interfaces description': (c) => show.status(c.view).map((line) => line.slice(0, 42)),
  'show vlan': (c) => c.forSwitch(show.vlanBrief),
  'show vlan brief': (c) => c.forSwitch(show.vlanBrief),
  'show mac address-table': (c) => c.forSwitch(show.macTable),
  'show etherchannel summary': (c) => show.channels(c.view),
  'show spanning-tree': (c) => c.forSwitch(show.spanningTree),
  'show spanning-tree vlan <id:vlan>': (c) => c.forSwitch(show.spanningTree),
  'show ip route': (c) => show.routes(c.view),
  'show ip route <ip:ip>': (c, a) => show.routes(c.view, a.num('ip')),
  'show ip ospf neighbor': (c) => show.ospfNeighbors(c.view),
  'show ip ospf interface brief': (c) => show.ospfInterfaces(c.view),
  'show ip ospf interface <iface:iface>': (c, a) => show.ospfInterfaces(c.view, a.str('iface')),
  'show ip bgp': (c) => show.bgpTable(c.view),
  'show ip bgp summary': (c) => show.bgpSummary(c.view),
  'show ip bgp neighbors <ip:ip> advertised-routes': (c, a) => show.bgpSent(c.view, a.num('ip'), true),
  'show ip bgp neighbors <ip:ip> routes': (c, a) => show.bgpSent(c.view, a.num('ip'), false),
  'show ip dhcp binding': (c) => show.bindings(c.view),
  'show ip prefix-list': (c) => show.prefixLists(c.view),
  'show ip access-lists': (c) => show.accessLists(c.view),
  'show access-lists': (c) => show.accessLists(c.view),
  'show access-lists <name:word>': (c, a) => show.accessLists(c.view, a.str('name')),
  'show ip arp': (c) => show.arp(c.view),
  'show arp': (c) => show.arp(c.view),
  'show standby brief': (c) => show.sharedBrief(c.view, 'hsrp'),
  'show vrrp brief': (c) => show.sharedBrief(c.view, 'vrrp'),
  'show track': (c) => Object.entries(c.conf.tracks).flatMap(([id, name]) => [`Track ${id}`, `  Interface ${name} line-protocol`, `  Line protocol is ${show.lineUp(c.view, name) ? 'Up' : 'Down'}`]),
  'show lldp neighbors': (c) => show.lldp(c.view),
  'show cdp neighbors': (c) => show.cdp(c.view),
  'ping <ip:ip>': (c, a) => c.ping(a.num('ip')),
  'ping <ip:ip> source <iface:iface>': (c, a) => c.ping(a.num('ip'), c.conf.ifaces[a.str('iface')]?.ip?.ip),
  'ping <ip:ip> source <from:ip>': (c, a) => c.ping(a.num('ip'), a.num('from')),
  'traceroute <ip:ip>': (c, a) => c.trace(a.num('ip')),
  'terminal length <n:any>': () => [],
  'terminal monitor': () => [],
};

const save = (c: IosConsole) => {
  c.machine.store();
  return ['Building configuration...', '[OK]'];
};

const EXEC: Row = {
  ...SHOWS,
  'configure terminal': (c) => {
    c.enter('config');
    return ['Enter configuration commands, one per line.  End with CNTL/Z.'];
  },
  configure: (c) => {
    c.ask('Configuring from terminal, memory, or network [terminal]? ', () => {
      c.enter('config');
      return ['Enter configuration commands, one per line.  End with CNTL/Z.'];
    });
  },
  disable: (c) => c.enter('user'),
  exit: (c) => c.enter('user'),
  logout: (c) => c.enter('user'),
  'show running-config': (c) => ['Building configuration...', '', `Current configuration : ${c.machine.text().join('\n').length} bytes`, ...c.machine.text()],
  'show running-config interface <iface:iface>': (c, a) => show.oneRunning(c.view, a.str('iface')),
  'show startup-config': (c) => c.machine.storedText() ?? ['startup-config is not present'],
  write: save,
  'write memory': save,
  'copy running-config startup-config': (c) => {
    c.ask('Destination filename [startup-config]? ', () => save(c));
  },
  'clear ip ospf process': (c) => {
    c.ask('Reset ALL OSPF processes? [no]: ', () => []);
  },
  'clear ip bgp <who:word>': () => [],
  reload: (c) => {
    const go = () => {
      c.ask('Proceed with reload? [confirm]', () => {
        c.machine.restart();
        c.enter('user');
        return ['', '*** The device restarts and reads its startup-config ***', '', 'Press RETURN to get started!'];
      });
      return [];
    };
    if (c.machine.saved) go();
    else {
      c.ask('System configuration has been modified. Save? [yes/no]: ', (answer) => {
        const out = /^y/i.test(answer) ? save(c) : [];
        go();
        return out;
      });
    }
  },
};

const badBits = (net: Ip, prefix: number) => ((net & maskOf(prefix)) >>> 0 !== net ? ['%Inconsistent address and mask'] : null);
const extra = (line: string) => (c: IosConsole) => {
  if (!c.conf.extra.includes(line)) c.conf.extra.push(line);
};
const unextra = (start: string) => (c: IosConsole) => {
  c.conf.extra = c.conf.extra.filter((line) => !line.startsWith(start));
};

function addRoute(c: IosConsole, a: Args): string[] | void {
  const [net, prefix] = [a.num('net'), a.num('mask')];
  const bad = badBits(net, prefix);
  if (bad) return bad;
  const via = a.has('via') ? a.num('via') : undefined;
  const out = a.has('out') ? a.str('out') : undefined;
  if (via !== undefined && Object.values(c.conf.ifaces).some((iface) => iface.ip?.ip === via)) return ["%Invalid next hop address (it's this router)"];
  c.conf.routes = c.conf.routes.filter((route) => !(route.net.network === net && route.net.prefix === prefix && route.via === via && route.out === out));
  c.conf.routes.push({ net: { network: net, prefix }, via, out, distance: a.has('distance') ? a.num('distance') : 1 });
}

function dropRoute(c: IosConsole, a: Args): string[] | void {
  const before = c.conf.routes.length;
  c.conf.routes = c.conf.routes.filter(({ net, via, out }) => !(net.network === a.num('net') && net.prefix === a.num('mask') && (!a.has('via') || via === a.num('via')) && (!a.has('out') || out === a.str('out'))));
  if (c.conf.routes.length === before) return ['%No matching route to delete'];
}

function addRule(c: IosConsole, name: string, extended: boolean, action: AclRule['action'], text: string, seq?: number): string[] | void {
  const rule = readRule(action, text, extended);
  if (!rule) return [INVALID];
  const acl = (c.conf.acls[name] ??= { extended, rules: [] });
  const at = seq ?? (acl.rules.at(-1)?.seq ?? 0) + 10;
  if (acl.rules.some((other) => other.seq === at)) return ['% Duplicate sequence number'];
  acl.rules = [...acl.rules, { seq: at, ...rule }].sort((x, y) => x.seq - y.seq);
}

const numbered = (action: AclRule['action']) => (c: IosConsole, a: Args) => {
  const id = a.num('id');
  return addRule(c, String(id), id >= 100, action, a.str('rule'));
};

function setPrefixList(c: IosConsole, a: Args): string[] | void {
  const { ip, prefix } = a.get<{ ip: Ip; prefix: number }>('net');
  const list = (c.conf.lists[a.str('name')] ??= []);
  const seq = a.has('seq') ? a.num('seq') : (list.at(-1)?.seq ?? 0) + 5;
  const entry = { seq, action: a.str('action') as 'permit' | 'deny', net: { network: (ip & maskOf(prefix)) >>> 0, prefix }, ge: a.has('ge') ? a.num('ge') : undefined, le: a.has('le') ? a.num('le') : undefined };
  c.conf.lists[a.str('name')] = [...list.filter((other) => other.seq !== seq), entry].sort((x, y) => x.seq - y.seq);
}

const setTree = (value: (a: Args) => number) => (c: IosConsole, a: Args) => {
  for (const vlan of eachVlan(a.get<Vlans>('vlans'))) c.conf.stp.priority[vlan] = value(a);
};

const CONFIG: Row = {
  exit: (c) => c.enter('exec'),
  end: (c) => c.enter('exec'),
  'hostname <name:word>': (c, a) => {
    c.conf.hostname = a.str('name');
  },
  'no hostname': (c) => {
    c.conf.hostname = factory(c.machine.model).hostname;
  },
  'vlan <vlans:vlans>': (c, a) => {
    if (c.machine.model.role !== 'switch') return [INVALID];
    const ids = eachVlan(a.get<Vlans>('vlans'));
    for (const id of ids) c.conf.vlans[id] ??= '';
    c.enter('vlan', ids.map(String));
  },
  'no vlan <vlans:vlans>': (c, a) => {
    for (const id of eachVlan(a.get<Vlans>('vlans'))) {
      if (id === 1) return ['%Default VLAN 1 may not be deleted.'];
      delete c.conf.vlans[id];
    }
  },
  'interface <iface:newiface>': (c, a) => {
    const name = a.str('iface');
    c.conf.ifaces[name] ??= freshIface(name.startsWith('Port-channel') && !name.includes('.') && c.machine.model.role === 'switch');
    c.enter('if', [name]);
  },
  'interface range <list:line>': (c, a) => {
    const names = c.rangeOf(a.str('list'));
    if (!names) return [INVALID];
    c.enter('if', names);
  },
  'no interface <iface:iface>': (c, a) => {
    const name = a.str('iface');
    if (kindOf(name) === 'port') return ['% Physical interfaces cannot be removed.'];
    delete c.conf.ifaces[name];
    if (kindOf(name) === 'bundle') for (const iface of Object.values(c.conf.ifaces)) if (iface.channel && name === `Port-channel${iface.channel.id}`) delete iface.channel;
  },
  'ip routing': (c) => {
    c.conf.routing = true;
  },
  'no ip routing': (c) => {
    c.conf.routing = false;
  },
  'ip route <net:ip> <mask:mask> <via:ip>': addRoute,
  'ip route <net:ip> <mask:mask> <via:ip> <distance:distance>': addRoute,
  'ip route <net:ip> <mask:mask> <out:anyiface>': addRoute,
  'ip route <net:ip> <mask:mask> <out:anyiface> <via:ip>': addRoute,
  'no ip route <net:ip> <mask:mask>': dropRoute,
  'no ip route <net:ip> <mask:mask> <via:ip>': dropRoute,
  'no ip route <net:ip> <mask:mask> <via:ip> <distance:distance>': dropRoute,
  'no ip route <net:ip> <mask:mask> <out:anyiface>': dropRoute,
  'router ospf <pid:pid>': (c, a) => {
    c.ospf(a.num('pid'));
    c.enter('ospf', [String(a.num('pid'))]);
  },
  'no router ospf <pid:pid>': (c, a) => {
    delete c.conf.ospf[a.num('pid')];
  },
  'router bgp <asn:asn>': (c, a) => {
    const asn = a.num('asn');
    if (c.conf.bgp && c.conf.bgp.asn !== asn) return [`BGP is already running; AS is ${c.conf.bgp.asn}`];
    c.conf.bgp ??= { asn, networks: [], neighbors: {}, redistribute: [] };
    c.enter('bgp', [String(asn)]);
  },
  'no router bgp <asn:asn>': (c) => {
    c.conf.bgp = null;
  },
  'ip access-list standard <name:word>': (c, a) => c.openList(a.str('name'), false),
  'ip access-list extended <name:word>': (c, a) => c.openList(a.str('name'), true),
  'no ip access-list standard <name:word>': (c, a) => c.dropList(a.str('name')),
  'no ip access-list extended <name:word>': (c, a) => c.dropList(a.str('name')),
  'access-list <id:aclid> permit <rule:line>': numbered('permit'),
  'access-list <id:aclid> deny <rule:line>': numbered('deny'),
  'no access-list <id:aclid>': (c, a) => c.dropList(String(a.num('id'))),
  'ip prefix-list <name:word> <action:action> <net:slashed>': setPrefixList,
  'ip prefix-list <name:word> <action:action> <net:slashed> le <le:bits>': setPrefixList,
  'ip prefix-list <name:word> <action:action> <net:slashed> ge <ge:bits>': setPrefixList,
  'ip prefix-list <name:word> <action:action> <net:slashed> ge <ge:bits> le <le:bits>': setPrefixList,
  'ip prefix-list <name:word> seq <seq:seq> <action:action> <net:slashed>': setPrefixList,
  'ip prefix-list <name:word> seq <seq:seq> <action:action> <net:slashed> le <le:bits>': setPrefixList,
  'ip prefix-list <name:word> seq <seq:seq> <action:action> <net:slashed> ge <ge:bits> le <le:bits>': setPrefixList,
  'no ip prefix-list <name:word>': (c, a) => {
    delete c.conf.lists[a.str('name')];
  },
  'ip as-path access-list <name:word> <action:action> <pattern:line>': (c, a) => {
    (c.conf.paths[a.str('name')] ??= []).push({ action: a.str('action') as 'permit' | 'deny', pattern: a.str('pattern') });
  },
  'no ip as-path access-list <name:word>': (c, a) => {
    delete c.conf.paths[a.str('name')];
  },
  'route-map <name:word>': (c, a) => c.openMap(a.str('name'), 'permit', 10),
  'route-map <name:word> <action:action>': (c, a) => c.openMap(a.str('name'), a.str('action') as 'permit' | 'deny', 10),
  'route-map <name:word> <action:action> <seq:seq>': (c, a) => c.openMap(a.str('name'), a.str('action') as 'permit' | 'deny', a.num('seq')),
  'no route-map <name:word>': (c, a) => {
    delete c.conf.maps[a.str('name')];
  },
  'ip nat inside source list <acl:word> interface <iface:iface> overload': (c, a) => {
    c.conf.nat = [...c.conf.nat.filter(({ acl }) => acl !== a.str('acl')), { acl: a.str('acl'), iface: a.str('iface') }];
  },
  'no ip nat inside source list <acl:word> interface <iface:iface> overload': (c, a) => {
    c.conf.nat = c.conf.nat.filter(({ acl }) => acl !== a.str('acl'));
  },
  'ip dhcp excluded-address <from:ip>': (c, a) => {
    c.conf.dhcp.excluded.push([a.num('from'), a.num('from')]);
  },
  'ip dhcp excluded-address <from:ip> <to:ip>': (c, a) => {
    if (a.num('from') > a.num('to')) return ['% Invalid address range'];
    c.conf.dhcp.excluded.push([a.num('from'), a.num('to')]);
  },
  'no ip dhcp excluded-address <from:ip>': (c, a) => {
    c.conf.dhcp.excluded = c.conf.dhcp.excluded.filter(([from]) => from !== a.num('from'));
  },
  'no ip dhcp excluded-address <from:ip> <to:ip>': (c, a) => {
    c.conf.dhcp.excluded = c.conf.dhcp.excluded.filter(([from]) => from !== a.num('from'));
  },
  'ip dhcp pool <name:word>': (c, a) => {
    c.conf.dhcp.pools[a.str('name')] ??= { dns: [] };
    c.enter('dhcp', [a.str('name')]);
  },
  'no ip dhcp pool <name:word>': (c, a) => {
    delete c.conf.dhcp.pools[a.str('name')];
  },
  'spanning-tree mode <mode:stpmode>': (c, a) => {
    c.conf.stp.mode = a.str('mode') as IosConf['stp']['mode'];
  },
  'spanning-tree vlan <vlans:vlans> priority <priority:priority>': (c, a) => {
    if (a.num('priority') % 4096 !== 0) return ['% Bridge Priority must be in increments of 4096.', '% Allowed values are:', '  0     4096  8192  12288 16384 20480 24576 28672', '  32768 36864 40960 45056 49152 53248 57344 61440'];
    setTree((args) => args.num('priority'))(c, a);
  },
  'spanning-tree vlan <vlans:vlans> root primary': setTree(() => 24576),
  'spanning-tree vlan <vlans:vlans> root secondary': setTree(() => 28672),
  'no spanning-tree vlan <vlans:vlans> priority': (c, a) => {
    for (const vlan of eachVlan(a.get<Vlans>('vlans'))) delete c.conf.stp.priority[vlan];
  },
  'spanning-tree mst 0 priority <priority:priority>': (c, a) => {
    if (a.num('priority') % 4096 !== 0) return ['% Bridge Priority must be in increments of 4096.'];
    c.conf.stp.mst = a.num('priority');
  },
  'track <id:seq> interface <iface:iface> line-protocol': (c, a) => {
    c.conf.tracks[a.num('id')] = a.str('iface');
    c.enter('track', [String(a.num('id'))]);
  },
  'no track <id:seq>': (c, a) => {
    delete c.conf.tracks[a.num('id')];
  },
  'no ip domain-lookup': extra('no ip domain lookup'),
  'no ip domain lookup': extra('no ip domain lookup'),
  'ip domain lookup': unextra('no ip domain lookup'),
  'ip domain name <name:word>': (c, a) => extra(`ip domain name ${a.str('name')}`)(c),
  'service password-encryption': extra('service password-encryption'),
  'enable secret <secret:line>': (c) => {
    unextra('enable secret')(c);
    extra('enable secret 9 $9$4Yx0kq1vXH2bWe$')(c);
  },
  'username <name:word> privilege 15 secret <secret:line>': (c, a) => {
    unextra(`username ${a.str('name')} `)(c);
    extra(`username ${a.str('name')} privilege 15 secret 9 $9$4Yx0kq1vXH2bWe$`)(c);
  },
  'lldp run': extra('lldp run'),
  'no lldp run': unextra('lldp run'),
  'cdp run': () => {},
  'ntp server <ip:ip>': (c, a) => extra(`ntp server ${formatIp(a.num('ip'))}`)(c),
};

const each = (change: (iface: IosIface, a: Args, name: string, c: IosConsole) => string[] | void) => (c: IosConsole, a: Args): string[] | void => {
  for (const name of c.targets) {
    const problem = change(c.conf.ifaces[name], a, name, c);
    if (problem) return problem;
  }
};

/** Switching belongs to the bundle, so its members follow. */
const switching = (change: (sw: NonNullable<IosIface['sw']>, a: Args, c: IosConsole) => string[] | void) =>
  each((iface, a, name, c) => {
    if (!iface.sw) return c.machine.model.role === 'switch' && kindOf(name) !== 'svi' ? ['Command rejected: not a switching port.'] : [INVALID];
    const problem = change(iface.sw, a, c);
    if (problem) return problem;
    if (kindOf(name) === 'bundle') for (const member of Object.values(c.conf.ifaces)) if (member.channel && `Port-channel${member.channel.id}` === name) member.sw = structuredClone(iface.sw);
  });

const group = (protocol: IosGroup['protocol'], change: (own: IosGroup, a: Args) => string[] | void) =>
  each((iface, a) => {
    const id = a.num('group');
    let own = iface.groups.find((entry) => entry.protocol === protocol && entry.group === id);
    if (!own) {
      // VRRP takes the role back by itself, HSRP has to be told to.
      own = { protocol, group: id, priority: 100, preempt: protocol === 'vrrp', tracks: [] };
      iface.groups.push(own);
    }
    return change(own, a);
  });

const ungroup = (protocol: IosGroup['protocol'], full: boolean) =>
  each((iface, a) => {
    const own = iface.groups.find((entry) => entry.protocol === protocol && entry.group === a.num('group'));
    if (!own) return;
    if (full || (own.priority === 100 && own.tracks.length === 0)) iface.groups = iface.groups.filter((entry) => entry !== own);
    else delete own.ip;
  });

const groupRows = (key: string, protocol: IosGroup['protocol']): Row => ({
  [`${key} <group:group> ip <ip:ip>`]: group(protocol, (own, a) => {
    own.ip = a.num('ip');
  }),
  [`${key} <group:group> priority <priority:byte>`]: group(protocol, (own, a) => {
    own.priority = a.num('priority');
  }),
  [`${key} <group:group> preempt`]: group(protocol, (own) => {
    own.preempt = true;
  }),
  [`no ${key} <group:group> preempt`]: group(protocol, (own) => {
    own.preempt = false;
  }),
  [`${key} <group:group> track <id:seq> decrement <drop:byte>`]: group(protocol, (own, a) => {
    own.tracks = [...own.tracks.filter(({ id }) => id !== a.num('id')), { id: a.num('id'), drop: a.num('drop') }];
  }),
  [`no ${key} <group:group> track <id:seq>`]: group(protocol, (own, a) => {
    own.tracks = own.tracks.filter(({ id }) => id !== a.num('id'));
  }),
  [`no ${key} <group:group>`]: ungroup(protocol, true),
  [`no ${key} <group:group> ip`]: ungroup(protocol, false),
  [`no ${key} <group:group> ip <ip:ip>`]: ungroup(protocol, false),
});

const ospfRows: Row = Object.fromEntries(
  ([['cost', 'cost'], ['hello-interval', 'hello'], ['dead-interval', 'dead']] as const).flatMap(([text, key]) => [
    [`ip ospf ${text} <value:pid>`, each((iface, a) => void (iface.ospf[key] = a.num('value')))],
    [`no ip ospf ${text}`, each((iface) => void delete iface.ospf[key])],
    [`no ip ospf ${text} <value:pid>`, each((iface) => void delete iface.ospf[key])],
  ]),
);

const IF: Row = {
  exit: (c) => c.enter('config'),
  end: (c) => c.enter('exec'),
  'description <text:line>': each((iface, a) => void (iface.note = a.str('text'))),
  'no description': each((iface) => void delete iface.note),
  shutdown: each((iface) => void (iface.shut = true)),
  'no shutdown': each((iface) => void (iface.shut = false)),
  switchport: each((iface, _, name, c) => {
    if (c.machine.model.role !== 'switch' || kindOf(name) === 'svi') return [INVALID];
    iface.sw ??= freshIface(true).sw;
    delete iface.ip;
  }),
  'no switchport': each((iface, _, name, c) => {
    if (c.machine.model.role !== 'switch' || kindOf(name) === 'svi') return [INVALID];
    delete iface.sw;
  }),
  'switchport mode access': switching((sw) => void (sw.mode = 'access')),
  'switchport mode trunk': switching((sw) => void (sw.mode = 'trunk')),
  'no switchport mode': switching((sw) => void (sw.mode = 'dynamic')),
  'switchport nonegotiate': () => {},
  'switchport access vlan <id:vlan>': switching((sw, a, c) => {
    sw.access = a.num('id');
    if (c.conf.vlans[a.num('id')] !== undefined) return;
    c.conf.vlans[a.num('id')] = '';
    c.note(`% Access VLAN does not exist. Creating vlan ${a.num('id')}`);
  }),
  'no switchport access vlan': switching((sw) => void (sw.access = 1)),
  'switchport trunk native vlan <id:vlan>': switching((sw, a) => void (sw.native = a.num('id'))),
  'no switchport trunk native vlan': switching((sw) => void (sw.native = 1)),
  'switchport trunk allowed vlan <vlans:vlans>': switching((sw, a) => void (sw.allowed = a.get<Vlans>('vlans'))),
  'switchport trunk allowed vlan add <vlans:vlans>': switching((sw, a) => void (sw.allowed &&= joinVlans(sw.allowed, a.get<Vlans>('vlans')))),
  'switchport trunk allowed vlan remove <vlans:vlans>': switching((sw, a) => void (sw.allowed = dropVlans(sw.allowed ?? ALL_VLANS, a.get<Vlans>('vlans')))),
  'switchport trunk allowed vlan except <vlans:vlans>': switching((sw, a) => void (sw.allowed = dropVlans(ALL_VLANS, a.get<Vlans>('vlans')))),
  'switchport trunk allowed vlan all': switching((sw) => void (sw.allowed = null)),
  'switchport trunk allowed vlan none': switching((sw) => void (sw.allowed = [])),
  'no switchport trunk allowed vlan': switching((sw) => void (sw.allowed = null)),
  'channel-group <id:group> mode <mode:lagmode>': each((iface, a, name, c) => {
    if (kindOf(name) !== 'port') return [INVALID];
    const bundle = `Port-channel${a.num('id')}`;
    if (!c.conf.ifaces[bundle]) {
      c.conf.ifaces[bundle] = { ...freshIface(false), sw: structuredClone(iface.sw) };
      c.note(`Creating a port-channel interface Port-channel ${a.num('id')}`);
    }
    iface.channel = { id: a.num('id'), mode: a.str('mode') as 'on' | 'active' | 'passive' };
  }),
  'no channel-group': each((iface) => void delete iface.channel),
  'ip address <ip:ip> <mask:mask>': each((iface, a, name, c) => {
    if (iface.sw) return ['', '% IP addresses may not be configured on L2 links.'];
    if (kindOf(name) === 'sub' && iface.tag === undefined) return ['', '% Configuring IP routing on a LAN subinterface is only allowed if that', 'subinterface is already configured as part of an IEEE 802.10, IEEE 802.1Q,', 'or ISL vLAN.'];
    const own = { ip: a.num('ip'), prefix: a.num('mask') };
    const net = netOf(own);
    if (own.prefix < 31 && (own.ip === net.network || own.ip === net.network + 2 ** (32 - own.prefix) - 1)) return [`Bad mask /${own.prefix} for address ${formatIp(own.ip)}`];
    const other = Object.entries(c.conf.ifaces).find(([id, { ip }]) => id !== name && ip && overlap(netOf(ip), net));
    if (other) return [`% ${formatIp(net.network)} overlaps with ${other[0]}`];
    iface.ip = own;
  }),
  'no ip address': each((iface) => void delete iface.ip),
  'no ip address <ip:ip> <mask:mask>': each((iface) => void delete iface.ip),
  'encapsulation dot1q <id:vlan>': each((iface, a, name) => {
    if (kindOf(name) !== 'sub') return [INVALID];
    iface.tag = a.num('id');
  }),
  'mtu <size:mtu>': each((iface, a) => void (iface.mtu = a.num('size'))),
  'no mtu': each((iface) => void delete iface.mtu),
  'ip mtu <size:mtu>': each((iface, a) => void (iface.ipMtu = a.num('size'))),
  'no ip mtu': each((iface) => void delete iface.ipMtu),
  'ip helper-address <ip:ip>': each((iface, a) => void (iface.helpers = [...new Set([...iface.helpers, a.num('ip')])])),
  'no ip helper-address <ip:ip>': each((iface, a) => void (iface.helpers = iface.helpers.filter((ip) => ip !== a.num('ip')))),
  'ip access-group <acl:word> in': each((iface, a) => void (iface.aclIn = a.str('acl'))),
  'ip access-group <acl:word> out': each((iface, a) => void (iface.aclOut = a.str('acl'))),
  'no ip access-group <acl:word> in': each((iface) => void delete iface.aclIn),
  'no ip access-group <acl:word> out': each((iface) => void delete iface.aclOut),
  'ip nat inside': each((iface) => void (iface.nat = 'inside')),
  'ip nat outside': each((iface) => void (iface.nat = 'outside')),
  'no ip nat inside': each((iface) => void delete iface.nat),
  'no ip nat outside': each((iface) => void delete iface.nat),
  ...ospfRows,
  'ip ospf <pid:pid> area <area:area>': each((iface, a, _, c) => {
    c.ospf(a.num('pid'));
    iface.ospf.pid = a.num('pid');
    iface.ospf.area = a.num('area');
  }),
  'no ip ospf <pid:pid> area <area:area>': each((iface) => void delete iface.ospf.area),
  'ip ospf network point-to-point': each((iface) => void (iface.ospf.p2p = true)),
  'ip ospf network broadcast': each((iface) => void delete iface.ospf.p2p),
  'no ip ospf network': each((iface) => void delete iface.ospf.p2p),
  'no ip ospf network point-to-point': each((iface) => void delete iface.ospf.p2p),
  'ip ospf mtu-ignore': each((iface) => void (iface.ospf.mtuIgnore = true)),
  'no ip ospf mtu-ignore': each((iface) => void delete iface.ospf.mtuIgnore),
  ...groupRows('standby', 'hsrp'),
  ...groupRows('vrrp', 'vrrp'),
  'spanning-tree portfast': each((iface) => void (iface.portfast = true)),
  'spanning-tree portfast edge': each((iface) => void (iface.portfast = true)),
  'no spanning-tree portfast': each((iface) => void delete iface.portfast),
  'negotiation auto': () => {},
  'speed <value:word>': () => {},
  'duplex <value:word>': () => {},
};

const overlap = (a: Cidr, b: Cidr): boolean => {
  const prefix = Math.min(a.prefix, b.prefix);
  return (a.network & maskOf(prefix)) >>> 0 === (b.network & maskOf(prefix)) >>> 0;
};

const ospfOf = (c: IosConsole) => c.conf.ospf[c.targets[0]];
const without = <T>(list: T[], item: T): T[] => list.filter((entry) => entry !== item);

const OSPF: Row = {
  exit: (c) => c.enter('config'),
  end: (c) => c.enter('exec'),
  'router-id <ip:ip>': (c, a) => void (ospfOf(c).routerId = a.num('ip')),
  'no router-id': (c) => void delete ospfOf(c).routerId,
  'network <net:ip> <wild:ip> area <area:area>': (c, a) => {
    const own = ospfOf(c);
    const wild = a.num('wild');
    const entry = { wild: { net: (a.num('net') & ~wild) >>> 0, wild }, area: a.num('area') };
    own.networks = [...own.networks.filter((other) => other.wild.net !== entry.wild.net || other.wild.wild !== wild), entry];
  },
  'no network <net:ip> <wild:ip> area <area:area>': (c, a) => {
    const own = ospfOf(c);
    own.networks = own.networks.filter(({ wild }) => wild.wild !== a.num('wild') || wild.net !== (a.num('net') & ~a.num('wild')) >>> 0);
  },
  'passive-interface default': (c) => {
    ospfOf(c).passiveAll = true;
    ospfOf(c).passive = [];
  },
  'no passive-interface default': (c) => {
    ospfOf(c).passiveAll = false;
    ospfOf(c).active = [];
  },
  'passive-interface <iface:iface>': (c, a) => {
    const own = ospfOf(c);
    own.active = without(own.active, a.str('iface'));
    if (!own.passiveAll) own.passive = [...without(own.passive, a.str('iface')), a.str('iface')];
  },
  'no passive-interface <iface:iface>': (c, a) => {
    const own = ospfOf(c);
    own.passive = without(own.passive, a.str('iface'));
    if (own.passiveAll) own.active = [...without(own.active, a.str('iface')), a.str('iface')];
  },
  'default-information originate': (c) => void (ospfOf(c).originate = 'present'),
  'default-information originate always': (c) => void (ospfOf(c).originate = 'always'),
  'no default-information originate': (c) => void (ospfOf(c).originate = 'never'),
  ...Object.fromEntries(
    (['static', 'connected'] as const).flatMap((source) => [
      [`redistribute ${source}`, (c: IosConsole) => void (ospfOf(c).redistribute = [...without(ospfOf(c).redistribute, source), source])],
      [`redistribute ${source} subnets`, (c: IosConsole) => void (ospfOf(c).redistribute = [...without(ospfOf(c).redistribute, source), source])],
      [`no redistribute ${source}`, (c: IosConsole) => void (ospfOf(c).redistribute = without(ospfOf(c).redistribute, source))],
    ]),
  ),
  'redistribute bgp <asn:asn>': (c) => void (ospfOf(c).redistribute = [...without(ospfOf(c).redistribute, 'bgp'), 'bgp']),
  'redistribute bgp <asn:asn> subnets': (c) => void (ospfOf(c).redistribute = [...without(ospfOf(c).redistribute, 'bgp'), 'bgp']),
  'no redistribute bgp <asn:asn>': (c) => void (ospfOf(c).redistribute = without(ospfOf(c).redistribute, 'bgp')),
};

type Bgp = NonNullable<IosConf['bgp']>;
const bgpOf = (c: IosConsole) => c.conf.bgp as Bgp;
const peer = (change: (own: IosNeighbor, a: Args) => void) => (c: IosConsole, a: Args): string[] | void => {
  const own = bgpOf(c).neighbors[formatIp(a.num('ip'))];
  if (!own) return ['% Specify remote-as or peer-group commands first'];
  change(own, a);
};

const BGP: Row = {
  exit: (c) => c.enter('config'),
  end: (c) => c.enter('exec'),
  'bgp router-id <ip:ip>': (c, a) => void (bgpOf(c).routerId = a.num('ip')),
  'bgp log-neighbor-changes': () => {},
  'address-family ipv4': () => {},
  'address-family ipv4 unicast': () => {},
  'exit-address-family': () => {},
  'neighbor <ip:ip> activate': peer(() => {}),
  'network <net:ip>': (c, a) => {
    const first = a.num('net') >>> 24;
    const prefix = first < 128 ? 8 : first < 192 ? 16 : 24;
    bgpOf(c).networks.push({ network: a.num('net'), prefix });
  },
  'network <net:ip> mask <mask:mask>': (c, a) => {
    const net = { network: a.num('net'), prefix: a.num('mask') };
    if ((net.network & maskOf(net.prefix)) >>> 0 !== net.network) return ['%Inconsistent address and mask'];
    if (!bgpOf(c).networks.some((other) => other.network === net.network && other.prefix === net.prefix)) bgpOf(c).networks.push(net);
  },
  'no network <net:ip> mask <mask:mask>': (c, a) => {
    bgpOf(c).networks = bgpOf(c).networks.filter((net) => net.network !== a.num('net') || net.prefix !== a.num('mask'));
  },
  ...Object.fromEntries(
    (['static', 'connected', 'ospf'] as const).flatMap((source) => [
      [`redistribute ${source}${source === 'ospf' ? ' <pid:pid>' : ''}`, (c: IosConsole) => void (bgpOf(c).redistribute = [...without(bgpOf(c).redistribute, source), source])],
      [`no redistribute ${source}${source === 'ospf' ? ' <pid:pid>' : ''}`, (c: IosConsole) => void (bgpOf(c).redistribute = without(bgpOf(c).redistribute, source))],
    ]),
  ),
  'neighbor <ip:ip> remote-as <asn:asn>': (c, a) => {
    const ip = formatIp(a.num('ip'));
    bgpOf(c).neighbors[ip] = { ...bgpOf(c).neighbors[ip], asn: a.num('asn') };
  },
  'no neighbor <ip:ip>': (c, a) => void delete bgpOf(c).neighbors[formatIp(a.num('ip'))],
  'no neighbor <ip:ip> remote-as <asn:asn>': (c, a) => void delete bgpOf(c).neighbors[formatIp(a.num('ip'))],
  'neighbor <ip:ip> description <text:line>': peer((own, a) => void (own.note = a.str('text'))),
  'neighbor <ip:ip> update-source <iface:iface>': peer((own, a) => void (own.source = a.str('iface'))),
  'no neighbor <ip:ip> update-source': peer((own) => void delete own.source),
  'neighbor <ip:ip> next-hop-self': peer((own) => void (own.nextHopSelf = true)),
  'no neighbor <ip:ip> next-hop-self': peer((own) => void delete own.nextHopSelf),
  'neighbor <ip:ip> ebgp-multihop': peer((own) => void (own.multihop = true)),
  'neighbor <ip:ip> ebgp-multihop <n:byte>': peer((own) => void (own.multihop = true)),
  'neighbor <ip:ip> shutdown': peer((own) => void (own.shut = true)),
  'no neighbor <ip:ip> shutdown': peer((own) => void delete own.shut),
  ...Object.fromEntries(
    ([['prefix-list', 'listIn', 'listOut'], ['route-map', 'mapIn', 'mapOut'], ['filter-list', 'pathIn', 'pathOut']] as const).flatMap(([text, inward, outward]) => [
      [`neighbor <ip:ip> ${text} <name:word> in`, peer((own, a) => void (own[inward] = a.str('name')))],
      [`neighbor <ip:ip> ${text} <name:word> out`, peer((own, a) => void (own[outward] = a.str('name')))],
      [`no neighbor <ip:ip> ${text} <name:word> in`, peer((own) => void delete own[inward])],
      [`no neighbor <ip:ip> ${text} <name:word> out`, peer((own) => void delete own[outward])],
    ]),
  ),
};

const ruleRow = (action: AclRule['action'], numberedRow: boolean) => (c: IosConsole, a: Args) => {
  const [name] = c.targets;
  return addRule(c, name, c.conf.acls[name].extended, action, a.str('rule'), numberedRow ? a.num('seq') : undefined);
};

const ACL: Row = {
  exit: (c) => c.enter('config'),
  end: (c) => c.enter('exec'),
  'permit <rule:line>': ruleRow('permit', false),
  'deny <rule:line>': ruleRow('deny', false),
  '<seq:seq> permit <rule:line>': ruleRow('permit', true),
  '<seq:seq> deny <rule:line>': ruleRow('deny', true),
  'no <seq:seq>': (c, a) => {
    const acl = c.conf.acls[c.targets[0]];
    acl.rules = acl.rules.filter(({ seq }) => seq !== a.num('seq'));
  },
};

const poolOf = (c: IosConsole) => c.conf.dhcp.pools[c.targets[0]];
const DHCP: Row = {
  exit: (c) => c.enter('config'),
  end: (c) => c.enter('exec'),
  'network <net:ip> <mask:mask>': (c, a) => void (poolOf(c).net = { network: (a.num('net') & maskOf(a.num('mask'))) >>> 0, prefix: a.num('mask') }),
  'network <net:ip> <bits:slash>': (c, a) => void (poolOf(c).net = { network: (a.num('net') & maskOf(a.num('bits'))) >>> 0, prefix: a.num('bits') }),
  'default-router <ip:ip>': (c, a) => void (poolOf(c).gateway = a.num('ip')),
  'no default-router': (c) => void delete poolOf(c).gateway,
  'dns-server <ip:ip>': (c, a) => void (poolOf(c).dns = [a.num('ip')]),
  'dns-server <ip:ip> <second:ip>': (c, a) => void (poolOf(c).dns = [a.num('ip'), a.num('second')]),
  'domain-name <name:word>': () => {},
  'lease <days:word>': () => {},
};

const mapOf = (c: IosConsole) => c.conf.maps[c.targets[0]].find(({ seq }) => String(seq) === c.targets[1]) as IosMapEntry;
const MAP: Row = {
  exit: (c) => c.enter('config'),
  end: (c) => c.enter('exec'),
  'match ip address prefix-list <name:word>': (c, a) => void (mapOf(c).prefix = a.str('name')),
  'match as-path <name:word>': (c, a) => void (mapOf(c).path = a.str('name')),
  'no match ip address prefix-list <name:word>': (c) => void delete mapOf(c).prefix,
  'set local-preference <value:pid>': (c, a) => void (mapOf(c).localPref = a.num('value')),
  'no set local-preference': (c) => void delete mapOf(c).localPref,
  'set metric <value:pid>': (c, a) => void (mapOf(c).med = a.num('value')),
  'set as-path prepend <path:line>': (c, a) => {
    const path = a.str('path').split(/\s+/).map(Number);
    if (path.some((asn) => !Number.isInteger(asn))) return [INVALID];
    mapOf(c).prepend = path;
  },
};

const VLAN: Row = {
  exit: (c) => c.enter('config'),
  end: (c) => c.enter('exec'),
  'name <name:word>': (c, a) => {
    if (c.targets.length > 1) return ['% Command rejected: a name fits one VLAN only.'];
    c.conf.vlans[c.targets[0]] = a.str('name');
  },
  'no name': (c) => void (c.conf.vlans[c.targets[0]] = ''),
};

const TRACK: Row = { exit: (c) => c.enter('config'), end: (c) => c.enter('exec') };

export class IosMachine implements Machine {
  conf: IosConf;
  private stored: IosConf | null = null;

  constructor(
    readonly id: string,
    readonly model: Model,
    readonly mac: string,
    readonly world: World,
  ) {
    this.conf = factory(model);
  }

  get name(): string {
    return this.conf.hostname;
  }
  get tells(): Tells[] {
    return this.conf.extra.includes('lldp run') ? ['cdp', 'lldp'] : ['cdp'];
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
  open(): IosConsole {
    return new IosConsole(this);
  }
}

export class IosConsole implements Console {
  mode: Mode = 'user';
  targets: string[] = [];
  private question: { text: string; then: (answer: string) => string[] } | null = null;
  private notes: string[] = [];
  private readonly rows: Record<Mode, Command<IosConsole>[]>;

  constructor(readonly machine: IosMachine) {
    const kinds = this.kinds();
    const make = (table: Row) => commands(kinds, table);
    this.rows = {
      user: make({ ...SHOWS, enable: (c) => c.enter('exec'), exit: () => [], logout: () => [] }),
      exec: make({ ...EXEC, enable: () => [] }),
      config: make(CONFIG), if: make(IF), vlan: make(VLAN), ospf: make(OSPF), bgp: make(BGP), acl: make(ACL), dhcp: make(DHCP), map: make(MAP), track: make(TRACK),
    };
  }

  get conf(): IosConf {
    return this.machine.conf;
  }
  get view(): show.IosView {
    const { id, mac, model, world } = this.machine;
    return { id, mac, model, world, conf: this.conf };
  }

  private kinds(): Kinds {
    const exists = (name: string) => this.conf.ifaces[name] !== undefined;
    const iface = (allow: (name: string) => boolean): Kind => ({
      label: 'WORD',
      help: 'Interface name, such as GigabitEthernet1/0/1 or gi1/0/1',
      read: (words, at) => {
        const found = readIface(words, at);
        return found && allow(found.name) ? { value: found.name, used: found.used } : null;
      },
      names: () => Object.keys(this.conf.ifaces),
    });
    const isSwitch = this.machine.model.role === 'switch';
    const fresh = (name: string) => (isSwitch && /^Vlan([1-9]\d{0,3})$/.test(name) && Number(name.slice(4)) <= 4094) || /^Loopback\d{1,4}$/.test(name) || /^Port-channel([1-9]\d?|1[01]\d|12[0-8])$/.test(name) || (!isSwitch && name.includes('.') && exists(name.split('.')[0]) && /\.\d+$/.test(name));
    const pick = (label: string, ...choices: string[]): Kind => ({
      label,
      help: '',
      read: (words, at) => {
        const found = choices.filter((choice) => choice.startsWith(words[at].toLowerCase()));
        const exact = choices.find((choice) => choice === words[at].toLowerCase());
        return exact ? { value: exact, used: 1 } : found.length === 1 ? { value: found[0], used: 1 } : null;
      },
      names: () => choices,
    });
    return {
      iface: iface(exists),
      newiface: iface((name) => exists(name) || fresh(name)),
      anyiface: iface((name) => exists(name) || name === 'Null0'),
      ip: address(),
      mask: mask(),
      word: word(),
      any: word(),
      line: rest(),
      vlan: number(1, 4094, 'VLAN ID'),
      vlans: { label: 'WORD', help: 'VLAN IDs, such as 10,20,30-39', read: (words, at) => { const value = readVlans(words[at]); return value && { value, used: 1 }; } },
      slashed: { label: 'A.B.C.D/nn', help: 'IP prefix', read: (words, at) => { const [ip, length] = words[at].split('/'); const value = parseIp(ip); return value === null || !/^\d+$/.test(length ?? '') || Number(length) > 32 ? null : { value: { ip: value, prefix: Number(length) }, used: 1 }; } },
      slash: { label: '/nn', help: 'Prefix length', read: (words, at) => (/^\/([12]?\d|3[0-2])$/.test(words[at]) ? { value: Number(words[at].slice(1)), used: 1 } : null) },
      bits: number(1, 32, 'Prefix length'),
      distance: number(1, 255, 'Distance metric for this route'),
      byte: number(1, 255),
      group: number(1, 255, 'Group number'),
      pid: number(1, 65535),
      asn: number(1, 4294967295, 'Autonomous system number'),
      area: { label: '<0-4294967295>', help: 'OSPF area ID as a decimal value or in IP address format', read: (words, at) => { const value = /^\d+$/.test(words[at]) ? Number(words[at]) : parseIp(words[at]); return value === null ? null : { value, used: 1 }; } },
      seq: number(1, 65535, 'Sequence number'),
      aclid: number(1, 199, 'Access list number'),
      mtu: number(68, 9198, 'MTU size in bytes'),
      priority: number(0, 61440, 'Bridge priority in increments of 4096'),
      action: pick('permit|deny', 'permit', 'deny'),
      stpmode: pick('mst|pvst|rapid-pvst', 'mst', 'pvst', 'rapid-pvst'),
      lagmode: pick('active|on|passive', 'active', 'on', 'passive'),
    };
  }

  get prompt(): string {
    if (this.question) return this.question.text;
    if (this.mode === 'user') return `${this.conf.hostname}>`;
    if (this.mode === 'exec') return `${this.conf.hostname}#`;
    const { [this.mode]: suffix } = SUFFIX;
    const detail = this.mode === 'if' ? (this.targets.length > 1 ? 'config-if-range' : kindOf(this.targets[0]) === 'sub' ? 'config-subif' : suffix) : this.mode === 'acl' && this.conf.acls[this.targets[0]]?.extended === false ? 'config-std-nacl' : suffix;
    return `${this.conf.hostname}(${detail})#`;
  }

  // --- What the commands use ----------------------------------------------------------------------

  enter(mode: Mode, targets: string[] = []): void {
    this.mode = mode;
    this.targets = targets;
  }
  ask(text: string, then: (answer: string) => string[]): void {
    this.question = { text, then };
  }
  /** Something the device says on the way, before the next prompt. */
  note(line: string): void {
    this.notes.push(line);
  }
  forSwitch(make: (view: show.IosView) => string[]): string[] {
    return this.machine.model.role === 'switch' ? make(this.view) : [INVALID];
  }
  ospf(pid: number): void {
    this.conf.ospf[pid] ??= { networks: [], passive: [], passiveAll: false, active: [], originate: 'never', redistribute: [] };
  }
  openList(name: string, extended: boolean): string[] | void {
    const known = this.conf.acls[name];
    if (known && known.extended !== extended) return [`% Access list with the name ${name} already exists as another type`];
    this.conf.acls[name] ??= { extended, rules: [] };
    this.enter('acl', [name]);
  }
  dropList(name: string): void {
    delete this.conf.acls[name];
  }
  openMap(name: string, action: 'permit' | 'deny', seq: number): void {
    const map = (this.conf.maps[name] ??= []);
    const known = map.find((entry) => entry.seq === seq);
    if (known) known.action = action;
    else this.conf.maps[name] = [...map, { seq, action }].sort((a, b) => a.seq - b.seq);
    this.enter('map', [name, String(seq)]);
  }

  rangeOf(text: string): string[] | null {
    const out: string[] = [];
    for (const part of text.split(',')) {
      const words = part.trim().replace(/\s*-\s*(?=[\d]+$)/, ' - ').split(/\s+/);
      const found = readIface(words, 0);
      if (!found) return null;
      const tail = words.slice(found.used);
      const cut = found.name.search(/\d+$/);
      const [base, from] = [found.name.slice(0, cut), Number(found.name.slice(cut))];
      const to = tail.length === 0 ? from : tail[0] === '-' && /^\d+$/.test(tail[1] ?? '') ? Number(tail[1]) : NaN;
      if (!(to >= from)) return null;
      for (let id = from; id <= to; id += 1) {
        if (!this.conf.ifaces[base + id]) return null;
        out.push(base + id);
      }
    }
    return out;
  }

  switchport(name: string): string[] {
    const own = this.conf.ifaces[name];
    if (!own.sw) return [`Name: ${show.short(name)}`, 'Switchport: Disabled'];
    const { mode, access, native, allowed } = own.sw;
    const label = (id: number) => `${id} (${this.conf.vlans[id] === undefined ? 'Inactive' : this.conf.vlans[id] || `VLAN${String(id).padStart(4, '0')}`})`;
    return [`Name: ${show.short(name)}`, 'Switchport: Enabled', `Administrative Mode: ${mode === 'access' ? 'static access' : mode === 'trunk' ? 'trunk' : 'dynamic auto'}`, `Operational Mode: ${!show.lineUp(this.view, name) ? 'down' : mode === 'trunk' ? 'trunk' : 'static access'}`, `Access Mode VLAN: ${label(access)}`, `Trunking Native Mode VLAN: ${label(native)}`, `Trunking VLANs Enabled: ${allowed ? allowed.map(([from, to]) => (from === to ? from : `${from}-${to}`)).join(',') || 'NONE' : 'ALL'}`];
  }

  ping(ip: Ip, source?: Ip): string[] {
    const state = this.machine.world.state();
    const echo = echoOf(state.probe(this.machine.id, ip, { source }));
    const marks = { reply: '!!!!!', 'net-unreachable': 'U.U.U', 'host-unreachable': 'U.U.U', prohibited: 'U.U.U', expired: '.....', silence: '.....', 'local-unreachable': '.....', 'own-unreachable': '.....' }[echo];
    return ['Type escape sequence to abort.', `Sending 5, 100-byte ICMP Echos to ${formatIp(ip)}, timeout is 2 seconds:`, ...(source === undefined ? [] : [`Packet sent with a source address of ${formatIp(source)} `]), marks, echo === 'reply' ? 'Success rate is 100 percent (5/5), round-trip min/avg/max = 1/1/2 ms' : 'Success rate is 0 percent (0/5)'];
  }

  trace(ip: Ip): string[] {
    const state = this.machine.world.state();
    const probe = state.probe(this.machine.id, ip);
    const way = stops(state, probe, ip);
    return ['Type escape sequence to abort.', `Tracing the route to ${formatIp(ip)}`, 'VRF info: (vrf in name/id, vrf out name/id)', ...way.map((stop, index) => `  ${index + 1} ${stop.ip} ${[0, 1, 2].map((turn) => `${delay(index, turn)} msec`).join(' ')}`), ...(probe.ok ? [] : [`  ${way.length + 1}  *  *  * `, `  ${way.length + 2}  *  *  * `])];
  }

  home(): string[] {
    return this.question ? [''] : this.mode === 'user' ? ['enable'] : this.mode === 'exec' ? [] : ['end'];
  }

  // --- Reading a line --------------------------------------------------------------------------------

  private get config(): boolean {
    return this.mode !== 'user' && this.mode !== 'exec';
  }

  run(line: string): string[] {
    if (this.question) {
      const { then } = this.question;
      this.question = null;
      return then(line.trim());
    }
    const text = line.trim();
    if (text === '' || text.startsWith('!')) return [];
    const shift = this.prompt.length + line.length - line.trimStart().length;
    const run = /^do\s+/i.exec(text);
    if (this.config && run) {
      const { mode, targets } = this;
      this.enter('exec');
      const out = this.read(text.slice(run[0].length), shift + run[0].length);
      this.enter(mode, targets);
      return out;
    }
    return this.read(text, shift);
  }

  private read(line: string, shift: number): string[] {
    const { command, filters } = pipe(line);
    let parsed = parse(this.rows[this.mode], command);
    // A global command also works inside another mode, and leaves it.
    let left = false;
    if (!parsed.ok && this.config && this.mode !== 'config') {
      const outer = parse(this.rows.config, command);
      if (outer.ok || (parsed.index === 0 && outer.index > 0)) {
        left = outer.ok;
        parsed = outer;
      }
    }
    if (!parsed.ok) {
      if (parsed.why === 'incomplete') return ['% Incomplete command.', ''];
      if (parsed.why === 'ambiguous') return [`% Ambiguous command:  "${command}"`];
      if (!this.config && parsed.index === 0 && !/\s/.test(command)) return [`Translating "${command}"...domain server (255.255.255.255)`, '% Unknown command or computer name, or unable to find computer address'];
      return [`${' '.repeat(shift + parsed.at)}^`, INVALID, ''];
    }
    if (left) this.enter('config');
    this.notes = [];
    let out = parsed.command.run(this, parsed.args) ?? [];
    for (const part of filters) out = filter(out, part) ?? [INVALID];
    return [...this.notes, ...out];
  }

  private list(line: string): { rows: Command<IosConsole>[]; line: string } {
    const run = this.config ? /^\s*do\s+/i.exec(line) : null;
    if (run) return { rows: this.rows.exec, line: line.slice(run[0].length) };
    return { rows: this.mode === 'config' || !this.config ? this.rows[this.mode] : [...this.rows[this.mode], ...(line.trim().includes(' ') || /\S\s$/.test(line) ? this.rows.config : [])], line };
  }

  help(line: string): string[] {
    if (this.question) return [];
    const { rows, line: text } = this.list(line);
    const found = suggest(rows, text, HELP);
    return found.length > 0 ? listHelp(found) : ['% Unrecognized command'];
  }

  complete(line: string): { line: string; options: string[] } {
    if (this.question) return { line, options: [] };
    const { rows, line: text } = this.list(line);
    const done = finish(text, suggest(rows, text, HELP).flatMap((entry) => (entry.literal ? [entry.word] : [])));
    return { line: line.slice(0, line.length - text.length) + done.line, options: done.options };
  }
}
