import { L, same, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type ChallengeDefinition, type Trace, type TraceLink, type TraceNode } from '@techverse/lab-engine';
import { psqlTable } from '../../psql';
import { digits, say } from '../../text';
import { playPlan } from './index-paths';
import { definition, explain, plan, PRIMARY_KEY, QUERIES, STATUS_SHARE, type Index, type Plan } from './planner';

/**
 * Challenge: the index for the packing queue "exists", and the planner still
 * reads the whole table. The first migration ran into `statement_timeout`
 * during `CREATE INDEX CONCURRENTLY` and left an INVALID index behind; the
 * second run found the name taken, because of `IF NOT EXISTS`, and succeeded
 * without doing anything.
 */

type FixId = 'analyze' | 'random-page-cost' | 'seqscan-off' | 'rerun-migration' | 'reindex';

const NAME = 'orders_pending_created_idx';
const HISTORY: Index = { name: 'orders_customer_created_idx', keys: ['customer_id', 'created_at'] };
const TARGET_MS = 10;

interface Setup {
  indexes: Index[];
  seqscanOff: boolean;
  randomPageCost: number;
}

function setup(fix?: FixId): Setup {
  const pending: Index = { name: NAME, keys: ['created_at'], pendingOnly: true, valid: fix === 'reindex' };
  return { indexes: [PRIMARY_KEY, HISTORY, pending], seqscanOff: fix === 'seqscan-off', randomPageCost: fix === 'random-page-cost' ? 1.1 : 4 };
}

const run = (s: Setup): Plan => plan(QUERIES.queue, s.indexes, s);

const NODES: TraceNode[] = [
  { id: 'app', kind: 'client', label: L('Packing stations', 'Các bàn đóng gói'), caption: L('40 screens, one poll a second', '40 màn hình, mỗi giây hỏi một lần'), position: { x: 0, y: 120 } },
  { id: 'planner', kind: 'process', label: same('PostgreSQL 18'), caption: L('16 cores', '16 lõi'), position: { x: 300, y: 120 } },
  { id: 'index', kind: 'storage', label: L('Index', 'Index'), caption: NAME, position: { x: 620, y: 20 } },
  { id: 'heap', kind: 'database', label: L('Table orders', 'Bảng orders'), caption: L('12 million rows', '12 triệu dòng'), position: { x: 620, y: 220 } },
];
const LINKS: TraceLink[] = [
  { id: 'app-planner', a: 'app', b: 'planner', label: 'SQL' },
  { id: 'planner-index', a: 'planner', b: 'index' },
  { id: 'planner-heap', a: 'planner', b: 'heap' },
  { id: 'index-heap', a: 'index', b: 'heap' },
];

const ACTION: Record<FixId, { title: LocalizedText; detail: LocalizedText }> = {
  analyze: { title: same('ANALYZE orders'), detail: L('The statistics are refreshed. They were right before, too.', 'Thống kê được làm mới. Trước đó chúng cũng đã đúng.') },
  'random-page-cost': { title: same('random_page_cost = 1.1'), detail: L('Index paths become cheaper to the planner, for all indexes it may use.', 'Đường đi qua index trở nên rẻ hơn với planner, với mọi index mà nó được phép dùng.') },
  'seqscan-off': { title: same('enable_seqscan = off'), detail: L('Sequential scans are now a last resort.', 'Quét tuần tự giờ là lựa chọn cuối cùng.') },
  'rerun-migration': { title: L('Run the migration again', 'Chạy lại migration'), detail: same(`\`NOTICE:  relation "${NAME}" already exists, skipping\``) },
  reindex: { title: same('REINDEX INDEX CONCURRENTLY'), detail: L('With `statement_timeout = 0` for this session, the index is built anew beside the old one, marked valid and swapped in. Writes go on.', 'Với `statement_timeout = 0` cho phiên này, index được dựng lại bên cạnh bản cũ, đánh dấu hợp lệ rồi thế chỗ. Việc ghi vẫn tiếp tục.') },
};

