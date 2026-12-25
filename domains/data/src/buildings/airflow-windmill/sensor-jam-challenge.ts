import { L, same, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type ChallengeDefinition, type Trace } from '@techverse/lab-engine';
import { psql } from '../../sim/table';
import { cliTable } from './airflow';
import { finishedAt, FLEET_LANES, FLEET_LINKS, FLEET_NODES, INSTALLATION, isSensor, simulateNight, slotsPanel, timeFrom, type Installation, type Night, type TaskRun, type TaskSpec } from './slots';

/**
 * Twenty mart DAGs start at 02:00 with two poke-mode sensors each. They wait
 * for `ingest_core`, which is scheduled at 02:05. With 16 worker slots the
 * sensors take all of them first, and the tasks they wait for never get one.
 * No triggerer runs on this installation, so making the sensors deferrable
 * alone frees the slots but leaves the sensors asleep.
 */
type FixId = 'more-slots' | 'priority' | 'short-timeout' | 'deferrable' | 'reschedule';

const MARTS = 20;
const NOW = 180;
const DEADLINE = 240;
const INGEST_AT = 5;
const clock = timeFrom(2);
const range = (length: number) => Array.from({ length }, (_, index) => index);
const martId = (index: number) => `mart_${String(index + 1).padStart(2, '0')}`;

function installationFor(fix?: FixId): Installation {
  const base: Installation = { ...INSTALLATION, triggerer: false };
  if (fix === 'more-slots') return { ...base, parallelism: 32 };
  if (fix === 'short-timeout') return { ...base, timeout: 30 };
  if (fix === 'deferrable') return { ...base, mode: 'deferrable' };
  if (fix === 'reschedule') return { ...base, mode: 'reschedule' };
  return base;
}

function simulate(fix: FixId | undefined, until: number): { night: Night; installation: Installation } {
  const boost = fix === 'priority' ? 100 : 0;
  const mart = (index: number): TaskSpec[] => [
    { dag: martId(index), task: 'wait_for_orders', minutes: 1, priority: 2, after: [], waitsFor: 'ingest_core.load_orders' },
    { dag: martId(index), task: 'wait_for_customers', minutes: 1, priority: 2, after: [], waitsFor: 'ingest_core.load_customers' },
    { dag: martId(index), task: 'build', minutes: 15, priority: 1, after: ['wait_for_orders', 'wait_for_customers'] },
  ];
  const ingest: TaskSpec[] = [
    { dag: 'ingest_core', task: 'load_orders', minutes: 20, priority: 1 + boost, after: [] },
    { dag: 'ingest_core', task: 'load_customers', minutes: 10, priority: 1 + boost, after: [] },
  ];
  const installation = installationFor(fix);
  const night = simulateNight([...range(MARTS).map((index) => ({ created: 0, tasks: mart(index) })), { created: INGEST_AT, tasks: ingest }], installation, until);
  return { night, installation };
}

const FIX_STEP: Record<FixId, { title: LocalizedText; detail: LocalizedText }> = {
  'more-slots': { title: same('parallelism = 32'), detail: L('A second worker machine is added and the limit is doubled.', 'Thêm một máy worker thứ hai và nhân đôi giới hạn.') },
  priority: { title: same('priority_weight=100'), detail: L('Both load tasks now outrank every sensor.', 'Cả hai task load giờ được ưu tiên hơn mọi sensor.') },
  'short-timeout': { title: same('timeout=30 * 60'), detail: L('Every sensor gives up after half an hour.', 'Mỗi sensor bỏ cuộc sau nửa giờ.') },
  deferrable: { title: same('deferrable=True'), detail: L('The sensors are meant to wait in the triggerer.', 'Các sensor đáng lẽ sẽ chờ trong triggerer.') },
  reschedule: { title: same('mode="reschedule"'), detail: L('The sensors check, leave their slot and come back five minutes later.', 'Các sensor kiểm tra, rời slot rồi năm phút sau quay lại.') },
};

