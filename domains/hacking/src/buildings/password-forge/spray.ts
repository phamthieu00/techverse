/**
 * Paperboat's staff and partner portal through one night of password spraying
 * and the Monday morning after it. The attacker has a list of account names
 * and three passwords people like, tries each password once against every
 * account, and spreads the attempts over a few hundred home connections.
 *
 * Everything is deterministic: the same defences always give the same night.
 */

export const ACCOUNTS = 420;
export const ROUNDS = 3;
export const SPRAY_ADDRESSES = 252;
/** Seconds between two attempts: 1,260 attempts fill the eight hours from 21:00 to 05:00. */
export const SPRAY_GAP = 23;
export const OFFICE_NAT = '203.0.113.50';

const HOUR = 3600;
/** Times are seconds after 21:00 on Sunday. Monday 08:00 is eleven hours later. */
export const MORNING = 11 * HOUR;

export interface Defences {
  /** Consecutive failures within `lockoutWindow` seconds that lock an account. */
  lockoutThreshold: number;
  lockoutWindow: number;
  blockedAddresses: string[];
  /** Login attempts per minute and address, or null for no limit. */
  perAddressPerMinute: number | null;
  /** The year people put in their password after the last forced change. */
  passwordYear: number;
  /** Known-bad passwords (leaked lists, the company name, seasons) were refused and replaced. */
  bannedPasswords: boolean;
  /** Who needs a second factor: nobody, the four administrators, or any unfamiliar device. */
  secondFactor: 'none' | 'admins' | 'new-devices';
  /** Distinct accounts failing from unfamiliar devices within an hour that trip the portal-wide brake. */
  globalBrake: number | null;
}

export const TODAY: Defences = {
  lockoutThreshold: 10,
  lockoutWindow: 30 * 60,
  blockedAddresses: [],
  perAddressPerMinute: null,
  passwordYear: 2026,
  bannedPasswords: false,
  secondFactor: 'none',
  globalBrake: null,
};

export type Verdict = 'ok' | 'bad-password' | 'locked' | 'blocked-address' | 'rate-limited' | 'second-factor' | 'brake';

export interface LoginEvent {
  at: number;
  account: number;
  address: string;
  /** The portal has seen this device succeed before. */
  familiar: boolean;
  who: 'attacker' | 'staff';
  round: number;
  verdict: Verdict;
}

const PREDICTABLE = ['season', 'brand', 'welcome'] as const;
type Predictable = (typeof PREDICTABLE)[number];

/** Eleven of 420 accounts use a password the attacker will try: five, four and two. */
const WEAK: Record<number, Predictable> = {
  17: 'season', 58: 'season', 143: 'season', 211: 'season', 390: 'season',
  9: 'brand', 102: 'brand', 266: 'brand', 347: 'brand',
  74: 'welcome', 305: 'welcome',
};

const ADMINS = [3, 58, 200, 411];

export const accountName = (index: number) => `u${String(index + 1001)}`;
export const isAdmin = (index: number) => ADMINS.includes(index);

function weakPassword(kind: Predictable, year: number): string {
  if (kind === 'season') return `Winter${year}!`;
  if (kind === 'brand') return `Paperboat${year}!`;
  return 'Welcome123!';
}

function passwordOf(account: number, defences: Defences): string {
  const kind = WEAK[account];
  if (kind === undefined || defences.bannedPasswords) return `unique-${account}`;
  // A forced change moves the year. "Welcome123!" has no year, so its owners count on.
  if (kind === 'welcome' && defences.passwordYear !== TODAY.passwordYear) return 'Welcome124!';
  return weakPassword(kind, defences.passwordYear);
}

/** What the attacker tries: the same three habits, with whatever year is current. */
export function sprayList(year: number): string[] {
  return PREDICTABLE.map((kind) => weakPassword(kind, year));
}

/** Home connections in documentation ranges, reused in the same order every round. */
export function sprayAddress(attempt: number): string {
  const index = attempt % SPRAY_ADDRESSES;
  return index < 126 ? `198.51.100.${index + 1}` : `203.0.113.${index + 3}`;
}

interface Attempt {
  at: number;
  account: number;
  address: string;
  familiar: boolean;
  who: 'attacker' | 'staff';
  round: number;
  password: string | null;
}

function nightAttempts(defences: Defences): Attempt[] {
  const list = sprayList(defences.passwordYear);
  const attempts: Attempt[] = [];
  for (let round = 0; round < ROUNDS; round += 1) {
    for (let index = 0; index < ACCOUNTS; index += 1) {
      const n = round * ACCOUNTS + index;
      attempts.push({ at: n * SPRAY_GAP, account: index, address: sprayAddress(n), familiar: false, who: 'attacker', round: round + 1, password: list[round] ?? '' });
    }
  }
  return attempts;
}

