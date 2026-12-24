import { L, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type ChallengeDefinition, type StatePanel, type Trace, type TraceLink, type TraceNode } from '@techverse/lab-engine';
import { psql, vnd } from '../../sim/table';

/**
 * The revenue dashboard disagrees with finance. Orders are stamped in UTC, the
 * job truncates them to a date with its session in UTC, and finance closes the
 * day at midnight in Hanoi (UTC+7). Every candidate fix is applied to the
 * pipeline configuration and the whole backfill is simulated again.
 */

interface Order {
  order_id: number;
  /** UTC, `YYYY-MM-DD HH:MM`, always in March 2026. */
  created_at: string;
  amount: number;
}

const ORDERS: Order[] = [
  { order_id: 2001, created_at: '2026-03-12 18:40', amount: 320000 },
  { order_id: 2002, created_at: '2026-03-12 23:15', amount: 145000 },
  { order_id: 2003, created_at: '2026-03-13 02:30', amount: 510000 },
  { order_id: 2004, created_at: '2026-03-13 06:05', amount: 280000 },
  { order_id: 2005, created_at: '2026-03-13 11:50', amount: 199000 },
  { order_id: 2006, created_at: '2026-03-13 15:20', amount: 430000 },
  { order_id: 2007, created_at: '2026-03-13 17:45', amount: 260000 },
  { order_id: 2008, created_at: '2026-03-13 21:10', amount: 615000 },
  { order_id: 2009, created_at: '2026-03-14 01:25', amount: 175000 },
  { order_id: 2010, created_at: '2026-03-14 04:40', amount: 390000 },
  { order_id: 2011, created_at: '2026-03-14 09:55', amount: 220000 },
  { order_id: 2012, created_at: '2026-03-14 13:30', amount: 845000 },
  { order_id: 2013, created_at: '2026-03-14 16:50', amount: 130000 },
  { order_id: 2014, created_at: '2026-03-14 18:05', amount: 470000 },
  { order_id: 2015, created_at: '2026-03-14 22:35', amount: 300000 },
  { order_id: 2016, created_at: '2026-03-15 03:15', amount: 255000 },
  { order_id: 2017, created_at: '2026-03-15 08:00', amount: 540000 },
  { order_id: 2018, created_at: '2026-03-15 12:45', amount: 360000 },
  { order_id: 2019, created_at: '2026-03-15 16:30', amount: 185000 },
];

const DAYS = ['2026-03-13', '2026-03-14', '2026-03-15'];
const OFFSET_MINUTES = 7 * 60;
const ZONE = 'Asia/Ho_Chi_Minh';

// Timestamps are all in March 2026, so minutes since 1 March 00:00 is enough arithmetic.
const minutes = (stamp: string) => {
  const day = Number(stamp.slice(8, 10));
  const hour = Number(stamp.slice(11, 13));
  const minute = Number(stamp.slice(14, 16));
  return ((day - 1) * 24 + hour) * 60 + minute;
};
const pad = (value: number) => String(value).padStart(2, '0');
const stamp = (total: number) => `2026-03-${pad(Math.floor(total / 1440) + 1)} ${pad(Math.floor((total % 1440) / 60))}:${pad(total % 60)}`;

/** `created_at::date` with the session in UTC. */
const utcDate = (order: Order) => order.created_at.slice(0, 10);
/** `(created_at AT TIME ZONE 'Asia/Ho_Chi_Minh')::date`. */
const localDate = (order: Order) => stamp(minutes(order.created_at) + OFFSET_MINUTES).slice(0, 10);

interface PipelineConfig {
  /** Run windows start at midnight UTC, or at midnight in Hanoi (17:00 UTC the day before). */
  window: 'utc' | 'local';
  orderDate: 'utc' | 'local';
  distinct: boolean;
  /** `plain` groups by order_date; `tz` wraps it in AT TIME ZONE in the dashboard query. */
  dashboard: 'plain' | 'tz';
}

const BROKEN: PipelineConfig = { window: 'utc', orderDate: 'utc', distinct: false, dashboard: 'plain' };

const FIX_CONFIGS: Record<string, PipelineConfig> = {
  rerun: BROKEN,
  distinct: { ...BROKEN, distinct: true },
  'shift-window': { ...BROKEN, window: 'local' },
  'dashboard-tz': { ...BROKEN, dashboard: 'tz' },
  'local-date': { ...BROKEN, orderDate: 'local' },
};

