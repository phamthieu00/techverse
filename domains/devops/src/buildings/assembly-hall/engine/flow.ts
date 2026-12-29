import { sizeOf, specOf, UNIT, type LoadUnit } from '../model/parts';
import { has, type PartId, type Plan } from '../model/plan';

/**
 * What happens to one second of traffic. The requests walk through the parts
 * that are there, each part passes on what it can, and the rest fails. The same
 * plan under the same conditions always gives the same answer; everything that
 * takes time (machines that start, queues that fill) is in `world.ts`.
 */

/** What 100 requests at the front door consist of. */
export const MIX = { static: 0.7, read: 0.24, search: 0.03, write: 0.03 } as const;
export type Kind = keyof typeof MIX;
/** Kilobytes of an average answer. */
export const KB = { static: 25, read: 10, search: 10, write: 2 } as const;
/** Milliseconds of one processor core. */
export const CPU = {
  static: 0.2,
  read: 20,
  /** A read whose data came from the cache. */
  readCached: 12,
  search: 15,
  write: 30,
  /** Mail, invoice, thumbnail: done at once, or left to a worker. */
  chores: 40,
  /** Without a load balancer the application opens the TLS connections itself. */
  tls: 0.3,
  /** Without a gateway it also checks tokens and limits. */
  guard: 1.5,
} as const;
/** The same in the database. */
export const SQL = { read: 1.5, search: 30, write: 8, /** A replica repeats every write. */ replay: 2.5 } as const;
/** And in the search engine. */
export const SEARCH_CPU = 15;

/** Share of static requests that a CDN answers on its own. */
export const CDN_HITS = 0.95;
/** The line of the office, for a room of your own without a better one. */
const OFFICE_GBPS = 0.2;
const CONNECTIONS_PER_CORE = 5;
const CACHE_OPS = 4;
/** Events that go into the queue with every order. */
const MESSAGES = 4;
/** The autoscaler aims at this. */
export const TARGET = 0.6;
/** People give up, and so do the servers. */
export const PATIENCE = 10_000;

/** How many connections the database accepts. */
export const connectionLimit = (cores: number): number => (cores >= 32 ? 2000 : cores >= 8 ? 800 : 200);

export interface Conditions {
  /** Requests per second from customers. */
  rps: number;
  /** Requests per second from bots. */
  bots?: number;
  /** Working units of a part, when they are not simply all of them. For shards: those that have a primary. */
  up?: Partial<Record<PartId, number>>;
  /** 0: the cache has just been emptied. 1: it holds what it can. */
  warmth?: number;
}

export interface Use {
  /** In `unit`. */
  load: number;
  capacity: number;
  unit: LoadUnit;
  /** load / capacity. Above 1 something is turned away. */
  use: number;
  units: number;
}

/** A connection between two parts, with what goes through it now. */
export interface Wire {
  from: PartId | 'users';
  to: PartId;
  kind: 'web' | 'data' | 'job';
  /** Requests, queries or messages per second. */
  rps: number;
}

export interface Flow {
  /** From customers, per second. */
  offered: number;
  served: number;
  /** 0..1 */
  errors: number;
  /** Milliseconds, for pages, searches and orders. Files are not counted. */
  p50: number;
  p95: number;
  uses: Partial<Record<PartId, Use>>;
  /** The part closest to its limit, or furthest beyond it. While customers get errors, only parts that can refuse them count. */
  tightest: PartId | null;
  wires: Wire[];
  /** Slow jobs per second that arrive in the queue, and those the workers can do. */
  jobs: { in: number; out: number };
  /** Gigabits per second that leave the site. */
  gbps: number;
}

/** How many machines run when the autoscaler has caught up with a load of so many cores. */
const scaled = (plan: Plan, id: PartId, cores: number): number => {
  const placed = plan.parts[id];
  if (!placed) return 0;
  const wanted = Math.ceil(cores / ((sizeOf(plan, id).cores ?? 1) * TARGET));
  return Math.min(placed.max ?? placed.count, Math.max(placed.count, wanted));
};

