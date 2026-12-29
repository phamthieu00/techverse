import type { Random } from '../../../bench';
import type { Table } from './table';

/** Classification trees in the manner of CART: binary splits, chosen greedily by Gini impurity. */

export interface TreeNode {
  /** Column of the question "is the value at most the threshold?"; -1 in a leaf. */
  column: number;
  threshold: number;
  /** Yes goes left, no goes right. */
  left: TreeNode | null;
  right: TreeNode | null;
  /** Rows that ended here in training, counted with their weights. */
  rows: number;
  /** Share of ones among them: the answer, should the tree stop here. */
  share: number;
  depth: number;
  /** How much the split lowers the impurity, times the rows it applies to. */
  gain: number;
}

export interface TreeOptions {
  maxDepth: number;
  /** No split may leave fewer rows than this on one side. */
  minLeaf?: number;
  /** Look at this many randomly chosen columns at each split, as a random forest does. */
  tryColumns?: number;
  random?: Random;
  /** How often each row counts; a bootstrap sample counts some rows twice and some not at all. */
  weights?: ArrayLike<number>;
  /** Row numbers sorted by each column, if the caller has them already. */
  order?: readonly Int32Array[];
}

/** 1 − p² − (1 − p)²: the chance that two rows drawn from the group (with replacement) have different labels. */
export function gini(share: number): number {
  return 2 * share * (1 - share);
}

export interface Split {
  threshold: number;
  left: { rows: number; ones: number };
  right: { rows: number; ones: number };
  /** Impurity left over after the split, weighted by the size of the two sides. */
  impurity: number;
}

/** Row numbers sorted by value, one list per column. */
export function sortedRows(columns: readonly Float64Array[]): Int32Array[] {
  return columns.map((column) => Int32Array.from(column, (_, i) => i).sort((a, b) => column[a] - column[b] || a - b));
}

/** Every place where a column could be cut, with what each cut is worth. For lessons; the tree itself keeps only the best one. */
export function allSplits(column: Float64Array, y: ArrayLike<number>): Split[] {
  const [order] = sortedRows([column]);
  const splits: Split[] = [];
  let ones = 0;
  const total = order.reduce((sum, row) => sum + y[row], 0);
  for (let i = 0; i < order.length - 1; i++) {
    ones += y[order[i]];
    const [here, next] = [column[order[i]], column[order[i + 1]]];
    if (here === next) continue;
    const left = { rows: i + 1, ones };
    const right = { rows: order.length - i - 1, ones: total - ones };
    splits.push({ threshold: (here + next) / 2, left, right, impurity: (left.rows * gini(left.ones / left.rows) + right.rows * gini(right.ones / right.rows)) / order.length });
  }
  return splits;
}

interface Best {
  column: number;
  threshold: number;
  /** Position of the last row that goes left. */
  at: number;
  impurity: number;
}

export function growTree(table: Table, options: TreeOptions): TreeNode {
  const { columns, y } = table;
  const { maxDepth, minLeaf = 1, tryColumns = columns.length, random, weights } = options;
  const weightOf = (row: number) => (weights ? weights[row] : 1);
  // Each column keeps its own sorted list of the rows, and every node owns the same stretch in all of them.
  const orders = (options.order ?? sortedRows(columns)).map((order) => order.filter((row) => weightOf(row) > 0));
  const buffer = new Int32Array(orders[0]?.length ?? 0);
  const goesLeft = new Uint8Array(table.rows);

  const bestSplit = (start: number, end: number, rows: number, ones: number): Best | null => {
    let best: Best | null = null;
    const before = rows * gini(ones / rows);
    const candidates = random && tryColumns < columns.length ? random.shuffle(columns.map((_, c) => c)) : columns.map((_, c) => c);
    let looked = 0;
    for (const c of candidates) {
      // Like scikit-learn, go on looking past the limit until at least one column can be split at all.
      if (looked >= tryColumns && best) break;
      looked++;
      const column = columns[c];
      const order = orders[c];
      let leftRows = 0;
      let leftOnes = 0;
      for (let i = start; i < end - 1; i++) {
        const row = order[i];
        const weight = weightOf(row);
        leftRows += weight;
        leftOnes += weight * y[row];
        const value = column[row];
        const next = column[order[i + 1]];
        if (value === next || leftRows < minLeaf || rows - leftRows < minLeaf) continue;
        const rightRows = rows - leftRows;
        const impurity = leftRows * gini(leftOnes / leftRows) + rightRows * gini((ones - leftOnes) / rightRows);
        if (impurity < (best?.impurity ?? before) - 1e-9) best = { column: c, threshold: (value + next) / 2, at: i, impurity };
      }
    }
    return best;
  };

  const grow = (start: number, end: number, depth: number): TreeNode => {
    let rows = 0;
    let ones = 0;
    for (let i = start; i < end; i++) {
      const row = orders[0][i];
      rows += weightOf(row);
      ones += weightOf(row) * y[row];
    }
    const node: TreeNode = { column: -1, threshold: 0, left: null, right: null, rows, share: rows === 0 ? 0 : ones / rows, depth, gain: 0 };
    if (depth >= maxDepth || ones === 0 || ones === rows) return node;
    const best = bestSplit(start, end, rows, ones);
    if (!best) return node;
    for (let i = start; i < end; i++) goesLeft[orders[best.column][i]] = i <= best.at ? 1 : 0;
    const middle = best.at + 1;
    for (const order of orders) {
      let left = start;
      let right = 0;
      for (let i = start; i < end; i++) {
        const row = order[i];
        if (goesLeft[row]) order[left++] = row;
        else buffer[right++] = row;
      }
      order.set(buffer.subarray(0, right), left);
    }
    node.column = best.column;
    node.threshold = best.threshold;
    node.gain = rows * gini(node.share) - best.impurity;
    node.left = grow(start, middle, depth + 1);
    node.right = grow(middle, end, depth + 1);
    return node;
  };
  return grow(0, orders[0]?.length ?? 0, 0);
}

/** The share of ones in the leaf a row falls into. `maxDepth` reads the same tree as if it had stopped growing earlier. */
export function treeShare(node: TreeNode, valueOf: (column: number) => number, maxDepth = Infinity): number {
  let at = node;
  while (at.left && at.right && at.depth < maxDepth) at = valueOf(at.column) <= at.threshold ? at.left : at.right;
  return at.share;
}

export function countLeaves(node: TreeNode, maxDepth = Infinity): number {
  return node.left && node.right && node.depth < maxDepth ? countLeaves(node.left, maxDepth) + countLeaves(node.right, maxDepth) : 1;
}

export function depthOf(node: TreeNode): number {
  return node.left && node.right ? Math.max(depthOf(node.left), depthOf(node.right)) : node.depth;
}

/** Adds up what each column's splits gained: the importance most libraries show first, with all its bias. */
export function addGains(node: TreeNode, gains: number[], maxDepth = Infinity): number[] {
  if (node.left && node.right && node.depth < maxDepth) {
    gains[node.column] += node.gain;
    addGains(node.left, gains, maxDepth);
    addGains(node.right, gains, maxDepth);
  }
  return gains;
}

/** One tree of a random forest: rows drawn with replacement, and a few random columns at each split. */
export function forestTree(table: Table, random: Random, order: readonly Int32Array[], maxDepth: number, minLeaf = 1): TreeNode {
  const weights = new Uint8Array(table.rows);
  for (let i = 0; i < table.rows; i++) weights[random.int(table.rows)]++;
  return growTree(table, { maxDepth, minLeaf, weights, order, random, tryColumns: Math.max(1, Math.round(Math.sqrt(table.columns.length))) });
}
