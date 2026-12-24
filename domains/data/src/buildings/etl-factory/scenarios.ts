import { L, same, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type Packet, type StatePanel, type Trace, type TraceBuilder, type TraceLink, type TraceNode } from '@techverse/lab-engine';

/**
 * One daily batch of order changes: extract from the source database, land the
 * raw file in the lake, transform, pass a quality gate, merge into the fact
 * table, refresh the dashboard. The variant renames a source column upstream
 * and shows the gate failing closed.
 */

const RUN_DATE = '2026-03-14';
const NEXT_DATE = '2026-03-15';
const PREVIOUS_DATE = '2026-03-13';

const EXTRACTED = 12480;
const DEDUPLICATED = 11902;
const INSERTED = 10455;
const UPDATED = DEDUPLICATED - INSERTED;
const FACT_ROWS_BEFORE = 1204331;
const WEEK_AVERAGE = 11640;

const EXTRACT_SQL = 'SELECT * FROM order_changes WHERE updated_at >= $1 AND updated_at < $2';
const MERGE_SQL =
  'MERGE INTO analytics.fact_orders f USING staging.orders_clean s ON f.order_id = s.order_id ' +
  'WHEN MATCHED THEN UPDATE SET status = s.status, amount = s.amount, updated_at = s.updated_at ' +
  'WHEN NOT MATCHED THEN INSERT (order_id, customer_key, status, amount, currency, order_date, updated_at) ' +
  'VALUES (s.order_id, s.customer_key, s.status, s.amount, s.currency, s.order_date, s.updated_at)';
const DASHBOARD_SQL =
  'SELECT order_date, SUM(amount) AS revenue, COUNT(*) AS orders FROM analytics.fact_orders ' +
  'WHERE order_date >= CURRENT_DATE - 7 GROUP BY order_date ORDER BY order_date';

const NODES: TraceNode[] = [
  { id: 'source', kind: 'database', label: L('Orders database', 'CSDL đơn hàng'), caption: 'PostgreSQL · read replica', position: { x: 0, y: 140 } },
  { id: 'scheduler', kind: 'process', label: L('Scheduler', 'Bộ lập lịch'), caption: 'orders_daily · 02:00 UTC', position: { x: 220, y: 0 } },
  { id: 'extract', kind: 'stage', label: same('Extract'), caption: 'task: extract_orders', position: { x: 220, y: 140 } },
  { id: 'lake', kind: 'storage', label: L('Data lake', 'Hồ dữ liệu'), caption: 's3://lake', position: { x: 440, y: 0 } },
  { id: 'transform', kind: 'stage', label: same('Transform'), caption: 'task: transform_orders', position: { x: 660, y: 140 } },
  { id: 'quality', kind: 'stage', label: L('Quality gate', 'Cổng chất lượng'), caption: 'task: check_orders', position: { x: 880, y: 0 } },
  { id: 'warehouse', kind: 'database', label: L('Warehouse', 'Kho dữ liệu'), caption: 'analytics.fact_orders', position: { x: 1100, y: 140 } },
  { id: 'dashboard', kind: 'client', label: same('Dashboard'), caption: L('Daily revenue', 'Doanh thu theo ngày'), position: { x: 1320, y: 140 } },
];

const LINKS: TraceLink[] = [
  { id: 'scheduler-extract', a: 'scheduler', b: 'extract', label: L('trigger', 'kích hoạt'), logical: true },
  { id: 'source-extract', a: 'source', b: 'extract', label: 'SQL', logical: true },
  { id: 'extract-lake', a: 'extract', b: 'lake', label: 'raw', logical: true },
  { id: 'lake-transform', a: 'lake', b: 'transform', label: L('read', 'đọc'), logical: true },
  { id: 'transform-quality', a: 'transform', b: 'quality', label: 'staging', logical: true },
  { id: 'quality-lake', a: 'quality', b: 'lake', label: L('quarantine', 'cách ly'), logical: true },
  { id: 'quality-warehouse', a: 'quality', b: 'warehouse', label: L('load', 'nạp'), logical: true },
  { id: 'warehouse-dashboard', a: 'warehouse', b: 'dashboard', label: 'SQL', logical: true },
];

const LANES = ['scheduler', 'source', 'extract', 'lake', 'transform', 'quality', 'warehouse', 'dashboard'];

// --- State panels -------------------------------------------------------------

