import { L } from '@techverse/i18n';
import type { LabCheckResult, LabConfig, LabDefinition, StatePanel, Trace } from '@techverse/lab-engine';
import { num, say } from '../../text';
import { COST, evaluatePipeline, hybridStage, LIMITS, PAGES, placeOf, QUESTIONS, TUNED, type Pipeline, type Report } from './hybrid';

/**
 * Lab: assemble the retrieval pipeline for fourteen labelled questions. More
 * candidates only help if the reranker reads deep enough to sort them, and
 * reading deeper costs time on every question.
 */

const oneOf = <T extends string>(value: unknown, options: readonly T[], fallback: T): T => options.find((option) => option === value) ?? fallback;
const whole = (value: unknown, min: number, max: number, fallback: number) => (typeof value === 'number' ? Math.min(max, Math.max(min, Math.round(value))) : fallback);

function read(config: LabConfig): Pipeline {
  return {
    ...TUNED,
    retriever: oneOf(config.retriever, ['vector', 'keyword', 'hybrid'], 'vector'),
    candidates: whole(config.candidates, 5, 200, 20),
    rerankDepth: whole(config.rerankDepth, 0, 200, 0),
    finalK: whole(config.finalK, 1, 20, 5),
    filter: oneOf(config.filter, ['none', 'post', 'pre'], 'none'),
    headings: config.headings === true,
  };
}

function questionsPanel(report: Report): StatePanel {
  const place = (list: { id: string }[], id: string) => String(placeOf(list, id) ?? '-');
  return {
    id: 'questions',
    nodeId: 'app',
    title: L('Place of the right page after each stage', 'Thứ hạng của trang đúng sau mỗi giai đoạn'),
    columns: [L('question', 'câu hỏi'), L('version', 'phiên bản'), 'vector', 'BM25', L('fused', 'hợp nhất'), L('reranked', 'rerank'), L('in the prompt', 'trong prompt')],
    rows: report.runs.map(({ question, result, found }) => [question.text, question.version, place(result.vector, question.answer), place(result.keyword, question.answer), place(result.fused, question.answer), result.reranked === result.fused ? '-' : place(result.reranked, question.answer), found ? L('yes', 'có') : L('NO', 'KHÔNG')]),
  };
}

