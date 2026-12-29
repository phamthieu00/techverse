import type { LocalizedText } from '@techverse/i18n';

/** Labs and challenges at a live bench. A goal is a question about the state of the bench, never about clicks. */

export interface Goal<S> {
  id: string;
  text: LocalizedText;
  /** The idea, without the exact setting. */
  hint: LocalizedText;
  /** Judged from the state itself, so every way that leads there counts. */
  done(state: S): boolean;
  /** One way to do it, for the button that shows how. Pressing it twice must do no harm. */
  show?(state: S): S;
}

export interface Task<S> {
  id: string;
  /** Challenges are scored, and their hints cost points. Labs are guided. */
  scored: boolean;
  /**
   * `steps`: one after the other, and a step once done stays done.
   * `state`: in any order, and everything has to be true at the same moment.
   */
  mode: 'steps' | 'state';
  brief: LocalizedText;
  goals: Goal<S>[];
  /** What to take away, shown when the last goal is reached. */
  debrief: LocalizedText;
  start(): S;
}

/** One learner at one task. */
export interface Run {
  reached: string[];
  /** Goals whose hint was opened; `id!` when the button did the step. */
  hints: string[];
  /** Wrong answers or failed submissions, where a task has them. */
  misses: number;
  finished: boolean;
}

export const FRESH: Run = { reached: [], hints: [], misses: 0, finished: false };

export function currentGoal<S>(task: Task<S>, run: Run): Goal<S> | undefined {
  return task.goals.find((goal) => !run.reached.includes(goal.id));
}

/** Looks at the bench and ticks what is done. A finished run no longer changes. */
export function advance<S>(task: Task<S>, run: Run, state: S): Run {
  if (run.finished) return run;
  let reached: string[];
  if (task.mode === 'state') {
    reached = task.goals.filter((goal) => goal.done(state)).map((goal) => goal.id);
  } else {
    const next = currentGoal(task, run);
    reached = next?.done(state) ? [...run.reached, next.id] : run.reached;
  }
  const finished = reached.length === task.goals.length;
  if (!finished && reached.join() === run.reached.join()) return run;
  return { ...run, reached, finished };
}

export function openHint(run: Run, id: string): Run {
  return run.hints.includes(id) || run.finished ? run : { ...run, hints: [...run.hints, id] };
}

/** The same scale as every other challenge: 100, minus 15 per hint and 20 per miss, never below 20. */
export function scoreOf(run: Run): number {
  return Math.max(20, 100 - 15 * run.hints.length - 20 * run.misses);
}

/** Whatever was stored, only what the task of today knows comes back. */
export function runFrom<S>(task: Task<S>, raw: unknown): Run {
  if (typeof raw !== 'object' || raw === null) return FRESH;
  const { reached, hints, misses, finished } = raw as Record<string, unknown>;
  const ids = task.goals.map((goal) => goal.id);
  const known = (value: unknown, allowed: readonly string[]) => (Array.isArray(value) ? allowed.filter((id) => value.includes(id)) : []);
  const kept = known(reached, ids);
  return {
    reached: kept,
    hints: known(hints, ids.flatMap((id) => [id, `${id}!`])),
    misses: Number.isInteger(misses) && (misses as number) > 0 ? (misses as number) : 0,
    finished: finished === true && kept.length === ids.length,
  };
}
