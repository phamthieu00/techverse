import { L } from '@techverse/i18n';
import { traceBuilder, type StatePanel, type Trace, type TraceLink, type TraceNode } from '@techverse/lab-engine';
import { AXES, embed, formatVector, words } from '../rag-archive/retrieval';
import { BRUTE_FORCE_COST, LAB_CORPUS, LAB_QUERIES } from './index-lab';
import { buildIvf, cosineSim, dot, exactSearch, fixed, l2, norm, normalize, recallAt, score, searchIvf, type Metric } from './vectors';

/**
 * Visualization scenarios for the Embedding Observatory. Scenario 1 uses the
 * RAG Archive's toy embedder (8 named concept axes) so the vectors can be
 * read; scenarios 2 and 3 run the real exact and IVF search code.
 */

// --- Scenario 1: one query, three metrics ----------------------------------------------

const METRIC_NODES: TraceNode[] = [
  { id: 'text', kind: 'user', label: L('Texts', 'Văn bản'), caption: L('query + 3 docs', 'truy vấn + 3 tài liệu'), position: { x: 0, y: 120 } },
  { id: 'model', kind: 'model', label: L('Embedding model', 'Mô hình embedding'), caption: L(`toy-embed-v1 · ${AXES.length} dims`, `toy-embed-v1 · ${AXES.length} chiều`), position: { x: 260, y: 120 } },
  { id: 'compare', kind: 'stage', label: L('Similarity', 'Độ tương đồng'), caption: 'cosine · dot · L2', position: { x: 520, y: 120 } },
];

const METRIC_LINKS: TraceLink[] = [
  { id: 'text-model', a: 'text', b: 'model', label: L('text', 'văn bản'), logical: true },
  { id: 'model-compare', a: 'model', b: 'compare', label: L('vectors', 'vector'), logical: true },
];

export const METRIC_QUERY = 'How long should I wait after a 429?';
export const METRIC_DOCS = [
  { id: 'retry-after', text: 'On 429, wait the Retry-After seconds, then retry.' },
  { id: 'rate-limits', text: 'Rate limits: 60 requests per minute per API key; exceeding the limit returns 429 too many requests.' },
  {
    id: 'webhook-guide',
    text: 'Webhook deliveries are signed with the webhook secret. Rotate the signing secret and API keys from the dashboard settings, revoke old keys when a key is created, check the signature header on every request, and note that failed webhook deliveries are retried with exponential backoff for hours.',
  },
];

/** Simulates a model that does not normalise: the vector grows with the length of the text. */
export const lengthScale = (text: string) => words(text).length / 8;

interface MetricRow {
  id: string;
  length: number;
  cosine: number;
  dot: number;
  l2: number;
}

export function metricRows(normalized: boolean): MetricRow[] {
  const query = embed(METRIC_QUERY, 'toy-embed-v1');
  return METRIC_DOCS.map((doc) => {
    const unit = embed(doc.text, 'toy-embed-v1');
    const vector = normalized ? unit : unit.map((value) => value * lengthScale(doc.text));
    return { id: doc.id, length: norm(vector), cosine: cosineSim(query, vector), dot: dot(query, vector), l2: l2(query, vector) };
  });
}

export function winner(rows: MetricRow[], metric: Metric): string {
  const value = (row: MetricRow) => (metric === 'l2' ? -row.l2 : row[metric]);
  return [...rows].sort((a, b) => value(b) - value(a))[0]?.id ?? '';
}

function metricPanel(id: string, rows: MetricRow[], title: ReturnType<typeof L>): StatePanel {
  return {
    id,
    nodeId: 'compare',
    title,
    columns: [L('doc', 'tài liệu'), '‖d‖', 'cosine ↑', 'dot ↑', 'L2 ↓'],
    rows: rows.map((row) => [row.id, fixed(row.length), fixed(row.cosine, 3), fixed(row.dot, 3), fixed(row.l2, 3)]),
  };
}

