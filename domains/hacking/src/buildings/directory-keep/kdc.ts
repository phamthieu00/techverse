/**
 * A domain controller, as far as this building needs one: it decides whether
 * a service ticket is issued and with which key it is encrypted. The rules
 * follow Microsoft's description of the changes for CVE-2026-20833 (KB5073381).
 * How long guessing takes is worked out from assumed speeds, not measured.
 */

export type Etype = 'AES256' | 'AES128' | 'RC4';

/** Bits of `msDS-SupportedEncryptionTypes`. */
const BIT: Record<Etype, number> = { RC4: 0x4, AES128: 0x8, AES256: 0x10 };
/** The value that events 4768 and 4769 show for a ticket. */
export const TICKET_TYPE: Record<Etype, string> = { AES256: '0x12', AES128: '0x11', RC4: '0x17' };
const STRONGEST_FIRST: readonly Etype[] = ['AES256', 'AES128', 'RC4'];

export const AES_ONLY = 0x18;
export const AES_AND_RC4 = 0x1c;

export type Password = 'old' | 'human' | 'random' | 'managed';

export interface ServiceAccount {
  name: string;
  spn: string;
  /** Which keys the directory holds. They are made when the password is set. */
  keys: readonly Etype[];
  /** `msDS-SupportedEncryptionTypes`, if somebody has set it. */
  supported?: number;
  password: Password;
  passwordSet: string;
}

export const ALL_KEYS: readonly Etype[] = ['AES256', 'AES128', 'RC4'];
/** What a current Windows client offers, and what an old appliance does. */
export const MODERN: readonly Etype[] = ALL_KEYS;
export const LEGACY: readonly Etype[] = ['RC4'];

export type TicketResult = { ok: true; etype: Etype } | { ok: false; code: '0xE'; event?: 203 | 204 | 208 | 209 };

/** `assumed` stands for DefaultDomainSupportedEncTypes: what holds for accounts without a value of their own. */
export function serviceTicket(account: ServiceAccount, client: readonly Etype[], assumed: number): TicketResult {
  const mask = account.supported ?? assumed;
  const etype = STRONGEST_FIRST.find((type) => (mask & BIT[type]) !== 0 && account.keys.includes(type) && client.includes(type));
  if (etype) return { ok: true, etype };
  if ((mask & BIT.RC4) !== 0) return { ok: false, code: '0xE' };
  const hasAes = account.keys.some((key) => key !== 'RC4');
  if (account.supported === undefined) return { ok: false, code: '0xE', event: hasAes ? 203 : 204 };
  return { ok: false, code: '0xE', event: hasAes ? 208 : 209 };
}

/** Whether somebody who offers nothing but RC4 gets a ticket that is quick to guess at. */
export const rc4Obtainable = (account: ServiceAccount, assumed: number): boolean => serviceTicket(account, LEGACY, assumed).ok;

/** After how many tries a good word list with rules arrives at the password. */
const TRIES: Record<Password, number> = { old: 1e9, human: 1e12, random: 94 ** 25, managed: 94 ** 100 };
/**
 * Assumed tries per second of one well equipped attacker. The gap is real:
 * the RC4 key is one fast, unsalted hash of the password, the AES key takes
 * 4,096 salted rounds of PBKDF2 by default. The absolute numbers are not a benchmark.
 */
export const TRIES_PER_SECOND: Record<Etype, number> = { RC4: 3e9, AES128: 1e6, AES256: 1e6 };

export const secondsToGuess = (password: Password, etype: Etype): number => TRIES[password] / TRIES_PER_SECOND[etype];
export const DAY_SECONDS = 86_400;
/** How long an attacker is assumed to keep trying. */
export const PATIENCE_DAYS = 30;
export const guessable = (password: Password, etype: Etype): boolean => secondsToGuess(password, etype) <= PATIENCE_DAYS * DAY_SECONDS;

export function durationText(seconds: number): { en: string; vi: string } {
  const pick = (value: number, en: string, vi: string) => ({ en: `about ${value} ${en}${value === 1 ? '' : 's'}`, vi: `khoảng ${value} ${vi}` });
  if (seconds < 1) return { en: 'less than a second', vi: 'chưa tới một giây' };
  if (seconds < 120) return pick(Math.round(seconds), 'second', 'giây');
  if (seconds < 7200) return pick(Math.round(seconds / 60), 'minute', 'phút');
  if (seconds < 2 * DAY_SECONDS) return pick(Math.round(seconds / 3600), 'hour', 'giờ');
  if (seconds < 1000 * DAY_SECONDS) return pick(Math.round(seconds / DAY_SECONDS), 'day', 'ngày');
  return { en: 'longer than anybody lives', vi: 'lâu hơn cả một đời người' };
}
