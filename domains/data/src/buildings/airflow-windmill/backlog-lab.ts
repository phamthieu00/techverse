import { L, same, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type Label, type LabCheckResult, type LabConfig, type LabDefinition, type StatePanel, type Trace, type TraceBuilder, type TraceLink, type TraceNode } from '@techverse/lab-engine';
import { addDays, logLine, minutes, outputPanel, runId, stamp } from './airflow';

/**
 * `orders_daily` was paused for five days. It is unpaused at 01:00 UTC on
 * 16 March into a pool with two free slots. Each run is
 * `wait_for_export >> transform_orders >> load_orders`; the exports for
 * 11–14 March are already in S3, and the one for 15 March lands at 02:30.
 *
 * The scheduler is modelled in ten-minute ticks. Every tick it starts queued
 * runs up to `max_active_runs`, makes tasks whose upstream succeeded
 * schedulable, and hands free pool slots to the highest `priority_weight`
 * first, then the oldest logical date, the order Airflow's scheduler uses.
 * Weights follow the default `weight_rule="downstream"`: 3, 2 and 1.
 */

export type SensorMode = 'poke' | 'reschedule';

export interface BacklogSettings {
  catchup: boolean;
  maxActiveRuns: number;
  mode: SensorMode;
  /** Sensor timeout in seconds. */
  timeout: number;
}

const TICK = 10;
const SLOTS = 2;
const UNPAUSED_AT = '2026-03-16 01:00';
const HORIZON = '2026-03-16 10:00';
const DAYS = ['2026-03-11', '2026-03-12', '2026-03-13', '2026-03-14', '2026-03-15'];
const LATEST = DAYS[DAYS.length - 1];
/** When each day's `_SUCCESS` marker exists in S3. The 15 March export is late. */
const EXPORT_READY: Record<string, string> = {
  '2026-03-11': '2026-03-12 00:40',
  '2026-03-12': '2026-03-13 00:35',
  '2026-03-13': '2026-03-14 00:50',
  '2026-03-14': '2026-03-15 00:30',
  '2026-03-15': '2026-03-16 02:30',
};
/** `sla=timedelta(hours=4)` on `load_orders`, measured from the end of the data interval. */
const SLA_HOURS = 4;
const SLA_DEADLINE = stamp(minutes(`${addDays(LATEST, 1)} 00:00`) + SLA_HOURS * 60);

type TaskId = 'wait_for_export' | 'transform_orders' | 'load_orders';
const TASKS: { id: TaskId; weight: number; ticks: number }[] = [
  { id: 'wait_for_export', weight: 3, ticks: 1 },
  { id: 'transform_orders', weight: 2, ticks: 4 },
  { id: 'load_orders', weight: 1, ticks: 2 },
];

type TiState = 'none' | 'scheduled' | 'running' | 'up_for_reschedule' | 'success' | 'failed' | 'upstream_failed';

interface TaskInstance {
  task: TaskId;
  day: string;
  weight: number;
  state: TiState;
  remaining: number;
  start?: number;
  end?: number;
  firstPoke?: number;
  pokes: number;
  slotMinutes: number;
}

interface DagRun {
  day: string;
  state: 'queued' | 'running' | 'success' | 'failed';
  start?: number;
  end?: number;
  tis: TaskInstance[];
}

type Event =
  | { at: number; kind: 'run-start'; day: string; active: number }
  | { at: number; kind: 'start'; ti: TaskInstance; free: number }
  | { at: number; kind: 'blocked'; waiting: string[]; holders: string[] }
  | { at: number; kind: 'reschedule'; ti: TaskInstance }
  | { at: number; kind: 'success'; ti: TaskInstance }
  | { at: number; kind: 'timeout'; ti: TaskInstance; duration: number }
  | { at: number; kind: 'run-end'; run: DagRun };

export interface BacklogResult {
  runs: DagRun[];
  events: Event[];
  created: string[];
}

