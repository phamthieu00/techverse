import { L, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type Label, type Packet, type StatePanel, type Trace, type TraceLink, type TraceNode } from '@techverse/lab-engine';
import {
  buildIndex,
  chunkCorpus,
  coverage,
  DIMENSIONS,
  formatVector,
  retrieve,
  sentenceText,
  type EmbeddingModel,
  type RetrievalResult,
  type VectorIndex,
} from './retrieval';

/**
 * Runs the docs assistant's retrieval eval set against a configuration and
 * records every step as a trace. Shared by the tuning lab and the
 * embedding-mismatch challenge; every score shown is computed by `retrieval.ts`.
 */

export interface EvalQuestion {
  id: 'q1' | 'q2' | 'q3';
  text: string;
  /** Sentences the prompt must contain to answer; empty means the assistant should find nothing. */
  needs: string[];
  label: LocalizedText;
}

export const EVAL_SET: EvalQuestion[] = [
  {
    id: 'q1',
    text: 'How many requests per minute does the Export API allow, and how long should I wait after a 429?',
    needs: ['rate-limits.md#1', 'rate-limits.md#4'],
    label: L('Export limit and 429 wait', 'Giới hạn Export và thời gian chờ sau 429'),
  },
  {
    id: 'q2',
    text: 'How long are failed webhook deliveries retried?',
    needs: ['webhooks.md#2'],
    label: L('Webhook retry window', 'Thời gian thử lại webhook'),
  },
  {
    id: 'q3',
    text: 'What is the parental leave policy?',
    needs: [],
    label: L('Parental leave (not in the docs)', 'Nghỉ thai sản (không có trong tài liệu)'),
  },
];

/** The most context, in approximate tokens, the prompt template leaves for retrieved chunks. */
export const CONTEXT_BUDGET = 70;

export interface PipelineConfig {
  chunkSize: number;
  overlap: number;
  topK: number;
  threshold: number;
  indexModel: EmbeddingModel;
  queryModel: EmbeddingModel;
}

export type Verdict = 'answerable' | 'missing' | 'declined' | 'off-topic';

export interface QuestionResult {
  question: EvalQuestion;
  result: RetrievalResult;
  found: string[];
  missing: string[];
  verdict: Verdict;
  overBudget: boolean;
  passed: boolean;
}

export function evaluateQuestion(index: VectorIndex, question: EvalQuestion, config: PipelineConfig): QuestionResult {
  const result = retrieve(index, question.text, { topK: config.topK, threshold: config.threshold, queryModel: config.queryModel });
  const { found, missing } = coverage(result, question.needs);
  const verdict: Verdict =
    question.needs.length === 0
      ? result.kept.length === 0
        ? 'declined'
        : 'off-topic'
      : missing.length === 0
        ? 'answerable'
        : result.kept.length === 0
          ? 'declined'
          : 'missing';
  const overBudget = result.contextTokens > CONTEXT_BUDGET;
  const wanted: Verdict = question.needs.length === 0 ? 'declined' : 'answerable';
  return { question, result, found, missing, verdict, overBudget, passed: verdict === wanted && !overBudget };
}

export function buildPipelineIndex(config: PipelineConfig): VectorIndex {
  return buildIndex(chunkCorpus({ size: config.chunkSize, overlap: config.overlap }), config.indexModel);
}

export function runEvalSet(config: PipelineConfig): { index: VectorIndex; results: QuestionResult[] } {
  const index = buildPipelineIndex(config);
  return { index, results: EVAL_SET.map((question) => evaluateQuestion(index, question, config)) };
}

const VERDICT_TEXT: Record<Verdict, LocalizedText> = {
  answerable: L('every needed sentence is in the prompt', 'mọi câu cần thiết đều có trong prompt'),
  missing: L('a needed sentence is missing from the prompt', 'thiếu một câu cần thiết trong prompt'),
  declined: L('nothing cleared the threshold, so the assistant says it does not know', 'không gì vượt ngưỡng, nên trợ lý nói rằng nó không biết'),
  'off-topic': L('unrelated chunks were sent as context', 'các chunk không liên quan bị gửi làm ngữ cảnh'),
};

/** The verdict in a word or two, for the scoreboard. */
const VERDICT_LABEL: Record<Verdict, LocalizedText> = {
  answerable: L('answerable', 'trả lời được'),
  missing: L('missing', 'còn thiếu'),
  declined: L('declined', 'nói không biết'),
  'off-topic': L('off-topic', 'lạc đề'),
};

