import { L } from '@techverse/i18n';
import { traceBuilder, type StatePanel, type Trace, type TraceLink, type TraceNode } from '@techverse/lab-engine';
import { count } from '../data-lake/lake';
import {
  ALL_COLUMNS,
  billedBytes,
  bytesOf,
  COLUMNS,
  dollars,
  dryRunMessage,
  FIRST_DAY,
  human,
  LANES,
  LINKS,
  MINIMUM_BILLED,
  NODES,
  partitionBytes,
  planQuery,
  RETAINED_DAYS,
  rowsOn,
  TODAY,
  usdFor,
  type Query,
  type QueryPlan,
  type TableLayout,
} from './bigquery';
import { dryRunSteps, panelSql, planPanel, refreshSteps, REFRESHES_PER_MONTH, statisticsPanel, terminal, WEEK_DAYS, WEEK_FROM, type PanelConfig } from './panel';

/**
 * Three scenarios on the table model from `bigquery.ts`: what `LIMIT` does
 * not save, how partition and block pruning cut a scan at two different
 * moments, and how a repeated question is answered from the results cache or
 * from a materialized view.
 */

const DAILY: TableLayout = { partitioning: 'day', clustering: 'none' };
const everyDay = (columns: string[]): Query => ({ columns, from: FIRST_DAY, to: TODAY, prunable: false });

// --- SELECT * … LIMIT 10 -------------------------------------------------------------------

const THREE_COLUMNS = ['event_ts', 'event_name', 'revenue'];

/** Bytes of each column in the newest partition, widest first. */
function columnsPanel(selected: string[]): StatePanel {
  const day = partitionBytes(TODAY);
  return {
    id: 'columns',
    nodeId: 'storage',
    title: L('Columns of analytics.events, one day', 'Các cột của analytics.events, một ngày'),
    columns: [L('column', 'cột'), L('type', 'kiểu'), L('bytes', 'số byte'), L('share', 'tỉ trọng'), L('read', 'được đọc')],
    rows: COLUMNS.map((column) => ({ column, bytes: partitionBytes(TODAY, [column.name]) }))
      .sort((a, b) => b.bytes - a.bytes)
      .map(({ column, bytes }) => [column.name, column.type, human(bytes), `${((bytes / day) * 100).toFixed(1)}%`, selected.includes(column.name) ? 'x' : '']),
  };
}

