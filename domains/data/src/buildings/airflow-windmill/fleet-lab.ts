import { L, same } from '@techverse/i18n';
import { traceBuilder, type Label, type LabCheckResult, type LabConfig, type LabDefinition, type Trace } from '@techverse/lab-engine';
import { finishedAt, FLEET_LANES, FLEET_LINKS, FLEET_NODES, simulateNight, slotsPanel, slotUse, timeFrom, type Installation, type Night, type SensorMode, type TaskSpec } from './slots';

/**
 * One night with 34 DAGs on one installation, from 01:00. `ingest_events`
 * maps a task over 2,000 files; 24 marts and the finance report wait for it
 * and then query the warehouse, which copes with ten heavy queries at once;
 * eight partner DAGs wait for files that arrive at 05:00.
 */
interface Settings {
  mode: SensorMode;
  parallelism: number;
  filesPerTask: number;
  warehouseSlots: number;
  financeFirst: boolean;
}

const FILES = 2000;
/** `[core] max_map_length`. */
const MAX_MAP_LENGTH = 1024;
const MARTS = 24;
const PARTNERS = 8;
const PARTNER_FILES_AT = 240;
const WAREHOUSE_LIMIT = 10;
const FINANCE_DEADLINE = 120;
const MARTS_DEADLINE = 180;
const HORIZON = 300;
const MAX_WAIT_SHARE = 40;
const clock = timeFrom(1);
const range = (length: number) => Array.from({ length }, (_, index) => index);

export function runFleet(settings: Settings): { night: Night; installation: Installation; mapped: number; tooLong: boolean } {
  const pool = settings.warehouseSlots === 128 ? 'default_pool' : 'warehouse';
  const installation: Installation = { parallelism: settings.parallelism, pools: { default_pool: 128, warehouse: settings.warehouseSlots }, maxActiveTasks: 16, mode: settings.mode, pokeInterval: 5, timeout: 360, triggerer: true };
  const mapped = Math.ceil(FILES / settings.filesPerTask);
  // The task that returns the list fails if the list is longer than the limit.
  const tooLong = mapped > MAX_MAP_LENGTH;
  // A minute to start and connect, then 18 seconds per file.
  const minutes = Math.ceil(1 + settings.filesPerTask * 0.3);
  const ingest: TaskSpec[] = [
    { dag: 'ingest_events', task: 'list_files', minutes: 2, priority: 3, after: [], ...(tooLong ? { fails: true } : {}) },
    ...(tooLong ? [0] : range(mapped)).map((index): TaskSpec => ({ dag: 'ingest_events', task: 'load_files', index, minutes, priority: 2, after: ['list_files'] })),
    { dag: 'ingest_events', task: 'publish', minutes: 2, priority: 1, after: ['load_files'] },
  ];
  const mart = (index: number): TaskSpec[] => {
    const dag = `mart_${String(index + 1).padStart(2, '0')}`;
    return [
      { dag, task: 'wait_for_events', minutes: 1, priority: 4, after: [], waitsFor: 'ingest_events.publish' },
      { dag, task: 'build', minutes: 20, priority: 3, after: ['wait_for_events'], pool },
      { dag, task: 'test', minutes: 5, priority: 2, after: ['build'], pool },
      { dag, task: 'document', minutes: 1, priority: 1, after: ['test'] },
    ];
  };
  const boost = settings.financeFirst ? 100 : 0;
  const finance: TaskSpec[] = [
    { dag: 'finance_report', task: 'wait_for_events', minutes: 1, priority: 3 + boost, after: [], waitsFor: 'ingest_events.publish' },
    { dag: 'finance_report', task: 'revenue', minutes: 25, priority: 2 + boost, after: ['wait_for_events'], pool },
    { dag: 'finance_report', task: 'send', minutes: 5, priority: 1 + boost, after: ['revenue'] },
  ];
  const partner = (index: number): TaskSpec[] => [{ dag: `partner_${index + 1}`, task: 'wait_for_file', minutes: 1, priority: 2, after: [], waitsFor: PARTNER_FILES_AT }];
  const dags = [...range(PARTNERS).map((index) => ({ created: 0, tasks: partner(index) })), ...range(MARTS).map((index) => ({ created: 0, tasks: mart(index) })), { created: 0, tasks: finance }, { created: 1, tasks: ingest }];
  return { night: simulateNight(dags, installation, HORIZON), installation, mapped, tooLong };
}

