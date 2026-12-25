import { L, same } from '@techverse/i18n';
import type { Label, StatePanel, TraceLink, TraceNode } from '@techverse/lab-engine';
import { count, size } from './lake';

/**
 * The part of an Apache Iceberg table that maintenance is about: a bucket full
 * of objects, snapshots that each name the objects they consist of, and tags.
 * An entry may stand for a group of similar files. Manifests and metadata
 * files are left out of the sizes. Times are hours on a fixed calendar.
 */
export interface DataFile {
  path: string;
  content: 'data' | 'deletes';
  partition: string;
  files: number;
  mib: number;
  created: number;
  /** Rows of one customer that are physically inside, for the erasure incident. */
  holds?: number;
  /** For a delete file: the data file whose rows it hides. */
  hides?: string;
}

export type Operation = 'append' | 'overwrite' | 'replace' | 'delete';

export interface Snapshot {
  id: number;
  at: number;
  operation: Operation;
  files: string[];
}

export interface Table {
  /** Every object in the bucket, referenced or not. */
  bucket: DataFile[];
  snapshots: Snapshot[];
  tags: Record<string, number>;
  nextId: number;
}

export const emptyTable = (): Table => ({ bucket: [], snapshots: [], tags: {}, nextId: 1 });
export const current = (table: Table): Snapshot => table.snapshots[table.snapshots.length - 1] ?? { id: 0, at: 0, operation: 'append', files: [] };

/** The files of a snapshot that still exist, and the paths that do not. */
export function resolve(table: Table, snapshot = current(table)): { files: DataFile[]; missing: string[] } {
  const wanted = new Set(snapshot.files);
  const files = table.bucket.filter((file) => wanted.has(file.path));
  const present = new Set(files.map((file) => file.path));
  return { files, missing: snapshot.files.filter((path) => !present.has(path)) };
}

/** Writes objects without committing them. Until a commit names them, no reader knows about them. */
export const stage = (table: Table, files: DataFile[]): Table => ({ ...table, bucket: [...table.bucket, ...files] });

export interface Commit {
  at: number;
  operation: Operation;
  /** The snapshot the writer read before it did its work. */
  base: number;
  add: DataFile[];
  remove?: string[];
  /** Files in `add` were staged earlier. */
  staged?: boolean;
}

export type CommitResult = { ok: true; table: Table; retried: boolean } | { ok: false; table: Table; conflict: string };

/**
 * An optimistic commit. If another snapshot arrived since `base`, the writer
 * checks its assumptions against the new state: files it replaces must still
 * be there, and none of them may have gained a delete file. An append assumes
 * nothing, so it is simply applied again. A failed writer removes its files.
 */
export function commit(table: Table, change: Commit): CommitResult {
  const head = current(table);
  const remove = new Set(change.remove ?? []);
  const live = new Set(head.files);
  const gone = [...remove].find((path) => !live.has(path));
  if (gone) return { ok: false, table, conflict: gone };
  if (change.operation === 'replace') {
    const known = new Set(table.snapshots.find((snapshot) => snapshot.id === change.base)?.files ?? []);
    const late = resolve(table).files.find((file) => file.hides !== undefined && remove.has(file.hides) && !remove.has(file.path) && !known.has(file.path));
    if (late?.hides) return { ok: false, table, conflict: late.hides };
  }
  const next: Snapshot = { id: table.nextId, at: change.at, operation: change.operation, files: [...head.files.filter((path) => !remove.has(path)), ...change.add.map((file) => file.path)] };
  return {
    ok: true,
    retried: change.base !== head.id,
    table: { ...table, bucket: change.staged ? table.bucket : [...table.bucket, ...change.add], snapshots: [...table.snapshots, next], nextId: table.nextId + 1 },
  };
}

const referenced = (snapshots: Snapshot[]) => new Set(snapshots.flatMap((snapshot) => snapshot.files));

