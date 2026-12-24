import { L, same, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type Packet, type StatePanel, type Trace, type TraceBuilder, type TraceLink, type TraceNode } from '@techverse/lab-engine';
import { addDays, cliTable, compact, iso, logLine, outputPanel, runId } from './airflow';

/**
 * Three nights at the windmill: a healthy daily run with a reschedule-mode
 * sensor, a retry and an XCom that carries a path rather than data; a new DAG
 * unpaused with `catchup=True`; and a poke-mode sensor that holds a worker slot
 * until it times out, followed by the failure callback and the SLA miss.
 */

const DAG = 'orders_daily';

const NODES: TraceNode[] = [
  { id: 'scheduler', kind: 'process', label: same('Scheduler'), caption: 'airflow scheduler', position: { x: 0, y: 120 } },
  { id: 'metadb', kind: 'database', label: L('Metadata database', 'Metadata database'), caption: 'dag_run · task_instance · xcom', position: { x: 0, y: 320 } },
  { id: 'worker', kind: 'service', label: same('Worker'), caption: 'CeleryExecutor · default_pool', position: { x: 260, y: 120 } },
  { id: 's3', kind: 'storage', label: L('Object storage', 'Object storage'), caption: 's3://exports · s3://lake', position: { x: 520, y: 0 } },
  { id: 'warehouse', kind: 'database', label: L('Warehouse', 'Kho dữ liệu'), caption: 'analytics.fact_orders', position: { x: 520, y: 240 } },
  { id: 'alerts', kind: 'service', label: L('Alerts', 'Cảnh báo'), caption: '#data-alerts · email', position: { x: 260, y: 360 } },
];

const LINKS: TraceLink[] = [
  { id: 'scheduler-metadb', a: 'scheduler', b: 'metadb', label: 'SQL', logical: true },
  { id: 'scheduler-worker', a: 'scheduler', b: 'worker', label: 'queue', logical: true },
  { id: 'worker-metadb', a: 'worker', b: 'metadb', label: L('state · XCom', 'trạng thái · XCom'), logical: true },
  { id: 'worker-s3', a: 'worker', b: 's3', label: 'GET · PUT', logical: true },
  { id: 'worker-warehouse', a: 'worker', b: 'warehouse', label: 'SQL', logical: true },
  { id: 'worker-alerts', a: 'worker', b: 'alerts', label: 'callback', logical: true },
  { id: 'scheduler-alerts', a: 'scheduler', b: 'alerts', label: 'SLA', logical: true },
];

const LANES = ['scheduler', 'metadb', 'worker', 's3', 'warehouse', 'alerts'];

function start(id: string, title: LocalizedText): TraceBuilder {
  return traceBuilder({ id, title, nodes: NODES, links: LINKS, lanes: LANES });
}

function runPacket(day: string, extra: { name: string; value: string }[] = []): Packet {
  return {
    id: `dag-run-${day}`,
    summary: `INSERT dag_run ${runId('scheduled', day)} state=queued`,
    tone: 'control',
    layers: [
      {
        name: 'DagRun',
        summary: runId('scheduled', day),
        fields: [
          { name: 'dag_id', value: DAG },
          { name: 'run_id', value: runId('scheduled', day) },
          { name: 'logical_date', value: iso(`${day} 00:00`), note: L('Called `execution_date` before Airflow 2.2. It names the interval, not the moment the run starts.', 'Trước Airflow 2.2 gọi là `execution_date`. Nó đặt tên cho interval, không phải thời điểm run bắt đầu.') },
          { name: 'data_interval_start', value: iso(`${day} 00:00`), note: L('`{{ ds }}` renders as this date, `2026-03-14`.', '`{{ ds }}` render thành ngày này, `2026-03-14`.') },
          { name: 'data_interval_end', value: iso(`${addDays(day, 1)} 00:00`), note: L('The run may only start once this moment has passed.', 'Run chỉ được bắt đầu khi thời điểm này đã qua.') },
          ...extra,
        ],
      },
    ],
  };
}

