/**
 * A small world for a learning agent: a grid of cells, four moves and a reward for every move.
 * Everything here is exact. The learner in `learner.ts` never looks at it; it only gets what a move returns.
 */

export const WIDTH = 10;
export const HEIGHT = 6;
export const CELLS = WIDTH * HEIGHT;

export type Cell = 'floor' | 'wall' | 'pit' | 'goal' | 'snack';
export const CELL_KINDS: readonly Cell[] = ['floor', 'wall', 'pit', 'goal', 'snack'];

export type Action = 0 | 1 | 2 | 3;
/** Up, right, down, left. */
export const ACTIONS: readonly Action[] = [0, 1, 2, 3];
const DX = [0, 1, 0, -1];
const DY = [-1, 0, 1, 0];

/** What a move is worth. The step cost is paid on every move, the rest on entering a cell. */
export interface Rewards {
  goal: number;
  snack: number;
  /** A positive number that is subtracted. */
  pit: number;
  step: number;
}

export interface World {
  cells: readonly Cell[];
  start: number;
  rewards: Rewards;
  /** Chance that a move slides to one side; half of it to each side. */
  slip: number;
}

const LETTER: Record<string, Cell> = { '.': 'floor', S: 'floor', '#': 'wall', x: 'pit', G: 'goal', $: 'snack' };

export function parseMap(rows: readonly string[]): { cells: Cell[]; start: number } {
  const text = rows.join('');
  return { cells: Array.from(text, (letter) => LETTER[letter] ?? 'floor'), start: Math.max(0, text.indexOf('S')) };
}

export const isEnd = (cell: Cell) => cell === 'goal' || cell === 'snack' || cell === 'pit';

/** Where a move ends. Walls and the edge of the grid stop it. */
export function neighbour(cells: readonly Cell[], at: number, action: number): number {
  const x = (at % WIDTH) + DX[action];
  const y = Math.floor(at / WIDTH) + DY[action];
  if (x < 0 || x >= WIDTH || y < 0 || y >= HEIGHT) return at;
  const to = y * WIDTH + x;
  return cells[to] === 'wall' ? at : to;
}

export function rewardOf(world: World, to: number): number {
  const { goal, snack, pit, step } = world.rewards;
  const cell = world.cells[to];
  return (cell === 'goal' ? goal : cell === 'snack' ? snack : cell === 'pit' ? -pit : 0) - step;
}

/** The direction the agent really takes, given a random number between 0 and 1. */
export function slide(action: number, slip: number, chance: number): number {
  if (chance >= slip) return action;
  return (action + (chance < slip / 2 ? 3 : 1)) % 4;
}

/** The expected value of one move, if the value of every cell were known. */
function backup(world: World, values: ArrayLike<number>, at: number, action: number, gamma: number): number {
  const branch = (direction: number) => {
    const to = neighbour(world.cells, at, direction);
    return rewardOf(world, to) + (isEnd(world.cells[to]) ? 0 : gamma * values[to]);
  };
  const straight = branch(action);
  if (world.slip === 0) return straight;
  return (1 - world.slip) * straight + (world.slip / 2) * (branch((action + 3) % 4) + branch((action + 1) % 4));
}

const SWEEPS = 1000;
const CLOSE = 1e-9;

function sweep(world: World, next: (values: Float64Array, at: number) => number): Float64Array {
  const values = new Float64Array(CELLS);
  for (let round = 0; round < SWEEPS; round++) {
    let change = 0;
    for (let at = 0; at < CELLS; at++) {
      if (world.cells[at] === 'wall' || isEnd(world.cells[at])) continue;
      const value = next(values, at);
      change = Math.max(change, Math.abs(value - values[at]));
      values[at] = value;
    }
    if (change < CLOSE) break;
  }
  return values;
}

/** Value iteration: the best values there are, computed with full knowledge of the world. */
export function bestValues(world: World, gamma: number): Float64Array {
  return sweep(world, (values, at) => Math.max(...ACTIONS.map((action) => backup(world, values, at, action, gamma))));
}

/** The best move of every cell, for somebody who knows the world. */
export function bestPolicy(world: World, gamma: number): Action[] {
  const values = bestValues(world, gamma);
  return Array.from(values, (_, at) => {
    const worth = ACTIONS.map((action) => backup(world, values, at, action, gamma));
    return ACTIONS[worth.indexOf(Math.max(...worth))];
  });
}

/** The true value of following one fixed action per cell. */
export function policyValues(world: World, policy: readonly Action[], gamma: number): Float64Array {
  return sweep(world, (values, at) => backup(world, values, at, policy[at], gamma));
}

/** Steps on the shortest way to the big prize that touches neither pit nor small prize; `null` if there is none. */
export function shortestWay(world: World): number | null {
  const distance = new Int16Array(CELLS).fill(-1);
  distance[world.start] = 0;
  const queue = [world.start];
  for (const at of queue) {
    if (world.cells[at] === 'goal') return distance[at];
    if (at !== world.start && isEnd(world.cells[at])) continue;
    for (const action of ACTIONS) {
      const to = neighbour(world.cells, at, action);
      if (distance[to] !== -1) continue;
      distance[to] = distance[at] + 1;
      queue.push(to);
    }
  }
  return null;
}

/** True if a pit lies directly beside the cell. */
export function besidePit(cells: readonly Cell[], at: number): boolean {
  return ACTIONS.some((action) => cells[neighbour(cells, at, action)] === 'pit');
}
