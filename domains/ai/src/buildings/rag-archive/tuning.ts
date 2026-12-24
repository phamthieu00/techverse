import { L, same, type LocalizedText } from '@techverse/i18n';
import type { ChallengeDefinition, LabConfig, LabDefinition } from '@techverse/lab-engine';
import { buildIndex, chunkCorpus, DIMENSIONS, embed, formatVector, retrieve, type EmbeddingModel } from './retrieval';
import { CONTEXT_BUDGET, evalTrace, runEvalSet, verdictText, type EvalQuestion, type PipelineConfig, type QuestionResult, type Verdict } from './workbench';

const num = (value: unknown, fallback: number) => (typeof value === 'number' && Number.isFinite(value) ? value : fallback);

// --- Lab: tune chunking and retrieval ------------------------------------------------

export function labConfig(config: LabConfig): PipelineConfig {
  return {
    chunkSize: Math.round(num(config.chunkSize, 1)),
    overlap: Math.round(num(config.overlap, 0)),
    topK: Math.round(num(config.topK, 1)),
    threshold: Math.round(num(config.threshold, 0.8) * 100) / 100,
    indexModel: 'toy-embed-v1',
    queryModel: 'toy-embed-v1',
  };
}

const QUESTION_CHECK: Record<EvalQuestion['id'], LocalizedText> = {
  q1: L('Export question: the 60-per-minute limit and the Retry-After sentence both reach the prompt', 'Câu hỏi Export: cả câu về giới hạn 60 yêu cầu/phút lẫn câu về Retry-After đều vào được prompt'),
  q2: L('Webhook question: the sentence about the 24-hour retry window reaches the prompt', 'Câu hỏi webhook: câu nói về khoảng thử lại 24 giờ vào được prompt'),
  q3: L('Leave question: nothing clears the threshold, so the assistant can say it does not know', 'Câu hỏi nghỉ thai sản: không gì vượt ngưỡng, nên trợ lý có thể nói rằng nó không biết'),
};

