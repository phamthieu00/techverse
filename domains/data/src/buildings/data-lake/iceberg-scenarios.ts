import { L, same } from '@techverse/i18n';
import { traceBuilder, type Trace } from '@techverse/lab-engine';
import {
  asOf,
  bucketPanel,
  clockFrom,
  commit,
  current,
  emptyTable,
  expire,
  ICEBERG_LANES,
  ICEBERG_LINKS,
  ICEBERG_NODES,
  pickForRewrite,
  resolve,
  rewrite,
  snapshotsPanel,
  stage,
  totalFiles,
  totalMib,
  usage,
  usagePanel,
  type Commit,
  type DataFile,
  type Table,
} from './iceberg';
import { size } from './lake';

/** Hours count from midnight of 14 April 2026. */
const clock = clockFrom(2026, 4, 14);
const DAY = 'day=2026-04-14';

const file = (name: string, files: number, mib: number, created: number, more: Partial<DataFile> = {}): DataFile => ({ path: `${DAY}/${name}`, content: 'data', partition: DAY, files, mib, created, ...more });

/** For steps of the script that cannot conflict. */
function must(table: Table, change: Omit<Commit, 'base'>): Table {
  const result = commit(table, { ...change, base: current(table).id });
  if (!result.ok) throw new Error(`unexpected conflict on ${result.conflict}`);
  return result.table;
}

/** Three appends of 96 files: one file every five minutes, eight hours per commit group. */
function dayOfAppends(): Table[] {
  const states: Table[] = [];
  let table = emptyTable();
  for (const [index, at] of [8, 16, 24].entries()) {
    table = must(table, { at, operation: 'append', add: [file(`stream-${index + 1}`, 96, 340, at)] });
    states.push(table);
  }
  return states;
}

const builder = (id: string, title: ReturnType<typeof L>) => traceBuilder({ id, title, nodes: ICEBERG_NODES, links: ICEBERG_LINKS, lanes: ICEBERG_LANES });

