import { L, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type ChallengeDefinition, type StatePanel, type Trace, type TraceBuilder, type TraceLink, type TraceNode } from '@techverse/lab-engine';
import { psql, vnd } from '../../sim/table';

/**
 * `lake.purchases` is a plain Hive-style table: the table is whatever objects
 * sit under `s3://lake/purchases/dt=…/`. An ingest service flushes a small
 * Parquet file every five minutes; a nightly job compacts each day into one
 * file by writing the new file first and deleting the inputs second. On the
 * night of 15 March the job was killed between those two steps.
 *
 * Every fix is applied to the modelled object store and table, then the next
 * night is simulated with the same crash, and the dashboard is reconciled
 * against the payments ledger for 14–16 March.
 */

type Mode = 'hive' | 'iceberg';

interface DataFile {
  key: string;
  day: string;
  /** Purchase ids in this file, as half-open ranges; a compacted file may hold several. */
  ranges: [number, number][];
  bytes: number;
}

interface Table {
  mode: Mode;
  /** Everything stored under s3://lake/purchases/. */
  objects: DataFile[];
  /** Iceberg only: the keys the current snapshot references. */
  snapshot: string[];
  snapshotId: number;
}

const DAYS = ['2026-03-14', '2026-03-15', '2026-03-16'];
const FLUSHES = 288;
const PREFIX = 's3://lake/purchases';

const pad = (value: number) => String(value).padStart(2, '0');
const compactDay = (day: string) => day.replace(/-/g, '');
const flushName = (day: string, index: number) => `ingest-${compactDay(day)}-${pad(Math.floor((index * 5) / 60))}${pad((index * 5) % 60)}.parquet`;

/** Rows in one 5-minute flush: between 18 and 30, varying by day and slot. */
const flushRows = (dayIndex: number, index: number) => 18 + ((index * 7 + dayIndex * 3) % 13);
/** First purchase id of a day. */
const dayBase = (dayIndex: number) => 7_000_000 + dayIndex * 10_000;
/** A purchase amount in VND, from 50,000 to 250,000. */
const amount = (id: number) => 50_000 + ((id * 7919) % 41) * 5_000;

const rowsOf = (file: DataFile) => file.ranges.reduce((sum, [start, end]) => sum + end - start, 0);
const idsOf = (file: DataFile) => file.ranges.flatMap(([start, end]) => Array.from({ length: end - start }, (_, offset) => start + offset));
const ingestBytes = (rows: number) => 1_200 + rows * 48;
const compactedBytes = (rows: number) => 4_096 + rows * 40;

/** What the ingest service writes for one day: 288 small Parquet files. */
function ingest(day: string): DataFile[] {
  const dayIndex = DAYS.indexOf(day);
  let next = dayBase(dayIndex);
  return Array.from({ length: FLUSHES }, (_, index) => {
    const rows = flushRows(dayIndex, index);
    const file: DataFile = { key: `dt=${day}/${flushName(day, index)}`, day, ranges: [[next, next + rows]], bytes: ingestBytes(rows) };
    next += rows;
    return file;
  });
}

/** The payments ledger: every purchase of the day exactly once. */
function truth(day: string): { purchases: number; revenue: number } {
  const ids = ingest(day).flatMap(idsOf);
  return { purchases: ids.length, revenue: ids.reduce((sum, id) => sum + amount(id), 0) };
}

/** Files a query reads for one day. Hive reads every object under the prefix (except names starting with `_` or `.`); Iceberg reads the snapshot. */
function visible(table: Table, day: string): DataFile[] {
  if (table.mode === 'iceberg') return table.objects.filter((file) => file.day === day && table.snapshot.includes(file.key));
  return table.objects.filter((file) => file.day === day && !/^[_.]/.test(file.key.split('/').pop() ?? ''));
}

const merge = (files: DataFile[]): [number, number][] => files.flatMap((file) => file.ranges);

interface CompactionLog {
  day: string;
  inputs: number;
  inputBytes: number;
  output: DataFile;
  deleted: number;
  crashed: boolean;
}

/**
 * Compacts one day into a single file. In Hive mode: write the output, then
 * delete the inputs (`crash` stops it between the two). In Iceberg mode: write
 * the output, then commit a snapshot that swaps inputs for output (`crash`
 * stops it before the commit).
 */
