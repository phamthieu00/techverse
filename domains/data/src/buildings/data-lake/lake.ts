import { vnd } from '../../sim/table';

/**
 * A small cost model of one query against a clickstream table on object
 * storage. The table keeps 90 days of events; the query asks for the last 7.
 * Given how the table is laid out (file format, partitioning, file sizes) and
 * which column the query filters on, it works out what a Trino- or
 * Athena-style engine has to do: partitions fetched from the metastore, LIST
 * calls, objects opened, bytes read, a rough wall time and the Athena bill.
 *
 * Simplifications, stated so they can be said in the lesson: sizes per day are
 * fixed, Parquet is assumed to compress small files as well as large ones,
 * and the latency model is three additive terms with fixed concurrency.
 */

export type Format = 'json' | 'csv' | 'parquet';
export type Partitioning = 'none' | 'dt' | 'dt-hour' | 'user';
export type FileLayout = 'stream' | 'compacted';
export type FilterColumn = 'dt' | 'event_time';

export interface Layout {
  format: Format;
  partitioning: Partitioning;
  files: FileLayout;
}

export const RETAINED_DAYS = 90;
export const QUERY_DAYS = 7;
export const FIRST_QUERY_DAY = '2026-03-08';
export const LAST_QUERY_DAY = '2026-03-14';
export const ROWS_PER_DAY = 24_000_000;

/** Bytes of one day of events, in MiB, as each format stores it. */
export const DAY_MIB: Record<Format, number> = { json: 1536, csv: 1229, parquet: 1024 };
/** The query needs 3 of the table's 18 columns; in Parquet they are 6% of the bytes. */
export const COLUMN_SHARE = 0.06;
/** The ingest job flushes one file every 5 minutes. */
export const MICRO_BATCHES_PER_DAY = 288;
export const TARGET_FILE_MIB = 256;
export const FOOTER_KIB = 16;
export const ACTIVE_USERS_PER_DAY = 400_000;
export const DISTINCT_USERS = 1_500_000;
/** Each active user shows up in about six micro-batches a day. */
const USER_FILES_PER_DAY_STREAM = ACTIVE_USERS_PER_DAY * 6;

/** Rough engine constants: concurrent LIST calls, concurrent splits, aggregate read throughput. */
const LIST_CONCURRENCY = 10;
const LIST_MS = 60;
const SPLIT_CONCURRENCY = 64;
const OPEN_MS = 30;
const READ_MIB_PER_S = 2048;
/** Athena: USD 5 per TB scanned (1 TB = 2^40 bytes here), minimum 10 MB per query. */
const USD_PER_TIB = 5;

export const EXTENSION: Record<Format, string> = { json: '.json.gz', csv: '.csv.gz', parquet: '.snappy.parquet' };

export function partitionCount(partitioning: Partitioning): number {
  if (partitioning === 'dt') return RETAINED_DAYS;
  if (partitioning === 'dt-hour') return RETAINED_DAYS * 24;
  if (partitioning === 'user') return DISTINCT_USERS;
  return 0;
}

/** Files that hold one day of data. */
export function filesPerDay(layout: Layout): number {
  const { format, partitioning, files } = layout;
  if (partitioning === 'user') return files === 'stream' ? USER_FILES_PER_DAY_STREAM : ACTIVE_USERS_PER_DAY;
  if (files === 'stream') return MICRO_BATCHES_PER_DAY;
  // Compaction rewrites each partition into files of about TARGET_FILE_MIB; it never merges across partitions.
  if (partitioning === 'dt-hour') return 24 * Math.ceil(DAY_MIB[format] / 24 / TARGET_FILE_MIB);
  return Math.ceil(DAY_MIB[format] / TARGET_FILE_MIB);
}

export function averageFileMib(layout: Layout): number {
  return DAY_MIB[layout.format] / filesPerDay(layout);
}

export interface ScanPlan {
  layout: Layout;
  filter: FilterColumn;
  /** The predicate names a partition column, so partitions outside the window are never touched. */
  pruned: boolean;
  partitionsTotal: number;
  partitionsScanned: number;
  /** ListObjectsV2 calls: one page per 1,000 keys, per prefix listed. */
  listCalls: number;
  filesListed: number;
  /** Objects that hold rows from the 7 days. */
  filesNeeded: number;
  filesOpened: number;
  /** Parquet only: files whose footer statistics showed no row in the window. */
  filesSkippedByStats: number;
  bytesReadMib: number;
  tableMib: number;
  avgFileMib: number;
  wallMs: number;
  listMs: number;
  openMs: number;
  readMs: number;
  costUsd: number;
}

