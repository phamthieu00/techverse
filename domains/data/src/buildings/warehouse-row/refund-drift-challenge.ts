import { L, same, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type ChallengeDefinition, type Trace } from '@techverse/lab-engine';
import { psql } from '../../sim/table';
import { codePanel, dateOf, DBT_LANES, DBT_LINKS, DBT_NODES, millions, PROJECT, type Refund } from './dbt';

/**
 * `fct_orders` joins orders with refunds and filters on the `updated_at` of
 * the order. A refund is a new row in another table and does not touch the
 * order, so an order that left the filter window never hears of its refund.
 * The model is correct on the day it is rebuilt and drifts from then on.
 */
type FixId = 'refresh-once' | 'lookback' | 'nightly-refresh' | 'follow-refunds' | 'more-tests';
type Filter = 'orders' | 'orders-lookback' | 'orders-and-refunds';

/** Day 0 is Sunday 1 March: the last full refresh. The report is read after day 28, and once more four weeks later. */
const NOW = 28;
const LATER = 56;
const ORDERS_PER_DAY = 25;
const LOOKBACK = 7;
const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, index) => from + index);

/** Three years of orders at this speed, against a window from 02:00 to 06:00. */
const FULL_BUILD_MINUTES = Math.round(3 * 365 * 0.28);
const INCREMENTAL_MINUTES = 6;
const START_MINUTE = 120;
const DEADLINE_MINUTE = 360;
const clock = (minute: number) => `${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`;

interface Order {
  order_id: number;
  ordered: number;
  /** Payment moves `updated_at` for the last time. */
  updated: number;
  amount: number;
}

const ORDERS: Order[] = range(1, LATER).flatMap((day) => range(1, ORDERS_PER_DAY).map((index) => {
  const order_id = 7000 + day * 100 + index;
  return { order_id, ordered: day, updated: day + (index % 2), amount: 100_000 + ((order_id * 37) % 90) * 10_000 };
}));

const REFUNDS: Refund[] = ORDERS.filter((order) => order.order_id % 8 === 0).map((order) => ({ order_id: order.order_id, day: order.updated + (order.order_id % 5 === 0 ? 0 : 1 + ((order.order_id * 7) % 26)), amount: order.amount }));
const REFUND_OF = new Map(REFUNDS.map((refund) => [refund.order_id, refund]));

interface FactRow {
  order_id: number;
  ordered: number;
  updated: number;
  net: number;
  refundSeen: number;
}

function sourceRow(order: Order, day: number): FactRow {
  const refund = REFUND_OF.get(order.order_id);
  const refunded = refund !== undefined && refund.day <= day;
  return { order_id: order.order_id, ordered: order.ordered, updated: Math.min(order.updated, day), net: refunded ? order.amount - refund.amount : order.amount, refundSeen: refunded ? refund.day : 0 };
}

const truthAt = (day: number) => ORDERS.filter((order) => order.ordered <= day).map((order) => sourceRow(order, day));
const total = (rows: FactRow[]) => rows.reduce((sum, row) => sum + row.net, 0);

/** The table after the runs of days `from + 1` to `to`, starting from a full build after day `from`. */
function nightly(filter: Filter, from: number, to: number): FactRow[] {
  let table = new Map(truthAt(from).map((row) => [row.order_id, row]));
  for (const day of range(from + 1, to)) {
    const rows = [...table.values()];
    const since = Math.max(0, ...rows.map((row) => row.updated)) - (filter === 'orders-lookback' ? LOOKBACK : 0);
    const refundsSince = Math.max(0, ...rows.map((row) => row.refundSeen));
    const selected = truthAt(day).filter((row) => row.updated > since || (filter === 'orders-and-refunds' && row.refundSeen > refundsSince));
    table = new Map([...table, ...selected.map((row): [number, FactRow] => [row.order_id, row])]);
  }
  return [...table.values()];
}