/** Waiting time for one of `servers`, each needing `service` ms (Sakasegawa's formula). */
export function queueing(use: number, servers: number, service: number): number {
  const busy = Math.min(0.995, Math.max(0, use));
  return Math.min(PATIENCE, (service * busy ** (Math.sqrt(2 * (servers + 1)) - 1)) / (servers * (1 - busy)));
}

/**
 * The share that gets through. Beyond its limit an unprotected server does worse
 * than its limit: it works for people who have already given up.
 */
function passes(use: number, polite: boolean): number {
  if (use <= 1) return 1;
  return (1 / use) * (polite ? 1 : Math.max(0.35, 1 - 0.4 * (use - 1)));
}

/** The answer time that a share `p` of the requests stays under. Each kind takes `base`, plus something random around `spread`. */
function percentile(kinds: { weight: number; base: number; spread: number }[], p: number): number {
  const total = kinds.reduce((sum, { weight }) => sum + weight, 0);
  if (total === 0) return 0;
  const within = (limit: number) => kinds.reduce((sum, { weight, base, spread }) => sum + (limit > base ? weight * (1 - Math.exp(-(limit - base) / spread)) : 0), 0) / total;
  let low = 0;
  let high = PATIENCE;
  for (let step = 0; step < 40; step += 1) {
    const middle = (low + high) / 2;
    if (within(middle) < p) low = middle;
    else high = middle;
  }
  return Math.round(high);
}

