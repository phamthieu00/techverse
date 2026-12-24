import { L, same } from '@techverse/i18n';
import { traceBuilder, type Label, type Packet, type StatePanel, type Trace, type TraceLink, type TraceNode } from '@techverse/lab-engine';

/**
 * Retrieval-augmented generation for a docs assistant: embed the question,
 * search the vector store, keep the chunks that clear a similarity threshold,
 * assemble a grounded prompt and generate. The variant asks something the
 * knowledge base does not cover, so nothing clears the threshold.
 *
 * Scores, token counts and timings are illustrative. They are not measurements
 * of any particular model.
 */

const DIMENSIONS = 768;
const TOP_K = 4;
const THRESHOLD = 0.7;
const INDEXED_CHUNKS = 1842;
const SYSTEM_TOKENS = 182;

const SYSTEM_PROMPT =
  'You are the engineering docs assistant. Answer only from the numbered context. Cite the chunks you used as [n]. ' +
  'If the context does not contain the answer, say that you do not know.';

interface Chunk {
  id: string;
  score: number;
  tokens: number;
  text: string;
}

const EXPORT_QUESTION = 'What is the rate limit for the Export API, and what happens if I exceed it?';
const EXPORT_QUESTION_TOKENS = 18;
const EXPORT_VECTOR = '[0.0213, -0.0471, 0.0089, 0.0652, -0.0127, …]';
const EXPORT_CHUNKS: Chunk[] = [
  { id: 'rate-limits.md#export-api', score: 0.86, tokens: 212, text: 'The Export API allows 60 requests per minute per API key. The limit is counted per key, not per user or per IP address. …' },
  { id: 'rate-limits.md#handling-429', score: 0.81, tokens: 187, text: 'When a limit is exceeded the API responds with 429 Too Many Requests and a Retry-After header giving the number of seconds to wait before retrying. …' },
  { id: 'export-api.md#overview', score: 0.74, tokens: 164, text: 'The Export API returns account data as CSV or JSON. Large exports run as asynchronous jobs that you poll for completion. …' },
  { id: 'webhooks.md#delivery-retries', score: 0.52, tokens: 141, text: 'Failed webhook deliveries are retried with exponential backoff for up to 24 hours. …' },
];
const EXPORT_ANSWER =
  'The Export API allows 60 requests per minute per API key [1]. If you exceed it, the API responds with 429 Too Many Requests ' +
  'and a Retry-After header that tells you how many seconds to wait before retrying [2].';
const EXPORT_ANSWER_TOKENS = 71;

const LEAVE_QUESTION = 'What is the parental leave policy?';
const LEAVE_QUESTION_TOKENS = 8;
const LEAVE_VECTOR = '[-0.0334, 0.0158, 0.0541, -0.0096, 0.0279, …]';
const LEAVE_CHUNKS: Chunk[] = [
  { id: 'oncall.md#shift-swaps', score: 0.41, tokens: 156, text: 'To swap an on-call shift, for example around planned time off, agree the swap with a teammate and update the rota. …' },
  { id: 'onboarding.md#first-week', score: 0.38, tokens: 203, text: 'In your first week you will get access to the repositories, join the on-call shadow rota and meet your onboarding buddy. …' },
  { id: 'security.md#access-reviews', score: 0.33, tokens: 148, text: 'Access to production systems is reviewed every quarter by the owning team. …' },
  { id: 'rate-limits.md#export-api', score: 0.29, tokens: 212, text: 'The Export API allows 60 requests per minute per API key. …' },
];
const NO_CONTEXT_NOTICE = '(no relevant documents were found for this question)';
const NO_CONTEXT_TOKENS = 14;
const LEAVE_ANSWER =
  'I could not find anything about parental leave in the engineering documentation, so I do not know. ' +
  'The HR handbook or your people partner is the right place to ask.';
const LEAVE_ANSWER_TOKENS = 38;

const NODES: TraceNode[] = [
  { id: 'user', kind: 'user', label: L('Engineer', 'Kỹ sư'), caption: L('docs assistant UI', 'giao diện trợ lý tài liệu'), position: { x: 0, y: 140 } },
  { id: 'app', kind: 'service', label: L('RAG service', 'Dịch vụ RAG'), caption: L('orchestrator', 'điều phối'), position: { x: 220, y: 140 } },
  { id: 'embedder', kind: 'model', label: L('Embedding model', 'Mô hình embedding'), caption: L(`${DIMENSIONS} dimensions`, `${DIMENSIONS} chiều`), position: { x: 440, y: 0 } },
  { id: 'store', kind: 'database', label: same('Vector store'), caption: L(`${INDEXED_CHUNKS} chunks · cosine`, `${INDEXED_CHUNKS} chunk · cosine`), position: { x: 440, y: 280 } },
  { id: 'llm', kind: 'model', label: same('LLM'), caption: L('chat model', 'mô hình chat'), position: { x: 660, y: 140 } },
];

