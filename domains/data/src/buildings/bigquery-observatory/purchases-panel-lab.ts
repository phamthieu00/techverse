import { L, same } from '@techverse/i18n';
import { traceBuilder, type LabCheckResult, type LabConfig, type LabDefinition, type Trace } from '@techverse/lab-engine';
import { count } from '../data-lake/lake';
import {
  ALL_COLUMNS,
  dollars,
  human,
  LANES,
  LINKS,
  MAX_PARTITIONS_PER_JOB,
  MAX_PARTITIONS_PER_TABLE,
  NODES,
  partitionBytes,
  FIRST_DAY,
  RETAINED_DAYS,
  tooManyPartitionsMessage,
  usdFor,
  type Clustering,
  type Partitioning,
} from './bigquery';
import {
  CAP,
  dryRunSteps,
  layoutPanel,
  MONTHLY_BUDGET_USD,
  planPanel,
  refreshSteps,
  REFRESHES_PER_MONTH,
  tableDdl,
  terminal,
  WEEK_DAYS,
  type PanelConfig,
  type Projection,
  type WeekFilter,
} from './panel';

/**
 * The learner lays out `analytics.events` and rewrites the operations
 * screen's query until it fits both a hard limit per query and a monthly
 * budget. Bytes come from the table model in `bigquery.ts`.
 */

const PROJECTIONS: Projection[] = ['star', 'needed'];
const FILTERS: WeekFilter[] = ['iso-week', 'date', 'range'];
const PARTITIONINGS: Partitioning[] = ['none', 'day', 'hour'];
const CLUSTERINGS: Clustering[] = ['none', 'user', 'country-first', 'event-first'];
const pick = <T extends string>(value: unknown, options: T[], fallback: T): T => (options.includes(value as T) ? (value as T) : fallback);

export function configFrom(config: LabConfig): PanelConfig {
  return {
    projection: pick(config.projection, PROJECTIONS, 'star'),
    filter: pick(config.filter, FILTERS, 'iso-week'),
    partitioning: pick(config.partitioning, PARTITIONINGS, 'none'),
    clustering: pick(config.clustering, CLUSTERINGS, 'none'),
  };
}

function outcomeOf(config: PanelConfig) {
  const plan = planPanel(config);
  const created = plan.partitionsTotal <= MAX_PARTITIONS_PER_TABLE;
  const accepted = created && plan.estimate <= CAP;
  const pruned = created && plan.partitionsTotal > 0 && plan.partitionsScanned === WEEK_DAYS;
  const monthlyUsd = usdFor(plan.billed) * REFRESHES_PER_MONTH;
  return { plan, created, accepted, pruned, monthlyUsd };
}

function evaluateConfig(config: PanelConfig): LabCheckResult[] {
  const { plan, created, accepted, pruned, monthlyUsd } = outcomeOf(config);
  const notRun = L('the table was not created', 'bảng chưa được tạo');
  return [
    {
      id: 'table',
      label: L('BigQuery can create the table', 'BigQuery tạo được bảng'),
      passed: created,
      detail: { en: `${count(plan.partitionsTotal)} partitions, limit ${count(MAX_PARTITIONS_PER_TABLE)}`, vi: `${count(plan.partitionsTotal)} partition, giới hạn ${count(MAX_PARTITIONS_PER_TABLE)}` },
    },
    {
      id: 'pruned',
      label: L('Only the 7 daily partitions of the week are scanned', 'Chỉ 7 partition ngày của tuần này bị quét'),
      passed: pruned,
      detail: !created
        ? notRun
        : plan.partitionsTotal === 0
          ? L('the table has no partitions', 'bảng không có partition')
          : { en: `${count(plan.partitionsScanned)} of ${count(plan.partitionsTotal)} scanned`, vi: `quét ${count(plan.partitionsScanned)} trên ${count(plan.partitionsTotal)}` },
    },
    {
      id: 'cap',
      label: L(`The job is accepted under \`--maximum_bytes_billed=${CAP}\``, `Job được chấp nhận với \`--maximum_bytes_billed=${CAP}\``),
      passed: accepted,
      detail: created ? { en: `estimate ${human(plan.estimate)}, limit ${human(CAP)}`, vi: `ước tính ${human(plan.estimate)}, giới hạn ${human(CAP)}` } : notRun,
    },
    {
      id: 'monthly',
      label: L(`A month of refreshes costs at most $${MONTHLY_BUDGET_USD}`, `Một tháng làm mới tốn tối đa $${MONTHLY_BUDGET_USD}`),
      passed: accepted && monthlyUsd <= MONTHLY_BUDGET_USD,
      detail: !created
        ? notRun
        : accepted
          ? { en: `${count(REFRESHES_PER_MONTH)} × ${human(plan.billed)} = ${dollars(monthlyUsd)}`, vi: `${count(REFRESHES_PER_MONTH)} × ${human(plan.billed)} = ${dollars(monthlyUsd)}` }
          : { en: `refused; without the limit it would cost ${dollars(monthlyUsd)}`, vi: `bị từ chối; nếu không có giới hạn thì sẽ tốn ${dollars(monthlyUsd)}` },
    },
  ];
}

