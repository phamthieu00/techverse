/**
 * Small helpers shared by the data buildings: render an in-memory result set
 * the way `psql` prints it, or as a state panel for the trace player.
 */
export type Value = string | number | null;

export function show(value: Value): string {
  return value === null ? 'NULL' : String(value);
}

/** A result set in psql's aligned format, with the `(n rows)` footer. */
export function psql(columns: string[], rows: Value[][]): string {
  const text = rows.map((row) => row.map(show));
  const widths = columns.map((column, index) => Math.max(column.length, ...text.map((row) => row[index].length)));
  const numeric = columns.map((_, index) => rows.length > 0 && rows.every((row) => typeof row[index] === 'number' || row[index] === null));
  const line = (cells: string[], header: boolean) =>
    ` ${cells.map((cell, index) => (numeric[index] && !header ? cell.padStart(widths[index]) : cell.padEnd(widths[index]))).join(' | ')}`.trimEnd();
  return [
    line(columns, true),
    widths.map((width) => '-'.repeat(width + 2)).join('+'),
    ...text.map((row) => line(row, false)),
    `(${rows.length} ${rows.length === 1 ? 'row' : 'rows'})`,
  ].join('\n');
}

/** VND with thousands separators, identical in both locales so numbers line up in tables. */
export function vnd(amount: number): string {
  return String(amount).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}