export function verdictText(verdict: Verdict): LocalizedText {
  return VERDICT_TEXT[verdict];
}

// --- Trace ----------------------------------------------------------------------------

const score = (value: number) => value.toFixed(3);

function nodes(config: PipelineConfig, chunkCount: number): TraceNode[] {
  return [
    { id: 'eval', kind: 'user', label: L('Eval set', 'Bộ câu hỏi đánh giá'), caption: L(`${EVAL_SET.length} questions`, `${EVAL_SET.length} câu hỏi`), position: { x: 0, y: 140 } },
    { id: 'app', kind: 'service', label: L('RAG service', 'Dịch vụ RAG'), caption: `top_k=${config.topK} · threshold=${config.threshold.toFixed(2)}`, position: { x: 240, y: 140 } },
    { id: 'embedder', kind: 'model', label: L('Query embedder', 'Bộ embed câu hỏi'), caption: L(`${config.queryModel} · ${DIMENSIONS} dims`, `${config.queryModel} · ${DIMENSIONS} chiều`), position: { x: 480, y: 0 } },
    {
      id: 'store',
      kind: 'database',
      label: L('Vector store', 'Vector store'),
      caption: L(`${chunkCount} chunks · cosine`, `${chunkCount} chunk · cosine`),
      position: { x: 480, y: 280 },
    },
  ];
}

const LINKS: TraceLink[] = [
  { id: 'eval-app', a: 'eval', b: 'app', label: L('ask', 'hỏi'), logical: true },
  { id: 'app-embedder', a: 'app', b: 'embedder', label: 'embed', logical: true },
  { id: 'app-store', a: 'app', b: 'store', label: L('search', 'tìm kiếm'), logical: true },
];

function indexPanel(index: VectorIndex): StatePanel {
  return {
    id: 'index',
    nodeId: 'store',
    title: L(`Index: ${index.chunks.length} chunks embedded with ${index.model}`, `Index: ${index.chunks.length} chunk được embed bằng ${index.model}`),
    columns: ['chunk', L('tokens≈', 'token≈'), 'vector'],
    rows: index.chunks.map((chunk) => [chunk.id, String(chunk.tokens), formatVector(chunk.vector)]),
  };
}

function rankingPanel(outcome: QuestionResult, config: PipelineConfig): StatePanel {
  const { result } = outcome;
  const shown = result.ranked.slice(0, Math.max(result.top.length + 1, 3));
  return {
    id: `ranking-${outcome.question.id}`,
    nodeId: 'app',
    title: L(`Cosine similarity, top ${config.topK} then threshold ${config.threshold.toFixed(2)}`, `Cosine similarity, lấy top ${config.topK} rồi áp ngưỡng ${config.threshold.toFixed(2)}`),
    columns: ['#', 'chunk', L('score', 'điểm'), L('decision', 'quyết định')],
    rows: shown.map((entry, position) => {
      const inTop = position < result.top.length;
      const decision = !inTop ? L('beyond top_k', 'ngoài top_k') : entry.score >= config.threshold ? L('kept', 'giữ') : L('below threshold', 'dưới ngưỡng');
      return [String(position + 1), entry.chunk.id, score(entry.score), decision];
    }),
  };
}

function contextPanel(outcome: QuestionResult): StatePanel {
  const rows: Label[][] = [
    ...outcome.result.kept.map((entry, position) => [`[${position + 1}]`, entry.chunk.id, `${entry.chunk.tokens}`]),
    ['', L('context total', 'tổng ngữ cảnh'), `${outcome.result.contextTokens} / ${CONTEXT_BUDGET}`],
    ...outcome.question.needs.map((id) => ['', L(`needs ${id}`, `cần ${id}`), outcome.found.includes(id) ? L('present', 'có') : L('MISSING', 'THIẾU')]),
  ];
  return { id: `context-${outcome.question.id}`, nodeId: 'app', title: L('What goes into the prompt', 'Những gì đi vào prompt'), columns: ['', L('item', 'mục'), L('tokens≈', 'token≈')], rows };
}

