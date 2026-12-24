import { L, same, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type ChallengeDefinition, type StatePanel, type Trace, type TraceLink, type TraceNode } from '@techverse/lab-engine';
import { psql, vnd } from '../../sim/table';
import { addDays, cliTable, compact, iso, logLine, minutes, runId, stamp } from './airflow';

/**
 * A truncated upstream export corrupted 10–12 March. The export was
 * regenerated and the on-call engineer re-ran those three days with
 * `airflow dags backfill --reset-dagruns`. Every task succeeded, yet 10–12
 * March are still wrong: `extract_orders` decides which day to load from the
 * wall clock, so every re-run loaded yesterday (15 March) instead of its own
 * data interval. Every candidate fix is applied to the DAG and the re-run is
 * simulated again.
 */

type DateSource = 'wallclock' | 'run-start' | 'ds-minus-one' | 'ds';

interface Partition {
  orders: number;
  revenue: number;
  loadedAt: string;
}

interface Totals {
  orders: number;
  revenue: number;
}

const DAYS = ['2026-03-09', '2026-03-10', '2026-03-11', '2026-03-12', '2026-03-13', '2026-03-14', '2026-03-15'];
const BACKFILL = ['2026-03-10', '2026-03-11', '2026-03-12'];
const CHECKED = DAYS.slice(1);
const BACKFILL_AT = '2026-03-16 09:00';
const RERUN_AT = '2026-03-16 10:30';

/** The regenerated exports: what each day really holds. */
const EXPORT: Record<string, Totals> = {
  '2026-03-09': { orders: 1802, revenue: 418350000 },
  '2026-03-10': { orders: 1915, revenue: 447120000 },
  '2026-03-11': { orders: 1877, revenue: 432905000 },
  '2026-03-12': { orders: 1950, revenue: 455760000 },
  '2026-03-13': { orders: 2104, revenue: 498215000 },
  '2026-03-14': { orders: 2231, revenue: 527640000 },
  '2026-03-15': { orders: 1874, revenue: 436010000 },
};
/** What the truncated exports put in the warehouse for 10–12 March. */
const TRUNCATED: Record<string, Totals> = {
  '2026-03-10': { orders: 1203, revenue: 280914000 },
  '2026-03-11': { orders: 988, revenue: 227940000 },
  '2026-03-12': { orders: 1310, revenue: 306115000 },
};
const REGENERATED_AT = '2026-03-16 08:12';

/** When the scheduled run for a logical date ran: just after its data interval closed. */
const scheduledStart = (day: string) => `${addDays(day, 1)} 00:05`;

interface RunRecord {
  day: string;
  start: string;
  end: string;
  /** The day `extract_orders` read and returned to XCom. */
  target: string;
  attempt: number;
  rows: number;
}

interface World {
  warehouse: Map<string, Partition>;
  runs: Map<string, RunRecord>;
  reruns: RunRecord[];
}

function targetDay(source: DateSource, logical: string, startedAt: string): string {
  switch (source) {
    // `dag_run.start_date` is when the run started, which for a re-run is today, just like the wall clock.
    case 'wallclock':
    case 'run-start':
      return addDays(startedAt.slice(0, 10), -1);
    case 'ds-minus-one':
      return addDays(logical, -1);
    case 'ds':
      return logical;
  }
}

/** The history before anyone touched anything: daily runs at 00:05, three of them fed a truncated export. */
function history(): World {
  const warehouse = new Map<string, Partition>();
  const runs = new Map<string, RunRecord>();
  for (const day of DAYS) {
    const start = scheduledStart(day);
    // Run on the morning after its interval, the wall clock minus one day *is* the logical date.
    const target = targetDay('wallclock', day, start);
    const totals = TRUNCATED[target] ?? EXPORT[target];
    warehouse.set(target, { ...totals, loadedAt: stamp(minutes(start) + 4) });
    runs.set(day, { day, start, end: stamp(minutes(start) + 4), target, attempt: 1, rows: totals.orders });
  }
  return { warehouse, runs, reruns: [] };
}

