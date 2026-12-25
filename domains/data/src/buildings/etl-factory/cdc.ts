import { L, same } from '@techverse/i18n';
import type { Label, Packet, StatePanel, TraceLink, TraceNode } from '@techverse/lab-engine';

/**
 * Change data capture for one small `orders` table. The source keeps a log of
 * committed changes; a capture job reads either the table (polling on
 * `updated_at`) or the log, and an apply job writes micro-batches into a
 * replica. Nothing here reads a clock: log positions and times are fixed.
 */
export type Status = 'pending' | 'paid' | 'refunded' | 'cancelled';

export interface OrderRow {
  order_id: number;
  status: Status;
  amount: number;
  updated_at: string;
}

/** `r` is a snapshot read, as Debezium names it; `c`, `u` and `d` are insert, update and delete. */
export type Op = 'r' | 'c' | 'u' | 'd';

export interface Change {
  /** Position in the log, simplified to a small number. It grows in commit order. */
  lsn: number;
  op: Op;
  order_id: number;
  /** When the transaction committed. `updated_at` is `now()`, which is the start of the transaction. */
  committed_at: string;
  /** The row after the change; for a delete, the last row before it. */
  row: OrderRow;
}

const row = (order_id: number, status: Status, amount: number, updated_at: string): OrderRow => ({ order_id, status, amount, updated_at });
const change = (lsn: number, op: Op, committed_at: string, after: OrderRow): Change => ({ lsn, op, order_id: after.order_id, committed_at, row: after });

/** The table when capture starts, at log position 100. */
export const START_LSN = 100;
export const INITIAL: OrderRow[] = [row(1000, 'paid', 60, '08:05'), row(1001, 'paid', 250, '08:10'), row(1002, 'pending', 480, '08:30'), row(1003, 'pending', 120, '08:45'), row(1004, 'paid', 90, '08:50')];

export const CHANGES: Change[] = [
  change(101, 'u', '09:05', row(1002, 'paid', 480, '09:05')),
  change(102, 'c', '09:07', row(1005, 'pending', 310, '09:07')),
  // One transaction changes order 1003 twice: both versions carry the same updated_at.
  change(103, 'u', '09:10', row(1003, 'pending', 150, '09:10')),
  change(104, 'u', '09:10', row(1003, 'paid', 150, '09:10')),
  change(105, 'd', '09:12', row(1001, 'paid', 250, '08:10')),
  change(106, 'u', '09:15', row(1005, 'cancelled', 310, '09:15')),
  // An import that began at 09:08 commits ten minutes later.
  change(107, 'c', '09:18', row(1006, 'paid', 700, '09:08')),
  change(108, 'u', '09:20', row(1002, 'refunded', 480, '09:20')),
  change(109, 'd', '09:22', row(1005, 'cancelled', 310, '09:15')),
  change(110, 'u', '09:40', row(1004, 'refunded', 90, '09:40')),
];

/** The source table after every change up to and including `lsn`. */
export function sourceAt(lsn: number): Map<number, { row: OrderRow; lsn: number }> {
  const table = new Map(INITIAL.map((entry) => [entry.order_id, { row: entry, lsn: START_LSN }]));
  for (const entry of CHANGES) {
    if (entry.lsn > lsn) break;
    if (entry.op === 'd') table.delete(entry.order_id);
    else table.set(entry.order_id, { row: entry.row, lsn: entry.lsn });
  }
  return table;
}

const lastCommitted = (at: string) => CHANGES.filter((entry) => entry.committed_at <= at).reduce((last, entry) => Math.max(last, entry.lsn), START_LSN);

export interface Batch {
  id: string;
  /** Changes in the order in which they arrive. */
  events: Change[];
  /** The batch repeats changes that were already delivered. */
  replay: boolean;
}

const asRead = (entry: { row: OrderRow; lsn: number }): Change => ({ lsn: entry.lsn, op: 'r', order_id: entry.row.order_id, committed_at: entry.row.updated_at, row: entry.row });

/** `SELECT … WHERE updated_at > :watermark`, run at `at`. */
export function poll(at: string, watermark: string): Change[] {
  return [...sourceAt(lastCommitted(at)).values()].filter((entry) => entry.row.updated_at > watermark).map(asRead);
}

const INITIAL_BATCH = 'initial';
export const POLLS = ['09:16', '09:30', '09:45'];