function compact(table: Table, day: string, tag: string, crash: boolean): { table: Table; log: CompactionLog } {
  const inputs = visible(table, day);
  const rows = inputs.reduce((sum, file) => sum + rowsOf(file), 0);
  const output: DataFile = {
    key: table.mode === 'hive' ? `dt=${day}/part-00000-${tag}.snappy.parquet` : `data/dt=${day}/00000-0-${tag}.parquet`,
    day,
    ranges: merge(inputs),
    bytes: compactedBytes(rows),
  };
  const written = [...table.objects, output];
  const inputBytes = inputs.reduce((sum, file) => sum + file.bytes, 0);
  if (crash) return { table: { ...table, objects: written }, log: { day, inputs: inputs.length, inputBytes, output, deleted: 0, crashed: true } };
  const inputKeys = new Set(inputs.map((file) => file.key));
  if (table.mode === 'hive') {
    return { table: { ...table, objects: written.filter((file) => !inputKeys.has(file.key)) }, log: { day, inputs: inputs.length, inputBytes, output, deleted: inputs.length, crashed: false } };
  }
  // Iceberg keeps the replaced files for time travel until expire_snapshots; only the snapshot changes.
  const snapshot = [...table.snapshot.filter((key) => !inputKeys.has(key)), output.key];
  return { table: { ...table, objects: written, snapshot, snapshotId: table.snapshotId + 1 }, log: { day, inputs: inputs.length, inputBytes, output, deleted: 0, crashed: false } };
}

function land(table: Table, day: string): Table {
  const files = ingest(day).map((file) => (table.mode === 'iceberg' ? { ...file, key: `data/${file.key}` } : file));
  // In Iceberg every flush is its own append commit.
  return { ...table, objects: [...table.objects, ...files], snapshot: table.mode === 'iceberg' ? [...table.snapshot, ...files.map((file) => file.key)] : table.snapshot, snapshotId: table.snapshotId + (table.mode === 'iceberg' ? FLUSHES : 0) };
}

interface DashboardRow {
  day: string;
  rows: number;
  purchases: number;
  revenue: number;
}

function dashboard(table: Table, days: string[], distinct: boolean): DashboardRow[] {
  return days.map((day) => {
    const ids = visible(table, day).flatMap(idsOf);
    const unique = new Set(ids).size;
    return { day, rows: ids.length, purchases: distinct ? unique : ids.length, revenue: ids.reduce((sum, id) => sum + amount(id), 0) };
  });
}

// --- The incident as it happened -------------------------------------------------------

interface History {
  table: Table;
  logs: CompactionLog[];
}

/** 14 March compacts cleanly; on 15 March the job is killed after writing its output. */
function incident(): History {
  let table: Table = { mode: 'hive', objects: [], snapshot: [], snapshotId: 0 };
  const logs: CompactionLog[] = [];
  table = land(table, DAYS[0]);
  let result = compact(table, DAYS[0], 'a91f', false);
  table = result.table;
  logs.push(result.log);
  table = land(table, DAYS[1]);
  result = compact(table, DAYS[1], 'c7e1', true);
  logs.push(result.log);
  return { table: result.table, logs };
}

// --- Fixes ------------------------------------------------------------------------------

interface Applied {
  table: Table;
  distinct: boolean;
  note: LocalizedText;
}

function applyFix(fixId: string, table: Table): Applied {
  switch (fixId) {
    case 'distinct':
      return { table, distinct: true, note: L('The dashboard query now counts COUNT(DISTINCT purchase_id).', 'Query của dashboard giờ đếm COUNT(DISTINCT purchase_id).') };
    case 'rerun': {
      const { table: next } = compact(table, DAYS[1], 'd40a', false);
      return { table: next, distinct: false, note: L('compact_purchases is re-run for dt=2026-03-15 and finishes this time.', 'compact_purchases được chạy lại cho dt=2026-03-15 và lần này chạy xong.') };
    }
    case 'delete-small': {
      const objects = table.objects.filter((file) => !(file.day === DAYS[1] && file.key.includes('/ingest-')));
      return { table: { ...table, objects }, distinct: false, note: L('The 288 ingest-*.parquet objects under dt=2026-03-15/ are deleted by hand.', '288 object ingest-*.parquet dưới dt=2026-03-15/ bị xoá bằng tay.') };
    }
    case 'iceberg': {
      // CTAS from the raw zone: one data file per day, one snapshot.
      const rebuilt = DAYS.slice(0, 2).map((day, index): DataFile => {
        const ranges = ingest(day).flatMap((file) => file.ranges);
        const rows = ranges.reduce((sum, [start, end]) => sum + end - start, 0);
        return { key: `data/dt=${day}/00000-${index}-5b2e.parquet`, day, ranges, bytes: compactedBytes(rows) };
      });
      return {
        table: { mode: 'iceberg', objects: rebuilt, snapshot: rebuilt.map((file) => file.key), snapshotId: 1 },
        distinct: false,
        note: L(
          'lake.purchases is rebuilt from the raw zone as an Iceberg table, and compaction now runs as rewrite_data_files.',
          'lake.purchases được dựng lại từ vùng raw thành một bảng Iceberg, và compaction giờ chạy bằng rewrite_data_files.',
        ),
      };
    }
    default:
      return { table, distinct: false, note: L('MSCK REPAIR TABLE lake.purchases: both partitions were already registered, so nothing is added.', 'MSCK REPAIR TABLE lake.purchases: cả hai partition đều đã được đăng ký, nên không có gì được thêm vào.') };
  }
}

