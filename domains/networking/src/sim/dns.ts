import type { LocalizedText } from '@techverse/i18n';
import type { PacketField, PacketLayer, StatePanel } from '@techverse/lab-engine';
import { formatIp, parseIp, type Ip } from './addr';
import type { Sim } from './engine';
import type { AppPayload, SimPacket } from './model';
import { ADDR } from './networks';
import { join, plain, say } from './text';

/**
 * DNS over UDP port 53, on top of the packet engine. Every query and every
 * response is a real `sim.send`, so it crosses NAT, routers and firewalls
 * like any other datagram, and a server that cannot be reached simply never
 * answers.
 *
 * - Authoritative servers answer from zone data loaded per server address,
 *   following RFC 1034 §4.3.2: referrals with glue below a zone cut, CNAME
 *   chasing inside the zone, NXDOMAIN and NODATA with the SOA in the
 *   authority section (its TTL lowered to the SOA minimum, RFC 2308), and
 *   SERVFAIL for a zone that failed to load.
 * - The recursive resolver iterates from its root hints, follows referrals
 *   with glue, restarts when a CNAME leaves the zone, and caches answers,
 *   referrals, glue and negative answers with their TTLs. TTLs count down on
 *   the simulated clock.
 * - Timeouts: the resolver waits 1 s for an upstream server and retries
 *   once with 2 s before giving up on it. That is a simplified version of
 *   the doubling back-off BIND and Unbound use (they start well under a
 *   second and try every listed server a few times, ending in SERVFAIL after
 *   a few seconds). `dig` waits 5 s and tries 3 times, its defaults.
 * - Message sizes are wire sizes with name compression.
 *
 * Deterministic: query IDs and source ports come from fixed sequences.
 */

// --- Records and messages ----------------------------------------------------------

export type RrType = 'A' | 'AAAA' | 'CNAME' | 'MX' | 'NS' | 'TXT' | 'SOA' | 'PTR';
export const RR_TYPES: readonly RrType[] = ['A', 'AAAA', 'CNAME', 'MX', 'NS', 'TXT', 'SOA', 'PTR'];
export type Rcode = 'NOERROR' | 'NXDOMAIN' | 'SERVFAIL' | 'REFUSED';

export interface DnsRecord {
  /** Absolute, lower case, with the trailing dot. */
  name: string;
  ttl: number;
  type: RrType;
  /** Presentation format: `198.51.100.80`, `10 mail.techverse.example.`, `"v=spf1 mx -all"`. */
  data: string;
}

export interface DnsQuestion {
  name: string;
  type: RrType;
}

export interface DnsMessage {
  id: number;
  qr: boolean;
  aa: boolean;
  rd: boolean;
  ra: boolean;
  rcode: Rcode;
  question: DnsQuestion;
  answer: DnsRecord[];
  authority: DnsRecord[];
  additional: DnsRecord[];
  /** An EDNS0 OPT pseudo-record is present (counted in ADDITIONAL). */
  edns: boolean;
  /** Extended DNS Error (RFC 8914), as modern resolvers attach to SERVFAIL. */
  ede?: { code: number; text: string; extra?: string };
}

export const recordText = (record: DnsRecord) => `${record.name} ${record.ttl} IN ${record.type} ${record.data}`;

// --- Names ------------------------------------------------------------------------

const LABEL = /^(\*|[a-z0-9_]([a-z0-9_-]{0,61}[a-z0-9])?)$/;

/** Zone-file semantics: `@` is the origin, a name without a trailing dot is relative to it. */
export function absoluteName(name: string, origin: string): string {
  const trimmed = name.trim().toLowerCase();
  if (trimmed === '' || trimmed === '@') return origin;
  if (trimmed.endsWith('.')) return trimmed;
  return origin === '.' ? `${trimmed}.` : `${trimmed}.${origin}`;
}

export function validName(name: string): boolean {
  if (name === '.') return true;
  if (!name.endsWith('.') || name.length > 254) return false;
  return name
    .slice(0, -1)
    .split('.')
    .every((label) => LABEL.test(label));
}

export const inZone = (name: string, origin: string) => origin === '.' || name === origin || name.endsWith(`.${origin}`);

export function parentName(name: string): string | null {
  if (name === '.') return null;
  const rest = name.slice(name.indexOf('.') + 1);
  return rest === '' ? '.' : rest;
}

/** Without the trailing dot, as dig prints server names. */
const bare = (name: string) => (name === '.' ? '.' : name.replace(/\.$/, ''));

/** A zone as prose names it: `techverse.example`, or the root zone. */
const zoneName = (origin: string): LocalizedText => (origin === '.' ? { en: 'the root zone', vi: 'zone root' } : { en: bare(origin), vi: bare(origin) });

function validIpv6(text: string): boolean {
  if (!/^[0-9a-f:]+$/i.test(text) || !text.includes(':')) return false;
  const halves = text.split('::');
  if (halves.length > 2) return false;
  const groups = halves.flatMap((half) => (half === '' ? [] : half.split(':')));
  if (groups.some((group) => group.length === 0 || group.length > 4)) return false;
  return halves.length === 2 ? groups.length < 8 : groups.length === 8;
}

// --- Zones ------------------------------------------------------------------------

/** A line of a zone as a person writes it: relative names, optional TTL. */
export interface ZoneEntry {
  name: string;
  type: string;
  value: string;
  ttl?: string | number;
}

export interface ZoneSpec {
  origin: string;
  /** Address of the authoritative server that loads it. */
  server: string;
  entries: ZoneEntry[];
  /** `$TTL`: used when an entry has none. */
  defaultTtl?: number;
}

export interface LoadedZone {
  origin: string;
  server: string;
  records: DnsRecord[];
  /** Fatal problems, as `named-checkzone` reports them: the zone is not served. */
  errors: string[];
  warnings: string[];
  ok: boolean;
}

function parseEntry(entry: ZoneEntry, origin: string, defaultTtl: number, errors: string[], warnings: string[]): DnsRecord | null {
  const name = absoluteName(entry.name, origin);
  const type = entry.type.trim().toUpperCase();
  if (!validName(name)) {
    errors.push(`${name}: bad owner name`);
    return null;
  }
  if (!(RR_TYPES as readonly string[]).includes(type)) {
    errors.push(`${name}: unknown RR type "${entry.type.trim()}"`);
    return null;
  }
  const rrType = type as RrType;
  let ttl = defaultTtl;
  const ttlText = entry.ttl === undefined ? '' : String(entry.ttl).trim();
  if (ttlText !== '') {
    if (!/^\d{1,10}$/.test(ttlText) || Number(ttlText) > 2147483647) {
      errors.push(`${name}: bad TTL "${ttlText}"`);
      return null;
    }
    ttl = Number(ttlText);
  }
  const value = entry.value.trim();
  if (value === '') {
    errors.push(`${name} ${rrType}: missing data`);
    return null;
  }
  let data = value;
  switch (rrType) {
    case 'A':
      if (parseIp(value) === null) {
        errors.push(`${name}: bad IPv4 address "${value}"`);
        return null;
      }
      break;
    case 'AAAA':
      if (!validIpv6(value)) {
        errors.push(`${name}: bad IPv6 address "${value}"`);
        return null;
      }
      data = value.toLowerCase();
      break;
    case 'CNAME':
    case 'NS':
    case 'PTR':
      data = absoluteName(value, origin);
      if (!validName(data)) {
        errors.push(`${name} ${rrType}: bad target name "${value}"`);
        return null;
      }
      break;
    case 'MX': {
      const match = /^(\d{1,5})\s+(\S+)$/.exec(value);
      const target = match?.[2] === undefined ? '' : absoluteName(match[2], origin);
      if (!match || Number(match[1]) > 65535 || !validName(target)) {
        errors.push(`${name} MX: expected "preference mailserver", got "${value}"`);
        return null;
      }
      data = `${Number(match[1])} ${target}`;
      break;
    }
    case 'TXT':
      data = value.startsWith('"') ? value : `"${value.replace(/"/g, '\\"')}"`;
      break;
    case 'SOA':
      break;
  }
  if (!inZone(name, origin)) {
    warnings.push(`${name}: ignoring out-of-zone data`);
    return null;
  }
  return { name, ttl, type: rrType, data };
}