export function planScan(layout: Layout, filter: FilterColumn = 'dt'): ScanPlan {
  const { format, partitioning } = layout;
  const perDay = filesPerDay(layout);
  const partitionsTotal = partitionCount(partitioning);
  const timePartitioned = partitioning === 'dt' || partitioning === 'dt-hour';
  const pruned = timePartitioned && filter === 'dt';
  const days = pruned ? QUERY_DAYS : RETAINED_DAYS;
  const filesListed = perDay * days;
  const filesNeeded = perDay * QUERY_DAYS;

  let partitionsScanned = 0;
  let listCalls: number;
  if (partitioning === 'none') {
    listCalls = Math.ceil(filesListed / 1000);
  } else if (partitioning === 'user') {
    partitionsScanned = partitionsTotal;
    // Every user prefix holds a handful of files: one LIST page each.
    listCalls = partitionsTotal;
  } else {
    const perPartitionDay = partitioning === 'dt-hour' ? 24 : 1;
    partitionsScanned = days * perPartitionDay;
    listCalls = partitionsScanned * Math.ceil(perDay / perPartitionDay / 1000);
  }

  let filesOpened: number;
  let filesSkippedByStats = 0;
  let bytesReadMib: number;
  if (format === 'parquet') {
    // Every listed file's footer is read; min/max of event_time then rules out the files from other days.
    filesOpened = filesListed;
    filesSkippedByStats = filesListed - filesNeeded;
    bytesReadMib = QUERY_DAYS * DAY_MIB.parquet * COLUMN_SHARE + (filesListed * FOOTER_KIB) / 1024;
  } else {
    // Text formats carry no statistics and no column layout: every listed byte is decompressed and parsed.
    filesOpened = filesListed;
    bytesReadMib = days * DAY_MIB[format];
  }

  const listMs = Math.ceil(listCalls / LIST_CONCURRENCY) * LIST_MS;
  const openMs = Math.ceil(filesOpened / SPLIT_CONCURRENCY) * OPEN_MS;
  const readMs = Math.round((bytesReadMib / READ_MIB_PER_S) * 1000);
  const costUsd = (Math.max(bytesReadMib, 10) / (1024 * 1024)) * USD_PER_TIB;

  return {
    layout,
    filter,
    pruned,
    partitionsTotal,
    partitionsScanned,
    listCalls,
    filesListed,
    filesNeeded,
    filesOpened,
    filesSkippedByStats,
    bytesReadMib,
    tableMib: RETAINED_DAYS * DAY_MIB[format],
    avgFileMib: averageFileMib(layout),
    wallMs: listMs + openMs + readMs,
    listMs,
    openMs,
    readMs,
    costUsd,
  };
}

// --- Formatting shared by the lab and the scenarios ----------------------------------

export const count = (value: number) => vnd(Math.round(value));

export function size(mib: number): string {
  if (mib >= 1024) return `${(mib / 1024).toFixed(1)} GiB`;
  if (mib >= 10) return `${Math.round(mib)} MiB`;
  if (mib >= 1) return `${mib.toFixed(1)} MiB`;
  return `${Math.round(mib * 1024)} KiB`;
}

export const seconds = (ms: number) => `${(ms / 1000).toFixed(2)} s`;
export const usd = (value: number) => `$${value.toFixed(4)}`;

/** The WHERE clause the query uses: the partition column if there is one to use, otherwise the event timestamp. */
export function whereClause(filter: FilterColumn): string {
  return filter === 'dt'
    ? `WHERE dt BETWEEN '${FIRST_QUERY_DAY}' AND '${LAST_QUERY_DAY}'`
    : `WHERE event_time >= TIMESTAMP '${FIRST_QUERY_DAY} 00:00:00'\n  AND event_time <  TIMESTAMP '2026-03-15 00:00:00'`;
}

export function querySql(filter: FilterColumn): string {
  return `SELECT country, count(*) AS purchases\nFROM lake.events\n${whereClause(filter)}\n  AND event_type = 'purchase'\nGROUP BY country\nORDER BY purchases DESC;`;
}

/** Example object keys, as `aws s3 ls --recursive` would print them, for one day of the layout. */
export function sampleKeys(layout: Layout, day = LAST_QUERY_DAY): string[] {
  const ext = EXTENSION[layout.format];
  const pad = (value: number) => String(value).padStart(2, '0');
  // Streaming files are named after the 5-minute flush that wrote them: ingest-20260314-0905 is 09:05 UTC.
  const flush = (index: number) => `${pad(Math.floor((index * 5) / 60))}${pad((index * 5) % 60)}`;
  const name = (index: number) => (layout.files === 'stream' ? `ingest-${day.replace(/-/g, '')}-${flush(index)}${ext}` : `part-${String(index).padStart(5, '0')}${ext}`);
  const perDay = filesPerDay(layout);
  switch (layout.partitioning) {
    case 'none':
      return [`events/${name(0)}`, `events/${name(1)}`, '…', `events/${name(perDay - 1)}`];
    case 'dt':
      return [`events/dt=${day}/${name(0)}`, `events/dt=${day}/${name(1)}`, '…', `events/dt=${day}/${name(perDay - 1)}`];
    case 'dt-hour':
      return [`events/dt=${day}/hour=00/${name(0)}`, `events/dt=${day}/hour=01/${name(layout.files === 'stream' ? 12 : 1)}`, '…', `events/dt=${day}/hour=23/${name(perDay - 1)}`];
    case 'user':
      return [`events/user_id=100023/${name(0)}`, `events/user_id=100024/${name(0)}`, '…', `events/user_id=1599998/${name(0)}`];
  }
}
