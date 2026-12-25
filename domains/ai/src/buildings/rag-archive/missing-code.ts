import { L, type LocalizedText } from '@techverse/i18n';
import type { ChallengeDefinition, Trace } from '@techverse/lab-engine';
import { num, say } from '../../text';
import { analyze, bm25, evaluatePipeline, hybridStage, LIMITS, PAGES, placeOf, QUESTIONS, rankingPanel, retrieve, TUNED, type Pipeline, type Question, type Report, type Retrieval } from './hybrid';

/**
 * Challenge: hybrid search was added so that error codes can be found, and
 * they still cannot. The keyword field uses an analyzer that keeps letters
 * only, so every code in the index is the single word "pay".
 */

const BROKEN: Pipeline = { ...TUNED, indexAnalyzer: 'simple', queryAnalyzer: 'simple' };

type FixId = 'read-deeper' | 'bigger-embedder' | 'keyword-weight' | 'query-analyzer' | 'reindex-standard';
const FIXES: Record<FixId, Pipeline> = {
  'read-deeper': { ...BROKEN, candidates: 120, rerankDepth: 120 },
  'bigger-embedder': { ...BROKEN, blur: 0.2 },
  'keyword-weight': { ...BROKEN, keywordWeight: 4 },
  'query-analyzer': { ...BROKEN, queryAnalyzer: 'standard' },
  'reindex-standard': TUNED,
};

/** The question of the ticket: its code is not among those that a near tie happens to favour. */
const TICKET = QUESTIONS.find((question) => question.answer === 'pay-4103@v3') ?? (QUESTIONS[0] as Question);

const isFixed = (report: Report) => report.recall >= LIMITS.recall && report.latencyMs <= LIMITS.latencyMs && report.contextTokens <= LIMITS.contextTokens;

function ticketTrace(pipeline: Pipeline, id: string): Trace {
  const report = evaluatePipeline(pipeline);
  const run = retrieve(TICKET, pipeline);
  const found = run.final.some((page) => page.id === TICKET.answer);
  const ok = isFixed(report);
  const { identifier, described } = report.byKind;
  const t = hybridStage(id, L('A ticket with an error code', 'Một ticket có mã lỗi'), ['app', 'vector', 'keyword', 'fusion', 'reranker', 'llm']);
  t.phase(L('Search', 'Tìm kiếm'));
  t.local('app', { title: L('“We keep getting PAY-4103”', '“We keep getting PAY-4103”'), detail: L('The documentation has a page with exactly this heading.', 'Tài liệu có một trang với đúng tiêu đề này.') });
  t.hop('app', 'vector', { title: say('{n} candidates by meaning', '{n} ứng viên theo ý nghĩa', { n: run.vector.length }), detail: L('Pages about failed payments.', 'Các trang về thanh toán hỏng.') });
  t.hop('app', 'keyword', { title: say('{n} candidates by words', '{n} ứng viên theo từ', { n: run.keyword.length }), detail: L('This index was added last month, for questions like this one.', 'Index này được thêm tháng trước, chính là cho những câu hỏi như thế này.') });
  t.phase(L('Rank', 'Xếp hạng'));
  t.hop('vector', 'fusion', { title: L('Vector ranking', 'Bảng xếp hạng vector'), detail: L('Merged by place.', 'Gộp theo thứ hạng.') });
  t.hop('keyword', 'fusion', { title: L('Keyword ranking', 'Bảng xếp hạng từ khoá'), detail: L('Merged by place.', 'Gộp theo thứ hạng.') });
  t.hop('fusion', 'reranker', { title: say('{n} pages to read', '{n} trang cần đọc', { n: run.reranked.length }), detail: L('The reranker sorts what it is given.', 'Reranker chỉ sắp xếp những gì được đưa cho nó.') });
  t.hop('reranker', 'app', { status: found ? 'success' : 'error', title: found ? L('The right page is in the prompt', 'Trang đúng có trong prompt') : L('Five pages about other codes', 'Năm trang về các mã khác'), detail: say('Retrieval took {ms} ms; the limit is {l} ms.', 'Truy xuất mất {ms} ms; giới hạn là {l} ms.', { ms: num(run.latencyMs), l: LIMITS.latencyMs }), state: [rankingPanel('final', 'app', L('Final ranking', 'Bảng xếp hạng cuối'), run.reranked, TICKET.answer)] });
  t.phase(L('All labelled questions', 'Toàn bộ câu hỏi có nhãn'));
  t.hop('app', 'llm', { status: ok ? 'success' : 'error', title: say('Codes: {a} of {b}. Described problems: {c} of {d}', 'Mã lỗi: {a} trên {b}. Vấn đề mô tả bằng lời: {c} trên {d}', { a: identifier.found, b: identifier.asked, c: described.found, d: described.asked }), detail: L('Questions whose page reached the prompt.', 'Số câu hỏi có trang của mình tới được prompt.') });
  t.phase(undefined);
  return t.build(
    { ok, code: ok ? 'found' : report.recall < LIMITS.recall ? 'codes-missing' : 'too-slow', summary: say('{a} of {b} codes found, {ms} ms for retrieval.', 'Tìm thấy {a} trên {b} mã, truy xuất mất {ms} ms.', { a: identifier.found, b: identifier.asked, ms: num(report.latencyMs) }) },
    { identifiers: identifier.found, described: described.found, latencyMs: report.latencyMs, ticketFound: found },
  );
}

