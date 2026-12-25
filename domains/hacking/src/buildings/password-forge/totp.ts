/**
 * TOTP as RFC 6238 defines it, on top of HOTP from RFC 4226 with HMAC-SHA-1.
 * SHA-1 is written out here because the browser only offers an asynchronous
 * version and a trace is built synchronously. The tests hold it against the
 * published vectors. For teaching only: use a maintained library in production.
 */

/** The shared secret of the test vectors in both documents: 20 ASCII bytes. */
export const RFC_SECRET = '12345678901234567890';
export const STEP_SECONDS = 30;

const ascii = (text: string): number[] => Array.from(text, (character) => character.charCodeAt(0));
const rotate = (value: number, bits: number): number => ((value << bits) | (value >>> (32 - bits))) >>> 0;

function sha1(message: readonly number[]): number[] {
  const bitLength = message.length * 8;
  const bytes = [...message, 0x80];
  while (bytes.length % 64 !== 56) bytes.push(0);
  // Messages here are far shorter than 2^32 bits, so the upper half of the length is zero.
  bytes.push(0, 0, 0, 0, (bitLength >>> 24) & 255, (bitLength >>> 16) & 255, (bitLength >>> 8) & 255, bitLength & 255);
  let [h0, h1, h2, h3, h4] = [0x67452301, 0xefcdab89, 0x98badcfe, 0x10325476, 0xc3d2e1f0];
  for (let start = 0; start < bytes.length; start += 64) {
    const words: number[] = [];
    for (let index = 0; index < 80; index += 1) {
      if (index < 16) {
        const at = start + index * 4;
        words.push((((bytes[at] ?? 0) << 24) | ((bytes[at + 1] ?? 0) << 16) | ((bytes[at + 2] ?? 0) << 8) | (bytes[at + 3] ?? 0)) >>> 0);
      } else {
        words.push(rotate((words[index - 3] ?? 0) ^ (words[index - 8] ?? 0) ^ (words[index - 14] ?? 0) ^ (words[index - 16] ?? 0), 1));
      }
    }
    let [a, b, c, d, e] = [h0, h1, h2, h3, h4];
    words.forEach((word, index) => {
      const [mix, constant] =
        index < 20 ? [(b & c) | (~b & d), 0x5a827999] : index < 40 ? [b ^ c ^ d, 0x6ed9eba1] : index < 60 ? [(b & c) | (b & d) | (c & d), 0x8f1bbcdc] : [b ^ c ^ d, 0xca62c1d6];
      const next = (rotate(a, 5) + (mix >>> 0) + e + constant + word) >>> 0;
      [e, d, c, b, a] = [d, c, rotate(b, 30), a, next];
    });
    [h0, h1, h2, h3, h4] = [(h0 + a) >>> 0, (h1 + b) >>> 0, (h2 + c) >>> 0, (h3 + d) >>> 0, (h4 + e) >>> 0];
  }
  return [h0, h1, h2, h3, h4].flatMap((word) => [(word >>> 24) & 255, (word >>> 16) & 255, (word >>> 8) & 255, word & 255]);
}

/** Keys of up to 64 bytes, which covers every authenticator secret. */
function hmacSha1(key: string, message: readonly number[]): number[] {
  const padded = [...ascii(key), ...Array.from({ length: 64 }, () => 0)].slice(0, 64);
  return sha1([...padded.map((byte) => byte ^ 0x5c), ...sha1([...padded.map((byte) => byte ^ 0x36), ...message])]);
}

export const toHex = (bytes: readonly number[]): string => bytes.map((byte) => byte.toString(16).padStart(2, '0')).join('');

export interface CodeSteps {
  counter: number;
  hmac: string;
  /** Low four bits of the last byte: where the four bytes are taken from. */
  offset: number;
  /** Those four bytes with the top bit cleared. */
  truncated: number;
  code: string;
}

export function hotp(secret: string, counter: number, digits = 6): CodeSteps {
  const high = Math.floor(counter / 2 ** 32);
  const low = counter >>> 0;
  const message = [high, low].flatMap((word) => [(word >>> 24) & 255, (word >>> 16) & 255, (word >>> 8) & 255, word & 255]);
  const hmac = hmacSha1(secret, message);
  const offset = (hmac[19] ?? 0) & 15;
  const truncated = (((hmac[offset] ?? 0) & 127) * 2 ** 24) + ((hmac[offset + 1] ?? 0) << 16) + ((hmac[offset + 2] ?? 0) << 8) + (hmac[offset + 3] ?? 0);
  return { counter, hmac: toHex(hmac), offset, truncated, code: String(truncated % 10 ** digits).padStart(digits, '0') };
}

export const counterAt = (unixSeconds: number): number => Math.floor(unixSeconds / STEP_SECONDS);
export const totp = (secret: string, unixSeconds: number, digits = 6): CodeSteps => hotp(secret, counterAt(unixSeconds), digits);

export interface Verifier {
  secret: string;
  /** Time steps accepted on either side of the current one. */
  window: number;
  /** The last counter that was accepted, if the server remembers it. */
  lastUsed?: number;
}

export type Verdict = { ok: true; counter: number } | { ok: false; reason: 'no-match' | 'already-used' };

export function verify(verifier: Verifier, code: string, unixSeconds: number): Verdict {
  const now = counterAt(unixSeconds);
  for (let distance = -verifier.window; distance <= verifier.window; distance += 1) {
    const counter = now + distance;
    if (hotp(verifier.secret, counter).code !== code) continue;
    return verifier.lastUsed !== undefined && counter <= verifier.lastUsed ? { ok: false, reason: 'already-used' } : { ok: true, counter };
  }
  return { ok: false, reason: 'no-match' };
}

export const codesValidAtOnce = (window: number): number => 2 * window + 1;

/** Chance that at least one of `attempts` blind guesses is right. */
export const guessChance = (attempts: number, window: number, digits = 6): number => 1 - (1 - codesValidAtOnce(window) / 10 ** digits) ** attempts;

/** After how many guesses the chance passes one half. */
export const evenChanceAfter = (window: number, digits = 6): number => Math.round(Math.log(0.5) / Math.log(1 - codesValidAtOnce(window) / 10 ** digits));

/**
 * A phone whose clock is off by `drift` seconds gets in at any moment of the
 * step if the drift and the time spent typing fit into the window.
 */
export const alwaysAccepted = (driftSeconds: number, typingSeconds: number, window: number): boolean => Math.abs(driftSeconds) + typingSeconds <= window * STEP_SECONDS;

export const percent = (share: number): string => (share >= 0.1 ? `${(share * 100).toFixed(0)}%` : `${(share * 100).toFixed(2)}%`);