const STAGES = ['extract', 'land_raw', 'deduplicate', 'cast_and_join', 'quality_gate', 'load_fact_orders', 'quarantine'] as const;
type Stage = (typeof STAGES)[number];
type StageCounts = Partial<Record<Stage, string>>;

/** Row counts as each task reports them; a dash means the task has not run yet. */
function rowsPanel(counts: StageCounts, changed?: Stage): StatePanel {
  return {
    id: 'rows-per-stage',
    title: L('Rows after each stage', 'Số dòng sau mỗi bước'),
    rows: STAGES.map((stage) => ({ label: stage, value: counts[stage] ?? '—', changed: stage === changed })),
  };
}

function checksPanel(drift: boolean, changed: boolean): StatePanel {
  return {
    id: 'quality-checks',
    nodeId: 'quality',
    title: L('Quality checks', 'Các bước kiểm tra chất lượng'),
    rows: [
      { label: 'source_schema', value: drift ? 'FAIL: amount missing, total_amount unexpected' : 'pass', changed },
      { label: 'row_count', value: `pass: ${DEDUPLICATED} vs 7-day avg ${WEEK_AVERAGE}`, changed },
      { label: 'order_id unique, not null', value: 'pass', changed },
      { label: 'amount not null', value: drift ? `FAIL: ${DEDUPLICATED} of ${DEDUPLICATED} NULL` : 'pass: 0 NULL', changed },
    ],
  };
}

function factPanel(loaded: boolean, changed: boolean): StatePanel {
  return {
    id: 'fact-orders',
    nodeId: 'warehouse',
    title: L('Fact table analytics.fact_orders', 'Bảng fact analytics.fact_orders'),
    rows: [
      { label: L('rows', 'số dòng'), value: String(loaded ? FACT_ROWS_BEFORE + INSERTED : FACT_ROWS_BEFORE), changed },
      { label: 'max(order_date)', value: loaded ? RUN_DATE : PREVIOUS_DATE, changed },
    ],
  };
}

// --- Packets ------------------------------------------------------------------

const columns = (amount: string) => `order_id, customer_id, status, ${amount}, currency, created_at, updated_at`;

function triggerPacket(): Packet {
  return {
    id: 'trigger',
    summary: `trigger orders_daily [${RUN_DATE}, ${NEXT_DATE})`,
    tone: 'control',
    layers: [
      {
        name: 'Run',
        summary: `scheduled__${RUN_DATE}`,
        fields: [
          { name: 'dag_id', value: 'orders_daily' },
          { name: 'run_id', value: `scheduled__${RUN_DATE}T00:00:00+00:00` },
          { name: 'data_interval_start', value: `${RUN_DATE}T00:00:00Z`, note: L('Inclusive start of the slice this run owns.', 'Điểm đầu (tính cả) của lát dữ liệu mà lượt chạy này phụ trách.') },
          { name: 'data_interval_end', value: `${NEXT_DATE}T00:00:00Z`, note: L('Exclusive end. The run starts only after the interval has closed, so the day is complete.', 'Điểm cuối (không tính). Lượt chạy chỉ bắt đầu khi khoảng dữ liệu đã khép lại, nên dữ liệu của ngày đã đầy đủ.') },
          { name: 'try_number', value: '1' },
        ],
      },
    ],
  };
}

function extractQueryPacket(): Packet {
  return {
    id: 'extract-query',
    summary: 'SELECT * FROM order_changes WHERE updated_at >= $1 AND updated_at < $2',
    tone: 'data',
    layers: [
      {
        name: 'SQL',
        summary: 'Parameterised query',
        fields: [
          { name: 'Statement', value: EXTRACT_SQL, note: L('SELECT * copies whatever columns the source has; the contract is enforced later, at the quality gate.', 'SELECT * sao chép mọi cột mà nguồn đang có; hợp đồng schema được kiểm soát sau, ở cổng chất lượng.') },
          { name: '$1', value: `${RUN_DATE} 00:00:00+00` },
          { name: '$2', value: `${NEXT_DATE} 00:00:00+00`, note: L('Half-open range: a row stamped exactly at midnight belongs to the next run only.', 'Khoảng nửa mở: một dòng có dấu thời gian đúng nửa đêm chỉ thuộc về lượt chạy kế tiếp.') },
        ],
      },
    ],
  };
}