export function threeMetrics(): Trace {
  const t = traceBuilder({ id: 'ai-embedding-metrics', title: L('One query, three metrics', 'Một truy vấn, ba độ đo'), nodes: METRIC_NODES, links: METRIC_LINKS, lanes: ['text', 'model', 'compare'] });
  const query = embed(METRIC_QUERY, 'toy-embed-v1');
  t.phase(L('Embed', 'Embed'));
  t.hop('text', 'model', { duration: 10, title: L('Query and documents', 'Truy vấn và tài liệu'), detail: L(`Query: “${METRIC_QUERY}”. Documents: ${METRIC_DOCS.map((doc) => doc.id).join(', ')}.`, `Truy vấn: “${METRIC_QUERY}”. Tài liệu: ${METRIC_DOCS.map((doc) => doc.id).join(', ')}.`) });
  t.local('model', {
    duration: 30,
    title: L('Text becomes a vector', 'Văn bản trở thành vector'),
    detail: L(
      `Each text becomes one point in a ${AXES.length}-dimensional space. This toy model has named axes so you can read them; real models have 384 to 3,072 unnamed ones learned from data, and no single axis means anything on its own.`,
      `Mỗi văn bản trở thành một điểm trong không gian ${AXES.length} chiều. Mô hình đồ chơi này có các trục được đặt tên để bạn đọc được; mô hình thật có từ 384 tới 3.072 trục không tên, học được từ dữ liệu, và không trục nào tự nó mang một ý nghĩa riêng.`,
    ),
    state: [
      {
        id: 'vectors',
        nodeId: 'model',
        title: L(`Unit vectors over [${AXES.join(', ')}]`, `Vector đơn vị trên [${AXES.join(', ')}]`),
        columns: [L('text', 'văn bản'), 'vector'],
        rows: [[L('query', 'truy vấn'), formatVector(query)], ...METRIC_DOCS.map((doc) => [doc.id, formatVector(embed(doc.text, 'toy-embed-v1'))])],
      },
    ],
  });

  const unit = metricRows(true);
  t.phase(L('Normalized vectors', 'Vector đã chuẩn hoá'));
  t.hop('model', 'compare', {
    duration: 5,
    title: L('All three metrics agree', 'Cả ba độ đo đồng ý với nhau'),
    detail: L(
      `Every vector has length 1. Then dot = cosine and L2² = 2 − 2·cosine, so the three metrics give the same ranking: ${winner(unit, 'cosine')} first by every one of them.`,
      `Mọi vector đều có độ dài 1. Khi đó dot = cosine và L2² = 2 − 2·cosine, nên ba độ đo cho cùng một thứ hạng: ${winner(unit, 'cosine')} đứng đầu theo cả ba.`,
    ),
    state: [metricPanel('unit', unit, L('Normalized: ‖d‖ = 1', 'Đã chuẩn hoá: ‖d‖ = 1'))],
  });

  const raw = metricRows(false);
  t.phase(L('Unnormalized vectors', 'Vector chưa chuẩn hoá'));
  t.local('compare', {
    duration: 5,
    status: 'error',
    title: L('Length leaks into the score', 'Độ dài lọt vào điểm số'),
    detail: L(
      `Now let the vector length grow with the text, as a model without a final normalization can. Cosine still prefers ${winner(raw, 'cosine')}; the dot product prefers the long ${winner(raw, 'dot')}, which is mostly about something else; L2 prefers ${winner(raw, 'l2')}, the vector whose length is closest to the query’s. Only cosine measured direction alone.`,
      `Giờ hãy để độ dài vector tăng theo độ dài văn bản, như một mô hình không có bước chuẩn hoá cuối có thể làm. Cosine vẫn chọn ${winner(raw, 'cosine')}; tích vô hướng chọn ${winner(raw, 'dot')} dài thườn thượt, vốn chủ yếu nói về chuyện khác; L2 chọn ${winner(raw, 'l2')}, vector có độ dài gần với truy vấn nhất. Chỉ cosine là đo riêng hướng.`,
    ),
    state: [metricPanel('raw', raw, L('Unnormalized: ‖d‖ grows with text length', 'Chưa chuẩn hoá: ‖d‖ tăng theo độ dài văn bản'))],
  });

  return t.build(
    {
      ok: true,
      code: 'metrics-compared',
      summary: L(
        `On unit vectors all metrics pick ${winner(unit, 'cosine')}. Unnormalized, dot product picks ${winner(raw, 'dot')}. Normalize once at ingest and at query time, and the choice of metric stops mattering for ranking.`,
        `Trên vector đơn vị, mọi độ đo đều chọn ${winner(unit, 'cosine')}. Khi chưa chuẩn hoá, tích vô hướng chọn ${winner(raw, 'dot')}. Chuẩn hoá một lần khi nạp và khi truy vấn, thì việc chọn độ đo không còn ảnh hưởng tới thứ hạng.`,
      ),
    },
    { unitWinner: winner(unit, 'cosine'), unitAgree: winner(unit, 'dot') === winner(unit, 'cosine') && winner(unit, 'l2') === winner(unit, 'cosine'), rawDotWinner: winner(raw, 'dot'), rawCosineWinner: winner(raw, 'cosine') },
  );
}