/** Compaction makes the table bigger; only expiry makes it smaller, and it costs the past. */
export function snapshotLife(): Trace {
  const t = builder('iceberg-snapshot-life', L('From small files to a tidy table', 'Từ những file nhỏ tới một bảng gọn gàng'));
  const states = dayOfAppends();
  let table = states[2];

  t.phase(L('Writing', 'Ghi'));
  t.hop('writer', 'bucket', { title: L('Data files first', 'File dữ liệu trước'), detail: L('The job writes Parquet files. No reader can see them yet, because no metadata names them.', 'Job ghi các file Parquet. Chưa bên đọc nào thấy chúng, vì chưa có metadata nào nhắc tới.'), state: [bucketPanel(stage(emptyTable(), resolve(states[0]).files))] });
  t.hop('writer', 'catalog', { title: L('Then one atomic swap', 'Rồi một lần hoán đổi nguyên tử'), detail: L('A new metadata file lists the new snapshot, and the catalog moves its pointer from the old metadata file to the new one. That swap is the commit.', 'Một file metadata mới liệt kê snapshot mới, và catalog chuyển con trỏ từ file metadata cũ sang file mới. Lần hoán đổi đó chính là commit.'), state: [snapshotsPanel(states[0], clock)] });
  t.hop('writer', 'catalog', { title: L(`By midnight: ${totalFiles(resolve(table).files)} files`, `Tới nửa đêm: ${totalFiles(resolve(table).files)} file`), detail: L('Three snapshots stand for the whole day here. A real stream commits every few minutes and leaves hundreds.', 'Ở đây ba snapshot đại diện cho cả ngày. Một luồng thật commit mỗi vài phút và để lại hàng trăm snapshot.'), state: [snapshotsPanel(table, clock), usagePanel(table)] });
  t.hop('reader', 'bucket', { title: L('A query opens all of them', 'Một query mở tất cả'), detail: L(`${totalFiles(resolve(table).files)} requests for ${size(totalMib(resolve(table).files))}.`, `${totalFiles(resolve(table).files)} request cho ${size(totalMib(resolve(table).files))}.`) });

  t.phase(L('Compacting', 'Compaction'));
  const compacted = rewrite(table, pickForRewrite(resolve(table).files), 27);
  if (!compacted.ok) throw new Error('unexpected conflict');
  const before = usage(table).stored;
  table = compacted.table;
  t.hop('keeper', 'bucket', { title: L('rewrite_data_files writes new files', 'rewrite_data_files ghi file mới'), detail: L(`The same rows, now in ${totalFiles(resolve(table).files)} files. Nothing is overwritten: objects in a lake are immutable.`, `Vẫn các dòng đó, giờ nằm trong ${totalFiles(resolve(table).files)} file. Không gì bị ghi đè: object trong hồ là bất biến.`) });
  t.hop('keeper', 'catalog', { title: L('A replace snapshot', 'Một snapshot replace'), detail: L('Queries that begin now open the new files. Queries already running finish on the old ones.', 'Query bắt đầu từ lúc này mở các file mới. Query đang chạy vẫn đọc nốt các file cũ.'), state: [snapshotsPanel(table, clock)] });
  t.local('bucket', { status: 'info', title: L(`The bucket grew from ${size(before)} to ${size(usage(table).stored)}`, `Bucket tăng từ ${size(before)} lên ${size(usage(table).stored)}`), detail: L('The small files are still needed by three older snapshots. Compaction alone never frees a byte.', 'Ba snapshot cũ vẫn cần các file nhỏ. Chỉ compaction thôi thì không giải phóng byte nào.'), state: [bucketPanel(table), usagePanel(table)] });
  const past = asOf(table, 17);
  t.hop('reader', 'catalog', { title: L('Time travel works', 'Time travel hoạt động'), detail: L(`\`SELECT count(*) FROM lake.orders TIMESTAMP AS OF '${clock(17)}'\` reads snapshot ${past?.id ?? '?'}, committed at ${clock(past?.at ?? 0)}.`, `\`SELECT count(*) FROM lake.orders TIMESTAMP AS OF '${clock(17)}'\` đọc snapshot ${past?.id ?? '?'}, commit lúc ${clock(past?.at ?? 0)}.`) });

  t.phase(L('Expiring', 'Cho hết hạn'));
  const cleaned = expire(table, 26);
  table = cleaned.table;
  t.hop('keeper', 'catalog', { title: L(`expire_snapshots forgets ${cleaned.expired.length} snapshots`, `expire_snapshots quên ${cleaned.expired.length} snapshot`), detail: L(`\`CALL lake_cat.system.expire_snapshots(table => 'lake.orders', older_than => TIMESTAMP '${clock(26)}')\``, `\`CALL lake_cat.system.expire_snapshots(table => 'lake.orders', older_than => TIMESTAMP '${clock(26)}')\``), state: [snapshotsPanel(table, clock)] });
  t.hop('keeper', 'bucket', { status: 'success', title: L(`${totalFiles(cleaned.deleted)} files deleted`, `Xoá ${totalFiles(cleaned.deleted)} file`), detail: L('Only files that no remaining snapshot names are removed.', 'Chỉ những file không còn snapshot nào nhắc tới mới bị xoá.'), state: [bucketPanel(table), usagePanel(table)] });
  t.hop('reader', 'catalog', { status: 'error', title: L('The past is gone', 'Quá khứ đã biến mất'), detail: L(`The same time travel query now ends with \`Cannot find a snapshot older than …\`. How long to keep snapshots is a decision about storage and about history at once.`, `Cũng câu query time travel đó giờ kết thúc bằng \`Cannot find a snapshot older than …\`. Giữ snapshot bao lâu là một quyết định vừa về dung lượng vừa về lịch sử.`) });
  t.phase(undefined);
  return t.build(
    { ok: true, code: 'maintained', summary: L(`${totalFiles(resolve(table).files)} files, ${size(usage(table).stored)}, and no way back to yesterday afternoon.`, `${totalFiles(resolve(table).files)} file, ${size(usage(table).stored)}, và không còn đường quay lại chiều hôm qua.`) },
    { files: totalFiles(resolve(table).files), grewTo: usage(compacted.table).stored, stored: usage(table).stored, expired: cleaned.expired.length },
  );
}