/** Re-run the three corrupted days with the DAG as `source` defines it. */
function rerun(world: World, source: DateSource, at: string): World {
  const warehouse = new Map(world.warehouse);
  const runs = new Map(world.runs);
  const reruns: RunRecord[] = [];
  BACKFILL.forEach((day, index) => {
    const start = stamp(minutes(at) + index * 6);
    const target = targetDay(source, day, start);
    const totals = EXPORT[target];
    // DELETE + INSERT of one order_date in a transaction: idempotent for whichever day it is given.
    warehouse.set(target, { ...totals, loadedAt: stamp(minutes(start) + 5) });
    const record = { day, start, end: stamp(minutes(start) + 5), target, attempt: (runs.get(day)?.attempt ?? 0) + 1, rows: totals.orders };
    runs.set(day, record);
    reruns.push(record);
  });
  return { warehouse, runs, reruns };
}

/** The state the on-call engineer is looking at: history, then one backfill with the broken DAG. */
const broken = (): World => rerun(history(), 'wallclock', BACKFILL_AT);

interface FixPlan {
  source: DateSource;
  catchup: boolean;
}

const BROKEN_PLAN: FixPlan = { source: 'wallclock', catchup: false };

const FIX_PLANS: Record<string, FixPlan> = {
  clear: { source: 'wallclock', catchup: false },
  catchup: { source: 'wallclock', catchup: true },
  'run-start': { source: 'run-start', catchup: false },
  'ds-minus-one': { source: 'ds-minus-one', catchup: false },
  ds: { source: 'ds', catchup: false },
};

const wrongDays = (world: World) => CHECKED.filter((day) => {
  const partition = world.warehouse.get(day);
  return !partition || partition.orders !== EXPORT[day].orders || partition.revenue !== EXPORT[day].revenue;
});

// --- DAG source ---------------------------------------------------------------------------

function dagFile(plan: FixPlan): string {
  const extract: Record<DateSource, string[]> = {
    wallclock: ['def extract_orders():', '    target = (datetime.now(timezone.utc) - timedelta(days=1)).date().isoformat()'],
    'run-start': ['def extract_orders(dag_run, **_):', '    target = (dag_run.start_date - timedelta(days=1)).date().isoformat()'],
    'ds-minus-one': ['def extract_orders(ds, **_):', '    target = macros.ds_add(ds, -1)'],
    ds: ['def extract_orders(ds, **_):', '    target = ds  # the logical date: data_interval_start for @daily'],
  };
  const dateExpr = plan.source === 'ds' ? '{{ ds }}' : plan.source === 'ds-minus-one' ? '{{ macros.ds_add(ds, -1) }}' : `{{ ti.xcom_pull(task_ids="extract_orders") }}`;
  return [
    'from datetime import datetime, timedelta, timezone',
    '',
    'from airflow import DAG',
    ...(plan.source === 'ds-minus-one' ? ['from airflow import macros'] : []),
    'from airflow.operators.python import PythonOperator',
    'from airflow.providers.common.sql.operators.sql import SQLExecuteQueryOperator',
    '',
    'from lib.exports import stage_export, log',
    '',
    '',
    ...extract[plan.source],
    '    log.info("Reading s3://exports/orders/dt=%s/", target)',
    '    rows = stage_export(f"s3://exports/orders/dt={target}/", table="staging.orders")',
    '    log.info("Staged %d rows into staging.orders", rows)',
    '    return target  # pushed to XCom as return_value',
    '',
    '',
    'with DAG(',
    '    dag_id="orders_daily",',
    '    start_date=datetime(2026, 1, 1, tzinfo=timezone.utc),',
    '    schedule="@daily",',
    `    catchup=${plan.catchup ? 'True' : 'False'},`,
    '    max_active_runs=1,',
    '    default_args={"retries": 2, "retry_delay": timedelta(minutes=5)},',
    ') as dag:',
    '    extract = PythonOperator(task_id="extract_orders", python_callable=extract_orders)',
    '    load = SQLExecuteQueryOperator(',
    '        task_id="load_orders",',
    '        conn_id="warehouse",',
    '        sql="""',
    '            BEGIN;',
    `            DELETE FROM analytics.fact_orders WHERE order_date = '${dateExpr}';`,
    `            INSERT INTO analytics.fact_orders SELECT * FROM staging.orders WHERE order_date = '${dateExpr}';`,
    '            COMMIT;',
    '        """,',
    '    )',
    '    extract >> load',
  ].join('\n');
}

