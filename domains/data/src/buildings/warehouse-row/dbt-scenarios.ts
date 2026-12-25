import { L, same } from '@techverse/i18n';
import { traceBuilder, type Label, type StatePanel, type Trace } from '@techverse/lab-engine';
import { codePanel, dateOf, DBT_LANES, DBT_LINKS, DBT_NODES, deferredRefs, incrementalRun, PROJECT, revenue, withChildren, type SourceRow } from './dbt';

const builder = (id: string, title: ReturnType<typeof L>) => traceBuilder({ id, title, nodes: DBT_NODES, links: DBT_LINKS, lanes: DBT_LANES });

/** `dbt build` twice: once clean, once with a duplicated order in the source. */
export function buildInOrder(): Trace {
  const t = builder('dbt-build', L('One command, seven models', 'Một lệnh, bảy model'));
  const skipped = withChildren('stg_orders').filter((name) => name !== 'stg_orders');
  const table = (failed: boolean, upTo: number): StatePanel[] => [
    {
      id: 'results',
      nodeId: 'models',
      title: L('Results of dbt build', 'Kết quả của dbt build'),
      columns: ['model', 'materialized', L('built', 'dựng'), L('its tests', 'test của nó')],
      rows: PROJECT.slice(0, upTo).map((model): Label[] => {
        if (failed && skipped.includes(model.name)) return [model.name, model.materialized, model.materialized === 'ephemeral' ? '-' : 'SKIP', '-'];
        const built = model.materialized === 'ephemeral' ? L('inside its child', 'nằm trong model con') : 'OK';
        return [model.name, model.materialized, built, failed && model.name === 'stg_orders' ? 'FAIL 2' : 'PASS'];
      }),
    },
  ];
  t.phase(L('Monday', 'Thứ Hai'));
  t.local('dbt', {
    title: L('Read the project, find the order', 'Đọc dự án, tìm ra thứ tự'),
    detail: L('Nobody wrote down an order. dbt finds every `ref()` and `source()` in the SQL and builds a graph from them. A model runs when all its parents are done.', 'Không ai viết ra thứ tự cả. dbt tìm mọi `ref()` và `source()` trong SQL rồi dựng một đồ thị từ đó. Một model chạy khi mọi model cha đã xong.'),
    state: [{ id: 'graph', nodeId: 'dbt', title: L('The graph', 'Đồ thị'), columns: ['model', 'ref()'], rows: PROJECT.map((model): Label[] => [model.name, model.parents.join(', ') || 'source()']) }],
  });
  t.hop('dbt', 'raw', { title: same('dbt source freshness'), detail: L('A separate command, run first: is the newest row young enough? `dbt build` does not check this by itself.', 'Một lệnh riêng, chạy trước: dòng mới nhất có đủ mới không? `dbt build` không tự kiểm tra điều này.') });
  t.hop('raw', 'models', { title: L('Staging: one view per source table', 'Staging: mỗi bảng nguồn một view'), detail: L('Names, types and time zones are settled here and nowhere else. A view stores nothing, so this costs almost no time.', 'Tên cột, kiểu dữ liệu và múi giờ được thống nhất ở đây và chỉ ở đây. View không lưu gì nên bước này gần như không tốn thời gian.'), state: table(false, 3) });
  t.hop('dbt', 'models', { title: L('fct_orders, then its tests', 'fct_orders, rồi tới test của nó'), detail: L('`int_order_refunds` is ephemeral: it is pasted into `fct_orders` as a common table expression and never exists in the warehouse. After each model dbt runs the tests that belong to it.', '`int_order_refunds` là ephemeral: nó được chèn vào `fct_orders` như một common table expression và không bao giờ tồn tại trong kho. Sau mỗi model, dbt chạy các test thuộc về model đó.'), state: table(false, 5) });
  t.hop('models', 'reader', { status: 'success', title: L('mart_revenue is replaced', 'mart_revenue được thay mới'), detail: L('Every test passed, so the mart is built and the dashboard sees Monday.', 'Test nào cũng qua, nên mart được dựng và dashboard thấy số liệu thứ Hai.'), state: table(false, PROJECT.length) });
  t.phase(L('Tuesday', 'Thứ Ba'));
  t.hop('raw', 'models', { title: L('Two orders were loaded twice', 'Hai đơn hàng bị nạp hai lần'), detail: L('The loader retried after a timeout. `stg_orders` is a view, so it shows the duplicates at once.', 'Bộ nạp thử lại sau một lần timeout. `stg_orders` là view, nên nó hiện ra các dòng trùng ngay.') });
  t.local('models', { status: 'error', title: L('unique(order_id) finds 2 rows', 'unique(order_id) tìm thấy 2 dòng'), detail: L('A data test is a query that returns the rows that break a rule. Zero rows is a pass.', 'Data test là một query trả về những dòng phá luật. Không có dòng nào nghĩa là đạt.'), state: table(true, 1) });
  t.local('dbt', { status: 'dropped', title: L(`${skipped.length - 1} models are skipped`, `${skipped.length - 1} model bị bỏ qua`), detail: L('With `dbt build`, a failed test stops everything below it. `dbt run` followed by `dbt test` would have rebuilt the mart first and reported the problem afterwards.', 'Với `dbt build`, một test thất bại sẽ chặn mọi thứ bên dưới nó. Nếu chạy `dbt run` rồi mới `dbt test` thì mart đã bị dựng lại trước, sau đó vấn đề mới được báo.'), state: table(true, PROJECT.length) });
  t.hop('models', 'reader', { status: 'success', title: L('The dashboard still shows Monday', 'Dashboard vẫn hiện số liệu thứ Hai'), detail: L('Old and correct. Somebody has to look at the failure, but nobody reads a wrong number.', 'Cũ nhưng đúng. Vẫn phải có người xem lỗi, nhưng không ai đọc phải con số sai.') });
  t.phase(undefined);
  return t.build({ ok: true, code: 'stopped-by-test', summary: L('The graph gives the order, and a test in the middle of it protects everything below.', 'Đồ thị quyết định thứ tự, và một test nằm giữa đồ thị bảo vệ mọi thứ bên dưới.') }, { skipped: skipped.length - 1 });
}