/** An append and a compaction get along. A MERGE on the same files does not. */
export function commitConflict(): Trace {
  const t = builder('iceberg-commit-conflict', L('Two writers, one table', 'Hai bên ghi, một bảng'));
  let table = dayOfAppends()[2];

  t.phase(L('An append meanwhile', 'Trong lúc đó có một append'));
  const firstBase = current(table).id;
  const firstPick = pickForRewrite(resolve(table).files).slice(0, 1);
  t.hop('keeper', 'catalog', { title: L(`Compaction reads snapshot ${firstBase}`, `Compaction đọc snapshot ${firstBase}`), detail: L(`It will replace the ${totalFiles(firstPick)} files of \`${firstPick[0].path}\`. Nobody else is told; there is no lock.`, `Nó sẽ thay ${totalFiles(firstPick)} file của \`${firstPick[0].path}\`. Không ai khác được báo; không có lock nào.`), state: [snapshotsPanel(table, clock)] });
  table = must(table, { at: 25, operation: 'append', add: [file('late-events', 4, 12, 25)] });
  t.hop('writer', 'catalog', { title: L(`The ingest job commits snapshot ${current(table).id}`, `Job nạp commit snapshot ${current(table).id}`), detail: L('It only adds files.', 'Nó chỉ thêm file.') });
  const first = rewrite(table, firstPick, 26, firstBase);
  if (!first.ok) throw new Error('an append must not conflict');
  table = first.table;
  t.hop('keeper', 'catalog', { status: 'success', title: L('First try refused, second try accepted', 'Lần đầu bị từ chối, lần hai được nhận'), detail: L('The pointer has moved, so the swap fails. The writer reads the new state and checks its assumption: are the files I replace still there? They are. It writes new metadata on top of the append and commits. The Parquet files are not written again.', 'Con trỏ đã dịch, nên lần hoán đổi thất bại. Bên ghi đọc trạng thái mới và kiểm tra giả định của mình: các file tôi thay còn đó không? Còn. Nó ghi metadata mới chồng lên lần append rồi commit. Các file Parquet không phải ghi lại.'), state: [snapshotsPanel(table, clock)] });

  t.phase(L('A MERGE meanwhile', 'Trong lúc đó có một MERGE'));
  const base = current(table).id;
  const picked = pickForRewrite(resolve(table).files).filter((entry) => entry.path.includes('stream-'));
  t.hop('keeper', 'bucket', { title: L('A second compaction starts', 'Một lần compaction thứ hai bắt đầu'), detail: L(`It reads snapshot ${base} and needs twenty minutes for ${totalFiles(picked)} files.`, `Nó đọc snapshot ${base} và cần hai mươi phút cho ${totalFiles(picked)} file.`), state: [bucketPanel(table)] });
  const target = picked[0];
  table = must(table, { at: 28, operation: 'overwrite', add: [file('merged', target.files, target.mib, 28)], remove: [target.path] });
  t.hop('writer', 'catalog', { title: L('A MERGE changes order statuses', 'Một MERGE đổi trạng thái đơn hàng'), detail: L(`With copy-on-write it rewrites every file that holds a changed order. \`${target.path}\` is replaced.`, `Với copy-on-write, nó viết lại mọi file có đơn hàng thay đổi. \`${target.path}\` bị thay thế.`), state: [snapshotsPanel(table, clock)] });
  const second = rewrite(table, picked, 29, base);
  if (second.ok) throw new Error('the merge must conflict');
  t.hop('keeper', 'catalog', { status: 'error', title: L('The compaction cannot commit', 'Compaction không commit được'), detail: L(`\`Missing required files to delete: …/${second.conflict}\`. Its input no longer exists in the table. Committing anyway would bring the old statuses back, so Iceberg refuses, and more retries cannot help.`, `\`Missing required files to delete: …/${second.conflict}\`. Đầu vào của nó không còn trong bảng. Cứ commit thì các trạng thái cũ sẽ quay lại, nên Iceberg từ chối, và retry thêm cũng vô ích.`) });
  t.local('keeper', { status: 'info', title: L('Twenty minutes of work thrown away', 'Hai mươi phút công sức bỏ đi'), detail: L('The job deletes the files it wrote. If it is killed before that, they stay behind as orphans.', 'Job xoá những file nó đã ghi. Nếu nó bị kill trước lúc đó, chúng nằm lại thành file mồ côi.') });
  t.hop('reader', 'bucket', { title: L('Readers noticed nothing', 'Bên đọc không nhận ra gì'), detail: L(`They still open ${totalFiles(resolve(table).files)} files. If this happens every night, the table is never compacted.`, `Họ vẫn mở ${totalFiles(resolve(table).files)} file. Nếu đêm nào cũng vậy, bảng không bao giờ được compact.`) });
  t.phase(undefined);
  return t.build(
    { ok: false, code: 'commit-conflict', summary: L('Compact partitions that nobody updates any more, or commit in smaller groups.', 'Hãy compact những partition không còn ai cập nhật, hoặc commit theo từng nhóm nhỏ hơn.') },
    { appendRetried: first.retried, conflict: second.conflict, files: totalFiles(resolve(table).files) },
  );
}

