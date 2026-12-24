import { L } from '@techverse/i18n';
import type { StatePanel, TraceBuilder } from '@techverse/lab-engine';
import { outputPanel } from '../airflow-windmill/airflow';
import { count } from '../data-lake/lake';
import {
  ALL_COLUMNS,
  billedBytes,
  capMessage,
  dayNumber,
  dollars,
  dryRunMessage,
  FIRST_DAY,
  GIB,
  human,
  planQuery,
  TODAY,
  usdFor,
  type Clustering,
  type Partitioning,
  type QueryPlan,
  type TableLayout,
} from './bigquery';

/**
 * The query this building keeps coming back to: an operations screen that
 * shows the 100 newest purchases of the current week and refreshes every five
 * minutes. The lab changes the table and the query; the visualization replays
 * two versions of it. Both use the steps below.
 */

export type Projection = 'star' | 'needed';
export type WeekFilter = 'iso-week' | 'date' | 'range';

export interface PanelConfig {
  projection: Projection;
  filter: WeekFilter;
  partitioning: Partitioning;
  clustering: Clustering;
}

export const WEEK_FROM = dayNumber('2026-03-09');
export const WEEK_DAYS = TODAY - WEEK_FROM + 1;
/** `--maximum_bytes_billed` on the panel's service account: 10 GiB. */
export const CAP = 10 * GIB;
/** One refresh every 5 minutes for a 31-day month. */
export const REFRESHES_PER_MONTH = 288 * 31;
export const MONTHLY_BUDGET_USD = 50;

const SELECTED = ['event_ts', 'user_id', 'country', 'revenue'];

const FILTER_SQL: Record<WeekFilter, string> = {
  'iso-week': "FORMAT_TIMESTAMP('%G-W%V', event_ts) = '2026-W11'",
  date: "DATE(event_ts) BETWEEN '2026-03-09' AND '2026-03-15'",
  range: "event_ts >= TIMESTAMP '2026-03-09'\n  AND event_ts <  TIMESTAMP '2026-03-16'",
};

const CLUSTER_SQL: Record<Clustering, string> = { none: '', 'event-first': 'event_name, country', 'country-first': 'country, event_name', user: 'user_id' };

export function panelSql({ projection, filter }: Pick<PanelConfig, 'projection' | 'filter'>): string {
  return [
    `SELECT ${projection === 'star' ? '*' : SELECTED.join(', ')}`,
    'FROM analytics.events',
    "WHERE event_name = 'purchase'",
    `  AND ${FILTER_SQL[filter]}`,
    'ORDER BY event_ts DESC',
    'LIMIT 100',
  ].join('\n');
}

export function tableDdl({ partitioning, clustering }: TableLayout): string {
  return [
    'CREATE TABLE analytics.events',
    ...(partitioning === 'none' ? [] : [`PARTITION BY ${partitioning === 'day' ? 'DATE(event_ts)' : 'TIMESTAMP_TRUNC(event_ts, HOUR)'}`]),
    ...(clustering === 'none' ? [] : [`CLUSTER BY ${CLUSTER_SQL[clustering]}`]),
    'AS SELECT * FROM staging.events;',
  ].join('\n');
}

export function planPanel({ projection, filter, partitioning, clustering }: PanelConfig): QueryPlan {
  return planQuery(
    { partitioning, clustering },
    {
      columns: projection === 'star' ? ALL_COLUMNS : [...SELECTED, 'event_name'],
      from: WEEK_FROM,
      to: TODAY,
      // DATE(ts) is on BigQuery's list of functions that still prune; FORMAT_TIMESTAMP only with %F, %Y-%m-%d or %Y%m%d.
      prunable: filter !== 'iso-week',
      event: 'purchase',
    },
  );
}

export const terminal = (id: string, output: string, nodeId = 'client', title = L('Terminal', 'Terminal')) => outputPanel(id, nodeId, output.startsWith('$') ? 'shell' : 'output', output, title);