const terminal = (state: TiState) => state === 'success' || state === 'failed' || state === 'upstream_failed';
const label = (ti: TaskInstance) => `${ti.task} ${ti.day}`;

export function simulateBacklog(settings: BacklogSettings): BacklogResult {
  const created = settings.catchup ? DAYS : [LATEST];
  const runs: DagRun[] = created.map((day) => ({
    day,
    state: 'queued',
    tis: TASKS.map((task) => ({ task: task.id, day, weight: task.weight, state: 'none', remaining: task.ticks, pokes: 0, slotMinutes: 0 })),
  }));
  const events: Event[] = [];
  const start = minutes(UNPAUSED_AT);
  const horizon = minutes(HORIZON);
  let lastBlocked = '';

  for (let now = start; now < horizon; now += TICK) {
    // 1. Start queued runs, oldest first, while fewer than max_active_runs are running.
    for (const run of runs) {
      const active = runs.filter((candidate) => candidate.state === 'running').length;
      if (run.state === 'queued' && active < settings.maxActiveRuns) {
        run.state = 'running';
        run.start = now;
        events.push({ at: now, kind: 'run-start', day: run.day, active: active + 1 });
      }
    }
    const running = runs.filter((run) => run.state === 'running');

    // 2. Dependencies: a task becomes schedulable once its upstream task succeeded.
    for (const run of running) {
      run.tis.forEach((ti, index) => {
        if (ti.state === 'up_for_reschedule') ti.state = 'scheduled';
        if (ti.state !== 'none') return;
        const upstream = index === 0 ? undefined : run.tis[index - 1];
        if (!upstream || upstream.state === 'success') ti.state = 'scheduled';
        else if (upstream.state === 'failed' || upstream.state === 'upstream_failed') ti.state = 'upstream_failed';
      });
    }

    // 3. Slots: running tasks keep theirs; free ones go by priority_weight, then logical date.
    const tis = running.flatMap((run) => run.tis);
    const holders = tis.filter((ti) => ti.state === 'running');
    let free = SLOTS - holders.length;
    const pokesWithoutSlot = settings.mode === 'reschedule' ? tis.filter((ti) => ti.state === 'scheduled' && ti.task === 'wait_for_export') : [];
    const queue = tis
      .filter((ti) => ti.state === 'scheduled' && !pokesWithoutSlot.includes(ti))
      .sort((a, b) => b.weight - a.weight || a.day.localeCompare(b.day));
    for (const ti of queue) {
      if (free === 0) break;
      free -= 1;
      ti.state = 'running';
      ti.start = now;
      events.push({ at: now, kind: 'start', ti, free });
    }
    const waiting = queue.filter((ti) => ti.state === 'scheduled');
    const blockedKey = waiting.map(label).join(',');
    if (waiting.length > 0 && blockedKey !== lastBlocked) {
      events.push({ at: now, kind: 'blocked', waiting: waiting.map(label), holders: tis.filter((ti) => ti.state === 'running').map(label) });
    }
    lastBlocked = blockedKey;
    for (const ti of pokesWithoutSlot) {
      ti.state = 'running';
      ti.start ??= now;
    }

    // 4. Run the tick.
    for (const ti of tis.filter((candidate) => candidate.state === 'running')) {
      const holdsSlot = !(ti.task === 'wait_for_export' && settings.mode === 'reschedule');
      if (holdsSlot) ti.slotMinutes += TICK;
      if (ti.task === 'wait_for_export') {
        ti.firstPoke ??= now;
        ti.pokes += 1;
        if (minutes(EXPORT_READY[ti.day]) <= now) {
          ti.state = 'success';
          ti.end = now + TICK;
          events.push({ at: now, kind: 'success', ti });
        } else if ((now - ti.firstPoke) * 60 > settings.timeout) {
          ti.state = 'failed';
          ti.end = now + 1;
          events.push({ at: now, kind: 'timeout', ti, duration: (now - ti.firstPoke) * 60 });
        } else if (settings.mode === 'reschedule') {
          ti.state = 'up_for_reschedule';
          if (ti.pokes === 1) events.push({ at: now, kind: 'reschedule', ti });
        }
        continue;
      }
      ti.remaining -= 1;
      if (ti.remaining === 0) {
        ti.state = 'success';
        ti.end = now + TICK;
        events.push({ at: now + TICK, kind: 'success', ti });
      }
    }

    // 5. A run ends once every task instance is final; a failure fails the rest of the run.
    for (const run of running) {
      if (run.tis.some((ti) => ti.state === 'failed')) {
        for (const ti of run.tis) if (ti.state === 'none' || ti.state === 'scheduled') ti.state = 'upstream_failed';
      }
      if (run.tis.every((ti) => terminal(ti.state))) {
        run.state = run.tis.every((ti) => ti.state === 'success') ? 'success' : 'failed';
        run.end = Math.max(...run.tis.map((ti) => ti.end ?? now + TICK));
        events.push({ at: run.end, kind: 'run-end', run });
      }
    }
  }
  events.sort((a, b) => a.at - b.at);
  return { runs, events, created };
}

