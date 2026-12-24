import { L, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type ChallengeDefinition, type Trace, type TraceBuilder, type TraceLink, type TraceNode } from '@techverse/lab-engine';
import { psql } from '../../sim/table';
import { outputPanel } from '../airflow-windmill/airflow';
import { asValues, rowsPanel } from '../sql-academy/engine';
import { sqlPacket } from '../warehouse-row/warehouse';
import {
  activeByChannel,
  AGREED,
  ANY_ORDER,
  averageDaily,
  customersByActiveDays,
  dailyActive,
  FROM_SEPTEMBER,
  monthlyActive,
  ordersByStatus,
  summedDaily,
  type Definition,
} from './customers';

/**
 * Two dashboards show a different number of active customers for the same
 * month. Marketing adds up daily distinct counts, over any order; finance
 * counts distinct customers with a paid order. Every fix is applied to the
 * modelled dashboards and judged twice: on 3 August, and after the agreed
 * definition changes on 1 September, when only the places that were edited
 * follow it.
 *
 * Simplification: July is the only month in the data, so the September change
 * is shown by restating July.
 */

export type Variant = 'broken' | 'refresh' | 'average' | 'add-filter' | 'copy-sql' | 'semantic';

// --- What each dashboard runs ------------------------------------------------------------------

const PAID = "status = 'paid'";

function dailySql(variant: Variant): string {
  return [
    'SELECT ordered_at::date AS day,',
    '       COUNT(DISTINCT customer_id) AS active_customers',
    'FROM mart.orders',
    ...(variant === 'add-filter' ? [`WHERE ${PAID}`] : []),
    'GROUP BY 1',
  ].join('\n');
}

const chartAggregate = (variant: Variant) => (variant === 'average' ? 'avg' : 'sum');

function marketingFile(variant: Variant): string {
  return [
    '# dashboards/marketing/active_customers.yml',
    'extract:                      # 06:00 daily, into bi.daily_active',
    '  sql: |',
    ...dailySql(variant).split('\n').map((line) => `    ${line}`),
    'chart:',
    '  title: Active customers',
    "  x: date_trunc('month', day)",
    `  y: ${chartAggregate(variant)}(active_customers)`,
  ].join('\n');
}

function monthlySql(definition: Definition): string {
  return [
    "SELECT date_trunc('month', ordered_at)::date AS month,",
    '       COUNT(DISTINCT customer_id) AS active_customers',
    'FROM mart.orders',
    `WHERE ${PAID}`,
    ...(definition.withMarketplace ? [] : ["  AND channel <> 'marketplace'"]),
    'GROUP BY 1;',
  ].join('\n');
}

/** The metric in dbt's model-level spec (dbt v1.12 and later). */
export function metricYaml(definition: Definition): string {
  const filter = definition.withMarketplace
    ? [`        filter: "{{ Dimension('order__status') }} = 'paid'"`]
    : ['        filter: |', "          {{ Dimension('order__status') }} = 'paid'", "          AND {{ Dimension('order__channel') }} <> 'marketplace'"];
  return [
    'models:',
    '  - name: orders',
    '    semantic_model:',
    '      enabled: true',
    '    agg_time_dimension: ordered_at',
    '    columns:',
    '      - name: order_id',
    '        entity: {name: order, type: primary}',
    '      - name: ordered_at',
    '        granularity: day',
    '        dimension: {type: time}',
    '      - name: status',
    '        dimension: {type: categorical}',
    '      - name: channel',
    '        dimension: {type: categorical}',
    '    metrics:',
    '      - name: active_customers',
    '        label: Active customers',
    '        type: simple',
    '        agg: count_distinct',
    '        expr: customer_id',
    ...filter,
  ].join('\n');
}

const MF_QUERY = '$ mf query --metrics active_customers --group-by metric_time__month';

