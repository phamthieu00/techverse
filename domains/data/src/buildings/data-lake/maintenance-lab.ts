import { L, same } from '@techverse/i18n';
import { traceBuilder, type Label, type LabCheckResult, type LabConfig, type LabDefinition, type Trace } from '@techverse/lab-engine';
import {
  asOf,
  clockFrom,
  commit,
  current,
  emptyTable,
  expire,
  ICEBERG_LANES,
  ICEBERG_LINKS,
  ICEBERG_NODES,
  pickForRewrite,
  removeOrphans,
  resolve,
  rewrite,
  stage,
  TARGET_MIB,
  totalFiles,
  totalMib,
  usage,
  usagePanel,
  type DataFile,
  type Table,
  type Usage,
} from './iceberg';
import { count, size } from './lake';

/**
 * Four weeks in the life of `lake.orders`, hour by hour: a stream appends, an
 * hourly MERGE corrects orders of the current day, a nightly import is killed
 * half-way, one long backfill runs near the end, and the maintenance plan of
 * the learner runs every night. Afterwards four people use the table.
 */
type Mode = 'copy-on-write' | 'merge-on-read';
type Compaction = 'never' | 'today' | 'closed' | 'all';

interface Plan {
  commitMinutes: number;
  mode: Mode;
  compaction: Compaction;
  /** Days of snapshots to keep; 0 means expire_snapshots never runs. */
  keepDays: number;
  /** Hours before an unreferenced file counts as an orphan; 0 means never. */
  orphanHours: number;
  tag: boolean;
}

const DAYS = 28;
const NOW = DAYS * 24;
const DAY_MIB = 1024;
const BASE_DAYS = 90;
const MONTH_END = 7 * 24;
const BACKFILL_START = 26 * 24;
const BACKFILL_HOURS = 6;
const KILLED_IMPORT_MIB = 1024;
const MAX_MINUTES = 10;
const MAX_FILES = 400;
const MAX_GIB = 140;
const TRAVEL_DAYS = 7;

const clock = clockFrom(2026, 3, 25);
const partitionOf = (hour: number) => `day=${clock(hour).slice(0, 10)}`;

interface Sample {
  day: number;
  usage: Usage;
  snapshots: number;
}

interface Month {
  table: Table;
  samples: Sample[];
  compactions: number;
  conflicts: number;
  filesExpired: number;
  orphansRemoved: number;
}

export function simulateMonth(plan: Plan): Month {
  let table = emptyTable();
  const month: Omit<Month, 'table'> = { samples: [], compactions: 0, conflicts: 0, filesExpired: 0, orphansRemoved: 0 };
  /** A commit by the ingest side; it holds the table's newest state, so it cannot conflict. */
  const write = (change: Omit<Parameters<typeof commit>[1], 'base'>) => {
    table = commit(table, { ...change, base: current(table).id }).table;
  };
  const inPartition = (partition: string) => resolve(table).files.filter((file) => file.partition === partition);
  const compact = (files: DataFile[], hour: number, base: number, rewriteAll = false) => {
    const picked = pickForRewrite(files, { rewriteAll });
    if (picked.length === 0) return;
    const result = rewrite(table, picked, hour, base);
    table = result.table;
    if (result.ok) month.compactions += 1;
    else month.conflicts += 1;
  };

  write({ at: 0, operation: 'append', add: [{ path: 'history', content: 'data', partition: 'history', files: (BASE_DAYS * DAY_MIB) / TARGET_MIB, mib: BASE_DAYS * DAY_MIB, created: 0 }] });
  for (let hour = 1; hour <= NOW; hour += 1) {
    const today = partitionOf(hour - 1);
    write({ at: hour, operation: 'append', add: [{ path: `${today}/stream-${hour}`, content: 'data', partition: today, files: 60 / plan.commitMinutes, mib: DAY_MIB / 24, created: hour }] });

    // A compaction of today's partition reads the table now and commits after the MERGE below.
    const base = current(table).id;
    const seen = inPartition(today);

    const touched = seen.filter((file) => file.content === 'data');
    if (plan.mode === 'copy-on-write') {
      const mib = totalMib(touched);
      write({ at: hour, operation: 'overwrite', add: [{ path: `${today}/merged-${hour}`, content: 'data', partition: today, files: Math.ceil(mib / TARGET_MIB), mib, created: hour }], remove: touched.map((file) => file.path) });
    } else {
      write({ at: hour, operation: 'overwrite', add: [{ path: `${today}/deletes-${hour}`, content: 'deletes', partition: today, files: 1, mib: 1, created: hour, hides: touched[0].path }] });
    }
    if (plan.compaction === 'today') compact(seen, hour, base);
    if (plan.tag && hour === MONTH_END) table = { ...table, tags: { 'month-end-2026-03': current(table).id } };

    const clockHour = hour % 24;
    if (clockHour === 1) table = stage(table, [{ path: `tmp/import-${hour}`, content: 'data', partition: today, files: 8, mib: KILLED_IMPORT_MIB, created: hour }]);
    if (hour > BACKFILL_START && hour <= BACKFILL_START + BACKFILL_HOURS) table = stage(table, [{ path: `returns/part-${hour - BACKFILL_START}`, content: 'data', partition: 'returns', files: 1, mib: TARGET_MIB, created: hour }]);
    if (clockHour === 3 && hour > 24) {
      if (plan.compaction === 'closed') compact(inPartition(partitionOf(hour - 24)), hour, current(table).id);
      if (plan.compaction === 'all') compact(resolve(table).files.filter((file) => file.partition !== partitionOf(hour)), hour, current(table).id, true);
    }
    if (clockHour === 4 && plan.keepDays > 0) {
      const result = expire(table, hour - plan.keepDays * 24);
      table = result.table;
      month.filesExpired += totalFiles(result.deleted);
    }
    if (clockHour === 5 && plan.orphanHours > 0) {
      const result = removeOrphans(table, hour - plan.orphanHours);
      table = result.table;
      month.orphansRemoved += totalFiles(result.removed);
    }
    if (hour === BACKFILL_START + BACKFILL_HOURS) {
      const add = Array.from({ length: BACKFILL_HOURS }, (_, index): DataFile => ({ path: `returns/part-${index + 1}`, content: 'data', partition: 'returns', files: 1, mib: TARGET_MIB, created: BACKFILL_START + index + 1 }));
      write({ at: hour, operation: 'append', add, staged: true });
    }
    if (hour % (7 * 24) === 0) month.samples.push({ day: hour / 24, usage: usage(table), snapshots: table.snapshots.length });
  }
  return { ...month, table };
}

