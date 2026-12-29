import { formatIp, parseIp, type Ip } from '../../../sim/addr';
import { colons, delay, echoOf, listHelp, nearby, pad, stops, type Console, type Machine, type Model, type World } from '../cli/console';
import type { Suggestion } from '../cli/grammar';
import { portKey } from '../net/fabric';
import type { Box } from '../net/model';
import type { Route } from '../net/routing';
import type { TunnelTrouble } from '../net/solve';
import { addressesOf, below, exportLines, factory, HELP, identity, idOf, ifaceNames, isBridge, mean, MENUS, nameOf, rename, valueOf, type Item, type Menu, type RosConf } from './routeros-menus';

/** MikroTik RouterOS 7: menus full of items, and every command takes effect at once. */

interface Token {
  text: string;
  at: number;
}

interface Line {
  flags?: string;
  comment?: string;
  cells: (string | number)[];
}

/** What `/log print` says about a tunnel that does not come up. */
const TROUBLE: Record<TunnelTrouble, readonly string[]> = {
  disabled: [],
  'no-answer': ['phase1 negotiation failed due to time up'],
  'no-peer': ['phase1 negotiation failed due to time up'],
  version: ['phase1 negotiation failed due to time up'],
  'ike-proposal': ['no suitable proposal found', 'got fatal error: NO_PROPOSAL_CHOSEN'],
  key: ['got fatal error: AUTHENTICATION_FAILED'],
  selectors: ['peer authorized', 'got error: TS_UNACCEPTABLE'],
  'esp-proposal': ['peer authorized', 'got error: NO_PROPOSAL_CHOSEN', 'proposal does not match: encryption or authentication algorithm'],
  pfs: ['peer authorized', 'got error: NO_PROPOSAL_CHOSEN', 'proposal does not match: pfs group'],
};

