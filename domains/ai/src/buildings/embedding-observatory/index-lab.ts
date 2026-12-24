import { L, same, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type LabConfig, type LabDefinition, type StatePanel, type TraceLink, type TraceNode } from '@techverse/lab-engine';
import { buildIvf, exactSearch, fixed, listSizes, makeCorpus, makeQueries, norm, normalize, recallAt, searchIvf, type Corpus, type Hit, type IvfIndex, type Metric } from './vectors';

/**
 * Lab: tune an IVF-Flat index over 2,000 embeddings from a model that does
 * not normalise its output. The learner must pick a metric that agrees with
 * the model's intended similarity (cosine), and an nlist / nprobe pair that
 * reaches recall@10 >= 0.95 against brute force while scanning at most 20% of
 * what brute force scans.
 */

export const K = 10;
export const TARGET_RECALL = 0.95;
export const QUERY_COUNT = 40;

export const LAB_CORPUS: Corpus = makeCorpus({ seed: 11, size: 2000, dims: 16, topics: 40, spread: 0.22, unnormalized: true });
export const LAB_QUERIES = makeQueries(LAB_CORPUS, QUERY_COUNT, 99);
export const BRUTE_FORCE_COST = LAB_CORPUS.items.length;
export const COST_BUDGET = Math.round(BRUTE_FORCE_COST * 0.2);

const RAW = LAB_CORPUS.items.map((item) => item.vector);
const UNIT = RAW.map(normalize);

/** Ground truth: exact cosine top-k, the similarity the model was trained for. */
export const GROUND_TRUTH: Hit[][] = LAB_QUERIES.map((query) => exactSearch(UNIT, query.vector, 'cosine', K).hits);

export interface IndexSettings {
  metric: Metric;
  normalize: boolean;
  nlist: number;
  nprobe: number;
}

const num = (value: unknown, fallback: number) => (typeof value === 'number' && Number.isFinite(value) ? value : fallback);
const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

export function indexSettings(config: LabConfig): IndexSettings {
  const metric = config.metric === 'cosine' || config.metric === 'l2' ? config.metric : 'dot';
  const nlist = clamp(Math.round(num(config.nlist, 64)), 8, 256);
  return { metric, normalize: config.normalize === true, nlist, nprobe: clamp(Math.round(num(config.nprobe, 1)), 1, nlist) };
}

const built = new Map<string, IvfIndex>();

/** k-means is the expensive part; the same settings always build the same index, so keep it. */
export function labIndex(settings: Pick<IndexSettings, 'metric' | 'normalize' | 'nlist'>): IvfIndex {
  const key = `${settings.metric}:${settings.normalize}:${settings.nlist}`;
  const cached = built.get(key);
  if (cached) return cached;
  const index = buildIvf(settings.normalize ? UNIT : RAW, settings.nlist, settings.metric);
  built.set(key, index);
  return index;
}

export interface QueryEval {
  n: number;
  topic: number;
  exactRecall: number;
  recall: number;
  cost: number;
  scanned: number;
}

export interface IndexEval {
  settings: IndexSettings;
  index: IvfIndex;
  perQuery: QueryEval[];
  exactRecall: number;
  recall: number;
  cost: number;
}

export function evaluateIndex(settings: IndexSettings): IndexEval {
  const index = labIndex(settings);
  const vectors = settings.normalize ? UNIT : RAW;
  const perQuery = LAB_QUERIES.map((query, i) => {
    const truth = GROUND_TRUTH[i] ?? [];
    const exact = exactSearch(vectors, query.vector, settings.metric, K);
    const ann = searchIvf(index, query.vector, settings.nprobe, K);
    return { n: i + 1, topic: query.topic, exactRecall: recallAt(exact.hits, truth), recall: recallAt(ann.hits, truth), cost: ann.cost, scanned: ann.scanned };
  });
  const mean = (pick: (row: QueryEval) => number) => perQuery.reduce((sum, row) => sum + pick(row), 0) / perQuery.length;
  return { settings, index, perQuery, exactRecall: mean((row) => row.exactRecall), recall: mean((row) => row.recall), cost: Math.round(mean((row) => row.cost)) };
}