export function flow(plan: Plan, { rps, bots = 0, up = {}, warmth = 1 }: Conditions): Flow {
  const uses: Flow['uses'] = {};
  const there = (id: PartId) => has(plan, id);
  const size = (id: PartId) => sizeOf(plan, id);
  /** Working units; `null` when the autoscaler decides. */
  const working = (id: PartId): number | null => {
    const placed = plan.parts[id];
    if (!placed) return 0;
    if (up[id] !== undefined) return up[id];
    if (placed.max !== undefined) return null;
    return specOf(plan.side, id)?.counting === 'pair' ? 1 : placed.count;
  };
  const note = (id: PartId, load: number, capacity: number, unit: LoadUnit, units: number): number => {
    // Where nothing is left, nothing gets through. The picture shows it as 99 times too much.
    const use = capacity > 0 ? load / capacity : load > 0 ? Infinity : 0;
    // The line is always there on-premises: without a better one it is the line of the office.
    if (there(id) || id === 'line') uses[id] = { load, capacity, unit, use: Math.min(99, use), units };
    return use;
  };

  // What asks. Bots look for expensive pages, and never for the same one twice.
  let junk = bots;
  if (there('waf')) junk *= 0.03;
  const demand = { static: rps * MIX.static, read: rps * MIX.read, search: rps * MIX.search, write: rps * MIX.write };
  const edge = there('cdn') ? demand.static * CDN_HITS : 0;

  // The door: line, firewall, load balancer. Everybody shares it, customers and bots.
  let share = 1;
  const files = demand.static - edge;
  const pages = demand.read + demand.search + demand.write;
  const gbps = ((files * KB.static + (demand.read + demand.search + junk) * KB.read + demand.write * KB.write) * 8) / 1e6;
  const site = working('line');
  if (plan.side === 'onprem') {
    const width = there('line') ? (site === 0 ? 0 : (size('line').carries ?? 1)) : OFFICE_GBPS;
    const use = note('line', gbps, width, 'gbps', site ?? 1);
    share *= passes(use, true);
    if (there('firewall')) share *= passes(note('firewall', gbps * share, working('firewall') === 0 ? 0 : (size('firewall').carries ?? 1), 'gbps', working('firewall') ?? 1), true);
  } else if (there('firewall')) {
    note('firewall', gbps, Infinity, 'gbps', 1);
  }
  const direct = there('storage') ? files : 0;
  if (there('lb')) {
    const load = (files - direct + pages + junk) * share;
    const alive = working('lb') ?? 1;
    share *= passes(note('lb', load, alive === 0 ? 0 : (size('lb').carries ?? Infinity), 'rps', alive), true);
  }
  let fileShare = share;
  if (there('storage')) {
    const load = (direct * KB.static * 8) / 1e6;
    // A request for a file goes past the load balancer, but not past the line.
    fileShare *= passes(note('storage', load * share, working('storage') === 0 ? 0 : (size('storage').carries ?? Infinity), 'gbps', working('storage') ?? 1), true);
  }

  // The gateway turns most bots away, because each of them asks far too often.
  let pageShare = share;
  const polite = there('gateway');
  if (polite) {
    const alive = working('gateway') ?? 1;
    // A managed gateway is one service, however many of it are drawn.
    const each = size('gateway').carries ?? 0;
    pageShare *= passes(note('gateway', (pages + junk) * share, size('gateway').id === 'managed' ? Math.min(1, alive) * each : alive * each, 'rps', alive), true);
    junk *= 0.2;
  }

  // The application, in milliseconds of processor time per second.
  const fast = there('cache') ? working('cache') ?? 1 : 0;
  const shards = plan.parts.cache?.count ?? 1;
  const hits = there('cache') ? (size('cache').hits ?? 0) * (fast / shards) * warmth : 0;
  const inline = !there('queue');
  const sameBox = !there('db');
  const guard = polite ? 0 : CPU.guard;
  const reads = demand.read * pageShare;
  const searches = (demand.search + junk) * pageShare;
  const writes = demand.write * pageShare;
  const local = (files - direct) * share;
  const sql = {
    read: reads * (1 - hits) * SQL.read,
    search: there('search') ? 0 : searches * SQL.search,
    write: writes * SQL.write,
  };
  const work =
    local * CPU.static +
    reads * (hits * CPU.readCached + (1 - hits) * CPU.read + guard) +
    searches * (CPU.search + guard) +
    writes * (CPU.write + guard + (inline ? CPU.chores : 0)) +
    (there('lb') ? 0 : (local + reads + searches + writes) * CPU.tls) +
    (sameBox ? sql.read + sql.search + sql.write : 0);
  const cores = work / 1000;
  const appSize = size('app').cores ?? 1;
  // Without a load balancer only one server gets work. Without a shared database there may only be one.
  const alive = working('app') ?? scaled(plan, 'app', cores);
  const busy = there('lb') && !sameBox ? alive : Math.min(1, alive);
  const appUse = note('app', cores, busy * appSize, 'cores', alive);
  const appShare = passes(appUse, polite);

  // The cache. When it is too small for the crowd, or gone, the database gets the reads.
  if (there('cache')) note('cache', (reads + searches + writes) * appShare * CACHE_OPS, fast * (size('cache').carries ?? 1), 'ops', fast);

  // The database, and whatever keeps work away from it.
  let readShare = 1;
  let searchShare = 1;
  let writeShare = 1;
  let sqlWait: number;
  let searchWait = there('search') ? 25 : 180;
  if (sameBox) {
    sqlWait = 2;
  } else {
    const servers = plan.parts.db?.count ?? 1;
    const primaries = working('db') ?? 1;
    const dbCores = size('db').cores ?? 1;
    const copies = there('replica') ? (working('replica') ?? 0) : 0;
    const asked = (sql.read + sql.search) * appShare;
    const written = sql.write * appShare;
    const primaryLoad = (written + (copies > 0 ? 0 : asked)) / 1000;
    const connections = (busy * appSize + (there('worker') ? (working('worker') ?? plan.parts.worker?.count ?? 0) * (size('worker').cores ?? 1) : 0)) * CONNECTIONS_PER_CORE;
    const limit = connectionLimit(dbCores) * servers;
    const crowded = there('pooler') ? 0 : connections / limit;
    const cpuUse = primaryLoad / (servers * dbCores);
    // A shard without a primary takes its part of the customers down with it.
    const intact = servers > 0 ? primaries / servers : 0;
    note('db', crowded > cpuUse ? connections : primaryLoad, crowded > cpuUse ? limit : servers * dbCores, crowded > cpuUse ? 'connections' : 'cores', primaries);
    const primaryShare = passes(cpuUse, polite) * (crowded > 1 ? 1 / crowded : 1) * intact;
    writeShare = primaryShare;
    if (copies > 0) {
      const copyCores = size('replica').cores ?? 1;
      const replay = (sql.write * appShare * SQL.replay) / SQL.write / 1000 / servers;
      const capacity = copies * servers * copyCores;
      const use = note('replica', asked / 1000 + replay * copies * servers, capacity, 'cores', copies);
      readShare = passes(use, polite);
      searchShare = readShare;
      sqlWait = queueing(use, copyCores, 4);
    } else {
      readShare = primaryShare;
      searchShare = primaryShare;
      if (there('replica')) note('replica', 0, 0, 'cores', 0);
      sqlWait = queueing(cpuUse, dbCores, 4);
    }
    // Reads that the cache answers do not notice what the database does.
    readShare = hits + (1 - hits) * readShare;
  }
  if (there('search')) {
    const nodes = working('search') ?? 1;
    const each = size('search').cores ?? 1;
    const use = note('search', (searches * appShare * SEARCH_CPU) / 1000, nodes * each, 'cores', nodes);
    searchShare = passes(use, true);
    searchWait += queueing(use, each, SEARCH_CPU);
  }

  // Slow jobs. An order that cannot be put into the queue is refused.
  let jobsOut = 0;
  if (there('queue')) {
    const ready = working('queue') ?? 1;
    const use = note('queue', writes * appShare * writeShare * MESSAGES, ready === 0 ? 0 : (size('queue').carries ?? Infinity), 'msgs', ready);
    writeShare *= passes(use, true);
  }
  const jobsIn = there('queue') ? writes * appShare * writeShare : 0;
  if (there('worker')) {
    const needed = (jobsIn * CPU.chores) / 1000;
    const crew = working('worker') ?? scaled(plan, 'worker', needed);
    const capacity = crew * (size('worker').cores ?? 1);
    if (there('queue')) jobsOut = (capacity * 1000) / CPU.chores;
    note('worker', needed, capacity, 'cores', crew);
  }

  // Bots do not count: only what customers asked for, and what they got.
  const okReads = reads * appShare * readShare;
  const okSearches = demand.search * pageShare * appShare * searchShare;
  const okWrites = writes * appShare * writeShare;
  const okFiles = edge + direct * fileShare + local * appShare;
  const served = Math.min(rps, okFiles + okReads + okSearches + okWrites);

  // Answer times. The way to the site, the wait for a processor, then the data.
  const way = there('cdn') ? 25 : 45;
  const door = (there('waf') ? 2 : 0) + (there('lb') ? 1 : 0) + (polite ? 3 : 0);
  const appWait = appUse > 1 ? (polite ? 400 : PATIENCE) : queueing(appUse, appSize, pages > 0 ? Math.max(5, Math.min(60, work / Math.max(1, reads + searches + writes))) : 5);
  const database = (uses.db?.use ?? 0) > 1 || (uses.replica?.use ?? 0) > 1 ? PATIENCE / 2 : 5 * (2 + sqlWait);
  const start = way + door;
  const kinds = [
    { weight: reads * hits, base: start + CPU.readCached + 4, spread: 6 + appWait },
    { weight: reads * (1 - hits), base: start + CPU.read + 10, spread: 12 + appWait + database },
    { weight: searches, base: start + CPU.search + searchWait, spread: searchWait / 3 + appWait + (there('search') ? 0 : database) },
    { weight: writes, base: start + CPU.write + 20 + (inline ? 350 : 5), spread: 15 + appWait + database },
  ];

  const errors = rps > 0 ? Math.max(0, 1 - served / rps) : 0;
  // Workers and a cache refuse nobody, so errors are never their doing, however full they are.
  const entries = (Object.entries(uses) as [PartId, Use][]).filter(([id]) => errors <= GOOD.errors || (id !== 'worker' && id !== 'cache'));
  const tightest = entries.reduce<PartId | null>((worst, [id, { use }]) => (use > 0 && (worst === null || use > (uses[worst]?.use ?? 0)) ? id : worst), null);

  // The picture: what goes from where to where.
  const wires: Wire[] = [];
  const wire = (from: Wire['from'], to: PartId, kind: Wire['kind'], amount: number) => void wires.push({ from, to, kind, rps: amount });
  if (there('dns')) wire('users', 'dns', 'web', rps * 0.01);
  let last: Wire['from'] = 'users';
  let afterDoor: Wire['from'] = 'users';
  for (const [id, amount] of [
    ['cdn', rps],
    ['waf', rps - edge + bots],
    ['line', rps - edge + bots * (there('waf') ? 0.03 : 1)],
    ['firewall', rps - edge + bots * (there('waf') ? 0.03 : 1)],
    ['lb', (files - direct + pages) * share],
    ['gateway', pages * share],
  ] as [PartId, number][]) {
    if (!there(id)) continue;
    wire(last, id, 'web', amount);
    last = id;
    if (id !== 'lb' && id !== 'gateway') afterDoor = id;
  }
  wire(last, 'app', 'web', local + reads + searches + writes);
  if (there('storage')) wire(plan.side === 'cloud' && there('cdn') ? 'cdn' : afterDoor, 'storage', 'web', direct * fileShare);
  if (there('cache')) wire('app', 'cache', 'data', (reads + searches + writes) * appShare);
  if (!sameBox) {
    const toDb = (writes + (there('replica') ? 0 : reads * (1 - hits) + (there('search') ? 0 : searches))) * appShare;
    if (there('pooler')) wire('app', 'pooler', 'data', toDb);
    wire(there('pooler') ? 'pooler' : 'app', 'db', 'data', toDb);
    if (there('replica')) {
      wire('app', 'replica', 'data', (reads * (1 - hits) + (there('search') ? 0 : searches)) * appShare);
      wire('db', 'replica', 'job', writes * appShare);
    }
  }
  if (there('search')) wire('app', 'search', 'data', searches * appShare);
  if (there('queue')) wire('app', 'queue', 'job', jobsIn);
  if (there('worker') && there('queue')) wire('queue', 'worker', 'job', Math.min(jobsIn, jobsOut));

  return {
    offered: rps,
    served,
    errors,
    p50: percentile(kinds, 0.5),
    p95: percentile(kinds, 0.95),
    uses,
    tightest,
    wires,
    jobs: { in: jobsIn, out: jobsOut },
    gbps,
  };
}