/** `expire_snapshots`: forgets old snapshots, then deletes files that only they referenced. */
export function expire(table: Table, olderThan: number): { table: Table; expired: Snapshot[]; deleted: DataFile[] } {
  const pinned = new Set([current(table).id, ...Object.values(table.tags)]);
  const kept = table.snapshots.filter((snapshot) => snapshot.at >= olderThan || pinned.has(snapshot.id));
  const expired = table.snapshots.filter((snapshot) => !kept.includes(snapshot));
  if (expired.length === 0) return { table, expired, deleted: [] };
  const still = referenced(kept);
  const before = referenced(expired);
  const deleted = table.bucket.filter((file) => before.has(file.path) && !still.has(file.path));
  const dead = new Set(deleted.map((file) => file.path));
  return { table: { ...table, snapshots: kept, bucket: table.bucket.filter((file) => !dead.has(file.path)) }, expired, deleted };
}

/** `remove_orphan_files`: deletes objects that no snapshot names and that are older than the limit. */
export function removeOrphans(table: Table, olderThan: number): { table: Table; removed: DataFile[] } {
  const known = referenced(table.snapshots);
  const removed = table.bucket.filter((file) => !known.has(file.path) && file.created < olderThan);
  const dead = new Set(removed.map((file) => file.path));
  return { table: { ...table, bucket: table.bucket.filter((file) => !dead.has(file.path)) }, removed };
}

export const TARGET_MIB = 512;
/** Defaults of `rewrite_data_files`: files below 75% of the target, or with 30% of their rows deleted. */
const SMALL_SHARE = 0.75;
const MIN_INPUT_FILES = 5;

export interface RewriteOptions {
  /** `delete-file-threshold`; the default is so high that it never matters. */
  deleteFileThreshold?: number;
  rewriteAll?: boolean;
}

/** The data files of one partition that a bin-pack rewrite picks. Too few small files are left alone. */
export function pickForRewrite(files: DataFile[], options: RewriteOptions = {}): DataFile[] {
  const data = files.filter((file) => file.content === 'data');
  if (options.rewriteAll) return data;
  const deletes = (file: DataFile) => files.filter((entry) => entry.hides === file.path).length;
  const byDeletes = data.filter((file) => deletes(file) >= (options.deleteFileThreshold ?? Number.MAX_SAFE_INTEGER));
  const small = data.filter((file) => file.mib / file.files < TARGET_MIB * SMALL_SHARE);
  const enough = small.reduce((sum, file) => sum + file.files, 0) >= MIN_INPUT_FILES;
  return data.filter((file) => byDeletes.includes(file) || (enough && small.includes(file)));
}

/** A rewrite of `picked`: the new files have the hidden rows left out, and their delete files go with them. */
export function rewrite(table: Table, picked: DataFile[], at: number, base = current(table).id): CommitResult {
  const partitions = [...new Set(picked.map((file) => file.partition))];
  const live = resolve(table, table.snapshots.find((snapshot) => snapshot.id === base)).files;
  const paths = new Set(picked.map((file) => file.path));
  const hidden = live.filter((file) => file.hides !== undefined && paths.has(file.hides));
  const add = partitions.map((partition): DataFile => {
    const inputs = picked.filter((file) => file.partition === partition);
    const mib = inputs.reduce((sum, file) => sum + file.mib, 0);
    const holds = inputs.reduce((sum, file) => sum + (hidden.some((entry) => entry.hides === file.path) ? 0 : (file.holds ?? 0)), 0);
    return { path: `${partition}/compacted-${at}.parquet`, content: 'data', partition, files: Math.ceil(mib / TARGET_MIB), mib, created: at, ...(holds ? { holds } : {}) };
  });
  return commit(table, { at, operation: 'replace', base, add, remove: [...paths, ...hidden.map((file) => file.path)] });
}

export const totalMib = (files: DataFile[]) => files.reduce((sum, file) => sum + file.mib, 0);
export const totalFiles = (files: DataFile[]) => files.reduce((sum, file) => sum + file.files, 0);

export interface Usage {
  live: number;
  history: number;
  orphans: number;
  stored: number;
}

/** What the bucket is full of: the current snapshot, older snapshots, and files nobody names. */
export function usage(table: Table): Usage {
  const live = new Set(current(table).files);
  const known = referenced(table.snapshots);
  const stored = totalMib(table.bucket);
  const liveMib = totalMib(table.bucket.filter((file) => live.has(file.path)));
  const orphans = totalMib(table.bucket.filter((file) => !known.has(file.path)));
  return { live: liveMib, orphans, history: stored - liveMib - orphans, stored };
}

/** The newest snapshot at or before `at`, as `TIMESTAMP AS OF` finds it. */
export const asOf = (table: Table, at: number) => [...table.snapshots].reverse().find((snapshot) => snapshot.at <= at);

