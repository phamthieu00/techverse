import { describe, expect, it } from 'vitest';
import { advance, FRESH, random, type Task } from '../../bench';
import { auditBuilding } from '../../testing';
import { trainingRows } from './bench/data';
import { LEVELS, startFit, startShuffling } from './bench/fit';
import { benchKeep, benchTask, bestOpened, currentScores, LEAK, NOISE, newTestSet, openTest, trained, type BenchState } from './bench/task';
import { chanceToLeave, CUSTOMER_COLUMNS, drawCustomers } from './engine/customers';
import { finish } from './engine/job';
import { assign, converge, explained, inertiaOf, recentre, silhouette, type Point } from './engine/kmeans';
import { fitLogistic, logisticShare } from './engine/linear';
import { accuracy, averagePrecision, confusionAt, correlation, precision, recall, rocAuc } from './engine/metrics';
import { neighbourShares, rememberRows } from './engine/neighbours';
import { fitScaler, scale, shareOf, takeColumns, type Table } from './engine/table';
import { addGains, allSplits, countLeaves, depthOf, forestTree, gini, growTree, sortedRows, treeShare } from './engine/tree';
import { ADDRESSES, FAIR_START, threeDepots, UNLUCKY_START } from './growing/depots';
import { FEW, firstSplit } from './growing/first-split';
import { depthScores, foldScores, overgrownTree } from './growing/overgrown';
import { bestOfTen, everyK, groupKeep, groupTask, halfRound, moveCentre, playedOut, randomStart, reportOf, setScaled } from './groups/task';
import { building } from './meta';
import { aroundFailures, atNewPlant, bothSites, labelCorrelations, overlapOf, splitRows, startColumnCheck, startTraining, type Pipeline } from './pumps/pipeline';
import { honest, pumpKeep, pumpTask, release, START, useful, verdictOn, type PumpState } from './pumps/task';
import { PUMP_COLUMNS, type PumpColumn } from './pumps/world';
import { cheapest, outcomeOf, scoredTest, stepOf, thresholdAt } from './threshold/payments';
import { deskKeep, deskTask, lowestSeen, MONTHS, moveTo, outcomeAt, TOLERANCE } from './threshold/task';

const table = (columns: number[][], y: number[]): Table => ({ columns: columns.map((column) => Float64Array.from(column)), y: Uint8Array.from(y), rows: y.length });
const honestColumns = CUSTOMER_COLUMNS.filter((name) => name !== LEAK);

/** Plays a guided task by its own instructions, and checks that nothing is ticked off for free. */
function guided<S>(task: Task<S>): S {
  let state = task.start();
  let run = advance(task, FRESH, state);
  expect(run.reached).toEqual([]);
  for (const goal of task.goals) {
    expect(goal.done(state), `${goal.id} before`).toBe(false);
    if (!goal.show) throw new Error(goal.id);
    state = goal.show(state);
    expect(goal.done(state), `${goal.id} after`).toBe(true);
    expect(goal.done(goal.show(state)), `${goal.id} twice`).toBe(true);
    run = advance(task, run, state);
  }
  expect(run.finished).toBe(true);
  return state;
}

it('passes the content audit', async () => {
  expect(await auditBuilding(building)).toEqual([]);
}, 30_000);