const FILTER_SQL: Record<Filter, string[]> = {
  orders: ['where o.updated_at > (select max(updated_at) from analytics.fct_orders)'],
  'orders-lookback': [`where o.updated_at > (select max(updated_at) - interval '${LOOKBACK} days' from analytics.fct_orders)`],
  'orders-and-refunds': ['where o.updated_at > (select max(updated_at) from analytics.fct_orders)', '   or r.refunded_at > (select max(refunded_at) from analytics.fct_orders)'],
};
const modelLines = (filter: Filter) => ['select o.order_id, o.ordered_at, o.updated_at, r.refunded_at,', '       o.amount - coalesce(r.amount, 0) as net_amount', 'from analytics.stg_orders o', 'left join analytics.stg_refunds r on r.order_id = o.order_id', ...FILTER_SQL[filter]];

const FIX_FILTER: Record<FixId, Filter> = { 'refresh-once': 'orders', lookback: 'orders-lookback', 'nightly-refresh': 'orders', 'follow-refunds': 'orders-and-refunds', 'more-tests': 'orders' };
const FIX_STEP: Record<FixId, { title: LocalizedText; detail: LocalizedText }> = {
  'refresh-once': { title: same('dbt run --full-refresh --select fct_orders+'), detail: L('Run once, by hand, this weekend.', 'Chạy một lần, bằng tay, cuối tuần này.') },
  lookback: { title: L(`A lookback of ${LOOKBACK} days, and one full refresh`, `Lookback ${LOOKBACK} ngày, và một lần full refresh`), detail: L('The filter now starts a week before the newest order.', 'Bộ lọc giờ bắt đầu từ một tuần trước đơn hàng mới nhất.') },
  'nightly-refresh': { title: L('--full-refresh every night', '--full-refresh mỗi đêm'), detail: L('Nothing is left to chance.', 'Không để gì cho may rủi.') },
  'follow-refunds': { title: L('A second condition, and one full refresh', 'Thêm điều kiện thứ hai, và một lần full refresh'), detail: L('The filter now also selects orders with a refund that the table has not seen.', 'Bộ lọc giờ chọn cả những đơn có khoản hoàn tiền mà bảng chưa thấy.') },
  'more-tests': { title: L('Three more tests on fct_orders', 'Thêm ba test trên fct_orders'), detail: L('`not_null` on `ordered_at` and `net_amount`, `relationships` from `order_id` to `stg_orders`.', '`not_null` trên `ordered_at` và `net_amount`, `relationships` từ `order_id` tới `stg_orders`.') },
};