const NODES = (settings: IndexSettings): TraceNode[] => [
  { id: 'ingest', kind: 'process', label: L('Ingest', 'Nạp dữ liệu'), caption: settings.normalize ? L('normalize → unit length', 'chuẩn hoá → độ dài 1') : L('vectors as returned', 'vector nguyên trạng'), position: { x: 0, y: 0 } },
  { id: 'quantizer', kind: 'stage', label: L('Coarse quantizer', 'Coarse quantizer'), caption: `k-means · nlist ${settings.nlist}`, position: { x: 260, y: 0 } },
  { id: 'lists', kind: 'storage', label: L('Inverted lists', 'Danh sách đảo (inverted list)'), caption: `nprobe ${settings.nprobe} · ${settings.metric}`, position: { x: 520, y: 0 } },
  { id: 'queries', kind: 'user', label: L('Eval queries', 'Truy vấn đánh giá'), caption: L(`${QUERY_COUNT} queries · k = ${K}`, `${QUERY_COUNT} truy vấn · k = ${K}`), position: { x: 260, y: 240 } },
  { id: 'exact', kind: 'process', label: L('Brute force', 'Brute force'), caption: L('exact cosine', 'cosine chính xác'), position: { x: 520, y: 240 } },
  { id: 'eval', kind: 'stage', label: same('recall@10'), caption: L(`target ≥ ${TARGET_RECALL}`, `mục tiêu ≥ ${TARGET_RECALL}`), position: { x: 780, y: 120 } },
];

const LINKS: TraceLink[] = [
  { id: 'ingest-quantizer', a: 'ingest', b: 'quantizer', label: L('vectors', 'vector'), logical: true },
  { id: 'quantizer-lists', a: 'quantizer', b: 'lists', label: L('assign', 'gán vào list'), logical: true },
  { id: 'queries-quantizer', a: 'queries', b: 'quantizer', label: L('query', 'truy vấn'), logical: true },
  { id: 'queries-exact', a: 'queries', b: 'exact', label: L('query', 'truy vấn'), logical: true },
  { id: 'lists-eval', a: 'lists', b: 'eval', label: 'top-10', logical: true },
  { id: 'exact-eval', a: 'exact', b: 'eval', label: L('truth', 'ground truth'), logical: true },
];

function normsPanel(normalized: boolean): StatePanel {
  const lengths = (normalized ? UNIT : RAW).map(norm).sort((a, b) => a - b);
  const at = (q: number) => fixed(lengths[Math.min(lengths.length - 1, Math.floor(q * lengths.length))] ?? 0);
  return {
    id: 'norms',
    nodeId: 'ingest',
    title: L('Stored vector lengths ‖v‖', 'Độ dài vector đã lưu ‖v‖'),
    rows: [
      { label: L('vectors', 'số vector'), value: String(lengths.length) },
      { label: L('dimensions', 'số chiều'), value: String(LAB_CORPUS.spec.dims) },
      { label: L('min ‖v‖', '‖v‖ nhỏ nhất'), value: at(0), changed: !normalized },
      { label: L('median ‖v‖', '‖v‖ trung vị'), value: at(0.5) },
      { label: L('max ‖v‖', '‖v‖ lớn nhất'), value: at(0.9999), changed: !normalized },
    ],
  };
}

function listsPanel(index: IvfIndex): StatePanel {
  const sizes = listSizes(index);
  return {
    id: 'lists',
    nodeId: 'quantizer',
    title: L(`k-means: ${index.nlist} lists`, `k-means: ${index.nlist} list`),
    rows: [
      { label: 'nlist', value: String(index.nlist) },
      { label: L('mean list size', 'cỡ list trung bình'), value: fixed(sizes.mean, 1) },
      { label: L('smallest / largest', 'nhỏ nhất / lớn nhất'), value: `${sizes.min} / ${sizes.max}` },
      { label: L('empty lists', 'list rỗng'), value: String(sizes.empty), changed: sizes.empty > 0 },
    ],
  };
}

export function perQueryPanel(result: IndexEval): StatePanel {
  return {
    id: 'per-query',
    nodeId: 'eval',
    title: L('First 10 queries', '10 truy vấn đầu tiên'),
    columns: [L('query', 'truy vấn'), 'exact recall','ANN recall@10', L('distances', 'phép tính khoảng cách')],
    rows: result.perQuery.slice(0, 10).map((row) => [`q${row.n}`, fixed(row.exactRecall), fixed(row.recall), String(row.cost)]),
  };
}

