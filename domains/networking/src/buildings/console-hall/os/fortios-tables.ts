import { formatIp, maskOf, parseIp, type Cidr, type Ip } from '../../../sim/addr';
import { prefixOfMask, type Model } from '../cli/console';
import { blankBox, blankIface, OPEN, type Box, type ChainRule, type Distances, type NatRule, type Proposal } from '../net/model';
import { netOf } from '../net/routing';

/**
 * FortiOS keeps tables. `config firewall policy` opens one, `edit 1` opens an
 * entry, `set` fills in its fields, and nothing is taken over before `next` or
 * `end` has checked the entry as a whole.
 */

export interface Entry {
  name: string;
  set: Record<string, string[]>;
  subs: Record<string, Entry[]>;
}

export interface FortiConf {
  tables: Record<string, Entry[]>;
}

export interface Field {
  help: string;
  read(words: readonly string[], conf: FortiConf): string[] | null;
  must?: boolean;
  base?: readonly string[];
  /** Printed in quotes. */
  quoted?: boolean;
  /** More than one value fits, so `append` works too. */
  many?: boolean;
  choices?(conf: FortiConf): readonly string[];
}

export interface FortiTable {
  help: string;
  kind: 'list' | 'single';
  /** Entries go by a number, and `edit 0` takes the next free one. */
  numbered?: boolean;
  fields: Record<string, Field>;
  subs?: Record<string, FortiTable>;
}

// --- Values --------------------------------------------------------------------------------------------------

const single = (help: string, read: (word: string, conf: FortiConf) => string | null, more: Partial<Field> = {}): Field => ({
  help,
  read: (words, conf) => {
    const value = words.length === 1 ? read(words[0], conf) : null;
    return value === null ? null : [value];
  },
  ...more,
});
const text = (help: string, more?: Partial<Field>) => single(help, (value) => value, { quoted: true, ...more });
const one = (help: string, options: readonly string[], more?: Partial<Field>) => single(help, (value) => (options.includes(value) ? value : null), { choices: () => options, ...more });
const some = (help: string, options: (conf: FortiConf) => readonly string[], more?: Partial<Field>): Field => ({ help, many: true, choices: options, read: (words, conf) => (words.length > 0 && words.every((entry) => options(conf).includes(entry)) ? [...new Set(words)] : null), ...more });
const onOff = (help: string, base: 'enable' | 'disable') => one(help, ['enable', 'disable'], { base: [base] });
const num = (help: string, from: number, to: number, more?: Partial<Field>) => single(help, (value) => (/^\d+$/.test(value) && Number(value) >= from && Number(value) <= to ? value : null), more);
const ip = (help: string, more?: Partial<Field>) => single(help, (value) => (parseIp(value) === null ? null : value), more);

/** `10.0.0.1 255.255.255.0` and `10.0.0.1/24` mean the same. */
const ipMask = (help: string, network: boolean, more?: Partial<Field>): Field => ({
  help,
  read: (words) => {
    const [first, second] = words.length === 1 && words[0].includes('/') ? words[0].split('/') : words;
    const address = parseIp(first ?? '');
    const prefix = second === undefined ? null : /^\d{1,2}$/.test(second) ? (Number(second) <= 32 ? Number(second) : null) : prefixOfMask(parseIp(second) ?? 1);
    if (address === null || prefix === null || words.length > 2) return null;
    return [formatIp(network ? (address & maskOf(prefix)) >>> 0 : address), formatIp(maskOf(prefix))];
  },
  ...more,
});

const names = (table: string) => (conf: FortiConf) => conf.tables[table].map((entry) => entry.name);
const ifaceNames = names('system interface');
const iface = (help: string, more?: Partial<Field>) => single(help, (value, conf) => (ifaceNames(conf).includes(value) ? value : null), { quoted: true, choices: ifaceNames, ...more });
const zones = (conf: FortiConf) => ['any', ...ifaceNames(conf)];
const addresses = (conf: FortiConf) => [...names('firewall address')(conf), ...names('firewall addrgrp')(conf)];

