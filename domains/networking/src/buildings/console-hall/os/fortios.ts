import { formatIp, parseIp, type Ip } from '../../../sim/addr';
import { address, colons, delay, echoOf, filter, lead, listHelp, number, pad, pipe, stops, word, type Console, type Machine, type Model, type World } from '../cli/console';
import { commands, finish, parse, split, suggest, type Command, type Kind, type Suggestion, type Table } from '../cli/grammar';
import { portKey } from '../net/fabric';
import { type Box } from '../net/model';
import { netOf, type Route } from '../net/routing';
import type { TunnelTrouble } from '../net/solve';
import { chainAllows, type Packet } from '../net/trace';
import { blankEntry, entryLines, factory, hostname, listLines, mean, policyRule, setLine, tableLines, TABLES, valueOf, type Entry, type FortiConf, type FortiTable } from './fortios-tables';

/** Fortinet FortiOS: tables, entries and fields. A firewall lets nothing through that no policy names. */

const fail = (code: number, ...lines: string[]): string[] => [...lines, `Command fail. Return code ${code}`];

interface Frame {
  /** The words behind `config`. */
  key: string;
  table: FortiTable;
  list: Entry[];
  /** The entry being edited: a copy, until `next` or `end`. */
  draft: Entry | null;
  /** Undoes `end` for this frame's parent. */
  label: string;
}

export class FortiMachine implements Machine {
  conf: FortiConf;
  /** Everything that `end` accepts is on the disk. */
  readonly saved = true;
  readonly tells = [];

  constructor(
    readonly id: string,
    readonly model: Model,
    readonly mac: string,
    readonly world: World,
  ) {
    this.conf = factory(model);
  }

  get name(): string {
    return hostname(this.conf);
  }
  box = (): Box => mean(this.conf, this.id, this.mac);
  savedBox = (): Box => this.box();
  text = (): string[] => Object.keys(TABLES).flatMap((name) => (this.conf.tables[name].length > 0 ? tableLines(name, this.conf.tables[name]) : []));
  restart(): void {}
  open(): FortiConsole {
    return new FortiConsole(this);
  }
}

const VERBS: Record<string, string> = { config: 'Configure object.', get: 'Get dynamic and system information.', show: 'Show configuration.', diagnose: 'Diagnose facility.', execute: 'Execute static commands.', exit: 'Exit the CLI.' };
const IN_TABLE: Record<string, string> = { edit: 'Add/edit a table value.', delete: 'Delete a table value.', purge: 'Clear all table values.', move: 'Move an entry before or after another one.', get: 'Get dynamic and system information.', show: 'Show configuration.', end: 'End and save last config.' };
const IN_ENTRY: Record<string, string> = { set: 'Modify value.', unset: 'Set to default value.', append: 'Append values to multi-option.', config: 'Configure object.', get: 'Get dynamic and system information.', show: 'Show configuration.', next: 'Configure next table value.', abort: 'End and discard last config.', end: 'End and save last config.' };

const TROUBLE: Record<TunnelTrouble, readonly string[]> = {
  disabled: ['tunnel interface is administratively down'],
  'no-answer': ['negotiation timeout, deleting', 'connection expiring due to phase1 down'],
  'no-peer': ['negotiation timeout, deleting', 'connection expiring due to phase1 down'],
  version: ['ignoring request to establish IPsec SA, IKE version mismatch', 'negotiation failure'],
  'ike-proposal': ['incoming proposal does not match own proposal', 'negotiation failure', 'Negotiate SA Error: no SA proposal chosen'],
  key: ['PSK auth failed: probable pre-shared key mismatch', 'negotiation failure'],
  selectors: ['phase1 established', 'peer proposal selectors do not match', 'no matching phase2 found', 'failed to get responder proposal'],
  'esp-proposal': ['phase1 established', 'phase2 proposal does not match', 'no proposal chosen'],
  pfs: ['phase1 established', 'phase2 proposal: PFS group does not match', 'no proposal chosen'],
};