const tableBytes = () => Array.from({ length: RETAINED_DAYS }, (_, index) => partitionBytes(FIRST_DAY + index, ALL_COLUMNS)).reduce((sum, bytes) => sum + bytes, 0);

function simulate(config: PanelConfig): Trace {
  const { plan, created, accepted, pruned, monthlyUsd } = outcomeOf(config);
  const t = traceBuilder({
    id: `purchases-panel-${config.projection}-${config.filter}-${config.partitioning}-${config.clustering}`,
    title: L('The purchases screen, one refresh', 'Màn hình lượt mua, một lần làm mới'),
    nodes: NODES,
    links: LINKS,
    lanes: LANES,
  });
  const checks = evaluateConfig(config);
  const ok = checks.every((check) => check.passed);
  const facts = {
    created,
    accepted,
    pruned,
    partitionsTotal: plan.partitionsTotal,
    partitionsScanned: plan.partitionsScanned,
    estimateBytes: plan.estimate,
    billedBytes: plan.billed,
    monthlyUsd: Math.round(monthlyUsd * 100) / 100,
  };

  t.phase(L('Table', 'Bảng'));
  if (config.partitioning === 'none' && config.clustering === 'none') {
    t.local('storage', {
      title: L('The table as it is', 'Bảng ở trạng thái hiện tại'),
      detail: { en: `${RETAINED_DAYS} days of events, ${human(tableBytes())} in 12 columns, stored in the order they arrived.`, vi: `${RETAINED_DAYS} ngày sự kiện, ${human(tableBytes())} trong 12 cột, lưu theo đúng thứ tự chúng tới.` },
      state: [layoutPanel(config, plan)],
    });
  } else {
    t.hop('client', 'api', {
      duration: 40,
      title: L('Rebuild the table', 'Dựng lại bảng'),
      detail: L(
        'An existing table cannot be given partitions in place, so it is rebuilt from `staging.events` with `CREATE TABLE … AS SELECT`.',
        'Không thể thêm partition ngay trên một bảng đang có, nên bảng được dựng lại từ `staging.events` bằng `CREATE TABLE … AS SELECT`.',
      ),
      state: [terminal('ddl', tableDdl(config))],
    });
    if (!created) {
      t.hop('api', 'client', {
        duration: 40,
        status: 'error',
        title: { en: `${count(plan.partitionsTotal)} partitions: refused`, vi: `${count(plan.partitionsTotal)} partition: bị từ chối` },
        detail: {
          en: `${RETAINED_DAYS} days × 24 hours is ${count(plan.partitionsTotal)} partitions. One job may write at most ${count(MAX_PARTITIONS_PER_JOB)}, and loading in smaller batches would only postpone the failure: a table may hold at most ${count(MAX_PARTITIONS_PER_TABLE)}, which hourly partitions reach after ${Math.floor(MAX_PARTITIONS_PER_TABLE / 24)} days.`,
          vi: `${RETAINED_DAYS} ngày × 24 giờ là ${count(plan.partitionsTotal)} partition. Một job chỉ được ghi tối đa ${count(MAX_PARTITIONS_PER_JOB)}, và nạp theo từng đợt nhỏ cũng chỉ trì hoãn thất bại: một bảng chứa tối đa ${count(MAX_PARTITIONS_PER_TABLE)} partition, con số mà partition theo giờ chạm tới sau ${Math.floor(MAX_PARTITIONS_PER_TABLE / 24)} ngày.`,
        },
        state: [terminal('ddl-error', tooManyPartitionsMessage(plan.partitionsTotal))],
      });
      return t.build(
        {
          ok: false,
          code: 'too-many-partitions',
          summary: L('The table could not be created: hourly partitions exceed the limits for this much history.', 'Không tạo được bảng: với từng này lịch sử, partition theo giờ vượt giới hạn.'),
        },
        facts,
      );
    }
    t.hop('api', 'storage', {
      duration: 400,
      title: { en: `Written once: ${human(tableBytes())}`, vi: `Ghi lại một lần: ${human(tableBytes())}` },
      detail: {
        en: `The rebuild reads every column of the staging table, a one-off ${dollars(usdFor(tableBytes()))} on demand. It pays for itself only if later queries scan less.`,
        vi: `Lần dựng lại đọc mọi cột của bảng staging, tốn ${dollars(usdFor(tableBytes()))} một lần duy nhất theo giá on-demand. Khoản đó chỉ đáng nếu các query về sau quét ít hơn.`,
      },
      state: [layoutPanel(config, plan)],
    });
  }

  t.phase(L('Dry run', 'Dry run'));
  dryRunSteps(t, config, plan);

  t.phase(L('Refresh', 'Làm mới'));
  refreshSteps(t, config, plan, CAP);

  t.phase(L('A month', 'Một tháng'));
  t.local('client', {
    status: ok ? 'success' : 'error',
    title: accepted ? { en: `${count(REFRESHES_PER_MONTH)} refreshes: ${dollars(monthlyUsd)}`, vi: `${count(REFRESHES_PER_MONTH)} lần làm mới: ${dollars(monthlyUsd)}` } : L('An empty screen, all month', 'Màn hình trống suốt tháng'),
    detail: accepted
      ? {
          en: `One refresh every 5 minutes is ${count(REFRESHES_PER_MONTH)} a month. New events arrive all the time, so the results cache never answers for the screen.`,
          vi: `Cứ 5 phút làm mới một lần là ${count(REFRESHES_PER_MONTH)} lần mỗi tháng. Sự kiện mới đến liên tục, nên cache kết quả không bao giờ trả lời thay được cho màn hình này.`,
        }
      : {
          en: `The limit did its job: without it, the same query would cost ${dollars(monthlyUsd)} a month. The limit does not make the query cheaper, though; the query still has to change.`,
          vi: `Giới hạn đã làm đúng việc của nó: nếu không có nó, chính query này sẽ tốn ${dollars(monthlyUsd)} mỗi tháng. Nhưng giới hạn không làm query rẻ đi; query vẫn phải thay đổi.`,
        },
  });

  return t.build(
    {
      ok,
      code: ok ? 'within-budget' : (checks.find((check) => !check.passed)?.id ?? 'over-budget'),
      summary: accepted
        ? { en: `Estimate ${human(plan.estimate)}, billed ${human(plan.billed)} per refresh, ${dollars(monthlyUsd)} a month.`, vi: `Ước tính ${human(plan.estimate)}, tính tiền ${human(plan.billed)} mỗi lần làm mới, ${dollars(monthlyUsd)} mỗi tháng.` }
        : { en: `Refused: the estimate of ${human(plan.estimate)} is over the ${human(CAP)} limit.`, vi: `Bị từ chối: ước tính ${human(plan.estimate)} vượt giới hạn ${human(CAP)}.` },
    },
    facts,
  );
}

