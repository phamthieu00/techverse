/**
 * A small nftables: tables with a family, base chains with a hook, a priority
 * and a policy, and rules made of matches and a verdict. The text that `nft`
 * prints and the decision about a packet come from the same rule.
 *
 * As in the kernel, `drop` ends everything at once, while `accept` ends only
 * the current base chain: the next one on the same hook still has its say.
 */

export type Family = 'ip' | 'ip6' | 'inet';
export type Hook = 'input' | 'forward';
export type Verdict = 'accept' | 'drop';

export interface Packet {
  version: 4 | 6;
  iif: string;
  /** Set for forwarded packets. */
  oif?: string;
  saddr: string;
  daddr?: string;
  proto: 'tcp' | 'icmp' | 'ipv6-icmp';
  dport?: number;
  /** The destination port before DNAT, which conntrack remembers. */
  originalDport?: number;
  icmpType?: string;
  state: 'new' | 'established' | 'untracked';
}

export type Match =
  | { on: 'ct'; states: string[] }
  | { on: 'iifname' | 'oifname'; name: string; not?: boolean }
  | { on: 'saddr'; prefix: string; not?: boolean }
  | { on: 'daddr'; address: string }
  | { on: 'dport'; ports: number[] }
  | { on: 'original-dport'; port: number }
  | { on: 'l4proto'; protos: string[] }
  | { on: 'icmpv6'; types: string[] };

export interface Rule {
  match: Match[];
  verdict: Verdict;
  counter?: boolean;
}

export interface Chain {
  name: string;
  hook: Hook;
  /** 0 is `filter`. */
  priority: number;
  policy: Verdict;
  rules: Rule[];
}

export interface Table {
  family: Family;
  name: string;
  chains: Chain[];
}

const ipv4 = (address: string) => address.split('.').reduce((value, part) => value * 256 + Number(part), 0);

/** IPv6 prefixes here end on a group boundary, which is all the scenarios need. */
export function within(address: string, prefix: string): boolean {
  const [base = '', bits = ''] = prefix.split('/');
  if (address.includes(':') !== base.includes(':')) return false;
  if (base.includes(':')) return address.startsWith(base.replace(/::$/, ':'));
  const size = 2 ** (32 - Number(bits || 32));
  return Math.floor(ipv4(address) / size) === Math.floor(ipv4(base) / size);
}

function matches(match: Match, packet: Packet): boolean {
  switch (match.on) {
    case 'ct':
      return match.states.includes(packet.state);
    case 'iifname':
      return (packet.iif === match.name) !== (match.not === true);
    case 'oifname':
      return (packet.oif === match.name) !== (match.not === true);
    case 'saddr':
      // `ip saddr` and `ip6 saddr` carry an implicit check of the version, also with !=.
      return (packet.version === 6) === match.prefix.includes(':') && within(packet.saddr, match.prefix) !== (match.not === true);
    case 'daddr':
      return packet.daddr === match.address;
    case 'dport':
      return packet.proto === 'tcp' && packet.dport !== undefined && match.ports.includes(packet.dport);
    case 'original-dport':
      return packet.originalDport === match.port;
    case 'l4proto':
      return match.protos.includes(packet.proto);
    case 'icmpv6':
      return packet.proto === 'ipv6-icmp' && packet.icmpType !== undefined && match.types.includes(packet.icmpType);
  }
}

const list = (items: (string | number)[]) => (items.length === 1 ? String(items[0]) : `{ ${items.join(', ')} }`);

function matchText(match: Match): string {
  switch (match.on) {
    case 'ct':
      return `ct state ${match.states.join(',')}`;
    case 'iifname':
    case 'oifname':
      return `${match.on} ${match.not ? '!= ' : ''}"${match.name}"`;
    case 'saddr':
      return `${match.prefix.includes(':') ? 'ip6' : 'ip'} saddr ${match.not ? '!= ' : ''}${match.prefix}`;
    case 'daddr':
      return `ip daddr ${match.address}`;
    case 'dport':
      return `tcp dport ${list(match.ports)}`;
    case 'original-dport':
      // `ct original` also matches answers, by the tuple of their connection: hence the direction.
      return `ct direction original ct original proto-dst ${match.port}`;
    case 'l4proto':
      return `meta l4proto ${list(match.protos)}`;
    case 'icmpv6':
      return `icmpv6 type ${list(match.types)}`;
  }
}