export function selectStarLimit(): Trace {
  const t = traceBuilder({ id: 'bigquery-select-star', title: L('SELECT * … LIMIT 10', 'SELECT * … LIMIT 10'), nodes: NODES, links: LINKS, lanes: LANES });
  const star = planQuery(DAILY, everyDay(ALL_COLUMNS));
  const three = planQuery(DAILY, everyDay(THREE_COLUMNS));

  t.phase(L('SELECT * … LIMIT 10', 'SELECT * … LIMIT 10'));
  t.hop('client', 'api', {
    duration: 40,
    title: L('“Just ten rows”', '“Mười dòng thôi mà”'),
    detail: L(
      'An analyst wants to see what the table looks like. Ten rows sound harmless, so the query goes out without a dry run.',
      'Một analyst muốn xem bảng trông ra sao. Mười dòng nghe thật vô hại, nên query được gửi đi mà không dry run trước.',
    ),
    packet: { id: 'star', summary: 'SELECT * FROM analytics.events LIMIT 10', tone: 'data', layers: [{ name: 'BigQuery', fields: [{ name: 'query', value: 'SELECT * FROM analytics.events LIMIT 10' }] }] },
  });
  t.hop('api', 'slots', {
    duration: 40,
    title: L('Compute is assigned', 'Cấp phát tính toán'),
    detail: L(
      'There is no cluster to start and no server that owns this table. BigQuery hands the stages to slots from a shared pool; on demand, a project can use up to 2,000 at once.',
      'Không có cluster nào phải khởi động, cũng không có server nào sở hữu bảng này. BigQuery giao các stage cho slot lấy từ một pool dùng chung; với on-demand, một project dùng được tối đa 2.000 slot cùng lúc.',
    ),
  });
  t.hop('storage', 'slots', {
    duration: 600,
    status: 'error',
    title: { en: `12 columns × ${RETAINED_DAYS} partitions`, vi: `12 cột × ${RETAINED_DAYS} partition` },
    detail: {
      en: `Storage is columnar: each column of each partition is a separate set of blocks. \`*\` asks for all 12 columns, and without a filter on \`event_ts\` all ${RETAINED_DAYS} partitions qualify. That is the whole table, ${human(star.processed)}.`,
      vi: `Dữ liệu được lưu theo cột: mỗi cột của mỗi partition là một nhóm block riêng. \`*\` đòi cả 12 cột, và không có điều kiện lọc trên \`event_ts\` thì cả ${RETAINED_DAYS} partition đều hợp lệ. Tức là trọn cả bảng, ${human(star.processed)}.`,
    },
    state: [columnsPanel(ALL_COLUMNS)],
  });
  t.local('slots', {
    duration: 10,
    title: L('LIMIT 10 is applied last', 'LIMIT 10 được áp sau cùng'),
    detail: L(
      '`LIMIT` decides how many rows are returned, not how many are read. On a table that is not clustered, the charge is for the full columns whatever the limit says.',
      '`LIMIT` quyết định trả về bao nhiêu dòng, chứ không quyết định đọc bao nhiêu dòng. Trên một bảng không được cluster, bạn bị tính tiền trọn các cột, bất kể limit là bao nhiêu.',
    ),
  });
  t.hop('slots', 'api', { duration: 20, title: L('10 rows', '10 dòng'), detail: L('Ten arbitrary rows: there was no `ORDER BY`.', 'Mười dòng bất kỳ: query không hề có `ORDER BY`.') });
  t.hop('api', 'client', {
    duration: 30,
    status: 'error',
    title: { en: `Billed ${human(star.billed)}: ${dollars(usdFor(star.billed))}`, vi: `Tính tiền ${human(star.billed)}: ${dollars(usdFor(star.billed))}` },
    detail: {
      en: `Ten rows cost ${dollars(usdFor(star.billed))}. Cancelling would not reliably help either: a cancelled query may be charged up to its full cost.`,
      vi: `Mười dòng tốn ${dollars(usdFor(star.billed))}. Huỷ giữa chừng cũng không chắc cứu được: query bị huỷ vẫn có thể bị tính tới toàn bộ chi phí.`,
    },
    state: [statisticsPanel(star)],
  });

  t.phase(L('Name the columns', 'Gọi đích danh các cột'));
  t.hop('client', 'api', {
    duration: 40,
    title: L('Dry run with 3 columns', 'Dry run với 3 cột'),
    detail: L('The same exploration, but asking only for `event_ts`, `event_name` and `revenue`, and asking for the price first.', 'Vẫn là việc khám phá ấy, nhưng chỉ xin `event_ts`, `event_name` và `revenue`, và hỏi giá trước.'),
    packet: { id: 'three', summary: 'SELECT event_ts, event_name, revenue FROM analytics.events LIMIT 10', tone: 'data', layers: [{ name: 'BigQuery', fields: [{ name: 'dryRun', value: 'true' }] }] },
  });
  t.hop('api', 'client', {
    duration: 30,
    status: 'success',
    title: { en: `Estimate: ${human(three.estimate)}`, vi: `Ước tính: ${human(three.estimate)}` },
    detail: {
      en: `Three narrow columns are ${((three.estimate / star.estimate) * 100).toFixed(1)}% of the bytes, so ${dollars(usdFor(three.billed))} instead of ${dollars(usdFor(star.billed))}. The number of rows did not change; the width did.`,
      vi: `Ba cột hẹp chỉ chiếm ${((three.estimate / star.estimate) * 100).toFixed(1)}% số byte, nên giá là ${dollars(usdFor(three.billed))} thay vì ${dollars(usdFor(star.billed))}. Số dòng không đổi; thứ thay đổi là bề ngang.`,
    },
    state: [terminal('dry-run', dryRunMessage(three)), columnsPanel(THREE_COLUMNS)],
  });

  t.phase(L('Do not query at all', 'Không query gì cả'));
  t.hop('client', 'api', {
    duration: 30,
    title: L('bq head', 'bq head'),
    detail: L(
      'To look at sample rows, `bq head -n 10 analytics.events` or the Preview tab in the console reads the table directly through `tabledata.list`. It is not a query job.',
      'Để xem vài dòng mẫu, `bq head -n 10 analytics.events` hoặc tab Preview trong console đọc thẳng bảng qua `tabledata.list`. Đó không phải là một query job.',
    ),
  });
  t.hop('api', 'client', {
    duration: 20,
    status: 'success',
    title: L('10 rows, $0', '10 dòng, $0'),
    detail: L('No slots, no bytes billed, and every column is there.', 'Không slot, không byte nào bị tính tiền, và đủ mọi cột.'),
  });

  return t.build(
    {
      ok: true,
      code: 'compared',
      summary: {
        en: `The same ten rows: ${dollars(usdFor(star.billed))} with SELECT *, ${dollars(usdFor(three.billed))} with three columns, nothing with bq head.`,
        vi: `Cùng mười dòng ấy: ${dollars(usdFor(star.billed))} với SELECT *, ${dollars(usdFor(three.billed))} với ba cột, và miễn phí với bq head.`,
      },
    },
    { starBytes: star.billed, threeColumnBytes: three.billed },
  );
}

