import type { TraceLink, TraceNode } from '@techverse/lab-engine';
import { L } from '@techverse/i18n';
import { show, type Value } from '../../sim/table';
import { size } from '../data-lake/lake';

/**
 * A byte-accurate model of one BigQuery table, `analytics.events`, and of what
 * a query against it is charged. Every size in this building comes from here:
 * rows per day × the logical size of each column's type, then partition
 * pruning, then block pruning.
 *
 * Simplifications, stated so they can be said in the lesson: string columns
 * have a fixed average length, a storage block holds a fixed 500,000 rows
 * (BigQuery sizes blocks adaptively), and a filter that skips the first
 * clustering column prunes nothing, which is the rule the documentation gives.
 */

export const MIB = 2 ** 20;
export const GIB = 2 ** 30;
export const TIB = 2 ** 40;

/** On-demand analysis, US multi-region. The first 1 TiB each month is free; the model ignores that. */
export const USD_PER_TIB = 6.25;
/** "a minimum 10 MB data processed per table referenced by the query" */
export const MINIMUM_BILLED = 10 * MIB;
export const MAX_PARTITIONS_PER_TABLE = 10_000;
export const MAX_PARTITIONS_PER_JOB = 4_000;

// --- Calendar: pure integer arithmetic, so nothing reads a clock -----------------------

/** `2026-03-15` → days since 1970-01-01 (proleptic Gregorian). */
export function dayNumber(day: string): number {
  const [year, month, date] = day.split('-').map(Number);
  const y = month <= 2 ? year - 1 : year;
  const era = Math.floor(y / 400);
  const yearOfEra = y - era * 400;
  const dayOfYear = Math.floor((153 * (month + (month > 2 ? -3 : 9)) + 2) / 5) + date - 1;
  const dayOfEra = yearOfEra * 365 + Math.floor(yearOfEra / 4) - Math.floor(yearOfEra / 100) + dayOfYear;
  return era * 146_097 + dayOfEra - 719_468;
}

/** Days since 1970-01-01 → `2026-03-15`. */
export function dayString(day: number): string {
  const z = day + 719_468;
  const era = Math.floor(z / 146_097);
  const dayOfEra = z - era * 146_097;
  const yearOfEra = Math.floor((dayOfEra - Math.floor(dayOfEra / 1460) + Math.floor(dayOfEra / 36_524) - Math.floor(dayOfEra / 146_096)) / 365);
  const dayOfYear = dayOfEra - (365 * yearOfEra + Math.floor(yearOfEra / 4) - Math.floor(yearOfEra / 100));
  const shifted = Math.floor((5 * dayOfYear + 2) / 153);
  const date = dayOfYear - Math.floor((153 * shifted + 2) / 5) + 1;
  const month = shifted < 10 ? shifted + 3 : shifted - 9;
  const year = yearOfEra + era * 400 + (month <= 2 ? 1 : 0);
  return `${year}-${String(month).padStart(2, '0')}-${String(date).padStart(2, '0')}`;
}

/** The newest daily partition, and the oldest: 540 days of events. */
export const TODAY = dayNumber('2026-03-15');
export const RETAINED_DAYS = 540;
export const FIRST_DAY = TODAY - RETAINED_DAYS + 1;

// --- The table -------------------------------------------------------------------------

/** Share of each event in a day, per mille, in alphabetical order: the order clustering sorts them in. */
export const EVENT_MIX = [
  ['add_to_cart', 70],
  ['begin_checkout', 30],
  ['page_view', 560],
  ['product_view', 270],
  ['purchase', 20],
  ['search', 50],
] as const;

export type EventName = (typeof EVENT_MIX)[number][0];
/** How many rows of each event a set of rows holds. */
export type Mix = Record<EventName, number>;

export interface Column {
  name: string;
  type: string;
  /** Logical bytes in one row, by the documented type sizes; NULL is 0 bytes. */
  bytes(event: EventName): number;
}

/** STRING: 2 logical bytes + the UTF-8 length. */
const text = (length: number) => () => 2 + length;
const fixed = (bytes: number) => () => bytes;

