import type { StatePanel } from '@techverse/lab-engine';
import { L, type LocalizedText } from '@techverse/i18n';

/**
 * DNSSEC reduced to what decides an answer: which keys a zone publishes, which
 * of them the parent vouches for with a DS record, and which key signed the
 * answer. Real cryptography is left out: a signature is "made by key N" or
 * "altered". Public keys are derived from a name, so they are the same on every
 * run; the key tag is computed from them as in RFC 4034, appendix B.
 */

export const ALGORITHM = 13; // ECDSAP256SHA256
export type Role = 'KSK' | 'ZSK';

export interface Key {
  zone: string;
  role: Role;
  tag: number;
  publicKey: string;
}

/** A small xorshift stream seeded from a text (FNV-1a). */
function bytesFrom(seed: string, count: number): number[] {
  let state = 0x811c9dc5;
  for (const char of seed) state = Math.imul(state ^ char.charCodeAt(0), 0x01000193) >>> 0;
  return Array.from({ length: count }, () => {
    state = (state ^ (state << 13)) >>> 0;
    state = (state ^ (state >>> 17)) >>> 0;
    state = (state ^ (state << 5)) >>> 0;
    return state & 0xff;
  });
}

const BASE64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

function base64(bytes: number[]): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const [a = 0, b, c] = bytes.slice(i, i + 3);
    const word = (a << 16) | ((b ?? 0) << 8) | (c ?? 0);
    out += BASE64.charAt(word >> 18) + BASE64.charAt((word >> 12) & 63);
    out += b === undefined ? '=' : BASE64.charAt((word >> 6) & 63);
    out += c === undefined ? '=' : BASE64.charAt(word & 63);
  }
  return out;
}

/** RFC 4034, appendix B: the ones'-complement-like sum of the RDATA, 16 bits. */
export function keyTag(rdata: number[]): number {
  const sum = rdata.reduce((total, byte, index) => total + (index & 1 ? byte : byte << 8), 0);
  return (sum + (sum >> 16)) & 0xffff;
}

export const flagsOf = (role: Role) => (role === 'KSK' ? 257 : 256);

export function makeKey(zone: string, owner: string, role: Role): Key {
  const publicKey = bytesFrom(`${zone}/${owner}/${role}`, 64);
  return { zone, role, tag: keyTag([flagsOf(role) >> 8, flagsOf(role) & 0xff, 3, ALGORITHM, ...publicKey]), publicKey: base64(publicKey) };
}

/** Stands in for the SHA-256 digest in a DS record: fixed per key, but not a real hash. */
export const digestOf = (key: Key) => bytesFrom(`ds:${key.publicKey}`, 32).map((byte) => byte.toString(16).padStart(2, '0')).join('').toUpperCase();

/** The DNSKEY RRset a zone publishes, and the keys that signed that RRset. */
export interface KeySet {
  keys: Key[];
  signedBy: number[];
}

export const keySet = (ksk: Key, ...zsks: Key[]): KeySet => ({ keys: [ksk, ...zsks], signedBy: [ksk.tag] });

export type Status = 'secure' | 'insecure' | 'bogus';
export type Reason = 'chain-complete' | 'no-ds' | 'no-key-for-ds' | 'unsigned' | 'unknown-signer' | 'altered';

/** Extended DNS Error (RFC 8914) that fits a reason. */
export const EDE: Partial<Record<Reason, string>> = { 'no-key-for-ds': '9 (DNSKEY Missing)', unsigned: '10 (RRSIGs Missing)', 'unknown-signer': '6 (DNSSEC Bogus)', altered: '6 (DNSSEC Bogus)' };

/** What a validating resolver concludes about one answer from a zone. An empty DS list is a proven absence. */
export function judge(ds: readonly number[], published: KeySet, answer: { signer: number | null; altered?: boolean }): { status: Status; reason: Reason } {
  if (ds.length === 0) return { status: 'insecure', reason: 'no-ds' };
  const entry = published.keys.some((key) => ds.includes(key.tag) && published.signedBy.includes(key.tag));
  if (!entry) return { status: 'bogus', reason: 'no-key-for-ds' };
  if (answer.signer === null) return { status: 'bogus', reason: 'unsigned' };
  if (!published.keys.some((key) => key.tag === answer.signer)) return { status: 'bogus', reason: 'unknown-signer' };
  return answer.altered ? { status: 'bogus', reason: 'altered' } : { status: 'secure', reason: 'chain-complete' };
}

