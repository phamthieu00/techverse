import { contains, formatIp, maskOf, parseCidr, parseIp, type Cidr, type Ip } from '../../../sim/addr';
import type { Model } from '../cli/console';
import { ALL_VLANS, blankBox, blankIface, readVlans, vlansOf, type Address, type Box, type Chain, type ChainRule, type ConnState, type Distances, type Iface, type Proposal, type RouteKind, type Vlans } from '../net/model';
import { netOf } from '../net/routing';

/**
 * RouterOS keeps lists. A menu such as `/ip address` holds items, an item is a
 * handful of `property=value` pairs, and every command either adds an item or
 * changes one. The table below describes the menus; `mean` says what they do.
 */

export interface Item {
  id: number;
  props: Record<string, string>;
  off: boolean;
  /** Came with the device and cannot be removed. */
  fixed?: boolean;
}

export interface RosConf {
  lists: Record<string, Item[]>;
  single: Record<string, Record<string, string>>;
  next: number;
}

export interface Field {
  help: string;
  /** The value as it is stored, or `null` when the device would refuse it. */
  read(text: string, conf: RosConf): string | null;
  /** What `add` insists on. */
  must?: boolean;
  /** Applies when nobody says anything, and is left out of an export. */
  base?: string;
  choices?(conf: RosConf): readonly string[];
  /** Names interfaces, so renaming one has to change this as well. */
  names?: boolean;
  /** Can be switched on by its name alone. */
  bare?: boolean;
}

export interface Menu {
  help: string;
  fields?: Record<string, Field>;
  columns: readonly string[];
  /** Items come with the device: `set`, but no `add`. */
  fixed?: boolean;
  /** One set of values and not a list. */
  single?: boolean;
  /** Shows what is happening and cannot be changed. */
  live?: boolean;
  /** The order of the items matters. */
  ordered?: boolean;
}

// --- Values ---------------------------------------------------------------------------------------------

const YES = ['yes', 'no'];
const field = (help: string, read: Field['read'], more: Partial<Field> = {}): Field => ({ help, read, ...more });
const text = (help: string, more?: Partial<Field>) => field(help, (value) => value, more);
const one = (help: string, options: readonly string[], more?: Partial<Field>) => field(help, (value) => (options.includes(value) ? value : null), { choices: () => options, ...more });
const some = (help: string, options: readonly string[], more?: Partial<Field>) => field(help, (value) => (value === '' || value.split(',').every((entry) => options.includes(entry)) ? value : null), { choices: () => options, ...more });
const bool = (help: string, base = 'no') => one(help, YES, { base, bare: true });
const num = (help: string, from: number, to: number, more?: Partial<Field>) => field(help, (value) => (/^\d+$/.test(value) && Number(value) >= from && Number(value) <= to ? value : null), more);
const ip = (help: string, more?: Partial<Field>) => field(help, (value) => (parseIp(value) === null ? null : value), more);
const ips = (help: string, more?: Partial<Field>) => field(help, (value) => (value.split(',').every((entry) => parseIp(entry) !== null) ? value : null), more);
const seconds = (help: string, base: string) => field(help, (value) => (/^\d+s?$/.test(value) ? `${parseInt(value, 10)}s` : null), { base });

/** A network, or one address. RouterOS clears the bits behind the mask by itself. */
const net = (help: string, more?: Partial<Field>) =>
  field(help, (value) => {
    const [first, length] = value.split('/');
    const address = parseIp(first);
    if (address === null || (length !== undefined && !(/^\d{1,2}$/.test(length) && Number(length) <= 32))) return null;
    return length === undefined ? value : `${formatIp((address & maskOf(Number(length))) >>> 0)}/${length}`;
  }, more);