export const retrievalTuningLab: LabDefinition = {
  driver: 'frontend-simulation',
  goal: L(
    `Make all three eval questions behave: the two answerable ones get every sentence they need, the off-topic one gets nothing, and no prompt carries more than ${CONTEXT_BUDGET} tokens of context.`,
    `Làm cho cả ba câu hỏi đánh giá chạy đúng: hai câu trả lời được phải nhận đủ mọi câu cần thiết, câu lạc đề không nhận được gì, và không prompt nào mang quá ${CONTEXT_BUDGET} token ngữ cảnh.`,
  ),
  brief: L(
    'The docs assistant indexes three short documents: rate-limits.md, webhooks.md and auth.md, 11 sentences in all. Chunks are built from whole sentences and never cross a document. The embedding model is a toy with 8 concept axes, but the similarity is the real cosine formula, computed for every chunk. Each run re-indexes the corpus with your chunk settings and asks the eval set: the **Export** question needs sentences 1 and 4 of rate-limits.md, the **webhook** question needs sentence 2 of webhooks.md, and the **parental leave** question is not covered by the documents at all. Watch the ranking panels: they show which chunks were kept, which fell below the threshold and which were beyond top_k.',
    'Trợ lý tài liệu đánh index ba tài liệu ngắn: rate-limits.md, webhooks.md và auth.md, tổng cộng 11 câu. Chunk được ghép từ các câu trọn vẹn và không bao giờ vắt qua hai tài liệu. Mô hình embedding chỉ là đồ chơi với 8 trục khái niệm, nhưng độ tương đồng là công thức cosine thật, được tính cho từng chunk. Mỗi lần chạy sẽ đánh index lại kho tài liệu theo thiết lập chunk của bạn rồi hỏi bộ câu hỏi đánh giá: câu hỏi về **Export** cần câu 1 và câu 4 của rate-limits.md, câu hỏi về **webhook** cần câu 2 của webhooks.md, còn câu hỏi về **nghỉ thai sản** thì tài liệu hoàn toàn không đề cập. Hãy quan sát các bảng xếp hạng: chúng cho thấy chunk nào được giữ, chunk nào rơi dưới ngưỡng và chunk nào nằm ngoài top_k.',
  ),
  params: [
    {
      id: 'chunkSize',
      kind: 'number',
      label: L('Chunk size', 'Kích thước chunk'),
      help: L('Sentences per chunk.', 'Số câu trong mỗi chunk.'),
      min: 1,
      max: 5,
      step: 1,
      unit: 'sentences',
      default: 1,
    },
    {
      id: 'overlap',
      kind: 'number',
      label: L('Overlap', 'Chồng lấn'),
      help: L('Sentences repeated at the start of the next chunk. Always less than the chunk size.', 'Số câu được lặp lại ở đầu chunk kế tiếp. Luôn nhỏ hơn kích thước chunk.'),
      min: 0,
      max: 2,
      step: 1,
      unit: 'sentences',
      default: 0,
    },
    {
      id: 'topK',
      kind: 'number',
      label: same('top_k'),
      help: L('How many nearest chunks the search returns before the threshold is applied.', 'Số chunk gần nhất mà phép tìm kiếm trả về trước khi áp ngưỡng.'),
      min: 1,
      max: 5,
      step: 1,
      default: 1,
    },
    {
      id: 'threshold',
      kind: 'number',
      label: L('Similarity threshold', 'Ngưỡng tương đồng'),
      help: L('Minimum cosine similarity a chunk needs to be put into the prompt.', 'Cosine similarity tối thiểu mà một chunk cần đạt để được đưa vào prompt.'),
      min: 0,
      max: 0.95,
      step: 0.05,
      default: 0.8,
    },
  ],
  simulate(config) {
    const pipeline = labConfig(config);
    return evalTrace({ id: 'ai-rag-tuning', title: L('Retrieval tuning: eval run', 'Tinh chỉnh truy xuất: một lượt đánh giá'), config: pipeline }).trace;
  },
  evaluate(trace) {
    const facts = trace.facts ?? {};
    const maxTokens = Number(facts.maxContextTokens ?? 0);
    const verdictDetail = (id: EvalQuestion['id']) => {
      const verdict = String(facts[id]) as Verdict;
      const tokens = Number(facts[`${id}Tokens`] ?? 0);
      const text = verdictText(verdict);
      return { en: `${text.en}; ${tokens} tokens of context`, vi: `${text.vi}; ${tokens} token ngữ cảnh` };
    };
    return [
      { id: 'q1-recall', label: QUESTION_CHECK.q1, passed: facts.q1 === 'answerable', detail: verdictDetail('q1') },
      { id: 'q2-recall', label: QUESTION_CHECK.q2, passed: facts.q2 === 'answerable', detail: verdictDetail('q2') },
      { id: 'q3-declines', label: QUESTION_CHECK.q3, passed: facts.q3 === 'declined', detail: verdictDetail('q3') },
      {
        id: 'budget',
        label: L(`Every prompt stays within ${CONTEXT_BUDGET} tokens of context`, `Mọi prompt đều không vượt quá ${CONTEXT_BUDGET} token ngữ cảnh`),
        passed: maxTokens <= CONTEXT_BUDGET,
        detail: L(`Largest context: ${maxTokens} tokens (approximate).`, `Ngữ cảnh lớn nhất: ${maxTokens} token (ước lượng).`),
      },
    ];
  },
};

// --- Challenge: the upgrade that scrambled retrieval ----------------------------------

/** Production settings tuned last quarter; the query side was upgraded last week. */
const PRODUCTION: PipelineConfig = { chunkSize: 2, overlap: 0, topK: 2, threshold: 0.5, indexModel: 'toy-embed-v1', queryModel: 'toy-embed-v2' };

const CHALLENGE_FIXES: Record<string, PipelineConfig> = {
  'lower-threshold': { ...PRODUCTION, threshold: 0.2 },
  'raise-top-k': { ...PRODUCTION, topK: 5 },
  'bigger-chunks': { ...PRODUCTION, chunkSize: 4 },
  'reindex-v2': { ...PRODUCTION, indexModel: 'toy-embed-v2' },
  'pin-query-v1': { ...PRODUCTION, queryModel: 'toy-embed-v1' },
};

function scrambledRun(fixId?: string) {
  const config = (fixId ? CHALLENGE_FIXES[fixId] : undefined) ?? PRODUCTION;
  return evalTrace({
    id: fixId ? `ai-rag-scrambled-${fixId}` : 'ai-rag-scrambled',
    title: L('Nightly retrieval eval', 'Lượt đánh giá truy xuất hằng đêm'),
    config,
    code: (results) => (results.every((outcome) => outcome.passed) ? 'eval-green' : 'eval-red'),
  });
}