// --- Scenario 2: exact search versus IVF -------------------------------------------------

const IVF_NODES: TraceNode[] = [
  { id: 'query', kind: 'user', label: L('Query', 'Truy vấn'), caption: L('unit vector · 16 dims', 'vector đơn vị · 16 chiều'), position: { x: 0, y: 120 } },
  { id: 'quantizer', kind: 'stage', label: L('Coarse quantizer', 'Coarse quantizer'), caption: L('64 centroids', '64 centroid'), position: { x: 260, y: 0 } },
  { id: 'lists', kind: 'storage', label: L('Inverted lists', 'Danh sách đảo (inverted list)'), caption: L('2,000 vectors in 64 lists', '2.000 vector trong 64 list'), position: { x: 520, y: 0 } },
  { id: 'flat', kind: 'process', label: L('Brute force', 'Brute force'), caption: L('every vector', 'mọi vector'), position: { x: 390, y: 240 } },
];

const IVF_LINKS: TraceLink[] = [
  { id: 'query-quantizer', a: 'query', b: 'quantizer', label: L('compare', 'so sánh'), logical: true },
  { id: 'quantizer-lists', a: 'quantizer', b: 'lists', label: L('probe', 'dò'), logical: true },
  { id: 'query-flat', a: 'query', b: 'flat', label: L('scan', 'quét'), logical: true },
];

const UNIT = LAB_CORPUS.items.map((item) => normalize(item.vector));
const IVF_DEMO = buildIvf(UNIT, 64, 'cosine');

/** The eval query whose true neighbours are spread over the most lists: the interesting case. */
export const DEMO_QUERY = (() => {
  let best = 0;
  let spread = -1;
  LAB_QUERIES.forEach((query, index) => {
    const truth = exactSearch(UNIT, query.vector, 'cosine', 10).hits;
    const lists = new Set(truth.map((hit) => IVF_DEMO.lists.findIndex((list) => list.includes(hit.id))));
    if (lists.size > spread) {
      spread = lists.size;
      best = index;
    }
  });
  return best;
})();