// --- Trace --------------------------------------------------------------------------------

const NODES: TraceNode[] = [
  { id: 'scheduler', kind: 'process', label: L('Scheduler', 'Scheduler'), caption: 'airflow scheduler', position: { x: 0, y: 120 } },
  { id: 'pool', kind: 'queue', label: L('Pool', 'Pool'), caption: L(`default_pool · ${SLOTS} free slots`, `default_pool · ${SLOTS} slot trống`), position: { x: 240, y: 120 } },
  { id: 'worker', kind: 'service', label: same('Worker'), caption: 'CeleryExecutor', position: { x: 480, y: 120 } },
  { id: 's3', kind: 'storage', label: L('Upstream exports', 'Export từ upstream'), caption: 's3://exports/orders/', position: { x: 720, y: 0 } },
  { id: 'warehouse', kind: 'database', label: L('Warehouse', 'Kho dữ liệu'), caption: 'analytics.fact_orders', position: { x: 720, y: 240 } },
];

const LINKS: TraceLink[] = [
  { id: 'scheduler-pool', a: 'scheduler', b: 'pool', label: 'queue', logical: true },
  { id: 'pool-worker', a: 'pool', b: 'worker', label: 'slot', logical: true },
  { id: 'worker-s3', a: 'worker', b: 's3', label: 'poke', logical: true },
  { id: 'worker-warehouse', a: 'worker', b: 'warehouse', label: L('load', 'nạp'), logical: true },
];

const clock = (at: number) => stamp(at).slice(11);
const MS_PER_MINUTE = 60;

function at(t: TraceBuilder, minute: number): number {
  return Math.max(0, (minute - minutes(UNPAUSED_AT)) * MS_PER_MINUTE - t.now);
}

/** The runs as they stand at `asOf`; a run that has not started yet has not been created yet either. */
function runsPanel(result: BacklogResult, asOf?: number): StatePanel {
  const view = (run: DagRun): [Label, string, string] => {
    if (asOf === undefined) return [run.state, run.start === undefined ? '' : clock(run.start), run.end === undefined ? '' : clock(run.end)];
    if (run.start === undefined || run.start > asOf) return [L('(not created yet)', '(chưa được tạo)'), '', ''];
    return run.end !== undefined && run.end <= asOf ? [run.state, clock(run.start), clock(run.end)] : ['running', clock(run.start), ''];
  };
  return {
    id: 'dag-runs',
    nodeId: 'scheduler',
    title: L('DAG runs', 'Các DAG run'),
    columns: ['run_id', 'state', L('start', 'bắt đầu'), L('end', 'kết thúc')],
    rows: result.runs.map((run) => [runId('scheduled', run.day), ...view(run)]),
  };
}