/** What polling delivers. The second poll is repeated after a crash. */
export function pollingBatches(withInitialLoad: boolean): Batch[] {
  const batches: Batch[] = withInitialLoad ? [{ id: INITIAL_BATCH, events: INITIAL.map((entry) => asRead({ row: entry, lsn: START_LSN })), replay: false }] : [];
  let watermark = '08:50';
  POLLS.forEach((at, index) => {
    const events = poll(at, watermark);
    batches.push({ id: `poll ${at}`, events, replay: false });
    if (index === 1) batches.push({ id: `poll ${at} (retry)`, events, replay: true });
    watermark = events.reduce((latest, entry) => (entry.row.updated_at > latest ? entry.row.updated_at : latest), watermark);
  });
  return batches;
}



/** What a log reader delivers. The connector crashes after 109 and restarts from the position it last stored, 101. */
export function logBatches(withSnapshot: boolean): Batch[] {
  const between = (from: number, to: number) => CHANGES.filter((entry) => entry.lsn >= from && entry.lsn <= to);
  return [
    ...(withSnapshot ? [{ id: INITIAL_BATCH, events: INITIAL.map((entry) => asRead({ row: entry, lsn: START_LSN })), replay: false }] : []),
    { id: '101-104', events: between(101, 104), replay: false },
    { id: '105-109', events: between(105, 109), replay: false },
    { id: '102-105', events: between(102, 105), replay: true },
    { id: '106-110', events: between(106, 110), replay: true },
  ];
}

// --- Applying a batch ---------------------------------------------------------------------------

export type Reduce = 'none' | 'updated_at' | 'lsn';
export type Write = 'append' | 'merge' | 'merge-guard';
export type Deletes = 'ignore' | 'hard' | 'soft';

export interface ApplyPlan {
  reduce: Reduce;
  write: Write;
  deletes: Deletes;
}

export interface ReplicaRow extends OrderRow {
  lsn: number;
  deleted: boolean;
}

export interface Applied {
  target: ReplicaRow[];
  /** Two changes of one key reached a MERGE together, which the SQL standard makes an error. */
  conflict?: number;
  /** Keys that visibly went back to an older version, or came back from the dead. */
  regressed: number[];
  /** Changes the version guard refused. */
  refused: number;
}

/** The newest change of every key in a batch. Between equal values the first one that arrived wins. */
export function reduceBatch(events: Change[], by: Reduce): Change[] {
  if (by === 'none') return events;
  const version = (entry: Change) => (by === 'lsn' ? entry.lsn : entry.row.updated_at);
  const best = new Map<number, Change>();
  for (const entry of events) {
    const seen = best.get(entry.order_id);
    if (!seen || version(entry) > version(seen)) best.set(entry.order_id, entry);
  }
  return [...best.values()];
}

export const visible = (target: ReplicaRow[]) => target.filter((entry) => !entry.deleted);

export function applyBatch(target: ReplicaRow[], events: Change[], plan: ApplyPlan, gone: ReadonlySet<number>): Applied {
  const batch = reduceBatch(events, plan.reduce);
  const before = new Map(visible(target).map((entry) => [entry.order_id, entry.lsn]));
  const toRow = (entry: Change): ReplicaRow => ({ ...entry.row, lsn: entry.lsn, deleted: entry.op === 'd' });
  if (plan.write === 'append') {
    return { target: [...target, ...batch.filter((entry) => entry.op !== 'd').map(toRow)], regressed: [], refused: 0 };
  }
  const keys = batch.map((entry) => entry.order_id);
  const twice = keys.find((key, index) => keys.indexOf(key) !== index);
  if (twice !== undefined) return { target, conflict: twice, regressed: [], refused: 0 };

  let next = [...target];
  let refused = 0;
  for (const entry of batch) {
    const existing = next.find((candidate) => candidate.order_id === entry.order_id);
    if (existing && plan.write === 'merge-guard' && entry.lsn <= existing.lsn) {
      refused += 1;
      continue;
    }
    if (entry.op === 'd' && plan.deletes === 'ignore') continue;
    if (entry.op === 'd' && plan.deletes === 'hard') next = next.filter((candidate) => candidate !== existing);
    else if (existing) next = next.map((candidate) => (candidate === existing ? toRow(entry) : candidate));
    else next.push(toRow(entry));
  }
  const regressed = visible(next)
    .filter((entry) => (before.has(entry.order_id) ? entry.lsn < (before.get(entry.order_id) ?? 0) : gone.has(entry.order_id)))
    .map((entry) => entry.order_id);
  return { target: next, regressed, refused };
}

export interface Comparison {
  missing: number[];
  stale: number[];
  ghosts: number[];
  duplicates: number;
}