interface FactRow {
  order_id: number;
  created_at: string;
  amount: number;
  order_date: string;
}

interface RunLog {
  day: string;
  start: string;
  end: string;
  extracted: number;
  inSource: number;
}

interface PipelineState {
  fact: FactRow[];
  runs: RunLog[];
  dashboard: Map<string, { orders: number; revenue: number }>;
  ledger: Map<string, { orders: number; revenue: number }>;
}

function windows(config: PipelineConfig): { day: string; start: string; end: string }[] {
  // The backfill covers every run whose window touches 13–15 March in Hanoi.
  const runDays = config.window === 'utc' ? ['2026-03-12', ...DAYS] : DAYS;
  return runDays.map((day) => {
    const midnight = minutes(`${day} 00:00`) - (config.window === 'local' ? OFFSET_MINUTES : 0);
    return { day, start: stamp(midnight), end: stamp(midnight + 1440) };
  });
}

function totalsBy(rows: { day: string; amount: number }[]): Map<string, { orders: number; revenue: number }> {
  const totals = new Map<string, { orders: number; revenue: number }>();
  for (const row of rows) {
    const entry = totals.get(row.day) ?? { orders: 0, revenue: 0 };
    totals.set(row.day, { orders: entry.orders + 1, revenue: entry.revenue + row.amount });
  }
  return totals;
}

function runPipeline(config: PipelineConfig): PipelineState {
  let fact: FactRow[] = [];
  const runs: RunLog[] = [];
  for (const window of windows(config)) {
    const extracted = ORDERS.filter((order) => order.created_at >= window.start && order.created_at < window.end);
    const transformed = extracted.map((order) => ({ ...order, order_date: config.orderDate === 'local' ? localDate(order) : utcDate(order) }));
    const batch = config.distinct ? transformed.filter((row, index) => transformed.findIndex((other) => JSON.stringify(other) === JSON.stringify(row)) === index) : transformed;
    // MERGE on order_id.
    fact = [...fact.filter((row) => !batch.some((incoming) => incoming.order_id === row.order_id)), ...batch].sort((a, b) => a.order_id - b.order_id);
    runs.push({ ...window, extracted: extracted.length, inSource: ORDERS.filter((order) => order.created_at >= window.start && order.created_at < window.end).length });
  }
  // `(order_date AT TIME ZONE 'Asia/Ho_Chi_Minh')::date`: the DATE is cast to timestamptz at midnight in
  // the session zone (UTC), shown as 07:00 Hanoi wall time, and truncated back to the same date.
  const bucket = (row: FactRow) => (config.dashboard === 'tz' ? stamp(minutes(`${row.order_date} 00:00`) + OFFSET_MINUTES).slice(0, 10) : row.order_date);
  const dashboard = totalsBy(fact.map((row) => ({ day: bucket(row), amount: row.amount })));
  const ledger = totalsBy(ORDERS.map((order) => ({ day: localDate(order), amount: order.amount })));
  return { fact, runs, dashboard, ledger };
}

const empty = { orders: 0, revenue: 0 };
const dashboardDay = (state: PipelineState, day: string) => state.dashboard.get(day) ?? empty;
const ledgerDay = (state: PipelineState, day: string) => state.ledger.get(day) ?? empty;
const matches = (state: PipelineState) =>
  DAYS.every((day) => dashboardDay(state, day).orders === ledgerDay(state, day).orders && dashboardDay(state, day).revenue === ledgerDay(state, day).revenue);

// --- Trace --------------------------------------------------------------------------------

const NODES: TraceNode[] = [
  { id: 'source', kind: 'database', label: L('Orders database', 'CSDL đơn hàng'), caption: 'created_at timestamptz', position: { x: 0, y: 100 } },
  { id: 'job', kind: 'stage', label: L('Daily job', 'Job hằng ngày'), caption: 'transform/orders.sql', position: { x: 240, y: 100 } },
  { id: 'warehouse', kind: 'database', label: L('Warehouse', 'Kho dữ liệu'), caption: 'analytics.fact_orders', position: { x: 480, y: 100 } },
  { id: 'dashboard', kind: 'client', label: L('Revenue dashboard', 'Dashboard doanh thu'), caption: L('Daily revenue', 'Doanh thu theo ngày'), position: { x: 720, y: 100 } },
  { id: 'finance', kind: 'service', label: L('Finance ledger', 'Sổ cái kế toán'), caption: 'finance.daily_close', position: { x: 720, y: 280 } },
];