function tiPanel(result: BacklogResult): StatePanel {
  return {
    id: 'task-instances',
    nodeId: 'worker',
    title: L('Task instances', 'Các task instance'),
    columns: ['logical date', 'task_id', 'state', L('start', 'bắt đầu'), L('end', 'kết thúc'), L('slot min', 'phút giữ slot')],
    rows: result.runs.flatMap((run) =>
      run.tis.map((ti) => [run.day, ti.task, ti.state, ti.start === undefined ? '' : clock(ti.start), ti.end === undefined ? '' : clock(ti.end), String(ti.slotMinutes)]),
    ),
  };
}

function unpauseOutput(result: BacklogResult, settings: BacklogSettings): string {
  const lines = ['Dag: orders_daily, paused: False'];
  for (const day of result.created.slice(0, settings.maxActiveRuns)) {
    lines.push(logLine(UNPAUSED_AT, '02', 'dag.py:3722', 'INFO', `Setting next_dagrun for orders_daily to ${addDays(day, 1)}T00:00:00+00:00, run_after=${addDays(day, 2)}T00:00:00+00:00`));
  }
  if (result.created.length > settings.maxActiveRuns) {
    lines.push(logLine(UNPAUSED_AT, '03', 'scheduler_job_runner.py:1495', 'INFO', `DAG orders_daily is at (or above) max_active_runs (${settings.maxActiveRuns} of ${settings.maxActiveRuns}), not creating any more runs`));
  }
  return lines.join('\n');
}

function describeStart(ti: TaskInstance, settings: BacklogSettings): LocalizedText {
  if (ti.task === 'wait_for_export') {
    return settings.mode === 'poke'
      ? L(
          `The sensor takes a slot and keeps it until the key exists: in \`mode='poke'\` it sleeps for \`poke_interval\` inside the worker between checks.`,
          `Sensor chiếm một slot và giữ nó cho tới khi key xuất hiện: ở \`mode='poke'\` nó ngủ \`poke_interval\` ngay trong worker giữa các lần kiểm tra.`,
        )
      : L('The sensor pokes once and gives the slot back.', 'Sensor poke một lần rồi trả slot.');
  }
  if (ti.task === 'transform_orders') return L(`\`transform_orders\` reads the export for ${ti.day} and writes Parquet to staging (40 min).`, `\`transform_orders\` đọc export ngày ${ti.day} và ghi Parquet vào staging (40 phút).`);
  return L(`\`load_orders\` replaces the ${ti.day} partition of \`fact_orders\` (20 min).`, `\`load_orders\` thay partition ngày ${ti.day} của \`fact_orders\` (20 phút).`);
}