/** Parses and checks a zone the way a name server does before serving it. */
export function loadZone(spec: ZoneSpec): LoadedZone {
  const origin = absoluteName(spec.origin, '.');
  const errors: string[] = [];
  const warnings: string[] = [];
  const records: DnsRecord[] = [];
  for (const entry of spec.entries) {
    if (entry.name.trim() === '' && entry.type.trim() === '' && entry.value.trim() === '') continue;
    const record = parseEntry(entry, origin, spec.defaultTtl ?? 3600, errors, warnings);
    if (!record) continue;
    if (records.some((other) => other.name === record.name && other.type === record.type && other.data === record.data)) continue;
    records.push(record);
  }
  const names = [...new Set(records.map((record) => record.name))];
  for (const name of names) {
    const here = records.filter((record) => record.name === name);
    const cnames = here.filter((record) => record.type === 'CNAME');
    if (cnames.length > 1) errors.push(`${name}: multiple CNAME records`);
    if (cnames.length > 0 && here.length > cnames.length) errors.push(`${name}: CNAME and other data`);
  }
  if (!records.some((record) => record.name === origin && record.type === 'SOA')) errors.push(`${origin}: has no SOA record`);
  if (!records.some((record) => record.name === origin && record.type === 'NS')) errors.push(`${origin}: has no NS records`);
  return { origin, server: spec.server, records, errors, warnings, ok: errors.length === 0 };
}

const soaOf = (zone: LoadedZone) => zone.records.find((record) => record.name === zone.origin && record.type === 'SOA');

/** The SOA as it goes into a negative answer: TTL = min(SOA TTL, SOA minimum). */
function negativeSoa(zone: LoadedZone): DnsRecord | undefined {
  const soa = soaOf(zone);
  if (!soa) return undefined;
  const minimum = Number(soa.data.trim().split(/\s+/).at(-1));
  return { ...soa, ttl: Number.isFinite(minimum) ? Math.min(soa.ttl, minimum) : soa.ttl };
}

// --- The example zones -----------------------------------------------------------------

export const ROOT_SERVER_NAME = 'a.root-servers.net.';

export const ROOT_ZONE: ZoneEntry[] = [
  { name: '@', ttl: 86400, type: 'SOA', value: `${ROOT_SERVER_NAME} hostmaster.root-servers.net. 2026122300 1800 900 604800 86400` },
  { name: '@', ttl: 518400, type: 'NS', value: ROOT_SERVER_NAME },
  { name: ROOT_SERVER_NAME, ttl: 518400, type: 'A', value: ADDR.root },
  { name: 'example.', ttl: 172800, type: 'NS', value: 'ns.nic.example.' },
  { name: 'ns.nic.example.', ttl: 172800, type: 'A', value: ADDR.tld },
];

/** The `.example` TLD zone; `glue` is the address it publishes for ns1.techverse.example. */
export function exampleZone(glue: string = ADDR.auth): ZoneEntry[] {
  return [
    { name: '@', ttl: 900, type: 'SOA', value: 'ns.nic.example. hostmaster.nic.example. 2026122300 1800 900 604800 900' },
    { name: '@', ttl: 172800, type: 'NS', value: 'ns.nic.example.' },
    { name: 'ns.nic', ttl: 172800, type: 'A', value: ADDR.tld },
    { name: 'techverse', ttl: 172800, type: 'NS', value: 'ns1.techverse.example.' },
    { name: 'ns1.techverse', ttl: 172800, type: 'A', value: glue },
  ];
}

/** SOA, NS and the name server's address: the part of techverse.example a lab does not edit. */
export const TECHVERSE_SKELETON: ZoneEntry[] = [
  { name: '@', ttl: 3600, type: 'SOA', value: 'ns1.techverse.example. hostmaster.techverse.example. 2026122301 7200 3600 1209600 300' },
  { name: '@', ttl: 86400, type: 'NS', value: 'ns1.techverse.example.' },
  { name: 'ns1', ttl: 3600, type: 'A', value: ADDR.auth },
];

/** The records the DNS lesson shows. */
export const TECHVERSE_RECORDS: ZoneEntry[] = [
  { name: '@', ttl: 3600, type: 'MX', value: '10 mail.techverse.example.' },
  { name: '@', ttl: 3600, type: 'TXT', value: '"v=spf1 mx -all"' },
  { name: 'shop', ttl: 300, type: 'A', value: ADDR.web },
  { name: 'shop', ttl: 300, type: 'AAAA', value: '2001:db8::80' },
  { name: 'www', ttl: 300, type: 'CNAME', value: 'shop.techverse.example.' },
  { name: 'api', ttl: 300, type: 'A', value: ADDR.api },
  { name: 'mail', ttl: 3600, type: 'A', value: '198.51.100.25' },
];

export interface DnsSetup {
  zones: ZoneSpec[];
  rootHints: { name: string; ip: string }[];
}

export interface StandardDnsOptions {
  /** Replaces the editable records of techverse.example (SOA, NS and ns1 stay). */
  techverse?: ZoneEntry[];
  /** The glue the `.example` servers publish for ns1.techverse.example. */
  glue?: string;
}

/** Root (192.0.2.1), the `.example` TLD (192.0.2.10) and ns1.techverse.example (192.0.2.53). */
export function standardDns(options: StandardDnsOptions = {}): DnsSetup {
  return {
    zones: [
      { origin: '.', server: ADDR.root, entries: ROOT_ZONE },
      { origin: 'example.', server: ADDR.tld, entries: exampleZone(options.glue) },
      { origin: 'techverse.example.', server: ADDR.auth, entries: [...TECHVERSE_SKELETON, ...(options.techverse ?? TECHVERSE_RECORDS)] },
    ],
    rootHints: [{ name: ROOT_SERVER_NAME, ip: ADDR.root }],
  };
}

// --- Wire format --------------------------------------------------------------------

/** Size of a message on the wire, with name compression as servers do it. */
export function wireSize(message: DnsMessage): number {
  const written = new Set<string>();
  const name = (value: string): number => {
    if (value === '.') return 1;
    const labels = value.slice(0, -1).split('.');
    let bytes = 0;
    for (let index = 0; index < labels.length; index += 1) {
      const suffix = `${labels.slice(index).join('.')}.`;
      if (written.has(suffix)) {
        bytes += 2;
        for (let earlier = 0; earlier < index; earlier += 1) written.add(`${labels.slice(earlier).join('.')}.`);
        return bytes;
      }
      bytes += (labels[index]?.length ?? 0) + 1;
    }
    labels.forEach((_, index) => written.add(`${labels.slice(index).join('.')}.`));
    return bytes + 1;
  };
  const rdata = (record: DnsRecord): number => {
    switch (record.type) {
      case 'A':
        return 4;
      case 'AAAA':
        return 16;
      case 'CNAME':
      case 'NS':
      case 'PTR':
        return name(record.data);
      case 'MX':
        return 2 + name(record.data.split(' ')[1] ?? '.');
      case 'TXT':
        return record.data.replace(/^"|"$/g, '').length + 1;
      case 'SOA': {
        const [mname = '.', rname = '.'] = record.data.split(/\s+/);
        return name(mname) + name(rname) + 20;
      }
    }
  };
  let size = 12 + name(message.question.name) + 4;
  for (const record of [...message.answer, ...message.authority, ...message.additional]) size += name(record.name) + 10 + rdata(record);
  if (message.edns) size += 11 + (message.ede ? 6 + (message.ede.extra?.length ?? 0) : 0);
  return size;
}

const flagList = (message: DnsMessage) => [message.qr && 'qr', message.aa && 'aa', message.rd && 'rd', message.ra && 'ra'].filter(Boolean).join(' ');
const counts = (message: DnsMessage) => `${message.answer.length}/${message.authority.length}/${message.additional.length + (message.edns ? 1 : 0)}`;
const short = (record: DnsRecord) => `${record.type} ${record.data}`;

/** One line, the way tcpdump prints DNS: `40213+ [1au] A? shop.techverse.example. (51)`. */
export function dnsSummary(message: DnsMessage): string {
  const size = wireSize(message);
  if (!message.qr) return `${message.id}${message.rd ? '+' : ''}${message.edns ? ' [1au]' : ''} ${message.question.type}? ${message.question.name} (${size})`;
  const marks = `${message.aa ? '*' : ''}${message.ra ? '' : '-'}`;
  const rcode = message.rcode === 'NOERROR' ? '' : ` ${message.rcode}`;
  const body = message.answer.length > 0 ? ` ${message.answer.map(short).join(', ')}` : message.authority.length > 0 ? ` ns: ${message.authority.map((record) => `${record.name} ${short(record)}`).join(', ')}` : '';
  return `${message.id}${marks}${rcode} ${counts(message)}${body} (${size})`;
}

