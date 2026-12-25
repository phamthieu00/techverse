/**
 * One evening of a reindex. The database is the truth; an indexer sends every
 * change to the search engine. Meanwhile all products are copied into a new
 * index, which then takes over the alias. Minutes count from 22:00.
 *
 * `_reindex` reads a snapshot of the old index taken when it starts, and it
 * reaches product after product in the course of the copy.
 */

export interface Change {
  at: number;
  id: string;
  /** New price in thousands; undefined deletes the product. */
  price?: number;
  /** Counts up with every change of a product in the database. */
  version: number;
}

export interface Strategy {
  /** Changes during the copy also go to the new index. */
  dualWrite?: boolean;
  /** `op_type: create`: the copy skips products that exist already. */
  createOnly?: boolean;
  /** Changes since the start are replayed with their versions before the swap. */
  catchUp?: boolean;
  /** The whole procedure runs a second time, from the index that is live now. */
  again?: boolean;
}

export type Shelf = Map<string, { price: number; version: number }>;

export const PRODUCT_IDS = ['p11', 'p12', 'p13', 'p14', 'p15', 'p16', 'p17', 'p18'];
export const COPY_MIN = 40;
export const SWAP_MIN = 45;
const RERUN_MIN = 90;

/** Changes in the shop. The second half falls into the second run, if there is one. */
export const CHANGES: Change[] = [
  { at: 8, id: 'p16', price: 189, version: 2 },
  { at: 14, id: 'p11', price: 99, version: 2 },
  { at: 21, id: 'p17', version: 2 },
  { at: 33, id: 'p19', price: 250, version: 1 },
  { at: 52, id: 'p13', price: 129, version: 2 },
  { at: 104, id: 'p12', price: 349, version: 2 },
];

const START: Shelf = new Map(PRODUCT_IDS.map((id, i) => [id, { price: 100 + i * 25, version: 1 }]));

function apply(shelf: Shelf, change: Change): void {
  if (change.price === undefined) shelf.delete(change.id);
  else shelf.set(change.id, { price: change.price, version: change.version });
}

export function database(): Shelf {
  const shelf: Shelf = new Map(START);
  for (const change of CHANGES) apply(shelf, change);
  return shelf;
}

/** One copy into an empty index that starts at `from`. Returns the new index at the moment of the swap. */
function copy(source: Shelf, strategy: Strategy, from: number): Shelf {
  const target: Shelf = new Map();
  const snapshot = [...source];
  const during = CHANGES.filter((change) => change.at > from && change.at <= from + SWAP_MIN);
  const steps = [
    ...snapshot.map(([id, product], i) => ({ at: from + ((i + 1) * COPY_MIN) / snapshot.length, run: () => (strategy.createOnly && target.has(id) ? undefined : target.set(id, product)) })),
    ...(strategy.dualWrite ? during.map((change) => ({ at: change.at, run: () => apply(target, change) })) : []),
  ].sort((a, b) => a.at - b.at);
  for (const step of steps) step.run();
  // External versions: a change counts only if it is newer than what is there.
  if (strategy.catchUp) for (const change of during) if (change.version > (target.get(change.id)?.version ?? 0)) apply(target, change);
  return target;
}

export interface Evening {
  live: Shelf;
  wrong: { id: string; inDatabase: number | undefined; inSearch: number | undefined }[];
}

export function playReindex(strategy: Strategy = {}): Evening {
  let live = copy(new Map(START), strategy, 0);
  if (strategy.again) {
    for (const change of CHANGES) if (change.at > SWAP_MIN && change.at <= RERUN_MIN) apply(live, change);
    live = copy(live, strategy, RERUN_MIN);
  }
  const done = strategy.again ? RERUN_MIN + SWAP_MIN : SWAP_MIN;
  for (const change of CHANGES) if (change.at > done) apply(live, change);
  const truth = database();
  const wrong = [...new Set([...truth.keys(), ...live.keys()])]
    .sort()
    .map((id) => ({ id, inDatabase: truth.get(id)?.price, inSearch: live.get(id)?.price }))
    .filter((row) => row.inDatabase !== row.inSearch);
  return { live, wrong };
}
