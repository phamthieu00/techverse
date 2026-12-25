import { L, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type StatePanel, type TraceBuilder, type TraceLink, type TraceNode } from '@techverse/lab-engine';
import { seededRandom } from '../llm-core/model';

/**
 * A retrieval pipeline in several stages: a keyword index (BM25) beside a
 * vector index, reciprocal rank fusion, a reranker, a version filter, and
 * chunks that may or may not carry the heading they were cut from.
 *
 * BM25 and the fusion are the real formulas. The two models are toys: the
 * embedder knows groups of synonyms and treats every error code as "an error
 * code", the reranker adds how many of the question's rare words occur in the
 * text. Latency is a fixed cost per stage. The searches are exact scans.
 */

export type Version = 'v2' | 'v3';

export interface Page {
  id: string;
  /** The heading above the chunk. */
  title: string;
  body: string;
  version: Version;
}

export type QuestionKind = 'identifier' | 'described';

export interface Question {
  text: string;
  version: Version;
  kind: QuestionKind;
  /** The one page that answers it. */
  answer: string;
}

// --- Corpus -----------------------------------------------------------------------------------

const CAUSES = [
  'the issuer declined the card',
  'the card has expired',
  'the amount exceeds the limit of the card',
  'the currency is not enabled for this shop',
  'the capture was sent after the authorization had lapsed',
  'the refund is larger than the captured amount',
  'the billing address does not match the bank record',
  'the bank did not answer in time',
  'the token was already used',
  'the merchant account is suspended',
];
const ACTIONS = ['Ask the customer for another card.', 'Send the request again after a minute.', 'Check the shop settings.', 'Create a new authorization first.', 'Contact support with the request id.', 'Do not send it again.', 'Correct the amount.'];

/** The same code can mean something else in the next major version, so the texts are shifted by version. */
function errorPages(version: Version, count: number, shift: number): Page[] {
  return Array.from({ length: count }, (_, i) => {
    const code = 4_001 + i;
    const at = i + shift;
    return { id: `pay-${code}@${version}`, title: `Error PAY-${code}`, body: `The payment was rejected because ${CAUSES[at % CAUSES.length] ?? ''}. ${ACTIONS[at % ACTIONS.length] ?? ''}`, version };
  });
}

const GUIDES: [slug: string, title: string, v3: string, v2: string][] = [
  ['double-capture', 'Duplicate captures', 'Send an idempotency key with every capture. A duplicate capture is voided automatically within an hour.', 'Send an idempotency key with every capture. Void a duplicate capture by hand in the console.'],
  ['refund-time', 'Refund timing', 'A refund reaches the bank within three working days.', 'A refund reaches the bank within ten working days.'],
  ['sso', 'Single sign-on', 'Connect an identity provider under Security. Existing passwords stop working at once.', 'Single sign-on is available on request. Existing passwords keep working.'],
  ['parcel-late', 'Carrier delays', 'When a carrier reports a delay, the shipment page shows a new date.', 'When a carrier reports a delay, contact the warehouse.'],
  ['webhook-retry', 'Webhook retries', 'An undelivered webhook is retried for three days with growing pauses.', 'An undelivered webhook is retried five times.'],
  ['rate-limit', 'Rate limits', 'It is 600 per minute for each key. Beyond that the answer is 429.', 'It is 100 per minute for each key. Beyond that the answer is 429.'],
  ['vat-invoice', 'VAT invoices', 'Invoices with a VAT number are created after the shipment leaves.', 'Invoices with a VAT number must be requested by email.'],
  ['cancel-order', 'Cancelling orders', 'An order can be cancelled until it is packed.', 'An order can be cancelled within 30 minutes.'],
  ['export', 'Data export', 'Exports run in the background and arrive as a download link.', 'Exports are limited to 10,000 rows.'],
  ['address-change', 'Address changes', 'The destination can be edited until a label is printed.', 'The destination cannot be edited. Cancel and order again.'],
];