function searchPacket(id: string, config: PipelineConfig, outcome: QuestionResult): Packet {
  return {
    id,
    summary: `search(vector[${DIMENSIONS}], top_k=${config.topK}, metric=cosine)`,
    tone: 'data',
    layers: [
      {
        name: 'Query embedding',
        summary: `${config.queryModel}`,
        fields: [
          { name: 'text', value: outcome.question.text },
          { name: 'model', value: config.queryModel, note: L('The model that turns the question into a vector. It must be the model that embedded the stored chunks.', 'Mô hình biến câu hỏi thành vector. Nó phải là chính mô hình đã embed các chunk đang lưu.') },
          { name: 'vector', value: formatVector(outcome.result.queryVector) },
        ],
      },
      {
        name: 'Vector search',
        summary: `top ${config.topK} by cosine similarity`,
        fields: [
          { name: 'top_k', value: String(config.topK) },
          { name: 'metric', value: 'cosine', note: L('cos(q, d) = (q · d) / (|q| × |d|), computed against every stored chunk.', 'cos(q, d) = (q · d) / (|q| × |d|), tính với từng chunk đã lưu.') },
        ],
      },
    ],
  };
}

function matchesPacket(id: string, outcome: QuestionResult): Packet {
  const best = outcome.result.top[0];
  return {
    id,
    summary: `${outcome.result.top.length} matches, best ${best ? `${best.chunk.id} ${score(best.score)}` : 'none'}`,
    tone: 'data',
    layers: [
      {
        name: 'Matches',
        summary: 'ordered by similarity',
        fields: outcome.result.top.map((entry, position) => ({ name: `#${position + 1} ${entry.chunk.id}`, value: `${score(entry.score)} · ${entry.chunk.text}` })),
      },
    ],
  };
}

export interface EvalTraceOptions {
  id: string;
  title: LocalizedText;
  config: PipelineConfig;
  /** Replaces the final summary; receives the per-question results. */
  summary?: (results: QuestionResult[]) => LocalizedText;
  ok?: (results: QuestionResult[]) => boolean;
  code?: (results: QuestionResult[]) => string;
}