export function exactVersusIvf(): Trace {
  const t = traceBuilder({ id: 'ai-exact-vs-ivf', title: L('Exact search versus IVF', 'Tìm kiếm chính xác và IVF'), nodes: IVF_NODES, links: IVF_LINKS, lanes: ['query', 'quantizer', 'lists', 'flat'] });
  const query = LAB_QUERIES[DEMO_QUERY]?.vector ?? [];
  const truth = exactSearch(UNIT, query, 'cosine', 10);
  const home = (id: number) => IVF_DEMO.lists.findIndex((list) => list.includes(id));

  t.phase(L('Ground truth', 'Ground truth'));
  t.hop('query', 'flat', {
    duration: 40,
    title: L(`Score all ${BRUTE_FORCE_COST} vectors`, `Chấm điểm cả ${BRUTE_FORCE_COST} vector`),
    detail: L(
      `Brute force computes ${truth.cost} cosine similarities and keeps the best 10. It is exact and its cost grows linearly with the corpus: fine for thousands of vectors, too slow for hundreds of millions.`,
      `Brute force tính ${truth.cost} giá trị cosine similarity rồi giữ 10 kết quả tốt nhất. Nó chính xác và chi phí tăng tuyến tính theo kho dữ liệu: ổn với vài nghìn vector, quá chậm với hàng trăm triệu.`,
    ),
    state: [
      {
        id: 'truth',
        nodeId: 'flat',
        title: L('Exact top 10', 'Top 10 chính xác'),
        columns: [L('rank', 'hạng'), 'vector', 'cosine', L('IVF list', 'list IVF')],
        rows: truth.hits.map((hit, index) => [String(index + 1), `v${hit.id}`, fixed(hit.score, 3), `#${home(hit.id)}`]),
      },
    ],
  });

  const ranked = IVF_DEMO.centroids.map((centroid, c) => ({ c, s: score('cosine', query, centroid) })).sort((a, b) => b.s - a.s || a.c - b.c);
  t.phase(L('Coarse search', 'Tìm kiếm thô'));
  t.hop('query', 'quantizer', {
    duration: 5,
    title: L('Rank 64 centroids', 'Xếp hạng 64 centroid'),
    detail: L(
      'k-means split the vectors into 64 lists when the index was built. A query is compared with the 64 centroids first, which is cheap, and only the closest lists are opened. The last column shows how many of the true top 10 sit in each list.',
      'Khi dựng index, k-means đã chia các vector thành 64 list. Truy vấn được so với 64 centroid trước, việc này rẻ, rồi chỉ những list gần nhất được mở. Cột cuối cho biết mỗi list chứa bao nhiêu phần tử của top 10 thật.',
    ),
    state: [
      {
        id: 'centroids',
        nodeId: 'quantizer',
        title: L('Closest centroids', 'Các centroid gần nhất'),
        columns: [L('probe order', 'thứ tự dò'), 'list', 'cosine', L('size', 'cỡ'), L('true top-10 inside', 'thuộc top 10 thật')],
        rows: ranked.slice(0, 8).map((entry, index) => [String(index + 1), `#${entry.c}`, fixed(entry.s, 3), String(IVF_DEMO.lists[entry.c]?.length ?? 0), String(truth.hits.filter((hit) => home(hit.id) === entry.c).length)]),
      },
    ],
  });

  const results: Record<string, number> = {};
  for (const nprobe of [1, 4, 8]) {
    const result = searchIvf(IVF_DEMO, query, nprobe, 10);
    const recall = recallAt(result.hits, truth.hits);
    results[`recall${nprobe}`] = recall;
    results[`cost${nprobe}`] = result.cost;
    t.phase(L(`nprobe = ${nprobe}`, `nprobe = ${nprobe}`));
    t.hop('quantizer', 'lists', {
      duration: 2 + nprobe * 2,
      status: recall === 1 ? 'success' : 'info',
      title: L(`Open ${nprobe} list(s): recall@10 = ${fixed(recall, 1)}`, `Mở ${nprobe} list: recall@10 = ${fixed(recall, 1)}`),
      detail: L(
        `Scan ${result.scanned} vectors in lists ${result.probed.map((c) => `#${c}`).join(', ')}, plus 64 centroid comparisons: ${result.cost} distance computations, ${fixed((result.cost / truth.cost) * 100, 0)}% of brute force. ${recall === 1 ? 'Every true neighbour was in an opened list.' : `${Math.round((1 - recall) * 10)} true neighbour(s) live in lists that were not opened, so no ranking can find them.`}`,
        `Quét ${result.scanned} vector trong các list ${result.probed.map((c) => `#${c}`).join(', ')}, cộng 64 lần so với centroid: ${result.cost} phép tính khoảng cách, bằng ${fixed((result.cost / truth.cost) * 100, 0)}% brute force. ${recall === 1 ? 'Mọi láng giềng thật đều nằm trong các list được mở.' : `${Math.round((1 - recall) * 10)} láng giềng thật nằm trong những list không được mở, nên không cách xếp hạng nào tìm ra chúng.`}`,
      ),
    });
  }

  return t.build(
    {
      ok: true,
      code: 'recall-curve',
      summary: L(
        `recall@10 for this query: ${fixed(results.recall1 ?? 0, 1)} with nprobe 1 (${results.cost1} distances), ${fixed(results.recall4 ?? 0, 1)} with 4 (${results.cost4}), ${fixed(results.recall8 ?? 0, 1)} with 8 (${results.cost8}); brute force costs ${truth.cost}.`,
        `recall@10 cho truy vấn này: ${fixed(results.recall1 ?? 0, 1)} với nprobe 1 (${results.cost1} phép tính), ${fixed(results.recall4 ?? 0, 1)} với 4 (${results.cost4}), ${fixed(results.recall8 ?? 0, 1)} với 8 (${results.cost8}); brute force tốn ${truth.cost}.`,
      ),
    },
    { query: DEMO_QUERY + 1, ...results },
  );
}

// --- Scenario 3: near-duplicates crowd the top k ------------------------------------------