const LINKS: TraceLink[] = [
  { id: 'user-app', a: 'user', b: 'app', label: 'HTTPS', logical: true },
  { id: 'app-embedder', a: 'app', b: 'embedder', label: 'embed', logical: true },
  { id: 'app-store', a: 'app', b: 'store', label: L('search', 'tìm kiếm'), logical: true },
  { id: 'app-llm', a: 'app', b: 'llm', label: L('generate', 'sinh câu trả lời'), logical: true },
];

const LANES = ['user', 'app', 'embedder', 'store', 'llm'];

const score = (value: number) => value.toFixed(2);
const kept = (chunks: Chunk[]) => chunks.filter((chunk) => chunk.score >= THRESHOLD);

// --- State panels -------------------------------------------------------------

/** The retrieved chunks; once `filtered`, each row also shows the threshold decision. */
function chunksPanel(chunks: Chunk[], filtered: boolean, changed: boolean): StatePanel {
  let citation = 0;
  return {
    id: 'retrieved-chunks',
    nodeId: 'app',
    title: L(`Retrieved chunks (top ${TOP_K}, cosine similarity)`, `Các chunk truy xuất được (top ${TOP_K}, cosine similarity)`),
    rows: chunks.map((chunk) => {
      if (!filtered) return { label: chunk.id, value: score(chunk.score), changed };
      const passes = chunk.score >= THRESHOLD;
      if (passes) citation += 1;
      return {
        label: chunk.id,
        value: passes ? `${score(chunk.score)} ≥ ${score(THRESHOLD)} → [${citation}]` : `${score(chunk.score)} < ${score(THRESHOLD)} → —`,
        changed,
      };
    }),
  };
}

const tokenCount = (tokens: number) => L(`${tokens} tokens`, `${tokens} token`);

function promptPanel(contextLabel: Label, contextTokens: number, questionTokens: number, outputTokens: number | undefined, changed: 'input' | 'output' | 'none'): StatePanel {
  const input = SYSTEM_TOKENS + contextTokens + questionTokens;
  return {
    id: 'prompt-tokens',
    nodeId: 'app',
    title: L('Token budget', 'Ngân sách token'),
    rows: [
      { label: 'system', value: tokenCount(SYSTEM_TOKENS), changed: changed === 'input' },
      { label: contextLabel, value: tokenCount(contextTokens), changed: changed === 'input' },
      { label: L('question', 'câu hỏi'), value: tokenCount(questionTokens), changed: changed === 'input' },
      { label: L('input total', 'tổng input'), value: tokenCount(input), changed: changed === 'input' },
      { label: 'output', value: outputTokens === undefined ? '—' : tokenCount(outputTokens), changed: changed === 'output' },
    ],
  };
}

// --- Packets ------------------------------------------------------------------

function questionPacket(id: string, question: string): Packet {
  return {
    id,
    summary: 'POST /ask HTTP/1.1',
    tone: 'http',
    layers: [
      {
        name: 'HTTP',
        summary: 'POST /ask',
        fields: [
          { name: 'Method', value: 'POST' },
          { name: 'Path', value: '/ask' },
          { name: 'Content-Type', value: 'application/json' },
        ],
      },
      { name: 'JSON', summary: question, fields: [{ name: 'question', value: question }] },
    ],
  };
}

function embedRequestPacket(id: string, question: string, tokens: number): Packet {
  return {
    id,
    summary: `embed("${question.length > 40 ? `${question.slice(0, 40)}…` : question}")`,
    tone: 'data',
    layers: [
      {
        name: 'Embedding request',
        summary: `1 input, ${tokens} tokens`,
        fields: [
          { name: 'input', value: question },
          { name: 'tokens', value: String(tokens) },
          { name: 'model', value: 'the model used at indexing time', note: L('Vectors from two different embedding models live in different spaces and cannot be compared.', 'Vector từ hai mô hình embedding khác nhau nằm trong hai không gian khác nhau và không so sánh được.') },
        ],
      },
    ],
  };
}

function vectorPacket(id: string, leading: string): Packet {
  return {
    id,
    summary: `float32[${DIMENSIONS}] ${leading}`,
    tone: 'data',
    layers: [
      {
        name: 'Embedding',
        summary: `${DIMENSIONS} dimensions`,
        fields: [
          { name: 'dimensions', value: String(DIMENSIONS), note: L('Fixed by the model. Every chunk in the index has a vector of exactly this size.', 'Do mô hình quy định. Mọi chunk trong index đều có vector đúng kích thước này.') },
          { name: 'leading values', value: leading, note: L('No single number means anything on its own; only the direction of the whole vector does.', 'Không con số riêng lẻ nào tự nó mang ý nghĩa; chỉ hướng của cả vector mới có nghĩa.') },
          { name: 'L2 norm', value: '1.000', note: L('Unit length, so cosine similarity equals the dot product.', 'Độ dài bằng 1, nên cosine similarity bằng đúng tích vô hướng.') },
        ],
      },
    ],
  };
}