// --- Trace --------------------------------------------------------------------------------

const NODES: TraceNode[] = [
  { id: 'ingest', kind: 'process', label: L('Ingest service', 'Dịch vụ ingest'), caption: L('flush every 5 min', 'flush mỗi 5 phút'), position: { x: 0, y: 0 } },
  { id: 'compaction', kind: 'process', label: L('Compaction job', 'Job compaction'), caption: 'compact_purchases · 03:10 UTC', position: { x: 0, y: 240 } },
  { id: 's3', kind: 'storage', label: L('Object storage', 'Object storage'), caption: `${PREFIX}/`, position: { x: 280, y: 120 } },
  { id: 'engine', kind: 'service', label: L('Query engine', 'Query engine'), caption: 'Trino', position: { x: 540, y: 120 } },
  { id: 'dashboard', kind: 'client', label: L('Revenue dashboard', 'Dashboard doanh thu'), caption: L('Daily purchases', 'Giao dịch mua theo ngày'), position: { x: 800, y: 120 } },
  { id: 'payments', kind: 'service', label: L('Payments ledger', 'Sổ thanh toán'), caption: 'payments.daily_settlement', position: { x: 800, y: 300 } },
];

const LINKS: TraceLink[] = [
  { id: 'ingest-s3', a: 'ingest', b: 's3', label: 'PUT' },
  { id: 'compaction-s3', a: 'compaction', b: 's3', label: 'GET / PUT / DELETE' },
  { id: 'engine-s3', a: 'engine', b: 's3', label: 'LIST / GET' },
  { id: 'engine-dashboard', a: 'engine', b: 'dashboard', label: 'SQL', logical: true },
  { id: 'payments-dashboard', a: 'payments', b: 'dashboard', label: L('reconcile', 'đối soát'), logical: true },
];

function prefixPanel(table: Table, days: string[]): StatePanel {
  return {
    id: 'prefixes',
    nodeId: 's3',
    title: L('Objects and what a query reads', 'Object và những gì query đọc'),
    columns: ['partition', L('objects', 'số object'), L('read by queries', 'object query đọc'), L('rows read', 'số dòng đọc')],
    rows: days.map((day) => {
      const stored = table.objects.filter((file) => file.day === day).length;
      const read = visible(table, day);
      return [`dt=${day}`, String(stored), String(read.length), vnd(read.reduce((sum, file) => sum + rowsOf(file), 0))];
    }),
  };
}

function reconcilePanel(rows: DashboardRow[]): StatePanel {
  return {
    id: 'reconcile',
    nodeId: 'dashboard',
    title: L('Dashboard versus payments', 'Dashboard so với sổ thanh toán'),
    columns: [L('day', 'ngày'), 'dashboard', L('payments', 'sổ thanh toán'), L('diff', 'chênh lệch')],
    rows: rows.map((row) => {
      const booked = truth(row.day);
      return [row.day, `${row.purchases} · ${vnd(row.revenue)}`, `${booked.purchases} · ${vnd(booked.revenue)}`, vnd(row.revenue - booked.revenue)];
    }),
  };
}

function dayOfIngest(t: TraceBuilder, table: Table, day: string) {
  const files = ingest(day);
  t.hop('ingest', 's3', {
    duration: 200,
    title: { en: `${FLUSHES} small files for ${day}`, vi: `${FLUSHES} file nhỏ cho ngày ${day}` },
    detail: {
      en: `Every 5 minutes the ingest service writes one Parquet file under dt=${day}/: ${vnd(files.reduce((sum, file) => sum + rowsOf(file), 0))} purchases in ${FLUSHES} files of about ${Math.round(files[0].bytes / 1024)} KiB.`,
      vi: `Cứ 5 phút dịch vụ ingest ghi một file Parquet dưới dt=${day}/: ${vnd(files.reduce((sum, file) => sum + rowsOf(file), 0))} giao dịch mua trong ${FLUSHES} file, mỗi file khoảng ${Math.round(files[0].bytes / 1024)} KiB.`,
    },
    state: [prefixPanel(table, [day])],
  });
}