// --- Diagnostics --------------------------------------------------------------------------

const table = (rows: string[][], widths: number[]) => rows.map((row) => row.map((cell, i) => cell.padEnd(widths[i] ?? 12)).join('').trimEnd()).join('\n');

function evalReport(): string {
  const report = evaluatePipeline(BROKEN);
  const stage = (pick: (r: Retrieval) => { id: string }[], kind: Question['kind']) => String(report.runs.filter((run) => run.question.kind === kind && placeOf(pick(run.result), run.question.answer) !== undefined).length);
  const row = (kind: Question['kind']) => [kind, String(report.byKind[kind].asked), stage((r) => r.vector, kind), stage((r) => r.keyword, kind), stage((r) => r.reranked, kind), String(report.byKind[kind].found)];
  return `questions whose page is present after each stage\n\n${table([['kind', 'asked', 'vector', 'keyword', 'reranked', 'prompt'], row('identifier'), row('described')], [13, 8, 9, 10, 11, 8])}`;
}

function explain(): string {
  const run = retrieve(TICKET, { ...BROKEN, candidates: PAGES.length });
  const line = (name: string, list: { id: string }[]) => `${name.padEnd(10)}${String(placeOf(list, TICKET.answer) ?? 'not found').padEnd(12)}of ${list.length}`;
  return [`query: ${TICKET.text}`, `page:  ${TICKET.answer}`, '', 'list      place', line('vector', run.vector), line('keyword', run.keyword), '', `candidates taken from each list: ${BROKEN.candidates}`].join('\n');
}

function keywordTop(): string {
  const texts = new Map(PAGES.filter((page) => page.version === TICKET.version).map((page) => [page.id, `${page.title}. ${page.body}`]));
  const hits = bm25(texts, TICKET.text, BROKEN.indexAnalyzer);
  const answer = hits.find((hit) => hit.id === TICKET.answer);
  const tied = hits.filter((hit) => hit.score.toFixed(4) === answer?.score.toFixed(4)).length;
  return [table([['_id', '_score'], ...hits.slice(0, 6).map((hit) => [hit.id, hit.score.toFixed(4)])], [16, 10]), '...', table([[TICKET.answer, answer?.score.toFixed(4) ?? '-']], [16, 10]), '', `hits: ${hits.length}, with the same score as ${TICKET.answer}: ${tied}`].join('\n');
}

function analyzeSample(): string {
  const tokens = analyze('Error PAY-4103', BROKEN.indexAnalyzer);
  return JSON.stringify({ tokens: tokens.map((token, position) => ({ token, position })) }, null, 2);
}

function rerankerCheck(): string {
  const deep = retrieve(TICKET, { ...BROKEN, candidates: PAGES.length, rerankDepth: PAGES.length });
  const seen = placeOf(retrieve(TICKET, BROKEN).reranked, TICKET.answer);
  return [`${TICKET.answer} among the ${BROKEN.rerankDepth} pages it reads: ${seen === undefined ? 'no' : 'yes'}`, `place if it read all ${deep.reranked.length} pages: ${placeOf(deep.reranked, TICKET.answer) ?? '-'}`, `time for that: ${num(deep.latencyMs).en} ms`].join('\n');
}

// --- Fixes --------------------------------------------------------------------------------