const TOP: Table<FortiConsole> = {
  exit: () => [],
  'get system status': (c) => [`Version: ${c.machine.model.name} v7.4.7,build2731,250120 (GA.M)`, 'Virus-DB: 1.00000(2018-04-09 18:07)', `Serial-Number: FG100FTK22000001`, `Hostname: ${c.machine.name}`, 'Operation Mode: NAT', 'Current virtual domain: root', 'Current HA mode: standalone'],
  'get system interface physical': (c) => c.physical(),
  'get system interface': (c) => c.interfaces(),
  'get system arp': (c) => c.arp(),
  'get router info routing-table all': (c) => c.routes(),
  'get router info routing-table details <ip:ip>': (c, a) => c.routes(a.num('ip')),
  'get vpn ipsec tunnel summary': (c) => c.summary(),
  'execute ping <ip:ip>': (c, a) => c.ping(a.num('ip')),
  'execute ping-options source <source:source>': (c, a) => void (c.source = a.get<Ip | null>('source') ?? undefined),
  'execute ping-options repeat-count <n:count>': (c, a) => void (c.repeat = a.num('n')),
  'execute traceroute <ip:ip>': (c, a) => c.trace(a.num('ip')),
  'execute dhcp lease-list': (c) => c.leases(),
  'execute reboot': (c) => c.ask('This operation will reboot the system !\nDo you want to continue? (y/n)', (answer) => (/^y/i.test(answer) ? ['', '*** The firewall restarts. Everything was already saved ***', ''] : [])),
  'diagnose vpn tunnel list': (c) => c.tunnels(),
  'diagnose vpn ike gateway list': (c) => c.gateways(),
  'diagnose debug application ike <level:word>': (c) => c.debug('ike'),
  'diagnose debug enable': (c) => c.debug('on'),
  'diagnose debug disable': (c) => c.debug('off'),
  'diagnose debug reset': (c) => c.debug('off'),
  'diagnose firewall iprope lookup <src:ip> <sport:port> <dst:ip> <dport:port> <proto:proto> <iface:iface>': (c, a) => c.lookup({ proto: a.str('proto') as Packet['proto'], src: a.num('src'), dst: a.num('dst'), from: a.num('sport'), to: a.num('dport') }, a.str('iface')),
};

const HELP: Record<string, string> = { ...VERBS, router: 'Router.', system: 'System operation.', vpn: 'VPN.', firewall: 'Firewall.', info: 'Show routing information.', ping: 'PING command.', 'ping-options': 'Ping options.', traceroute: 'Traceroute {IP|hostname}.', dhcp: 'DHCP.', debug: 'Debug facility.', reboot: 'Reboot the system.' };

export class FortiConsole implements Console {
  source?: Ip;
  repeat = 5;
  private frames: Frame[] = [];
  private question: { text: string; then: (answer: string) => string[] } | null = null;
  private watching = { ike: false, on: false };
  private readonly rows: Command<FortiConsole>[];

  constructor(readonly machine: FortiMachine) {
    const ifaces = () => machine.conf.tables['system interface'].map((entry) => entry.name);
    const iface: Kind = { label: '<interface>', help: 'Name of the interface.', read: (words, at) => (ifaces().includes(words[at]) ? { value: words[at], used: 1 } : null), names: ifaces };
    const source: Kind = { label: '{auto | <ip>}', help: 'Source address.', read: (words, at) => (words[at] === 'auto' ? { value: null, used: 1 } : parseIp(words[at]) === null ? null : { value: parseIp(words[at]), used: 1 }) };
    const proto: Kind = { label: '<protocol>', help: 'tcp, udp, icmp or a number.', read: (words, at) => { const value = ({ 6: 'tcp', 17: 'udp', 1: 'icmp', tcp: 'tcp', udp: 'udp', icmp: 'icmp' } as Record<string, string>)[words[at]]; return value ? { value, used: 1 } : null; } };
    this.rows = commands({ ip: address('<ip>', 'IP address.'), iface, source, proto, count: number(1, 100, 'Number of pings.'), port: number(0, 65535, 'Port.'), word: word('<level>', 'Debug level.') }, TOP);
  }

  get prompt(): string {
    if (this.question) return this.question.text;
    const frame = this.frames.at(-1);
    return `${this.machine.name}${frame ? ` (${frame.draft && frame.table.kind === 'list' ? frame.draft.name : frame.label})` : ''} # `;
  }

  ask(text: string, then: (answer: string) => string[]): void {
    this.question = { text, then };
  }

  home(): string[] {
    if (this.question) return ['n'];
    return this.frames.map(() => 'abort');
  }

  // --- Reading a line ---------------------------------------------------------------------------------------

  run(line: string): string[] {
    if (this.question) {
      const { then } = this.question;
      this.question = null;
      return then(line.trim());
    }
    if (line.trim() === '' || line.trim().startsWith('#')) return [];
    const { command, filters } = pipe(line.trim());
    if (command === '') return fail(-61, `command parse error before '|'`);
    let out = this.frames.length > 0 ? this.inside(command) : this.top(command);
    for (const part of filters) out = filter(out, part.replace(/^grep\s+(-\S+\s+)*/, 'include ')) ?? fail(-61, `command parse error before '${part.split(' ')[0]}'`);
    return out;
  }

