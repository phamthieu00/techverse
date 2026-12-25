import { L } from '@techverse/i18n';
import type { Label, StatePanel, TraceLink, TraceNode } from '@techverse/lab-engine';

/**
 * How long a query takes: stages made of tasks, and slots that work through
 * them. One task is one slice of a stage and runs on one slot from start to
 * end. The times per row are round numbers chosen for this model; what follows
 * from them (waiting, skew, what more slots can and cannot do) is computed.
 *
 * Simplifications: a stage starts when its inputs are complete, a slot costs
 * nothing to hand over, and BigQuery's own repartitioning of large slices is
 * left out, because it cannot split the rows of a single join key anyway.
 */

/** Million rows a slot handles per second. */
const SCAN_RATE = 1;
const JOIN_RATE = 0.5;
const SCAN_TASK_ROWS = 2;
/** Shuffled bytes per row, and what one slice may hold before the model spills it to disk. */
const ROW_BYTES = 24;
const SLICE_MEMORY = 1024 ** 3;

export type JoinKind = 'broadcast' | 'hash';

export interface Stage {
  id: string;
  name: string;
  step: string;
  /** Seconds of work per task. */
  tasks: number[];
  inputs: string[];
  /** Million rows read. */
  rows: number;
  shuffled: number;
  spilled: number;
}

export interface JoinQuery {
  factTable: string;
  /** Million rows of the fact table and of the dimension. */
  fact: number;
  dimension: number;
  kind: JoinKind;
  slices: number;
  /** Share of the fact rows that carry one single key. */
  hotShare: number;
}

const repeat = (count: number, seconds: number) => Array.from({ length: Math.max(1, Math.round(count)) }, () => seconds);
const scanTasks = (rows: number) => repeat(rows / SCAN_TASK_ROWS, SCAN_TASK_ROWS / SCAN_RATE);

/** The stages of `SELECT … FROM fact JOIN dimension USING (key) GROUP BY …`. */
export function joinStages(query: JoinQuery): Stage[] {
  const hot = query.fact * query.hotShare;
  const even = (query.fact - hot + query.dimension) / query.slices;
  const slices = [...repeat(query.slices - (hot > 0 ? 1 : 0), even), ...(hot > 0 ? [even + hot] : [])];
  const bytes = (rows: number) => rows * 1e6 * ROW_BYTES;
  const spilled = slices.reduce((sum, rows) => sum + Math.max(0, bytes(rows) - SLICE_MEMORY), 0);
  const scanDimension: Stage = { id: 's00', name: 'S00: Input', step: 'READ customers', tasks: scanTasks(query.dimension), inputs: [], rows: query.dimension, shuffled: bytes(query.dimension), spilled: 0 };
  if (query.kind === 'broadcast') {
    return [
      scanDimension,
      { id: 's01', name: 'S01: Join+', step: 'JOIN EACH WITH ALL', tasks: scanTasks(query.fact).map((seconds) => seconds * 1.5), inputs: ['s00'], rows: query.fact, shuffled: 1e6, spilled: 0 },
      { id: 's02', name: 'S02: Output', step: 'AGGREGATE', tasks: [1], inputs: ['s01'], rows: 0, shuffled: 0, spilled: 0 },
    ];
  }
  return [
    scanDimension,
    { id: 's01', name: 'S01: Input', step: `READ ${query.factTable}`, tasks: scanTasks(query.fact), inputs: [], rows: query.fact, shuffled: bytes(query.fact), spilled },
    { id: 's02', name: 'S02: Join+', step: 'JOIN EACH WITH EACH', tasks: slices.map((rows) => rows / JOIN_RATE), inputs: ['s00', 's01'], rows: query.fact + query.dimension, shuffled: 1e6, spilled: 0 },
    { id: 's03', name: 'S03: Output', step: 'AGGREGATE', tasks: [1], inputs: ['s02'], rows: 0, shuffled: 0, spilled: 0 },
  ];
}

/** The hot key leaves the join: it is counted where it is read, and the two parts meet in the last stage. */
export function splitStages(query: JoinQuery): Stage[] {
  const rest = joinStages({ ...query, fact: query.fact * (1 - query.hotShare), hotShare: 0 });
  const own: Stage = { id: 'hot', name: `S0${rest.length}: Aggregate`, step: `READ ${query.factTable}, one key`, tasks: scanTasks(query.fact), inputs: [], rows: query.fact, shuffled: 1e6, spilled: 0 };
  return [...rest.slice(0, -1), own, { ...rest[rest.length - 1], name: `S0${rest.length + 1}: Output`, step: 'UNION ALL', inputs: [rest[rest.length - 2].id, 'hot'] }];
}

