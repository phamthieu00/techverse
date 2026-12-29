import { bestResult, firstModel, resultOf, scoresOf, train, type Broken, type Model, type Result } from './model';
import { REFERENCES, shiftOf, SIGNALS, type ReferenceId, type SignalId } from './signals';
import { LABEL_DELAY, PATTERN_WEEK, RELEASE_WEEK, TRAINING_WEEKS, WEEKS } from './world';

/** Half a year with a model in service: monitors ring, a person decides, and the shop gains or loses money. */

export interface Monitors {
  /** An input or the score rings when its PSI is above this. */
  psi: number;
  reference: ReferenceId;
  /** Rings when so many points fewer frauds are caught than in training. 0 switches it off. */
  drop: number;
}

export type RingId = SignalId | 'outcome';

export interface Alarm {
  week: number;
  rings: { id: RingId; value: number }[];
}

export type Decision =
  | { kind: 'carry-on' }
  | { kind: 'repair' }
  /** The last `weeks` weeks, with or without those whose frauds are not all reported yet. */
  | { kind: 'retrain'; weeks: number; complete: boolean }
  | { kind: 'rollback' };

export interface Row {
  week: number;
  model: number;
  broken: boolean;
  result: Result;
  best: number;
  shift: Record<ReferenceId, Record<SignalId, number>>;
}

export interface LogEntry {
  week: number;
  rings: Alarm['rings'];
  decision: Decision;
  /** Nothing had been wrong. */
  needless: boolean;
}

export interface Watch {
  monitors: Monitors;
  /** Finished weeks. */
  week: number;
  rows: Row[];
  models: Model[];
  live: number;
  /** First week with a repaired column. */
  repairedFrom: number | null;
  /** Until which week a signal stays silent after somebody has looked at it. */
  silent: Partial<Record<RingId, number>>;
  alarm: Alarm | null;
  log: LogEntry[];
  /** What alarms, repairs and training runs have cost. */
  work: number;
}

export const ALARM_COST = 400;
export const REPAIR_COST = 1_500;
export const TRAINING_COST = 1_000;
export const SILENCE = 3;

export function begin(monitors: Monitors): Watch {
  const model = firstModel();
  return { monitors, week: 0, rows: [], models: [model], live: 0, repairedFrom: null, silent: {}, alarm: null, log: [], work: 0 };
}

export const liveModel = (watch: Watch) => watch.models[watch.live];

export function brokenIn(watch: Watch): Broken {
  return (week) => week >= RELEASE_WEEK && (watch.repairedFrom === null || week < watch.repairedFrom);
}

const caughtInTraining = new WeakMap<Model, number>();

/** Share of frauds this model stops on the weeks it was trained on: the yardstick for later weeks. */
export function yardstick(model: Model, broken: Broken): number {
  const known = caughtInTraining.get(model);
  if (known !== undefined) return known;
  let caught = 0;
  let frauds = 0;
  for (let week = model.from; week <= model.to; week++) {
    const result = resultOf(week, scoresOf(model, week, broken(week)));
    caught += result.caught * result.frauds;
    frauds += result.frauds;
  }
  const share = frauds > 0 ? caught / frauds : 1;
  caughtInTraining.set(model, share);
  return share;
}

/** The latest week whose frauds are all reported, if the model in service worked in it. */
export function settledRow(watch: Watch): Row | null {
  const row = watch.rows[watch.week - LABEL_DELAY - 1];
  return row && row.model === liveModel(watch).id ? row : null;
}

/** Does anything in fact need attention? Only the simulation knows. */
function trouble(watch: Watch): boolean {
  const { week } = watch;
  return brokenIn(watch)(week) || (week >= PATTERN_WEEK && liveModel(watch).from < PATTERN_WEEK - 1);
}

function ringing(watch: Watch, row: Row): Alarm['rings'] {
  const { psi, reference, drop } = watch.monitors;
  const rings: Alarm['rings'] = SIGNALS.filter((id) => row.shift[reference][id] > psi).map((id) => ({ id, value: row.shift[reference][id] }));
  const settled = settledRow(watch);
  if (drop > 0 && settled) {
    const fall = (yardstick(liveModel(watch), brokenIn(watch)) - settled.result.caught) * 100;
    if (fall >= drop) rings.push({ id: 'outcome', value: fall });
  }
  return rings.filter(({ id }) => (watch.silent[id] ?? 0) < watch.week);
}

