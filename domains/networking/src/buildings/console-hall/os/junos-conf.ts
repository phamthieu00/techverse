import { contains, maskOf, parseCidr, parseIp, type Cidr, type Ip } from '../../../sim/addr';
import type { Model } from '../cli/console';
import { ALL_VLANS, ANY, blankBox, blankIface, hasVlan, readVlans, vlansOf, type AclRule, type Address, type BgpNeighbor, type Box, type Distances, type Iface, type Policy, type RouteKind, type SharedGateway, type Term, type Wild } from '../net/model';
import { netOf } from '../net/routing';

/**
 * A Junos configuration is a tree. The schema below says which statements
 * exist, and everything else follows from it: `set` and `delete`, the braces
 * of `show`, the list of `display set`, the comparison with the active
 * configuration, and what a question mark offers.
 */

export type Tree = { [key: string]: Node };
export type Node = Tree | string | string[] | true;

export type Schema =
  /** Statements in braces. */
  | { kind: 'box'; help: string; kids: Record<string, Schema> }
  /** Braces around names the learner chooses: `interfaces { ge-0/0/0 { … } }`. */
  | { kind: 'open'; help: string; label: string; test: (name: string) => boolean; each: Schema }
  /** The same with a word in front: `unit 0 { … }`. */
  | { kind: 'named'; help: string; label: string; test: (name: string) => boolean; each: Schema }
  | { kind: 'value'; help: string; label: string; test: (text: string) => boolean; choices?: readonly string[] }
  | { kind: 'values'; help: string; label: string; test: (text: string) => boolean; choices?: readonly string[] }
  | { kind: 'flag'; help: string };

const any = (text: string) => text !== '';
const isIp = (text: string) => parseIp(text) !== null;
const isNet = (text: string) => text.includes('/') && parseCidr(text) !== null;
const isIn = (from: number, to: number) => (text: string) => /^\d+$/.test(text) && Number(text) >= from && Number(text) <= to;

const box = (help: string, kids: Record<string, Schema> = {}): Schema => ({ kind: 'box', help, kids });
const open = (help: string, label: string, test: (name: string) => boolean, each: Schema): Schema => ({ kind: 'open', help, label, test, each });
const named = (help: string, label: string, test: (name: string) => boolean, each: Schema = box('')): Schema => ({ kind: 'named', help, label, test, each });
const value = (help: string, label: string, test: (text: string) => boolean = any): Schema => ({ kind: 'value', help, label, test });
const values = (help: string, label: string, test: (text: string) => boolean = any): Schema => ({ kind: 'values', help, label, test });
const pick = (help: string, ...choices: string[]): Schema => ({ kind: 'value', help, label: choices.join('|'), test: (text) => choices.includes(text), choices });
const flag = (help: string): Schema => ({ kind: 'flag', help });
const num = (help: string, from: number, to: number): Schema => value(help, `<${from}..${to}>`, isIn(from, to));
const text = (help = 'Text description'): Schema => value(help, '<text>');

const IFACE = /^((ge|xe|et)-\d+\/\d+\/\d+|ae\d+|irb|lo0|me0|fxp0)$/;
const UNIT = /^((ge|xe|et)-\d+\/\d+\/\d+|ae\d+|irb|lo0)\.\d+$/;
const isIface = (name: string) => IFACE.test(name);
const isUnit = (name: string) => UNIT.test(name);
const isArea = (name: string) => isIp(name) || isIn(0, 4294967295)(name);

const vrrpGroup = named('VRRP group', '<group_id>', isIn(0, 255), box('', {
  'virtual-address': value('Virtual address of the group', '<address>', isIp),
  priority: num('Virtual router election priority', 0, 255),
  preempt: flag('Allow preemption'),
  'no-preempt': flag("Don't allow preemption"),
  'accept-data': flag('Accept packets destined for the virtual IP address'),
  track: box('Interfaces to track', { interface: named('Interface to track', '<interface>', isUnit, box('', { 'priority-cost': num('Value to subtract from the priority when the interface is down', 1, 254) })) }),
}));

const then: Schema = box('Actions to take if the conditions match', {
  accept: flag('Accept a route'),
  reject: flag('Reject a route'),
  'local-preference': num('Local preference associated with a route', 0, 4294967295),
  metric: num('Metric value', 0, 4294967295),
  'next-hop': pick('Set the address of the next-hop router', 'self'),
  'as-path-prepend': value('Prepend AS numbers to an AS path', '<as-path>', (path) => /^\d+( \d+)*$/.test(path)),
});
const from: Schema = box('Conditions to match the source of a route', {
  protocol: { kind: 'values', help: 'Protocol from which route was learned', label: '<protocol>', test: (name) => PROTOCOLS.includes(name), choices: ['bgp', 'direct', 'ospf', 'static', 'aggregate'] },
  'prefix-list': values('List of prefix-lists of routes to match', '<list-name>'),
  'route-filter': named('List of routes to match', '<address>', isNet, box('', { exact: flag('Exactly match the prefix length'), orlonger: flag('Mask is greater than or equal to the prefix length'), longer: flag('Mask is greater than the prefix length'), upto: value('Mask falls between two prefix lengths', '/<length>', (length) => /^\/\d{1,2}$/.test(length)) })),
  'as-path': values('Name of AS path regular expression', '<as-path>'),
});
const PROTOCOLS = ['bgp', 'direct', 'ospf', 'static', 'aggregate'];