  private verb(typed: string, table: Record<string, string>): string | null {
    if (table[typed]) return typed;
    const found = Object.keys(table).filter((name) => name.startsWith(typed));
    return found.length === 1 ? found[0] : null;
  }

  private top(line: string): string[] {
    const words = split(line);
    const verb = this.verb(words[0].text, VERBS);
    if (verb === null) return fail(-1, `Unknown action 0`, '');
    if (verb === 'config') return this.config(words.slice(1).map((entry) => entry.text));
    if (verb === 'show') return this.show(words.slice(1).map((entry) => entry.text));
    const parsed = parse(this.rows, line);
    if (parsed.ok) return parsed.command.run(this, parsed.args) ?? [];
    if (verb === 'get') {
      const path = this.find(words.slice(1).map((entry) => entry.text));
      if (path && path.rest.length === 0) return this.get(TABLES[path.key], this.machine.conf.tables[path.key]);
    }
    return parsed.why === 'incomplete' ? fail(-160, 'incomplete command in the end') : fail(-61, `command parse error before '${parsed.word}'`);
  }

  /** `sys int` → `system interface`. */
  private find(words: readonly string[], tables: Record<string, FortiTable> = TABLES): { key: string; rest: string[] } | null {
    let live = Object.keys(tables).map((key) => ({ key, parts: key.split(' ') }));
    for (let at = 0; at < words.length; at += 1) {
      const names = [...new Set(live.flatMap(({ parts }) => (parts[at]?.startsWith(words[at]) ? [parts[at]] : [])))];
      const name = names.includes(words[at]) ? words[at] : names.length === 1 ? names[0] : null;
      if (name === null) return null;
      live = live.filter(({ parts }) => parts[at] === name);
      const done = live.find(({ parts }) => parts.length === at + 1);
      if (done) return { key: done.key, rest: words.slice(at + 1) };
    }
    return null;
  }

  private config(words: readonly string[]): string[] {
    const parent = this.frames.at(-1);
    const tables = parent ? (parent.table.subs ?? {}) : TABLES;
    if (words.length === 0) return fail(-160, 'incomplete command in the end');
    const found = this.find(words, tables);
    if (!found || found.rest.length > 0) return fail(-61, `command parse error before '${found?.rest[0] ?? words.at(-1)}'`);
    const table = tables[found.key];
    const list = parent?.draft ? (parent.draft.subs[found.key] ??= []) : this.machine.conf.tables[found.key];
    this.frames.push({ key: found.key, table, list, draft: table.kind === 'single' ? structuredClone(list[0]) : null, label: found.key.split(' ').at(-1) as string });
    return [];
  }

  private inside(line: string): string[] {
    const frame = this.frames[this.frames.length - 1];
    const words = split(line);
    const verb = this.verb(words[0].text, frame.draft ? IN_ENTRY : IN_TABLE);
    const args = words.slice(1).map((entry) => entry.text);
    if (verb === null) return fail(-1, 'Unknown action 0', '');
    switch (verb) {
      case 'edit':
        return this.edit(frame, args[0]);
      case 'delete':
        return this.remove(frame, args[0]);
      case 'purge':
        this.ask('This operation will clear all table!\nDo you want to continue? (y/n)', (answer) => (/^y/i.test(answer) ? (frame.list.splice(0), []) : []));
        return [];
      case 'move':
        return this.move(frame, args);
      case 'set':
      case 'append':
        return this.set(frame, args, verb === 'append');
      case 'unset': {
        const key = this.verb(args[0] ?? '', this.fields(frame.table));
        if (key === null || !frame.draft) return fail(-61, `command parse error before '${args[0] ?? 'unset'}'`);
        delete frame.draft.set[key];
        return [];
      }
      case 'config':
        return this.config(args);
      case 'show':
        return this.showHere(frame, args[0]?.startsWith('f') === true);
      case 'get':
        return frame.draft ? Object.keys(frame.table.fields).map((key) => `${pad(key, 20)}: ${valueOf(frame.table, frame.draft as Entry, key).join(' ')}`) : this.get(frame.table, frame.list);
      case 'abort':
        this.frames.pop();
        return [];
      default: {
        const problem = this.commit(frame);
        if (verb === 'next') return problem;
        // `end` leaves even when the entry was refused. The entry is lost then.
        this.frames.pop();
        return problem;
      }
    }
  }