export const REASON_TEXT: Record<Reason, LocalizedText> = {
  'chain-complete': L('every link checks out', 'mọi mắt xích đều khớp'),
  'no-ds': L('the parent proves that there is no DS, so there is nothing to check', 'zone cha chứng minh không có DS, nên không có gì để kiểm tra'),
  'no-key-for-ds': L('no DNSKEY of the zone matches a DS record at the parent', 'không DNSKEY nào của zone khớp với bản ghi DS ở zone cha'),
  unsigned: L('the parent promises signatures, the answer has none', 'zone cha hứa có chữ ký, câu trả lời lại không có'),
  'unknown-signer': L('the answer is signed by a key that is not in the DNSKEY set the resolver holds', 'câu trả lời do một khoá không có trong bộ DNSKEY mà resolver đang giữ ký'),
  altered: L('the signature does not fit the data', 'chữ ký không khớp với dữ liệu'),
};

// --- Proof that a name does not exist -------------------------------------------------------------

/** RFC 4034, section 6.1: compare label by label from the right, in lower case. */
export function canonicalOrder(names: readonly string[]): string[] {
  const labels = (name: string) => name.toLowerCase().split('.').filter(Boolean).reverse();
  return [...names].sort((a, b) => {
    const [x, y] = [labels(a), labels(b)];
    for (let i = 0; i < Math.min(x.length, y.length); i += 1) {
      const [p = '', q = ''] = [x[i], y[i]];
      if (p !== q) return p < q ? -1 : 1;
    }
    return x.length - y.length;
  });
}

export interface Nsec {
  owner: string;
  next: string;
}

/** One NSEC record per name, the last one pointing back to the first. */
export function nsecChain(names: readonly string[]): Nsec[] {
  const sorted = canonicalOrder(names);
  return sorted.map((owner, index) => ({ owner, next: sorted[(index + 1) % sorted.length] ?? owner }));
}

/** The record that proves `name` absent, or null when the name exists. */
export function covering(chain: readonly Nsec[], name: string): Nsec | null {
  if (chain.some((record) => record.owner === name)) return null;
  const before = canonicalOrder([...chain.map((record) => record.owner), name]);
  const owner = before[before.indexOf(name) - 1];
  return chain.find((record) => record.owner === owner) ?? null;
}

// --- Shared world ------------------------------------------------------------------------------------

export const ZONE = 'shop.example';
export const ADDRESS = { root: '192.0.2.1', registry: '192.0.2.10', oldNs: '192.0.2.54', newNs: '203.0.113.53', plain: '198.51.100.53', validating: '203.0.113.9', web: '198.51.100.80', forged: '198.51.100.66' } as const;

export const OLD_KEYS = { ksk: makeKey(ZONE, 'old-dns', 'KSK'), zsk: makeKey(ZONE, 'old-dns', 'ZSK') };
export const NEW_KEYS = { ksk: makeKey(ZONE, 'new-dns', 'KSK'), zsk: makeKey(ZONE, 'new-dns', 'ZSK') };
export const TLD_KEYS = { ksk: makeKey('example', 'registry', 'KSK'), zsk: makeKey('example', 'registry', 'ZSK') };
export const ROOT_KEYS = { ksk: makeKey('.', 'root', 'KSK'), zsk: makeKey('.', 'root', 'ZSK') };

export const dsRecord = (key: Key, ttl = 86400) => `${key.zone}.\t\t${ttl}\tIN\tDS\t${key.tag} ${ALGORITHM} 2 ${digestOf(key)}`;

export function keysPanel(id: string, nodeId: string, title: LocalizedText, set: KeySet): StatePanel {
  return { id, nodeId, title, columns: ['DNSKEY', L('flags', 'cờ'), 'key tag'], rows: set.keys.map((key) => [key.role, String(flagsOf(key.role)), String(key.tag)]) };
}
