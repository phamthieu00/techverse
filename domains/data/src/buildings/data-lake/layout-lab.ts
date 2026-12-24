import { L, same, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type LabCheckResult, type LabConfig, type LabDefinition, type StatePanel, type Trace, type TraceLink, type TraceNode } from '@techverse/lab-engine';
import {
  count,
  EXTENSION,
  filesPerDay,
  FOOTER_KIB,
  planScan,
  QUERY_DAYS,
  querySql,
  RETAINED_DAYS,
  sampleKeys,
  seconds,
  size,
  usd,
  type FileLayout,
  type FilterColumn,
  type Format,
  type Layout,
  type Partitioning,
  type ScanPlan,
} from './lake';

/**
 * The learner lays out `lake.events` on object storage — file format,
 * partition columns, and whether the streaming files are compacted — and the
 * cost model in `lake.ts` works out what the weekly dashboard query really
 * reads. The same trace builder renders the first two visualization scenarios.
 */

export const NODES: TraceNode[] = [
  { id: 'analyst', kind: 'client', label: L('Dashboard', 'Dashboard'), caption: L('Weekly purchases by country', 'Lượt mua theo quốc gia mỗi tuần'), position: { x: 0, y: 120 } },
  { id: 'engine', kind: 'service', label: L('Query engine', 'Query engine'), caption: 'Trino · Hive connector', position: { x: 260, y: 120 } },
  { id: 'catalog', kind: 'database', label: L('Metastore', 'Metastore'), caption: 'lake.events', position: { x: 520, y: 0 } },
  { id: 's3', kind: 'storage', label: L('Object storage', 'Object storage'), caption: 's3://lake/events/', position: { x: 520, y: 240 } },
];

export const LINKS: TraceLink[] = [
  { id: 'analyst-engine', a: 'analyst', b: 'engine', label: 'SQL', logical: true },
  { id: 'engine-catalog', a: 'engine', b: 'catalog', label: 'partitions', logical: true },
  { id: 'engine-s3', a: 'engine', b: 's3', label: 'LIST / GET' },
];

const LANES = ['analyst', 'engine', 'catalog', 's3'];

const FORMAT_NAME: Record<Format, string> = { json: 'JSON Lines (gzip)', csv: 'CSV (gzip)', parquet: 'Parquet (Snappy)' };
const PARTITION_NAME: Record<Partitioning, string> = { none: '(none)', dt: 'dt', 'dt-hour': 'dt, hour', user: 'user_id' };

export function filterFor(layout: Layout): FilterColumn {
  // Without a dt column the only way to ask for a week is the event timestamp itself.
  return layout.partitioning === 'dt' || layout.partitioning === 'dt-hour' ? 'dt' : 'event_time';
}

function layoutPanel(layout: Layout, plan: ScanPlan): StatePanel {
  return {
    id: 'layout',
    nodeId: 's3',
    title: L('Table layout', 'Bố cục bảng'),
    rows: [
      { label: 'format', value: FORMAT_NAME[layout.format] },
      { label: 'partitioned_by', value: PARTITION_NAME[layout.partitioning] },
      { label: L('partitions', 'số partition'), value: count(plan.partitionsTotal) },
      { label: L('objects', 'số object'), value: count(filesPerDay(layout) * RETAINED_DAYS) },
      { label: L('average object', 'object trung bình'), value: size(plan.avgFileMib) },
      { label: L('table size', 'kích thước bảng'), value: size(plan.tableMib) },
    ],
  };
}

function keysPanel(layout: Layout): StatePanel {
  return {
    id: 'keys',
    nodeId: 's3',
    title: L('Object keys for one day', 'Các object key của một ngày'),
    columns: ['key'],
    rows: sampleKeys(layout).map((key) => [key]),
  };
}