const filterTerm: Schema = box('', {
  from: box('Define match criteria', {
    'source-address': named('Match IP source address', '<address>', isNet),
    'destination-address': named('Match IP destination address', '<address>', isNet),
    protocol: { kind: 'values', help: 'Match IP protocol type', label: '<protocol>', test: (name) => ['icmp', 'tcp', 'udp'].includes(name), choices: ['icmp', 'tcp', 'udp'] },
    'destination-port': values('Match TCP/UDP destination port', '<port>', (port) => port in PORTS || /^\d+(-\d+)?$/.test(port)),
  }),
  then: box('Action to take if the conditions match', { accept: flag('Accept the packet'), discard: flag('Discard the packet'), reject: flag('Reject the packet'), count: value('Count the packet in the named counter', '<counter>') }),
});
const PORTS: Record<string, number> = { ssh: 22, http: 80, https: 443, telnet: 23, domain: 53 };

const bgpBits = {
  'peer-as': num('Autonomous system number', 1, 4294967295),
  'local-address': value('Address of local end of BGP session', '<address>', isIp),
  export: values('Export policy', '<policy>'),
  import: values('Import policy', '<policy>'),
  description: text(),
  multihop: box('Configure an EBGP multihop session', { ttl: num('TTL value for the session', 1, 255) }),
};

export const SCHEMA: Extract<Schema, { kind: 'box' }> = {
  kind: 'box',
  help: '',
  kids: {
    system: box('System parameters', {
      'host-name': value('Hostname for this router', '<host-name>'),
      services: box('System services', {
        ssh: box('Allow ssh access'),
        netconf: box('Allow NETCONF connections', { ssh: box('Allow NETCONF over SSH') }),
        'dhcp-local-server': box('Dynamic Host Configuration Protocol server configuration', { group: named('Define a DHCP group', '<group-name>', any, box('', { interface: named('One or more interfaces', '<interface>', isUnit) })) }),
      }),
      'name-server': named('DNS name servers', '<address>', isIp),
    }),
    chassis: box('Chassis configuration', { 'aggregated-devices': box('Aggregated devices configuration', { ethernet: box('Aggregated device options for Ethernet', { 'device-count': num('Number of aggregated Ethernet devices', 1, 128) }) }) }),
    interfaces: open('Interface configuration', '<interface_name>', isIface, box('', {
      description: text(),
      disable: flag('Disable this interface'),
      mtu: num('Maximum transmit packet size, Ethernet header included', 256, 9216),
      'vlan-tagging': flag('802.1q VLAN tagging support'),
      'native-vlan-id': num('Virtual LAN identifier for untagged frames', 0, 4094),
      'ether-options': box('Ethernet interface-specific options', { '802.3ad': value('IEEE 802.3ad', '<ae>', (name) => /^ae\d+$/.test(name)) }),
      'gigether-options': box('Gigabit Ethernet interface-specific options', { '802.3ad': value('IEEE 802.3ad', '<ae>', (name) => /^ae\d+$/.test(name)) }),
      'aggregated-ether-options': box('Aggregated Ethernet interface-specific options', { lacp: box('Link Aggregation Control Protocol configuration', { active: flag('Initiate transmission of LACP packets'), passive: flag('Respond to LACP packets') }) }),
      unit: named('Logical interface', '<interface_unit_number>', isIn(0, 16385), box('', {
        description: text(),
        disable: flag('Disable this logical interface'),
        'vlan-id': num('Virtual LAN identifier value for 802.1q VLAN tags', 1, 4094),
        family: box('Protocol family', {
          inet: box('IPv4 parameters', {
            mtu: num('Protocol family maximum transmission unit', 256, 9192),
            filter: box('Packet filtering', { input: value('Filter to be applied to received packets', '<filter>'), output: value('Filter to be applied to transmitted packets', '<filter>') }),
            address: named('Interface address/destination prefix', '<ipv4prefix>', isNet, box('', { 'vrrp-group': vrrpGroup })),
          }),
          'ethernet-switching': box('Ethernet switching parameters', { 'interface-mode': pick('Specify interface mode', 'access', 'trunk'), vlan: box('Virtual LAN', { members: values('Membership for this interface', '<members>') }) }),
        }),
      })),
    })),
    vlans: open('VLAN configuration', '<vlan-name>', any, box('', { description: text(), 'vlan-id': num('IEEE 802.1q VLAN identifier', 1, 4094), 'l3-interface': value('L3 interface name for this VLAN', '<interface>', (name) => /^irb\.\d+$/.test(name)) })),
    protocols: box('Routing protocol configuration', {
      ospf: box('OSPF configuration', {
        area: named('Configure an OSPF area', '<area_id>', isArea, box('', {
          interface: named('Include an interface in this area', '<interface_name>', (name) => isUnit(name) || name === 'all', box('', {
            metric: num('Interface metric', 1, 65535),
            'hello-interval': num('Hello interval (seconds)', 1, 255),
            'dead-interval': num('Dead interval (seconds)', 1, 65535),
            'interface-type': pick('Type of interface', 'p2p', 'nbma', 'p2mp'),
            passive: flag('Do not run OSPF, but advertise it'),
            disable: flag('Disable OSPF on this interface'),
          })),
        })),
        export: values('Export policy', '<policy>'),
      }),
      bgp: box('BGP options', { group: named('Define a peer group', '<group_name>', any, box('', { type: pick('Type of peer group', 'external', 'internal'), ...bgpBits, neighbor: named('Configure a neighbor', '<address>', isIp, box('', bgpBits)) })) }),
      rstp: box('Rapid Spanning Tree Protocol options', { 'bridge-priority': value('Priority of the bridge (in increments of 4k)', '<0,4k,8k,..60k>', (size) => /^(0|([48]|12|16|20|24|28|32|36|40|44|48|52|56|60)k|\d+)$/.test(size)), interface: named('Interface', '<interface_name>', (name) => isUnit(name) || isIface(name) || name === 'all', box('', { edge: flag('Port is an edge port') })) }),
      lldp: box('Link Layer Detection Protocol', { interface: named('Interface', '<interface_name>', any) }),
    }),
    'routing-options': box('Protocol-independent routing option configuration', {
      'router-id': value('Router identifier', '<address>', isIp),
      'autonomous-system': num('Autonomous system number', 1, 4294967295),
      static: box('Static routes', { route: named('Static route', '<destination>', isNet, box('', { 'next-hop': values('Next hop to destination', '<address>', (hop) => isIp(hop) || isUnit(hop)), discard: flag('Drop packets to destination; send no ICMP unreachables'), preference: num('Preference value', 0, 4294967295) })) }),
    }),
    'policy-options': box('Policy option configuration', {
      'prefix-list': named('Define a named set of address prefixes', '<name>', any, open('', '<address>', isNet, box(''))),
      'as-path': named('BGP autonomous system path regular expression', '<name> <path>', any, open('', '<path>', any, box(''))),
      'policy-statement': named('Define a policy to be applied to routing', '<policy-name>', any, box('', { term: named('Policy term', '<term_name>', any, box('', { from, then })), from, then })),
    }),
    firewall: box('Define a firewall configuration', { family: box('Protocol family', { inet: box('Protocol family IPv4 for firewall filter', { filter: named('Define an IPv4 firewall filter', '<filter-name>', any, box('', { term: named('Define a firewall term', '<rule-name>', any, filterTerm) })) }) }) }),
    access: box('Network access configuration', {
      'address-assignment': box('Address assignment configuration', {
        pool: named('Address pool', '<name>', any, box('', {
          family: box('Protocol family', {
            inet: box('IPv4 parameters', {
              network: value('Network address of pool', '<prefix>', isNet),
              range: named('Range for dynamic addresses', '<name>', any, box('', { low: value('Lower limit of address range', '<address>', isIp), high: value('Upper limit of address range', '<address>', isIp) })),
              'dhcp-attributes': box('DHCP options and match criteria', { router: named('Default router', '<address>', isIp), 'name-server': named('IPv4 domain name servers', '<address>', isIp) }),
            }),
          }),
        })),
      }),
    }),
  },
};