export const MORNING_LOGINS = 140;

/** How many times each morning login is mistyped first: mostly never, sometimes four times. */
export function typos(index: number): number {
  if (index % 12 === 5) return 4;
  if (index % 5 === 2) return 1;
  return 0;
}

function morningAttempts(): Attempt[] {
  const attempts: Attempt[] = [];
  for (let index = 0; index < MORNING_LOGINS; index += 1) {
    const account = (index * 3 + 1) % ACCOUNTS;
    const start = MORNING + index * 25;
    for (let miss = 0; miss < typos(index); miss += 1) {
      attempts.push({ at: start + miss * 8, account, address: OFFICE_NAT, familiar: true, who: 'staff', round: 0, password: null });
    }
    attempts.push({ at: start + typos(index) * 8, account, address: OFFICE_NAT, familiar: true, who: 'staff', round: 0, password: 'own' });
  }
  return attempts.sort((a, b) => a.at - b.at || a.account - b.account);
}

export interface NightResult {
  events: LoginEvent[];
  /** Accounts the attacker is logged in to. */
  opened: number[];
  /** Staff who could not log in on Monday morning although they knew their password. */
  staffShutOut: number[];
  lockouts: number;
  /** Seconds after 21:00 at which the portal-wide brake went on, or null. */
  brakeAt: number | null;
}

export function runNight(defences: Defences): NightResult {
  const failures = new Map<number, number[]>();
  const lockedUntil = new Map<number, number>();
  const perAddress = new Map<string, number[]>();
  const strangers: { at: number; account: number }[] = [];
  const events: LoginEvent[] = [];
  const opened = new Set<number>();
  const shutOut = new Set<number>();
  let lockouts = 0;
  let brakeAt: number | null = null;

  const judge = (attempt: Attempt): Verdict => {
    if (defences.blockedAddresses.includes(attempt.address)) return 'blocked-address';
    if (defences.perAddressPerMinute !== null) {
      const recent = (perAddress.get(attempt.address) ?? []).filter((at) => attempt.at - at < 60);
      if (recent.length >= defences.perAddressPerMinute) return 'rate-limited';
      perAddress.set(attempt.address, [...recent, attempt.at]);
    }
    if (brakeAt !== null && !attempt.familiar) return 'brake';
    if ((lockedUntil.get(attempt.account) ?? -1) > attempt.at) return 'locked';
    const right = attempt.password === 'own' || attempt.password === passwordOf(attempt.account, defences);
    if (!right) {
      const recent = [...(failures.get(attempt.account) ?? []).filter((at) => attempt.at - at < defences.lockoutWindow), attempt.at];
      failures.set(attempt.account, recent);
      if (recent.length >= defences.lockoutThreshold) {
        lockedUntil.set(attempt.account, attempt.at + defences.lockoutWindow);
        failures.delete(attempt.account);
        lockouts += 1;
      }
      if (!attempt.familiar) {
        strangers.push({ at: attempt.at, account: attempt.account });
        const lastHour = new Set(strangers.filter((entry) => attempt.at - entry.at < HOUR).map((entry) => entry.account));
        if (defences.globalBrake !== null && brakeAt === null && lastHour.size >= defences.globalBrake) brakeAt = attempt.at;
      }
      return 'bad-password';
    }
    failures.delete(attempt.account);
    const needsFactor = !attempt.familiar && (defences.secondFactor === 'new-devices' || (defences.secondFactor === 'admins' && isAdmin(attempt.account)));
    return needsFactor ? 'second-factor' : 'ok';
  };

  for (const attempt of [...nightAttempts(defences), ...morningAttempts()]) {
    const verdict = judge(attempt);
    events.push({ at: attempt.at, account: attempt.account, address: attempt.address, familiar: attempt.familiar, who: attempt.who, round: attempt.round, verdict });
    if (attempt.who === 'attacker' && verdict === 'ok') opened.add(attempt.account);
    if (attempt.password === 'own' && verdict !== 'ok') shutOut.add(attempt.account);
  }
  return { events, opened: [...opened], staffShutOut: [...shutOut], lockouts, brakeAt };
}

/** Wall-clock time of an event, starting from 21:00. */
export function clock(at: number): string {
  const total = (21 * HOUR + Math.floor(at)) % (24 * HOUR);
  const part = (value: number) => String(value).padStart(2, '0');
  return `${part(Math.floor(total / HOUR))}:${part(Math.floor((total % HOUR) / 60))}:${part(total % 60)}`;
}
