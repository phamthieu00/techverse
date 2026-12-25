import { L } from '@techverse/i18n';
import type { Label, StatePanel, TraceLink, TraceNode } from '@techverse/lab-engine';

/**
 * Many DAGs on one Airflow installation, minute by minute. A task starts when
 * its upstream tasks succeeded and four limits agree: a worker slot
 * (`parallelism`), a pool slot, `max_active_tasks` of its run, and nobody with
 * a higher priority wanting the same slot. Ties go to the older run.
 *
 * Simplified: one scheduler, tasks of whole minutes, and a sensor check that
 * takes one minute of a slot, where a real one takes a second or two.
 */
export type SensorMode = 'poke' | 'reschedule' | 'deferrable';
export type TaskState = 'none' | 'scheduled' | 'running' | 'up_for_reschedule' | 'deferred' | 'success' | 'failed' | 'upstream_failed';

export interface TaskSpec {
  dag: string;
  task: string;
  /** Position in a mapped task. */
  index?: number;
  minutes: number;
  pool?: string;
  /** Effective weight, after the weight rule. */
  priority: number;
  /** Task ids in the same run that must succeed first. */
  after: string[];
  /** A sensor waits for `dag.task` of another run, or for a minute of the night. */
  waitsFor?: string | number;
  fails?: boolean;
}

export interface Installation {
  parallelism: number;
  pools: Record<string, number>;
  maxActiveTasks: number;
  mode: SensorMode;
  /** Minutes between two checks. */
  pokeInterval: number;
  /** Minutes until a sensor gives up, from its first check. */
  timeout: number;
  /** Is an `airflow triggerer` process alive? */
  triggerer: boolean;
}

export const INSTALLATION: Installation = { parallelism: 16, pools: { default_pool: 128 }, maxActiveTasks: 16, mode: 'poke', pokeInterval: 5, timeout: 360, triggerer: true };

export interface TaskRun extends TaskSpec {
  state: TaskState;
  /** When the DAG run was created. */
  created: number;
  start?: number;
  end?: number;
  firstCheck?: number;
  /** Minute at which a waiting sensor may be scheduled again. */
  wake?: number;
  left: number;
  slotMinutes: number;
}

export interface Minute {
  at: number;
  running: number;
  sensors: number;
  scheduled: number;
  waiting: number;
  pools: Record<string, number>;
}

export interface Night {
  tasks: TaskRun[];
  timeline: Minute[];
}

export const isSensor = (task: TaskSpec) => task.waitsFor !== undefined;
const FINISHED: TaskState[] = ['success', 'failed', 'upstream_failed'];
const poolOf = (task: TaskSpec) => task.pool ?? 'default_pool';

export function simulateNight(dags: { created: number; tasks: TaskSpec[] }[], installation: Installation, horizon: number): Night {
  const tasks: TaskRun[] = dags.flatMap((dag) => dag.tasks.map((task) => ({ ...task, state: 'none' as TaskState, created: dag.created, left: task.minutes, slotMinutes: 0 })));
  const siblings = (dag: string, task: string) => tasks.filter((entry) => entry.dag === dag && entry.task === task);
  const succeeded = (dag: string, task: string) => {
    const found = siblings(dag, task);
    return found.length > 0 && found.every((entry) => entry.state === 'success');
  };
  const met = (task: TaskRun, at: number) => {
    if (typeof task.waitsFor === 'number') return at >= task.waitsFor;
    const [dag, name] = String(task.waitsFor).split('.');
    return succeeded(dag, name);
  };
  const timeline: Minute[] = [];

  for (let at = 0; at <= horizon; at += 1) {
    // 1. What finished during the last minute.
    for (const task of tasks.filter((entry) => entry.state === 'running')) {
      task.slotMinutes += 1;
      if (isSensor(task)) {
        const waited = at - (task.firstCheck ?? at);
        if (met(task, at)) Object.assign(task, { state: 'success', end: at });
        else if (waited >= installation.timeout) Object.assign(task, { state: 'failed', end: at });
        else if (installation.mode === 'reschedule') Object.assign(task, { state: 'up_for_reschedule', wake: at + installation.pokeInterval });
        else if (installation.mode === 'deferrable') Object.assign(task, { state: 'deferred' });
        continue;
      }
      task.left -= 1;
      if (task.left <= 0) Object.assign(task, { state: task.fails ? 'failed' : 'success', end: at });
    }
    // 2. The triggerer wakes deferred tasks; without one they sleep on, and nothing notices a timeout.
    for (const task of tasks.filter((entry) => entry.state === 'deferred' && installation.triggerer)) {
      if (met(task, at) || at - (task.firstCheck ?? at) >= installation.timeout) task.state = 'scheduled';
    }
    for (const task of tasks.filter((entry) => entry.state === 'up_for_reschedule')) if (at >= (task.wake ?? 0)) task.state = 'scheduled';
    // 3. Dependencies inside each run.
    for (const task of tasks.filter((entry) => entry.state === 'none' && at >= entry.created)) {
      const upstream = task.after.flatMap((name) => siblings(task.dag, name));
      if (upstream.some((entry) => entry.state === 'failed' || entry.state === 'upstream_failed')) Object.assign(task, { state: 'upstream_failed', end: at });
      else if (upstream.every((entry) => entry.state === 'success')) task.state = 'scheduled';
    }
    // 4. Hand out free slots.
    const running = tasks.filter((entry) => entry.state === 'running');
    let free = installation.parallelism - running.length;
    const pools: Record<string, number> = {};
    const perRun: Record<string, number> = {};
    for (const task of running) {
      pools[poolOf(task)] = (pools[poolOf(task)] ?? 0) + 1;
      perRun[task.dag] = (perRun[task.dag] ?? 0) + 1;
    }
    const queue = tasks.filter((entry) => entry.state === 'scheduled').sort((a, b) => b.priority - a.priority || a.created - b.created);
    for (const task of queue) {
      if (free <= 0) break;
      const pool = poolOf(task);
      if ((pools[pool] ?? 0) >= (installation.pools[pool] ?? 0) || (perRun[task.dag] ?? 0) >= installation.maxActiveTasks) continue;
      free -= 1;
      pools[pool] = (pools[pool] ?? 0) + 1;
      perRun[task.dag] = (perRun[task.dag] ?? 0) + 1;
      Object.assign(task, { state: 'running', start: task.start ?? at, ...(isSensor(task) ? { firstCheck: task.firstCheck ?? at } : {}) });
    }
    const now = tasks.filter((entry) => entry.state === 'running');
    timeline.push({
      at,
      running: now.length,
      sensors: now.filter(isSensor).length,
      scheduled: tasks.filter((entry) => entry.state === 'scheduled').length,
      waiting: tasks.filter((entry) => entry.state === 'up_for_reschedule' || entry.state === 'deferred').length,
      pools,
    });
    if (tasks.every((entry) => FINISHED.includes(entry.state))) break;
  }
  return { tasks, timeline };
}

