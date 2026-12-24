/**
 * A tiny, fully deterministic retrieval stack for the RAG Archive's lab and
 * challenge: a fixed corpus, a toy embedding model, sentence-based chunking,
 * cosine similarity, top-k and a threshold. Nothing here calls a real model.
 *
 * The toy embedder is a "bag of concepts": every known word carries a small
 * hand-written vector over 8 concept axes, a text's embedding is the sum of
 * its words' vectors, normalised to length 1. Real embedding models learn
 * hundreds of axes from data, but the geometry they are used with is the same:
 * similar meaning, similar direction, compared with cosine similarity.
 *
 * This module has no imports so it can be reasoned about (and run) on its own.
 */

export const AXES = ['export', 'rate', 'error', 'retry', 'webhook', 'auth', 'people', 'api'] as const;
export const DIMENSIONS = AXES.length;

export type EmbeddingModel = 'toy-embed-v1' | 'toy-embed-v2';

type Sparse = [axis: number, weight: number][];

const LEXICON: Record<string, Sparse> = {
  export: [[0, 1]],
  exports: [[0, 1]],
  bulk: [[0, 0.6]],
  jobs: [[0, 0.4]],
  asynchronous: [[0, 0.3]],
  csv: [[0, 0.5]],
  requests: [[1, 0.8], [7, 0.3]],
  request: [[1, 0.8], [7, 0.3]],
  minute: [[1, 0.7], [3, 0.2]],
  limit: [[1, 1]],
  limits: [[1, 1]],
  rate: [[1, 1]],
  counted: [[1, 0.5]],
  count: [[1, 0.5]],
  exceed: [[2, 0.6], [1, 0.5]],
  '429': [[2, 1], [1, 0.4]],
  too: [[2, 0.2]],
  many: [[2, 0.2]],
  unauthorized: [[2, 0.6], [5, 0.6]],
  '401': [[2, 0.6], [5, 0.6]],
  fail: [[2, 0.7]],
  failed: [[2, 0.7]],
  retry: [[3, 1]],
  retrying: [[3, 1]],
  retried: [[3, 1]],
  wait: [[3, 0.8]],
  seconds: [[3, 0.6]],
  after: [[3, 0.3]],
  backoff: [[3, 0.9]],
  exponential: [[3, 0.5]],
  hours: [[3, 0.4]],
  long: [[3, 0.4]],
  time: [[3, 0.3]],
  out: [[3, 0.1]],
  webhook: [[4, 1]],
  webhooks: [[4, 1]],
  delivery: [[4, 0.9]],
  deliveries: [[4, 0.9]],
  signed: [[4, 0.4], [5, 0.5]],
  signature: [[4, 0.4], [5, 0.5]],
  secret: [[5, 0.6], [4, 0.3]],
  key: [[5, 1]],
  keys: [[5, 1]],
  revoked: [[5, 0.8]],
  revoke: [[5, 0.8]],
  rotate: [[5, 0.8]],
  dashboard: [[5, 0.4]],
  settings: [[5, 0.3]],
  created: [[5, 0.2]],
  parental: [[6, 1]],
  leave: [[6, 1]],
  holiday: [[6, 0.8]],
  policy: [[6, 0.4], [7, 0.3]],
  api: [[7, 1]],
  header: [[7, 0.6]],
  user: [[7, 0.3], [6, 0.2]],
  ip: [[7, 0.3]],
  address: [[7, 0.3]],
};

/**
 * toy-embed-v2 is a different model with the same dimension count: it has
 * learned its own axes, so the concept that v1 stores on axis 1 lives on
 * another axis (sometimes with the opposite sign) in v2.
 */
const V2_AXIS = [3, 6, 0, 7, 2, 4, 1, 5];
const V2_SIGN = [1, -1, 1, 1, -1, 1, 1, -1];

export function words(text: string): string[] {
  return text.toLowerCase().split(/[^a-z0-9]+/).filter((word) => word !== '');
}

/** Approximate token count: about 4 characters per token for English text. A real tokenizer gives different numbers. */
export function approxTokens(text: string): number {
  return Math.ceil(text.length / 4);
}

export function embed(text: string, model: EmbeddingModel): number[] {
  const raw = new Array<number>(DIMENSIONS).fill(0);
  for (const word of words(text)) {
    for (const [axis, weight] of LEXICON[word] ?? []) raw[axis] = (raw[axis] ?? 0) + weight;
  }
  const norm = Math.sqrt(raw.reduce((sum, value) => sum + value * value, 0));
  const unit = norm === 0 ? raw : raw.map((value) => value / norm);
  if (model === 'toy-embed-v1') return unit;
  const out = new Array<number>(DIMENSIONS).fill(0);
  unit.forEach((value, axis) => {
    out[V2_AXIS[axis] ?? axis] = value * (V2_SIGN[axis] ?? 1);
  });
  return out;
}

/** cos(a, b) = (a · b) / (|a| × |b|); 0 when either vector is all zeros. */
export function cosine(a: number[], b: number[]): number {
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < Math.max(a.length, b.length); i += 1) {
    const x = a[i] ?? 0;
    const y = b[i] ?? 0;
    dot += x * y;
    na += x * x;
    nb += y * y;
  }
  if (na === 0 || nb === 0) return 0;
  return dot / (Math.sqrt(na) * Math.sqrt(nb));
}

