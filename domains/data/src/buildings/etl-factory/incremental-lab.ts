import { L, same, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type LabCheckResult, type LabConfig, type LabDefinition, type StatePanel, type Trace, type TraceBuilder, type TraceLink, type TraceNode } from '@techverse/lab-engine';
import { vnd } from '../../sim/table';

/**
 * Two nightly runs copy changed orders into `fact_orders`; the second run is
 * killed after its COMMIT and retried. The learner chooses how rows are
 * selected (the watermark) and how they are written, and the simulation shows
 * the duplicates, stale rows and full scans each choice really produces.
 */

type Status = 'pending' | 'paid' | 'refunded' | 'cancelled';

export interface OrderVersion {
  order_id: number;
  status: Status;
  amount: number;
  created_at: string;
  updated_at: string;
}

export interface FactRow {
  order_id: number;
  status: Status;
  amount: number;
  order_date: string;
  updated_at: string;
}

export type ExtractFilter = 'full' | 'created' | 'updated';
export type WriteMode = 'append' | 'merge' | 'replace-day';

/** Every change ever written to the source `orders` table, one version per row. Timestamps are UTC. */
const CHANGES: OrderVersion[] = [
  { order_id: 991, status: 'paid', amount: 150000, created_at: '2026-03-12 10:00', updated_at: '2026-03-12 10:05' },
  { order_id: 992, status: 'paid', amount: 220000, created_at: '2026-03-12 15:20', updated_at: '2026-03-12 15:22' },
  { order_id: 993, status: 'paid', amount: 90000, created_at: '2026-03-13 08:45', updated_at: '2026-03-13 08:47' },
  { order_id: 994, status: 'cancelled', amount: 60000, created_at: '2026-03-13 12:10', updated_at: '2026-03-13 12:30' },
  { order_id: 995, status: 'paid', amount: 400000, created_at: '2026-03-13 20:30', updated_at: '2026-03-13 20:33' },
  { order_id: 1001, status: 'paid', amount: 250000, created_at: '2026-03-14 09:10', updated_at: '2026-03-14 09:12' },
  { order_id: 1002, status: 'paid', amount: 480000, created_at: '2026-03-14 11:30', updated_at: '2026-03-14 11:31' },
  { order_id: 1003, status: 'pending', amount: 120000, created_at: '2026-03-14 22:05', updated_at: '2026-03-14 22:05' },
  { order_id: 1003, status: 'paid', amount: 120000, created_at: '2026-03-14 22:05', updated_at: '2026-03-15 08:40' },
  { order_id: 1002, status: 'refunded', amount: 480000, created_at: '2026-03-14 11:30', updated_at: '2026-03-15 10:02' },
  { order_id: 1004, status: 'paid', amount: 310000, created_at: '2026-03-15 13:15', updated_at: '2026-03-15 13:16' },
  { order_id: 1005, status: 'paid', amount: 95000, created_at: '2026-03-15 19:48', updated_at: '2026-03-15 19:50' },
];

interface Run {
  day: string;
  start: string;
  end: string;
  /** When the run executes: its window has closed by then. */
  at: string;
}

const RUNS: Run[] = [
  { day: '2026-03-14', start: '2026-03-14 00:00', end: '2026-03-15 00:00', at: '2026-03-15 02:00' },
  { day: '2026-03-15', start: '2026-03-15 00:00', end: '2026-03-16 00:00', at: '2026-03-16 02:00' },
];
const RETRY_AT = '2026-03-16 02:20';
/** Everything before this was loaded by earlier runs. */
const LOADED_UNTIL = '2026-03-14 00:00';

/** The source table as a query would see it at `at`: the latest version of each order. */
export function snapshot(at: string): OrderVersion[] {
  const latest = new Map<number, OrderVersion>();
  for (const version of CHANGES) {
    if (version.updated_at >= at) continue;
    const seen = latest.get(version.order_id);
    if (!seen || version.updated_at > seen.updated_at) latest.set(version.order_id, version);
  }
  return [...latest.values()].sort((a, b) => a.order_id - b.order_id);
}