export const PAGES: Page[] = [
  ...errorPages('v3', 120, 0),
  ...errorPages('v2', 60, 3),
  ...GUIDES.flatMap(([slug, title, v3, v2]): Page[] => [
    { id: `${slug}@v3`, title, body: v3, version: 'v3' },
    { id: `${slug}@v2`, title, body: v2, version: 'v2' },
  ]),
];

const identifier = (code: number, version: Version, text: string): Question => ({ text, version, kind: 'identifier', answer: `pay-${code}@${version}` });
const described = (slug: string, version: Version, text: string): Question => ({ text, version, kind: 'described', answer: `${slug}@${version}` });

export const QUESTIONS: Question[] = [
  identifier(4012, 'v3', 'What does PAY-4012 mean?'),
  identifier(4047, 'v3', 'Checkout stops with PAY-4047'),
  identifier(4103, 'v3', 'We keep getting PAY-4103'),
  identifier(4088, 'v3', 'How do I fix PAY-4088?'),
  identifier(4031, 'v2', 'What does PAY-4031 mean?'),
  identifier(4116, 'v3', 'Customer reports error PAY-4116'),
  described('double-capture', 'v3', 'A customer was charged twice'),
  described('refund-time', 'v3', 'How long until the money is back?'),
  described('sso', 'v3', 'Can staff log in with our company accounts?'),
  described('parcel-late', 'v3', 'The package is late'),
  described('webhook-retry', 'v2', 'Our server was down, do we lose the callbacks?'),
  described('rate-limit', 'v3', 'How many requests may we send?'),
  described('vat-invoice', 'v2', 'I need a receipt with our tax number'),
  described('address-change', 'v3', 'The buyer moved to another street'),
];

// --- Text analysis and BM25 ---------------------------------------------------------------------

/** `standard` splits at punctuation and keeps numbers, `simple` keeps letters only, like the Elasticsearch analyzers of that name. */
export type Analyzer = 'standard' | 'simple';

export function analyze(text: string, analyzer: Analyzer): string[] {
  const split = analyzer === 'standard' ? /[^a-z0-9]+/ : /[^a-z]+/;
  return text.toLowerCase().split(split).filter((token) => token !== '');
}

const K1 = 1.2;
const B = 0.75;

export interface Ranked {
  id: string;
  score: number;
}

const byScore = (a: Ranked, b: Ranked) => b.score - a.score || a.id.localeCompare(b.id);

/** ln(1 + (N − n + 0.5) / (n + 0.5)): rare terms weigh more, and the weight never turns negative. */
export function idf(total: number, containing: number): number {
  return Math.log(1 + (total - containing + 0.5) / (containing + 0.5));
}

export function bm25(texts: Map<string, string>, query: string, indexAnalyzer: Analyzer, queryAnalyzer: Analyzer = indexAnalyzer): Ranked[] {
  const docs = [...texts].map(([id, text]) => ({ id, tokens: analyze(text, indexAnalyzer) }));
  const average = docs.reduce((sum, doc) => sum + doc.tokens.length, 0) / Math.max(1, docs.length);
  const terms = [...new Set(analyze(query, queryAnalyzer))].map((term) => ({ term, weight: idf(docs.length, docs.filter((doc) => doc.tokens.includes(term)).length) }));
  return docs
    .map(({ id, tokens }) => ({
      id,
      score: terms.reduce((sum, { term, weight }) => {
        const tf = tokens.filter((token) => token === term).length;
        return sum + (weight * tf * (K1 + 1)) / (tf + K1 * (1 - B + (B * tokens.length) / average));
      }, 0),
    }))
    .filter((entry) => entry.score > 0)
    .sort(byScore);
}

// --- Toy embedder ---------------------------------------------------------------------------------