function run(fix?: FixId): Trace {
  const { night, installation } = simulate(fix, DEADLINE);
  const t = traceBuilder({ id: fix ? `airflow-sensor-jam-${fix}` : 'airflow-sensor-jam', title: L('From two o\'clock to six', 'Từ hai giờ tới sáu giờ'), nodes: FLEET_NODES, links: FLEET_LINKS, lanes: FLEET_LANES });
  if (fix) {
    t.phase(L('Your change', 'Thay đổi của bạn'));
    t.local('scheduler', FIX_STEP[fix]);
  }
  t.phase(L('The night', 'Trong đêm'));
  const first = night.timeline[0];
  t.hop('scheduler', 'workers', { title: L(`${clock(0)}: ${MARTS} DAG runs begin`, `${clock(0)}: ${MARTS} DAG run bắt đầu`), detail: L(`${first.running} tasks start, ${first.scheduled} wait for a slot.`, `${first.running} task chạy, ${first.scheduled} task chờ slot.`) });
  const loads = night.tasks.filter((task) => task.dag === 'ingest_core');
  const loaded = finishedAt(night, 'ingest_core');
  const started = loads.filter((task) => task.start !== undefined).length;
  const last = night.timeline[night.timeline.length - 1].at;
  t.hop('scheduler', 'workers', {
    status: started === 0 ? 'error' : 'delivered',
    title: L(`${clock(INGEST_AT)}: ingest_core is due`, `${clock(INGEST_AT)}: tới giờ của ingest_core`),
    detail: started === 0 ? L(`By ${clock(last)} neither of its two tasks has started.`, `Tới ${clock(last)} vẫn chưa task nào trong hai task của nó được chạy.`) : L(`Its first task starts at ${clock(Math.min(...loads.map((task) => task.start ?? Infinity)))}.`, `Task đầu tiên của nó chạy lúc ${clock(Math.min(...loads.map((task) => task.start ?? Infinity)))}.`),
    state: [slotsPanel(night, installation, [0, 5, 30, 60, 120, 180, 240], clock)],
  });
  if (loaded !== undefined) t.hop('workers', 'warehouse', { title: L(`Core tables loaded at ${clock(loaded)}`, `Các bảng lõi nạp xong lúc ${clock(loaded)}`), detail: L('The condition all sensors wait for is true.', 'Điều kiện mà mọi sensor chờ đợi đã đúng.') });
  const asleep = night.tasks.filter((task) => task.state === 'deferred').length;
  if (asleep > 0) t.hop('workers', 'triggerer', { status: 'error', title: L(`${asleep} sensors are still deferred`, `${asleep} sensor vẫn đang defer`), detail: L('Their triggers are stored in the metadata database, and no process picks them up.', 'Trigger của chúng nằm trong metadata database, và không tiến trình nào nhận lấy.') });
  const gaveUp = night.tasks.filter((task) => isSensor(task) && task.state === 'failed').length;
  if (gaveUp > 0) t.local('workers', { status: 'error', title: L(`${gaveUp} sensors time out`, `${gaveUp} sensor bị timeout`), detail: L('A sensor timeout is final. The build behind it becomes `upstream_failed`.', 'Sensor timeout là kết quả cuối cùng. Task build phía sau nó thành `upstream_failed`.') });
  const done = range(MARTS).filter((index) => finishedAt(night, martId(index)) !== undefined).length;
  t.phase(L('Six o\'clock', 'Sáu giờ'));
  const ok = done === MARTS;
  t.hop('workers', 'warehouse', { status: ok ? 'success' : 'error', title: L(`${done} of ${MARTS} marts are built`, `${done} trên ${MARTS} mart đã dựng xong`), detail: ok ? L(`The last one was ready at ${clock(last)}.`, `Mart cuối cùng xong lúc ${clock(last)}.`) : L('The morning reports show yesterday.', 'Các báo cáo buổi sáng vẫn là số liệu hôm qua.') });
  t.phase(undefined);
  return t.build(
    {
      ok,
      code: ok ? 'on-time' : started === 0 ? 'deadlock' : asleep > 0 ? 'never-woken' : 'incomplete',
      summary: ok ? L('Every mart is built before six.', 'Mọi mart đều dựng xong trước sáu giờ.') : started === 0 ? L('Everybody waits for a task that cannot start.', 'Tất cả cùng chờ một task không thể bắt đầu.') : L('The core tables are there, and marts are still missing.', 'Các bảng lõi đã có, vậy mà vẫn thiếu mart.'),
    },
    { marts: done, loadsStarted: started, asleep, gaveUp },
  );
}