  private fields = (table: FortiTable): Record<string, string> => Object.fromEntries(Object.entries(table.fields).map(([key, field]) => [key, field.help]));

  private edit(frame: Frame, name: string | undefined): string[] {
    if (name === undefined || name === '') return fail(-160, 'incomplete command in the end');
    if (frame.table.numbered && !/^\d+$/.test(name)) return fail(-61, `value parse error before '${name}'`);
    const key = frame.table.numbered && name === '0' ? String(Math.max(0, ...frame.list.map((entry) => Number(entry.name))) + 1) : name;
    const known = frame.list.find((entry) => entry.name === key);
    frame.draft = known ? structuredClone(known) : blankEntry(key);
    return known ? [] : [`new entry '${key}' added`];
  }

  private set(frame: Frame, [typed, ...values]: string[], more: boolean): string[] {
    if (typed === undefined || !frame.draft) return fail(-160, 'incomplete command in the end');
    const key = this.verb(typed, this.fields(frame.table));
    if (key === null) return fail(-61, `command parse error before '${typed}'`);
    const field = frame.table.fields[key];
    if (values.length === 0) return fail(-160, 'incomplete command in the end');
    if (more && !field.many) return fail(-61, `command parse error before '${typed}'`);
    const read = field.read(more ? [...valueOf(frame.table, frame.draft, key), ...values] : values, this.machine.conf);
    if (read === null) {
      const wrong = values.find((value) => field.many && !field.choices?.(this.machine.conf).includes(value)) ?? values[0];
      return fail(-3, ...(field.choices && field.quoted ? [`entry not found in datasource`, ''] : []), `value parse error before '${wrong}'`);
    }
    frame.draft.set[key] = read;
    return [];
  }

  /** Checks an entry as a whole and takes it over. */
  private commit(frame: Frame): string[] {
    const { draft, table, list, key } = frame;
    if (!draft) return [];
    if (table.kind === 'list') frame.draft = null;
    const missing = Object.keys(table.fields).find((name) => table.fields[name].must && draft.set[name] === undefined);
    if (missing) return fail(-56, `node_check_object fail! for ${missing}`, '', `Attribute '${missing}' MUST be set.`);
    const { conf } = this.machine;
    const get = (name: string) => valueOf(table, draft, name);
    if (key === 'system interface') {
      const isNew = !list.some((entry) => entry.name === draft.name);
      if (isNew) for (const name of ['interface', 'vlanid']) if (!draft.set[name]) return fail(-56, `node_check_object fail! for ${name}`, '', `Attribute '${name}' MUST be set.`);
      if (isNew) draft.set.type = ['vlan'];
      if (get('ip')[0] !== '0.0.0.0') {
        const own = netOf({ ip: parseIp(get('ip')[0]) as Ip, prefix: 32 - Math.log2(2 ** 32 - (parseIp(get('ip')[1]) as Ip)) });
        const other = list.find((entry) => entry.name !== draft.name && entry.set.ip && entry.set.ip[0] !== '0.0.0.0' && (((parseIp(entry.set.ip[0]) as Ip) & (parseIp(get('ip')[1]) as Ip)) >>> 0 === own.network || ((own.network & (parseIp(entry.set.ip[1]) as Ip)) >>> 0) === (((parseIp(entry.set.ip[0]) as Ip) & (parseIp(entry.set.ip[1]) as Ip)) >>> 0)));
        if (other) return fail(-54, `Subnets overlap between '${draft.name}' and '${other.name}'`, 'object check operator error, -54, discard the setting');
      }
    }
    if (key === 'router static' && get('blackhole')[0] === 'disable' && !draft.set.device) return fail(-56, 'node_check_object fail! for device', '', "Attribute 'device' MUST be set.");
    if (key === 'router static' && get('blackhole')[0] === 'disable' && !draft.set.gateway && conf.tables['system interface'].find((entry) => entry.name === draft.set.device[0])?.set.type?.[0] !== 'tunnel') return fail(-56, 'Gateway IP must be set for this interface', 'object check operator error, -56, discard the setting');
    if (key === 'firewall policy' && draft.set.name && list.some((entry) => entry.name !== draft.name && entry.set.name?.[0] === draft.set.name[0])) return fail(-5, `node_check_object fail! for name ${draft.set.name[0]}`, '', 'duplicated policy name');
    if (key === 'vpn ipsec phase1-interface' && (draft.set.psksecret?.[0].length ?? 0) < 6) return fail(-651, 'node_check_object fail! for psksecret', '', 'The pre-shared key must contain at least 6 characters.');
    const at = list.findIndex((entry) => entry.name === draft.name);
    if (at < 0) list.push(draft);
    else list[at] = draft;
    // A tunnel brings an interface of its own.
    if (key === 'vpn ipsec phase1-interface' && !conf.tables['system interface'].some((entry) => entry.name === draft.name)) conf.tables['system interface'].push({ ...blankEntry(draft.name), set: { type: ['tunnel'], interface: draft.set.interface } });
    return [];
  }

