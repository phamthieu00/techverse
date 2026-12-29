import { random } from '../../../bench/random';
import { ACTIONS, CELLS, isEnd, neighbour, rewardOf, slide, type Action, type World } from './world';

/**
 * Tabular Q-learning and SARSA. The two differ in one term: what the next state is taken to be worth.
 * A training state is never changed in place, so the bench can hold it in React state.
 */

export type Method = 'q' | 'sarsa';

export interface Settings {
  method: Method;
  alpha: number;
  gamma: number;
  /** Share of random moves at the start, and what it is multiplied by after every episode. */
  epsilon: number;
  decay: number;
}

export type End = 'goal' | 'snack' | 'pit' | 'time';

export interface Update {
  from: number;
  action: Action;
  to: number;
  reward: number;
  /** What the state after the move was taken to be worth; 0 at the end of an episode. */
  next: number;
  before: number;
  after: number;
}

export interface Training {
  /** Four values per cell: up, right, down, left. */
  q: Float64Array;
  at: number;
  /** SARSA decides on the next move before it learns from the last one. */
  planned: Action | null;
  steps: number;
  episodes: number;
  /** The episode that is running. */
  episodeSteps: number;
  episodeReturn: number;
  returns: readonly number[];
  ends: readonly End[];
  last: Update | null;
}

/** An episode that finds nothing is broken off, without telling the agent that anything ended. */
export const EPISODE_LIMIT = 200;

export function fresh(world: World): Training {
  return { q: new Float64Array(CELLS * 4), at: world.start, planned: null, steps: 0, episodes: 0, episodeSteps: 0, episodeReturn: 0, returns: [], ends: [], last: null };
}

export const epsilonAt = (settings: Settings, episode: number) => settings.epsilon * settings.decay ** episode;

/** The best action of a cell. Equal values are decided by `chance`; without it the first one wins. */
export function bestAction(q: ArrayLike<number>, at: number, chance = 0): Action {
  let best = -Infinity;
  let ties = 0;
  for (let a = 0; a < 4; a++) {
    const value = q[at * 4 + a];
    if (value > best) {
      best = value;
      ties = 1;
    } else if (value === best) ties++;
  }
  let pick = Math.floor(chance * ties);
  for (let a = 0; a < 4; a++) if (q[at * 4 + a] === best && pick-- === 0) return a as Action;
  return 0;
}

export const bestValue = (q: ArrayLike<number>, at: number) => Math.max(q[at * 4], q[at * 4 + 1], q[at * 4 + 2], q[at * 4 + 3]);

/** Q(s, a) moves a share `alpha` of the way towards `reward + gamma · next`. */
export const learn = (before: number, reward: number, next: number, alpha: number, gamma: number) => before + alpha * (reward + gamma * next - before);

const GOLDEN = 0x9e3779b9;

/**
 * Runs a number of moves. Every move draws from its own seed, so the result does not depend on how the moves are
 * split over the frames of the animation.
 */
export function train(world: World, settings: Settings, before: Training, moves: number, seed = 1, untilEpisode = Infinity): Training {
  const now = { ...before, q: before.q.slice() };
  const returns = [...before.returns];
  const ends = [...before.ends];
  for (let i = 0; i < moves && now.episodes < untilEpisode; i++) {
    const dice = random(seed + now.steps * GOLDEN);
    const choose = (at: number): Action => (dice.next() < epsilonAt(settings, now.episodes) ? ACTIONS[dice.int(4)] : bestAction(now.q, at, dice.next()));
    const action = now.planned ?? choose(now.at);
    const from = now.at;
    const to = neighbour(world.cells, from, slide(action, world.slip, dice.next()));
    const reward = rewardOf(world, to);
    const end = isEnd(world.cells[to]) ? (world.cells[to] as End) : null;
    now.planned = end || settings.method === 'q' ? null : choose(to);
    const next = end ? 0 : now.planned === null ? bestValue(now.q, to) : now.q[to * 4 + now.planned];
    const slot = from * 4 + action;
    const value = learn(now.q[slot], reward, next, settings.alpha, settings.gamma);
    now.last = { from, action, to, reward, next, before: now.q[slot], after: value };
    now.q[slot] = value;
    now.at = to;
    now.steps++;
    now.episodeSteps++;
    now.episodeReturn += reward;
    if (end || now.episodeSteps >= EPISODE_LIMIT) {
      returns.push(now.episodeReturn);
      ends.push(end ?? 'time');
      now.episodes++;
      now.at = world.start;
      now.planned = null;
      now.episodeSteps = 0;
      now.episodeReturn = 0;
    }
  }
  return { ...now, returns, ends };
}

/** Finishes a number of episodes. */
export const trainEpisodes = (world: World, settings: Settings, before: Training, episodes: number, seed = 1) =>
  train(world, settings, before, episodes * EPISODE_LIMIT, seed, before.episodes + episodes);

export const greedyPolicy = (q: ArrayLike<number>): Action[] => Array.from({ length: CELLS }, (_, at) => bestAction(q, at));

export interface Route {
  /** Cells from the start on, the last one included. */
  cells: number[];
  end: End;
}

/** The way a policy leads from the start, without random moves and on a firm floor. */
export function routeOf(world: World, policy: readonly Action[]): Route {
  const cells = [world.start];
  for (;;) {
    const at = neighbour(world.cells, cells[cells.length - 1], policy[cells[cells.length - 1]]);
    if (cells.includes(at)) return { cells, end: 'time' };
    cells.push(at);
    if (isEnd(world.cells[at])) return { cells, end: world.cells[at] as End };
  }
}

export const greedyRoute = (world: World, q: ArrayLike<number>) => routeOf(world, greedyPolicy(q));

export const mean = (values: readonly number[]) => (values.length === 0 ? 0 : values.reduce((a, b) => a + b, 0) / values.length);

/** Averages over a sliding window, thinned to about `points` points for a chart. */
export function smooth(values: readonly number[], window: number, points = 160): [number, number][] {
  const line: [number, number][] = [];
  const stride = Math.max(1, Math.ceil(values.length / points));
  let sum = 0;
  for (let i = 0; i < values.length; i++) {
    sum += values[i];
    if (i >= window) sum -= values[i - window];
    if (i % stride === 0 || i === values.length - 1) line.push([i + 1, sum / Math.min(i + 1, window)]);
  }
  return line;
}
