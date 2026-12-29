import { random } from '../../../bench';
import type { CustomerColumn } from '../engine/customers';
import { jobOf, type Job } from '../engine/job';
import { fitLogistic, logisticShare, type Logistic } from '../engine/linear';
import { rocAuc, type Auc } from '../engine/metrics';
import { neighbourShares, rememberRows } from '../engine/neighbours';
import type { Table } from '../engine/table';
import { addGains, forestTree, growTree, sortedRows, type TreeNode } from '../engine/tree';
import { laterRows, testRows, trainingRows } from './data';

/** Trains one family of models at every complexity at once, so that moving the complexity slider costs nothing. */

export const MODELS = ['logistic', 'neighbours', 'tree', 'forest'] as const;
export type ModelId = (typeof MODELS)[number];

/** From the most rigid setting to the most flexible one: penalty, neighbours, depth, depth. */
export const LEVELS: Record<ModelId, readonly number[]> = {
  logistic: [3000, 1000, 300, 100, 30, 10, 1, 0.1],
  neighbours: [201, 141, 101, 71, 45, 25, 15, 7, 3, 1],
  tree: [1, 2, 3, 4, 5, 6, 8, 10, 14, 20],
  forest: [1, 2, 3, 4, 5, 6, 8, 10, 14, 20],
};
export const TREES = 60;
const ROWS_PER_STEP = 40;
const SHUFFLES = 3;

export interface Setup {
  columns: readonly CustomerColumn[];
  /** Percent of the rows outside the test set that train the model; the others validate it. */
  share: number;
  model: ModelId;
}

export const setupKey = ({ columns, share, model }: Setup) => `${model}|${share}|${columns.join()}`;

type ValueOf = (column: number) => number;

export interface Fit {
  setup: Setup;
  key: string;
  train: Auc[];
  validation: Auc[];
  /** Chance to leave for one customer, at every level of complexity. */
  ask(valueOf: ValueOf): number[];
  /** Share of the impurity each column removed while the trees grew; null for models without trees. */
  gains(level: number): number[] | null;
}

/** Scores for a table: one list per level. */
export function scoresOf(ask: Fit['ask'], rows: Table, levels: number): Float64Array[] {
  const scores = Array.from({ length: levels }, () => new Float64Array(rows.rows));
  fillScores(ask, rows, scores, 0, rows.rows);
  return scores;
}

function fillScores(ask: Fit['ask'], rows: Table, into: Float64Array[], from: number, to: number): void {
  for (let row = from; row < Math.min(to, rows.rows); row++) {
    ask((column) => rows.columns[column][row]).forEach((score, level) => (into[level][row] = score));
  }
}

/** What one tree says at each depth: the same tree, read as if it had stopped growing earlier. */
function addTree(tree: TreeNode, valueOf: ValueOf, depths: readonly number[], add: (level: number, share: number) => void): void {
  let node = tree;
  for (let level = 0; level < depths.length; level++) {
    while (node.left && node.right && node.depth < depths[level]) node = valueOf(node.column) <= node.threshold ? node.left : node.right;
    add(level, node.share);
  }
}

