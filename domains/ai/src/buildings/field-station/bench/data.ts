import { random } from '../../../bench';
import { CUSTOMER_COLUMNS, drawCustomers, type CustomerColumn } from '../engine/customers';
import { takeColumns, takeRows, type Table } from '../engine/table';

/** The rows of the bench: a test set put aside first, then training and validation rows out of what is left. */

export const CUSTOMERS = 2_000;
export const TEST_ROWS = 400;
export const NEW_CUSTOMERS = 4_000;

/** Spreads the ones evenly over a random order, so that every cut has the same share of them on both sides. */
export function evenOrder(y: ArrayLike<number>, seed: number): number[] {
  const rows = random(seed).shuffle(Array.from({ length: y.length }, (_, i) => i));
  return [0, 1]
    .flatMap((label) => {
      const group = rows.filter((row) => y[row] === label);
      return group.map((row, i) => ({ row, at: (i + 0.5) / group.length }));
    })
    .sort((a, b) => a.at - b.at)
    .map(({ row }) => row);
}

const memo = <T>(make: () => T): (() => T) => {
  let kept: { value: T } | null = null;
  return () => (kept ??= { value: make() }).value;
};

const known = memo(() => {
  const all = drawCustomers(CUSTOMERS, 34);
  const order = evenOrder(all.y, 4);
  const rest = order.slice(TEST_ROWS);
  return { all, test: order.slice(0, TEST_ROWS), rest: evenOrder(Uint8Array.from(rest, (row) => all.y[row]), 5).map((i) => rest[i]) };
});

/** Customers of the months to come. Nobody has them yet, except the makers of this world. */
const later = memo(() => drawCustomers(NEW_CUSTOMERS, 77));

const only = (table: Table, columns: readonly CustomerColumn[]) => takeColumns(table, columns.map((name) => CUSTOMER_COLUMNS.indexOf(name)));

/** `share`: percent of the rows outside the test set that go into training. */
export function trainingRows(columns: readonly CustomerColumn[], share: number): { train: Table; validation: Table } {
  const { all, rest } = known();
  const cut = Math.round((rest.length * share) / 100);
  return { train: only(takeRows(all, rest.slice(0, cut)), columns), validation: only(takeRows(all, rest.slice(cut)), columns) };
}

/** Test set 0 was put aside at the start; the ones after it are freshly collected. */
export function testRows(columns: readonly CustomerColumn[], number: number): Table {
  const { all, test } = known();
  return only(number === 0 ? takeRows(all, test) : drawCustomers(TEST_ROWS, 100 + number), columns);
}

export function laterRows(columns: readonly CustomerColumn[]): Table {
  return only(later(), columns);
}
