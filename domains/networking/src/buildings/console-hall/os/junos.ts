import { formatIp, parseIp, type Ip } from '../../../sim/addr';
import { address, delay, echoOf, filter, lead, listHelp, number, pipe, stops, type Console, type Machine, type Model, type Tells, type World } from '../cli/console';
import { commands, finish, parse, split, suggest, type Command, type Kind, type Suggestion, type Table } from '../cli/grammar';
import type { Box } from '../net/model';
import { at, braces, compare, drop, follow, mean, problems, put, SCHEMA, sets, str, type Node, type Schema, type Step, type Tree } from './junos-conf';
import * as show from './junos-show';

/** Juniper Junos: edits go into a candidate, and nothing happens until somebody commits it. */

type Row = Table<JunosConsole>;

const OPERATE: Row = {
  configure: (c) => c.edit(),
  'configure exclusive': (c) => c.edit(),
  'configure private': (c) => c.edit(),
  edit: (c) => c.edit(),
  exit: () => [],
  quit: () => [],
  'show version': (c) => show.version(c.view),
  'show configuration': (c) => braces(c.machine.active, SCHEMA),
  'show interfaces terse': (c) => show.terse(c.view),
  'show interfaces terse <iface:iface>': (c, a) => show.terse(c.view, a.str('iface')),
  'show interfaces <iface:iface>': (c, a) => show.oneInterface(c.view, a.str('iface')),
  'show interfaces <iface:iface> terse': (c, a) => show.terse(c.view, a.str('iface')),
  'show interfaces descriptions': (c) => ['Interface       Admin Link Description', ...show.terse(c.view).slice(1).flatMap((line) => { const [name, admin, link] = line.split(/\s+/); const note = str(c.machine.active, 'interfaces', name, 'description'); return note ? [`${name.padEnd(16)}${admin.padEnd(6)}${link.padEnd(5)}${note}`] : []; })],
  'show vlans': (c) => show.vlans(c.view),
  'show ethernet-switching table': (c) => show.macTable(c.view),
  'show lacp interfaces': (c) => show.lacp(c.view),
  'show lldp neighbors': (c) => show.lldp(c.view),
  'show route': (c) => show.routes(c.view),
  'show route <ip:ip>': (c, a) => show.routes(c.view, a.num('ip')),
  'show route advertising-protocol bgp <ip:ip>': (c, a) => show.bgpPaths(c.view, a.num('ip'), true),
  'show route receive-protocol bgp <ip:ip>': (c, a) => show.bgpPaths(c.view, a.num('ip'), false),
  'show ospf neighbor': (c) => show.ospfNeighbors(c.view),
  'show ospf interface': (c) => show.ospfInterfaces(c.view, false),
  'show ospf interface detail': (c) => show.ospfInterfaces(c.view, true),
  'show bgp summary': (c) => show.bgpSummary(c.view),
  'show vrrp': (c) => show.vrrp(c.view),
  'show spanning-tree bridge': (c) => show.bridge(c.view),
  'show spanning-tree interface': (c) => show.bridgePorts(c.view),
  'show dhcp server binding': (c) => show.leases(c.view),
  'show system commit': (c) => c.machine.history.map((_, index) => `${index}   2026-12-29 ${String(9 - Math.min(index, 9)).padStart(2, '0')}:12:44 +07 by admin via cli`),
  'show | compare': () => ['error: syntax error: compare is a filter of configuration mode'],
  'ping <ip:ip>': (c, a) => c.ping(a.num('ip'), 5),
  'ping <ip:ip> count <n:count>': (c, a) => c.ping(a.num('ip'), a.num('n')),
  'ping <ip:ip> source <from:ip>': (c, a) => c.ping(a.num('ip'), 5, a.num('from')),
  'ping <ip:ip> source <from:ip> count <n:count>': (c, a) => c.ping(a.num('ip'), a.num('n'), a.num('from')),
  'ping <ip:ip> rapid': (c, a) => c.ping(a.num('ip'), 5),
  'traceroute <ip:ip>': (c, a) => c.trace(a.num('ip')),
  'request system reboot': (c) => {
    c.ask('Reboot the system ? [yes,no] (no) ', (answer) => {
      if (!/^y/i.test(answer)) return [];
      c.machine.restart();
      return ['', '*** The device restarts. The committed configuration is still there ***', ''];
    });
  },
};