function simulate(fix?: FixId): Trace {
  const s = setup(fix);
  const result = run(s);
  const ok = result.ms <= TARGET_MS;
  const cores = Math.round((40 * result.ms) / 100) / 10;
  const t = traceBuilder({ id: fix ? `backend-pg-invalid-index-${fix}` : 'backend-pg-invalid-index', title: L('The packing queue', 'Hàng đợi đóng gói'), nodes: NODES, links: LINKS, lanes: ['app', 'planner', 'index', 'heap'] });
  if (fix) {
    t.phase(L('The change', 'Thay đổi'));
    t.local('planner', ACTION[fix]);
  }
  t.phase(L('One poll of the queue', 'Một lần hỏi hàng đợi'));
  playPlan(t, QUERIES.queue, result, ok ? Number.MAX_SAFE_INTEGER : 0);
  const summary = ok
    ? say('A poll touches {p} pages and takes {ms} ms.', 'Mỗi lần hỏi chạm {p} trang và mất {ms} ms.', { p: digits(result.pages), ms: Math.round(result.ms * 10) / 10 })
    : say('A poll reads {p} pages in {ms} ms. Forty of them a second need about {c} cores, all day.', 'Mỗi lần hỏi đọc {p} trang trong {ms} ms. Bốn mươi lần mỗi giây cần khoảng {c} lõi, suốt cả ngày.', { p: digits(result.pages), ms: Math.round(result.ms), c: cores });
  t.phase(L('Result', 'Kết quả'));
  t.local('planner', { status: ok ? 'success' : 'error', title: L('Load on the database', 'Tải trên cơ sở dữ liệu'), detail: summary });
  return t.build({ ok, code: ok ? 'index-used' : 'full-scan', summary }, { pages: result.pages, ms: result.ms, kind: result.chosen.kind });
}

function describe(s: Setup): string {
  const line = (index: Index) => {
    const name = index.name === PRIMARY_KEY.name ? `"${index.name}" PRIMARY KEY, btree (id)` : `"${index.name}" btree (${index.keys.join(', ')})${index.pendingOnly ? " WHERE status = 'pending'::text" : ''}`;
    return `    ${name}${index.valid === false ? ' INVALID' : ''}`;
  };
  const columns: [string, string, string, string][] = [
    ['id', 'bigint', 'not null', 'generated always as identity'],
    ['customer_id', 'bigint', 'not null', ''],
    ['status', 'text', 'not null', "'pending'::text"],
    ['email', 'text', '', ''],
    ['total_cents', 'bigint', 'not null', ''],
    ['attributes', 'jsonb', '', ''],
    ['created_at', 'timestamp with time zone', 'not null', 'now()'],
  ];
  const row = (cells: string[]) => ` ${(cells[0] ?? '').padEnd(11)} | ${(cells[1] ?? '').padEnd(24)} | ${''.padEnd(9)} | ${(cells[2] ?? '').padEnd(8)} | ${cells[3] ?? ''}`.trimEnd();
  return [`${' '.repeat(26)}Table "public.orders"`, '   Column    |           Type           | Collation | Nullable |           Default', '-------------+--------------------------+-----------+----------+------------------------------', ...columns.map(row), 'Indexes:', ...s.indexes.map(line)].join('\n');
}

function indexStats(s: Setup): string {
  const scans = new Map([[PRIMARY_KEY.name, 48_211_903], [HISTORY.name, 1_904_377]]);
  return psqlTable(['indexrelname', 'idx_scan', 'idx_tup_read'], s.indexes.map((index) => [index.name, scans.get(index.name) ?? 0, (scans.get(index.name) ?? 0) * (index === HISTORY ? 41 : 1)]));
}

function columnStats(): string {
  const entries = Object.entries(STATUS_SHARE);
  return ['-[ RECORD 1 ]-----+------------------------------------', 'attname           | status', `n_distinct        | ${entries.length}`, `most_common_vals  | {${entries.map(([name]) => name).join(',')}}`, `most_common_freqs | {${entries.map(([, share]) => share).join(',')}}`, 'correlation       | 0.93', 'last_autoanalyze  | 2026-12-21 05:12:40+00'].join('\n');
}

function migrationLog(s: Setup): string {
  const pending = s.indexes.find((index) => index.name === NAME);
  const ddl = pending ? definition(pending, true).replace('CONCURRENTLY ', 'CONCURRENTLY IF NOT EXISTS ') : '';
  const lines = ['2026-12-20 22:14:03 migrate  up 0042_pending_queue_index', `2026-12-20 22:14:03 psql     ${ddl}`];
  if (pending?.valid === false) lines.push('2026-12-20 22:14:33 psql     ERROR:  canceling statement due to statement timeout', '2026-12-20 22:14:33 migrate  0042 failed, retrying (attempt 2 of 3)');
  lines.push(`2026-12-20 22:14:38 psql     ${ddl}`, `2026-12-20 22:14:38 psql     NOTICE:  relation "${NAME}" already exists, skipping`, '2026-12-20 22:14:38 psql     CREATE INDEX', '2026-12-20 22:14:38 migrate  0042 applied');
  return lines.join('\n');
}