export const COLUMNS: Column[] = [
  { name: 'event_id', type: 'STRING', bytes: text(36) },
  { name: 'event_ts', type: 'TIMESTAMP', bytes: fixed(8) },
  { name: 'event_name', type: 'STRING', bytes: (event) => 2 + event.length },
  { name: 'user_id', type: 'INT64', bytes: fixed(8) },
  { name: 'session_id', type: 'STRING', bytes: text(32) },
  { name: 'country', type: 'STRING', bytes: text(2) },
  { name: 'device', type: 'STRING', bytes: text(6) },
  { name: 'page_url', type: 'STRING', bytes: text(84) },
  { name: 'referrer', type: 'STRING', bytes: text(46) },
  { name: 'user_agent', type: 'STRING', bytes: text(118) },
  // NUMERIC is 16 bytes, but only purchases carry a value.
  { name: 'revenue', type: 'NUMERIC', bytes: (event) => (event === 'purchase' ? 16 : 0) },
  // ARRAY<STRUCT<key STRING, value STRING>>: five entries of about 9 and 13 characters.
  { name: 'params', type: 'ARRAY<STRUCT>', bytes: fixed(5 * (2 + 9 + 2 + 13)) },
];

export const ALL_COLUMNS = COLUMNS.map((column) => column.name);

/** Rows in one day: 24.0 to 25.9 million, varying by day. Always a multiple of 1,000, so the per-mille mix is exact. */
export function rowsOn(day: number): number {
  return 24_000_000 + ((day * 7919) % 97) * 20_000;
}

const mixOf = (rows: number): Mix => Object.fromEntries(EVENT_MIX.map(([event, share]) => [event, (rows / 1000) * share])) as Mix;
export const rowsIn = (mix: Mix) => Object.values(mix).reduce((sum, rows) => sum + rows, 0);
const addMix = (a: Mix, b: Mix): Mix => Object.fromEntries(EVENT_MIX.map(([event]) => [event, a[event] + b[event]])) as Mix;
const EMPTY = mixOf(0);

/** Logical bytes the named columns take in a set of rows. */
export function bytesOf(columns: string[], mix: Mix): number {
  return COLUMNS.filter((column) => columns.includes(column.name)).reduce(
    (sum, column) => sum + EVENT_MIX.reduce((bytes, [event]) => bytes + mix[event] * column.bytes(event), 0),
    0,
  );
}

export const partitionRows = (day: number) => rowsOn(day);
export const partitionBytes = (day: number, columns = ALL_COLUMNS) => bytesOf(columns, mixOf(rowsOn(day)));

export const ROWS_PER_BLOCK = 500_000;

/**
 * Rows sorted by `event_name` and cut into blocks: which blocks can hold
 * `event`, and which rows sit in them? Neighbouring events that share the
 * first or last block are read along with it.
 */
export function pruneBlocks(mix: Mix, event: EventName): { total: number; scanned: number; mix: Mix } {
  const rows = rowsIn(mix);
  const total = Math.ceil(rows / ROWS_PER_BLOCK);
  let position = 0;
  const ranges = EVENT_MIX.map(([name]) => {
    const range = { name, start: position, end: position + mix[name] };
    position = range.end;
    return range;
  });
  const target = ranges.find((range) => range.name === event);
  if (!target || target.end === target.start) return { total, scanned: 0, mix: EMPTY };
  const firstBlock = Math.floor(target.start / ROWS_PER_BLOCK);
  const lastBlock = Math.floor((target.end - 1) / ROWS_PER_BLOCK);
  const from = firstBlock * ROWS_PER_BLOCK;
  const to = Math.min(rows, (lastBlock + 1) * ROWS_PER_BLOCK);
  const read = Object.fromEntries(ranges.map((range) => [range.name, Math.max(0, Math.min(to, range.end) - Math.max(from, range.start))])) as Mix;
  return { total, scanned: lastBlock - firstBlock + 1, mix: read };
}

// --- Planning a query ------------------------------------------------------------------

export type Partitioning = 'none' | 'day' | 'hour';
export type Clustering = 'none' | 'event-first' | 'country-first' | 'user';

export interface TableLayout {
  partitioning: Partitioning;
  clustering: Clustering;
  first?: number;
  last?: number;
  /** Partitions older than this day were written before clustering was switched on, and stay unsorted. */
  clusteredSince?: number;
}

