import { L, same, type LocalizedText } from '@techverse/i18n';
import type { StatePanel } from '@techverse/lab-engine';

/**
 * A miniature PostgreSQL planner for one table, `orders`: 12 million rows of
 * three years. For a query it builds the paths that the indexes allow, prices
 * them with PostgreSQL's default cost constants, picks the cheapest, and then
 * says how many 8 kB pages that plan really touches, in the format of
 * `EXPLAIN (ANALYZE, BUFFERS)` in PostgreSQL 18.
 *
 * Simplified: the statistics are exact, values are spread evenly (each row of
 * a customer lies on a page of its own), there are no parallel workers, every
 * page counts as a buffer hit, and time is a fixed amount per page and row.
 */

export type Key = 'id' | 'customer_id' | 'created_at' | 'status' | 'email' | 'lower(email)' | 'attributes';
type Column = Exclude<Key, 'lower(email)'> | 'total_cents';

export interface Index {
  name: string;
  keys: Key[];
  include?: Column[];
  /** A partial index on `status = 'pending'`. */
  pendingOnly?: boolean;
  gin?: boolean;
  /** False after a failed `CREATE INDEX CONCURRENTLY`. */
  valid?: boolean;
}

export interface Query {
  id: string;
  sql: string[];
  /** Equality conditions: how the plan prints them, and the share of the table they keep. */
  equals: { key: Key; text: string; share: number }[];
  since?: { text: string; share: number };
  orderBy?: Key;
  limit?: number;
  /** Columns the query returns, besides those in its conditions. */
  returns: Column[];
}

export const ROWS = 12_000_000;
const ROWS_PER_PAGE = 80;
export const HEAP_PAGES = ROWS / ROWS_PER_PAGE;
/** Entries per leaf page at the default fillfactor of 90, for two 8-byte keys. */
const LEAF_ENTRIES = 262;
/** Root and one inner level; the first leaf is counted with the entries. */
const DESCENT = 2;
const COST = { seqPage: 1, randomPage: 4, tuple: 0.01, indexTuple: 0.005, operator: 0.0025 };
/** Building the bitmap; it decides only for a handful of rows. */
const BITMAP_OVERHEAD = 1;
const MS = { seqPage: 0.002, randomPage: 0.012, entry: 0.000_06, row: 0.000_05, sortRow: 0.000_4 };

export const STATUS_SHARE = { delivered: 0.955, shipped: 0.03, packed: 0.014, pending: 0.001 };
const CUSTOMER_ROWS = 6_000;
const NINETY_DAYS = 90 / 1_095;

export const PRIMARY_KEY: Index = { name: 'orders_pkey', keys: ['id'] };

export const QUERIES = {
  history: {
    id: 'history',
    sql: ["SELECT created_at, total_cents FROM orders", " WHERE customer_id = 8812 AND created_at >= now() - interval '90 days';"],
    equals: [{ key: 'customer_id', text: '(customer_id = 8812)', share: CUSTOMER_ROWS / ROWS }],
    since: { text: "(created_at >= (now() - '90 days'::interval))", share: NINETY_DAYS },
    returns: ['created_at', 'total_cents'],
  },
  queue: {
    id: 'queue',
    sql: ["SELECT id, customer_id, created_at FROM orders", " WHERE status = 'pending' ORDER BY created_at LIMIT 50;"],
    equals: [{ key: 'status', text: "(status = 'pending'::text)", share: STATUS_SHARE.pending }],
    orderBy: 'created_at',
    limit: 50,
    returns: ['id', 'customer_id', 'created_at'],
  },
  lookup: {
    id: 'lookup',
    sql: ["SELECT id, created_at, status FROM orders", " WHERE lower(email) = 'an@example.com';"],
    equals: [{ key: 'lower(email)', text: "(lower(email) = 'an@example.com'::text)", share: 4 / ROWS }],
    returns: ['id', 'created_at', 'status'],
  },
  delivered: {
    id: 'delivered',
    sql: ["SELECT sum(total_cents) FROM orders WHERE status = 'delivered';"],
    equals: [{ key: 'status', text: "(status = 'delivered'::text)", share: STATUS_SHARE.delivered }],
    returns: ['total_cents'],
  },
} satisfies Record<string, Query>;

export interface Path {
  kind: 'seq' | 'index' | 'index-only' | 'bitmap';
  index?: Index;
  cost: number;
  /** Index entries walked over, matching or not. */
  entries: number;
  leafPages: number;
  heapPages: number;
  /** Rows fetched from the table. */
  fetched: number;
  /** Rows that satisfy everything. */
  rows: number;
  sorts: boolean;
  indexCond: string[];
  filter: string[];
}