function statesPanel(day: string, states: [string, string, string, string][]): StatePanel {
  return outputPanel(
    'ti-states',
    'metadb',
    `$ airflow tasks states-for-dag-run ${DAG} ${runId('scheduled', day)}`,
    cliTable(
      ['dag_id', 'execution_date', 'task_id', 'state', 'start_date', 'end_date'],
      states.map(([task, state, from, to]) => [DAG, iso(`${day} 00:00`), task, state, from, to]),
    ),
    L('Task instances', 'Các task instance'),
  );
}

// --- Scenario 1: a healthy night ----------------------------------------------------------

const DAY = '2026-03-14';
const RUN_AT = `${addDays(DAY, 1)} 00:00`;
const at = (time: string) => `${addDays(DAY, 1)} ${time}`;
const STAGED = `s3://lake/staging/orders/dt=${DAY}/part-0000.parquet`;

export function dailyRun(): Trace {
  const t = start('airflow-daily-run', L('One night of orders_daily', 'Một đêm của orders_daily'));
  const sensorLog: string[] = [];
  const loadLog: string[] = [];

  t.phase(L('The interval closes', 'Interval khép lại'));
  t.local('scheduler', {
    duration: 300,
    title: L('00:00 on 15 March: create the run for 14 March', '00:00 ngày 15/3: tạo run cho ngày 14/3'),
    detail: L(
      'With `schedule="@daily"` each run owns one day, and it can only start once that day is over. So the run that starts just after midnight on **15 March** is the run for **14 March**: its logical date and `{{ ds }}` are 2026-03-14. This is the most common surprise in Airflow, and it is why the first run of a DAG with `start_date` of 1 March starts on 2 March.',
      'Với `schedule="@daily"` mỗi run sở hữu một ngày, và nó chỉ bắt đầu được khi ngày đó đã qua. Vì thế run khởi động ngay sau nửa đêm **15/3** chính là run cho ngày **14/3**: logical date và `{{ ds }}` của nó là 2026-03-14. Đây là điều gây bất ngờ nhiều nhất trong Airflow, và cũng là lý do run đầu tiên của một DAG có `start_date` là 1/3 lại bắt đầu vào ngày 2/3.',
    ),
    state: [outputPanel('scheduler-log', 'scheduler', 'scheduler log', logLine(RUN_AT, '01', 'dag.py:3722', 'INFO', `Setting next_dagrun for ${DAG} to ${iso(`${addDays(DAY, 1)} 00:00`)}, run_after=${iso(`${addDays(DAY, 2)} 00:00`)}`))],
  });
  t.hop('scheduler', 'metadb', {
    duration: 40,
    title: same(`dag_run ${runId('scheduled', DAY)}`),
    detail: L('The run is a row in the metadata database. Every task in it gets a task instance identified by `(dag_id, task_id, run_id)`.', 'Run là một dòng trong metadata database. Mỗi task trong đó có một task instance định danh bởi `(dag_id, task_id, run_id)`.'),
    packet: runPacket(DAY),
  });

  t.phase(L('The sensor waits, without holding a slot', 'Sensor chờ mà không giữ slot'));
  sensorLog.push(logLine(at('00:00'), '12', 'taskinstance.py:1359', 'INFO', 'Starting attempt 1 of 1'));
  sensorLog.push(logLine(at('00:00'), '13', 's3.py:117', 'INFO', `Poking for key : s3://exports/orders/dt=${DAY}/_SUCCESS`));
  sensorLog.push(logLine(at('00:00'), '13', 'taskinstance.py:1873', 'INFO', 'Rescheduling task, marking task as UP_FOR_RESCHEDULE'));
  t.hop('scheduler', 'worker', {
    duration: 40,
    title: same('wait_for_export → queued'),
    detail: L('`wait_for_export` has no upstream task, so it is queued first. It takes one slot of `default_pool`.', '`wait_for_export` không có task phía trước, nên được xếp hàng đầu tiên. Nó chiếm một slot của `default_pool`.'),
  });
  t.hop('worker', 's3', {
    duration: 60,
    status: 'dropped',
    title: same(`HEAD dt=${DAY}/_SUCCESS → 404`),
    detail: L(
      'The upstream export has not finished yet. In `mode="reschedule"` the sensor does not sleep in the worker: it ends this try, the task instance becomes `up_for_reschedule`, and the slot is free for other work until the next poke, `poke_interval=300` seconds later.',
      'Export ở upstream chưa xong. Ở `mode="reschedule"` sensor không ngủ trong worker: nó kết thúc lượt này, task instance thành `up_for_reschedule`, và slot được trả cho việc khác cho tới lần poke kế tiếp, sau `poke_interval=300` giây.',
    ),
    state: [outputPanel('sensor-log', 'worker', 'wait_for_export', sensorLog.join('\n'))],
  });
  sensorLog.push(logLine(at('00:05'), '14', 's3.py:117', 'INFO', `Poking for key : s3://exports/orders/dt=${DAY}/_SUCCESS`));
  sensorLog.push(logLine(at('00:05'), '14', 'base.py:295', 'INFO', 'Success criteria met. Exiting.'));
  sensorLog.push(logLine(at('00:05'), '14', 'taskinstance.py:1398', 'INFO', `Marking task as SUCCESS. dag_id=${DAG}, task_id=wait_for_export, execution_date=${compact(`${DAY} 00:00`)}, start_date=${compact(at('00:00'), '12')}, end_date=${compact(at('00:05'), '14')}`));
  t.hop('worker', 's3', {
    wait: 900,
    duration: 60,
    status: 'success',
    title: same(`HEAD dt=${DAY}/_SUCCESS → 200`),
    detail: L('Five minutes later the marker exists. The sensor succeeds, and `transform_orders` becomes schedulable.', 'Năm phút sau marker đã có. Sensor thành công, và `transform_orders` trở nên schedulable.'),
    state: [outputPanel('sensor-log', 'worker', 'wait_for_export', sensorLog.join('\n'))],
  });

  t.phase(L('Transform, and pass a path through XCom', 'Transform, và chuyển một đường dẫn qua XCom'));
  t.hop('worker', 's3', {
    duration: 500,
    title: same(`PUT ${STAGED}`),
    detail: L('`transform_orders` reads the export, deduplicates and casts it, and writes 11,902 rows of Parquet to the staging area of the lake.', '`transform_orders` đọc export, khử trùng lặp, ép kiểu và ghi 11.902 dòng Parquet vào vùng staging của hồ dữ liệu.'),
  });
  t.hop('worker', 'metadb', {
    duration: 40,
    title: same('XCom return_value'),
    detail: L(
      'The task returns the **path** of the file, 61 bytes, and Airflow stores it in the `xcom` table. The rows themselves stay in object storage: XCom lives in the metadata database that every scheduler loop queries, so it is meant for small values such as ids, paths and counts.',
      'Task trả về **đường dẫn** của file, 61 byte, và Airflow lưu nó vào bảng `xcom`. Bản thân các dòng dữ liệu vẫn nằm trong object storage: XCom sống trong metadata database mà mọi vòng lặp của scheduler đều truy vấn, nên nó chỉ dành cho giá trị nhỏ như id, đường dẫn và số đếm.',
    ),
    packet: {
      id: 'xcom-push',
      summary: `INSERT xcom key=return_value value="${STAGED}"`,
      tone: 'data',
      layers: [
        {
          name: 'XCom',
          fields: [
            { name: 'task_id', value: 'transform_orders' },
            { name: 'run_id', value: runId('scheduled', DAY) },
            { name: 'key', value: 'return_value', note: L('What a `PythonOperator` or `@task` function returns is pushed under this key.', 'Giá trị mà một `PythonOperator` hay hàm `@task` trả về được push dưới key này.') },
            { name: 'value', value: JSON.stringify(STAGED) },
          ],
        },
      ],
    },
  });

  t.phase(L('A transient failure and a retry', 'Một lỗi thoáng qua và một lần retry'));
  loadLog.push(logLine(at('00:09'), '02', 'taskinstance.py:1359', 'INFO', 'Starting attempt 1 of 3'));
  loadLog.push(logLine(at('00:09'), '03', 'sql.py:418', 'INFO', `Running statement: BEGIN; DELETE FROM analytics.fact_orders WHERE order_date = '${DAY}'; …`));
  loadLog.push(logLine(at('00:09'), '03', 'taskinstance.py:1937', 'ERROR', 'Task failed with exception'));
  loadLog.push('psycopg2.OperationalError: connection to server at "warehouse.internal" (10.20.0.15), port 5432 failed: FATAL:  sorry, too many clients already');
  loadLog.push(logLine(at('00:09'), '03', 'taskinstance.py:1398', 'INFO', `Marking task as UP_FOR_RETRY. dag_id=${DAG}, task_id=load_orders, execution_date=${compact(`${DAY} 00:00`)}, start_date=${compact(at('00:09'), '02')}, end_date=${compact(at('00:09'), '03')}`));
  t.hop('worker', 'warehouse', {
    duration: 80,
    status: 'error',
    title: same('FATAL: sorry, too many clients already'),
    detail: L(
      '`load_orders` pulls the path from XCom and connects to the warehouse, which has hit its `max_connections`. With `retries=2` the task is not failed: it becomes `up_for_retry`, and the scheduler will queue it again after `retry_delay`, five minutes (also the default).',
      '`load_orders` pull đường dẫn từ XCom rồi kết nối tới kho dữ liệu, nơi đã chạm `max_connections`. Với `retries=2` task chưa bị fail: nó thành `up_for_retry`, và scheduler sẽ xếp hàng lại nó sau `retry_delay`, năm phút (cũng là giá trị mặc định).',
    ),
    state: [outputPanel('load-log', 'worker', 'load_orders · attempt=1.log', loadLog.join('\n'))],
  });
  loadLog.length = 0;
  loadLog.push(logLine(at('00:14'), '05', 'taskinstance.py:1359', 'INFO', 'Starting attempt 2 of 3'));
  loadLog.push(logLine(at('00:14'), '06', 'sql.py:418', 'INFO', `Running statement: BEGIN; DELETE FROM analytics.fact_orders WHERE order_date = '${DAY}'; …`));
  loadLog.push(logLine(at('00:16'), '41', 'sql.py:427', 'INFO', 'Rows affected: 11902'));
  loadLog.push(logLine(at('00:16'), '42', 'taskinstance.py:1398', 'INFO', `Marking task as SUCCESS. dag_id=${DAG}, task_id=load_orders, execution_date=${compact(`${DAY} 00:00`)}, start_date=${compact(at('00:14'), '05')}, end_date=${compact(at('00:16'), '42')}`));
  t.hop('worker', 'warehouse', {
    wait: 900,
    duration: 300,
    status: 'success',
    title: same('load_orders · attempt 2'),
    detail: L(
      'The retry runs the same task for the same logical date. Because the load deletes and re-inserts one `order_date` in a transaction, it does not matter how far attempt 1 got: a retry can only ever produce the same day once.',
      'Lần retry chạy lại đúng task đó cho đúng logical date đó. Vì bước load xoá rồi chèn lại một `order_date` trong một transaction, lần thử 1 đi được tới đâu cũng không quan trọng: retry chỉ có thể tạo ra ngày đó đúng một lần.',
    ),
    state: [outputPanel('load-log', 'worker', 'load_orders · attempt=2.log', loadLog.join('\n'))],
  });

  t.phase(L('Done', 'Hoàn tất'));
  t.hop('worker', 'metadb', {
    duration: 40,
    status: 'success',
    title: same(`${runId('scheduled', DAY)}: success`),
    detail: L('Every task instance is `success`, so the run is marked `success`. Retries are recorded: `load_orders` shows try number 2.', 'Mọi task instance đều `success`, nên run được đánh dấu `success`. Retry được ghi lại: `load_orders` hiện try number 2.'),
    state: [
      statesPanel(DAY, [
        ['wait_for_export', 'success', iso(at('00:00'), '12'), iso(at('00:05'), '14')],
        ['transform_orders', 'success', iso(at('00:05'), '20'), iso(at('00:08'), '57')],
        ['load_orders', 'success', iso(at('00:14'), '05'), iso(at('00:16'), '42')],
      ]),
    ],
  });

  return t.build(
    { ok: true, code: 'success', summary: L('The run for 14 March started at 00:00 on 15 March, waited five minutes for the export, survived one transient failure with a retry, and loaded 11,902 rows.', 'Run cho ngày 14/3 bắt đầu lúc 00:00 ngày 15/3, chờ export năm phút, vượt qua một lỗi thoáng qua nhờ retry, và nạp 11.902 dòng.') },
    { logicalDate: DAY, startedOn: addDays(DAY, 1), tries: 2, xcomBytes: STAGED.length },
  );
}

