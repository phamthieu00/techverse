import type { Value } from '../../sim/table';
import type { Row } from './engine';

/**
 * Window functions for the academy's little engine: partitions, ordering with
 * peers, ROWS / RANGE / GROUPS frames and the functions taught here. Rows come
 * out sorted by partition and window order, the way a WindowAgg on top of a
 * Sort delivers them.
 *
 * Ties keep the order in which the rows came in. PostgreSQL promises no order
 * at all among peers; keeping the input order is one of the orders it may
 * choose, and it makes the trap visible in a repeatable way.
 */
export interface OrderKey {
  column: string;
  desc?: boolean;
}

export type FrameMode = 'ROWS' | 'RANGE' | 'GROUPS';

export interface Frame {
  mode: FrameMode;
  /** `n PRECEDING`; in RANGE mode over a date column `n` is a number of days. */
  start: number | 'unbounded';
  end: 'current' | 'unbounded';
}

/** What the standard and PostgreSQL use when OVER has no frame clause. */
export const DEFAULT_FRAME: Frame = { mode: 'RANGE', start: 'unbounded', end: 'current' };

export interface WindowSpec {
  partitionBy: string[];
  orderBy: OrderKey[];
  frame?: Frame;
}

export interface WindowContext {
  /** The partition, in window order. */
  rows: Row[];
  index: number;
  /** Peer group number of every row of the partition, counted from 0. */
  peers: number[];
  /** Positions of the rows inside the frame of the current row. */
  frame: number[];
}

export type WindowFunction = (context: WindowContext) => Value;

const compare = (a: Value, b: Value): number => (a === b ? 0 : a === null ? 1 : b === null ? -1 : a < b ? -1 : 1);

function compareBy(keys: OrderKey[]): (a: Row, b: Row) => number {
  return (a, b) => {
    for (const key of keys) {
      const order = compare(a[key.column] ?? null, b[key.column] ?? null);
      if (order !== 0) return key.desc ? -order : order;
    }
    return 0;
  };
}

/** Days since the epoch for `YYYY-MM-DD`; numbers pass through. */
function position(value: Value): number {
  if (typeof value === 'number') return value;
  const [year, month, day] = String(value).split('-').map(Number);
  return Date.UTC(year, month - 1, day) / 86_400_000;
}

function frameOf(rows: Row[], peers: number[], index: number, spec: WindowSpec): number[] {
  const frame = spec.frame ?? DEFAULT_FRAME;
  const key = spec.orderBy[0];
  const inside = (other: number): boolean => {
    const { mode, start, end } = frame;
    if (mode === 'ROWS') return (start === 'unbounded' || other >= index - start) && (end === 'unbounded' || other <= index);
    const beforeEnd = end === 'unbounded' || peers[other] <= peers[index];
    if (!beforeEnd || start === 'unbounded') return beforeEnd;
    if (mode === 'GROUPS') return peers[other] >= peers[index] - start;
    const distance = position(rows[index][key.column]) - position(rows[other][key.column]);
    return (key.desc ? -distance : distance) <= start;
  };
  return rows.map((_, other) => other).filter(inside);
}

/** Adds one column per window function. No row is removed or merged. */
export function windowed(rows: Row[], spec: WindowSpec, functions: Record<string, WindowFunction>): Row[] {
  const partitionKeys = spec.partitionBy.map((column) => ({ column }));
  const byPartition = compareBy(partitionKeys);
  const byOrder = compareBy(spec.orderBy);
  const sorted = [...rows].sort((a, b) => byPartition(a, b) || byOrder(a, b));
  const partitions: Row[][] = [];
  for (const row of sorted) {
    const last = partitions[partitions.length - 1];
    if (last && byPartition(last[0], row) === 0) last.push(row);
    else partitions.push([row]);
  }
  return partitions.flatMap((partition) => {
    const peers: number[] = [];
    partition.forEach((row, index) => peers.push(index === 0 ? 0 : peers[index - 1] + (byOrder(partition[index - 1], row) === 0 ? 0 : 1)));
    return partition.map((row, index) => {
      const context: WindowContext = { rows: partition, index, peers, frame: frameOf(partition, peers, index, spec) };
      return { ...row, ...Object.fromEntries(Object.entries(functions).map(([name, fn]) => [name, fn(context)])) };
    });
  });
}

// --- Ranking functions look at the partition and ignore the frame ---------------------------

export const rowNumber: WindowFunction = ({ index }) => index + 1;
export const rank: WindowFunction = ({ index, peers }) => peers.indexOf(peers[index]) + 1;
export const denseRank: WindowFunction = ({ index, peers }) => peers[index] + 1;
export const lag = (column: string): WindowFunction => ({ rows, index }) => (index === 0 ? null : (rows[index - 1][column] ?? null));

// --- Aggregates, FIRST_VALUE and LAST_VALUE look at the frame --------------------------------

export const countOver: WindowFunction = ({ frame }) => frame.length;
export const sumOver = (column: string): WindowFunction => ({ rows, frame }) => {
  const values = frame.map((at) => rows[at][column]).filter((value): value is number => typeof value === 'number');
  return values.length === 0 ? null : values.reduce((total, value) => total + value, 0);
};
export const firstValue = (column: string): WindowFunction => ({ rows, frame }) => (frame.length === 0 ? null : (rows[frame[0]][column] ?? null));
export const lastValue = (column: string): WindowFunction => ({ rows, frame }) => (frame.length === 0 ? null : (rows[frame[frame.length - 1]][column] ?? null));

/** `ORDER BY` key list as SQL. */
export const orderSql = (keys: OrderKey[]) => keys.map((key) => `${key.column}${key.desc ? ' DESC' : ''}`).join(', ');

/** The frame clause as SQL, or an empty string for the default frame. */
export function frameSql(frame: Frame | undefined): string {
  if (!frame) return '';
  const start = frame.start === 'unbounded' ? 'UNBOUNDED PRECEDING' : frame.mode === 'RANGE' ? `INTERVAL '${frame.start} days' PRECEDING` : `${frame.start} PRECEDING`;
  return `${frame.mode} BETWEEN ${start} AND ${frame.end === 'unbounded' ? 'UNBOUNDED FOLLOWING' : 'CURRENT ROW'}`;
}