const HELP: Record<string, string> = {
  configure: 'Manipulate software configuration information', show: 'Show system information', ping: 'Ping remote target', traceroute: 'Trace route to remote host', request: 'Make system-level requests', exit: 'Exit the management session', quit: 'Exit the management session', configuration: 'Show current configuration', interfaces: 'Show interface information', terse: 'Display terse output', route: 'Show routing table information', ospf: 'Show standard OSPF information', bgp: 'Show Border Gateway Protocol information', vlans: 'Show VLAN information', vrrp: 'Show Virtual Router Redundancy Protocol information', lacp: 'Show Link Aggregation Control Protocol information', lldp: 'Show Link Layer Discovery Protocol information', 'spanning-tree': 'Show Spanning Tree Protocol information', version: 'Show software process revision levels',
};

const VERBS: readonly (readonly [string, string])[] = [['commit', 'Commit current set of changes'], ['delete', 'Delete a data element'], ['edit', 'Edit a sub-element'], ['exit', 'Exit from this level'], ['quit', 'Quit from this level'], ['rollback', 'Roll back to previous committed configuration'], ['run', 'Run an operational-mode command'], ['set', 'Set a parameter'], ['show', 'Show a parameter'], ['top', 'Exit to top level of configuration'], ['up', 'Exit one level of configuration']];

const CHECK_FAILED = 'error: configuration check-out failed';

export class JunosMachine implements Machine {
  active: Tree;
  candidate: Tree;
  /** Earlier configurations, the active one first. */
  history: Tree[];
  /** Set while a `commit confirmed` waits for the second commit. */
  waiting: { minutes: number; back: Tree } | null = null;

  constructor(
    readonly id: string,
    readonly model: Model,
    readonly mac: string,
    readonly world: World,
  ) {
    this.active = {};
    this.candidate = {};
    this.history = [{}];
  }

  get name(): string {
    return str(this.active, 'system', 'host-name') ?? '';
  }
  get tells(): Tells[] {
    return at(this.active, ['protocols', 'lldp']) === undefined ? [] : ['lldp'];
  }
  /** What is committed is also on the disk, unless it still waits to be confirmed. */
  get saved(): boolean {
    return this.waiting === null;
  }
  get changed(): boolean {
    return JSON.stringify(this.active) !== JSON.stringify(this.candidate);
  }
  box = (): Box => mean(this.active, this.model, this.id, this.mac);
  savedBox = (): Box => mean(this.waiting?.back ?? this.active, this.model, this.id, this.mac);
  text = (): string[] => braces(this.active, SCHEMA);
  activate(): void {
    this.active = structuredClone(this.candidate);
    this.history = [this.active, ...this.history].slice(0, 50);
  }
  restart(): void {
    if (this.waiting) this.active = this.waiting.back;
    this.waiting = null;
    this.candidate = structuredClone(this.active);
  }
  open(): JunosConsole {
    return new JunosConsole(this);
  }
}

export class JunosConsole implements Console {
  private editing = false;
  private path: Step[] = [];
  private question: { text: string; then: (answer: string) => string[] } | null = null;
  private readonly rows: Command<JunosConsole>[];