// --- Scenario 2: catchup ------------------------------------------------------------------

const NEW_DAG = 'orders_weekly_rollup';

export function catchupRun(): Trace {
  const t = start('airflow-catchup', L('Unpausing a DAG with catchup=True', 'Unpause một DAG với catchup=True'));
  const unpausedAt = '2026-03-14 10:00';
  const missed = ['2026-03-10', '2026-03-11', '2026-03-12', '2026-03-13'];

  t.phase(L('Unpause', 'Unpause'));
  t.local('scheduler', {
    duration: 300,
    title: same(`airflow dags unpause ${NEW_DAG}`),
    detail: L(
      `The DAG was deployed with \`start_date=datetime(2026, 3, 10)\`, \`schedule="@daily"\`, \`catchup=True\` and \`max_active_runs=2\`, and unpaused at 10:00 on 14 March. Four intervals have closed since the start date: 10, 11, 12 and 13 March. The interval for 14 March is still open, so it has no run until midnight.`,
      `DAG được deploy với \`start_date=datetime(2026, 3, 10)\`, \`schedule="@daily"\`, \`catchup=True\` và \`max_active_runs=2\`, rồi được unpause lúc 10:00 ngày 14/3. Từ start date tới giờ đã có bốn interval khép lại: 10, 11, 12 và 13/3. Interval của ngày 14/3 vẫn đang mở, nên nó chưa có run cho tới nửa đêm.`,
    ),
    state: [
      outputPanel(
        'scheduler-log',
        'scheduler',
        'scheduler log',
        [
          `Dag: ${NEW_DAG}, paused: False`,
          logLine(unpausedAt, '03', 'dag.py:3722', 'INFO', `Setting next_dagrun for ${NEW_DAG} to ${iso(`${missed[1]} 00:00`)}, run_after=${iso(`${missed[2]} 00:00`)}`),
          logLine(unpausedAt, '03', 'dag.py:3722', 'INFO', `Setting next_dagrun for ${NEW_DAG} to ${iso(`${missed[2]} 00:00`)}, run_after=${iso(`${missed[3]} 00:00`)}`),
          logLine(unpausedAt, '04', 'scheduler_job_runner.py:1495', 'INFO', `DAG ${NEW_DAG} is at (or above) max_active_runs (2 of 2), not creating any more runs`),
        ].join('\n'),
        L('Scheduler', 'Scheduler'),
      ),
    ],
  });
  for (const day of missed.slice(0, 2)) {
    t.hop('scheduler', 'metadb', {
      duration: 40,
      title: same(runId('scheduled', day)),
      detail: { en: `A run for ${day}: \`{{ ds }}\` = ${day}, data interval [${day}, ${addDays(day, 1)}). It starts at once, because its interval closed days ago.`, vi: `Một run cho ngày ${day}: \`{{ ds }}\` = ${day}, data interval [${day}, ${addDays(day, 1)}). Nó chạy ngay, vì interval của nó đã khép lại từ mấy ngày trước.` },
      packet: runPacket(day, [{ name: 'run_type', value: 'scheduled' }]),
    });
  }
  t.local('scheduler', {
    duration: 60,
    status: 'info',
    title: L('Two runs active, two waiting', 'Hai run đang chạy, hai run đang chờ'),
    detail: L(
      'With `max_active_runs=2` the scheduler stops creating runs. The oldest intervals go first, so the newest data, 13 March, is the last to arrive. A catchup is a burst of load on everything the DAG touches; limit it on purpose, and remember the newest day waits behind the backlog.',
      'Với `max_active_runs=2`, scheduler ngừng tạo run. Các interval cũ nhất đi trước, nên dữ liệu mới nhất, ngày 13/3, về cuối cùng. Catchup là một đợt tải dồn lên mọi thứ DAG chạm tới; hãy chủ động giới hạn nó, và nhớ rằng ngày mới nhất phải xếp sau cả phần tồn đọng.',
    ),
  });

  t.phase(L('The backlog drains', 'Phần tồn đọng được xử lý dần'));
  missed.forEach((day, index) => {
    t.hop('scheduler', 'worker', {
      wait: index < 2 ? 0 : 400,
      duration: 60,
      title: same(`rollup · ${day}`),
      detail: { en: `The task renders \`WHERE order_date = '{{ ds }}'\` as \`'${day}'\`. Every run reads its own day, so the four runs can execute in any order and on any day.`, vi: `Task render \`WHERE order_date = '{{ ds }}'\` thành \`'${day}'\`. Mỗi run đọc đúng ngày của mình, nên bốn run có thể thực thi theo bất kỳ thứ tự nào và vào bất kỳ ngày nào.` },
    });
    t.hop('worker', 'warehouse', { duration: 400, status: 'success', title: same(`order_date = '${day}'`), detail: L('The rollup for that day is replaced.', 'Bản rollup của ngày đó được thay thế.') });
    if (index + 2 < missed.length) {
      const next = missed[index + 2];
      t.hop('scheduler', 'metadb', {
        duration: 40,
        title: same(runId('scheduled', next)),
        detail: { en: `A run finished, so there is room for one more: the run for ${next} is created.`, vi: `Một run đã xong, nên còn chỗ cho thêm một run: run cho ngày ${next} được tạo.` },
      });
    }
  });

  t.phase(L('Caught up', 'Đã bắt kịp'));
  t.local('scheduler', {
    duration: 200,
    status: 'success',
    title: L('Next: 14 March, at midnight', 'Tiếp theo: 14/3, lúc nửa đêm'),
    detail: L(
      'With `catchup=False` only the latest closed interval, 13 March, would have run, and 10–12 March would simply not exist; you would fill them with `airflow dags backfill -s 2026-03-10 -e 2026-03-12` (Airflow 3: `airflow backfill create`). Airflow 2 defaults `catchup` to True and Airflow 3 to False, so set it explicitly in every DAG.',
      'Với `catchup=False` chỉ interval gần nhất đã khép lại, ngày 13/3, được chạy, còn 10–12/3 đơn giản là không tồn tại; bạn sẽ phải lấp chúng bằng `airflow dags backfill -s 2026-03-10 -e 2026-03-12` (Airflow 3: `airflow backfill create`). Airflow 2 mặc định `catchup` là True còn Airflow 3 là False, nên hãy đặt nó tường minh trong mọi DAG.',
    ),
    state: [
      outputPanel(
        'list-runs',
        'scheduler',
        `$ airflow dags list-runs -d ${NEW_DAG}`,
        cliTable(
          ['dag_id', 'run_id', 'state', 'execution_date'],
          [...missed].reverse().map((day) => [NEW_DAG, runId('scheduled', day), 'success', iso(`${day} 00:00`)]),
        ),
        L('DAG runs', 'Các DAG run'),
      ),
    ],
  });

  return t.build(
    { ok: true, code: 'caught-up', summary: L('Unpausing created one run per closed interval, two at a time, oldest first. Each run processed its own day because the task reads the interval from the run.', 'Unpause tạo một run cho mỗi interval đã khép lại, hai run một lúc, cũ nhất trước. Mỗi run xử lý đúng ngày của mình vì task đọc interval từ run.') },
    { runs: missed.length, maxActiveRuns: 2 },
  );
}