/** The minute the whole run was done, or undefined if a task did not succeed in time. */
export function finishedAt(night: Night, dag: string): number | undefined {
  const own = night.tasks.filter((task) => task.dag === dag);
  return own.length > 0 && own.every((task) => task.state === 'success') ? Math.max(...own.map((task) => task.end ?? 0)) : undefined;
}

/** Slot-minutes spent, and how many of them went to sensors. */
export function slotUse(night: Night): { total: number; sensors: number } {
  const sum = (tasks: TaskRun[]) => tasks.reduce((minutes, task) => minutes + task.slotMinutes, 0);
  return { total: sum(night.tasks), sensors: sum(night.tasks.filter(isSensor)) };
}

// --- Panels and topology shared by the units -------------------------------------------------------

/** Minutes after the start of the night, as a time of day. */
export const timeFrom = (startHour: number) => (at: number) => `${String(startHour + Math.floor(at / 60)).padStart(2, '0')}:${String(at % 60).padStart(2, '0')}`;

export function slotsPanel(night: Night, installation: Installation, times: number[], clock: (at: number) => string): StatePanel {
  return {
    id: 'slots',
    nodeId: 'workers',
    title: L('Worker slots over the night', 'Slot worker trong đêm'),
    columns: [L('Time', 'Giờ'), L('Busy', 'Bận'), L('by sensors', 'do sensor'), 'scheduled', L('waiting without a slot', 'chờ không giữ slot')],
    rows: times.flatMap((at): Label[][] => {
      const minute = night.timeline.find((entry) => entry.at === at);
      return minute ? [[clock(at), `${minute.running} / ${installation.parallelism}`, String(minute.sensors), String(minute.scheduled), String(minute.waiting)]] : [];
    }),
  };
}

export const FLEET_NODES: TraceNode[] = [
  { id: 'scheduler', kind: 'process', label: L('Scheduler', 'Scheduler'), caption: L('hands out slots', 'phân phát slot'), position: { x: 0, y: 110 } },
  { id: 'workers', kind: 'server', label: L('Workers', 'Worker'), caption: L('one slot per running task', 'mỗi task đang chạy một slot'), position: { x: 340, y: 110 } },
  { id: 'triggerer', kind: 'process', label: L('Triggerer', 'Triggerer'), caption: L('waits for many tasks at once', 'chờ thay cho nhiều task cùng lúc'), position: { x: 340, y: 330 } },
  { id: 'warehouse', kind: 'database', label: L('Warehouse', 'Kho dữ liệu'), caption: L('runs the heavy queries', 'chạy các query nặng'), position: { x: 700, y: 110 } },
];
export const FLEET_LINKS: TraceLink[] = [
  { id: 'scheduler-workers', a: 'scheduler', b: 'workers', label: L('tasks', 'task') },
  { id: 'workers-triggerer', a: 'workers', b: 'triggerer', label: L('defer', 'defer') },
  { id: 'scheduler-triggerer', a: 'scheduler', b: 'triggerer', label: L('events', 'sự kiện') },
  { id: 'workers-warehouse', a: 'workers', b: 'warehouse', label: 'SQL' },
];
export const FLEET_LANES = ['scheduler', 'workers', 'triggerer', 'warehouse'];
