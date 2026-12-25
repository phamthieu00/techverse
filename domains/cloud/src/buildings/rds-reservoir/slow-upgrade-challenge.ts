import { L, type LocalizedText } from '@techverse/i18n';
import type { ChallengeDefinition, Trace } from '@techverse/lab-engine';
import { say } from '../../text';
import { finish, link, node, observatoryStage, terminal } from '../cost-observatory/observatory';
import { ARCHIVE, autoAnalyzed, DEFAULT_DISTINCT, explain, planHistory, TABLES } from './upgrades';

/**
 * Challenge: a major upgrade succeeded and one page is a thousand times
 * slower. The tables that change were analyzed by autovacuum within minutes;
 * the archive never changes, so nothing ever triggers it.
 */

type FixId = 'larger-instance' | 'reindex' | 'autovacuum' | 'restore' | 'analyze';

const TARGET_MS = 200;
const HOURS_SINCE = 9;
const ORDERS_SINCE = 41_300;

interface Setup {
  analyzed: boolean;
  diskSpeed: number;
  /** Orders that exist only on the upgraded database. */
  lostOrders: number;
}

const NOW: Setup = { analyzed: false, diskSpeed: 1, lostOrders: 0 };
const SETUP: Record<FixId, Setup> = {
  'larger-instance': { ...NOW, diskSpeed: 2 },
  // The indexes were valid, and rebuilding them collects no column statistics.
  reindex: NOW,
  // Autovacuum counts changed rows. The archive has none.
  autovacuum: NOW,
  restore: { ...NOW, analyzed: true, lostOrders: ORDERS_SINCE },
  analyze: { ...NOW, analyzed: true },
};

const count = (value: number) => L(value.toLocaleString('en-US'), value.toLocaleString('en-US').replaceAll(',', '.'));
const duration = (ms: number): LocalizedText => (ms < 1000 ? L(`${Math.round(ms)} ms`, `${Math.round(ms)} ms`) : L(`${(ms / 1000).toFixed(1)} s`, `${(ms / 1000).toFixed(1).replace('.', ',')} giây`));