const LINKS: TraceLink[] = [
  { id: 'source-job', a: 'source', b: 'job', label: 'extract', logical: true },
  { id: 'job-warehouse', a: 'job', b: 'warehouse', label: 'MERGE', logical: true },
  { id: 'warehouse-dashboard', a: 'warehouse', b: 'dashboard', label: 'SQL', logical: true },
  { id: 'finance-dashboard', a: 'finance', b: 'dashboard', label: L('reconcile', 'đối soát'), logical: true },
];

function reconcilePanel(state: PipelineState): StatePanel {
  return {
    id: 'reconcile',
    nodeId: 'dashboard',
    title: L('Dashboard versus finance', 'Dashboard so với kế toán'),
    columns: [L('day', 'ngày'), 'dashboard', L('finance', 'kế toán'), L('diff', 'chênh lệch')],
    rows: DAYS.map((day) => {
      const shown = dashboardDay(state, day);
      const booked = ledgerDay(state, day);
      return [day, `${shown.orders} · ${vnd(shown.revenue)}`, `${booked.orders} · ${vnd(booked.revenue)}`, vnd(shown.revenue - booked.revenue)];
    }),
  };
}

function simulate(config: PipelineConfig, id: string): { trace: Trace; state: PipelineState } {
  const state = runPipeline(config);
  const t = traceBuilder({ id, title: L('Daily revenue, 13–15 March', 'Doanh thu theo ngày, 13–15/3'), nodes: NODES, links: LINKS, lanes: ['source', 'job', 'warehouse', 'dashboard', 'finance'] });
  for (const run of state.runs) {
    const batch = state.fact.filter((row) => row.created_at >= run.start && row.created_at < run.end);
    t.phase({ en: `Run for ${run.day}`, vi: `Lượt chạy ngày ${run.day}` });
    t.hop('source', 'job', {
      duration: 120,
      title: { en: `${run.extracted} orders`, vi: `${run.extracted} đơn` },
      detail: { en: `Window [${run.start}, ${run.end}) UTC.`, vi: `Cửa sổ [${run.start}, ${run.end}) UTC.` },
    });
    t.hop('job', 'warehouse', {
      duration: 80,
      title: L('MERGE into fact_orders', 'MERGE vào fact_orders'),
      detail: L('Each order is written with the order_date the transform derived for it.', 'Mỗi đơn được ghi kèm order_date mà bước transform đã suy ra cho nó.'),
      state: [
        {
          id: 'batch',
          nodeId: 'warehouse',
          title: L('Rows written by this run', 'Các dòng lượt chạy này ghi'),
          columns: ['order_id', 'created_at (UTC)', 'order_date', 'amount'],
          rows: batch.map((row) => [String(row.order_id), row.created_at, row.order_date, vnd(row.amount)]),
        },
      ],
    });
  }
  const ok = matches(state);
  t.phase(L('Morning reconciliation', 'Đối soát buổi sáng'));
  t.hop('warehouse', 'dashboard', {
    duration: 60,
    title: L('Dashboard query', 'Query của dashboard'),
    detail: L('Revenue and order count per order_date for 13–15 March.', 'Doanh thu và số đơn theo order_date cho ngày 13–15/3.'),
  });
  t.hop('finance', 'dashboard', {
    status: ok ? 'success' : 'error',
    duration: 60,
    title: ok ? L('Numbers agree', 'Số liệu khớp') : L('Numbers disagree', 'Số liệu lệch'),
    detail: L('Finance closes each business day at midnight in Hanoi and books every order on that day.', 'Kế toán chốt mỗi ngày kinh doanh lúc nửa đêm giờ Hà Nội và ghi nhận mọi đơn vào ngày đó.'),
    state: [reconcilePanel(state)],
  });
  const day14 = dashboardDay(state, '2026-03-14');
  const ledger14 = ledgerDay(state, '2026-03-14');
  const trace = t.build(
    {
      ok,
      code: ok ? 'reconciled' : 'mismatch',
      summary: {
        en: `14 March: dashboard ${day14.orders} orders, ${vnd(day14.revenue)} VND; finance ${ledger14.orders} orders, ${vnd(ledger14.revenue)} VND.`,
        vi: `Ngày 14/3: dashboard ${day14.orders} đơn, ${vnd(day14.revenue)} VND; kế toán ${ledger14.orders} đơn, ${vnd(ledger14.revenue)} VND.`,
      },
    },
    { dashboard14: day14.revenue, ledger14: ledger14.revenue, orders14: day14.orders, mismatchedDays: DAYS.filter((day) => dashboardDay(state, day).revenue !== ledgerDay(state, day).revenue).length },
  );
  return { trace, state };
}