export interface Query {
  /** Every column the query mentions, in SELECT or in WHERE. */
  columns: string[];
  /** The days the query asks for, inclusive. */
  from: number;
  to: number;
  /** Can the filter on the partitioning column be turned into a list of partitions before any data is read? */
  prunable: boolean;
  /** An equality filter on event_name. */
  event?: EventName;
}

export interface QueryPlan {
  partitionsTotal: number;
  partitionsScanned: number;
  /** Bytes after column and partition pruning. This is what a dry run and `maximum_bytes_billed` see. */
  estimate: number;
  accuracy: 'PRECISE' | 'UPPER_BOUND';
  blocksTotal: number;
  blocksScanned: number;
  /** Bytes after block pruning, known only once the query has run. */
  processed: number;
  billed: number;
}

/** Rounded up to the next MiB, with the 10 MiB minimum for each table referenced. */
export function billedBytes(processed: number): number {
  return Math.max(MINIMUM_BILLED, Math.ceil(processed / MIB) * MIB);
}

export function partitionCount(layout: TableLayout): number {
  const days = (layout.last ?? TODAY) - (layout.first ?? FIRST_DAY) + 1;
  if (layout.partitioning === 'day') return days;
  return layout.partitioning === 'hour' ? days * 24 : 0;
}

export function planQuery(layout: TableLayout, query: Query): QueryPlan {
  const first = layout.first ?? FIRST_DAY;
  const last = layout.last ?? TODAY;
  const pruned = layout.partitioning !== 'none' && query.prunable;
  const from = pruned ? Math.max(first, query.from) : first;
  const to = pruned ? Math.min(last, query.to) : last;
  const days = Array.from({ length: Math.max(0, to - from + 1) }, (_, index) => from + index);

  // Each partition is sorted on its own; an unpartitioned table is one sorted run.
  const runs = layout.partitioning === 'none' ? [{ mix: days.map((day) => mixOf(rowsOn(day))).reduce(addMix, EMPTY), day: last }] : days.map((day) => ({ mix: mixOf(rowsOn(day)), day }));
  const usesClustering = layout.clustering === 'event-first' && query.event !== undefined;

  let estimate = 0;
  let processed = 0;
  let blocksTotal = 0;
  let blocksScanned = 0;
  for (const run of runs) {
    const whole = bytesOf(query.columns, run.mix);
    const total = Math.ceil(rowsIn(run.mix) / ROWS_PER_BLOCK);
    estimate += whole;
    blocksTotal += total;
    if (usesClustering && query.event && run.day >= (layout.clusteredSince ?? first)) {
      const blocks = pruneBlocks(run.mix, query.event);
      processed += bytesOf(query.columns, blocks.mix);
      blocksScanned += blocks.scanned;
    } else {
      processed += whole;
      blocksScanned += total;
    }
  }
  const perDay = layout.partitioning === 'hour' ? 24 : layout.partitioning === 'day' ? 1 : 0;
  return {
    partitionsTotal: partitionCount(layout),
    partitionsScanned: days.length * perDay,
    estimate,
    accuracy: layout.clustering === 'none' ? 'PRECISE' : 'UPPER_BOUND',
    blocksTotal,
    blocksScanned,
    processed,
    billed: billedBytes(processed),
  };
}

// --- Formatting ------------------------------------------------------------------------

export const usdFor = (bytes: number) => (bytes / TIB) * USD_PER_TIB;

/** Thousands separators and two decimals; fractions of a cent keep four. */
export function dollars(amount: number): string {
  if (amount > 0 && amount < 0.1) return `$${amount.toFixed(4)}`;
  const [whole, cents] = amount.toFixed(2).split('.');
  return `$${whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',')}.${cents}`;
}

/** Binary units, as the console prints them, up to TiB. */
export const human = (bytes: number) => (bytes >= TIB ? `${(bytes / TIB).toFixed(2)} TiB` : size(bytes / MIB));

export interface BqColumn {
  name: string;
  type: 'STRING' | 'INT64' | 'FLOAT64' | 'DATE' | 'TIMESTAMP';
}

