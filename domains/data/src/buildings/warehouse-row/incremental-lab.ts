import { L, same } from '@techverse/i18n';
import { traceBuilder, type Label, type LabCheckResult, type LabConfig, type LabDefinition, type Trace } from '@techverse/lab-engine';
import { codePanel, dateOf, DBT_LANES, DBT_LINKS, DBT_NODES, HISTORY_DAYS, isSunday, millions, NIGHTS, READS_PER_DAY, runNights, sourceAt, sourceOrders, type FilterColumn, type Materialization, type Plan } from './dbt';

/** Days of source data that two weeks may read. A nightly rebuild needs four times as much. */
const READ_BUDGET = 2_500;
/** What a morning's revenue may differ from the source, in percent. */
const TOLERANCE = 0.5;

function modelSql(plan: Plan): string[] {
  if (plan.materialized !== 'incremental') return [`{{ config(materialized='${plan.materialized}') }}`, '', "select * from {{ ref('stg_orders') }}"];
  const column = plan.filter === 'ordered' ? 'ordered_at' : 'updated_at';
  return [
    '{{ config(',
    "    materialized='incremental'" + (plan.uniqueKey ? ',' : ''),
    ...(plan.uniqueKey ? ["    unique_key='order_id'"] : []),
    ') }}',
    '',
    "select * from {{ ref('stg_orders') }}",
    '{% if is_incremental() %}',
    `where ${column} > (select max(${column})${plan.lookback > 0 ? ` - interval '${plan.lookback} days'` : ''} from {{ this }})`,
    '{% endif %}',
  ];
}

const signed = (value: number) => `${value > 0 ? '+' : value < 0 ? '-' : ''}${Math.abs(value).toFixed(2)}%`;

