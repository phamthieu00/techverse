import { CALENDAR_APP, decideConsent, EVIL_APP, type ConsentPolicy } from './grants';

/**
 * One month in the accounts department of Paperboat: 116 honest payments and
 * a handful of attempts to steal one. A request is judged only by what the
 * chosen procedure would find out, never by how suspicious its wording is.
 */

export type Channel = 'reply' | 'number-in-mail' | 'number-on-file';
export type CallScope = 'bank-change' | 'change-or-new' | 'every';
export type Forwarding = 'allow' | 'block-all' | 'approved-only';

export interface Controls {
  channel: Channel;
  scope: CallScope;
  /** Payments of at least this amount need a second person, in the payment system. */
  dualFrom: number;
  forwarding: Forwarding;
  consent: ConsentPolicy;
}

export type FraudId = 'lookalike' | 'hijacked-thread' | 'director' | 'inside-system';

export interface Fraud {
  id: FraudId;
  amount: number;
  /** Why the procedure might ask for a call. */
  kind: 'bank-change' | 'new-payee' | 'known-payee';
  /** Who receives a reply to the message. */
  repliesReach: 'thief';
  /** Whether a request exists that an approver would accept as the reason for the payment. */
  hasRequest: boolean;
}

export const FRAUDS: readonly Fraud[] = [
  { id: 'lookalike', amount: 18_400, kind: 'bank-change', repliesReach: 'thief', hasRequest: true },
  { id: 'hijacked-thread', amount: 27_150, kind: 'bank-change', repliesReach: 'thief', hasRequest: true },
  { id: 'director', amount: 4_900, kind: 'new-payee', repliesReach: 'thief', hasRequest: true },
  // Entered with the session of a clerk: no message, so nobody is prompted to call.
  { id: 'inside-system', amount: 9_800, kind: 'known-payee', repliesReach: 'thief', hasRequest: false },
];

export type Stop = 'call' | 'second-person' | 'paid';

export function judgeFraud(controls: Controls, fraud: Fraud): Stop {
  const askedToCall =
    fraud.hasRequest && (controls.scope === 'every' || fraud.kind === 'bank-change' || (controls.scope === 'change-or-new' && fraud.kind === 'new-payee'));
  // A reply and a number in the message both lead back to the author of the message.
  if (askedToCall && controls.channel === 'number-on-file') return 'call';
  // A second person who reads the same convincing request approves it too. One who finds no request does not.
  if (fraud.amount >= controls.dualFrom && !fraud.hasRequest) return 'second-person';
  return 'paid';
}

/** The honest payments of the month, by size. */
const HONEST: { amount: number; count: number }[] = [
  { amount: 350, count: 58 },
  { amount: 1_800, count: 20 },
  { amount: 3_400, count: 14 },
  { amount: 6_500, count: 12 },
  { amount: 12_000, count: 8 },
  { amount: 31_000, count: 4 },
];
const HONEST_CHANGES = 2;
const HONEST_NEW = 6;
export const HONEST_PAYMENTS = HONEST.reduce((sum, group) => sum + group.count, 0);
/** What two people manage beside their work, before calls turn into a box to tick. */
export const CHECK_LIMIT = 36;

export function monthlyChecks(controls: Controls): { calls: number; approvals: number } {
  const calls = { 'bank-change': HONEST_CHANGES, 'change-or-new': HONEST_CHANGES + HONEST_NEW, every: HONEST_PAYMENTS }[controls.scope];
  return { calls, approvals: HONEST.filter((group) => group.amount >= controls.dualFrom).reduce((sum, group) => sum + group.count, 0) };
}

export interface MailboxResult {
  /** The rule an intruder adds to a clerk's mailbox. */
  secretRule: 'forwards' | 'blocked' | 'blocked-and-reported';
  /** The support mailbox has forwarded to the ticket system for years. */
  ticketsArrive: boolean;
}

export function judgeForwarding(controls: Controls): MailboxResult {
  if (controls.forwarding === 'allow') return { secretRule: 'forwards', ticketsArrive: true };
  if (controls.forwarding === 'block-all') return { secretRule: 'blocked', ticketsArrive: false };
  return { secretRule: 'blocked-and-reported', ticketsArrive: true };
}

export const judgeConsent = (controls: Controls) => ({ evil: decideConsent(controls.consent, EVIL_APP), calendar: decideConsent(controls.consent, CALENDAR_APP) });