export const SERVICES: Record<string, NonNullable<ChainRule['services']> | null> = {
  ALL: null,
  ALL_ICMP: [{ proto: 'icmp' }],
  ALL_TCP: [{ proto: 'tcp' }],
  ALL_UDP: [{ proto: 'udp' }],
  DNS: [{ proto: 'tcp', ports: [53, 53] }, { proto: 'udp', ports: [53, 53] }],
  HTTP: [{ proto: 'tcp', ports: [80, 80] }],
  HTTPS: [{ proto: 'tcp', ports: [443, 443] }],
  PING: [{ proto: 'icmp' }],
  RDP: [{ proto: 'tcp', ports: [3389, 3389] }],
  SMB: [{ proto: 'tcp', ports: [445, 445] }],
  SSH: [{ proto: 'tcp', ports: [22, 22] }],
  TELNET: [{ proto: 'tcp', ports: [23, 23] }],
};

const ACCESS = ['ping', 'https', 'ssh', 'http', 'telnet', 'fgfm', 'snmp'];
const GROUPS = ['1', '2', '5', '14', '15', '16', '19', '20', '21', '31'];
const PROPOSALS = ['des', '3des', 'aes128', 'aes192', 'aes256'].flatMap((enc) => ['md5', 'sha1', 'sha256', 'sha384', 'sha512'].map((hash) => `${enc}-${hash}`));
const ANYWHERE = ['0.0.0.0', '0.0.0.0'];
const comment = text('Comment');