function run(fix?: FixId): Trace {
  const setup = fix ? SETUP[fix] : NOW;
  const plan = planHistory(setup.analyzed, setup.diskSpeed);
  const fast = plan.ms <= TARGET_MS;
  const ok = fast && setup.lostOrders === 0;
  const stage = observatoryStage({
    id: fix ? `cloud-rds-slow-upgrade-${fix}` : 'cloud-rds-slow-upgrade',
    title: L('The morning after', 'Buổi sáng hôm sau'),
    nodes: [
      node('customer', 'user', L('Customer', 'Khách hàng'), L('opens the order history', 'mở lịch sử đơn hàng'), 0, 160),
      node('app', 'service', L('orders-app', 'orders-app'), L('unchanged', 'không thay đổi'), 300, 160),
      node('planner', 'process', L('Query planner', 'Query planner'), 'PostgreSQL 17', 600, 160),
      node('tables', 'database', L('Archive tables', 'Các bảng lưu trữ'), 'order_archive', 920, 160),
    ],
    links: [link('customer', 'app', 'HTTPS'), link('app', 'planner', 'SQL'), link('planner', 'tables', L('plan', 'plan'))],
  });
  stage.t.phase(L('One page', 'Một trang'));
  stage.hop('customer', 'app', { title: L('GET /account/orders', 'GET /account/orders'), detail: L('Orders of the last years come from the archive.', 'Các đơn của những năm trước lấy từ bảng lưu trữ.') });
  stage.hop('app', 'planner', { title: L('The same query as last week', 'Vẫn câu truy vấn như tuần trước'), detail: L('Join the orders of one customer with their items.', 'Nối các đơn của một khách với các món trong đơn.') });
  stage.local('planner', { status: 'info', title: say('Expects {n} orders', 'Dự đoán {n} đơn', { n: count(plan.estimatedOrders) }), detail: say('The customer has {n}.', 'Khách hàng này có {n}.', { n: ARCHIVE.ordersPerCustomer }), state: [terminal('plan', 'planner', 'EXPLAIN (ANALYZE) SELECT …', explain(plan))] });
  stage.hop('planner', 'tables', { status: fast ? 'success' : 'error', title: say('{r} rows read', 'Đọc {r} dòng', { r: count(plan.rowsRead) }), detail: plan.kind === 'nested-loop' ? L('Two indexes, a handful of blocks.', 'Hai index, một nhúm block.') : L('For that many orders, reading the whole items table once looks cheaper than using the index for each.', 'Với từng ấy đơn, đọc cả bảng món hàng một lượt có vẻ rẻ hơn là dùng index cho từng đơn.') });
  stage.hop('app', 'customer', {
    status: ok ? 'success' : 'error',
    title: setup.lostOrders > 0 ? L('Fast, and missing last night', 'Nhanh, nhưng thiếu cả đêm qua') : say('The page takes {t}', 'Trang mất {t}', { t: duration(plan.ms) }),
    detail: setup.lostOrders > 0 ? say('{n} orders written since the upgrade are not in the snapshot.', '{n} đơn ghi từ lúc nâng cấp không có trong snapshot.', { n: count(setup.lostOrders) }) : say('The target is {t} ms.', 'Mục tiêu là {t} ms.', { t: TARGET_MS }),
  });
  stage.t.phase(undefined);
  return finish(stage, { ok, code: ok ? 'fast-again' : setup.lostOrders > 0 ? 'orders-lost' : 'full-scan', summary: ok ? say('The order history opens in {t}.', 'Lịch sử đơn hàng mở ra trong {t}.', { t: duration(plan.ms) }) : setup.lostOrders > 0 ? L('The page is fast again on a database from last night.', 'Trang nhanh trở lại, trên một cơ sở dữ liệu của tối qua.') : say('Every order history reads the whole items table: {t}.', 'Mỗi lần xem lịch sử là một lần đọc cả bảng món hàng: {t}.', { t: duration(plan.ms) }) }, { ms: plan.ms, plan: plan.kind, lost: setup.lostOrders });
}

const FEEDBACK: Record<FixId, LocalizedText> = {
  'larger-instance': say('Twice the disk speed makes it {t}. The plan is the same: read {n} rows to find {k}. No hardware fixes that ratio.', 'Đĩa nhanh gấp đôi thì còn {t}. Plan vẫn vậy: đọc {n} dòng để tìm {k} dòng. Không phần cứng nào sửa được tỷ lệ đó.', { t: duration(planHistory(false, 2).ms), n: count(ARCHIVE.items), k: ARCHIVE.ordersPerCustomer * ARCHIVE.itemsPerOrder }),
  reindex: L('The indexes are fresh now, and still not used. They were valid before. The planner did not choose the scan because the index was bad, but because it expected far too many rows.', 'Các index giờ mới tinh, và vẫn không được dùng. Trước đó chúng vốn đã hợp lệ. Planner chọn quét cả bảng không phải vì index hỏng, mà vì nó dự đoán quá nhiều dòng.'),
  autovacuum: L('Nothing happened. Autovacuum analyzes a table after enough rows have **changed**. Nobody writes to the archive, so its counter stays at 0, and any percentage of the table is more than that.', 'Không có gì xảy ra. Autovacuum chạy analyze cho một bảng khi có đủ số dòng **thay đổi**. Không ai ghi vào bảng lưu trữ, nên bộ đếm của nó đứng ở 0, và phần trăm nào của bảng cũng lớn hơn thế.'),
  restore: say('The old version has its statistics, and the page is fast. But {n} orders that came in since the upgrade are not in that snapshot. There is no downgrade for a major version, only a return to an older copy.', 'Phiên bản cũ có sẵn thống kê, và trang nhanh. Nhưng {n} đơn tới từ lúc nâng cấp không có trong snapshot đó. Không có cách hạ cấp một phiên bản major, chỉ có quay về một bản sao cũ hơn.', { n: count(ORDERS_SINCE) }),
  analyze: L('ANALYZE read a sample of each table and stored how the values are spread. The planner now expects a dozen orders and takes the two indexes. It works on the live database without blocking reads or writes.', 'ANALYZE đọc một mẫu của mỗi bảng và lưu lại cách các giá trị phân bố. Planner giờ dự đoán khoảng một tá đơn và đi theo hai index. Lệnh này chạy ngay trên cơ sở dữ liệu đang hoạt động mà không chặn đọc hay ghi.'),
};

