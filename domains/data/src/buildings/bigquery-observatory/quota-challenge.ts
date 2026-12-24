import { L, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type ChallengeDefinition, type StatePanel, type Trace, type TraceBuilder, type TraceLink, type TraceNode } from '@techverse/lab-engine';
import { count } from '../data-lake/lake';
import {
  billedBytes,
  bqTable,
  dayNumber,
  dayString,
  dollars,
  dryRunMessage,
  FIRST_DAY,
  GIB,
  human,
  MINIMUM_BILLED,
  partitionBytes,
  partitionCount,
  partitionFilterMessage,
  partitionRows,
  planQuery,
  quotaMessage,
  TIB,
  TODAY,
  usdFor,
  type Query,
  type QueryPlan,
  type TableLayout,
} from './bigquery';
import { terminal } from './panel';

/**
 * An hourly load copies new purchases from `analytics.events` into
 * `mart.purchases`, starting from a watermark it looks up with a subquery.
 * The subquery is not a constant, so no partition is pruned and every run
 * reads the whole history. Nobody has touched the job: it grew with the table
 * until 24 runs no longer fitted into the project's daily custom quota.
 *
 * Each fix is applied to the modelled table, query or quota, and a whole
 * quota day is replayed hour by hour, today and 90 days from now.
 *
 * Simplifications: the table does not gain a partition halfway through a
 * quota day, the dashboards' usage is constant, and a job is refused exactly
 * when its bytes no longer fit (BigQuery calls custom quotas approximate).
 */

export type Variant = 'broken' | 'raise-quota' | 'limit' | 'cluster' | 'require-filter' | 'bounded';

const QUOTA_TIB = 10;
const RAISED_QUOTA_TIB = 12;
const QUOTA = QUOTA_TIB * TIB;
const RAISED_QUOTA = RAISED_QUOTA_TIB * TIB;
/** All dashboards together, per hour. */
const DASHBOARDS_PER_HOUR = 64 * GIB;
const DASHBOARD_QUERIES_PER_HOUR = 120;
const LATER = TODAY + 90;
const LOAD_COLUMNS = ['event_ts', 'user_id', 'country', 'revenue', 'event_name'];
const LOAD_ACCOUNT = 'load-purchases@shop-prod.iam.gserviceaccount.com';
const DASHBOARD_ACCOUNT = 'dashboards@shop-prod.iam.gserviceaccount.com';

function loadSql(variant: Variant): string {
  return [
    'INSERT INTO mart.purchases (event_ts, user_id, country, revenue)',
    'SELECT event_ts, user_id, country, revenue',
    'FROM analytics.events',
    "WHERE event_name = 'purchase'",
    ...(variant === 'bounded' ? ['  AND event_ts >= TIMESTAMP_SUB(CURRENT_TIMESTAMP(), INTERVAL 2 DAY)'] : []),
    `  AND event_ts > (SELECT last_ts FROM etl.watermarks WHERE job = 'load_purchases')${variant === 'limit' ? '' : ';'}`,
    ...(variant === 'limit' ? ['LIMIT 100000;'] : []),
  ].join('\n');
}

function eventsLayout(variant: Variant, today: number): TableLayout {
  // `bq update --clustering_fields` sorts data written from now on; older partitions stay as they are.
  return variant === 'cluster' ? { partitioning: 'day', clustering: 'event-first', last: today, clusteredSince: TODAY + 1 } : { partitioning: 'day', clustering: 'none', last: today };
}

function loadPlan(variant: Variant, today: number): QueryPlan {
  const query: Query = {
    columns: LOAD_COLUMNS,
    // CURRENT_TIMESTAMP() - 2 days falls inside a day, so three daily partitions qualify.
    from: today - 2,
    to: today,
    prunable: variant === 'bounded',
    event: 'purchase',
  };
  return planQuery(eventsLayout(variant, today), query);
}

/** The load also reads one row from etl.watermarks, which is charged at the 10 MiB minimum. */
const loadBilled = (plan: QueryPlan) => billedBytes(plan.processed) + MINIMUM_BILLED;

interface Hour {
  hour: number;
  load: 'ok' | 'quota' | 'no-filter';
  dashboards: 'ok' | 'quota';
  used: number;
}

export interface QuotaDay {
  today: number;
  quota: number;
  plan: QueryPlan;
  perLoad: number;
  hours: Hour[];
  used: number;
  loadsRun: number;
  loadsRefused: number;
  dashboardsRefused: number;
}

