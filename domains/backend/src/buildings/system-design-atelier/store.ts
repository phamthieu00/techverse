import { seeded } from '../kafka-junction/kafka';

/**
 * A small, deterministic, partitioned and replicated store. The atelier's lab
 * asks it two questions:
 *
 * - `loadShards`: how a partition key and a shard count spread the peak load
 *   and the data, by really hashing a sample of keys;
 * - `replayQuorum`: what clients see with N copies, W write acknowledgements
 *   and R read replies, before and after a zone is lost, by replaying a sample
 *   of write-then-read pairs against N replicas.
 *
 * Nothing in here knows the rule R + W > N. Staleness is whatever the replay
 * produces.
 *
 * Simplified: every operation draws its own replica delays; for a fifth of the
 * replay compactions make each replica late half the time; a write that is
 * refused is not stored anywhere; hinted handoff and read repair are not
 * modelled; and a lost zone stays lost.
 */

export const ZONES = ['az-a', 'az-b', 'az-c'] as const;
export type Zone = (typeof ZONES)[number];
export const LOST_ZONE: Zone = 'az-b';

/** FNV-1a (32 bit) with a final mix, so that short, similar keys spread well. */
export function hashKey(key: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < key.length; i += 1) h = Math.imul(h ^ key.charCodeAt(i), 0x01000193);
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return (h ^ (h >>> 16)) >>> 0;
}

/** Replica `copy` of shard `shard` lives in this zone: copies go round the zones, starting one further for each shard. */
export function zoneOf(shard: number, copy: number): Zone {
  return ZONES[(shard + copy) % ZONES.length] as Zone;
}

// --- Partitioning --------------------------------------------------------------------------

export type PartitionKey = 'merchant' | 'day' | 'order' | 'merchant-bucket';

export interface Workload {
  /** Peak writes and reads per second. */
  writes: number;
  reads: number;
  /** Bytes kept, one copy. */
  bytes: number;
  merchants: number;
  /** The biggest merchant's share of orders at the peak, and averaged over the retention period. */
  topPeak: number;
  topAverage: number;
  buckets: number;
}

export interface ShardLoad {
  shard: number;
  writes: number;
  reads: number;
  bytes: number;
}

const SAMPLED_ORDERS = 40_000;

/** The share of traffic (or data) that lands on each shard. */
function shares(key: PartitionKey, shards: number, load: Workload, top: number): number[] {
  const out = Array.from({ length: shards }, () => 0);
  const add = (id: string, share: number) => {
    const shard = hashKey(id) % shards;
    out[shard] = (out[shard] ?? 0) + share;
  };
  if (key === 'order') {
    for (let i = 0; i < SAMPLED_ORDERS; i += 1) add(`ord-${7_000_000 + i}`, 1 / SAMPLED_ORDERS);
    return out;
  }
  const rest = (1 - top) / (load.merchants - 1);
  for (let m = 0; m < load.merchants; m += 1) {
    const share = m === 0 ? top : rest;
    if (key === 'merchant') add(`mch-${1000 + m}`, share);
    else for (let b = 0; b < load.buckets; b += 1) add(`mch-${1000 + m}#${b}`, share / load.buckets);
  }
  return out;
}

const loads = new Map<string, ShardLoad[]>();

export function loadShards(key: PartitionKey, shards: number, load: Workload): ShardLoad[] {
  const id = `${key}/${shards}/${Object.values(load).join('/')}`;
  const cached = loads.get(id) ?? spread(key, shards, load);
  loads.set(id, cached);
  return cached;
}

function spread(key: PartitionKey, shards: number, load: Workload): ShardLoad[] {
  if (key === 'day') {
    // Range partitioning by date: history is spread evenly, but every new event belongs to today.
    return Array.from({ length: shards }, (_, shard) => ({
      shard,
      writes: shard === shards - 1 ? load.writes : 0,
      reads: shard === shards - 1 ? load.reads : 0,
      bytes: load.bytes / shards,
    }));
  }
  const peak = shares(key, shards, load, load.topPeak);
  const average = shares(key, shards, load, load.topAverage);
  return peak.map((share, shard) => ({ shard, writes: share * load.writes, reads: share * load.reads, bytes: (average[shard] ?? 0) * load.bytes }));
}

// --- Quorums -------------------------------------------------------------------------------

export interface Quorum {
  n: number;
  r: number;
  w: number;
}

/** One replica's part in one write-then-read pair. Times are milliseconds after the write starts. */
export interface ReplicaView {
  copy: number;
  zone: Zone;
  up: boolean;
  /** When this replica has stored the write. */
  storedAt: number;
  /** Whether the read asked this replica, and when it looked the row up. */
  asked: boolean;
  readAt: number;
}