const FEEDBACK: Record<FixId, LocalizedText> = {
  analyze: L(
    'The plan does not change. The statistics already said that `pending` is one row in a thousand, and autovacuum had analysed the table that morning. Stale statistics are a common reason for a bad plan, but here the estimate and the reality agree. The planner knows that an index would be cheap; it has none that it may use.',
    'Plan không đổi. Thống kê vốn đã cho biết `pending` chiếm một phần nghìn số dòng, và autovacuum đã analyze bảng ngay sáng đó. Thống kê cũ là lý do thường gặp của một plan tồi, nhưng ở đây ước lượng và thực tế khớp nhau. Planner biết rằng dùng index sẽ rẻ; nó chỉ không có index nào được phép dùng.',
  ),
  'random-page-cost': L(
    'No effect on this query. A lower `random_page_cost` is reasonable on SSDs and makes index paths look cheaper, but only paths that exist. This one is not among the candidates at any price. And the setting would quietly change the plans of every other query.',
    'Không tác động gì tới câu truy vấn này. `random_page_cost` thấp hơn là hợp lý trên SSD và khiến đường đi qua index trông rẻ hơn, nhưng chỉ với những đường đi có tồn tại. Đường này không nằm trong danh sách ứng viên, dù giá nào. Thêm nữa, thiết lập đó sẽ âm thầm đổi plan của mọi câu truy vấn khác.',
  ),
  'seqscan-off': L(
    'The plan now says `Disabled: true`, and it is still a sequential scan. The setting only discourages scans when there is another way, and there is none. As an experiment that is a valuable result: if even this does not bring the index into the plan, the index cannot be used. As a permanent setting it would hurt all queries for which a sequential scan is right.',
    'Plan giờ có dòng `Disabled: true`, mà vẫn là quét tuần tự. Thiết lập này chỉ làm nản lòng việc quét khi có đường khác, và ở đây không có. Với tư cách một phép thử, kết quả này rất đáng giá: nếu đến vậy mà index vẫn không vào plan thì index không dùng được. Còn nếu để cố định, nó sẽ làm hại mọi câu truy vấn mà quét tuần tự là đúng.',
  ),
  'rerun-migration': L(
    'The migration succeeds in a few milliseconds, which is the clue: nobody indexes 12 million rows that fast. `IF NOT EXISTS` only compares names. An index with that name exists, so nothing is built, whatever state that index is in.',
    'Migration thành công trong vài mili giây, và đó chính là manh mối: không ai đánh index 12 triệu dòng nhanh đến thế. `IF NOT EXISTS` chỉ so tên. Đã có một index mang tên đó, nên không có gì được tạo, bất kể index ấy đang ở tình trạng nào.',
  ),
  reindex: L(
    'The rebuilt index is valid, the planner sees it at once, and each poll reads 50 entries and 50 rows. Dropping the broken index with `DROP INDEX CONCURRENTLY` and creating it again would do as well. Then fix the migration: no `statement_timeout` or `lock_timeout` for concurrent builds, and a check of `pg_index.indisvalid` at the end.',
    'Index dựng lại đã hợp lệ, planner thấy nó ngay, và mỗi lần hỏi chỉ đọc 50 mục cùng 50 dòng. Xoá index hỏng bằng `DROP INDEX CONCURRENTLY` rồi tạo lại cũng được. Sau đó hãy sửa migration: bỏ cả `statement_timeout` lẫn `lock_timeout` khi tạo index kiểu concurrent, và kiểm tra `pg_index.indisvalid` ở cuối.',
  ),
};

