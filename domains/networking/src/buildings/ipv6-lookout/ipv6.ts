import { formatIp, parseIp } from '../../sim';

/**
 * IPv6 address arithmetic. An address is eight groups of 16 bits; every
 * function is pure and returns `null` for malformed input.
 */
export type Ip6 = readonly number[];

const GROUP = /^[0-9a-f]{1,4}$/;

export function parseIp6(text: string): Ip6 | null {
  const halves = text.trim().toLowerCase().split('::');
  if (halves.length > 2) return null;
  const groups = (half: string | undefined) => (half ? half.split(':') : []);
  const head = groups(halves[0]);
  const tail = groups(halves[1]);
  if (![...head, ...tail].every((part) => GROUP.test(part))) return null;
  const missing = 8 - head.length - tail.length;
  if (halves.length === 1 ? missing !== 0 : missing < 1) return null;
  return [...head, ...Array.from({ length: halves.length === 1 ? 0 : missing }, () => '0'), ...tail].map((part) => parseInt(part, 16));
}

/** RFC 5952: lower case, no leading zeros, `::` for the longest run of at least two zero groups, the first one on a tie. */
export function formatIp6(ip: Ip6): string {
  let best = { start: -1, length: 1 };
  for (let start = 0; start < 8; start += 1) {
    let length = 0;
    while (start + length < 8 && ip[start + length] === 0) length += 1;
    if (length > best.length) best = { start, length };
  }
  const hex = (groups: Ip6) => groups.map((group) => group.toString(16)).join(':');
  return best.start < 0 ? hex(ip) : `${hex(ip.slice(0, best.start))}::${hex(ip.slice(best.start + best.length))}`;
}

const must = (text: string): Ip6 => {
  const ip = parseIp6(text);
  if (!ip) throw new Error(`not an IPv6 address: ${text}`);
  return ip;
};

/** Joins the first four groups of a /64 with an interface identifier of four groups. */
export const withInterfaceId = (prefix: string, iid: Ip6): string => formatIp6([...must(prefix).slice(0, 4), ...iid]);

/** The old way to make an interface identifier: the MAC address with `ff:fe` in the middle and one bit flipped. */
export function eui64(mac: string): Ip6 {
  const bytes = mac.split(':').map((part) => parseInt(part, 16));
  const [a = 0, b = 0, c = 0, d = 0, e = 0, f = 0] = bytes;
  return [((a ^ 2) << 8) | b, (c << 8) | 0xff, 0xfe00 | d, (e << 8) | f];
}

/**
 * Stands in for the hash over prefix and secret key of RFC 7217 and for the
 * random identifiers of RFC 8981: looks random, but the same seed always gives
 * the same result.
 */
export function opaqueId(seed: string): Ip6 {
  let hash = 0x811c9dc5;
  return Array.from({ length: 4 }, (_, round) => {
    for (const char of `${round}/${seed}`) hash = Math.imul(hash ^ char.charCodeAt(0), 0x01000193) >>> 0;
    return ((hash >>> 16) ^ hash) & 0xffff;
  });
}

/** The multicast group that every owner of an address listens to: ff02::1:ff plus the last 24 bits. */
export function solicitedNode(address: string): string {
  const ip = must(address);
  return formatIp6([0xff02, 0, 0, 0, 0, 1, 0xff00 | ((ip[6] ?? 0) & 0xff), ip[7] ?? 0]);
}

export const NAT64_PREFIX = '64:ff9b::';

/** An IPv4 address inside the well-known NAT64 prefix 64:ff9b::/96 (RFC 6052). */
export function toNat64(ipv4: string): string {
  const ip = parseIp(ipv4);
  if (ip === null) throw new Error(`not an IPv4 address: ${ipv4}`);
  return formatIp6([...must(NAT64_PREFIX).slice(0, 6), ip >>> 16, ip & 0xffff]);
}

export function fromNat64(address: string): string | null {
  const ip = parseIp6(address);
  if (!ip || !must(NAT64_PREFIX).slice(0, 6).every((group, index) => ip[index] === group)) return null;
  return formatIp((((ip[6] ?? 0) << 16) | (ip[7] ?? 0)) >>> 0);
}

/** Constants of the protocols. */
export const TIMES = {
  /** RFC 4861: three solicitations, one second apart, before a neighbour counts as unreachable. */
  solicitations: 3,
  retransMs: 1000,
  /** RFC 8305: how long a client waits for the first address before it also tries the next one. */
  attemptDelayMs: 250,
} as const;
export const NEIGHBOUR_FAILURE_MS = TIMES.solicitations * TIMES.retransMs;
