import type { Packet } from '@techverse/lab-engine';
import { and, countStar, CUSTOMERS, eq, groupBy, gt, gte, join, orderBy, ORDERS, scan, sum, type Aggregate, type Row, type Truth } from '../sql-academy/engine';

/**
 * A tiny dimensional model over SQL Academy's sample shop: a customer
 * dimension that can keep history (SCD type 1 or 2), an order fact table
 * whose foreign key is resolved at load time, and the monthly report that
 * joins them. Every number shown in this building is computed here, through
 * the relational engine, from the same source rows.
 */

export type ScdType = 'type1' | 'type2';
/** How the fact load finds the customer: keep the natural key, take the current row, or take the row valid on the order date. */
export type FactKey = 'natural' | 'current' | 'point-in-time';
/** How the point-in-time lookup compares dates, given that `valid_to` equals the next version's `valid_from`. */
export type Boundary = 'between' | 'half-open';

/** The warehouse went live on this date; every first version starts here. */
export const GO_LIVE = '2026-01-01';
/** The open-ended `valid_to` of a current row. */
export const END_OF_TIME = '9999-12-31';
/** An moves from Hà Nội to TP.HCM, then places an order the same day. */
export const MOVE = { customer_id: 1, name: 'An', from: 'Hà Nội', city: 'TP.HCM', on: '2026-03-21' } as const;

export const PAID = ORDERS.filter((order) => order.status === 'paid');

export const DIM_COLUMNS = ['customer_sk', 'customer_id', 'name', 'city', 'valid_from', 'valid_to', 'is_current'];

/** dim_customer as first loaded at go-live: one version per customer, surrogate keys 1..n. */
export function initialDim(): Row[] {
  return CUSTOMERS.map((customer, index) => ({
    customer_sk: index + 1,
    customer_id: customer.customer_id,
    name: customer.name,
    city: customer.city,
    valid_from: GO_LIVE,
    valid_to: END_OF_TIME,
    is_current: 't',
  }));
}

/** Applies An's move. Type 1 overwrites the row; type 2 closes it and adds a new version. */
export function applyMove(dim: Row[], scd: ScdType): Row[] {
  if (scd === 'type1') return dim.map((row) => (row.customer_id === MOVE.customer_id ? { ...row, city: MOVE.city } : row));
  const closed = dim.map((row) => (row.customer_id === MOVE.customer_id && row.is_current === 't' ? { ...row, valid_to: MOVE.on, is_current: 'f' } : row));
  const next = Math.max(...dim.map((row) => Number(row.customer_sk))) + 1;
  return [...closed, { customer_sk: next, customer_id: MOVE.customer_id, name: MOVE.name, city: MOVE.city, valid_from: MOVE.on, valid_to: END_OF_TIME, is_current: 't' }];
}

export function buildDim(scd: ScdType): Row[] {
  return applyMove(initialDim(), scd);
}

/** The lookup condition the fact load uses, between an order row `o.*` and a dimension row `d.*`. */
export function lookup(key: FactKey, boundary: Boundary): (o: Row, d: Row) => Truth {
  return (o, d) => {
    const sameCustomer = eq(d['d.customer_id'], o['o.customer_id']);
    if (key === 'current') return and(sameCustomer, eq(d['d.is_current'], 't'));
    const started = gte(o['o.ordered_on'], d['d.valid_from']);
    const notEnded = boundary === 'between' ? gte(d['d.valid_to'], o['o.ordered_on']) : gt(d['d.valid_to'], o['o.ordered_on']);
    return and(sameCustomer, and(started, notEnded));
  };
}

/**
 * fact_orders, one row per paid order by design. With a natural key the
 * customer_id is copied as is; otherwise the surrogate key comes from the
 * lookup, which can return zero, one or several dimension rows.
 */
export function loadFact(dim: Row[], key: FactKey, boundary: Boundary): Row[] {
  const orders = scan('o', PAID);
  if (key === 'natural') {
    return orders.map((o) => ({ 'f.order_id': o['o.order_id'], 'f.customer_id': o['o.customer_id'], 'f.order_date': o['o.ordered_on'], 'f.amount': o['o.amount'] }));
  }
  return join(orders, scan('d', dim), [], lookup(key, boundary), 'inner').map((row) => ({
    'f.order_id': row['o.order_id'],
    'f.customer_sk': row['d.customer_sk'],
    'f.order_date': row['o.ordered_on'],
    'f.amount': row['o.amount'],
  }));
}

export const REPORT_COLUMNS = ['month', 'd.city', 'revenue'];

const byMonthAndCity = (rows: Row[]) => orderBy(orderBy(rows, 'd.city'), 'month');

