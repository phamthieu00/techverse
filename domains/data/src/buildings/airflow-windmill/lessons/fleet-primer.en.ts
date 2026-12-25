import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'One DAG is easy, two hundred share a machine' },
    {
      type: 'p',
      text: 'The first lesson followed one DAG through a night. In real life dozens start at the same hour, on the same workers, against the same warehouse. Then the interesting question is no longer "what does this task do" but "**why is this task not running yet?**". The answer is nearly always a limit, a priority, or somebody else who sits in the slot. Names and defaults in this lesson are those of Airflow 3.4. The first lesson uses Airflow 2 syntax, and where the two differ this one says so.',
    },
    { type: 'heading', text: 'Four limits, and the smallest one wins' },
    {
      type: 'table',
      head: ['Limit', 'Counts', 'Default', 'Set in'],
      rows: [
        ['parallelism', 'Running tasks per scheduler', '32', '[core] in airflow.cfg'],
        ['max_active_tasks', 'Running tasks in one DAG run (Airflow 2: in all runs of the DAG)', '16', 'DAG, or max_active_tasks_per_dag'],
        ['max_active_runs', 'Active runs of one DAG', '16', 'DAG, or max_active_runs_per_dag'],
        ['Pool slots', 'Tasks of any DAG that name the pool', '128 in default_pool', 'UI, or airflow pools set'],
        ['max_active_tis_per_dag', 'Copies of one task over all runs', 'no limit', 'Task'],
        ['worker_concurrency', 'Tasks on one Celery worker', '16', '[celery] in airflow.cfg'],
      ],
    },
    {
      type: 'p',
      text: 'A task whose upstream is done gets the state `scheduled`. It becomes `queued`, and then `running`, only when every limit in the table has room. So raising one number often changes nothing: with `parallelism = 64` and a single DAG run you still see 16 running tasks. Two settings protect Airflow itself (`parallelism`, `worker_concurrency`). Two stop one DAG from crowding out the rest. Only a **pool** protects something outside Airflow, because only a pool can count tasks of different DAGs that use the same database.',
    },
    {
      type: 'code',
      title: 'A pool for the warehouse, and a heavy task that takes two slots',
      code: `$ airflow pools set warehouse 8 "heavy warehouse queries"
$ airflow pools list
pool         | slots | description             | include_deferred
=============+=======+=========================+=================
default_pool | 128   | Default pool            | False
warehouse    | 8     | heavy warehouse queries | False

# in the DAG file
SQLExecuteQueryOperator(
    task_id="build_sales",
    conn_id="warehouse",
    sql="sql/build_sales.sql",
    pool="warehouse",
    pool_slots=2,            # as heavy as two normal queries
    priority_weight=100,     # first in line when a slot becomes free
    weight_rule="absolute",  # use exactly 100, do not add downstream tasks
)`,
    },
    {
      type: 'p',
      text: '**Priority** orders the tasks that are waiting. It never interrupts a running one. The default rule, `downstream`, adds the weights of all tasks behind a task, so a long DAG outranks a short one by accident. If one report must be first, give it an explicit weight that is clearly higher, and only it: when everything is important, the order is random again.',
    },
    { type: 'heading', text: 'Waiting should not cost a slot' },
    {
      type: 'table',
      head: ['', 'mode="poke"', 'mode="reschedule"', 'deferrable=True'],
      rows: [
        ['While it waits', 'Sleeps inside a worker slot', 'No slot, state up_for_reschedule', 'No slot, state deferred'],
        ['Who checks', 'The task itself', 'The task, started anew for each check', 'A trigger in the triggerer process'],
        ['Cost of 100 waits', '100 slots', 'A short task per check, and scheduler work', 'One event loop; 1,000 triggers by default'],
        ['Use for', 'Seconds, up to a few minutes', 'Long waits with checks minutes apart', 'Long waits, many of them, quick reaction'],
        ['Needs', 'Nothing', 'poke_interval of a minute or more', 'A running triggerer, and an operator that supports it'],
      ],
    },
    {
      type: 'sequence',
      title: 'The life of a deferred task',
      actors: ['Scheduler', 'Worker', 'Triggerer'],
      messages: [
        { from: 0, to: 1, label: 'run wait_for_events' },
        { from: 1, to: 0, label: 'defer: here is my trigger', note: 'slot freed' },
        { from: 0, to: 2, label: 'trigger, through the metadata database' },
        { from: 2, to: 2, label: 'wait', note: 'with hundreds of others' },
        { from: 2, to: 0, label: 'event: condition is true' },
        { from: 0, to: 1, label: 'resume the task', note: 'takes a slot again' },
        { from: 1, to: 0, label: 'success' },
      ],
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'The jam in which nothing fails',
      text: 'Sixteen poke-mode sensors on sixteen slots wait for tasks that need a slot themselves. That is a deadlock: no task fails, CPUs are idle, and it lasts until the sensors time out, after seven days by default. It appears the week you add the last few DAGs. Deferrable sensors avoid it, but only if a triggerer runs: `airflow jobs check --job-type TriggererJob` must find one, otherwise deferred tasks sleep for ever. Give every sensor a realistic `timeout`, and alert on tasks that stay `scheduled`.',
    },
    { type: 'heading', text: 'One task per file, decided at run time' },
    {
      type: 'code',
      title: 'Dynamic task mapping (Airflow 3)',
      code: `from datetime import datetime
from airflow.sdk import DAG, Asset, task

events = Asset("s3://shop-lake/events")

with DAG(dag_id="ingest_events", schedule="0 1 * * *",
         start_date=datetime(2026, 3, 1), catchup=False):

    @task
    def list_batches(size: int) -> list[list[str]]:
        files = find_new_files()                       # your own helper
        return [files[i:i + size] for i in range(0, len(files), size)]

    @task(max_active_tis_per_dag=16, retries=2)
    def load(batch: list[str], table: str) -> int:
        return copy_into(table, batch)                 # your own helper

    @task(outlets=[events])
    def publish(counts: list[int]) -> None:
        print(f"{sum(counts)} rows")

    publish(load.partial(table="events").expand(batch=list_batches(50)))`,
    },
    {
      type: 'p',
      text: '`expand()` creates one task instance per element of a list that an earlier task returned; `partial()` holds what is the same for all. Each instance has its own log and its own retries, so one broken file does not repeat the other work. Choose the size of the batch with care. Every instance costs a process start, a log and a row in the metadata database, so 2,000 instances of three seconds are mostly overhead. One instance for everything loses the parallelism and the cheap retry. Also mind the ceiling: if the list is longer than `max_map_length` (1,024), the task that returns it fails. An empty list marks the mapped task as `skipped`, and by default everything behind it is skipped as well.',
    },
    { type: 'heading', text: 'Start when the data is there' },
    {
      type: 'code',
      title: 'A DAG without a clock',
      code: `from datetime import datetime
from airflow.sdk import DAG, Asset

events = Asset("s3://shop-lake/events")
customers = Asset("s3://shop-lake/customers")

with DAG(dag_id="mart_sales",
         start_date=datetime(2026, 3, 1),
         schedule=[events, customers]):     # both; "any of them" is (events | customers)
    ...`,
    },
    {
      type: 'p',
      text: 'A schedule at 02:00 with a sensor behind it is a guess plus a correction. **Asset-aware scheduling** (called datasets in Airflow 2) states the dependency itself: a task lists an asset in `outlets`, and when that task **succeeds**, Airflow records an event and starts the DAGs whose condition is complete. No slot waits and no time is guessed. An asset is only a name; Airflow does not look at the file or table behind it. If another tool writes the data, that tool has to report the event through the API, or an `AssetWatcher` has to look for it.',
    },
    {
      type: 'list',
      items: [
        '**Silence is the failure mode.** If a producer fails or is skipped, there is no event and no consumer run, so no failure callback fires either. Check the freshness of the final table, or add a time with `AssetOrTimeSchedule`.',
        '**Several events may arrive before the consumer runs.** With a list, or conditions joined by `&`, the run covers all events since the last one. Since Airflow 3.4 a single asset, or assets joined by `|`, start one run per event unless you set `batch_asset_events=True` on the timetable. Read `triggering_asset_events` instead of assuming one day of data.',
        '**Time and data mix.** A mart that is needed only on workdays can keep a cron schedule and check the freshness in its first task.',
      ],
    },
    { type: 'heading', text: 'Reading a slow night' },
    {
      type: 'table',
      head: ['What you see', 'What it means', 'What to do'],
      rows: [
        ['Many tasks scheduled, slots free', 'A per-DAG limit or a full pool', 'Compare the running tasks with max_active_tasks and the pool'],
        ['Many tasks scheduled, all slots busy', 'parallelism is reached', 'Look at who holds the slots before buying more'],
        ['Slots busy, CPUs idle', 'Sensors in poke mode, or tasks waiting for a remote job', 'Reschedule or deferrable'],
        ['Tasks stay queued', 'The executor accepted them, but no worker picks them up', 'Check the workers and their queues; after 600 seconds Airflow retries or fails such a task'],
        ['Tasks stay deferred', 'No triggerer, or an overloaded one', 'airflow jobs check --job-type TriggererJob'],
        ['Runs stay queued', 'max_active_runs is reached', 'Finish or clear the old runs first'],
      ],
    },
    {
      type: 'callout',
      tone: 'tip',
      title: 'An order that works for a growing platform',
      text: 'First make waiting free: deferrable or reschedule everywhere. Then protect other systems with one pool each, sized by what the system bears. Then give the two or three reports with a promise a higher priority. Spread start times, since nothing says that everything must begin at midnight. Only then buy worker slots, because now you know that they will work and not wait.',
    },
  ],
  check: [
    {
      question: 'One DAG run has 60 mapped tasks ready. `parallelism` is 64, the pool has 128 slots, the workers are idle, and 16 tasks run. What limits it?',
      options: ['`max_active_tasks`, 16 per DAG run by default', '`max_active_runs`, 16 by default', '`max_map_length`', 'The priority of the mapped tasks'],
      answer: 0,
      explanation: 'The smallest limit that applies decides. `max_active_runs` also happens to be 16, but it counts runs, and there is only one.',
    },
    {
      question: 'Three teams have DAGs that query the same database, which copes with ten queries at once. Which setting enforces that?',
      options: ['`max_active_tasks=10` on each DAG', '`parallelism = 10`', 'A pool with 10 slots, named by the query tasks of all three teams', '`max_active_tis_per_dag=10` on each query task'],
      answer: 2,
      explanation: 'Only a pool counts across DAGs. Per-DAG limits add up to thirty, and `parallelism` would slow down every other DAG as well.',
    },
    {
      question: 'You set `deferrable=True` on all sensors. The slots are free, but the sensors stay `deferred` long after the files arrived. What do you check first?',
      options: ['Whether `poke_interval` is too long', 'Whether the sensors have enough retries', 'Whether the pool includes deferred tasks', 'Whether a triggerer process is running'],
      answer: 3,
      explanation: 'The waiting has moved to the triggerer. Without that process nobody evaluates the triggers, and nothing reports an error.',
    },
    {
      question: 'A DAG is scheduled on two assets. One producer fails at night. What happens to the DAG in the morning?',
      options: ['Its run fails, and the failure callback fires', 'No run is created, and nothing alerts by itself', 'It runs with the old version of the missing asset', 'Its run waits in `up_for_reschedule`'],
      answer: 1,
      explanation: 'An asset event is recorded only when the producing task succeeds. The condition stays incomplete, so there is no run that could fail. Monitor the freshness of the result.',
    },
  ],
};