export function backlogTrace(settings: BacklogSettings): Trace {
  const result = simulateBacklog(settings);
  const t = traceBuilder({
    id: `backlog-${settings.catchup ? 'catchup' : 'nocatchup'}-${settings.maxActiveRuns}-${settings.mode}-${settings.timeout}`,
    title: L('Unpausing orders_daily after five days', 'Unpause orders_daily sau năm ngày'),
    nodes: NODES,
    links: LINKS,
    lanes: ['scheduler', 'pool', 'worker', 's3', 'warehouse'],
  });

  t.phase(L('Unpause', 'Unpause'));
  t.local('scheduler', {
    duration: 200,
    title: same('airflow dags unpause orders_daily'),
    detail: settings.catchup
      ? L(
          `With \`catchup=True\` the scheduler creates one run for every interval that closed while the DAG was paused: ${result.created.length} runs, 11 to 15 March. \`max_active_runs=${settings.maxActiveRuns}\` decides how many may run at once.`,
          `Với \`catchup=True\`, scheduler tạo một run cho mỗi interval đã khép lại trong lúc DAG bị pause: ${result.created.length} run, từ 11 đến 15/3. \`max_active_runs=${settings.maxActiveRuns}\` quyết định bao nhiêu run được chạy cùng lúc.`,
        )
      : L(
          'With `catchup=False` the scheduler creates a run only for the most recent closed interval, 15 March. The intervals for 11–14 March are skipped, not queued.',
          'Với `catchup=False`, scheduler chỉ tạo run cho interval gần nhất đã khép lại, ngày 15/3. Các interval 11–14/3 bị bỏ qua chứ không được xếp hàng.',
        ),
    state: [outputPanel('scheduler-log', 'scheduler', '$ airflow dags unpause orders_daily', unpauseOutput(result, settings)), runsPanel(result, minutes(UNPAUSED_AT))],
  });

  let hour = -1;
  for (const event of result.events) {
    const eventHour = Math.floor(event.at / 60);
    if (eventHour !== hour) {
      hour = eventHour;
      const from = stamp(eventHour * 60).slice(11);
      const to = stamp(eventHour * 60 + 60).slice(11);
      t.phase(same(`${from}–${to}`));
    }
    const wait = at(t, event.at);
    switch (event.kind) {
      case 'run-start':
        t.local('scheduler', {
          wait,
          duration: 40,
          title: same(`${runId('scheduled', event.day)} → running`),
          detail:
            event.at === minutes(UNPAUSED_AT)
              ? L(`The run for ${event.day} is created and starts (${event.active} of at most ${settings.maxActiveRuns} active).`, `Run cho ngày ${event.day} được tạo và bắt đầu (${event.active} trên tối đa ${settings.maxActiveRuns} run đang chạy).`)
              : L(
                  `An active run has finished, so the scheduler creates the next missed interval, ${event.day}. Runs are created oldest first, which is why the newest day waits behind the backlog.`,
                  `Một run đang chạy đã xong, nên scheduler tạo interval bị lỡ tiếp theo, ngày ${event.day}. Run được tạo theo thứ tự cũ nhất trước, nên ngày mới nhất phải chờ sau phần tồn đọng.`,
                ),
        });
        break;
      case 'start':
        t.hop('pool', 'worker', {
          wait,
          duration: 40,
          title: same(`${clock(event.at)} ${event.ti.task} · ${event.ti.day}`),
          detail: describeStart(event.ti, settings),
        });
        break;
      case 'blocked':
        t.local('pool', {
          wait,
          duration: 40,
          status: 'dropped',
          title: L('No open slots', 'Hết slot trống'),
          detail: {
            en: `Not scheduling since there are 0 open slots in pool default_pool. Waiting: ${event.waiting.join(', ')}. Holding the slots: ${event.holders.join(', ')}.`,
            vi: `Not scheduling since there are 0 open slots in pool default_pool. Đang chờ: ${event.waiting.join(', ')}. Đang giữ slot: ${event.holders.join(', ')}.`,
          },
        });
        break;
      case 'reschedule':
        t.hop('worker', 's3', {
          wait,
          duration: 40,
          title: L(`${event.ti.day}: not there yet, rescheduled`, `${event.ti.day}: chưa có, reschedule`),
          detail: L(
            'The key is missing, so the sensor raises `AirflowRescheduleException`: the task instance goes to `up_for_reschedule` and its slot is free until the next poke. The timeout still counts from the first poke.',
            'Key chưa có, nên sensor ném `AirflowRescheduleException`: task instance chuyển sang `up_for_reschedule` và slot được giải phóng cho tới lần poke sau. Timeout vẫn tính từ lần poke đầu tiên.',
          ),
        });
        break;
      case 'success':
        if (event.ti.task === 'wait_for_export') {
          t.hop('worker', 's3', {
            wait,
            duration: 40,
            status: 'success',
            title: same(`${clock(event.at)} _SUCCESS · ${event.ti.day}`),
            detail: {
              en: `Poking for key : s3://exports/orders/dt=${event.ti.day}/_SUCCESS. Success criteria met. Exiting. (${event.ti.pokes} poke${event.ti.pokes === 1 ? '' : 's'})`,
              vi: `Poking for key : s3://exports/orders/dt=${event.ti.day}/_SUCCESS. Success criteria met. Exiting. (${event.ti.pokes} lần poke)`,
            },
          });
        } else if (event.ti.task === 'load_orders') {
          const late = event.at > minutes(SLA_DEADLINE);
          t.hop('worker', 'warehouse', {
            wait,
            duration: 40,
            status: event.ti.day === LATEST && late ? 'error' : 'success',
            title: same(`${clock(event.at)} ${event.ti.day} loaded`),
            detail:
              event.ti.day === LATEST
                ? late
                  ? L(`The newest day lands after its SLA of ${clock(minutes(SLA_DEADLINE))}: the scheduler has already recorded an SLA miss for \`load_orders\`.`, `Ngày mới nhất về sau SLA ${clock(minutes(SLA_DEADLINE))}: scheduler đã ghi nhận một SLA miss cho \`load_orders\`.`)
                  : L(`The newest day lands within its SLA of ${clock(minutes(SLA_DEADLINE))}.`, `Ngày mới nhất về kịp SLA ${clock(minutes(SLA_DEADLINE))}.`)
                : L('A backlog day is published.', 'Một ngày tồn đọng đã được công bố.'),
          });
        } else {
          t.local('worker', { wait, duration: 20, title: same(`${clock(event.at)} transform_orders · ${event.ti.day} ✓`), detail: L('Staging is written; `load_orders` becomes schedulable.', 'Staging đã được ghi; `load_orders` trở nên schedulable.') });
        }
        break;
      case 'timeout':
        t.local('worker', {
          wait,
          duration: 60,
          status: 'error',
          title: same('AirflowSensorTimeout'),
          detail: {
            en: `Sensor has timed out; run duration of ${event.duration} seconds exceeds the specified timeout of ${settings.timeout}. A sensor timeout fails the task at once: \`retries\` are not used, and \`transform_orders\` and \`load_orders\` become \`upstream_failed\`.`,
            vi: `Sensor has timed out; run duration of ${event.duration} seconds exceeds the specified timeout of ${settings.timeout}. Timeout của sensor làm task thất bại ngay: \`retries\` không được dùng, và \`transform_orders\` cùng \`load_orders\` thành \`upstream_failed\`.`,
          },
        });
        break;
      case 'run-end':
        t.local('scheduler', {
          wait,
          duration: 40,
          status: event.run.state === 'success' ? 'success' : 'error',
          title: same(`${event.run.day}: ${event.run.state}`),
          detail: same(`Marking run <DagRun orders_daily @ ${event.run.day} 00:00:00+00:00: ${runId('scheduled', event.run.day)}, state:running> ${event.run.state === 'success' ? 'successful' : 'failed'}`),
        });
        break;
    }
  }

  const loaded = result.runs.filter((run) => run.state === 'success').map((run) => run.day);
  const missing = DAYS.filter((day) => !loaded.includes(day));
  const latestLoad = result.runs.find((run) => run.day === LATEST)?.tis.find((ti) => ti.task === 'load_orders');
  const latestEnd = latestLoad?.state === 'success' ? latestLoad.end : undefined;
  const slaMet = latestEnd !== undefined && latestEnd <= minutes(SLA_DEADLINE);
  const timedOut = result.runs.flatMap((run) => run.tis).filter((ti) => ti.task === 'wait_for_export' && ti.state === 'failed').length;
  const pokeSlotMinutes = settings.mode === 'poke' ? result.runs.flatMap((run) => run.tis).filter((ti) => ti.task === 'wait_for_export').reduce((sum, ti) => sum + ti.slotMinutes, 0) : 0;
  const ok = missing.length === 0 && slaMet && timedOut === 0;

  t.phase(L('Result', 'Kết quả'));
  t.local('warehouse', {
    wait: 200,
    duration: 200,
    status: ok ? 'success' : 'error',
    title: { en: `${loaded.length} of ${DAYS.length} days loaded`, vi: `Đã nạp ${loaded.length} trên ${DAYS.length} ngày` },
    detail: {
      en: `15 March loaded at ${latestEnd === undefined ? 'never' : clock(latestEnd)} (SLA ${clock(minutes(SLA_DEADLINE))}). Slot-minutes spent by sensors in poke mode: ${pokeSlotMinutes}.${missing.length > 0 ? ` No successful run for ${missing.join(', ')}.` : ''}`,
      vi: `Ngày 15/3 nạp xong lúc ${latestEnd === undefined ? 'không bao giờ' : clock(latestEnd)} (SLA ${clock(minutes(SLA_DEADLINE))}). Số slot-phút sensor ở chế độ poke tiêu tốn: ${pokeSlotMinutes}.${missing.length > 0 ? ` Không có run thành công cho ${missing.join(', ')}.` : ''}`,
    },
    state: [runsPanel(result), tiPanel(result)],
  });

  return t.build(
    {
      ok,
      code: missing.length > 0 ? 'missing-days' : timedOut > 0 ? 'sensor-timeout' : slaMet ? 'caught-up' : 'sla-miss',
      summary: {
        en: `${loaded.length} of ${DAYS.length} days loaded; 15 March ${latestEnd === undefined ? 'not loaded' : `loaded at ${clock(latestEnd)}`} against an SLA of ${clock(minutes(SLA_DEADLINE))}.`,
        vi: `Đã nạp ${loaded.length} trên ${DAYS.length} ngày; ngày 15/3 ${latestEnd === undefined ? 'chưa được nạp' : `nạp xong lúc ${clock(latestEnd)}`} so với SLA ${clock(minutes(SLA_DEADLINE))}.`,
      },
    },
    {
      created: result.created.length,
      loaded: loaded.length,
      missing: missing.length,
      latestLoadedAt: latestEnd === undefined ? '' : clock(latestEnd),
      slaMet,
      timedOut,
      pokeSlotMinutes,
    },
  );
}