function statsPanel(plan: ScanPlan): StatePanel {
  return {
    id: 'query-stats',
    nodeId: 'engine',
    title: L('Query statistics', 'Thống kê của query'),
    rows: [
      {
        label: L('partitions scanned', 'partition đã quét'),
        value:
          plan.layout.partitioning === 'none'
            ? L('(unpartitioned)', '(không partition)')
            : L(`${count(plan.partitionsScanned)} of ${count(plan.partitionsTotal)}`, `${count(plan.partitionsScanned)} trên ${count(plan.partitionsTotal)}`),
      },
      { label: L('LIST calls', 'số lệnh LIST'), value: count(plan.listCalls) },
      { label: L('objects opened', 'object đã mở'), value: L(`${count(plan.filesOpened)} (${count(plan.filesNeeded)} hold the 7 days)`, `${count(plan.filesOpened)} (${count(plan.filesNeeded)} chứa 7 ngày cần hỏi)`) },
      { label: L('input bytes', 'byte đã đọc'), value: size(plan.bytesReadMib) },
      {
        label: L('wall time', 'tổng thời gian'),
        value: L(
          `${seconds(plan.wallMs)} (list ${seconds(plan.listMs)}, open ${seconds(plan.openMs)}, read ${seconds(plan.readMs)})`,
          `${seconds(plan.wallMs)} (list ${seconds(plan.listMs)}, mở ${seconds(plan.openMs)}, đọc ${seconds(plan.readMs)})`,
        ),
      },
      { label: L('Athena price', 'giá Athena'), value: usd(plan.costUsd) },
    ],
  };
}

function catalogAnswer(plan: ScanPlan): LocalizedText {
  const { partitioning } = plan.layout;
  if (partitioning === 'none') {
    return L(
      'The table has no partition columns, so the metastore can only hand back one location: the table root. Every object under it is a candidate.',
      'Bảng không có cột partition nào, nên metastore chỉ trả về được một vị trí: thư mục gốc của bảng. Mọi object bên dưới đều là ứng viên.',
    );
  }
  if (!plan.pruned) {
    return {
      en: `The predicate is on event_time, not on a partition column, so the metastore cannot rule any partition out. All ${count(plan.partitionsScanned)} partition locations come back.`,
      vi: `Điều kiện lọc nằm trên event_time chứ không phải cột partition, nên metastore không loại được partition nào. Cả ${count(plan.partitionsScanned)} vị trí partition đều được trả về.`,
    };
  }
  return {
    en: `The predicate names the partition column dt, so the metastore returns only the ${count(plan.partitionsScanned)} partition locations inside the week. The other ${count(plan.partitionsTotal - plan.partitionsScanned)} are pruned before a single object is listed.`,
    vi: `Điều kiện lọc gọi thẳng tên cột partition dt, nên metastore chỉ trả về ${count(plan.partitionsScanned)} vị trí partition nằm trong tuần. ${count(plan.partitionsTotal - plan.partitionsScanned)} partition còn lại bị loại (prune) trước khi có object nào được list.`,
  };
}