/** The table MetricFlow prints: every column two characters wider than its header. */
function mfTable(value: number): string {
  const [month, metric] = ['METRIC_TIME__MONTH', 'ACTIVE_CUSTOMERS'];
  const [left, right] = [month.length + 2, metric.length + 2];
  return [
    `| ${month.padEnd(left)} | ${metric.padStart(right)} |`,
    `|:${'-'.repeat(left + 1)}|${'-'.repeat(right + 1)}:|`,
    `| ${'2026-07-01'.padEnd(left)} | ${String(value).padStart(right)} |`,
  ].join('\n');
}

// --- What each dashboard shows -------------------------------------------------------------------

type Moment = 'august' | 'september';
const agreedAt = (moment: Moment): Definition => (moment === 'august' ? AGREED : FROM_SEPTEMBER);

function marketingShows(variant: Variant, moment: Moment): number {
  switch (variant) {
    case 'average':
      return averageDaily(ANY_ORDER);
    case 'add-filter':
      return summedDaily(AGREED);
    case 'copy-sql':
      // A copy keeps the definition of the day it was made.
      return monthlyActive(AGREED);
    case 'semantic':
      return monthlyActive(agreedAt(moment));
    default:
      return summedDaily(ANY_ORDER);
  }
}

/** Finance owns the definition: its own query, or the shared metric, is edited when it changes. */
const financeShows = (moment: Moment) => monthlyActive(agreedAt(moment));

interface Verdict {
  now: { marketing: number; finance: number };
  later: { marketing: number; finance: number };
  ok: boolean;
}

export function verdictOf(variant: Variant): Verdict {
  const at = (moment: Moment) => ({ marketing: marketingShows(variant, moment), finance: financeShows(moment) });
  const [now, later] = [at('august'), at('september')];
  return { now, later, ok: now.marketing === now.finance && later.marketing === later.finance };
}

// --- Trace -----------------------------------------------------------------------------------------

function stage(variant: Variant): { nodes: TraceNode[]; links: TraceLink[]; lanes: string[] } {
  const extract: TraceNode = { id: 'extract', kind: 'storage', label: L('Daily extract', 'Bảng trích theo ngày'), caption: 'bi.daily_active', position: { x: 280, y: 0 } };
  const semantic: TraceNode = { id: 'semantic', kind: 'service', label: L('Semantic layer', 'Semantic layer'), caption: 'metric: active_customers', position: { x: 280, y: 120 } };
  const middle = variant === 'semantic' ? [semantic] : variant === 'copy-sql' ? [] : [extract];
  const nodes: TraceNode[] = [
    { id: 'orders', kind: 'database', label: L('Orders', 'Đơn hàng'), caption: 'mart.orders', position: { x: 0, y: 120 } },
    ...middle,
    { id: 'marketing', kind: 'client', label: L('Marketing dashboard', 'Dashboard marketing'), position: { x: 560, y: 0 } },
    { id: 'finance', kind: 'client', label: L('Finance dashboard', 'Dashboard tài chính'), position: { x: 560, y: 240 } },
    { id: 'board', kind: 'user', label: L('Board meeting', 'Họp ban lãnh đạo'), position: { x: 840, y: 120 } },
  ];
  const link = (a: string, b: string): TraceLink => ({ id: `${a}-${b}`, a, b, logical: true });
  const sources =
    variant === 'semantic'
      ? [link('orders', 'semantic'), link('semantic', 'marketing'), link('semantic', 'finance')]
      : variant === 'copy-sql'
        ? [link('orders', 'marketing'), link('orders', 'finance')]
        : [link('orders', 'extract'), link('extract', 'marketing'), link('orders', 'finance')];
  return { nodes, links: [...sources, link('marketing', 'board'), link('finance', 'board')], lanes: ['orders', ...middle.map((node) => node.id), 'marketing', 'finance', 'board'] };
}