/** Replays 24 hours from the quota reset: each hour one load, then the dashboards. */
export function simulateDay(variant: Variant, today: number): QuotaDay {
  const quota = variant === 'raise-quota' ? RAISED_QUOTA : QUOTA;
  const plan = loadPlan(variant, today);
  const perLoad = loadBilled(plan);
  let used = 0;
  const hours: Hour[] = [];
  for (let hour = 0; hour < 24; hour += 1) {
    let load: Hour['load'] = 'ok';
    if (variant === 'require-filter') load = 'no-filter';
    else if (used + perLoad > quota) load = 'quota';
    else used += perLoad;
    let dashboards: Hour['dashboards'] = 'ok';
    if (used + DASHBOARDS_PER_HOUR > quota) dashboards = 'quota';
    else used += DASHBOARDS_PER_HOUR;
    hours.push({ hour, load, dashboards, used });
  }
  const loadsRun = hours.filter((entry) => entry.load === 'ok').length;
  return { today, quota, plan, perLoad, hours, used, loadsRun, loadsRefused: 24 - loadsRun, dashboardsRefused: hours.filter((entry) => entry.dashboards !== 'ok').length };
}

/** The first day on which the untouched job no longer fits. */
export function firstBadDay(): number {
  let day = FIRST_DAY + 30;
  while (simulateDay('broken', day).loadsRefused === 0) day += 1;
  return day;
}

// --- Trace -------------------------------------------------------------------------------

const NODES: TraceNode[] = [
  { id: 'load', kind: 'process', label: L('Hourly load', 'Job nạp mỗi giờ'), caption: L('load_purchases · every hour at :05', 'load_purchases · phút :05 mỗi giờ'), position: { x: 0, y: 0 } },
  { id: 'dashboards', kind: 'client', label: L('Dashboards', 'Dashboard'), caption: L(`${DASHBOARD_QUERIES_PER_HOUR} queries an hour`, `${DASHBOARD_QUERIES_PER_HOUR} query mỗi giờ`), position: { x: 0, y: 240 } },
  { id: 'api', kind: 'service', label: L('BigQuery jobs', 'Job của BigQuery'), caption: 'project shop-prod', position: { x: 280, y: 120 } },
  { id: 'quota', kind: 'firewall', label: L('Custom quota', 'Quota tuỳ chỉnh'), caption: 'QueryUsagePerDay', position: { x: 280, y: -60 } },
  { id: 'events', kind: 'storage', label: L('Events table', 'Bảng sự kiện'), caption: 'analytics.events', position: { x: 560, y: 0 } },
  { id: 'mart', kind: 'database', label: L('Purchases mart', 'Mart lượt mua'), caption: 'mart.purchases', position: { x: 560, y: 240 } },
];

const LINKS: TraceLink[] = [
  { id: 'load-api', a: 'load', b: 'api', label: 'INSERT … SELECT' },
  { id: 'dashboards-api', a: 'dashboards', b: 'api', label: 'SELECT' },
  { id: 'api-quota', a: 'api', b: 'quota', label: L('bytes left?', 'còn byte không?'), logical: true },
  { id: 'api-events', a: 'api', b: 'events', label: L('scan', 'quét') },
  { id: 'api-mart', a: 'api', b: 'mart', label: L('insert', 'chèn') },
];

const LANES = ['load', 'dashboards', 'quota', 'api', 'events', 'mart'];

/** Quota days start at midnight Pacific Time: 07:00 UTC on 15 March 2026. */
const clock = (hour: number, minute = '05') => `${String((7 + hour) % 24).padStart(2, '0')}:${minute} UTC`;

function dayPanel(day: QuotaDay): StatePanel {
  const interesting = [0, 5, 11, 17, 20, 21, 22, 23];
  const word = {
    ok: L('done', 'xong'),
    quota: L('refused: quota', 'bị từ chối: quota'),
    'no-filter': L('refused: no partition filter', 'bị từ chối: không lọc partition'),
  };
  return {
    id: 'quota-day',
    nodeId: 'quota',
    title: L('The quota day', 'Một ngày quota'),
    columns: [L('hour', 'giờ'), 'load_purchases', L('dashboards', 'dashboard'), L('used', 'đã dùng'), 'quota'],
    rows: day.hours.filter((entry) => interesting.includes(entry.hour)).map((entry) => [clock(entry.hour), word[entry.load], word[entry.dashboards], human(entry.used), human(day.quota)]),
  };
}