const DUP_NODES: TraceNode[] = [
  { id: 'kb', kind: 'storage', label: L('Knowledge base', 'Kho tri thức'), caption: L('9 chunks', '9 chunk'), position: { x: 0, y: 120 } },
  { id: 'ingest', kind: 'process', label: L('Ingest', 'Nạp dữ liệu'), caption: L('embed · dedupe', 'embed · khử trùng lặp'), position: { x: 260, y: 120 } },
  { id: 'search', kind: 'database', label: L('Vector search', 'Tìm kiếm vector'), caption: L('exact · cosine · k = 5', 'chính xác · cosine · k = 5'), position: { x: 520, y: 120 } },
];

const DUP_LINKS: TraceLink[] = [
  { id: 'kb-ingest', a: 'kb', b: 'ingest', label: L('chunks', 'chunk'), logical: true },
  { id: 'ingest-search', a: 'ingest', b: 'search', label: L('vectors', 'vector'), logical: true },
];

const RETRY_FAQ = 'Failed webhook deliveries are retried with exponential backoff for up to 24 hours.';
export const DUP_QUERY = 'How long are failed webhooks retried?';
export const DUP_CHUNKS = [
  { id: 'webhooks.md#3', text: RETRY_FAQ },
  { id: 'webhooks-v2.md#3', text: RETRY_FAQ },
  { id: 'faq.md#12', text: RETRY_FAQ },
  { id: 'macro-117', text: `Hi! ${RETRY_FAQ} Thanks!` },
  { id: 'webhooks.md#4', text: 'After 24 hours of failed retries the webhook delivery is marked failed and you can retry it from the dashboard.' },
  { id: 'webhooks.md#2', text: 'Each webhook delivery is signed with the webhook secret in a signature header.' },
  { id: 'rate-limits.md#4', text: 'When you exceed the rate limit, wait the Retry-After seconds before retrying the request.' },
  { id: 'auth.md#2', text: 'Revoked API keys fail with 401 unauthorized.' },
  { id: 'leave.md#1', text: 'Parental leave policy: request leave in the HR dashboard.' },
];

export const DEDUPE_AT = 0.98;

export function dedupe(): { kept: typeof DUP_CHUNKS; mergedInto: Record<string, string> } {
  const kept: typeof DUP_CHUNKS = [];
  const mergedInto: Record<string, string> = {};
  for (const chunk of DUP_CHUNKS) {
    const vector = embed(chunk.text, 'toy-embed-v1');
    const twin = kept.find((other) => cosineSim(vector, embed(other.text, 'toy-embed-v1')) >= DEDUPE_AT);
    if (twin) mergedInto[chunk.id] = twin.id;
    else kept.push(chunk);
  }
  return { kept, mergedInto };
}

function topFive(chunks: typeof DUP_CHUNKS) {
  const vectors = chunks.map((chunk) => embed(chunk.text, 'toy-embed-v1'));
  return exactSearch(vectors, embed(DUP_QUERY, 'toy-embed-v1'), 'cosine', 5).hits.map((hit) => ({ id: chunks[hit.id]?.id ?? '', score: hit.score, text: chunks[hit.id]?.text ?? '' }));
}