function playMarketing(t: TraceBuilder, variant: Variant, moment: Moment): void {
  const shown = marketingShows(variant, moment);
  if (variant === 'copy-sql') {
    t.hop('orders', 'marketing', {
      duration: 30,
      title: { en: `Marketing: ${shown}`, vi: `Marketing: ${shown}` },
      detail:
        moment === 'august'
          ? L('Its own copy of finance’s query, pasted today.', 'Một bản sao riêng của câu query bên tài chính, vừa dán hôm nay.')
          : L('Still the copy from August. Nobody told this file that the definition changed.', 'Vẫn là bản sao từ tháng 8. Không ai báo cho file này rằng định nghĩa đã đổi.'),
      packet: sqlPacket(`marketing-${moment}`, monthlySql(AGREED)),
    });
    return;
  }
  const definition = variant === 'add-filter' ? AGREED : ANY_ORDER;
  const daily = dailyActive(definition);
  t.hop('orders', 'extract', {
    duration: 40,
    title: { en: `${daily.length} rows, one per day`, vi: `${daily.length} dòng, mỗi ngày một dòng` },
    detail: L('Inside one day a customer is counted once. The extract keeps the count and throws the customer ids away.', 'Trong một ngày, mỗi khách được đếm một lần. Bảng trích chỉ giữ lại con số và bỏ hết mã khách hàng.'),
    packet: sqlPacket(`daily-${moment}`, `${dailySql(variant)};`),
    state: [rowsPanel('daily', L('bi.daily_active, first five days', 'bi.daily_active, năm ngày đầu'), ['day', 'active_customers'], daily.slice(0, 5).map((row) => ({ ...row, day: `2026-07-0${String(row.day)}` })), 'extract')],
  });
  t.hop('extract', 'marketing', {
    duration: 30,
    title: { en: `Marketing: ${shown}`, vi: `Marketing: ${shown}` },
    detail:
      variant === 'average'
        ? L('The chart now averages the daily counts. That is the number of customers on a typical day, a different question.', 'Biểu đồ giờ lấy trung bình các số đếm theo ngày. Đó là số khách trong một ngày bình thường, tức một câu hỏi khác.')
        : L('The chart adds the daily counts up to a month. A customer who ordered on five days is in this sum five times.', 'Biểu đồ cộng các số đếm theo ngày thành con số của tháng. Một khách đặt hàng trong năm ngày khác nhau có mặt năm lần trong tổng này.'),
  });
}