// --- Trace --------------------------------------------------------------------------------

const NODES: TraceNode[] = [
  { id: 'oncall', kind: 'user', label: L('On-call engineer', 'Kỹ sư on-call'), caption: 'airflow CLI', position: { x: 0, y: 120 } },
  { id: 'scheduler', kind: 'process', label: same('Scheduler'), caption: 'orders_daily', position: { x: 220, y: 120 } },
  { id: 'worker', kind: 'service', label: same('Worker'), caption: 'extract_orders · load_orders', position: { x: 440, y: 120 } },
  { id: 'metadb', kind: 'database', label: L('Metadata database', 'Metadata database'), caption: 'xcom', position: { x: 440, y: 300 } },
  { id: 's3', kind: 'storage', label: L('Upstream exports', 'Export từ upstream'), caption: 's3://exports/orders/', position: { x: 660, y: 0 } },
  { id: 'warehouse', kind: 'database', label: L('Warehouse', 'Kho dữ liệu'), caption: 'analytics.fact_orders', position: { x: 660, y: 240 } },
];

const LINKS: TraceLink[] = [
  { id: 'oncall-scheduler', a: 'oncall', b: 'scheduler', label: 'CLI', logical: true },
  { id: 'scheduler-worker', a: 'scheduler', b: 'worker', label: 'queue', logical: true },
  { id: 'worker-s3', a: 'worker', b: 's3', label: L('read', 'đọc'), logical: true },
  { id: 'worker-metadb', a: 'worker', b: 'metadb', label: 'XCom', logical: true },
  { id: 'worker-warehouse', a: 'worker', b: 'warehouse', label: 'SQL', logical: true },
];

function comparePanel(world: World): StatePanel {
  return {
    id: 'compare',
    nodeId: 'warehouse',
    title: L('Warehouse versus the regenerated exports', 'Kho dữ liệu so với export đã tạo lại'),
    columns: ['order_date', 'fact_orders', 'export', 'loaded_at'],
    rows: CHECKED.map((day) => {
      const partition = world.warehouse.get(day);
      return [day, partition ? `${partition.orders} · ${vnd(partition.revenue)}` : '(none)', `${EXPORT[day].orders} · ${vnd(EXPORT[day].revenue)}`, partition?.loadedAt ?? ''];
    }),
  };
}

const COMMANDS: Record<string, string> = {
  symptom: 'airflow dags backfill --reset-dagruns -y -s 2026-03-10 -e 2026-03-12 orders_daily',
  clear: 'airflow tasks clear -y -s 2026-03-10 -e 2026-03-12 orders_daily',
};