function summaryPanel(result: IndexEval): StatePanel {
  return {
    id: 'summary',
    nodeId: 'eval',
    title: L(`Mean over ${QUERY_COUNT} queries`, `Trung bình trên ${QUERY_COUNT} truy vấn`),
    rows: [
      { label: L('exact search, your metric', 'tìm chính xác, độ đo của bạn'), value: fixed(result.exactRecall, 3), changed: result.exactRecall < 0.99 },
      { label: `IVF recall@${K}`, value: fixed(result.recall, 3), changed: result.recall < TARGET_RECALL },
      { label: L('distances per query', 'phép tính khoảng cách mỗi truy vấn'), value: L(`${result.cost} (budget ${COST_BUDGET})`, `${result.cost} (ngân sách ${COST_BUDGET})`), changed: result.cost > COST_BUDGET },
      { label: 'brute force', value: String(BRUTE_FORCE_COST) },
    ],
  };
}

const METRIC_TEXT: Record<Metric, LocalizedText> = {
  cosine: L('cosine similarity, which ignores vector length', 'cosine similarity, vốn bỏ qua độ dài vector'),
  dot: L('the raw dot product, which grows with vector length', 'tích vô hướng thô, vốn tăng theo độ dài vector'),
  l2: L('Euclidean (L2) distance, which also counts the difference in length', 'khoảng cách Euclid (L2), vốn cũng tính cả chênh lệch về độ dài'),
};