function playMoment(t: TraceBuilder, variant: Variant, moment: Moment): void {
  const definition = agreedAt(moment);
  const { marketing, finance } = verdictOf(variant)[moment === 'august' ? 'now' : 'later'];
  if (variant === 'semantic') {
    const channels = activeByChannel(definition);
    const added = channels.reduce((soFar, row) => soFar + Number(row.active_customers), 0);
    t.hop('orders', 'semantic', {
      duration: 40,
      status: 'success',
      title: { en: `One metric, one answer: ${finance}`, vi: `Một metric, một câu trả lời: ${finance}` },
      detail: {
        en: `The metric is a rule, not a stored number: \`COUNT(DISTINCT customer_id)\` is run on the orders for whatever grain the dashboard asks for. By channel the rows add up to ${added}, more than ${finance}, and that is correct: a customer who buys in two channels is active in both.`,
        vi: `Metric là một quy tắc, không phải một con số lưu sẵn: \`COUNT(DISTINCT customer_id)\` được chạy trên chính các đơn hàng, ở đúng grain mà dashboard yêu cầu. Tách theo kênh thì các dòng cộng lại thành ${added}, nhiều hơn ${finance}, và như vậy là đúng: khách mua ở hai kênh thì hoạt động ở cả hai.`,
      },
      state: [
        outputPanel('metric-yaml', 'semantic', 'models/marts/orders.yml', metricYaml(definition), L('The definition', 'Định nghĩa')),
        outputPanel('mf-query', 'semantic', MF_QUERY, mfTable(finance), L('Terminal', 'Terminal')),
        rowsPanel('channels', L('The same metric by channel', 'Vẫn metric đó, theo kênh'), ['channel', 'active_customers'], [...channels, { channel: '(total)', active_customers: finance }], 'semantic'),
      ],
    });
    t.hop('semantic', 'marketing', { duration: 20, title: { en: `Marketing: ${marketing}`, vi: `Marketing: ${marketing}` }, detail: L('The dashboard asks for a metric and a grain. It contains no SQL about customers any more.', 'Dashboard chỉ hỏi một metric và một grain. Trong nó không còn câu SQL nào về khách hàng nữa.') });
    t.hop('semantic', 'finance', { duration: 20, title: { en: `Finance: ${finance}`, vi: `Tài chính: ${finance}` }, detail: L('The same request, so the same number.', 'Cùng một yêu cầu, nên cùng một con số.') });
  } else {
    playMarketing(t, variant, moment);
    t.hop('orders', 'finance', {
      duration: 30,
      title: { en: `Finance: ${finance}`, vi: `Tài chính: ${finance}` },
      detail:
        moment === 'august'
          ? L('Each customer with a paid order counts once in the month, as the metric catalogue says.', 'Mỗi khách có đơn đã thanh toán được đếm một lần trong tháng, đúng như danh mục metric quy định.')
          : L('Finance changed its own query on the day the definition changed.', 'Bên tài chính đã sửa câu query của mình ngay trong ngày định nghĩa thay đổi.'),
      packet: sqlPacket(`finance-${moment}`, monthlySql(definition)),
    });
  }
  const equal = marketing === finance;
  t.hop('marketing', 'board', { duration: 10, title: { en: `“${marketing} active customers in July”`, vi: `“Tháng 7 có ${marketing} khách hàng hoạt động”` }, detail: L('Marketing’s slide.', 'Slide của marketing.') });
  t.hop('finance', 'board', {
    duration: 10,
    status: equal ? 'success' : 'error',
    title: { en: `“${finance} active customers in July”`, vi: `“Tháng 7 có ${finance} khách hàng hoạt động”` },
    detail: equal ? L('The two slides agree.', 'Hai slide khớp nhau.') : L('Same words, same month, different number. The meeting is now about the dashboards.', 'Cùng một cụm từ, cùng một tháng, con số khác nhau. Buổi họp giờ chuyển sang bàn về hai cái dashboard.'),
  });
}

const FIX_NOTE: Record<Exclude<Variant, 'broken'>, LocalizedText> = {
  refresh: L('Both dashboards are refreshed again, one right after the other.', 'Cả hai dashboard được làm mới lại, cái này ngay sau cái kia.'),
  average: L('`y: sum(active_customers)` becomes `y: avg(active_customers)`.', '`y: sum(active_customers)` đổi thành `y: avg(active_customers)`.'),
  'add-filter': L("The daily extract gets `WHERE status = 'paid'` and is rebuilt for July.", "Bảng trích theo ngày có thêm `WHERE status = 'paid'` và được dựng lại cho tháng 7."),
  'copy-sql': L('The extract is dropped. The chart now runs a copy of `dashboards/finance/active_customers.sql`.', 'Bảng trích bị bỏ. Biểu đồ giờ chạy một bản sao của `dashboards/finance/active_customers.sql`.'),
  semantic: L('`active_customers` is defined next to the orders model, and both dashboards drop their own SQL and query the metric.', '`active_customers` được định nghĩa ngay cạnh model đơn hàng, còn cả hai dashboard bỏ SQL riêng và query metric này.'),
};