export const ifaceNames = (conf: RosConf): string[] => ['interface ethernet', 'interface bridge', 'interface vlan', 'interface bonding'].flatMap((menu) => conf.lists[menu].map((item) => item.props.name)).concat('lo');
const listNames = (conf: RosConf): string[] => conf.lists['interface list'].map((item) => item.props.name);
const iface = (help: string, more?: Partial<Field>) => field(help, (value, conf) => (ifaceNames(conf).includes(value) ? value : null), { choices: ifaceNames, names: true, ...more });
const ifaces = (help: string, more?: Partial<Field>) => field(help, (value, conf) => (value === '' || value.split(',').every((entry) => ifaceNames(conf).includes(entry)) ? value : null), { choices: ifaceNames, names: true, ...more });
/** `in-interface=!bridge` means every interface but this one. */
const notIface = (help: string) => field(help, (value, conf) => (ifaceNames(conf).includes(value.replace(/^!/, '')) ? value : null), { choices: ifaceNames, names: true });
const notList = (help: string) => field(help, (value, conf) => (['all', ...listNames(conf)].includes(value.replace(/^!/, '')) ? value : null), { choices: listNames });
const ref = (help: string, menu: string, more?: Partial<Field>) => {
  const names = (conf: RosConf) => conf.lists[menu].map((item) => item.props.name);
  return field(help, (value, conf) => (names(conf).includes(value) ? value : null), { choices: names, ...more });
};
const ports = (help: string) => field(help, (value) => (/^\d+(-\d+)?(,\d+(-\d+)?)*$/.test(value) ? value : null));
const comment = text('Short description of the item');

const GROUPS: Record<string, number> = { modp1024: 2, modp1536: 5, modp2048: 14, modp3072: 15, modp4096: 16, ecp256: 19, ecp384: 20, ecp521: 21 };
const STATES = ['established', 'invalid', 'new', 'related', 'untracked'];
const matchers = {
  'src-address': net('Source address with mask'),
  'dst-address': net('Destination address with mask'),
  protocol: one('Matches particular IP protocol', ['icmp', 'tcp', 'udp', 'ipsec-esp', 'ospf']),
  'dst-port': ports('List of destination port numbers or port number ranges'),
  'in-interface': notIface('Interface the packet has entered the router'),
  'in-interface-list': notList('Set of interfaces defined in interface list'),
  'out-interface': notIface('Interface the packet is leaving the router'),
  'out-interface-list': notList('Set of interfaces defined in interface list'),
  'ipsec-policy': one('Matches the policy used by IPsec', ['in,ipsec', 'in,none', 'out,ipsec', 'out,none']),
  comment,
};