const toFact = (row: OrderVersion): FactRow => ({
  order_id: row.order_id,
  status: row.status,
  amount: row.amount,
  order_date: row.created_at.slice(0, 10),
  updated_at: row.updated_at,
});

const inWindow = (value: string, run: Run) => value >= run.start && value < run.end;

export function extract(filter: ExtractFilter, run: Run, at: string): OrderVersion[] {
  const rows = snapshot(at);
  if (filter === 'created') return rows.filter((row) => inWindow(row.created_at, run));
  if (filter === 'updated') return rows.filter((row) => inWindow(row.updated_at, run));
  return rows;
}

export function load(target: FactRow[], batch: OrderVersion[], mode: WriteMode, run: Run): FactRow[] {
  const rows = batch.map(toFact);
  if (mode === 'append') return [...target, ...rows];
  if (mode === 'replace-day') return [...target.filter((row) => row.order_date !== run.day), ...rows];
  // MERGE: every target row with a matching key is updated; a key with no match is inserted.
  let next = [...target];
  for (const row of rows) {
    if (next.some((existing) => existing.order_id === row.order_id)) {
      next = next.map((existing) => (existing.order_id === row.order_id ? { ...existing, status: row.status, amount: row.amount, updated_at: row.updated_at } : existing));
    } else {
      next.push(row);
    }
  }
  return next;
}

const sortFacts = (rows: FactRow[]) => [...rows].sort((a, b) => a.order_id - b.order_id || a.updated_at.localeCompare(b.updated_at));
const sameTable = (a: FactRow[], b: FactRow[]) => JSON.stringify(sortFacts(a)) === JSON.stringify(sortFacts(b));
const paidRevenue = (rows: { status: Status; amount: number }[]) => rows.filter((row) => row.status === 'paid').reduce((sum, row) => sum + row.amount, 0);

// --- SQL as the job would send it ---------------------------------------------------------

const COLUMNS = 'order_id, status, amount, created_at, updated_at';

function extractSql(filter: ExtractFilter, run: Run): string {
  if (filter === 'full') return `SELECT ${COLUMNS} FROM orders;`;
  const column = filter === 'created' ? 'created_at' : 'updated_at';
  return `SELECT ${COLUMNS} FROM orders\nWHERE ${column} >= '${run.start}' AND ${column} < '${run.end}';`;
}

function loadSql(mode: WriteMode, run: Run): string {
  if (mode === 'append') return 'INSERT INTO fact_orders (order_id, status, amount, order_date, updated_at)\nSELECT order_id, status, amount, created_at::date, updated_at FROM batch;';
  if (mode === 'replace-day') {
    return `BEGIN;\nDELETE FROM fact_orders WHERE order_date = DATE '${run.day}';\nINSERT INTO fact_orders SELECT order_id, status, amount, created_at::date, updated_at FROM batch;\nCOMMIT;`;
  }
  return 'MERGE INTO fact_orders f USING batch b ON f.order_id = b.order_id\nWHEN MATCHED THEN UPDATE SET status = b.status, amount = b.amount, updated_at = b.updated_at\nWHEN NOT MATCHED THEN INSERT VALUES (b.order_id, b.status, b.amount, b.created_at::date, b.updated_at);';
}

// --- Trace --------------------------------------------------------------------------------

const NODES: TraceNode[] = [
  { id: 'scheduler', kind: 'process', label: L('Scheduler', 'Bộ lập lịch'), caption: 'orders_incremental · 02:00 UTC', position: { x: 0, y: 0 } },
  { id: 'source', kind: 'database', label: L('Orders database', 'CSDL đơn hàng'), caption: 'orders', position: { x: 0, y: 180 } },
  { id: 'job', kind: 'stage', label: L('Load job', 'Job nạp dữ liệu'), caption: 'task: load_orders', position: { x: 260, y: 90 } },
  { id: 'warehouse', kind: 'database', label: L('Warehouse', 'Kho dữ liệu'), caption: 'fact_orders', position: { x: 520, y: 90 } },
];