// --- Diagnostics, taken at 05:00 ------------------------------------------------------------------

const DAY = '2026-03-16';
const atFive = () => simulate(undefined, NOW).night;
const operatorOf = (task: TaskRun) => (isSensor(task) ? 'ExternalTaskSensor' : 'SQLExecuteQueryOperator');
const isoAt = (at: number | undefined) => (at === undefined ? '' : `${DAY}T${clock(at)}:00+00:00`);

function instancesByState(): string {
  const groups = new Map<string, { row: [string, string]; count: number; since?: number }>();
  for (const task of atFive().tasks.filter((entry) => entry.state === 'running' || entry.state === 'scheduled')) {
    const key = `${task.state}/${operatorOf(task)}`;
    const group = groups.get(key) ?? { row: [task.state, operatorOf(task)], count: 0 };
    groups.set(key, { ...group, count: group.count + 1, ...(task.start === undefined ? {} : { since: Math.min(group.since ?? task.start, task.start) }) });
  }
  const rows = [...groups.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([, group]) => [...group.row, group.count, group.since === undefined ? '' : `${DAY} ${clock(group.since)}:00+00`]);
  return psql(['state', 'operator', 'count', 'oldest_start'], rows);
}

const FEEDBACK: Record<FixId, LocalizedText> = {
  'more-slots': L(
    `Forty sensors now fill 32 slots instead of 16. The jam costs twice as much and is just as complete. With 64 slots tonight would pass, until somebody adds the next dozen marts.`,
    `Bốn mươi sensor giờ lấp đầy 32 slot thay vì 16. Vụ kẹt tốn gấp đôi tiền mà vẫn kẹt y nguyên. Với 64 slot thì đêm nay sẽ qua, cho tới khi có người thêm một tá mart nữa.`,
  ),
  priority: L(
    'Priority decides who gets the next free slot. The sensors took every slot five minutes before `ingest_core` was due, and a sensor in poke mode does not give its slot back. Airflow never takes a slot away from a running task.',
    'Độ ưu tiên quyết định ai được slot trống kế tiếp. Các sensor đã chiếm hết slot năm phút trước giờ của `ingest_core`, và sensor ở chế độ poke không trả slot lại. Airflow không bao giờ lấy lại slot của một task đang chạy.',
  ),
  'short-timeout': L(
    'The jam does break up, by failing the sensors that caused it. Their marts are then `upstream_failed`, and a sensor that timed out is not retried. You have traded a silent delay for missing tables.',
    'Vụ kẹt có được gỡ, bằng cách làm thất bại chính các sensor gây ra nó. Mart của chúng khi đó thành `upstream_failed`, và một sensor đã timeout thì không được retry. Bạn đã đổi một sự chậm trễ âm thầm lấy các bảng bị thiếu.',
  ),
  deferrable: L(
    'The right idea on the wrong installation. The slots are free and the core tables get loaded, but a deferred task is woken by the triggerer, and no triggerer runs here. The sensors stay `deferred`. Start an `airflow triggerer` process first, ideally two on different machines, and this becomes the best answer.',
    'Ý tưởng đúng trên một hệ thống chưa sẵn sàng. Các slot được trả lại và các bảng lõi được nạp, nhưng một task đã defer phải được triggerer đánh thức, mà ở đây không có triggerer nào chạy. Các sensor nằm mãi ở `deferred`. Hãy chạy một tiến trình `airflow triggerer` trước, tốt nhất là hai tiến trình trên hai máy khác nhau, thì đây sẽ là đáp án tốt nhất.',
  ),
  reschedule: L(
    'Each sensor now holds a slot only while it looks. The two load tasks get their slots within minutes, the condition becomes true, and the marts are built one after another. Nothing else had to change.',
    'Giờ mỗi sensor chỉ giữ slot trong lúc nó kiểm tra. Hai task load có slot sau vài phút, điều kiện thành đúng, và các mart lần lượt được dựng. Không cần thay đổi gì khác.',
  ),
};