function searchPacket(id: string): Packet {
  return {
    id,
    summary: `search(vector[${DIMENSIONS}], top_k=${TOP_K}, metric=cosine)`,
    tone: 'data',
    layers: [
      {
        name: 'Vector search',
        summary: `top ${TOP_K} by cosine similarity`,
        fields: [
          { name: 'collection', value: 'engineering-docs' },
          { name: 'vector', value: `float32[${DIMENSIONS}]` },
          { name: 'top_k', value: String(TOP_K), note: L('How many neighbours to return. The search returns this many even when none of them is relevant.', 'Số láng giềng cần trả về. Phép tìm kiếm trả về đủ số này ngay cả khi không cái nào liên quan.') },
          { name: 'metric', value: 'cosine' },
        ],
      },
    ],
  };
}

function matchesPacket(id: string, chunks: Chunk[]): Packet {
  const best = chunks[0];
  const worst = chunks[chunks.length - 1];
  if (!best || !worst) throw new Error(`matches packet ${id}: no chunks`);
  return {
    id,
    summary: `${chunks.length} chunks, scores ${score(best.score)} … ${score(worst.score)}`,
    tone: 'data',
    layers: [
      {
        name: 'Matches',
        summary: `ordered by similarity, best ${score(best.score)}`,
        fields: chunks.map((chunk, index) => ({ name: `#${index + 1} ${chunk.id}`, value: `score ${score(chunk.score)} · ${chunk.tokens} tokens` })),
      },
      {
        name: 'Chunk text',
        summary: best.id,
        fields: [{ name: best.id, value: best.text, note: L('The store returns the text of each chunk along with its score; the text is what goes into the prompt.', 'Vector store trả về nội dung của từng chunk cùng với điểm; chính nội dung này sẽ đi vào prompt.') }],
      },
    ],
  };
}

function promptPacket(id: string, question: string, context: Chunk[], inputTokens: number): Packet {
  const contextFields =
    context.length > 0
      ? context.map((chunk, index) => ({ name: `context [${index + 1}]`, value: `${chunk.id}: ${chunk.text}` }))
      : [{ name: 'context', value: NO_CONTEXT_NOTICE, note: L('Saying so explicitly is better than sending an empty section: the model is told why there is nothing to read.', 'Nói thẳng ra thì tốt hơn gửi một phần trống: mô hình được biết vì sao không có gì để đọc.') }];
  return {
    id,
    summary: context.length > 0 ? `prompt: ${inputTokens} input tokens (system + ${context.length} chunks + question)` : `prompt: ${inputTokens} input tokens (system + no context + question)`,
    tone: 'data',
    layers: [
      {
        name: 'Messages',
        summary: 'system + user',
        fields: [
          { name: 'system', value: SYSTEM_PROMPT, note: L('The last sentence is what gives the model permission to not answer.', 'Câu cuối cùng chính là thứ cho phép mô hình không trả lời.') },
          ...contextFields,
          { name: 'question', value: question },
        ],
      },
      {
        name: 'Parameters',
        summary: 'low temperature, bounded output',
        fields: [
          { name: 'temperature', value: '0.2', note: L('Low randomness: for factual answers the most likely wording is wanted, not a creative one.', 'Độ ngẫu nhiên thấp: với câu trả lời về dữ kiện, ta muốn cách diễn đạt có xác suất cao nhất chứ không cần sáng tạo.') },
          { name: 'max_output_tokens', value: '400' },
          { name: 'input tokens', value: String(inputTokens) },
        ],
      },
    ],
  };
}

function completionPacket(id: string, answer: string, outputTokens: number, citations: string): Packet {
  return {
    id,
    summary: `completion: ${outputTokens} output tokens, citations ${citations}`,
    tone: 'data',
    layers: [
      {
        name: 'Completion',
        summary: `${outputTokens} output tokens`,
        fields: [
          { name: 'text', value: answer },
          { name: 'citations', value: citations },
          { name: 'output tokens', value: String(outputTokens) },
        ],
      },
    ],
  };
}

function answerPacket(id: string, answer: string, sources: Chunk[]): Packet {
  return {
    id,
    summary: 'HTTP/1.1 200 OK (application/json)',
    tone: 'http',
    layers: [
      { name: 'HTTP', summary: '200 OK', fields: [{ name: 'Status', value: '200 OK' }, { name: 'Content-Type', value: 'application/json' }] },
      {
        name: 'JSON',
        summary: sources.length > 0 ? `answer + ${sources.length} sources` : 'answer, no sources',
        fields: [
          { name: 'answer', value: answer },
          ...(sources.length > 0 ? sources.map((chunk, index) => ({ name: `sources[${index}]`, value: `[${index + 1}] ${chunk.id}` })) : [{ name: 'sources', value: '[]' }]),
          { name: 'grounded', value: String(sources.length > 0) },
        ],
      },
    ],
  };
}

