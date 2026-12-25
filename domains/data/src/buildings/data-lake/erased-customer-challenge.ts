import { L, same, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type ChallengeDefinition, type Trace } from '@techverse/lab-engine';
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
  removeOrphans,
  resolve,
  rewrite,
  totalFiles,
  type DataFile,
  type RewriteOptions,
  type Table,
} from './iceberg';

/**
 * A customer asked to be erased. The DELETE ran merge-on-read: small delete
 * files hide the rows, and the Parquet files that hold them are untouched.
 * Nightly compaction would leave the rows out, but its bin-pack strategy only
 * picks small files. The fresh partition was compacted, so one of the three
 * orders is really gone; the other two sit in files of a good size, which the
 * default thresholds never select. Hours count from 1 April 2026.
 */
type FixId = 'expire-now' | 'copy-on-write' | 'rewrite-deletes' | 'delete-objects' | 'rewrite-data';

const clock = clockFrom(2026, 4, 1);
const REQUESTED = 10;
const NOW = 10 * 24 + 10;
const DEADLINE = 30 * 24 + 10;
const KEEP_DAYS = 7;
const ORPHAN_DAYS = 3;
const CUSTOMER = 48213;
const ROWS_PER_FILE = 4_194_304;
const OLD_DAYS = ['2026-01-14', '2026-02-20'];
const FRESH_DAY = '2026-04-01';

const data = (day: string, name: string, files: number, mib: number, created: number, holds?: number): DataFile => ({ path: `order_day=${day}/${name}.parquet`, content: 'data', partition: `order_day=${day}`, files, mib, created, ...(holds ? { holds } : {}) });
const deleteFile = (target: DataFile, at: number): DataFile => ({ path: target.path.replace('.parquet', '-deletes.parquet'), content: 'deletes', partition: target.partition, files: 1, mib: 0.002, created: at, hides: target.path });

interface Night {
  at: number;
  rewritten: number;
  added: number;
  expired: number;
}

interface State {
  table: Table;
  nights: Night[];
}

const partitions = (table: Table) => [...new Set(resolve(table).files.map((file) => file.partition))];

/** `rewrite_data_files` over the whole table, partition by partition. */
function compactAll(table: Table, at: number, options: RewriteOptions = {}): { table: Table; rewritten: number; added: number } {
  const files = resolve(table).files;
  const picked = partitions(table).flatMap((partition) => pickForRewrite(files.filter((file) => file.partition === partition), options));
  if (picked.length === 0) return { table, rewritten: 0, added: 0 };
  const next = rewrite(table, picked, at).table;
  return { table: next, rewritten: totalFiles(picked), added: totalFiles(resolve(next).files.filter((file) => file.created === at)) };
}

/** One day of the table's life: maintenance at night, then new orders. */
function live(state: State, from: number, to: number): State {
  let { table } = state;
  const nights = [...state.nights];
  for (let hour = from + 1; hour <= to; hour += 1) {
    if (hour % 24 === 3) {
      const compacted = compactAll(table, hour);
      const expiry = expire(compacted.table, hour - KEEP_DAYS * 24);
      table = removeOrphans(expiry.table, hour - ORPHAN_DAYS * 24).table;
      nights.push({ at: hour, rewritten: compacted.rewritten, added: compacted.added, expired: totalFiles(expiry.deleted.filter((file) => file.content === 'data')) });
    }
    if (hour % 24 === 8) table = commit(table, { at: hour, operation: 'append', base: current(table).id, add: [data(clock(hour).slice(0, 10), 'stream', 288, 900, hour, hour < REQUESTED ? 1 : undefined)] }).table;
    if (hour === REQUESTED) {
      const hit = resolve(table).files.filter((file) => file.holds);
      table = commit(table, { at: hour, operation: 'delete', base: current(table).id, add: hit.map((file) => deleteFile(file, hour)) }).table;
    }
  }
  return { table, nights };
}