const LINKS: TraceLink[] = [
  { id: 'scheduler-job', a: 'scheduler', b: 'job', label: L('trigger', 'kích hoạt'), logical: true },
  { id: 'source-job', a: 'source', b: 'job', label: 'SQL', logical: true },
  { id: 'job-warehouse', a: 'job', b: 'warehouse', label: L('write', 'ghi'), logical: true },
];

function batchPanel(rows: OrderVersion[]): StatePanel {
  return {
    id: 'batch',
    nodeId: 'job',
    title: L('Extracted batch', 'Batch vừa extract'),
    columns: ['order_id', 'status', 'amount', 'created_at', 'updated_at'],
    rows: rows.length > 0 ? rows.map((row) => [String(row.order_id), row.status, vnd(row.amount), row.created_at, row.updated_at]) : [['(0 rows)', '', '', '', '']],
  };
}

function factPanel(rows: FactRow[]): StatePanel {
  return {
    id: 'fact-orders',
    nodeId: 'warehouse',
    title: L('fact_orders after the write', 'fact_orders sau lần ghi'),
    columns: ['order_id', 'status', 'amount', 'order_date'],
    rows: sortFacts(rows).map((row) => [String(row.order_id), row.status, vnd(row.amount), row.order_date]),
  };
}

const FILTER_TEXT: Record<ExtractFilter, LocalizedText> = {
  full: L('The job reads the whole table, every run.', 'Job đọc toàn bộ bảng ở mọi lượt chạy.'),
  created: L('The job reads the orders created inside the window.', 'Job đọc những đơn được tạo trong cửa sổ.'),
  updated: L('The job reads the orders whose last change falls inside the window.', 'Job đọc những đơn có lần thay đổi gần nhất rơi vào cửa sổ.'),
};

const MODE_TEXT: Record<WriteMode, LocalizedText> = {
  append: L('INSERT adds every batch row as a new row; nothing already in the table is looked at.', 'INSERT thêm mọi dòng của batch thành dòng mới; không nhìn đến những gì đã có trong bảng.'),
  merge: L('MERGE matches on order_id: an existing order is updated in place, a new one is inserted.', 'MERGE so khớp theo order_id: đơn đã có thì được cập nhật tại chỗ, đơn mới thì được chèn vào.'),
  'replace-day': L('The day’s partition is deleted, then the batch is inserted, in one transaction.', 'Partition của ngày bị xoá rồi batch được chèn vào, trong cùng một transaction.'),
};

