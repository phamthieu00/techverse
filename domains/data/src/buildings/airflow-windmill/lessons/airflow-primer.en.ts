import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'An orchestrator decides when, not how' },
    {
      type: 'p',
      text: 'Apache Airflow runs workflows described as **DAGs**: directed acyclic graphs of **tasks**, written in Python. A task is an instance of an **operator** (`PythonOperator`, `SQLExecuteQueryOperator`, `S3KeySensor`, …), and `>>` declares that one task may only start once another has succeeded. Each time the DAG runs, the scheduler creates a **DAG run**, and every task in it becomes a **task instance** with its own state, try number and log. Airflow decides *when* each piece of work runs, on which worker, how often it is retried and who is told when it fails. The heavy lifting itself belongs in the warehouse, Spark or a container: a task should start work and wait for it, not hold gigabytes in the worker’s memory.',
    },
    {
      type: 'code',
      title: 'dags/orders_daily.py (Airflow 2 syntax)',
      code: `from datetime import datetime, timedelta

from airflow import DAG
from airflow.providers.amazon.aws.sensors.s3 import S3KeySensor
from airflow.providers.common.sql.operators.sql import SQLExecuteQueryOperator

with DAG(
    dag_id="orders_daily",
    start_date=datetime(2026, 1, 1),
    schedule="@daily",            # one run per day, after the day is over
    catchup=False,                # do not create runs for every missed day on unpause
    max_active_runs=1,
    default_args={"retries": 2, "retry_delay": timedelta(minutes=5)},
) as dag:
    wait = S3KeySensor(
        task_id="wait_for_export",
        bucket_key="s3://exports/orders/dt={{ ds }}/_SUCCESS",
        mode="reschedule",        # free the worker slot between pokes
        poke_interval=300,
        timeout=6 * 60 * 60,      # give up after 6 hours; the default is 7 days
    )
    load = SQLExecuteQueryOperator(
        task_id="load_orders",
        conn_id="warehouse",
        sql="sql/load_orders.sql",   # uses '{{ ds }}', never the wall clock
    )
    wait >> load`,
    },
    {
      type: 'stack',
      title: 'The moving parts',
      layers: [
        { label: 'DAG files', detail: 'Python modules the scheduler parses again and again; keep top-level code cheap', tone: 'muted' },
        { label: 'Scheduler', detail: 'creates DAG runs, checks dependencies and hands ready task instances to the executor', tone: 'primary' },
        { label: 'Executor and workers', detail: 'run the task instances, limited by pools, `parallelism` and `max_active_tasks`', tone: 'accent' },
        { label: 'Metadata database', detail: 'every DAG run, task instance, try, XCom and SLA miss is a row here', tone: 'good' },
        { label: 'Web UI', detail: 'the grid, the logs, and the buttons to clear, mark and trigger', tone: 'muted' },
      ],
    },
    { type: 'heading', text: 'A run is named after the interval it processes' },
    {
      type: 'p',
      text: 'Every scheduled run owns a **data interval**, `[data_interval_start, data_interval_end)`, and it starts only once that interval has ended, because only then is the data complete. Its **logical date** (`{{ ds }}`, called `execution_date` before Airflow 2.2) is the *start* of the interval. So the `@daily` run for 14 March starts just after midnight on 15 March. This trips up everyone once: the first run of a DAG with `start_date` 1 March happens on 2 March, and a task that wants "yesterday" must not subtract a day from `ds`; `ds` already is that day.',
    },
    {
      type: 'table',
      head: ['schedule', 'logical date (ds)', 'data interval', 'starts after'],
      rows: [
        ['@daily', '2026-03-14', '[03-14 00:00, 03-15 00:00)', '2026-03-15 00:00'],
        ['@hourly', '2026-03-14 (13:00)', '[03-14 13:00, 03-14 14:00)', '2026-03-14 14:00'],
        ['0 2 * * *', '2026-03-14 (02:00)', '[03-14 02:00, 03-15 02:00)', '2026-03-15 02:00'],
        ['@weekly', '2026-03-08', '[03-08 00:00, 03-15 00:00)', '2026-03-15 00:00'],
      ],
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'Never ask the clock which day to process',
      text: 'A task that computes its window with `datetime.now()` works every night, because a scheduled run executes right after its interval. It breaks the first time the run executes on another day: a retry after midnight, a clear, a backfill. Take the window from the run with `{{ ds }}`, `{{ data_interval_start }}` and `{{ data_interval_end }}`, and make the task **idempotent**, replacing its own slice so that running it twice leaves the same result as running it once.',
    },
    {
      type: 'terms',
      items: [
        { term: 'catchup', definition: 'When a DAG is unpaused, or its `start_date` is in the past, `catchup=True` creates a run for every interval that closed in between; `catchup=False` creates only the latest. Airflow 2 defaults to True, Airflow 3 to False, so set it explicitly.' },
        { term: 'Backfill', definition: 'Running a DAG for a range of past intervals on purpose: `airflow dags backfill -s 2026-03-10 -e 2026-03-12 orders_daily` in Airflow 2, `airflow backfill create` in Airflow 3. It ignores `catchup`. Re-running intervals that already have runs needs `--reset-dagruns`, or `airflow tasks clear`.' },
        { term: 'max_active_runs', definition: 'How many runs of one DAG may be active at once (default 16, from `max_active_runs_per_dag`). Runs start oldest first, so a low limit during a catchup delays the newest day the most.' },
        { term: 'Pool', definition: 'A named number of slots that task instances must take before they run. `default_pool` has 128 slots unless changed; a small dedicated pool caps how hard a DAG can hit one database.' },
        { term: 'priority_weight', definition: 'Which queued task gets a free slot first. With the default `weight_rule="downstream"` a task weighs 1 plus the number of tasks downstream of it, so the first task of every run outranks the last.' },
      ],
    },
    { type: 'heading', text: 'Retries, sensors and worker slots' },
    {
      type: 'list',
      items: [
        '**Retries**: `retries` (default 0) and `retry_delay` (default 300 seconds) turn a transient error into `up_for_retry` rather than `failed`. `retry_exponential_backoff=True` doubles the delay on each try. A retry is only safe if the task is idempotent.',
        '**Sensors** wait for a condition: a file (`S3KeySensor`), another DAG’s task (`ExternalTaskSensor`), a SQL result (`SqlSensor`). They check every `poke_interval` seconds (default 60) until `timeout` (default 604800, seven days).',
        '**`mode="poke"`**, the default, sleeps inside the worker between checks and holds a slot the whole time. **`mode="reschedule"`** ends the try after each check, sets the task instance to `up_for_reschedule` and frees the slot. Use reschedule whenever the wait is longer than a few minutes; deferrable operators go further and hand the wait to the triggerer.',
        '**A sensor timeout is final**: `AirflowSensorTimeout` fails the task without using its retries. In reschedule mode the timeout still counts from the first poke, across every reschedule.',
        '**Trigger rules**: by default (`all_success`) a task runs only if every upstream task succeeded; otherwise it becomes `upstream_failed` and never starts.',
      ],
    },
    {
      type: 'sequence',
      title: 'A sensor in reschedule mode',
      actors: ['Scheduler', 'Worker', 'S3'],
      messages: [
        { from: 0, to: 1, label: 'queue wait_for_export', note: 'takes a slot' },
        { from: 1, to: 2, label: 'HEAD dt=2026-03-14/_SUCCESS' },
        { from: 2, to: 1, label: '404 Not Found' },
        { from: 1, to: 0, label: 'up_for_reschedule', note: 'slot freed' },
        { from: 0, to: 1, label: 'queue again after poke_interval' },
        { from: 1, to: 2, label: 'HEAD dt=2026-03-14/_SUCCESS' },
        { from: 2, to: 1, label: '200 OK' },
        { from: 1, to: 0, label: 'success', note: 'downstream may start' },
      ],
    },
    { type: 'heading', text: 'XCom carries references, storage carries data' },
    {
      type: 'p',
      text: 'Tasks run in separate processes, often on separate machines, so they cannot share variables. **XCom** ("cross-communication") lets one task push a small value and another pull it: whatever a `PythonOperator` or `@task` function returns is pushed under the key `return_value`, and a template can read it with `{{ ti.xcom_pull(task_ids="transform_orders") }}`. XComs are rows in the metadata database, serialised as JSON, so keep them to ids, paths, row counts and dates. Write the data itself to object storage or a staging table and pass its location. A custom XCom backend can store values in S3 transparently, but it does not make a DataFrame a good message.',
    },
    {
      type: 'callout',
      tone: 'tip',
      title: 'Alert on failure, and on lateness',
      text: 'Set `on_failure_callback` (or `email_on_failure`) so a failed task reaches a person with the task, the logical date and a link to the log. Failure is not the only problem: a run can be stuck waiting and fail no check at all. Airflow 2 offers `sla=timedelta(hours=4)` on a task, measured from the end of the data interval, which records an `sla_miss` and emails the owners. Airflow 3 removed SLAs, and 3.1 adds deadline alerts in their place; a freshness check on the target table works with any version.',
    },
    {
      type: 'callout',
      tone: 'info',
      title: 'What this building simplifies',
      text: 'Code and log lines follow Airflow 2.x; the `{file.py:line}` part of a log line differs between releases, and the CLI tables are abbreviated. The lab’s scheduler works in ten-minute ticks and counts a reschedule-mode poke, which really holds a slot for a second or two, as no time at all.',
    },
  ],
  check: [
    {
      question: 'A DAG has `schedule="@daily"`. When does the run whose `ds` is 2026-03-14 start?',
      options: [
        'At 00:00 on 14 March',
        'Just after 00:00 on 15 March, once the interval it owns has ended',
        'At the moment the DAG file is parsed on 14 March',
        'At 23:59 on 14 March, so that it finishes before midnight',
      ],
      answer: 1,
      explanation: 'The run owns the interval [14 March, 15 March) and may only start once that interval has closed. Its logical date names the start of the interval, not the moment it executes.',
    },
    {
      question: 'A task loads `datetime.now() - timedelta(days=1)`. It has worked every night for months. When does it go wrong?',
      options: [
        'Never: a daily run always executes the morning after its interval',
        'Only when the server’s time zone is changed',
        'Only if `catchup=True`',
        'Whenever the run executes on another day: a retry after midnight, a clear, or a backfill, all of which load the wrong day',
      ],
      answer: 3,
      explanation: 'The wall clock equals the logical date plus one day only for an on-time scheduled run. Taking the window from `{{ ds }}` or the data interval makes every re-run process the day it is named after.',
    },
    {
      question: 'Thirty `S3KeySensor`s wait for late files in a 32-slot pool, and every other task sits in `queued`. What change frees the pool while keeping the sensors?',
      options: [
        '`mode="reschedule"`, so each sensor gives its slot back between pokes',
        'A shorter `poke_interval`, so the files are noticed sooner',
        '`retries=5` on the sensors',
        'A higher `priority_weight` on the other tasks',
      ],
      answer: 0,
      explanation: 'In poke mode a waiting sensor holds a slot while it sleeps. Reschedule mode, or a deferrable sensor, releases the slot between checks. Priority only decides who gets the next free slot, and none are free.',
    },
    {
      question: 'One task produces a 2 GB DataFrame that the next task needs. How should it be passed?',
      options: [
        'Return it, so that it is pushed to XCom as `return_value`',
        'Store it in an Airflow Variable',
        'Write it to object storage or a staging table and pass only its path or table name through XCom',
        'Keep it in a module-level global variable of the DAG file',
      ],
      answer: 2,
      explanation: 'XCom values are rows in the metadata database. Data belongs in storage built for it; XCom carries the reference. Globals do not survive between task processes, which usually run on different workers.',
    },
  ],
};
