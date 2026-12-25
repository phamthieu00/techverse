import { L } from '@techverse/i18n';
import type { TraceLink, TraceNode } from '@techverse/lab-engine';
import { concat, hmac, sha256, utf8 } from './sha256';

/**
 * A TOY cipher with the real shape of the modes people use. Never encrypt
 * anything with it.
 *
 * The block cipher is a small Feistel network with blocks of 8 bytes (AES has
 * 16), the CTR keystream comes from HMAC, and the tag of the `gcm` mode is an
 * HMAC cut to 16 bytes instead of GHASH. What the lessons rely on is the
 * same: equal blocks stay equal in ECB, CTR is an XOR with a keystream chosen
 * by key and nonce, and a tag covers ciphertext, nonce and associated data.
 */

export type Mode = 'ecb' | 'cbc' | 'ctr' | 'gcm';
export const BLOCK = 8;
export const TAG = 16;

export const xor = (a: Uint8Array, b: Uint8Array): Uint8Array => a.slice(0, Math.min(a.length, b.length)).map((byte, index) => byte ^ (b[index] ?? 0));

const half = (key: Uint8Array, round: number, side: Uint8Array): Uint8Array => sha256(concat(key, Uint8Array.of(round), side)).slice(0, BLOCK / 2);

function encryptBlock(key: Uint8Array, block: Uint8Array): Uint8Array {
  let left: Uint8Array = block.slice(0, BLOCK / 2);
  let right: Uint8Array = block.slice(BLOCK / 2);
  for (let round = 0; round < 6; round++) [left, right] = [right, xor(left, half(key, round, right))];
  return concat(left, right);
}

function decryptBlock(key: Uint8Array, block: Uint8Array): Uint8Array {
  let left: Uint8Array = block.slice(0, BLOCK / 2);
  let right: Uint8Array = block.slice(BLOCK / 2);
  for (let round = 5; round >= 0; round--) [left, right] = [xor(right, half(key, round, left)), left];
  return concat(left, right);
}

export const blocks = (data: Uint8Array): Uint8Array[] => Array.from({ length: Math.ceil(data.length / BLOCK) }, (_, index) => data.slice(index * BLOCK, (index + 1) * BLOCK));

function pad(data: Uint8Array): Uint8Array {
  const missing = BLOCK - (data.length % BLOCK);
  return concat(data, new Uint8Array(missing).fill(missing));
}

/** Undefined if the padding makes no sense. */
function unpad(data: Uint8Array): Uint8Array | undefined {
  const count = data.at(-1) ?? 0;
  if (count < 1 || count > BLOCK || data.slice(-count).some((byte) => byte !== count)) return undefined;
  return data.slice(0, -count);
}

function keystream(key: Uint8Array, nonce: Uint8Array, length: number): Uint8Array {
  const parts: Uint8Array[] = [];
  for (let counter = 0; counter * 32 < length; counter++) parts.push(hmac(key, concat(nonce, Uint8Array.of(counter))));
  return concat(...parts).slice(0, length);
}

function tagOf(key: Uint8Array, nonce: Uint8Array, aad: Uint8Array, ciphertext: Uint8Array): Uint8Array {
  // The length of the associated data keeps its end apart from the start of the ciphertext.
  return hmac(sha256(concat(utf8('tag'), key)), concat(Uint8Array.of(aad.length), aad, nonce, ciphertext)).slice(0, TAG);
}

export interface Sealed {
  mode: Mode;
  nonce: Uint8Array;
  ciphertext: Uint8Array;
  /** Only the authenticated mode has one. */
  tag?: Uint8Array;
}