  constructor(readonly machine: JunosMachine) {
    const iface: Kind = {
      label: '<interface-name>',
      help: 'Name of physical or logical interface',
      read: (words, index) => (/^((ge|xe|et)-\d+\/\d+\/\d+|ae\d+|irb|lo0)(\.\d+)?$/.test(words[index]) ? { value: words[index].replace(/^((ge|xe|et|ae|lo).*)\.0$/, '$1'), used: 1 } : null),
      names: () => machine.model.ports.map((port) => port.name),
    };
    this.rows = commands({ ip: address('<host>', 'Hostname or address of remote host'), iface, count: number(1, 2000, 'Number of ping requests to send') }, OPERATE);
  }

  get view(): show.JunosView {
    const { id, mac, model, world, active } = this.machine;
    return { id, mac, model, world, tree: active };
  }

  private get words(): string[] {
    return this.path.map((step) => step.word);
  }

  get prompt(): string {
    if (this.question) return this.question.text;
    const user = `admin${this.machine.name ? `@${this.machine.name}` : ''}`;
    return this.editing ? `[edit${this.words.map((word) => ` ${word}`).join('')}]\n${user}# ` : `${user}> `;
  }

  ask(text: string, then: (answer: string) => string[]): void {
    this.question = { text, then };
  }

  edit(): string[] {
    this.editing = true;
    this.path = [];
    return ['Entering configuration mode', ...(this.machine.changed ? ['The configuration has been changed but not committed'] : [])];
  }

  home(): string[] {
    if (this.question) return ['no'];
    if (!this.editing) return ['configure'];
    return this.path.length > 0 ? ['top'] : [];
  }

  ping(ip: Ip, count: number, source?: Ip): string[] {
    const probe = this.machine.world.state().probe(this.machine.id, ip, { source });
    const echo = echoOf(probe);
    const target = formatIp(ip);
    const turns = Array.from({ length: Math.min(count, 5) }, (_, index) => index);
    const head = `PING ${target} (${target}): 56 data bytes`;
    if (echo === 'local-unreachable') return [head, ...turns.map(() => 'ping: sendto: No route to host'), '', `--- ${target} ping statistics ---`, `${turns.length} packets transmitted, 0 packets received, 100% packet loss`];
    const line = { reply: (n: number) => [`64 bytes from ${target}: icmp_seq=${n} ttl=${64 - Math.max(0, probe.there.hops.length - 2)} time=0.${612 + n * 7} ms`], 'net-unreachable': () => [`36 bytes from ${this.router(probe.at)}: Destination Net Unreachable`], 'host-unreachable': () => [`36 bytes from ${this.router(probe.at)}: Destination Host Unreachable`], prohibited: () => [], expired: () => ['36 bytes from the network: Time to live exceeded'], silence: () => [], 'own-unreachable': () => [] }[echo];
    const ok = echo === 'reply';
    return [head, ...turns.flatMap(line), '', `--- ${target} ping statistics ---`, `${turns.length} packets transmitted, ${ok ? turns.length : 0} packets received, ${ok ? 0 : 100}% packet loss`, ...(ok ? ['round-trip min/avg/max/stddev = 0.612/0.626/0.640/0.010 ms'] : [])];
  }

  private router(device: string): string {
    const box = this.machine.world.state().fabric.boxes.get(device);
    return formatIp(Object.values(box?.ifaces ?? {}).find((iface) => iface.ips.length > 0)?.ips[0].ip ?? 0);
  }

  trace(ip: Ip): string[] {
    const state = this.machine.world.state();
    const probe = state.probe(this.machine.id, ip);
    const way = stops(state, probe, ip);
    return [`traceroute to ${formatIp(ip)} (${formatIp(ip)}), 30 hops max, 52 byte packets`, ...way.map((stop, index) => `${lead(index + 1, 2)}  ${stop.ip} (${stop.ip})  ${[0, 1, 2].map((turn) => `${delay(index, turn)}.112 ms`).join('  ')}`), ...(probe.ok ? [] : [`${lead(way.length + 1, 2)}  * * *`, `${lead(way.length + 2, 2)}  * * *`])];
  }

  // --- Reading a line ------------------------------------------------------------------------------------