function runOnce(t: TraceBuilder, filter: ExtractFilter, mode: WriteMode, run: Run, at: string, target: FactRow[], tryNumber: number): { target: FactRow[]; scanned: number } {
  const label = tryNumber === 1 ? '' : ` (try ${tryNumber})`;
  t.hop('scheduler', 'job', {
    wait: tryNumber === 1 ? 0 : 1200,
    duration: 30,
    title: { en: `Run for ${run.day}${label}`, vi: `Lượt chạy cho ngày ${run.day}${tryNumber === 1 ? '' : ` (lần thử ${tryNumber})`}` },
    detail: {
      en: `Window [${run.start}, ${run.end}) UTC, started at ${at}. ${FILTER_TEXT[filter].en}`,
      vi: `Cửa sổ [${run.start}, ${run.end}) UTC, bắt đầu lúc ${at}. ${FILTER_TEXT[filter].vi}`,
    },
    packet: {
      id: `trigger-${run.day}-${tryNumber}`,
      summary: `trigger orders_incremental [${run.start}, ${run.end}) try_number=${tryNumber}`,
      tone: 'control',
      layers: [{ name: 'Run', fields: [{ name: 'data_interval_start', value: run.start }, { name: 'data_interval_end', value: run.end }, { name: 'try_number', value: String(tryNumber) }] }],
    },
  });
  const batch = extract(filter, run, at);
  t.hop('job', 'source', {
    duration: 40,
    title: L('Extract query', 'Câu query extract'),
    detail: FILTER_TEXT[filter],
    packet: { id: `extract-${run.day}-${tryNumber}`, summary: extractSql(filter, run).replace(/\n/g, ' '), tone: 'data', layers: [{ name: 'SQL', fields: [{ name: 'Statement', value: extractSql(filter, run) }] }] },
  });
  t.hop('source', 'job', {
    duration: 200 + batch.length * 20,
    title: { en: `${batch.length} rows`, vi: `${batch.length} dòng` },
    detail: {
      en: `The source returns ${batch.length} of the ${snapshot(at).length} rows in the orders table.`,
      vi: `Nguồn trả về ${batch.length} trên tổng số ${snapshot(at).length} dòng của bảng orders.`,
    },
    state: [batchPanel(batch)],
  });
  const next = load(target, batch, mode, run);
  t.hop('job', 'warehouse', {
    duration: 300,
    title: { en: `Write: ${target.length} → ${next.length} rows`, vi: `Ghi: ${target.length} → ${next.length} dòng` },
    detail: MODE_TEXT[mode],
    packet: { id: `load-${run.day}-${tryNumber}`, summary: loadSql(mode, run).split('\n')[0], tone: 'data', layers: [{ name: 'SQL', fields: [{ name: 'Statement', value: loadSql(mode, run) }] }] },
    state: [factPanel(next)],
  });
  return { target: next, scanned: batch.length };
}

export interface IncrementalResult {
  trace: Trace;
  target: FactRow[];
}