function build(variant: Variant): Trace {
  const verdict = verdictOf(variant);
  const t = traceBuilder({
    id: `two-dashboards-${variant}`,
    title: variant === 'broken' ? L('Active customers in July, twice', 'Khách hàng hoạt động tháng 7, hai lần') : L('Both dashboards after the fix', 'Hai dashboard sau khi sửa'),
    ...stage(variant),
  });
  if (variant !== 'broken') {
    t.phase(L('The fix', 'Bản sửa'));
    t.local(variant === 'semantic' ? 'semantic' : 'marketing', { duration: 20, title: L('Apply the fix', 'Áp dụng bản sửa'), detail: FIX_NOTE[variant] });
  }
  t.phase(L('Monday 3 August', 'Thứ Hai 3/8'));
  playMoment(t, variant, 'august');
  if (variant !== 'broken') {
    t.phase(L('1 September: marketplace orders stop counting', 'Ngày 1/9: đơn từ marketplace không còn được tính'));
    playMoment(t, variant, 'september');
  }
  const { now, later, ok } = verdict;
  const equalNow = now.marketing === now.finance;
  return t.build(
    {
      ok,
      code: ok ? 'one-definition' : equalNow ? 'drifts-later' : 'disagree',
      summary: ok
        ? { en: `Both show ${now.finance}, and both show ${later.finance} after the definition changes.`, vi: `Cả hai đều hiện ${now.finance}, và cùng hiện ${later.finance} sau khi định nghĩa thay đổi.` }
        : equalNow
          ? { en: `Both show ${now.finance} today. From 1 September marketing shows ${later.marketing} and finance ${later.finance}.`, vi: `Hôm nay cả hai cùng hiện ${now.finance}. Từ 1/9, marketing hiện ${later.marketing} còn tài chính hiện ${later.finance}.` }
          : { en: `Marketing shows ${now.marketing}, finance ${now.finance}.`, vi: `Marketing hiện ${now.marketing}, tài chính hiện ${now.finance}.` },
    },
    { marketing: now.marketing, finance: now.finance, marketingLater: later.marketing, financeLater: later.finance },
  );
}

// --- Diagnostics -------------------------------------------------------------------------------------

const REFRESHES = [
  ['finance/active_customers', '2026-08-03 06:00', '2026-08-02 23:58'],
  ['marketing/active_customers', '2026-08-03 06:00', '2026-08-02 23:58'],
];

const HISTORY = [
  ['2026-04-01', 'finance-bi', 'finance/active_customers: count paid orders only (new definition)'],
  ['2025-11-18', 'growth-bi', 'marketing/active_customers: same query as finance, per day so it loads faster'],
  ['2025-06-09', 'finance-bi', 'finance/active_customers: first version'],
];

const CATALOGUE = `active_customers:
  owner: finance
  definition: customers with at least one paid order in the period
  planned_change:
    from: 2026-09-01
    definition: the same, but marketplace orders do not count
  used_by: [dashboards/finance, dashboards/marketing]
  implemented_in: null        # every dashboard has its own SQL`;

const DAYS_SQL = `SELECT days, COUNT(*) AS customers, days * COUNT(*) AS added_to_sum
FROM (SELECT customer_id, COUNT(DISTINCT ordered_at::date) AS days
      FROM mart.orders
      WHERE ordered_at >= '2026-07-01' AND ordered_at < '2026-08-01'
      GROUP BY 1) AS per_customer
GROUP BY 1 ORDER BY 1`;

const STATUS_SQL = `SELECT status, COUNT(*) AS orders, COUNT(DISTINCT customer_id) AS customers
FROM mart.orders
WHERE ordered_at >= '2026-07-01' AND ordered_at < '2026-08-01'
GROUP BY 1 ORDER BY 2 DESC`;

const table = (columns: string[], rows: Parameters<typeof asValues>[0]) => psql(columns, asValues(rows, columns));

// --- Challenge ----------------------------------------------------------------------------------------

const broken = verdictOf('broken').now;
const july = {
  everOrdered: monthlyActive(ANY_ORDER),
  paidSummed: summedDaily(AGREED),
  average: averageDaily(ANY_ORDER),
};
const unpaidPart = broken.marketing - july.paidSummed;
const repeatPart = july.paidSummed - broken.finance;
const copied = verdictOf('copy-sql').later;
const shared = verdictOf('semantic');