export interface StageRun {
  stage: Stage;
  start: number;
  end: number;
  avg: number;
  max: number;
  waitAvg: number;
}

export interface QueryRun {
  stages: StageRun[];
  seconds: number;
  slotSeconds: number;
  /** Start and end of every task, for the timeline. */
  tasks: { ready: number; start: number; end: number }[];
}

/** Gives every ready task to the slot that is free first. */
export function runStages(stages: Stage[], slots: number): QueryRun {
  const free = Array.from({ length: slots }, () => 0);
  const ends = new Map<string, number>();
  const tasks: QueryRun['tasks'] = [];
  const runs = stages.map((stage): StageRun => {
    const ready = Math.max(0, ...stage.inputs.map((id) => ends.get(id) ?? 0));
    const placed = stage.tasks.map((seconds) => {
      let slot = 0;
      for (let index = 1; index < free.length; index += 1) if (free[index] < free[slot]) slot = index;
      const start = Math.max(ready, free[slot]);
      free[slot] = start + seconds;
      return { ready, start, end: start + seconds };
    });
    tasks.push(...placed);
    const end = placed.reduce((latest, task) => Math.max(latest, task.end), 0);
    ends.set(stage.id, end);
    return {
      stage,
      start: placed.reduce((first, task) => Math.min(first, task.start), Infinity),
      end,
      avg: stage.tasks.reduce((sum, seconds) => sum + seconds, 0) / stage.tasks.length,
      max: Math.max(...stage.tasks),
      waitAvg: placed.reduce((sum, task) => sum + task.start - task.ready, 0) / placed.length,
    };
  });
  return { stages: runs, seconds: Math.max(...runs.map((run) => run.end)), slotSeconds: stages.reduce((sum, stage) => sum + stage.tasks.reduce((total, seconds) => total + seconds, 0), 0), tasks };
}

/** What `timeline` in the JOBS view reports at one moment. */
export function timelineAt(run: QueryRun, at: number): { active: number; runnable: number } {
  return { active: run.tasks.filter((task) => task.start <= at && task.end > at).length, runnable: run.tasks.filter((task) => task.ready <= at && task.start > at).length };
}

// --- Shared by the units ------------------------------------------------------------------------------

export const minutes = (seconds: number) => `${Math.floor(Math.round(seconds) / 60)}:${String(Math.round(seconds) % 60).padStart(2, '0')}`;
export const gib = (bytes: number) => `${(bytes / 1024 ** 3).toFixed(1)} GiB`;
export const millionRows = (rows: number) => (rows >= 1000 ? `${(rows / 1000).toFixed(1)}B` : `${rows}M`);

export function stagesPanel(run: QueryRun): StatePanel {
  return {
    id: 'stages',
    nodeId: 'slots',
    title: L('Execution details', 'Chi tiết thực thi'),
    columns: [L('Stage', 'Stage'), L('step', 'bước'), L('tasks', 'task'), L('wait avg', 'chờ tb'), L('compute avg', 'tính toán tb'), L('compute max', 'tính toán max'), L('from - to', 'từ - đến')],
    rows: run.stages.map((entry): Label[] => [entry.stage.name, entry.stage.step, String(entry.stage.tasks.length), `${entry.waitAvg.toFixed(1)} s`, `${entry.avg.toFixed(1)} s`, `${entry.max.toFixed(1)} s`, `${minutes(entry.start)} - ${minutes(entry.end)}`]),
  };
}

export const SLOT_NODES: TraceNode[] = [
  { id: 'job', kind: 'client', label: L('Query job', 'Query job'), caption: L('the SQL and its plan', 'câu SQL và plan của nó'), position: { x: 0, y: 110 } },
  { id: 'slots', kind: 'server', label: L('Slots', 'Slot'), caption: L('one task each at a time', 'mỗi lúc một task'), position: { x: 360, y: 110 } },
  { id: 'storage', kind: 'storage', label: L('Tables', 'Các bảng'), caption: L('facts and customers', 'fact và khách hàng'), position: { x: 720, y: 0 } },
  { id: 'shuffle', kind: 'cache', label: L('Shuffle', 'Shuffle'), caption: L('memory between stages', 'bộ nhớ giữa các stage'), position: { x: 720, y: 230 } },
];
export const SLOT_LINKS: TraceLink[] = [
  { id: 'job-slots', a: 'job', b: 'slots', label: L('tasks', 'task') },
  { id: 'slots-storage', a: 'slots', b: 'storage', label: L('columns', 'các cột') },
  { id: 'slots-shuffle', a: 'slots', b: 'shuffle', label: L('rows by key', 'dòng theo khoá') },
];
export const SLOT_LANES = ['job', 'slots', 'storage', 'shuffle'];