export function simulateIncremental(filter: ExtractFilter, mode: WriteMode): IncrementalResult {
  const t = traceBuilder({ id: `incremental-${filter}-${mode}`, title: L('Incremental load with a retry', 'Nạp tăng dần có retry'), nodes: NODES, links: LINKS, lanes: ['scheduler', 'source', 'job', 'warehouse'] });
  let target = snapshot(LOADED_UNTIL).map(toFact);
  t.phase(L('Before', 'Ban đầu'));
  t.local('warehouse', {
    title: { en: `fact_orders holds ${target.length} orders`, vi: `fact_orders đang có ${target.length} đơn` },
    detail: L('Earlier runs loaded every change made before 14 March. Tonight two runs follow: 14 March, then 15 March.', 'Các lượt chạy trước đã nạp mọi thay đổi trước ngày 14/3. Đêm nay có hai lượt chạy: ngày 14/3, rồi ngày 15/3.'),
    state: [factPanel(target)],
  });

  let scanned = 0;
  let windowChanges = 0;
  t.phase(L('Run for 14 March', 'Lượt chạy ngày 14/3'));
  const first = runOnce(t, filter, mode, RUNS[0], RUNS[0].at, target, 1);
  target = first.target;
  scanned += first.scanned;
  windowChanges += extract('updated', RUNS[0], RUNS[0].at).length;

  t.phase(L('Run for 15 March', 'Lượt chạy ngày 15/3'));
  const second = runOnce(t, filter, mode, RUNS[1], RUNS[1].at, target, 1);
  scanned += second.scanned;
  windowChanges += extract('updated', RUNS[1], RUNS[1].at).length;
  t.local('job', {
    status: 'error',
    duration: 30,
    title: L('Worker lost after COMMIT', 'Worker mất kết nối sau COMMIT'),
    detail: L(
      'The write committed, then the worker was evicted before it could report success. To the scheduler the task simply failed, so it schedules try 2 for the same window. This happens in every real pipeline sooner or later.',
      'Lệnh ghi đã COMMIT, rồi worker bị thu hồi trước khi kịp báo thành công. Với bộ lập lịch, task đơn giản là đã thất bại, nên nó lên lịch lần thử 2 cho cùng cửa sổ đó. Sớm hay muộn, pipeline thật nào cũng gặp chuyện này.',
    ),
  });
  const afterFirstTry = second.target;
  const retry = runOnce(t, filter, mode, RUNS[1], RETRY_AT, afterFirstTry, 2);
  scanned += retry.scanned;
  windowChanges += extract('updated', RUNS[1], RETRY_AT).length;
  target = retry.target;

  // Compare with the source as it stands after both windows have closed.
  const truth = snapshot(RETRY_AT);
  const copies = (id: number) => target.filter((row) => row.order_id === id);
  const missing = truth.filter((row) => copies(row.order_id).length === 0).length;
  const stale = truth.filter((row) => copies(row.order_id).some((copy) => copy.status !== row.status || copy.amount !== row.amount)).length;
  const distinct = new Set(target.map((row) => row.order_id)).size;
  const duplicates = target.length - distinct;
  const retryChanged = !sameTable(afterFirstTry, target);
  const revenue = paidRevenue(target);
  const expected = paidRevenue(truth);
  const fullScan = scanned > windowChanges;

  t.phase(L('Compare with the source', 'Đối chiếu với nguồn'));
  t.local('warehouse', {
    status: duplicates === 0 && missing === 0 && stale === 0 ? 'success' : 'error',
    duration: 40,
    title: { en: `${target.length} rows for ${distinct} orders`, vi: `${target.length} dòng cho ${distinct} đơn` },
    detail: {
      en: `Paid revenue in fact_orders: ${vnd(revenue)} VND. The source says ${vnd(expected)} VND. Rows read from the source tonight: ${scanned}; rows that actually changed in the windows: ${windowChanges}.`,
      vi: `Doanh thu đã thanh toán trong fact_orders: ${vnd(revenue)} VND. Nguồn nói là ${vnd(expected)} VND. Số dòng đọc từ nguồn đêm nay: ${scanned}; số dòng thực sự thay đổi trong các cửa sổ: ${windowChanges}.`,
    },
    state: [
      {
        id: 'compare',
        nodeId: 'warehouse',
        title: L('Source versus warehouse', 'Nguồn so với kho dữ liệu'),
        columns: ['order_id', L('source', 'nguồn'), 'fact_orders'],
        rows: truth.map((row) => [
          String(row.order_id),
          `${row.status} ${vnd(row.amount)}`,
          copies(row.order_id).map((copy) => `${copy.status} ${vnd(copy.amount)}`).join(' · ') || '(missing)',
        ]),
      },
    ],
  });

  const ok = duplicates === 0 && missing === 0 && stale === 0 && !retryChanged && !fullScan;
  const code = duplicates > 0 ? 'duplicates' : stale > 0 || missing > 0 ? 'stale' : fullScan ? 'full-scan' : 'consistent';
  const trace = t.build(
    {
      ok,
      code,
      summary: {
        en: `${target.length} rows for ${distinct} orders, ${stale} stale; paid revenue ${vnd(revenue)} VND against ${vnd(expected)} VND in the source.`,
        vi: `${target.length} dòng cho ${distinct} đơn, ${stale} đơn lỗi thời; doanh thu đã thanh toán ${vnd(revenue)} VND so với ${vnd(expected)} VND ở nguồn.`,
      },
    },
    { rows: target.length, orders: distinct, duplicates, missing, stale, retryChanged, scanned, windowChanges, fullScan, revenue, expectedRevenue: expected },
  );
  return { trace, target };
}

const FILTERS: ExtractFilter[] = ['full', 'created', 'updated'];
const MODES: WriteMode[] = ['append', 'merge', 'replace-day'];
const pick = <T extends string>(value: unknown, options: T[], fallback: T): T => (options.includes(value as T) ? (value as T) : fallback);