// --- Walking -------------------------------------------------------------------------------------------

export interface Step {
  /** The word as it is written in full. */
  word: string;
  /** What stands behind it; missing at the end of a value. */
  schema?: Schema;
}

export type Way = { ok: true; steps: Step[]; schema: Schema | undefined } | { ok: false; index: number; missing?: boolean };

/** Follows words through the schema. A keyword may be cut short; a name of the learner's may not. */
export function follow(words: readonly string[], start: Schema = SCHEMA): Way {
  const steps: Step[] = [];
  let schema: Schema | undefined = start;
  for (let at = 0; at < words.length; at += 1) {
    const word = words[at];
    if (!schema || schema.kind === 'flag') return { ok: false, index: at };
    if (schema.kind === 'box') {
      const kids: Record<string, Schema> = schema.kids;
      const found = kids[word] ? [word] : Object.keys(kids).filter((name) => name.startsWith(word));
      if (found.length !== 1) return { ok: false, index: at };
      schema = kids[found[0]];
      steps.push({ word: found[0], schema });
      continue;
    }
    if (schema.kind === 'value' || schema.kind === 'values') {
      if (word === '[') {
        const end = words.indexOf(']', at);
        const list = words.slice(at + 1, end < 0 ? undefined : end);
        const wrong = list.findIndex((entry) => !(schema as { test(text: string): boolean }).test(entry));
        if (schema.kind === 'value' || end < 0 || wrong >= 0 || list.length === 0) return { ok: false, index: at + 1 + Math.max(0, wrong) };
        steps.push(...list.map((entry) => ({ word: entry })));
        at = end;
      } else {
        if (!schema.test(word)) return { ok: false, index: at };
        steps.push({ word });
      }
      schema = undefined;
      continue;
    }
    if (!schema.test(word)) return { ok: false, index: at };
    schema = schema.each;
    steps.push({ word, schema });
  }
  return { ok: true, steps, schema };
}

const isTree = (node: Node | undefined): node is Tree => typeof node === 'object' && !Array.isArray(node);