/** Builds the query trace for a layout. Shared by the lab and the visualization. */
export function scanTrace(id: string, title: LocalizedText, layout: Layout, filter: FilterColumn = filterFor(layout)): { trace: Trace; plan: ScanPlan } {
  const plan = planScan(layout, filter);
  const t = traceBuilder({ id, title, nodes: NODES, links: LINKS, lanes: LANES });
  const sql = querySql(filter);

  t.phase(L('Plan', 'Lập kế hoạch'));
  t.hop('analyst', 'engine', {
    duration: 20,
    title: L('Weekly dashboard query', 'Query dashboard hằng tuần'),
    detail: {
      en: `The dashboard asks for last week's purchases by country: ${QUERY_DAYS} of the ${RETAINED_DAYS} days the table keeps, and 3 of its 18 columns.`,
      vi: `Dashboard hỏi số lượt mua theo quốc gia của tuần trước: ${QUERY_DAYS} trong ${RETAINED_DAYS} ngày bảng đang lưu, và 3 trong 18 cột của nó.`,
    },
    packet: { id: `${id}-sql`, summary: sql.split('\n').join(' '), tone: 'data', layers: [{ name: 'SQL', fields: [{ name: 'Statement', value: sql }] }] },
    state: [layoutPanel(layout, plan), keysPanel(layout)],
  });
  t.hop('engine', 'catalog', {
    duration: 15,
    title: L('Which partitions match?', 'Những partition nào khớp?'),
    detail: L(
      'Before touching storage, the engine asks the metastore for the partitions of lake.events that can satisfy the WHERE clause. Only a predicate on a partition column can be answered here.',
      'Trước khi chạm vào storage, engine hỏi metastore những partition nào của lake.events có thể thoả mệnh đề WHERE. Chỉ điều kiện trên cột partition mới được trả lời ở bước này.',
    ),
  });
  t.hop('catalog', 'engine', {
    duration: Math.max(15, Math.ceil(plan.partitionsScanned / 1000) * 40),
    status: plan.pruned || plan.layout.partitioning === 'none' ? 'delivered' : 'error',
    title: plan.layout.partitioning === 'none' ? L('One location: the table root', 'Một vị trí: thư mục gốc của bảng') : { en: `${count(plan.partitionsScanned)} of ${count(plan.partitionsTotal)} partitions`, vi: `${count(plan.partitionsScanned)} trên ${count(plan.partitionsTotal)} partition` },
    detail: catalogAnswer(plan),
  });

  t.phase(L('List', 'List'));
  t.hop('engine', 's3', {
    duration: Math.max(20, plan.listMs),
    title: { en: `${count(plan.listCalls)} LIST calls`, vi: `${count(plan.listCalls)} lệnh LIST` },
    detail: L(
      'Object storage has no directories, only keys. To find the files of a partition the engine calls ListObjectsV2 on its prefix, and each call returns at most 1,000 keys.',
      'Object storage không có thư mục, chỉ có key. Để tìm các file của một partition, engine gọi ListObjectsV2 trên prefix của nó, và mỗi lệnh trả về tối đa 1.000 key.',
    ),
    packet: {
      id: `${id}-list`,
      summary: `GET /?list-type=2&prefix=events/${plan.layout.partitioning === 'dt' || plan.layout.partitioning === 'dt-hour' ? `dt%3D${filter === 'dt' ? '2026-03-08' : '2025-12-15'}/` : ''}&max-keys=1000`,
      tone: 'http',
      layers: [{ name: 'S3', fields: [{ name: 'Operation', value: 'ListObjectsV2' }, { name: 'Calls', value: count(plan.listCalls) }, { name: 'Keys per call', value: 'max 1,000' }] }],
    },
  });
  t.hop('s3', 'engine', {
    duration: 20,
    title: { en: `${count(plan.filesListed)} objects`, vi: `${count(plan.filesListed)} object` },
    detail: {
      en: `The listing returns ${count(plan.filesListed)} objects. Only ${count(plan.filesNeeded)} of them hold rows from the week being asked about.`,
      vi: `Kết quả list trả về ${count(plan.filesListed)} object. Chỉ ${count(plan.filesNeeded)} trong số đó chứa dòng thuộc tuần đang được hỏi.`,
    },
    state: [keysPanel(layout)],
  });

  t.phase(L('Read', 'Đọc'));
  if (layout.format === 'parquet') {
    t.hop('engine', 's3', {
      duration: Math.max(20, plan.openMs),
      title: { en: `Read ${count(plan.filesOpened)} footers`, vi: `Đọc ${count(plan.filesOpened)} footer` },
      detail: {
        en: `A Parquet reader starts at the end of the file: the last 8 bytes give the footer length and the magic PAR1, and the footer (about ${FOOTER_KIB} KiB here) holds the schema, the row groups and min/max statistics for every column chunk. One ranged GET per object.`,
        vi: `Bộ đọc Parquet bắt đầu từ cuối file: 8 byte cuối cho biết độ dài footer và chuỗi magic PAR1, còn footer (khoảng ${FOOTER_KIB} KiB ở đây) chứa schema, các row group và thống kê min/max của từng column chunk. Mỗi object một lệnh GET có Range.`,
      },
      packet: { id: `${id}-footer`, summary: 'GET events/…/part-00000.snappy.parquet  Range: bytes=-16384', tone: 'http', layers: [{ name: 'S3', fields: [{ name: 'Operation', value: 'GetObject' }, { name: 'Range', value: 'bytes=-16384' }, { name: 'Requests', value: count(plan.filesOpened) }] }] },
    });
    t.local('engine', {
      duration: 10,
      status: plan.filesSkippedByStats > 0 ? 'error' : 'info',
      title: plan.filesSkippedByStats > 0 ? { en: `${count(plan.filesSkippedByStats)} files skipped by statistics`, vi: `${count(plan.filesSkippedByStats)} file bị bỏ qua nhờ thống kê` } : L('Every opened file is needed', 'Mọi file đã mở đều cần đến'),
      detail:
        plan.filesSkippedByStats > 0
          ? {
              en: `The event_time min/max in each footer proves that ${count(plan.filesSkippedByStats)} files hold no row from the week, so their data is never read. The statistics saved the bytes but not the requests: every one of those files still had to be listed and opened to find that out.`,
              vi: `Giá trị min/max của event_time trong từng footer chứng minh ${count(plan.filesSkippedByStats)} file không có dòng nào thuộc tuần cần hỏi, nên dữ liệu của chúng không bao giờ được đọc. Thống kê tiết kiệm được byte nhưng không tiết kiệm được request: vẫn phải list và mở từng file một mới biết được điều đó.`,
            }
          : L(
              'Partition pruning already removed every file outside the week, so the statistics have nothing left to rule out.',
              'Việc prune partition đã loại hết mọi file ngoài tuần, nên thống kê chẳng còn gì để loại thêm.',
            ),
    });
    t.hop('engine', 's3', {
      duration: Math.max(20, plan.readMs),
      title: { en: `Read 3 column chunks: ${size(plan.bytesReadMib)}`, vi: `Đọc 3 column chunk: ${size(plan.bytesReadMib)}` },
      detail: {
        en: `Only the column chunks of country, event_type and event_time are fetched, with ranged GETs. That is ${size(plan.bytesReadMib)} of a ${size(plan.tableMib)} table.`,
        vi: `Chỉ các column chunk của country, event_type và event_time được tải về, bằng các lệnh GET có Range. Tức là ${size(plan.bytesReadMib)} trên một bảng ${size(plan.tableMib)}.`,
      },
    });
  } else {
    t.hop('engine', 's3', {
      duration: Math.max(20, plan.openMs + plan.readMs),
      status: 'error',
      title: { en: `Read ${count(plan.filesOpened)} whole objects: ${size(plan.bytesReadMib)}`, vi: `Đọc trọn ${count(plan.filesOpened)} object: ${size(plan.bytesReadMib)}` },
      detail: {
        en: `${layout.format === 'csv' ? 'CSV' : 'JSON'} carries no statistics and stores rows, not columns, so every byte of every listed object is downloaded, decompressed and parsed, all 18 fields, to keep 3 of them. A gzip stream also cannot be split, so one worker reads each object from start to end.`,
        vi: `${layout.format === 'csv' ? 'CSV' : 'JSON'} không mang thống kê và lưu theo dòng chứ không theo cột, nên mọi byte của mọi object đã list đều bị tải về, giải nén và parse, đủ cả 18 trường, chỉ để giữ lại 3. Một luồng gzip còn không chia nhỏ được, nên mỗi object do một worker đọc từ đầu đến cuối.`,
      },
      packet: { id: `${id}-get`, summary: `GET events/…/ingest-…${EXTENSION[layout.format]} (whole object)`, tone: 'http', layers: [{ name: 'S3', fields: [{ name: 'Operation', value: 'GetObject' }, { name: 'Requests', value: count(plan.filesOpened) }, { name: 'Bytes', value: size(plan.bytesReadMib) }] }] },
    });
  }

  const checks = evaluatePlan(plan);
  const ok = checks.every((check) => check.passed);
  t.phase(L('Result', 'Kết quả'));
  t.hop('engine', 'analyst', {
    duration: 30,
    status: ok ? 'success' : 'error',
    title: { en: `Answer in ${seconds(plan.wallMs)}`, vi: `Có kết quả sau ${seconds(plan.wallMs)}` },
    detail: {
      en: `The answer is the same in every layout. What changes is the work: ${count(plan.filesOpened)} objects opened and ${size(plan.bytesReadMib)} read, which Athena would bill at ${usd(plan.costUsd)} for this one refresh.`,
      vi: `Câu trả lời ở mọi bố cục đều như nhau. Thứ thay đổi là khối lượng công việc: mở ${count(plan.filesOpened)} object và đọc ${size(plan.bytesReadMib)}, mà Athena sẽ tính ${usd(plan.costUsd)} cho riêng một lần làm mới này.`,
    },
    state: [statsPanel(plan)],
  });

  const trace = t.build(
    {
      ok,
      code: ok ? 'efficient' : checks.find((check) => !check.passed)?.id ?? 'inefficient',
      summary: {
        en: `${FORMAT_NAME[layout.format]}, partitioned by ${PARTITION_NAME[layout.partitioning]}, ${layout.files === 'compacted' ? 'compacted' : 'streaming files'}: ${count(plan.filesOpened)} objects opened, ${size(plan.bytesReadMib)} read, ${seconds(plan.wallMs)}.`,
        vi: `${FORMAT_NAME[layout.format]}, partition theo ${PARTITION_NAME[layout.partitioning]}, ${layout.files === 'compacted' ? 'đã compact' : 'file streaming'}: mở ${count(plan.filesOpened)} object, đọc ${size(plan.bytesReadMib)}, ${seconds(plan.wallMs)}.`,
      },
    },
    {
      partitions: plan.partitionsTotal,
      partitionsScanned: plan.partitionsScanned,
      listCalls: plan.listCalls,
      filesListed: plan.filesListed,
      filesNeeded: plan.filesNeeded,
      filesOpened: plan.filesOpened,
      bytesReadMib: Math.round(plan.bytesReadMib),
      avgFileMib: Math.round(plan.avgFileMib * 10) / 10,
      wallMs: plan.wallMs,
      pruned: plan.pruned,
    },
  );
  return { trace, plan };
}