  private usedBy(key: string, name: string): number {
    const { tables } = this.machine.conf;
    const inside = (table: string, fields: readonly string[]) => tables[table].filter((entry) => fields.some((field) => entry.set[field]?.includes(name))).length;
    if (key === 'firewall address' || key === 'firewall addrgrp') return inside('firewall policy', ['srcaddr', 'dstaddr']) + inside('firewall addrgrp', ['member']);
    if (key === 'vpn ipsec phase1-interface') return inside('vpn ipsec phase2-interface', ['phase1name']) + inside('firewall policy', ['srcintf', 'dstintf']) + inside('router static', ['device']);
    if (key === 'system interface') return inside('firewall policy', ['srcintf', 'dstintf']) + inside('router static', ['device']) + inside('system dhcp server', ['interface']) + inside('vpn ipsec phase1-interface', ['interface']) + (this.machine.model.ports.some((port) => port.name === name) ? 1 : 0);
    return 0;
  }

  private remove(frame: Frame, name: string | undefined): string[] {
    const at = frame.list.findIndex((entry) => entry.name === name);
    if (name === undefined || at < 0) return fail(-3, `entry not found in table`);
    const used = this.usedBy(frame.key, name);
    if (used > 0) return fail(-23, `The entry is used by other ${used} entries`);
    frame.list.splice(at, 1);
    if (frame.key === 'vpn ipsec phase1-interface') {
      const ifaces = this.machine.conf.tables['system interface'];
      ifaces.splice(ifaces.findIndex((entry) => entry.name === name), 1);
    }
    return [];
  }

  private move(frame: Frame, [name, where, other]: string[]): string[] {
    const from = frame.list.findIndex((entry) => entry.name === name);
    if (from < 0 || !['before', 'after'].includes(where) || !frame.list.some((entry) => entry.name === other)) return fail(-3, `command parse error before '${other ?? where ?? name ?? 'move'}'`);
    const [entry] = frame.list.splice(from, 1);
    frame.list.splice(frame.list.findIndex((own) => own.name === other) + (where === 'after' ? 1 : 0), 0, entry);
    return [];
  }

  // --- Showing -----------------------------------------------------------------------------------------------------

  private show(words: string[]): string[] {
    const full = words[0] !== undefined && words[0].length >= 4 && 'full-configuration'.startsWith(words[0]);
    const rest = full ? words.slice(1) : words;
    if (rest.length === 0) return this.machine.text();
    const found = this.find(rest);
    if (!found) return fail(-61, `command parse error before '${rest.at(-1)}'`);
    const list = this.machine.conf.tables[found.key];
    const [name] = found.rest;
    if (name === undefined) return tableLines(found.key, list, full);
    const entry = list.find((own) => own.name === name);
    return entry ? tableLines(found.key, [entry], full) : fail(-3, 'entry not found in table');
  }

  private showHere({ key, table, list, draft }: Frame, full: boolean): string[] {
    if (!draft) return [`config ${key}`, ...listLines(table, list, '    ', full), 'end'];
    if (table.kind === 'single') return [`config ${key}`, ...entryLines(table, draft, '    ', full), 'end'];
    return [`config ${key}`, ...listLines(table, [draft], '    ', full), 'end'];
  }

  private get(table: FortiTable, list: readonly Entry[]): string[] {
    if (table.kind === 'single') return Object.keys(table.fields).map((key) => `${pad(key, 20)}: ${valueOf(table, list[0], key).join(' ')}`);
    return list.flatMap((entry) => [`== [ ${entry.name} ]`, `${table.numbered ? 'id' : 'name'}: ${entry.name}    ${Object.entries(entry.set).slice(0, 3).map(([key, value]) => setLine(table, key, value).replace(/^set (\S+) /, '$1: ')).join('    ')}`]);
  }

