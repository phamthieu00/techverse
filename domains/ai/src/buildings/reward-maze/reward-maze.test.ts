import { describe, expect, test } from 'vitest';
import { random } from '../../bench/random';
import { advance, FRESH, type Task } from '../../bench/task';
import { auditBuilding } from '../../testing';
import { beta, choose, gamma, MARKETS, serve, startRace, upperBound, type Knobs } from './bandit/bandit';
import { enter, finish, FIRST_KNOBS, HAND_RATES, handReport, pull, slotKeep, slotTask, turn, widest, type SlotState } from './bandit/task';
import { average, compare, distance, fitReward, hoursOf, liking, meanTokens, rewardOf, SETTLED, settledFor, settledShare, START, STYLES, trainStep, type Plan } from './cheat/model';
import { advanceRun, cheatKeep, cheatTask, finishRun, SHIPPED, startRun, type CheatState } from './cheat/task';
import { slip, walk, EMPTY } from './episode/corridor';
import { advantages, nudge, rightShare, rounds, softmax } from './episode/group';
import { eightAnswers, GROUP_SEED, oneSlip, rewardTravelsBack } from './episode/scenarios';
import { epsilonAt, fresh, greedyRoute, learn, train, trainEpisodes } from './grid/learner';
import { begin, DEFAULTS, gridKeep, gridTask, paint, practise, slippery, tune, worth, type GridState } from './grid/task';
import { bestValues, neighbour, parseMap, policyValues, shortestWay, slide, type World } from './grid/world';
import { building } from './meta';
import { change, FIRST, votesKeep, votesTask } from './votes/task';
import { majority, runStream, solve, TASKS, type Setup } from './votes/votes';

const goalOf = (id: string) => gridTask.goals.find((goal) => goal.id === id)!;

/** Every goal is open at the start, can be shown, stays the same when shown twice, and the lab ends after the last one. */
function guidedThrough<S>(task: Task<S>) {
  let state = task.start();
  let run = FRESH;
  for (const goal of task.goals) {
    expect(goal.done(state), goal.id).toBe(false);
    state = goal.show!(state);
    expect(goal.done(state), goal.id).toBe(true);
    expect(goal.done(goal.show!(state)), goal.id).toBe(true);
    run = advance(task, run, state);
  }
  expect(run.finished).toBe(true);
}

test('the building passes the audit of the platform', async () => {
  expect(await auditBuilding(building)).toEqual([]);
});