export function seal(mode: Mode, key: Uint8Array, nonce: Uint8Array, plaintext: Uint8Array, aad: Uint8Array = new Uint8Array()): Sealed {
  if (mode === 'ecb') return { mode, nonce: new Uint8Array(), ciphertext: concat(...blocks(pad(plaintext)).map((block) => encryptBlock(key, block))) };
  if (mode === 'cbc') {
    let previous: Uint8Array = nonce.slice(0, BLOCK);
    const out = blocks(pad(plaintext)).map((block) => (previous = encryptBlock(key, xor(block, previous))));
    return { mode, nonce, ciphertext: concat(...out) };
  }
  const ciphertext = xor(plaintext, keystream(key, nonce, plaintext.length));
  return { mode, nonce, ciphertext, ...(mode === 'gcm' ? { tag: tagOf(key, nonce, aad, ciphertext) } : {}) };
}

/** The plaintext, or undefined if the cipher noticed that something is wrong. */
export function open(key: Uint8Array, sealed: Sealed, aad: Uint8Array = new Uint8Array()): Uint8Array | undefined {
  const { mode, nonce, ciphertext, tag } = sealed;
  if (mode === 'ecb') return unpad(concat(...blocks(ciphertext).map((block) => decryptBlock(key, block))));
  if (mode === 'cbc') {
    const all = blocks(ciphertext);
    return unpad(concat(...all.map((block, index) => xor(decryptBlock(key, block), all[index - 1] ?? nonce.slice(0, BLOCK)))));
  }
  if (mode === 'gcm' && !(tag && sameBytes(tag, tagOf(key, nonce, aad, ciphertext)))) return undefined;
  return xor(ciphertext, keystream(key, nonce, ciphertext.length));
}

/** Looks at every byte, whatever the first ones say. In Node.js: `crypto.timingSafeEqual`. */
export function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let difference = 0;
  a.forEach((byte, index) => {
    difference |= byte ^ (b[index] ?? 0);
  });
  return difference === 0;
}

/** HKDF (RFC 5869) for up to 32 bytes: extract, then one round of expand. */
export const hkdf = (secret: Uint8Array, salt: string, info: string): Uint8Array => hmac(hmac(utf8(salt), secret), concat(utf8(info), Uint8Array.of(1)));

/** Stands in for `randomBytes(12)`: different for every `draw`, and the same in every run of the simulation. */
export const drawNonce = (draw: number): Uint8Array => sha256(utf8(`draw ${draw}`)).slice(0, 12);

export const flip = (data: Uint8Array, index: number, mask: number): Uint8Array => data.map((byte, at) => (at === index ? byte ^ mask : byte));

// --- The stage -------------------------------------------------------------------------------

type NodeId = 'app' | 'keys' | 'db' | 'intruder' | 'reader';

const NODES: Record<NodeId, TraceNode> = {
  keys: { id: 'keys', kind: 'storage', label: L('Key', 'Khoá'), caption: L('from the KMS or the vault', 'từ KMS hoặc vault'), position: { x: 0, y: 40 } },
  app: { id: 'app', kind: 'server', label: L('Writer', 'Bên ghi'), caption: 'orders-app', position: { x: 0, y: 200 } },
  db: { id: 'db', kind: 'database', label: L('Database', 'Database'), caption: L('stores ciphertext', 'lưu ciphertext'), position: { x: 320, y: 200 } },
  intruder: { id: 'intruder', kind: 'user', label: L('Somebody with database access', 'Ai đó vào được database'), caption: L('has no key', 'không có khoá'), position: { x: 320, y: 20 } },
  reader: { id: 'reader', kind: 'server', label: L('Reader', 'Bên đọc'), caption: 'orders-app', position: { x: 640, y: 200 } },
};

const PAIRS: [NodeId, NodeId, string][] = [
  ['keys', 'app', 'key'],
  ['app', 'db', 'SQL'],
  ['intruder', 'db', 'SQL'],
  ['db', 'reader', 'SQL'],
];

export function cipherStage(ids: NodeId[]): { nodes: TraceNode[]; links: TraceLink[]; lanes: string[] } {
  return {
    nodes: ids.map((id) => NODES[id]),
    links: PAIRS.filter(([a, b]) => ids.includes(a) && ids.includes(b)).map(([a, b, label]) => ({ id: `${a}-${b}`, a, b, label })),
    lanes: ids,
  };
}