const MAX_ACTIVE = ['1', '4', '16'];
const MODES: SensorMode[] = ['poke', 'reschedule'];
const TIMEOUTS = ['3600', '21600', '604800'];
const pick = <T extends string>(value: unknown, options: readonly T[], fallback: T): T => (options.includes(value as T) ? (value as T) : fallback);

export function settingsFrom(config: LabConfig): BacklogSettings {
  return {
    catchup: config.catchup !== false,
    maxActiveRuns: Number(pick(String(config.maxActiveRuns), MAX_ACTIVE, '16')),
    mode: pick(config.mode, MODES, 'poke'),
    timeout: Number(pick(String(config.timeout), TIMEOUTS, '604800')),
  };
}

export const backlogLab: LabDefinition = {
  driver: 'frontend-simulation',
  goal: L(
    `Load every day from 11 to 15 March, and have 15 March loaded by its SLA at ${SLA_DEADLINE.slice(11)} UTC, without any sensor timing out.`,
    `Nạp đủ mọi ngày từ 11 đến 15/3, và có ngày 15/3 trước SLA lúc ${SLA_DEADLINE.slice(11)} UTC, mà không sensor nào bị timeout.`,
  ),
  brief: L(
    `\`orders_daily\` was paused during a five-day incident; its last successful run was for 10 March. You unpause it at 01:00 UTC on 16 March. Each run is \`wait_for_export >> transform_orders >> load_orders\`: an \`S3KeySensor\` waits for \`dt={{ ds }}/_SUCCESS\`, the transform takes 40 minutes and the load 20. The exports for 11–14 March are already in S3; the one for 15 March is late and lands at **02:30**. The other teams' DAGs leave only **${SLOTS} slots** of \`default_pool\` free. The scheduler hands a free slot to the highest \`priority_weight\` first (3, 2, 1 down the chain), then to the oldest logical date. Set the DAG and sensor arguments, then run.`,
    `\`orders_daily\` bị pause trong một sự cố kéo dài năm ngày; run thành công gần nhất là của ngày 10/3. Bạn unpause nó lúc 01:00 UTC ngày 16/3. Mỗi run là \`wait_for_export >> transform_orders >> load_orders\`: một \`S3KeySensor\` chờ \`dt={{ ds }}/_SUCCESS\`, bước transform mất 40 phút và bước load mất 20 phút. Export của 11–14/3 đã nằm sẵn trên S3; export của 15/3 về trễ, lúc **02:30**. DAG của các team khác chỉ chừa lại **${SLOTS} slot** trống trong \`default_pool\`. Scheduler trao slot trống cho \`priority_weight\` cao nhất trước (3, 2, 1 dọc theo chuỗi), rồi tới logical date cũ nhất. Hãy đặt các tham số của DAG và sensor, rồi chạy.`,
  ),
  params: [
    {
      id: 'catchup',
      kind: 'toggle',
      label: same('catchup'),
      help: L('Create a run for every interval missed while the DAG was paused. Airflow 2 defaults to True; Airflow 3 to False.', 'Tạo run cho mọi interval bị lỡ trong lúc DAG bị pause. Airflow 2 mặc định True; Airflow 3 mặc định False.'),
      default: true,
    },
    {
      id: 'maxActiveRuns',
      kind: 'select',
      label: same('max_active_runs'),
      help: L('How many runs of this DAG may be running at once. The default comes from `max_active_runs_per_dag`, 16.', 'Số run của DAG này được chạy cùng lúc. Giá trị mặc định lấy từ `max_active_runs_per_dag`, là 16.'),
      options: [
        { value: '1', label: same('1') },
        { value: '4', label: same('4') },
        { value: '16', label: L('16 (default)', '16 (mặc định)') },
      ],
      default: '16',
    },
    {
      id: 'mode',
      kind: 'select',
      label: L('Sensor mode', 'Chế độ của sensor'),
      options: [
        { value: 'poke', label: L(`mode='poke' (default)`, `mode='poke' (mặc định)`) },
        { value: 'reschedule', label: same(`mode='reschedule'`) },
      ],
      default: 'poke',
    },
    {
      id: 'timeout',
      kind: 'select',
      label: L('Sensor timeout', 'Timeout của sensor'),
      help: L('Seconds from the first poke until the sensor gives up with `AirflowSensorTimeout`.', 'Số giây tính từ lần poke đầu tiên cho tới khi sensor bỏ cuộc với `AirflowSensorTimeout`.'),
      options: [
        { value: '3600', label: L('3600 (1 hour)', '3600 (1 giờ)') },
        { value: '21600', label: L('21600 (6 hours)', '21600 (6 giờ)') },
        { value: '604800', label: L('604800 (7 days, default)', '604800 (7 ngày, mặc định)') },
      ],
      default: '604800',
    },
  ],
  simulate(config: LabConfig) {
    return backlogTrace(settingsFrom(config));
  },
  evaluate(trace): LabCheckResult[] {
    const facts = trace.facts ?? {};
    return [
      {
        id: 'all-days',
        label: L('Every day from 11 to 15 March has a successful run', 'Mọi ngày từ 11 đến 15/3 đều có run thành công'),
        passed: Number(facts.missing ?? 1) === 0,
        detail: { en: `${String(facts.loaded)} of ${DAYS.length} loaded`, vi: `Đã nạp ${String(facts.loaded)} trên ${DAYS.length}` },
      },
      {
        id: 'sla',
        label: L(`15 March is loaded by ${SLA_DEADLINE.slice(11)} UTC (\`sla=timedelta(hours=${SLA_HOURS})\`)`, `Ngày 15/3 được nạp trước ${SLA_DEADLINE.slice(11)} UTC (\`sla=timedelta(hours=${SLA_HOURS})\`)`),
        passed: facts.slaMet === true,
        detail: facts.latestLoadedAt ? { en: `loaded at ${String(facts.latestLoadedAt)}`, vi: `nạp xong lúc ${String(facts.latestLoadedAt)}` } : L('not loaded', 'chưa được nạp'),
      },
      {
        id: 'no-timeout',
        label: L('No sensor fails with `AirflowSensorTimeout`', 'Không sensor nào thất bại với `AirflowSensorTimeout`'),
        passed: Number(facts.timedOut ?? 0) === 0,
      },
    ];
  },
};