function run(fix?: FixId): Trace {
  const filter = fix ? FIX_FILTER[fix] : 'orders';
  const nightlyFull = fix === 'nightly-refresh';
  const day = fix ? LATER : NOW;
  // The new tests change nothing in the table; every other fix starts with a full build after day 28.
  const table = nightlyFull ? truthAt(day) : !fix || fix === 'more-tests' ? nightly('orders', 0, day) : nightly(filter, NOW, day);
  const truth = truthAt(day);
  const gap = total(table) - total(truth);
  const truthById = new Map(truth.map((row) => [row.order_id, row]));
  const wrong = table.filter((row) => truthById.get(row.order_id)?.net !== row.net).length;
  const done = START_MINUTE + (nightlyFull ? FULL_BUILD_MINUTES : INCREMENTAL_MINUTES);
  const late = done > DEADLINE_MINUTE;
  const t = traceBuilder({ id: fix ? `dbt-refund-drift-${fix}` : 'dbt-refund-drift', title: fix ? L('Four weeks after your change', 'Bốn tuần sau thay đổi của bạn') : L('Four weeks after the last full refresh', 'Bốn tuần sau lần full refresh gần nhất'), nodes: DBT_NODES, links: DBT_LINKS, lanes: DBT_LANES });
  if (fix) {
    t.phase(L('Your change', 'Thay đổi của bạn'));
    t.local('dbt', FIX_STEP[fix]);
  }
  t.phase(L('One night', 'Một đêm'));
  t.hop('raw', 'models', { title: L('Orders and refunds arrive', 'Đơn hàng và hoàn tiền tới'), detail: L('Both tables are loaded completely and on time.', 'Cả hai bảng đều được nạp đầy đủ và đúng giờ.') });
  t.hop('dbt', 'models', { status: late ? 'error' : 'delivered', title: L(`fct_orders is ready at ${clock(done)}`, `fct_orders xong lúc ${clock(done)}`), detail: late ? L(`Three years of orders are read again. The dashboards open at ${clock(DEADLINE_MINUTE)}.`, `Ba năm đơn hàng bị đọc lại. Dashboard mở lúc ${clock(DEADLINE_MINUTE)}.`) : L('The run is short, and it is green.', 'Lượt chạy ngắn, và xanh.'), ...(fix ? { state: [codePanel('sql', 'models', L('Compiled model', 'Model sau khi biên dịch'), 'fct_orders.sql', nightlyFull ? modelLines(filter).slice(0, 4) : modelLines(filter))] } : {}) });
  t.phase(L('In the morning', 'Buổi sáng'));
  t.hop('models', 'reader', {
    status: gap === 0 ? 'success' : 'error',
    title: gap === 0 ? L('Dashboard and ledger agree', 'Dashboard và sổ cái khớp nhau') : L(`The dashboard shows ${millions(gap)} VND too much`, `Dashboard cao hơn thực tế ${millions(gap)} đồng`),
    detail: gap === 0 ? L(`All ${truth.length} orders have the right net amount.`, `Cả ${truth.length} đơn đều có số tiền thực đúng.`) : L(`${wrong} of ${truth.length} orders have the wrong net amount.`, `${wrong} trên ${truth.length} đơn có số tiền thực sai.`),
    state: [{ id: 'gap', nodeId: 'reader', title: L('Net revenue', 'Doanh thu thực'), rows: [{ label: 'fct_orders', value: millions(total(table)) }, { label: L('ledger', 'sổ cái'), value: millions(total(truth)) }, { label: L('difference', 'chênh lệch'), value: millions(gap), changed: gap !== 0 }] }],
  });
  t.phase(undefined);
  const ok = gap === 0 && !late;
  return t.build(
    { ok, code: ok ? 'reconciled' : late ? 'too-late' : 'drifting', summary: ok ? L('The table follows both of its sources.', 'Bảng bám theo cả hai nguồn của nó.') : late ? L('The numbers are right and come after the meeting.', 'Con số đúng nhưng tới sau cuộc họp.') : L('The table drifts away from the ledger, a little more every night.', 'Bảng lệch khỏi sổ cái, mỗi đêm một chút.') },
    { gap, wrong, readyAt: done },
  );
}

// --- Diagnostics, taken on the morning after day 28 ----------------------------------------------------

const today = () => nightly('orders', 0, NOW);

function byWeek(): string {
  const table = today();
  const truth = truthAt(NOW);
  const rows = range(0, 3).map((week) => {
    const inWeek = (row: FactRow) => row.ordered > week * 7 && row.ordered <= (week + 1) * 7;
    const shown = total(table.filter(inWeek));
    const ledger = total(truth.filter(inWeek));
    return [dateOf(week * 7 + 1), shown, ledger, shown - ledger];
  });
  return psql(['week_of', 'fct_orders', 'ledger', 'difference'], rows);
}

function wrongOrders(): string {
  const truth = new Map(truthAt(NOW).map((row) => [row.order_id, row]));
  const rows = today().filter((row) => truth.get(row.order_id)?.net !== row.net).sort((a, b) => b.order_id - a.order_id).slice(0, 6).map((row) => [row.order_id, dateOf(row.ordered), dateOf(row.updated), dateOf(REFUND_OF.get(row.order_id)?.day ?? 0), row.net, truth.get(row.order_id)?.net ?? null]);
  return psql(['order_id', 'ordered_at', 'updated_at', 'refunded_at', 'net_in_fct', 'net_in_ledger'], rows);
}

