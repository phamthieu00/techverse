import { L, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type StatePanel, type TraceBuilder, type TraceLink, type TraceNode } from '@techverse/lab-engine';
import { seededRandom } from '../llm-core/model';
import { dot, exactSearch, normalize, recallAt, type Hit } from './vectors';

/**
 * Embeddings after the first release: two embedding models with incompatible
 * spaces, shortened and quantized vectors, rescoring, and a corpus that keeps
 * changing while it is embedded again.
 *
 * Recall is measured by running the searches. Simplifications, also stated in
 * the lesson: 1,200 synthetic documents instead of millions, 256 numbers per
 * vector where the text says 1,024, exact scans over the compressed vectors
 * instead of a graph index, and memory computed for a corpus of 20 million.
 */

export const DIMS = 256;
/** Every number in the toy stands for four in the vectors that the text talks about. */
export const SCALE = 4;
export const FULL_DIMS = DIMS * SCALE;
export const DOCS = 1_200;
const TOPICS = 60;

function gaussian(random: () => number): number {
  const u = Math.max(random(), 1e-12);
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * random());
}

export type Space = 'embed-a' | 'embed-b';

export interface LifecycleCorpus {
  /** Unit vectors of every document, per model. */
  docs: Record<Space, number[][]>;
  /** One query per entry, embedded by both models, and the document it was written about. */
  queries: { target: number; vector: Record<Space, number[]> }[];
}

/**
 * `embed-a` is trained the Matryoshka way: early numbers carry most of the
 * meaning, how much is left for the tail differs per text. `embed-b` places
 * the same meaning on axes of its own.
 */
function build(): LifecycleCorpus {
  const random = seededRandom(20_26);
  const centres = Array.from({ length: TOPICS }, () => Array.from({ length: DIMS }, () => gaussian(random)));
  const weight = Array.from({ length: DIMS }, (_, i) => (1 + i / 12) ** -0.8);
  const axes = Array.from({ length: DIMS }, (_, i) => ({ i, at: random(), sign: random() < 0.5 ? -1 : 1 })).sort((a, b) => a.at - b.at);
  const embedA = (meaning: number[]) => normalize(meaning.map((value, i) => value * (weight[i] ?? 0)));
  const embedB = (meaning: number[]) => normalize(axes.map((axis, i) => (meaning[axis.i] ?? 0) * axis.sign * (weight[i] ?? 0)));
  const meanings = Array.from({ length: DOCS }, (_, id) => {
    const tail = Math.exp(gaussian(random) * 0.5);
    return (centres[id % TOPICS] ?? []).map((value, i) => (value + gaussian(random) * 0.9) * (i < 16 ? 1 : tail));
  });
  const queries = Array.from({ length: 100 }, (_, n) => {
    const target = (n * 29 + 7) % DOCS;
    const meaning = (meanings[target] ?? []).map((value) => value + gaussian(random) * 0.8);
    return { target, vector: { 'embed-a': embedA(meaning), 'embed-b': embedB(meaning) } };
  });
  return { docs: { 'embed-a': meanings.map(embedA), 'embed-b': meanings.map(embedB) }, queries };
}

let cached: LifecycleCorpus | undefined;
export function corpus(): LifecycleCorpus {
  cached ??= build();
  return cached;
}

// --- Compression ----------------------------------------------------------------------------

export type Precision = 'float32' | 'int8' | 'binary';
export type Originals = 'none' | 'disk' | 'ram';

export interface Storage {
  /** Numbers kept per vector, in toy dimensions. */
  dims: number;
  renormalize: boolean;
  precision: Precision;
  /** The search fetches `10 × oversample` candidates and scores them again. 1 means no second pass. */
  oversample: number;
  /** Where the full float32 vectors live. */
  originals: Originals;
}

export const K = 10;
/** The query that the panels show in detail. */
export const SAMPLE_QUERY = 2;

function shorten(vector: number[], storage: Storage): number[] {
  const head = vector.slice(0, storage.dims);
  return storage.renormalize ? normalize(head) : head;
}