export function startFit(setup: Setup): Job<Fit> {
  const levels = LEVELS[setup.model];
  const { train, validation } = trainingRows(setup.columns, setup.share);
  const parts = [train, validation].map((rows) => ({ rows, scores: levels.map(() => new Float64Array(rows.rows)) }));
  const key = setupKey(setup);
  const start = (total: number, step: (index: number) => void, model: Pick<Fit, 'ask'> & Partial<Fit>) =>
    jobOf<Fit>(key, total, step, () => {
      const [trained, validated] = parts.map(({ rows, scores }) => scores.map((list) => rocAuc(list, rows.y)));
      return { setup, key, gains: () => null, ...model, train: trained, validation: validated };
    });

  if (setup.model === 'logistic') {
    const fitted: Logistic[] = [];
    return start(
      levels.length,
      (level) => {
        const model = fitLogistic(train.columns, train.y, levels[level]);
        fitted.push(model);
        for (const { rows, scores } of parts) {
          for (let row = 0; row < rows.rows; row++) scores[level][row] = logisticShare(model, (column) => rows.columns[column][row]);
        }
      },
      { ask: (valueOf) => fitted.map((model) => logisticShare(model, valueOf)) },
    );
  }

  if (setup.model === 'neighbours') {
    const memory = rememberRows(train);
    const rising = levels.toReversed();
    const ask = (valueOf: ValueOf) => neighbourShares(memory, valueOf, rising).reverse();
    const pieces = parts.flatMap((part) => Array.from({ length: Math.ceil(part.rows.rows / ROWS_PER_STEP) }, (_, i) => ({ ...part, from: i * ROWS_PER_STEP })));
    return start(pieces.length, (index) => fillScores(ask, pieces[index].rows, pieces[index].scores, pieces[index].from, pieces[index].from + ROWS_PER_STEP), { ask });
  }

  const trees: TreeNode[] = [];
  const source = random(9);
  const order = sortedRows(train.columns);
  const deepest = levels[levels.length - 1];
  return start(
    setup.model === 'tree' ? 1 : TREES,
    () => {
      const tree = setup.model === 'tree' ? growTree(train, { maxDepth: deepest, order }) : forestTree(train, source, order, deepest);
      trees.push(tree);
      // Sums rank the customers exactly like means, so the division can wait until somebody asks for a chance.
      for (const { rows, scores } of parts) {
        for (let row = 0; row < rows.rows; row++) addTree(tree, (column) => rows.columns[column][row], levels, (level, share) => (scores[level][row] += share));
      }
    },
    {
      ask: (valueOf) => {
        const sums = levels.map(() => 0);
        for (const tree of trees) addTree(tree, valueOf, levels, (level, share) => (sums[level] += share));
        return sums.map((sum) => sum / trees.length);
      },
      gains: (level) => {
        const total = trees.reduce((sum, tree) => addGains(tree, sum, levels[level]), setup.columns.map(() => 0));
        const whole = total.reduce((a, b) => a + b, 0);
        return total.map((gain) => (whole > 0 ? gain / whole : 0));
      },
    },
  );
}

/** For every column and level, how much validation AUC is lost when that column is shuffled. The mean of three shuffles. */
export function startShuffling(fit: Fit): Job<number[][]> {
  const { validation } = trainingRows(fit.setup.columns, fit.setup.share);
  const levels = fit.validation.length;
  const source = random(31);
  const pieces = Math.ceil(validation.rows / ROWS_PER_STEP);
  const drops = fit.setup.columns.map(() => new Array<number>(levels).fill(0));
  let scores: Float64Array[] = [];
  let shuffled = validation;
  return jobOf(
    `${fit.key}|shuffled`,
    drops.length * SHUFFLES * pieces,
    (index) => {
      const piece = index % pieces;
      const column = Math.floor(index / pieces / SHUFFLES);
      if (piece === 0) {
        scores = Array.from({ length: levels }, () => new Float64Array(validation.rows));
        shuffled = { ...validation, columns: validation.columns.map((values, c) => (c === column ? Float64Array.from(source.shuffle([...values])) : values)) };
      }
      fillScores(fit.ask, shuffled, scores, piece * ROWS_PER_STEP, (piece + 1) * ROWS_PER_STEP);
      if (piece === pieces - 1) scores.forEach((list, level) => (drops[column][level] += (fit.validation[level].value - rocAuc(list, validation.y).value) / SHUFFLES));
    },
    () => drops,
  );
}

export interface Verdict {
  test: Auc;
  /** The same model on 4,000 customers nobody has looked at. */
  later: Auc;
}

export function judge(fit: Fit, level: number, testNumber: number): Verdict {
  const levels = fit.validation.length;
  const [test, later] = [testRows(fit.setup.columns, testNumber), laterRows(fit.setup.columns)].map((rows) => rocAuc(scoresOf(fit.ask, rows, levels)[level], rows.y));
  return { test, later };
}
