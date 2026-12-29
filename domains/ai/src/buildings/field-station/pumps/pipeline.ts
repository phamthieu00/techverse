import { random } from '../../../bench';
import { jobOf, type Job } from '../engine/job';
import { accuracy, averagePrecision, confusionAt, correlation, type Confusion } from '../engine/metrics';
import { shareOf, takeColumns, takeRows, type Table } from '../engine/table';
import { forestTree, sortedRows, treeShare, type TreeNode } from '../engine/tree';
import { drawSite, HORIZON, PUMP_COLUMNS, type Join, type PumpColumn, type Site } from './world';

/** The learner's pipeline: which columns, how repairs are joined, how rows are split, then a forest. */

export const SPLITS = ['rows', 'time', 'pump'] as const;
export type SplitWay = (typeof SPLITS)[number];

export interface Pipeline {
  columns: readonly PumpColumn[];
  join: Join;
  split: SplitWay;
}

export const pipelineKey = ({ columns, join, split }: Pipeline) => `${join}|${split}|${columns.join()}`;

export const PUMPS = 80;
export const DAYS = 60;
export const VALIDATION_PUMPS = PUMPS / 4;
/** A split by time trains on the days before the first of these and validates from the second on. The gap is as long as the label looks ahead. */
export const TIME_CUT = { trainUntil: 45 - HORIZON, validateFrom: 45 };
const TREES = 40;
const DEEPEST = 24;
const SHUFFLES = 3;

let sites: { old: Site; fresh: Site } | null = null;

/** The old plant trains and validates. At the new plant, higher up and with younger pumps, every morning brings only what is known by then. */
export function bothSites(): { old: Site; fresh: Site } {
  sites ??= {
    old: drawSite({ pumps: PUMPS, days: DAYS, seed: 12, altitude: 120, hours: 2_000 }),
    fresh: drawSite({ pumps: PUMPS, days: DAYS, seed: 112, altitude: 540, hours: 300 }),
  };
  return sites;
}

export interface Parts {
  train: number[];
  validation: number[];
}

export function splitRows({ rows }: Site, way: SplitWay): Parts {
  const all = rows.map((_, row) => row);
  if (way === 'time') return { train: all.filter((row) => rows[row].day < TIME_CUT.trainUntil), validation: all.filter((row) => rows[row].day >= TIME_CUT.validateFrom) };
  const source = random(5);
  if (way === 'rows') {
    const mixed = source.shuffle(all);
    const cut = Math.round(mixed.length * 0.75);
    return { train: mixed.slice(0, cut), validation: mixed.slice(cut) };
  }
  const held = new Set(source.shuffle(Array.from({ length: PUMPS }, (_, pump) => pump)).slice(0, VALIDATION_PUMPS));
  return { train: all.filter((row) => !held.has(rows[row].pump)), validation: all.filter((row) => held.has(rows[row].pump)) };
}

const only = (table: Table, columns: readonly PumpColumn[]) => takeColumns(table, columns.map((name) => PUMP_COLUMNS.indexOf(name)));

export interface Report {
  rows: number;
  /** Share of rows with a failure ahead: what average precision a coin would get. */
  base: number;
  confusion: Confusion;
  accuracy: number;
  averagePrecision: number;
}

function reportOf(scores: Float64Array, y: Uint8Array): Report {
  const confusion = confusionAt(scores, y, 0.5);
  return { rows: y.length, base: shareOf(y), confusion, accuracy: accuracy(confusion), averagePrecision: averagePrecision(scores, y) };
}

export interface PumpModel {
  pipeline: Pipeline;
  key: string;
  trees: TreeNode[];
  validation: Report;
}

function scoresOf(trees: readonly TreeNode[], table: Table): Float64Array {
  return Float64Array.from({ length: table.rows }, (_, row) => trees.reduce((sum, tree) => sum + treeShare(tree, (column) => table.columns[column][row]), 0) / trees.length);
}

export function startTraining(pipeline: Pipeline): Job<PumpModel> {
  const { old } = bothSites();
  const table = only(old.tables[pipeline.join], pipeline.columns);
  const parts = splitRows(old, pipeline.split);
  const train = takeRows(table, parts.train);
  const validation = takeRows(table, parts.validation);
  const order = sortedRows(train.columns);
  const source = random(9);
  const trees: TreeNode[] = [];
  const key = pipelineKey(pipeline);
  return jobOf(
    key,
    TREES,
    () => trees.push(forestTree(train, source, order, DEEPEST)),
    () => ({ pipeline, key, trees, validation: reportOf(scoresOf(trees, validation), validation.y) }),
  );
}