function beforeTheRequest(): Table {
  const add = [...OLD_DAYS.flatMap((day) => [data(day, 'part-0', 1, 450, -500, 1), data(day, 'part-1', 1, 450, -500)]), data('2026-03-31', 'part-0', 2, 900, -20)];
  return commit(emptyTable(), { at: -20, operation: 'append', base: 0, add }).table;
}

const tenDaysLater = (): State => live({ table: beforeTheRequest(), nights: [] }, 0, NOW);

const holding = (table: Table) => table.bucket.filter((file) => file.holds);
/** Rows a query still returns: held by a live data file that no live delete file hides. */
const visibleRows = (table: Table) => {
  const files = resolve(table).files;
  return files.filter((file) => file.holds && !files.some((entry) => entry.hides === file.path)).length;
};

function applyFix(table: Table, fix: FixId): Table {
  if (fix === 'expire-now') return expire(table, NOW).table;
  if (fix === 'delete-objects') return { ...table, bucket: table.bucket.filter((file) => !file.holds) };
  if (fix === 'rewrite-data') return compactAll(table, NOW, { deleteFileThreshold: 1 }).table;
  if (fix === 'rewrite-deletes') {
    const old = resolve(table).files.filter((file) => file.content === 'deletes');
    const add = old.map((file) => ({ ...file, path: file.path.replace('-deletes', '-deletes-compacted'), created: NOW }));
    return commit(table, { at: NOW, operation: 'replace', base: current(table).id, add, remove: old.map((file) => file.path) }).table;
  }
  // The write mode is a table property. It changes how later statements write, and no file.
  return table;
}

const FIX_SQL: Record<FixId, string> = {
  'expire-now': "CALL lake_cat.system.expire_snapshots(table => 'lake.orders', older_than => current_timestamp(), retain_last => 1)",
  'copy-on-write': "ALTER TABLE lake.orders SET TBLPROPERTIES ('write.delete.mode' = 'copy-on-write')",
  'rewrite-deletes': "CALL lake_cat.system.rewrite_position_delete_files(table => 'lake.orders', options => map('rewrite-all', 'true'))",
  'delete-objects': `aws s3 rm s3://shop-lake/orders/data/order_day=${OLD_DAYS[0]}/part-0.parquet`,
  'rewrite-data': "CALL lake_cat.system.rewrite_data_files(table => 'lake.orders', options => map('delete-file-threshold', '1'))",
};