  run(line: string): string[] {
    if (this.question) {
      const { then } = this.question;
      this.question = null;
      return then(line.trim());
    }
    if (line.trim() === '' || line.trim().startsWith('#')) return [];
    return this.editing ? this.configure(line) : this.operate(line, line.length - line.trimStart().length + this.prompt.length);
  }

  private operate(line: string, shift: number): string[] {
    const { command, filters } = pipe(line.trim());
    const long = /^(sh|sho|show)\s+(conf\S*)\s+(.+)$/.exec(command);
    let out: string[];
    if (long && 'configuration'.startsWith(long[2])) {
      const way = follow(split(long[3]).map((word) => word.text));
      if (!way.ok) return this.syntax(shift + command.indexOf(long[3]));
      return this.print(this.machine.active, way.steps, filters);
    }
    const parsed = parse(this.rows, command);
    if (!parsed.ok) {
      if (parsed.why === 'incomplete') return [`${' '.repeat(shift + parsed.at)}^`, 'syntax error, expecting <command>.'];
      return [`${' '.repeat(shift + parsed.at)}^`, parsed.why === 'ambiguous' ? `'${parsed.word}' is ambiguous.` : parsed.index === 0 ? 'unknown command.' : 'syntax error.'];
    }
    if (command.startsWith('sh') && parsed.command.parts.join(' ') === 'show configuration') return this.print(this.machine.active, [], filters);
    out = parsed.command.run(this, parsed.args) ?? [];
    for (const part of filters) out = filter(out, part) ?? ['error: unknown filter'];
    return out;
  }

  private syntax(column: number, text = 'syntax error.'): string[] {
    return [`${' '.repeat(column)}^`, text];
  }

  private print(tree: Tree, steps: readonly Step[], filters: readonly string[]): string[] {
    const path = steps.map((step) => step.word);
    const node = at(tree, path);
    if (node === undefined) return [];
    const schema = steps.length > 0 ? steps[steps.length - 1].schema : SCHEMA;
    let out = filters.some((part) => /^display\s+set$/.test(part.trim())) ? sets(node, path) : this.block(node, schema, path);
    for (const part of filters) if (!/^display\s+set$/.test(part.trim())) out = filter(out, part) ?? ['error: unknown filter'];
    return out;
  }

  private block(node: Node, schema: Schema | undefined, path: readonly string[]): string[] {
    if (typeof node !== 'object' || Array.isArray(node)) return [`${path.at(-1)} ${Array.isArray(node) ? (node.length > 1 ? `[ ${node.join(' ')} ]` : node[0]) : node === true ? '' : node}`.trimEnd() + ';'];
    if (!schema) return [];
    // A list with a word in front, such as `unit`, prints that word again.
    if (schema.kind === 'named') return braces({ [path[path.length - 1]]: node }, { kind: 'box', help: '', kids: { [path[path.length - 1]]: schema } });
    return braces(node, schema);
  }