function extractedRowsPacket(drift: boolean): Packet {
  const amount = drift ? 'total_amount' : 'amount';
  return {
    id: 'extracted-rows',
    summary: `${EXTRACTED} rows (${columns(amount)})`,
    tone: 'data',
    layers: [
      {
        name: 'Result set',
        summary: `${EXTRACTED} rows, 7 columns`,
        fields: [
          {
            name: 'Columns',
            value: columns(amount),
            ...(drift ? { note: L('Yesterday this column was called amount. Nobody told the data team about the rename.', 'Hôm qua cột này còn tên là amount. Không ai báo cho nhóm dữ liệu về việc đổi tên.') } : {}),
          },
          { name: 'Rows', value: String(EXTRACTED) },
          { name: 'Sample row', value: '80211 | 5512 | paid | 459000.00 | VND | 2026-03-14 09:10:02+00 | 2026-03-14 09:12:44+00' },
        ],
      },
    ],
  };
}

function rawFilePacket(drift: boolean): Packet {
  const amount = drift ? 'total_amount' : 'amount';
  return {
    id: 'raw-file',
    summary: `PUT raw/orders/dt=${RUN_DATE}/orders.jsonl.gz (${EXTRACTED} records)`,
    tone: 'data',
    layers: [
      {
        name: 'Object',
        summary: 'JSON Lines, gzip',
        fields: [
          { name: 'Path', value: `s3://lake/raw/orders/dt=${RUN_DATE}/orders.jsonl.gz`, note: L('The path is a function of the data interval, so a re-run overwrites this object instead of adding a copy.', 'Đường dẫn là hàm của khoảng dữ liệu, nên chạy lại sẽ ghi đè object này chứ không thêm bản sao.') },
          { name: 'Records', value: String(EXTRACTED) },
          { name: 'First record', value: `{"order_id":80211,"customer_id":5512,"status":"paid","${amount}":"459000.00","currency":"VND",…}` },
        ],
      },
    ],
  };
}

function readRawPacket(): Packet {
  return {
    id: 'read-raw',
    summary: `GET raw/orders/dt=${RUN_DATE}/ (1 object, ${EXTRACTED} records)`,
    tone: 'data',
    layers: [
      {
        name: 'Read',
        summary: 'One partition, explicit schema',
        fields: [
          { name: 'Prefix', value: `s3://lake/raw/orders/dt=${RUN_DATE}/` },
          { name: 'Records', value: String(EXTRACTED) },
          { name: 'Read schema', value: 'order_id BIGINT, customer_id BIGINT, status STRING, amount DECIMAL(14,2), currency STRING, created_at TIMESTAMP, updated_at TIMESTAMP', note: L('Schema-on-read: the reader declares the fields it expects. A field missing from the file is read as NULL.', 'Schema-on-read: bên đọc khai báo những trường nó mong đợi. Trường nào thiếu trong file sẽ được đọc thành NULL.') },
        ],
      },
    ],
  };
}

function stagedBatchPacket(drift: boolean): Packet {
  return {
    id: 'staged-batch',
    summary: `staging.orders_clean (${DEDUPLICATED} rows)`,
    tone: 'data',
    layers: [
      {
        name: 'Batch',
        summary: `${DEDUPLICATED} rows, 7 columns`,
        fields: [
          { name: 'Table', value: 'staging.orders_clean' },
          { name: 'Columns', value: 'order_id, customer_key, status, amount, currency, order_date, updated_at' },
          { name: 'Rows', value: String(DEDUPLICATED) },
          { name: 'amount IS NULL', value: drift ? String(DEDUPLICATED) : '0' },
        ],
      },
    ],
  };
}

function dashboardQueryPacket(): Packet {
  return {
    id: 'dashboard-query',
    summary: 'SELECT order_date, SUM(amount), COUNT(*) FROM analytics.fact_orders … GROUP BY order_date',
    tone: 'data',
    layers: [{ name: 'SQL', summary: 'Last seven days of revenue', fields: [{ name: 'Statement', value: DASHBOARD_SQL }] }],
  };
}

function dashboardResultPacket(loaded: boolean): Packet {
  const latest = loaded ? RUN_DATE : PREVIOUS_DATE;
  return {
    id: 'dashboard-result',
    summary: `${loaded ? 7 : 6} rows, latest order_date ${latest}`,
    tone: 'data',
    layers: [
      {
        name: 'Result set',
        summary: `order_date up to ${latest}`,
        fields: [
          { name: 'Rows', value: loaded ? '7' : '6' },
          { name: 'Latest order_date', value: latest },
          loaded
            ? { name: `Row for ${RUN_DATE}`, value: `revenue 4758120000 | orders ${INSERTED}` }
            : { name: `Row for ${RUN_DATE}`, value: '(none)', note: L('No row at all is better than a row whose revenue is empty: a gap is visible, a wrong number is not.', 'Không có dòng nào còn tốt hơn một dòng có doanh thu trống: khoảng trống thì nhìn thấy được, con số sai thì không.') },
        ],
      },
    ],
  };
}