/** Re-runs 10–12 March on top of `before` with the DAG as `plan` defines it, and traces what happened. */
function simulate(before: World, at: string, plan: FixPlan, command: string, id: string, deployNote?: LocalizedText): { trace: Trace; world: World } {
  const world = rerun(before, plan.source, at);
  const t = traceBuilder({ id, title: L('Re-running 10–12 March', 'Chạy lại 10–12/3'), nodes: NODES, links: LINKS, lanes: ['oncall', 'scheduler', 'worker', 'metadb', 's3', 'warehouse'] });

  t.phase(L('Start', 'Bắt đầu'));
  if (deployNote) {
    t.local('oncall', { duration: 300, title: L('Deploy the change', 'Deploy thay đổi'), detail: deployNote });
  }
  t.hop('oncall', 'scheduler', {
    duration: 200,
    title: same(command.split(' -')[0]),
    detail: { en: `\`${command}\``, vi: `\`${command}\`` },
  });

  for (const record of world.reruns) {
    t.phase(same(runId('scheduled', record.day)));
    t.hop('scheduler', 'worker', {
      duration: 60,
      title: same(`extract_orders · try ${record.attempt}`),
      detail: {
        en: `Logical date ${record.day}, data interval [${record.day}, ${addDays(record.day, 1)}). The run starts at ${record.start} UTC.`,
        vi: `Logical date ${record.day}, data interval [${record.day}, ${addDays(record.day, 1)}). Run bắt đầu lúc ${record.start} UTC.`,
      },
    });
    t.hop('worker', 's3', {
      duration: 400,
      status: record.target === record.day ? 'delivered' : 'error',
      title: same(`s3://exports/orders/dt=${record.target}/`),
      detail: {
        en: `The task reads the export for ${record.target}: ${record.rows} orders.`,
        vi: `Task đọc export của ngày ${record.target}: ${record.rows} đơn.`,
      },
    });
    t.hop('worker', 'metadb', {
      duration: 40,
      title: same(`XCom return_value = "${record.target}"`),
      detail: L('The returned string is stored in the `xcom` table for `load_orders` to pull.', 'Chuỗi được trả về được lưu vào bảng `xcom` để `load_orders` pull.'),
    });
    t.hop('worker', 'warehouse', {
      duration: 300,
      status: record.target === record.day ? 'success' : 'error',
      title: same(`load_orders: order_date = '${record.target}'`),
      detail: {
        en: `DELETE then INSERT for ${record.target} in one transaction. Marking task as SUCCESS.`,
        vi: `DELETE rồi INSERT cho ngày ${record.target} trong một transaction. Marking task as SUCCESS.`,
      },
      state: [comparePanel({ ...world, warehouse: partialWarehouse(before, world, record) })],
    });
  }

  const wrong = wrongDays(world);
  const ok = wrong.length === 0;
  t.phase(L('Check the numbers', 'Kiểm tra số liệu'));
  t.local('warehouse', {
    duration: 200,
    status: ok ? 'success' : 'error',
    title: ok ? L('Every day matches its export', 'Mọi ngày khớp với export') : { en: `${wrong.length} days still wrong`, vi: `${wrong.length} ngày vẫn sai` },
    detail: L('Orders and revenue per order_date in `fact_orders`, against the regenerated exports.', 'Số đơn và doanh thu theo order_date trong `fact_orders`, so với các export đã được tạo lại.'),
    state: [comparePanel(world)],
  });
  const trace = t.build(
    {
      ok,
      code: ok ? 'repaired' : 'still-wrong',
      summary: ok
        ? L('All three runs loaded their own day, and 10–15 March now match the exports.', 'Cả ba run đều nạp đúng ngày của mình, và 10–15/3 giờ đã khớp với export.')
        : { en: `Every task succeeded, but ${wrong.join(', ')} still disagree with the exports.`, vi: `Mọi task đều thành công, nhưng ${wrong.join(', ')} vẫn lệch so với export.` },
    },
    { wrongDays: wrong.length, targets: world.reruns.map((record) => record.target).join(',') },
  );
  return { trace, world };
}

/** The warehouse as it stands right after `record` was loaded. */
function partialWarehouse(before: World, after: World, record: RunRecord): Map<string, Partition> {
  const warehouse = new Map(before.warehouse);
  for (const done of after.reruns) {
    warehouse.set(done.target, { ...EXPORT[done.target], loadedAt: done.end });
    if (done === record) break;
  }
  return warehouse;
}

// --- Diagnostics --------------------------------------------------------------------------

