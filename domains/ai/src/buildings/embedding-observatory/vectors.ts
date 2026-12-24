import { seededRandom } from '../llm-core/model';

/**
 * A small, fully deterministic vector-search engine for the Embedding
 * Observatory: synthetic embedding corpora, the three common similarity
 * metrics, exact (brute-force) k-nearest-neighbour search, and an IVF-Flat
 * approximate index (k-means coarse quantizer + inverted lists + `nprobe`).
 *
 * Everything is computed. Recall numbers in the lab, the visualizations and
 * the challenge come from running these functions, not from tables.
 *
 * Simplifications, also stated in the lesson: vectors have 16 dimensions
 * instead of hundreds, the corpus has a few thousand rows instead of millions,
 * and "latency" is counted as distance computations per query, which is what
 * dominates the cost of a flat or IVF scan on real hardware.
 */

export type Metric = 'cosine' | 'dot' | 'l2';

export const METRICS: Metric[] = ['cosine', 'dot', 'l2'];

export function dot(a: number[], b: number[]): number {
  let sum = 0;
  for (let i = 0; i < a.length; i += 1) sum += (a[i] ?? 0) * (b[i] ?? 0);
  return sum;
}

export function norm(a: number[]): number {
  return Math.sqrt(dot(a, a));
}

export function normalize(a: number[]): number[] {
  const length = norm(a);
  return length === 0 ? a.slice() : a.map((value) => value / length);
}

export function cosineSim(a: number[], b: number[]): number {
  const na = norm(a);
  const nb = norm(b);
  return na === 0 || nb === 0 ? 0 : dot(a, b) / (na * nb);
}

export function l2(a: number[], b: number[]): number {
  let sum = 0;
  for (let i = 0; i < a.length; i += 1) {
    const d = (a[i] ?? 0) - (b[i] ?? 0);
    sum += d * d;
  }
  return Math.sqrt(sum);
}

/** Higher is closer, for every metric: L2 is negated so one sort order works everywhere. */
export function score(metric: Metric, a: number[], b: number[]): number {
  if (metric === 'dot') return dot(a, b);
  if (metric === 'cosine') return cosineSim(a, b);
  return -l2(a, b);
}

// --- Synthetic corpora ---------------------------------------------------------------