/** One more week passes, unless an alarm is waiting for a decision. */
export function nextWeek(watch: Watch): Watch {
  if (watch.alarm || watch.week >= WEEKS) return watch;
  const week = watch.week + 1;
  const model = liveModel(watch);
  const broken = brokenIn(watch);
  const row: Row = {
    week,
    model: model.id,
    broken: broken(week),
    result: resultOf(week, scoresOf(model, week, broken(week))),
    best: bestResult(week).cost,
    shift: Object.fromEntries(REFERENCES.map((reference) => [reference, Object.fromEntries(SIGNALS.map((signal) => [signal, shiftOf(week, signal, reference, model, broken)]))])) as Row['shift'],
  };
  const after: Watch = { ...watch, week, rows: [...watch.rows, row] };
  const rings = ringing(after, row);
  return rings.length > 0 ? { ...after, alarm: { week, rings }, work: watch.work + ALARM_COST } : after;
}

/** Which weeks a training run would use. The weeks before the story count as well. */
export function trainingSpan(week: number, weeks: number, complete: boolean): { from: number; to: number } {
  const to = complete ? week - LABEL_DELAY : week;
  return { from: Math.max(1 - TRAINING_WEEKS, to - weeks + 1), to };
}

export function decide(watch: Watch, decision: Decision): Watch {
  const { week, alarm } = watch;
  const silent = { ...watch.silent };
  for (const { id } of alarm?.rings ?? []) silent[id] = week + SILENCE;
  const next: Watch = {
    ...watch,
    alarm: null,
    silent,
    log: [...watch.log, { week, rings: alarm?.rings ?? [], decision, needless: alarm !== null && !trouble(watch) }],
  };
  switch (decision.kind) {
    case 'carry-on':
      return next;
    case 'repair':
      return { ...next, work: next.work + REPAIR_COST, repairedFrom: brokenIn(watch)(week) ? week + 1 : watch.repairedFrom };
    case 'retrain': {
      const { from, to } = trainingSpan(week, decision.weeks, decision.complete);
      const model = train(watch.models.length + 1, from, to, week, brokenIn(watch));
      return { ...next, work: next.work + TRAINING_COST, models: [...watch.models, model], live: watch.models.length };
    }
    case 'rollback':
      return { ...next, live: Math.max(0, watch.live - 1) };
  }
}

export interface Balance {
  /** Fraud, reviews and work together. */
  total: number;
  /** What the shop would have paid with the true odds and without any work. */
  best: number;
  needless: number;
  brokenWeeks: number;
  /** Share of frauds caught in the last three finished weeks. */
  caughtLately: number;
}

export function balance(watch: Watch): Balance {
  const { rows } = watch;
  const last = rows.slice(-3);
  const frauds = last.reduce((sum, row) => sum + row.result.frauds, 0);
  return {
    total: rows.reduce((sum, row) => sum + row.result.cost, 0) + watch.work,
    best: rows.reduce((sum, row) => sum + row.best, 0),
    needless: watch.log.filter((entry) => entry.needless).length,
    brokenWeeks: rows.filter((row) => row.broken).length,
    caughtLately: frauds > 0 ? last.reduce((sum, row) => sum + row.result.caught * row.result.frauds, 0) / frauds : 0,
  };
}

/** Runs all weeks with somebody at the desk who always decides by the same rule. */
export function runThrough(monitors: Monitors, rule: (watch: Watch) => Decision): Watch {
  let watch = begin(monitors);
  while (watch.week < WEEKS || watch.alarm) watch = watch.alarm ? decide(watch, rule(watch)) : nextWeek(watch);
  return watch;
}

/** The same weeks again from the decisions alone, for a watch that was stored. */
export function replay(monitors: Monitors, log: readonly Pick<LogEntry, 'week' | 'rings' | 'decision'>[], week: number, alarm: Alarm | null): Watch {
  const ring = (watch: Watch, rings: Alarm['rings']): Watch => (rings.length > 0 ? { ...watch, alarm: { week: watch.week, rings }, work: watch.work + ALARM_COST } : watch);
  let watch = begin({ ...monitors, psi: Infinity, drop: 0 });
  for (const entry of log) {
    while (watch.week < entry.week) watch = nextWeek(watch);
    watch = decide(ring(watch, entry.rings), entry.decision);
  }
  while (watch.week < week) watch = nextWeek(watch);
  return { ...ring(watch, alarm?.rings ?? []), monitors };
}

/** What somebody would decide who reads the evidence: zeros in the app's column, then the week of the fall. */
export function carefulRule(watch: Watch): Decision {
  const rings = watch.alarm?.rings.map((ring) => ring.id) ?? [];
  if (brokenIn(watch)(watch.week)) return { kind: 'repair' };
  if (rings.includes('outcome') && watch.week - LABEL_DELAY >= PATTERN_WEEK) return { kind: 'retrain', weeks: watch.week - LABEL_DELAY - PATTERN_WEEK + 1, complete: true };
  return { kind: 'carry-on' };
}