/** One step per dimension: the range seen in the corpus, split into 255 steps. */
function int8Codec(vectors: number[][], dims: number) {
  const low = Array.from({ length: dims }, (_, d) => vectors.reduce((min, v) => Math.min(min, v[d] ?? 0), Infinity));
  const high = Array.from({ length: dims }, (_, d) => vectors.reduce((max, v) => Math.max(max, v[d] ?? 0), -Infinity));
  return (vector: number[]) =>
    vector.map((value, d) => {
      const min = low[d] ?? 0;
      const step = ((high[d] ?? 0) - min) / 255 || 1;
      return min + Math.min(255, Math.max(0, Math.round((value - min) / step))) * step;
    });
}

const signs = (vector: number[]) => vector.map((value) => (value > 0 ? 1 : -1));

/** What the index compares: for ±1 vectors the dot product ranks exactly like the Hamming distance. */
function encoder(docs: number[][], storage: Storage): (vector: number[]) => number[] {
  if (storage.precision === 'binary') return (vector) => signs(shorten(vector, storage));
  if (storage.precision === 'float32') return (vector) => shorten(vector, storage);
  const quantize = int8Codec(docs.map((doc) => shorten(doc, storage)), storage.dims);
  return (vector) => quantize(shorten(vector, storage));
}

export function bytesPerVector(precision: Precision, realDims: number): number {
  return precision === 'float32' ? realDims * 4 : precision === 'int8' ? realDims : realDims / 8;
}

/** Links of an HNSW graph with M = 16: hnswlib documents 8 to 10 bytes per link slot. */
export const GRAPH_BYTES = 144;
export const CORPUS_ROWS = 20_000_000;

export function ramGb(storage: Pick<Storage, 'dims' | 'precision' | 'originals'>, rows = CORPUS_ROWS): number {
  const inMemory = storage.originals === 'ram' ? bytesPerVector('float32', FULL_DIMS) : 0;
  return (rows * (bytesPerVector(storage.precision, storage.dims * SCALE) + GRAPH_BYTES + inMemory)) / 1e9;
}

export interface SearchQuality {
  /** Share of the true top 10 that comes back, averaged over the queries. */
  recall: number;
  /** The same before the second pass. */
  firstPass: number;
  /** Full vectors read per query. */
  reads: number;
  /** One query, for a panel. */
  sample: { truth: Hit[]; first: Hit[]; final: Hit[] };
}

export function measure(storage: Storage): SearchQuality {
  const { docs } = corpus();
  const queries = corpus().queries.slice(0, 40);
  const full = docs['embed-a'];
  const encode = encoder(full, storage);
  const stored = full.map(encode);
  const depth = K * Math.max(1, Math.round(storage.oversample));
  const canRescore = depth > K && storage.originals !== 'none';
  const runs = queries.map((query) => {
    const vector = query.vector['embed-a'];
    const truth = exactSearch(full, vector, 'dot', K).hits;
    const candidates = exactSearch(stored, encode(vector), 'dot', depth).hits;
    const final = canRescore
      ? candidates.map((hit) => ({ id: hit.id, score: dot(vector, full[hit.id] ?? []) })).sort((a, b) => b.score - a.score || a.id - b.id).slice(0, K)
      : candidates.slice(0, K);
    return { truth, first: candidates.slice(0, K), final };
  });
  const mean = (pick: (run: (typeof runs)[number]) => Hit[]) => runs.reduce((sum, run) => sum + recallAt(pick(run), run.truth), 0) / runs.length;
  const sample = runs[SAMPLE_QUERY] ?? { truth: [], first: [], final: [] };
  return { recall: mean((run) => run.final), firstPass: mean((run) => run.first), reads: canRescore ? depth : 0, sample };
}

// --- A corpus that changes while it is embedded again ------------------------------------------

export interface Migration {
  /** Articles whose text is newer than what the new index holds. */
  stale: number[];
  /** Articles created during the backfill that the new index has never seen. */
  missing: number[];
  edits: number;
  created: number;
  /** Per batch: articles embedded so far, and articles already out of date again. */
  progress: { embedded: number; behind: number }[];
}

export const BACKFILL_DOCS = 1_000;
const BATCHES = 10;