function run(fix?: FixId): Trace {
  const t = traceBuilder({ id: fix ? `iceberg-erasure-${fix}` : 'iceberg-erasure', title: L('Thirty days to forget a customer', 'Ba mươi ngày để quên một khách hàng'), nodes: ICEBERG_NODES, links: ICEBERG_LINKS, lanes: ICEBERG_LANES });
  const now = tenDaysLater();
  t.phase(L('Until today', 'Cho tới hôm nay'));
  t.hop('writer', 'catalog', { title: L('1 April: DELETE', '1 tháng 4: DELETE'), detail: L(`\`DELETE FROM lake.orders WHERE customer_id = ${CUSTOMER}\` commits. Three orders match.`, `\`DELETE FROM lake.orders WHERE customer_id = ${CUSTOMER}\` commit xong. Ba đơn hàng khớp.`) });
  t.hop('keeper', 'catalog', { title: L(`${now.nights.length} nights of maintenance`, `${now.nights.length} đêm bảo trì`), detail: L('Compaction, expiry and orphan cleaning succeed every night.', 'Đêm nào compaction, expiry và dọn file mồ côi cũng thành công.') });
  t.local('bucket', { status: 'error', title: L(`11 April: ${holding(now.table).length} objects still hold the customer`, `11 tháng 4: ${holding(now.table).length} object vẫn chứa khách hàng này`), detail: L('A scan of the raw Parquet files finds the ID.', 'Một lượt quét các file Parquet thô tìm thấy ID.') });

  let { table } = now;
  let travel = true;
  if (fix) {
    table = applyFix(table, fix);
    travel = asOf(table, NOW - (KEEP_DAYS - 1) * 24) !== undefined;
    const objects = fix === 'delete-objects';
    t.phase(L('Your change', 'Thay đổi của bạn'));
    t.hop('keeper', objects ? 'bucket' : 'catalog', { title: L('Run the statement', 'Chạy câu lệnh'), detail: same(`\`${FIX_SQL[fix]}\``), state: [bucketPanel({ ...table, bucket: table.bucket.filter((file) => OLD_DAYS.some((day) => file.partition.endsWith(day))) })] });
  }
  t.phase(L('The deadline', 'Hạn chót'));
  const end = live({ table, nights: [] }, NOW, DEADLINE).table;
  const left = holding(end);
  const { missing } = resolve(end);
  t.hop('keeper', 'bucket', { title: L('Nightly maintenance goes on', 'Việc bảo trì hằng đêm tiếp tục'), detail: L(`Snapshots older than ${KEEP_DAYS} days expire, and files only they needed are deleted.`, `Snapshot cũ hơn ${KEEP_DAYS} ngày hết hạn, và những file chỉ chúng cần bị xoá.`) });
  t.hop('reader', 'bucket', missing.length > 0
    ? { status: 'error', title: L('Queries on the table fail', 'Query trên bảng thất bại'), detail: L(`The current snapshot still names \`${missing[0]}\`, which does not exist any more.`, `Snapshot hiện tại vẫn nhắc tới \`${missing[0]}\`, vốn không còn tồn tại.`) }
    : { title: L('Queries on the table work', 'Query trên bảng hoạt động'), detail: L(`They return ${visibleRows(end)} rows for the customer.`, `Chúng trả về ${visibleRows(end)} dòng cho khách hàng này.`) });
  t.local('bucket', {
    status: left.length > 0 ? 'error' : 'success',
    title: left.length > 0 ? L(`1 May: ${left.length} objects still hold the customer`, `1 tháng 5: ${left.length} object vẫn chứa khách hàng`) : L('1 May: no object holds the customer', '1 tháng 5: không object nào chứa khách hàng'),
    detail: L('The auditor repeats the scan of the raw files.', 'Kiểm toán lặp lại lượt quét các file thô.'),
    state: [{ id: 'scan', nodeId: 'bucket', title: L('Objects that contain the ID', 'Các object chứa ID'), columns: ['filename', 'rows'], rows: left.length ? left.map((file) => [file.path, String(file.holds)]) : [[L('none', 'không có'), '0']] }],
  });
  t.phase(undefined);
  const ok = left.length === 0 && missing.length === 0 && travel;
  return t.build(
    {
      ok,
      code: missing.length > 0 ? 'table-broken' : left.length > 0 ? 'still-there' : ok ? 'erased' : 'history-lost',
      summary: missing.length > 0 ? L('The customer is gone, and so are millions of other orders.', 'Khách hàng đã biến mất, cùng với hàng triệu đơn hàng khác.') : ok ? L('The rows are physically gone before the deadline and the table is intact.', 'Các dòng đã biến mất về mặt vật lý trước hạn và bảng còn nguyên vẹn.') : L('The rows are hidden, not erased.', 'Các dòng chỉ bị ẩn đi, chưa bị xoá.'),
    },
    { objects: left.length, missing: missing.length, visible: visibleRows(end), travel },
  );
}

// --- Diagnostics ----------------------------------------------------------------------------------

/** A result as `df.show()` and spark-shell print it. */
function grid(columns: string[], rows: (string | number)[][]): string {
  const widths = columns.map((column, index) => Math.max(column.length, ...rows.map((row) => String(row[index]).length)));
  const line = `+${widths.map((width) => '-'.repeat(width)).join('+')}+`;
  const print = (cells: (string | number)[]) => `|${cells.map((cell, index) => String(cell).padStart(widths[index])).join('|')}|`;
  return [line, print(columns), line, ...rows.map(print), line].join('\n');
}