export const TABLES: Record<string, FortiTable> = {
  'firewall address': { help: 'Configure IPv4 addresses.', kind: 'list', fields: { type: one('Type of address.', ['ipmask'], { base: ['ipmask'] }), subnet: ipMask('IP address and subnet mask of address.', true, { base: ANYWHERE }), 'associated-interface': iface('Network interface associated with address.'), comment } },
  'firewall addrgrp': { help: 'Configure IPv4 address groups.', kind: 'list', fields: { member: some('Address objects contained within the group.', names('firewall address'), { must: true, quoted: true }), comment } },
  'firewall policy': {
    help: 'Configure IPv4/IPv6 policies.',
    kind: 'list',
    numbered: true,
    fields: {
      status: onOff('Enable or disable this policy.', 'enable'),
      name: text('Policy name.'),
      srcintf: some('Incoming (ingress) interface.', zones, { must: true, quoted: true }),
      dstintf: some('Outgoing (egress) interface.', zones, { must: true, quoted: true }),
      action: one('Policy action.', ['accept', 'deny'], { base: ['deny'] }),
      srcaddr: some('Source IPv4 address name and address group names.', addresses, { must: true, quoted: true }),
      dstaddr: some('Destination IPv4 address name and address group names.', addresses, { must: true, quoted: true }),
      schedule: one('Schedule name.', ['always'], { must: true, quoted: true }),
      service: some('Service and service group names.', () => Object.keys(SERVICES), { must: true, quoted: true }),
      logtraffic: one('Enable or disable logging.', ['all', 'utm', 'disable'], { base: ['utm'] }),
      nat: onOff('Enable/disable source NAT.', 'disable'),
      comments: text('Comment.'),
    },
  },
  'router static': { help: 'Configure IPv4 static routing tables.', kind: 'list', numbered: true, fields: { status: onOff('Enable/disable this static route.', 'enable'), dst: ipMask('Destination IP and mask for this route.', true, { base: ANYWHERE }), gateway: ip('Gateway IP for this route.'), distance: num('Administrative distance (1 - 255).', 1, 255, { base: ['10'] }), priority: num('Administrative priority.', 1, 65535, { base: ['1'] }), device: iface('Gateway out interface or tunnel.'), blackhole: onOff('Enable/disable black hole.', 'disable'), comment } },
  'system dhcp server': {
    help: 'Configure DHCP servers.',
    kind: 'list',
    numbered: true,
    fields: { status: onOff('Enable/disable this DHCP configuration.', 'enable'), 'lease-time': num('Lease time in seconds, 0 means unlimited.', 0, 864000, { base: ['604800'] }), 'dns-service': one('Options for assigning DNS servers to DHCP clients.', ['default', 'local', 'specify'], { base: ['specify'] }), 'dns-server1': ip('DNS server 1.'), 'default-gateway': ip('Default gateway IP address assigned by the DHCP server.'), netmask: single('Netmask assigned by the DHCP server.', (value) => (prefixOfMask(parseIp(value) ?? 1) === null ? null : value), { must: true }), interface: iface('DHCP server can assign IP configurations to clients connected to this interface.', { must: true }) },
    subs: { 'ip-range': { help: 'DHCP IP range configuration.', kind: 'list', numbered: true, fields: { 'start-ip': ip('Start of IP range.', { must: true }), 'end-ip': ip('End of IP range.', { must: true }) } } },
  },
  'system global': { help: 'Configure global attributes.', kind: 'single', fields: { hostname: text('FortiGate unit hostname.'), admintimeout: num('Number of minutes before an idle administrator session times out.', 1, 480, { base: ['5'] }), alias: text('Alias for your FortiGate unit.') } },
  'system interface': {
    help: 'Configure interfaces.',
    kind: 'list',
    fields: {
      vdom: one('Interface is in this virtual domain (VDOM).', ['root'], { quoted: true, base: ['root'] }),
      mode: one('Addressing mode.', ['static'], { base: ['static'] }),
      ip: ipMask('Interface IPv4 address and subnet mask.', false, { base: ANYWHERE }),
      allowaccess: some('Permitted types of management access to this interface.', () => ACCESS),
      status: one('Bring the interface up or shut the interface down.', ['up', 'down'], { base: ['up'] }),
      type: one('Interface type.', ['physical', 'vlan', 'tunnel'], { base: ['physical'] }),
      'remote-ip': ipMask('Remote IP address of tunnel.', false),
      alias: text('Alias will be displayed with the interface name to make it easier to distinguish.'),
      description: text('Description.'),
      role: one('Interface role.', ['lan', 'wan', 'dmz', 'undefined'], { base: ['undefined'] }),
      'mtu-override': onOff('Enable to set a custom MTU for this interface.', 'disable'),
      mtu: num('MTU value for this interface.', 68, 9216, { base: ['1500'] }),
      interface: iface('Interface name.'),
      vlanid: num('VLAN ID (1 - 4094).', 1, 4094),
    },
  },
  'vpn ipsec phase1-interface': {
    help: 'Configure VPN remote gateway.',
    kind: 'list',
    fields: { interface: iface('Local physical, aggregate, or VLAN outgoing interface.', { must: true }), 'ike-version': one('IKE protocol version.', ['1', '2'], { base: ['1'] }), keylife: num('Time to wait in seconds before phase 1 encryption key expires.', 120, 172800, { base: ['86400'] }), mode: one('The ID protection mode used to establish a secure channel.', ['main', 'aggressive'], { base: ['main'] }), peertype: one('Accept this peer type.', ['any', 'one'], { base: ['any'] }), 'net-device': onOff('Enable/disable kernel device creation.', 'disable'), proposal: some('Phase1 proposal.', () => PROPOSALS, { base: ['aes128-sha256', 'aes256-sha256', 'aes128-sha1', 'aes256-sha1'] }), dhgrp: some('DH group.', () => GROUPS, { base: ['14', '5'] }), 'remote-gw': ip('IPv4 address of the remote gateway.', { must: true }), psksecret: text('Pre-shared secret for PSK authentication.', { must: true }), comments: text('Comment.') },
  },
  'vpn ipsec phase2-interface': {
    help: 'Configure VPN autokey tunnel.',
    kind: 'list',
    fields: { phase1name: single('Phase 1 determines the options required for phase 2.', (value, conf) => (names('vpn ipsec phase1-interface')(conf).includes(value) ? value : null), { must: true, quoted: true, choices: names('vpn ipsec phase1-interface') }), proposal: some('Phase2 proposal.', () => PROPOSALS, { base: ['aes128-sha1', 'aes256-sha1', 'aes128-sha256', 'aes256-sha256'] }), pfs: onOff('Enable/disable PFS feature.', 'enable'), dhgrp: some('Phase2 DH group.', () => GROUPS, { base: ['14', '5'] }), 'auto-negotiate': onOff('Enable/disable IPsec SA auto-negotiation.', 'disable'), keylifeseconds: num('Phase2 key life in time in seconds.', 120, 172800, { base: ['43200'] }), 'src-subnet': ipMask('Local proxy ID subnet.', true, { base: ANYWHERE }), 'dst-subnet': ipMask('Remote proxy ID IPv4 subnet.', true, { base: ANYWHERE }), comments: text('Comment.') },
  },
};