export const indexTuningLab: LabDefinition = {
  driver: 'frontend-simulation',
  goal: L(
    `Reach mean recall@${K} ≥ ${TARGET_RECALL} against brute-force cosine search over ${QUERY_COUNT} queries, while spending at most ${COST_BUDGET} distance computations per query (20% of a full scan).`,
    `Đạt recall@${K} trung bình ≥ ${TARGET_RECALL} so với tìm kiếm brute-force bằng cosine trên ${QUERY_COUNT} truy vấn, trong khi mỗi truy vấn tốn tối đa ${COST_BUDGET} phép tính khoảng cách (20% của một lần quét toàn bộ).`,
  ),
  brief: L(
    'A self-hosted embedding model wrote 2,000 vectors into an **IVF-Flat** index. Its model card says to compare embeddings with cosine similarity, but the service was called without `normalize_embeddings=True`, so the stored vectors have different lengths. The index runs k-means to split the vectors into `nlist` lists; a query is compared with every centroid, then only the `nprobe` closest lists are scanned. Each run measures two things separately: **exact recall** (brute force with *your* metric against brute-force cosine) tells you whether the metric is right at all, and **IVF recall@10** tells you what the approximation loses. Cost is counted as distance computations per query: `nlist` centroid comparisons plus every vector in the probed lists. The data is synthetic (16 dimensions, 40 topics) so that every number can be computed in your browser.',
    'Một mô hình embedding tự host đã ghi 2.000 vector vào một index **IVF-Flat**. Model card của nó dặn so sánh embedding bằng cosine similarity, nhưng dịch vụ lại được gọi mà không có `normalize_embeddings=True`, nên các vector được lưu có độ dài khác nhau. Index chạy k-means để chia vector thành `nlist` list; một truy vấn được so với mọi centroid, rồi chỉ `nprobe` list gần nhất được quét. Mỗi lần chạy đo riêng hai thứ: **exact recall** (brute force với độ đo *của bạn* so với brute force bằng cosine) cho biết độ đo có đúng hay không, còn **IVF recall@10** cho biết phép xấp xỉ làm mất bao nhiêu. Chi phí được tính bằng số phép tính khoảng cách cho mỗi truy vấn: `nlist` lần so với centroid cộng với mọi vector trong các list được dò. Dữ liệu là tổng hợp (16 chiều, 40 chủ đề) để mọi con số đều tính được ngay trong trình duyệt của bạn.',
  ),
  params: [
    {
      id: 'metric',
      kind: 'select',
      label: L('Metric', 'Độ đo'),
      help: L('How the index compares a query with a stored vector.', 'Cách index so sánh một truy vấn với một vector đã lưu.'),
      options: [
        { value: 'dot', label: L('Inner product (dot)', 'Tích vô hướng (dot)') },
        { value: 'cosine', label: same('Cosine') },
        { value: 'l2', label: L('Euclidean (L2)', 'Euclid (L2)') },
      ],
      default: 'dot',
    },
    {
      id: 'normalize',
      kind: 'toggle',
      label: L('Normalize vectors at ingest', 'Chuẩn hoá vector khi nạp'),
      help: L('Divide every vector by its length before it is stored, so ‖v‖ = 1.', 'Chia mỗi vector cho độ dài của nó trước khi lưu, để ‖v‖ = 1.'),
      default: false,
    },
    {
      id: 'nlist',
      kind: 'number',
      label: same('nlist'),
      help: L('Number of k-means lists. More lists means smaller lists, but more centroids to compare on every query.', 'Số list của k-means. Càng nhiều list thì mỗi list càng nhỏ, nhưng mỗi truy vấn phải so với nhiều centroid hơn.'),
      min: 8,
      max: 256,
      step: 8,
      default: 64,
    },
    {
      id: 'nprobe',
      kind: 'number',
      label: same('nprobe'),
      help: L('How many of the closest lists each query scans. FAISS defaults to 1.', 'Số list gần nhất mà mỗi truy vấn quét. FAISS mặc định là 1.'),
      min: 1,
      max: 64,
      step: 1,
      default: 1,
    },
  ],
  simulate(config) {
    const settings = indexSettings(config);
    const result = evaluateIndex(settings);
    const t = traceBuilder({ id: 'ai-index-tuning', title: L('Tune an IVF index', 'Tinh chỉnh một index IVF'), nodes: NODES(settings), links: LINKS, lanes: ['queries', 'ingest', 'quantizer', 'lists', 'exact', 'eval'] });

    t.phase(L('Build the index', 'Dựng index'));
    t.local('ingest', {
      duration: 30,
      title: settings.normalize ? L('Normalize and store', 'Chuẩn hoá rồi lưu') : L('Store as returned', 'Lưu nguyên như mô hình trả về'),
      detail: settings.normalize
        ? L('Every vector is divided by its length. On unit vectors cosine, dot product and L2 rank neighbours identically, because ‖a − b‖² = 2 − 2·cos(a, b).', 'Mỗi vector được chia cho độ dài của nó. Trên vector đơn vị, cosine, tích vô hướng và L2 xếp hạng láng giềng giống hệt nhau, vì ‖a − b‖² = 2 − 2·cos(a, b).')
        : L('The vectors keep the lengths the model gave them. Direction carries the meaning; length here is noise that only some metrics ignore.', 'Các vector giữ nguyên độ dài mà mô hình trả về. Hướng mang ý nghĩa; độ dài ở đây là nhiễu mà chỉ một số độ đo bỏ qua.'),
      state: [normsPanel(settings.normalize)],
    });
    t.hop('ingest', 'quantizer', { duration: 20, title: L('Train k-means', 'Huấn luyện k-means'), detail: L(`10 iterations of k-means place ${settings.nlist} centroids, assigning each vector by ${settings.metric}.`, `10 vòng lặp k-means đặt ${settings.nlist} centroid, gán mỗi vector theo ${settings.metric}.`) });
    t.hop('quantizer', 'lists', { duration: 10, title: L('Fill the lists', 'Đổ vector vào các list'), detail: L('Each vector goes into the list of its nearest centroid. Only the list number is stored with it.', 'Mỗi vector đi vào list của centroid gần nó nhất. Đi kèm nó chỉ có số hiệu list.'), state: [listsPanel(result.index)] });

    t.phase(L('Check the metric', 'Kiểm tra độ đo'));
    t.hop('queries', 'exact', {
      duration: 20,
      title: L('Brute force, twice', 'Brute force, hai lần'),
      detail: L(
        `For every query, scan all ${BRUTE_FORCE_COST} vectors: once with cosine to get the ground truth, once with ${METRIC_TEXT[settings.metric].en}${settings.normalize ? ' on normalized vectors' : ''}. Their overlap is ${fixed(result.exactRecall, 3)}.`,
        `Với mỗi truy vấn, quét cả ${BRUTE_FORCE_COST} vector: một lần bằng cosine để có ground truth, một lần bằng ${METRIC_TEXT[settings.metric].vi}${settings.normalize ? ' trên vector đã chuẩn hoá' : ''}. Độ trùng khớp giữa hai kết quả là ${fixed(result.exactRecall, 3)}.`,
      ),
      status: result.exactRecall >= 0.99 ? 'success' : 'error',
    });

    t.phase(L('Approximate search', 'Tìm kiếm xấp xỉ'));
    t.hop('queries', 'quantizer', { duration: 5, title: L('Rank the centroids', 'Xếp hạng các centroid'), detail: L(`Each query is compared with all ${settings.nlist} centroids.`, `Mỗi truy vấn được so với cả ${settings.nlist} centroid.`) });
    const scanned = Math.round(result.perQuery.reduce((sum, row) => sum + row.scanned, 0) / result.perQuery.length);
    t.hop('quantizer', 'lists', {
      duration: 10,
      title: L(`Scan ${settings.nprobe} list(s)`, `Quét ${settings.nprobe} list`),
      detail: L(
        `Only the ${settings.nprobe} closest list(s) are opened, about ${scanned} vectors per query. A true neighbour that k-means put in an unopened list cannot be found, however good the metric is.`,
        `Chỉ ${settings.nprobe} list gần nhất được mở, khoảng ${scanned} vector cho mỗi truy vấn. Một láng giềng thật mà k-means đặt vào list không được mở thì không thể được tìm thấy, dù độ đo có tốt đến đâu.`,
      ),
    });
    t.hop('lists', 'eval', { duration: 5, title: L('Top 10 per query', 'Top 10 cho mỗi truy vấn'), detail: L('The best 10 vectors among those scanned.', '10 vector tốt nhất trong số đã quét.') });
    const ok = result.exactRecall >= 0.99 && result.recall >= TARGET_RECALL && result.cost <= COST_BUDGET;
    t.local('eval', {
      duration: 2,
      status: ok ? 'success' : 'error',
      title: L('Compare with the ground truth', 'So với ground truth'),
      detail: L(
        `recall@${K} = |ANN top-${K} ∩ exact top-${K}| / ${K}, averaged over ${QUERY_COUNT} queries: ${fixed(result.recall, 3)} at ${result.cost} distance computations per query.`,
        `recall@${K} = |top-${K} của ANN ∩ top-${K} chính xác| / ${K}, lấy trung bình trên ${QUERY_COUNT} truy vấn: ${fixed(result.recall, 3)} với ${result.cost} phép tính khoảng cách mỗi truy vấn.`,
      ),
      state: [summaryPanel(result), perQueryPanel(result)],
    });

    return t.build(
      {
        ok,
        code: ok ? 'tuned' : result.exactRecall < 0.99 ? 'wrong-metric' : result.recall < TARGET_RECALL ? 'low-recall' : 'over-budget',
        summary: L(
          `Exact search with your metric: ${fixed(result.exactRecall, 3)}. IVF recall@${K}: ${fixed(result.recall, 3)} at ${result.cost} distances per query (budget ${COST_BUDGET}).`,
          `Tìm kiếm chính xác với độ đo của bạn: ${fixed(result.exactRecall, 3)}. IVF recall@${K}: ${fixed(result.recall, 3)} với ${result.cost} phép tính khoảng cách mỗi truy vấn (ngân sách ${COST_BUDGET}).`,
        ),
      },
      { ...settings, exactRecall: Number(fixed(result.exactRecall, 3)), recall: Number(fixed(result.recall, 3)), cost: result.cost },
    );
  },
  evaluate(trace) {
    const facts = trace.facts ?? {};
    const exactRecall = Number(facts.exactRecall ?? 0);
    const recall = Number(facts.recall ?? 0);
    const cost = Number(facts.cost ?? Infinity);
    return [
      {
        id: 'metric-matches',
        label: L('Exact search with your metric finds the same neighbours as cosine', 'Tìm kiếm chính xác với độ đo của bạn tìm ra đúng các láng giềng như cosine'),
        passed: exactRecall >= 0.99,
        detail: L(`Overlap ${fixed(exactRecall, 3)}.`, `Độ trùng khớp ${fixed(exactRecall, 3)}.`),
      },
      {
        id: 'recall',
        label: L(`IVF recall@${K} is at least ${TARGET_RECALL}`, `IVF recall@${K} đạt ít nhất ${TARGET_RECALL}`),
        passed: recall >= TARGET_RECALL,
        detail: L(`recall@${K} = ${fixed(recall, 3)}.`, `recall@${K} = ${fixed(recall, 3)}.`),
      },
      {
        id: 'budget',
        label: L(`At most ${COST_BUDGET} distance computations per query`, `Tối đa ${COST_BUDGET} phép tính khoảng cách mỗi truy vấn`),
        passed: cost <= COST_BUDGET,
        detail: L(`${cost} per query; brute force needs ${BRUTE_FORCE_COST}.`, `${cost} mỗi truy vấn; brute force cần ${BRUTE_FORCE_COST}.`),
      },
    ];
  },
};
