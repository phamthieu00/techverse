import type { CustomerColumn } from '../engine/customers';
import { jobOf, type Job } from '../engine/job';
import { median } from '../engine/table';
import { trainingRows } from './data';
import type { Fit } from './fit';

/** What a model answers all over the plane of two columns, while every other column stands at its median. */

export const SIDE = 36;
/** Yes-or-no columns make a map of two stripes, so they are not offered as an axis. */
export const AXES: readonly CustomerColumn[] = ['logins_30d', 'monthly_fee', 'tenure_months', 'days_since_login', 'tickets_90d', 'account_no_end', 'win_back_emails'];

export interface ModelMap {
  key: string;
  across: { from: number; to: number };
  up: { from: number; to: number };
  /** One picture per level of complexity, row by row from the top. */
  pictures: Float32Array[];
  /** Some training customers, placed from 0 to 1. */
  customers: { x: number; y: number; left: boolean }[];
}

/** From the lowest value to the one that 98 of 100 customers stay below, so that a few extremes do not squeeze the rest. */
function rangeOf(column: Float64Array): { from: number; to: number } {
  const sorted = Float64Array.from(column).sort();
  const [from, to] = [sorted[0], sorted[Math.floor(sorted.length * 0.98)]];
  return { from, to: to > from ? to : from + 1 };
}

export const mapKey = (fit: string, across: CustomerColumn, up: CustomerColumn) => `${fit}|${across}|${up}`;

export function startMap(fit: Fit, across: CustomerColumn, up: CustomerColumn): Job<ModelMap> {
  const { columns, share } = fit.setup;
  const { train } = trainingRows(columns, share);
  const usual = train.columns.map((column) => median(column));
  const [a, u] = [columns.indexOf(across), columns.indexOf(up)];
  const [acrossRange, upRange] = [rangeOf(train.columns[a]), rangeOf(train.columns[u])];
  const place = ({ from, to }: { from: number; to: number }, value: number) => (value - from) / (to - from);
  const pictures = fit.validation.map(() => new Float32Array(SIDE * SIDE));
  const customers = Array.from({ length: Math.min(220, train.rows) }, (_, row) => ({
    x: place(acrossRange, train.columns[a][row]),
    y: place(upRange, train.columns[u][row]),
    left: train.y[row] === 1,
  })).filter(({ x, y }) => x <= 1 && y <= 1);
  const key = mapKey(fit.key, across, up);
  return jobOf(
    key,
    SIDE,
    (line) => {
      const values = [...usual];
      values[u] = upRange.to - ((line + 0.5) / SIDE) * (upRange.to - upRange.from);
      for (let x = 0; x < SIDE; x++) {
        values[a] = acrossRange.from + ((x + 0.5) / SIDE) * (acrossRange.to - acrossRange.from);
        fit.ask((column) => values[column]).forEach((chance, level) => (pictures[level][line * SIDE + x] = chance));
      }
    },
    () => ({ key, across: acrossRange, up: upRange, pictures, customers }),
  );
}