// --- Shared opening -----------------------------------------------------------

function startRun(id: string, title: LocalizedText): TraceBuilder {
  const t = traceBuilder({ id, title, nodes: NODES, links: LINKS, lanes: LANES });

  t.phase(L('Trigger', 'Kích hoạt'));
  t.hop('scheduler', 'extract', {
    duration: 40,
    title: L('Trigger the daily run', 'Kích hoạt lượt chạy hằng ngày'),
    detail: L(
      'At 02:00 UTC the scheduler starts the run for 14 March. A batch run is identified by the data interval it covers, not by the moment it starts, so a retry or a backfill processes exactly the same slice.',
      'Lúc 02:00 UTC, bộ lập lịch khởi động lượt chạy cho ngày 14/3. Một lượt chạy batch được định danh bằng khoảng dữ liệu nó phụ trách chứ không phải thời điểm nó bắt đầu, nên retry hay backfill đều xử lý đúng cùng một lát dữ liệu.',
    ),
    packet: triggerPacket(),
    state: [rowsPanel({})],
  });

  t.phase(L('Extract', 'Extract'));
  t.hop('extract', 'source', {
    duration: 60,
    title: L('Query the window', 'Query theo cửa sổ'),
    detail: L(
      'The extract task asks a read replica for every order change inside the interval, from midnight inclusive to the next midnight exclusive. With a half-open range no row can fall into two runs or between them, and production traffic on the primary is left alone.',
      'Task extract hỏi một read replica lấy mọi thay đổi đơn hàng trong khoảng dữ liệu, từ nửa đêm (tính cả) đến nửa đêm kế tiếp (không tính). Với khoảng nửa mở, không dòng nào rơi vào hai lượt chạy hay lọt giữa hai lượt, và lưu lượng production trên primary không bị ảnh hưởng.',
    ),
    packet: extractQueryPacket(),
    state: [rowsPanel({})],
  });
  return t;
}

// --- Scenario 1: a healthy run ------------------------------------------------