// --- Scenario 1: a grounded answer --------------------------------------------

export function groundedAnswer(): Trace {
  const t = traceBuilder({
    id: 'ai-rag-pipeline-grounded',
    title: L('RAG pipeline: grounded answer', 'Pipeline RAG: câu trả lời có căn cứ'),
    nodes: NODES,
    links: LINKS,
    lanes: LANES,
  });
  const context = kept(EXPORT_CHUNKS);
  const contextTokens = context.reduce((sum, chunk) => sum + chunk.tokens, 0);
  const inputTokens = SYSTEM_TOKENS + contextTokens + EXPORT_QUESTION_TOKENS;
  const contextLabel = L(`context (${context.length} chunks)`, `ngữ cảnh (${context.length} chunk)`);
  const cited = context.slice(0, 2);

  t.phase(L('Question', 'Câu hỏi'));
  t.hop('user', 'app', {
    duration: 18,
    title: L('Ask a question', 'Đặt câu hỏi'),
    detail: L(
      'An engineer asks the docs assistant about the rate limit of the Export API. The answer lives in the team’s internal documentation, which no language model saw during its training.',
      'Một kỹ sư hỏi trợ lý tài liệu về rate limit của Export API. Câu trả lời nằm trong tài liệu nội bộ của nhóm, thứ mà không mô hình ngôn ngữ nào từng thấy lúc huấn luyện.',
    ),
    packet: questionPacket('grounded-question', EXPORT_QUESTION),
  });

  t.phase(L('Retrieve', 'Truy xuất'));
  t.hop('app', 'embedder', {
    duration: 6,
    title: L('Embed the question', 'Embed câu hỏi'),
    detail: L(
      'The service sends the question text to the embedding model. It has to be the same model that embedded the documents when they were indexed, otherwise the two sets of vectors would not be comparable.',
      'Dịch vụ gửi nội dung câu hỏi đến mô hình embedding. Đó phải là chính mô hình đã embed tài liệu lúc đánh index, nếu không hai tập vector sẽ không so sánh được với nhau.',
    ),
    packet: embedRequestPacket('grounded-embed-request', EXPORT_QUESTION, EXPORT_QUESTION_TOKENS),
  });
  t.local('embedder', {
    duration: 22,
    title: L('Text becomes a vector', 'Văn bản thành vector'),
    detail: L(
      'The model splits the text into tokens, runs them through its network and pools the result into one vector of 768 numbers. Texts with similar meaning end up pointing in similar directions, even when they share no words.',
      'Mô hình tách văn bản thành token, cho chúng chạy qua mạng nơ-ron rồi gộp kết quả thành một vector gồm 768 con số. Những đoạn văn có nghĩa gần nhau sẽ chỉ về những hướng gần nhau, kể cả khi không chung một từ nào.',
    ),
  });
  t.hop('embedder', 'app', {
    duration: 6,
    title: L('Query vector', 'Vector truy vấn'),
    detail: L(
      'The service receives the query vector, normalised to length 1. For unit vectors cosine similarity is simply the dot product, which keeps every comparison cheap.',
      'Dịch vụ nhận về vector truy vấn, đã được chuẩn hoá về độ dài 1. Với vector đơn vị, cosine similarity chính là tích vô hướng, nhờ đó mỗi phép so sánh đều rẻ.',
    ),
    packet: vectorPacket('grounded-vector', EXPORT_VECTOR),
  });
  t.hop('app', 'store', {
    duration: 4,
    title: L('Similarity search', 'Tìm kiếm tương đồng'),
    detail: L(
      'The vector goes to the vector store with a request for the 4 nearest chunks. The store holds one vector for each of the 1,842 chunks the documentation was cut into at indexing time.',
      'Vector được gửi đến vector store kèm yêu cầu lấy 4 chunk gần nhất. Vector store giữ một vector cho mỗi chunk trong số 1.842 chunk mà tài liệu đã được cắt ra lúc đánh index.',
    ),
    packet: searchPacket('grounded-search'),
  });
  t.local('store', {
    duration: 9,
    title: L('Nearest-neighbour search', 'Tìm láng giềng gần nhất'),
    detail: L(
      'An approximate nearest-neighbour index walks towards the stored vectors closest to the query instead of comparing against all of them. It gives up a little recall so that the search stays fast as the collection grows.',
      'Một index tìm láng giềng gần nhất xấp xỉ (ANN) lần dần về phía các vector đã lưu gần truy vấn nhất thay vì so với tất cả. Nó chấp nhận mất một chút recall để việc tìm kiếm vẫn nhanh khi bộ dữ liệu lớn dần.',
    ),
  });
  t.hop('store', 'app', {
    duration: 4,
    title: L('Top-4 chunks with scores', 'Top-4 chunk kèm điểm'),
    detail: L(
      'The store returns the four closest chunks with their text and cosine scores. Three are about rate limits and the Export API; the fourth is only loosely related, which is what nearest neighbours look like once the relevant material runs out.',
      'Vector store trả về bốn chunk gần nhất cùng nội dung và điểm cosine. Ba chunk nói về rate limit và Export API; chunk thứ tư chỉ liên quan lỏng lẻo, và láng giềng gần nhất trông đúng như vậy khi tài liệu liên quan đã hết.',
    ),
    packet: matchesPacket('grounded-matches', EXPORT_CHUNKS),
    state: [chunksPanel(EXPORT_CHUNKS, false, true)],
  });
  t.local('app', {
    title: L('Apply the similarity threshold', 'Áp ngưỡng tương đồng'),
    detail: L(
      'The service keeps only the chunks that score at least 0.70 and drops the fourth. A search always returns its k nearest neighbours, so without a threshold weak matches would dilute the context and invite wrong answers.',
      'Dịch vụ chỉ giữ những chunk đạt ít nhất 0,70 điểm và loại chunk thứ tư. Phép tìm kiếm luôn trả về k láng giềng gần nhất, nên nếu không có ngưỡng, các kết quả yếu sẽ làm loãng ngữ cảnh và dễ dẫn đến câu trả lời sai.',
    ),
    state: [chunksPanel(EXPORT_CHUNKS, true, true)],
  });

  t.phase(L('Augment', 'Bổ sung ngữ cảnh'));
  t.local('app', {
    duration: 2,
    title: L('Assemble the prompt', 'Lắp ráp prompt'),
    detail: L(
      `The prompt is built from three parts: instructions to answer only from the context and to cite it, the three chunks numbered [1] to [3], and the question. Together they come to ${inputTokens} tokens, a small part of what the model can read at once.`,
      `Prompt được dựng từ ba phần: chỉ dẫn chỉ trả lời dựa trên ngữ cảnh và phải trích nguồn, ba chunk được đánh số từ [1] đến [3], và câu hỏi. Tổng cộng ${inputTokens} token, chỉ là một phần nhỏ so với lượng mô hình đọc được trong một lần.`,
    ),
    state: [chunksPanel(EXPORT_CHUNKS, true, false), promptPanel(contextLabel, contextTokens, EXPORT_QUESTION_TOKENS, undefined, 'input')],
  });

  t.phase(L('Generate', 'Sinh câu trả lời'));
  t.hop('app', 'llm', {
    duration: 25,
    title: L('Send the prompt', 'Gửi prompt'),
    detail: L(
      'The whole prompt goes to the language model in one request. The model keeps no memory of the documentation: everything it may use for this answer has to be in these tokens.',
      'Toàn bộ prompt được gửi đến mô hình ngôn ngữ trong một yêu cầu. Mô hình không lưu giữ gì về tài liệu: mọi thứ nó được phép dùng cho câu trả lời này đều phải nằm trong các token ấy.',
    ),
    packet: promptPacket('grounded-prompt', EXPORT_QUESTION, context, inputTokens),
    state: [chunksPanel(EXPORT_CHUNKS, true, false), promptPanel(contextLabel, contextTokens, EXPORT_QUESTION_TOKENS, undefined, 'none')],
  });
  t.local('llm', {
    duration: 1600,
    title: L('Generate the answer', 'Sinh câu trả lời'),
    detail: L(
      'The model produces the answer one token at a time, each choice conditioned on the prompt and on what it has already written. Because the facts sit in the context, it can copy the limit from chunk [1] instead of guessing a plausible number.',
      'Mô hình sinh câu trả lời từng token một, mỗi lựa chọn đều dựa trên prompt và phần nó đã viết ra. Vì dữ kiện nằm sẵn trong ngữ cảnh, nó có thể chép con số giới hạn từ chunk [1] thay vì đoán một con số nghe có vẻ hợp lý.',
    ),
    state: [chunksPanel(EXPORT_CHUNKS, true, false), promptPanel(contextLabel, contextTokens, EXPORT_QUESTION_TOKENS, undefined, 'none')],
  });
  t.hop('llm', 'app', {
    duration: 25,
    title: L('Completion with citations', 'Câu trả lời kèm trích dẫn'),
    detail: L(
      `The model returns ${EXPORT_ANSWER_TOKENS} tokens that state the limit and the 429 behaviour, marked [1] and [2]. In a real system these tokens are streamed as they are generated; here they are shown as one message.`,
      `Mô hình trả về ${EXPORT_ANSWER_TOKENS} token nêu rõ giới hạn và hành vi trả mã 429, kèm đánh dấu [1] và [2]. Trong hệ thống thật các token được stream ngay khi sinh ra; ở đây chúng được hiển thị gộp thành một thông điệp.`,
    ),
    packet: completionPacket('grounded-completion', EXPORT_ANSWER, EXPORT_ANSWER_TOKENS, '[1], [2]'),
    state: [chunksPanel(EXPORT_CHUNKS, true, false), promptPanel(contextLabel, contextTokens, EXPORT_QUESTION_TOKENS, EXPORT_ANSWER_TOKENS, 'output')],
  });
  t.local('app', {
    title: L('Check the citations', 'Kiểm tra trích dẫn'),
    detail: L(
      'The service verifies that every [n] in the answer refers to a chunk that was really sent, and attaches the source links. A citation does not prove that the answer is right, but it lets a person check it in one click.',
      'Dịch vụ xác minh mọi [n] trong câu trả lời đều trỏ đến một chunk đã thực sự được gửi đi, rồi gắn đường dẫn nguồn. Trích dẫn không chứng minh câu trả lời đúng, nhưng giúp con người kiểm chứng chỉ bằng một cú nhấp.',
    ),
    state: [chunksPanel(EXPORT_CHUNKS, true, false), promptPanel(contextLabel, contextTokens, EXPORT_QUESTION_TOKENS, EXPORT_ANSWER_TOKENS, 'none')],
  });
  t.hop('app', 'user', {
    duration: 18,
    status: 'success',
    title: L('Grounded answer', 'Câu trả lời có căn cứ'),
    detail: L(
      'The engineer receives the answer together with the two documents it was drawn from. The model supplied the wording; the knowledge came from retrieval.',
      'Kỹ sư nhận được câu trả lời cùng hai tài liệu mà nó dựa vào. Mô hình lo phần diễn đạt; còn tri thức đến từ bước truy xuất.',
    ),
    packet: answerPacket('grounded-answer', EXPORT_ANSWER, cited),
    state: [chunksPanel(EXPORT_CHUNKS, true, false), promptPanel(contextLabel, contextTokens, EXPORT_QUESTION_TOKENS, EXPORT_ANSWER_TOKENS, 'none')],
  });

  return t.build(
    {
      ok: true,
      code: 'grounded-answer',
      summary: L(
        'Three chunks cleared the 0.70 threshold and were placed in the prompt, and the model answered from them with citations [1] and [2]. The answer can be traced back to the documentation rather than to the model’s memory.',
        'Ba chunk vượt ngưỡng 0,70 và được đặt vào prompt, rồi mô hình trả lời dựa trên chúng kèm trích dẫn [1] và [2]. Câu trả lời truy ngược được về tài liệu chứ không phải về trí nhớ của mô hình.',
      ),
    },
    { retrievedChunks: EXPORT_CHUNKS.length, keptChunks: context.length, inputTokens, outputTokens: EXPORT_ANSWER_TOKENS, citations: cited.length, grounded: true },
  );
}