const FLAG_NOTES = {
  qr: { en: 'Set in responses, clear in queries.', vi: 'Bật trong phản hồi, tắt trong truy vấn.' },
  aa: { en: 'Authoritative answer: the server holds the zone this answer comes from.', vi: 'Authoritative answer: máy chủ giữ chính zone chứa câu trả lời này.' },
  rd: { en: 'Recursion desired: “find the final answer for me”. Resolvers clear it when they ask other servers.', vi: 'Recursion desired: “hãy tìm giúp tôi câu trả lời cuối cùng”. Resolver tắt cờ này khi đi hỏi máy chủ khác.' },
  ra: { en: 'Recursion available: this server will do recursion for the client.', vi: 'Recursion available: máy chủ này sẵn sàng làm đệ quy cho client.' },
};

function dnsLayer(message: DnsMessage): PacketLayer {
  const flag = (key: keyof typeof FLAG_NOTES): PacketField => ({ name: key.toUpperCase(), value: message[key] ? '1' : '0', note: FLAG_NOTES[key] });
  const section = (title: string, records: DnsRecord[]) => records.map((record): PacketField => ({ name: title, value: recordText(record) }));
  const fields: PacketField[] = [
    { name: 'Transaction ID', value: `0x${message.id.toString(16).padStart(4, '0')} (${message.id})` },
    flag('qr'),
    { name: 'Opcode', value: 'QUERY' },
    flag('aa'),
    flag('rd'),
    flag('ra'),
    ...(message.qr ? [{ name: 'Rcode', value: message.rcode }] : []),
    { name: 'Question', value: `${message.question.name} IN ${message.question.type}` },
    { name: 'Counts', value: `QUERY: 1, ANSWER: ${message.answer.length}, AUTHORITY: ${message.authority.length}, ADDITIONAL: ${message.additional.length + (message.edns ? 1 : 0)}` },
    ...section('Answer', message.answer),
    ...section('Authority', message.authority),
    ...section('Additional', message.additional),
    ...(message.edns ? [{ name: 'Additional', value: `OPT (EDNS0, UDP payload 1232)${message.ede ? `, EDE ${message.ede.code} (${message.ede.text})` : ''}` }] : []),
  ];
  return { name: 'DNS', summary: message.qr ? `${message.rcode} ${flagList(message)}` : `${message.question.type}? ${message.question.name}`, fields };
}

const payload = (message: DnsMessage): AppPayload => ({ tone: 'dns', summary: `DNS ${dnsSummary(message)}`, layers: [dnsLayer(message)] });

const query = (id: number, question: DnsQuestion, rd: boolean): DnsMessage => ({ id, qr: false, aa: false, rd, ra: false, rcode: 'NOERROR', question, answer: [], authority: [], additional: [], edns: true });

// --- Authoritative answers -------------------------------------------------------------

/** What an authoritative server holding `zones` answers, and why. */
export function authoritativeAnswer(zones: LoadedZone[], request: DnsMessage): { message: DnsMessage; reason: AnswerReason } {
  const q = request.question;
  const base: DnsMessage = { id: request.id, qr: true, aa: false, rd: request.rd, ra: false, rcode: 'NOERROR', question: q, answer: [], authority: [], additional: [], edns: request.edns };
  const zone = zones.filter((candidate) => inZone(q.name, candidate.origin)).sort((a, b) => b.origin.length - a.origin.length)[0];
  if (!zone) return { message: { ...base, rcode: 'REFUSED' }, reason: { kind: 'refused' } };
  if (!zone.ok) return { message: { ...base, rcode: 'SERVFAIL' }, reason: { kind: 'not-loaded', zone } };

  const at = (name: string) => zone.records.filter((record) => record.name === name);
  const cutAbove = (name: string): string | null => {
    const path: string[] = [];
    for (let current: string | null = name; current !== null && current !== zone.origin; current = parentName(current)) path.unshift(current);
    return path.find((candidate) => at(candidate).some((record) => record.type === 'NS')) ?? null;
  };
  const addresses = (targets: string[]) => zone.records.filter((record) => (record.type === 'A' || record.type === 'AAAA') && targets.includes(record.name));

  const cut = cutAbove(q.name);
  if (cut) {
    const ns = at(cut).filter((record) => record.type === 'NS');
    return { message: { ...base, authority: ns, additional: addresses(ns.map((record) => record.data)) }, reason: { kind: 'referral', zone, cut } };
  }

  const answer: DnsRecord[] = [];
  const visited = new Set<string>([q.name]);
  let name = q.name;
  const exists = (candidate: string) => zone.records.some((record) => record.name === candidate || record.name.endsWith(`.${candidate}`));
  const negative = (rcode: Rcode, kind: 'nxdomain' | 'nodata'): { message: DnsMessage; reason: AnswerReason } => {
    const soa = negativeSoa(zone);
    return { message: { ...base, aa: true, rcode, answer, authority: soa ? [soa] : [] }, reason: { kind, zone, name } };
  };
  for (let guard = 0; guard < 16; guard += 1) {
    const here = at(name);
    if (here.length === 0 && !exists(name)) return negative('NXDOMAIN', 'nxdomain');
    const matching = here.filter((record) => record.type === q.type);
    if (matching.length > 0) {
      answer.push(...matching);
      const targets = matching.flatMap((record) => (record.type === 'NS' ? [record.data] : record.type === 'MX' ? [record.data.split(' ')[1] ?? ''] : []));
      return { message: { ...base, aa: true, answer, additional: addresses(targets) }, reason: { kind: 'answer', zone } };
    }
    const cname = here.find((record) => record.type === 'CNAME');
    if (!cname || q.type === 'CNAME') return negative('NOERROR', 'nodata');
    answer.push(cname);
    // Follow the alias while it stays inside this zone and above any cut; stop at a loop.
    if (visited.has(cname.data) || !inZone(cname.data, zone.origin) || cutAbove(cname.data)) break;
    visited.add(cname.data);
    name = cname.data;
  }
  return { message: { ...base, aa: true, answer }, reason: { kind: 'answer', zone } };
}

export type AnswerReason =
  | { kind: 'refused' }
  | { kind: 'not-loaded'; zone: LoadedZone }
  | { kind: 'referral'; zone: LoadedZone; cut: string }
  | { kind: 'answer'; zone: LoadedZone }
  | { kind: 'nxdomain' | 'nodata'; zone: LoadedZone; name: string };

// --- The resolver cache ------------------------------------------------------------------

interface CacheEntry {
  name: string;
  /** `*` holds an NXDOMAIN: the name does not exist for any type. */
  type: RrType | '*';
  records: DnsRecord[];
  /** Resolver clock, in milliseconds. */
  storedAt: number;
  ttl: number;
  negative?: 'NXDOMAIN' | 'NODATA';
  soa?: DnsRecord;
  source: 'hints' | 'referral' | 'glue' | 'answer' | 'negative';
}

export interface DnsCache {
  entries: CacheEntry[];
  /** Resolver clock when it last answered, in milliseconds. */
  clock: number;
}

// --- The DNS world on top of a simulation ---------------------------------------------------

export interface Dns {
  readonly sim: Sim;
  readonly zones: LoadedZone[];
  /** Device running the recursive resolver. */
  readonly resolver: string;
  readonly resolverIp: Ip;
  readonly cache: DnsCache;
  /** Resolver clock: the simulated time plus any time that passed before this simulation. */
  now(): number;
  /** @internal */
  next: { id: number; port: number };
  /** Set the step groups (`Ask a.root-servers.net`, `Answer`) while resolving. */
  phases: boolean;
  /** Queries the resolver sent to other servers. */
  readonly stats: { upstream: number };
}

export interface DnsOptions {
  /** Device id of the recursive resolver (default `resolver`). */
  resolver?: string;
  /** A cache left by an earlier simulation: the resolver starts warm. */
  cache?: DnsCache;
  /** Milliseconds that passed since that cache was last used. */
  after?: number;
  phases?: boolean;
}

const RESOLVER_TIMEOUTS = [1000, 2000];
const DIG_TIMEOUTS = [5000, 5000, 5000];
const MAX_CNAME_CHAIN = 8;