describe('scores', () => {
  // The factory of the second lesson: 10,000 screens, 100 of them defective, 150 flagged, 80 rightly.
  const factory = { tp: 80, fp: 70, fn: 20, tn: 9_830 };

  it('come from the four boxes', () => {
    expect(precision(factory)).toBeCloseTo(0.5333, 4);
    expect(recall(factory)).toBeCloseTo(0.8, 10);
    expect(accuracy(factory)).toBeCloseTo(0.991, 10);
    expect(confusionAt([0.9, 0.5, 0.4, 0.1], [1, 0, 1, 0], 0.5)).toEqual({ tp: 1, fp: 1, fn: 1, tn: 1 });
    expect(precision({ tp: 0, fp: 0, fn: 3, tn: 4 })).toBe(0);
  });

  it('judge the order: the ten cases of the lesson', () => {
    const scores = [10, 9, 8, 7, 6, 5, 4, 3, 2, 1];
    const y = [0, 1, 0, 1, 0, 0, 0, 0, 0, 0];
    expect(rocAuc(scores, y).value).toBeCloseTo(13 / 16, 10);
    expect(averagePrecision(scores, y)).toBeCloseTo(0.5, 10);
    expect(rocAuc(scores.map((score) => score ** 2), y).value).toBeCloseTo(13 / 16, 10);
  });

  it('give half a point for ties and nothing for a constant answer', () => {
    expect(rocAuc([1, 1, 1, 1], [1, 0, 1, 0]).value).toBe(0.5);
    expect(rocAuc([2, 1, 1, 0], [1, 1, 0, 0]).value).toBeCloseTo(3.5 / 4, 10);
    expect(averagePrecision([1, 1, 1, 1], [1, 0, 0, 0])).toBe(0.25);
    expect(rocAuc([1, 2], [1, 1]).value).toBe(0.5);
  });

  it('know how far an AUC may be off: DeLong against many repetitions', () => {
    const source = random(3);
    const draws = Array.from({ length: 400 }, () => {
      const y = Array.from({ length: 200 }, (_, i) => (i < 50 ? 1 : 0));
      return rocAuc(y.map((label) => label + source.normal()), y);
    });
    const mean = draws.reduce((sum, { value }) => sum + value, 0) / draws.length;
    const spread = Math.sqrt(draws.reduce((sum, { value }) => sum + (value - mean) ** 2, 0) / draws.length);
    // Two normal distributions one deviation apart: Φ(1/√2) = 0.760.
    expect(mean).toBeCloseTo(0.76, 2);
    expect(draws.reduce((sum, { error }) => sum + error, 0) / draws.length).toBeCloseTo(spread, 2);
  });

  it('correlate', () => {
    expect(correlation([1, 2, 3], [2, 4, 6])).toBeCloseTo(1, 10);
    expect(correlation([1, 2, 3], [6, 4, 2])).toBeCloseTo(-1, 10);
    expect(correlation([1, 2, 3], [5, 5, 5])).toBe(0);
  });
});

describe('trees', () => {
  it('split the twelve customers of the lesson at 9.5 logins', () => {
    expect(gini(5 / 12)).toBeCloseTo(0.4861, 4);
    const [logins, months] = FEW.columns.map((column) => allSplits(column, FEW.y));
    expect(logins.length + months.length).toBe(22);
    const at = (splits: typeof logins, threshold: number) => splits.find((split) => split.threshold === threshold);
    expect(at(logins, 9.5)?.impurity).toBeCloseTo((5 / 12) * 0.32 + (7 / 12) * (12 / 49), 10);
    expect(at(months, 3.5)?.impurity).toBeCloseTo(0.35, 10);
    const tree = growTree(FEW, { maxDepth: 10 });
    expect([tree.column, tree.threshold, tree.left?.threshold, tree.right?.threshold]).toEqual([0, 9.5, 29, 3]);
    expect([countLeaves(tree), depthOf(tree), countLeaves(tree, 1)]).toEqual([4, 2, 2]);
    for (let row = 0; row < FEW.rows; row++) expect(treeShare(tree, (c) => FEW.columns[c][row])).toBe(FEW.y[row]);
  });

  it('obey a minimum of rows per leaf: the five quiet customers stay together', () => {
    const tree = growTree(FEW, { maxDepth: 10, minLeaf: 3 });
    expect(tree.left?.left).toBeNull();
    expect(tree.left?.share).toBeCloseTo(0.8, 10);
  });

  it('count the gain of every column, and stop at a pure group', () => {
    const tree = growTree(FEW, { maxDepth: 10 });
    const gains = addGains(tree, [0, 0]);
    expect(gains[0] + gains[1]).toBeCloseTo(12 * gini(5 / 12), 10);
    expect(growTree(table([[1, 2, 3]], [1, 1, 1]), { maxDepth: 5 }).left).toBeNull();
    expect(growTree(table([[7, 7, 7]], [1, 0, 1]), { maxDepth: 5 }).left).toBeNull();
  });

  it('treat a repeated row like a row with weight, as the bootstrap needs it', () => {
    const doubled = growTree(table([[1, 1, 2, 3, 4]], [0, 0, 1, 0, 1]), { maxDepth: 3 });
    const weighted = growTree(table([[1, 2, 3, 4]], [0, 1, 0, 1]), { maxDepth: 3, weights: [2, 1, 1, 1] });
    expect([weighted.threshold, weighted.rows, weighted.gain]).toEqual([doubled.threshold, doubled.rows, doubled.gain]);
    const { train } = trainingRows(honestColumns, 80);
    const tree = forestTree(train, random(1), sortedRows(train.columns), 5);
    expect(tree.rows).toBe(train.rows);
  });
});

