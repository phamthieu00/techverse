import { and, countDistinct, countStar, eq, groupBy, orderBy, sum, where, type Row } from '../sql-academy/engine';
import { avg } from '../warehouse-row/warehouse';

/**
 * One month of orders, and the two ways two dashboards count "active
 * customers" in it. The rows come from a seeded generator, and every figure in
 * the challenge is an aggregate over them, run by the SQL Academy engine.
 */

const CUSTOMERS = 640;
const DAYS_IN_JULY = 31;

/** mulberry32: a small seeded generator, so that the same orders exist on every run. */
function seeded(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };
}

export type Status = 'paid' | 'cancelled' | 'refunded';
export type Channel = 'app' | 'marketplace' | 'web';

/** mart.orders for July 2026. */
export const JULY_ORDERS: Row[] = (() => {
  const random = seeded(20260731);
  const rows: Row[] = [];
  for (let customer = 1; customer <= CUSTOMERS; customer += 1) {
    const frequency = random();
    const orders = frequency < 0.5 ? 1 : frequency < 0.75 ? 2 : frequency < 0.9 ? 3 : 5;
    const home = random();
    for (let index = 0; index < orders; index += 1) {
      const outcome = random();
      const stray = random() < 0.2;
      const channel: Channel = (home < 0.45) !== stray ? 'app' : home < 0.8 ? 'web' : 'marketplace';
      const status: Status = outcome < 0.86 ? 'paid' : outcome < 0.95 ? 'cancelled' : 'refunded';
      rows.push({ order_id: 70_000 + rows.length, customer_id: customer, day: 1 + Math.floor(random() * DAYS_IN_JULY), channel, status });
    }
  }
  return rows;
})();

/** Which orders make a customer active. */
export interface Definition {
  paidOnly: boolean;
  withMarketplace: boolean;
}

/** Marketing's dashboard: any order counts. */
export const ANY_ORDER: Definition = { paidOnly: false, withMarketplace: true };
/** What the metric catalogue says today. */
export const AGREED: Definition = { paidOnly: true, withMarketplace: true };
/** What it will say from 1 September. */
export const FROM_SEPTEMBER: Definition = { paidOnly: true, withMarketplace: false };

function counted(definition: Definition): Row[] {
  return where(JULY_ORDERS, (row) =>
    and(definition.paidOnly ? eq(row.status, 'paid') : true, definition.withMarketplace ? true : row.channel !== 'marketplace'),
  );
}

const distinctCustomers = countDistinct('customer_id');

/** COUNT(DISTINCT customer_id) over the whole month: each customer once. */
export const monthlyActive = (definition: Definition) => Number(distinctCustomers(counted(definition)));

/** The daily extract: COUNT(DISTINCT customer_id) per day. */
export const dailyActive = (definition: Definition) => orderBy(groupBy(counted(definition), ['day'], { active_customers: distinctCustomers }), 'day');

/** SUM over the daily extract: a customer counts once per day on which they ordered. */
export const summedDaily = (definition: Definition) => Number(sum('active_customers')(dailyActive(definition)));

/** AVG over the daily extract: the customers of an average day. */
export const averageDaily = (definition: Definition) => Math.round(Number(avg('active_customers')(dailyActive(definition))));

/** Active customers per channel. Someone who buys in two channels is in both rows. */
export const activeByChannel = (definition: Definition) => orderBy(groupBy(counted(definition), ['channel'], { active_customers: distinctCustomers }), 'channel');

/** How many customers ordered on 1, 2, 3 … different days, and what each group adds to a sum of daily counts. */
export function customersByActiveDays(definition: Definition): Row[] {
  const perCustomer = groupBy(counted(definition), ['customer_id'], { days: countDistinct('day') });
  return orderBy(groupBy(perCustomer, ['days'], { customers: countStar }), 'days').map((row) => ({ ...row, added_to_sum: Number(row.days) * Number(row.customers) }));
}

export const ordersByStatus = () => orderBy(groupBy(JULY_ORDERS, ['status'], { orders: countStar, customers: distinctCustomers }), 'orders', 'desc');