export function evalTrace(options: EvalTraceOptions): { trace: Trace; results: QuestionResult[]; index: VectorIndex } {
  const { config } = options;
  const { index, results } = runEvalSet(config);
  const t = traceBuilder({ id: options.id, title: options.title, nodes: nodes(config, index.chunks.length), links: LINKS, lanes: ['eval', 'app', 'embedder', 'store'] });

  t.phase(L('Index', 'Đánh index'));
  t.local('store', {
    duration: 30,
    title: L('Chunk and embed the documents', 'Chia chunk và embed tài liệu'),
    detail: L(
      `Three documents (11 sentences) are cut into chunks of ${config.chunkSize} sentence(s) with an overlap of ${Math.min(config.overlap, config.chunkSize - 1)}, giving ${index.chunks.length} chunks. Each chunk is embedded once with ${config.indexModel} and stored with its ${DIMENSIONS}-dimension vector. Token counts are approximate: about 4 characters per token.`,
      `Ba tài liệu (11 câu) được cắt thành các chunk dài ${config.chunkSize} câu, chồng lấn ${Math.min(config.overlap, config.chunkSize - 1)} câu, được ${index.chunks.length} chunk. Mỗi chunk được embed một lần bằng ${config.indexModel} và lưu cùng vector ${DIMENSIONS} chiều của nó. Số token là ước lượng: khoảng 4 ký tự một token.`,
    ),
    state: [indexPanel(index)],
  });

  results.forEach((outcome) => {
    const q = outcome.question;
    t.phase(L(`Question ${q.id.slice(1)}: ${q.label.en}`, `Câu hỏi ${q.id.slice(1)}: ${q.label.vi}`));
    t.hop('eval', 'app', {
      duration: 4,
      title: L('Ask', 'Đặt câu hỏi'),
      detail: L(`“${q.text}”`, `“${q.text}”`),
    });
    t.hop('app', 'embedder', {
      duration: 6,
      title: L('Embed the question', 'Embed câu hỏi'),
      detail: L(
        `The question is embedded with ${config.queryModel}. Resulting vector: ${formatVector(outcome.result.queryVector)}.`,
        `Câu hỏi được embed bằng ${config.queryModel}. Vector thu được: ${formatVector(outcome.result.queryVector)}.`,
      ),
    });
    t.hop('embedder', 'app', { duration: 6, title: L('Query vector', 'Vector truy vấn'), detail: L(`A unit vector with ${DIMENSIONS} numbers.`, `Một vector đơn vị gồm ${DIMENSIONS} con số.`) });
    t.hop('app', 'store', {
      duration: 4,
      title: L('Similarity search', 'Tìm kiếm tương đồng'),
      detail: L(
        `The store computes the cosine similarity between the query vector and all ${index.chunks.length} chunk vectors and returns the ${config.topK} highest.`,
        `Vector store tính cosine similarity giữa vector truy vấn và cả ${index.chunks.length} vector chunk rồi trả về ${config.topK} giá trị cao nhất.`,
      ),
      packet: searchPacket(`${options.id}-${q.id}-search`, config, outcome),
    });
    t.hop('store', 'app', {
      duration: 4,
      title: L(`Top ${outcome.result.top.length} with scores`, `Top ${outcome.result.top.length} kèm điểm`),
      detail: L(
        `Best match: ${outcome.result.top[0]?.chunk.id ?? '—'} at ${score(outcome.result.top[0]?.score ?? 0)}.`,
        `Khớp nhất: ${outcome.result.top[0]?.chunk.id ?? '—'} với ${score(outcome.result.top[0]?.score ?? 0)}.`,
      ),
      packet: matchesPacket(`${options.id}-${q.id}-matches`, outcome),
      state: [rankingPanel(outcome, config)],
    });
    const verdict = VERDICT_TEXT[outcome.verdict];
    const missingText = outcome.missing.map((id) => `${id} (“${sentenceText(id)}”)`).join('; ');
    t.local('app', {
      duration: 2,
      status: outcome.passed ? 'success' : 'error',
      title: outcome.passed ? L('As expected', 'Đúng như mong đợi') : L('Not as expected', 'Không như mong đợi'),
      detail: L(
        `${outcome.result.kept.length} chunk(s), ${outcome.result.contextTokens} tokens of context: ${verdict.en}.${missingText ? ` Missing: ${missingText}.` : ''}${outcome.overBudget ? ` The context is over the ${CONTEXT_BUDGET}-token budget.` : ''}`,
        `${outcome.result.kept.length} chunk, ${outcome.result.contextTokens} token ngữ cảnh: ${verdict.vi}.${missingText ? ` Còn thiếu: ${missingText}.` : ''}${outcome.overBudget ? ` Ngữ cảnh vượt ngân sách ${CONTEXT_BUDGET} token.` : ''}`,
      ),
      state: [rankingPanel(outcome, config), contextPanel(outcome)],
    });
  });

  const passed = results.filter((outcome) => outcome.passed).length;
  t.phase(L('Result', 'Kết quả'));
  t.local('eval', {
    status: passed === results.length ? 'success' : 'error',
    title: L(`${passed} of ${results.length} questions as expected`, `${passed}/${results.length} câu hỏi đúng như mong đợi`),
    detail: L('Each question is checked against the sentences its answer needs, not against how fluent an answer sounds.', 'Mỗi câu hỏi được kiểm tra dựa trên những câu mà câu trả lời cần, chứ không dựa trên việc câu trả lời nghe trôi chảy đến đâu.'),
    state: [
      {
        id: 'scoreboard',
        nodeId: 'eval',
        title: L('Eval results', 'Kết quả đánh giá'),
        columns: [L('question', 'câu hỏi'), L('verdict', 'kết luận'), L('context tokens', 'token ngữ cảnh')],
        rows: results.map((outcome) => {
          const verdict = VERDICT_LABEL[outcome.verdict];
          return [outcome.question.id, outcome.passed ? L(`pass (${verdict.en})`, `đạt (${verdict.vi})`) : L(`FAIL (${verdict.en})`, `TRƯỢT (${verdict.vi})`), String(outcome.result.contextTokens)];
        }),
      },
    ],
  });

  const facts: Record<string, string | number | boolean> = {
    chunks: index.chunks.length,
    passed,
    maxContextTokens: Math.max(...results.map((outcome) => outcome.result.contextTokens)),
  };
  for (const outcome of results) {
    facts[`${outcome.question.id}`] = outcome.verdict;
    facts[`${outcome.question.id}Tokens`] = outcome.result.contextTokens;
    facts[`${outcome.question.id}Pass`] = outcome.passed;
  }

  const ok = options.ok ? options.ok(results) : passed === results.length;
  const trace = t.build(
    {
      ok,
      code: options.code ? options.code(results) : ok ? 'all-pass' : 'failing',
      summary: options.summary
        ? options.summary(results)
        : {
            en: results.map((outcome) => `${outcome.question.id}: ${outcome.passed ? 'pass' : 'fail'} (${VERDICT_TEXT[outcome.verdict].en})`).join(' · '),
            vi: results.map((outcome) => `${outcome.question.id}: ${outcome.passed ? 'đạt' : 'trượt'} (${VERDICT_TEXT[outcome.verdict].vi})`).join(' · '),
          },
    },
    facts,
  );
  return { trace, results, index };
}