export function layoutPanel(layout: TableLayout, plan: QueryPlan): StatePanel {
  return {
    id: 'table',
    nodeId: 'storage',
    title: L('Table analytics.events', 'Bảng analytics.events'),
    rows: [
      { label: 'timePartitioning', value: layout.partitioning === 'none' ? 'null' : `${layout.partitioning.toUpperCase()} on event_ts` },
      { label: 'clustering', value: CLUSTER_SQL[layout.clustering] || 'null' },
      { label: L('partitions', 'số partition'), value: count(plan.partitionsTotal) },
      { label: L('days kept', 'số ngày lưu giữ'), value: String((layout.last ?? TODAY) - (layout.first ?? FIRST_DAY) + 1) },
    ],
  };
}

/** The fields `bq show --format=prettyjson -j` reports for a finished query job, plus the model's block count. */
export function statisticsPanel(plan: QueryPlan, cacheHit = false): StatePanel {
  const bytes = (value: number) => `${value} (${human(value)})`;
  const outOf = (part: number, total: number) => L(`${count(part)} of ${count(total)}`, `${count(part)} trên ${count(total)}`);
  return {
    id: 'statistics',
    nodeId: 'api',
    title: L('Job statistics', 'Thống kê của job'),
    rows: [
      { label: 'cacheHit', value: String(cacheHit) },
      { label: 'estimatedBytesProcessed', value: bytes(plan.estimate) },
      { label: 'totalPartitionsProcessed', value: plan.partitionsTotal === 0 ? L('0 (not partitioned)', '0 (không partition)') : outOf(plan.partitionsScanned, plan.partitionsTotal) },
      { label: L('blocks read (model)', 'block đã đọc (theo mô hình)'), value: outOf(plan.blocksScanned, plan.blocksTotal) },
      { label: 'totalBytesProcessed', value: bytes(plan.processed) },
      { label: 'totalBytesBilled', value: bytes(plan.billed) },
      { label: L('on-demand price', 'giá on-demand'), value: dollars(usdFor(plan.billed)) },
    ],
  };
}

const prunes = (plan: QueryPlan) => plan.partitionsTotal > 0 && plan.partitionsScanned < plan.partitionsTotal;