/** Three nights of an incremental model with six orders, one of which arrives late. */
export function lateRow(): Trace {
  const t = builder('dbt-late-row', L('The row behind the high-water mark', 'Dòng nằm sau vạch nước cao'));
  const plan = { filter: 'updated', lookback: 0, uniqueKey: true } as const;
  const row = (order_id: number, ordered: number, updated: number, amount: number): SourceRow => ({ order_id, ordered, updated, amount });
  const nights: SourceRow[][] = [
    [row(101, 1, 1, 250_000), row(102, 1, 1, 400_000)],
    [row(101, 1, 1, 250_000), row(102, 1, 2, 0), row(103, 2, 2, 320_000)],
    [row(101, 1, 1, 250_000), row(102, 1, 2, 0), row(103, 2, 2, 320_000), row(104, 1, 1, 900_000), row(105, 3, 3, 150_000)],
  ];
  const panel = (rows: SourceRow[], changed: number[]): StatePanel => ({ id: 'target', nodeId: 'models', title: L('fct_orders after the run', 'fct_orders sau lượt chạy'), columns: ['order_id', 'updated_at', 'amount', ''], rows: [...rows].sort((a, b) => a.order_id - b.order_id).map((entry): Label[] => [String(entry.order_id), dateOf(entry.updated), String(entry.amount), changed.includes(entry.order_id) ? L('this run', 'lượt này') : '']) });
  const first = nights[0];
  const second = incrementalRun(first, nights[1], plan);
  const third = incrementalRun(second.target, nights[2], plan);
  const repaired = incrementalRun(second.target, nights[2], { ...plan, lookback: 3 });
  const ids = (rows: SourceRow[]) => rows.map((entry) => entry.order_id);
  t.phase(L('Night 1', 'Đêm 1'));
  t.hop('dbt', 'models', { title: L('The table does not exist: build it all', 'Bảng chưa có: dựng toàn bộ'), detail: L('`is_incremental()` is false, so the `where` clause is left out and every row is read.', '`is_incremental()` là false, nên mệnh đề `where` bị bỏ đi và mọi dòng đều được đọc.'), state: [panel(first, ids(first))] });
  t.phase(L('Night 2', 'Đêm 2'));
  t.local('dbt', { title: L(`Only rows newer than ${dateOf(1)}`, `Chỉ các dòng mới hơn ${dateOf(1)}`), detail: L('Now the table exists. The model asks its own table, `{{ this }}`, for the newest `updated_at` and filters the source by it.', 'Giờ bảng đã tồn tại. Model hỏi chính bảng của mình, `{{ this }}`, xem `updated_at` mới nhất là bao nhiêu rồi lọc nguồn theo đó.'), state: [codePanel('filter', 'dbt', L('Compiled filter', 'Bộ lọc sau khi biên dịch'), 'fct_orders.sql', ['from   stg_orders', 'where  updated_at > (', '  select max(updated_at)', '  from analytics.fct_orders)'])] });
  t.hop('raw', 'models', { title: L(`${second.selected.length} rows selected`, `Chọn được ${second.selected.length} dòng`), detail: L('Order 103 is new. Order 102 was refunded, so its `updated_at` moved.', 'Đơn 103 là đơn mới. Đơn 102 đã hoàn tiền nên `updated_at` của nó thay đổi.') });
  t.local('models', { status: 'success', title: L('unique_key turns the insert into a merge', 'unique_key biến lệnh insert thành merge'), detail: L('Order 102 is replaced, order 103 is added. Without `unique_key` the table would now hold two rows for order 102.', 'Đơn 102 được thay, đơn 103 được thêm. Không có `unique_key` thì giờ bảng đã có hai dòng cho đơn 102.'), state: [panel(second.target, ids(second.selected))] });
  t.phase(L('Night 3', 'Đêm 3'));
  t.hop('raw', 'models', { status: 'dropped', title: L('Order 104 is late', 'Đơn 104 tới muộn'), detail: L(`It was sold on ${dateOf(1)} at a stall without a network and loaded tonight. Its \`updated_at\` is older than the newest one in the table, so the filter does not see it.`, `Đơn này bán ngày ${dateOf(1)} ở một quầy không có mạng và tối nay mới được nạp. \`updated_at\` của nó cũ hơn giá trị mới nhất trong bảng, nên bộ lọc không thấy nó.`), state: [panel(third.target, ids(third.selected))] });
  t.hop('models', 'reader', { status: 'error', title: L(`${revenue(nights[2]) - revenue(third.target)} VND are missing`, `Thiếu ${revenue(nights[2]) - revenue(third.target)} đồng`), detail: L('The run succeeded, `unique` and `not_null` pass, and no later run will ever look at order 104 again.', 'Lượt chạy thành công, `unique` và `not_null` đều đạt, và không lượt chạy nào về sau nhìn lại đơn 104 nữa.') });
  t.phase(L('The same night with a lookback', 'Cũng đêm đó, có lookback'));
  t.hop('raw', 'models', { title: L(`Three days back: ${repaired.selected.length} rows selected`, `Lùi ba ngày: chọn ${repaired.selected.length} dòng`), detail: L('The filter subtracts three days from the newest value. Most of these rows are already there, and the merge replaces them with themselves.', 'Bộ lọc trừ đi ba ngày từ giá trị mới nhất. Phần lớn các dòng này đã có sẵn, và lệnh merge thay chúng bằng chính chúng.'), state: [panel(repaired.target, ids(repaired.selected))] });
  t.local('models', { status: 'success', title: L('Source and table agree', 'Nguồn và bảng khớp nhau'), detail: L('A lookback works only together with `unique_key`. It also has an end: a row that is four days late is lost again, which is why teams add a full refresh now and then.', 'Lookback chỉ hoạt động khi đi cùng `unique_key`. Nó cũng có giới hạn: một dòng trễ bốn ngày lại bị mất, vì thế các đội thêm một lần full refresh theo định kỳ.') });
  t.phase(undefined);
  return t.build({ ok: false, code: 'late-row-lost', summary: L('An incremental filter forgets every row that arrives behind it.', 'Bộ lọc incremental bỏ quên mọi dòng tới sau lưng nó.') }, { missing: revenue(nights[2]) - revenue(third.target), missingWithLookback: revenue(nights[2]) - revenue(repaired.target) });
}