export function createDns(sim: Sim, setup: DnsSetup, options: DnsOptions = {}): Dns {
  const resolver = options.resolver ?? 'resolver';
  const offset = options.cache ? options.cache.clock + (options.after ?? 0) : 0;
  const entries: CacheEntry[] = options.cache
    ? options.cache.entries.map((entry) => ({ ...entry, records: entry.records.map((record) => ({ ...record })) }))
    : setup.rootHints.length > 0
      ? [
          { name: '.', type: 'NS', records: setup.rootHints.map((hint) => ({ name: '.', ttl: 518400, type: 'NS', data: hint.name })), storedAt: 0, ttl: 518400, source: 'hints' },
          ...setup.rootHints.map((hint): CacheEntry => ({ name: hint.name, type: 'A', records: [{ name: hint.name, ttl: 518400, type: 'A', data: hint.ip }], storedAt: 0, ttl: 518400, source: 'hints' })),
        ]
      : [];
  const hasResolver = sim.network.devices.some((device) => device.id === resolver);
  return {
    sim,
    zones: setup.zones.map(loadZone),
    resolver,
    resolverIp: hasResolver ? sim.ip(resolver) : 0,
    cache: { entries, clock: offset },
    now: () => offset + sim.now,
    next: { id: 7919, port: 31337 },
    phases: options.phases ?? true,
    stats: { upstream: 0 },
  };
}

const nextId = (dns: Dns) => (dns.next.id = (dns.next.id * 25173 + 13849) % 65536);
const nextPort = (dns: Dns) => (dns.next.port = ((dns.next.port * 4093 + 2789) % 64000) + 1024);

const remaining = (dns: Dns, entry: CacheEntry) => entry.ttl - Math.floor((dns.now() - entry.storedAt) / 1000);

function cached(dns: Dns, name: string, type: RrType | '*'): CacheEntry | undefined {
  const entry = dns.cache.entries.find((candidate) => candidate.name === name && candidate.type === type);
  return entry && remaining(dns, entry) > 0 ? entry : undefined;
}

const aged = (dns: Dns, entry: CacheEntry) => entry.records.map((record) => ({ ...record, ttl: Math.max(0, record.ttl - Math.floor((dns.now() - entry.storedAt) / 1000)) }));

function store(dns: Dns, entry: Omit<CacheEntry, 'storedAt'>) {
  dns.cache.entries = dns.cache.entries.filter((other) => !(other.name === entry.name && other.type === entry.type));
  dns.cache.entries.push({ ...entry, storedAt: dns.now() });
}

function storeRecords(dns: Dns, records: DnsRecord[], source: CacheEntry['source']) {
  const groups = new Map<string, DnsRecord[]>();
  for (const record of records) groups.set(`${record.name}|${record.type}`, [...(groups.get(`${record.name}|${record.type}`) ?? []), record]);
  for (const group of groups.values()) {
    const [first] = group;
    if (!first) continue;
    // Never let glue overwrite an authoritative answer that is still valid.
    if (source === 'glue' && cached(dns, first.name, first.type)?.source === 'answer') continue;
    store(dns, { name: first.name, type: first.type, records: group, ttl: Math.min(...group.map((record) => record.ttl)), source });
  }
}

/** The resolver's cache, as a state panel. */
export function cachePanel(dns: Dns): StatePanel {
  const now = dns.now();
  return {
    id: 'dns-cache',
    nodeId: dns.resolver,
    title: say('Cache of the resolver', 'Cache của resolver'),
    columns: [say('Name / type', 'Tên / loại'), say('Data · TTL left', 'Dữ liệu · TTL còn lại')],
    rows: dns.cache.entries
      .filter((entry) => remaining(dns, entry) > 0)
      .map((entry) => ({
        label: `${entry.name} ${entry.type === '*' ? 'any' : entry.type}`,
        value: `${entry.negative ? entry.negative : entry.records.map((record) => record.data).join(', ')}${entry.source === 'hints' ? ' (root hints)' : ''} · ${remaining(dns, entry)} s`,
        changed: entry.storedAt === now,
      })),
  };
}

/** A copy of the cache as it stands, to start another simulation warm. */
export const snapshotCache = (dns: Dns): DnsCache => ({ entries: dns.cache.entries.map((entry) => ({ ...entry, records: [...entry.records] })), clock: dns.now() });

// --- One exchange: a query out, a response back -----------------------------------------------------

type Exchange =
  | { kind: 'response'; message: DnsMessage; rtt: number; bytes: number; failures: string[] }
  | { kind: 'failed'; failures: string[]; elapsed: number };

interface ExchangeOptions {
  sport: number;
  timeouts: number[];
  /** How the sender names the server in narration. */
  serverName: string;
  detail: LocalizedText;
}

const listensUdp53 = (dns: Dns, device: string, ip: Ip) =>
  (dns.sim.device(device).listen?.udp ?? []).some((listener) => listener.port === 53 && (listener.address === undefined || listener.address === '0.0.0.0' || listener.address === formatIp(ip)));

const ICMP_TEXT: Record<string, string> = { '3:0': 'network unreachable', '3:1': 'host unreachable', '3:3': 'connection refused', '3:13': 'host unreachable' };

function responseTitle(message: DnsMessage): LocalizedText {
  if (message.rcode !== 'NOERROR') return plain(message.rcode);
  if (message.answer.length > 0) return say('Answer', 'Câu trả lời');
  if (!message.aa && message.authority.some((record) => record.type === 'NS')) return say('Referral: {zone}', 'Referral: {zone}', { zone: message.authority[0]?.name ?? '' });
  return say('NOERROR, no data', 'NOERROR, không có dữ liệu');
}

function exchange(dns: Dns, from: string, server: Ip, request: DnsMessage, options: ExchangeOptions): Exchange {
  const { sim } = dns;
  const start = sim.now;
  const failures: string[] = [];
  for (let attempt = 0; attempt < options.timeouts.length; attempt += 1) {
    const sentAt = sim.now;
    const size = wireSize(request);
    const delivery = sim.send(
      from,
      { src: sim.ip(from), dst: server, proto: 'udp', sport: options.sport, dport: 53, length: size, app: payload(request) },
      {
        title: say('Query: {name} {type}', 'Truy vấn: {name} {type}', { name: request.question.name, type: request.question.type }),
        detail:
          attempt === 0
            ? options.detail
            : say('The same question goes to {server} again (try {n} of {total}), with the same ID {id}.', 'Đúng câu hỏi đó được gửi lại tới {server} (lần {n}/{total}), cùng ID {id}.', {
                server: options.serverName,
                n: attempt + 1,
                total: options.timeouts.length,
                id: request.id,
              }),
      },
    );
    let icmp: { type: number; code: number } | undefined;
    if (delivery.ok) {
      const at = delivery.at;
      if (!listensUdp53(dns, at, delivery.packet.dst)) {
        const error = sim.icmpError(at, delivery.packet, 3, 3, say('No program listens on UDP port 53 at {ip}.', 'Không có chương trình nào lắng nghe cổng UDP 53 tại {ip}.', { ip: formatIp(delivery.packet.dst) }));
        if (error?.ok && error.packet.icmp) icmp = { type: error.packet.icmp.type, code: error.packet.icmp.code };
      } else {
        const served = serve(dns, at, delivery.packet, request);
        const bytes = wireSize(served.message);
        const reply = sim.send(
          at,
          { src: delivery.packet.dst, dst: delivery.packet.src, proto: 'udp', sport: 53, ...(delivery.packet.sport === undefined ? {} : { dport: delivery.packet.sport }), length: bytes, app: payload(served.message) },
          { title: responseTitle(served.message), detail: served.note },
        );
        if (reply.ok) return { kind: 'response', message: served.message, rtt: sim.now - sentAt, bytes, failures };
      }
    } else if (delivery.icmp?.ok && delivery.icmp.packet.icmp) {
      icmp = { type: delivery.icmp.packet.icmp.type, code: delivery.icmp.packet.icmp.code };
    }
    if (icmp) {
      const text = ICMP_TEXT[`${icmp.type}:${icmp.code}`] ?? 'host unreachable';
      failures.push(text);
      sim.local(from, {
        title: say('Error: {text}', 'Lỗi: {text}', { text }),
        detail: say(
          'An ICMP error came back instead of an answer: {server} cannot be reached ({text}). There is no point in waiting: this address is given up at once.',
          'Thay vì câu trả lời là một lỗi ICMP: không tới được {server} ({text}). Chờ thêm cũng vô ích: địa chỉ này bị bỏ qua ngay lập tức.',
          { server: options.serverName, text },
        ),
        status: 'error',
      });
      return { kind: 'failed', failures, elapsed: sim.now - start };
    }
    failures.push('timed out');
    const timeout = options.timeouts[attempt] ?? 1000;
    const last = attempt === options.timeouts.length - 1;
    sim.local(from, {
      title: say('No answer', 'Không có trả lời'),
      detail: last
        ? say('{ms} ms pass without an answer from {server}: no error, just silence. That was the last try for this server.', '{ms} ms trôi qua mà {server} không trả lời: không có lỗi, chỉ có im lặng. Đó là lần thử cuối với máy chủ này.', {
            ms: timeout,
            server: options.serverName,
          })
        : say('{ms} ms pass without an answer from {server}: no error, just silence. One more try follows.', '{ms} ms trôi qua mà {server} không trả lời: không có lỗi, chỉ có im lặng. Sẽ thử thêm một lần nữa.', {
            ms: timeout,
            server: options.serverName,
          }),
      status: 'error',
      wait: Math.max(0, sentAt + timeout - sim.now),
    });
  }
  return { kind: 'failed', failures, elapsed: sim.now - start };
}