/** The backfill walks through the ids; people keep editing and creating articles behind and in front of it. */
export function migrate(dualWrite: boolean): Migration {
  const random = seededRandom(77);
  const version = new Map<number, number>(Array.from({ length: BACKFILL_DOCS }, (_, id) => [id, 1]));
  const indexed = new Map<number, number>();
  const progress: Migration['progress'] = [];
  const behind = () => [...indexed].filter(([id, v]) => v < (version.get(id) ?? 0)).map(([id]) => id);
  let edits = 0;
  let next = BACKFILL_DOCS;
  const change = (id: number) => {
    const v = (version.get(id) ?? 0) + 1;
    version.set(id, v);
    if (dualWrite) indexed.set(id, v);
  };
  for (let batch = 0; batch < BATCHES; batch += 1) {
    const size = BACKFILL_DOCS / BATCHES;
    for (let id = batch * size; id < (batch + 1) * size; id += 1) indexed.set(id, version.get(id) ?? 1);
    for (let i = 0; i < 6; i += 1) {
      change(Math.floor(random() * BACKFILL_DOCS));
      edits += 1;
    }
    for (let i = 0; i < 2; i += 1) {
      change(next);
      next += 1;
    }
    progress.push({ embedded: (batch + 1) * size, behind: behind().length });
  }
  return { stale: behind(), missing: [...version.keys()].filter((id) => !indexed.has(id)), edits, created: next - BACKFILL_DOCS, progress };
}

/** Share of the queries whose own document is in the top 10. */
export function hitRate(stored: number[][], queries: { target: number; vector: number[] }[]): number {
  return queries.filter((query) => exactSearch(stored, query.vector, 'dot', K).hits.some((hit) => hit.id === query.target)).length / Math.max(1, queries.length);
}

// --- Shared stage and panels -----------------------------------------------------------------

const NODES: TraceNode[] = [
  { id: 'app', kind: 'service', label: L('Search service', 'Dịch vụ tìm kiếm'), caption: L('embeds the query', 'embed truy vấn'), position: { x: 0, y: 160 } },
  { id: 'worker', kind: 'process', label: L('Ingest worker', 'Worker nạp dữ liệu'), caption: L('embeds articles', 'embed bài viết'), position: { x: 560, y: 160 } },
  { id: 'source', kind: 'database', label: L('Articles', 'Bài viết'), caption: L('the original text', 'văn bản gốc'), position: { x: 820, y: 160 } },
  { id: 'old', kind: 'storage', label: L('Vector index', 'Vector index'), caption: 'embed-a', position: { x: 280, y: 40 } },
  { id: 'new', kind: 'storage', label: L('New index', 'Index mới'), caption: 'embed-b', position: { x: 280, y: 280 } },
  { id: 'disk', kind: 'storage', label: L('Full vectors', 'Vector đầy đủ'), caption: L('float32, on disk', 'float32, trên đĩa'), position: { x: 280, y: 280 } },
];

const LINKS: TraceLink[] = [
  { id: 'source-worker', a: 'source', b: 'worker', label: L('text', 'văn bản') },
  { id: 'worker-old', a: 'worker', b: 'old', label: L('vectors', 'vector') },
  { id: 'worker-new', a: 'worker', b: 'new', label: L('vectors', 'vector') },
  { id: 'app-old', a: 'app', b: 'old', label: L('search', 'tìm kiếm') },
  { id: 'app-new', a: 'app', b: 'new', label: L('search', 'tìm kiếm') },
  { id: 'app-disk', a: 'app', b: 'disk', label: L('rescore', 'chấm lại') },
];

export function lifecycleStage(id: string, title: LocalizedText, used: string[]): TraceBuilder {
  const nodes = NODES.filter((node) => used.includes(node.id));
  return traceBuilder({ id, title, nodes, links: LINKS.filter((link) => used.includes(link.a) && used.includes(link.b)), lanes: nodes.map((node) => node.id) });
}

/** The true top 10 of one query, and at which place (if any) each search returned them. */
export function samplePanel(quality: SearchQuality): StatePanel {
  const place = (hits: Hit[], id: number) => {
    const at = hits.findIndex((hit) => hit.id === id);
    return at < 0 ? L('lost', 'mất') : String(at + 1);
  };
  return {
    id: 'sample',
    nodeId: 'app',
    title: L('The true top 10 of one query', 'Top 10 thật của một truy vấn'),
    columns: [L('true place', 'hạng thật'), L('document', 'tài liệu'), 'cosine', L('compressed search', 'tìm trên bản nén'), L('final result', 'kết quả cuối')],
    rows: quality.sample.truth.map((hit, i) => [String(i + 1), `doc-${hit.id}`, hit.score.toFixed(3), place(quality.sample.first, hit.id), place(quality.sample.final, hit.id)]),
  };
}