export interface PairResult {
  index: number;
  shard: number;
  zoneLost: boolean;
  replicas: ReplicaView[];
  alive: number;
  /** When W replicas had acknowledged; undefined if the write was refused. */
  ackedAt: number | undefined;
  readStart: number;
  readRefused: boolean;
  /** The read missed a write that had already been acknowledged. */
  stale: boolean;
}

export interface QuorumRun {
  quorum: Quorum;
  shards: number;
  pairs: PairResult[];
  /** Pairs before the zone is lost, and as many after. */
  half: number;
  stale: number;
  freshReads: number;
  refusedWrites: number;
  refusedReads: number;
  /** Acknowledgement latency before the zone is lost. */
  meanAckMs: number;
  slowAckMs: number;
}

export const PAIRS_PER_HALF = 2_000;
/** A replica stores a write late when it is busy: rarely in quiet times, half the time while compactions pile up. */
const LATE_QUIET = 0.02;
const LATE_BUSY = 0.5;
const BUSY_PAIRS: [number, number] = [600, 1_000];

const round1 = (value: number) => Math.round(value * 10) / 10;

function replayPair(index: number, zoneLost: boolean, quorum: Quorum, shards: number, random: () => number): PairResult {
  const position = index % PAIRS_PER_HALF;
  const lateChance = position >= BUSY_PAIRS[0] && position < BUSY_PAIRS[1] ? LATE_BUSY : LATE_QUIET;
  const shard = hashKey(`ord-${7_000_000 + index}`) % shards;
  const replicas: ReplicaView[] = [];
  // Five draws whatever N is, so that changing N does not reshuffle the other replicas' luck.
  for (let copy = 0; copy < 5; copy += 1) {
    const network = 0.5 + random() * 1.5;
    const store = 0.5 + random() * 2;
    // A busy replica (compaction, GC pause, full disk queue) stores the write late, but still answers reads quickly.
    const busy = random() < lateChance ? 40 + random() * 260 : 0;
    const readDelay = 0.5 + random() * 1.5;
    if (copy >= quorum.n) continue;
    const zone = zoneOf(shard, copy);
    replicas.push({ copy, zone, up: !(zoneLost && zone === LOST_ZONE), storedAt: round1(network + store + busy), asked: false, readAt: readDelay });
  }
  const gap = 5 + random() * 60;
  const alive = replicas.filter((replica) => replica.up);
  const acks = alive.map((replica) => replica.storedAt).sort((a, b) => a - b);
  const ackedAt = alive.length >= quorum.w ? acks[quorum.w - 1] : undefined;
  const readStart = round1((ackedAt ?? 0) + gap);
  const readRefused = alive.length < quorum.r;
  if (!readRefused) {
    // The coordinator asks as many replicas as it needs, the quickest ones first.
    const quickest = [...alive].sort((a, b) => a.readAt - b.readAt).slice(0, quorum.r);
    for (const replica of quickest) replica.asked = true;
  }
  for (const replica of replicas) replica.readAt = round1(readStart + replica.readAt);
  const asked = replicas.filter((replica) => replica.asked);
  const stale = ackedAt !== undefined && !readRefused && !asked.some((replica) => replica.storedAt <= replica.readAt);
  return { index, shard, zoneLost, replicas, alive: alive.length, ackedAt, readStart, readRefused, stale };
}

const memo = new Map<string, QuorumRun>();

export function replayQuorum(quorum: Quorum, shards: number): QuorumRun {
  const key = `${quorum.n}/${quorum.r}/${quorum.w}/${shards}`;
  const cached = memo.get(key);
  if (cached) return cached;
  const random = seeded(20_261_224);
  const pairs: PairResult[] = [];
  for (let i = 0; i < PAIRS_PER_HALF * 2; i += 1) pairs.push(replayPair(i, i >= PAIRS_PER_HALF, quorum, shards, random));
  const acks = pairs.flatMap((pair) => (pair.zoneLost || pair.ackedAt === undefined ? [] : [pair.ackedAt])).sort((a, b) => a - b);
  const run: QuorumRun = {
    quorum,
    shards,
    pairs,
    half: PAIRS_PER_HALF,
    stale: pairs.filter((pair) => pair.stale).length,
    freshReads: pairs.filter((pair) => pair.ackedAt !== undefined && !pair.readRefused && !pair.stale).length,
    refusedWrites: pairs.filter((pair) => pair.ackedAt === undefined).length,
    refusedReads: pairs.filter((pair) => pair.readRefused).length,
    meanAckMs: acks.length === 0 ? 0 : round1(acks.reduce((sum, ms) => sum + ms, 0) / acks.length),
    slowAckMs: acks[Math.floor(acks.length * 0.99)] ?? 0,
  };
  memo.set(key, run);
  return run;
}