  interfaces(): string[] {
    const { conf } = this.machine;
    const state = this.machine.world.state();
    return conf.tables['system interface'].flatMap((entry) => {
      const get = (key: string) => valueOf(TABLES['system interface'], entry, key).join(' ');
      return [`== [ ${entry.name} ]`, `name: ${entry.name}   mode: ${get('mode')}    ip: ${get('ip')}   status: ${state.isUp(this.machine.id, entry.name) ? 'up' : 'down'}    type: ${get('type')}   allowaccess: ${get('allowaccess')}`];
    });
  }

  physical(): string[] {
    const state = this.machine.world.state();
    return ['== [onboard]', ...this.machine.model.ports.flatMap(({ name, speed }) => {
      const entry = this.machine.conf.tables['system interface'].find((own) => own.name === name) as Entry;
      const up = state.fabric.signal.get(portKey(this.machine.id, name)) === true;
      return [`\t==[${name}]`, '\t\tmode: static', `\t\tip: ${valueOf(TABLES['system interface'], entry, 'ip').join(' ')}`, `\t\tstatus: ${up ? 'up' : 'down'}`, `\t\tspeed: ${up ? `${speed}Mbps (Duplex: full)` : 'n/a'}`];
    })];
  }

  arp(): string[] {
    const state = this.machine.world.state();
    const box = state.fabric.boxes.get(this.machine.id);
    const rows = Object.values(box?.ifaces ?? {}).filter((iface) => iface.ips.length > 0).flatMap((iface) =>
      state.fabric.segment(this.machine.id, iface.id).flatMap((joint) => {
        const host = state.net.hosts.find((entry) => entry.id === joint.device);
        const ip = host ? state.addressOf(host.id)?.ip : state.fabric.boxes.get(joint.device)?.ifaces[joint.iface]?.ips[0]?.ip;
        return ip === undefined ? [] : [`${pad(formatIp(ip), 18)}${pad(joint.device.length % 5, 11)}${colons(host?.mac ?? state.fabric.boxes.get(joint.device)?.mac ?? '')} ${iface.id}`];
      }),
    );
    return ['Address           Age(min)   Hardware Addr      Interface', ...rows];
  }

  routes(ip?: Ip): string[] {
    const { world, id } = this.machine;
    const state = world.state();
    const table = state.tableOf(id);
    const chosen = ip === undefined ? table : table.filter((route) => state.probe(id, ip).there.hops[0]?.out === route.hops[0]?.iface).slice(0, 1);
    const letter: Record<Route['kind'], string> = { connected: 'C', static: 'S', ospf: 'O', 'ospf-ext': 'O E2', ebgp: 'B', ibgp: 'B' };
    const rows = [...chosen].sort((a, b) => a.net.network - b.net.network || a.net.prefix - b.net.prefix).flatMap((route) => {
      const net = `${formatIp(route.net.network)}/${route.net.prefix}`;
      const mark = pad(`${letter[route.kind]}${route.net.prefix === 0 ? '*' : ''}`, 8);
      if (route.kind === 'connected') return route.hops.map((hop) => `${mark}${net} is directly connected, ${hop.iface}`);
      if (route.discard) return [`${mark}${net} [${route.distance}/0] is a summary, Null, [1/0]`];
      return route.hops.map((hop, index) => {
        const tunnel = state.fabric.boxes.get(id)?.tunnels.find((entry) => entry.iface === hop.iface);
        return `${index === 0 ? `${mark}${net} [${route.distance}/0]` : pad('', 8 + net.length + 7)} via ${tunnel ? `${hop.iface} tunnel ${formatIp(tunnel.peer)}` : `${formatIp(hop.via ?? 0)}, ${hop.iface}`}, [1/0]`;
      });
    });
    if (rows.length === 0) return ['No route available'];
    return ['Codes: K - kernel, C - connected, S - static, R - RIP, B - BGP', '       O - OSPF, IA - OSPF inter area', '       * - candidate default', '', 'Routing table for VRF=0', ...rows];
  }

  summary(): string[] {
    const { world, id } = this.machine;
    const state = world.state();
    return (state.fabric.boxes.get(id)?.tunnels ?? []).map((tunnel) => `'${tunnel.name}' ${formatIp(tunnel.peer)}:0  selectors(total,up): ${tunnel.selectors.length}/${state.tunnelOf(id, tunnel.name)?.up ? tunnel.selectors.length : 0}  rx(pkt,err): 0/0  tx(pkt,err): 0/0`);
  }

