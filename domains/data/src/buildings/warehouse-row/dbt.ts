import { L } from '@techverse/i18n';
import type { Label, StatePanel, TraceLink, TraceNode } from '@techverse/lab-engine';

/**
 * A small dbt project over the shop's orders, and fourteen nights of its
 * incremental model `fct_orders`. Time is counted in whole days: night `n`
 * runs after day `n` has ended and sees what was loaded by then. The source is
 * generated from the order number alone, so every run gives the same rows.
 */

/** Day 1 is Monday 2 March 2026. */
export const NIGHTS = 14;
export const dateOf = (day: number) => {
  const inMarch = day + 1;
  if (inMarch >= 1) return `2026-03-${String(inMarch).padStart(2, '0')}`;
  return `2026-02-${String(28 + inMarch).padStart(2, '0')}`;
};
export const isSunday = (day: number) => day % 7 === 0;

export interface SourceVersion {
  updated: number;
  /** The day on which the loader delivered this version. */
  loaded: number;
  amount: number;
}

export interface SourceOrder {
  order_id: number;
  ordered: number;
  versions: SourceVersion[];
  /** Deleted from the source by hand on this day, without leaving a trace. */
  deleted?: number;
}

export interface Refund {
  order_id: number;
  day: number;
  amount: number;
}

const ORDERS_PER_DAY = 20;
const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, index) => from + index);
const amountOf = (id: number) => 100_000 + ((id * 37) % 90) * 10_000;

/**
 * The orders of the lab. One order a day comes from a market stall that is
 * offline and syncs two days later. One order in eleven is refunded some days
 * after it was placed. A cashier's test order is deleted again now and then.
 */
export function sourceOrders(): SourceOrder[] {
  return range(1, NIGHTS).flatMap((day) =>
    range(1, ORDERS_PER_DAY).map((index): SourceOrder => {
      const id = 1000 + day * 100 + index;
      const test = index === 13 && day % 4 === 1;
      const amount = test ? 10_000 : amountOf(id);
      const late = index === 7 ? 2 : 0;
      const versions: SourceVersion[] = [{ updated: day, loaded: day + late, amount }];
      if (id % 11 === 0 && !test) {
        const refunded = day + late + 1 + (id % 5);
        versions.push({ updated: refunded, loaded: refunded, amount: 0 });
      }
      return { order_id: id, ordered: day, versions, ...(test ? { deleted: day + 2 } : {}) };
    }),
  );
}

export interface SourceRow {
  order_id: number;
  ordered: number;
  updated: number;
  amount: number;
}

/** What `select * from raw.orders` returns after a given day. */
export function sourceAt(orders: SourceOrder[], day: number): SourceRow[] {
  return orders.flatMap((order) => {
    if (order.deleted !== undefined && order.deleted <= day) return [];
    const seen = order.versions.filter((version) => version.loaded <= day);
    const last = seen[seen.length - 1];
    return last ? [{ order_id: order.order_id, ordered: order.ordered, updated: last.updated, amount: last.amount }] : [];
  });
}

export const revenue = (rows: { amount: number }[]) => rows.reduce((sum, row) => sum + row.amount, 0);

// --- Fourteen nights of one model ------------------------------------------------------------------

export type Materialization = 'view' | 'table' | 'incremental';
export type FilterColumn = 'ordered' | 'updated';

export interface Plan {
  materialized: Materialization;
  filter: FilterColumn;
  /** Days to look back behind the newest value already in the table. */
  lookback: number;
  uniqueKey: boolean;
  weeklyFullRefresh: boolean;
}

export interface Night {
  day: number;
  full: boolean;
  /** Rows the model's SELECT returned. */
  selected: number;
  /** Days of source data the run, and the dashboard on top of a view, had to read. */
  daysRead: number;
  shown: number;
  truth: number;
  rows: number;
  duplicates: number;
  target: SourceRow[];
}

/** Two years of orders were there before day 1. They are correct and only cost reading time. */
export const HISTORY_DAYS = 730;
/** How often the dashboards query the model each day; a view is computed every time. */
export const READS_PER_DAY = 40;

const newest = (rows: SourceRow[], column: FilterColumn) => rows.reduce((max, row) => Math.max(max, row[column]), 0);

/** One incremental run: the filter, then insert or merge. */
export function incrementalRun(target: SourceRow[], source: SourceRow[], plan: Pick<Plan, 'filter' | 'lookback' | 'uniqueKey'>): { target: SourceRow[]; selected: SourceRow[] } {
  const since = newest(target, plan.filter) - plan.lookback;
  const selected = source.filter((row) => row[plan.filter] > since);
  const replaced = new Set(plan.uniqueKey ? selected.map((row) => row.order_id) : []);
  return { target: [...target.filter((row) => !replaced.has(row.order_id)), ...selected], selected };
}