describe('the other models', () => {
  it('logistic regression finds the rule that made the data', () => {
    const source = random(11);
    const x = Float64Array.from({ length: 6_000 }, () => source.normal());
    const y = Uint8Array.from(x, (value) => (source.next() < 1 / (1 + Math.exp(1.3 - 0.8 * value)) ? 1 : 0));
    const model = fitLogistic([x], y, 1e-6);
    expect(model.weights[0]).toBeCloseTo(0.8, 1);
    expect(model.intercept).toBeCloseTo(-1.3, 1);
    expect(logisticShare({ scaler: { mean: [0], deviation: [1] }, intercept: -1.3, weights: [0.8] }, () => 1)).toBeCloseTo(0.3775, 4);
    // At the optimum the mean prediction equals the share of ones.
    expect(x.reduce((sum, value) => sum + logisticShare(model, () => value), 0) / x.length).toBeCloseTo(shareOf(y), 4);
  });

  it('nearest neighbours scale before they measure: Lan, not Bao', () => {
    const people = table([[61, 26], [52_300, 50_000]], [0, 1]);
    const raw = (row: number) => Math.hypot(people.columns[0][row] - 27, people.columns[1][row] - 52_200);
    expect(raw(0)).toBeLessThan(raw(1));
    expect(neighbourShares(rememberRows(table([[61, 26, 38, 50], [52_300, 50_000, 30_000, 78_000]], [0, 1, 0, 0])), (c) => [27, 52_200][c], [1, 2, 4])).toEqual([1, 0.5, 0.25]);
  });

  it('scaling uses mean and deviation, and leaves a constant column at zero', () => {
    const columns = [Float64Array.from([1, 2, 3]), Float64Array.from([5, 5, 5])];
    const [scaled, constant] = scale(columns, fitScaler(columns));
    expect(scaled[2]).toBeCloseTo(Math.sqrt(1.5), 10);
    expect([...constant]).toEqual([0, 0, 0]);
  });

  it('customers leave as often as the rule says', () => {
    const { columns, y } = drawCustomers(20_000, 5);
    const chances = Array.from(y, (_, i) => chanceToLeave({ tenure: columns[0][i], logins: columns[1][i], tickets: columns[3][i], fee: columns[4][i], yearly: columns[5][i] }));
    expect(shareOf(y)).toBeCloseTo(shareOf(chances), 2);
    expect(rocAuc(chances, y).value).toBeGreaterThan(0.84);
  });
});

describe('k-means', () => {
  const pairs: Point[] = [[0, 0], [0, 2], [10, 0], [10, 2]];

  it('assigns, moves and settles', () => {
    expect(assign(pairs, [[0, 0], [10, 0]])).toEqual([0, 0, 1, 1]);
    expect(recentre(pairs, [0, 0, 1, 1], [[0, 0], [10, 0], [50, 50]])).toEqual([[0, 1], [10, 1], [50, 50]]);
    expect(inertiaOf(pairs, [0, 0, 1, 1], [[0, 1], [10, 1]])).toBe(4);
    expect(converge(pairs, [[0, 0], [10, 0]]).inertia).toBe(4);
    // Started between the pairs it settles on the wrong division, 25 times worse.
    expect(converge(pairs, [[5, 0], [5, 2]]).inertia).toBe(100);
  });

  it('scores groups', () => {
    // Every point: a = 2 to its own partner, b = (10 + √104) / 2 to the others.
    const b = (10 + Math.sqrt(104)) / 2;
    expect(silhouette(pairs, [0, 0, 1, 1])).toBeCloseTo((b - 2) / b, 10);
    expect(silhouette(pairs, [0, 0, 0, 0])).toBe(0);
    expect(explained([0, 0, 10, 10], [0, 0, 1, 1])).toBe(1);
    expect(explained([0, 2, 0, 2], [0, 0, 1, 1])).toBe(0);
  });
});