export const MENUS: Record<string, Menu> = {
  interface: { help: 'Interface configuration', live: true, columns: ['name', 'type', 'actual-mtu', 'mac-address'] },
  'interface ethernet': { help: 'Ethernet interfaces', fixed: true, columns: ['name', 'mtu', 'mac-address'], fields: { name: text('Name of the interface'), 'default-name': text('Name from the factory'), mtu: num('Layer 3 maximum transmission unit', 68, 9796, { base: '1500' }), comment } },
  'interface bridge': { help: 'Bridge interfaces', columns: ['name', 'mtu', 'protocol-mode', 'priority', 'vlan-filtering'], fields: { name: text('Name of the bridge interface'), 'vlan-filtering': bool('Globally enables or disables VLAN functionality for bridge'), pvid: num('Port VLAN ID of the bridge interface', 1, 4094, { base: '1' }), priority: field('Bridge priority', (value) => (/^(0x[0-9a-fA-F]{1,4}|\d{1,5})$/.test(value) && Number(value) <= 65535 ? `0x${Number(value).toString(16).toUpperCase()}` : null), { base: '0x8000' }), 'protocol-mode': one('Spanning tree protocol to use', ['none', 'rstp', 'stp', 'mstp'], { base: 'rstp' }), mtu: num('Maximum transmission unit', 68, 9796, { base: '1500' }), comment } },
  'interface bridge port': { help: 'Bridge port menu', columns: ['interface', 'bridge', 'pvid', 'frame-types'], fields: { bridge: ref('The bridge interface where the port is added', 'interface bridge', { must: true }), interface: iface('Name of the interface', { must: true }), pvid: num('VLAN that untagged traffic is assigned to', 1, 4094, { base: '1' }), 'frame-types': one('Allowed ingress frame types', ['admit-all', 'admit-only-vlan-tagged', 'admit-only-untagged-and-priority-tagged'], { base: 'admit-all' }), comment } },
  'interface bridge vlan': { help: 'Bridge VLAN table', columns: ['bridge', 'vlan-ids', 'tagged', 'untagged'], fields: { bridge: ref('The bridge the entry is for', 'interface bridge', { must: true }), 'vlan-ids': field('The list of VLAN IDs', (value) => (readVlans(value) === null ? null : value), { must: true }), tagged: ifaces('Interfaces that send this VLAN with a tag'), untagged: ifaces('Interfaces that send this VLAN without a tag'), comment } },
  'interface bridge host': { help: 'Forwarding database', live: true, columns: ['mac-address', 'vid', 'on-interface', 'bridge'] },
  'interface vlan': { help: 'VLAN interfaces', columns: ['name', 'mtu', 'vlan-id', 'interface'], fields: { name: text('Name of the interface'), 'vlan-id': num('Virtual LAN identifier or tag', 1, 4094, { must: true }), interface: iface('Interface on top of which the VLAN will work', { must: true }), mtu: num('Layer 3 maximum transmission unit', 68, 9796, { base: '1500' }), comment } },
  'interface bonding': { help: 'Interface bonding', columns: ['name', 'mode', 'slaves'], fields: { name: text('Name of the interface'), slaves: ifaces('At least two interfaces to bond', { must: true }), mode: one('Bonding policy', ['802.3ad', 'active-backup', 'balance-rr', 'balance-xor'], { base: 'balance-rr' }), comment } },
  'interface list': { help: 'Lists of interfaces', columns: ['name'], fields: { name: text('Name of the interface list', { must: true }), comment } },
  'interface list member': { help: 'Members of interface lists', columns: ['list', 'interface'], fields: { list: ref('Name of the interface list', 'interface list', { must: true }), interface: iface('Name of the interface', { must: true }), comment } },
  'ip address': { help: 'Address management', columns: ['address', 'network', 'interface'], fields: { address: field('IP address with its mask', (value) => (/^[\d.]+(\/\d{1,2})?$/.test(value) && parseIp(value.split('/')[0]) !== null && Number(value.split('/')[1] ?? 32) <= 32 ? (value.includes('/') ? value : `${value}/32`) : null), { must: true }), interface: iface('Interface name', { must: true }), comment } },
  'ip arp': { help: 'ARP entries management', live: true, columns: ['address', 'mac-address', 'interface'] },
  'ip dhcp-server': { help: 'DHCP server settings', columns: ['name', 'interface', 'address-pool', 'lease-time'], fields: { name: text('Reference name'), interface: iface('Interface on which the server will be running', { must: true }), 'address-pool': ref('IP pool to take addresses from', 'ip pool'), 'lease-time': text('How long a client may use an address', { base: '30m' }), comment } },
  'ip dhcp-server network': { help: 'What clients of a network are told', columns: ['address', 'gateway', 'dns-server'], fields: { address: net('The network the server gives addresses for', { must: true }), gateway: ips('Default gateway for the clients'), 'dns-server': ips('DNS servers for the clients'), comment } },
  'ip dhcp-server lease': { help: 'DHCP leases', live: true, columns: ['address', 'mac-address', 'host-name', 'server', 'status'] },
  'ip dns': { help: 'DNS settings', single: true, columns: ['servers', 'allow-remote-requests'], fields: { servers: ips('List of DNS server addresses'), 'allow-remote-requests': bool('Answer the questions of clients') } },
  'ip firewall filter': { help: 'Firewall filters', ordered: true, columns: [], fields: { chain: one('Chain the rule belongs to', ['input', 'forward', 'output'], { must: true }), action: one('Action to take if the packet is matched', ['accept', 'drop', 'reject', 'fasttrack-connection', 'log'], { base: 'accept' }), ...matchers, 'connection-state': some('State of the connection the packet belongs to', STATES) } },
  'ip firewall nat': { help: 'Network Address Translation', ordered: true, columns: [], fields: { chain: one('Chain the rule belongs to', ['srcnat'], { must: true }), action: one('Action to take if the packet is matched', ['accept', 'masquerade'], { base: 'accept' }), ...matchers } },
  'ip ipsec active-peers': { help: 'Peers with an established phase 1', live: true, columns: ['id', 'state', 'uptime', 'remote-address'] },
  'ip ipsec identity': { help: 'Authentication of the peers', columns: ['peer', 'auth-method'], fields: { peer: ref('Name of the peer', 'ip ipsec peer', { must: true }), 'auth-method': one('Authentication method', ['pre-shared-key'], { base: 'pre-shared-key' }), secret: text('Secret string'), comment } },
  'ip ipsec installed-sa': { help: 'Security associations in use', live: true, columns: [] },
  'ip ipsec peer': { help: 'IPsec peers', columns: ['name', 'address', 'profile', 'exchange-mode'], fields: { name: text('Name of the peer'), address: net('Address of the peer', { must: true }), 'local-address': ip('Local address used for the connection'), profile: ref('Name of the profile', 'ip ipsec profile', { base: 'default' }), 'exchange-mode': one('Phase 1 exchange mode', ['aggressive', 'base', 'ike2', 'main'], { base: 'main' }), comment } },
  'ip ipsec policy': { help: 'Which traffic is protected, and how', ordered: true, columns: ['peer', 'tunnel', 'src-address', 'dst-address', 'action'], fields: { peer: ref('Name of the peer', 'ip ipsec peer', { must: true }), 'src-address': net('Source address to be matched in packets', { must: true }), 'dst-address': net('Destination address to be matched in packets', { must: true }), tunnel: bool('Specifies whether to use tunnel mode'), action: one('What to do with a matched packet', ['encrypt', 'none', 'discard'], { base: 'encrypt' }), proposal: ref('Name of the proposal', 'ip ipsec proposal', { base: 'default' }), comment } },
  'ip ipsec profile': { help: 'Parameters of phase 1', columns: ['name', 'hash-algorithm', 'enc-algorithm', 'dh-group'], fields: { name: text('Profile name', { must: true }), 'hash-algorithm': one('Hashing algorithm', ['md5', 'sha1', 'sha256', 'sha384', 'sha512'], { base: 'sha1' }), 'enc-algorithm': some('Encryption algorithms', ['3des', 'aes-128', 'aes-192', 'aes-256'], { base: 'aes-128,3des' }), 'dh-group': some('Diffie-Hellman groups', Object.keys(GROUPS), { base: 'modp2048,modp1024' }), comment } },
  'ip ipsec proposal': { help: 'Parameters of phase 2', columns: ['name', 'auth-algorithms', 'enc-algorithms', 'pfs-group'], fields: { name: text('Proposal name', { must: true }), 'auth-algorithms': some('Allowed algorithms for authorization', ['md5', 'sha1', 'sha256', 'sha512'], { base: 'sha1' }), 'enc-algorithms': some('Allowed algorithms for encryption', ['3des', 'aes-128-cbc', 'aes-192-cbc', 'aes-256-cbc'], { base: 'aes-256-cbc,aes-192-cbc,aes-128-cbc' }), 'pfs-group': one('Group used for Perfect Forward Secrecy', ['none', ...Object.keys(GROUPS)], { base: 'modp1024' }), comment } },
  'ip neighbor': { help: 'Devices that announce themselves nearby', live: true, columns: ['interface', 'mac-address', 'identity', 'platform'] },
  'ip pool': { help: 'Pools of IP addresses', columns: ['name', 'ranges'], fields: { name: text('Name of the pool', { must: true }), ranges: field('Ranges of addresses', (value) => (value.split(',').every((range) => range.split('-').every((entry) => parseIp(entry) !== null)) ? value : null), { must: true }), comment } },
  'ip route': { help: 'Route management', columns: ['dst-address', 'gateway', 'distance'], fields: { 'dst-address': net('Destination address', { base: '0.0.0.0/0' }), gateway: field('Gateway address or interface', (value, conf) => (parseIp(value) !== null || ifaceNames(conf).includes(value) ? value : null), { names: true, choices: ifaceNames }), distance: num('Administrative distance of the route', 1, 255, { base: '1' }), blackhole: field('Throw the packets away', (value) => (YES.includes(value) || value === '' ? 'yes' : null), { bare: true }), comment } },
  'ip service': { help: 'IP services', fixed: true, columns: ['name', 'port'], fields: { name: text('Name of the service'), port: num('The port the service listens on', 1, 65535) } },
  log: { help: 'System logs', live: true, columns: [] },
  'routing ospf area': { help: 'OSPF areas', columns: ['name', 'instance', 'area-id'], fields: { name: text('Name of the area', { must: true }), instance: ref('Name of the OSPF instance', 'routing ospf instance', { must: true }), 'area-id': ip('OSPF area identifier', { base: '0.0.0.0' }), comment } },
  'routing ospf instance': { help: 'OSPF instances', columns: ['name', 'version', 'router-id'], fields: { name: text('Name of the instance', { must: true }), version: one('OSPF version', ['2', '3'], { base: '2' }), 'router-id': ip('OSPF Router ID'), 'originate-default': one('Origination of a default route', ['always', 'if-installed', 'never'], { base: 'never' }), redistribute: some('Import of routes from other protocols', ['bgp', 'connected', 'static']), comment } },
  'routing ospf interface': { help: 'Interfaces that run OSPF', live: true, columns: ['address', 'area', 'state', 'network-type', 'cost'] },
  'routing ospf interface-template': { help: 'Which interfaces run OSPF, and how', ordered: true, columns: [], fields: { area: ref('The OSPF area', 'routing ospf area', { must: true }), interfaces: ifaces('Interfaces to match'), networks: net('The network prefix to match'), cost: num('Interface cost', 1, 65535, { base: '1' }), type: one('The OSPF network type', ['broadcast', 'nbma', 'ptmp', 'ptp'], { base: 'broadcast' }), 'hello-interval': seconds('Time between hello packets', '10s'), 'dead-interval': seconds('Time after which a neighbour is declared dead', '40s'), passive: bool('Do not send or receive OSPF here'), comment } },
  'routing ospf neighbor': { help: 'OSPF neighbours', live: true, columns: [] },
  'system identity': { help: 'Name of the router', single: true, columns: ['name'], fields: { name: text('New system identity', { base: 'MikroTik' }) } },
  'system resource': { help: 'Resources of the system', live: true, columns: [] },
};