/** Every group of synonyms is one axis. An error code is just "an error code": its digits leave no trace. */
const CONCEPTS: string[][] = [
  ['error', 'rejected', 'stops', 'fix'],
  ['payment', 'charged', 'capture', 'captures', 'captured', 'checkout'],
  ['refund', 'money', 'back', 'reimburse'],
  ['duplicate', 'twice', 'idempotency'],
  ['sign', 'passwords', 'log', 'identity', 'accounts', 'staff', 'company'],
  ['carrier', 'shipment', 'package', 'parcel', 'delay', 'delays', 'late'],
  ['webhook', 'webhooks', 'callbacks', 'undelivered', 'retried', 'retries', 'server', 'down'],
  ['rate', 'limits', 'per', 'requests', 'many', '429'],
  ['vat', 'tax', 'receipt', 'invoices'],
  ['cancel', 'cancelled', 'cancelling'],
  ['export', 'exports', 'download', 'rows'],
  ['address', 'destination', 'street', 'moved', 'label'],
  ['card', 'issuer', 'bank'],
  ['currency', 'amount'],
  ['days', 'long', 'timing', 'within', 'until'],
];

function meaning(text: string): number[] {
  const vector = CONCEPTS.map(() => 0);
  for (const token of analyze(text, 'standard')) {
    const isCode = /^4\d{3}$/.test(token);
    CONCEPTS.forEach((group, axis) => {
      if (group.includes(token) || (isCode && axis === 0)) vector[axis] = (vector[axis] ?? 0) + 1;
    });
    if (token === 'pay') vector[1] = (vector[1] ?? 0) + 1;
  }
  const length = Math.sqrt(vector.reduce((sum, value) => sum + value * value, 0));
  return length === 0 ? vector : vector.map((value) => value / length);
}

/**
 * A page vector is written before anybody asks a question, so it blurs: a
 * little of every other topic, different for each text but always the same.
 */
export const BLUR = 0.7;
const pageVectors = new Map<string, number[]>();
function pageVector(text: string, blur: number): number[] {
  const key = `${blur} ${text}`;
  const known = pageVectors.get(key);
  if (known) return known;
  const random = seededRandom([...text].reduce((hash, char) => (hash * 31 + char.charCodeAt(0)) % 1_000_003, 28));
  const blurred = meaning(text).map((value) => value + (random() - 0.5) * 2 * blur);
  const length = Math.sqrt(blurred.reduce((sum, value) => sum + value * value, 0));
  const vector = blurred.map((value) => value / length);
  pageVectors.set(key, vector);
  return vector;
}

const dot = (a: number[], b: number[]) => a.reduce((sum, value, i) => sum + value * (b[i] ?? 0), 0);

export function vectorSearch(texts: Map<string, string>, query: string, blur = BLUR): Ranked[] {
  const q = meaning(query);
  return [...texts].map(([id, text]) => ({ id, score: dot(q, pageVector(text, blur)) })).sort(byScore);
}

// --- Fusion and reranking ---------------------------------------------------------------------------

export const RRF_K = 60;

/** Reciprocal rank fusion: only places count, never scores. */
export function fuse(lists: { ranked: Ranked[]; weight: number }[]): Ranked[] {
  const total = new Map<string, number>();
  for (const { ranked, weight } of lists) ranked.forEach((entry, i) => total.set(entry.id, (total.get(entry.id) ?? 0) + weight / (RRF_K + i + 1)));
  return [...total].map(([id, score]) => ({ id, score })).sort(byScore);
}

/** The toy cross-encoder reads question and text together: similar meaning, plus the share of rare question words that occur. */
export function rerank(texts: Map<string, string>, query: string, candidates: Ranked[]): Ranked[] {
  const all = [...texts.values()].map((text) => new Set(analyze(text, 'standard')));
  const terms = [...new Set(analyze(query, 'standard'))].map((term) => ({ term, count: all.filter((tokens) => tokens.has(term)).length })).filter((entry) => entry.count > 0).map((entry) => ({ term: entry.term, weight: idf(all.length, entry.count) }));
  const weight = terms.reduce((sum, entry) => sum + entry.weight, 0) || 1;
  const q = meaning(query);
  return candidates
    .map(({ id }) => {
      const text = texts.get(id) ?? '';
      const tokens = new Set(analyze(text, 'standard'));
      const coverage = terms.reduce((sum, entry) => sum + (tokens.has(entry.term) ? entry.weight : 0), 0) / weight;
      return { id, score: 0.6 * dot(q, meaning(text)) + 0.4 * coverage };
    })
    .sort(byScore);
}