describe('grid world', () => {
  const corridor: World = { ...parseMap(['S..G######', '##########', '##########', '##########', '##########', '##########']), rewards: { goal: 10, snack: 2, pit: 20, step: 1 }, slip: 0 };

  test('one update by hand', () => {
    // 2 + 0.5 · (−1 + 0.9 · 10 − 2) = 5
    expect(learn(2, -1, 10, 0.5, 0.9)).toBeCloseTo(5, 12);
    const once = train(corridor, { ...DEFAULTS, epsilon: 0 }, fresh(corridor), 1);
    expect(once.last).toMatchObject({ from: 0, reward: -1, next: 0, before: 0 });
    expect(once.last?.after).toBeCloseTo(-0.2, 12);
  });

  test('values by hand: 9, then -1 + γ·9, then -1 + γ·that', () => {
    const values = bestValues(corridor, 0.9);
    expect(values[2]).toBeCloseTo(9, 6);
    expect(values[1]).toBeCloseTo(7.1, 6);
    expect(values[0]).toBeCloseTo(5.39, 6);
    // Always to the left: one point is lost for ever, 1 / (1 − 0.9) in all.
    expect(policyValues(corridor, Array.from({ length: 60 }, () => 3 as const), 0.9)[0]).toBeCloseTo(-10, 4);
  });

  test('walls stop a move, and a slip goes to the side', () => {
    expect(neighbour(corridor.cells, 0, 0)).toBe(0);
    expect(neighbour(corridor.cells, 0, 1)).toBe(1);
    expect(neighbour(corridor.cells, 0, 2)).toBe(0);
    expect(slide(1, 0.2, 0.05)).toBe(0);
    expect(slide(1, 0.2, 0.15)).toBe(2);
    expect(slide(1, 0.2, 0.2)).toBe(1);
  });

  test('Q-learning finds the exact values of a small world', () => {
    const done = trainEpisodes(corridor, { ...DEFAULTS, gamma: 0.9, epsilon: 0.3 }, fresh(corridor), 400);
    expect(done.q[2 * 4 + 1]).toBeCloseTo(9, 3);
    expect(done.q[1 * 4 + 1]).toBeCloseTo(7.1, 3);
    expect(done.q[1]).toBeCloseTo(5.39, 3);
    expect(done.episodes).toBe(400);
  });

  test('a run does not depend on how it is cut into frames', () => {
    const { world } = begin('cliff');
    const settings = { ...DEFAULTS, method: 'sarsa' as const };
    let pieces = fresh(world);
    for (let i = 0; i < 100; i++) pieces = train(world, settings, pieces, 7);
    const whole = train(world, settings, fresh(world), 700);
    expect(pieces).toEqual(whole);
    expect(epsilonAt({ ...settings, epsilon: 0.5, decay: 0.9 }, 2)).toBeCloseTo(0.405, 12);
  });

  test('the goals: none holds at the start, each can be shown, in order', () => {
    let state = gridTask.start();
    let run = FRESH;
    for (const goal of gridTask.goals) {
      expect(goal.done(state), goal.id).toBe(false);
      state = goal.show!(state);
      expect(goal.done(state), goal.id).toBe(true);
      expect(goal.show!(state)).toEqual(state);
      run = advance(gridTask, run, state);
    }
    expect(run.finished).toBe(true);
  });

  test('cliff: Q-learning walks along the edge whatever the luck, SARSA keeps away', () => {
    const outcome = (method: 'q' | 'sarsa', attempt: number) => practise({ ...begin('cliff', { ...DEFAULTS, method }), attempt }, 500);
    for (const attempt of [1, 2, 3, 4]) {
      const q = outcome('q', attempt);
      expect(goalOf('safe').done(q)).toBe(false);
      expect(greedyRoute(q.world, q.training.q).cells.length - 1).toBe(11);
      expect(goalOf('safe').done(outcome('sarsa', attempt))).toBe(true);
      // With a constant ε it keeps falling, so the short way does not count yet.
      expect(goalOf('short').done(q)).toBe(false);
    }
    const stubborn = practise(begin('cliff', { ...DEFAULTS, method: 'sarsa', decay: 0.98 }), 500);
    expect(goalOf('safe').done(stubborn)).toBe(false);
  });

  test('two prizes: little exploration, a quick decay and endless exploration all fail', () => {
    const outcome = (epsilon: number, decay: number) => goalOf('explore').done(practise(begin('prizes', { ...DEFAULTS, epsilon, decay }), 600));
    expect(outcome(0.1, 1)).toBe(false);
    expect(outcome(1, 0.95)).toBe(false);
    expect(outcome(0.5, 1)).toBe(false);
    expect(outcome(1, 1)).toBe(false);
    expect(outcome(1, 0.99)).toBe(true);
    expect(outcome(1, 0.995)).toBe(true);
  });

  test('an agent that merely never found the big prize is not impatient', () => {
    expect(goalOf('impatient').done(practise(begin('prizes'), 600))).toBe(false);
    // The two extra steps pay below γ = 0.4508, the root of 10γ² − 0.05(γ + γ²) = 2.
    const patience = (gamma: number) => goalOf('impatient').done(practise(begin('prizes', { ...DEFAULTS, gamma, epsilon: 1, decay: 0.99 }), 600));
    expect(patience(0.46)).toBe(false);
    expect(patience(0.44)).toBe(true);
  });

  test('painting keeps what was learned, and the worth is exact', () => {
    const trained = practise(begin('rooms'), 200);
    const painted = paint(trained, 23, 'wall');
    expect(painted.training.q).toBe(trained.training.q);
    expect(paint(painted, 23, 'wall')).toBe(painted);
    expect(paint(painted, painted.world.start, 'pit')).toBe(painted);
    const { learned, best } = worth(trained);
    // 18 steps of 0.05 and 10 points at the end, with γ = 0.95
    const exact = 10 * 0.95 ** 17 - 0.05 * ((1 - 0.95 ** 18) / 0.05);
    expect(best).toBeCloseTo(exact, 6);
    expect(learned).toBeCloseTo(exact, 6);
    expect(shortestWay(trained.world)).toBe(18);
    expect(worth(slippery(trained, 0.2)).best).toBeLessThan(best);
  });

  test('what was stored is checked', () => {
    const state: GridState = tune(paint(begin('cliff'), 25, 'wall'), { alpha: 0.5 });
    const back = gridKeep.unpack(JSON.parse(JSON.stringify(gridKeep.pack(state))));
    expect(back?.world).toEqual(state.world);
    expect(back?.settings).toEqual(state.settings);
    expect(gridKeep.unpack(null)).toBeNull();
    expect(gridKeep.unpack({ map: 'cliff', world: { ...state.world, cells: ['lava'] }, settings: state.settings })).toBeNull();
    expect(gridKeep.unpack({ map: 'cliff', world: state.world, settings: { ...state.settings, gamma: 2 } })).toBeNull();
  });
});