export function duplicateCrowding(): Trace {
  const t = traceBuilder({ id: 'ai-duplicate-crowding', title: L('Near-duplicates crowd the top k', 'Bản gần trùng lặp chiếm chỗ trong top k'), nodes: DUP_NODES, links: DUP_LINKS, lanes: ['kb', 'ingest', 'search'] });
  const before = topFive(DUP_CHUNKS);
  const distinct = (rows: { text: string }[]) => new Set(rows.map((row) => embed(row.text, 'toy-embed-v1').map((value) => value.toFixed(3)).join())).size;
  const { kept, mergedInto } = dedupe();
  const after = topFive(kept);
  const pushedOut = after.filter((row) => !before.some((other) => other.id === row.id)).map((row) => row.id).join(', ');

  t.phase(L('Without deduplication', 'Không khử trùng lặp'));
  t.hop('kb', 'ingest', { duration: 10, title: L('Ingest 9 chunks', 'Nạp 9 chunk'), detail: L('The retry FAQ was copied into a v2 page, the FAQ and a support macro. Each copy is embedded and stored as its own vector.', 'Câu FAQ về retry đã bị chép sang trang v2, trang FAQ và một macro hỗ trợ. Mỗi bản sao được embed và lưu thành một vector riêng.') });
  t.hop('ingest', 'search', {
    duration: 10,
    status: 'error',
    title: L(`Top 5 holds ${distinct(before)} distinct answer(s)`, `Top 5 chỉ có ${distinct(before)} câu trả lời khác nhau`),
    detail: L(
      `Identical text gives an identical vector, so the copies tie for the top places and push out chunks that add information (${pushedOut}). A RAG prompt built from this pays for the same sentence four times.`,
      `Văn bản giống hệt cho vector giống hệt, nên các bản sao cùng chiếm những vị trí đầu và đẩy ra ngoài các chunk mang thêm thông tin (${pushedOut}). Một prompt RAG dựng từ đây trả tiền cho cùng một câu bốn lần.`,
    ),
    state: [{ id: 'before', nodeId: 'search', title: L(`Top 5 for “${DUP_QUERY}”`, `Top 5 cho “${DUP_QUERY}”`), columns: [L('rank', 'hạng'), 'chunk', 'cosine'], rows: before.map((row, index) => [String(index + 1), row.id, fixed(row.score, 3)]) }],
  });

  t.phase(L('Deduplicate at ingest', 'Khử trùng lặp khi nạp'));
  t.local('ingest', {
    duration: 20,
    title: L(`Merge vectors with cosine ≥ ${DEDUPE_AT}`, `Gộp các vector có cosine ≥ ${DEDUPE_AT}`),
    detail: L(
      `Before storing a chunk, look for an existing vector at cosine ≥ ${DEDUPE_AT}; if there is one, record the new source on it instead of storing a copy. Exact copies can also be caught earlier with a hash of the normalized text. ${Object.keys(mergedInto).length} chunks were merged.`,
      `Trước khi lưu một chunk, hãy tìm xem đã có vector nào với cosine ≥ ${DEDUPE_AT} chưa; nếu có, ghi thêm nguồn mới vào vector đó thay vì lưu thêm bản sao. Bản sao y hệt còn có thể bị bắt sớm hơn bằng hash của văn bản đã chuẩn hoá. Đã gộp ${Object.keys(mergedInto).length} chunk.`,
    ),
    state: [{ id: 'merged', nodeId: 'ingest', title: L('Merged into an existing vector', 'Được gộp vào một vector đã có'), columns: ['chunk', L('kept as', 'giữ lại dưới tên')], rows: Object.entries(mergedInto).map(([from, to]) => [from, to]) }],
  });
  t.hop('ingest', 'search', {
    duration: 10,
    status: 'success',
    title: L(`Top 5 holds ${distinct(after)} distinct answers`, `Top 5 có ${distinct(after)} câu trả lời khác nhau`),
    detail: L(
      'The same query now returns five different chunks. A related effect at scale is **hubness**: in high-dimensional spaces a few vectors (often very generic or boilerplate text) land in the top k of a large share of all queries. Count how often each vector appears in top-k results over a query log to find them.',
      'Cùng truy vấn đó giờ trả về năm chunk khác nhau. Một hiệu ứng liên quan ở quy mô lớn là **hubness**: trong không gian nhiều chiều, một vài vector (thường là văn bản rất chung chung hoặc boilerplate) lọt vào top k của một phần lớn các truy vấn. Hãy đếm số lần mỗi vector xuất hiện trong kết quả top-k trên log truy vấn để tìm ra chúng.',
    ),
    state: [{ id: 'after', nodeId: 'search', title: L('Top 5 after deduplication', 'Top 5 sau khi khử trùng lặp'), columns: [L('rank', 'hạng'), 'chunk', 'cosine'], rows: after.map((row, index) => [String(index + 1), row.id, fixed(row.score, 3)]) }],
  });

  return t.build(
    {
      ok: true,
      code: 'deduplicated',
      summary: L(`Distinct answers in the top 5: ${distinct(before)} before deduplication, ${distinct(after)} after.`, `Số câu trả lời khác nhau trong top 5: ${distinct(before)} trước khi khử trùng lặp, ${distinct(after)} sau đó.`),
    },
    { distinctBefore: distinct(before), distinctAfter: distinct(after), merged: Object.keys(mergedInto).length },
  );
}