function listRunsOutput(): string {
  const { runs } = broken();
  return cliTable(
    ['dag_id', 'run_id', 'state', 'execution_date', 'start_date', 'end_date'],
    [...runs.values()]
      .sort((a, b) => b.day.localeCompare(a.day))
      .map((run) => ['orders_daily', runId('scheduled', run.day), 'success', iso(`${run.day} 00:00`), iso(run.start, '02'), iso(run.end, '41')]),
  );
}

function extractLogOutput(): string {
  const run = broken().runs.get('2026-03-10');
  if (!run) return '';
  const ti = `<TaskInstance: orders_daily.extract_orders ${runId('scheduled', run.day)} [queued]>`;
  const done = stamp(minutes(run.start) + 2);
  return [
    logLine(run.start, '04', 'taskinstance.py:1157', 'INFO', `Dependencies all met for dep_context=non-requeueable deps ti=${ti}`),
    logLine(run.start, '04', 'taskinstance.py:1359', 'INFO', `Starting attempt ${run.attempt} of ${run.attempt + 2}`),
    logLine(run.start, '04', 'taskinstance.py:1380', 'INFO', `Executing <Task(PythonOperator): extract_orders> on ${run.day} 00:00:00+00:00`),
    logLine(run.start, '05', 'orders_daily.py:12', 'INFO', `Reading s3://exports/orders/dt=${run.target}/`),
    logLine(done, '29', 'orders_daily.py:14', 'INFO', `Staged ${run.rows} rows into staging.orders`),
    logLine(done, '29', 'python.py:194', 'INFO', `Done. Returned value was: ${run.target}`),
    logLine(done, '31', 'taskinstance.py:1398', 'INFO', `Marking task as SUCCESS. dag_id=orders_daily, task_id=extract_orders, execution_date=${compact(`${run.day} 00:00`)}, start_date=${compact(run.start, '04')}, end_date=${compact(done, '31')}`),
  ].join('\n');
}

function xcomOutput(): string {
  const { runs } = broken();
  return psql(
    ['run_id', 'task_id', 'key', 'value'],
    [...runs.values()].sort((a, b) => a.day.localeCompare(b.day)).map((run) => [runId('scheduled', run.day), 'extract_orders', 'return_value', `"${run.target}"`]),
  );
}

function renderOutput(): string {
  const run = broken().runs.get('2026-03-10');
  const day = run?.target ?? '';
  return [
    '# ----------------------------------------------------------',
    '# property: sql',
    '# ----------------------------------------------------------',
    '',
    'BEGIN;',
    `DELETE FROM analytics.fact_orders WHERE order_date = '${day}';`,
    `INSERT INTO analytics.fact_orders SELECT * FROM staging.orders WHERE order_date = '${day}';`,
    'COMMIT;',
  ].join('\n');
}

function warehouseOutput(): string {
  const { warehouse } = broken();
  return psql(
    ['order_date', 'orders', 'revenue', 'loaded_at', 'export_orders', 'exported_at'],
    DAYS.map((day) => {
      const partition = warehouse.get(day);
      const exportedAt = TRUNCATED[day] ? REGENERATED_AT : `${addDays(day, 1)} 00:01`;
      return [day, partition?.orders ?? null, partition?.revenue ?? null, partition ? `${partition.loadedAt}+00` : null, EXPORT[day].orders, `${exportedAt}+00`];
    }),
  );
}

// --- Challenge ----------------------------------------------------------------------------

