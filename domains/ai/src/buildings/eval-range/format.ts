import { percent } from '../llm-core/model';
import type { Interval } from './stats';

/** How this building prints numbers. Panels and commands use a decimal point; Vietnamese prose uses a comma. */

export const pct = (value: number, digits = 1) => percent(value, digits);

/** The same number for Vietnamese prose: `82.5%` becomes `82,5%`. */
export const comma = (text: string) => text.replaceAll('.', ',');

export const range = ({ low, high }: Interval, digits = 1) => `${pct(low, digits)}–${pct(high, digits)}`;

/** `0.51`, `0.031`, `<0.001`. */
export const pValue = (p: number) => (p < 0.001 ? '<0.001' : p.toFixed(p < 0.1 ? 3 : 2));

/** `p = 0.51` or `p < 0.001`. */
export const pText = (p: number) => (p < 0.001 ? 'p < 0.001' : `p = ${pValue(p)}`);

/** A signed change in percentage points: `+3.0`. */
export const points = (from: number, to: number, digits = 1) => `${to >= from ? '+' : '−'}${Math.abs((to - from) * 100).toFixed(digits)}`;

export const dollars = (value: number) => `$${value.toFixed(2)}`;

/** Terminal columns: every column as wide as its widest cell, numbers aligned to the right. */
export function columns(rows: string[][]): string {
  const widths = (rows[0] ?? []).map((_, column) => Math.max(...rows.map((row) => (row[column] ?? '').length)));
  const numeric = (rows[0] ?? []).map((_, column) => rows.slice(1).every((row) => /^[-+−$<]?\d/.test(row[column] ?? '')));
  return rows.map((row) => row.map((cell, column) => (numeric[column] ? cell.padStart(widths[column] ?? 0) : cell.padEnd(widths[column] ?? 0))).join('  ').trimEnd()).join('\n');
}