/** The model at work: another plant, and every column as it stood on the morning of the prediction. */
export function atNewPlant({ pipeline, trees }: PumpModel): Report {
  const table = only(bothSites().fresh.tables.past, pipeline.columns);
  return reportOf(scoresOf(trees, table), table.y);
}

/** One digit per pump and day at the new plant, pumps ordered by their first failure: 0 quiet and rightly so, 1 caught, 2 missed, 3 false alarm. */
export function plantDays({ pipeline, trees }: PumpModel): string {
  const { rows, tables } = bothSites().fresh;
  const { y } = tables.past;
  const scores = scoresOf(trees, only(tables.past, pipeline.columns));
  return Array.from({ length: PUMPS }, (_, pump) => pump * DAYS)
    .sort((a, b) => rows[a].ahead - rows[b].ahead || a - b)
    .flatMap((first) => Array.from({ length: DAYS }, (_, day) => (scores[first + day] >= 0.5 ? (y[first + day] ? 1 : 3) : y[first + day] ? 2 : 0)))
    .join('');
}

/** What the validation score loses when one column is shuffled, mean of three shuffles. */
export function startColumnCheck({ pipeline, key, trees, validation }: PumpModel): Job<number[]> {
  const { old } = bothSites();
  const table = takeRows(only(old.tables[pipeline.join], pipeline.columns), splitRows(old, pipeline.split).validation);
  const source = random(31);
  const drops = pipeline.columns.map(() => 0);
  return jobOf(
    `${key}|columns`,
    drops.length * SHUFFLES,
    (index) => {
      const column = Math.floor(index / SHUFFLES);
      const columns = table.columns.map((values, c) => (c === column ? Float64Array.from(source.shuffle([...values])) : values));
      drops[column] += (validation.averagePrecision - averagePrecision(scoresOf(trees, { ...table, columns }), table.y)) / SHUFFLES;
    },
    () => drops,
  );
}

/** Correlation of every chosen column with the label, over all rows of the old plant. */
export function labelCorrelations({ columns, join }: Pipeline): number[] {
  const table = only(bothSites().old.tables[join], columns);
  return table.columns.map((column) => correlation(column, table.y));
}

export const AROUND = { from: -16, to: 10 };

/** Mean of a column by day, counted from a failure: negative days lie before it. */
export function aroundFailures(column: PumpColumn, join: Join): [number, number][] {
  const { rows, tables } = bothSites().old;
  const values = tables[join].columns[PUMP_COLUMNS.indexOf(column)];
  const failures = rows.filter((row) => row.ahead === 0);
  return Array.from({ length: AROUND.to - AROUND.from + 1 }, (_, i) => {
    const offset = AROUND.from + i;
    const found = failures.filter(({ day }) => day + offset >= 0 && day + offset < DAYS).map(({ pump, day }) => values[pump * DAYS + day + offset]);
    return [offset, found.reduce((a, b) => a + b, 0) / found.length];
  });
}

export interface Overlap {
  trainPumps: number;
  validationPumps: number;
  sharedPumps: number;
  /** Validation rows whose own pump has a training row at most one day away. */
  neighbours: number;
  validationRows: number;
  trainDays: [number, number];
  validationDays: [number, number];
}

export function overlapOf(way: SplitWay): Overlap {
  const { old } = bothSites();
  const { train, validation } = splitRows(old, way);
  const pumps = (part: number[]) => new Set(part.map((row) => old.rows[row].pump));
  const days = (part: number[]): [number, number] => {
    const list = part.map((row) => old.rows[row].day);
    return [Math.min(...list) + 1, Math.max(...list) + 1];
  };
  const trained = new Set(train);
  const near = (row: number) => [row - 1, row + 1].some((other) => trained.has(other) && old.rows[other].pump === old.rows[row].pump);
  const [trainPumps, validationPumps] = [pumps(train), pumps(validation)];
  return {
    trainPumps: trainPumps.size,
    validationPumps: validationPumps.size,
    sharedPumps: [...validationPumps].filter((pump) => trainPumps.has(pump)).length,
    neighbours: validation.filter(near).length,
    validationRows: validation.length,
    trainDays: days(train),
    validationDays: days(validation),
  };
}