/** What stands under a path: `ip` → `address`, `arp`, … */
export function below(path: readonly string[]): string[] {
  const start = path.length === 0 ? '' : `${path.join(' ')} `;
  return [...new Set([...Object.keys(MENUS), 'tool'].filter((name) => name.startsWith(start)).map((name) => name.slice(start.length).split(' ')[0]))].filter((name) => name !== '').sort();
}

export const HELP: Record<string, string> = { interface: 'Interface configuration', ip: 'IP options', routing: 'Routing protocols', system: 'System information and utilities', tool: 'Diagnostics tools', firewall: 'Firewall management', ipsec: 'Internet Protocol Security', ospf: 'OSPF routing protocol' };

// --- A device from the factory, without the default configuration -------------------------------------------------

const SERVICES: readonly (readonly [string, string])[] = [['telnet', '23'], ['ftp', '21'], ['www', '80'], ['ssh', '22'], ['api', '8728'], ['winbox', '8291'], ['api-ssl', '8729']];

export function factory(model: Model): RosConf {
  let next = 1;
  const item = (props: Record<string, string>, fixed = true): Item => ({ id: next++, props, off: false, fixed });
  const lists: Record<string, Item[]> = {};
  for (const [name, menu] of Object.entries(MENUS)) if (!menu.live && !menu.single) lists[name] = [];
  lists['interface ethernet'] = model.ports.map((port) => item({ 'default-name': port.name, name: port.name }));
  lists['ip service'] = SERVICES.map(([name, port]) => item({ name, port }));
  lists['ip ipsec profile'] = [item({ name: 'default' })];
  lists['ip ipsec proposal'] = [item({ name: 'default' })];
  return { lists, single: { 'ip dns': {}, 'system identity': {} }, next };
}