export const BYTES_BUDGET_MIB = 1024;
export const MIN_FILE_MIB = 128;
export const MAX_PARTITIONS = 10_000;

export function evaluatePlan(plan: ScanPlan): LabCheckResult[] {
  return [
    {
      id: 'bytes',
      label: L('The query reads at most 1 GiB', 'Query đọc tối đa 1 GiB'),
      passed: plan.bytesReadMib <= BYTES_BUDGET_MIB,
      detail: { en: `${size(plan.bytesReadMib)} read`, vi: `Đọc ${size(plan.bytesReadMib)}` },
    },
    {
      id: 'pruning',
      label: L('No object outside the 7 days is listed or opened', 'Không object nào ngoài 7 ngày bị list hay mở'),
      passed: plan.filesOpened <= plan.filesNeeded,
      detail: { en: `${count(plan.filesOpened)} opened, ${count(plan.filesNeeded)} needed`, vi: `Mở ${count(plan.filesOpened)}, cần ${count(plan.filesNeeded)}` },
    },
    {
      id: 'file-size',
      label: L('Objects average at least 128 MiB', 'Object trung bình từ 128 MiB trở lên'),
      passed: plan.avgFileMib >= MIN_FILE_MIB,
      detail: { en: `average ${size(plan.avgFileMib)}`, vi: `trung bình ${size(plan.avgFileMib)}` },
    },
    {
      id: 'partitions',
      label: L('The table has at most 10,000 partitions', 'Bảng có tối đa 10.000 partition'),
      passed: plan.partitionsTotal <= MAX_PARTITIONS,
      detail: { en: `${count(plan.partitionsTotal)} partitions`, vi: `${count(plan.partitionsTotal)} partition` },
    },
  ];
}