// --- Scenario 2: outside the knowledge base -----------------------------------

export function outsideKnowledgeBase(): Trace {
  const t = traceBuilder({
    id: 'ai-rag-pipeline-no-context',
    title: L('RAG pipeline: outside the knowledge base', 'Pipeline RAG: ngoài kho tri thức'),
    nodes: NODES,
    links: LINKS,
    lanes: LANES,
  });
  const context = kept(LEAVE_CHUNKS);
  const inputTokens = SYSTEM_TOKENS + NO_CONTEXT_TOKENS + LEAVE_QUESTION_TOKENS;
  const contextLabel = L('context (0 chunks, notice)', 'ngữ cảnh (0 chunk, thông báo)');

  t.phase(L('Question', 'Câu hỏi'));
  t.hop('user', 'app', {
    duration: 18,
    title: L('Ask a question', 'Đặt câu hỏi'),
    detail: L(
      'This time the engineer asks about the parental leave policy. It is a reasonable question, but the assistant’s knowledge base holds engineering documentation only; HR policies were never indexed.',
      'Lần này kỹ sư hỏi về chế độ nghỉ thai sản. Câu hỏi hoàn toàn hợp lý, nhưng kho tri thức của trợ lý chỉ chứa tài liệu kỹ thuật; các chính sách nhân sự chưa từng được đánh index.',
    ),
    packet: questionPacket('outside-question', LEAVE_QUESTION),
  });

  t.phase(L('Retrieve', 'Truy xuất'));
  t.hop('app', 'embedder', {
    duration: 6,
    title: L('Embed the question', 'Embed câu hỏi'),
    detail: L(
      'The pipeline does not know yet that the question is out of scope, so it starts exactly as before. Any text can be embedded, whether or not the knowledge base has anything to say about it.',
      'Pipeline chưa biết câu hỏi nằm ngoài phạm vi nên khởi đầu y như trước. Văn bản nào cũng embed được, bất kể kho tri thức có gì để nói về nó hay không.',
    ),
    packet: embedRequestPacket('outside-embed-request', LEAVE_QUESTION, LEAVE_QUESTION_TOKENS),
  });
  t.local('embedder', {
    duration: 22,
    title: L('Text becomes a vector', 'Văn bản thành vector'),
    detail: L(
      'The model produces a 768-dimensional vector for the question. It points towards a region of meaning (leave, family, policy) where the engineering documentation has almost nothing.',
      'Mô hình tạo ra một vector 768 chiều cho câu hỏi. Vector này chỉ về một vùng ngữ nghĩa (nghỉ phép, gia đình, chính sách) nơi tài liệu kỹ thuật hầu như không có gì.',
    ),
  });
  t.hop('embedder', 'app', {
    duration: 6,
    title: L('Query vector', 'Vector truy vấn'),
    detail: L(
      'The service receives the query vector. Nothing about the vector itself reveals that the question cannot be answered; that only shows when it is compared with the stored chunks.',
      'Dịch vụ nhận vector truy vấn. Bản thân vector không hề cho thấy câu hỏi là không trả lời được; điều đó chỉ lộ ra khi đem so với các chunk đã lưu.',
    ),
    packet: vectorPacket('outside-vector', LEAVE_VECTOR),
  });
  t.hop('app', 'store', {
    duration: 4,
    title: L('Similarity search', 'Tìm kiếm tương đồng'),
    detail: L(
      'The same search runs: the 4 nearest chunks by cosine similarity. The request is identical to the one in the grounded run; only the vector differs.',
      'Vẫn phép tìm kiếm ấy: 4 chunk gần nhất theo cosine similarity. Yêu cầu giống hệt ở lượt chạy có căn cứ; chỉ có vector là khác.',
    ),
    packet: searchPacket('outside-search'),
  });
  t.local('store', {
    duration: 9,
    title: L('Nearest-neighbour search', 'Tìm láng giềng gần nhất'),
    detail: L(
      'The index finds the closest vectors it has, as it always does. Nearest does not mean relevant: a search over 1,842 chunks returns four results even when none of them is about the question.',
      'Index tìm ra những vector gần nhất mà nó có, như mọi lần. Gần nhất không có nghĩa là liên quan: tìm trên 1.842 chunk vẫn trả về bốn kết quả ngay cả khi không chunk nào nói về câu hỏi.',
    ),
  });
  t.hop('store', 'app', {
    duration: 4,
    title: L('Top-4 chunks, low scores', 'Top-4 chunk, điểm thấp'),
    detail: L(
      'Four chunks come back, but the best one scores only 0.41: a paragraph about swapping on-call shifts that happens to mention time off. In the grounded run the best score was 0.86.',
      'Bốn chunk trả về, nhưng chunk tốt nhất chỉ đạt 0,41: một đoạn nói về đổi ca on-call tình cờ có nhắc đến chuyện nghỉ. Ở lượt chạy có căn cứ, điểm cao nhất là 0,86.',
    ),
    packet: matchesPacket('outside-matches', LEAVE_CHUNKS),
    state: [chunksPanel(LEAVE_CHUNKS, false, true)],
  });
  t.local('app', {
    title: L('Nothing clears the threshold', 'Không chunk nào vượt ngưỡng'),
    detail: L(
      'Every score is below 0.70, so the service keeps no chunk at all. This is where the run parts from the grounded one: passing these weak matches on would hand the model unrelated text and tempt it to stretch that text into an answer.',
      'Mọi điểm đều dưới 0,70 nên dịch vụ không giữ lại chunk nào. Đây là chỗ lượt chạy này rẽ khác lượt có căn cứ: chuyển tiếp các kết quả yếu ấy sẽ trao cho mô hình những đoạn văn không liên quan và dễ khiến nó gò ép chúng thành một câu trả lời.',
    ),
    state: [chunksPanel(LEAVE_CHUNKS, true, true)],
  });

  t.phase(L('Augment', 'Bổ sung ngữ cảnh'));
  t.local('app', {
    duration: 2,
    title: L('Assemble the fallback prompt', 'Lắp ráp prompt dự phòng'),
    detail: L(
      `The prompt is built without any retrieved text: in its place the service states that no relevant documents were found. The instructions already tell the model what to do in that case, which is to say that it does not know, so the whole prompt is only ${inputTokens} tokens long.`,
      `Prompt được dựng mà không có đoạn văn truy xuất nào: thay vào đó, dịch vụ nêu rõ không tìm thấy tài liệu liên quan. Phần chỉ dẫn vốn đã dặn mô hình phải làm gì trong trường hợp ấy, tức là nói rằng nó không biết, nên cả prompt chỉ dài ${inputTokens} token.`,
    ),
    state: [chunksPanel(LEAVE_CHUNKS, true, false), promptPanel(contextLabel, NO_CONTEXT_TOKENS, LEAVE_QUESTION_TOKENS, undefined, 'input')],
  });

  t.phase(L('Generate', 'Sinh câu trả lời'));
  t.hop('app', 'llm', {
    duration: 25,
    title: L('Send the prompt', 'Gửi prompt'),
    detail: L(
      'The short prompt goes to the model. Some systems skip this call and return a fixed message; letting the model phrase the refusal keeps the reply natural, while the instruction keeps it honest.',
      'Prompt ngắn này được gửi đến mô hình. Một số hệ thống bỏ qua lời gọi này và trả về một thông báo cố định; để mô hình tự diễn đạt lời từ chối giúp câu trả lời tự nhiên, còn chỉ dẫn giữ cho nó trung thực.',
    ),
    packet: promptPacket('outside-prompt', LEAVE_QUESTION, context, inputTokens),
    state: [chunksPanel(LEAVE_CHUNKS, true, false), promptPanel(contextLabel, NO_CONTEXT_TOKENS, LEAVE_QUESTION_TOKENS, undefined, 'none')],
  });
  t.local('llm', {
    duration: 850,
    title: L('Generate the refusal', 'Sinh lời từ chối'),
    detail: L(
      'Asked this question with no instructions, a language model can produce a fluent, plausible leave policy that no company ever wrote. Here the prompt tells it that nothing was found and what to do about it, so it writes a refusal instead.',
      'Nếu bị hỏi câu này mà không có chỉ dẫn, mô hình ngôn ngữ có thể viết ra một chính sách nghỉ phép trôi chảy, nghe rất hợp lý mà chưa công ty nào từng ban hành. Ở đây prompt cho nó biết không tìm thấy gì và phải làm gì, nên nó viết một lời từ chối.',
    ),
    state: [chunksPanel(LEAVE_CHUNKS, true, false), promptPanel(contextLabel, NO_CONTEXT_TOKENS, LEAVE_QUESTION_TOKENS, undefined, 'none')],
  });
  t.hop('llm', 'app', {
    duration: 25,
    title: L('Completion without citations', 'Câu trả lời không có trích dẫn'),
    detail: L(
      'The model returns a short reply saying that the engineering documentation does not cover parental leave. It contains no [n] markers, which is correct: there is nothing to cite.',
      'Mô hình trả về một câu ngắn cho biết tài liệu kỹ thuật không đề cập đến chế độ nghỉ thai sản. Câu trả lời không có dấu [n] nào, và như vậy là đúng: không có gì để trích dẫn.',
    ),
    packet: completionPacket('outside-completion', LEAVE_ANSWER, LEAVE_ANSWER_TOKENS, '(none)'),
    state: [chunksPanel(LEAVE_CHUNKS, true, false), promptPanel(contextLabel, NO_CONTEXT_TOKENS, LEAVE_QUESTION_TOKENS, LEAVE_ANSWER_TOKENS, 'output')],
  });
  t.hop('app', 'user', {
    duration: 18,
    status: 'success',
    title: L('An honest “I do not know”', 'Một câu “tôi không biết” trung thực'),
    detail: L(
      'The engineer is told that the assistant cannot answer and where to ask instead. That is less satisfying than an answer, but it costs a minute rather than a decision made on an invented policy.',
      'Kỹ sư được cho biết trợ lý không trả lời được và nên hỏi ở đâu. Điều này kém thoả mãn hơn một câu trả lời, nhưng chỉ tốn một phút thay vì một quyết định dựa trên chính sách bịa ra.',
    ),
    packet: answerPacket('outside-answer', LEAVE_ANSWER, []),
    state: [chunksPanel(LEAVE_CHUNKS, true, false), promptPanel(contextLabel, NO_CONTEXT_TOKENS, LEAVE_QUESTION_TOKENS, LEAVE_ANSWER_TOKENS, 'none')],
  });

  return t.build(
    {
      ok: true,
      code: 'refused-no-relevant-context',
      summary: L(
        'No chunk reached the 0.70 threshold, so no context was attached and the model was told to say that it does not know. The run counts as a success because this refusal is the designed behaviour: an assistant that admits a gap can be trusted when it does answer.',
        'Không chunk nào đạt ngưỡng 0,70, nên không ngữ cảnh nào được đính kèm và mô hình được dặn phải nói rằng nó không biết. Lượt chạy được tính là thành công vì lời từ chối này chính là hành vi đã thiết kế: một trợ lý biết thừa nhận chỗ trống thì mới đáng tin khi nó trả lời.',
      ),
    },
    { retrievedChunks: LEAVE_CHUNKS.length, keptChunks: context.length, inputTokens, outputTokens: LEAVE_ANSWER_TOKENS, citations: 0, grounded: false },
  );
}
