import type { StatePanel } from '@techverse/lab-engine';
import type { LocalizedText } from '@techverse/i18n';
import { show, type Value } from '../../sim/table';

/**
 * A deliberately tiny relational engine: just enough of SQL's semantics
 * (joins, three-valued WHERE, grouping, NULL-aware aggregates) to compute the
 * real result of every query in this building over a few in-memory rows.
 * Columns are qualified by alias, e.g. `c.name`, `o.amount`.
 */
export type Row = Record<string, Value>;
/** SQL truth: TRUE, FALSE or UNKNOWN (null). */
export type Truth = boolean | null;

export interface Customer {
  customer_id: number;
  name: string;
  city: string;
}

export interface Order {
  order_id: number;
  customer_id: number;
  status: 'paid' | 'cancelled';
  amount: number;
  ordered_on: string;
}

export interface Shipment {
  shipment_id: number;
  order_id: number;
  carrier: string;
}

export const CUSTOMERS: Customer[] = [
  { customer_id: 1, name: 'An', city: 'Hà Nội' },
  { customer_id: 2, name: 'Bình', city: 'TP.HCM' },
  { customer_id: 3, name: 'Chi', city: 'Đà Nẵng' },
  { customer_id: 4, name: 'Dũng', city: 'Hà Nội' },
  { customer_id: 5, name: 'Giang', city: 'TP.HCM' },
];

export const ORDERS: Order[] = [
  { order_id: 101, customer_id: 1, status: 'paid', amount: 250000, ordered_on: '2026-02-27' },
  { order_id: 102, customer_id: 1, status: 'paid', amount: 180000, ordered_on: '2026-03-03' },
  { order_id: 103, customer_id: 1, status: 'cancelled', amount: 90000, ordered_on: '2026-03-08' },
  { order_id: 104, customer_id: 2, status: 'paid', amount: 420000, ordered_on: '2026-03-05' },
  { order_id: 105, customer_id: 2, status: 'paid', amount: 420000, ordered_on: '2026-03-19' },
  { order_id: 106, customer_id: 3, status: 'paid', amount: 75000, ordered_on: '2026-02-14' },
  { order_id: 107, customer_id: 4, status: 'paid', amount: 310000, ordered_on: '2026-03-11' },
  { order_id: 108, customer_id: 1, status: 'paid', amount: 250000, ordered_on: '2026-03-21' },
];

/** A large order can leave the warehouse in several packages. */
export const SHIPMENTS: Shipment[] = [
  { shipment_id: 501, order_id: 101, carrier: 'GHN' },
  { shipment_id: 502, order_id: 102, carrier: 'GHN' },
  { shipment_id: 503, order_id: 102, carrier: 'GHTK' },
  { shipment_id: 504, order_id: 104, carrier: 'ViettelPost' },
  { shipment_id: 505, order_id: 105, carrier: 'GHN' },
  { shipment_id: 506, order_id: 105, carrier: 'GHN' },
  { shipment_id: 507, order_id: 105, carrier: 'GHTK' },
  { shipment_id: 508, order_id: 106, carrier: 'GHTK' },
  { shipment_id: 509, order_id: 107, carrier: 'ViettelPost' },
  { shipment_id: 510, order_id: 108, carrier: 'GHN' },
];

export const MARCH = '2026-03-01';

/** `FROM table alias`: every column prefixed with the alias. */
export function scan<T extends object>(alias: string, rows: T[]): Row[] {
  return rows.map((row) => Object.fromEntries(Object.entries(row).map(([key, value]) => [`${alias}.${key}`, value as Value])));
}

export function columnsOf(alias: string, rows: object[]): string[] {
  return Object.keys(rows[0] ?? {}).map((key) => `${alias}.${key}`);
}

/**
 * `left JOIN right ON on`. Only a TRUE condition matches; for a LEFT JOIN a
 * left row with no match is kept once, with every right column NULL.
 */