/** What counts as carrying a load: hardly anything fails, and nobody waits for long. */
export const GOOD = { errors: 0.001, p95: 1000 } as const;
export const isGood = ({ errors, p95, jobs }: Flow): boolean => errors <= GOOD.errors && p95 <= GOOD.p95 && jobs.in <= jobs.out + 1e-6;

/** The slider and the measurements stop here. */
export const MOST_RPS = 500_000;

export interface Limit {
  /** Requests per second. */
  rps: number;
  /** The part that gives way first. `null` when nothing does up to `MOST_RPS`. */
  first: PartId | null;
}

/** The highest load the design carries once every autoscaler has caught up. */
export function limitOf(plan: Plan): Limit {
  const good = (rps: number) => isGood(flow(plan, { rps }));
  if (good(MOST_RPS)) return { rps: MOST_RPS, first: null };
  let low = 0;
  let high = MOST_RPS;
  while (high - low > Math.max(1, low * 0.002)) {
    const middle = (low + high) / 2;
    if (good(middle)) low = middle;
    else high = middle;
  }
  const rps = low >= 100 ? Math.floor(low / 10) * 10 : Math.floor(low);
  const beyond = flow(plan, { rps: high * 1.02 });
  return { rps, first: beyond.jobs.in > beyond.jobs.out && beyond.errors <= GOOD.errors ? (has(plan, 'worker') ? 'worker' : 'queue') : beyond.tightest };
}

/** The units that run at this load once the autoscaler has settled. */
export function unitsAt(plan: Plan, id: PartId, rps: number): number {
  return flow(plan, { rps }).uses[id]?.units ?? plan.parts[id]?.count ?? 0;
}

export const unitOf = (id: PartId): LoadUnit => UNIT[id] ?? 'cores';

/** One active visitor asks for something every two seconds on average, and a tenth of a day's visitors come in the busiest hour, for six minutes each. */
export const visitorsAt = (rps: number): { atOnce: number; perDay: number } => ({ atOnce: rps * 2, perDay: rps * 200 });