export function formatVector(vector: number[]): string {
  return `[${vector.map((value) => value.toFixed(2)).join(', ')}]`;
}

// --- Corpus ---------------------------------------------------------------------

export interface Sentence {
  /** `doc#n`, 1-based within its document. */
  id: string;
  doc: string;
  index: number;
  text: string;
}

const DOCS: Record<string, string[]> = {
  'rate-limits.md': [
    'The Export API allows 60 requests per minute for each API key.',
    'The limit is counted per key, not per user or per IP address.',
    'If you exceed the limit, the API answers 429 Too Many Requests.',
    'The Retry-After header gives the number of seconds to wait before retrying.',
    'Bulk exports run as asynchronous jobs and do not count against the limit.',
  ],
  'webhooks.md': [
    'Webhook deliveries time out after 10 seconds.',
    'Failed deliveries are retried with exponential backoff for up to 24 hours.',
    'Each delivery is signed with your webhook secret in the X-Signature header.',
  ],
  'auth.md': [
    'API keys are created in the dashboard under Settings.',
    'A revoked key fails with 401 Unauthorized.',
    'Rotate keys every 90 days.',
  ],
};

export const CORPUS: Sentence[] = Object.entries(DOCS).flatMap(([doc, texts]) =>
  texts.map((text, index) => ({ id: `${doc}#${index + 1}`, doc, index: index + 1, text })),
);

export interface Chunk {
  /** `doc#first-last` (sentence numbers). */
  id: string;
  doc: string;
  sentences: string[];
  text: string;
  tokens: number;
}

export interface ChunkingOptions {
  /** Sentences per chunk. */
  size: number;
  /** Sentences repeated from the end of one chunk at the start of the next. */
  overlap: number;
}

/** Sentence-window chunking that never crosses a document boundary. */
export function chunkCorpus({ size, overlap }: ChunkingOptions): Chunk[] {
  const width = Math.max(1, Math.round(size));
  const shared = Math.min(width - 1, Math.max(0, Math.round(overlap)));
  const step = width - shared;
  const chunks: Chunk[] = [];
  for (const doc of Object.keys(DOCS)) {
    const sentences = CORPUS.filter((sentence) => sentence.doc === doc);
    for (let start = 0; start < sentences.length; start += step) {
      const window = sentences.slice(start, start + width);
      const first = window[0];
      const last = window[window.length - 1];
      if (!first || !last) break;
      const text = window.map((sentence) => sentence.text).join(' ');
      chunks.push({
        id: first === last ? `${doc}#${first.index}` : `${doc}#${first.index}-${last.index}`,
        doc,
        sentences: window.map((sentence) => sentence.id),
        text,
        tokens: approxTokens(text),
      });
      if (start + width >= sentences.length) break;
    }
  }
  return chunks;
}

export interface IndexedChunk extends Chunk {
  vector: number[];
}

export interface VectorIndex {
  model: EmbeddingModel;
  chunks: IndexedChunk[];
}

export function buildIndex(chunks: Chunk[], model: EmbeddingModel): VectorIndex {
  return { model, chunks: chunks.map((chunk) => ({ ...chunk, vector: embed(chunk.text, model) })) };
}

export interface ScoredChunk {
  chunk: IndexedChunk;
  /** Cosine similarity, rounded to 3 decimals so every view shows the same number. */
  score: number;
}

export interface RetrievalResult {
  query: string;
  queryModel: EmbeddingModel;
  queryVector: number[];
  /** Every chunk, best first. */
  ranked: ScoredChunk[];
  /** The first `topK` of `ranked`. */
  top: ScoredChunk[];
  /** `top` filtered by the threshold: what goes into the prompt. */
  kept: ScoredChunk[];
  contextTokens: number;
}

export interface RetrievalOptions {
  topK: number;
  threshold: number;
  queryModel: EmbeddingModel;
}

export function retrieve(index: VectorIndex, query: string, { topK, threshold, queryModel }: RetrievalOptions): RetrievalResult {
  const queryVector = embed(query, queryModel);
  const ranked = index.chunks
    .map((chunk) => ({ chunk, score: Math.round(cosine(queryVector, chunk.vector) * 1000) / 1000 }))
    .sort((a, b) => b.score - a.score || a.chunk.id.localeCompare(b.chunk.id));
  const top = ranked.slice(0, Math.max(1, Math.round(topK)));
  const kept = top.filter((entry) => entry.score >= threshold);
  return { query, queryModel, queryVector, ranked, top, kept, contextTokens: kept.reduce((sum, entry) => sum + entry.chunk.tokens, 0) };
}

/** Which of the `needed` sentences made it into the prompt. */
export function coverage(result: RetrievalResult, needed: string[]): { found: string[]; missing: string[] } {
  const present = new Set(result.kept.flatMap((entry) => entry.chunk.sentences));
  return { found: needed.filter((id) => present.has(id)), missing: needed.filter((id) => !present.has(id)) };
}

export function sentenceText(id: string): string {
  return CORPUS.find((sentence) => sentence.id === id)?.text ?? id;
}