/** A pull request changes fct_orders: slim CI, defer, and the branch of the code that CI did not run. */
export function slimCi(): Trace {
  const t = builder('dbt-slim-ci', L('A pull request builds two of seven models', 'Một pull request chỉ dựng hai trên bảy model'));
  const selected = withChildren('fct_orders');
  const refs = deferredRefs(selected, 'pr_512', 'analytics');
  t.phase(L('What changed', 'Cái gì đã đổi'));
  t.local('dbt', { title: L('Compare with the manifest of production', 'So với manifest của production'), detail: L('`target/manifest.json` describes the whole project. CI fetches the one from the last production run and compares each model with it.', '`target/manifest.json` mô tả toàn bộ dự án. CI lấy bản của lượt chạy production gần nhất rồi so từng model với nó.'), state: [codePanel('command', 'dbt', L('The CI step', 'Bước CI'), 'ci.sh', ['dbt build \\', '  --select state:modified+ \\', '  --defer --state prod-artifacts/'])] });
  t.local('dbt', { title: L(`Selected: ${selected.join(', ')}`, `Được chọn: ${selected.join(', ')}`), detail: L(`The plus sign adds everything downstream. The other ${PROJECT.length - selected.length} models are not built.`, `Dấu cộng thêm vào mọi thứ ở hạ nguồn. ${PROJECT.length - selected.length} model còn lại không được dựng.`) });
  t.phase(same('--defer'));
  t.hop('dbt', 'models', { title: L('ref() points to two schemas', 'ref() trỏ tới hai schema'), detail: L('What CI builds goes into the schema of the pull request. A parent that is neither selected nor present there is read from production.', 'Những gì CI dựng nằm trong schema của pull request. Model cha không được chọn và cũng không có ở đó thì được đọc từ production.'), state: [{ id: 'refs', nodeId: 'models', title: L('Resolved references', 'Tham chiếu sau khi phân giải'), columns: [L('Model', 'Model'), 'ref()', L('reads from', 'đọc từ')], rows: refs.map((entry): Label[] => [entry.model, entry.ref, `${entry.schema}.${entry.ref}`]) }] });
  t.local('models', { status: 'success', title: L('Built and tested', 'Đã dựng và test'), detail: L('Minutes instead of an hour, on real data, and the check turns green.', 'Vài phút thay vì một giờ, trên dữ liệu thật, và bước kiểm tra chuyển xanh.') });
  t.phase(L('After the merge', 'Sau khi merge'));
  t.local('dbt', { status: 'error', title: L('Production fails that night', 'Đêm đó production lỗi'), detail: L('In the empty schema of the pull request `fct_orders` did not exist, so `is_incremental()` was false and CI built it from scratch. The mistake was inside the `{% if is_incremental() %}` block, which ran for the first time in production.', 'Trong schema trống của pull request, `fct_orders` chưa tồn tại, nên `is_incremental()` là false và CI dựng nó từ đầu. Lỗi nằm trong khối `{% if is_incremental() %}`, đoạn lần đầu tiên được chạy là ở production.') });
  t.phase(L('CI, second version', 'CI, phiên bản hai'));
  t.hop('dbt', 'models', { title: L('Clone the incremental models first', 'Clone các model incremental trước'), detail: L('`dbt clone` copies the production table into the schema of the pull request. On warehouses with zero-copy clones this takes seconds and no storage; elsewhere dbt creates a view, which does not help here.', '`dbt clone` chép bảng production vào schema của pull request. Ở những kho hỗ trợ zero-copy clone, việc này chỉ mất vài giây và không tốn dung lượng; ở nơi khác dbt tạo một view, vốn không giúp được gì ở đây.'), state: [codePanel('command', 'dbt', L('The CI steps', 'Các bước CI'), 'ci.sh', ['dbt clone --state prod-artifacts/ \\', '  --select state:modified+,config.materialized:incremental,state:old', 'dbt build --select state:modified+ \\', '  --defer --state prod-artifacts/'])] });
  t.local('models', { status: 'success', title: L('Now CI runs the incremental branch', 'Giờ CI chạy đúng nhánh incremental'), detail: L('The table exists, `is_incremental()` is true, and the mistake fails the pull request instead of the night. A unit test that overrides `is_incremental` finds it even earlier.', 'Bảng đã tồn tại, `is_incremental()` là true, và lỗi làm hỏng pull request thay vì hỏng cả đêm. Một unit test có override `is_incremental` còn phát hiện sớm hơn nữa.') });
  t.phase(undefined);
  return t.build({ ok: true, code: 'ci-gap-closed', summary: L('Slim CI is fast because it builds little. Make sure it builds the code that production will run.', 'Slim CI nhanh vì nó dựng ít. Hãy bảo đảm nó dựng đúng đoạn mã mà production sẽ chạy.') }, { selected: selected.length, deferred: refs.filter((entry) => entry.schema === 'analytics').length });
}