export const hybridLab: LabDefinition = {
  driver: 'frontend-simulation',
  goal: say(
    'Bring the right page into the prompt for at least {r}% of the questions, never a page of another version, with at most {ms} ms for retrieval and at most {t} tokens of context.',
    'Đưa đúng trang vào prompt cho ít nhất {r}% số câu hỏi, không bao giờ có trang của phiên bản khác, với tối đa {ms} ms cho truy xuất và tối đa {t} token ngữ cảnh.',
    { r: LIMITS.recall * 100, ms: LIMITS.latencyMs, t: num(LIMITS.contextTokens) },
  ),
  brief: say(
    'The support assistant of a payment platform searches {n} documentation pages: an error page per code, and guides, each for version 2 or version 3 of the product. {q} real questions are labelled with the page that answers them. Some quote an error code, others describe a problem in their own words. The keyword index uses BM25, the two rankings are merged with reciprocal rank fusion, and the reranker is a small cross-encoder. Costs of this toy: {e} ms to embed a question, {s} ms for the searches (they run in parallel), {p} ms per question and page in the reranker, {t} tokens per chunk. The models are rule-based, so the numbers describe this corpus and not yours.',
    'Trợ lý hỗ trợ của một nền tảng thanh toán tìm trên {n} trang tài liệu: mỗi mã lỗi một trang, và các bài hướng dẫn, mỗi trang dành cho phiên bản 2 hoặc phiên bản 3 của sản phẩm. {q} câu hỏi thật được gắn nhãn với trang trả lời chúng. Một số trích mã lỗi, số khác mô tả vấn đề bằng lời của họ. Keyword index dùng BM25, hai bảng xếp hạng được gộp bằng reciprocal rank fusion, và reranker là một cross-encoder nhỏ. Chi phí trong mô hình đồ chơi này: {e} ms để embed câu hỏi, {s} ms cho các lượt tìm (chạy song song), {p} ms cho mỗi cặp câu hỏi và trang ở reranker, {t} token mỗi chunk. Các mô hình dựa trên luật, nên con số mô tả kho tài liệu này chứ không phải của bạn.',
    { n: PAGES.length, q: QUESTIONS.length, e: COST.embed, s: COST.search, p: COST.pair, t: COST.chunkTokens },
  ),
  params: [
    {
      id: 'retriever',
      kind: 'select',
      label: L('Search with', 'Tìm bằng'),
      options: [
        { value: 'vector', label: L('the vector index', 'vector index') },
        { value: 'keyword', label: L('the keyword index (BM25)', 'keyword index (BM25)') },
        { value: 'hybrid', label: L('both, merged by rank', 'cả hai, gộp theo thứ hạng') },
      ],
      default: 'vector',
    },
    { id: 'candidates', kind: 'number', label: L('Candidates per index', 'Số ứng viên mỗi index'), min: 5, max: 200, step: 5, default: 20 },
    { id: 'rerankDepth', kind: 'number', label: L('Candidates read by the reranker (0 = off)', 'Số ứng viên reranker đọc (0 = tắt)'), min: 0, max: 200, step: 10, default: 0 },
    { id: 'finalK', kind: 'number', label: L('Chunks in the prompt', 'Số chunk trong prompt'), min: 1, max: 20, step: 1, default: 5 },
    {
      id: 'filter',
      kind: 'select',
      label: L('Product version', 'Phiên bản sản phẩm'),
      options: [
        { value: 'none', label: L('not considered', 'không xét tới') },
        { value: 'post', label: L('wrong versions removed from the final list', 'loại phiên bản sai khỏi danh sách cuối') },
        { value: 'pre', label: L('part of both searches', 'là một phần của cả hai lượt tìm') },
      ],
      default: 'none',
    },
    { id: 'headings', kind: 'toggle', label: L('Index each chunk together with its heading', 'Index mỗi chunk kèm tiêu đề của nó'), default: false },
  ],
  simulate(config): Trace {
    const pipeline = read(config);
    const report = evaluatePipeline(pipeline);
    const { identifier, described } = report.byKind;
    const ok = report.recall >= LIMITS.recall && report.wrongVersion === 0 && report.latencyMs <= LIMITS.latencyMs && report.contextTokens <= LIMITS.contextTokens;
    const usesVector = pipeline.retriever !== 'keyword';
    const usesKeyword = pipeline.retriever !== 'vector';
    const t = hybridStage('ai-hybrid-lab', L('Fourteen questions through one pipeline', 'Mười bốn câu hỏi qua một pipeline'), ['app', 'vector', 'keyword', 'fusion', 'reranker', 'llm']);
    const among = (pick: 'vector' | 'keyword' | 'fused') => report.runs.filter((run) => placeOf(run.result[pick], run.question.answer) !== undefined).length;
    t.phase(L('Search', 'Tìm kiếm'));
    if (usesVector) t.hop('app', 'vector', { title: say('Vector index: {n} of {q} pages among the candidates', 'Vector index: {n} trên {q} trang nằm trong số ứng viên', { n: among('vector'), q: QUESTIONS.length }), detail: L('Good at questions in other words, weak at codes.', 'Giỏi với câu hỏi diễn đạt khác, yếu với các mã.') });
    if (usesKeyword) t.hop('app', 'keyword', { title: say('BM25: {n} of {q} pages among the candidates', 'BM25: {n} trên {q} trang nằm trong số ứng viên', { n: among('keyword'), q: QUESTIONS.length }), detail: pipeline.headings ? L('Good at codes, blind to synonyms.', 'Giỏi với các mã, mù với từ đồng nghĩa.') : L('The code of an error page stands in its heading, and the heading is not indexed. There is nothing to match.', 'Mã của một trang lỗi nằm ở tiêu đề, mà tiêu đề không được index. Không có gì để khớp.') });
    t.phase(L('Rank', 'Xếp hạng'));
    if (usesVector) t.hop('vector', 'fusion', { title: L('Vector ranking', 'Bảng xếp hạng vector'), detail: say('{n} candidates.', '{n} ứng viên.', { n: pipeline.candidates }) });
    if (usesKeyword) t.hop('keyword', 'fusion', { title: L('Keyword ranking', 'Bảng xếp hạng từ khoá'), detail: say('Up to {n} candidates.', 'Tối đa {n} ứng viên.', { n: pipeline.candidates }) });
    if (pipeline.rerankDepth > 0) {
      const read = Math.max(...report.runs.map((run) => run.result.reranked.length));
      const cut = report.runs.filter((run) => placeOf(run.result.fused, run.question.answer) !== undefined && placeOf(run.result.reranked, run.question.answer) === undefined).length;
      t.hop('fusion', 'reranker', { status: cut === 0 ? 'delivered' : 'error', title: say('The reranker reads {n} pages', 'Reranker đọc {n} trang', { n: read }), detail: cut === 0 ? L('Every right page that was found is among them.', 'Mọi trang đúng đã tìm được đều nằm trong số này.') : say('For {c} questions the right page was found but ranked below the depth, so the reranker never saw it.', 'Với {c} câu hỏi, trang đúng đã được tìm ra nhưng xếp dưới độ sâu này, nên reranker không hề thấy nó.', { c: cut }) });
      t.hop('reranker', 'app', { status: report.latencyMs <= LIMITS.latencyMs ? 'success' : 'error', title: say('{ms} ms for retrieval', '{ms} ms cho truy xuất', { ms: num(report.latencyMs) }), detail: say('{p} ms per page read.', '{p} ms mỗi trang đọc.', { p: COST.pair }) });
    } else {
      t.hop('fusion', 'app', { title: say('{ms} ms for retrieval', '{ms} ms cho truy xuất', { ms: num(report.latencyMs) }), detail: L('No second reader: the order of the search is final.', 'Không có người đọc thứ hai: thứ tự của lượt tìm là thứ tự cuối.') });
    }
    t.phase(L('Prompt', 'Prompt'));
    t.local('app', { status: report.recall >= LIMITS.recall ? 'success' : 'error', title: say('Codes: {a} of {b}. Described problems: {c} of {d}', 'Mã lỗi: {a} trên {b}. Vấn đề mô tả bằng lời: {c} trên {d}', { a: identifier.found, b: identifier.asked, c: described.found, d: described.asked }), detail: L('How many questions have their page in the prompt.', 'Bao nhiêu câu hỏi có trang của mình trong prompt.'), state: [questionsPanel(report)] });
    t.hop('app', 'llm', { status: report.wrongVersion === 0 && report.contextTokens <= LIMITS.contextTokens ? 'success' : 'error', title: say('{t} tokens of context, {w} chunks of another version in total', '{t} token ngữ cảnh, tổng cộng {w} chunk thuộc phiên bản khác', { t: num(report.contextTokens), w: report.wrongVersion }), detail: L('A page of the other version reads like an answer, and the model cannot tell that it is the wrong one.', 'Một trang của phiên bản kia đọc giống như câu trả lời, và mô hình không thể biết đó là trang sai.') });
    t.phase(undefined);
    return t.build(
      { ok, code: ok ? 'grounded' : report.recall < LIMITS.recall ? 'missed' : report.wrongVersion > 0 ? 'wrong-version' : 'over-budget', summary: say('Recall {r}, {w} chunks of another version, {ms} ms, {t} tokens.', 'Recall {r}, {w} chunk thuộc phiên bản khác, {ms} ms, {t} token.', { r: num(report.recall, 2), w: report.wrongVersion, ms: num(report.latencyMs), t: num(report.contextTokens) }) },
      { recall: Number(report.recall.toFixed(4)), identifiers: identifier.found, described: described.found, wrongVersion: report.wrongVersion, latencyMs: report.latencyMs, contextTokens: report.contextTokens },
    );
  },
  evaluate(trace): LabCheckResult[] {
    const n = (key: string) => Number(trace.facts?.[key] ?? 0);
    return [
      { id: 'recall', label: say('Right page in the prompt for at least {r}% of the questions', 'Đúng trang trong prompt cho ít nhất {r}% câu hỏi', { r: LIMITS.recall * 100 }), passed: n('recall') >= LIMITS.recall, detail: say('codes: {a}, described problems: {b}, of {q}', 'mã lỗi: {a}, vấn đề mô tả bằng lời: {b}, trên {q}', { a: n('identifiers'), b: n('described'), q: QUESTIONS.length }) },
      { id: 'version', label: L('No chunk of another product version', 'Không có chunk nào thuộc phiên bản khác'), passed: n('wrongVersion') === 0, detail: say('wrong chunks: {n}', 'chunk sai: {n}', { n: n('wrongVersion') }) },
      { id: 'latency', label: say('Retrieval within {ms} ms', 'Truy xuất trong {ms} ms', { ms: LIMITS.latencyMs }), passed: n('latencyMs') <= LIMITS.latencyMs, detail: say('slowest question: {ms} ms', 'câu hỏi chậm nhất: {ms} ms', { ms: num(n('latencyMs')) }) },
      { id: 'context', label: say('At most {t} tokens of context', 'Tối đa {t} token ngữ cảnh', { t: num(LIMITS.contextTokens) }), passed: n('contextTokens') <= LIMITS.contextTokens, detail: say('largest prompt: {t} tokens', 'prompt lớn nhất: {t} token', { t: num(n('contextTokens')) }) },
    ];
  },
};