export const sensorJamChallenge: ChallengeDefinition = {
  brief: L(
    `It is 05:00. ${MARTS} mart DAGs start at 02:00 every night, and each has two \`ExternalTaskSensor\` tasks that wait for \`load_orders\` and \`load_customers\` in \`ingest_core\`, scheduled at 02:05. Last week there were seven marts and everything was done by 03:00. Tonight no mart is built. No task has failed, no alert has fired, the workers are up and their CPUs are idle. The installation is Airflow 3 with 16 worker slots.`,
    `Bây giờ là 05:00. Mỗi đêm ${MARTS} DAG mart bắt đầu lúc 02:00, và mỗi DAG có hai task \`ExternalTaskSensor\` chờ \`load_orders\` và \`load_customers\` trong \`ingest_core\`, có lịch lúc 02:05. Tuần trước chỉ có bảy mart và mọi thứ xong trước 03:00. Đêm nay chưa mart nào được dựng. Không task nào thất bại, không cảnh báo nào kêu, các worker vẫn sống và CPU thì nhàn rỗi. Hệ thống là Airflow 3 với 16 slot worker.`,
  ),
  objective: L('From tomorrow night on, all twenty marts are built by 06:00.', 'Từ đêm mai trở đi, cả hai mươi mart đều dựng xong trước 06:00.'),
  symptom: () => run(),
  diagnostics: [
    { id: 'instances', label: L('Count unfinished task instances in the metadata database', 'Đếm các task instance chưa xong trong metadata database'), command: "SELECT state, operator, count(*), min(start_date) AS oldest_start FROM task_instance WHERE state IN ('running', 'queued', 'scheduled', 'deferred') GROUP BY state, operator ORDER BY state, operator;", run: instancesByState },
    {
      id: 'ingest',
      label: L('Look at tonight\'s run of ingest_core', 'Xem run đêm nay của ingest_core'),
      command: `airflow tasks states-for-dag-run ingest_core scheduled__${DAY}T${clock(INGEST_AT)}:00+00:00`,
      run: () => cliTable(['dag_id', 'logical_date', 'task_id', 'state', 'start_date', 'end_date'], atFive().tasks.filter((task) => task.dag === 'ingest_core').map((task) => [task.dag, isoAt(INGEST_AT), task.task, task.state, isoAt(task.start), isoAt(task.end)])),
    },
    { id: 'pools', label: L('List the pools', 'Liệt kê các pool'), command: 'airflow pools list', run: () => cliTable(['pool', 'slots', 'description', 'include_deferred'], Object.entries(installationFor().pools).map(([pool, slots]) => [pool, String(slots), 'Default pool', 'False'])) },
    { id: 'parallelism', label: L('Read the overall limit', 'Đọc giới hạn chung'), command: 'airflow config get-value core parallelism', run: () => String(installationFor().parallelism) },
    { id: 'triggerer', label: L('Is a triggerer alive?', 'Có triggerer nào đang sống không?'), command: 'airflow jobs check --job-type TriggererJob', run: () => (installationFor().triggerer ? 'Found one alive job.' : 'No alive jobs found.') },
    {
      id: 'code',
      label: L('Read the sensors of a mart DAG', 'Đọc các sensor của một DAG mart'),
      command: 'grep -A7 "ExternalTaskSensor(" dags/mart_01.py',
      run: () =>
        atFive()
          .tasks.filter((task) => task.dag === martId(0) && isSensor(task))
          .map((task) => {
            const [dag, name] = String(task.waitsFor).split('.');
            return [`${task.task} = ExternalTaskSensor(`, `    task_id="${task.task}",`, `    external_dag_id="${dag}",`, `    external_task_id="${name}",`, `    execution_delta=timedelta(minutes=-${INGEST_AT}),`, `    poke_interval=${installationFor().pokeInterval * 60},`, `    timeout=${installationFor().timeout * 60},`, ')'].join('\n');
          })
          .join('\n'),
    },
  ],
  fixes: [
    { id: 'more-slots', label: L('Add a second worker machine and set `parallelism` to 32', 'Thêm một máy worker thứ hai và đặt `parallelism` thành 32') },
    { id: 'priority', label: L('Give the tasks of `ingest_core` `priority_weight=100`', 'Cho các task của `ingest_core` `priority_weight=100`') },
    { id: 'deferrable', label: L('Set `deferrable=True` on the sensors', 'Đặt `deferrable=True` cho các sensor') },
    { id: 'reschedule', label: L('Set `mode="reschedule"` on the sensors', 'Đặt `mode="reschedule"` cho các sensor') },
    { id: 'short-timeout', label: L('Lower the sensor `timeout` to 30 minutes', 'Giảm `timeout` của sensor xuống 30 phút') },
  ],
  attempt(fixId) {
    const known = (Object.keys(FEEDBACK) as FixId[]).find((id) => id === fixId);
    const trace = run(known);
    return { solved: trace.outcome.ok, trace, feedback: known ? FEEDBACK[known] : L('Nothing changed.', 'Không có gì thay đổi.') };
  },
  hints: [
    L('Idle CPUs do not mean free slots. Find out what kind of task is running, and since when.', 'CPU nhàn rỗi không có nghĩa là còn slot trống. Hãy tìm xem loại task nào đang chạy, và chạy từ lúc nào.'),
    L('Compare the number of running sensors with `parallelism`. Then ask what the sensors are waiting for, and in which state that task is.', 'So số sensor đang chạy với `parallelism`. Rồi hỏi xem các sensor đang chờ gì, và task đó đang ở trạng thái nào.'),
    L('The sensors must stop holding slots while they wait. There are two ways to do that, and one needs a process that you should check for first.', 'Các sensor phải thôi giữ slot trong lúc chờ. Có hai cách, và một cách cần tới một tiến trình mà bạn nên kiểm tra trước.'),
  ],
  solution: L(
    `This is a deadlock. ${INSTALLATION.parallelism} sensors in poke mode, the default, held all ${INSTALLATION.parallelism} worker slots from 02:00 on. They waited for two tasks that needed a slot themselves, so nobody could move until the sensors timed out hours later. Seven marts have 14 sensors, which fitted into 16 slots; growth alone turned a working night into a jam. With \`mode="reschedule"\` a waiting sensor takes a slot only for each check. \`deferrable=True\` is better still for long waits, provided a triggerer is running. A separate pool for sensors, smaller than \`parallelism\`, also guarantees that some slots are left for work. For marts that depend on data, not on time, scheduling them on the assets that \`ingest_core\` produces removes the sensors altogether. Whichever you choose, alert on tasks that stay \`scheduled\` for long, because a jam like this one fails nothing.`,
    `Đây là một deadlock. ${INSTALLATION.parallelism} sensor ở chế độ poke, chế độ mặc định, giữ cả ${INSTALLATION.parallelism} slot worker từ 02:00. Chúng chờ hai task mà bản thân cũng cần slot, nên không ai nhúc nhích được cho tới khi các sensor timeout nhiều giờ sau. Bảy mart có 14 sensor, vừa đủ trong 16 slot; chỉ riêng việc lớn lên đã biến một đêm chạy tốt thành một vụ kẹt. Với \`mode="reschedule"\`, một sensor đang chờ chỉ lấy slot cho mỗi lần kiểm tra. \`deferrable=True\` còn tốt hơn với những lần chờ dài, miễn là có triggerer đang chạy. Một pool riêng cho sensor, nhỏ hơn \`parallelism\`, cũng bảo đảm luôn còn slot để làm việc. Với các mart phụ thuộc vào dữ liệu chứ không vào giờ giấc, việc lên lịch theo các asset mà \`ingest_core\` tạo ra sẽ bỏ hẳn được sensor. Dù chọn cách nào, hãy cảnh báo khi có task nằm lâu ở \`scheduled\`, vì một vụ kẹt như thế này không làm task nào thất bại.`,
  ),
};