function scanPanel(day: QuotaDay): StatePanel {
  return {
    id: 'load-scan',
    nodeId: 'events',
    title: L('One run of load_purchases', 'Một lượt chạy load_purchases'),
    rows: [
      { label: L('partitions in analytics.events', 'partition trong analytics.events'), value: count(day.plan.partitionsTotal) },
      { label: L('partitions scanned', 'partition đã quét'), value: count(day.plan.partitionsScanned) },
      { label: L('bytes billed', 'byte bị tính tiền'), value: human(day.perLoad) },
      { label: L('price of 24 runs', 'giá của 24 lượt chạy'), value: dollars(usdFor(day.perLoad) * 24) },
    ],
  };
}

function playDay(t: TraceBuilder, variant: Variant, day: QuotaDay): void {
  t.hop('load', 'api', {
    duration: 30,
    title: { en: `${clock(0)}: first load of the quota day`, vi: `${clock(0)}: lượt nạp đầu tiên của ngày quota` },
    detail: L(
      'Custom quotas reset at midnight Pacific Time, which is 07:00 UTC in March. The first load asks for everything newer than its watermark.',
      'Quota tuỳ chỉnh được đặt lại vào nửa đêm giờ Pacific, tức 07:00 UTC trong tháng 3. Lượt nạp đầu tiên xin mọi thứ mới hơn watermark của nó.',
    ),
    state: [terminal('load-sql', loadSql(variant), 'load', L('load_purchases.sql', 'load_purchases.sql'))],
  });
  if (day.hours[0].load === 'no-filter') {
    t.hop('api', 'load', {
      duration: 20,
      status: 'error',
      title: L('No usable partition filter', 'Không có điều kiện partition dùng được'),
      detail: L(
        'The table now insists on a filter that BigQuery can turn into partitions. A comparison with a subquery is not one, so the job is rejected before it reads anything.',
        'Bảng giờ bắt buộc phải có một điều kiện mà BigQuery quy ra được partition. So sánh với một subquery thì không phải loại đó, nên job bị từ chối trước khi đọc bất cứ thứ gì.',
      ),
      state: [terminal('no-filter', partitionFilterMessage('shop-prod.analytics.events'), 'load')],
    });
  } else {
    const full = day.plan.partitionsScanned === day.plan.partitionsTotal;
    t.hop('events', 'api', {
      duration: 200,
      status: full ? 'error' : 'success',
      title: { en: `${count(day.plan.partitionsScanned)} of ${count(day.plan.partitionsTotal)} partitions, ${human(day.perLoad)}`, vi: `${count(day.plan.partitionsScanned)} trên ${count(day.plan.partitionsTotal)} partition, ${human(day.perLoad)}` },
      detail: full
        ? {
            en: `One hour of purchases is what the job wants; ${count(day.plan.partitionsTotal)} days of events is what it reads.`,
            vi: `Thứ job cần là lượt mua của một giờ; thứ nó đọc là sự kiện của ${count(day.plan.partitionsTotal)} ngày.`,
          }
        : L('The bound is a constant expression, so only the newest daily partitions are read.', 'Chặn dưới là một biểu thức hằng, nên chỉ những partition ngày mới nhất bị đọc.'),
      state: [scanPanel(day)],
    });
    t.hop('api', 'mart', { duration: 30, title: L('New purchases inserted', 'Chèn lượt mua mới'), detail: L('The rows that are inserted are the same in every variant.', 'Những dòng được chèn vào thì phiên bản nào cũng như nhau.') });
  }
  t.hop('dashboards', 'api', {
    duration: 30,
    title: { en: `Dashboards: ${human(DASHBOARDS_PER_HOUR)} an hour`, vi: `Dashboard: ${human(DASHBOARDS_PER_HOUR)} mỗi giờ` },
    detail: L('They draw on the same project-wide allowance.', 'Chúng dùng chung hạn mức của cả project.'),
  });
  const firstRefused = day.hours.find((entry) => entry.load === 'quota');
  t.hop('api', 'quota', {
    duration: 60,
    status: firstRefused || day.dashboardsRefused > 0 ? 'error' : day.loadsRefused > 0 ? 'info' : 'success',
    title: { en: `After 24 hours: ${human(day.used)} of ${human(day.quota)}`, vi: `Sau 24 giờ: ${human(day.used)} trên ${human(day.quota)}` },
    detail: firstRefused
      ? {
          en: `At ${clock(firstRefused.hour)} the next load needs ${human(day.perLoad)} and no longer fits. ${day.loadsRefused} loads are refused before the quota resets.`,
          vi: `Lúc ${clock(firstRefused.hour)}, lượt nạp kế tiếp cần ${human(day.perLoad)} và không còn vừa nữa. ${day.loadsRefused} lượt nạp bị từ chối trước khi quota được đặt lại.`,
        }
      : L('The quota is not what stops anything today.', 'Hôm nay quota không chặn việc gì cả.'),
    state: [dayPanel(day)],
  });
  if (firstRefused) {
    t.hop('api', 'load', {
      duration: 20,
      status: 'error',
      title: { en: `${clock(firstRefused.hour)}: refused`, vi: `${clock(firstRefused.hour)}: bị từ chối` },
      detail: L('`mart.purchases` stops moving until the quota resets, and then catches up on its own.', '`mart.purchases` đứng yên cho tới khi quota được đặt lại, rồi tự đuổi kịp.'),
      state: [terminal('quota-error', quotaMessage(), 'load')],
    });
  }
}