export const valueOf = (menu: string, item: Item, key: string): string => item.props[key] ?? MENUS[menu].fields?.[key]?.base ?? '';
export const identity = (conf: RosConf): string => conf.single['system identity'].name ?? 'MikroTik';

/** The port behind a name. Cables know a port by the name from the factory. */
export const idOf = (conf: RosConf, name: string): string => conf.lists['interface ethernet'].find((item) => item.props.name === name)?.props['default-name'] ?? name;
export const nameOf = (conf: RosConf, id: string): string => conf.lists['interface ethernet'].find((item) => item.props['default-name'] === id)?.props.name ?? id;

/** Renaming an interface changes it everywhere. */
export function rename(conf: RosConf, from: string, to: string): void {
  for (const [name, items] of Object.entries(conf.lists))
    for (const [key, own] of Object.entries(MENUS[name].fields ?? {}))
      if (own.names || (name === 'interface bridge port' && key === 'bridge') || (name === 'interface bridge vlan' && key === 'bridge'))
        for (const item of items) if (item.props[key] !== undefined) item.props[key] = item.props[key].split(',').map((entry) => (entry.replace(/^!/, '') === from ? entry.replace(from, to) : entry)).join(',');
}

// --- Export -------------------------------------------------------------------------------------------------------

const quote = (value: string): string => (value === '' || /[\s"=;[\]$?]/.test(value) ? `"${value.replace(/["\\$?]/g, '\\$&')}"` : value);

export function exportLines(conf: RosConf, start = ''): string[] {
  return Object.keys(MENUS).filter((name) => name === start || start === '' || name.startsWith(`${start} `)).flatMap((name) => {
    const menu = MENUS[name];
    const pairs = (props: Record<string, string>, skip: readonly string[] = []) => Object.entries(props).filter(([key, value]) => !skip.includes(key) && value !== menu.fields?.[key]?.base).sort(([a], [b]) => (a < b ? -1 : 1)).map(([key, value]) => (key === 'blackhole' ? key : `${key}=${quote(value)}`));
    if (menu.single) {
      const words = pairs(conf.single[name]);
      return words.length > 0 ? [`/${name}`, `set ${words.join(' ')}`] : [];
    }
    const rows = (conf.lists[name] ?? []).flatMap((item) => {
      if (!item.fixed) return [['add', ...(item.off ? ['disabled=yes'] : []), ...pairs(item.props)].join(' ')];
      const own = name === 'interface ethernet' ? pairs(item.props, ['default-name', ...(item.props.name === item.props['default-name'] ? ['name'] : [])]) : name === 'ip service' ? [] : pairs(item.props, ['name']);
      const words = [...(item.off ? ['disabled=yes'] : []), ...own];
      if (words.length === 0) return [];
      const key = name === 'interface ethernet' ? 'default-name' : 'name';
      return [`set [ find ${key}=${item.props[key]} ] ${words.join(' ')}`];
    });
    return rows.length > 0 ? [`/${name}`, ...rows] : [];
  });
}

// --- Meaning ----------------------------------------------------------------------------------------------------------

const DISTANCES: Distances = { static: 1, ospf: 110, ospfExt: 110, ebgp: 20, ibgp: 200 };
const cidr = (value: string): Cidr => parseCidr(value.includes('/') ? value : `${value}/32`) as Cidr;
const list = (value: string): string[] => (value === '' ? [] : value.split(','));

export const isBridge = (conf: RosConf, name: string): boolean => conf.lists['interface bridge'].some((item) => item.props.name === name);

export function mean(conf: RosConf, id: string, mac: string): Box {
  const out = blankBox(id, identity(conf), mac, DISTANCES);
  const items = (menu: string) => conf.lists[menu].filter((item) => !item.off).map((item) => ({ item, get: (key: string) => valueOf(menu, item, key) }));
  const all = (menu: string) => conf.lists[menu].map((item) => ({ item, get: (key: string) => valueOf(menu, item, key) }));
  const open = ['ping', ...items('ip service').map(({ get }) => ({ www: 'http' })[get('name')] ?? get('name'))];
  const make = (name: string, kind: Iface['kind'], item: Item, mtu: string): Iface => {
    const own = { ...blankIface(name, kind), enabled: !item.off, note: item.props.comment, mtu: Number(mtu), answers: open };
    out.ifaces[name] = own;
    return own;
  };

  for (const { item, get } of all('interface ethernet')) make(get('default-name'), 'port', item, get('mtu'));
  out.ifaces.lo = { ...blankIface('lo', 'loopback'), answers: open };
  for (const { item, get } of all('interface bonding')) {
    make(get('name'), 'bundle', item, '1500');
    for (const slave of list(get('slaves'))) {
      const port = out.ifaces[idOf(conf, slave)];
      if (port) port.member = { of: get('name'), mode: get('mode') === '802.3ad' ? 'active' : 'static' };
    }
  }

  // Bridges. One of them can have ports; an empty one is the loopback people make for a router ID.
  const joined = items('interface bridge port');
  for (const { item, get } of all('interface bridge')) {
    const name = get('name');
    const members = joined.filter((port) => port.get('bridge') === name);
    if (members.length === 0) {
      make(name, 'loopback', item, get('mtu'));
      continue;
    }
    const filtering = get('vlan-filtering') === 'yes';
    const table = items('interface bridge vlan').filter((entry) => entry.get('bridge') === name).map((entry) => ({ ids: readVlans(entry.get('vlan-ids')) ?? [], tagged: list(entry.get('tagged')), untagged: list(entry.get('untagged')) }));
    const carried = (iface: string, pvid: number): Vlans => (filtering ? vlansOf([pvid, ...table.filter((entry) => entry.tagged.includes(iface) || entry.untagged.includes(iface)).flatMap(({ ids }) => ids.flatMap(([from, to]) => Array.from({ length: to - from + 1 }, (_, index) => from + index)))]) : ALL_VLANS);
    make(name, 'svi', item, get('mtu')).vlan = filtering ? Number(get('pvid')) : 1;
    out.vlans = filtering ? vlansOf([1, Number(get('pvid')), ...members.map((port) => Number(port.get('pvid'))), ...table.flatMap(({ ids }) => ids.flatMap(([from, to]) => Array.from({ length: to - from + 1 }, (_, index) => from + index)))]) : ALL_VLANS;
    out.bridge = get('protocol-mode') === 'none' ? null : { priority: Number(get('priority')) };
    for (const port of members) {
      const own = out.ifaces[idOf(conf, port.get('interface'))];
      const pvid = filtering ? Number(port.get('pvid')) : 1;
      if (own) own.switching = { untagged: filtering && port.get('frame-types') === 'admit-only-vlan-tagged' ? null : pvid, carries: carried(port.get('interface'), pvid) };
    }
    for (const { item: vlan, get: read } of all('interface vlan')) {
      if (read('interface') !== name) continue;
      const tag = Number(read('vlan-id'));
      // The router itself is a member of the bridge like any port, and has to be listed as one.
      make(read('name'), 'svi', vlan, read('mtu')).vlan = !filtering || table.some((entry) => entry.tagged.includes(name) && entry.ids.some(([from, to]) => tag >= from && tag <= to)) ? tag : 0;
    }
  }
  for (const { item, get } of all('interface vlan')) if (!out.ifaces[get('name')]) Object.assign(make(get('name'), 'sub', item, get('mtu')), { parent: idOf(conf, get('interface')), tag: Number(get('vlan-id')) });

  for (const { get } of items('ip address')) {
    const own = out.ifaces[idOf(conf, get('interface'))];
    // An address on a port of a bridge belongs to nobody.
    if (!own || own.switching || own.member) continue;
    const [first, length] = get('address').split('/');
    own.ips = [...own.ips, { ip: parseIp(first) as Ip, prefix: Number(length) }];
  }
  out.routes = items('ip route').map(({ get }) => {
    const base = { dst: cidr(get('dst-address')), distance: Number(get('distance')) };
    if (get('blackhole') === 'yes') return { ...base, discard: true };
    const via = parseIp(get('gateway'));
    return via === null ? { ...base, out: idOf(conf, get('gateway')) } : { ...base, via };
  });

  for (const { get } of items('ip dhcp-server')) {
    const at = idOf(conf, get('interface'));
    const pool = conf.lists['ip pool'].find((entry) => entry.props.name === get('address-pool'));
    const own = out.ifaces[at]?.ips[0];
    if (!pool || !own) continue;
    const near = netOf(own);
    const told = items('ip dhcp-server network').find((entry) => contains(cidr(entry.get('address')), own.ip));
    for (const range of pool.props.ranges.split(',')) {
      const [first, last] = range.split('-');
      // Without a line under `network` a client gets an address and nothing else.
      const router = told ? list(told.get('gateway'))[0] : undefined;
      out.pools.push({ name: get('name'), iface: at, net: near, first: parseIp(first) as Ip, last: parseIp(last ?? first) as Ip, excluded: [], gateway: router === undefined ? null : parseIp(router), dns: told ? list(told.get('dns-server')).map((entry) => parseIp(entry) as Ip) : [] });
    }
  }

  // --- Firewall and NAT
  const members = (name: string) => (name === 'all' ? Object.keys(out.ifaces) : items('interface list member').filter((entry) => entry.get('list') === name).map((entry) => idOf(conf, entry.get('interface'))));
  const which = (one: string, many: string): readonly string[] | undefined => {
    const [value, chosen] = one !== '' ? [one, [idOf(conf, one.replace(/^!/, ''))]] : [many, members(many.replace(/^!/, ''))];
    if (value === '') return undefined;
    return value.startsWith('!') ? Object.keys(out.ifaces).filter((name) => !chosen.includes(name)) : chosen;
  };
  const near = (value: string) => (value === '' ? undefined : [cidr(value)]);
  const rule = (get: (key: string) => string) => ({ in: which(get('in-interface'), get('in-interface-list')), out: which(get('out-interface'), get('out-interface-list')), src: near(get('src-address')), dst: near(get('dst-address')) });
  const chain = (name: string): Chain => ({
    otherwise: 'accept',
    rules: items('ip firewall filter').filter(({ get }) => get('chain') === name && get('action') !== 'log').flatMap(({ item, get }): ChainRule[] => {
      const proto = get('protocol');
      if (proto === 'ipsec-esp' || proto === 'ospf') return [];
      const numbers = list(get('dst-port')).map((entry): [number, number] => { const [from, to] = entry.split('-').map(Number); return [from, to ?? from]; });
      const kind = proto as 'icmp' | 'tcp' | 'udp';
      const states = get('connection-state');
      return [{
        ...rule(get),
        action: ['drop', 'reject'].includes(get('action')) ? 'drop' : 'accept',
        services: proto === '' ? undefined : numbers.length > 0 ? numbers.map((range) => ({ proto: kind, ports: range })) : [{ proto: kind }],
        states: states === '' ? undefined : list(states).filter((state): state is ConnState => state === 'new' || state === 'established'),
        secured: get('ipsec-policy') === 'in,ipsec' ? true : get('ipsec-policy') === 'in,none' ? false : undefined,
        name: item.props.comment,
      }];
    }),
  });
  out.input = chain('input');
  out.forward = chain('forward');
  out.nat = items('ip firewall nat').map(({ get }) => ({ ...rule(get), action: get('action') as 'accept' | 'masquerade', ...(get('ipsec-policy').startsWith('out') ? { tunnelled: get('ipsec-policy') === 'out,ipsec' } : {}) }));

  // --- OSPF
  const [instance] = items('routing ospf instance');
  if (instance) {
    const spread = list(instance.get('redistribute'));
    out.ospf = { routerId: parseIp(instance.get('router-id')), ifaces: {}, originate: ({ always: 'always', 'if-installed': 'present' } as const)[instance.get('originate-default')] ?? 'never', redistribute: spread.map((kind) => (kind === 'bgp' ? 'ebgp' : kind) as RouteKind) };
    const areas = new Map(items('routing ospf area').filter((area) => area.get('instance') === instance.get('name')).map((area) => [area.get('name'), parseIp(area.get('area-id')) ?? 0]));
    for (const { get } of items('routing ospf interface-template')) {
      const area = areas.get(get('area'));
      if (area === undefined) continue;
      const chosen = list(get('interfaces')).map((name) => idOf(conf, name));
      const wanted = get('networks') === '' ? null : cidr(get('networks'));
      for (const own of Object.values(out.ifaces)) {
        const fits = own.ips.length > 0 && (chosen.length === 0 || chosen.includes(own.id)) && (wanted === null || own.ips.some((address) => contains(wanted, address.ip)));
        if (fits && !out.ospf.ifaces[own.id]) out.ospf.ifaces[own.id] = { area, cost: Number(get('cost')), hello: parseInt(get('hello-interval'), 10), dead: parseInt(get('dead-interval'), 10), type: get('type') === 'ptp' ? 'p2p' : 'broadcast', passive: get('passive') === 'yes' || own.kind === 'loopback', mtu: 'check' };
      }
    }
  }

  // --- IPsec
  const algorithm = (name: string) => name.replace(/-cbc$/, '').replace('aes-', 'aes');
  const pairs = (encs: string, hashes: string): Proposal[] => list(encs).flatMap((enc) => list(hashes).map((hash) => ({ enc: algorithm(enc), hash })));
  for (const { get } of items('ip ipsec peer')) {
    const profile = all('ip ipsec profile').find((entry) => entry.get('name') === get('profile'));
    const policies = items('ip ipsec policy').filter((entry) => entry.get('peer') === get('name') && entry.get('action') === 'encrypt' && entry.get('tunnel') === 'yes');
    const proposal = all('ip ipsec proposal').find((entry) => entry.get('name') === (policies[0]?.get('proposal') ?? 'default'));
    const secret = items('ip ipsec identity').find((entry) => entry.get('peer') === get('name'))?.get('secret') ?? '';
    if (!profile || !proposal) continue;
    const pfs = proposal.get('pfs-group');
    out.tunnels.push({
      name: get('name'),
      peer: cidr(get('address')).network,
      ike: { version: get('exchange-mode') === 'ike2' ? 2 : 1, proposals: pairs(profile.get('enc-algorithm'), profile.get('hash-algorithm')), groups: list(profile.get('dh-group')).map((group) => GROUPS[group]), key: secret },
      esp: { proposals: pairs(proposal.get('enc-algorithms'), proposal.get('auth-algorithms')), pfs: pfs === 'none' ? null : [GROUPS[pfs]] },
      selectors: policies.map((entry) => ({ local: cidr(entry.get('src-address')), remote: cidr(entry.get('dst-address')) })),
      enabled: true,
    });
  }
  return out;
}

export const addressesOf = (conf: RosConf): (Address & { iface: string })[] => conf.lists['ip address'].map((item) => { const [first, length] = item.props.address.split('/'); return { ip: parseIp(first) as Ip, prefix: Number(length), iface: item.props.interface }; });
