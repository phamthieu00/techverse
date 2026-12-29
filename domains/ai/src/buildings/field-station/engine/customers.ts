import { random, type Random } from '../../../bench';
import { sigmoid, type Table } from './table';

/**
 * Customers of an invented subscription, and whether each one left within 30 days. The rule below is known,
 * so the bench can always draw more customers from the same world and check what a score was worth.
 */
export const CUSTOMER_COLUMNS = ['tenure_months', 'logins_30d', 'days_since_login', 'tickets_90d', 'monthly_fee', 'yearly_plan', 'account_no_end', 'win_back_emails'] as const;
export type CustomerColumn = (typeof CUSTOMER_COLUMNS)[number];

function poisson(source: Random, mean: number): number {
  const limit = Math.exp(-mean);
  let count = 0;
  for (let product = source.next(); product > limit; product *= source.next()) count++;
  return count;
}

const atLeast = (value: number, where: number, width: number) => sigmoid((value - where) / width);

/** The true chance to leave. Two regions carry most of it: much paid for little use, and heavy use of a cheap plan. */
export function chanceToLeave({ tenure, logins, tickets, fee, yearly }: { tenure: number; logins: number; tickets: number; fee: number; yearly: number }): number {
  const paysForNothing = atLeast(fee, 30, 2) * (1 - atLeast(logins, 9, 1));
  const outgrown = (1 - atLeast(fee, 24, 2)) * atLeast(logins, 19, 1.5);
  const newcomer = tenure <= 6 ? 1 : 0;
  return sigmoid(-3.1 + 3.4 * paysForNothing + 3.2 * outgrown + 1.3 * newcomer + 0.6 * Math.min(tickets, 4) - 1.6 * yearly);
}

export function drawCustomers(rows: number, seed: number): Table {
  const source = random(seed);
  const columns = CUSTOMER_COLUMNS.map(() => new Float64Array(rows));
  const y = new Uint8Array(rows);
  for (let i = 0; i < rows; i++) {
    const tenure = 1 + Math.floor(-18 * Math.log(1 - source.next() * 0.98));
    const logins = Math.min(60, Math.round(Math.exp(2.45 + 0.75 * source.normal())));
    const sinceLogin = logins === 0 ? 30 : Math.min(30, Math.floor((30 / (logins + 1)) * Math.exp(0.6 * source.normal())));
    const tickets = poisson(source, 0.9);
    const fee = Math.round(10 * (8 + 44 * source.next())) / 10;
    const yearly = source.next() < 0.35 ? 1 : 0;
    const left = source.next() < chanceToLeave({ tenure, logins, tickets, fee, yearly }) ? 1 : 0;
    // The retention team writes to people who have already cancelled, and by mistake to a few who have not.
    const emails = left ? (source.next() < 0.93 ? 1 + poisson(source, 0.8) : 0) : source.next() < 0.02 ? 1 : 0;
    [tenure, logins, sinceLogin, tickets, fee, yearly, source.int(10_000), emails].forEach((value, c) => (columns[c][i] = value));
    y[i] = left;
  }
  return { columns, y, rows };
}