const FEEDBACK: Record<string, LocalizedText> = {
  clear: L(
    'Clearing re-runs exactly the same code at 10:30, and `datetime.now()` minus a day is still 15 March. Three more successful runs reload 15 March three more times; because the load is DELETE + INSERT for one date, 15 March stays correct and 10–12 March stay truncated.',
    'Clear chỉ chạy lại đúng đoạn code cũ lúc 10:30, và `datetime.now()` trừ một ngày vẫn là 15/3. Thêm ba run thành công nữa nạp lại ngày 15/3 thêm ba lần; vì bước load là DELETE + INSERT cho một ngày, 15/3 vẫn đúng còn 10–12/3 vẫn bị thiếu.',
  ),
  catchup: L(
    '`catchup` only decides whether the scheduler creates runs for missed intervals on its own. `airflow dags backfill` and `airflow tasks clear` run the dates you give them whatever it says, and these runs exist already. The task still reads the wall clock, so it loads 15 March again.',
    '`catchup` chỉ quyết định scheduler có tự tạo run cho các interval bị lỡ hay không. `airflow dags backfill` và `airflow tasks clear` chạy đúng những ngày bạn chỉ định, bất kể nó đặt thế nào, và các run này vốn đã tồn tại. Task vẫn đọc đồng hồ thật, nên nó lại nạp ngày 15/3.',
  ),
  'run-start': L(
    '`dag_run.start_date` is when the run actually started, which for a re-run on 16 March is 16 March. It equals the wall clock in every case that matters here, so the result is identical: 15 March is reloaded and 10–12 March stay truncated.',
    '`dag_run.start_date` là lúc run thực sự bắt đầu, mà với một lần chạy lại vào 16/3 thì là ngày 16/3. Trong mọi trường hợp đáng kể ở đây nó bằng đúng đồng hồ thật, nên kết quả y hệt: 15/3 bị nạp lại còn 10–12/3 vẫn bị thiếu.',
  ),
  'ds-minus-one': L(
    'Close, but off by one. For a `@daily` DAG, `ds` is already the day the run is responsible for: the run for 10 March has `data_interval_start` 10 March and simply executes on the 11th. Subtracting a day loads 9, 10 and 11 March, so 12 March is still truncated. The "minus one" belongs to the wall clock, not to the logical date.',
    'Gần đúng, nhưng lệch một ngày. Với DAG `@daily`, `ds` vốn đã là ngày mà run chịu trách nhiệm: run cho ngày 10/3 có `data_interval_start` là 10/3 và chỉ đơn giản là chạy vào ngày 11. Trừ thêm một ngày sẽ nạp 9, 10 và 11/3, nên ngày 12/3 vẫn thiếu. Phép "trừ một" là dành cho đồng hồ thật, không phải cho logical date.',
  ),
  ds: L(
    'Each run now loads the interval it owns, whenever it happens to execute. 10, 11 and 12 March are reloaded from the regenerated exports, and 10–15 March match.',
    'Giờ mỗi run nạp đúng interval nó sở hữu, bất kể nó thực thi lúc nào. Ngày 10, 11 và 12/3 được nạp lại từ các export đã tạo lại, và 10–15/3 khớp hoàn toàn.',
  ),
};

const DEPLOY: Record<string, LocalizedText> = {
  catchup: L('`catchup=True` is deployed, then the three days are backfilled again.', '`catchup=True` được deploy, rồi ba ngày được backfill lại.'),
  'run-start': L('`extract_orders` now computes `dag_run.start_date - timedelta(days=1)`; the three days are cleared.', '`extract_orders` giờ tính `dag_run.start_date - timedelta(days=1)`; ba ngày được clear.'),
  'ds-minus-one': L('`extract_orders` and the SQL now use `macros.ds_add(ds, -1)`; the three days are cleared.', '`extract_orders` và câu SQL giờ dùng `macros.ds_add(ds, -1)`; ba ngày được clear.'),
  ds: L('`extract_orders` and the SQL now use `{{ ds }}`; the three days are cleared.', '`extract_orders` và câu SQL giờ dùng `{{ ds }}`; ba ngày được clear.'),
};