function configLines(settings: Settings): string[] {
  const sensor = settings.mode === 'deferrable' ? 'deferrable=True' : `mode="${settings.mode}"`;
  return [
    '# airflow.cfg',
    '[core]',
    `parallelism = ${settings.parallelism}`,
    '',
    '# in the DAG files',
    `ExternalTaskSensor(task_id="wait_for_events", ${sensor}, poke_interval=300, timeout=6 * 60 * 60, …)`,
    `load_files.expand(files=list_files(batch_size=${settings.filesPerTask}))`,
    ...(settings.warehouseSlots === 128 ? ['build(…)                       # default_pool'] : ['build(…, pool="warehouse")', '', `$ airflow pools set warehouse ${settings.warehouseSlots} "heavy warehouse queries"`]),
    ...(settings.financeFirst ? ['revenue(…, priority_weight=100)'] : []),
  ];
}

function simulate(settings: Settings): Trace {
  const { night, installation, mapped, tooLong } = runFleet(settings);
  const t = traceBuilder({ id: 'airflow-fleet-lab', title: L('One night, 34 DAGs', 'Một đêm, 34 DAG'), nodes: FLEET_NODES, links: FLEET_LINKS, lanes: FLEET_LANES });
  const published = finishedAt(night, 'ingest_events');
  const finance = finishedAt(night, 'finance_report');
  const marts = range(MARTS).map((index) => finishedAt(night, `mart_${String(index + 1).padStart(2, '0')}`));
  const martsDone = marts.filter((at): at is number => at !== undefined);
  const lastMart = martsDone.length === MARTS ? Math.max(...martsDone) : undefined;
  const pool = settings.warehouseSlots === 128 ? undefined : 'warehouse';
  const queries = night.timeline.map((minute) => night.tasks.filter((task) => ['build', 'test', 'revenue'].includes(task.task) && task.start !== undefined && task.start <= minute.at && (task.end ?? Infinity) > minute.at).length);
  const peak = Math.max(...queries);
  const use = slotUse(night);
  const share = Math.round((use.sensors / Math.max(use.total, 1)) * 100);
  const failed = night.tasks.filter((task) => task.state === 'failed').length;

  t.phase(L('Settings', 'Thiết lập'));
  t.local('scheduler', { title: L('What the platform team deploys', 'Những gì đội nền tảng triển khai'), detail: L('Everything else is at its default, such as 16 active tasks per DAG run.', 'Mọi thứ khác để mặc định, chẳng hạn 16 task đang chạy cho mỗi DAG run.'), state: [{ id: 'config', nodeId: 'scheduler', title: L('Configuration', 'Cấu hình'), columns: ['airflow'], rows: configLines(settings).map((line) => [line]) }] });
  t.phase(L('Waiting', 'Chờ đợi'));
  const early = night.timeline[Math.min(10, night.timeline.length - 1)];
  t.hop('scheduler', 'workers', {
    status: early.sensors >= installation.parallelism ? 'error' : 'delivered',
    title: L(`${clock(early.at)}: sensors hold ${early.sensors} of ${installation.parallelism} slots`, `${clock(early.at)}: sensor giữ ${early.sensors} trên ${installation.parallelism} slot`),
    detail: L(`${MARTS + 1} DAGs wait for \`ingest_events\`, ${PARTNERS} for partner files.`, `${MARTS + 1} DAG chờ \`ingest_events\`, ${PARTNERS} DAG chờ file của đối tác.`),
    state: [slotsPanel(night, installation, [0, 10, 30, 60, 90, 120, 180, 240], clock)],
  });
  if (settings.mode === 'deferrable') t.hop('workers', 'triggerer', { title: L('The sensors are deferred', 'Các sensor được defer'), detail: L('The triggerer waits for all of them at once.', 'Triggerer chờ thay cho tất cả cùng lúc.') });
  t.phase(L('Ingest', 'Nạp dữ liệu'));
  t.hop('scheduler', 'workers', {
    status: published === undefined ? 'error' : 'delivered',
    title: tooLong ? L('list_files fails', 'list_files thất bại') : L(`load_files expands to ${mapped} tasks`, `load_files nở ra ${mapped} task`),
    detail: tooLong
      ? L(`The list has ${mapped} entries, and \`max_map_length\` allows ${MAX_MAP_LENGTH}. The task that returns the list fails, and everything after it becomes \`upstream_failed\`.`, `Danh sách có ${mapped} phần tử, còn \`max_map_length\` cho phép ${MAX_MAP_LENGTH}. Task trả về danh sách bị thất bại, và mọi thứ sau nó thành \`upstream_failed\`.`)
      : published === undefined
        ? L(`Not finished by ${clock(HORIZON)}. The tasks are ready, but no slot is free for them.`, `Tới ${clock(HORIZON)} vẫn chưa xong. Các task đã sẵn sàng nhưng không có slot trống cho chúng.`)
        : L(`${settings.filesPerTask} files per task. Published at ${clock(published)}.`, `${settings.filesPerTask} file mỗi task. Công bố lúc ${clock(published)}.`),
  });
  t.phase(L('Warehouse', 'Kho dữ liệu'));
  t.hop('workers', 'warehouse', { status: peak > WAREHOUSE_LIMIT ? 'error' : 'delivered', title: L(`At most ${peak} heavy queries at once`, `Nhiều nhất ${peak} query nặng cùng lúc`), detail: L(`The warehouse copes with ${WAREHOUSE_LIMIT}. ${pool ? `The pool has ${settings.warehouseSlots} slots.` : 'No pool protects it.'}`, `Kho dữ liệu chịu được ${WAREHOUSE_LIMIT}. ${pool ? `Pool có ${settings.warehouseSlots} slot.` : 'Không có pool nào bảo vệ nó.'}`) });
  const result = (at: number | undefined, deadline: number) => (at !== undefined && at <= deadline ? 'success' : 'error');
  const when = (at: number | undefined) => (at === undefined ? L('not finished', 'chưa xong') : same(clock(at)));
  t.hop('warehouse', 'workers', {
    status: result(finance, FINANCE_DEADLINE),
    title: L(`Finance report: ${when(finance).en}`, `Báo cáo tài chính: ${when(finance).vi}`),
    detail: L(`Promised for ${clock(FINANCE_DEADLINE)}.`, `Đã hứa lúc ${clock(FINANCE_DEADLINE)}.`),
  });
  t.hop('warehouse', 'workers', { status: result(lastMart, MARTS_DEADLINE), title: L(`Last mart: ${when(lastMart).en}`, `Mart cuối cùng: ${when(lastMart).vi}`), detail: L(`${martsDone.length} of ${MARTS} finished. Promised for ${clock(MARTS_DEADLINE)}.`, `Xong ${martsDone.length} trên ${MARTS}. Đã hứa lúc ${clock(MARTS_DEADLINE)}.`) });
  t.phase(L('The bill', 'Hoá đơn'));
  t.local('workers', {
    title: L(`${share}% of the slot time went into waiting`, `${share}% thời gian slot dành cho việc chờ`),
    detail: L(`${use.sensors} of ${use.total} slot-minutes. The model counts each check of a rescheduled sensor as a whole minute; a real one takes a second or two.`, `${use.sensors} trên ${use.total} phút-slot. Mô hình tính mỗi lần kiểm tra của sensor reschedule là cả một phút; thực tế chỉ mất một hai giây.`),
    state: [{ id: 'dags', nodeId: 'workers', title: L('Runs', 'Các run'), columns: ['dag_id', L('done', 'xong lúc')], rows: [['ingest_events', when(published)], ['finance_report', when(finance)], [L(`marts, ${martsDone.length} of ${MARTS}`, `mart, ${martsDone.length} trên ${MARTS}`), when(lastMart)]].map((row): Label[] => row) }],
  });
  t.phase(undefined);
  const ok = failed === 0 && peak <= WAREHOUSE_LIMIT && result(finance, FINANCE_DEADLINE) === 'success' && result(lastMart, MARTS_DEADLINE) === 'success' && share <= MAX_WAIT_SHARE;
  return t.build(
    {
      ok,
      code: failed > 0 ? 'failed' : published === undefined ? 'starved' : ok ? 'on-time' : 'promises-broken',
      summary: ok
        ? L('Everything on time, the warehouse is calm and the slots do work.', 'Mọi thứ đúng giờ, kho dữ liệu yên ổn và các slot thật sự làm việc.')
        : published === undefined
          ? L('The ingest never finished, so nobody got data.', 'Lượt nạp không bao giờ xong, nên không ai có dữ liệu.')
          : L('The night ends with a broken promise.', 'Đêm kết thúc với một lời hứa không giữ được.'),
    },
    { failed, finance: finance ?? -1, lastMart: lastMart ?? -1, peakQueries: peak, waitShare: share },
  );
}