const FEEDBACK: Record<FixId, LocalizedText> = {
  'expire-now': L(
    'The history is gone, the rows are not. Expiry deletes a file only when no remaining snapshot names it, and the current snapshot itself names these two files, together with the delete files that hide the rows. You have also taken a week of time travel away from the analysts.',
    'Lịch sử thì mất, các dòng thì không. Expiry chỉ xoá một file khi không còn snapshot nào nhắc tới nó, mà chính snapshot hiện tại nhắc tới hai file này, cùng với các delete file đang ẩn các dòng. Bạn còn lấy mất một tuần time travel của các nhà phân tích.',
  ),
  'copy-on-write': L(
    'A good setting for the next request: a copy-on-write DELETE rewrites the files at once. But a table property changes no existing file, and running the DELETE again finds no row to delete, because the rows are already hidden.',
    'Một thiết lập tốt cho yêu cầu lần sau: DELETE kiểu copy-on-write viết lại file ngay lập tức. Nhưng một table property không thay đổi file nào đang có, và chạy lại DELETE cũng không tìm thấy dòng nào để xoá, vì các dòng đã bị ẩn.',
  ),
  'rewrite-deletes': L(
    'This compacts the small files that say which rows to skip. The rows themselves are in the data files, and those are not touched.',
    'Lệnh này compact những file nhỏ ghi rằng phải bỏ qua dòng nào. Bản thân các dòng nằm trong file dữ liệu, và những file đó không hề bị đụng tới.',
  ),
  'delete-objects': L(
    'The ID is gone from the bucket, together with the millions of other orders in those two files. The metadata still names them, so every query that needs those days fails with a missing file. Never delete objects behind the back of a table format.',
    'ID đã biến khỏi bucket, cùng với hàng triệu đơn hàng khác trong hai file đó. Metadata vẫn nhắc tới chúng, nên mọi query cần những ngày đó đều lỗi vì thiếu file. Đừng bao giờ xoá object sau lưng một table format.',
  ),
  'rewrite-data': L(
    `Every data file with at least one delete file is written again without the hidden rows. The old files are then needed by older snapshots only, and the nightly expiry removes them ${KEEP_DAYS} days later, well before the deadline. Time travel stayed available all along.`,
    `Mọi file dữ liệu có ít nhất một delete file được viết lại mà không có các dòng bị ẩn. Sau đó các file cũ chỉ còn snapshot cũ cần tới, và lượt expiry hằng đêm xoá chúng sau ${KEEP_DAYS} ngày, trước hạn khá xa. Time travel vẫn dùng được suốt thời gian đó.`,
  ),
};

