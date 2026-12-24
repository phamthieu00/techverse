/**
 * IPv4 arithmetic. Addresses are unsigned 32-bit numbers; every function is
 * pure and rejects malformed input by returning `null` rather than throwing,
 * because much of the input comes from learners typing into a lab.
 */
export type Ip = number;

export interface Cidr {
  network: Ip;
  prefix: number;
}

const OCTET = /^(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)$/;

export function parseIp(text: string): Ip | null {
  const parts = text.trim().split('.');
  if (parts.length !== 4 || !parts.every((part) => OCTET.test(part))) return null;
  return parts.reduce((value, part) => value * 256 + Number(part), 0);
}

export function formatIp(ip: Ip): string {
  return [ip >>> 24, (ip >>> 16) & 255, (ip >>> 8) & 255, ip & 255].join('.');
}

export const maskOf = (prefix: number): Ip => (prefix === 0 ? 0 : (0xffffffff << (32 - prefix)) >>> 0);

/** `a.b.c.d/n`, a bare address (a /32) or `any` (0.0.0.0/0). The network is normalised. */
export function parseCidr(text: string): Cidr | null {
  const trimmed = text.trim().toLowerCase();
  if (trimmed === 'any' || trimmed === '*' || trimmed === 'default') return { network: 0, prefix: 0 };
  const [address, length, extra] = trimmed.split('/');
  if (extra !== undefined || address === undefined) return null;
  const ip = parseIp(address);
  if (ip === null) return null;
  if (length === undefined) return { network: ip, prefix: 32 };
  if (!/^\d{1,2}$/.test(length)) return null;
  const prefix = Number(length);
  if (prefix > 32) return null;
  return { network: (ip & maskOf(prefix)) >>> 0, prefix };
}

/** An interface address such as `192.168.10.1/24`: the host part is kept. */
export function parseInterfaceAddress(text: string): { ip: Ip; prefix: number } | null {
  const [address, length, extra] = text.split('/');
  if (extra !== undefined) return null;
  const ip = address === undefined ? null : parseIp(address);
  const prefix = length === undefined ? 32 : Number(length);
  if (ip === null || !Number.isInteger(prefix) || prefix < 0 || prefix > 32) return null;
  return { ip, prefix };
}

export const contains = (cidr: Cidr, ip: Ip): boolean => ((ip & maskOf(cidr.prefix)) >>> 0) === cidr.network;

export const formatCidr = (cidr: Cidr): string => (cidr.prefix === 0 ? '0.0.0.0/0' : `${formatIp(cidr.network)}/${cidr.prefix}`);

export interface SubnetInfo {
  network: Ip;
  broadcast: Ip;
  mask: Ip;
  wildcard: Ip;
  prefix: number;
  firstHost: Ip;
  lastHost: Ip;
  /** Addresses a host may use. /31 links use both (RFC 3021); /32 is a single host. */
  usable: number;
  total: number;
}

export function subnetInfo(ip: Ip, prefix: number): SubnetInfo {
  const mask = maskOf(prefix);
  const network = (ip & mask) >>> 0;
  const wildcard = ~mask >>> 0;
  const broadcast = (network | wildcard) >>> 0;
  const total = 2 ** (32 - prefix);
  if (prefix >= 31) return { network, broadcast, mask, wildcard, prefix, firstHost: network, lastHost: broadcast, usable: total, total };
  return { network, broadcast, mask, wildcard, prefix, firstHost: network + 1, lastHost: broadcast - 1, usable: total - 2, total };
}

/** `11000000.10101000.00001010.01000110` */
export function toBits(ip: Ip): string {
  return formatIp(ip)
    .split('.')
    .map((octet) => Number(octet).toString(2).padStart(8, '0'))
    .join('.');
}

/** `any`, a single port or an inclusive range `8000-8099`. */
export function parsePortMatch(text: string): { from: number; to: number } | null {
  const trimmed = text.trim().toLowerCase();
  if (trimmed === 'any' || trimmed === '*' || trimmed === '') return { from: 0, to: 65535 };
  const match = /^(\d{1,5})(?:\s*-\s*(\d{1,5}))?$/.exec(trimmed);
  if (!match) return null;
  const from = Number(match[1]);
  const to = match[2] === undefined ? from : Number(match[2]);
  if (from > 65535 || to > 65535 || from > to) return null;
  return { from, to };
}