describe('the scenarios', () => {
  it('tell what the lessons say', () => {
    expect(firstSplit().facts).toEqual({ cut: 9.5, before: 0.4861, after: 0.2762 });
    expect(overgrownTree().facts).toEqual({ deepest: 18, peak: 7, chosen: 5, trainErrors: 0, validationErrors: 77, baseline: 70 });
    expect(threeDepots().facts).toEqual({ fair: 20, unlucky: 105 });
    expect(converge(ADDRESSES, FAIR_START).rounds).toBe(5);
    expect(converge(ADDRESSES, UNLUCKY_START).inertia).toBe(105);
  });

  it('match the table on cross-validation in the first lesson', () => {
    const { train, validation } = trainingRows(honestColumns, 80);
    expect([train.rows, validation.rows]).toEqual([1_280, 320]);
    const single = depthScores(train, validation);
    expect([4, 5, 6, 7, 8, 10].map((depth) => single[depth].validationAuc.toFixed(3))).toEqual(['0.664', '0.712', '0.697', '0.761', '0.729', '0.669']);
    const folds = foldScores(trainingRows(honestColumns, 100).train, [4, 5, 6, 7, 8, 10]);
    expect(folds.map(({ mean }) => mean.toFixed(3))).toEqual(['0.701', '0.731', '0.725', '0.718', '0.699', '0.675']);
  });

  it('repeat the bias and variance of the first lesson with fewer tables', () => {
    const probe = drawCustomers(300, 9_001);
    const [tenure, logins, , tickets, fee, yearly] = probe.columns;
    const truth = Array.from({ length: 300 }, (_, i) => chanceToLeave({ tenure: tenure[i], logins: logins[i], tickets: tickets[i], fee: fee[i], yearly: yearly[i] }));
    const trees = Array.from({ length: 40 }, (_, k) => growTree(takeColumns(drawCustomers(1_280, 20_000 + k), [0, 1, 2, 3, 4, 5, 6]), { maxDepth: Infinity }));
    const parts = (depth: number) => {
      let [bias, variance] = [0, 0];
      truth.forEach((chance, i) => {
        const said = trees.map((tree) => treeShare(tree, (c) => probe.columns[c][i], depth));
        const mean = said.reduce((a, b) => a + b, 0) / said.length;
        bias += (mean - chance) ** 2 / truth.length;
        variance += said.reduce((sum, value) => sum + (value - mean) ** 2, 0) / (said.length - 1) / truth.length;
      });
      return { bias, variance };
    };
    const [stump, middle, full] = [parts(1), parts(4), parts(Infinity)];
    expect(stump.bias).toBeCloseTo(0.047, 1);
    expect(stump.bias).toBeGreaterThan(3 * middle.bias);
    expect(full.variance).toBeGreaterThan(5 * middle.variance);
    expect(Math.abs(full.variance - 0.126)).toBeLessThan(0.01);
    expect(middle.bias + middle.variance).toBeLessThan(Math.min(stump.bias + stump.variance, full.bias + full.variance));
  }, 30_000);
});

