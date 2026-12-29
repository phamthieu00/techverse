import { useCallback, useEffect, useEffectEvent, useState } from 'react';
import type { CustomUnitProps } from '@techverse/domain-contracts';
import { advance, FRESH, openHint, runFrom, scoreOf, type Run, type Task } from './task';

/** How the state of a bench survives a reload. Leave it out where starting over costs nothing. */
export interface Keep<S> {
  pack(state: S): unknown;
  /** Must check everything: what is stored may come from an older version. `null` starts fresh. */
  unpack(raw: unknown): S | null;
}

export interface Desk<S> {
  task: Task<S>;
  state: S;
  run: Run;
  score: number;
  /**
   * Changes the bench, then looks which goals are reached. `change` must not have side effects: React may call it twice.
   * An engine that learns in place runs first, and `act` then only makes a new state object around it.
   */
  act(change: (state: S) => S): void;
  readHint(id: string): void;
  /** Does a goal for the learner. Counts as a hint. */
  showHow(id: string): void;
  /** A wrong answer; costs points in a challenge. */
  miss(): void;
  restart(): void;
}

interface Both<S> {
  state: S;
  run: Run;
}

/** Where all goals have to hold together, those the bench already meets are ticked from the beginning. */
function begin<S>(task: Task<S>, state: S, run: Run = FRESH): Both<S> {
  return { state, run: task.mode === 'state' ? advance(task, run, state) : run };
}

function read<S>(key: string, task: Task<S>, keep: Keep<S> | undefined): Both<S> {
  const fresh = () => begin(task, task.start());
  if (!keep) return fresh();
  try {
    const raw: unknown = JSON.parse(sessionStorage.getItem(key) ?? 'null');
    if (typeof raw !== 'object' || raw === null) return fresh();
    const saved = raw as { state?: unknown; run?: unknown };
    const state = keep.unpack(saved.state);
    return state === null ? fresh() : begin(task, state, runFrom(task, saved.run));
  } catch {
    // Written by another version of this bench, or no storage at all: begin again.
    return fresh();
  }
}

function write(key: string, value: string | null): void {
  try {
    if (value === null) sessionStorage.removeItem(key);
    else sessionStorage.setItem(key, value);
  } catch {
    // Without storage everything still works; it only starts fresh after a reload.
  }
}

/** Holds a bench together with the learner's progress on it, and reports to the app when the task is finished. */
export function useTask<S>(task: Task<S>, { unit, onComplete }: Pick<CustomUnitProps, 'unit' | 'onComplete'>, keep?: Keep<S>): Desk<S> {
  const key = `techverse.ai-bench.${unit.id}`;
  const [both, setBoth] = useState(() => read(key, task, keep));
  const { state, run } = both;

  const act = useCallback((change: (state: S) => S) => {
    setBoth((before) => {
      const next = change(before.state);
      const after = advance(task, before.run, next);
      return next === before.state && after === before.run ? before : { state: next, run: after };
    });
  }, [task]);

  const report = useEffectEvent(() => onComplete({ score: task.scored ? scoreOf(run) : 100, hintsUsed: run.hints.length, attempts: run.misses + 1 }));
  useEffect(() => {
    if (run.finished) report();
  }, [run.finished]);

  const store = useEffectEvent(() => {
    if (keep) write(key, JSON.stringify({ state: keep.pack(state), run }));
  });
  // A training run changes the state many times a second, so storing waits until things calm down.
  useEffect(() => {
    const timer = setTimeout(() => store(), 400);
    return () => clearTimeout(timer);
  }, [both]);

  return {
    task,
    state,
    run,
    score: scoreOf(run),
    act,
    readHint: (id) => setBoth((before) => ({ ...before, run: openHint(before.run, id) })),
    showHow: (id) => {
      const goal = task.goals.find((entry) => entry.id === id);
      if (!goal?.show) return;
      const { show } = goal;
      setBoth((before) => {
        const next = show(before.state);
        return { state: next, run: advance(task, openHint(before.run, `${id}!`), next) };
      });
    },
    miss: () => setBoth((before) => (before.run.finished ? before : { ...before, run: { ...before.run, misses: before.run.misses + 1 } })),
    restart: () => {
      write(key, null);
      setBoth(begin(task, task.start()));
    },
  };
}