const FEEDBACK: Record<Exclude<Variant, 'broken'>, LocalizedText> = {
  refresh: {
    en: `Still ${broken.marketing} and ${broken.finance}. Both dashboards already read the same orders, refreshed at the same minute. The data is not stale; the two queries ask different questions.`,
    vi: `Vẫn là ${broken.marketing} và ${broken.finance}. Hai dashboard vốn đã đọc cùng những đơn hàng đó, làm mới cùng một phút. Dữ liệu không cũ; chỉ là hai câu query hỏi hai câu hỏi khác nhau.`,
  },
  average: {
    en: `Now marketing shows ${july.average}. An average of daily counts is “customers on a typical day”, which is a legitimate metric with a different name. No aggregate of the daily numbers can bring back the monthly one: whether Monday’s customers are the same people as Tuesday’s was lost when the extract dropped the ids.`,
    vi: `Giờ marketing hiện ${july.average}. Trung bình các số đếm theo ngày là “số khách trong một ngày bình thường”, một metric hợp lệ nhưng phải mang tên khác. Không phép gộp nào trên các con số theo ngày lấy lại được con số của tháng: khách hôm thứ Hai có phải là khách hôm thứ Ba hay không, thông tin đó đã mất khi bảng trích bỏ đi mã khách hàng.`,
  },
  'add-filter': {
    en: `Closer: the filter removes ${unpaidPart}, and marketing now shows ${july.paidSummed}. The remaining ${repeatPart} are not extra customers. They are the same customers on their second, third or later day, added again by \`sum()\`.`,
    vi: `Gần hơn: điều kiện lọc bỏ được ${unpaidPart}, và marketing giờ hiện ${july.paidSummed}. ${repeatPart} còn lại không phải là khách mới. Đó vẫn là những khách ấy, vào ngày mua hàng thứ hai, thứ ba hoặc sau đó nữa, bị \`sum()\` cộng thêm lần nữa.`,
  },
  'copy-sql': {
    en: `Today both show ${broken.finance}, and the board gets one number. But there are now two copies of the rule, as there were in November, and the log shows what happened next: in April finance changed its copy and nobody changed the other. On 1 September it happens again: ${copied.marketing} against ${copied.finance}.`,
    vi: `Hôm nay cả hai cùng hiện ${broken.finance}, và ban lãnh đạo nhận được một con số. Nhưng giờ lại có hai bản sao của cùng một quy tắc, y như hồi tháng 11, và lịch sử commit cho thấy chuyện gì xảy ra sau đó: tháng 4 bên tài chính sửa bản của họ mà không ai sửa bản kia. Ngày 1/9 chuyện lặp lại: ${copied.marketing} so với ${copied.finance}.`,
  },
  semantic: {
    en: `Both dashboards show ${shared.now.finance}, and when the definition changes in one file on 1 September, both move to ${shared.later.finance} together. The metric is counted from the orders at whatever grain is asked for, so monthly, weekly and per-channel charts are all correct as well.`,
    vi: `Cả hai dashboard hiện ${shared.now.finance}, và khi định nghĩa thay đổi trong một file duy nhất vào ngày 1/9, cả hai cùng chuyển sang ${shared.later.finance}. Metric được đếm từ chính các đơn hàng ở đúng grain được hỏi, nên biểu đồ theo tháng, theo tuần hay theo kênh cũng đều đúng.`,
  },
};

const isFix = (id: string): id is Exclude<Variant, 'broken'> => id in FEEDBACK;