/** A result set the way `bq query` prints it: centred headers, STRING left, every other type right. */
export function bqTable(columns: BqColumn[], rows: Value[][]): string {
  const cell = (value: Value, type: BqColumn['type']) => (type === 'FLOAT64' && typeof value === 'number' && Number.isInteger(value) ? `${value}.0` : show(value));
  const cells = rows.map((row) => row.map((value, index) => cell(value, columns[index].type)));
  const widths = columns.map((column, index) => Math.max(column.name.length, ...cells.map((row) => row[index].length)));
  const rule = `+${widths.map((width) => '-'.repeat(width + 2)).join('+')}+`;
  const centre = (value: string, width: number) => {
    const left = Math.floor((width - value.length) / 2);
    return `${' '.repeat(left)}${value}${' '.repeat(width - value.length - left)}`;
  };
  const line = (values: string[]) => `| ${values.join(' | ')} |`;
  return [
    rule,
    line(columns.map((column, index) => centre(column.name, widths[index]))),
    rule,
    ...cells.map((row) => line(row.map((value, index) => (columns[index].type === 'STRING' ? value.padEnd(widths[index]) : value.padStart(widths[index]))))),
    rule,
  ].join('\n');
}

/** What `bq query --dry_run` prints. A clustered table yields an upper bound. */
export function dryRunMessage(plan: Pick<QueryPlan, 'estimate' | 'accuracy'>): string {
  const bytes = plan.accuracy === 'UPPER_BOUND' ? `upper bound of ${plan.estimate}` : String(plan.estimate);
  return `Query successfully validated. Assuming the tables are not modified, running this query will process ${bytes} bytes of data.`;
}

const JOB = 'shop-prod:US.bqjob_r3f1c2ab94d6e10_0000019cf2b1a7d3_1';

/** A job refused by `--maximum_bytes_billed`. The limit is compared with the estimate, before anything is read. */
export function capMessage(limit: number, estimate: number): string {
  return `BigQuery error in query operation: Error processing job '${JOB}': Query exceeded limit for bytes billed: ${limit}. ${billedBytes(estimate)} or higher required.`;
}

/** A job refused by the daily custom quota. */
export function quotaMessage(): string {
  return `BigQuery error in query operation: Error processing job '${JOB}': Custom quota exceeded: Your usage exceeded the custom quota for QueryUsagePerDay, which is set by your administrator.`;
}

export function partitionFilterMessage(table: string): string {
  return `Error in query string: Error processing job '${JOB}': Cannot query over table '${table}' without a filter that can be used for partition elimination`;
}

export function tooManyPartitionsMessage(partitions: number): string {
  return `BigQuery error in query operation: Error processing job '${JOB}': Resources exceeded during query execution: Too many partitions produced by query, allowed ${MAX_PARTITIONS_PER_JOB}, query produces at least ${partitions} partitions`;
}

// --- The stage every trace in this building plays on -------------------------------------

export const NODES: TraceNode[] = [
  { id: 'client', kind: 'client', label: L('Client', 'Client'), caption: 'bq query', position: { x: 0, y: 120 } },
  { id: 'api', kind: 'service', label: L('BigQuery jobs', 'Job của BigQuery'), caption: L('plan · dry run · billing', 'lập kế hoạch · dry run · tính tiền'), position: { x: 270, y: 120 } },
  { id: 'slots', kind: 'process', label: L('Slots', 'Slot'), caption: L('compute', 'tính toán'), position: { x: 540, y: 0 } },
  { id: 'storage', kind: 'storage', label: L('Columnar storage', 'Lưu trữ dạng cột'), caption: 'analytics.events', position: { x: 540, y: 240 } },
];

export const LINKS: TraceLink[] = [
  { id: 'client-api', a: 'client', b: 'api', label: 'job' },
  { id: 'api-slots', a: 'api', b: 'slots', label: L('query stages', 'các stage của query'), logical: true },
  { id: 'api-storage', a: 'api', b: 'storage', label: 'metadata', logical: true },
  { id: 'slots-storage', a: 'slots', b: 'storage', label: L('column blocks', 'block của từng cột') },
];

export const LANES = ['client', 'api', 'slots', 'storage'];