function compactionSteps(t: TraceBuilder, before: Table, after: Table, log: CompactionLog) {
  t.hop('compaction', 's3', {
    duration: 300,
    title: { en: `Read ${log.inputs} files, write 1`, vi: `Đọc ${log.inputs} file, ghi 1 file` },
    detail: {
      en: `The job lists dt=${log.day}/, reads all ${log.inputs} objects and writes their ${vnd(rowsOf(log.output))} rows to ${log.output.key.split('/').pop()}.`,
      vi: `Job list dt=${log.day}/, đọc cả ${log.inputs} object và ghi ${vnd(rowsOf(log.output))} dòng của chúng vào ${log.output.key.split('/').pop()}.`,
    },
    state: [prefixPanel({ ...before, objects: [...before.objects, log.output] }, [log.day])],
  });
  if (log.crashed) {
    t.local('compaction', {
      status: 'error',
      duration: 20,
      title: L('Killed before the deletes', 'Bị kill trước bước xoá'),
      detail:
        after.mode === 'hive'
          ? {
              en: `The pod receives SIGTERM while it starts deleting the ${log.inputs} inputs, and none of the deletes is sent. The new file and the old files now sit side by side under one prefix, and in a Hive table every object under the prefix is part of the table.`,
              vi: `Pod nhận SIGTERM đúng lúc bắt đầu xoá ${log.inputs} file đầu vào, và chưa lệnh xoá nào được gửi đi. File mới và các file cũ giờ nằm cạnh nhau dưới cùng một prefix, mà trong bảng Hive thì mọi object dưới prefix đều là một phần của bảng.`,
            }
          : L(
              'The pod receives SIGTERM before it commits. The new file is in storage but no snapshot references it, so readers never see it; a later remove_orphan_files cleans it up.',
              'Pod nhận SIGTERM trước khi kịp commit. File mới đã nằm trong storage nhưng không snapshot nào tham chiếu tới nó, nên bên đọc không bao giờ thấy; về sau remove_orphan_files sẽ dọn nó đi.',
            ),
      state: [prefixPanel(after, [log.day])],
    });
  } else {
    t.local('compaction', {
      status: 'success',
      duration: 20,
      title: after.mode === 'hive' ? { en: `Deleted ${log.deleted} inputs`, vi: `Đã xoá ${log.deleted} file đầu vào` } : { en: `Committed snapshot ${after.snapshotId}`, vi: `Đã commit snapshot ${after.snapshotId}` },
      detail:
        after.mode === 'hive'
          ? L('The inputs are deleted and the partition holds one file.', 'Các file đầu vào bị xoá và partition chỉ còn một file.')
          : L('The snapshot now references the compacted file instead of the inputs.', 'Snapshot giờ tham chiếu file đã compact thay cho các file đầu vào.'),
      state: [prefixPanel(after, [log.day])],
    });
  }
}

function morning(t: TraceBuilder, table: Table, days: string[], distinct: boolean): DashboardRow[] {
  const rows = dashboard(table, days, distinct);
  const ok = rows.every((row) => row.purchases === truth(row.day).purchases && row.revenue === truth(row.day).revenue);
  t.phase(L('Morning reconciliation', 'Đối soát buổi sáng'));
  t.hop('engine', 's3', {
    duration: 80,
    title: table.mode === 'hive' ? L('List each partition, read every object', 'List từng partition, đọc mọi object') : L('Read the files in the current snapshot', 'Đọc các file trong snapshot hiện hành'),
    detail:
      table.mode === 'hive'
        ? L('The Hive connector lists the prefix of each partition and reads every object it finds. It has no other way of knowing which files belong to the table.', 'Hive connector list prefix của từng partition và đọc mọi object nó tìm thấy. Nó không có cách nào khác để biết file nào thuộc về bảng.')
        : L('The Iceberg connector reads exactly the data files listed in the current snapshot, whatever else is stored under the prefix.', 'Iceberg connector đọc đúng những data file được liệt kê trong snapshot hiện hành, bất kể dưới prefix còn chứa gì khác.'),
    state: [prefixPanel(table, days)],
  });
  t.hop('engine', 'dashboard', {
    duration: 40,
    title: L('Daily purchases and revenue', 'Số giao dịch và doanh thu theo ngày'),
    detail: distinct
      ? L('purchases is COUNT(DISTINCT purchase_id); revenue is SUM(amount).', 'purchases là COUNT(DISTINCT purchase_id); revenue là SUM(amount).')
      : L('purchases is COUNT(*); revenue is SUM(amount).', 'purchases là COUNT(*); revenue là SUM(amount).'),
  });
  t.hop('payments', 'dashboard', {
    duration: 40,
    status: ok ? 'success' : 'error',
    title: ok ? L('Numbers agree', 'Số liệu khớp') : L('Numbers disagree', 'Số liệu lệch'),
    detail: L('The payments ledger settles every purchase exactly once per day.', 'Sổ thanh toán quyết toán mỗi giao dịch mua đúng một lần mỗi ngày.'),
    state: [reconcilePanel(rows)],
  });
  return rows;
}