const GIB = 1024;

function planSql(plan: Plan): string[] {
  const lines = [`ALTER TABLE lake.orders SET TBLPROPERTIES (`, `  'write.merge.mode' = '${plan.mode}', 'write.update.mode' = '${plan.mode}', 'write.delete.mode' = '${plan.mode}');`];
  if (plan.compaction === 'today') lines.push('-- every hour', "CALL lake_cat.system.rewrite_data_files(table => 'lake.orders', where => 'order_time >= <today>');");
  if (plan.compaction === 'closed') lines.push('-- 03:00', "CALL lake_cat.system.rewrite_data_files(table => 'lake.orders', where => 'order_time >= <yesterday> AND order_time < <today>');");
  if (plan.compaction === 'all') lines.push('-- 03:00', "CALL lake_cat.system.rewrite_data_files(table => 'lake.orders', options => map('rewrite-all', 'true'), where => 'order_time < <today>');");
  if (plan.keepDays > 0) lines.push('-- 04:00', `CALL lake_cat.system.expire_snapshots(table => 'lake.orders', older_than => <now - ${plan.keepDays} days>);`);
  if (plan.orphanHours >= 24) lines.push('-- 05:00', `CALL lake_cat.system.remove_orphan_files(table => 'lake.orders', older_than => <now - ${plan.orphanHours / 24} days>);`);
  else if (plan.orphanHours > 0) lines.push('-- 05:00, Java: the SQL procedure refuses anything below 24 hours', `SparkActions.get().deleteOrphanFiles(orders).olderThan(now - ${plan.orphanHours} h).execute();`);
  if (plan.tag) lines.push('-- once, at the end of the month', 'ALTER TABLE lake.orders CREATE TAG `month-end-2026-03` RETAIN 400 DAYS;');
  return lines;
}