function serve(dns: Dns, device: string, packet: SimPacket, request: DnsMessage): { message: DnsMessage; note: LocalizedText } {
  if (device === dns.resolver) return serveRecursive(dns, request);
  const server = formatIp(packet.dst);
  const { message, reason } = authoritativeAnswer(
    dns.zones.filter((zone) => zone.server === server),
    request,
  );
  return { message, note: describeAuthoritative(dns.sim.device(device).label, message, reason) };
}

const listRecords = (records: DnsRecord[]) => records.map(recordText).join('; ');

function describeAuthoritative(server: LocalizedText, message: DnsMessage, reason: AnswerReason): LocalizedText {
  switch (reason.kind) {
    case 'refused':
      return say('{server} holds no zone that contains {name} and does not recurse, so it answers REFUSED.', '{server} không giữ zone nào chứa {name} và không làm đệ quy, nên trả lời REFUSED.', { server, name: bare(message.question.name) });
    case 'not-loaded':
      return say(
        '{server} is configured for {zone} but has no usable copy of it: the zone failed to load ({errors}). It answers SERVFAIL for every name in the zone.',
        '{server} được cấu hình cho {zone} nhưng không có bản nào dùng được: zone nạp thất bại ({errors}). Nó trả lời SERVFAIL cho mọi tên trong zone.',
        { server, zone: zoneName(reason.zone.origin), errors: reason.zone.errors.join('; ') },
      );
    case 'referral': {
      const ns = message.authority.map((record) => bare(record.data)).join(', ');
      const glue = message.additional.map((record) => `${bare(record.name)} ${record.type} ${record.data}`).join(', ');
      return say(
        '{server} does not hold {name} itself: it has delegated {cut} to {ns}. It answers with a referral (AA not set): the NS records{glue}.',
        '{server} không tự giữ {name}: nó đã uỷ quyền {cut} cho {ns}. Nó trả lời bằng một referral (không bật AA): các record NS{glue}.',
        { server, name: bare(message.question.name), cut: bare(reason.cut), ns, glue: glue ? { en: `, plus glue ${glue}`, vi: `, kèm glue ${glue}` } : { en: ', with no glue', vi: ', không kèm glue' } },
      );
    }
    case 'answer': {
      const last = message.answer.at(-1);
      const chasedOut = last?.type === 'CNAME' && message.question.type !== 'CNAME' ? last : undefined;
      return join(
        say('{server} is authoritative for {zone} (AA set) and answers: {records}.', '{server} có thẩm quyền với {zone} (bật AA) và trả lời: {records}.', { server, zone: zoneName(reason.zone.origin), records: listRecords(message.answer) }),
        message.answer.length > 1 && message.answer[0]?.type === 'CNAME'
          ? say('The name is an alias, and the server followed the CNAME inside its own zone.', 'Tên này là bí danh, và máy chủ đã lần theo CNAME bên trong zone của chính nó.')
          : undefined,
        chasedOut
          ? say('The chain ends at {target}, which this server does not answer for here: the resolver has to look it up itself.', 'Chuỗi dừng ở {target}, tên mà máy chủ này không trả lời tiếp ở đây: resolver phải tự đi tra tên đó.', { target: bare(chasedOut.data) })
          : undefined,
      );
    }
    case 'nxdomain':
      return say(
        '{server} is authoritative for {zone} and answers NXDOMAIN: {name} does not exist, for any type.{chain} The SOA in the authority section says the resolver may cache that for {ttl} s.',
        '{server} có thẩm quyền với {zone} và trả lời NXDOMAIN: {name} không tồn tại, với mọi loại record.{chain} SOA trong phần authority cho biết resolver được cache điều đó trong {ttl} giây.',
        {
          server,
          zone: zoneName(reason.zone.origin),
          name: bare(reason.name),
          ttl: message.authority[0]?.ttl ?? 0,
          chain: message.answer.length > 0 ? { en: ` (It got there through ${listRecords(message.answer)}.)`, vi: ` (Nó tới tên đó qua ${listRecords(message.answer)}.)` } : '',
        },
      );
    case 'nodata':
      return say(
        '{server} answers NOERROR with an empty answer: {name} exists but has no {type} record (NODATA). The SOA allows caching that for {ttl} s.',
        '{server} trả lời NOERROR với phần answer rỗng: {name} có tồn tại nhưng không có record {type} (NODATA). SOA cho phép cache điều đó trong {ttl} giây.',
        { server, name: bare(reason.name), type: message.question.type, ttl: message.authority[0]?.ttl ?? 0 },
      );
  }
}

// --- Recursion --------------------------------------------------------------------------

interface Delegation {
  zone: string;
  servers: { name: string; ip: Ip }[];
}

/** The deepest zone cut whose name server addresses the cache knows; the root from hints otherwise. */
function closestDelegation(dns: Dns, name: string): Delegation | null {
  for (let current: string | null = name; current !== null; current = parentName(current)) {
    const ns = cached(dns, current, 'NS');
    if (!ns) continue;
    const servers = ns.records.flatMap((record) =>
      (cached(dns, record.data, 'A')?.records ?? []).flatMap((address) => {
        const ip = parseIp(address.data);
        return ip === null ? [] : [{ name: record.data, ip }];
      }),
    );
    if (servers.length > 0) return { zone: current, servers };
  }
  return null;
}

type Iteration = { kind: 'answer'; message: DnsMessage; zone: string } | { kind: 'fail'; zone: string; unreachable: boolean; reason: LocalizedText };

function iterate(dns: Dns, question: DnsQuestion, depth: number): Iteration {
  const { sim } = dns;
  let delegation = closestDelegation(dns, question.name);
  if (!delegation) return { kind: 'fail', zone: '.', unreachable: true, reason: say('The resolver has no root hints.', 'Resolver không có root hints.') };
  for (let guard = 0; guard < 12; guard += 1) {
    let response: DnsMessage | undefined;
    let unreachable = true;
    for (const server of delegation.servers) {
      if (dns.phases) sim.phase(say('Ask {name}', 'Hỏi {name}', { name: `${bare(server.name)} (${formatIp(server.ip)})` }));
      const id = nextId(dns);
      const sport = nextPort(dns);
      dns.stats.upstream += 1;
      const result = exchange(dns, dns.resolver, server.ip, query(id, question, false), {
        sport,
        timeouts: RESOLVER_TIMEOUTS,
        serverName: `${bare(server.name)} (${formatIp(server.ip)})`,
        detail: say(
          'The resolver asks {server}, a server for {zone}, the same question: {name} {type}? Recursion is off (RD=0): it only wants what this server knows. New ID {id}, source port {port}.',
          'Resolver hỏi {server}, một máy chủ của {zone}, đúng câu hỏi đó: {name} {type}? Đệ quy tắt (RD=0): nó chỉ cần những gì máy chủ này biết. ID mới {id}, cổng nguồn {port}.',
          { server: `${bare(server.name)} (${formatIp(server.ip)})`, zone: zoneName(delegation.zone), name: bare(question.name), type: question.type, id, port: sport },
        ),
      });
      if (result.kind === 'response') {
        if (result.message.rcode === 'SERVFAIL' || result.message.rcode === 'REFUSED') {
          unreachable = false;
          continue;
        }
        response = result.message;
        break;
      }
    }
    if (!response) {
      return {
        kind: 'fail',
        zone: delegation.zone,
        unreachable,
        reason: unreachable
          ? say('None of the name servers of {zone} answered.', 'Không name server nào của {zone} trả lời.', { zone: zoneName(delegation.zone) })
          : say('Every name server of {zone} answered with an error instead of data.', 'Mọi name server của {zone} đều trả lời bằng lỗi thay vì dữ liệu.', { zone: zoneName(delegation.zone) }),
      };
    }
    const ns = response.authority.filter((record) => record.type === 'NS');
    const cut = ns[0]?.name;
    const referral = !response.aa && response.rcode === 'NOERROR' && response.answer.length === 0 && cut !== undefined;
    if (!referral) {
      if (!response.aa) return { kind: 'fail', zone: delegation.zone, unreachable: false, reason: say('The server answered without authority and without a referral (a lame delegation).', 'Máy chủ trả lời mà không có thẩm quyền và cũng không có referral (lame delegation).') };
      return { kind: 'answer', message: response, zone: delegation.zone };
    }
    // Only a step down the tree towards the name is a usable referral.
    if (cut === delegation.zone || !inZone(cut, delegation.zone) || !inZone(question.name, cut)) {
      return { kind: 'fail', zone: delegation.zone, unreachable: false, reason: say('The referral does not lead closer to the name (a lame delegation).', 'Referral không dẫn tới gần tên cần tìm hơn (lame delegation).') };
    }
    storeRecords(dns, ns, 'referral');
    // Bailiwick: accept only glue the referring server may speak for.
    const zone = delegation.zone;
    storeRecords(
      dns,
      response.additional.filter((record) => record.type === 'A' && inZone(record.name, zone) && ns.some((n) => n.data === record.name)),
      'glue',
    );
    sim.annotate({ state: [cachePanel(dns)] });
    let next = closestDelegation(dns, question.name);
    if ((!next || next.zone !== cut) && depth < 2) {
      // No glue: the name servers' own addresses must be looked up first.
      for (const record of ns) recurse(dns, { name: record.data, type: 'A' }, depth + 1);
      next = closestDelegation(dns, question.name);
    }
    if (!next || next.zone !== cut) return { kind: 'fail', zone: cut, unreachable: true, reason: say('No address is known for any name server of {zone}.', 'Không biết địa chỉ của name server nào thuộc {zone}.', { zone: zoneName(cut) }) };
    delegation = next;
  }
  return { kind: 'fail', zone: delegation.zone, unreachable: false, reason: say('Too many referrals.', 'Quá nhiều referral.') };
}