function replayIncident(t: TraceBuilder): History {
  let table: Table = { mode: 'hive', objects: [], snapshot: [], snapshotId: 0 };
  const logs: CompactionLog[] = [];
  for (const [index, tag] of [[0, 'a91f'], [1, 'c7e1']] as const) {
    const day = DAYS[index];
    t.phase({ en: `${day}`, vi: `${day}` });
    table = land(table, day);
    dayOfIngest(t, table, day);
    const result = compact(table, day, tag, index === 1);
    compactionSteps(t, table, result.table, result.log);
    table = result.table;
    logs.push(result.log);
  }
  return { table, logs };
}

function outcome(t: TraceBuilder, rows: DashboardRow[], extra: Record<string, number | boolean> = {}): Trace {
  const ok = rows.every((row) => row.purchases === truth(row.day).purchases && row.revenue === truth(row.day).revenue);
  const wrong = rows.filter((row) => row.revenue !== truth(row.day).revenue).map((row) => row.day);
  const row15 = rows.find((row) => row.day === DAYS[1]);
  return t.build(
    {
      ok,
      code: ok ? 'reconciled' : 'double-counted',
      summary: ok
        ? { en: `Dashboard and payments agree for ${rows.map((row) => row.day).join(', ')}.`, vi: `Dashboard và sổ thanh toán khớp nhau cho các ngày ${rows.map((row) => row.day).join(', ')}.` }
        : { en: `Revenue disagrees with payments on ${wrong.join(', ')}.`, vi: `Doanh thu lệch với sổ thanh toán vào ngày ${wrong.join(', ')}.` },
    },
    { revenue15: row15?.revenue ?? 0, payments15: truth(DAYS[1]).revenue, wrongDays: wrong.length, ...extra },
  );
}

function symptomTrace(): Trace {
  const t = traceBuilder({ id: 'counted-twice-symptom', title: L('Purchases, 14–15 March', 'Giao dịch mua, 14–15/3'), nodes: NODES, links: LINKS, lanes: ['ingest', 'compaction', 's3', 'engine', 'dashboard', 'payments'] });
  const { table } = replayIncident(t);
  return outcome(t, morning(t, table, DAYS.slice(0, 2), false));
}

function attemptTrace(fixId: string): Trace {
  const t = traceBuilder({ id: `counted-twice-${fixId}`, title: L('Purchases, 14–16 March, after the fix', 'Giao dịch mua, 14–16/3, sau khi sửa'), nodes: NODES, links: LINKS, lanes: ['ingest', 'compaction', 's3', 'engine', 'dashboard', 'payments'] });
  const { table: broken } = replayIncident(t);
  const applied = applyFix(fixId, broken);
  t.phase(L('The fix', 'Bản sửa'));
  t.local(fixId === 'distinct' ? 'dashboard' : 's3', { duration: 20, title: L('Apply the fix', 'Áp dụng bản sửa'), detail: applied.note, state: [prefixPanel(applied.table, DAYS.slice(0, 2))] });

  // The next night: the same job, killed at the same point.
  t.phase({ en: `${DAYS[2]}: the job is killed again`, vi: `${DAYS[2]}: job lại bị kill` });
  const landed = land(applied.table, DAYS[2]);
  dayOfIngest(t, landed, DAYS[2]);
  const night = compact(landed, DAYS[2], 'e9b2', true);
  compactionSteps(t, landed, night.table, night.log);
  return outcome(t, morning(t, night.table, DAYS, applied.distinct), { crashSafe: dashboard(night.table, [DAYS[2]], false)[0].revenue === truth(DAYS[2]).revenue });
}

// --- Diagnostics --------------------------------------------------------------------------

const REPORT_DAYS = DAYS.slice(0, 2);

function dashboardOutput(): string {
  return psql(['dt', 'purchases', 'revenue'], dashboard(incident().table, REPORT_DAYS, false).map((row) => [row.day, row.purchases, row.revenue]));
}

function ledgerOutput(): string {
  return psql(['settlement_day', 'purchases', 'revenue'], REPORT_DAYS.map((day) => [day, truth(day).purchases, truth(day).revenue]));
}