// --- The pipeline --------------------------------------------------------------------------------------

export interface Pipeline {
  retriever: 'vector' | 'keyword' | 'hybrid';
  /** Candidates taken from each retriever. */
  candidates: number;
  /** How many fused candidates the reranker reads; 0 switches it off. */
  rerankDepth: number;
  /** Chunks that go into the prompt. */
  finalK: number;
  /** `post` drops the wrong version from the final list, `pre` searches the right version only. */
  filter: 'none' | 'post' | 'pre';
  /** Put the heading in front of each chunk before indexing it. */
  headings: boolean;
  indexAnalyzer: Analyzer;
  queryAnalyzer: Analyzer;
  keywordWeight: number;
  /** How much meaning a page vector loses. A larger embedding model loses less. */
  blur?: number;
}

/** Milliseconds per stage, and tokens per chunk in the prompt: assumptions of this toy. */
export const COST = { embed: 20, search: 15, pair: 4, chunkTokens: 200 };

/** Every stage in place. The scenarios, the lab and the challenge start from here or lead here. */
export const TUNED: Pipeline = { retriever: 'hybrid', candidates: 30, rerankDepth: 40, finalK: 5, filter: 'pre', headings: true, indexAnalyzer: 'standard', queryAnalyzer: 'standard', keywordWeight: 1 };

/** What a prompt may cost, in the lab and in the challenge. */
export const LIMITS = { recall: 0.95, latencyMs: 250, contextTokens: 1_000 };

export interface Retrieval {
  vector: Ranked[];
  keyword: Ranked[];
  fused: Ranked[];
  reranked: Ranked[];
  final: Page[];
  latencyMs: number;
}

const PAGE_BY_ID = new Map(PAGES.map((page) => [page.id, page]));

export function retrieve(question: Question, p: Pipeline): Retrieval {
  const pages = p.filter === 'pre' ? PAGES.filter((page) => page.version === question.version) : PAGES;
  const texts = new Map(pages.map((page) => [page.id, p.headings ? `${page.title}. ${page.body}` : page.body]));
  const vector = p.retriever === 'keyword' ? [] : vectorSearch(texts, question.text, p.blur).slice(0, p.candidates);
  const keyword = p.retriever === 'vector' ? [] : bm25(texts, question.text, p.indexAnalyzer, p.queryAnalyzer).slice(0, p.candidates);
  const fused = fuse([{ ranked: vector, weight: 1 }, { ranked: keyword, weight: p.keywordWeight }].filter((list) => list.ranked.length > 0));
  const read = fused.slice(0, p.rerankDepth);
  const reranked = p.rerankDepth === 0 ? fused : rerank(texts, question.text, read);
  const final = reranked
    .slice(0, p.finalK)
    .flatMap((entry) => PAGE_BY_ID.get(entry.id) ?? [])
    .filter((page) => p.filter !== 'post' || page.version === question.version);
  // Both searches run at the same time.
  return { vector, keyword, fused, reranked, final, latencyMs: (p.retriever === 'keyword' ? 0 : COST.embed) + COST.search + read.length * COST.pair };
}

export interface Report {
  /** Share of questions whose page reaches the prompt. */
  recall: number;
  byKind: Record<QuestionKind, { asked: number; found: number }>;
  /** Chunks of another version in all prompts together. */
  wrongVersion: number;
  /** The slowest question. */
  latencyMs: number;
  contextTokens: number;
  runs: { question: Question; result: Retrieval; found: boolean }[];
}

export function evaluatePipeline(p: Pipeline): Report {
  const runs = QUESTIONS.map((question) => {
    const result = retrieve(question, p);
    return { question, result, found: result.final.some((page) => page.id === question.answer) };
  });
  const kind = (k: QuestionKind) => {
    const own = runs.filter((run) => run.question.kind === k);
    return { asked: own.length, found: own.filter((run) => run.found).length };
  };
  return {
    recall: runs.filter((run) => run.found).length / runs.length,
    byKind: { identifier: kind('identifier'), described: kind('described') },
    wrongVersion: runs.reduce((sum, run) => sum + run.result.final.filter((page) => page.version !== run.question.version).length, 0),
    latencyMs: Math.max(...runs.map((run) => run.result.latencyMs)),
    contextTokens: Math.max(...runs.map((run) => run.result.final.length)) * COST.chunkTokens,
    runs,
  };
}