  tunnels(): string[] {
    const { world, id } = this.machine;
    const state = world.state();
    const range = ({ network, prefix }: { network: Ip; prefix: number }) => `0:${formatIp(network)}/${formatIp((0xffffffff << (32 - prefix)) >>> 0)}:0`;
    return ['list all ipsec tunnel in vd 0', ...(state.fabric.boxes.get(id)?.tunnels ?? []).flatMap((tunnel) => {
      const up = state.tunnelOf(id, tunnel.name)?.up === true;
      return ['------------------------------------------------------', `name=${tunnel.name} ver=${tunnel.ike.version} serial=1 ${formatIp(state.sourceFor(id, tunnel.peer) ?? 0)}:0->${formatIp(tunnel.peer)}:0 tun_id=${formatIp(tunnel.peer)}`, ...tunnel.selectors.flatMap((selector) => [`proxyid=${tunnel.name} proto=0 sa=${up ? 1 : 0} ref=2 serial=1`, `  src: ${selector.local.prefix === 0 ? '0:0.0.0.0/0.0.0.0:0' : range(selector.local)}`, `  dst: ${selector.remote.prefix === 0 ? '0:0.0.0.0/0.0.0.0:0' : range(selector.remote)}`])];
    })];
  }

  gateways(): string[] {
    const { world, id } = this.machine;
    const state = world.state();
    return (state.fabric.boxes.get(id)?.tunnels ?? []).flatMap((tunnel) => {
      const own = state.tunnelOf(id, tunnel.name);
      return ['', 'vd: root/0', `name: ${tunnel.name}`, `version: ${tunnel.ike.version}`, `interface: ${tunnel.local} 5`, `addr: ${formatIp(state.sourceFor(id, tunnel.peer) ?? 0)}:500 -> ${formatIp(tunnel.peer)}:500`, `IKE SA: created 1/1${own?.met ? '  established 1/1  time 10/10/10 ms' : ''}`, `IPsec SA: created ${own?.met ? '1/1' : '0/0'}${own?.up ? '  established 1/1  time 0/0/0 ms' : ''}`, `direction: initiator`, `status: ${own?.met ? 'established' : 'connecting'}`];
    });
  }

  debug(what: 'ike' | 'on' | 'off'): string[] {
    if (what === 'off') this.watching = { ike: false, on: false };
    else this.watching = { ...this.watching, [what]: true };
    if (what === 'ike') return ['Debug messages will be on for 30 minutes.'];
    if (!this.watching.ike || !this.watching.on) return [];
    const { world, id } = this.machine;
    const state = world.state();
    return (state.fabric.boxes.get(id)?.tunnels ?? []).flatMap((tunnel) => {
      const own = state.tunnelOf(id, tunnel.name);
      const say = (text: string) => `ike 0:${tunnel.name}:42: ${text}`;
      return [say(`initiator: IKEv${tunnel.ike.version} ${formatIp(state.sourceFor(id, tunnel.peer) ?? 0)}:500 -> ${formatIp(tunnel.peer)}:500`), ...(own?.up ? ['phase1 established', 'added IPsec SA', 'sending SNMP tunnel UP trap'] : TROUBLE[own?.why ?? 'no-answer']).map(say)];
    });
  }

  lookup(packet: Packet, iface: string): string[] {
    const { conf, world, id } = this.machine;
    const state = world.state();
    const box = state.fabric.boxes.get(id);
    const out = state.probe(id, packet.dst).there.hops[0]?.out;
    const policy = box && conf.tables['firewall policy'].filter((entry) => valueOf(TABLES['firewall policy'], entry, 'status')[0] === 'enable').find((entry) => chainAllows({ rules: [{ ...policyRule(conf, entry), action: 'accept' }], otherwise: 'drop' }, { packet, in: iface, out, state: 'new', secured: false }));
    return [`<src [${formatIp(packet.src)}-${packet.from}] dst [${formatIp(packet.dst)}-${packet.to}] proto ${packet.proto} dev ${iface}> matches policy id: ${policy?.name ?? 0}`];
  }

  leases(): string[] {
    const { world, id } = this.machine;
    const state = world.state();
    const rows = state.net.hosts.flatMap((host) => {
      const own = state.addressOf(host.id);
      const pool = own?.server === id ? state.fabric.boxes.get(id)?.pools.find((entry) => own.ip >= entry.first && own.ip <= entry.last) : undefined;
      return own && pool ? [`  ${pad(formatIp(own.ip), 16)}${pad(colons(host.mac), 20)}${pad(host.name, 18)}Tue Jan  5 09:12:44 2027`] : [];
    });
    return rows.length === 0 ? [] : [`${pad('  IP', 18)}${pad('MAC-Address', 20)}${pad('Hostname', 18)}Expiry`, ...rows];
  }

