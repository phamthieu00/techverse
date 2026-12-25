/**
 * Log lines and the clocks that wrote them. Every source prints the time of
 * its own clock in its own zone. To compare two sources, both have to be
 * brought back to UTC, and that takes two corrections: the zone the source
 * writes in, and the error of its clock.
 *
 * All times are seconds since the epoch. Nothing here reads a real clock.
 */

export const HOUR = 3600;
export const MINUTE = 60;

/** 3 November 2026, 00:00 UTC, a Tuesday. */
export const DAY = Date.UTC(2026, 10, 3) / 1000;
export const at = (hours: number, minutes: number, seconds = 0): number => DAY + hours * HOUR + minutes * MINUTE + seconds;

export interface Clock {
  /** Zone the source writes in, as seconds east of UTC. */
  zone: number;
  /** How far the clock of the source is ahead of true time, in seconds. Negative: behind. */
  ahead: number;
}

export const UTC: Clock = { zone: 0, ahead: 0 };

const iso = (seconds: number): string => new Date(seconds * 1000).toISOString();
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** `02:31:07` */
export const clockText = (seconds: number): string => iso(seconds).slice(11, 19);
/** `Nov 03 02:31:07`, the way classic syslog prints it: no year and no zone. */
export const syslogText = (seconds: number): string => `${MONTHS[Number(iso(seconds).slice(5, 7)) - 1] ?? ''} ${iso(seconds).slice(8, 10)} ${clockText(seconds)}`;
/** `2026-11-03T02:31:07Z` */
export const utcText = (seconds: number): string => `${iso(seconds).slice(0, 19)}Z`;

/** What a source prints for something that happened at the true time `real`, as if its text were UTC. */
export const printed = (real: number, clock: Clock): number => real + clock.ahead + clock.zone;
/** The way back. It is only right if both corrections are. */
export const corrected = (shown: number, assumed: Clock): number => shown - assumed.zone - assumed.ahead;

/** The error of a clock, from one event that a trusted source recorded as well. */
export const clockError = (shown: number, zone: number, trusted: number): number => shown - zone - trusted;

export interface Lease {
  account: string;
  from: number;
  to: number;
}

/** Who had the address at that moment, if anybody. */
export const holderAt = (leases: readonly Lease[], moment: number): string | undefined => leases.find((lease) => lease.from <= moment && moment < lease.to)?.account;

export interface Gap {
  from: number;
  to: number;
}

/** Stretches in which a source that normally speaks at least every `usual` seconds said nothing. */
export function gaps(times: readonly number[], usual: number): Gap[] {
  const sorted = [...times].sort((a, b) => a - b);
  return sorted.flatMap((time, index) => {
    const next = sorted[index + 1];
    return next !== undefined && next - time > usual ? [{ from: time, to: next }] : [];
  });
}