export const twoDashboardsChallenge: ChallengeDefinition = {
  brief: {
    en: `Monday 3 August 2026, one hour before the board meeting. Marketing’s dashboard says July had **${broken.marketing}** active customers, finance’s says **${broken.finance}**. Both tiles are titled “Active customers”, both read \`mart.orders\`, and neither team doubts its number. The metric catalogue has one definition, and it is due to change on 1 September, when marketplace orders stop counting.`,
    vi: `Thứ Hai 3/8/2026, một giờ trước buổi họp ban lãnh đạo. Dashboard marketing nói tháng 7 có **${broken.marketing}** khách hàng hoạt động, dashboard tài chính nói **${broken.finance}**. Cả hai ô số đều mang tên “Active customers”, đều đọc từ \`mart.orders\`, và bên nào cũng tin chắc vào con số của mình. Danh mục metric chỉ có một định nghĩa, và định nghĩa đó sẽ thay đổi từ ngày 1/9, khi đơn từ marketplace không còn được tính.`,
  },
  objective: L(
    'Both dashboards show the number that the metric catalogue defines, today and after the definition changes on 1 September, without anyone having to remember to edit two places.',
    'Cả hai dashboard cùng hiện con số đúng theo danh mục metric, hôm nay và cả sau khi định nghĩa thay đổi vào ngày 1/9, mà không ai phải nhớ sửa ở hai nơi.',
  ),
  symptom: () => build('broken'),
  diagnostics: [
    {
      id: 'refresh',
      label: L('When each dashboard was refreshed', 'Mỗi dashboard được làm mới lúc nào'),
      command: 'psql -c "SELECT dashboard, refreshed_at, newest_order FROM bi.refresh_log WHERE refreshed_at >= \'2026-08-03\' ORDER BY 1"',
      run: () => psql(['dashboard', 'refreshed_at', 'newest_order'], REFRESHES),
    },
    { id: 'marketing', label: L('How marketing’s tile is computed', 'Ô số của marketing được tính ra sao'), command: 'cat dashboards/marketing/active_customers.yml', run: () => marketingFile('broken') },
    { id: 'finance', label: L('How finance’s tile is computed', 'Ô số của tài chính được tính ra sao'), command: 'cat dashboards/finance/active_customers.sql', run: () => monthlySql(AGREED) },
    { id: 'days', label: L('On how many days did each July customer order?', 'Mỗi khách trong tháng 7 đặt hàng vào bao nhiêu ngày?'), command: `psql -c "${DAYS_SQL}"`, run: () => table(['days', 'customers', 'added_to_sum'], customersByActiveDays(ANY_ORDER)) },
    { id: 'status', label: L('July’s orders by status', 'Đơn hàng tháng 7 theo trạng thái'), command: `psql -c "${STATUS_SQL}"`, run: () => table(['status', 'orders', 'customers'], ordersByStatus()) },
    { id: 'catalogue', label: L('The agreed definition', 'Định nghĩa đã thống nhất'), command: 'cat docs/metrics/active_customers.yml', run: () => CATALOGUE },
    { id: 'history', label: L('Who changed the two dashboards, and when', 'Ai đã sửa hai dashboard, và khi nào'), command: "git log --date=short --format='%ad  %an  %s' -- dashboards/", run: () => HISTORY.map((entry) => entry.join('  ')).join('\n') },
  ],
  fixes: [
    { id: 'refresh', label: L('Refresh both dashboards again, at the same moment', 'Làm mới lại cả hai dashboard cùng một lúc') },
    { id: 'average', label: L('In marketing’s chart, replace `sum(active_customers)` with `avg(active_customers)`', 'Trong biểu đồ marketing, thay `sum(active_customers)` bằng `avg(active_customers)`') },
    { id: 'add-filter', label: L("Add `WHERE status = 'paid'` to marketing’s daily extract", "Thêm `WHERE status = 'paid'` vào bảng trích theo ngày của marketing") },
    { id: 'copy-sql', label: L('Replace marketing’s extract and chart with a copy of finance’s SQL', 'Thay bảng trích và biểu đồ của marketing bằng một bản sao câu SQL của tài chính') },
    { id: 'semantic', label: L('Define `active_customers` once in the semantic layer, as a distinct count over the orders, and point both dashboards at it', 'Định nghĩa `active_customers` một lần trong semantic layer, dưới dạng đếm distinct trên bảng đơn hàng, rồi cho cả hai dashboard dùng nó') },
  ],
  attempt(fixId) {
    const variant: Variant = isFix(fixId) ? fixId : 'broken';
    const trace = build(variant);
    return { solved: trace.outcome.ok, trace, feedback: isFix(fixId) ? FEEDBACK[fixId] : L('Nothing changed.', 'Không có gì thay đổi.') };
  },
  hints: [
    {
      en: `Only ${july.everOrdered} different customers placed any order at all in July. How can ${broken.marketing} of them have been active? Look at how many days each customer ordered on.`,
      vi: `Cả tháng 7 chỉ có ${july.everOrdered} khách khác nhau từng đặt đơn. Làm sao có thể có tới ${broken.marketing} khách hoạt động? Hãy xem mỗi khách đặt hàng vào bao nhiêu ngày.`,
    },
    L(
      'There are two differences between the queries, not one: which orders count, and when the distinct count is taken. A fix that handles only one of them leaves a gap.',
      'Hai câu query khác nhau ở hai điểm chứ không phải một: đơn nào được tính, và phép đếm distinct diễn ra lúc nào. Bản sửa chỉ xử lý một điểm thì vẫn còn chênh lệch.',
    ),
    L(
      'Read the commit history from the bottom up. The two dashboards once ran the same query. What will keep them equal after 1 September?',
      'Hãy đọc lịch sử commit từ dưới lên. Hai dashboard từng chạy cùng một câu query. Điều gì sẽ giữ cho chúng khớp nhau sau ngày 1/9?',
    ),
  ],
  solution: {
    en: `Two things separated the numbers. Marketing counted any order, although the definition says paid: that is ${unpaidPart} of the difference. The other ${repeatPart} came from adding up distinct counts. \`COUNT(DISTINCT …)\` is not additive: a customer who orders on five days is one active customer in the month, but five in the sum of the days, so the daily extract could never produce a correct month. Copying finance’s query repairs both today and recreates the real cause, which is that one rule lived in two files. A semantic layer holds the rule once, as an aggregation, a column and a filter, and builds the SQL for whatever grain and dimension a dashboard asks for, so a change of definition is one reviewed commit. The price is a query over the orders for every chart instead of over a small extract; if that is too slow, cache the metric at the exact grains you display, or store mergeable sketches such as HyperLogLog, never plain distinct counts to be summed. And when two dashboards disagree, compare the definition, the filter, the grain, the time range and the freshness, in writing, before anyone argues about whose number is right.`,
    vi: `Có hai thứ khiến hai con số lệch nhau. Marketing đếm mọi đơn, dù định nghĩa nói là đơn đã thanh toán: phần này chiếm ${unpaidPart} trong khoảng chênh. ${repeatPart} còn lại đến từ việc cộng các số đếm distinct. \`COUNT(DISTINCT …)\` không phải là additive: một khách đặt hàng trong năm ngày là một khách hoạt động trong tháng, nhưng là năm trong tổng của các ngày, nên bảng trích theo ngày không bao giờ cho ra được con số đúng của tháng. Chép câu query của tài chính thì sửa được cả hai điểm cho hôm nay, đồng thời tái tạo đúng nguyên nhân gốc: một quy tắc nằm ở hai file. Semantic layer giữ quy tắc đó một lần, gồm phép tổng hợp, cột và điều kiện lọc, rồi sinh SQL cho bất kỳ grain và dimension nào mà dashboard hỏi, nên đổi định nghĩa chỉ là một commit được review. Cái giá là mỗi biểu đồ phải query trên bảng đơn hàng thay vì trên một bảng trích nhỏ; nếu như vậy quá chậm, hãy cache metric ở đúng những grain bạn hiển thị, hoặc lưu các sketch gộp được như HyperLogLog, tuyệt đối không lưu số đếm distinct để rồi cộng lại. Còn khi hai dashboard lệch nhau, hãy so định nghĩa, điều kiện lọc, grain, khoảng thời gian và độ mới của dữ liệu, bằng văn bản, trước khi tranh cãi xem số của ai đúng.`,
  },
};
