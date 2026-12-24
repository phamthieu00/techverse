/**
 * What a stolen password table is worth. Two clocks run against each other:
 * how many guesses a second a cracking rig makes against each kind of hash,
 * and how long the login server needs to check one password with it.
 *
 * Where the numbers come from (all rounded, and stated as assumptions in the
 * lesson):
 *   - GPU rates for MD5, SHA-256 and bcrypt follow published hashcat 6.2.6
 *     benchmarks of one NVIDIA RTX 4090: 164 GH/s, 22 GH/s, and 184 kH/s for
 *     bcrypt at cost 5. Each bcrypt cost step halves the rate.
 *   - There is no benchmark of the same standing for Argon2id. It is limited
 *     by memory traffic, so the model takes 4,000 guesses a second at
 *     19 MiB × 2 passes and scales it inversely with memory × passes.
 *   - Server times are for one core of an ordinary cloud machine.
 */

export type Scheme =
  | { kind: 'md5' }
  | { kind: 'sha256' }
  | { kind: 'bcrypt'; cost: number }
  | { kind: 'argon2id'; memoryMiB: number; passes: number };

export const DAY = 86_400;

/** Guesses per second on one high-end GPU. */
export function guessesPerSecond(scheme: Scheme): number {
  switch (scheme.kind) {
    case 'md5':
      return 160e9;
    case 'sha256':
      return 22e9;
    case 'bcrypt':
      return 184_000 * 2 ** (5 - scheme.cost);
    case 'argon2id':
      return (4_000 * 19 * 2) / (scheme.memoryMiB * scheme.passes);
  }
}

/** Milliseconds one server core needs to check one password. */
export function verifyMs(scheme: Scheme): number {
  switch (scheme.kind) {
    case 'md5':
    case 'sha256':
      return 0.001;
    case 'bcrypt':
      return 60 * 2 ** (scheme.cost - 10);
    case 'argon2id':
      return 0.6 * scheme.memoryMiB * scheme.passes;
  }
}

/** Memory one check holds while it runs. bcrypt needs about 4 KiB, which is nothing here. */
export function verifyMiB(scheme: Scheme): number {
  return scheme.kind === 'argon2id' ? scheme.memoryMiB : 0;
}

/** MD5 as Paperboat stored it has no salt; every other scheme gives each account its own. */
export function isSalted(scheme: Scheme): boolean {
  return scheme.kind !== 'md5';
}

/**
 * Seconds until every account whose password is the `rank`-th guess has
 * fallen. Without a salt one computed hash is compared with the whole table;
 * with one, the same guess has to be hashed again for every account.
 */
export function secondsToRank(scheme: Scheme, rank: number, accounts: number, gpus = 1): number {
  return (rank * (isSalted(scheme) ? accounts : 1)) / (guessesPerSecond(scheme) * gpus);
}

/** How many guesses each account receives when a whole table is attacked for `days`. */
export function guessesPerAccount(scheme: Scheme, accounts: number, days: number, gpus: number): number {
  return (guessesPerSecond(scheme) * gpus * days * DAY) / (isSalted(scheme) ? accounts : 1);
}

export function schemeLabel(scheme: Scheme): string {
  switch (scheme.kind) {
    case 'md5':
      return 'MD5';
    case 'sha256':
      return 'SHA-256 + salt';
    case 'bcrypt':
      return `bcrypt, cost ${scheme.cost}`;
    case 'argon2id':
      return `Argon2id, m=${scheme.memoryMiB * 1024},t=${scheme.passes},p=1`;
  }
}

// --- bcrypt's input limit ---------------------------------------------------------------

export const BCRYPT_MAX_BYTES = 72;

export function utf8Bytes(text: string): number {
  return new TextEncoder().encode(text).length;
}

/** The part of a password that reaches bcrypt. Everything after byte 72 changes nothing. */
export function bytesBcryptIgnores(text: string): number {
  return Math.max(0, utf8Bytes(text) - BCRYPT_MAX_BYTES);
}

// --- Reading numbers --------------------------------------------------------------------

export interface Duration {
  en: string;
  vi: string;
}

/** A duration a person can compare at a glance: "6 ms", "8 hours", "13 years". */
export function humanDuration(seconds: number): Duration {
  const units: [number, string, string, string][] = [
    [365.25 * DAY, 'year', 'years', 'năm'],
    [DAY, 'day', 'days', 'ngày'],
    [3600, 'hour', 'hours', 'giờ'],
    [60, 'minute', 'minutes', 'phút'],
    [1, 'second', 'seconds', 'giây'],
  ];
  for (const [size, one, many, vi] of units) {
    if (seconds < size) continue;
    const value = round(seconds / size);
    return { en: `${number(value, 'en')} ${value === 1 ? one : many}`, vi: `${number(value, 'vi')} ${vi}` };
  }
  if (seconds < 0.001) return { en: 'under 1 ms', vi: 'dưới 1 ms' };
  const ms = Math.round(seconds * 1000);
  return { en: `${ms} ms`, vi: `${ms} ms` };
}

/** One decimal below ten, whole numbers above. */
function round(value: number): number {
  return value < 10 ? Math.round(value * 10) / 10 : Math.round(value);
}

export function number(value: number, locale: 'en' | 'vi'): string {
  const [whole = '0', fraction] = String(value).split('.');
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, locale === 'en' ? ',' : '.');
  return fraction ? `${grouped}${locale === 'en' ? '.' : ','}${fraction}` : grouped;
}

/** Large counts in words: 160 billion, 4,000. */
export function humanCount(value: number): Duration {
  const scales: [number, string, string][] = [
    [1e18, 'quintillion', 'tỷ tỷ'],
    [1e15, 'quadrillion', 'triệu tỷ'],
    [1e12, 'trillion', 'nghìn tỷ'],
    [1e9, 'billion', 'tỷ'],
    [1e6, 'million', 'triệu'],
  ];
  for (const [size, en, vi] of scales) {
    if (value < size) continue;
    const scaled = round(value / size);
    return { en: `${number(scaled, 'en')} ${en}`, vi: `${number(scaled, 'vi')} ${vi}` };
  }
  const plain = value < 10 ? round(value) : Math.round(value);
  return { en: number(plain, 'en'), vi: number(plain, 'vi') };
}