function run(plan: Plan): Trace {
  const month = simulateMonth(plan);
  const { table } = month;
  const t = traceBuilder({ id: 'iceberg-maintenance-lab', title: L('Four weeks of one table', 'Bốn tuần của một bảng'), nodes: ICEBERG_NODES, links: ICEBERG_LINKS, lanes: ICEBERG_LANES });
  t.phase(L('The plan', 'Kế hoạch'));
  t.local('keeper', { title: L('What will run', 'Những gì sẽ chạy'), detail: L('The nightly job, as configured.', 'Job hằng đêm, theo cấu hình.'), state: [{ id: 'sql', nodeId: 'keeper', title: same('SQL'), columns: ['maintenance.sql'], rows: planSql(plan).map((line) => [line]) }] });

  t.phase(L('Four weeks', 'Bốn tuần'));
  t.hop('writer', 'catalog', { title: L(`A commit every ${plan.commitMinutes} minutes`, `Mỗi ${plan.commitMinutes} phút một commit`), detail: L(`${count((60 / plan.commitMinutes) * 24)} files for each day of ${size(DAY_MIB)}. New orders are visible after at most ${plan.commitMinutes} minutes.`, `${count((60 / plan.commitMinutes) * 24)} file cho mỗi ngày ${size(DAY_MIB)}. Đơn mới nhìn thấy được sau tối đa ${plan.commitMinutes} phút.`) });
  t.hop('writer', 'bucket', {
    title: L('An hourly MERGE corrects today\'s orders', 'MERGE hằng giờ sửa các đơn hôm nay'),
    detail: plan.mode === 'copy-on-write' ? L('The changed orders are spread over the whole day, so every hour all files of the day so far are written again.', 'Các đơn thay đổi nằm rải khắp ngày, nên mỗi giờ toàn bộ file của ngày tính tới lúc đó lại được ghi lại.') : L('Each run adds one small delete file. No large file is touched.', 'Mỗi lần chạy thêm một delete file nhỏ. Không file lớn nào bị đụng tới.'),
  });
  t.hop('keeper', 'catalog', {
    status: month.conflicts > 0 ? 'error' : 'delivered',
    title: L(`Compaction: ${month.compactions} commits, ${month.conflicts} conflicts`, `Compaction: ${month.compactions} commit, ${month.conflicts} xung đột`),
    detail: month.conflicts > 0 ? L('The MERGE changed the partition while it was being rewritten, every single hour. Iceberg refuses a rewrite whose input is out of date.', 'MERGE đã đổi partition đúng lúc nó đang được viết lại, giờ nào cũng vậy. Iceberg từ chối một lần viết lại có đầu vào đã cũ.') : plan.compaction === 'never' ? L('No compaction runs.', 'Không có compaction nào chạy.') : L('Nobody else changes these partitions at night.', 'Ban đêm không ai khác thay đổi các partition này.'),
  });
  t.hop('keeper', 'bucket', { title: L(`Expiry deleted ${count(month.filesExpired)} files, orphan cleaning ${count(month.orphansRemoved)}`, `Hết hạn xoá ${count(month.filesExpired)} file, dọn mồ côi ${count(month.orphansRemoved)}`), detail: L('A nightly import is killed before it commits and leaves 8 files behind each time.', 'Một lượt import hằng đêm bị kill trước khi commit và mỗi lần để lại 8 file.') });
  t.local('bucket', {
    title: L('Week by week', 'Từng tuần'),
    detail: L('Sizes are data and delete files; metadata comes on top.', 'Kích thước gồm file dữ liệu và delete file; metadata tính thêm.'),
    state: [{ id: 'weeks', nodeId: 'bucket', title: L('Bucket', 'Bucket'), columns: [L('Day', 'Ngày'), L('current', 'hiện tại'), L('history', 'lịch sử'), L('orphans', 'mồ côi'), L('total', 'tổng'), L('snapshots', 'snapshot')], rows: month.samples.map((sample): Label[] => [String(sample.day), size(sample.usage.live), size(sample.usage.history), size(sample.usage.orphans), size(sample.usage.stored), count(sample.snapshots)]) }],
  });

  t.phase(L('Who uses it', 'Ai dùng nó'));
  const { files, missing } = resolve(table);
  const recent = files.filter((file) => file.partition === 'returns' || (file.partition.startsWith('day=') && file.partition >= partitionOf(NOW - 7 * 24)));
  const opened = totalFiles(recent);
  t.hop('reader', 'bucket', {
    status: missing.length > 0 || opened > MAX_FILES ? 'error' : 'success',
    title: missing.length > 0 ? L('The weekly report fails', 'Báo cáo tuần thất bại') : L(`The weekly report opens ${count(opened)} files`, `Báo cáo tuần mở ${count(opened)} file`),
    detail:
      missing.length > 0
        ? L(`The current snapshot names \`${missing[0]}\` and ${missing.length - 1} more files that no longer exist. The orphan cleaner deleted them while the backfill was still writing. No snapshot can bring them back.`, `Snapshot hiện tại nhắc tới \`${missing[0]}\` và ${missing.length - 1} file khác không còn tồn tại. Trình dọn file mồ côi đã xoá chúng khi lượt backfill còn đang ghi. Không snapshot nào khôi phục được chúng.`)
        : L(`${count(totalFiles(recent.filter((file) => file.content === 'deletes')))} of them are delete files. The agreed limit is ${MAX_FILES}.`, `Trong đó ${count(totalFiles(recent.filter((file) => file.content === 'deletes')))} là delete file. Giới hạn đã thống nhất là ${MAX_FILES}.`),
  });
  const stored = usage(table).stored / GIB;
  t.local('bucket', { status: stored > MAX_GIB ? 'error' : 'success', title: L(`${stored.toFixed(1)} GiB stored`, `Lưu trữ ${stored.toFixed(1)} GiB`), detail: L(`The budget is ${MAX_GIB} GiB.`, `Ngân sách là ${MAX_GIB} GiB.`), state: [usagePanel(table)] });
  const travel = asOf(table, NOW - TRAVEL_DAYS * 24) !== undefined && table.snapshots.some((snapshot) => snapshot.at <= NOW - TRAVEL_DAYS * 24 && snapshot.at > NOW - (TRAVEL_DAYS + 1) * 24);
  t.hop('reader', 'catalog', { status: travel ? 'success' : 'error', title: travel ? L('An analyst looks one week back', 'Một nhà phân tích nhìn lại một tuần') : L('One week back: no such snapshot', 'Một tuần trước: không có snapshot'), detail: L(`\`TIMESTAMP AS OF '${clock(NOW - TRAVEL_DAYS * 24)}'\``, `\`TIMESTAMP AS OF '${clock(NOW - TRAVEL_DAYS * 24)}'\``) });
  const closing = table.snapshots.find((snapshot) => snapshot.id === table.tags['month-end-2026-03']) ?? table.snapshots.find((snapshot) => snapshot.at === MONTH_END);
  const audit = closing !== undefined && resolve(table, closing).missing.length === 0;
  t.hop('reader', 'catalog', { status: audit ? 'success' : 'error', title: audit ? L('The auditor reads the end of March', 'Kiểm toán đọc số liệu cuối tháng 3') : L('The end of March cannot be read', 'Không đọc được số liệu cuối tháng 3'), detail: L(`The books were closed on the state of ${clock(MONTH_END)}, three weeks ago.`, `Sổ được chốt theo trạng thái lúc ${clock(MONTH_END)}, ba tuần trước.`) });
  t.phase(undefined);

  const ok = missing.length === 0 && opened <= MAX_FILES && stored <= MAX_GIB && travel && audit && plan.commitMinutes <= MAX_MINUTES;
  return t.build(
    {
      ok,
      code: missing.length > 0 ? 'files-missing' : ok ? 'well-kept' : 'neglected',
      summary: ok
        ? L('Fast queries, a bounded bucket, a week of history and a month-end that stays.', 'Query nhanh, bucket có giới hạn, một tuần lịch sử và một mốc cuối tháng được giữ lại.')
        : missing.length > 0
          ? L('Maintenance deleted files the table needs.', 'Việc bảo trì đã xoá những file mà bảng cần.')
          : L('Somebody who relies on this table is let down.', 'Có người dựa vào bảng này mà không được đáp ứng.'),
    },
    { minutes: plan.commitMinutes, opened, storedGib: Math.round(stored * 10) / 10, travel, audit, missing: missing.length, conflicts: month.conflicts },
  );
}