/** The monthly revenue-by-city report: fact joined to the dimension on whatever key the fact carries. */
export function report(fact: Row[], dim: Row[], key: FactKey): Row[] {
  const factKey = key === 'natural' ? 'f.customer_id' : 'f.customer_sk';
  const dimKey = key === 'natural' ? 'd.customer_id' : 'd.customer_sk';
  const joined = join(fact, scan('d', dim), [], (f, d) => eq(d[dimKey], f[factKey]), 'inner').map((row) => ({ ...row, month: String(row['f.order_date']).slice(0, 7) }));
  return byMonthAndCity(groupBy(joined, ['month', 'd.city'], { revenue: sum('f.amount') }));
}

/** Where the customer lived on a date, from the CRM's own change history rather than the warehouse. */
export function cityOn(customerId: number, date: string): string {
  if (customerId === MOVE.customer_id && date >= MOVE.on) return MOVE.city;
  return CUSTOMERS.find((customer) => customer.customer_id === customerId)?.city ?? 'Unknown';
}

/** What the report must say: each paid order counted once, under the city the customer lived in that day. */
export function truthReport(): Row[] {
  const rows = PAID.map((order) => ({ month: order.ordered_on.slice(0, 7), 'd.city': cityOn(order.customer_id, order.ordered_on), amount: order.amount }));
  return byMonthAndCity(groupBy(rows, ['month', 'd.city'], { revenue: sum('amount') }));
}

export const BOOKED = PAID.reduce((total, order) => total + order.amount, 0);

export function total(rows: Row[], column = 'revenue'): number {
  return rows.reduce((sumSoFar, row) => sumSoFar + Number(row[column] ?? 0), 0);
}

export function sameRows(a: Row[], b: Row[], columns: string[]): boolean {
  const pick = (rows: Row[]) => JSON.stringify(rows.map((row) => columns.map((column) => row[column] ?? null)));
  return pick(a) === pick(b);
}

/** Rows of a report for one month. */
export const month = (rows: Row[], value: string) => rows.filter((row) => row.month === value);

/** AVG ignores NULLs and is NULL when there is nothing to average, as in SQL. */
export const avg = (column: string): Aggregate => (rows) => {
  const values = rows.map((row) => row[column]).filter((value): value is number => typeof value === 'number');
  return values.length === 0 ? null : values.reduce((totalSoFar, value) => totalSoFar + value, 0) / values.length;
};

/** How many fact rows each order produced. */
export function rowsPerOrder(fact: Row[]): Row[] {
  return groupBy(fact, ['f.order_id'], { rows: countStar });
}

export function sqlPacket(id: string, sql: string): Packet {
  return { id, summary: sql.replace(/\s+/g, ' '), tone: 'data', layers: [{ name: 'SQL', fields: [{ name: 'Statement', value: sql }] }] };
}

// --- SQL text for the dimension and fact loads -------------------------------------------

export const SCD1_SQL = `UPDATE dim_customer d
SET    city = s.city
FROM   staging.customer_changes s
WHERE  d.customer_id = s.customer_id
  AND  d.city IS DISTINCT FROM s.city;`;

export const SCD2_SQL = `-- 1. close the version that is current today
UPDATE dim_customer d
SET    valid_to = s.changed_on, is_current = false
FROM   staging.customer_changes s
WHERE  d.customer_id = s.customer_id AND d.is_current
  AND  d.city IS DISTINCT FROM s.city;

-- 2. add a version for every customer left without a current row
INSERT INTO dim_customer (customer_id, name, city, valid_from, valid_to, is_current)
SELECT s.customer_id, s.name, s.city, s.changed_on, DATE '${END_OF_TIME}', true
FROM   staging.customer_changes s
LEFT JOIN dim_customer d ON d.customer_id = s.customer_id AND d.is_current
WHERE  d.customer_id IS NULL;`;

export function factSql(key: FactKey, boundary: Boundary): string {
  if (key === 'natural') {
    return `INSERT INTO fact_orders (order_id, customer_id, order_date, amount)
SELECT o.order_id, o.customer_id, o.ordered_on, o.amount
FROM   staging.orders o
WHERE  o.status = 'paid';`;
  }
  const on =
    key === 'current'
      ? 'ON d.customer_id = o.customer_id AND d.is_current'
      : boundary === 'between'
        ? `ON d.customer_id = o.customer_id
       AND o.ordered_on BETWEEN d.valid_from AND d.valid_to`
        : `ON d.customer_id = o.customer_id
       AND o.ordered_on >= d.valid_from
       AND o.ordered_on <  d.valid_to`;
  return `INSERT INTO fact_orders (order_id, customer_sk, order_date, amount)
SELECT o.order_id, d.customer_sk, o.ordered_on, o.amount
FROM   staging.orders o
JOIN   dim_customer d ${on}
WHERE  o.status = 'paid';`;
}

export function reportSql(key: FactKey): string {
  return `SELECT to_char(f.order_date, 'YYYY-MM') AS month, d.city, SUM(f.amount) AS revenue
FROM   fact_orders f
JOIN   dim_customer d ON d.${key === 'natural' ? 'customer_id = f.customer_id' : 'customer_sk = f.customer_sk'}
GROUP  BY 1, 2
ORDER  BY 1, 2;`;
}