export const incrementalLab: LabDefinition = {
  driver: 'frontend-simulation',
  goal: L(
    'Load only what changed each night, and end with exactly one up-to-date row per order, even when a run is retried.',
    'Mỗi đêm chỉ nạp những gì đã thay đổi, và kết thúc với đúng một dòng cập nhật cho mỗi đơn, kể cả khi một lượt chạy bị retry.',
  ),
  brief: L(
    'The warehouse already holds every order up to 13 March. Tonight the job runs for 14 March and for 15 March. On 15 March two older orders change: **1003** is paid and **1002** is refunded. The 15 March run commits its write and is then killed before it reports success, so the scheduler retries it. Choose which rows each run reads (its watermark column) and how it writes them, then run and compare `fact_orders` with the source.',
    'Kho dữ liệu đã có mọi đơn đến hết ngày 13/3. Đêm nay job chạy cho ngày 14/3 và ngày 15/3. Trong ngày 15/3 có hai đơn cũ thay đổi: **1003** được thanh toán và **1002** bị hoàn tiền. Lượt chạy ngày 15/3 COMMIT xong lệnh ghi rồi bị kill trước khi kịp báo thành công, nên bộ lập lịch retry nó. Hãy chọn mỗi lượt chạy đọc những dòng nào (cột watermark) và ghi chúng ra sao, rồi chạy và so `fact_orders` với nguồn.',
  ),
  params: [
    {
      id: 'filter',
      kind: 'select',
      label: L('Rows each run reads', 'Những dòng mỗi lượt chạy đọc'),
      help: L('The watermark is the column that decides whether a row belongs to a run’s window.', 'Watermark là cột quyết định một dòng có thuộc cửa sổ của lượt chạy hay không.'),
      options: [
        { value: 'full', label: L('The whole table', 'Toàn bộ bảng') },
        { value: 'created', label: L('created_at inside the window', 'created_at nằm trong cửa sổ') },
        { value: 'updated', label: L('updated_at inside the window', 'updated_at nằm trong cửa sổ') },
      ],
      default: 'created',
    },
    {
      id: 'mode',
      kind: 'select',
      label: L('How the batch is written', 'Cách ghi batch'),
      options: [
        { value: 'append', label: same('INSERT (append)') },
        { value: 'merge', label: L('MERGE on order_id (upsert)', 'MERGE theo order_id (upsert)') },
        { value: 'replace-day', label: L('DELETE the run’s order_date, then INSERT', 'DELETE order_date của lượt chạy, rồi INSERT') },
      ],
      default: 'append',
    },
  ],
  simulate(config: LabConfig) {
    return simulateIncremental(pick(config.filter, FILTERS, 'created'), pick(config.mode, MODES, 'append')).trace;
  },
  evaluate(trace): LabCheckResult[] {
    const facts = trace.facts ?? {};
    const count = (key: string) => Number(facts[key] ?? 0);
    return [
      {
        id: 'no-duplicates',
        label: L('One row per order: no duplicates', 'Mỗi đơn một dòng: không trùng lặp'),
        passed: count('duplicates') === 0,
        detail: { en: `${count('rows')} rows for ${count('orders')} orders`, vi: `${count('rows')} dòng cho ${count('orders')} đơn` },
      },
      {
        id: 'fresh',
        label: L('Every order is present and matches the source (1002 refunded, 1003 paid)', 'Mọi đơn đều có mặt và khớp với nguồn (1002 đã hoàn tiền, 1003 đã thanh toán)'),
        passed: count('stale') === 0 && count('missing') === 0,
        detail: { en: `${count('stale')} stale, ${count('missing')} missing`, vi: `${count('stale')} đơn lỗi thời, ${count('missing')} đơn bị thiếu` },
      },
      {
        id: 'retry-safe',
        label: L('The retry leaves the table exactly as the first try left it', 'Lần retry để lại bảng y hệt như lần thử đầu'),
        passed: facts.retryChanged === false,
      },
      {
        id: 'incremental',
        label: L('Each run reads only the rows that changed in its window', 'Mỗi lượt chạy chỉ đọc những dòng đã thay đổi trong cửa sổ của nó'),
        passed: facts.fullScan === false,
        detail: { en: `${count('scanned')} rows read, ${count('windowChanges')} changed`, vi: `Đọc ${count('scanned')} dòng, ${count('windowChanges')} dòng thay đổi` },
      },
    ];
  },
};