const pick = <T extends string>(value: unknown, options: readonly T[], fallback: T): T => options.find((option) => option === value) ?? fallback;

export const maintenanceLab: LabDefinition = {
  driver: 'frontend-simulation',
  goal: L('Write the maintenance plan of an Iceberg table that keeps queries fast, storage bounded and the promised history readable.', 'Viết kế hoạch bảo trì cho một bảng Iceberg sao cho query nhanh, dung lượng có giới hạn và phần lịch sử đã hứa vẫn đọc được.'),
  brief: L(
    `\`lake.orders\` is partitioned by day and grows by 1 GiB a day on top of ${BASE_DAYS} GiB. A stream appends orders, and a MERGE corrects orders of the current day every hour. Four people depend on it. The shop floor wants to see orders within ${MAX_MINUTES} minutes. The weekly report may open ${MAX_FILES} files at most. Analysts may look back one week. The auditor needs the table exactly as it was at the end of March. Finance has approved ${MAX_GIB} GiB. An import that is often killed and a six-hour backfill write to the same table. The plan runs for four weeks.`,
    `\`lake.orders\` được partition theo ngày và tăng 1 GiB mỗi ngày trên nền ${BASE_DAYS} GiB. Một luồng append đơn hàng, và mỗi giờ một MERGE sửa các đơn của ngày hiện tại. Bốn người phụ thuộc vào nó. Bộ phận bán hàng muốn thấy đơn trong vòng ${MAX_MINUTES} phút. Báo cáo tuần được mở tối đa ${MAX_FILES} file. Nhà phân tích được nhìn lại một tuần. Kiểm toán cần bảng đúng như lúc cuối tháng 3. Tài chính đã duyệt ${MAX_GIB} GiB. Một lượt import hay bị kill và một lượt backfill dài sáu giờ cũng ghi vào bảng này. Kế hoạch chạy trong bốn tuần.`,
  ),
  params: [
    { id: 'commitMinutes', kind: 'select', label: L('How often the stream commits', 'Luồng commit bao lâu một lần'), options: [1, 5, 15, 60].map((minutes) => ({ value: String(minutes), label: L(`every ${minutes} min`, `mỗi ${minutes} phút`) })), default: '15' },
    { id: 'mode', kind: 'select', label: L('How MERGE changes rows', 'MERGE thay đổi dòng theo cách nào'), options: [{ value: 'copy-on-write', label: same('copy-on-write') }, { value: 'merge-on-read', label: same('merge-on-read') }], default: 'copy-on-write' },
    { id: 'compaction', kind: 'select', label: L('Compaction', 'Compaction'), options: [{ value: 'never', label: L('never', 'không bao giờ') }, { value: 'today', label: L('every hour, today\'s partition', 'mỗi giờ, partition hôm nay') }, { value: 'closed', label: L('every night, yesterday\'s partition', 'mỗi đêm, partition hôm qua') }, { value: 'all', label: L('every night, all days before today, rewrite-all', 'mỗi đêm, mọi ngày trước hôm nay, rewrite-all') }], default: 'never' },
    { id: 'keepDays', kind: 'select', label: L('Expire snapshots older than', 'Cho hết hạn snapshot cũ hơn'), options: [{ value: '0', label: L('never', 'không bao giờ') }, { value: '1', label: L('1 day', '1 ngày') }, { value: '7', label: L('7 days', '7 ngày') }, { value: '30', label: L('30 days', '30 ngày') }], default: '0' },
    { id: 'orphanHours', kind: 'select', label: L('Remove orphan files older than', 'Xoá file mồ côi cũ hơn'), options: [{ value: '0', label: L('never', 'không bao giờ') }, { value: '1', label: L('1 hour', '1 giờ') }, { value: '72', label: L('3 days', '3 ngày') }], default: '0' },
    { id: 'tag', kind: 'toggle', label: L('Tag the snapshot at the end of the month', 'Gắn tag cho snapshot cuối tháng'), default: false },
  ],
  simulate(config: LabConfig) {
    return run({
      commitMinutes: Number(pick(config.commitMinutes, ['1', '5', '15', '60'], '15')),
      mode: pick<Mode>(config.mode, ['copy-on-write', 'merge-on-read'], 'copy-on-write'),
      compaction: pick<Compaction>(config.compaction, ['never', 'today', 'closed', 'all'], 'never'),
      keepDays: Number(pick(config.keepDays, ['0', '1', '7', '30'], '0')),
      orphanHours: Number(pick(config.orphanHours, ['0', '1', '72'], '0')),
      tag: config.tag === true,
    });
  },
  evaluate(trace): LabCheckResult[] {
    const facts = trace.facts ?? {};
    return [
      { id: 'intact', label: L('Every file of the current snapshot exists', 'Mọi file của snapshot hiện tại đều tồn tại'), passed: facts.missing === 0, ...(facts.missing ? { detail: L(`${String(facts.missing)} files missing`, `thiếu ${String(facts.missing)} file`) } : {}) },
      { id: 'fresh', label: L(`New orders are visible within ${MAX_MINUTES} minutes`, `Đơn mới nhìn thấy được trong ${MAX_MINUTES} phút`), passed: Number(facts.minutes) <= MAX_MINUTES },
      { id: 'files', label: L(`The weekly report opens at most ${MAX_FILES} files`, `Báo cáo tuần mở tối đa ${MAX_FILES} file`), passed: Number(facts.opened) <= MAX_FILES, detail: L(`${count(Number(facts.opened))} files`, `${count(Number(facts.opened))} file`) },
      { id: 'storage', label: L(`The bucket stays within ${MAX_GIB} GiB`, `Bucket không vượt ${MAX_GIB} GiB`), passed: Number(facts.storedGib) <= MAX_GIB, detail: same(`${Number(facts.storedGib).toFixed(1)} GiB`) },
      { id: 'travel', label: L('Analysts can look back one week', 'Nhà phân tích nhìn lại được một tuần'), passed: facts.travel === true },
      { id: 'audit', label: L('The auditor can read the end of March', 'Kiểm toán đọc được số liệu cuối tháng 3'), passed: facts.audit === true },
    ];
  },
};