/** The replica as a reader sees it, against the source at the same moment. */
export function compare(target: ReplicaRow[], source: Map<number, { row: OrderRow }>): Comparison {
  const rows = visible(target);
  const ids = [...new Set(rows.map((entry) => entry.order_id))];
  const matches = (id: number) => rows.some((entry) => entry.order_id === id && entry.status === source.get(id)?.row.status && entry.amount === source.get(id)?.row.amount);
  const wanted = [...source.keys()].sort();
  return {
    missing: wanted.filter((id) => !ids.includes(id)),
    stale: wanted.filter((id) => ids.includes(id) && !matches(id)),
    ghosts: ids.filter((id) => !source.has(id)),
    duplicates: rows.length - ids.length,
  };
}

// --- Panels and topology shared by the units ------------------------------------------------------

export function replicaPanel(target: ReplicaRow[], title = L('Replica in the warehouse', 'Bản sao trong kho dữ liệu')): StatePanel {
  const rows = [...target].sort((a, b) => a.order_id - b.order_id);
  return {
    id: 'replica',
    nodeId: 'warehouse',
    title,
    columns: ['order_id', 'status', 'amount', 'source_lsn', 'is_deleted'],
    rows: rows.length ? rows.map((entry) => [String(entry.order_id), entry.status, String(entry.amount), String(entry.lsn), String(entry.deleted)]) : [['(0 rows)', '', '', '', '']],
  };
}

export function eventsPanel(events: Change[], nodeId: string): StatePanel {
  return {
    id: 'events',
    nodeId,
    title: L('Change events', 'Các sự kiện thay đổi'),
    columns: ['lsn', 'op', 'order_id', 'status', 'amount', 'updated_at'],
    rows: events.length ? events.map((entry) => [String(entry.lsn), entry.op, String(entry.order_id), entry.row.status, String(entry.row.amount), entry.row.updated_at]) : [[L('nothing', 'không có gì'), '', '', '', '', '']],
  };
}

export function sourcePanel(lsn: number): StatePanel {
  return {
    id: 'source',
    nodeId: 'source',
    title: L('Table orders in the source', 'Bảng orders ở nguồn'),
    columns: ['order_id', 'status', 'amount', 'updated_at'],
    rows: [...sourceAt(lsn).values()].sort((a, b) => a.row.order_id - b.row.order_id).map(({ row: entry }) => [String(entry.order_id), entry.status, String(entry.amount), entry.updated_at]),
  };
}

export function eventPacket(entry: Change): Packet {
  return {
    id: `event-${entry.lsn}`,
    summary: `key={"order_id":${entry.order_id}} op=${entry.op} lsn=${entry.lsn}`,
    tone: 'data',
    layers: [
      { name: 'Key', fields: [{ name: 'order_id', value: String(entry.order_id) }] },
      {
        name: 'Value',
        fields: [
          { name: 'op', value: entry.op },
          { name: 'after', value: entry.op === 'd' ? 'null' : JSON.stringify(entry.row) },
          { name: 'source.lsn', value: String(entry.lsn) },
        ],
      },
    ],
  };
}

export function cdcNodes(capture: 'poll' | 'log', topic: Label = 'shop.public.orders'): TraceNode[] {
  return [
    { id: 'app', kind: 'server', label: same('orders-app'), position: { x: 0, y: 100 } },
    { id: 'source', kind: 'database', label: L('Orders database', 'CSDL đơn hàng'), caption: 'PostgreSQL', position: { x: 250, y: 100 } },
    capture === 'poll'
      ? { id: 'capture', kind: 'process', label: L('Polling job', 'Job polling'), caption: 'updated_at > watermark', position: { x: 500, y: 100 } }
      : { id: 'capture', kind: 'process', label: L('CDC connector', 'CDC connector'), caption: L('reads the WAL through a slot', 'đọc WAL qua một slot'), position: { x: 500, y: 100 } },
    { id: 'topic', kind: 'queue', label: L('Changes', 'Các thay đổi'), caption: topic, position: { x: 750, y: 100 } },
    { id: 'warehouse', kind: 'database', label: L('Warehouse', 'Kho dữ liệu'), caption: 'orders_replica', position: { x: 1000, y: 100 } },
  ];
}

export const CDC_LINKS: TraceLink[] = [
  { id: 'app-source', a: 'app', b: 'source', label: 'SQL' },
  { id: 'source-capture', a: 'source', b: 'capture' },
  { id: 'capture-topic', a: 'capture', b: 'topic' },
  { id: 'topic-warehouse', a: 'topic', b: 'warehouse', label: 'MERGE', logical: true },
];
export const CDC_LANES = ['app', 'source', 'capture', 'topic', 'warehouse'];