export const backfillChallenge: ChallengeDefinition = {
  brief: L(
    'A truncated upstream export left 10, 11 and 12 March short of orders. Upstream regenerated the three exports at 08:12 on 16 March, and at 09:00 the on-call engineer re-ran the days with `airflow dags backfill --reset-dagruns`. Every task instance went green. The dashboard still shows 10–12 March short, and nobody can say what the backfill actually did.',
    'Một export bị cắt cụt ở upstream khiến ngày 10, 11 và 12/3 thiếu đơn. Upstream đã tạo lại ba export đó lúc 08:12 ngày 16/3, và lúc 09:00 kỹ sư on-call chạy lại các ngày ấy bằng `airflow dags backfill --reset-dagruns`. Mọi task instance đều xanh. Dashboard vẫn hiện 10–12/3 bị thiếu, và không ai nói được lượt backfill thực ra đã làm gì.',
  ),
  objective: L('Every day from 10 to 15 March in `analytics.fact_orders` matches its regenerated export.', 'Mọi ngày từ 10 đến 15/3 trong `analytics.fact_orders` đều khớp với export đã tạo lại.'),
  symptom: () => simulate(history(), BACKFILL_AT, BROKEN_PLAN, COMMANDS.symptom, 'backfill-symptom').trace,
  diagnostics: [
    {
      id: 'list-runs',
      label: L('The DAG runs and when they ran', 'Các DAG run và thời điểm chúng chạy'),
      command: 'airflow dags list-runs -d orders_daily',
      run: listRunsOutput,
    },
    {
      id: 'task-log',
      label: L('The log of extract_orders for 10 March', 'Log của extract_orders cho ngày 10/3'),
      command: `cat logs/dag_id=orders_daily/run_id=${runId('scheduled', '2026-03-10')}/task_id=extract_orders/attempt=2.log`,
      run: extractLogOutput,
    },
    {
      id: 'xcom',
      label: L('What extract_orders handed to load_orders', 'Những gì extract_orders chuyển cho load_orders'),
      command: "SELECT run_id, task_id, key, convert_from(value, 'UTF8') AS value FROM xcom WHERE dag_id = 'orders_daily' AND task_id = 'extract_orders' ORDER BY run_id;",
      run: xcomOutput,
    },
    {
      id: 'render',
      label: L('The SQL load_orders ran for 10 March', 'Câu SQL load_orders đã chạy cho ngày 10/3'),
      command: 'airflow tasks render orders_daily load_orders 2026-03-10',
      run: renderOutput,
    },
    {
      id: 'warehouse',
      label: L('The warehouse against the exports', 'Kho dữ liệu so với export'),
      command:
        "SELECT f.order_date, count(*) AS orders, sum(f.amount) AS revenue, max(f.loaded_at) AS loaded_at, e.orders AS export_orders, e.exported_at FROM analytics.fact_orders f JOIN raw.export_manifest e USING (order_date) WHERE f.order_date BETWEEN '2026-03-09' AND '2026-03-15' GROUP BY f.order_date, e.orders, e.exported_at ORDER BY f.order_date;",
      run: warehouseOutput,
    },
    { id: 'dag-file', label: L('The DAG file', 'File DAG'), command: 'cat dags/orders_daily.py', run: () => dagFile(BROKEN_PLAN) },
  ],
  fixes: [
    { id: 'clear', label: L('Clear 10–12 March and let them run again', 'Clear 10–12/3 và cho chúng chạy lại'), detail: same(`\`${COMMANDS.clear}\``) },
    { id: 'catchup', label: L('Set `catchup=True` and backfill again', 'Đặt `catchup=True` rồi backfill lại') },
    { id: 'run-start', label: L('Compute the day from `dag_run.start_date - timedelta(days=1)` instead of `datetime.now()`', 'Tính ngày từ `dag_run.start_date - timedelta(days=1)` thay cho `datetime.now()`') },
    { id: 'ds-minus-one', label: L('Use `macros.ds_add(ds, -1)`, because a daily run processes the day before', 'Dùng `macros.ds_add(ds, -1)`, vì run hằng ngày xử lý ngày hôm trước') },
    { id: 'ds', label: L('Use `{{ ds }}` in the task and in the SQL, then clear 10–12 March', 'Dùng `{{ ds }}` trong task và trong câu SQL, rồi clear 10–12/3') },
  ],
  attempt(fixId) {
    const plan = FIX_PLANS[fixId] ?? BROKEN_PLAN;
    const command = fixId === 'catchup' ? COMMANDS.symptom : COMMANDS.clear;
    const { trace } = simulate(broken(), RERUN_AT, plan, command, `backfill-${fixId}`, DEPLOY[fixId]);
    return { solved: trace.outcome.ok, trace, feedback: FEEDBACK[fixId] ?? L('Nothing changed.', 'Không có gì thay đổi.') };
  },
  hints: [
    L(
      'Every task succeeded, so look at what the tasks did rather than whether they failed. Which file did `extract_orders` read for the 10 March run?',
      'Mọi task đều thành công, nên hãy xem các task đã làm gì thay vì chúng có lỗi hay không. Ở run cho ngày 10/3, `extract_orders` đã đọc file nào?',
    ),
    L(
      'Compare `execution_date` with `start_date` in the list of runs. Which of the two does the DAG file use to choose the day?',
      'So `execution_date` với `start_date` trong danh sách run. File DAG dùng cái nào trong hai cái đó để chọn ngày?',
    ),
    L(
      'For a `@daily` DAG the run for 10 March covers [10 March, 11 March) and executes after it closes. Which template variable already holds the start of that interval?',
      'Với DAG `@daily`, run cho ngày 10/3 bao trùm [10/3, 11/3) và thực thi sau khi khoảng đó khép lại. Biến template nào vốn đã chứa điểm đầu của khoảng ấy?',
    ),
  ],
  solution: L(
    '`extract_orders` chose its day with `datetime.now() - timedelta(days=1)`. On a normal night that is the same as the logical date, because a daily run executes right after its interval closes, so the bug was invisible for months. A re-run executes on a different day: all three runs on 16 March read the 15 March export, returned "2026-03-15" through XCom, and `load_orders` replaced 15 March three times. The load is idempotent (DELETE + INSERT for one date), so 15 March was not tripled, which is exactly why nothing looked wrong. A task must take its window from the run, not from the clock: `{{ ds }}` (or `data_interval_start` and `data_interval_end`) is the start of the interval the run owns, whenever it executes. With that, retries, clears and backfills all reload the right day. `dag_run.start_date` is a wall-clock time too, and `ds` minus one double-counts the "runs after its interval" shift.',
    '`extract_orders` chọn ngày bằng `datetime.now() - timedelta(days=1)`. Vào một đêm bình thường, giá trị đó trùng với logical date vì run hằng ngày thực thi ngay sau khi interval khép lại, nên lỗi này vô hình suốt nhiều tháng. Một lần chạy lại thì thực thi vào ngày khác: cả ba run vào 16/3 đều đọc export ngày 15/3, trả "2026-03-15" qua XCom, và `load_orders` thay ngày 15/3 ba lần. Bước load idempotent (DELETE + INSERT cho một ngày), nên 15/3 không bị nhân ba, và đó chính là lý do không có gì trông sai cả. Task phải lấy cửa sổ của mình từ run chứ không phải từ đồng hồ: `{{ ds }}` (hoặc `data_interval_start` và `data_interval_end`) là điểm đầu của interval mà run sở hữu, bất kể nó thực thi lúc nào. Khi đó retry, clear và backfill đều nạp lại đúng ngày. `dag_run.start_date` cũng là giờ của đồng hồ thật, còn `ds` trừ một là tính hai lần độ lệch "chạy sau interval của nó".',
  ),
};

/** Exposed for tests: what a re-run with a given fix leaves in the warehouse. */
export function outcome(fixId?: string) {
  const world = fixId ? rerun(broken(), (FIX_PLANS[fixId] ?? BROKEN_PLAN).source, RERUN_AT) : broken();
  return { targets: world.reruns.map((record) => record.target), wrong: wrongDays(world) };
}
