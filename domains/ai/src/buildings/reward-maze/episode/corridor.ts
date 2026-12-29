import { learn } from '../grid/learner';

/** Three rooms in a row, a goal behind the last one and a pit below the second: small enough to follow every value. */

export const ALPHA = 0.5;
export const GAMMA = 0.9;
export const GOAL = 10;
export const PIT = -10;

/** The moves that occur here: forward from each room, and from room B down into the pit. */
export type Entry = 'a' | 'b' | 'c' | 'down';
export type Table = Record<Entry, number>;

export const EMPTY: Table = { a: 0, b: 0, c: 0, down: 0 };

export interface Change {
  entry: Entry;
  reward: number;
  next: number;
  before: number;
  after: number;
}

export const apply = (table: Table, entry: Entry, reward: number, next: number): Change => ({ entry, reward, next, before: table[entry], after: learn(table[entry], reward, next, ALPHA, GAMMA) });

/** Room B is worth its best move; the pit never is, as long as the way forward promises more. */
export const worthOfB = (table: Table) => Math.max(table.b, table.down);

/** One walk from A to the goal. Every change is made as soon as its move is over. */
export function walk(start: Table): { table: Table; changes: Change[] } {
  let table = start;
  const changes: Change[] = [];
  const step = (entry: Entry, reward: number, next: (now: Table) => number) => {
    const change = apply(table, entry, reward, next(table));
    changes.push(change);
    table = { ...table, [entry]: change.after };
  };
  step('a', 0, worthOfB);
  step('b', 0, (now) => now.c);
  step('c', GOAL, () => 0);
  return { table, changes };
}

/** A walk that is meant to go forward, but at B a random move leads down into the pit. */
export function slip(start: Table, method: 'q' | 'sarsa'): { table: Table; changes: Change[] } {
  const first = apply(start, 'a', 0, method === 'q' ? worthOfB(start) : start.down);
  const then = { ...start, a: first.after };
  const second = apply(then, 'down', PIT, 0);
  return { table: { ...then, down: second.after }, changes: [first, second] };
}