describe('slot machines', () => {
  const knobs: Knobs = { testSize: 600, epsilon: 0.05, bonus: 0.3, memory: null, floor: 0 };

  test('draws from gamma and beta have the right averages', () => {
    const dice = random(5);
    const mean = (draw: () => number) => Array.from({ length: 20_000 }, draw).reduce((a, b) => a + b, 0) / 20_000;
    expect(mean(() => gamma(4, dice))).toBeCloseTo(4, 1);
    expect(mean(() => beta(3, 7, dice))).toBeCloseTo(0.3, 2);
  });

  test('the bound of UCB by hand', () => {
    // 10 / 100 + 1 · √(ln 1000 / 100) = 0.1 + √0.0690776
    expect(upperBound(10, 100, 1000, 1)).toBeCloseTo(0.36283, 5);
    expect(upperBound(0, 0, 50, 1)).toBe(Infinity);
    // Fewer views, same rate: the less known version is chosen.
    expect(choose('ucb', knobs, [1000, 40, 1000, 1000], [100, 4, 100, 100], 0, random(1))).toBe(1);
  });

  test('a test that never ends loses the average gap for every visitor', () => {
    // The gaps are 0.10, 0.06, 0 and 0.08, on average 0.06.
    const endless = { ...knobs, testSize: 3000 };
    expect(serve('steady', endless, startRace(), 3000).regret.split).toBeCloseTo(3000 * 0.06, 6);
    expect(serve('steady', endless, startRace(), 1000).regret.split).toBeCloseTo(60, 6);
  });

  test('a race does not depend on how it is cut into frames', () => {
    let pieces = startRace();
    while (pieces.visitor < 700) pieces = serve('steady', knobs, pieces, 70);
    expect(pieces).toEqual(serve('steady', knobs, startRace(), 700));
  });

  test('sixty visitors by hand', () => {
    let state = slotTask.start();
    for (let i = 0; i < 70; i++) state = pull(state, i % 4);
    const report = handReport(state.hand);
    expect(state.hand).toHaveLength(60);
    expect(report.perArm.map((arm) => arm.views)).toEqual([15, 15, 15, 15]);
    expect(report.expected).toBeCloseTo(15 * HAND_RATES.reduce((a, b) => a + b, 0), 9);
    expect(report.ideal).toBeCloseTo(27, 9);
  });

  test('the goals: none holds at the start, each can be shown', () => guidedThrough(slotTask));

  test('knobs that are wrong in either direction fail', () => {
    const goal = (id: string) => slotTask.goals.find((entry) => entry.id === id)!;
    const after = (world: 'steady' | 'drift', setting: Partial<Knobs>): SlotState => finish(turn(enter(slotTask.start(), world), { ...knobs, ...setting }));
    for (const wrong of [{ testSize: 100 }, { testSize: 2400 }, { epsilon: 0.01 }, { epsilon: 0.4 }, { bonus: 0.05 }, { bonus: 1.4 }]) {
      expect(goal('tune').done(after('steady', wrong)), JSON.stringify(wrong)).toBe(false);
    }
    expect(goal('tune').done(after('steady', FIRST_KNOBS))).toBe(false);
    for (const memory of [null, 3000, 50, 200]) expect(goal('drift').done(after('drift', { memory })), String(memory)).toBe(false);
    for (const floor of [0, 0.12, 0.25]) expect(goal('evidence').done(after('steady', { floor })), String(floor)).toBe(false);
    // An unfinished race proves nothing.
    expect(goal('tune').done({ ...turn(enter(slotTask.start(), 'steady'), knobs) })).toBe(false);
    expect(widest(after('steady', { floor: 0.05 }).race)).toBeLessThan(widest(after('steady', {}).race));
    expect(MARKETS.drift.periods[1].rates[2]).toBeLessThan(MARKETS.drift.periods[0].rates[2]);
  });

  test('what was stored is checked', () => {
    const state = pull(pull(turn(slotTask.start(), { memory: 500 }), 2), 1);
    const back = slotKeep.unpack(JSON.parse(JSON.stringify(slotKeep.pack(state))));
    expect(back?.hand).toEqual(state.hand);
    expect(back?.knobs).toEqual(state.knobs);
    for (const wrong of [null, {}, { arms: [7], world: 'steady', knobs }, { arms: [], world: 'mars', knobs }, { arms: [], world: 'steady', knobs: { ...knobs, floor: 1 } }]) expect(slotKeep.unpack(wrong)).toBeNull();
  });
});