// --- A device from the factory ------------------------------------------------------------------------------------

export const blankEntry = (name: string): Entry => ({ name, set: {}, subs: {} });

export function factory(model: Model): FortiConf {
  const tables: Record<string, Entry[]> = Object.fromEntries(Object.keys(TABLES).map((name) => [name, []]));
  tables['system global'] = [{ ...blankEntry(''), set: { hostname: [model.name] } }];
  tables['system interface'] = model.ports.map(({ name }) => blankEntry(name));
  tables['firewall address'] = [blankEntry('all')];
  return { tables };
}

export const valueOf = (table: FortiTable, entry: Entry, key: string): readonly string[] => entry.set[key] ?? table.fields[key]?.base ?? [];
export const hostname = (conf: FortiConf): string => conf.tables['system global'][0].set.hostname?.[0] ?? 'FortiGate';

// --- Printing ---------------------------------------------------------------------------------------------------------

export function setLine(table: FortiTable, key: string, value: readonly string[]): string {
  if (key === 'psksecret') return 'set psksecret ENC 8nQb0YxGk1w3u6Jm9TqLr2VfSd';
  return `set ${key} ${value.map((entry) => (table.fields[key]?.quoted ? `"${entry}"` : entry)).join(' ')}`;
}

export function entryLines(table: FortiTable, entry: Entry, indent: string, full: boolean): string[] {
  const own = Object.keys(table.fields).flatMap((key) => {
    const value = entry.set[key] ?? (full ? table.fields[key].base : undefined);
    return value ? [`${indent}${setLine(table, key, value)}`] : [];
  });
  const nested = Object.entries(table.subs ?? {}).flatMap(([key, sub]) => (entry.subs[key]?.length ? [`${indent}config ${key}`, ...listLines(sub, entry.subs[key], `${indent}    `, full), `${indent}end`] : []));
  return [...own, ...nested];
}

export const listLines = (table: FortiTable, list: readonly Entry[], indent: string, full: boolean): string[] => list.flatMap((entry) => [`${indent}edit ${table.numbered ? entry.name : `"${entry.name}"`}`, ...entryLines(table, entry, `${indent}    `, full), `${indent}next`]);

export function tableLines(name: string, list: readonly Entry[], full = false): string[] {
  const table = TABLES[name];
  return [`config ${name}`, ...(table.kind === 'single' ? entryLines(table, list[0], '    ', full) : listLines(table, list, '    ', full)), 'end'];
}

// --- Meaning --------------------------------------------------------------------------------------------------------------

const DISTANCES: Distances = { static: 10, ospf: 110, ospfExt: 110, ebgp: 20, ibgp: 200 };
const cidr = ([address, mask]: readonly string[]): Cidr => netOf({ ip: parseIp(address) as Ip, prefix: prefixOfMask(parseIp(mask) as Ip) as number });

/** What an address object stands for. `null` is everywhere. */
export function rangeOf(conf: FortiConf, list: readonly string[]): readonly Cidr[] | undefined {
  const out: Cidr[] = [];
  for (const name of list) {
    const group = conf.tables['firewall addrgrp'].find((entry) => entry.name === name);
    for (const member of group ? (group.set.member ?? []) : [name]) {
      const entry = conf.tables['firewall address'].find((own) => own.name === member);
      const net = cidr(valueOf(TABLES['firewall address'], entry ?? blankEntry(member), 'subnet'));
      if (net.prefix === 0) return undefined;
      out.push(net);
    }
  }
  return out;
}

const proposals = (list: readonly string[]): Proposal[] => list.map((entry) => { const [enc, hash] = entry.split('-'); return { enc, hash }; });

export function policyRule(conf: FortiConf, entry: Entry): Omit<ChainRule, 'action'> {
  const get = (key: string) => valueOf(TABLES['firewall policy'], entry, key);
  const sides = (key: string) => (get(key).includes('any') ? undefined : get(key));
  const services = get('service').some((name) => SERVICES[name] === null) ? undefined : get('service').flatMap((name) => SERVICES[name] ?? []);
  return { in: sides('srcintf'), out: sides('dstintf'), src: rangeOf(conf, get('srcaddr')), dst: rangeOf(conf, get('dstaddr')), services, name: entry.name };
}