interface Verdict {
  now: QuotaDay;
  later: QuotaDay;
  ok: boolean;
  flat: boolean;
}

function verdictOf(variant: Variant): Verdict {
  const now = simulateDay(variant, TODAY);
  const later = simulateDay(variant, LATER);
  const clean = (day: QuotaDay) => day.loadsRefused === 0 && day.dashboardsRefused === 0;
  // Daily partitions differ by a few percent, so "the same cost" allows 10%.
  const flat = later.perLoad <= now.perLoad * 1.1;
  return { now, later, flat, ok: clean(now) && clean(later) && flat };
}

const FIX_NOTE: Record<Exclude<Variant, 'broken'>, LocalizedText> = {
  'raise-quota': { en: `\`QueryUsagePerDay\` for shop-prod goes from ${QUOTA_TIB} to ${RAISED_QUOTA_TIB} TiB.`, vi: `\`QueryUsagePerDay\` của shop-prod tăng từ ${QUOTA_TIB} lên ${RAISED_QUOTA_TIB} TiB.` },
  limit: L('The load now ends in `LIMIT 100000`, five times what an hour brings.', 'Câu nạp giờ kết thúc bằng `LIMIT 100000`, gấp năm lần lượng dữ liệu của một giờ.'),
  cluster: L('`bq update --clustering_fields=event_name,country shop-prod:analytics.events` succeeds at once.', '`bq update --clustering_fields=event_name,country shop-prod:analytics.events` thành công ngay lập tức.'),
  'require-filter': L('`ALTER TABLE analytics.events SET OPTIONS (require_partition_filter = TRUE)`.', '`ALTER TABLE analytics.events SET OPTIONS (require_partition_filter = TRUE)`.'),
  bounded: L('The load gets a second, constant lower bound on `event_ts`; the watermark comparison stays.', 'Câu nạp có thêm một chặn dưới là hằng số trên `event_ts`; phép so sánh với watermark vẫn giữ nguyên.'),
};

function build(variant: Variant): Trace {
  const verdict = verdictOf(variant);
  const t = traceBuilder({
    id: `quota-${variant}`,
    title: variant === 'broken' ? L('One quota day, 15 March', 'Một ngày quota, 15/3') : L('The quota day after the fix', 'Ngày quota sau khi sửa'),
    nodes: NODES,
    links: LINKS,
    lanes: LANES,
  });
  if (variant !== 'broken') {
    t.phase(L('The fix', 'Bản sửa'));
    t.local(variant === 'raise-quota' ? 'quota' : variant === 'cluster' || variant === 'require-filter' ? 'events' : 'load', { duration: 20, title: L('Apply the fix', 'Áp dụng bản sửa'), detail: FIX_NOTE[variant] });
  }
  t.phase(L('Today', 'Hôm nay'));
  playDay(t, variant, verdict.now);
  if (variant !== 'broken') {
    t.phase({ en: `90 days later, ${dayString(LATER)}`, vi: `90 ngày sau, ${dayString(LATER)}` });
    t.local('events', {
      duration: 10,
      status: verdict.ok ? 'success' : 'error',
      title: { en: `${count(verdict.later.plan.partitionsTotal)} partitions, ${human(verdict.later.perLoad)} a run`, vi: `${count(verdict.later.plan.partitionsTotal)} partition, ${human(verdict.later.perLoad)} mỗi lượt` },
      detail: verdict.flat
        ? L('The table has grown by 90 partitions and a run still costs the same.', 'Bảng đã thêm 90 partition mà mỗi lượt chạy vẫn tốn như cũ.')
        : L('Every new day of events is added to every future run.', 'Mỗi ngày sự kiện mới lại được cộng thêm vào mọi lượt chạy về sau.'),
      state: [scanPanel(verdict.later), dayPanel(verdict.later)],
    });
  }
  const { now, later, ok } = verdict;
  const refused = now.loadsRefused + now.dashboardsRefused;
  return t.build(
    {
      ok,
      code: ok ? 'bounded-scan' : refused > 0 ? 'refused-today' : 'refused-later',
      summary: ok
        ? { en: `24 of 24 loads run, today and in 90 days, at ${human(now.perLoad)} each.`, vi: `24 trên 24 lượt nạp đều chạy, hôm nay và cả 90 ngày sau, mỗi lượt ${human(now.perLoad)}.` }
        : refused > 0
          ? { en: `${now.loadsRefused} of 24 loads are refused today.`, vi: `Hôm nay ${now.loadsRefused} trên 24 lượt nạp bị từ chối.` }
          : { en: `Today all 24 loads run; in 90 days only ${later.loadsRun} of them do.`, vi: `Hôm nay cả 24 lượt nạp đều chạy; 90 ngày sau chỉ còn ${later.loadsRun} lượt.` },
    },
    { loadsRefused: now.loadsRefused, dashboardsRefused: now.dashboardsRefused, loadsRefusedLater: later.loadsRefused, bytesPerLoad: now.perLoad, bytesPerLoadLater: later.perLoad, partitionsScanned: now.plan.partitionsScanned },
  );
}