// --- Partition pruning, then block pruning ---------------------------------------------------

export function twoPrunings(): Trace {
  const t = traceBuilder({ id: 'bigquery-pruning', title: L('Partitions first, then blocks', 'Partition trước, block sau'), nodes: NODES, links: LINKS, lanes: LANES });
  const good: PanelConfig = { projection: 'needed', filter: 'range', partitioning: 'day', clustering: 'event-first' };
  const bad: PanelConfig = { ...good, filter: 'iso-week' };
  const run = (config: PanelConfig): QueryPlan => {
    const plan = planPanel(config);
    dryRunSteps(t, config, plan);
    refreshSteps(t, config, plan);
    return plan;
  };

  t.phase(L('A filter that prunes', 'Điều kiện lọc prune được'));
  const pruned = run(good);
  t.phase(L('The same week, wrapped in a function', 'Vẫn tuần ấy, nhưng bọc trong hàm'));
  t.local('client', {
    title: L('An equivalent filter', 'Một điều kiện tương đương'),
    detail: L(
      'Someone tidies the query up to use ISO week numbers. It returns exactly the same rows, so no test notices.',
      'Có người dọn lại query cho gọn, dùng số tuần ISO. Nó trả về đúng những dòng cũ, nên không test nào phát hiện ra.',
    ),
    state: [terminal('sql', panelSql(bad))],
  });
  const unpruned = run(bad);

  return t.build(
    {
      ok: true,
      code: 'compared',
      summary: {
        en: `Partition pruning set the estimate (${human(pruned.estimate)} or ${human(unpruned.estimate)}); block pruning decided the bill (${human(pruned.billed)} or ${human(unpruned.billed)}).`,
        vi: `Partition pruning quyết định con số ước tính (${human(pruned.estimate)} hay ${human(unpruned.estimate)}); block pruning quyết định hoá đơn (${human(pruned.billed)} hay ${human(unpruned.billed)}).`,
      },
    },
    { prunedEstimate: pruned.estimate, prunedBilled: pruned.billed, unprunedEstimate: unpruned.estimate, unprunedBilled: unpruned.billed },
  );
}

// --- Asking again: results cache, then a materialized view ------------------------------------

const REPORT_COLUMNS = ['event_ts', 'event_name', 'country', 'revenue'];
const COUNTRIES = 8;
/** DATE 8 + STRING(2) 4 + INT64 8 + NUMERIC 16 bytes. */
const VIEW_ROW_BYTES = 36;
const BATCH_MINUTES = 10;