export function mean(conf: FortiConf, id: string, mac: string): Box {
  const out = blankBox(id, hostname(conf), mac, DISTANCES);
  const rows = (table: string) => conf.tables[table].map((entry) => ({ entry, get: (key: string) => valueOf(TABLES[table], entry, key) }));
  for (const { entry, get } of rows('system interface')) {
    const kind = ({ vlan: 'sub', tunnel: 'tunnel' } as const)[get('type')[0]] ?? 'port';
    const own = { ...blankIface(entry.name, kind), enabled: get('status')[0] === 'up', note: entry.set.alias?.[0] ?? entry.set.description?.[0], answers: get('allowaccess') };
    if (get('ip')[0] !== '0.0.0.0') own.ips = [{ ip: parseIp(get('ip')[0]) as Ip, prefix: prefixOfMask(parseIp(get('ip')[1]) as Ip) as number }];
    if (get('mtu-override')[0] === 'enable') own.mtu = Number(get('mtu')[0]);
    if (kind === 'sub') Object.assign(own, { parent: get('interface')[0], tag: Number(get('vlanid')[0]) });
    out.ifaces[entry.name] = own;
  }
  out.routes = rows('router static').filter(({ get }) => get('status')[0] === 'enable').flatMap(({ get }): Box['routes'] => {
    const base = { dst: cidr(get('dst')), distance: Number(get('distance')[0]) };
    if (get('blackhole')[0] === 'enable') return [{ ...base, discard: true }];
    const [device] = get('device');
    return device === undefined ? [] : [{ ...base, out: device, via: get('gateway')[0] === undefined ? undefined : (parseIp(get('gateway')[0]) as Ip) }];
  });
  const policies = conf.tables['firewall policy'].filter((entry) => valueOf(TABLES['firewall policy'], entry, 'status')[0] === 'enable');
  const accepts = (entry: Entry) => valueOf(TABLES['firewall policy'], entry, 'action')[0] === 'accept';
  out.forward = { rules: policies.map((entry) => ({ ...policyRule(conf, entry), action: accepts(entry) ? 'accept' : 'drop' })), otherwise: 'drop' };
  // Whether an address is translated is a property of the policy that let the packet through.
  out.nat = policies.filter(accepts).map((entry): NatRule => ({ ...policyRule(conf, entry), action: valueOf(TABLES['firewall policy'], entry, 'nat')[0] === 'enable' ? 'masquerade' : 'accept' }));
  out.input = OPEN;
  out.stateful = true;

  for (const { entry, get } of rows('system dhcp server')) {
    const at = out.ifaces[get('interface')[0]];
    const own = at?.ips[0];
    if (!own || get('status')[0] !== 'enable') continue;
    for (const range of entry.subs['ip-range'] ?? []) out.pools.push({ name: entry.name, iface: at.id, net: netOf(own), first: parseIp(range.set['start-ip'][0]) as Ip, last: parseIp(range.set['end-ip'][0]) as Ip, excluded: [], gateway: parseIp(get('default-gateway')[0] ?? ''), dns: get('dns-server1').map((server) => parseIp(server) as Ip) });
  }

  for (const { entry, get } of rows('vpn ipsec phase1-interface')) {
    const second = rows('vpn ipsec phase2-interface').filter((other) => other.get('phase1name')[0] === entry.name);
    const [first] = second;
    out.tunnels.push({
      name: entry.name,
      peer: parseIp(get('remote-gw')[0]) as Ip,
      local: get('interface')[0],
      ike: { version: Number(get('ike-version')[0]) as 1 | 2, proposals: proposals(get('proposal')), groups: get('dhgrp').map(Number), key: get('psksecret')[0] ?? '' },
      esp: { proposals: proposals(first?.get('proposal') ?? []), pfs: first && first.get('pfs')[0] === 'disable' ? null : (first?.get('dhgrp') ?? []).map(Number) },
      selectors: second.map((other) => ({ local: cidr(other.get('src-subnet')), remote: cidr(other.get('dst-subnet')) })),
      iface: entry.name,
      enabled: out.ifaces[entry.name]?.enabled ?? false,
    });
  }
  return out;
}