export function healthyRun(): Trace {
  const t = startRun('data-etl-run-healthy', L('Daily ETL run: healthy batch', 'Lượt chạy ETL hằng ngày: batch khoẻ mạnh'));
  const counts: StageCounts = {};
  const rows = (changed?: Stage) => rowsPanel({ ...counts }, changed);

  counts.extract = String(EXTRACTED);
  t.hop('source', 'extract', {
    wait: 3200,
    duration: 1800,
    title: L('12,480 rows', '12.480 dòng'),
    detail: L(
      'The database streams back 12,480 change records. An order that was placed and then paid on the same day appears twice, once for each change.',
      'Cơ sở dữ liệu trả về 12.480 bản ghi thay đổi. Một đơn được đặt rồi thanh toán trong cùng ngày xuất hiện hai lần, mỗi thay đổi một lần.',
    ),
    packet: extractedRowsPacket(false),
    state: [rows('extract')],
  });
  counts.land_raw = String(EXTRACTED);
  t.hop('extract', 'lake', {
    duration: 2400,
    title: L('Land the raw file', 'Ghi file raw xuống hồ'),
    detail: L(
      'The rows are written to the lake exactly as they were extracted, under a path derived from the data interval. Raw data is never edited: if a transform turns out to be wrong, it can be re-run from this copy without going back to the source.',
      'Các dòng được ghi xuống hồ đúng nguyên trạng lúc extract, dưới một đường dẫn suy ra từ khoảng dữ liệu. Dữ liệu raw không bao giờ bị sửa: nếu bước transform hoá ra sai, có thể chạy lại từ bản sao này mà không phải quay về nguồn.',
    ),
    packet: rawFilePacket(false),
    state: [rows('land_raw')],
  });

  t.phase(L('Transform', 'Transform'));
  t.hop('lake', 'transform', {
    duration: 1500,
    title: L('Read the raw partition', 'Đọc partition raw'),
    detail: L(
      'The transform task reads only the partition for 14 March and applies the schema it expects to the JSON. Reading one partition keeps the work proportional to a day of data, not to the whole history.',
      'Task transform chỉ đọc partition của ngày 14/3 và áp schema nó mong đợi lên dữ liệu JSON. Chỉ đọc một partition giúp khối lượng công việc tỉ lệ với một ngày dữ liệu chứ không phải toàn bộ lịch sử.',
    ),
    packet: readRawPacket(),
    state: [rows()],
  });
  counts.deduplicate = String(DEDUPLICATED);
  t.local('transform', {
    duration: 4200,
    title: L('Deduplicate', 'Khử trùng lặp'),
    detail: L(
      'For each order_id only the most recent change is kept, which collapses 12,480 change records into 11,902 orders. Without this step an order that changed twice would be counted twice downstream.',
      'Với mỗi order_id chỉ giữ lại thay đổi mới nhất, gộp 12.480 bản ghi thay đổi thành 11.902 đơn hàng. Thiếu bước này, một đơn thay đổi hai lần sẽ bị đếm hai lần ở phía sau.',
    ),
    state: [rows('deduplicate')],
  });
  counts.cast_and_join = String(DEDUPLICATED);
  t.local('transform', {
    duration: 5600,
    title: L('Cast types and join', 'Ép kiểu và join'),
    detail: L(
      'Strings become real types: amount a decimal, updated_at a timestamp, and order_date is derived from created_at. Each order is then joined to the customer dimension to pick up its customer_key; all 11,902 rows find a match, so none are lost.',
      'Chuỗi ký tự trở thành kiểu dữ liệu thật: amount thành số thập phân, updated_at thành timestamp, còn order_date được suy ra từ created_at. Sau đó mỗi đơn được join với dimension khách hàng để lấy customer_key; cả 11.902 dòng đều khớp nên không mất dòng nào.',
    ),
    state: [rows('cast_and_join')],
  });

  t.phase(L('Quality gate', 'Cổng chất lượng'));
  t.hop('transform', 'quality', {
    duration: 900,
    title: L('Hand over the staged batch', 'Chuyển batch sang staging'),
    detail: L(
      'The cleaned rows are written to a staging table, not to the table analysts query. Nothing is published until it has been checked.',
      'Các dòng đã làm sạch được ghi vào một bảng staging, chưa phải bảng mà analyst truy vấn. Chưa có gì được công bố cho đến khi được kiểm tra.',
    ),
    packet: stagedBatchPacket(false),
    state: [rows()],
  });
  counts.quality_gate = String(DEDUPLICATED);
  t.local('quality', {
    duration: 2100,
    status: 'success',
    title: L('Run the quality checks', 'Chạy các bước kiểm tra chất lượng'),
    detail: L(
      'Four checks run against the batch: the source columns match the contract, the row count is close to the seven-day average, order_id is unique and never null, and amount is never null. All four pass, so the gate opens.',
      'Bốn bước kiểm tra chạy trên batch: các cột nguồn khớp hợp đồng schema, số dòng gần với trung bình bảy ngày, order_id duy nhất và không null, amount không null. Cả bốn đều đạt nên cổng mở.',
    ),
    state: [rows('quality_gate'), checksPanel(false, true)],
  });

  t.phase(L('Load', 'Load'));
  t.hop('quality', 'warehouse', {
    duration: 3800,
    title: L('MERGE into the fact table', 'MERGE vào bảng fact'),
    detail: L(
      'The batch is merged into fact_orders by order_id: orders already there are updated and new ones are inserted. Because the statement is an upsert, running it a second time for the same day changes nothing; the load is idempotent.',
      'Batch được merge vào fact_orders theo order_id: đơn đã có thì cập nhật, đơn mới thì chèn thêm. Vì câu lệnh là upsert, chạy lần thứ hai cho cùng một ngày không làm thay đổi gì; bước load là idempotent.',
    ),
    packet: {
      id: 'merge',
      summary: `MERGE INTO analytics.fact_orders USING staging.orders_clean ON order_id (${DEDUPLICATED} rows)`,
      tone: 'data',
      layers: [
        {
          name: 'SQL',
          summary: 'Upsert keyed by order_id',
          fields: [
            { name: 'Statement', value: MERGE_SQL },
            { name: 'Source rows', value: String(DEDUPLICATED) },
          ],
        },
      ],
    },
    state: [rows(), factPanel(false, false)],
  });
  counts.load_fact_orders = String(DEDUPLICATED);
  counts.quarantine = '0';
  t.local('warehouse', {
    duration: 2600,
    status: 'success',
    title: L('Commit', 'Commit'),
    detail: L(
      'The warehouse applies the merge in one transaction: 10,455 orders inserted and 1,447 updated. Readers see the table either before the load or after it, never a half-loaded day.',
      'Kho dữ liệu áp dụng lệnh merge trong một transaction: chèn 10.455 đơn và cập nhật 1.447 đơn. Người đọc chỉ thấy bảng trước khi load hoặc sau khi load, không bao giờ thấy một ngày nạp dở.',
    ),
    state: [rows('load_fact_orders'), factPanel(true, true)],
  });

  t.phase(L('Serve', 'Phục vụ'));
  t.hop('dashboard', 'warehouse', {
    duration: 30,
    title: L('Dashboard refresh query', 'Query làm mới dashboard'),
    detail: L(
      'The revenue dashboard re-runs its query over the last seven days. It reads only the curated fact table, never raw or staging data.',
      'Dashboard doanh thu chạy lại query của nó trên bảy ngày gần nhất. Nó chỉ đọc bảng fact đã hoàn thiện, không bao giờ đọc dữ liệu raw hay staging.',
    ),
    packet: dashboardQueryPacket(),
    state: [rows(), factPanel(true, false)],
  });
  t.hop('warehouse', 'dashboard', {
    wait: 850,
    duration: 40,
    status: 'success',
    title: L('Fresh numbers', 'Số liệu mới'),
    detail: L(
      'Seven rows come back and the chart gains a bar for 14 March. Everyone who opens the dashboard this morning sees numbers that passed every check.',
      'Bảy dòng trả về và biểu đồ có thêm cột cho ngày 14/3. Sáng nay ai mở dashboard cũng thấy những con số đã qua mọi bước kiểm tra.',
    ),
    packet: dashboardResultPacket(true),
    state: [rows(), factPanel(true, false)],
  });

  return t.build(
    {
      ok: true,
      code: 'loaded',
      summary: L(
        'The run extracted 12,480 change records, reduced them to 11,902 clean orders, passed all four quality checks and merged them into fact_orders. The dashboard now includes 14 March.',
        'Lượt chạy đã extract 12.480 bản ghi thay đổi, rút gọn thành 11.902 đơn hàng sạch, vượt qua cả bốn bước kiểm tra chất lượng rồi merge vào fact_orders. Dashboard giờ đã có ngày 14/3.',
      ),
    },
    { extractedRows: EXTRACTED, loadedRows: DEDUPLICATED, insertedRows: INSERTED, updatedRows: UPDATED, quarantinedRows: 0, failedChecks: 0, latestOrderDate: RUN_DATE },
  );
}