function refundDelay(): string {
  const buckets: [string, number, number][] = [['same day', 0, 0], ['1-7 days', 1, 7], ['8-14 days', 8, 14], ['15-28 days', 15, 28]];
  const known = REFUNDS.filter((refund) => refund.day <= NOW);
  const delay = (refund: Refund) => refund.day - (ORDERS.find((order) => order.order_id === refund.order_id)?.updated ?? 0);
  return psql(['refunded_after', 'refunds'], buckets.map(([name, from, to]) => [name, known.filter((refund) => delay(refund) >= from && delay(refund) <= to).length]));
}

const FEEDBACK: Record<FixId, LocalizedText> = {
  'refresh-once': L('The report is right on Monday and starts to drift on Tuesday, exactly as it did after the last full refresh. You have repaired the data and kept the machine that breaks it.', 'Báo cáo đúng vào thứ Hai rồi bắt đầu lệch từ thứ Ba, y như sau lần full refresh trước. Bạn đã sửa dữ liệu và giữ nguyên cỗ máy làm hỏng nó.'),
  lookback: L(`Refunds that come within a week are now caught. The later ones are not. A window of 30 days would hide the problem at the price of rereading a month every night, until the first refund after five weeks. The filter is looking at the wrong table.`, `Các khoản hoàn tiền trong vòng một tuần giờ đã bắt được. Những khoản tới muộn hơn thì không. Cửa sổ 30 ngày sẽ che được vấn đề với cái giá là đọc lại cả tháng mỗi đêm, cho tới khoản hoàn tiền đầu tiên sau năm tuần. Bộ lọc đang nhìn nhầm bảng.`),
  'nightly-refresh': L(`Always right, and ${FULL_BUILD_MINUTES} minutes long. The build starts at ${clock(START_MINUTE)} and the dashboards need it at ${clock(DEADLINE_MINUTE)}. This was the reason for making the model incremental. A weekly full refresh on top of a correct filter is a good idea; a nightly one instead of it is not affordable here.`, `Luôn đúng, và dài ${FULL_BUILD_MINUTES} phút. Lượt dựng bắt đầu lúc ${clock(START_MINUTE)} còn dashboard cần nó lúc ${clock(DEADLINE_MINUTE)}. Đây chính là lý do model được chuyển sang incremental. Full refresh hằng tuần cộng với một bộ lọc đúng là ý hay; full refresh hằng đêm để thay cho bộ lọc thì ở đây không kham nổi.`),
  'follow-refunds': L('An order is now selected when either of its two sources has something new. An old order with a fresh refund comes through the filter, and `unique_key` replaces its row. The full refresh repaired the past; the filter keeps it that way.', 'Giờ một đơn được chọn khi một trong hai nguồn của nó có gì mới. Đơn cũ với khoản hoàn tiền mới lọt qua bộ lọc, và `unique_key` thay dòng của nó. Lần full refresh đã sửa quá khứ; bộ lọc giữ cho nó luôn đúng.'),
  'more-tests': L('All of them pass. Every row in the table is well formed: it has a key, a date, an amount and an order in the source. Its amount is simply out of date. Only a test that compares the table with its source can see that.', 'Tất cả đều đạt. Dòng nào trong bảng cũng hợp lệ: có khoá, có ngày, có số tiền và có đơn tương ứng ở nguồn. Chỉ là số tiền đã cũ. Chỉ một test so bảng với nguồn của nó mới thấy được điều này.'),
};