const pick = <T extends string>(value: unknown, options: readonly T[], fallback: T): T => options.find((option) => option === value) ?? fallback;

export const fleetLab: LabDefinition = {
  driver: 'frontend-simulation',
  goal: L('Set up one Airflow installation so that 34 DAGs share it, finance gets its report first and the warehouse survives.', 'Thiết lập một hệ thống Airflow sao cho 34 DAG dùng chung được, tài chính có báo cáo trước và kho dữ liệu vẫn sống.'),
  brief: L(
    `At 01:00 the night begins. \`ingest_events\` loads ${FILES} files with a mapped task. ${MARTS} mart DAGs and \`finance_report\` wait for it with an \`ExternalTaskSensor\`, then run heavy queries in the warehouse, which copes with ${WAREHOUSE_LIMIT} at once. Eight partner DAGs wait for files that arrive at ${clock(PARTNER_FILES_AT)}. The finance report is due at ${clock(FINANCE_DEADLINE)} and all marts at ${clock(MARTS_DEADLINE)}. Workers cost money, so at most ${MAX_WAIT_SHARE}% of the used slot time may go into waiting. A triggerer is running.`,
    `Đêm bắt đầu lúc 01:00. \`ingest_events\` nạp ${FILES} file bằng một mapped task. ${MARTS} DAG mart và \`finance_report\` chờ nó bằng \`ExternalTaskSensor\`, rồi chạy các query nặng trong kho dữ liệu, vốn chịu được ${WAREHOUSE_LIMIT} query cùng lúc. Tám DAG đối tác chờ các file tới lúc ${clock(PARTNER_FILES_AT)}. Báo cáo tài chính phải xong lúc ${clock(FINANCE_DEADLINE)} và mọi mart lúc ${clock(MARTS_DEADLINE)}. Worker tốn tiền, nên tối đa ${MAX_WAIT_SHARE}% thời gian slot đã dùng được dành cho việc chờ. Đang có một triggerer chạy.`,
  ),
  params: [
    { id: 'mode', kind: 'select', label: L('How sensors wait', 'Sensor chờ theo cách nào'), options: [{ value: 'poke', label: same('mode="poke"') }, { value: 'reschedule', label: same('mode="reschedule"') }, { value: 'deferrable', label: same('deferrable=True') }], default: 'poke' },
    { id: 'parallelism', kind: 'select', label: L('Worker slots (parallelism)', 'Slot worker (parallelism)'), options: ['16', '32', '64'].map((value) => ({ value, label: same(value) })), default: '32' },
    { id: 'filesPerTask', kind: 'select', label: L('Files per mapped task', 'Số file mỗi mapped task'), options: ['1', '50', '500'].map((value) => ({ value, label: same(value) })), default: '50' },
    { id: 'warehouseSlots', kind: 'select', label: L('Pool for warehouse queries', 'Pool cho các query vào kho'), options: [{ value: '3', label: L('own pool, 3 slots', 'pool riêng, 3 slot') }, { value: '8', label: L('own pool, 8 slots', 'pool riêng, 8 slot') }, { value: '128', label: L('none (default_pool, 128 slots)', 'không có (default_pool, 128 slot)') }], default: '128' },
    { id: 'financeFirst', kind: 'toggle', label: L('priority_weight=100 for the finance tasks', 'priority_weight=100 cho các task tài chính'), default: false },
  ],
  simulate(config: LabConfig) {
    return simulate({
      mode: pick<SensorMode>(config.mode, ['poke', 'reschedule', 'deferrable'], 'poke'),
      parallelism: Number(pick(config.parallelism, ['16', '32', '64'], '32')),
      filesPerTask: Number(pick(config.filesPerTask, ['1', '50', '500'], '50')),
      warehouseSlots: Number(pick(config.warehouseSlots, ['3', '8', '128'], '128')),
      financeFirst: config.financeFirst === true,
    });
  },
  evaluate(trace): LabCheckResult[] {
    const facts = trace.facts ?? {};
    const within = (name: string, deadline: number) => Number(facts[name]) >= 0 && Number(facts[name]) <= deadline;
    const at = (name: string) => (Number(facts[name]) >= 0 ? same(clock(Number(facts[name]))) : L('never', 'không bao giờ'));
    return [
      { id: 'no-failures', label: L('No task fails', 'Không task nào thất bại'), passed: facts.failed === 0 },
      { id: 'finance', label: L(`The finance report is out by ${clock(FINANCE_DEADLINE)}`, `Báo cáo tài chính xong trước ${clock(FINANCE_DEADLINE)}`), passed: within('finance', FINANCE_DEADLINE), detail: at('finance') },
      { id: 'marts', label: L(`All marts are built by ${clock(MARTS_DEADLINE)}`, `Mọi mart được dựng trước ${clock(MARTS_DEADLINE)}`), passed: within('lastMart', MARTS_DEADLINE), detail: at('lastMart') },
      { id: 'warehouse', label: L(`Never more than ${WAREHOUSE_LIMIT} heavy queries at once`, `Không bao giờ quá ${WAREHOUSE_LIMIT} query nặng cùng lúc`), passed: Number(facts.peakQueries) <= WAREHOUSE_LIMIT, detail: L(`peak ${String(facts.peakQueries)}`, `cao nhất ${String(facts.peakQueries)}`) },
      { id: 'waiting', label: L(`At most ${MAX_WAIT_SHARE}% of the slot time is spent waiting`, `Tối đa ${MAX_WAIT_SHARE}% thời gian slot dành cho việc chờ`), passed: Number(facts.waitShare) <= MAX_WAIT_SHARE, detail: same(`${String(facts.waitShare)}%`) },
    ];
  },
};