export function runNights(plan: Plan, orders: SourceOrder[] = sourceOrders()): Night[] {
  let target: SourceRow[] = [];
  return range(1, NIGHTS).map((day) => {
    const source = sourceAt(orders, day);
    const full = plan.materialized !== 'incremental' || day === 1 || (plan.weeklyFullRefresh && isSunday(day));
    const run = full ? { target: source, selected: source } : incrementalRun(target, source, plan);
    target = run.target;
    const everything = HISTORY_DAYS + day;
    const daysRead = plan.materialized === 'view' ? everything * READS_PER_DAY : full ? everything : 1 + plan.lookback;
    return {
      day,
      full,
      selected: run.selected.length,
      daysRead,
      shown: revenue(target),
      truth: revenue(source),
      rows: target.length,
      duplicates: target.length - new Set(target.map((row) => row.order_id)).size,
      target,
    };
  });
}

// --- The project graph -------------------------------------------------------------------------------

export interface Model {
  name: string;
  materialized: Materialization | 'ephemeral';
  parents: string[];
}

export const PROJECT: Model[] = [
  { name: 'stg_orders', materialized: 'view', parents: [] },
  { name: 'stg_refunds', materialized: 'view', parents: [] },
  { name: 'stg_customers', materialized: 'view', parents: [] },
  { name: 'int_order_refunds', materialized: 'ephemeral', parents: ['stg_orders', 'stg_refunds'] },
  { name: 'fct_orders', materialized: 'incremental', parents: ['int_order_refunds'] },
  { name: 'dim_customers', materialized: 'table', parents: ['stg_customers'] },
  { name: 'mart_revenue', materialized: 'table', parents: ['fct_orders', 'dim_customers'] },
];

/** `name+`: the model and everything built from it, in the order dbt runs them. */
export function withChildren(name: string): string[] {
  const selected = new Set([name]);
  for (const model of PROJECT) if (model.parents.some((parent) => selected.has(parent))) selected.add(model.name);
  return PROJECT.filter((model) => selected.has(model.name)).map((model) => model.name);
}

/** Where `ref()` points in a CI run that builds only `selected` and defers the rest. */
export function deferredRefs(selected: string[], ci: string, production: string): { model: string; ref: string; schema: string }[] {
  const isEphemeral = (name: string) => PROJECT.find((model) => model.name === name)?.materialized === 'ephemeral';
  return PROJECT.filter((model) => selected.includes(model.name)).flatMap((model) => model.parents.filter((parent) => !isEphemeral(parent)).map((parent) => ({ model: model.name, ref: parent, schema: selected.includes(parent) ? ci : production })));
}

// --- Shared by the units ----------------------------------------------------------------------------

export const DBT_NODES: TraceNode[] = [
  { id: 'dbt', kind: 'process', label: L('dbt', 'dbt'), caption: L('compiles SQL, runs it in order', 'biên dịch SQL, chạy theo thứ tự'), position: { x: 0, y: 110 } },
  { id: 'raw', kind: 'storage', label: L('Sources', 'Nguồn'), caption: 'raw.orders, raw.refunds', position: { x: 320, y: 0 } },
  { id: 'models', kind: 'database', label: L('Models', 'Các model'), caption: 'stg_*, int_*, fct_orders', position: { x: 640, y: 110 } },
  { id: 'reader', kind: 'user', label: L('Dashboard', 'Dashboard'), caption: 'mart_revenue', position: { x: 960, y: 110 } },
];
export const DBT_LINKS: TraceLink[] = [
  { id: 'dbt-raw', a: 'dbt', b: 'raw', label: L('checks', 'kiểm tra') },
  { id: 'dbt-models', a: 'dbt', b: 'models', label: 'SQL' },
  { id: 'raw-models', a: 'raw', b: 'models', label: L('rows', 'các dòng') },
  { id: 'models-reader', a: 'models', b: 'reader', label: L('revenue', 'doanh thu') },
];
export const DBT_LANES = ['dbt', 'raw', 'models', 'reader'];

/** 4500000 → `4.50M`, the same in both languages. */
export const millions = (amount: number) => `${(amount / 1_000_000).toFixed(2)}M`;
export const codePanel = (id: string, nodeId: string, title: StatePanel['title'], file: string, lines: string[]): StatePanel => ({ id, nodeId, title, columns: [file], rows: lines.map((line): Label[] => [line]) });