function feedback(id: FixId): LocalizedText {
  const report = evaluatePipeline(FIXES[id]);
  const { identifier, described } = report.byKind;
  const vars = { a: identifier.found, b: identifier.asked, c: described.found, d: described.asked, ms: num(report.latencyMs), l: LIMITS.latencyMs };
  switch (id) {
    case 'read-deeper':
      return say('It works, by brute force: {a} of {b} codes are found, because the reranker now reads 120 pages and spots the digits itself. It also takes {ms} ms for every question, with a limit of {l}, and it stops working when there are more codes than it can read. The index that should have found the page still does not.', 'Cách này có tác dụng, bằng sức trâu: tìm thấy {a} trên {b} mã, vì reranker giờ đọc 120 trang và tự nhận ra các chữ số. Nó cũng mất {ms} ms cho mọi câu hỏi trong khi giới hạn là {l}, và sẽ hết tác dụng khi số mã nhiều hơn mức nó đọc nổi. Index đáng lẽ phải tìm ra trang đó thì vẫn không tìm ra.', vars);
    case 'bigger-embedder':
      return say('A sharper model describes “a failed payment with an error code” more precisely, and all these pages are exactly that. {a} of {b} codes are found. The digits are not a matter of meaning, so no better sense of meaning will separate them.', 'Một mô hình sắc nét hơn mô tả “một thanh toán hỏng kèm mã lỗi” chính xác hơn, và mọi trang này đều đúng là như vậy. Tìm thấy {a} trên {b} mã. Các chữ số không phải chuyện ý nghĩa, nên có hiểu ý nghĩa giỏi hơn cũng không phân biệt được chúng.', vars);
    case 'keyword-weight':
      return say('The keyword list now counts four times as much, and it is a list of near ties. {a} of {b} codes and {c} of {d} described problems are found. A weight decides how much you trust a ranking. First that ranking has to know something.', 'Danh sách từ khoá giờ có trọng số gấp bốn, mà nó lại là một danh sách toàn điểm gần bằng nhau. Tìm thấy {a} trên {b} mã và {c} trên {d} vấn đề mô tả bằng lời. Trọng số quyết định bạn tin một bảng xếp hạng tới mức nào. Trước hết bảng xếp hạng đó phải biết điều gì đã.', vars);
    case 'query-analyzer':
      return say('The question now contains the term `4103`. The index does not: its terms were written when the pages were indexed, by the old analyzer. {a} of {b} codes are found. Both sides must split text in the same way, so the pages have to be indexed again.', 'Câu hỏi giờ có từ `4103`. Index thì không: các từ của nó được ghi khi index các trang, bằng analyzer cũ. Tìm thấy {a} trên {b} mã. Hai phía phải tách văn bản theo cùng một cách, nên phải index lại các trang.', vars);
    case 'reindex-standard':
      return say('Now `4103` is a term of its own, and a rare one, so BM25 puts its page on top. {a} of {b} codes and {c} of {d} described problems are found in {ms} ms. The model, the weights and the depth did not have to change.', 'Giờ `4103` là một từ riêng, lại hiếm, nên BM25 đưa trang của nó lên đầu. Tìm thấy {a} trên {b} mã và {c} trên {d} vấn đề mô tả bằng lời trong {ms} ms. Không phải thay đổi mô hình, trọng số hay độ sâu.', vars);
  }
}