function dupesOutput(): string {
  return psql(['dt', 'rows', 'purchases'], dashboard(incident().table, REPORT_DAYS, true).map((row) => [row.day, row.rows, row.purchases]));
}

function listingOutput(): string {
  const { table } = incident();
  return REPORT_DAYS.flatMap((day) => {
    const files = table.objects.filter((file) => file.day === day);
    return [`dt=${day}`, `Total Objects: ${files.length}`, `   Total Size: ${files.reduce((sum, file) => sum + file.bytes, 0)}`];
  }).join('\n');
}

function pathOutput(): string {
  const files = visible(incident().table, DAYS[1])
    .map((file) => ({ name: file.key.split('/').pop() ?? file.key, rows: rowsOf(file) }))
    .sort((a, b) => b.rows - a.rows || a.name.localeCompare(b.name))
    .slice(0, 5);
  return psql(['file', 'rows'], files.map((file) => [file.name, file.rows]));
}

function jobLogOutput(): string {
  const log = incident().logs[1];
  const kib = (bytes: number) => `${(bytes / 1024).toFixed(1)} KiB`;
  return [
    `2026-03-16T03:10:02Z INFO  compact dt=${log.day}: listed ${log.inputs} input objects (${kib(log.inputBytes)})`,
    `2026-03-16T03:10:39Z INFO  wrote ${PREFIX}/${log.output.key} (${rowsOf(log.output)} rows, ${kib(log.output.bytes)})`,
    `2026-03-16T03:10:39Z INFO  deleting ${log.inputs} input objects`,
    '2026-03-16T03:10:40Z WARN  received SIGTERM, shutting down',
    'NAME                                READY   STATUS   RESTARTS   AGE',
    'compact-purchases-20260315-x7k2p    0/1     Error    0          6h12m',
  ].join('\n');
}

function ddlOutput(): string {
  return [
    'CREATE TABLE hive.lake.purchases (',
    '   purchase_id bigint,',
    '   user_id bigint,',
    '   amount bigint,',
    '   paid_at timestamp(3),',
    '   dt varchar',
    ')',
    'WITH (',
    `   external_location = '${PREFIX}',`,
    "   format = 'PARQUET',",
    "   partitioned_by = ARRAY['dt']",
    ')',
  ].join('\n');
}

// --- Challenge ----------------------------------------------------------------------------

const FEEDBACK: Record<string, LocalizedText> = {
  repair: L(
    'Nothing changed. `MSCK REPAIR TABLE` registers partition directories the metastore does not know about; both dt=2026-03-14 and dt=2026-03-15 were already registered. The problem is not which partitions exist but which files are inside one.',
    'Không có gì thay đổi. `MSCK REPAIR TABLE` đăng ký những thư mục partition mà metastore chưa biết; cả dt=2026-03-14 lẫn dt=2026-03-15 đều đã được đăng ký từ trước. Vấn đề không nằm ở việc có những partition nào, mà ở việc bên trong một partition có những file nào.',
  ),
  distinct: L(
    'The purchase counts now match, but revenue on 15 and 16 March is still doubled: `SUM(amount)` adds every copy, and `SUM(DISTINCT amount)` would be wrong in a different way, collapsing different purchases with the same price. Patching every query hides the duplicates from one dashboard and leaves them in the table for everyone else.',
    'Số giao dịch giờ đã khớp, nhưng doanh thu ngày 15 và 16/3 vẫn gấp đôi: `SUM(amount)` cộng mọi bản sao, còn `SUM(DISTINCT amount)` lại sai theo kiểu khác, gộp những giao dịch khác nhau có cùng giá tiền. Vá từng query chỉ giấu bản trùng khỏi một dashboard, còn trong bảng thì chúng vẫn ở đó cho mọi người khác.',
  ),
  rerun: L(
    'Worse than before. The re-run lists dt=2026-03-15/, finds 289 objects, compacted file included, and dutifully merges all of them into a single file that holds every purchase twice. The duplicates are now baked into one object, and the next crash on 16 March doubles that day as well.',
    'Còn tệ hơn trước. Lượt chạy lại list dt=2026-03-15/, thấy 289 object, tính cả file đã compact, rồi cần mẫn gộp tất cả vào một file duy nhất chứa mỗi giao dịch hai lần. Bản trùng giờ đã nằm cứng trong một object, và lần sập tiếp theo vào ngày 16/3 cũng nhân đôi luôn ngày đó.',
  ),
  'delete-small': L(
    '15 March is right again, but only until the next crash: on 16 March the job is killed at the same point and that day doubles. The table still has no way to make "new file in, old files out" one step, so any interruption between a PUT and a DELETE is visible to readers.',
    'Ngày 15/3 đã đúng trở lại, nhưng chỉ đến lần sập kế tiếp: ngày 16/3 job bị kill đúng chỗ cũ và ngày đó lại gấp đôi. Bảng vẫn không có cách nào biến "thêm file mới, bỏ file cũ" thành một bước duy nhất, nên mọi gián đoạn giữa một lệnh PUT và một lệnh DELETE đều lộ ra trước bên đọc.',
  ),
  iceberg: L(
    'Every day reconciles, including 16 March when the job was killed again. Readers now follow a snapshot instead of listing a prefix, and compaction becomes visible only through one atomic commit; the file the killed job left behind belongs to no snapshot and is never read.',
    'Mọi ngày đều khớp, kể cả ngày 16/3 khi job lại bị kill. Bên đọc giờ đi theo snapshot thay vì list prefix, và compaction chỉ trở nên hữu hình qua một commit nguyên tử; file mà job bị kill để lại không thuộc snapshot nào nên không bao giờ bị đọc.',
  ),
};

