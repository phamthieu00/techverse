import { fitScaler, scale, type Scaler, type Table } from './table';

/** k-nearest neighbours: no training beyond remembering the rows, and all the work when a question comes. */
export interface Neighbours {
  scaler: Scaler;
  /** Scaled values, row after row. */
  points: Float64Array;
  y: Uint8Array;
  width: number;
}

export function rememberRows(table: Table): Neighbours {
  const scaler = fitScaler(table.columns);
  const scaled = scale(table.columns, scaler);
  const width = scaled.length;
  const points = new Float64Array(table.rows * width);
  scaled.forEach((column, c) => column.forEach((value, row) => (points[row * width + c] = value)));
  return { scaler, points, y: table.y, width };
}

/** The share of ones among the k nearest rows, for several k at once. `ks` must rise. */
export function neighbourShares({ scaler, points, y, width }: Neighbours, valueOf: (column: number) => number, ks: readonly number[]): number[] {
  const most = Math.min(ks[ks.length - 1], y.length);
  const asked = Array.from({ length: width }, (_, c) => (valueOf(c) - scaler.mean[c]) / scaler.deviation[c]);
  // The nearest rows so far, sorted by distance. Most rows are farther than the last one and are skipped at once.
  const distance = new Float64Array(most).fill(Infinity);
  const label = new Uint8Array(most);
  for (let row = 0, at = 0; row < y.length; row++, at += width) {
    let sum = 0;
    for (let c = 0; c < width; c++) {
      const gap = points[at + c] - asked[c];
      sum += gap * gap;
    }
    if (sum >= distance[most - 1]) continue;
    let place = most - 1;
    while (place > 0 && distance[place - 1] > sum) {
      distance[place] = distance[place - 1];
      label[place] = label[place - 1];
      place--;
    }
    distance[place] = sum;
    label[place] = y[row];
  }
  const shares: number[] = [];
  let ones = 0;
  let seen = 0;
  for (const k of ks) {
    const upTo = Math.min(k, most);
    while (seen < upTo) ones += label[seen++];
    shares.push(ones / upTo);
  }
  return shares;
}