interface Resolution {
  rcode: Rcode;
  answer: DnsRecord[];
  authority: DnsRecord[];
  fromCache: boolean;
  /** The zone whose servers failed, for SERVFAIL. */
  zone?: string;
  unreachable?: boolean;
  reason?: LocalizedText;
}

function recurse(dns: Dns, question: DnsQuestion, depth: number): Resolution {
  const chain: DnsRecord[] = [];
  const seen = new Set<string>([question.name]);
  let name = question.name;
  let asked = false;
  const fail = (reason: LocalizedText, extra: Partial<Resolution> = {}): Resolution => ({ rcode: 'SERVFAIL', answer: chain, authority: [], fromCache: !asked, reason, ...extra });
  const follow = (target: string): boolean => {
    if (seen.has(target) || seen.size > MAX_CNAME_CHAIN) return false;
    seen.add(target);
    name = target;
    return true;
  };

  for (let restart = 0; restart <= MAX_CNAME_CHAIN; restart += 1) {
    // Referral NS records and glue only guide the walk; they are never handed out as answers (RFC 2181 §5.4.1).
    const entry = cached(dns, name, question.type);
    const hit = entry && (entry.source === 'answer' || entry.source === 'hints' || entry.source === 'negative') ? entry : undefined;
    const negative = cached(dns, name, '*') ?? (hit?.negative ? hit : undefined);
    const alias = question.type === 'CNAME' ? undefined : cached(dns, name, 'CNAME');
    const narrate = depth === 0 && restart === 0;

    if (hit && !hit.negative) {
      if (narrate) {
        dns.sim.local(dns.resolver, {
          title: say('Cache hit', 'Có trong cache'),
          detail: say(
            'The resolver finds {name} {type} in its cache, stored {age} s ago with a TTL of {ttl}: {left} s are left. It answers at once, without asking anybody.',
            'Resolver thấy {name} {type} trong cache, được lưu {age} giây trước với TTL {ttl}: còn {left} giây. Nó trả lời ngay, không cần hỏi ai.',
            { name: bare(name), type: question.type, age: Math.floor((dns.now() - hit.storedAt) / 1000), ttl: hit.ttl, left: remaining(dns, hit) },
          ),
          status: 'success',
          state: [cachePanel(dns)],
        });
      }
      return { rcode: 'NOERROR', answer: [...chain, ...aged(dns, hit)], authority: [], fromCache: !asked };
    }
    if (negative?.negative) {
      if (narrate) {
        dns.sim.local(dns.resolver, {
          title: say('Negative cache hit', 'Có câu trả lời phủ định trong cache'),
          detail: say(
            'The resolver remembers that {name} gave {rcode}: the negative answer stays cached for {left} more seconds. It answers the same, without asking anybody.',
            'Resolver còn nhớ {name} đã cho kết quả {rcode}: câu trả lời phủ định còn nằm trong cache thêm {left} giây. Nó trả lời y như vậy mà không hỏi ai.',
            { name: bare(name), rcode: negative.negative, left: remaining(dns, negative) },
          ),
          state: [cachePanel(dns)],
        });
      }
      const soa = negative.soa ? [{ ...negative.soa, ttl: remaining(dns, negative) }] : [];
      return { rcode: negative.negative === 'NXDOMAIN' ? 'NXDOMAIN' : 'NOERROR', answer: chain, authority: soa, fromCache: !asked };
    }
    if (alias) {
      const [record] = aged(dns, alias);
      if (record) {
        chain.push(record);
        if (!follow(record.data)) return fail(say('The CNAME chain loops back to a name it already visited.', 'Chuỗi CNAME vòng lại một tên đã đi qua.'));
        continue;
      }
    }

    const start = closestDelegation(dns, name);
    if (depth === 0) {
      dns.sim.local(dns.resolver, {
        title: restart === 0 ? say('Cache miss', 'Không có trong cache') : say('Restart for {name}', 'Tra lại cho {name}', { name: bare(name) }),
        detail:
          start === null
            ? say('Nothing is cached for {name}, and the resolver has no root hints.', 'Không có gì trong cache cho {name}, và resolver không có root hints.', { name: bare(name) })
            : start.zone === '.'
              ? say(
                  'Nothing is cached for {name} {type}, nor for any zone above it. The resolver only knows the root servers, from its root hints, so it starts at the top of the tree.',
                  'Cache không có gì cho {name} {type}, kể cả cho các zone phía trên nó. Resolver chỉ biết các root server, nhờ root hints, nên nó bắt đầu từ đỉnh cây.',
                  { name: bare(name), type: question.type },
                )
              : say(
                  'Nothing is cached for {name} {type}, but the resolver still holds the referral for {zone}: it skips the servers above and goes straight to {server}.',
                  'Cache không có {name} {type}, nhưng resolver vẫn giữ referral cho {zone}: nó bỏ qua các máy chủ phía trên và đi thẳng tới {server}.',
                  { name: bare(name), type: question.type, zone: zoneName(start.zone), server: `${bare(start.servers[0]?.name ?? '')} (${formatIp(start.servers[0]?.ip ?? 0)})` },
                ),
        state: [cachePanel(dns)],
      });
    }
    asked = true;
    const step = iterate(dns, { name, type: question.type }, depth);
    if (step.kind === 'fail') return fail(step.reason, { zone: step.zone, unreachable: step.unreachable });
    const response = step.message;
    storeRecords(dns, response.answer, 'answer');

    // Walk the answer from the name asked: data, or an alias to follow.
    const asking = name;
    let current = name;
    let looped = false;
    for (let guard = 0; guard <= MAX_CNAME_CHAIN; guard += 1) {
      const data = response.answer.filter((record) => record.name === current && record.type === question.type);
      if (data.length > 0) {
        chain.push(...data);
        dns.sim.annotate({ state: [cachePanel(dns)] });
        return { rcode: 'NOERROR', answer: chain, authority: [], fromCache: false };
      }
      const cname = question.type === 'CNAME' ? undefined : response.answer.find((record) => record.name === current && record.type === 'CNAME');
      if (!cname) break;
      chain.push(cname);
      if (!follow(cname.data)) {
        looped = true;
        break;
      }
      current = cname.data;
    }
    if (looped) {
      dns.sim.annotate({ state: [cachePanel(dns)] });
      return fail(say('The CNAME chain loops back to a name it already visited, so there is no final answer.', 'Chuỗi CNAME vòng lại một tên đã đi qua, nên không có câu trả lời cuối cùng.'));
    }
    const soa = response.authority.find((record) => record.type === 'SOA');
    if (response.rcode === 'NXDOMAIN' || soa) {
      const kind = response.rcode === 'NXDOMAIN' ? 'NXDOMAIN' : 'NODATA';
      store(dns, { name: current, type: kind === 'NXDOMAIN' ? '*' : question.type, records: [], ttl: soa?.ttl ?? 0, negative: kind, ...(soa ? { soa } : {}), source: 'negative' });
      dns.sim.annotate({ state: [cachePanel(dns)] });
      return { rcode: response.rcode === 'NXDOMAIN' ? 'NXDOMAIN' : 'NOERROR', answer: chain, authority: soa ? [soa] : [], fromCache: false };
    }
    dns.sim.annotate({ state: [cachePanel(dns)] });
    if (current === asking) return fail(say('The answer held neither data nor an alias for the name.', 'Câu trả lời không có dữ liệu cũng không có bí danh cho tên này.'));
    // The alias leads out of that zone: start again for the target.
  }
  return fail(say('The CNAME chain is too long.', 'Chuỗi CNAME quá dài.'));
}