// --- Diagnostics ---------------------------------------------------------------------------

const round = (value: number, digits: number) => Number(value.toFixed(digits));

function errorOutput(): string {
  const day = simulateDay('broken', TODAY);
  const refused = day.hours.filter((entry) => entry.load === 'quota');
  return [...refused.map((entry) => `2026-03-16 ${clock(entry.hour)}  load_purchases  exit 1`), quotaMessage()].join('\n');
}

function byAccountOutput(): string {
  const day = simulateDay('broken', TODAY);
  const dashboardHours = 24 - day.dashboardsRefused;
  const rows: [string, number, number][] = [
    [LOAD_ACCOUNT, day.loadsRun, day.loadsRun * day.perLoad],
    [DASHBOARD_ACCOUNT, dashboardHours * DASHBOARD_QUERIES_PER_HOUR, dashboardHours * DASHBOARDS_PER_HOUR],
  ];
  return bqTable(
    [{ name: 'user_email', type: 'STRING' }, { name: 'jobs', type: 'INT64' }, { name: 'tib_billed', type: 'FLOAT64' }, { name: 'usd', type: 'FLOAT64' }],
    rows.sort((a, b) => b[2] - a[2]).map(([account, jobs, bytes]) => [account, jobs, round(bytes / TIB, 2), round(usdFor(bytes), 2)]),
  );
}

const HISTORY = ['2025-11-01', '2025-12-01', '2026-01-01', '2026-02-01', '2026-03-01', '2026-03-15'];

function historyOutput(): string {
  return bqTable(
    [{ name: 'day', type: 'DATE' }, { name: 'runs', type: 'INT64' }, { name: 'gib_per_run', type: 'FLOAT64' }],
    HISTORY.map((day) => {
      const result = simulateDay('broken', dayNumber(day));
      return [day, result.loadsRun, round(result.perLoad / GIB, 1)];
    }),
  );
}

function partitionsOutput(): string {
  return bqTable(
    [{ name: 'partition_id', type: 'STRING' }, { name: 'total_rows', type: 'INT64' }, { name: 'gib', type: 'FLOAT64' }],
    [0, 1, 2, 3].map((back) => [dayString(TODAY - back).replace(/-/g, ''), partitionRows(TODAY - back), round(partitionBytes(TODAY - back) / GIB, 1)]),
  );
}

function tableOutput(): string {
  const layout = eventsLayout('broken', TODAY);
  const days = Array.from({ length: partitionCount(layout) }, (_, index) => FIRST_DAY + index);
  const total = (pick: (day: number) => number) => String(days.reduce((sum, day) => sum + pick(day), 0));
  return JSON.stringify({ timePartitioning: { field: 'event_ts', type: 'DAY' }, clustering: null, requirePartitionFilter: null, numPartitions: String(days.length), numRows: total(partitionRows), numBytes: total((day) => partitionBytes(day)) }, null, 2);
}

// --- Challenge -----------------------------------------------------------------------------

const broken = verdictOf('broken');
const raised = verdictOf('raise-quota');
const clustered = verdictOf('cluster');
const bounded = verdictOf('bounded');
const sinceDay = dayString(firstBadDay());