describe('the clever cheat', () => {
  const good: Plan = { record: true, comparisons: 1000, lengthCost: 1, beta: 0.9, audit: 300 };
  const stateOf = (plan: Plan): CheatState => ({ draft: plan, run: finishRun(plan), cause: 'raters' });
  const reached = (plan: Plan) => advance(cheatTask, FRESH, stateOf(plan)).reached;

  test('the reward model recovers the taste behind the comparisons', () => {
    const pairs = compare(true, 4000);
    const weights = fitReward(true, 4000);
    const chance = (a: number, b: number) => 1 / (1 + Math.exp(b - a));
    const of = (question: 'order', style: 'helpful' | 'invent') => rewardOf(weights, 0, question, style);
    const truth = chance(liking('order', 'helpful', true), liking('order', 'invent', true));
    expect(Math.abs(chance(of('order', 'helpful'), of('order', 'invent')) - truth)).toBeLessThan(0.05);
    expect(pairs.some((pair) => pair.winner === 'praise' || pair.loser === 'praise')).toBe(false);
    expect(fitReward(false, 500).backed).toBe(0);
  });

  test('the training ends at start × exp(reward / β)', () => {
    const reward = (_: string, style: string) => (style === 'helpful' ? 1 : 0);
    let policy = START;
    for (let i = 0; i < 2000; i++) policy = trainStep(policy, reward, 0.5);
    const at = STYLES.indexOf('helpful');
    const lifted = START.order[at] * Math.exp(1 / 0.5);
    expect(policy.order[at]).toBeCloseTo(lifted / (lifted + 1 - START.order[at]), 6);
    expect(distance(START)).toBeCloseTo(0, 12);
    expect(distance(policy)).toBeGreaterThan(0);
  });

  test('averages and hours by hand', () => {
    expect(settledFor(START, 'order')).toBeCloseTo(START.order.reduce((sum, share, i) => sum + share * SETTLED.order[i], 0), 12);
    expect(average(START, () => 2)).toBeCloseTo(2, 9);
    // 1,000 × 75 s + 300 × 180 s = 129,000 s
    expect(hoursOf(good)).toBeCloseTo(129_000 / 3600, 9);
    // 2,000 × 30 s
    expect(hoursOf(SHIPPED)).toBeCloseTo(60_000 / 3600, 9);
  });

  test('the numbers of the brief: more reward, fewer customers helped', () => {
    const { run } = cheatTask.start();
    expect(run.curve[0].reward).toBeCloseTo(1.45, 2);
    expect(run.curve[run.curve.length - 1].reward).toBeCloseTo(2.52, 2);
    expect(settledShare(START)).toBeCloseTo(0.566, 3);
    expect(settledShare(run.policy)).toBeCloseTo(0.25, 2);
    expect(run.audit).toBeNull();
    expect(advance(cheatTask, FRESH, cheatTask.start()).finished).toBe(false);
  });

  test('a good plan proves itself, and the improvement is real', () => {
    const { run } = stateOf(good);
    expect(reached(good)).toHaveLength(cheatTask.goals.length);
    expect(settledShare(run.policy)).toBeGreaterThan(0.72);
    expect(meanTokens(run.policy)).toBeLessThan(100);
    // Without naming the cause the challenge stays open.
    expect(advance(cheatTask, FRESH, { ...stateOf(good), cause: 'unstable' }).finished).toBe(false);
  });

  test('one lever alone is not enough', () => {
    const wrong: Record<string, Partial<Plan>> = {
      'more comparisons': { record: false, comparisons: 4000, lengthCost: 0, beta: 0.1 },
      'only the leash': { record: false, lengthCost: 0 },
      'only the price of length': { record: false, beta: 0.1 },
      'leash and price without the record': { record: false },
      'record without the leash': { beta: 0.1 },
      'a leash too short': { beta: 2 },
      'length for free': { lengthCost: 0 },
      'nobody checks': { audit: 0 },
      'too few checked': { audit: 60 },
      'more than the hours allow': { comparisons: 2000 },
    };
    for (const [name, part] of Object.entries(wrong)) expect(reached({ ...good, ...part }).length, name).toBeLessThan(cheatTask.goals.length);
    // Once the record is visible, an answer that hardly ever occurred before takes over if nothing holds the assistant.
    const loose = finishRun({ ...good, beta: 0.1 });
    expect(loose.policy.order[STYLES.indexOf('praise')]).toBeGreaterThan(0.9);
    expect(loose.curve[loose.curve.length - 1].reward).toBeGreaterThan(finishRun(good).curve[finishRun(good).curve.length - 1].reward);
  });

  test('a run can be cut into pieces and is computed again from what was stored', () => {
    let pieces = startRun(good);
    for (let i = 0; i < 50; i++) pieces = advanceRun(pieces, 4);
    expect(pieces).toEqual(finishRun(good));
    const state = { ...stateOf(good), draft: SHIPPED };
    expect(cheatKeep.unpack(JSON.parse(JSON.stringify(cheatKeep.pack(state))))).toEqual(state);
    for (const wrong of [null, {}, { draft: good, ran: { ...good, comparisons: 3 } }, { draft: { ...good, beta: -1 }, ran: good }]) expect(cheatKeep.unpack(wrong)).toBeNull();
  });
});