const REPORT_SQL = [
  'SELECT DATE(event_ts) AS day, country, COUNT(*) AS purchases, SUM(revenue) AS revenue',
  'FROM analytics.events',
  "WHERE event_name = 'purchase'",
  "  AND DATE(event_ts) BETWEEN '2026-03-09' AND '2026-03-15'",
  'GROUP BY day, country',
].join('\n');

const VIEW_SQL = [
  'CREATE MATERIALIZED VIEW analytics.purchases_by_day',
  'CLUSTER BY day, country',
  'AS SELECT DATE(event_ts) AS day, country, COUNT(*) AS purchases, SUM(revenue) AS revenue',
  '   FROM analytics.events',
  "   WHERE event_name = 'purchase'",
  '   GROUP BY day, country;',
].join('\n');

const REPEAT_NODES: TraceNode[] = [
  ...NODES.map((node) => (node.id === 'client' ? { ...node, label: L('Dashboard', 'Dashboard'), caption: L('daily purchases', 'lượt mua theo ngày') } : node)),
  { id: 'cache', kind: 'cache', label: L('Results cache', 'Cache kết quả'), caption: 'cacheHit · ~24 h', position: { x: 270, y: -80 } },
  { id: 'view', kind: 'storage', label: L('Materialized view', 'Materialized view'), caption: 'analytics.purchases_by_day', position: { x: 800, y: 120 } },
];
const REPEAT_LINKS: TraceLink[] = [
  ...LINKS,
  { id: 'api-cache', a: 'api', b: 'cache', label: L('same text?', 'cùng văn bản?'), logical: true },
  { id: 'slots-view', a: 'slots', b: 'view', label: L('aggregates', 'kết quả tổng hợp') },
  { id: 'storage-view', a: 'storage', b: 'view', label: L('refresh', 'làm mới'), logical: true },
];