const FEEDBACK: Record<Exclude<Variant, 'broken'>, LocalizedText> = {
  'raise-quota': {
    en: `Today all 24 loads run, at ${dollars(usdFor(raised.now.perLoad) * 24)} a day. The quota was the alarm, not the fault: each run still reads the whole table, and the table keeps growing. In 90 days a run needs ${human(raised.later.perLoad)}, the last hour of the day no longer fits, and you pay more for the same failure.`,
    vi: `Hôm nay cả 24 lượt nạp đều chạy, với giá ${dollars(usdFor(raised.now.perLoad) * 24)} mỗi ngày. Quota là chuông báo động chứ không phải lỗi: mỗi lượt vẫn đọc trọn cả bảng, và bảng vẫn cứ lớn lên. Sau 90 ngày, một lượt cần ${human(raised.later.perLoad)}, giờ cuối cùng trong ngày không còn vừa nữa, và bạn trả nhiều tiền hơn cho cùng một sự cố.`,
  },
  limit: {
    en: `Nothing changed: ${human(broken.now.perLoad)} a run, before and after. \`LIMIT\` trims the result after the scan. On a table that is not clustered it never reduces the bytes read, and here it adds a risk: in a busy hour, purchases beyond the limit would be dropped without an error.`,
    vi: `Không có gì thay đổi: trước hay sau thì mỗi lượt vẫn ${human(broken.now.perLoad)}. \`LIMIT\` cắt bớt kết quả sau khi đã quét. Trên một bảng không được cluster, nó không bao giờ giảm số byte phải đọc, mà ở đây còn thêm rủi ro: vào giờ cao điểm, những lượt mua vượt quá limit sẽ bị bỏ rơi mà không có lỗi nào.`,
  },
  cluster: {
    en: `Still ${clustered.now.loadsRefused} refused loads today. Changing the clustering of an existing table only sorts data written from now on; the ${count(broken.now.plan.partitionsTotal)} partitions already there stay unsorted and are still read in full, ${human(clustered.later.perLoad)} a run even in 90 days. Rewriting them would help the event filter, but the load would still open every partition ever written.`,
    vi: `Hôm nay vẫn có ${clustered.now.loadsRefused} lượt nạp bị từ chối. Đổi clustering của một bảng đang có chỉ sắp xếp dữ liệu ghi từ giờ trở đi; ${count(broken.now.plan.partitionsTotal)} partition đã có vẫn chưa được sắp và vẫn bị đọc trọn, tới 90 ngày sau mỗi lượt vẫn là ${human(clustered.later.perLoad)}. Ghi lại chúng thì điều kiện theo sự kiện sẽ nhanh hơn, nhưng câu nạp vẫn phải mở mọi partition từng được ghi.`,
  },
  'require-filter': L(
    'Now no load runs at all. The option is a good guardrail, and it has just proved the point: the comparison with a subquery is not a filter BigQuery can use to eliminate partitions. It rejects the bad query; it does not repair it. Fix the query first, then switch this on.',
    'Giờ thì không lượt nạp nào chạy được. Tuỳ chọn này là một rào chắn tốt, và nó vừa chứng minh đúng vấn đề: phép so sánh với subquery không phải là điều kiện mà BigQuery dùng để loại partition được. Nó từ chối query xấu chứ không sửa giúp. Hãy sửa query trước, rồi hẵng bật tuỳ chọn này.',
  ),
  bounded: {
    en: `A run now scans ${bounded.now.plan.partitionsScanned} partitions, ${human(bounded.now.perLoad)} instead of ${human(broken.now.perLoad)}, and will do so however old the table gets. The constant bound prunes partitions; the watermark still decides exactly which rows are new.`,
    vi: `Mỗi lượt giờ chỉ quét ${bounded.now.plan.partitionsScanned} partition, ${human(bounded.now.perLoad)} thay vì ${human(broken.now.perLoad)}, và sẽ giữ nguyên như vậy dù bảng tích luỹ thêm bao nhiêu ngày. Chặn dưới là hằng số lo việc prune partition; watermark vẫn quyết định chính xác dòng nào là mới.`,
  },
};

const isFix = (id: string): id is Exclude<Variant, 'broken'> => id in FEEDBACK;