export const missingCodeChallenge: ChallengeDefinition = {
  brief: L(
    'Merchants paste error codes into the support assistant and get explanations of other codes. The team knew that vector search is weak at this, so last month they added a keyword index, rank fusion and a reranker. The described problems improved. The codes did not: tickets still say “it explains the wrong error”. All services are healthy, and the keyword index returns hits for every question.',
    'Các chủ cửa hàng dán mã lỗi vào trợ lý hỗ trợ và nhận được lời giải thích cho mã khác. Nhóm biết tìm kiếm vector yếu ở điểm này, nên tháng trước họ đã thêm keyword index, bước hợp nhất thứ hạng và một reranker. Các vấn đề mô tả bằng lời được cải thiện. Mã lỗi thì không: ticket vẫn viết “nó giải thích nhầm lỗi”. Mọi dịch vụ đều khoẻ, và keyword index trả về kết quả cho mọi câu hỏi.',
  ),
  objective: say('At least {r}% of the labelled questions, codes included, have their page in the prompt, and retrieval stays within {ms} ms.', 'Ít nhất {r}% câu hỏi có nhãn, kể cả mã lỗi, có trang của mình trong prompt, và truy xuất vẫn trong {ms} ms.', { r: LIMITS.recall * 100, ms: LIMITS.latencyMs }),
  symptom: () => ticketTrace(BROKEN, 'ai-missing-code'),
  diagnostics: [
    { id: 'stages', label: L('Follow the labelled questions through the stages', 'Theo dõi các câu hỏi có nhãn qua từng giai đoạn'), command: 'ragctl eval --labels support.jsonl --by kind,stage', run: evalReport },
    { id: 'explain', label: L('Find the right page in both full rankings', 'Tìm trang đúng trong hai bảng xếp hạng đầy đủ'), command: 'ragctl explain --query "We keep getting PAY-4103" --page pay-4103@v3', run: explain },
    { id: 'keyword', label: L('Ask the keyword index alone', 'Chỉ hỏi keyword index'), command: 'ragctl search --only keyword --version v3 "We keep getting PAY-4103"', run: keywordTop },
    { id: 'reranker', label: L('Check what the reranker gets to see', 'Kiểm tra reranker được thấy những gì'), command: 'ragctl rerank --query "We keep getting PAY-4103" --page pay-4103@v3', run: rerankerCheck },
    { id: 'analyze', label: L('Show how the keyword field splits a heading', 'Xem trường từ khoá tách một tiêu đề ra sao'), command: `curl -s "$ES/pages-v7/_analyze?filter_path=tokens.token,tokens.position" -H 'Content-Type: application/json' -d '{"field":"content","text":"Error PAY-4103"}'`, run: analyzeSample },
  ],
  fixes: [
    { id: 'read-deeper', label: L('Take 120 candidates from each index and let the reranker read them all', 'Lấy 120 ứng viên từ mỗi index và để reranker đọc hết') },
    { id: 'bigger-embedder', label: L('Move to a larger embedding model and embed all pages again', 'Chuyển sang mô hình embedding lớn hơn và embed lại mọi trang') },
    { id: 'keyword-weight', label: L('Give the keyword ranking four times the weight in the fusion', 'Tăng trọng số của bảng xếp hạng từ khoá lên gấp bốn khi hợp nhất') },
    { id: 'query-analyzer', label: L('Use the standard analyzer for the questions', 'Dùng analyzer standard cho câu hỏi') },
    { id: 'reindex-standard', label: L('Set the field to the standard analyzer in a new index and index all pages again', 'Đặt analyzer standard cho trường này trong một index mới và index lại mọi trang') },
  ],
  attempt(fixId) {
    const known = (Object.keys(FIXES) as FixId[]).find((id) => id === fixId);
    const trace = ticketTrace(known ? FIXES[known] : BROKEN, `ai-missing-code-${fixId}`);
    return { solved: trace.outcome.ok, trace, feedback: known ? feedback(known) : L('Nothing changed.', 'Không có gì thay đổi.') };
  },
  hints: [
    L('Go through the stages in order. At which one is the right page lost for the first time, and which stage was added to prevent exactly that?', 'Đi qua các giai đoạn theo thứ tự. Trang đúng bị mất lần đầu ở giai đoạn nào, và giai đoạn nào được thêm vào chính là để ngăn điều đó?'),
    L('A rare term should make one page stand out. Look at the scores of the keyword index: how far apart are the first hit and the right page?', 'Một từ hiếm phải làm một trang nổi bật hẳn lên. Hãy nhìn điểm của keyword index: kết quả đầu tiên và trang đúng cách nhau bao xa?'),
    L('A keyword index does not store text, it stores terms. Which terms does the heading of the page turn into?', 'Keyword index không lưu văn bản, nó lưu các từ. Tiêu đề của trang đó biến thành những từ nào?'),
  ],
  solution: L(
    'The field used an analyzer that splits at everything that is not a letter. `PAY-4103` became `pay`, just like all other codes, so BM25 could only return a long list of near ties. Hybrid search was running, and its keyword half had thrown the identifiers away while indexing. An analyzer works at two moments, on the pages and on the question, and changing it for existing pages means indexing them again: create a new index, fill it, compare, and move the alias. Keep a set of labelled questions per kind, because the average over all questions had looked like progress.',
    'Trường này dùng một analyzer tách ở mọi ký tự không phải chữ cái. `PAY-4103` thành `pay`, giống hệt mọi mã khác, nên BM25 chỉ có thể trả về một danh sách dài toàn điểm gần bằng nhau. Hybrid search vẫn chạy, nhưng nửa từ khoá của nó đã vứt các mã định danh đi ngay khi index. Analyzer làm việc ở hai thời điểm, trên các trang và trên câu hỏi, và đổi nó cho các trang đã có nghĩa là phải index lại: tạo index mới, nạp dữ liệu, so sánh, rồi chuyển alias. Hãy giữ bộ câu hỏi có nhãn theo từng loại, vì con số trung bình trên mọi câu hỏi trước đó trông như một bước tiến.',
  ),
};