describe('the model bench', () => {
  const at = (change: Partial<BenchState>): BenchState => trained({ ...benchTask.start(), ...change });

  it('can be finished by its own instructions', () => {
    const end = guided(benchTask);
    const [verdict] = end.opened;
    expect(Math.abs(verdict.test.value - verdict.later.value)).toBeLessThan(0.05);
  }, 60_000);

  it('starts with a model that is too good', () => {
    expect(currentScores(trained(benchTask.start()))?.validation.value).toBeGreaterThan(0.95);
    expect(benchTask.goals[0].done(trained(benchTask.start()))).toBe(false);
  });

  it('does not reward the leak, a small validation set or a model that is too simple', () => {
    const balance = benchTask.goals[3];
    const forest = { model: 'forest' as const, levels: { ...benchTask.start().levels, forest: 6 } };
    expect(balance.done(at({ ...forest, share: 75 }))).toBe(false);
    expect(balance.done(at({ ...forest, share: 90, columns: honestColumns }))).toBe(false);
    for (const model of ['logistic', 'tree', 'neighbours'] as const) {
      const state = at({ model, share: 75, columns: honestColumns });
      LEVELS[model].forEach((_, level) => expect(balance.done({ ...state, levels: { ...state.levels, [model]: level } }), `${model} ${level}`).toBe(false));
    }
    expect(balance.done(at({ ...forest, share: 75, columns: honestColumns }))).toBe(true);
  }, 60_000);

  it('shows that the random column is used in training and worth nothing in validation', () => {
    const fit = finish(startFit({ columns: honestColumns, share: 80, model: 'forest' }));
    const level = LEVELS.forest.indexOf(10);
    const column = honestColumns.indexOf(NOISE);
    const drops = finish(startShuffling(fit));
    expect(fit.gains(level)?.[column]).toBeCloseTo(0.17, 2);
    expect(Math.abs(drops[column][level])).toBeLessThan(0.01);
    expect(drops[honestColumns.indexOf('monthly_fee')][level]).toBeGreaterThan(0.05);
  }, 60_000);

  it('notices when one test set judges several models', () => {
    const forest = at({ model: 'forest', share: 75, columns: honestColumns, levels: { ...benchTask.start().levels, forest: 6 } });
    const last = benchTask.goals[4];
    const other = openTest({ ...forest, levels: { ...forest.levels, forest: 5 } });
    const both = openTest({ ...other, levels: forest.levels });
    expect(both.opened).toHaveLength(2);
    expect(bestOpened(both)).not.toBeNull();
    expect(last.done(both)).toBe(false);
    expect(openTest(both)).toBe(both);
    expect(last.done(openTest(newTestSet(both)))).toBe(true);
  }, 60_000);

  it('keeps its settings, and refuses what it does not know', () => {
    const state = { ...benchTask.start(), columns: honestColumns, share: 75, model: 'forest' as const };
    expect(benchKeep.unpack(JSON.parse(JSON.stringify(benchKeep.pack(state))))).toEqual(state);
    for (const raw of [null, 5, {}, { ...state, share: 3 }, { ...state, model: 'oracle' }, { ...state, levels: { tree: 99 } }, { ...state, opened: [{}] }]) expect(benchKeep.unpack(raw)).toBeNull();
  });
});

describe('the threshold desk', () => {
  it('can be finished by its own instructions', () => {
    guided(deskTask);
  });

  it('has scores that mean what they say', () => {
    // At the threshold that the costs ask for, the cost is as low as anywhere: the scores are calibrated.
    expect(thresholdAt(stepOf(10 / 210))).toBeCloseTo(10 / 210, 2);
    expect(outcomeOf(scoredTest().habit, stepOf(10 / 210), MONTHS.today).cost).toBeLessThan(TOLERANCE * cheapest(MONTHS.today).cost);
  });

  it('does not let an old setting win the next month', () => {
    const best = cheapest(MONTHS.today);
    const [, calls, wave, promise] = deskTask.goals;
    const state = (['calls', 'wave', 'promise'] as const).reduce((before, month) => moveTo(before, best, month), deskTask.start());
    expect(calls.done(state)).toBe(false);
    expect(wave.done(state)).toBe(false);
    expect(promise.done(state)).toBe(false);
  });

  it('lets no other score win than the right one', () => {
    expect(cheapest(MONTHS.today, ['device']).cost).toBeGreaterThan(TOLERANCE * cheapest(MONTHS.today).cost);
    expect(cheapest(MONTHS.calls).score).toBe('device');
    expect(cheapest(MONTHS.calls, ['habit']).cost).toBeGreaterThan(TOLERANCE * cheapest(MONTHS.calls).cost);
    expect(scoredTest().habit.rocAuc).toBeGreaterThan(scoredTest().device.rocAuc);
  });

  it('counts money by hand', () => {
    const state = moveTo(deskTask.start(), { step: stepOf(0.05) });
    const { tp, fp, fn, cost } = outcomeAt(state);
    expect(tp + fn).toBe(300);
    expect(cost).toBe(10 * fp + 200 * fn);
    expect(lowestSeen(state, 'today')).toBeLessThanOrEqual(cost);
  });

  it('keeps its seats, and refuses what it does not know', () => {
    const state = moveTo(deskTask.start(), { score: 'device', step: 40 }, 'wave');
    expect(deskKeep.unpack(JSON.parse(JSON.stringify(deskKeep.pack(state))))).toEqual(state);
    for (const raw of [null, {}, { ...state, at: 'never' }, { ...state, seats: {} }, { ...state, seats: { ...state.seats, today: { score: 'habit', step: -1 } } }]) expect(deskKeep.unpack(raw)).toBeNull();
  });
});