function rankingLines(results: QuestionResult[], threshold: number): string {
  return results
    .map((outcome) => {
      const lines = outcome.result.ranked.slice(0, 4).map((entry, position) => {
        const mark = position < outcome.result.top.length ? (entry.score >= threshold ? 'kept ' : 'below') : '     ';
        return `  ${String(position + 1).padStart(2)}  ${entry.score.toFixed(3).padStart(6)}  ${mark}  ${entry.chunk.id}`;
      });
      return [`${outcome.question.id}  "${outcome.question.text}"`, ...lines, `  -> ${outcome.verdict}${outcome.missing.length ? `, missing ${outcome.missing.join(', ')}` : ''}`].join('\n');
    })
    .join('\n\n');
}

function selfRetrieval(config: PipelineConfig): string {
  const index = buildIndex(chunkCorpus({ size: config.chunkSize, overlap: config.overlap }), config.indexModel);
  const rows = index.chunks.map((chunk) => {
    const result = retrieve(index, chunk.text, { topK: index.chunks.length, threshold: 0, queryModel: config.queryModel });
    const rank = result.ranked.findIndex((entry) => entry.chunk.id === chunk.id) + 1;
    const own = result.ranked.find((entry) => entry.chunk.id === chunk.id)?.score ?? 0;
    const best = result.ranked[0];
    return `${chunk.id.padEnd(20)} rank ${String(rank).padStart(2)}  self ${own.toFixed(3).padStart(6)}  best ${best ? `${best.chunk.id} ${best.score.toFixed(3)}` : '-'}`;
  });
  const hits = index.chunks.filter((chunk) => retrieve(index, chunk.text, { topK: 1, threshold: 0, queryModel: config.queryModel }).top[0]?.chunk.id === chunk.id).length;
  return [`# query each stored chunk with its own text (query model: ${config.queryModel})`, ...rows, `self-hit@1: ${hits}/${index.chunks.length}`].join('\n');
}

function vectorComparison(config: PipelineConfig, model: EmbeddingModel): string {
  const index = buildIndex(chunkCorpus({ size: config.chunkSize, overlap: config.overlap }), config.indexModel);
  const chunk = index.chunks[0];
  if (!chunk) return '(empty index)';
  const fresh = embed(chunk.text, model);
  return [
    `chunk ${chunk.id}: "${chunk.text}"`,
    `stored vector  (${index.model}): ${formatVector(chunk.vector)}`,
    `embed now      (${model}): ${formatVector(fresh)}`,
    `dimensions: ${chunk.vector.length} vs ${fresh.length}`,
  ].join('\n');
}

const MISMATCH_FEEDBACK: Record<string, LocalizedText> = {
  'lower-threshold': L(
    'More chunks get through, but they are the wrong ones: the Export question now receives rate-limits.md#5 instead of the limit, and the leave question still receives rate-limit chunks. A threshold filters a ranking; it cannot repair a ranking that is scrambled.',
    'Nhiều chunk lọt qua hơn, nhưng toàn là chunk sai: câu hỏi Export giờ nhận rate-limits.md#5 thay vì câu về giới hạn, còn câu hỏi nghỉ thai sản vẫn nhận các chunk về rate limit. Ngưỡng chỉ lọc một bảng xếp hạng; nó không sửa được một bảng xếp hạng đã bị xáo trộn.',
  ),
  'raise-top-k': L(
    'Five candidates come back instead of two, yet the needed chunks still score below 0.50 and the leave question gains a third unrelated chunk. Asking for more neighbours does not help when the distances themselves are meaningless.',
    'Giờ có năm ứng viên thay vì hai, nhưng các chunk cần thiết vẫn dưới 0,50 điểm và câu hỏi nghỉ thai sản còn nhận thêm một chunk không liên quan thứ ba. Xin thêm láng giềng chẳng ích gì khi bản thân khoảng cách đã vô nghĩa.',
  ),
  'bigger-chunks': L(
    'Re-chunking re-embeds the documents with the indexing model, toy-embed-v1, while questions are still embedded with toy-embed-v2. The two sets of vectors still live in different spaces, so the scores stay scrambled.',
    'Chia chunk lại đồng nghĩa với embed lại tài liệu bằng mô hình đánh index, toy-embed-v1, trong khi câu hỏi vẫn được embed bằng toy-embed-v2. Hai tập vector vẫn nằm ở hai không gian khác nhau, nên điểm số vẫn lộn xộn.',
  ),
  'reindex-v2': L(
    'Every chunk is re-embedded with toy-embed-v2, the model the queries now use. Documents and questions share one space again, the scores return to their tuned values and all three questions pass. In production this means a full re-index, ideally into a new collection that you switch to once it is complete.',
    'Mọi chunk được embed lại bằng toy-embed-v2, đúng mô hình mà câu hỏi đang dùng. Tài liệu và câu hỏi lại chung một không gian, điểm số trở về các giá trị đã tinh chỉnh và cả ba câu hỏi đều đạt. Trên production, việc này nghĩa là đánh index lại toàn bộ, tốt nhất là vào một collection mới rồi chuyển sang khi đã xong.',
  ),
  'pin-query-v1': L(
    'The query embedder is pinned back to toy-embed-v1, the model that built the index. Questions and chunks are compared in the same space again and all three questions pass. Record the embedding model with the index and check it on every query, so the next upgrade cannot drift silently.',
    'Bộ embed câu hỏi được ghim lại về toy-embed-v1, mô hình đã dựng index. Câu hỏi và chunk lại được so sánh trong cùng một không gian và cả ba câu hỏi đều đạt. Hãy lưu tên mô hình embedding cùng với index và kiểm tra nó ở mỗi truy vấn, để lần nâng cấp sau không thể lệch đi một cách âm thầm.',
  ),
};