  // --- Ping ----------------------------------------------------------------------------------------------------------

  ping(ip: Ip): string[] {
    const count = Math.min(5, this.repeat);
    const probe = this.machine.world.state().probe(this.machine.id, ip, { source: this.source });
    const echo = echoOf(probe);
    const target = formatIp(ip);
    const turns = Array.from({ length: count }, (_, index) => index);
    const ok = echo === 'reply';
    return [`PING ${target} (${target}): 56 data bytes`, ...(ok ? turns.map((n) => `64 bytes from ${target}: icmp_seq=${n} ttl=${255 - Math.max(0, probe.there.hops.length - 2)} time=0.${4 + (n % 3)} ms`) : echo === 'local-unreachable' ? turns.map(() => 'sendto failed') : []), '', `--- ${target} ping statistics ---`, `${count} packets transmitted, ${ok ? count : 0} packets received, ${ok ? 0 : 100}% packet loss`, ...(ok ? ['round-trip min/avg/max = 0.4/0.5/0.6 ms'] : [])];
  }

  trace(ip: Ip): string[] {
    const state = this.machine.world.state();
    const probe = state.probe(this.machine.id, ip);
    const way = stops(state, probe, ip);
    return [`traceroute to ${formatIp(ip)} (${formatIp(ip)}), 32 hops max, 3 probe packets per hop, 84 byte packets`, ...way.map((stop, index) => `${lead(index + 1, 2)}  ${stop.ip}  ${[0, 1, 2].map((turn) => `${delay(index, turn)}.112 ms`).join('  ')}`), ...(probe.ok ? [] : [`${lead(way.length + 1, 2)}  * * *`])];
  }

  // --- Help --------------------------------------------------------------------------------------------------------------

  private options(line: string): Suggestion[] {
    const words = split(line);
    const start = line === '' || /\s$/.test(line) ? '' : (words.pop()?.text ?? '');
    const offer = (list: Record<string, string>): Suggestion[] => Object.entries(list).filter(([name]) => name.startsWith(start)).map(([name, help]) => ({ word: name, help, literal: true }));
    const frame = this.frames.at(-1);
    const verbs = !frame ? VERBS : frame.draft ? IN_ENTRY : IN_TABLE;
    if (words.length === 0) return offer(verbs);
    const verb = this.verb(words[0].text, verbs);
    const args = words.slice(1).map((entry) => entry.text);
    if (verb === 'config' || (verb === 'show' && !frame)) {
      const tables = frame ? (frame.table.subs ?? {}) : TABLES;
      const paths = Object.keys(tables).map((key) => key.split(' ')).filter((parts) => args.every((arg, index) => parts[index]?.startsWith(arg)) && parts.length > args.length);
      return [...new Set(paths.map((parts) => parts[args.length]))].filter((name) => name.startsWith(start)).map((name) => ({ word: name, help: Object.entries(tables).find(([key]) => key.split(' ')[args.length] === name && key.split(' ').length === args.length + 1)?.[1].help ?? HELP[name] ?? '', literal: true }));
    }
    if (!frame) return suggest(this.rows, line, HELP);
    if (verb === 'edit' || verb === 'delete') return offer(Object.fromEntries(frame.list.map((entry) => [entry.name, ''])));
    if (verb !== 'set' && verb !== 'unset' && verb !== 'append') return [{ word: '<cr>', help: '', literal: false }];
    if (args.length === 0) return offer(this.fields(frame.table));
    const key = this.verb(args[0], this.fields(frame.table));
    if (key === null || verb === 'unset') return [];
    const field = frame.table.fields[key];
    if (args.length > 1 && !field.many) return [{ word: '<cr>', help: '', literal: false }];
    const known = field.choices?.(this.machine.conf);
    return known ? offer(Object.fromEntries(known.filter((name) => !args.includes(name)).map((name) => [name, '']))) : start === '' ? [{ word: `<${key}>`, help: field.help, literal: false }] : [];
  }

  help(line: string): string[] {
    if (this.question) return [];
    const found = this.options(line);
    return found.length > 0 ? listHelp(found, '') : [];
  }

  complete(line: string): { line: string; options: string[] } {
    if (this.question) return { line, options: [] };
    return finish(line, this.options(line).flatMap((entry) => (entry.literal ? [entry.word] : [])));
  }
}