/** Two words that exclude each other: whoever says one takes back the other. */
const RIVALS: readonly (readonly string[])[] = [['accept', 'reject', 'discard'], ['active', 'passive'], ['preempt', 'no-preempt'], ['discard', 'next-hop'], ['exact', 'orlonger', 'longer', 'upto']];

export function put(tree: Tree, steps: readonly Step[]): boolean {
  let at = tree;
  for (let index = 0; index < steps.length; index += 1) {
    const { word, schema } = steps[index];
    for (const group of RIVALS) if (group.includes(word) && schema && schema.kind !== 'box') for (const other of group) if (other !== word) delete at[other];
    if (schema?.kind === 'value') {
      if (index + 1 >= steps.length) return false;
      at[word] = steps[index + 1].word;
      return true;
    }
    if (schema?.kind === 'values') {
      if (index + 1 >= steps.length) return false;
      const known = at[word];
      at[word] = [...new Set([...(Array.isArray(known) ? known : []), ...steps.slice(index + 1).map((step) => step.word)])];
      return true;
    }
    if (schema?.kind === 'flag') {
      at[word] = true;
      return true;
    }
    if (schema?.kind === 'named' && index + 1 >= steps.length) return false;
    if (!isTree(at[word])) at[word] = {};
    at = at[word] as Tree;
  }
  return true;
}

export function drop(tree: Tree, steps: readonly Step[]): boolean {
  const last = steps.at(-1);
  if (!last) return false;
  const parents: Tree[] = [tree];
  for (const { word } of steps.slice(0, -1)) {
    const next = parents[parents.length - 1][word];
    if (typeof next === 'string' && next === last.word) {
      delete parents[parents.length - 1][word];
      return true;
    }
    if (Array.isArray(next)) {
      if (!next.includes(last.word)) return false;
      const left = next.filter((entry) => entry !== last.word);
      if (left.length > 0) parents[parents.length - 1][word] = left;
      else delete parents[parents.length - 1][word];
      return true;
    }
    if (!isTree(next)) return false;
    parents.push(next);
  }
  const holder = parents[parents.length - 1];
  if (holder[last.word] === undefined) return false;
  delete holder[last.word];
  // Braces that hold nothing any more disappear with their contents.
  for (let index = steps.length - 2; index >= 0; index -= 1) {
    const { word, schema } = steps[index];
    const node = parents[index][word];
    if (isTree(node) && Object.keys(node).length === 0 && (schema?.kind === 'named' || schema?.kind === 'open' || schema?.kind === 'box')) delete parents[index][word];
    else break;
  }
  return true;
}

export function at(tree: Tree, path: readonly string[]): Node | undefined {
  let node: Node | undefined = tree;
  for (const word of path) node = isTree(node) ? node[word] : undefined;
  return node;
}

// --- Printing ----------------------------------------------------------------------------------------------