function serveRecursive(dns: Dns, request: DnsMessage): { message: DnsMessage; note: LocalizedText } {
  const base: DnsMessage = { id: request.id, qr: true, aa: false, rd: request.rd, ra: true, rcode: 'NOERROR', question: request.question, answer: [], authority: [], additional: [], edns: request.edns };
  const result = recurse(dns, request.question, 0);
  dns.cache.clock = dns.now();
  if (dns.phases) dns.sim.phase(say('Answer', 'Trả lời'));
  const message: DnsMessage = {
    ...base,
    rcode: result.rcode,
    answer: result.answer,
    authority: result.authority,
    ...(result.rcode === 'SERVFAIL' && result.unreachable ? { ede: { code: 22, text: 'No Reachable Authority', extra: `at delegation ${result.zone ?? '.'}` } } : {}),
  };
  const records = listRecords(result.answer);
  const source = result.fromCache ? { en: 'from its cache', vi: 'từ cache' } : { en: 'with what it found', vi: 'bằng những gì nó tìm được' };
  const note =
    result.rcode === 'SERVFAIL'
      ? join(
          say('The resolver could not get a usable answer: SERVFAIL.', 'Resolver không lấy được câu trả lời dùng được: SERVFAIL.'),
          result.reason,
          say('SERVFAIL says nothing about whether the name exists.', 'SERVFAIL không nói gì về việc tên đó có tồn tại hay không.'),
        )
      : result.rcode === 'NXDOMAIN'
        ? say('The resolver answers {source}: NXDOMAIN{chain}, with the SOA. RA is set: it did the recursion for the client.', 'Resolver trả lời {source}: NXDOMAIN{chain}, kèm SOA. Cờ RA bật: nó đã làm đệ quy thay cho client.', {
            source,
            chain: records ? ` (${records})` : '',
          })
        : result.answer.length === 0
          ? say('The resolver answers {source}: NOERROR with no {type} record (NODATA).', 'Resolver trả lời {source}: NOERROR, không có record {type} nào (NODATA).', { source, type: request.question.type })
          : say('The resolver answers the client {source}: {records}. RA is set: it did the recursion for the client.', 'Resolver trả lời client {source}: {records}. Cờ RA bật: nó đã làm đệ quy thay cho client.', { source, records });
  return { message, note };
}

// --- dig ----------------------------------------------------------------------------------------

export interface DigOptions {
  /** Device that runs dig (default `laptop`). */
  from?: string;
  name: string;
  type?: RrType;
  /** `@server`; the recursive resolver when absent. */
  server?: string;
  /** `+norecurse` clears RD. */
  recurse?: boolean;
  /** The command as printed; built from the options when absent. */
  command?: string;
  id?: number;
  port?: number;
  detail?: LocalizedText;
}

export interface DigResult {
  command: string;
  server: string;
  question: DnsQuestion;
  response?: DnsMessage;
  /** One entry per failed try: `timed out`, `host unreachable`, … */
  failures: string[];
  /** Milliseconds from the last query sent to its answer. */
  queryTime: number;
  bytes: number;
  elapsed: number;
}

/** The query id the DNS lesson's dig output shows. */
export const STUB_QUERY_ID = 40213;
export const STUB_PORT = 51783;

/** One question, one answer, as `dig` asks it. */
export function dig(dns: Dns, options: DigOptions): DigResult {
  const from = options.from ?? 'laptop';
  const type = options.type ?? 'A';
  const name = absoluteName(options.name, '.');
  const serverIp = options.server ? parseIp(options.server) : dns.resolverIp;
  const server = formatIp(serverIp ?? 0);
  const command = options.command ?? `dig ${options.server ? `@${server} ` : ''}${options.recurse === false ? '+norecurse ' : ''}${bare(name)}${type === 'A' ? '' : ` ${type}`}`;
  const question = { name, type };
  const start = dns.sim.now;
  if (serverIp === null) return { command, server: options.server ?? '', question, failures: ['bad server address'], queryTime: 0, bytes: 0, elapsed: 0 };
  const id = options.id ?? STUB_QUERY_ID;
  const result = exchange(dns, from, serverIp, query(id, question, options.recurse !== false), {
    sport: options.port ?? STUB_PORT,
    timeouts: DIG_TIMEOUTS,
    serverName: server,
    detail:
      options.detail ??
      (serverIp === dns.resolverIp
        ? say(
            'The stub resolver on {who} asks the recursive resolver {server}: {name} {type}? Recursion desired (RD=1): “find the final answer for me”. Query ID {id}, from port {port}.',
            'Stub resolver trên {who} hỏi recursive resolver {server}: {name} {type}? Có yêu cầu đệ quy (RD=1): “hãy tìm giúp tôi câu trả lời cuối cùng”. ID truy vấn {id}, từ cổng {port}.',
            { who: dns.sim.device(from).label, server, name: bare(name), type, id, port: options.port ?? STUB_PORT },
          )
        : say('dig on {who} asks {server} directly: {name} {type}? Query ID {id}.', 'dig trên {who} hỏi thẳng {server}: {name} {type}? ID truy vấn {id}.', { who: dns.sim.device(from).label, server, name: bare(name), type, id })),
  });
  if (result.kind === 'response') return { command, server, question, response: result.message, failures: result.failures, queryTime: result.rtt, bytes: result.bytes, elapsed: dns.sim.now - start };
  return { command, server, question, failures: result.failures, queryTime: 0, bytes: 0, elapsed: dns.sim.now - start };
}

/** `NOERROR`, `NXDOMAIN`, `SERVFAIL`, `REFUSED` or `TIMEOUT`. */
export const digStatus = (result: DigResult): Rcode | 'TIMEOUT' => result.response?.rcode ?? 'TIMEOUT';

/** Final addresses of an answer, after any CNAME. */
export const answerAddresses = (result: DigResult, type: RrType = 'A') => (result.response?.answer ?? []).filter((record) => record.type === type).map((record) => record.data);

export const cnameChain = (result: DigResult) => (result.response?.answer ?? []).filter((record) => record.type === 'CNAME');

/** A name lookup by a program on the client: dig through the resolver, plus what the program gets back. */
export function lookup(dns: Dns, options: DigOptions): DigResult {
  const from = options.from ?? 'laptop';
  if (dns.phases) dns.sim.phase(say('Stub query', 'Truy vấn từ stub'));
  const result = dig(dns, options);
  const status = digStatus(result);
  const addresses = answerAddresses(result, result.question.type);
  const name = bare(result.question.name);
  dns.sim.local(from, {
    title: say('Result: {status}', 'Kết quả: {status}', { status }),
    detail:
      status === 'NOERROR' && addresses.length > 0
        ? say('The program gets its answer: {name} is {address}, {ms} ms after it asked.', 'Chương trình nhận được câu trả lời: {name} là {address}, sau {ms} ms kể từ lúc hỏi.', { name, address: addresses.join(', '), ms: result.elapsed })
        : status === 'NOERROR'
          ? say('The name exists but has no {type} record: getaddrinfo() fails with “No address associated with hostname”.', 'Tên có tồn tại nhưng không có record {type}: getaddrinfo() thất bại với “No address associated with hostname”.', { type: result.question.type })
          : status === 'NXDOMAIN'
            ? say('getaddrinfo() fails with “Name or service not known”: the zone says {name} does not exist.', 'getaddrinfo() thất bại với “Name or service not known”: zone khẳng định {name} không tồn tại.', { name })
            : say('getaddrinfo() fails with “Temporary failure in name resolution” after {ms} ms: the resolver could not find out.', 'getaddrinfo() thất bại với “Temporary failure in name resolution” sau {ms} ms: resolver không tìm ra được.', { ms: result.elapsed }),
    status: status === 'NOERROR' && addresses.length > 0 ? 'success' : 'error',
  });
  return result;
}