function simulate(plan: Plan): Trace {
  const nights = runNights(plan);
  const last = nights[nights.length - 1];
  const off = (night: (typeof nights)[number]) => ((night.shown - night.truth) / night.truth) * 100;
  const worst = nights.reduce((a, b) => (Math.abs(off(b)) > Math.abs(off(a)) ? b : a));
  const read = nights.reduce((sum, night) => sum + night.daysRead, 0);
  const duplicates = Math.max(...nights.map((night) => night.duplicates));
  const source = new Set(sourceAt(sourceOrders(), NIGHTS).map((row) => row.order_id));
  const ghosts = last.target.filter((row) => !source.has(row.order_id)).length;
  const late = last.target.length - last.duplicates - ghosts;
  const t = traceBuilder({ id: 'dbt-incremental-lab', title: L('Fourteen nights of fct_orders', 'Mười bốn đêm của fct_orders'), nodes: DBT_NODES, links: DBT_LINKS, lanes: DBT_LANES });

  t.phase(L('The model', 'Model'));
  t.local('dbt', { title: L('What you deploy', 'Bản bạn triển khai'), detail: plan.materialized === 'incremental' ? (plan.weeklyFullRefresh ? L('The nightly job is `dbt build`. On Sundays it adds `--full-refresh`.', 'Job hằng đêm là `dbt build`. Chủ nhật thêm `--full-refresh`.') : L('The nightly job is `dbt build`, every night the same.', 'Job hằng đêm là `dbt build`, đêm nào cũng như nhau.')) : L('The filter, the key and the refresh day only matter for an incremental model.', 'Bộ lọc, khoá và ngày refresh chỉ có ý nghĩa với model incremental.'), state: [codePanel('model', 'dbt', L('The model', 'Model'), 'models/marts/fct_orders.sql', modelSql(plan))] });
  t.hop('dbt', 'models', { title: L('Night 1 builds everything', 'Đêm 1 dựng toàn bộ'), detail: L(`Two years of history, ${HISTORY_DAYS} days, are read once in any case.`, `Dù thế nào thì hai năm lịch sử, ${HISTORY_DAYS} ngày, cũng được đọc một lần.`) });

  t.phase(L('Two weeks', 'Hai tuần'));
  t.hop('raw', 'models', {
    status: duplicates > 0 || Math.abs(off(worst)) > TOLERANCE ? 'error' : 'delivered',
    title: L(`Worst morning: ${signed(off(worst))}`, `Buổi sáng tệ nhất: ${signed(off(worst))}`),
    detail: L('Every morning the table is compared with the source as it is at that moment.', 'Mỗi sáng, bảng được so với nguồn tại đúng thời điểm đó.'),
    state: [
      {
        id: 'nights',
        nodeId: 'models',
        title: L('Night by night', 'Từng đêm'),
        columns: [L('night of', 'đêm'), L('run', 'lượt chạy'), L('rows selected', 'dòng được chọn'), L('table', 'bảng'), L('source', 'nguồn'), L('difference', 'chênh lệch')],
        rows: nights.map((night): Label[] => [`${dateOf(night.day)}${isSunday(night.day) ? ' (Sun)' : ''}`, plan.materialized === 'view' ? 'view' : night.full ? L('full', 'toàn bộ') : 'incremental', String(night.selected), millions(night.shown), millions(night.truth), signed(off(night))]),
      },
    ],
  });
  t.local('models', {
    status: duplicates > 0 ? 'error' : 'success',
    title: duplicates > 0 ? L(`Up to ${duplicates} duplicate rows`, `Có lúc trùng tới ${duplicates} dòng`) : L('One row per order', 'Mỗi đơn hàng một dòng'),
    detail: duplicates > 0 ? L('A changed order, or one read again by the lookback, was inserted beside its older version. A `unique` test on `order_id` would fail.', 'Một đơn đã thay đổi, hoặc được lookback đọc lại, đã được chèn thêm bên cạnh phiên bản cũ. Test `unique` trên `order_id` sẽ thất bại.') : L('A `unique` test on `order_id` passes. That says nothing about rows that are missing.', 'Test `unique` trên `order_id` đạt. Điều đó không nói gì về những dòng còn thiếu.'),
  });

  t.phase(L(`Morning after ${dateOf(NIGHTS)}`, `Buổi sáng sau ${dateOf(NIGHTS)}`));
  const exact = last.shown === last.truth && last.rows === source.size;
  t.hop('models', 'reader', {
    status: exact ? 'success' : 'error',
    title: exact ? L('Table and source are equal', 'Bảng và nguồn bằng nhau') : L('Table and source are not equal', 'Bảng và nguồn không bằng nhau'),
    detail: L(`Of ${source.size} orders in the source, ${late} are in the table. ${ghosts} orders in the table no longer exist in the source.`, `Trong ${source.size} đơn ở nguồn, có ${late} đơn trong bảng. ${ghosts} đơn trong bảng không còn tồn tại ở nguồn.`),
  });
  t.local('dbt', {
    status: read <= READ_BUDGET ? 'success' : 'error',
    title: L(`${read} days of data read`, `Đã đọc ${read} ngày dữ liệu`),
    detail: plan.materialized === 'view' ? L(`A view stores nothing. Each of the ${READS_PER_DAY} dashboard queries a day computes two years again.`, `View không lưu gì. Mỗi query trong ${READS_PER_DAY} query dashboard mỗi ngày lại tính lại hai năm.`) : L(`${nights.filter((night) => night.full).length} full builds and ${nights.filter((night) => !night.full).length} incremental runs. The budget is ${READ_BUDGET}.`, `${nights.filter((night) => night.full).length} lần dựng toàn bộ và ${nights.filter((night) => !night.full).length} lượt incremental. Ngân sách là ${READ_BUDGET}.`),
  });
  t.phase(undefined);
  const close = Math.abs(off(worst)) <= TOLERANCE;
  const ok = close && duplicates === 0 && exact && read <= READ_BUDGET;
  return t.build(
    {
      ok,
      code: duplicates > 0 ? 'duplicates' : !close ? 'drifted' : !exact ? 'never-repaired' : read > READ_BUDGET ? 'too-expensive' : 'faithful',
      summary: ok ? L('The table follows its source, repairs itself every week and costs a quarter of a nightly rebuild.', 'Bảng bám sát nguồn, tự sửa mỗi tuần và chỉ tốn một phần tư so với dựng lại hằng đêm.') : duplicates > 0 ? L('Orders are counted more than once.', 'Có đơn hàng bị đếm nhiều lần.') : !close ? L('The table drifts away from its source, and every run is green.', 'Bảng lệch dần khỏi nguồn, trong khi lượt chạy nào cũng xanh.') : !exact ? L('Something in the table is wrong and will stay wrong.', 'Có thứ trong bảng đang sai và sẽ sai mãi.') : L('The numbers are right and the bill is not.', 'Con số thì đúng, hoá đơn thì không.'),
    },
    { worst: Number(Math.abs(off(worst)).toFixed(2)), duplicates, exact, read, ghosts },
  );
}

const pick = <T extends string>(value: unknown, options: readonly T[], fallback: T): T => options.find((option) => option === value) ?? fallback;