export interface Plan {
  chosen: Path;
  considered: Path[];
  ignored: { index: Index; why: LocalizedText }[];
  pages: number;
  ms: number;
  /** The chosen sequential scan is switched off and still the only way. */
  disabled: boolean;
}

const round = (value: number) => Math.max(1, Math.round(value));
const scattered = (rows: number) => HEAP_PAGES * (1 - Math.exp(-rows / HEAP_PAGES));

function seqScan(query: Query): Path {
  const share = query.equals.reduce((product, cond) => product * cond.share, 1) * (query.since?.share ?? 1);
  const conditions = [...query.equals.map((cond) => cond.text), ...(query.since ? [query.since.text] : [])];
  return {
    kind: 'seq',
    cost: HEAP_PAGES * COST.seqPage + ROWS * (COST.tuple + conditions.length * COST.operator),
    entries: 0,
    leafPages: 0,
    heapPages: HEAP_PAGES,
    fetched: ROWS,
    rows: round(ROWS * share),
    sorts: query.orderBy !== undefined,
    indexCond: [],
    filter: conditions,
  };
}

/** The paths one index offers, or the reason why it offers none. */
function indexPaths(query: Query, index: Index, randomPage: number): Path[] | LocalizedText {
  if (index.valid === false) return L('marked INVALID', 'bị đánh dấu INVALID');
  if (index.gin) return L('GIN index on a column the query does not use', 'index GIN trên cột mà câu truy vấn không dùng');
  const equal = new Map(query.equals.map((cond) => [cond.key, cond]));
  const pending = query.equals.some((cond) => cond.key === 'status' && cond.share === STATUS_SHARE.pending);
  if (index.pendingOnly && !pending) return L('partial: the query does not imply its condition', 'index một phần: câu truy vấn không kéo theo điều kiện của nó');

  // The leading keys with an equality, plus one range, bound what has to be read.
  let bound = index.pendingOnly ? STATUS_SHARE.pending : 1;
  let depth = 0;
  while (depth < index.keys.length) {
    const cond = equal.get(index.keys[depth] ?? 'id');
    if (!cond) break;
    bound *= cond.share;
    depth += 1;
  }
  const next = index.keys[depth];
  const range = next === 'created_at' && query.since !== undefined;
  if (range) bound *= query.since?.share ?? 1;
  const ordered = query.orderBy !== undefined && next === query.orderBy;
  if (depth === 0 && !range && !index.pendingOnly) {
    if (index.keys.includes('email') && equal.has('lower(email)')) return L('holds email, the query asks for lower(email)', 'chứa email, còn câu truy vấn hỏi lower(email)');
    return L('its first column is not in the WHERE clause', 'cột đầu tiên của nó không có trong mệnh đề WHERE');
  }

  // Later keys are still checked inside the index, before the table is visited.
  const later = query.equals.filter((cond) => index.keys.indexOf(cond.key) > depth);
  const outside = query.equals.filter((cond) => !index.keys.includes(cond.key) && !(index.pendingOnly && cond.key === 'status'));
  const lateRange = query.since !== undefined && !range;
  const entriesAll = ROWS * bound;
  const fetchedAll = entriesAll * later.reduce((product, cond) => product * cond.share, 1);
  const matching = fetchedAll * outside.reduce((product, cond) => product * cond.share, 1) * (lateRange ? (query.since?.share ?? 1) : 1);
  const stop = ordered && query.limit !== undefined ? Math.min(1, query.limit / matching) : 1;
  const entries = round(entriesAll * stop);
  const fetched = round(fetchedAll * stop);
  const rows = round(matching * stop);
  const leafPages = Math.ceil(entries / LEAF_ENTRIES) + DESCENT;
  const indexCond = [...query.equals.filter((cond) => index.keys.includes(cond.key)).map((cond) => cond.text), ...(range ? [query.since?.text ?? ''] : [])];
  const filter = [...outside.map((cond) => cond.text), ...(lateRange ? [query.since?.text ?? ''] : [])];
  const common = { index, entries, leafPages, fetched, rows, indexCond, filter };

  const stored = new Set<string>([...index.keys, ...(index.include ?? [])]);
  const covered = [...query.returns, ...filter.map(() => 'created_at')].every((column) => stored.has(column)) && outside.length === 0;
  const cpu = entries * (COST.indexTuple + indexCond.length * COST.operator) + fetched * (COST.tuple + filter.length * COST.operator);
  const paths: Path[] = [
    covered
      ? { ...common, kind: 'index-only', heapPages: 0, cost: leafPages * randomPage + cpu, sorts: query.orderBy !== undefined && !ordered }
      : { ...common, kind: 'index', heapPages: Math.min(fetched, round(scattered(fetched))), cost: (leafPages + scattered(fetched)) * randomPage + cpu, sorts: query.orderBy !== undefined && !ordered },
  ];
  if (!covered && stop === 1) {
    // A bitmap visits the pages in order, so each costs less the more of the table is read.
    const pages = round(scattered(fetched));
    const pageCost = randomPage - (randomPage - COST.seqPage) * Math.sqrt(pages / HEAP_PAGES);
    paths.push({ ...common, kind: 'bitmap', heapPages: pages, cost: leafPages * randomPage + pages * pageCost + cpu + BITMAP_OVERHEAD, sorts: query.orderBy !== undefined });
  }
  return paths;
}