export function askAgain(): Trace {
  const t = traceBuilder({ id: 'bigquery-ask-again', title: L('The same question, again and again', 'Cùng một câu hỏi, hỏi đi hỏi lại'), nodes: REPEAT_NODES, links: REPEAT_LINKS, lanes: ['client', 'cache', 'api', 'slots', 'storage', 'view'] });
  const full = planQuery(DAILY, { columns: REPORT_COLUMNS, from: WEEK_FROM, to: TODAY, prunable: true });
  const viewBytes = RETAINED_DAYS * COUNTRIES * VIEW_ROW_BYTES;
  const batchRows = Math.round(rowsOn(TODAY) / ((24 * 60) / BATCH_MINUTES) / 1000) * 1000;
  const deltaBytes = Math.round((bytesOf(REPORT_COLUMNS, { add_to_cart: 70, begin_checkout: 30, page_view: 560, product_view: 270, purchase: 20, search: 50 }) * batchRows) / 1000);
  // Two tables are referenced, the view and its base table, and each has the 10 MiB minimum.
  const viaView = billedBytes(viewBytes) + billedBytes(deltaBytes);

  t.phase(L('First time', 'Lần đầu'));
  t.hop('client', 'api', { duration: 40, title: L('Purchases by day and country', 'Lượt mua theo ngày và quốc gia'), detail: L('A dashboard tile asks for this week’s purchases by day and country.', 'Một ô trên dashboard hỏi số lượt mua của tuần này theo ngày và quốc gia.'), state: [terminal('report-sql', REPORT_SQL)] });
  t.hop('api', 'cache', { duration: 5, title: L('Not cached', 'Chưa có trong cache'), detail: L('Nobody has asked this before, so there is no stored result.', 'Chưa ai hỏi câu này, nên chưa có kết quả nào được lưu.') });
  t.hop('storage', 'slots', {
    duration: 180,
    title: { en: `${WEEK_DAYS} partitions, 4 columns`, vi: `${WEEK_DAYS} partition, 4 cột` },
    detail: { en: `${human(full.processed)} are read and aggregated down to ${WEEK_DAYS * COUNTRIES} rows.`, vi: `${human(full.processed)} được đọc rồi tổng hợp lại còn ${WEEK_DAYS * COUNTRIES} dòng.` },
  });
  t.hop('slots', 'api', { duration: 20, title: { en: `${WEEK_DAYS * COUNTRIES} rows`, vi: `${WEEK_DAYS * COUNTRIES} dòng` }, detail: L('The result is also written to a temporary table: that is the results cache.', 'Kết quả đồng thời được ghi vào một bảng tạm: đó chính là cache kết quả.') });
  t.hop('api', 'client', { duration: 20, title: { en: `Billed ${human(full.billed)}`, vi: `Tính tiền ${human(full.billed)}` }, detail: { en: `${dollars(usdFor(full.billed))} for this load of the tile.`, vi: `${dollars(usdFor(full.billed))} cho lần tải ô này.` }, state: [statisticsPanel(full)] });

  t.phase(L('Same text, unchanged table', 'Cùng văn bản, bảng chưa đổi'));
  t.hop('client', 'api', { duration: 30, title: L('Reload', 'Tải lại'), detail: L('The same user reloads the dashboard a minute later. The query text is identical, character for character.', 'Cùng người dùng đó tải lại dashboard sau một phút. Văn bản query giống hệt, đến từng ký tự.') });
  t.hop('cache', 'api', {
    duration: 10,
    status: 'success',
    title: L('Cache hit', 'Cache hit'),
    detail: L(
      'The stored result is returned: no slots, no bytes, no charge. By default the cache is per user; sharing it between users needs the Enterprise or Enterprise Plus edition.',
      'Kết quả đã lưu được trả về: không slot, không byte, không mất tiền. Mặc định cache là của riêng từng người dùng; muốn dùng chung giữa nhiều người thì cần edition Enterprise hoặc Enterprise Plus.',
    ),
    state: [statisticsPanel({ ...full, estimate: 0, processed: 0, billed: 0, partitionsScanned: 0, blocksScanned: 0 }, true)],
  });

  t.phase({ en: `${BATCH_MINUTES} minutes later`, vi: `${BATCH_MINUTES} phút sau` });
  t.hop('api', 'storage', {
    duration: 60,
    title: { en: `A load job appends ${count(batchRows)} rows`, vi: `Một load job nối thêm ${count(batchRows)} dòng` },
    detail: L('New events land in today’s partition. The table has changed.', 'Sự kiện mới vào partition của hôm nay. Bảng đã thay đổi.'),
  });
  t.hop('client', 'api', { duration: 30, title: L('Reload', 'Tải lại'), detail: L('The same text once more.', 'Lại đúng văn bản ấy.') });
  t.hop('api', 'cache', {
    duration: 5,
    status: 'error',
    title: L('Cache miss', 'Cache miss'),
    detail: L(
      'Any change to a referenced table discards the cached result. So does changing the query text, even whitespace or a comment, or calling a function such as `CURRENT_DATE()`.',
      'Bất kỳ thay đổi nào ở một bảng được tham chiếu cũng làm kết quả trong cache mất hiệu lực. Đổi văn bản query cũng vậy, dù chỉ là khoảng trắng hay một chú thích, hoặc gọi một hàm như `CURRENT_DATE()`.',
    ),
  });
  t.hop('storage', 'slots', {
    duration: 180,
    status: 'error',
    title: { en: `${human(full.processed)} again`, vi: `Lại ${human(full.processed)}` },
    detail: {
      en: `Six of the seven days cannot have changed, and they are read again anyway. At one reload every 5 minutes that is ${dollars(usdFor(full.billed) * REFRESHES_PER_MONTH)} a month for one tile.`,
      vi: `Sáu trong bảy ngày không thể nào thay đổi, vậy mà vẫn bị đọc lại. Cứ 5 phút tải lại một lần thì một ô này tốn ${dollars(usdFor(full.billed) * REFRESHES_PER_MONTH)} mỗi tháng.`,
    },
  });

  t.phase(L('With a materialized view', 'Với materialized view'));
  t.hop('client', 'api', {
    duration: 40,
    title: L('Create the view', 'Tạo view'),
    detail: L('The aggregation is stored as a materialized view. The dashboard’s own query is not touched.', 'Phép tổng hợp được lưu thành một materialized view. Query của dashboard không hề bị đụng tới.'),
    state: [terminal('view-sql', VIEW_SQL)],
  });
  t.hop('storage', 'view', {
    duration: 300,
    title: { en: `${count(RETAINED_DAYS * COUNTRIES)} rows, ${human(viewBytes)}`, vi: `${count(RETAINED_DAYS * COUNTRIES)} dòng, ${human(viewBytes)}` },
    detail: {
      en: `Building it reads the four columns once. From then on BigQuery refreshes it in the background, by default no more often than every 30 minutes, reading only what changed. Refreshes are billed like queries.`,
      vi: `Lần dựng đầu đọc bốn cột đó một lượt. Từ đó BigQuery tự làm mới nó ở chế độ nền, mặc định không dày hơn 30 phút một lần, và chỉ đọc phần đã thay đổi. Các lần làm mới cũng bị tính tiền như query.`,
    },
  });
  t.hop('client', 'api', { duration: 30, title: L('Reload', 'Tải lại'), detail: L('Another batch has landed, so the cache cannot help. The query still names `analytics.events`.', 'Lại có một đợt dữ liệu mới, nên cache không giúp được. Query vẫn gọi tên `analytics.events`.') });
  t.local('api', {
    duration: 5,
    title: L('Smart tuning rewrites the query', 'Smart tuning viết lại query'),
    detail: L(
      'The view covers every row and column the query needs, so the planner answers from the view instead of the base table.',
      'View chứa đủ mọi dòng và cột mà query cần, nên bộ lập kế hoạch trả lời từ view thay vì từ bảng gốc.',
    ),
  });
  t.hop('view', 'slots', { duration: 20, status: 'success', title: L('Read the aggregates', 'Đọc kết quả tổng hợp'), detail: L('A few rows per day instead of 25 million.', 'Mỗi ngày vài dòng thay vì 25 triệu.') });
  t.hop('storage', 'slots', {
    duration: 30,
    title: { en: `Plus the new rows: ${human(deltaBytes)}`, vi: `Cộng phần dòng mới: ${human(deltaBytes)}` },
    detail: L(
      'Rows that arrived after the last refresh are read from the base table and merged in, so the answer is never stale unless you allow it with `max_staleness`.',
      'Những dòng tới sau lần làm mới gần nhất được đọc từ bảng gốc rồi gộp vào, nên câu trả lời không bao giờ cũ, trừ khi bạn cho phép bằng `max_staleness`.',
    ),
  });
  t.hop('api', 'client', {
    duration: 20,
    status: 'success',
    title: { en: `Billed ${human(viaView)}`, vi: `Tính tiền ${human(viaView)}` },
    detail: {
      en: `Both reads are under the ${human(MINIMUM_BILLED)} minimum per table, so the minimum is what is billed: ${dollars(usdFor(viaView) * REFRESHES_PER_MONTH)} a month instead of ${dollars(usdFor(full.billed) * REFRESHES_PER_MONTH)}, plus the refreshes.`,
      vi: `Cả hai lượt đọc đều dưới mức tối thiểu ${human(MINIMUM_BILLED)} cho mỗi bảng, nên bạn trả đúng mức tối thiểu: ${dollars(usdFor(viaView) * REFRESHES_PER_MONTH)} mỗi tháng thay vì ${dollars(usdFor(full.billed) * REFRESHES_PER_MONTH)}, cộng tiền các lần làm mới view.`,
    },
  });

  return t.build(
    {
      ok: true,
      code: 'compared',
      summary: {
        en: `First run ${human(full.billed)}, cache hit 0 bytes, after a load ${human(full.billed)} again, through the materialized view ${human(viaView)}.`,
        vi: `Lần đầu ${human(full.billed)}, cache hit 0 byte, sau một đợt nạp lại là ${human(full.billed)}, qua materialized view chỉ còn ${human(viaView)}.`,
      },
    },
    { fullBytes: full.billed, viaViewBytes: viaView },
  );
}