// --- dig output ------------------------------------------------------------------------------

/** A record as dig prints it: `shop.techverse.example. 287     IN      A       198.51.100.80`. */
export const digRecord = (record: DnsRecord) => `${record.name} ${String(record.ttl).padEnd(8)}${'IN'.padEnd(8)}${record.type.padEnd(8)}${record.data}`;

const digQuestion = (question: DnsQuestion) => {
  const left = `;${question.name}`;
  return `${left.length >= 32 ? `${left} ` : left.padEnd(32)}${'IN'.padEnd(8)}${question.type}`;
};

export function digOutput(result: DigResult): string {
  const lines = [`$ ${result.command}`, ''];
  const message = result.response;
  if (!message) {
    for (const failure of result.failures) lines.push(`;; communications error to ${result.server}#53: ${failure}`);
    lines.push(';; no servers could be reached');
    return lines.join('\n');
  }
  const additional = message.additional.length + (message.edns ? 1 : 0);
  lines.push(`;; ->>HEADER<<- opcode: QUERY, status: ${message.rcode}, id: ${message.id}`);
  lines.push(`;; flags: ${flagList(message)}; QUERY: 1, ANSWER: ${message.answer.length}, AUTHORITY: ${message.authority.length}, ADDITIONAL: ${additional}`);
  if (message.rd && !message.ra) lines.push(';; WARNING: recursion requested but not available');
  lines.push('');
  if (message.edns) {
    lines.push(';; OPT PSEUDOSECTION:', '; EDNS: version: 0, flags:; udp: 1232');
    if (message.ede) lines.push(`; EDE: ${message.ede.code} (${message.ede.text})${message.ede.extra ? `: (${message.ede.extra})` : ''}`);
  }
  lines.push(';; QUESTION SECTION:', digQuestion(message.question), '');
  const section = (title: string, records: DnsRecord[]) => {
    if (records.length > 0) lines.push(`;; ${title} SECTION:`, ...records.map(digRecord), '');
  };
  section('ANSWER', message.answer);
  section('AUTHORITY', message.authority);
  section('ADDITIONAL', message.additional);
  lines.push(`;; Query time: ${result.queryTime} msec`, `;; SERVER: ${result.server}#53(${result.server}) (UDP)`, `;; MSG SIZE  rcvd: ${result.bytes}`);
  return lines.join('\n');
}

// --- dig +trace ----------------------------------------------------------------------------------

export interface DigTraceResult {
  command: string;
  lines: string[];
  /** The last status seen: `NOERROR` with data, `NXDOMAIN`, or `FAILED` when no server could be reached. */
  status: Rcode | 'FAILED';
}

/**
 * `dig +trace`: dig itself walks from the root, asking each server without
 * recursion, and prints the referral or answer it got from each.
 */
export function digTrace(dns: Dns, options: { from?: string; name: string; type?: RrType }): DigTraceResult {
  const from = options.from ?? 'laptop';
  const type = options.type ?? 'A';
  const name = absoluteName(options.name, '.');
  const command = `dig +trace ${bare(name)}${type === 'A' ? '' : ` ${type}`}`;
  const lines: string[] = [];
  let id = STUB_QUERY_ID;
  let port = STUB_PORT;
  const received = (bytes: number, server: string, label: string, ms: number) => lines.push(`;; Received ${bytes} bytes from ${server}#53(${label}) in ${ms} ms`, '');

  // The root servers, from the configured resolver.
  const roots = dig(dns, { from, name: '.', type: 'NS', id: id++, port: port++ });
  if (!roots.response) {
    for (const failure of roots.failures) lines.push(`;; communications error to ${roots.server}#53: ${failure}`);
    lines.push(';; no servers could be reached');
    return { command, lines, status: 'FAILED' };
  }
  lines.push(...roots.response.answer.map(digRecord));
  received(roots.bytes, roots.server, roots.server, roots.queryTime);

  const addressOf = (target: string, glue: DnsRecord[]): string | undefined => {
    const fromGlue = glue.find((record) => record.name === target && record.type === 'A')?.data;
    if (fromGlue) return fromGlue;
    const looked = dig(dns, { from, name: target, id: id++, port: port++ });
    return answerAddresses(looked)[0];
  };
  let servers = roots.response.answer.filter((record) => record.type === 'NS').map((record) => ({ name: record.data, ip: addressOf(record.data, roots.response?.additional ?? []) }));
  for (let depth = 0; depth < 10; depth += 1) {
    let response: DigResult | undefined;
    let usedName = '';
    for (const server of servers) {
      if (!server.ip) continue;
      const attempt = dig(dns, { from, name, type, server: server.ip, recurse: false, id: id++, port: port++ });
      if (attempt.response && attempt.response.rcode !== 'SERVFAIL' && attempt.response.rcode !== 'REFUSED') {
        response = attempt;
        usedName = bare(server.name);
        break;
      }
      for (const failure of attempt.failures) lines.push(`;; communications error to ${server.ip}#53: ${failure}`);
      if (attempt.response) lines.push(`;; ${attempt.response.rcode} from ${server.ip}#53(${bare(server.name)})`);
    }
    const message = response?.response;
    if (!response || !message) {
      lines.push(';; no servers could be reached', '');
      return { command, lines, status: 'FAILED' };
    }
    const ns = message.authority.filter((record) => record.type === 'NS');
    const referral = !message.aa && message.answer.length === 0 && ns.length > 0;
    lines.push(...(referral ? ns : [...message.answer, ...message.authority]).map(digRecord));
    received(response.bytes, response.server, usedName, response.queryTime);
    if (!referral) return { command, lines, status: message.rcode };
    servers = ns.map((record) => ({ name: record.data, ip: addressOf(record.data, message.additional) }));
  }
  return { command, lines, status: 'FAILED' };
}

export const digTraceOutput = (result: DigTraceResult) => [`$ ${result.command}`, '', ...result.lines].join('\n').trimEnd();

// --- Zone load, as a step ------------------------------------------------------------------------

/** A state panel listing a loaded zone, as the name server holds it. */
export function zonePanel(zone: LoadedZone, nodeId: string): StatePanel {
  return {
    id: `zone-${zone.origin}`,
    nodeId,
    title: say('Zone {zone}', 'Zone {zone}', { zone: zone.origin }),
    columns: ['Name TTL', 'Type data'],
    rows: zone.records.map((record) => ({ label: `${record.name} ${record.ttl}`, value: `${record.type} ${record.data}` })),
  };
}

/** Narrates a name server loading one of its zones: the records it serves, or why it refuses them. */
export function announceZone(dns: Dns, origin: string, device: string): LoadedZone | undefined {
  const zone = dns.zones.find((candidate) => candidate.origin === absoluteName(origin, '.'));
  if (!zone) return undefined;
  const serial = soaOf(zone)?.data.split(/\s+/)[2] ?? '?';
  const warnings = zone.warnings.length > 0 ? say(' Warnings: {list}.', ' Cảnh báo: {list}.', { list: zone.warnings.join('; ') }) : undefined;
  dns.sim.local(device, {
    title: say('Load zone {zone}', 'Nạp zone {zone}', { zone: zone.origin }),
    detail: zone.ok
      ? join(
          say('The name server loads {zone}: {count} records, serial {serial}. From now on it answers for the zone from this data.', 'Name server nạp {zone}: {count} record, serial {serial}. Từ giờ nó trả lời cho zone từ dữ liệu này.', {
            zone: zone.origin,
            count: zone.records.length,
            serial,
          }),
          warnings,
        )
      : join(
          say('The name server rejects the edited zone: {errors}. Without a usable copy it will answer SERVFAIL for every name in {zone}.', 'Name server từ chối zone vừa sửa: {errors}. Không có bản nào dùng được, nó sẽ trả lời SERVFAIL cho mọi tên trong {zone}.', {
            errors: zone.errors.join('; '),
            zone: zone.origin,
          }),
          warnings,
        ),
    status: zone.ok ? 'success' : 'error',
    state: [zonePanel(zone, device)],
  });
  return zone;
}