export const scrambledRetrievalChallenge: ChallengeDefinition = {
  brief: L(
    'Last week a dependency upgrade bumped the docs assistant’s embedding client. Nothing crashed, no error was logged, and the vector store answers every search. But the nightly retrieval eval, green for months, now fails all three questions: real questions get no context and the assistant says it does not know, while the question about parental leave suddenly receives rate-limit documentation.',
    'Tuần trước một lần nâng cấp thư viện đã đẩy phiên bản client embedding của trợ lý tài liệu lên. Không có gì sập, không có lỗi nào trong log, và vector store vẫn trả lời mọi truy vấn. Nhưng lượt đánh giá truy xuất hằng đêm, xanh suốt nhiều tháng, giờ trượt cả ba câu: các câu hỏi thật không nhận được ngữ cảnh nào nên trợ lý nói nó không biết, còn câu hỏi về nghỉ thai sản bỗng dưng nhận về tài liệu rate limit.',
  ),
  objective: L('The eval is green again: both answerable questions get the sentences they need, and the leave question gets nothing.', 'Lượt đánh giá xanh trở lại: cả hai câu hỏi trả lời được đều nhận đủ các câu cần thiết, còn câu hỏi nghỉ thai sản không nhận được gì.'),
  symptom: () => scrambledRun().trace,
  diagnostics: [
    {
      id: 'eval-verbose',
      label: L('Re-run the eval with rankings', 'Chạy lại lượt đánh giá kèm bảng xếp hạng'),
      command: 'rag eval --verbose',
      run: () => `top_k=${PRODUCTION.topK} threshold=${PRODUCTION.threshold.toFixed(2)}\n\n${rankingLines(runEvalSet(PRODUCTION).results, PRODUCTION.threshold)}`,
    },
    {
      id: 'index-stats',
      label: L('Describe the vector index', 'Xem thông tin vector index'),
      command: 'rag index stats',
      run: () => {
        const index = buildIndex(chunkCorpus({ size: PRODUCTION.chunkSize, overlap: PRODUCTION.overlap }), PRODUCTION.indexModel);
        return [
          `collection:   engineering-docs`,
          `chunks:       ${index.chunks.length}`,
          `chunking:     ${PRODUCTION.chunkSize} sentences, overlap ${PRODUCTION.overlap}`,
          `dimensions:   ${index.chunks[0]?.vector.length ?? 0}`,
          `metric:       cosine`,
          `embedded by:  ${index.model}`,
        ].join('\n');
      },
    },
    {
      id: 'query-embedder',
      label: L('Show the query embedder in use', 'Xem bộ embed câu hỏi đang dùng'),
      command: 'rag config get embedder',
      run: () => [`embedder.model:      ${PRODUCTION.queryModel}`, `embedder.dimensions: ${DIMENSIONS}`, `embedder.normalize:  true`].join('\n'),
    },
    {
      id: 'self-retrieval',
      label: L('Search for each chunk with its own text', 'Tìm từng chunk bằng chính nội dung của nó'),
      command: 'rag search --self-test',
      run: () => selfRetrieval(PRODUCTION),
    },
    {
      id: 're-embed',
      label: L('Re-embed one stored chunk and compare', 'Embed lại một chunk đã lưu và so sánh'),
      command: 'rag embed --compare rate-limits.md#1-2',
      run: () => vectorComparison(PRODUCTION, PRODUCTION.queryModel),
    },
  ],
  fixes: [
    { id: 'lower-threshold', label: L('Lower the similarity threshold from 0.50 to 0.20', 'Hạ ngưỡng tương đồng từ 0,50 xuống 0,20') },
    { id: 'raise-top-k', label: L('Raise top_k from 2 to 5', 'Tăng top_k từ 2 lên 5') },
    { id: 'bigger-chunks', label: L('Re-chunk the documents into 4-sentence chunks', 'Chia lại tài liệu thành chunk 4 câu') },
    { id: 'reindex-v2', label: L('Re-embed every chunk with toy-embed-v2', 'Embed lại mọi chunk bằng toy-embed-v2') },
    { id: 'pin-query-v1', label: L('Pin the query embedder back to toy-embed-v1', 'Ghim bộ embed câu hỏi về lại toy-embed-v1') },
  ],
  attempt(fixId) {
    const { trace } = scrambledRun(fixId);
    return { solved: trace.outcome.ok, trace, feedback: MISMATCH_FEEDBACK[fixId] ?? L('Nothing changed.', 'Không có gì thay đổi.') };
  },
  hints: [
    L('Look at the scores, not only the verdicts: an unrelated question now scores higher than the questions the documents answer. Retrieval is not weak, it is scrambled.', 'Hãy nhìn điểm số chứ không chỉ kết luận: một câu hỏi không liên quan giờ lại có điểm cao hơn những câu mà tài liệu trả lời được. Truy xuất không phải yếu đi, mà là bị xáo trộn.'),
    L('A chunk searched with its own text should come back first with a score of 1.000. Run the self-test.', 'Một chunk được tìm bằng chính nội dung của nó phải trả về đầu tiên với điểm 1,000. Hãy chạy bài tự kiểm tra.'),
    L('Compare the model that embedded the stored vectors with the model that embeds the questions. Equal dimensions do not mean the same space.', 'So sánh mô hình đã embed các vector đang lưu với mô hình đang embed câu hỏi. Cùng số chiều không có nghĩa là cùng không gian.'),
  ],
  solution: L(
    'The index was built with toy-embed-v1, but after the upgrade questions are embedded with toy-embed-v2. Both produce unit vectors with 8 dimensions, so nothing fails: the store happily computes cosine similarity between vectors from two different spaces. Each model learned its own axes, though, so the numbers are compared position by position across spaces where those positions mean different things, and the ranking becomes noise. The self-test makes it obvious: a chunk queried with its own text should score 1.000, and here almost none even ranks first. Lowering the threshold or raising top_k only changes how much of that noise reaches the prompt. The fix is to embed queries and documents with the same model: pin the query model, or re-index everything with the new one. Store the model name with the index and refuse to search when they differ.',
    'Index được dựng bằng toy-embed-v1, nhưng sau lần nâng cấp, câu hỏi lại được embed bằng toy-embed-v2. Cả hai đều tạo vector đơn vị 8 chiều, nên chẳng có gì báo lỗi: vector store vẫn vui vẻ tính cosine similarity giữa các vector thuộc hai không gian khác nhau. Thế nhưng mỗi mô hình học ra hệ trục của riêng nó, nên các con số bị so theo từng vị trí giữa hai không gian mà ở đó cùng một vị trí mang nghĩa khác nhau, và bảng xếp hạng trở thành nhiễu. Bài tự kiểm tra cho thấy rõ điều này: một chunk được truy vấn bằng chính nội dung của nó phải đạt 1,000 điểm, vậy mà ở đây gần như không chunk nào đứng đầu. Hạ ngưỡng hay tăng top_k chỉ thay đổi lượng nhiễu lọt vào prompt. Cách sửa là embed câu hỏi và tài liệu bằng cùng một mô hình: ghim mô hình truy vấn, hoặc đánh index lại toàn bộ bằng mô hình mới. Hãy lưu tên mô hình cùng với index và từ chối tìm kiếm khi hai bên không khớp.',
  ),
};