/** 1-based place of a page in a list, or undefined. */
export function placeOf(ranked: { id: string }[], id: string): number | undefined {
  const at = ranked.findIndex((entry) => entry.id === id);
  return at < 0 ? undefined : at + 1;
}

// --- Shared stage and panels -----------------------------------------------------------------------------

const NODES: TraceNode[] = [
  { id: 'app', kind: 'service', label: L('Assistant', 'Trợ lý'), caption: L('support chat', 'chat hỗ trợ'), position: { x: 0, y: 160 } },
  { id: 'vector', kind: 'storage', label: L('Vector index', 'Vector index'), caption: L('by meaning', 'theo ý nghĩa'), position: { x: 280, y: 20 } },
  { id: 'keyword', kind: 'storage', label: L('Keyword index', 'Keyword index'), caption: 'BM25', position: { x: 280, y: 300 } },
  { id: 'fusion', kind: 'process', label: L('Fusion', 'Hợp nhất'), caption: L('by rank', 'theo thứ hạng'), position: { x: 540, y: 160 } },
  { id: 'reranker', kind: 'model', label: L('Reranker', 'Reranker'), caption: L('reads pairs', 'đọc từng cặp'), position: { x: 780, y: 160 } },
  { id: 'llm', kind: 'model', label: L('Language model', 'Mô hình ngôn ngữ'), caption: L('writes the answer', 'viết câu trả lời'), position: { x: 0, y: 340 } },
];

const LINKS: TraceLink[] = [
  { id: 'app-vector', a: 'app', b: 'vector', label: L('query vector', 'vector truy vấn') },
  { id: 'app-keyword', a: 'app', b: 'keyword', label: L('query terms', 'từ truy vấn') },
  { id: 'vector-fusion', a: 'vector', b: 'fusion', label: L('ranking', 'xếp hạng') },
  { id: 'keyword-fusion', a: 'keyword', b: 'fusion', label: L('ranking', 'xếp hạng') },
  { id: 'fusion-reranker', a: 'fusion', b: 'reranker', label: L('candidates', 'ứng viên') },
  { id: 'reranker-app', a: 'reranker', b: 'app', label: L('top chunks', 'các chunk đầu'), logical: true },
  { id: 'fusion-app', a: 'fusion', b: 'app', label: L('top chunks', 'các chunk đầu'), logical: true },
  { id: 'app-llm', a: 'app', b: 'llm', label: L('prompt', 'prompt') },
];

export function hybridStage(id: string, title: LocalizedText, used: string[]): TraceBuilder {
  const nodes = NODES.filter((node) => used.includes(node.id));
  return traceBuilder({ id, title, nodes, links: LINKS.filter((link) => used.includes(link.a) && used.includes(link.b)), lanes: nodes.map((node) => node.id) });
}

export function rankingPanel(id: string, nodeId: string, title: LocalizedText, ranked: Ranked[], answer: string, rows = 5): StatePanel {
  const at = placeOf(ranked, answer);
  const line = (entry: Ranked, place: number) => [String(place), entry.id, entry.score.toFixed(4), entry.id === answer ? L('the answer', 'câu trả lời') : ''];
  const shown = ranked.slice(0, rows).map((entry, i) => line(entry, i + 1));
  const own = at === undefined ? undefined : ranked[at - 1];
  if (own && at !== undefined && at > rows) shown.push(line(own, at));
  if (at === undefined) shown.push(['-', answer, '-', L('not in this list', 'không có trong danh sách này')]);
  return { id, nodeId, title, columns: ['#', L('page', 'trang'), L('score', 'điểm'), ''], rows: shown };
}