export const erasedCustomerChallenge: ChallengeDefinition = {
  brief: L(
    `On 1 April customer ${CUSTOMER} asked the shop to erase their data, and the shop promised to do so within 30 days. The same morning a DELETE ran on \`lake.orders\`, an Iceberg table. Every query since then returns no row for the customer. Ten days later an auditor scanned the Parquet files in the bucket directly, and found the ID. The nightly job compacts the table, expires snapshots older than ${KEEP_DAYS} days and removes orphan files; it has succeeded every night.`,
    `Ngày 1 tháng 4, khách hàng ${CUSTOMER} yêu cầu cửa hàng xoá dữ liệu của mình, và cửa hàng hứa làm xong trong 30 ngày. Ngay sáng đó một lệnh DELETE chạy trên \`lake.orders\`, một bảng Iceberg. Từ đó mọi query đều không trả về dòng nào của khách hàng này. Mười ngày sau, kiểm toán quét thẳng các file Parquet trong bucket và tìm thấy ID. Job hằng đêm compact bảng, cho snapshot cũ hơn ${KEEP_DAYS} ngày hết hạn và xoá file mồ côi; đêm nào nó cũng thành công.`,
  ),
  objective: L('By 1 May no object in the bucket contains the customer, all other orders are intact, and analysts keep their week of time travel.', 'Tới 1 tháng 5, không object nào trong bucket còn chứa khách hàng này, mọi đơn khác còn nguyên, và các nhà phân tích vẫn có một tuần time travel.'),
  symptom: () => run(),
  diagnostics: [
    { id: 'query', label: L('Ask the table', 'Hỏi bảng'), command: `spark.sql("SELECT count(*) AS orders FROM lake.orders WHERE customer_id = ${CUSTOMER}").show()`, run: () => grid(['orders'], [[visibleRows(tenDaysLater().table)]]) },
    {
      id: 'scan',
      label: L('Scan the raw files with DuckDB, without the table metadata', 'Quét file thô bằng DuckDB, không qua metadata của bảng'),
      command: `duckdb -csv -c "SELECT filename, count(*) AS rows FROM read_parquet('s3://shop-lake/orders/data/*/*.parquet', filename = true, union_by_name = true) WHERE customer_id = ${CUSTOMER} GROUP BY filename ORDER BY filename"`,
      run: () => ['filename,rows', ...holding(tenDaysLater().table).map((file) => `s3://shop-lake/orders/data/${file.path},${file.holds}`)].join('\n'),
    },
    {
      id: 'files',
      label: L('Which files does the current snapshot use for the customer\'s three days?', 'Snapshot hiện tại dùng file nào cho ba ngày của khách hàng này?'),
      command: `spark.sql("SELECT content, file_path, record_count, file_size_in_bytes div 1048576 AS mib FROM lake.orders.files WHERE file_path RLIKE '${[...OLD_DAYS, FRESH_DAY].join('|')}'").show(false)`,
      run: () =>
        grid(
          ['content', 'file_path', 'record_count', 'mib'],
          resolve(tenDaysLater().table)
            .files.filter((file) => [...OLD_DAYS, FRESH_DAY].some((day) => file.partition.endsWith(day)))
            .flatMap((file) => Array.from({ length: file.files }, (_, index) => [file.content === 'data' ? 0 : 1, `…/data/${file.files > 1 ? file.path.replace('.parquet', `-${index}.parquet`) : file.path}`, file.content === 'data' ? ROWS_PER_FILE : 1, Math.floor(file.mib / file.files)])),
        ),
    },
    {
      id: 'nights',
      label: L('Read the log of the nightly job', 'Đọc log của job hằng đêm'),
      command: 'grep -E "rewrite_data_files|expire_snapshots" /var/log/lake-maintenance.log',
      run: () => tenDaysLater().nights.map((night) => `${clock(night.at)} rewrite_data_files rewritten_data_files_count=${night.rewritten} added_data_files_count=${night.added}\n${clock(night.at)} expire_snapshots deleted_data_files_count=${night.expired}`).join('\n'),
    },
    {
      id: 'snapshots',
      label: L('How far back do the snapshots reach?', 'Các snapshot lùi về tới đâu?'),
      command: 'spark.sql("SELECT count(*) AS snapshots, min(committed_at) AS oldest, max(committed_at) AS newest FROM lake.orders.snapshots").show(false)',
      run: () => {
        const { snapshots } = tenDaysLater().table;
        return grid(['snapshots', 'oldest', 'newest'], [[snapshots.length, clock(snapshots[0].at), clock(snapshots[snapshots.length - 1].at)]]);
      },
    },
    {
      id: 'properties',
      label: L('Read the table properties', 'Đọc các table property'),
      command: 'spark.sql("SHOW TBLPROPERTIES lake.orders").filter("key LIKE \'write.%\' OR key = \'format-version\'").show(false)',
      run: () => grid(['key', 'value'], [['format-version', '2'], ['write.delete.mode', 'merge-on-read'], ['write.target-file-size-bytes', '536870912']]),
    },
  ],
  fixes: [
    { id: 'expire-now', label: L('Expire every snapshot except the current one', 'Cho hết hạn mọi snapshot trừ snapshot hiện tại') },
    { id: 'rewrite-data', label: L('Run `rewrite_data_files` with `delete-file-threshold` = 1, and let the nightly expiry do the rest', 'Chạy `rewrite_data_files` với `delete-file-threshold` = 1, rồi để lượt expiry hằng đêm lo phần còn lại') },
    { id: 'copy-on-write', label: L('Set `write.delete.mode` to `copy-on-write` and run the DELETE again', 'Đặt `write.delete.mode` thành `copy-on-write` rồi chạy lại DELETE') },
    { id: 'rewrite-deletes', label: L('Run `rewrite_position_delete_files`', 'Chạy `rewrite_position_delete_files`') },
    { id: 'delete-objects', label: L('Remove the objects from the scan with `aws s3 rm`', 'Xoá các object mà lượt quét tìm ra bằng `aws s3 rm`') },
  ],
  attempt(fixId) {
    const known = (Object.keys(FEEDBACK) as FixId[]).find((id) => id === fixId);
    const trace = run(known);
    return { solved: trace.outcome.ok, trace, feedback: known ? FEEDBACK[known] : L('Nothing changed.', 'Không có gì thay đổi.') };
  },
  hints: [
    L('The table and the bucket disagree. Look at which kinds of files the current snapshot has for the customer\'s days (`content` 0 is data, 1 is position deletes).', 'Bảng và bucket nói khác nhau. Hãy xem snapshot hiện tại có những loại file nào cho các ngày của khách hàng (`content` 0 là dữ liệu, 1 là position delete).'),
    L('The customer had three orders, and the order in the newest partition is really gone. What did the nightly compaction do with that partition that it did not do with the other two?', 'Khách hàng có ba đơn, và đơn trong partition mới nhất đã thật sự biến mất. Compaction hằng đêm đã làm gì với partition đó mà không làm với hai partition kia?'),
    L('Bin-packing picks files that are too small or too large. A 450 MiB file with one deleted row in four million is neither. Which option makes a delete file reason enough?', 'Bin-pack chọn những file quá nhỏ hoặc quá lớn. Một file 450 MiB có một dòng bị xoá trên bốn triệu dòng thì không thuộc loại nào. Option nào khiến một delete file là đủ lý do?'),
  ],
  solution: L(
    `In merge-on-read mode a DELETE writes a delete file that hides the rows and leaves the data file alone. Three things must happen before the rows are physically gone: a rewrite must leave them out, the snapshots that still name the old data file must expire, and the expiry must delete the object. The nightly job did all three for the newest partition, because its small files were due for compaction anyway. The two older files have a good size and a deleted share far below \`delete-ratio-threshold\` (0.3), and \`delete-file-threshold\` is practically infinite by default, so bin-packing skipped them every night. With the threshold at 1 they are rewritten, and ${KEEP_DAYS} days later they are gone. For erasure requests make this a procedure: DELETE, rewrite with the threshold, wait for the expiry, then verify with a scan of the raw files. Check tags and branches too, because they keep their snapshot, and with it the old files, beyond any expiry. And remember bucket versioning: an object that was "deleted" in a versioned bucket is still there as an older version until a lifecycle rule removes it.`,
    `Ở chế độ merge-on-read, một lệnh DELETE ghi một delete file để ẩn các dòng và để yên file dữ liệu. Phải có ba việc xảy ra thì các dòng mới biến mất về mặt vật lý: một lần viết lại phải bỏ chúng ra, các snapshot còn nhắc tới file dữ liệu cũ phải hết hạn, và lượt expiry phải xoá object. Job hằng đêm đã làm đủ ba việc với partition mới nhất, vì các file nhỏ ở đó đằng nào cũng tới lượt compact. Hai file cũ hơn có kích thước tốt và tỷ lệ dòng bị xoá thấp hơn \`delete-ratio-threshold\` (0,3) rất xa, còn \`delete-file-threshold\` mặc định gần như vô hạn, nên bin-pack đêm nào cũng bỏ qua chúng. Đặt ngưỡng bằng 1 thì chúng được viết lại, và ${KEEP_DAYS} ngày sau thì biến mất. Với các yêu cầu xoá dữ liệu, hãy biến việc này thành quy trình: DELETE, viết lại với ngưỡng đó, chờ expiry, rồi kiểm chứng bằng một lượt quét file thô. Hãy kiểm tra cả tag và branch, vì chúng giữ snapshot của mình, và cùng với nó là các file cũ, bất kể expiry. Và nhớ tới versioning của bucket: một object đã "xoá" trong bucket có versioning vẫn nằm đó dưới dạng phiên bản cũ cho tới khi một lifecycle rule dọn nó.`,
  ),
};