export const quotaChallenge: ChallengeDefinition = {
  brief: {
    en: `Every day around 11:00 in Hanoi the purchases table stops updating, and at 14:00 it recovers by itself. It began on ${sinceDay} with a single missed hour, and the gap has been widening since. The project has a custom quota of ${QUOTA_TIB} TiB of query usage a day. \`load_purchases\`, the hourly job that fills \`mart.purchases\`, was last changed eight months ago.`,
    vi: `Ngày nào cũng vậy, khoảng 11:00 giờ Hà Nội bảng lượt mua ngừng cập nhật, và đến 14:00 nó tự hồi phục. Chuyện bắt đầu từ ngày ${sinceDay} với đúng một giờ bị lỡ, và từ đó khoảng trống cứ rộng dần. Project có quota tuỳ chỉnh ${QUOTA_TIB} TiB dung lượng query mỗi ngày. \`load_purchases\`, job chạy mỗi giờ để đổ dữ liệu vào \`mart.purchases\`, được sửa lần cuối cách đây tám tháng.`,
  },
  objective: L(
    'All 24 hourly loads and every dashboard query run, today and 90 days from now, and a load costs the same however much history `analytics.events` holds.',
    'Cả 24 lượt nạp trong ngày và mọi query của dashboard đều chạy được, hôm nay và cả 90 ngày sau, và một lượt nạp tốn như nhau dù `analytics.events` chứa bao nhiêu lịch sử.',
  ),
  symptom: () => build('broken'),
  diagnostics: [
    { id: 'error', label: L('Last night’s failed loads', 'Các lượt nạp thất bại đêm qua'), command: 'grep "exit 1" /var/log/etl/load_purchases.log; tail -n 1 /var/log/etl/load_purchases.err', run: errorOutput },
    {
      id: 'by-account',
      label: L('Who used the quota that day', 'Ai đã dùng quota trong ngày đó'),
      command:
        "bq query --use_legacy_sql=false 'SELECT user_email, COUNT(*) AS jobs, ROUND(SUM(total_bytes_billed)/POW(2,40), 2) AS tib_billed, ROUND(SUM(total_bytes_billed)/POW(2,40)*6.25, 2) AS usd FROM `region-us`.INFORMATION_SCHEMA.JOBS WHERE creation_time >= TIMESTAMP \"2026-03-15 07:00:00\" AND creation_time < TIMESTAMP \"2026-03-16 07:00:00\" AND job_type = \"QUERY\" AND error_result IS NULL GROUP BY user_email ORDER BY tib_billed DESC'",
      run: byAccountOutput,
    },
    {
      id: 'history',
      label: L('The same job over the past months', 'Chính job đó qua các tháng'),
      command: `bq query --use_legacy_sql=false 'SELECT DATE(creation_time, "America/Los_Angeles") AS day, COUNT(*) AS runs, ROUND(AVG(total_bytes_billed)/POW(2,30), 1) AS gib_per_run FROM \`region-us\`.INFORMATION_SCHEMA.JOBS WHERE user_email = "${LOAD_ACCOUNT}" AND error_result IS NULL AND DATE(creation_time, "America/Los_Angeles") IN (${HISTORY.map((day) => `"${day}"`).join(', ')}) GROUP BY day ORDER BY day'`,
      run: historyOutput,
    },
    { id: 'sql', label: L('The load’s SQL', 'SQL của job nạp'), command: 'cat sql/load_purchases.sql', run: () => loadSql('broken') },
    { id: 'dry-run', label: L('What one run is going to read', 'Một lượt chạy sẽ đọc bao nhiêu'), command: 'bq query --use_legacy_sql=false --dry_run < sql/load_purchases.sql', run: () => dryRunMessage(loadPlan('broken', TODAY)) },
    {
      id: 'partitions',
      label: L('The newest partitions of the source', 'Các partition mới nhất của bảng nguồn'),
      command:
        "bq query --use_legacy_sql=false 'SELECT partition_id, total_rows, ROUND(total_logical_bytes/POW(2,30), 1) AS gib FROM analytics.INFORMATION_SCHEMA.PARTITIONS WHERE table_name = \"events\" ORDER BY partition_id DESC LIMIT 4'",
      run: partitionsOutput,
    },
    {
      id: 'table',
      label: L('How the source table is laid out', 'Bảng nguồn được bố trí ra sao'),
      command: "bq show --format=prettyjson shop-prod:analytics.events | jq '{timePartitioning, clustering, requirePartitionFilter, numPartitions, numRows, numBytes}'",
      run: tableOutput,
    },
  ],
  fixes: [
    { id: 'raise-quota', label: L(`Raise the project’s \`QueryUsagePerDay\` quota to ${RAISED_QUOTA_TIB} TiB`, `Nâng quota \`QueryUsagePerDay\` của project lên ${RAISED_QUOTA_TIB} TiB`) },
    { id: 'limit', label: L('End the load’s `SELECT` with `LIMIT 100000`', 'Kết thúc câu `SELECT` của job nạp bằng `LIMIT 100000`') },
    { id: 'cluster', label: L('Cluster the source: `bq update --clustering_fields=event_name,country shop-prod:analytics.events`', 'Cluster bảng nguồn: `bq update --clustering_fields=event_name,country shop-prod:analytics.events`') },
    { id: 'require-filter', label: L('Set `require_partition_filter = TRUE` on `analytics.events`', 'Đặt `require_partition_filter = TRUE` cho `analytics.events`') },
    {
      id: 'bounded',
      label: L('Add `AND event_ts >= TIMESTAMP_SUB(CURRENT_TIMESTAMP(), INTERVAL 2 DAY)` next to the watermark comparison', 'Thêm `AND event_ts >= TIMESTAMP_SUB(CURRENT_TIMESTAMP(), INTERVAL 2 DAY)` bên cạnh phép so sánh với watermark'),
    },
  ],
  attempt(fixId) {
    const variant: Variant = isFix(fixId) ? fixId : 'broken';
    const trace = build(variant);
    return { solved: trace.outcome.ok, trace, feedback: isFix(fixId) ? FEEDBACK[fixId] : L('Nothing changed.', 'Không có gì thay đổi.') };
  },
  hints: [
    L(
      'The quota only tells you that the bytes ran out. Find out which account used them, then compare one of its runs in November with one from this week.',
      'Quota chỉ cho biết là đã hết byte. Hãy tìm xem tài khoản nào đã dùng chúng, rồi so một lượt chạy của nó hồi tháng 11 với một lượt trong tuần này.',
    ),
    L(
      'The job wants one hour of purchases. Compare what the dry run says it will read with the size of the newest partition. How many days is it reading?',
      'Job chỉ cần lượt mua của một giờ. Hãy so con số dry run báo với kích thước partition mới nhất. Nó đang đọc bao nhiêu ngày?',
    ),
    L(
      'The table is partitioned on `event_ts` and the query filters on `event_ts`, yet nothing is pruned. When does BigQuery choose partitions, and does it know the value of the subquery at that moment?',
      'Bảng được partition theo `event_ts` và query cũng lọc theo `event_ts`, vậy mà không partition nào được prune. BigQuery chọn partition vào lúc nào, và lúc đó nó đã biết giá trị của subquery chưa?',
    ),
  ],
  solution: {
    en: `Partitions are pruned only when the filter compares the partitioning column with a constant expression. \`event_ts > (SELECT last_ts …)\` is not constant: its value exists only once the query is running, so BigQuery scans every partition and applies the condition row by row. The job returned the right rows from the first day and slowly became expensive, because each new day of events was added to all 24 daily runs: ${human(simulateDay('broken', dayNumber(HISTORY[0])).perLoad)} a run in November, ${human(broken.now.perLoad)} now. Raising the quota pays for the scan, \`LIMIT\` trims only the result, and clustering or \`require_partition_filter\` alone do not give the planner a range. A constant bound does: \`CURRENT_TIMESTAMP()\` is known when the query is planned, so \`TIMESTAMP_SUB(CURRENT_TIMESTAMP(), INTERVAL 2 DAY)\` leaves three partitions, and the watermark still filters exactly. The price is an assumption: if the job is down for more than two days, or events arrive later than that, the window must be widened by hand for a catch-up run. With the query fixed, set \`require_partition_filter\` so that the next unbounded query fails on its first day instead of in month eighteen.`,
    vi: `Partition chỉ được prune khi điều kiện lọc so cột partition với một biểu thức hằng. \`event_ts > (SELECT last_ts …)\` không phải hằng số: giá trị của nó chỉ có khi query đã chạy, nên BigQuery quét mọi partition rồi áp điều kiện lên từng dòng. Job vẫn trả về đúng dòng từ ngày đầu tiên và cứ âm thầm đắt lên, vì mỗi ngày sự kiện mới lại được cộng vào cả 24 lượt chạy mỗi ngày: ${human(simulateDay('broken', dayNumber(HISTORY[0])).perLoad)} mỗi lượt hồi tháng 11, ${human(broken.now.perLoad)} bây giờ. Nâng quota là trả tiền cho việc quét, \`LIMIT\` chỉ cắt kết quả, còn clustering hay \`require_partition_filter\` đứng một mình thì không cho bộ lập kế hoạch một khoảng nào cả. Một chặn dưới là hằng số thì có: \`CURRENT_TIMESTAMP()\` đã biết ngay khi lập kế hoạch, nên \`TIMESTAMP_SUB(CURRENT_TIMESTAMP(), INTERVAL 2 DAY)\` chỉ để lại ba partition, và watermark vẫn lọc chính xác. Cái giá là một giả định: nếu job ngừng quá hai ngày, hoặc sự kiện tới muộn hơn thế, bạn phải tự nới khoảng này cho lượt chạy bù. Khi query đã đúng, hãy bật \`require_partition_filter\` để lần sau, một query thiếu chặn dưới sẽ báo lỗi ngay ngày đầu tiên thay vì ở tháng thứ mười tám.`,
  },
};