// --- Scenario 2: an upstream column rename ------------------------------------

export function schemaDriftRun(): Trace {
  const t = startRun('data-etl-run-schema-drift', L('Daily ETL run: a column was renamed upstream', 'Lượt chạy ETL hằng ngày: một cột bị đổi tên ở upstream'));
  const counts: StageCounts = {};
  const rows = (changed?: Stage) => rowsPanel({ ...counts }, changed);

  counts.extract = String(EXTRACTED);
  t.hop('source', 'extract', {
    wait: 3200,
    duration: 1800,
    title: L('12,480 rows, one column renamed', '12.480 dòng, một cột bị đổi tên'),
    detail: L(
      'The query still succeeds and returns the usual number of rows. But a migration deployed upstream yesterday renamed amount to total_amount, and SELECT * faithfully returns the new name.',
      'Query vẫn thành công và trả về số dòng như thường lệ. Nhưng một migration được triển khai ở upstream hôm qua đã đổi tên cột amount thành total_amount, và SELECT * trung thành trả về tên mới.',
    ),
    packet: extractedRowsPacket(true),
    state: [rows('extract')],
  });
  counts.land_raw = String(EXTRACTED);
  t.hop('extract', 'lake', {
    duration: 2400,
    title: L('Land the raw file', 'Ghi file raw xuống hồ'),
    detail: L(
      'The raw file is landed as usual, new column name included. Raw is a faithful copy of the source, so nothing here is wrong yet, and this copy is what will make the repair cheap.',
      'File raw vẫn được ghi xuống hồ như thường lệ, mang theo cả tên cột mới. Raw là bản sao trung thực của nguồn nên đến đây chưa có gì sai, và chính bản sao này sẽ khiến việc sửa chữa trở nên rẻ.',
    ),
    packet: rawFilePacket(true),
    state: [rows('land_raw')],
  });

  t.phase(L('Transform', 'Transform'));
  t.hop('lake', 'transform', {
    duration: 1500,
    title: L('Read the raw partition', 'Đọc partition raw'),
    detail: L(
      'The transform reads the partition with the schema it has always expected, which still lists a field called amount. With schema-on-read a field that is absent from the file is not an error; it is simply read as NULL.',
      'Task transform đọc partition với schema nó vẫn luôn mong đợi, trong đó vẫn có trường tên amount. Với schema-on-read, một trường vắng mặt trong file không phải là lỗi; nó đơn giản được đọc thành NULL.',
    ),
    packet: readRawPacket(),
    state: [rows()],
  });
  counts.deduplicate = String(DEDUPLICATED);
  t.local('transform', {
    duration: 4200,
    title: L('Deduplicate', 'Khử trùng lặp'),
    detail: L(
      'Deduplication works as always, because order_id and updated_at are untouched: 12,480 records become 11,902 orders. The row counts look perfectly healthy.',
      'Bước khử trùng lặp vẫn chạy như mọi khi vì order_id và updated_at không bị ảnh hưởng: 12.480 bản ghi thành 11.902 đơn hàng. Số dòng trông hoàn toàn khoẻ mạnh.',
    ),
    state: [rows('deduplicate')],
  });
  counts.cast_and_join = String(DEDUPLICATED);
  t.local('transform', {
    duration: 5600,
    title: L('Cast and join: amount is NULL', 'Ép kiểu và join: amount bị NULL'),
    detail: L(
      'Casting NULL to a decimal yields NULL, and the join still matches every row. The task finishes successfully with 11,902 rows whose amount is empty: a silent failure that no exception will ever report.',
      'Ép NULL sang số thập phân vẫn ra NULL, và phép join vẫn khớp mọi dòng. Task kết thúc thành công với 11.902 dòng có amount trống: một lỗi thầm lặng mà không exception nào báo lên.',
    ),
    state: [rows('cast_and_join')],
  });

  t.phase(L('Quality gate', 'Cổng chất lượng'));
  t.hop('transform', 'quality', {
    duration: 900,
    title: L('Hand over the staged batch', 'Chuyển batch sang staging'),
    detail: L(
      'The batch goes to staging like on every other day. Had the pipeline loaded straight into the fact table, the damage would already be in front of analysts.',
      'Batch đi vào staging như mọi ngày. Nếu pipeline nạp thẳng vào bảng fact, thiệt hại lúc này đã nằm ngay trước mắt analyst.',
    ),
    packet: stagedBatchPacket(true),
    state: [rows()],
  });
  counts.quality_gate = 'FAILED';
  t.local('quality', {
    duration: 2100,
    status: 'error',
    title: L('Quality checks fail', 'Kiểm tra chất lượng thất bại'),
    detail: L(
      'Two of the four checks fail: the source no longer has a column named amount, and amount is NULL in every one of the 11,902 rows. The row-count and uniqueness checks pass, which is exactly why a gate needs more than one kind of check.',
      'Hai trong bốn bước kiểm tra thất bại: nguồn không còn cột tên amount, và amount bị NULL ở toàn bộ 11.902 dòng. Kiểm tra số dòng và tính duy nhất vẫn đạt, và đó chính là lý do một cổng kiểm tra cần nhiều hơn một loại kiểm tra.',
    ),
    state: [rows('quality_gate'), checksPanel(true, true)],
  });

  t.phase(L('Fail closed', 'Fail closed'));
  counts.quarantine = String(DEDUPLICATED);
  t.hop('quality', 'lake', {
    duration: 1200,
    title: L('Quarantine the batch', 'Cách ly batch'),
    detail: L(
      'The rejected batch and the check report are moved to a quarantine prefix in the lake. Nothing is deleted, so the engineer who fixes the mapping can inspect exactly what arrived.',
      'Batch bị từ chối cùng báo cáo kiểm tra được chuyển vào một prefix cách ly trong hồ. Không có gì bị xoá, nên kỹ sư sửa phần ánh xạ có thể xem chính xác thứ đã đến.',
    ),
    packet: {
      id: 'quarantine',
      summary: `PUT quarantine/orders/dt=${RUN_DATE}/ (${DEDUPLICATED} rows + check_report.json)`,
      tone: 'data',
      layers: [
        {
          name: 'Object',
          summary: 'Rejected batch and its report',
          fields: [
            { name: 'Path', value: `s3://lake/quarantine/orders/dt=${RUN_DATE}/` },
            { name: 'Rows', value: String(DEDUPLICATED) },
            { name: 'Failed checks', value: 'source_schema, amount not null' },
            { name: 'Report', value: 'check_report.json', note: L('The evidence travels with the data: which check failed, on which column, with what value.', 'Bằng chứng đi cùng dữ liệu: bước kiểm tra nào thất bại, ở cột nào, với giá trị gì.') },
          ],
        },
      ],
    },
    state: [rows('quarantine'), checksPanel(true, false)],
  });
  counts.load_fact_orders = 'skipped';
  t.local('warehouse', {
    title: L('Load skipped', 'Bỏ qua bước load'),
    detail: L(
      'Because its upstream task failed, the load task never runs and fact_orders is left exactly as it was after yesterday’s run. That matters beyond the missing day: the MERGE would also have overwritten the amounts of 1,447 older orders with NULL.',
      'Vì task phía trước thất bại, task load không hề chạy và fact_orders vẫn y nguyên như sau lượt chạy hôm qua. Điều này quan trọng hơn chuyện thiếu một ngày: nếu được chạy, lệnh MERGE còn ghi đè NULL lên amount của 1.447 đơn hàng cũ.',
    ),
    state: [rows('load_fact_orders'), factPanel(false, false)],
  });
  t.local('scheduler', {
    status: 'error',
    title: L('Run failed, alert sent', 'Lượt chạy thất bại, gửi cảnh báo'),
    detail: L(
      'The scheduler marks the run as failed and pages the on-call engineer with the two failing checks. Once the transform reads total_amount, this same run can be executed again from the raw file, and because every step is idempotent nothing will be duplicated.',
      'Bộ lập lịch đánh dấu lượt chạy thất bại và báo động cho kỹ sư on-call, kèm hai bước kiểm tra không đạt. Khi transform đã đọc total_amount, có thể chạy lại chính lượt này từ file raw, và vì mọi bước đều idempotent nên không có gì bị nhân đôi.',
    ),
    state: [rows(), factPanel(false, false)],
  });

  t.phase(L('Serve', 'Phục vụ'));
  t.hop('dashboard', 'warehouse', {
    wait: 400,
    duration: 30,
    title: L('Dashboard refresh query', 'Query làm mới dashboard'),
    detail: L(
      'The dashboard refreshes on its own schedule with the same query as every morning. It knows nothing about the failed run; it reads whatever the fact table holds.',
      'Dashboard tự làm mới theo lịch riêng với đúng query của mọi buổi sáng. Nó không biết gì về lượt chạy thất bại; trong bảng fact có gì thì nó đọc nấy.',
    ),
    packet: dashboardQueryPacket(),
    state: [rows(), factPanel(false, false)],
  });
  t.hop('warehouse', 'dashboard', {
    wait: 850,
    duration: 40,
    title: L('Yesterday’s numbers', 'Số liệu của hôm qua'),
    detail: L(
      'The result ends at 13 March, and the dashboard shows that date as its last update. The chart is a day stale but every number on it is true; had the load gone through, it would be showing a 14 March with no revenue at all.',
      'Kết quả dừng ở ngày 13/3, và dashboard hiển thị ngày đó là lần cập nhật gần nhất. Biểu đồ cũ mất một ngày nhưng mọi con số trên đó đều đúng; nếu bước load được cho qua, nó sẽ hiển thị một ngày 14/3 không có chút doanh thu nào.',
    ),
    packet: dashboardResultPacket(false),
    state: [rows(), factPanel(false, false)],
  });

  return t.build(
    {
      ok: false,
      code: 'quality-check-failed',
      summary: L(
        'An upstream column rename turned every amount into NULL. The quality gate stopped the run before the load, quarantined the batch and left the fact table untouched, so the dashboard is a day behind but still correct. Failing closed is right because a missing day is obvious and easy to backfill, whereas wrong numbers are trusted and spread.',
        'Một lần đổi tên cột ở upstream đã biến mọi giá trị amount thành NULL. Cổng chất lượng chặn lượt chạy trước bước load, cách ly batch và giữ nguyên bảng fact, nên dashboard chậm một ngày nhưng vẫn đúng. Fail closed là lựa chọn đúng vì thiếu một ngày thì ai cũng thấy và dễ backfill, còn số liệu sai thì được tin và lan đi.',
      ),
    },
    { extractedRows: EXTRACTED, loadedRows: 0, insertedRows: 0, updatedRows: 0, quarantinedRows: DEDUPLICATED, failedChecks: 2, latestOrderDate: PREVIOUS_DATE },
  );
}