/** One changed row, written both ways. */
export function oneRowChanged(): Trace {
  const t = builder('iceberg-one-row', L('Changing one row of a large file', 'Đổi một dòng trong một file lớn'));
  const start = must(emptyTable(), { at: 1, operation: 'append', add: [file('part-0', 1, 512, 1)] });
  const big = resolve(start).files[0];
  const ROW_MIB = 0.004;

  t.phase(L('Copy-on-write', 'Copy-on-write'));
  t.hop('writer', 'bucket', { title: L('Read the file, write it again', 'Đọc file, ghi lại nó'), detail: L(`One order changes from pending to paid. The row sits in a file of ${size(big.mib)}, so ${size(big.mib)} are read and ${size(big.mib)} are written.`, `Một đơn đổi từ pending sang paid. Dòng đó nằm trong một file ${size(big.mib)}, nên phải đọc ${size(big.mib)} và ghi ${size(big.mib)}.`) });
  const cow = must(start, { at: 2, operation: 'overwrite', add: [file('part-0-rewritten', 1, 512, 2)], remove: [big.path] });
  t.hop('writer', 'catalog', { title: same('overwrite'), detail: L('The old file stays until its snapshot expires.', 'File cũ ở lại tới khi snapshot của nó hết hạn.'), state: [bucketPanel(cow), usagePanel(cow)] });
  t.hop('reader', 'bucket', { status: 'success', title: L('Reading costs nothing extra', 'Đọc không tốn thêm gì'), detail: L('One file, no merging.', 'Một file, không phải gộp.') });

  t.phase(L('Merge-on-read', 'Merge-on-read'));
  let mor = start;
  const UPDATES = 24;
  mor = must(mor, { at: 2, operation: 'overwrite', add: [file('delete-1', 1, ROW_MIB, 2, { content: 'deletes', hides: big.path }), file('update-1', 1, ROW_MIB, 2)] });
  t.hop('writer', 'bucket', { title: L('A delete file and the new row', 'Một delete file và dòng mới'), detail: L(`A small file says "ignore this position in part-0", another holds the new version of the row. ${size(ROW_MIB * 2)} are written.`, `Một file nhỏ ghi "bỏ qua vị trí này trong part-0", một file khác chứa phiên bản mới của dòng. Chỉ ghi ${size(ROW_MIB * 2)}.`), state: [bucketPanel(mor)] });
  t.hop('reader', 'bucket', { title: L('The reader does the merging', 'Bên đọc làm việc gộp'), detail: L('It opens the data file and its delete file, and skips the hidden position.', 'Nó mở file dữ liệu và delete file của file đó, rồi bỏ qua vị trí đã bị ẩn.') });
  for (let update = 2; update <= UPDATES; update += 1) {
    mor = must(mor, { at: 1 + update, operation: 'overwrite', add: [file(`delete-${update}`, 1, ROW_MIB, 1 + update, { content: 'deletes', hides: big.path }), file(`update-${update}`, 1, ROW_MIB, 1 + update)] });
  }
  const opened = totalFiles(resolve(mor).files);
  t.hop('reader', 'bucket', { status: 'error', title: L(`After ${UPDATES} updates: ${opened} files for the same rows`, `Sau ${UPDATES} lần cập nhật: ${opened} file cho cùng số dòng`), detail: L('Writes stayed cheap and the bill moved to every reader.', 'Việc ghi vẫn rẻ, còn hoá đơn chuyển sang mọi bên đọc.'), state: [usagePanel(mor)] });
  const tidy = rewrite(mor, pickForRewrite(resolve(mor).files, { deleteFileThreshold: 1 }), 30);
  if (!tidy.ok) throw new Error('unexpected conflict');
  t.hop('keeper', 'catalog', { status: 'success', title: L(`Compaction merges once for everybody: ${totalFiles(resolve(tidy.table).files)} files`, `Compaction gộp một lần cho tất cả: ${totalFiles(resolve(tidy.table).files)} file`), detail: L(`Merge-on-read is a promise to compact later. In the same day copy-on-write would have written ${size(big.mib * UPDATES)}.`, `Merge-on-read là lời hứa sẽ compact sau. Cũng trong ngày đó, copy-on-write đã phải ghi ${size(big.mib * UPDATES)}.`), state: [bucketPanel(tidy.table)] });
  t.phase(undefined);
  return t.build(
    { ok: true, code: 'merged', summary: L('Copy-on-write makes the writer pay, merge-on-read the readers, until compaction settles the bill.', 'Copy-on-write bắt bên ghi trả giá, merge-on-read bắt bên đọc trả, cho tới khi compaction thanh toán.') },
    { opened, after: totalFiles(resolve(tidy.table).files), copyOnWriteMib: big.mib * UPDATES },
  );
}
