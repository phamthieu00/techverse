import { L, type LocalizedText } from '@techverse/i18n';
import type { Label, StatePanel } from '@techverse/lab-engine';

/**
 * Two ways a managed database changes under your feet:
 *
 *   - Aurora keeps six copies of the data in three Availability Zones and
 *     needs four of them to write and three to read; the instances above that
 *     storage are replaced by promotion tier;
 *   - a PostgreSQL major upgrade to version 17 or lower starts without
 *     optimizer statistics, and a blue/green deployment copies rows, not
 *     schema changes, to the new version.
 *
 * The planner here knows two plans and a simplified cost, with PostgreSQL's
 * own default page costs. Table sizes, durations and disk speed are invented
 * for the exercises.
 */

// --- Aurora storage and instances ---------------------------------------------------------------

export const COPIES = 6;
export const WRITE_QUORUM = 4;
export const READ_QUORUM = 3;

export interface StorageState {
  alive: number;
  canWrite: boolean;
  canRead: boolean;
}

export function storage(lost: number): StorageState {
  const alive = COPIES - lost;
  return { alive, canWrite: alive >= WRITE_QUORUM, canRead: alive >= READ_QUORUM };
}

export interface Reader {
  id: string;
  tier: number;
  instanceClass: 'db.r7g.large' | 'db.r7g.xlarge' | 'db.r7g.2xlarge';
  /** Queries a second this class carries in the exercise. */
  capacity: number;
}

/** Lowest tier first; within a tier the largest instance. */
export function promoted(readers: Reader[]): Reader {
  const [first] = [...readers].sort((a, b) => a.tier - b.tier || b.capacity - a.capacity);
  if (!first) throw new Error('a cluster without a reader has nobody to promote');
  return first;
}

// --- Statistics and plans -------------------------------------------------------------------------

/** What PostgreSQL assumes when a column has no statistics: 200 distinct values. */
export const DEFAULT_DISTINCT = 200;

export const ARCHIVE = {
  orders: 40_000_000,
  items: 80_000_000,
  itemPages: 1_000_000,
  ordersPerCustomer: 12,
  itemsPerOrder: 2,
} as const;

/** `random_page_cost` 4 for three pages, against `seq_page_cost` 1 and 0.0125 for each row looked at. */
const PROBE_COST = 12;
const ROW_COST = 0.0125;
const MS_PER_PROBE = 1;
export const SCAN_MIBPS = 500;

export interface HistoryPlan {
  kind: 'nested-loop' | 'hash-join';
  estimatedOrders: number;
  cost: number;
  otherCost: number;
  rowsRead: number;
  ms: number;
}

/** The plan for one customer's order history, and how long it takes. */
export function planHistory(analyzed: boolean, diskSpeed = 1): HistoryPlan {
  const estimatedOrders = analyzed ? ARCHIVE.ordersPerCustomer : ARCHIVE.orders / DEFAULT_DISTINCT;
  const nested = estimatedOrders * PROBE_COST;
  const hash = ARCHIVE.itemPages + ARCHIVE.items * ROW_COST;
  // Whatever the planner believes, the customer really has twelve orders.
  if (nested <= hash) return { kind: 'nested-loop', estimatedOrders, cost: nested, otherCost: hash, rowsRead: ARCHIVE.ordersPerCustomer * (1 + ARCHIVE.itemsPerOrder), ms: ARCHIVE.ordersPerCustomer * MS_PER_PROBE };
  return { kind: 'hash-join', estimatedOrders, cost: hash, otherCost: nested, rowsRead: ARCHIVE.items + ARCHIVE.ordersPerCustomer, ms: ((ARCHIVE.itemPages * 8) / 1024 / (SCAN_MIBPS * diskSpeed)) * 1000 };
}

/** `EXPLAIN (ANALYZE)` for the plan, without the costs of the inner nodes. */
export function explain(plan: HistoryPlan): string[] {
  const actual = ARCHIVE.ordersPerCustomer * ARCHIVE.itemsPerOrder;
  const orders = `Index Scan using order_archive_customer_idx on order_archive o  (rows=${plan.estimatedOrders}) (actual rows=${ARCHIVE.ordersPerCustomer} loops=1)`;
  const top = `(cost=${Math.round(plan.cost)} rows=${plan.estimatedOrders * ARCHIVE.itemsPerOrder}) (actual rows=${actual} loops=1)`;
  const body =
    plan.kind === 'nested-loop'
      ? [`Nested Loop  ${top}`, `  ->  ${orders}`, `  ->  Index Scan using order_archive_items_order_idx on order_archive_items i  (rows=${ARCHIVE.itemsPerOrder}) (actual rows=${ARCHIVE.itemsPerOrder} loops=${ARCHIVE.ordersPerCustomer})`]
      : [`Hash Join  ${top}`, '  Hash Cond: (i.order_id = o.order_id)', `  ->  Seq Scan on order_archive_items i  (rows=${ARCHIVE.items}) (actual rows=${ARCHIVE.items} loops=1)`, '  ->  Hash', `        ->  ${orders}`];
  return [...body, `Execution Time: ${plan.ms.toFixed(1)} ms`];
}