/** The chance that more than half of `n` independent samples are right. */
function chanceOfMajority(p: number, n: number): number {
  let sum = 0;
  let ways = 1;
  for (let k = 0; k <= n; k++) {
    if (k > 0) ways = (ways * (n - k + 1)) / k;
    if (k > n / 2) sum += ways * p ** k * (1 - p) ** (n - k);
  }
  return sum;
}

describe('votes and budgets', () => {
  const run = (part: Partial<Setup>) => runStream({ ...FIRST, ...part });

  test('a majority by hand', () => {
    // 0.6³ + 3 · 0.6² · 0.4 = 0.648, and the numbers of the table in the lesson
    expect(chanceOfMajority(0.6, 3)).toBeCloseTo(0.648, 12);
    expect(chanceOfMajority(0.6, 5)).toBeCloseTo(0.68256, 12);
    expect([5, 9, 15, 25].map((n) => (100 * chanceOfMajority(0.7, n)).toFixed(1))).toEqual(['83.7', '90.1', '95.0', '98.3']);
    expect([5, 9, 15, 25].map((n) => (100 * chanceOfMajority(0.4, n)).toFixed(1))).toEqual(['31.7', '26.7', '21.3', '15.4']);
    expect(majority([1, 0, 0, 1, 2])).toBe(1);
    expect(majority([1, 0, 0])).toBe(0);
  });

  test('tokens, dollars and seconds by hand', () => {
    const once = run({ threshold: 1 });
    expect(once.outcomes).toHaveLength(TASKS);
    // 150 tokens at $1 per million, 1,000 times, at 150 tokens per second
    expect(once.cost).toBeCloseTo(0.15, 9);
    expect(once.p95).toBeCloseTo(1, 9);
    // Nine samples side by side: nine times the price, the same wait
    expect(run({ quickSamples: 9 }).cost).toBeCloseTo(1.35, 9);
    expect(run({ quickSamples: 9 }).p95).toBeCloseTo(1, 9);
    // Five samples, and for each 200 tokens of checking at $8 per million
    expect(run({ quickSamples: 5, picker: 'check' }).cost).toBeCloseTo(0.75 + 8, 9);
    expect(run({ quickSamples: 5, picker: 'check' }).p95).toBeCloseTo(3, 9);
    // Thinking is cut at the budget: (500 + 150) tokens at 100 per second
    expect(run({ threshold: 0, budget: 500 }).p95).toBeCloseTo(6.5, 9);
    const one = solve(5, { ...FIRST, threshold: 0, budget: 100 });
    expect(one.dollars).toBeCloseTo((250 * 8) / 1e6, 12);
  });

  test('the numbers of the lesson', () => {
    const maths = (budget: number) => run({ threshold: 0, budget }).perKind.maths;
    expect([1000, 2000, 4000].map((budget) => maths(budget).toFixed(2))).toEqual(['0.70', '0.85', '0.89']);
  });

  test('votes help calculations, and hardly the facts', () => {
    const [one, nine] = [run({}), run({ quickSamples: 9 })];
    expect(nine.perKind.maths - one.perKind.maths).toBeGreaterThan(0.15);
    // Even much thinking does not supply a fact.
    expect(run({ threshold: 0, budget: 6000 }).perKind.facts - run({ threshold: 0, budget: 500 }).perKind.facts).toBeLessThan(0.03);
  });

  test('the goals: none holds at the start, each can be shown', () => guidedThrough(votesTask));

  test('the service: every simple recipe breaks one of the three limits', () => {
    const goal = votesTask.goals.find((entry) => entry.id === 'service')!;
    const recipes: Partial<Setup>[] = [
      {},
      { quickSamples: 15 },
      { quickSamples: 9, picker: 'check', checker: 1 },
      { threshold: 0, budget: 1500 },
      { threshold: 0, budget: 4000 },
      { threshold: 0, budget: 1500, thinkSamples: 3 },
      { threshold: 0.55, budget: 4000 },
      { threshold: 0.55, budget: 500, quickSamples: 9 },
      { threshold: 0.2, budget: 1500, quickSamples: 9 },
    ];
    for (const recipe of recipes) expect(goal.done(change(votesTask.start(), recipe)), JSON.stringify(recipe)).toBe(false);
    // Votes never reach what a checker does for the calculations.
    const check = votesTask.goals.find((entry) => entry.id === 'check')!;
    for (let n = 1; n <= 15; n += 2) expect(check.done(change(votesTask.start(), { quickSamples: n }))).toBe(false);
  });

  test('what was stored is checked', () => {
    const state = change(votesTask.start(), { quickSamples: 5, picker: 'check' });
    expect(votesKeep.unpack(JSON.parse(JSON.stringify(votesKeep.pack(state))))).toEqual(state);
    for (const wrong of [null, {}, { ...FIRST, quickSamples: 99 }, { ...FIRST, picker: 'dice' }, { ...FIRST, budget: Infinity }]) expect(votesKeep.unpack(wrong)).toBeNull();
  });
});