export const slowUpgradeChallenge: ChallengeDefinition = {
  brief: say(
    'Last night `orders-db` went from PostgreSQL 14 to 17. The upgrade finished without an error, checkout was slow for some minutes and then recovered. {h} hours later the page "my old orders" still takes many seconds, and the CPU and disk of the database are busy with it. Neither the code nor the data has changed. Somebody suggests going back to the snapshot. Table sizes and disk speed are invented for this exercise, and the costs come from a simplified planner.',
    'Tối qua `orders-db` đi từ PostgreSQL 14 lên 17. Việc nâng cấp kết thúc không lỗi, phần checkout chậm vài phút rồi tự hồi phục. {h} giờ sau, trang "đơn hàng cũ của tôi" vẫn mất nhiều giây, và CPU cùng ổ đĩa của cơ sở dữ liệu đang bận vì nó. Mã nguồn và dữ liệu đều không thay đổi. Có người đề nghị quay về snapshot. Kích thước bảng và tốc độ đĩa được đặt ra cho bài tập, còn các con số cost lấy từ một planner đã đơn giản hoá.',
    { h: HOURS_SINCE },
  ),
  objective: say('The order history opens within {t} ms again, and no order is lost.', 'Lịch sử đơn hàng lại mở trong vòng {t} ms, và không mất đơn nào.', { t: TARGET_MS }),
  symptom: () => run(),
  diagnostics: [
    { id: 'explain', label: L('Explain the slow query', 'Xem plan của câu truy vấn chậm'), command: 'EXPLAIN (ANALYZE) SELECT … FROM order_archive o JOIN order_archive_items i USING (order_id) WHERE o.customer_id = 88121', run: () => explain(planHistory(false)).join('\n') },
    {
      id: 'indexes',
      label: L('Check that the indexes are valid', 'Kiểm tra các index còn hợp lệ'),
      command: 'SELECT indexrelid::regclass, indisvalid FROM pg_index WHERE …',
      run: () => ['          indexrelid           | indisvalid', '-------------------------------+------------', ' order_archive_customer_idx    | t', ' order_archive_items_order_idx | t'].join('\n'),
    },
    {
      id: 'activity',
      label: L('See when each table was last analyzed', 'Xem mỗi bảng được analyze lần cuối khi nào'),
      command: "SELECT relname, n_mod_since_analyze, CASE WHEN last_autoanalyze IS NULL THEN 'never' ELSE 'yes' END AS autoanalyzed, last_analyze FROM pg_stat_user_tables",
      run: () =>
        [
          'relname               n_mod_since_analyze   autoanalyzed   last_analyze',
          ...TABLES.map((table) => `${table.name.padEnd(22)}${String(table.pending).padEnd(22)}${(autoAnalyzed(table) ? 'yes' : 'never').padEnd(15)}-`),
        ].join('\n'),
    },
    {
      id: 'statistics',
      label: L('Count the column statistics of each table', 'Đếm số cột có thống kê của mỗi bảng'),
      command: 'SELECT tablename, count(*) FROM pg_stats GROUP BY 1',
      run: () => {
        const known = TABLES.filter(autoAnalyzed);
        return ['tablename     count', ...known.map((table) => `${table.name.padEnd(14)}${String(table.columns).padStart(5)}`), `(${known.length} rows)`].join('\n');
      },
    },
    { id: 'instance', label: L('Show the state of the instance', 'Xem trạng thái của instance'), command: 'aws rds describe-db-instances --db-instance-identifier orders-db', run: () => ['EngineVersion           17.12', 'DBInstanceStatus        available', 'PendingModifiedValues   {}', 'DBParameterGroup        orders-pg17 (in-sync)'].join('\n') },
  ],
  fixes: [
    { id: 'restore', label: L('Restore the snapshot from before the upgrade', 'Khôi phục snapshot chụp trước khi nâng cấp') },
    { id: 'reindex', label: L('`REINDEX` both archive tables', '`REINDEX` cả hai bảng lưu trữ') },
    { id: 'analyze', label: L('Run `ANALYZE` on every table of every database', 'Chạy `ANALYZE` cho mọi bảng của mọi cơ sở dữ liệu') },
    { id: 'autovacuum', label: L('Lower `autovacuum_analyze_scale_factor` and let autovacuum do it', 'Giảm `autovacuum_analyze_scale_factor` rồi để autovacuum tự làm') },
    { id: 'larger-instance', label: L('Move to a larger instance class with twice the disk speed', 'Chuyển sang instance class lớn hơn với tốc độ đĩa gấp đôi') },
  ],
  attempt(fixId) {
    const known = (Object.keys(SETUP) as FixId[]).find((id) => id === fixId);
    const trace = run(known);
    return { solved: trace.outcome.ok, trace, feedback: known ? FEEDBACK[known] : L('Nothing changed.', 'Không có gì thay đổi.') };
  },
  hints: [
    L('In the plan, compare the rows the planner expected with the actual rows, starting at the innermost line.', 'Trong plan, hãy so số dòng planner dự đoán với số dòng thực tế, bắt đầu từ dòng trong cùng.'),
    say('{a} is exactly {b} divided by {d}. That is not a measurement. It is what PostgreSQL assumes when it knows nothing about a column.', '{a} đúng bằng {b} chia cho {d}. Đó không phải số đo. Đó là điều PostgreSQL giả định khi không biết gì về một cột.', { a: count(ARCHIVE.orders / DEFAULT_DISTINCT), b: count(ARCHIVE.orders), d: DEFAULT_DISTINCT }),
    L('Why did checkout recover by itself? Look at which tables were analyzed, and by whom.', 'Vì sao checkout tự hồi phục? Hãy xem những bảng nào đã được analyze, và do ai.'),
  ],
  solution: L(
    'A major upgrade to PostgreSQL 17 or lower does not carry over the optimizer statistics. For the first minutes every query ran on guesses. Autovacuum repaired the busy tables, because it analyzes a table once enough of its rows have changed. The archive never changes, so it would have waited for years. Without statistics the planner assumed 200 different customers and expected thousands of times more orders than there are. The remedy belongs in the upgrade plan: `ANALYZE` in every database straight after the upgrade, or on the green side before a switchover. Connect to each of your databases and run plain `ANALYZE`; it includes the parents of partitioned tables, which autovacuum never analyzes. An upgrade to PostgreSQL 18 or later transfers most statistics, but not those made with `CREATE STATISTICS`.',
    'Nâng cấp major lên PostgreSQL 17 trở xuống không mang theo thống kê cho optimizer. Trong những phút đầu, mọi truy vấn chạy bằng phỏng đoán. Autovacuum đã sửa các bảng bận rộn, vì nó chạy analyze cho một bảng khi đủ số dòng thay đổi. Bảng lưu trữ thì không bao giờ đổi, nên có chờ nhiều năm cũng vậy. Không có thống kê, planner giả định có 200 khách hàng khác nhau và dự đoán số đơn nhiều hơn thực tế hàng nghìn lần. Cách chữa phải nằm sẵn trong kế hoạch nâng cấp: chạy `ANALYZE` ở mọi cơ sở dữ liệu ngay sau khi nâng cấp, hoặc ở phía green trước khi switchover. Hãy kết nối tới từng cơ sở dữ liệu của bạn và chạy `ANALYZE` không kèm tên bảng; lệnh này gồm cả bảng cha của bảng phân vùng, thứ mà autovacuum không bao giờ analyze. Nâng cấp lên PostgreSQL 18 trở đi mang theo phần lớn thống kê, trừ những thứ tạo bằng `CREATE STATISTICS`.',
  ),
};
