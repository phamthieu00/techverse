import { L } from '@techverse/i18n';
import type { StatePanel } from '@techverse/lab-engine';
import { commitChange, createStore, historyRows, newRepo, type Files, type Repo, type Store } from './git';

/**
 * The checkout-api repository every Git Forge unit starts from: two commits on
 * main, three small files. Edits replace whole lines so the line-based merge
 * in `git.ts` behaves exactly as Git would for them.
 */

export const YOU = 'Lan <lan@example.com>';
export const TEAMMATE = 'Minh <minh@example.com>';

export const BASE_FILES: Files = {
  'src/config.ts': ["export const CURRENCY = 'EUR';", 'export const VAT_RATE = 0.19;'],
  'src/delivery.ts': ['export function deliveryNote(order: Order): string {', "  return 'Order ' + order.id;", '}'],
  'src/invoice.ts': ['export function invoiceLines(order: Order): Line[] {', '  const lines = order.items.map(toLine);', '  return lines;', '}'],
};

/** The edits the stories use, each one line in one file. */
export const EDITS = {
  vat: { 'src/invoice.ts': ['export function invoiceLines(order: Order): Line[] {', '  const lines = order.items.map(toLine);', '  return [...lines, vatLine(order, VAT_RATE)];', '}'] },
  vatTest: { 'test/invoice.test.ts': ["test('adds a VAT line', () => {", '  expect(invoiceLines(order).at(-1)?.label).toBe("VAT");', '});'] },
  delivery: { 'src/delivery.ts': ['export function deliveryNote(order: Order): string {', "  return 'Order ' + order.id + ', arrives ' + order.eta;", '}'] },
  rate20: { 'src/config.ts': ["export const CURRENCY = 'EUR';", 'export const VAT_RATE = 0.2;'] },
  rate21: { 'src/config.ts': ["export const CURRENCY = 'EUR';", 'export const VAT_RATE = 0.21;'] },
} satisfies Record<string, Record<string, readonly string[]>>;

/** A line only present once the VAT change is in. */
export const VAT_MARKER = 'vatLine(order, VAT_RATE)';
/** A line only present once the delivery-date change is in. */
export const DELIVERY_MARKER = 'order.eta';

export interface World {
  store: Store;
  origin: Repo;
  /** The two commits every story starts from, oldest first. */
  base: [string, string];
}

/** origin with two commits on main. Clone it to get a developer's laptop. */
export function baseWorld(): World {
  const store = createStore();
  const origin = newRepo('origin');
  const first = commitChange(store, origin, 'feat: checkout service', YOU, BASE_FILES);
  const second = commitChange(store, origin, 'docs: describe the checkout flow', TEAMMATE, { 'README.md': ['# checkout-api', 'Turns a cart into an order and an invoice.'] });
  return { store, origin, base: [first.sha, second.sha] };
}

export function fileHas(files: Files, marker: string): boolean {
  return Object.values(files).some((lines) => lines.some((line) => line.includes(marker)));
}

/** What the command printed, one row per line. */
export function terminalPanel(nodeId: string, command: string, output: string): StatePanel {
  const lines = output.trim() === '' ? ['(no output)'] : output.split('\n');
  return { id: 'terminal', nodeId, title: L('Terminal', 'Terminal'), columns: [`$ ${command}`], rows: lines.map((line) => [line]) };
}

export function historyPanel(store: Store, repo: Repo, refs: string[], id: string, nodeId: string, title = L(`History in ${repo.name}`, `Lịch sử trong ${repo.name}`)): StatePanel {
  return { id, nodeId, title, columns: ['commit', L('parents', 'commit cha'), 'message', 'refs'], rows: historyRows(store, repo, refs) };
}