export const incrementalLab: LabDefinition = {
  driver: 'frontend-simulation',
  goal: L('Configure one dbt model so that it stays equal to its source for two weeks without reading two years of orders every night.', 'Cấu hình một model dbt sao cho nó luôn bằng nguồn suốt hai tuần mà không phải đọc hai năm đơn hàng mỗi đêm.'),
  brief: L(
    `\`fct_orders\` is built every night from \`stg_orders\`. The source behaves like a real one. Orders change after they were placed: a refund sets \`amount\` to 0 and moves \`updated_at\`. One market stall works offline and syncs its orders **two days late**, with their original timestamps. And now and then a cashier's test order is deleted from the source, which leaves no trace. The warehouse charges for data read: at most ${READ_BUDGET} days of orders in two weeks, where one full build reads about ${HISTORY_DAYS}. Dashboards query the model ${READS_PER_DAY} times a day.`,
    `\`fct_orders\` được dựng mỗi đêm từ \`stg_orders\`. Nguồn cư xử như ngoài đời thật. Đơn hàng thay đổi sau khi đặt: hoàn tiền sẽ đưa \`amount\` về 0 và dời \`updated_at\`. Một quầy ngoài chợ làm việc offline và đồng bộ đơn **trễ hai ngày**, giữ nguyên thời gian gốc. Và thỉnh thoảng một đơn thử của thu ngân bị xoá khỏi nguồn mà không để lại dấu vết. Kho dữ liệu tính tiền theo lượng dữ liệu đọc: tối đa ${READ_BUDGET} ngày đơn hàng trong hai tuần, trong khi một lần dựng toàn bộ đọc khoảng ${HISTORY_DAYS}. Dashboard query model này ${READS_PER_DAY} lần mỗi ngày.`,
  ),
  params: [
    { id: 'materialized', kind: 'select', label: L('Materialization', 'Materialization'), options: ['view', 'table', 'incremental'].map((value) => ({ value, label: same(value) })), default: 'incremental' },
    { id: 'filter', kind: 'select', label: L('Column in the incremental filter', 'Cột trong bộ lọc incremental'), options: [{ value: 'ordered', label: same('ordered_at') }, { value: 'updated', label: same('updated_at') }], default: 'ordered' },
    { id: 'lookback', kind: 'select', label: L('Lookback', 'Lookback'), options: [{ value: '0', label: L('none', 'không') }, { value: '1', label: L('1 day', '1 ngày') }, { value: '3', label: L('3 days', '3 ngày') }, { value: '90', label: L('90 days', '90 ngày') }], default: '0' },
    { id: 'uniqueKey', kind: 'toggle', label: same("unique_key='order_id'"), default: false },
    { id: 'weeklyFullRefresh', kind: 'toggle', label: L('Full refresh every Sunday night', 'Full refresh mỗi tối Chủ nhật'), default: false },
  ],
  simulate(config: LabConfig) {
    return simulate({
      materialized: pick<Materialization>(config.materialized, ['view', 'table', 'incremental'], 'incremental'),
      filter: pick<FilterColumn>(config.filter, ['ordered', 'updated'], 'ordered'),
      lookback: Number(pick(config.lookback, ['0', '1', '3', '90'], '0')),
      uniqueKey: config.uniqueKey === true,
      weeklyFullRefresh: config.weeklyFullRefresh === true,
    });
  },
  evaluate(trace): LabCheckResult[] {
    const facts = trace.facts ?? {};
    return [
      { id: 'grain', label: L('Never more than one row per order', 'Không bao giờ có hơn một dòng cho mỗi đơn'), passed: facts.duplicates === 0, detail: L(`${String(facts.duplicates)} duplicates`, `${String(facts.duplicates)} dòng trùng`) },
      { id: 'mornings', label: L(`Revenue is within ${TOLERANCE}% of the source every morning`, `Sáng nào doanh thu cũng lệch không quá ${TOLERANCE}% so với nguồn`), passed: Number(facts.worst) <= TOLERANCE, detail: same(`${String(facts.worst)}%`) },
      { id: 'exact', label: L('After two weeks, table and source hold exactly the same orders', 'Sau hai tuần, bảng và nguồn chứa đúng những đơn hàng như nhau'), passed: facts.exact === true, detail: L(`${String(facts.ghosts)} deleted orders remain`, `còn ${String(facts.ghosts)} đơn đã bị xoá`) },
      { id: 'cost', label: L(`At most ${READ_BUDGET} days of data are read`, `Đọc tối đa ${READ_BUDGET} ngày dữ liệu`), passed: Number(facts.read) <= READ_BUDGET, detail: same(String(facts.read)) },
    ];
  },
};