export const invalidIndex: ChallengeDefinition = {
  brief: L(
    'Forty packing stations ask once a second for the 50 oldest pending orders. Last night migration 0042 added a partial index for exactly this query, and the deploy log says "applied". This morning the database runs at 100 % CPU, and every poll still takes almost a second. A colleague writes: "The index is there, I checked. PostgreSQL just does not want to use it."',
    'Bốn mươi bàn đóng gói mỗi giây hỏi một lần xem 50 đơn pending cũ nhất là gì. Tối qua migration 0042 đã thêm một index một phần cho đúng câu truy vấn này, và log deploy ghi "applied". Sáng nay cơ sở dữ liệu chạy 100 % CPU, và mỗi lần hỏi vẫn mất gần một giây. Một đồng nghiệp viết: "Index có đó, tôi kiểm tra rồi. PostgreSQL chỉ là không chịu dùng thôi."',
  ),
  objective: L(`A poll of the queue takes less than ${TARGET_MS} ms, and the shop keeps taking orders while you repair it.`, `Một lần hỏi hàng đợi mất dưới ${TARGET_MS} ms, và cửa hàng vẫn nhận đơn trong lúc bạn sửa.`),
  symptom: () => simulate(),
  diagnostics: [
    { id: 'explain', label: L('Ask for the plan', 'Xem plan'), command: `EXPLAIN (ANALYZE, BUFFERS) ${QUERIES.queue.sql.join('')}`, run: () => explain(QUERIES.queue, run(setup())).join('\n') },
    { id: 'stats', label: L('See what the planner knows about `status`', 'Xem planner biết gì về `status`'), command: "SELECT s.attname, s.n_distinct, s.most_common_vals, s.most_common_freqs, s.correlation, t.last_autoanalyze FROM pg_stats s JOIN pg_stat_user_tables t ON t.relname = s.tablename WHERE s.tablename = 'orders' AND s.attname = 'status' \\gx", run: columnStats },
    { id: 'usage', label: L('Count how often each index is used', 'Đếm số lần mỗi index được dùng'), command: "SELECT indexrelname, idx_scan, idx_tup_read FROM pg_stat_user_indexes WHERE relname = 'orders';", run: () => indexStats(setup()) },
    { id: 'migration', label: L('Read the log of the migration', 'Đọc log của migration'), command: 'kubectl logs job/migrate-0042', run: () => migrationLog(setup()) },
    { id: 'describe', label: L('Describe the table', 'Xem mô tả bảng'), command: '\\d orders', run: () => describe(setup()) },
  ],
  fixes: [
    { id: 'analyze', label: L('Run `ANALYZE orders` so that the planner sees fresh statistics', 'Chạy `ANALYZE orders` để planner có thống kê mới') },
    { id: 'random-page-cost', label: L('Set `random_page_cost = 1.1`, because the disks are SSDs', 'Đặt `random_page_cost = 1.1`, vì ổ đĩa là SSD') },
    { id: 'seqscan-off', label: L('Set `enable_seqscan = off` for the packing role', 'Đặt `enable_seqscan = off` cho role của bàn đóng gói') },
    { id: 'rerun-migration', label: L('Run migration 0042 once more', 'Chạy migration 0042 thêm một lần') },
    { id: 'reindex', label: L(`Run \`REINDEX INDEX CONCURRENTLY ${NAME}\` without a statement timeout`, `Chạy \`REINDEX INDEX CONCURRENTLY ${NAME}\` không kèm statement timeout`) },
  ],
  attempt(fixId) {
    const known = (Object.keys(FEEDBACK) as FixId[]).find((id) => id === fixId);
    const trace = simulate(known);
    return { solved: trace.outcome.ok, trace, feedback: known ? FEEDBACK[known] : L('Nothing changed.', 'Không có gì thay đổi.') };
  },
  hints: [
    L('Compare the plan with the statistics. Does the planner misjudge how many orders are pending?', 'Hãy so plan với thống kê. Planner có ước lượng sai số đơn pending không?'),
    L('An index that looks perfect and is never a candidate is a different problem from an index that is judged too expensive. Read the last lines of `\\d orders` slowly.', 'Một index trông hoàn hảo mà không bao giờ là ứng viên là vấn đề khác hẳn một index bị cho là quá đắt. Hãy đọc chậm rãi những dòng cuối của `\\d orders`.'),
    L('The migration ran twice. How did the first run end, and why was the second one so quick?', 'Migration đã chạy hai lần. Lần đầu kết thúc ra sao, và vì sao lần hai nhanh đến vậy?'),
  ],
  solution: L(
    '`CREATE INDEX CONCURRENTLY` first registers the index as invalid, scans the table twice, and marks it valid at the end. The session’s `statement_timeout` of 30 seconds ended the first run in the middle, and unlike other DDL a concurrent build cannot be rolled back: the invalid entry stays. Queries ignore it, writes still maintain it. The retry used `IF NOT EXISTS`, found the name and reported success. Nothing the planner is told about costs or statistics can bring such an index back. Rebuild it with `REINDEX INDEX CONCURRENTLY`, or drop it and create it again; turn the statement timeout off for concurrent builds, and let the migration fail if `indisvalid` is false.',
    '`CREATE INDEX CONCURRENTLY` trước hết đăng ký index ở trạng thái không hợp lệ, quét bảng hai lượt, rồi mới đánh dấu hợp lệ ở cuối. `statement_timeout` 30 giây của phiên đã cắt ngang lần chạy đầu, và khác với DDL thường, một lần tạo kiểu concurrent không rollback được: mục không hợp lệ nằm lại. Câu truy vấn bỏ qua nó, còn lượt ghi vẫn phải duy trì nó. Lần thử lại dùng `IF NOT EXISTS`, thấy tên đã có và báo thành công. Không gì bạn nói với planner về chi phí hay thống kê có thể cứu một index như vậy. Hãy dựng lại bằng `REINDEX INDEX CONCURRENTLY`, hoặc xoá rồi tạo lại; tắt statement timeout khi tạo index kiểu concurrent, và để migration thất bại nếu `indisvalid` là false.',
  ),
};