/**
 * The tables of `orders-db` nine hours after the upgrade. A table that was never
 * analyzed counts as empty, so `autovacuum_analyze_threshold` changes are enough.
 */
export interface TableActivity {
  name: string;
  columns: number;
  changedRows: number;
  /** Changes since the last analyze. */
  pending: number;
}

export const TABLES: TableActivity[] = [
  { name: 'orders', columns: 9, changedRows: 96_400, pending: 1184 },
  { name: 'order_items', columns: 6, changedRows: 171_900, pending: 2377 },
  { name: 'order_archive', columns: 9, changedRows: 0, pending: 0 },
  { name: 'order_archive_items', columns: 6, changedRows: 0, pending: 0 },
];

const ANALYZE_THRESHOLD = 50;
export const autoAnalyzed = (table: TableActivity) => table.changedRows > ANALYZE_THRESHOLD;

// --- The day of the upgrade -------------------------------------------------------------------------

export type Method = 'in-place' | 'blue-green';
export type Hour = 'evening' | 'night';
export type GreenTest = 'none' | 'reads' | 'writes';
export type Analyze = 'never' | 'after' | 'before';

export interface UpgradePlan {
  method: Method;
  hour: Hour;
  /** No schema changes while the green environment exists. */
  freeze: boolean;
  /** The one table without a primary key gets one first. */
  keys: boolean;
  greenTest: GreenTest;
  analyze: Analyze;
}

/** Seconds. The replication lag at each hour, the switch itself, and an in-place pg_upgrade. */
export const TIMES = { inPlace: 780, lag: { evening: 420, night: 25 }, rename: 35, timeout: 300, analyze: 1500, cold: 2400 } as const;

export type Blocker = 'ddl' | 'no-key' | 'conflict' | 'timeout';

export interface UpgradeDay {
  blocker?: Blocker;
  upgraded: boolean;
  /** Seconds in which writes fail. */
  outage: number;
  /** Seconds of slow queries after the switch, for want of statistics or of loaded blocks. */
  slow: number;
}

export function upgradeDay(plan: UpgradePlan): UpgradeDay {
  const statistics = plan.analyze === 'before' && plan.method === 'blue-green' ? 0 : plan.analyze === 'never' ? Number.POSITIVE_INFINITY : TIMES.analyze;
  if (plan.method === 'in-place') return { upgraded: true, outage: TIMES.inPlace, slow: statistics };
  const blocker: Blocker | undefined = !plan.freeze ? 'ddl' : !plan.keys ? 'no-key' : plan.greenTest === 'writes' ? 'conflict' : TIMES.lag[plan.hour] > TIMES.timeout ? 'timeout' : undefined;
  if (blocker === 'timeout') return { blocker, upgraded: false, outage: TIMES.timeout, slow: 0 };
  if (blocker) return { blocker, upgraded: false, outage: 0, slow: 0 };
  return { upgraded: true, outage: TIMES.lag[plan.hour] + TIMES.rename, slow: Math.max(statistics, plan.greenTest === 'none' ? TIMES.cold : 0) };
}

// --- Panels ------------------------------------------------------------------------------------------

export const quorumPanel = (nodeId: string, lost: string[]): StatePanel => {
  const state = storage(lost.length);
  const word = (yes: boolean): LocalizedText => (yes ? L('yes', 'được') : L('no', 'không'));
  return {
    id: 'quorum',
    nodeId,
    title: L('Copies of one piece of data', 'Các bản sao của một mẩu dữ liệu'),
    rows: [
      ...['a', 'b', 'c'].map((zone) => ({ label: `eu-west-1${zone}`, value: [1, 2].map((n) => (lost.includes(`${zone}${n}`) ? '✗' : '●')).join(' ') as Label })),
      { label: L('Write (needs 4)', 'Ghi (cần 4)'), value: word(state.canWrite) },
      { label: L('Read (needs 3)', 'Đọc (cần 3)'), value: word(state.canRead) },
    ],
  };
};