export function join(left: Row[], right: Row[], rightColumns: string[], on: (l: Row, r: Row) => Truth, kind: 'inner' | 'left'): Row[] {
  const out: Row[] = [];
  for (const l of left) {
    const matches = right.filter((r) => on(l, r) === true);
    if (matches.length > 0) matches.forEach((r) => out.push({ ...l, ...r }));
    else if (kind === 'left') out.push({ ...l, ...Object.fromEntries(rightColumns.map((column) => [column, null])) });
  }
  return out;
}

/** WHERE and HAVING keep a row only when the condition is TRUE; UNKNOWN is thrown away like FALSE. */
export function where(rows: Row[], condition: (row: Row) => Truth): Row[] {
  return rows.filter((row) => condition(row) === true);
}

// Comparisons: any NULL operand makes the result UNKNOWN.
export const eq = (a: Value, b: Value): Truth => (a === null || b === null ? null : a === b);
export const gte = (a: Value, b: Value): Truth => (a === null || b === null ? null : a >= b);
export const gt = (a: Value, b: Value): Truth => (a === null || b === null ? null : a > b);
export function and(a: Truth, b: Truth): Truth {
  if (a === false || b === false) return false;
  if (a === null || b === null) return null;
  return true;
}

export type Aggregate = (rows: Row[]) => Value;

export const countStar: Aggregate = (rows) => rows.length;
export const count = (column: string): Aggregate => (rows) => rows.filter((row) => row[column] !== null && row[column] !== undefined).length;
export const countDistinct = (column: string): Aggregate => (rows) => new Set(rows.map((row) => row[column]).filter((value) => value !== null && value !== undefined)).size;
/** SUM ignores NULLs and is NULL when there is nothing to add. */
export const sum = (column: string): Aggregate => (rows) => {
  const values = rows.map((row) => row[column]).filter((value): value is number => typeof value === 'number');
  return values.length === 0 ? null : values.reduce((total, value) => total + value, 0);
};
export const sumDistinct = (column: string): Aggregate => (rows) => {
  const values = [...new Set(rows.map((row) => row[column]).filter((value): value is number => typeof value === 'number'))];
  return values.length === 0 ? null : values.reduce((total, value) => total + value, 0);
};

/** GROUP BY `keys`, computing `aggregates` per group. Groups keep first-seen order. */
export function groupBy(rows: Row[], keys: string[], aggregates: Record<string, Aggregate>): Row[] {
  const groups = new Map<string, Row[]>();
  for (const row of rows) {
    const key = JSON.stringify(keys.map((column) => row[column]));
    groups.set(key, [...(groups.get(key) ?? []), row]);
  }
  return [...groups.values()].map((members) => ({
    ...Object.fromEntries(keys.map((column) => [column, members[0][column]])),
    ...Object.fromEntries(Object.entries(aggregates).map(([name, aggregate]) => [name, aggregate(members)])),
  }));
}

/** ORDER BY: numbers and strings ascending (or descending); NULLs last, as PostgreSQL sorts them ascending. */
export function orderBy(rows: Row[], column: string, direction: 'asc' | 'desc' = 'asc'): Row[] {
  const sign = direction === 'asc' ? 1 : -1;
  return [...rows].sort((a, b) => {
    const x = a[column];
    const y = b[column];
    if (x === y) return 0;
    if (x === null) return direction === 'asc' ? 1 : -1;
    if (y === null) return direction === 'asc' ? -1 : 1;
    return (x < y ? -1 : 1) * sign;
  });
}

export function rowsPanel(id: string, title: LocalizedText, columns: string[], rows: Row[], nodeId?: string): StatePanel {
  return {
    id,
    title,
    ...(nodeId ? { nodeId } : {}),
    columns,
    rows: rows.length > 0 ? rows.map((row) => columns.map((column) => show(row[column] ?? null))) : [columns.map((_, index) => (index === 0 ? '(0 rows)' : ''))],
  };
}

export function asValues(rows: Row[], columns: string[]): Value[][] {
  return rows.map((row) => columns.map((column) => row[column] ?? null));
}