// --- Diagnostics --------------------------------------------------------------------------

const broken = () => runPipeline(BROKEN);

function dashboardOutput(): string {
  const state = broken();
  const days = [...state.dashboard.keys()].filter((day) => DAYS.includes(day)).sort();
  return psql(['order_date', 'orders', 'revenue'], days.map((day) => [day, dashboardDay(state, day).orders, dashboardDay(state, day).revenue]));
}

function ledgerOutput(): string {
  const state = broken();
  return psql(['business_day', 'orders', 'revenue'], DAYS.map((day) => [day, ledgerDay(state, day).orders, ledgerDay(state, day).revenue]));
}

function countsOutput(): string {
  const { fact } = broken();
  return psql(['rows', 'orders'], [[fact.length, new Set(fact.map((row) => row.order_id)).size]]);
}

function runLogOutput(): string {
  return psql(['run_day', 'window_start', 'window_end', 'rows_extracted', 'rows_in_source'], broken().runs.map((run) => [run.day, `${run.start}+00`, `${run.end}+00`, run.extracted, run.inSource]));
}

function diffOutput(): string {
  const { fact } = broken();
  const rows = fact
    .map((row) => {
      const order = ORDERS.find((candidate) => candidate.order_id === row.order_id);
      return order ? { row, business: localDate(order) } : undefined;
    })
    .filter((entry): entry is { row: FactRow; business: string } => entry !== undefined && entry.row.order_date !== entry.business);
  return psql(['order_id', 'created_at', 'order_date', 'business_day'], rows.map(({ row, business }) => [row.order_id, `${row.created_at}:00+00`, row.order_date, business]));
}

const TRANSFORM_SQL = `-- transform/orders.sql (connection runs SET TIME ZONE 'UTC')
SELECT order_id,
       created_at,
       created_at::date AS order_date,
       amount
FROM   raw.orders
WHERE  created_at >= {{ data_interval_start }}
  AND  created_at <  {{ data_interval_end }};`;

// --- Challenge ----------------------------------------------------------------------------

const FEEDBACK: Record<string, LocalizedText> = {
  rerun: L(
    'The backfill ran cleanly and produced exactly the same numbers. The job is idempotent and deterministic: re-running it repeats whatever rule it applies, wrong or right.',
    'Lượt backfill chạy trơn tru và cho ra đúng những con số cũ. Job này idempotent và tất định: chạy lại chỉ lặp lại đúng quy tắc nó đang áp dụng, dù đúng hay sai.',
  ),
  distinct: L(
    'Nothing changed: fact_orders has one row per order (see the row and order counts), so DISTINCT has nothing to remove.',
    'Không có gì thay đổi: fact_orders có đúng một dòng cho mỗi đơn (xem số dòng và số đơn), nên DISTINCT chẳng có gì để loại bỏ.',
  ),
  'shift-window': L(
    'The runs now start at 17:00 UTC, and each one carries different orders, but every order still gets `created_at::date` in UTC as its order_date. The dashboard groups by that label, not by the run that loaded the row, so the totals do not move.',
    'Các lượt chạy giờ bắt đầu lúc 17:00 UTC và mỗi lượt mang theo những đơn khác, nhưng mọi đơn vẫn nhận `created_at::date` theo UTC làm order_date. Dashboard nhóm theo nhãn đó chứ không theo lượt chạy đã nạp dòng, nên tổng số không hề đổi.',
  ),
  'dashboard-tz': L(
    'Nothing moved. order_date is a DATE: the time of day was thrown away when the transform truncated created_at. In a UTC session the date becomes midnight UTC, which is 07:00 the same day in Hanoi, so it casts back to the same date. No conversion applied after truncation can tell which orders were placed after midnight in Hanoi.',
    'Không có gì xê dịch. order_date là kiểu DATE: giờ phút đã bị bỏ đi từ lúc bước transform cắt created_at. Trong session UTC, ngày đó trở thành nửa đêm UTC, tức 07:00 cùng ngày ở Hà Nội, nên ép kiểu lại vẫn ra đúng ngày cũ. Không phép chuyển đổi nào áp dụng sau khi đã cắt có thể biết đơn nào được đặt sau nửa đêm giờ Hà Nội.',
  ),
  'local-date': L(
    'Every order now carries the business day finance uses, and after the backfill all three days reconcile exactly.',
    'Mọi đơn giờ mang đúng ngày kinh doanh mà kế toán dùng, và sau khi backfill cả ba ngày đều khớp đến từng đồng.',
  ),
};