export const refundDriftChallenge: ChallengeDefinition = {
  brief: L(
    `On 1 March the team ran a full refresh of \`fct_orders\`, because finance had found that its net revenue was too high. Afterwards both agreed to the last đồng. Four weeks later finance is back: the dashboard is too high again, by more each week. The nightly \`dbt build\` (dbt Core 1.12) has been green the whole time. The model is incremental with \`unique_key='order_id'\`, joins \`stg_orders\` with \`stg_refunds\`, and has \`unique\` and \`not_null\` tests on its key.`,
    `Ngày 1/3 cả đội chạy một lần full refresh cho \`fct_orders\`, vì phòng tài chính phát hiện doanh thu thực của nó quá cao. Sau đó hai bên khớp tới từng đồng. Bốn tuần sau, tài chính quay lại: dashboard lại cao hơn, và mỗi tuần một nhiều thêm. \`dbt build\` hằng đêm (dbt Core 1.12) vẫn xanh suốt thời gian đó. Model là incremental với \`unique_key='order_id'\`, join \`stg_orders\` với \`stg_refunds\`, và có test \`unique\` cùng \`not_null\` trên khoá.`,
  ),
  objective: L(`Dashboard and ledger agree today and still agree in four weeks, and the nightly build is ready by ${clock(DEADLINE_MINUTE)}.`, `Dashboard và sổ cái khớp nhau hôm nay và bốn tuần nữa vẫn khớp, và lượt dựng hằng đêm xong trước ${clock(DEADLINE_MINUTE)}.`),
  symptom: () => run(),
  diagnostics: [
    { id: 'weeks', label: L('Compare table and ledger week by week', 'So bảng với sổ cái theo từng tuần'), command: "SELECT date_trunc('week', ordered_at)::date AS week_of, sum(f.net_amount) AS fct_orders, sum(l.net_amount) AS ledger, sum(f.net_amount) - sum(l.net_amount) AS difference FROM analytics.fct_orders f JOIN finance.ledger l USING (order_id) GROUP BY 1 ORDER BY 1;", run: byWeek },
    { id: 'results', label: L('Read the results of last night\'s build', 'Đọc kết quả của lượt dựng đêm qua'), command: `jq -r '.results[] | [.status, (.unique_id | split(".")[2])] | @tsv' target/run_results.json`, run: () => [...PROJECT.filter((model) => model.materialized !== 'ephemeral').map((model) => `success\t${model.name}`), 'pass\tunique_fct_orders_order_id', 'pass\tnot_null_fct_orders_order_id'].join('\n') },
    { id: 'compiled', label: L('Read the compiled SQL of the model', 'Đọc SQL đã biên dịch của model'), command: 'cat target/compiled/shop/models/marts/fct_orders.sql', run: () => modelLines('orders').join('\n') },
    { id: 'grain', label: L('Look for duplicate orders', 'Tìm các đơn bị trùng'), command: 'SELECT count(*) AS rows, count(DISTINCT order_id) AS orders FROM analytics.fct_orders;', run: () => { const ids = today().map((row) => row.order_id); return psql(['rows', 'orders'], [[ids.length, new Set(ids).size]]); } },
    { id: 'orders', label: L('List six orders that differ', 'Liệt kê sáu đơn bị lệch'), command: 'SELECT o.order_id, o.ordered_at::date, o.updated_at::date, r.refunded_at::date, f.net_amount AS net_in_fct, l.net_amount AS net_in_ledger FROM analytics.fct_orders f JOIN finance.ledger l USING (order_id) JOIN raw.orders o USING (order_id) LEFT JOIN raw.refunds r USING (order_id) WHERE f.net_amount <> l.net_amount ORDER BY order_id DESC LIMIT 6;', run: wrongOrders },
    { id: 'delay', label: L('How long after the last change of the order does a refund come?', 'Khoản hoàn tiền tới bao lâu sau lần thay đổi cuối của đơn?'), command: "SELECT CASE WHEN d = 0 THEN 'same day' WHEN d <= 7 THEN '1-7 days' WHEN d <= 14 THEN '8-14 days' ELSE '15-28 days' END AS refunded_after, count(*) AS refunds FROM (SELECT r.refunded_at::date - o.updated_at::date AS d FROM raw.refunds r JOIN raw.orders o USING (order_id)) s GROUP BY 1 ORDER BY min(d);", run: refundDelay },
  ],
  fixes: [
    { id: 'refresh-once', label: L('Run `dbt run --full-refresh --select fct_orders+` once more', 'Chạy lại `dbt run --full-refresh --select fct_orders+` một lần nữa') },
    { id: 'lookback', label: L(`Subtract a ${LOOKBACK}-day lookback in the filter on \`o.updated_at\`, then refresh once`, `Trừ đi lookback ${LOOKBACK} ngày trong bộ lọc trên \`o.updated_at\`, rồi refresh một lần`) },
    { id: 'more-tests', label: L('Add two `not_null` tests and a `relationships` test to the model', 'Thêm hai test `not_null` và một test `relationships` cho model') },
    { id: 'follow-refunds', label: L('Also select orders whose `r.refunded_at` is newer than the newest in the table, then refresh once', 'Chọn thêm các đơn có `r.refunded_at` mới hơn giá trị mới nhất trong bảng, rồi refresh một lần') },
    { id: 'nightly-refresh', label: L('Pass `--full-refresh` in the nightly job', 'Thêm `--full-refresh` vào job hằng đêm') },
  ],
  attempt(fixId) {
    const known = (Object.keys(FEEDBACK) as FixId[]).find((id) => id === fixId);
    const trace = run(known);
    return { solved: trace.outcome.ok, trace, feedback: known ? FEEDBACK[known] : L('Nothing changed.', 'Không có gì thay đổi.') };
  },
  hints: [
    L('A full refresh made everything right, and only time made it wrong again. So the SELECT is correct when it sees all rows. What does it not see on an ordinary night?', 'Full refresh làm mọi thứ đúng, và chỉ thời gian làm nó sai lại. Vậy câu SELECT đúng khi nó thấy mọi dòng. Vào một đêm bình thường, nó không thấy gì?'),
    L('Take one order that differs and put three dates side by side: when the order last changed, when it was refunded, and what the filter compares.', 'Lấy một đơn bị lệch và đặt ba mốc cạnh nhau: đơn thay đổi lần cuối khi nào, hoàn tiền khi nào, và bộ lọc so sánh cái gì.'),
    L('The model has two sources and the filter watches one. A refund does not change the order row.', 'Model có hai nguồn mà bộ lọc chỉ canh một. Một khoản hoàn tiền không làm thay đổi dòng của đơn hàng.'),
  ],
  solution: L(
    'The incremental filter compared only `o.updated_at`. A refund is a new row in `raw.refunds`; the order itself does not change, so its `updated_at` stays old and the order never comes through the filter again. Refunds on the same day were caught by luck. The table was right after each full refresh and lost a few refunds every night after it, which is why no run failed and no test on the rows complained. **In an incremental model that joins, every input that can change needs its place in the filter.** Then protect the model in two ways. Add a singular test that compares the totals of the table with those of the source for the last 90 days, since that is the only kind of test that sees a missing change. And schedule a full refresh as often as you can afford it, for the changes nobody thought of, such as rows deleted in the source.',
    'Bộ lọc incremental chỉ so `o.updated_at`. Một khoản hoàn tiền là một dòng mới trong `raw.refunds`; bản thân đơn hàng không đổi, nên `updated_at` của nó vẫn cũ và đơn đó không bao giờ lọt qua bộ lọc nữa. Các khoản hoàn trong cùng ngày bắt được là nhờ may mắn. Bảng đúng sau mỗi lần full refresh rồi mỗi đêm mất thêm vài khoản hoàn tiền, vì thế không lượt chạy nào lỗi và không test nào trên từng dòng lên tiếng. **Trong một model incremental có join, mọi đầu vào có thể thay đổi đều phải có mặt trong bộ lọc.** Sau đó hãy bảo vệ model theo hai cách. Thêm một singular test so tổng của bảng với tổng của nguồn trong 90 ngày gần nhất, vì chỉ loại test này mới thấy được một thay đổi bị bỏ sót. Và lên lịch full refresh thường xuyên ở mức bạn kham được, dành cho những thay đổi không ai nghĩ tới, như các dòng bị xoá ở nguồn.',
  ),
};