  private configure(line: string): string[] {
    const { machine } = this;
    const { command, filters } = pipe(line.trim());
    const words = split(command);
    const last = this.prompt.split('\n').at(-1) ?? '';
    const shift = last.length + line.length - line.trimStart().length;
    const typed = words[0].text;
    const verbs = VERBS.filter(([verb]) => verb === typed).length > 0 ? [typed] : VERBS.map(([verb]) => verb).filter((verb) => verb.startsWith(typed));
    if (verbs.length !== 1) return this.syntax(shift, verbs.length > 1 ? `'${typed}' is ambiguous.` : 'unknown command.');
    const [verb] = verbs;
    const args = words.slice(1);
    const here = this.path.at(-1)?.schema ?? SCHEMA;
    const way = () => follow(args.map((word) => word.text), here);
    const wrong = (index: number) => this.syntax(shift + (args[index]?.at ?? command.length));

    switch (verb) {
      case 'set': {
        const found = way();
        if (!found.ok) return wrong(found.index);
        const next = structuredClone(machine.candidate);
        if (args.length === 0 || !put(next, [...this.path, ...found.steps])) return [`${' '.repeat(shift + command.length + 1)}^`, 'missing argument.'];
        machine.candidate = next;
        return [];
      }
      case 'delete': {
        const found = way();
        if (!found.ok) return wrong(found.index);
        if (args.length === 0) {
          this.ask('This will delete the entire configuration\nDelete everything under this level? [yes,no] (no) ', (answer) => {
            if (!/^y/i.test(answer)) return [];
            if (this.path.length === 0) machine.candidate = {};
            else drop(machine.candidate, this.path);
            return [];
          });
          return [];
        }
        return drop(machine.candidate, [...this.path, ...found.steps]) ? [] : ['warning: statement not found'];
      }
      case 'show': {
        const compared = filters.find((part) => /^comp/.test(part.trim()));
        if (compared !== undefined) {
          const back = /rollback\s+(\d+)/.exec(compared);
          const before = back ? (machine.history[Number(back[1])] ?? {}) : machine.active;
          const node = (tree: Tree) => { const own = at(tree, this.words); return typeof own === 'object' && !Array.isArray(own) ? own : {}; };
          return compare(node(before), node(machine.candidate), here, this.words);
        }
        const found = way();
        if (!found.ok) return wrong(found.index);
        return this.print(machine.candidate, [...this.path, ...found.steps], filters);
      }
      case 'edit': {
        const found = way();
        if (!found.ok) return wrong(found.index);
        const end = found.steps.at(-1)?.schema;
        if (args.length === 0 || !end || !['box', 'open'].includes(end.kind)) return this.syntax(shift + command.length);
        this.path = [...this.path, ...found.steps];
        return [];
      }
      case 'up':
        return this.up();
      case 'top': {
        const { path } = this;
        this.path = [];
        if (args.length === 0) return [];
        // `top set …` works from the top and stays where it was.
        const out = this.configure(command.slice(args[0].at) + filters.map((part) => ` | ${part}`).join(''));
        this.path = path;
        return out;
      }
      case 'exit':
      case 'quit':
        return this.path.length > 0 && !/^conf/.test(args[0]?.text ?? '') ? this.up(true) : this.leave();
      case 'run':
        return args.length === 0 ? this.syntax(shift + command.length) : this.operate(line.trim().slice(args[0].at), shift + args[0].at);
      case 'rollback': {
        const index = Number(args[0]?.text ?? 0);
        const old = machine.history[index];
        if (!old) return [`error: rollback ${args[0]?.text} does not exist`];
        machine.candidate = structuredClone(old);
        return ['load complete'];
      }
      case 'commit':
        return this.commit(args.map((word) => word.text));
      default:
        return this.syntax(shift, 'unknown command.');
    }
  }

  /** One statement up. A name and the word in front of it are one step. */
  private up(all = false): string[] {
    if (all) this.path = [];
    else {
      this.path = this.path.slice(0, -1);
      if (this.path.at(-1)?.schema?.kind === 'named') this.path = this.path.slice(0, -1);
    }
    return [];
  }

  private leave(): string[] {
    const go = () => {
      this.editing = false;
      this.path = [];
      return ['Exiting configuration mode'];
    };
    if (!this.machine.changed) return go();
    this.ask('The configuration has been changed but not committed\nExit with uncommitted changes? [yes,no] (yes) ', (answer) => (/^n/i.test(answer) ? [] : go()));
    return [];
  }