describe('the customer groups', () => {
  it('can be finished by its own instructions', () => {
    guided(groupTask);
  });

  it('never explains visits without scaling, however many groups there are', () => {
    for (const k of [2, 3, 4, 5]) expect(groupTask.goals[1].done(bestOfTen(groupTask.start(), false, k))).toBe(false);
  });

  it('accepts one number of groups only', () => {
    expect([2, 3, 4, 5].map((k) => groupTask.goals[2].done(bestOfTen(groupTask.start(), true, k)))).toEqual([false, false, true, false]);
    expect(everyK(true).map(({ inertia }) => inertia).every((value, i, all) => i === 0 || value < all[i - 1])).toBe(true);
  });

  it('lowers the inertia with every half round', () => {
    let state = setScaled(randomStart(groupTask.start(), 4), true);
    let before = Infinity;
    while (!state.settled) {
      state = halfRound(state);
      const { inertia } = reportOf(state);
      expect(inertia).toBeLessThanOrEqual(before + 1e-9);
      before = inertia;
    }
    expect(halfRound(state)).toBe(state);
  });

  it('starts afresh when a centre is moved, and keeps it on the plane', () => {
    const moved = moveCentre(playedOut(groupTask.start()), 0, { visits: -5, spend: 99_999 });
    expect(moved.settled).toBe(false);
    expect(moved.centres[0]).toEqual({ visits: 0, spend: 6_500 });
  });

  it('keeps its centres, and refuses what it does not know', () => {
    const state = playedOut(groupTask.start());
    const back = groupKeep.unpack(JSON.parse(JSON.stringify(groupKeep.pack(state))));
    expect(back?.groups).toEqual(state.groups);
    expect(back?.settled).toBe(true);
    for (const raw of [null, {}, { scaled: true, draw: 1, centres: [] }, { scaled: true, draw: 1, centres: [{ visits: 'x' }, { visits: 1, spend: 1 }] }]) expect(groupKeep.unpack(raw)).toBeNull();
  });
});