const isPaths = (value: Path[] | LocalizedText): value is Path[] => Array.isArray(value);

export function plan(query: Query, indexes: Index[], options: { seqscanOff?: boolean; randomPageCost?: number } = {}): Plan {
  const considered: Path[] = [];
  const ignored: Plan['ignored'] = [];
  for (const index of indexes) {
    const result = indexPaths(query, index, options.randomPageCost ?? COST.randomPage);
    if (isPaths(result)) considered.push(...result);
    else ignored.push({ index, why: result });
  }
  const seq = seqScan(query);
  // A sort of the rows that are left costs a little; it only breaks near ties.
  const price = (path: Path) => path.cost + (path.sorts ? path.rows * 0.05 : 0);
  const best = [...considered].sort((a, b) => price(a) - price(b))[0];
  const chosen = best && (options.seqscanOff || price(best) < price(seq)) ? best : seq;
  const pages = chosen.leafPages + chosen.heapPages;
  const ms = (chosen.kind === 'seq' ? pages * MS.seqPage : pages * MS.randomPage) + chosen.entries * MS.entry + chosen.fetched * MS.row + (chosen.sorts ? chosen.rows * MS.sortRow : 0);
  return { chosen, considered: [seq, ...considered].sort((a, b) => price(a) - price(b)), ignored, pages, ms: Math.max(0.03, Math.round(ms * 1000) / 1000), disabled: chosen.kind === 'seq' && options.seqscanOff === true };
}

const KIND_TEXT: Record<Path['kind'], string> = { seq: 'Seq Scan', index: 'Index Scan', 'index-only': 'Index Only Scan', bitmap: 'Bitmap Heap Scan' };
export const pathName = (path: Path) => (path.index ? `${KIND_TEXT[path.kind]} · ${path.index.name}` : 'Seq Scan · orders');

const join = (conditions: string[]) => (conditions.length > 1 ? `(${conditions.join(' AND ')})` : (conditions[0] ?? ''));

