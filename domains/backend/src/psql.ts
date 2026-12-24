/**
 * Formats a result the way `psql` prints it in its default aligned mode:
 * centred headers, text left-aligned, numbers right-aligned, a row count.
 */
export function psqlTable(columns: string[], rows: (string | number)[][]): string {
  const cells = rows.map((row) => row.map((cell) => String(cell)));
  const numeric = columns.map((_, index) => rows.length > 0 && rows.every((row) => typeof row[index] === 'number'));
  const widths = columns.map((column, index) => Math.max(column.length, ...cells.map((row) => (row[index] ?? '').length)));
  const header = columns
    .map((column, index) => {
      const width = widths[index] ?? column.length;
      const left = Math.floor((width - column.length) / 2);
      return ` ${' '.repeat(left)}${column}${' '.repeat(width - column.length - left)} `;
    })
    .join('|');
  const rule = widths.map((width) => '-'.repeat(width + 2)).join('+');
  const body = cells.map((row) =>
    row
      .map((cell, index) => {
        const width = widths[index] ?? cell.length;
        return ` ${numeric[index] ? cell.padStart(width) : cell.padEnd(width)} `;
      })
      .join('|')
      .replace(/\s+$/, ''),
  );
  const count = rows.length === 1 ? '(1 row)' : `(${rows.length} rows)`;
  return [header.replace(/\s+$/, ''), rule, ...body, count].join('\n');
}

/** `12:05:00.412` for an offset in milliseconds from a wall-clock start given in seconds since midnight. */
export function wallClock(startSeconds: number, offsetMs: number): string {
  const totalMs = startSeconds * 1000 + offsetMs;
  const h = Math.floor(totalMs / 3_600_000);
  const m = Math.floor((totalMs % 3_600_000) / 60_000);
  const s = Math.floor((totalMs % 60_000) / 1000);
  const ms = totalMs % 1000;
  const two = (n: number) => String(n).padStart(2, '0');
  return `${two(h)}:${two(m)}:${two(s)}.${String(ms).padStart(3, '0')}`;
}