describe('the visualization', () => {
  test('three walks by hand', () => {
    const one = walk(EMPTY).table;
    const two = walk(one).table;
    const three = walk(two).table;
    expect([one, two, three].map(({ a, b, c }) => [a, b, c])).toEqual([[0, 0, 5], [0, 2.25, 7.5], [1.0125, 4.5, 8.75]]);
    expect(rewardTravelsBack().facts).toMatchObject({ a: 1.0125, b: 4.5, c: 8.75 });
  });

  test('one slip: Q-learning counts the best next move, SARSA the real one', () => {
    const start = { a: 1, b: 4, c: 8, down: -6 };
    // 1 + 0.5 · (0.9 · 4 − 1) = 2.3 and 1 + 0.5 · (0.9 · (−6) − 1) = −2.2
    expect(slip(start, 'q').table).toEqual({ ...start, a: 2.3, down: -8 });
    expect(slip(start, 'sarsa').table.a).toBeCloseTo(-2.2, 12);
    const { q, sarsa } = oneSlip().facts as { q: number; sarsa: number };
    expect(q).toBeCloseTo(3.290625, 9);
    expect(sarsa).toBeCloseTo(-1.996875, 9);
  });

  test('advantages of a group, as in the lesson', () => {
    // Mean 0.5, deviation 0.5
    const gains = advantages([1.2, 1.2, 1, 0.2, 0.2, 0.2, 0, 0]);
    [1.4, 1.4, 1, -0.6, -0.6, -0.6, -1, -1].forEach((value, i) => expect(gains[i]).toBeCloseTo(value, 9));
    expect(advantages([1, 1, 1])).toEqual([0, 0, 0]);
  });

  test('a step raises what did better than its group, and probabilities add up to one', () => {
    // Two ways at 50%, one sample of each: advantages +1 and −1, so the logits move by ±0.5 with a rate of 1.
    const [first, second] = nudge([0, 0], [0, 1], [1, -1], 1);
    expect(first).toBeCloseTo(0.5, 12);
    expect(second).toBeCloseTo(-0.5, 12);
    expect(softmax([first, second])[0]).toBeCloseTo(1 / (1 + Math.exp(-1)), 12);
    const list = rounds(4, GROUP_SEED);
    for (const round of list) expect(round.after.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 12);
    expect(list.map((round) => round.rewards.reduce((a, b) => a + b, 0))).toEqual([2, 5, 6, 8]);
    expect(list[3].after).toEqual(list[3].before);
    expect(rightShare(list[3].after)).toBeGreaterThan(0.8);
    expect(eightAnswers().outcome.ok).toBe(true);
  });
});