/** `bq query --dry_run`: the planner answers from metadata alone. */
export function dryRunSteps(t: TraceBuilder, config: PanelConfig, plan: QueryPlan): void {
  const sql = panelSql(config);
  t.hop('client', 'api', {
    duration: 40,
    title: L('Dry run', 'Dry run'),
    detail: L(
      '`bq query --dry_run` sends the query to be planned but not executed. It uses no slots and costs nothing.',
      '`bq query --dry_run` gửi query đi để lập kế hoạch chứ không thực thi. Nó không dùng slot nào và không tốn tiền.',
    ),
    packet: {
      id: `dry-${config.projection}-${config.filter}`,
      summary: 'jobs.insert  dryRun=true',
      tone: 'http',
      layers: [{ name: 'BigQuery', fields: [{ name: 'dryRun', value: 'true' }, { name: 'query', value: sql }] }],
    },
    state: [layoutPanel(config, plan)],
  });
  t.hop('api', 'storage', {
    duration: 30,
    status: plan.partitionsTotal > 0 && !prunes(plan) ? 'error' : 'delivered',
    title:
      plan.partitionsTotal === 0
        ? L('No partitions to choose from', 'Không có partition nào để chọn')
        : { en: `${count(plan.partitionsScanned)} of ${count(plan.partitionsTotal)} partitions`, vi: `${count(plan.partitionsScanned)} trên ${count(plan.partitionsTotal)} partition` },
    detail:
      plan.partitionsTotal === 0
        ? L(
            'The planner reads metadata only. The table is not partitioned, so the date filter cannot narrow anything down: it will be applied row by row, after the rows have been read and charged.',
            'Bộ lập kế hoạch chỉ đọc metadata. Bảng không được partition nên điều kiện ngày chẳng thu hẹp được gì: nó sẽ được áp lên từng dòng, sau khi các dòng đã bị đọc và đã bị tính tiền.',
          )
        : prunes(plan)
          ? {
              en: `The filter isolates \`event_ts\`, or wraps it only in \`DATE()\`, and compares it with constants, so the planner can list the matching partitions before any data is read. The other ${count(plan.partitionsTotal - plan.partitionsScanned)} are not scanned and not charged.`,
              vi: `Điều kiện lọc để \`event_ts\` đứng riêng, hoặc chỉ bọc nó trong \`DATE()\`, rồi so với hằng số, nên bộ lập kế hoạch liệt kê được các partition khớp trước khi đọc bất kỳ dữ liệu nào. ${count(plan.partitionsTotal - plan.partitionsScanned)} partition còn lại không bị quét và không bị tính tiền.`,
            }
          : {
              en: `\`FORMAT_TIMESTAMP('%G-W%V', event_ts)\` is correct SQL, but BigQuery cannot turn it back into a range of days. Every one of the ${count(plan.partitionsTotal)} partitions might match, so all of them stay in the scan.`,
              vi: `\`FORMAT_TIMESTAMP('%G-W%V', event_ts)\` là SQL đúng, nhưng BigQuery không suy ngược nó ra được một khoảng ngày. Partition nào trong ${count(plan.partitionsTotal)} partition cũng có thể khớp, nên tất cả đều nằm trong phần phải quét.`,
            },
  });
  t.hop('api', 'client', {
    duration: 30,
    title: { en: `Estimate: ${human(plan.estimate)}`, vi: `Ước tính: ${human(plan.estimate)}` },
    detail:
      config.projection === 'star'
        ? L(
            'The estimate is the size of every selected column in every partition left. `SELECT *` selects all 12, including the wide ones this screen never shows: `params`, `user_agent` and `page_url`.',
            'Ước tính là kích thước của mọi cột được chọn trong mọi partition còn lại. `SELECT *` chọn cả 12 cột, kể cả những cột rất nặng mà màn hình này không bao giờ hiển thị: `params`, `user_agent` và `page_url`.',
          )
        : L(
            'The estimate is the size of the five columns the query mentions, in every partition left. `event_name` counts too: a column used only in `WHERE` still has to be read.',
            'Ước tính là kích thước của năm cột mà query nhắc tới, trong mọi partition còn lại. `event_name` cũng được tính: một cột chỉ dùng trong `WHERE` vẫn phải được đọc.',
          ),
    state: [terminal('dry-run', dryRunMessage(plan))],
  });
}