  private commit(words: string[]): string[] {
    const { machine } = this;
    const found = problems(machine.candidate, machine.model);
    if (found.length > 0) return [...found, CHECK_FAILED];
    const [option] = words;
    if (option === 'check') return ['configuration check succeeds'];
    if (option === 'confirmed') {
      const minutes = Number(words[1] ?? 10);
      if (!(minutes >= 1 && minutes <= 65535)) return ['error: invalid value for minutes'];
      machine.waiting = { minutes, back: machine.waiting?.back ?? machine.active };
      machine.activate();
      return [`commit confirmed will be automatically rolled back in ${minutes} minutes unless confirmed`, 'commit complete', '', `# commit confirmed will be rolled back in ${minutes} minutes`];
    }
    if (option !== undefined && option !== 'and-quit' && option !== 'comment') return ['syntax error.'];
    machine.waiting = null;
    machine.activate();
    if (option !== 'and-quit') return ['commit complete'];
    this.editing = false;
    this.path = [];
    return ['commit complete', 'Exiting configuration mode'];
  }

  // --- Help -------------------------------------------------------------------------------------------------

  private options(line: string): { found: Suggestion[]; text: string } {
    if (!this.editing) return { found: suggest(this.rows, line, HELP), text: line };
    const words = split(line);
    const open = /\s$/.test(line) || line === '';
    if (words.length === 0 || (words.length === 1 && !open)) {
      const start = words[0]?.text ?? '';
      return { found: VERBS.filter(([verb]) => verb.startsWith(start)).map(([word, help]) => ({ word, help, literal: true })), text: line };
    }
    const verb = VERBS.map(([name]) => name).filter((name) => name.startsWith(words[0].text))[0];
    if (verb === 'run') return { found: suggest(this.rows, line.slice(words[1]?.at ?? line.length), HELP), text: line };
    if (verb === 'commit') return { found: [['check', 'Check correctness of syntax; do not apply changes'], ['confirmed', 'Automatically rollback if not confirmed'], ['and-quit', 'Quit configuration mode if commit succeeds']].filter(([word]) => open || word.startsWith(words[1]?.text ?? '')).map(([word, help]) => ({ word, help, literal: true })), text: line };
    if (!['set', 'delete', 'edit', 'show'].includes(verb)) return { found: [], text: line };
    const args = words.slice(1).map((word) => word.text);
    const start = open ? '' : (args.pop() ?? '');
    const way = follow(args, this.path.at(-1)?.schema ?? SCHEMA);
    if (!way.ok) return { found: [], text: line };
    return { found: this.next(way.schema, start, [...this.words, ...way.steps.map((step) => step.word)]), text: line };
  }

  private next(schema: Schema | undefined, start: string, path: readonly string[]): Suggestion[] {
    if (!schema || schema.kind === 'flag') return [{ word: '<[Enter]>', help: 'Execute this command', literal: false }];
    const starts = (word: string) => word.startsWith(start);
    if (schema.kind === 'box') return Object.entries(schema.kids).filter(([word]) => starts(word)).map(([word, own]) => ({ word, help: own.help, literal: true }));
    if (schema.kind === 'value' || schema.kind === 'values') return schema.choices ? schema.choices.filter(starts).map((word) => ({ word, help: '', literal: true })) : start === '' ? [{ word: schema.label, help: schema.help, literal: false }] : [];
    const node = at(this.machine.candidate, path);
    const known = typeof node === 'object' && !Array.isArray(node) ? Object.keys(node) : [];
    const ports = path.length === 1 && path[0] === 'interfaces' ? this.machine.model.ports.map((port) => port.name) : [];
    return [...(start === '' ? [{ word: schema.label, help: schema.help, literal: false }] : []), ...[...new Set([...known, ...ports])].filter(starts).map((word) => ({ word, help: '', literal: true }))];
  }

  help(line: string): string[] {
    if (this.question) return [];
    const { found } = this.options(line);
    return found.length > 0 ? ['Possible completions:', ...listHelp(found)] : ['syntax error.'];
  }

  complete(line: string): { line: string; options: string[] } {
    if (this.question) return { line, options: [] };
    return finish(line, this.options(line).found.flatMap((entry) => (entry.literal ? [entry.word] : [])));
  }
}

export const isAddress = (text: string): boolean => parseIp(text) !== null;