/** The plan as `EXPLAIN (ANALYZE, BUFFERS)` prints it. */
export function explain(query: Query, result: Plan): string[] {
  const { chosen } = result;
  const lines: string[] = [];
  let depth = 0;
  // The first number of each pair is the start-up: what it takes until the first row comes out.
  const node = (text: string, cost: number, rows: number, ms: number, start = 0.021, startCost = chosen.index ? 0.56 : 0) => {
    const width = 16;
    const head = depth === 0 ? ' ' : `${' '.repeat(depth * 6 - 3)}->  `;
    lines.push(`${head}${text}  (cost=${startCost.toFixed(2)}..${cost.toFixed(2)} rows=${rows} width=${width}) (actual time=${Math.min(start, ms).toFixed(3)}..${ms.toFixed(3)} rows=${rows}.00 loops=1)`);
    depth += 1;
  };
  const note = (text: string) => lines.push(`${' '.repeat(depth === 1 ? 3 : depth * 6 - 3)}${text}`);
  const shown = query.limit ? Math.min(query.limit, chosen.rows) : chosen.rows;
  // A sort returns its first row only after it has read all of its input, and so does a limit above it.
  const sorted = chosen.sorts ? Math.max(0.022, result.ms - 0.02) : 0.022;
  const sortedCost = chosen.sorts ? chosen.cost : undefined;
  const scanned = chosen.sorts ? Math.max(0.021, sorted - chosen.rows * MS.sortRow) : result.ms;
  if (query.limit) node('Limit', chosen.cost, shown, result.ms, sorted, sortedCost);
  if (chosen.sorts) {
    node('Sort', chosen.cost, shown, result.ms, sorted, sortedCost);
    note(`Sort Key: ${query.orderBy ?? ''}`);
    note(query.limit ? 'Sort Method: top-N heapsort' : 'Sort Method: quicksort');
  }
  if (chosen.kind === 'seq') {
    node('Seq Scan on orders', chosen.cost, chosen.rows, scanned);
    if (result.disabled) note('Disabled: true');
    note(`Filter: ${join(chosen.filter)}`);
    note(`Rows Removed by Filter: ${ROWS - chosen.rows}`);
    note(`Buffers: shared hit=${chosen.heapPages}`);
  } else if (chosen.kind === 'bitmap') {
    // The whole bitmap is built before the first page of the table is visited.
    const bitmapMs = Math.min(scanned, chosen.entries * MS.entry + chosen.leafPages * MS.randomPage);
    const bitmapCost = chosen.leafPages * COST.randomPage + chosen.entries * COST.indexTuple;
    node('Bitmap Heap Scan on orders', chosen.cost, chosen.rows, scanned, bitmapMs, bitmapCost);
    if (chosen.indexCond.length) note(`Recheck Cond: ${join(chosen.indexCond)}`);
    if (chosen.filter.length) {
      note(`Filter: ${join(chosen.filter)}`);
      note(`Rows Removed by Filter: ${chosen.fetched - chosen.rows}`);
    }
    note(`Heap Blocks: exact=${chosen.heapPages}`);
    note(`Buffers: shared hit=${result.pages}`);
    node(`Bitmap Index Scan on ${chosen.index?.name ?? ''}`, bitmapCost, chosen.fetched, bitmapMs, bitmapMs, 0);
    note(`Index Cond: ${join(chosen.indexCond)}`);
    note('Index Searches: 1');
    note(`Buffers: shared hit=${chosen.leafPages}`);
  } else {
    node(`${KIND_TEXT[chosen.kind]} using ${chosen.index?.name ?? ''} on orders`, chosen.cost, chosen.rows, scanned);
    if (chosen.indexCond.length) note(`Index Cond: ${join(chosen.indexCond)}`);
    if (chosen.filter.length) {
      note(`Filter: ${join(chosen.filter)}`);
      note(`Rows Removed by Filter: ${chosen.fetched - chosen.rows}`);
    }
    if (chosen.kind === 'index-only') note('Heap Fetches: 0');
    note('Index Searches: 1');
    note(`Buffers: shared hit=${result.pages}`);
  }
  lines.push(` Execution Time: ${(result.ms + 0.021).toFixed(3)} ms`);
  return lines;
}

/** `CREATE INDEX` for an index, as `pg_get_indexdef` would describe it. */
export function definition(index: Index, concurrently = false): string {
  const keys = index.keys.join(', ');
  const include = index.include?.length ? ` INCLUDE (${index.include.join(', ')})` : '';
  return `CREATE INDEX ${concurrently ? 'CONCURRENTLY ' : ''}${index.name} ON orders ${index.gin ? 'USING gin ' : ''}(${keys})${include}${index.pendingOnly ? " WHERE status = 'pending'" : ''};`;
}

export function terminal(id: string, nodeId: string, command: string, lines: string[]): StatePanel {
  return { id, nodeId, title: same('psql'), columns: [command], rows: lines.map((line) => [line]) };
}

// --- The cost of writes ---------------------------------------------------------------------

/** An order is inserted as `pending` and updated to packed, shipped and delivered. */
const UPDATES = 3;
const GIN_KEYS_PER_ORDER = 4;

/**
 * Index entries written during the life of one order. An update that touches no
 * indexed column can be HOT and writes no index entry. As soon as any index
 * refers to `status`, in its keys, its INCLUDE list or its WHERE, each status
 * change writes a new entry into every index the new row version belongs to.
 */
export function entriesByIndex(indexes: Index[]): number[] {
  const hot = !indexes.some((index) => index.pendingOnly || index.keys.includes('status') || index.include?.includes('status'));
  return indexes.map((index) => (index.gin ? GIN_KEYS_PER_ORDER : 1) * (hot || index.pendingOnly ? 1 : 1 + UPDATES));
}

export const entriesPerOrder = (indexes: Index[]): number => entriesByIndex(indexes).reduce((sum, entries) => sum + entries, 0);