export const countedTwiceChallenge: ChallengeDefinition = {
  brief: L(
    'The revenue dashboard shows 15 March at exactly twice what payments settled, while 14 March matches to the dong. The ingest service reported no errors, no one re-sent any data, and the payments team confirms each purchase was settled once.',
    'Dashboard doanh thu hiện ngày 15/3 đúng gấp đôi số mà bên thanh toán đã quyết toán, trong khi ngày 14/3 khớp đến từng đồng. Dịch vụ ingest không báo lỗi nào, không ai gửi lại dữ liệu, và nhóm thanh toán xác nhận mỗi giao dịch chỉ được quyết toán một lần.',
  ),
  objective: L(
    'Purchases and revenue on the dashboard match payments for every day, and a compaction job killed halfway can no longer change what the dashboard shows.',
    'Số giao dịch và doanh thu trên dashboard khớp với sổ thanh toán cho mọi ngày, và một job compaction bị kill giữa chừng không còn làm thay đổi được những gì dashboard hiển thị.',
  ),
  symptom: symptomTrace,
  diagnostics: [
    {
      id: 'dashboard',
      label: L('The dashboard’s query', 'Query của dashboard'),
      command: "trino> SELECT dt, count(*) AS purchases, sum(amount) AS revenue FROM lake.purchases WHERE dt IN ('2026-03-14', '2026-03-15') GROUP BY dt ORDER BY dt;",
      run: dashboardOutput,
    },
    {
      id: 'ledger',
      label: L('The payments ledger', 'Sổ thanh toán'),
      command: "SELECT settlement_day, purchases, revenue FROM payments.daily_settlement WHERE settlement_day IN ('2026-03-14', '2026-03-15') ORDER BY settlement_day;",
      run: ledgerOutput,
    },
    {
      id: 'dupes',
      label: L('Rows versus distinct purchases', 'Số dòng so với số giao dịch phân biệt'),
      command: "trino> SELECT dt, count(*) AS rows, count(DISTINCT purchase_id) AS purchases FROM lake.purchases WHERE dt IN ('2026-03-14', '2026-03-15') GROUP BY dt ORDER BY dt;",
      run: dupesOutput,
    },
    {
      id: 'listing',
      label: L('What is stored under each partition', 'Những gì đang nằm dưới mỗi partition'),
      command: `for d in 2026-03-14 2026-03-15; do echo "dt=$d"; aws s3 ls ${PREFIX}/dt=$d/ --summarize | tail -n 2; done`,
      run: listingOutput,
    },
    {
      id: 'path',
      label: L('Which files the rows come from', 'Các dòng đến từ những file nào'),
      command: `trino> SELECT regexp_extract("$path", '[^/]+$') AS file, count(*) AS rows FROM lake.purchases WHERE dt = '2026-03-15' GROUP BY 1 ORDER BY rows DESC, file LIMIT 5;`,
      run: pathOutput,
    },
    {
      id: 'job-log',
      label: L('Last night’s compaction job', 'Job compaction đêm qua'),
      command: 'kubectl logs job/compact-purchases-20260315 --tail=4; kubectl get pods -l job-name=compact-purchases-20260315',
      run: jobLogOutput,
    },
    { id: 'ddl', label: L('How the table is defined', 'Bảng được định nghĩa thế nào'), command: 'trino> SHOW CREATE TABLE lake.purchases;', run: ddlOutput },
  ],
  fixes: [
    { id: 'repair', label: L('Run `MSCK REPAIR TABLE lake.purchases`', 'Chạy `MSCK REPAIR TABLE lake.purchases`') },
    { id: 'distinct', label: L('Change the dashboard to `COUNT(DISTINCT purchase_id)`', 'Đổi dashboard sang `COUNT(DISTINCT purchase_id)`') },
    { id: 'rerun', label: L('Re-run `compact_purchases` for `dt=2026-03-15`', 'Chạy lại `compact_purchases` cho `dt=2026-03-15`') },
    { id: 'delete-small', label: L('Delete the 288 `ingest-*.parquet` objects under `dt=2026-03-15/`', 'Xoá 288 object `ingest-*.parquet` dưới `dt=2026-03-15/`') },
    {
      id: 'iceberg',
      label: L(
        'Rebuild `lake.purchases` from the raw zone as an Iceberg table and run compaction as `CALL system.rewrite_data_files`',
        'Dựng lại `lake.purchases` từ vùng raw thành bảng Iceberg và chạy compaction bằng `CALL system.rewrite_data_files`',
      ),
    },
  ],
  attempt(fixId) {
    const trace = attemptTrace(fixId);
    return { solved: trace.outcome.ok, trace, feedback: FEEDBACK[fixId] ?? L('Nothing changed.', 'Không có gì thay đổi.') };
  },
  hints: [
    L(
      'Rule out lost or re-sent data first: compare `count(*)` with `count(DISTINCT purchase_id)` for both days.',
      'Hãy loại trừ chuyện mất hay gửi lại dữ liệu trước: so `count(*)` với `count(DISTINCT purchase_id)` cho cả hai ngày.',
    ),
    L(
      'Every purchase on 15 March is there twice. Count the objects under each partition and look at which files the rows come from. Which file should not be sitting next to the others?',
      'Mỗi giao dịch ngày 15/3 đều có mặt hai lần. Hãy đếm số object dưới mỗi partition và xem các dòng đến từ những file nào. File nào lẽ ra không được nằm cạnh những file kia?',
    ),
    L(
      'In a Hive table, the table is "whatever is under the prefix", and object storage cannot replace 288 objects with 1 in a single step. What would make the swap atomic, so that a crash between the write and the deletes is invisible?',
      'Trong bảng Hive, bảng chính là "mọi thứ đang nằm dưới prefix", còn object storage không thể thay 288 object bằng 1 object trong một bước duy nhất. Điều gì sẽ biến phép tráo này thành nguyên tử, để một lần sập giữa bước ghi và bước xoá trở nên vô hình?',
    ),
  ],
  solution: L(
    'In a Hive-style table the metastore records only the partition’s location; the files are whatever a LIST of that prefix returns, so the table changes the instant any object is added or removed. The compaction job wrote the new 15 March file and was killed before it deleted the 288 inputs, leaving every purchase in the prefix twice: once in the small files, once in the compacted one. Nothing was re-sent, which is why `count(DISTINCT purchase_id)` equals the ledger while `count(*)` and revenue are doubled. Repairing partitions changes nothing, re-running the compaction merges the duplicates into one file, and deleting the small files by hand fixes one day until the next interruption. Object storage has no multi-object transaction and no atomic rename, so the swap has to be made atomic above it: a table format such as Iceberg or Delta Lake lists the table’s files in metadata and publishes a change with one atomic commit, so readers see the old snapshot or the new one, never both.',
    'Trong bảng kiểu Hive, metastore chỉ ghi lại vị trí của partition; còn file là bất cứ thứ gì lệnh LIST trên prefix đó trả về, nên bảng thay đổi ngay khoảnh khắc có object được thêm hay bớt. Job compaction đã ghi file mới của ngày 15/3 rồi bị kill trước khi xoá 288 file đầu vào, để lại mỗi giao dịch trong prefix hai lần: một lần trong các file nhỏ, một lần trong file đã compact. Không có gì bị gửi lại, nên `count(DISTINCT purchase_id)` bằng đúng sổ thanh toán còn `count(*)` và doanh thu thì gấp đôi. Sửa partition chẳng thay đổi gì, chạy lại compaction thì gộp bản trùng vào một file, còn xoá tay các file nhỏ chỉ sửa được một ngày cho đến lần gián đoạn kế tiếp. Object storage không có transaction nhiều object và không có rename nguyên tử, nên phép tráo phải được làm cho nguyên tử ở tầng phía trên: một table format như Iceberg hay Delta Lake liệt kê các file của bảng trong metadata và công bố mỗi thay đổi bằng một commit nguyên tử, nên bên đọc chỉ thấy snapshot cũ hoặc snapshot mới, không bao giờ thấy cả hai.',
  ),
};