export const timezoneChallenge: ChallengeDefinition = {
  brief: L(
    'Finance has closed 14 March and booked its revenue. The revenue dashboard shows a different number for the same day, and 13 and 15 March are off too. The pipeline reported success for every run, and nobody has touched it in weeks.',
    'Kế toán đã chốt sổ ngày 14/3 và ghi nhận doanh thu. Dashboard doanh thu lại hiện một con số khác cho cùng ngày đó, và ngày 13, 15/3 cũng lệch. Pipeline báo thành công ở mọi lượt chạy, và đã nhiều tuần không ai đụng vào nó.',
  ),
  objective: L('Orders and revenue on the dashboard match the finance ledger for 13, 14 and 15 March.', 'Số đơn và doanh thu trên dashboard khớp với sổ cái kế toán cho các ngày 13, 14 và 15/3.'),
  symptom: () => simulate(BROKEN, 'timezone-symptom').trace,
  diagnostics: [
    {
      id: 'dashboard',
      label: L('The dashboard’s query', 'Query của dashboard'),
      command: "SELECT order_date, COUNT(*) AS orders, SUM(amount) AS revenue FROM analytics.fact_orders WHERE order_date BETWEEN '2026-03-13' AND '2026-03-15' GROUP BY order_date ORDER BY order_date;",
      run: dashboardOutput,
    },
    {
      id: 'ledger',
      label: L('Finance’s daily close', 'Sổ chốt ngày của kế toán'),
      command: "SELECT business_day, orders, revenue FROM finance.daily_close WHERE business_day BETWEEN '2026-03-13' AND '2026-03-15' ORDER BY business_day;",
      run: ledgerOutput,
    },
    {
      id: 'counts',
      label: L('Look for duplicate rows', 'Tìm dòng trùng lặp'),
      command: 'SELECT COUNT(*) AS rows, COUNT(DISTINCT order_id) AS orders FROM analytics.fact_orders;',
      run: countsOutput,
    },
    {
      id: 'run-log',
      label: L('Did any run miss rows?', 'Có lượt chạy nào bỏ sót dòng không?'),
      command: 'SELECT run_day, window_start, window_end, rows_extracted, rows_in_source FROM etl.run_log ORDER BY run_day;',
      run: runLogOutput,
    },
    {
      id: 'diff',
      label: L('Orders the two sides put on different days', 'Những đơn mà hai bên xếp vào ngày khác nhau'),
      command: 'SELECT f.order_id, f.created_at, f.order_date, l.business_day FROM analytics.fact_orders f JOIN finance.ledger_lines l USING (order_id) WHERE f.order_date <> l.business_day ORDER BY f.order_id;',
      run: diffOutput,
    },
    { id: 'transform', label: L('The transform step', 'Bước transform'), command: 'cat transform/orders.sql', run: () => TRANSFORM_SQL },
  ],
  fixes: [
    { id: 'rerun', label: L('Backfill 12–15 March with the job as it is', 'Backfill ngày 12–15/3 với job như hiện tại') },
    { id: 'distinct', label: L('Add SELECT DISTINCT to the transform', 'Thêm SELECT DISTINCT vào bước transform') },
    { id: 'shift-window', label: L('Start each run’s window at midnight in Hanoi (17:00 UTC) and backfill', 'Cho cửa sổ mỗi lượt chạy bắt đầu lúc nửa đêm giờ Hà Nội (17:00 UTC) rồi backfill') },
    { id: 'dashboard-tz', label: L(`Group the dashboard by (order_date AT TIME ZONE '${ZONE}')::date`, `Cho dashboard nhóm theo (order_date AT TIME ZONE '${ZONE}')::date`) },
    { id: 'local-date', label: L(`Derive order_date as (created_at AT TIME ZONE '${ZONE}')::date and backfill`, `Suy ra order_date bằng (created_at AT TIME ZONE '${ZONE}')::date rồi backfill`) },
  ],
  attempt(fixId) {
    const config = FIX_CONFIGS[fixId] ?? BROKEN;
    const { trace } = simulate(config, `timezone-${fixId}`);
    return { solved: trace.outcome.ok, trace, feedback: FEEDBACK[fixId] ?? L('Nothing changed.', 'Không có gì thay đổi.') };
  },
  hints: [
    L(
      'Rule out the usual suspects first: are there duplicate rows, and did any run extract fewer rows than the source holds for its window?',
      'Hãy loại trừ những nghi phạm quen thuộc trước: có dòng nào bị trùng không, và có lượt chạy nào extract ít dòng hơn số dòng nguồn đang có trong cửa sổ của nó không?',
    ),
    L(
      'Every order is in the warehouse exactly once; some are simply on a different day. Look at the created_at times of the orders that disagree. What do they have in common?',
      'Mọi đơn đều có trong kho đúng một lần; chỉ là một số đơn nằm ở ngày khác. Hãy nhìn giờ created_at của những đơn bị lệch. Chúng có điểm gì chung?',
    ),
    L(
      'Finance’s day starts at midnight in Hanoi, UTC+7. In which time zone does `created_at::date` cut the day when the session runs in UTC?',
      'Ngày của kế toán bắt đầu lúc nửa đêm giờ Hà Nội, UTC+7. Khi session chạy ở UTC, `created_at::date` cắt ngày theo múi giờ nào?',
    ),
  ],
  solution: L(
    'Orders are stored as UTC instants, and the transform derives `order_date` with `created_at::date` in a session set to UTC. Finance, like the business, counts days from midnight in Hanoi (UTC+7). Every order placed between 00:00 and 07:00 Hanoi time, 17:00–24:00 UTC, is therefore filed under the previous day: orders 2007 and 2008, placed in the early hours of 14 March in Hanoi, sit on 13 March in the warehouse. Nothing was lost or duplicated, which is why re-running, DISTINCT and moving the windows all reproduce the same totals; the dashboard groups by the label, not by the run. Once a timestamp has been truncated to a date, the hour is gone, so the fix belongs where the date is derived: `(created_at AT TIME ZONE \'Asia/Ho_Chi_Minh\')::date`, followed by a backfill of the affected days. Keep the instant in UTC and derive business dates in the business’s own time zone, explicitly, in one place.',
    'Đơn hàng được lưu dưới dạng thời điểm UTC, và bước transform suy ra `order_date` bằng `created_at::date` trong một session đặt múi giờ UTC. Kế toán, cũng như việc kinh doanh, tính ngày từ nửa đêm giờ Hà Nội (UTC+7). Vì vậy mọi đơn đặt trong khoảng 00:00–07:00 giờ Hà Nội, tức 17:00–24:00 UTC, đều bị xếp vào ngày hôm trước: đơn 2007 và 2008, đặt vào rạng sáng 14/3 giờ Hà Nội, lại nằm ở ngày 13/3 trong kho. Không dòng nào bị mất hay bị trùng, nên chạy lại, thêm DISTINCT hay dời cửa sổ đều cho ra đúng những tổng cũ; dashboard nhóm theo nhãn ngày chứ không theo lượt chạy. Một khi timestamp đã bị cắt thành DATE thì giờ phút đã mất, nên phải sửa ở chỗ suy ra ngày: `(created_at AT TIME ZONE \'Asia/Ho_Chi_Minh\')::date`, rồi backfill những ngày bị ảnh hưởng. Hãy giữ thời điểm ở UTC và suy ra ngày kinh doanh theo múi giờ của chính doanh nghiệp, một cách tường minh, ở đúng một chỗ.',
  ),
};

/** Exposed for tests: the reconciliation under any of the candidate fixes. */
export function reconcile(fixId?: string) {
  const state = runPipeline(fixId ? (FIX_CONFIGS[fixId] ?? BROKEN) : BROKEN);
  return DAYS.map((day) => ({ day, dashboard: dashboardDay(state, day), ledger: ledgerDay(state, day) }));
}