const VERBS: Record<string, string> = { add: 'Create a new item', comment: 'Set comment for items', disable: 'Disable items', enable: 'Enable items', export: 'Print an export of the configuration', move: 'Change the order of items', print: 'Print values of item properties', remove: 'Remove item', set: 'Change item properties' };
const TOOLS: Record<string, Record<string, string>> = { '': { ping: 'Send ICMP Echo packets', export: 'Print an export of the configuration', quit: 'Quit console' }, tool: { ping: 'Send ICMP Echo packets', traceroute: 'Trace the route to a host' }, system: { reboot: 'Restart the router' } };
const SPLIT = /(?:[^\s"[]|"(?:[^"\\]|\\.)*"?|\[[^\]]*\]?)+/g;

const tokens = (line: string): Token[] => [...line.matchAll(SPLIT)].map((match) => ({ text: match[0], at: match.index }));
const bare = (value: string): string => (value.startsWith('"') ? value.replace(/^"|"$/g, '').replace(/\\(.)/g, '$1') : value);

class Refusal extends Error {}
const refuse = (text: string): never => {
  throw new Refusal(text);
};

export class RosMachine implements Machine {
  conf: RosConf;
  /** There is no difference between running and saved: every command is written down at once. */
  readonly saved = true;
  readonly tells = ['lldp', 'cdp'] as const;

  constructor(
    readonly id: string,
    readonly model: Model,
    readonly mac: string,
    readonly world: World,
  ) {
    this.conf = factory(model);
  }

  get name(): string {
    return identity(this.conf);
  }
  box = (): Box => mean(this.conf, this.id, this.mac);
  savedBox = (): Box => this.box();
  text = (): string[] => [`# model = ${this.model.name}`, ...exportLines(this.conf)];
  restart(): void {}
  open(): RosConsole {
    return new RosConsole(this);
  }
}

type Place = { path: string[]; verb?: string; args: Token[]; bad?: Token };

export class RosConsole implements Console {
  private path: string[] = [];
  private question: { text: string; then: (answer: string) => string[] } | null = null;

  constructor(readonly machine: RosMachine) {}

  get prompt(): string {
    return this.question ? this.question.text : `[admin@${this.machine.name}] ${this.path.length > 0 ? `/${this.path.join('/')}` : ''}> `;
  }

  home(): string[] {
    return this.question ? ['n'] : this.path.length > 0 ? ['/'] : [];
  }

  // --- Finding the way ----------------------------------------------------------------------------------

  private verbsAt(path: readonly string[]): Record<string, string> {
    const key = path.join(' ');
    const menu = MENUS[key];
    const names = !menu ? ['export'] : menu.live && key !== 'interface' ? ['print'] : key === 'interface' ? ['disable', 'enable', 'export', 'print', 'set'] : menu.single ? ['export', 'print', 'set'] : menu.fixed ? ['disable', 'enable', 'export', 'print', 'set'] : Object.keys(VERBS).filter((verb) => verb !== 'move' || menu.ordered);
    return { ...Object.fromEntries(names.map((name) => [name, VERBS[name]])), ...TOOLS[key] };
  }

  private locate(line: string): Place {
    let path = line.trimStart().startsWith('/') ? [] : [...this.path];
    const list = tokens(line);
    for (let index = 0; index < list.length; index += 1) {
      let at = list[index].at;
      for (const part of list[index].text.split(/(\/)/)) {
        const here = at;
        at += part.length;
        if (part === '' || part === '/') continue;
        if (part === '..') {
          path = path.slice(0, -1);
          continue;
        }
        const menus = below(path);
        const verbs = Object.keys(this.verbsAt(path));
        const names = [...menus, ...verbs];
        const found = names.includes(part) ? [part] : names.filter((name) => name.startsWith(part));
        if (found.length !== 1) return { path, args: [], bad: { text: part, at: here } };
        if (menus.includes(found[0])) path = [...path, found[0]];
        else return { path, verb: found[0], args: list.slice(index + 1) };
      }
    }
    return { path, args: [] };
  }

  run(line: string): string[] {
    if (this.question) {
      const { then } = this.question;
      this.question = null;
      return then(line.trim());
    }
    if (line.trim() === '' || line.trim().startsWith('#')) return [];
    const place = this.locate(line);
    if (place.bad) return [`bad command name ${place.bad.text} (line 1 column ${place.bad.at + 1})`];
    if (!place.verb) {
      this.path = place.path;
      return [];
    }
    try {
      return this.act(place.path.join(' '), place.verb, place.args);
    } catch (error) {
      if (error instanceof Refusal) return [error.message];
      throw error;
    }
  }

  private act(key: string, verb: string, args: Token[]): string[] {
    const { conf } = this.machine;
    if (verb === 'export') return this.machine.text().slice(0, 1).concat(exportLines(conf, key));
    if (verb === 'ping') return this.ping(args);
    if (verb === 'traceroute') return this.trace(args);
    if (verb === 'quit') return [];
    if (verb === 'reboot') {
      this.question = { text: 'Reboot, yes? [y/N]: ', then: (answer) => (/^y/i.test(answer) ? ['system will reboot shortly', '', '*** The router restarts. Everything was already saved ***', ''] : []) };
      return [];
    }
    if (verb === 'print') return this.print(key, args);
    if (key === 'interface') return this.general(verb, args);
    const menu = MENUS[key];
    if (menu.single) {
      Object.assign(conf.single[key], this.pairs(key, args).props);
      return [];
    }
    if (verb === 'add') return this.add(key, args);
    const { props, loose, words } = this.pairs(key, args, verb === 'move' ? ['destination', 'numbers'] : ['numbers']);
    const chosen = this.pick(key, words.numbers ?? loose[0]);
    const items = conf.lists[key];
    if (verb === 'enable' || verb === 'disable') for (const item of chosen) item.off = verb === 'disable';
    if (verb === 'comment') for (const item of chosen) item.props.comment = props.comment ?? bare(loose[1] ?? '');
    if (verb === 'remove') {
      if (chosen.some((item) => item.fixed)) refuse('failure: default item can not be removed');
      for (const item of chosen) this.free(key, item);
      conf.lists[key] = items.filter((item) => !chosen.includes(item));
    }
    if (verb === 'move') {
      const to = this.pick(key, words.destination ?? loose[1] ?? refuse('missing value(s) of argument(s) destination'))[0];
      if (!to || chosen.includes(to)) return [];
      const left = items.filter((item) => !chosen.includes(item));
      left.splice(left.indexOf(to), 0, ...chosen);
      conf.lists[key] = left;
    }
    if (verb === 'set') for (const item of chosen) this.change(key, item, props);
    return [];
  }

  /** `/interface disable ether3` works for every kind of interface. */
  private general(verb: string, args: Token[]): string[] {
    const [first, ...more] = args;
    if (!first) refuse('missing value(s) of argument(s) numbers');
    const kinds = ['interface ethernet', 'interface bridge', 'interface vlan', 'interface bonding'];
    const names = first.text.startsWith('[') ? this.search('interface ethernet', first.text).map((item) => item.props.name) : bare(first.text).replace(/^numbers=/, '').split(',').map((name) => (/^\d+$/.test(name) ? ifaceNames(this.machine.conf)[Number(name)] : name));
    for (const name of names) {
      const key = kinds.find((kind) => this.machine.conf.lists[kind].some((item) => item.props.name === name));
      if (!key) refuse('no such item');
      else this.act(key, verb, [{ text: name, at: first.at }, ...more]);
    }
    return [];
  }

  // --- Arguments ------------------------------------------------------------------------------------------

  /** Reads `property=value` pairs. Whatever has no equals sign is either a switch or stands for items. */
  private pairs(key: string, args: Token[], extra: readonly string[] = []): { props: Record<string, string>; loose: string[]; words: Record<string, string>; off?: boolean } {
    const fields = MENUS[key].fields ?? {};
    const names = [...Object.keys(fields).filter((name) => name !== 'default-name'), 'disabled', ...extra];
    const props: Record<string, string> = {};
    const words: Record<string, string> = {};
    const loose: string[] = [];
    let off: boolean | undefined;
    for (const token of args) {
      const match = /^!?([\w-]+)=(.*)$/s.exec(token.text);
      const typed = match?.[1] ?? token.text;
      const found = names.includes(typed) ? [typed] : match || fields[typed] ? names.filter((name) => name.startsWith(typed)) : names.filter((name) => fields[name]?.bare && name === typed);
      if (!match && found.length !== 1) {
        if (/^[\w./:*,-]+$|^\[|^"/.test(token.text) && extra.length > 0) loose.push(token.text);
        else refuse(`expected end of command (line 1 column ${token.at + 1})`);
        continue;
      }
      if (found.length !== 1) refuse(`expected end of command (line 1 column ${token.at + 1})`);
      const [name] = found;
      const value = match ? (match[2].startsWith('[') ? match[2] : bare(match[2])) : 'yes';
      if (extra.includes(name)) words[name] = value;
      else if (name === 'disabled') off = value === 'yes';
      else {
        const read = fields[name].read(value, this.machine.conf);
        if (read === null) refuse(fields[name].choices ? `input does not match any value of ${name}` : `invalid value for argument ${name}`);
        else props[name] = read;
      }
    }
    return { props, loose, words, off };
  }

  private pick(key: string, text: string | undefined): Item[] {
    const items = this.machine.conf.lists[key];
    if (text === undefined || text === '') return refuse('missing value(s) of argument(s) numbers');
    if (text.startsWith('[')) return this.search(key, text);
    return bare(text).split(',').map((entry) => (/^\d+$/.test(entry) ? items[Number(entry)] : items.find((item) => item.props.name === entry || (key === 'interface bridge port' && item.props.interface === entry))) ?? refuse('no such item'));
  }

  /** `[find interface=ether1 comment~"uplink"]` */
  private search(key: string, text: string): Item[] {
    const [verb, ...tests] = tokens(text.replace(/^\[\s*|\s*\]$/g, ''));
    if (verb?.text !== 'find') return refuse('syntax error (line 1 column 2)');
    return this.where(key, tests);
  }

  private where(key: string, tests: Token[]): Item[] {
    const wanted = tests.filter((token) => token.text !== 'where' && token.text !== 'and').map((token) => /^([\w-]+)(!?=|~)(.*)$/s.exec(token.text) ?? refuse('syntax error (line 1 column 6)'));
    return this.machine.conf.lists[key].filter((item) =>
      wanted.every(([, name, how, raw]) => {
        const value = bare(raw);
        const own = name === 'disabled' ? (item.off ? 'yes' : 'no') : valueOf(key, item, name);
        return how === '~' ? own.includes(value) : (own === value) === (how === '=');
      }),
    );
  }

  // --- Changing --------------------------------------------------------------------------------------------

  private add(key: string, args: Token[]): string[] {
    const { conf } = this.machine;
    const { fields = {} } = MENUS[key];
    const { props, words, off } = this.pairs(key, args, ['place-before', 'copy-from']);
    const missing = Object.keys(fields).filter((name) => fields[name].must && props[name] === undefined);
    if (missing.length > 0) refuse(`missing value(s) of argument(s) ${missing.join(' ')}`);
    const short: Record<string, string> = { 'interface bridge': 'bridge', 'interface vlan': 'vlan', 'interface bonding': 'bonding', 'ip dhcp-server': 'dhcp', 'ip ipsec peer': 'peer' };
    if (fields.name && props.name === undefined) {
      let index = 1;
      while (conf.lists[key].some((item) => item.props.name === `${short[key]}${index}`)) index += 1;
      props.name = `${short[key]}${index}`;
    }
    this.check(key, props, null);
    const item: Item = { id: conf.next, props, off: off === true };
    conf.next += 1;
    const before = words['place-before'] === undefined ? undefined : this.pick(key, words['place-before'])[0];
    if (before) conf.lists[key].splice(conf.lists[key].indexOf(before), 0, item);
    else conf.lists[key].push(item);
    return [];
  }

  private change(key: string, item: Item, props: Record<string, string>): void {
    this.check(key, { ...item.props, ...props }, item);
    const old = item.props.name;
    for (const [name, value] of Object.entries(props)) {
      if (value === '' && name !== 'secret') delete item.props[name];
      else item.props[name] = value;
    }
    if (props.name !== undefined && old !== props.name) {
      if (key.startsWith('interface')) rename(this.machine.conf, old, props.name);
      else for (const [menu, items] of Object.entries(this.machine.conf.lists)) for (const [field, own] of Object.entries(MENUS[menu].fields ?? {})) if (field !== 'name' && own.choices?.(this.machine.conf).includes(props.name)) for (const other of items) if (other.props[field] === old) other.props[field] = props.name;
    }
  }

  private check(key: string, props: Record<string, string>, own: Item | null): void {
    const { conf } = this.machine;
    const others = conf.lists[key].filter((item) => item !== own);
    if (/^interface (ethernet|bridge|vlan|bonding)$/.test(key) && ifaceNames(conf).some((name) => name === props.name && name !== own?.props.name)) refuse('failure: already have interface with such name');
    else if (key !== 'ip service' && props.name !== undefined && others.some((item) => item.props.name === props.name)) refuse(`failure: ${key.split(' ').at(-1)} with such name already exists`);
    if (key === 'ip address' && others.some((item) => item.props.address === props.address && item.props.interface === props.interface)) refuse('failure: already have such address');
    if (key === 'interface bridge port') {
      if (isBridge(conf, props.interface)) refuse('failure: can not add bridge as a port of a bridge');
      if (others.some((item) => item.props.interface === props.interface)) refuse('failure: device already added as bridge port');
      if (others.some((item) => item.props.bridge !== props.bridge)) refuse('failure: this practice router supports ports in one bridge only');
    }
    if (key === 'interface bonding' && conf.lists['interface bridge port'].some((item) => props.slaves.split(',').includes(item.props.interface))) refuse('failure: slave interface is a port of a bridge');
    if (key === 'ip dhcp-server' && others.some((item) => item.props.interface === props.interface)) refuse('failure: can not run two dhcp servers on the same interface');
    if (key === 'ip ipsec policy' && props.tunnel !== 'yes' && !conf.lists['ip ipsec peer'].some((item) => item.props.address?.split('/')[0] === props['dst-address'].split('/')[0])) refuse('failure: in transport mode dst-address must be the address of the peer');
  }

  /** Removing an interface takes away what stood on it. */
  private free(key: string, gone: Item): void {
    if (!/^interface (bridge|vlan|bonding)$/.test(key)) return;
    const { lists } = this.machine.conf;
    for (const menu of ['interface bridge port', 'interface bridge vlan', 'interface vlan', 'ip address', 'interface list member']) lists[menu] = lists[menu].filter((item) => item === gone || (item.props.interface !== gone.props.name && item.props.bridge !== gone.props.name));
  }

  // --- Printing -----------------------------------------------------------------------------------------------

  private sheet(columns: readonly string[], lines: readonly Line[], legend = ''): string[] {
    if (lines.length === 0) return [];
    const flagged = lines.some((line) => line.flags);
    const heads = columns.map((name) => name.toUpperCase());
    const widths = heads.map((head, index) => Math.max(head.length, ...lines.map((line) => String(line.cells[index] ?? '').length)) + 2);
    const digits = String(lines.length - 1).length;
    const flags = Math.max(0, ...lines.map((line) => line.flags?.length ?? 0));
    const row = (start: string, mark: string, cells: readonly (string | number)[]) => `${start.padStart(digits)} ${flagged ? `${pad(mark, flags)} ` : ''}${cells.map((cell, index) => pad(cell, widths[index])).join('')}`.trimEnd();
    return [...(flagged && legend ? [`Flags: ${legend}`] : []), `Columns: ${heads.join(', ')}`, row('#', '', heads), ...lines.flatMap((line, index) => [...(line.comment ? [`${''.padStart(digits)} ;;; ${line.comment}`] : []), row(String(index), line.flags ?? '', line.cells)])];
  }

  private print(key: string, args: Token[]): string[] {
    const { conf } = this.machine;
    const menu: Menu = MENUS[key];
    const words = args.map((token) => token.text);
    const where = words.indexOf('where');
    const options = where < 0 ? words : words.slice(0, where);
    const detail = options.some((option) => /^(det|ter)/.test(option)) || (menu.columns.length === 0 && !menu.live);
    if (menu.single) return Object.keys(menu.fields ?? {}).map((name) => `${name.padStart(24)}: ${conf.single[key][name] ?? menu.fields?.[name].base ?? ''}`);
    if (menu.live) return this.live(key);
    if (key === 'ip route') return this.routes();
    const items = where < 0 ? conf.lists[key] : this.where(key, args.slice(where + 1));
    if (options.includes('count-only')) return [String(items.length)];
    const state = this.machine.world.state();
    const flag = (item: Item) => {
      if (item.off) return 'X';
      const id = idOf(conf, item.props.name);
      if (key.startsWith('interface') && !/port|list/.test(key) && key !== 'interface bridge vlan') return state.isUp(this.machine.id, id) || state.fabric.signal.get(portKey(this.machine.id, id)) === true ? 'R' : '';
      return '';
    };
    const extra = (item: Item, name: string) => (name === 'network' && key === 'ip address' ? addressesOf({ ...conf, lists: { ...conf.lists, 'ip address': [item] } }).map(({ ip, prefix }) => formatIp((ip & (prefix === 0 ? 0 : (0xffffffff << (32 - prefix)) >>> 0)) >>> 0))[0] : name === 'mac-address' ? colons(this.machine.mac).toUpperCase() : valueOf(key, item, name));
    if (!detail) return this.sheet(menu.columns, items.map((item) => ({ flags: flag(item), comment: item.props.comment, cells: menu.columns.map((name) => extra(item, name)) })), key.startsWith('interface') ? 'X - DISABLED; R - RUNNING' : 'X - DISABLED');
    return ['Flags: X - disabled, I - invalid; D - dynamic', ...items.flatMap((item) => {
      const pairs = Object.keys(menu.fields ?? {}).filter((name) => name !== 'comment' && name !== 'default-name' && valueOf(key, item, name) !== '').map((name) => `${name}=${/[\s,]/.test(valueOf(key, item, name)) && name === 'secret' ? `"${valueOf(key, item, name)}"` : valueOf(key, item, name)}`);
      const lines = [''];
      for (const pair of pairs) {
        if (lines[lines.length - 1].length + pair.length > 76) lines.push('');
        lines[lines.length - 1] += `${lines[lines.length - 1] === '' ? '' : ' '}${pair}`;
      }
      const number = String(conf.lists[key].indexOf(item)).padStart(2);
      const start = `${number} ${item.off ? 'X' : ' '}  `;
      return [...(item.props.comment ? [`${start};;; ${item.props.comment}`] : []), ...lines.map((line, index) => (index === 0 && !item.props.comment ? start : '      ') + line), ''];
    })];
  }

  private routes(): string[] {
    const { conf, id, world } = this.machine;
    const state = world.state();
    const table = state.tableOf(id);
    const letter: Record<Route['kind'], string> = { connected: 'DAc', static: 'As', ospf: 'DAo', 'ospf-ext': 'DAo', ebgp: 'DAb', ibgp: 'DAb' };
    const active = table.flatMap((route) => (route.hops.length > 0 ? route.hops : [{ via: null, iface: 'blackhole' }]).map((hop) => ({ kind: letter[route.kind], net: `${formatIp(route.net.network)}/${route.net.prefix}`, gateway: hop.via === null || hop.via === undefined ? nameOf(conf, hop.iface) : formatIp(hop.via), distance: route.distance, still: route.kind === 'static' })));
    const own = conf.lists['ip route'].map((item, index) => {
      const get = (name: string) => valueOf('ip route', item, name);
      const net = get('dst-address').includes('/') ? get('dst-address') : `${get('dst-address')}/32`;
      const used = active.some((route) => route.still && route.net === net && (route.gateway === get('gateway') || get('blackhole') === 'yes'));
      return { index: String(index), flags: item.off ? 'Xs' : used ? 'As' : 'Is', net, gateway: get('blackhole') === 'yes' ? '' : get('gateway'), distance: Number(get('distance')), comment: item.props.comment };
    });
    const rows = [...own, ...active.filter((route) => !route.still).map((route) => ({ index: '', flags: route.kind, net: route.net, gateway: route.gateway, distance: route.distance, comment: undefined }))];
    if (rows.length === 0) return [];
    const width = Math.max(11, ...rows.map((row) => row.net.length)) + 2;
    const second = Math.max(7, ...rows.map((row) => row.gateway.length)) + 2;
    return ['Flags: D - DYNAMIC; X - DISABLED, I - INACTIVE, A - ACTIVE; c - CONNECT, s - STATIC, o - OSPF', 'Columns: DST-ADDRESS, GATEWAY, DISTANCE', `#     ${pad('DST-ADDRESS', width)}${pad('GATEWAY', second)}DISTANCE`, ...rows.flatMap((row) => [...(row.comment ? [`;;; ${row.comment}`] : []), `${pad(row.index, 2)}${pad(row.flags, 4)}${pad(row.net, width)}${pad(row.gateway, second)}${row.distance}`])];
  }

  private live(key: string): string[] {
    const { conf, id, mac, world } = this.machine;
    const state = world.state();
    const box = state.fabric.boxes.get(id);
    const columns = MENUS[key].columns;
    switch (key) {
      case 'interface': {
        const rows = Object.values(box?.ifaces ?? {}).map((iface): Line => {
          const running = state.isUp(id, iface.id) || state.fabric.signal.get(portKey(id, iface.id)) === true;
          const type = { port: 'ether', svi: isBridge(conf, iface.id) ? 'bridge' : 'vlan', sub: 'vlan', bundle: 'bond', loopback: iface.id === 'lo' ? 'loopback' : 'bridge', tunnel: 'tunnel' }[iface.kind];
          return { flags: `${iface.enabled ? '' : 'X'}${running ? 'R' : ''}${iface.member || iface.switching ? 'S' : ''}`, comment: iface.note, cells: [nameOf(conf, iface.id), type, iface.mtu, colons(mac).toUpperCase()] };
        });
        return this.sheet(columns, rows, 'X - DISABLED; R - RUNNING; S - SLAVE');
      }
      case 'interface bridge host': {
        const filtering = (name: string) => conf.lists['interface bridge'].find((item) => item.props.name === name)?.props['vlan-filtering'] === 'yes';
        const rows = state.fabric.learned(id).map(({ vlan, iface, mac: seen }): Line => {
          const bridge = conf.lists['interface bridge port'].find((item) => item.props.interface === nameOf(conf, iface))?.props.bridge ?? '';
          // A bridge that does not look at VLANs has nothing to say about them.
          return { flags: 'D', cells: [colons(seen).toUpperCase(), filtering(bridge) ? vlan : '', nameOf(conf, iface), bridge] };
        });
        return this.sheet(columns, rows, 'D - DYNAMIC');
      }
      case 'ip arp':
        return this.sheet(columns, state.net.hosts.flatMap((host) => {
          const own = state.addressOf(host.id);
          const near = own && Object.values(box?.ifaces ?? {}).find((iface) => iface.ips.length > 0 && state.owners(id, iface.id, own.ip).some((joint) => joint.device === host.id));
          return own && near ? [{ flags: 'DC', cells: [formatIp(own.ip), colons(host.mac).toUpperCase(), nameOf(conf, near.id)] }] : [];
        }), 'D - DYNAMIC; C - COMPLETE');
      case 'ip dhcp-server lease':
        return this.sheet(columns, state.net.hosts.flatMap((host) => {
          const own = state.addressOf(host.id);
          return own?.server === id ? [{ flags: 'D', cells: [formatIp(own.ip), colons(host.mac).toUpperCase(), host.name, box?.pools.find((pool) => own.ip >= pool.first && own.ip <= pool.last)?.name ?? '', 'bound'] }] : [];
        }), 'D - DYNAMIC');
      case 'ip neighbor':
        return this.sheet(columns, [...nearby(this.machine, 'lldp'), ...nearby(this.machine, 'cdp').filter(({ about }) => !about.tells.includes('lldp'))].map(({ port, about }) => ({ cells: [nameOf(conf, port), colons(about.mac).toUpperCase(), about.name, about.model] })));
      case 'ip ipsec active-peers':
        return this.sheet(columns, (box?.tunnels ?? []).filter((tunnel) => state.tunnelOf(id, tunnel.name)?.met).map((tunnel) => ({ cells: [formatIp(tunnel.peer), 'established', '4m12s', formatIp(tunnel.peer)] })));
      case 'ip ipsec installed-sa':
        return (box?.tunnels ?? []).filter((tunnel) => state.tunnelOf(id, tunnel.name)?.up).flatMap((tunnel, index) => {
          const own = Object.values(box?.ifaces ?? {}).find((iface) => iface.ips.some((address) => state.probe(id, tunnel.peer).there.packet.src === address.ip))?.ips[0]?.ip ?? 0;
          const [proposal] = tunnel.esp.proposals;
          const line = (from: Ip, to: Ip, spi: string) => ` spi=${spi} src-address=${formatIp(from)} dst-address=${formatIp(to)} state=mature auth-algorithm=${proposal.hash} enc-algorithm=${proposal.enc.replace('aes', 'aes-cbc ')}`;
          return [...(index === 0 ? ['Flags: H - hw-aead, A - AH, E - ESP'] : []), `${index * 2}  E${line(tunnel.peer, own, '0x7B31A4C')}`, `${index * 2 + 1}  E${line(own, tunnel.peer, '0xC5520E1')}`];
        });
      case 'log':
        return [' 2026-12-29 09:12:40 system,info,account user admin logged in via local', ...(box?.tunnels ?? []).flatMap((tunnel) => {
          const own = state.tunnelOf(id, tunnel.name);
          const say = (topic: string, words: string) => ` 2026-12-29 09:12:44 ${topic} ${words}`;
          const peer = `peer: ${tunnel.name} ${formatIp(tunnel.peer)}`;
          return own?.up ? [say('ipsec,info', `${peer} peer authorized`), say('ipsec,info', `${peer} installed SA`)] : TROUBLE[own?.why ?? 'no-answer'].map((words) => say(words === 'peer authorized' ? 'ipsec,info' : 'ipsec,error', `${peer} ${words}`));
        })];
      case 'routing ospf interface':
        return this.sheet(columns, Object.entries(box?.ospf?.ifaces ?? {}).map(([name, ospf]) => {
          const near = (state.neighbors.get(id) ?? []).find((entry) => entry.iface === name);
          const instance = conf.lists['routing ospf area'].find((area) => (parseIp(valueOf('routing ospf area', area, 'area-id')) ?? 0) === ospf.area);
          return { flags: 'D', cells: [`${formatIp(box?.ifaces[name]?.ips[0]?.ip ?? 0)}%${nameOf(conf, name)}`, instance?.props.name ?? '', !state.isUp(id, name) ? 'down' : ospf.passive ? 'passive' : ospf.type === 'p2p' ? 'ptp' : near?.role === 'DR' ? 'bdr' : 'dr', ospf.type === 'p2p' ? 'ptp' : 'broadcast', ospf.cost] };
        }), 'D - DYNAMIC');
      case 'routing ospf neighbor':
        return ['Flags: V - virtual; D - dynamic', ...(state.neighbors.get(id) ?? []).flatMap((entry, index) => [`${index}  D instance=${conf.lists['routing ospf instance'][0]?.props.name ?? ''} area=${conf.lists['routing ospf area'][0]?.props.name ?? ''} address=${formatIp(entry.ip)} router-id=${formatIp(entry.routerId)}`, `     state="${entry.state}" state-changes=${entry.state === 'Full' ? 6 : 24} adjacency=${entry.state === 'Full' ? '14m22s' : '0s'} timeout=${30 + (entry.ip % 9)}s`, ''])];
      default:
        return ['                  uptime: 2w3d4h12m', '                 version: 7.16.2 (stable)', '            architecture: arm64', `              board-name: ${this.machine.model.name}`, '                cpu-load: 2%'];
    }
  }

  // --- Ping ------------------------------------------------------------------------------------------------------

  private target(args: Token[]): { ip: Ip; count: number; source?: Ip } {
    let [ip, count, source]: [Ip | null, number, Ip | undefined] = [null, 4, undefined];
    for (const token of args) {
      const [name, value] = token.text.includes('=') ? token.text.split('=') : ['address', token.text];
      if (name === 'address') ip = parseIp(value) ?? refuse('invalid value for argument address:\n    invalid value of mac-address, mac address required\n    while resolving ip-address: could not get answer from dns server'.split('\n')[0]);
      else if (name === 'count') count = Math.min(5, Math.max(1, Number(value) || 1));
      else if (name === 'src-address') source = parseIp(value) ?? refuse('invalid value for argument src-address');
      else refuse(`expected end of command (line 1 column ${token.at + 1})`);
    }
    return { ip: ip ?? refuse('missing value(s) of argument(s) address'), count, source };
  }

  private ping(args: Token[]): string[] {
    const { ip, count, source } = this.target(args);
    const probe = this.machine.world.state().probe(this.machine.id, ip, { source });
    const echo = echoOf(probe);
    const at = this.machine.world.state().fabric.boxes.get(probe.at);
    const router = formatIp(Object.values(at?.ifaces ?? {}).find((iface) => iface.ips.length > 0)?.ips[0].ip ?? 0);
    const row = (seq: number) => {
      if (echo === 'reply') return `${String(seq).padStart(5)} ${pad(formatIp(ip), 40)}${pad(56, 5)}${pad(64 - Math.max(0, probe.there.hops.length - 2), 4)}${pad(`${612 + seq * 9}us`, 11)}`.trimEnd();
      if (echo === 'local-unreachable') return `${String(seq).padStart(5)} ${pad('', 60)}no route to host`;
      if (['net-unreachable', 'host-unreachable', 'own-unreachable'].includes(echo)) return `${String(seq).padStart(5)} ${pad(echo === 'own-unreachable' ? formatIp(probe.there.packet.src) : router, 40)}${pad(84, 5)}${pad(64, 4)}${pad('1ms', 11)}${echo === 'net-unreachable' ? 'net unreachable' : 'host unreachable'}`;
      return `${String(seq).padStart(5)} ${pad(formatIp(ip), 60)}${echo === 'expired' ? 'TTL exceeded' : 'timeout'}`;
    };
    const ok = echo === 'reply';
    return ['  SEQ HOST                                    SIZE TTL TIME       STATUS', ...Array.from({ length: count }, (_, seq) => row(seq)), `    sent=${count} received=${ok ? count : 0} packet-loss=${ok ? 0 : 100}%${ok ? ' min-rtt=612us avg-rtt=625us max-rtt=639us' : ''}`];
  }

  private trace(args: Token[]): string[] {
    const { ip } = this.target(args);
    const state = this.machine.world.state();
    const probe = state.probe(this.machine.id, ip);
    const way = stops(state, probe, ip);
    return ['ADDRESS          LOSS  SENT  LAST     AVG  BEST  WORST', ...way.map((stop, index) => `${pad(stop.ip, 17)}0%    1     ${pad(`${delay(index, 0)}ms`, 9)}${pad(delay(index, 0), 5)}${pad(delay(index, 0), 6)}${delay(index, 0)}`), ...(probe.ok ? [] : [`${pad('', 17)}100%  1     timeout`])];
  }

  // --- Help ---------------------------------------------------------------------------------------------------------

  private options(line: string): { found: Suggestion[]; open: string } {
    const list = tokens(line);
    const open = line === '' || /\s$/.test(line) ? '' : (list.at(-1)?.text ?? '');
    const done = line.slice(0, line.length - open.length);
    const before = this.locate(done);
    const inside = before.verb ? before : this.locate(done + open.slice(0, open.lastIndexOf('/') + 1));
    if (before.bad || inside.bad) return { found: [], open };
    const { conf } = this.machine;
    if (!before.verb) {
      const start = open.slice(open.lastIndexOf('/') + 1);
      const verbs = this.verbsAt(inside.path);
      const words = [...below(inside.path).map((word) => ({ word, help: MENUS[[...inside.path, word].join(' ')]?.help ?? HELP[word] ?? '', literal: true })), ...Object.entries(verbs).map(([word, help]) => ({ word, help, literal: true }))];
      return { found: words.filter(({ word }) => word.startsWith(start)).sort((a, b) => (a.word < b.word ? -1 : 1)), open: start };
    }
    const key = before.path.join(' ');
    const fields = MENUS[key]?.fields ?? {};
    const value = /^([\w-]+)=(.*)$/s.exec(open);
    if (value) {
      const [, name, typed] = value;
      const start = typed.slice(typed.lastIndexOf(',') + 1).replace(/^!/, '');
      return { found: (fields[name]?.choices?.(conf) ?? []).filter((entry) => entry.startsWith(start)).map((word) => ({ word, help: '', literal: true })), open: start };
    }
    if (!['add', 'set'].includes(before.verb)) {
      const names = before.verb === 'print' ? ['detail', 'where', 'count-only'] : before.verb === 'ping' ? ['address=', 'count=', 'src-address='] : (conf.lists[key] ?? []).flatMap((item) => item.props.name ?? []);
      return { found: names.filter((name) => name.startsWith(open)).map((word) => ({ word, help: '', literal: true })), open };
    }
    const used = before.args.map((token) => token.text.split('=')[0]);
    return { found: [...Object.entries(fields).filter(([name]) => name !== 'default-name').map(([name, own]) => ({ word: `${name}=`, help: own.help, literal: true })), { word: 'disabled=', help: 'Whether the item is out of use', literal: true }, ...(before.verb === 'add' && MENUS[key].ordered ? [{ word: 'place-before=', help: 'Item number before which to insert', literal: true }] : [])].filter(({ word }) => word.startsWith(open) && !used.includes(word.slice(0, -1))), open };
  }

  help(line: string): string[] {
    if (this.question) return [];
    const { found } = this.options(line);
    return found.length > 0 ? listHelp(found, '') : [];
  }

  complete(line: string): { line: string; options: string[] } {
    if (this.question) return { line, options: [] };
    const { found, open } = this.options(line);
    const words = found.map(({ word }) => word);
    if (words.length === 0) return { line, options: [] };
    const base = line.slice(0, line.length - open.length);
    if (words.length === 1) return { line: `${base}${words[0]}${words[0].endsWith('=') ? '' : ' '}`, options: [] };
    let shared = words[0];
    for (const word of words) while (!word.startsWith(shared)) shared = shared.slice(0, -1);
    return { line: shared.length > open.length ? base + shared : line, options: words };
  }
}
