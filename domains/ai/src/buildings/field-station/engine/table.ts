/** A table for learning: one array of numbers per column, and a label of 0 or 1 for each row. */
export interface Table {
  columns: readonly Float64Array[];
  y: Uint8Array;
  rows: number;
}

export function takeRows(table: Table, rows: ArrayLike<number>): Table {
  const pick = <T extends Float64Array | Uint8Array>(from: T, into: T): T => {
    for (let i = 0; i < rows.length; i++) into[i] = from[rows[i]];
    return into;
  };
  return {
    columns: table.columns.map((column) => pick(column, new Float64Array(rows.length))),
    y: pick(table.y, new Uint8Array(rows.length)),
    rows: rows.length,
  };
}

export function takeColumns(table: Table, columns: readonly number[]): Table {
  return { ...table, columns: columns.map((index) => table.columns[index]) };
}

export function shareOf(y: ArrayLike<number>): number {
  let sum = 0;
  for (let i = 0; i < y.length; i++) sum += y[i];
  return y.length === 0 ? 0 : sum / y.length;
}

export function median(values: ArrayLike<number>): number {
  const sorted = Float64Array.from(values).sort();
  const middle = sorted.length >> 1;
  return sorted.length % 2 === 1 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

/** Mean and deviation of each column. Learned on the training rows only, then applied to every other row. */
export interface Scaler {
  mean: number[];
  deviation: number[];
}

export function fitScaler(columns: readonly Float64Array[]): Scaler {
  const mean = columns.map((column) => column.reduce((a, b) => a + b, 0) / column.length);
  const deviation = columns.map((column, c) => {
    const spread = Math.sqrt(column.reduce((sum, value) => sum + (value - mean[c]) ** 2, 0) / column.length);
    // A constant column says nothing; dividing by 1 leaves it at zero.
    return spread > 0 ? spread : 1;
  });
  return { mean, deviation };
}

export function scale(columns: readonly Float64Array[], { mean, deviation }: Scaler): Float64Array[] {
  return columns.map((column, c) => column.map((value) => (value - mean[c]) / deviation[c]));
}

export function sigmoid(z: number): number {
  return 1 / (1 + Math.exp(-z));
}