function gaussian(random: () => number): number {
  const u = Math.max(random(), 1e-12);
  const v = random();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

export interface Item {
  id: number;
  topic: number;
  tenant: string;
  /** As the embedding model returned it: unit length, or not, depending on the corpus. */
  vector: number[];
}

export interface TenantShare {
  id: string;
  /** Relative weight per topic: how much of each topic this tenant writes about. */
  weight: (topic: number) => number;
}

export interface CorpusSpec {
  seed: number;
  size: number;
  dims: number;
  topics: number;
  /** Spread of points around their topic centre, per dimension. */
  spread: number;
  /** If true, vector lengths vary (log-normal), as with models that do not normalise their output. */
  unnormalized: boolean;
  tenants?: TenantShare[];
}

export interface Corpus {
  spec: CorpusSpec;
  centres: number[][];
  items: Item[];
}

function pointNear(centre: number[], spread: number, random: () => number): number[] {
  return normalize(centre.map((value) => value + gaussian(random) * spread));
}

export function makeCorpus(spec: CorpusSpec): Corpus {
  const random = seededRandom(spec.seed);
  const centres = Array.from({ length: spec.topics }, () => normalize(Array.from({ length: spec.dims }, () => gaussian(random))));
  const tenants = spec.tenants ?? [{ id: 'default', weight: () => 1 }];
  const pairs = tenants.flatMap((tenant) => centres.map((_, topic) => ({ tenant: tenant.id, topic, weight: tenant.weight(topic) })));
  const total = pairs.reduce((sum, pair) => sum + pair.weight, 0);
  const items: Item[] = [];
  for (let id = 0; id < spec.size; id += 1) {
    let u = random() * total;
    let chosen = pairs[pairs.length - 1];
    for (const pair of pairs) {
      u -= pair.weight;
      if (u < 0) {
        chosen = pair;
        break;
      }
    }
    const topic = chosen?.topic ?? 0;
    const direction = pointNear(centres[topic] ?? [], spec.spread, random);
    const length = spec.unnormalized ? Math.exp(gaussian(random) * 0.45) : 1;
    items.push({ id, topic, tenant: chosen?.tenant ?? 'default', vector: direction.map((value) => value * length) });
  }
  return { spec, centres, items };
}

/** Query vectors: a point near a topic centre, unit length (query embeddings are short texts). */
export function makeQueries(corpus: Corpus, count: number, seed: number, topics?: number[]): { topic: number; vector: number[] }[] {
  const random = seededRandom(seed);
  return Array.from({ length: count }, (_, index) => {
    const topic = topics ? (topics[index % topics.length] ?? 0) : Math.floor(random() * corpus.spec.topics);
    return { topic, vector: pointNear(corpus.centres[topic] ?? [], corpus.spec.spread, random) };
  });
}

// --- Exact search -------------------------------------------------------------------

export interface Hit {
  id: number;
  score: number;
}

const byScore = (a: Hit, b: Hit) => b.score - a.score || a.id - b.id;

export interface SearchResult {
  hits: Hit[];
  /** Distance computations spent on this query. */
  cost: number;
}

/** Brute force: score every stored vector (that passes the filter) and keep the best k. */
export function exactSearch(vectors: number[][], query: number[], metric: Metric, k: number, accept?: (id: number) => boolean): SearchResult {
  const hits: Hit[] = [];
  vectors.forEach((vector, id) => {
    if (accept && !accept(id)) return;
    hits.push({ id, score: score(metric, query, vector) });
  });
  hits.sort(byScore);
  return { hits: hits.slice(0, k), cost: hits.length };
}

// --- IVF-Flat -----------------------------------------------------------------------

export interface IvfIndex {
  metric: Metric;
  nlist: number;
  centroids: number[][];
  /** Item ids per list. */
  lists: number[][];
  vectors: number[][];
}

/**
 * Lloyd's k-means with a seeded random initialisation and a fixed number of
 * iterations, assigning by the index metric (as FAISS does when the coarse
 * quantizer uses the same metric as the index). Empty lists keep their
 * previous centroid.
 */
export function buildIvf(vectors: number[][], nlist: number, metric: Metric, seed = 7, iterations = 10): IvfIndex {
  const random = seededRandom(seed);
  const order = vectors.map((_, index) => index);
  for (let i = order.length - 1; i > 0; i -= 1) {
    const j = Math.floor(random() * (i + 1));
    [order[i], order[j]] = [order[j] ?? 0, order[i] ?? 0];
  }
  const lists = Math.max(1, Math.min(nlist, vectors.length));
  let centroids = order.slice(0, lists).map((index) => (vectors[index] ?? []).slice());
  let assignment: number[] = [];
  const nearest = (vector: number[]) => {
    let best = 0;
    let bestScore = -Infinity;
    centroids.forEach((centroid, c) => {
      const s = score(metric, vector, centroid);
      if (s > bestScore) {
        bestScore = s;
        best = c;
      }
    });
    return best;
  };
  for (let iteration = 0; iteration < iterations; iteration += 1) {
    assignment = vectors.map(nearest);
    const sums = centroids.map((centroid) => centroid.map(() => 0));
    const counts = centroids.map(() => 0);
    vectors.forEach((vector, id) => {
      const c = assignment[id] ?? 0;
      counts[c] = (counts[c] ?? 0) + 1;
      vector.forEach((value, d) => {
        const row = sums[c];
        if (row) row[d] = (row[d] ?? 0) + value;
      });
    });
    centroids = centroids.map((centroid, c) => {
      const count = counts[c] ?? 0;
      return count === 0 ? centroid : (sums[c] ?? []).map((value) => value / count);
    });
  }
  assignment = vectors.map(nearest);
  const buckets: number[][] = centroids.map(() => []);
  assignment.forEach((c, id) => buckets[c]?.push(id));
  return { metric, nlist: lists, centroids, lists: buckets, vectors };
}

export interface IvfResult extends SearchResult {
  /** List numbers probed, closest first. */
  probed: number[];
  /** Vectors scored inside the probed lists. */
  scanned: number;
}

/**
 * Score the query against every centroid, open the `nprobe` closest lists and
 * scan their vectors. `accept` filters inside the scan (a filtered search);
 * without it the caller can only filter the k results afterwards.
 */
export function searchIvf(index: IvfIndex, query: number[], nprobe: number, k: number, accept?: (id: number) => boolean): IvfResult {
  const ranked = index.centroids.map((centroid, c) => ({ id: c, score: score(index.metric, query, centroid) })).sort(byScore);
  const probed = ranked.slice(0, Math.max(1, Math.min(nprobe, index.nlist))).map((entry) => entry.id);
  const hits: Hit[] = [];
  let scanned = 0;
  for (const list of probed) {
    for (const id of index.lists[list] ?? []) {
      if (accept && !accept(id)) continue;
      scanned += 1;
      hits.push({ id, score: score(index.metric, query, index.vectors[id] ?? []) });
    }
  }
  hits.sort(byScore);
  return { hits: hits.slice(0, k), cost: index.nlist + scanned, probed, scanned };
}

/** recall@k: the share of the true k nearest neighbours that the search returned. */
export function recallAt(found: Hit[], truth: Hit[]): number {
  if (truth.length === 0) return 1;
  const ids = new Set(found.map((hit) => hit.id));
  return truth.filter((hit) => ids.has(hit.id)).length / truth.length;
}

export const fixed = (value: number, digits = 2) => value.toFixed(digits);

export function listSizes(index: IvfIndex): { min: number; max: number; mean: number; empty: number } {
  const sizes = index.lists.map((list) => list.length);
  return {
    min: Math.min(...sizes),
    max: Math.max(...sizes),
    mean: sizes.reduce((sum, size) => sum + size, 0) / Math.max(1, sizes.length),
    empty: sizes.filter((size) => size === 0).length,
  };
}