// --- Panels and topology shared by the units -------------------------------------------------------

export function snapshotsPanel(table: Table, clock: (at: number) => string): StatePanel {
  const tag = (id: number) => Object.entries(table.tags).find(([, target]) => target === id)?.[0];
  return {
    id: 'snapshots',
    nodeId: 'catalog',
    title: L('Snapshots in the metadata', 'Các snapshot trong metadata'),
    columns: ['snapshot_id', 'committed_at', 'operation', L('files', 'số file'), L('reference', 'tham chiếu')],
    rows: table.snapshots.map((snapshot): Label[] => [String(snapshot.id), clock(snapshot.at), snapshot.operation, count(totalFiles(resolve(table, snapshot).files)), snapshot === current(table) ? 'main' : (tag(snapshot.id) ?? '')]),
  };
}

export function bucketPanel(table: Table): StatePanel {
  const live = new Set(current(table).files);
  const known = referenced(table.snapshots);
  return {
    id: 'bucket',
    nodeId: 'bucket',
    title: L('Objects in the bucket', 'Các object trong bucket'),
    columns: [L('Path', 'Đường dẫn'), L('Files', 'Số file'), L('Size', 'Kích thước'), L('Needed by', 'Ai cần')],
    rows: table.bucket.map((file): Label[] => [
      file.path,
      count(file.files),
      size(file.mib),
      live.has(file.path) ? L('current snapshot', 'snapshot hiện tại') : known.has(file.path) ? L('older snapshots only', 'chỉ snapshot cũ') : L('nobody', 'không ai'),
    ]),
  };
}

export function usagePanel(table: Table): StatePanel {
  const { live, history, orphans, stored } = usage(table);
  return {
    id: 'usage',
    nodeId: 'bucket',
    title: L('What the bucket is full of', 'Bucket đang chứa gì'),
    rows: [
      { label: L('Current snapshot', 'Snapshot hiện tại'), value: size(live) },
      { label: L('Older snapshots only', 'Chỉ snapshot cũ cần'), value: size(history) },
      { label: L('Orphan files', 'File mồ côi'), value: size(orphans) },
      { label: L('Stored in total', 'Tổng lưu trữ'), value: size(stored) },
    ],
  };
}

export const ICEBERG_NODES: TraceNode[] = [
  { id: 'writer', kind: 'process', label: L('Ingest job', 'Job nạp dữ liệu'), caption: L('writes and merges orders', 'ghi và merge đơn hàng'), position: { x: 0, y: 0 } },
  { id: 'keeper', kind: 'process', label: L('Maintenance job', 'Job bảo trì'), caption: L('Spark procedures', 'các procedure của Spark'), position: { x: 0, y: 240 } },
  { id: 'catalog', kind: 'database', label: L('Catalog and metadata', 'Catalog và metadata'), caption: 'lake.orders', position: { x: 380, y: 0 } },
  { id: 'bucket', kind: 'storage', label: L('Object storage', 'Object storage'), caption: 's3://shop-lake/orders', position: { x: 380, y: 240 } },
  { id: 'reader', kind: 'client', label: L('Query engine', 'Query engine'), caption: same('Spark SQL'), position: { x: 760, y: 120 } },
];
export const ICEBERG_LINKS: TraceLink[] = [
  { id: 'writer-catalog', a: 'writer', b: 'catalog', label: L('commit', 'commit') },
  { id: 'writer-bucket', a: 'writer', b: 'bucket', label: L('files', 'file') },
  { id: 'keeper-catalog', a: 'keeper', b: 'catalog', label: L('commit', 'commit') },
  { id: 'keeper-bucket', a: 'keeper', b: 'bucket', label: L('files', 'file') },
  { id: 'reader-catalog', a: 'reader', b: 'catalog', label: L('which files?', 'file nào?') },
  { id: 'reader-bucket', a: 'reader', b: 'bucket', label: 'GET' },
];
export const ICEBERG_LANES = ['writer', 'keeper', 'catalog', 'bucket', 'reader'];

/** Hours since a fixed start, as Spark prints a timestamp. */
export const clockFrom = (year: number, month: number, day: number) => (at: number) => new Date(Date.UTC(year, month - 1, day, at)).toISOString().slice(0, 16).replace('T', ' ');