export const ruleText = (rule: Rule, packets?: number): string =>
  [...rule.match.map(matchText), ...(rule.counter ? [packets === undefined ? 'counter' : `counter packets ${packets} bytes ${packets * 60}`] : []), rule.verdict].join(' ');

const priorityText = (priority: number) => (priority === 0 ? 'filter' : `filter ${priority > 0 ? '+' : '-'} ${Math.abs(priority)}`);

/** `nft list table`: `packets` holds the counters, by rule text. */
export function tableText(table: Table, packets?: (rule: Rule) => number): string[] {
  return [
    `table ${table.family} ${table.name} {`,
    ...table.chains.flatMap((chain) => [
      `  chain ${chain.name} {`,
      `    type filter hook ${chain.hook} priority ${priorityText(chain.priority)}; policy ${chain.policy};`,
      ...chain.rules.map((rule) => `    ${ruleText(rule, packets && rule.counter ? packets(rule) : undefined)}`),
      '  }',
    ]),
    '}',
  ];
}

export interface Decision {
  verdict: Verdict;
  /** The lines `nft monitor trace` would print, without the packet line. */
  log: string[];
  /** The rule or policy that dropped the packet. */
  droppedBy?: string;
  /** Every rule whose verdict was applied. */
  hits: Rule[];
}

/** Sends a packet through every base chain on the hook, in the order of their priorities. */
export function decide(tables: Table[], hook: Hook, packet: Packet): Decision {
  const chains = tables
    .filter((table) => table.family === 'inet' || table.family === (packet.version === 4 ? 'ip' : 'ip6'))
    .flatMap((table) => table.chains.filter((chain) => chain.hook === hook).map((chain) => ({ table, chain })))
    .sort((a, b) => a.chain.priority - b.chain.priority);
  const log: string[] = [];
  const hits: Rule[] = [];
  for (const { table, chain } of chains) {
    const where = `${table.family} ${table.name} ${chain.name}`;
    const rule = chain.rules.find((candidate) => candidate.match.every((match) => matches(match, packet)));
    log.push(rule ? `${where} rule ${ruleText(rule)} (verdict ${rule.verdict})` : `${where} policy ${chain.policy}`);
    if (rule) hits.push(rule);
    if ((rule?.verdict ?? chain.policy) === 'drop') return { verdict: 'drop', log, hits, droppedBy: rule ? ruleText(rule) : `policy drop (${table.family} ${table.name} ${chain.name})` };
  }
  return { verdict: 'accept', log, hits };
}

// --- Building blocks used by all scenarios ------------------------------------------------------------------

export const ESTABLISHED: Rule = { match: [{ on: 'ct', states: ['established', 'related'] }], verdict: 'accept' };
export const LOOPBACK: Rule = { match: [{ on: 'iifname', name: 'lo' }], verdict: 'accept' };
export const ND_TYPES = ['nd-neighbor-solicit', 'nd-neighbor-advert', 'nd-router-advert', 'packet-too-big'];
export const ADMIN_NET = '10.0.9.0/24';
export const accept = (...ports: number[]): Rule => ({ match: [{ on: 'dport', ports }], verdict: 'accept' });
export const SSH_FROM_ADMIN: Rule = { match: [{ on: 'saddr', prefix: ADMIN_NET }, { on: 'dport', ports: [22] }], verdict: 'accept' };

// --- Loading a ruleset ------------------------------------------------------------------------------------------

export interface Command {
  text: string;
  /** Applies the command, or undefined for a line that nft refuses. */
  apply?: (tables: Table[]) => Table[];
}

/** `nft -f` is one transaction; a shell script is as many as it has lines, and goes on after an error. */
export function load(before: Table[], commands: Command[], mode: 'transaction' | 'script'): Table[] {
  if (mode === 'transaction' && commands.some((command) => !command.apply)) return before;
  return commands.reduce((tables, command) => command.apply?.(tables) ?? tables, before);
}