// --- Scenario 3: a sensor that never succeeds ---------------------------------------------

export function sensorTimeout(): Trace {
  const t = start('airflow-sensor-timeout', L('The export that never came', 'Export không bao giờ tới'));
  const log: string[] = [];

  t.phase(L('A sensor in poke mode', 'Một sensor ở chế độ poke'));
  log.push(logLine(at('00:00'), '12', 'taskinstance.py:1359', 'INFO', `Starting attempt 1 of 3`));
  log.push(logLine(at('00:00'), '13', 's3.py:117', 'INFO', `Poking for key : s3://exports/orders/dt=${DAY}/_SUCCESS`));
  log.push(logLine(at('00:05'), '13', 's3.py:117', 'INFO', `Poking for key : s3://exports/orders/dt=${DAY}/_SUCCESS`));
  log.push('…');
  t.hop('scheduler', 'worker', {
    duration: 60,
    title: same('wait_for_export (mode="poke")'),
    detail: L(
      'This time the sensor uses the default `mode="poke"` with `poke_interval=300` and `timeout=7200`. Between pokes it sleeps inside the worker process, so it holds its slot in `default_pool` the whole time, even though it does nothing. Twenty sensors like this can fill a 20-slot pool and stop every other DAG.',
      'Lần này sensor dùng `mode="poke"` mặc định với `poke_interval=300` và `timeout=7200`. Giữa các lần poke nó ngủ ngay trong tiến trình worker, nên nó giữ slot trong `default_pool` suốt thời gian đó dù chẳng làm gì. Hai mươi sensor kiểu này có thể lấp đầy một pool 20 slot và chặn mọi DAG khác.',
    ),
    state: [
      outputPanel('sensor-log', 'worker', 'wait_for_export · attempt=1.log', log.join('\n')),
      { id: 'pool', nodeId: 'worker', title: L('default_pool', 'default_pool'), rows: [{ label: L('running', 'đang chạy'), value: L('1 (wait_for_export, sleeping)', '1 (wait_for_export, đang ngủ)'), changed: true }] },
    ],
  });
  t.hop('worker', 's3', { duration: 60, status: 'dropped', title: same('HEAD _SUCCESS → 404'), detail: L('Upstream had an outage and the export for 14 March was never written. Each poke is answered with 404.', 'Upstream gặp sự cố và export của ngày 14/3 không bao giờ được ghi. Mỗi lần poke đều nhận 404.') });

  t.phase(L('The timeout', 'Timeout'));
  log.pop();
  log.push(logLine(at('02:00'), '14', 's3.py:117', 'INFO', `Poking for key : s3://exports/orders/dt=${DAY}/_SUCCESS`));
  log.push(logLine(at('02:00'), '14', 'taskinstance.py:1937', 'ERROR', 'Task failed with exception'));
  log.push('airflow.exceptions.AirflowSensorTimeout: Sensor has timed out; run duration of 7201.31 seconds exceeds the specified timeout of 7200.0.');
  log.push(logLine(at('02:00'), '14', 'taskinstance.py:1398', 'INFO', `Marking task as FAILED. dag_id=${DAG}, task_id=wait_for_export, execution_date=${compact(`${DAY} 00:00`)}, start_date=${compact(at('00:00'), '12')}, end_date=${compact(at('02:00'), '14')}`));
  t.local('worker', {
    wait: 1600,
    duration: 120,
    status: 'error',
    title: same('AirflowSensorTimeout'),
    detail: L(
      'After two hours the sensor gives up. A sensor timeout is final: the task fails at once and its `retries=2` are **not** used, because retrying would only wait again for something that has already been waited for. An ordinary exception from inside `poke()` would be retried.',
      'Sau hai giờ, sensor bỏ cuộc. Timeout của sensor là dứt khoát: task thất bại ngay và `retries=2` của nó **không** được dùng, vì retry chỉ là chờ lại thứ đã chờ rồi. Một exception thông thường ném ra từ bên trong `poke()` thì vẫn được retry.',
    ),
    state: [outputPanel('sensor-log', 'worker', 'wait_for_export · attempt=1.log', log.join('\n'))],
  });
  t.hop('worker', 'metadb', {
    duration: 40,
    status: 'error',
    title: L('Downstream: upstream_failed', 'Phía sau: upstream_failed'),
    detail: L(
      'With the default `trigger_rule="all_success"`, `transform_orders` and `load_orders` are never run: they become `upstream_failed`, and the run is marked `failed`. Yesterday’s data stays in the warehouse untouched.',
      'Với `trigger_rule="all_success"` mặc định, `transform_orders` và `load_orders` không bao giờ chạy: chúng thành `upstream_failed`, và run bị đánh dấu `failed`. Dữ liệu hôm qua vẫn nằm nguyên trong kho.',
    ),
    state: [
      statesPanel(DAY, [
        ['wait_for_export', 'failed', iso(at('00:00'), '12'), iso(at('02:00'), '14')],
        ['transform_orders', 'upstream_failed', 'None', 'None'],
        ['load_orders', 'upstream_failed', 'None', 'None'],
      ]),
    ],
  });

  t.phase(L('Alerting', 'Cảnh báo'));
  t.hop('worker', 'alerts', {
    duration: 80,
    status: 'error',
    title: same(':red_circle: orders_daily.wait_for_export failed'),
    detail: L(
      'The DAG sets `on_failure_callback` to post to Slack with the task, the logical date and a link to the log. This fires when the task fails, two hours after midnight, which is the earliest anyone can know.',
      'DAG đặt `on_failure_callback` để gửi lên Slack kèm tên task, logical date và đường dẫn tới log. Callback chạy khi task thất bại, hai giờ sau nửa đêm, cũng là lúc sớm nhất mà ai đó có thể biết.',
    ),
    packet: {
      id: 'slack',
      summary: 'POST https://hooks.slack.com/services/T000/B000/XXXX',
      tone: 'http',
      layers: [
        {
          name: 'Slack message',
          fields: [
            { name: 'text', value: `:red_circle: ${DAG}.wait_for_export failed for ${DAY} (try 1 of 3): AirflowSensorTimeout` },
            { name: 'log_url', value: `https://airflow.internal/dags/${DAG}/grid?dag_run_id=${encodeURIComponent(runId('scheduled', DAY))}&task_id=wait_for_export` },
          ],
        },
      ],
    },
  });
  t.hop('scheduler', 'alerts', {
    wait: 1000,
    duration: 80,
    status: 'error',
    title: same(`[airflow] SLA miss on DAG=${DAG}`),
    detail: L(
      '`load_orders` has `sla=timedelta(hours=4)`. In Airflow 2 the SLA is measured from the end of the data interval, the moment the run was due, so at 04:00 the scheduler records a row in `sla_miss` and emails the owners. Airflow 3 removed SLAs; Airflow 3.1 replaces them with deadline alerts.',
      '`load_orders` có `sla=timedelta(hours=4)`. Ở Airflow 2, SLA được tính từ cuối data interval, tức thời điểm run đến hạn, nên lúc 04:00 scheduler ghi một dòng vào `sla_miss` và gửi email cho owner. Airflow 3 đã bỏ SLA; Airflow 3.1 thay nó bằng deadline alert.',
    ),
  });

  return t.build(
    { ok: false, code: 'sensor-timeout', summary: L('The sensor held a worker slot for two hours, then failed with AirflowSensorTimeout without retrying. The downstream tasks were skipped as upstream_failed, the failure callback alerted Slack at 02:00 and the SLA miss followed at 04:00.', 'Sensor giữ một slot worker suốt hai giờ, rồi thất bại với AirflowSensorTimeout mà không retry. Các task phía sau bị bỏ qua với trạng thái upstream_failed, failure callback báo lên Slack lúc 02:00 và SLA miss theo sau lúc 04:00.') },
    { slotMinutes: 120, retried: false },
  );
}