export const purchasesPanelLab: LabDefinition = {
  driver: 'frontend-simulation',
  goal: L(
    `Make the purchases screen fit its limits: every refresh is accepted under a 10 GiB \`--maximum_bytes_billed\`, scans only this week’s partitions, and a month of refreshes costs at most $${MONTHLY_BUDGET_USD} on demand.`,
    `Đưa màn hình lượt mua vào khuôn khổ: mọi lần làm mới đều được chấp nhận với \`--maximum_bytes_billed\` 10 GiB, chỉ quét các partition của tuần này, và một tháng làm mới tốn tối đa $${MONTHLY_BUDGET_USD} theo giá on-demand.`,
  ),
  brief: L(
    'An operations screen shows the 100 newest purchases of the current week (ISO week 11, 9–15 March 2026) and refreshes every 5 minutes. It reads `analytics.events`: 540 days of history, about 25 million events a day in 12 columns, of which 2% are purchases. The query already ends in `ORDER BY event_ts DESC LIMIT 100`, and it is still refused. Change the query and the table, then read the dry-run estimate, the job statistics and the monthly price. Prices are for the US multi-region: $6.25 per TiB scanned.',
    'Một màn hình vận hành hiển thị 100 lượt mua mới nhất trong tuần (tuần ISO 11, 9–15/3/2026) và làm mới 5 phút một lần. Nó đọc `analytics.events`: 540 ngày lịch sử, mỗi ngày khoảng 25 triệu sự kiện trong 12 cột, trong đó 2% là lượt mua. Query đã kết thúc bằng `ORDER BY event_ts DESC LIMIT 100` mà vẫn bị từ chối. Hãy thay đổi query và bảng, rồi đọc con số ước tính của dry run, thống kê của job và chi phí mỗi tháng. Giá tính theo multi-region US: $6,25 cho mỗi TiB được quét.',
  ),
  params: [
    {
      id: 'projection',
      kind: 'select',
      label: L('Columns', 'Các cột'),
      options: [
        { value: 'star', label: same('SELECT *') },
        { value: 'needed', label: same('SELECT event_ts, user_id, country, revenue') },
      ],
      default: 'star',
    },
    {
      id: 'filter',
      kind: 'select',
      label: L('Filter for this week', 'Điều kiện lọc tuần này'),
      help: L('All three return exactly the same rows.', 'Cả ba đều trả về đúng những dòng như nhau.'),
      options: [
        { value: 'iso-week', label: same("FORMAT_TIMESTAMP('%G-W%V', event_ts) = '2026-W11'") },
        { value: 'date', label: same("DATE(event_ts) BETWEEN '2026-03-09' AND '2026-03-15'") },
        { value: 'range', label: same("event_ts >= '2026-03-09' AND event_ts < '2026-03-16'") },
      ],
      default: 'iso-week',
    },
    {
      id: 'partitioning',
      kind: 'select',
      label: L('PARTITION BY', 'PARTITION BY'),
      options: [
        { value: 'none', label: L('Not partitioned', 'Không partition') },
        { value: 'day', label: L('DATE(event_ts): one per day', 'DATE(event_ts): mỗi ngày một partition') },
        { value: 'hour', label: L('TIMESTAMP_TRUNC(event_ts, HOUR): one per hour', 'TIMESTAMP_TRUNC(event_ts, HOUR): mỗi giờ một partition') },
      ],
      default: 'none',
    },
    {
      id: 'clustering',
      kind: 'select',
      label: L('CLUSTER BY', 'CLUSTER BY'),
      help: L('The order matters: rows are sorted by the first column, then by the second.', 'Thứ tự có ý nghĩa: các dòng được sắp theo cột thứ nhất, rồi mới đến cột thứ hai.'),
      options: [
        { value: 'none', label: L('Not clustered', 'Không cluster') },
        { value: 'user', label: same('user_id') },
        { value: 'country-first', label: same('country, event_name') },
        { value: 'event-first', label: same('event_name, country') },
      ],
      default: 'none',
    },
  ],
  simulate: (config) => simulate(configFrom(config)),
  evaluate: (_trace, config) => evaluateConfig(configFrom(config)),
};