const quote = (word: string): string => (/[\s"^$|]/.test(word) ? `"${word}"` : word);

/** The statements of one level, in braces. */
export function braces(tree: Tree, schema: Schema, indent = ''): string[] {
  const block = (head: string, node: Node, of: Schema): string[] => {
    if (!isTree(node) || Object.keys(node).length === 0) return [`${indent}${head};`];
    // The filters of a policy stand on one line: `route-filter 10.0.0.0/8 orlonger;`.
    if (head.startsWith('route-filter')) return [`${indent}${head} ${Object.entries(node).map(([key, own]) => (own === true ? key : `${key} ${String(own)}`)).join(' ')};`];
    if (head.startsWith('as-path ')) return [`${indent}${head} ${Object.keys(node).map((path) => `"${path}"`).join(' ')};`];
    return [`${indent}${head} {`, ...braces(node, of, `${indent}    `), `${indent}}`];
  };
  return Object.entries(tree).flatMap(([key, node]) => {
    if (schema.kind === 'open') return block(quote(key), node, schema.each);
    const own = schema.kind === 'box' ? schema.kids[key] : undefined;
    if (!own) return [];
    if (own.kind === 'flag') return [`${indent}${key};`];
    if (own.kind === 'value') return [`${indent}${key} ${quote(String(node))};`];
    if (own.kind === 'values') return [`${indent}${key} ${Array.isArray(node) && node.length > 1 ? `[ ${node.map(quote).join(' ')} ]` : quote(String(node))};`];
    if (own.kind === 'named') return Object.entries(node as Tree).flatMap(([name, inner]) => block(`${key} ${quote(name)}`, inner, own.each));
    return block(key, node, own);
  });
}

/** The same as commands. */
export function sets(node: Node, path: readonly string[]): string[] {
  const line = (...more: string[]) => ['set', ...path, ...more].map((word, index) => (index === 0 ? word : quote(word))).join(' ');
  if (node === true) return [line()];
  if (typeof node === 'string') return [line(node)];
  if (Array.isArray(node)) return node.map((entry) => line(entry));
  const keys = Object.entries(node);
  return keys.length === 0 ? [line()] : keys.flatMap(([key, inner]) => sets(inner, [...path, key]));
}

/** `show | compare`: what a commit would take away and add. */
export function compare(before: Tree, after: Tree, schema: Schema = SCHEMA, path: readonly string[] = []): string[] {
  const here: string[] = [];
  const below: string[] = [];
  const mark = (sign: string, key: string, node: Node) => here.push(...braces({ [key]: node }, schema).map((line) => `${sign}  ${line}`));
  for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) {
    const [old, now] = [before[key], after[key]];
    if (JSON.stringify(old) === JSON.stringify(now)) continue;
    const own = schema.kind === 'open' ? schema.each : schema.kind === 'box' ? schema.kids[key] : undefined;
    if (isTree(old) && isTree(now) && own && Object.keys(old).length > 0) {
      if (own.kind === 'named') {
        for (const name of new Set([...Object.keys(old), ...Object.keys(now)])) {
          const [was, is] = [old[name], now[name]];
          if (JSON.stringify(was) === JSON.stringify(is)) continue;
          if (isTree(was) && isTree(is) && Object.keys(was).length > 0) below.push(...compare(was, is, own.each, [...path, key, name]));
          else {
            if (was !== undefined) mark('-', key, { [name]: was });
            if (is !== undefined) mark('+', key, { [name]: is });
          }
        }
      } else below.push(...compare(old, now, own, [...path, key]));
      continue;
    }
    if (old !== undefined) mark('-', key, old);
    if (now !== undefined) mark('+', key, now);
  }
  return [...(here.length > 0 ? [`[edit${path.map((word) => ` ${word}`).join('')}]`, ...here] : []), ...below];
}

// --- Meaning ---------------------------------------------------------------------------------------------------

export const PREFERENCE: Distances = { static: 5, ospf: 10, ospfExt: 150, ebgp: 170, ibgp: 170 };
/** `mtu` counts the Ethernet header here. Cisco and Huawei do not count it. */
const HEADER = 14;

const kids = (tree: Tree, ...path: string[]): [string, Tree][] => {
  const node = at(tree, path);
  return isTree(node) ? Object.entries(node).map(([key, own]) => [key, isTree(own) ? own : {}]) : [];
};
const str = (tree: Tree, ...path: string[]): string | undefined => {
  const node = at(tree, path);
  return typeof node === 'string' ? node : undefined;
};
const list = (tree: Tree, ...path: string[]): string[] => {
  const node = at(tree, path);
  return Array.isArray(node) ? node : typeof node === 'string' ? [node] : [];
};
const has = (tree: Tree, ...path: string[]): boolean => at(tree, path) !== undefined;
const cidr = (text: string): Cidr => parseCidr(text) as Cidr;
const addressOf = (text: string): Address => {
  const [ip, prefix] = text.split('/');
  return { ip: parseIp(ip) as Ip, prefix: Number(prefix) };
};

/** Unit 0 of an untagged port is the port itself. */
export function ifaceId(tree: Tree, unit: string): string {
  const [port, number] = unit.split('.');
  if (port === 'irb') return unit;
  return number === '0' && !has(tree, 'interfaces', port, 'vlan-tagging') ? port : unit;
}
/** And the other way round, for the screen. */
export const unitName = (id: string): string => (id.includes('.') ? id : `${id}.0`);

const priorityOf = (size: string | undefined): number => (size === undefined ? 32768 : size.endsWith('k') ? Number(size.slice(0, -1)) * 1024 : Number(size));

export const vlanIds = (tree: Tree): Map<string, number> => new Map([['default', 1], ...kids(tree, 'vlans').flatMap(([name, own]): [string, number][] => (str(own, 'vlan-id') === undefined ? [] : [[name, Number(str(own, 'vlan-id'))]]))]);

function readTerm(tree: Tree, own: Tree): Term {
  const lists = list(own, 'from', 'prefix-list').flatMap((name) => kids(tree, 'policy-options', 'prefix-list', name).map(([net]) => ({ net: cidr(net) })));
  const routes = kids(own, 'from', 'route-filter').map(([net, how]) => {
    const outer = cidr(net);
    if (has(how, 'orlonger')) return { net: outer, ge: outer.prefix };
    if (has(how, 'longer')) return { net: outer, ge: outer.prefix + 1 };
    const upto = str(how, 'upto');
    return upto === undefined ? { net: outer } : { net: outer, ge: outer.prefix, le: Number(upto.slice(1)) };
  });
  const paths = list(own, 'from', 'as-path').flatMap((name) => kids(tree, 'policy-options', 'as-path', name).map(([pattern]) => ({ action: 'permit' as const, pattern: pathPattern(pattern) })));
  const sources = list(own, 'from', 'protocol').map((name) => (name === 'direct' ? 'connected' : name === 'aggregate' ? 'static' : name) as 'bgp' | 'connected' | 'static' | 'ospf');
  const number = (key: string) => (str(own, 'then', key) === undefined ? undefined : Number(str(own, 'then', key)));
  return {
    prefixes: lists.length + routes.length > 0 || has(own, 'from', 'prefix-list') ? [...lists, ...routes] : undefined,
    sources: sources.length > 0 ? sources : undefined,
    paths: paths.length > 0 ? paths : undefined,
    action: has(own, 'then', 'accept') ? 'accept' : has(own, 'then', 'reject') ? 'reject' : 'next',
    localPref: number('local-preference'),
    med: number('metric'),
    prepend: str(own, 'then', 'as-path-prepend')?.split(' ').map(Number),
    nextHopSelf: has(own, 'then', 'next-hop'),
  };
}

/** Junos counts whole numbers where others count characters: `()` is the empty path, `.*` any. */
function pathPattern(pattern: string): string {
  const bare = pattern.trim();
  if (bare === '()') return '^$';
  return `^${bare.replace(/\s*\.\*\s*/g, '.*').replace(/^\.\*(\d)/, '.*_$1').replace(/(\d)\.\*$/, '$1_.*')}$`;
}

export function termsOf(tree: Tree, policy: string): Term[] {
  const own = at(tree, ['policy-options', 'policy-statement', policy]);
  if (!isTree(own)) return [];
  const loose = has(own, 'from') || has(own, 'then') ? [readTerm(tree, own)] : [];
  return [...kids(own, 'term').map(([, term]) => readTerm(tree, term)), ...loose];
}

function filterRules(own: Tree): AclRule[] {
  return kids(own, 'term').flatMap(([, term]): AclRule[] => {
    const wilds = (key: string): Wild[] => {
      const nets = kids(term, 'from', key).map(([net]) => ({ net: cidr(net).network, wild: ~maskOf(cidr(net).prefix) >>> 0 }));
      return nets.length > 0 ? nets : [ANY];
    };
    const protos = list(term, 'from', 'protocol') as AclRule['proto'][];
    const ports = list(term, 'from', 'destination-port').map((port): [number, number] => {
      const [first, last] = port in PORTS ? [PORTS[port], PORTS[port]] : port.split('-').map(Number);
      return [first, last ?? first];
    });
    const action = has(term, 'then', 'discard') || has(term, 'then', 'reject') ? 'deny' : 'permit';
    return wilds('source-address').flatMap((src) => wilds('destination-address').flatMap((dst) => (protos.length > 0 ? protos : (['ip'] as const)).flatMap((proto) => (ports.length > 0 ? ports : [undefined]).map((port): AclRule => ({ action, proto, src, dst, port })))));
  });
}

export function mean(tree: Tree, model: Model, id: string, mac: string): Box {
  const out = blankBox(id, str(tree, 'system', 'host-name') ?? 'Amnesiac', mac, PREFERENCE);
  const isSwitch = model.role === 'switch';
  const ids = vlanIds(tree);
  if (isSwitch) {
    out.vlans = vlansOf(ids.values());
    out.bridge = { priority: priorityOf(str(tree, 'protocols', 'rstp', 'bridge-priority')) };
  }
  for (const { name } of model.ports) out.ifaces[name] = blankIface(name, 'port');
  const count = Number(str(tree, 'chassis', 'aggregated-devices', 'ethernet', 'device-count') ?? 0);

  for (const [name, own] of kids(tree, 'interfaces')) {
    const kind: Iface['kind'] = name.startsWith('ae') ? 'bundle' : name === 'lo0' ? 'loopback' : 'port';
    const known = out.ifaces[name] !== undefined;
    if (!known && kind === 'port' && name !== 'irb') continue;
    const base = out.ifaces[name] ?? blankIface(name, kind);
    base.note = str(own, 'description');
    base.enabled = !has(own, 'disable') && (kind !== 'bundle' || Number(name.slice(2)) < count);
    const bundle = str(own, 'ether-options', '802.3ad') ?? str(own, 'gigether-options', '802.3ad');
    if (bundle !== undefined) {
      const lacp = at(tree, ['interfaces', bundle, 'aggregated-ether-options', 'lacp']);
      base.member = { of: bundle, mode: isTree(lacp) && has(lacp, 'active') ? 'active' : isTree(lacp) && has(lacp, 'passive') ? 'passive' : 'static' };
    }
    const tagging = has(own, 'vlan-tagging');
    const size = Number(str(own, 'mtu') ?? (tagging ? 1518 : 1514)) - (tagging ? HEADER + 4 : HEADER);
    base.mtu = size;
    if (name !== 'irb') out.ifaces[name] = base;

    for (const [unit, logical] of kids(own, 'unit')) {
      const full = `${name}.${unit}`;
      const iface = ifaceId(tree, full) === name ? base : blankIface(full, name === 'irb' ? 'svi' : 'sub');
      if (iface !== base) {
        out.ifaces[full] = iface;
        iface.note = str(logical, 'description');
        if (name === 'irb') {
          const vlan = kids(tree, 'vlans').find(([, entry]) => str(entry, 'l3-interface') === full);
          iface.vlan = Number(vlan ? (str(vlan[1], 'vlan-id') ?? 0) : 0);
          iface.mtu = 1500;
        } else {
          iface.parent = name;
          iface.tag = Number(str(logical, 'vlan-id') ?? 0);
          iface.mtu = size;
          if (!has(logical, 'vlan-id')) iface.enabled = false;
        }
      }
      if (has(logical, 'disable')) iface.enabled = false;
      const switching = at(logical, ['family', 'ethernet-switching']);
      if (isTree(switching)) {
        const members = list(switching, 'vlan', 'members');
        const carried = members.includes('all') ? ALL_VLANS : vlansOf(members.flatMap((member) => (ids.has(member) ? [ids.get(member) as number] : (readVlans(member) ?? []).flatMap(([from, to]) => Array.from({ length: to - from + 1 }, (_, index) => from + index)))));
        const native = str(own, 'native-vlan-id');
        const first = carried[0]?.[0] ?? 1;
        // Without a native VLAN a trunk throws away every frame that has no tag.
        iface.switching = str(switching, 'interface-mode') === 'trunk' ? { untagged: native === undefined ? null : Number(native), carries: carried } : { untagged: first, carries: [[first, first]] };
        continue;
      }
      const inet = at(logical, ['family', 'inet']);
      if (!isTree(inet)) continue;
      iface.ips = kids(inet, 'address').map(([address]) => addressOf(address));
      if (str(inet, 'mtu') !== undefined) iface.mtu = Number(str(inet, 'mtu'));
      iface.aclIn = str(inet, 'filter', 'input');
      iface.aclOut = str(inet, 'filter', 'output');
      iface.shared = kids(inet, 'address').flatMap(([, address]) =>
        kids(address, 'vrrp-group').flatMap(([group, vrrp]): SharedGateway[] => {
          const ip = parseIp(str(vrrp, 'virtual-address') ?? '');
          return ip === null ? [] : [{ protocol: 'vrrp', group: Number(group), ip, priority: Number(str(vrrp, 'priority') ?? 100), pings: has(vrrp, 'accept-data'), track: kids(vrrp, 'track', 'interface').map(([tracked, cost]) => ({ iface: ifaceId(tree, tracked), drop: Number(str(cost, 'priority-cost') ?? 0) })) }];
        }),
      );
    }
  }

  out.routes = kids(tree, 'routing-options', 'static', 'route').flatMap(([net, own]): Box['routes'] => {
    const base = { dst: cidr(net), distance: Number(str(own, 'preference') ?? PREFERENCE.static) };
    if (has(own, 'discard')) return [{ ...base, discard: true }];
    return list(own, 'next-hop').map((hop) => (parseIp(hop) === null ? { ...base, out: ifaceId(tree, hop) } : { ...base, via: parseIp(hop) as Ip }));
  });
  const routerId = parseIp(str(tree, 'routing-options', 'router-id') ?? '');

  if (has(tree, 'protocols', 'ospf')) {
    out.ospf = { routerId, ifaces: {}, originate: 'never', redistribute: [] };
    for (const [area, own] of kids(tree, 'protocols', 'ospf', 'area')) {
      const number = parseIp(area) ?? Number(area);
      const named = kids(own, 'interface').flatMap(([name, bits]): [string, Tree][] => (name === 'all' ? Object.values(out.ifaces).filter((iface) => iface.ips.length > 0).map((iface) => [iface.id, bits]) : [[ifaceId(tree, name), bits]]));
      for (const [name, bits] of named) {
        if (has(bits, 'disable')) continue;
        const hello = Number(str(bits, 'hello-interval') ?? 10);
        out.ospf.ifaces[name] = { area: number, cost: Number(str(bits, 'metric') ?? 1), hello, dead: Number(str(bits, 'dead-interval') ?? hello * 4), type: str(bits, 'interface-type') === 'p2p' ? 'p2p' : 'broadcast', passive: has(bits, 'passive') || name === 'lo0', mtu: 'check' };
      }
    }
    const terms = list(tree, 'protocols', 'ospf', 'export').flatMap((name) => termsOf(tree, name)).filter((term) => term.action === 'accept');
    const all = (kind: 'static' | 'connected' | 'bgp') => terms.some((term) => (!term.sources || term.sources.includes(kind)) && (!term.prefixes || term.prefixes.some(({ net }) => net.prefix > 0)));
    out.ospf.redistribute = [...(all('static') ? (['static'] as const) : []), ...(all('connected') ? (['connected'] as const) : []), ...(all('bgp') ? (['ebgp'] as const) : [])] as RouteKind[];
    if (terms.some((term) => (!term.sources || term.sources.includes('static')) && (!term.prefixes || term.prefixes.some(({ net }) => net.prefix === 0)))) out.ospf.originate = 'present';
  }

  const asn = str(tree, 'routing-options', 'autonomous-system');
  if (asn !== undefined && has(tree, 'protocols', 'bgp')) {
    const policy = (names: string[], otherwise: Policy['otherwise']): Policy[] => [{ terms: names.flatMap((name) => termsOf(tree, name)), otherwise }];
    out.bgp = {
      asn: Number(asn),
      routerId,
      networks: [],
      redistribute: [],
      fromTable: true,
      neighbors: kids(tree, 'protocols', 'bgp', 'group').flatMap(([, group]) =>
        kids(group, 'neighbor').map(([ip, own]): BgpNeighbor => {
          const both = (key: string) => str(own, key) ?? str(group, key);
          const names = (key: string) => (list(own, key).length > 0 ? list(own, key) : list(group, key));
          const local = parseIp(both('local-address') ?? '');
          return {
            ip: parseIp(ip) as Ip,
            asn: str(group, 'type') === 'internal' ? Number(asn) : Number(both('peer-as') ?? 0),
            source: local === null ? undefined : Object.values(out.ifaces).find((iface) => iface.ips.some((address) => address.ip === local))?.id,
            nextHopSelf: false,
            multihop: has(own, 'multihop') || has(group, 'multihop'),
            enabled: true,
            in: policy(names('import'), 'accept'),
            out: policy(names('export'), 'usual'),
          };
        }),
      ),
    };
  }

  for (const [name, own] of kids(tree, 'firewall', 'family', 'inet', 'filter')) out.acls[name] = { rules: filterRules(own), otherwise: 'deny' };

  const serving = kids(tree, 'system', 'services', 'dhcp-local-server', 'group').flatMap(([, group]) => kids(group, 'interface').map(([name]) => ifaceId(tree, name)));
  for (const [name, own] of kids(tree, 'access', 'address-assignment', 'pool')) {
    const inet = at(own, ['family', 'inet']);
    const text = isTree(inet) ? str(inet, 'network') : undefined;
    if (!isTree(inet) || text === undefined) continue;
    const net = cidr(text);
    const [range] = kids(inet, 'range');
    const first = parseIp(range ? (str(range[1], 'low') ?? '') : '') ?? net.network + 1;
    const last = parseIp(range ? (str(range[1], 'high') ?? '') : '') ?? net.network + 2 ** (32 - net.prefix) - 2;
    const [router] = kids(inet, 'dhcp-attributes', 'router');
    for (const iface of serving) {
      if (!out.ifaces[iface]?.ips.some(({ ip }) => contains(net, ip))) continue;
      out.pools.push({ name, iface, net, first, last, excluded: [], gateway: router ? parseIp(router[0]) : null, dns: kids(inet, 'dhcp-attributes', 'name-server').map(([ip]) => parseIp(ip) as Ip) });
    }
  }
  return out;
}

// --- What a commit refuses -----------------------------------------------------------------------------------------

export function problems(tree: Tree, model: Model): string[] {
  const out: string[] = [];
  const say = (path: string, what: string, why: string) => out.push(`[edit ${path}]`, `  '${what}'`, `    ${why}`);
  const ids = vlanIds(tree);
  const ports = new Set(model.ports.map((port) => port.name));
  const nets: { name: string; net: Cidr }[] = [];
  for (const [name, own] of kids(tree, 'interfaces')) {
    const bundle = str(own, 'ether-options', '802.3ad') ?? str(own, 'gigether-options', '802.3ad');
    if (bundle !== undefined && has(own, 'unit')) say(`interfaces ${name}`, 'unit', 'may not be configured on a member of an aggregated interface');
    if (/^(ge|xe|et)-/.test(name) && !ports.has(name)) continue;
    for (const [unit, logical] of kids(own, 'unit')) {
      const where = `interfaces ${name} unit ${unit}`;
      if (has(logical, 'family', 'inet') && has(logical, 'family', 'ethernet-switching')) say(where, 'family', 'inet and ethernet-switching cannot be configured on the same logical interface');
      if (has(own, 'vlan-tagging') && !has(logical, 'vlan-id')) say(where, 'unit', 'VLAN-ID must be specified on tagged ethernet interfaces');
      for (const member of list(logical, 'family', 'ethernet-switching', 'vlan', 'members')) if (member !== 'all' && !ids.has(member) && (readVlans(member) ?? []).length === 0) say(`${where} family ethernet-switching vlan`, `members ${member}`, `VLAN ${member} is not defined`);
      for (const [address] of kids(logical, 'family', 'inet', 'address')) {
        const net = netOf(addressOf(address));
        const other = nets.find((entry) => entry.net.network === net.network && entry.net.prefix === net.prefix);
        if (other) say(`${where} family inet`, `address ${address}`, `identical local network is already on ${other.name}`);
        nets.push({ name: `${name}.${unit}`, net });
      }
    }
  }
  const seen = new Map<string, string>();
  for (const [name, own] of kids(tree, 'vlans')) {
    const id = str(own, 'vlan-id');
    const l3 = str(own, 'l3-interface');
    if (l3 !== undefined && !has(tree, 'interfaces', 'irb', 'unit', l3.slice(4))) say(`vlans ${name}`, `l3-interface ${l3}`, `interface ${l3} is not defined`);
    if (id === undefined) continue;
    if (seen.has(id)) say(`vlans ${name}`, `vlan-id ${id}`, `is already used by VLAN ${seen.get(id)}`);
    seen.set(id, name);
  }
  const policies = new Set(kids(tree, 'policy-options', 'policy-statement').map(([name]) => name));
  const groups = kids(tree, 'protocols', 'bgp', 'group');
  const used = [...list(tree, 'protocols', 'ospf', 'export'), ...groups.flatMap(([, own]) => [own, ...kids(own, 'neighbor').map(([, neighbor]) => neighbor)].flatMap((entry) => [...list(entry, 'export'), ...list(entry, 'import')]))];
  for (const name of new Set(used)) if (!policies.has(name)) out.push(`error: Policy error: Policy ${name} referenced but not defined`);
  if (groups.length > 0 && !has(tree, 'routing-options', 'autonomous-system')) out.push('error: BGP: local AS number is not configured under routing-options');
  for (const [name, own] of kids(tree, 'policy-options', 'policy-statement')) for (const [term, inner] of kids(own, 'term')) for (const wanted of list(inner, 'from', 'prefix-list')) if (!has(tree, 'policy-options', 'prefix-list', wanted)) say(`policy-options policy-statement ${name} term ${term} from`, `prefix-list ${wanted}`, 'prefix-list is not defined');
  return out;
}

export { hasVlan, str, kids, list, has };