const FORMATS: Format[] = ['json', 'csv', 'parquet'];
const PARTITIONINGS: Partitioning[] = ['none', 'dt', 'dt-hour', 'user'];
const FILE_LAYOUTS: FileLayout[] = ['stream', 'compacted'];
const pick = <T extends string>(value: unknown, options: T[], fallback: T): T => (options.includes(value as T) ? (value as T) : fallback);

export function layoutFrom(config: LabConfig): Layout {
  return {
    format: pick(config.format, FORMATS, 'json'),
    partitioning: pick(config.partitioning, PARTITIONINGS, 'none'),
    files: pick(config.files, FILE_LAYOUTS, 'stream'),
  };
}

export const layoutLab: LabDefinition = {
  driver: 'frontend-simulation',
  goal: L(
    'Lay out `lake.events` so that the weekly dashboard query reads at most 1 GiB, touches no object outside its week, and the table stays free of small files and runaway partitions.',
    'Bố trí `lake.events` sao cho query dashboard hằng tuần đọc tối đa 1 GiB, không chạm vào object nào ngoài tuần của nó, và bảng không bị file nhỏ hay số partition tăng mất kiểm soát.',
  ),
  brief: L(
    'A streaming job lands clickstream events in `s3://lake/events/`, flushing one file every 5 minutes: 24 million events and 18 columns a day, 90 days kept. The dashboard runs `SELECT country, count(*) … WHERE` the last 7 days `AND event_type = \'purchase\'`, which needs 3 columns. Choose the file format, the partition columns, and whether a nightly job compacts each partition into files of about 256 MiB. One day is about 1.5 GiB as gzipped JSON, 1.2 GiB as gzipped CSV and 1 GiB as Parquet. Run the query and read the statistics: partitions scanned, LIST calls, objects opened and bytes read.',
    'Một job streaming đổ sự kiện clickstream vào `s3://lake/events/`, cứ 5 phút ghi ra một file: mỗi ngày 24 triệu sự kiện với 18 cột, giữ lại 90 ngày. Dashboard chạy `SELECT country, count(*) … WHERE` 7 ngày gần nhất `AND event_type = \'purchase\'`, tức là cần 3 cột. Hãy chọn định dạng file, các cột partition, và có cho một job ban đêm compact mỗi partition thành các file khoảng 256 MiB hay không. Một ngày dữ liệu nặng khoảng 1,5 GiB ở dạng JSON nén gzip, 1,2 GiB ở dạng CSV nén gzip và 1 GiB ở dạng Parquet. Chạy query rồi đọc phần thống kê: số partition đã quét, số lệnh LIST, số object đã mở và số byte đã đọc.',
  ),
  params: [
    {
      id: 'format',
      kind: 'select',
      label: L('File format', 'Định dạng file'),
      options: [
        { value: 'json', label: same('JSON Lines, gzip') },
        { value: 'csv', label: same('CSV, gzip') },
        { value: 'parquet', label: same('Parquet, Snappy') },
      ],
      default: 'json',
    },
    {
      id: 'partitioning',
      kind: 'select',
      label: L('Partition columns', 'Cột partition'),
      help: L('Hive-style partitions become part of the key: events/dt=2026-03-14/…', 'Partition kiểu Hive trở thành một phần của key: events/dt=2026-03-14/…'),
      options: [
        { value: 'none', label: L('None', 'Không có') },
        { value: 'dt', label: L('dt (one per day)', 'dt (mỗi ngày một partition)') },
        { value: 'dt-hour', label: L('dt, hour (one per hour)', 'dt, hour (mỗi giờ một partition)') },
        { value: 'user', label: same('user_id') },
      ],
      default: 'none',
    },
    {
      id: 'files',
      kind: 'select',
      label: L('Files in each partition', 'Các file trong mỗi partition'),
      options: [
        { value: 'stream', label: L('As streamed: one file per 5-minute flush', 'Như lúc stream: mỗi lần flush 5 phút một file') },
        { value: 'compacted', label: L('Compacted nightly to ~256 MiB files', 'Compact hằng đêm thành các file ~256 MiB') },
      ],
      default: 'stream',
    },
  ],
  simulate(config: LabConfig) {
    const layout = layoutFrom(config);
    return scanTrace(`layout-${layout.format}-${layout.partitioning}-${layout.files}`, L('The weekly query against lake.events', 'Query hằng tuần trên lake.events'), layout).trace;
  },
  evaluate(_trace, config): LabCheckResult[] {
    return evaluatePlan(planScan(layoutFrom(config), filterFor(layoutFrom(config))));
  },
};