describe('the pumps', () => {
  const start = pumpTask.start();
  const tried = (change: Partial<Pipeline>): PumpState => {
    const pipeline = { ...START, ...change };
    return release({ ...start, ...pipeline, model: finish(startTraining(pipeline)) });
  };
  const without = (...names: PumpColumn[]) => PUMP_COLUMNS.filter((name) => !names.includes(name));
  const solved = (state: PumpState) => advance(pumpTask, FRESH, state).finished;

  it('begin with a splendid report and a useless model', () => {
    expect(advance(pumpTask, FRESH, start).reached).toEqual([]);
    expect(start.model?.validation.accuracy).toBeCloseTo(0.9975, 4);
    const [{ plant }] = start.releases;
    expect(plant.confusion.tp).toBe(0);
    expect(plant.confusion.fn).toBe(688);
    expect([...start.days].filter((day) => day === '2')).toHaveLength(688);
    expect(start.days).not.toMatch(/[13]/);
    expect(plant.averagePrecision).toBeLessThan(0.25);
    expect(plant.base).toBeCloseTo(0.14, 2);
  });

  it('are repaired by an honest join and a split by pump, with or without the columns that only name a pump', () => {
    expect(solved(tried({ join: 'past', split: 'pump' }))).toBe(true);
    expect(solved(tried({ join: 'past', split: 'pump', columns: without('altitude_m', 'running_hours') }))).toBe(true);
  }, 30_000);

  it('are not repaired by one half of the cure, or by throwing columns out', () => {
    const wrong: Partial<Pipeline>[] = [
      { join: 'past' },
      { split: 'pump' },
      { split: 'time' },
      { join: 'past', columns: without('altitude_m', 'running_hours') },
      { columns: without('repair_minutes') },
      { split: 'pump', columns: without('repair_minutes', 'vibration', 'motor_temp') },
      { join: 'past', split: 'pump', columns: ['pressure', 'altitude_m'] },
    ];
    for (const change of wrong) expect(solved(tried(change)), JSON.stringify(change)).toBe(false);
  }, 30_000);

  it('count only what is installed now', () => {
    const cured = tried({ join: 'past', split: 'pump' });
    expect(release(cured)).toBe(cured);
    expect(solved({ ...cured, split: 'rows' })).toBe(false);
    expect(release({ ...start, split: 'pump' }).releases).toHaveLength(1);
  });

  it('say something different about each way to fail, without naming the cause', () => {
    const last = (change: Partial<Pipeline>) => tried(change).releases.at(-1);
    const verdicts = [last({ split: 'pump' }), last({ join: 'past' }), last({ join: 'past', split: 'pump', columns: ['pressure', 'altitude_m'] }), last({ join: 'past', split: 'pump' })].map((entry) => entry && verdictOn(entry).en);
    expect(new Set(verdicts).size).toBe(4);
    expect(verdicts.join(' ')).not.toMatch(/repair_minutes|join/);
  }, 30_000);

  it('show both leaks to whoever looks', () => {
    const minutes = (join: Pipeline['join'], day: number) => aroundFailures('repair_minutes', join).find(([offset]) => offset === day)?.[1] ?? NaN;
    // The nearest order is there days before the failure it was written after; the last closed one is not.
    expect(minutes('nearest', -3)).toBeGreaterThan(100);
    expect(minutes('past', -3)).toBeLessThan(20);
    expect(minutes('past', 1)).toBeGreaterThan(100);
    expect(overlapOf('rows')).toMatchObject({ sharedPumps: 80, neighbours: 1_109, validationRows: 1_200 });
    expect(overlapOf('time')).toMatchObject({ sharedPumps: 80, neighbours: 0, trainDays: [1, 38], validationDays: [46, 60] });
    expect(overlapOf('pump')).toMatchObject({ sharedPumps: 0, neighbours: 0, trainPumps: 60, validationPumps: 20 });
    const drops = finish(startColumnCheck(finish(startTraining(START))));
    expect(Math.max(...drops)).toBe(drops[PUMP_COLUMNS.indexOf('repair_minutes')]);
    expect(labelCorrelations(START)[PUMP_COLUMNS.indexOf('repair_minutes')]).toBeGreaterThan(0.5);
  }, 30_000);

  it('get only what is known on the morning at the new plant', () => {
    const [since, minutes] = (['days_since_repair', 'repair_minutes'] as const).map((name) => bothSites().fresh.tables.past.columns[PUMP_COLUMNS.indexOf(name)]);
    // An order is known from the day after the repair, for a week.
    minutes.forEach((value, row) => value > 0 && expect(since[row] >= 1 && since[row] <= 7).toBe(true));
    const model = finish(startTraining({ ...START, join: 'past', split: 'pump' }));
    expect(atNewPlant(model).rows).toBe(4_800);
    const { train, validation } = splitRows(bothSites().old, 'rows');
    expect(new Set([...train, ...validation]).size).toBe(4_800);
  });

  it('keep the pipeline and the installations, and refuse what they do not know', () => {
    const state = tried({ join: 'past' });
    const back = pumpKeep.unpack(JSON.parse(JSON.stringify(pumpKeep.pack(state))));
    expect(back).toEqual({ ...state, model: null });
    expect(state.releases.map((entry) => [honest(entry), useful(entry)])).toEqual([[false, false], [false, true]]);
    for (const raw of [null, {}, { ...state, columns: ['price'] }, { ...state, split: 'luck' }, { ...state, days: '012' }, { ...state, releases: [{ key: 'x', promised: 2 }] }]) expect(pumpKeep.unpack(raw)).toBeNull();
  });
});
