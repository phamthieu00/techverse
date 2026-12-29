import { fitScaler, scale, sigmoid, type Scaler } from './table';

/** Logistic regression with an L2 penalty, solved by Newton's method. The intercept is not penalised. */
export interface Logistic {
  scaler: Scaler;
  intercept: number;
  /** One weight per scaled column, so their sizes can be compared. */
  weights: number[];
}

/** Solves A·x = b for a small symmetric positive definite matrix (Cholesky). */
function solve(matrix: number[][], target: number[]): number[] {
  const n = target.length;
  const lower = matrix.map((row) => row.map(() => 0));
  for (let i = 0; i < n; i++) {
    for (let j = 0; j <= i; j++) {
      let sum = matrix[i][j];
      for (let k = 0; k < j; k++) sum -= lower[i][k] * lower[j][k];
      lower[i][j] = i === j ? Math.sqrt(Math.max(sum, 1e-12)) : sum / lower[j][j];
    }
  }
  const half: number[] = [];
  for (let i = 0; i < n; i++) half.push((target[i] - half.reduce((sum, value, k) => sum + lower[i][k] * value, 0)) / lower[i][i]);
  const result = new Array<number>(n).fill(0);
  for (let i = n - 1; i >= 0; i--) {
    let sum = half[i];
    for (let k = i + 1; k < n; k++) sum -= lower[k][i] * result[k];
    result[i] = sum / lower[i][i];
  }
  return result;
}

export function fitLogistic(columns: readonly Float64Array[], y: Uint8Array, penalty: number): Logistic {
  const scaler = fitScaler(columns);
  const scaled = scale(columns, scaler);
  const size = columns.length + 1;
  let beta = new Array<number>(size).fill(0);
  const row = new Array<number>(size).fill(1);
  for (let round = 0; round < 25; round++) {
    const gradient = beta.map((value, j) => (j === 0 ? 0 : -penalty * value));
    const hessian = beta.map((_, i) => beta.map((__, j) => (i === j ? (i === 0 ? 1e-9 : penalty) : 0)));
    for (let i = 0; i < y.length; i++) {
      let z = beta[0];
      for (let j = 1; j < size; j++) {
        row[j] = scaled[j - 1][i];
        z += beta[j] * row[j];
      }
      const p = sigmoid(z);
      const curve = Math.max(p * (1 - p), 1e-9);
      for (let j = 0; j < size; j++) {
        gradient[j] += (y[i] - p) * row[j];
        for (let k = 0; k <= j; k++) hessian[j][k] += curve * row[j] * row[k];
      }
    }
    const step = solve(hessian, gradient);
    // On data that a line separates perfectly the weights would run away; a bounded step keeps them finite.
    const largest = Math.max(...step.map(Math.abs));
    const damp = largest > 4 ? 4 / largest : 1;
    beta = beta.map((value, j) => value + damp * step[j]);
    if (largest < 1e-8) break;
  }
  return { scaler, intercept: beta[0], weights: beta.slice(1) };
}

export function logisticShare({ scaler, intercept, weights }: Logistic, valueOf: (column: number) => number): number {
  let z = intercept;
  for (let c = 0; c < weights.length; c++) z += (weights[c] * (valueOf(c) - scaler.mean[c])) / scaler.deviation[c];
  return sigmoid(z);
}