/** The real run, optionally under `--maximum_bytes_billed`. Returns false when the job is refused. */
export function refreshSteps(t: TraceBuilder, config: PanelConfig, plan: QueryPlan, cap?: number): boolean {
  t.hop('client', 'api', {
    duration: 40,
    title: L('Refresh', 'Làm mới'),
    detail: cap
      ? { en: `The screen runs the query with \`--maximum_bytes_billed=${cap}\` (${human(cap)}).`, vi: `Màn hình chạy query với \`--maximum_bytes_billed=${cap}\` (${human(cap)}).` }
      : L('The screen runs the query for real.', 'Màn hình chạy query thật.'),
  });
  if (cap && billedBytes(plan.estimate) > cap) {
    t.hop('api', 'client', {
      duration: 20,
      status: 'error',
      title: L('Refused: over the byte limit', 'Bị từ chối: vượt giới hạn byte'),
      detail:
        plan.processed < plan.estimate
          ? {
              en: `The limit is compared with the estimate, before the query runs. Clustering would have cut the scan to ${human(plan.billed)}, but that is only discovered while reading, so the job is refused all the same. Nothing is charged, and the screen stays empty.`,
              vi: `Giới hạn được so với con số ước tính, trước khi query chạy. Clustering lẽ ra đã cắt lượng quét xuống còn ${human(plan.billed)}, nhưng điều đó chỉ biết được trong lúc đọc, nên job vẫn bị từ chối. Không mất tiền, và màn hình trống trơn.`,
            }
          : L(
              'The estimate is over the limit, so BigQuery refuses the job before it reads anything. Nothing is charged, and the screen stays empty.',
              'Con số ước tính vượt giới hạn, nên BigQuery từ chối job trước khi đọc bất cứ thứ gì. Không mất tiền, và màn hình trống trơn.',
            ),
      state: [terminal('refused', capMessage(cap, plan.estimate))],
    });
    return false;
  }
  t.hop('api', 'slots', {
    duration: 40,
    title: L('Split the work over slots', 'Chia việc cho các slot'),
    detail: L(
      'The query becomes stages, and each stage runs in parallel on slots, BigQuery’s units of compute. None of them holds any table data; it all comes over the network from storage.',
      'Query được tách thành các stage, và mỗi stage chạy song song trên các slot, đơn vị tính toán của BigQuery. Không slot nào giữ sẵn dữ liệu của bảng; tất cả đều đến từ tầng lưu trữ qua mạng.',
    ),
  });
  const pruned = plan.blocksScanned < plan.blocksTotal;
  t.hop('storage', 'slots', {
    duration: 200,
    status: pruned ? 'success' : 'delivered',
    title: { en: `${count(plan.blocksScanned)} of ${count(plan.blocksTotal)} blocks`, vi: `${count(plan.blocksScanned)} trên ${count(plan.blocksTotal)} block` },
    detail: pruned
      ? {
          en: `Inside each partition the rows are sorted by \`event_name\`, so all purchases sit in one or two neighbouring blocks. The minimum and maximum kept for each block rule out the rest: ${human(plan.processed)} read instead of ${human(plan.estimate)}.`,
          vi: `Bên trong mỗi partition, các dòng được sắp theo \`event_name\`, nên mọi lượt mua nằm gọn trong một hai block liền nhau. Giá trị nhỏ nhất và lớn nhất lưu cho từng block loại hết phần còn lại: đọc ${human(plan.processed)} thay vì ${human(plan.estimate)}.`,
        }
      : config.clustering === 'none'
        ? L(
            'Purchases are 2% of the events and are scattered over every block, so every block is read to find them.',
            'Lượt mua chỉ chiếm 2% số sự kiện và nằm rải rác ở mọi block, nên phải đọc mọi block mới tìm đủ.',
          )
        : config.clustering === 'user'
          ? L(
              'The table is sorted by `user_id`, a column this query does not filter on. Purchases are still scattered over every block.',
              'Bảng được sắp theo `user_id`, cột mà query này không hề lọc. Các lượt mua vẫn nằm rải rác ở mọi block.',
            )
          : L(
              'The table is sorted by `country` first, and the query does not filter on `country`. A filter that skips the first clustering column is not optimised, so every block is read.',
              'Bảng được sắp theo `country` trước tiên, mà query không lọc theo `country`. Điều kiện lọc bỏ qua cột clustering đầu tiên thì không được tối ưu, nên mọi block đều bị đọc.',
            ),
  });
  t.local('slots', {
    duration: 20,
    title: L('Sort, then LIMIT 100', 'Sắp xếp rồi mới LIMIT 100'),
    detail: L(
      'Finding the 100 newest purchases means looking at all of them. `LIMIT` trims the result after the scan, so it saves no bytes here.',
      'Muốn tìm 100 lượt mua mới nhất thì phải xem hết mọi lượt mua. `LIMIT` cắt bớt kết quả sau khi đã quét, nên ở đây nó không tiết kiệm được byte nào.',
    ),
  });
  t.hop('slots', 'api', {
    duration: 20,
    title: L('100 rows', '100 dòng'),
    detail: L('The last stage hands the result back to the job.', 'Stage cuối cùng trả kết quả về cho job.'),
  });
  t.hop('api', 'client', {
    duration: 30,
    title: { en: `Billed ${human(plan.billed)}: ${dollars(usdFor(plan.billed))}`, vi: `Tính tiền ${human(plan.billed)}: ${dollars(usdFor(plan.billed))}` },
    detail: {
      en: `On demand, the price follows \`totalBytesBilled\` and nothing else: not the 100 rows returned, not the time taken. This refresh costs ${dollars(usdFor(plan.billed))}.`,
      vi: `Với on-demand, giá tiền chỉ đi theo \`totalBytesBilled\`: không theo 100 dòng trả về, cũng không theo thời gian chạy. Lần làm mới này tốn ${dollars(usdFor(plan.billed))}.`,
    },
    state: [statisticsPanel(plan)],
  });
  return true;
}
