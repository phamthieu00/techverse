import { L, same, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type StatePanel, type Trace, type TraceLink, type TraceNode } from '@techverse/lab-engine';
import { buildIndex, chunkCorpus, CORPUS, retrieve, words } from '../rag-archive/retrieval';
import { comma, pct, points, pText, pValue, range } from './format';
import { answer, compareVersions, grade, sampleTraffic, truth, type Example, type GraderId, type VersionId } from './model';
import { agreementOf, cohenKappa, dcg, discount, mcnemar, mean, ndcgAtK, precisionAtK, recallAtK, reciprocalRank, sampleSizePaired, sampleSizeUnpaired, unpairedTest, wilson, type Agreement, type Grades } from './stats';

/**
 * Visualization: scoring a ranking by hand, two versions that look different
 * on 100 examples and are not, and a model grader that is itself graded
 * against people. Every number comes from `stats.ts` and `model.ts`.
 */

// --- Scenario 1: retrieval metrics on one ranking ---------------------------------------------

export const K = 3;

export interface JudgedQuery {
  id: string;
  text: string;
  /** 3 = answers the question, 1 = related, missing = not relevant. Assigned by a person who read the documents. */
  grades: Grades;
}

/** Questions about the RAG Archive's three documents, one sentence per chunk. */
export const JUDGED: JudgedQuery[] = [
  { id: 'q1', text: 'How long should I wait after a 429?', grades: { 'rate-limits.md#4': 3, 'rate-limits.md#3': 1 } },
  { id: 'q2', text: 'How many requests per minute does the Export API allow, and how long should I wait after a 429?', grades: { 'rate-limits.md#1': 3, 'rate-limits.md#4': 3, 'rate-limits.md#3': 1 } },
  { id: 'q3', text: 'How long are failed webhook deliveries retried?', grades: { 'webhooks.md#2': 3, 'webhooks.md#1': 1 } },
  { id: 'q4', text: 'What happens when a key is revoked?', grades: { 'auth.md#2': 3, 'auth.md#3': 1 } },
  { id: 'q5', text: 'Does the rate limit count per user?', grades: { 'rate-limits.md#2': 3, 'rate-limits.md#1': 1 } },
  { id: 'q6', text: 'Do bulk exports count against the rate limit?', grades: { 'rate-limits.md#5': 3, 'rate-limits.md#1': 1 } },
  { id: 'q7', text: 'How do I check the signature of a webhook?', grades: { 'webhooks.md#3': 3 } },
  { id: 'q8', text: 'Where do I create an API key?', grades: { 'auth.md#1': 3 } },
];

const INDEX = buildIndex(chunkCorpus({ size: 1, overlap: 0 }), 'toy-embed-v1');
const STOP_WORDS = new Set(['a', 'an', 'and', 'are', 'do', 'does', 'how', 'i', 'in', 'is', 'of', 'should', 'the', 'to', 'what', 'when', 'where']);

export type Ranker = 'embedding' | 'keyword';

/** The embedding ranking is the RAG Archive's own; the keyword one counts shared words, ties broken by id. */
export function rank(ranker: Ranker, query: string): string[] {
  if (ranker === 'embedding') return retrieve(INDEX, query, { topK: K, threshold: 0, queryModel: 'toy-embed-v1' }).ranked.map((entry) => entry.chunk.id);
  const wanted = new Set(words(query).filter((word) => !STOP_WORDS.has(word)));
  return CORPUS.map((sentence) => ({ id: sentence.id, shared: words(sentence.text).filter((word) => wanted.has(word)).length }))
    .sort((a, b) => b.shared - a.shared || a.id.localeCompare(b.id))
    .map((entry) => entry.id);
}

export interface RankingScore {
  precision: number;
  recall: number;
  rr: number;
  ndcg: number;
}

export function scoreRanking(ranked: string[], grades: Grades): RankingScore {
  return { precision: precisionAtK(ranked, grades, K), recall: recallAtK(ranked, grades, K), rr: reciprocalRank(ranked, grades), ndcg: ndcgAtK(ranked, grades, K) };
}

const METRIC_NODES: TraceNode[] = [
  { id: 'queries', kind: 'user', label: L('Test questions', 'Câu hỏi kiểm thử'), caption: L(`${JUDGED.length} questions`, `${JUDGED.length} câu hỏi`), position: { x: 0, y: 60 } },
  { id: 'retriever', kind: 'service', label: L('Retriever', 'Bộ truy xuất'), caption: L(`11 chunks · top ${K}`, `11 chunk · top ${K}`), position: { x: 270, y: 60 } },
  { id: 'labels', kind: 'storage', label: L('Relevance labels', 'Nhãn liên quan'), caption: L('grades 0, 1, 3', 'điểm 0, 1, 3'), position: { x: 270, y: 240 } },
  { id: 'metrics', kind: 'stage', label: L('Metrics', 'Metric'), caption: `P · R · RR · nDCG @${K}`, position: { x: 560, y: 140 } },
];
const METRIC_LINKS: TraceLink[] = [
  { id: 'queries-retriever', a: 'queries', b: 'retriever', label: L('query', 'truy vấn'), logical: true },
  { id: 'retriever-metrics', a: 'retriever', b: 'metrics', label: L('ranking', 'bảng xếp hạng'), logical: true },
  { id: 'labels-metrics', a: 'labels', b: 'metrics', label: L('grades', 'điểm'), logical: true },
];

const f2 = (value: number) => value.toFixed(2);
const f3 = (value: number) => value.toFixed(3);

function rankingPanel(id: string, title: StatePanel['title'], ranked: string[], grades: Grades): StatePanel {
  return {
    id,
    nodeId: 'metrics',
    title,
    columns: [L('rank', 'hạng'), 'chunk', L('grade', 'điểm'), 'discount', 'gain × discount'],
    rows: ranked.slice(0, K).map((chunk, index) => {
      const gain = grades[chunk] ?? 0;
      return [String(index + 1), chunk, String(gain), f3(discount(index + 1)), f3(gain * discount(index + 1))];
    }),
  };
}

export function retrievalMetrics(): Trace {
  const t = traceBuilder({ id: 'ai-eval-retrieval-metrics', title: L('Score a ranking by hand', 'Chấm một bảng xếp hạng bằng tay'), nodes: METRIC_NODES, links: METRIC_LINKS, lanes: ['queries', 'retriever', 'labels', 'metrics'] });
  const [first, second] = JUDGED as [JudgedQuery, JudgedQuery];
  const ranked = rank('embedding', first.text);
  const score = scoreRanking(ranked, first.grades);
  const relevant = Object.keys(first.grades).length;
  const hits = Math.round(score.precision * K);
  const firstHit = Math.round(1 / score.rr);
  const ideal = Object.values(first.grades).sort((a, b) => b - a).slice(0, K);
  const actualDcg = dcg(ranked.slice(0, K).map((chunk) => first.grades[chunk] ?? 0));

  t.phase(L('One question', 'Một câu hỏi'));
  t.hop('queries', 'retriever', { duration: 5, title: L('Ask the retriever', 'Hỏi bộ truy xuất'), detail: L(`“${first.text}” The retriever is the embedding search of the RAG Archive, over 11 one-sentence chunks.`, `“${first.text}” Bộ truy xuất là phép tìm kiếm embedding của Kho lưu trữ RAG, trên 11 chunk, mỗi chunk một câu.`) });
  t.hop('retriever', 'metrics', { duration: 12, title: L(`Its first ${K} results`, `${K} kết quả đầu tiên`), detail: L('A ranking says nothing about quality until somebody has decided which chunks are relevant.', 'Một bảng xếp hạng chưa nói lên điều gì về chất lượng cho tới khi có người quyết định chunk nào là liên quan.'), state: [{ id: 'raw-ranking', nodeId: 'metrics', title: L('Ranking', 'Bảng xếp hạng'), columns: [L('rank', 'hạng'), 'chunk'], rows: ranked.slice(0, K).map((chunk, index) => [String(index + 1), chunk]) }] });
  t.hop('labels', 'metrics', { duration: 2, title: L('What a person said is relevant', 'Những gì một người đánh giá là liên quan'), detail: L('Grade 3 answers the question, grade 1 is related, everything else counts as 0. These labels are the ground truth, unlike recall against brute force, which only asks whether an index finds the same neighbours as exact search.', 'Điểm 3 là trả lời được câu hỏi, điểm 1 là có liên quan, còn lại tính là 0. Các nhãn này là ground truth, khác với recall so với brute force, vốn chỉ hỏi index có tìm ra cùng những láng giềng như tìm kiếm chính xác hay không.'), state: [{ id: 'labels', nodeId: 'labels', title: L('Labels for this question', 'Nhãn cho câu hỏi này'), columns: ['chunk', L('grade', 'điểm')], rows: Object.entries(first.grades).map(([chunk, grade]) => [chunk, String(grade)]) }] });
  t.phase(L('By hand', 'Tính bằng tay'));
  t.local('metrics', { title: L(`precision@${K} = ${f2(score.precision)}, recall@${K} = ${f2(score.recall)}`, `precision@${K} = ${comma(f2(score.precision))}, recall@${K} = ${comma(f2(score.recall))}`), detail: L(`${hits} of the ${K} results are relevant: ${hits}/${K}. And ${hits} of the ${relevant} relevant chunks were found: ${hits}/${relevant}. Neither number notices that the top result is useless.`, `${hits} trong ${K} kết quả là liên quan: ${hits}/${K}. Và ${hits} trong ${relevant} chunk liên quan đã được tìm thấy: ${hits}/${relevant}. Cả hai con số đều không nhận ra rằng kết quả đứng đầu là vô dụng.`), state: [rankingPanel('graded', L('The ranking with its grades', 'Bảng xếp hạng kèm điểm'), ranked, first.grades)] });
  t.local('metrics', { title: L(`Reciprocal rank = 1/${firstHit}`, `Reciprocal rank = 1/${firstHit}`), detail: L(`The first relevant chunk is at rank ${firstHit}. The mean of this value over all questions is MRR. It ignores everything after the first hit.`, `Chunk liên quan đầu tiên nằm ở hạng ${firstHit}. Trung bình của giá trị này trên mọi câu hỏi chính là MRR. Nó bỏ qua mọi thứ sau kết quả trúng đầu tiên.`) });
  t.local('metrics', {
    title: L(`nDCG@${K} = ${f2(score.ndcg)}`, `nDCG@${K} = ${comma(f2(score.ndcg))}`),
    detail: L('Each grade is divided by log2(rank + 1) and summed (DCG), then divided by the DCG of the best possible order (IDCG). It is the only one of the four that uses both the grades and the positions.', 'Mỗi điểm được chia cho log2(hạng + 1) rồi cộng lại (DCG), sau đó chia cho DCG của thứ tự tốt nhất có thể (IDCG). Trong bốn metric, chỉ mình nó dùng cả điểm số lẫn vị trí.'),
    state: [
      rankingPanel('graded', L('The ranking with its grades', 'Bảng xếp hạng kèm điểm'), ranked, first.grades),
      { id: 'ndcg', nodeId: 'metrics', title: same('nDCG'), rows: [{ label: 'DCG', value: f3(actualDcg) }, { label: L('ideal order', 'thứ tự lý tưởng'), value: ideal.join(', ') }, { label: 'IDCG', value: f3(dcg(ideal)) }, { label: 'nDCG = DCG / IDCG', value: f3(score.ndcg), changed: true }] },
    ],
  });

  t.phase(L('Same hits, another order', 'Cùng kết quả, khác thứ tự'));
  const byEmbedding = rank('embedding', second.text);
  const byKeyword = rank('keyword', second.text);
  const a = scoreRanking(byEmbedding, second.grades);
  const b = scoreRanking(byKeyword, second.grades);
  t.local('metrics', {
    title: L(`nDCG: ${f2(a.ndcg)} or ${f2(b.ndcg)}`, `nDCG: ${comma(f2(a.ndcg))} hay ${comma(f2(b.ndcg))}`),
    detail: L(`“${second.text}” Embedding search and keyword search return the same three chunks. Precision (${f2(a.precision)}), recall (${f2(a.recall)}) and reciprocal rank (${f2(a.rr)}) are identical; only nDCG sees that keyword search put the better chunk first.`, `“${second.text}” Tìm kiếm embedding và tìm kiếm từ khoá trả về cùng ba chunk. Precision (${comma(f2(a.precision))}), recall (${comma(f2(a.recall))}) và reciprocal rank (${comma(f2(a.rr))}) y hệt nhau; chỉ nDCG thấy được rằng tìm kiếm từ khoá đặt chunk tốt hơn lên đầu.`),
    state: [rankingPanel('embedding', L('Embedding search', 'Tìm kiếm embedding'), byEmbedding, second.grades), rankingPanel('keyword', L('Keyword search', 'Tìm kiếm từ khoá'), byKeyword, second.grades)],
  });

  t.phase(L('The whole set', 'Cả bộ câu hỏi'));
  const scores = JUDGED.map((query) => ({ query, embedding: scoreRanking(rank('embedding', query.text), query.grades), keyword: scoreRanking(rank('keyword', query.text), query.grades) }));
  const averages = (ranker: Ranker): RankingScore => ({ precision: mean(scores.map((row) => row[ranker].precision)), recall: mean(scores.map((row) => row[ranker].recall)), rr: mean(scores.map((row) => row[ranker].rr)), ndcg: mean(scores.map((row) => row[ranker].ndcg)) });
  const embedding = averages('embedding');
  const keyword = averages('keyword');
  const cells = (score: RankingScore) => [f2(score.precision), f2(score.recall), f2(score.rr), f2(score.ndcg)];
  t.local('metrics', {
    status: 'success',
    title: L(`Averages over ${JUDGED.length} questions`, `Trung bình trên ${JUDGED.length} câu hỏi`),
    detail: L(`Embedding: recall@${K} ${f2(embedding.recall)}, nDCG@${K} ${f2(embedding.ndcg)}. Keyword: ${f2(keyword.recall)} and ${f2(keyword.ndcg)}. When a model reads all ${K} chunks, recall@${K} is what matters most; when a person scans a list, order matters too. And with ${JUDGED.length} questions, either gap could be luck.`, `Embedding: recall@${K} ${comma(f2(embedding.recall))}, nDCG@${K} ${comma(f2(embedding.ndcg))}. Từ khoá: ${comma(f2(keyword.recall))} và ${comma(f2(keyword.ndcg))}. Khi mô hình đọc cả ${K} chunk, recall@${K} là thứ đáng quan tâm nhất; khi con người lướt một danh sách, thứ tự cũng quan trọng. Và với ${JUDGED.length} câu hỏi, khoảng cách nào cũng có thể chỉ là may rủi.`),
    state: [{ id: 'averages', nodeId: 'metrics', title: L('Embedding, then keyword', 'Embedding, rồi từ khoá'), columns: [L('query', 'truy vấn'), 'P', 'R', 'RR', 'nDCG', 'P', 'R', 'RR', 'nDCG'], rows: [...scores.map((row) => [row.query.id, ...cells(row.embedding), ...cells(row.keyword)]), [L('mean', 'trung bình'), ...cells(embedding), ...cells(keyword)]] }],
  });
  return t.build(
    {
      ok: true,
      code: 'scored',
      summary: L(
        `For the first question: precision@${K} ${f2(score.precision)}, recall@${K} ${f2(score.recall)}, reciprocal rank ${f2(score.rr)}, nDCG@${K} ${f2(score.ndcg)}. Four numbers, four different questions about the same list.`,
        `Với câu hỏi đầu tiên: precision@${K} ${comma(f2(score.precision))}, recall@${K} ${comma(f2(score.recall))}, reciprocal rank ${comma(f2(score.rr))}, nDCG@${K} ${comma(f2(score.ndcg))}. Bốn con số, bốn câu hỏi khác nhau về cùng một danh sách.`,
      ),
    },
    { precision: score.precision, recall: score.recall, rr: score.rr, ndcg: score.ndcg, embeddingNdcg: embedding.ndcg, keywordNdcg: keyword.ndcg },
  );
}

// --- Scenario 2: 82% or 85%? --------------------------------------------------------------------

/** A sample on which two versions of equal quality happen to score 82 and 85. The next five seeds were not picked. */
const LUCKY_SEED = 383;
const FRESH_SEEDS = [384, 385, 386, 387, 388];
const LARGE = 6400;

const NOISE_NODES: TraceNode[] = [
  { id: 'traffic', kind: 'storage', label: L('Production questions', 'Câu hỏi trên production'), caption: L('random sample', 'mẫu ngẫu nhiên'), position: { x: 0, y: 140 } },
  { id: 'versions', kind: 'service', label: L('Assistant, two versions', 'Trợ lý, hai phiên bản'), caption: 'v12 · v13', position: { x: 260, y: 140 } },
  { id: 'grader', kind: 'stage', label: L('Grader (never wrong here)', 'Bộ chấm (ở đây không bao giờ sai)'), caption: L('pass / fail', 'đạt / trượt'), position: { x: 520, y: 140 } },
  { id: 'report', kind: 'process', label: L('Eval report', 'Báo cáo eval'), caption: L('v13 vs v12', 'v13 so với v12'), position: { x: 780, y: 140 } },
];
const NOISE_LINKS: TraceLink[] = [
  { id: 'traffic-versions', a: 'traffic', b: 'versions', label: L('questions', 'câu hỏi'), logical: true },
  { id: 'versions-grader', a: 'versions', b: 'grader', label: L('answers', 'câu trả lời'), logical: true },
  { id: 'grader-report', a: 'grader', b: 'report', label: L('verdicts', 'phán quyết'), logical: true },
];

/** v13 is the `verbose` candidate: longer answers, exactly the same probability of being right. */
export const equalVersions = (examples: Example[]) => compareVersions('v12', 'verbose', examples, truth);

export function betterOrLucky(): Trace {
  const t = traceBuilder({ id: 'ai-eval-better-or-lucky', title: L('82% or 85%?', '82% hay 85%?'), nodes: NOISE_NODES, links: NOISE_LINKS, lanes: ['traffic', 'versions', 'grader', 'report'] });
  const small = equalVersions(sampleTraffic(100, LUCKY_SEED));
  const large = equalVersions(sampleTraffic(LARGE, LUCKY_SEED));
  const { n, fixed, broken, passed } = small;
  const gap = passed.candidate - passed.base;
  const difference = gap / n;
  const unpaired = unpairedTest(passed.base, n, passed.candidate, n);
  const disagreement = (large.fixed + large.broken) / large.n;
  const needUnpaired = sampleSizeUnpaired(small.base.rate, small.candidate.rate);
  const needPaired = sampleSizePaired(disagreement, difference);

  t.phase(L(`${n} examples`, `${n} ví dụ`));
  t.hop('traffic', 'versions', { duration: 10, title: L(`The same ${n} questions for both`, `Cùng ${n} câu hỏi cho cả hai`), detail: L('A random sample of production questions. Running both versions on the same questions is what makes a paired comparison possible.', 'Một mẫu ngẫu nhiên các câu hỏi trên production. Chạy cả hai phiên bản trên cùng những câu hỏi đó là điều kiện để so sánh theo cặp.') });
  t.hop('versions', 'grader', { duration: 900, title: L(`${2 * n} answers`, `${2 * n} câu trả lời`), detail: L('To isolate the effect of chance, this grader knows the right answer and never makes a mistake.', 'Để tách riêng ảnh hưởng của sự ngẫu nhiên, bộ chấm này biết đáp án đúng và không bao giờ nhầm.') });
  t.hop('grader', 'report', { duration: 5, title: L(`v12 ${pct(small.base.rate, 0)}, v13 ${pct(small.candidate.rate, 0)}`, `v12 ${pct(small.base.rate, 0)}, v13 ${pct(small.candidate.rate, 0)}`), detail: L(`v13 scores ${gap} points higher. Would you ship it?`, `v13 cao hơn ${gap} điểm. Bạn có phát hành nó không?`) });
  t.phase(L('How sure are we?', 'Chắc chắn tới đâu?'));
  t.local('report', {
    title: L('Wilson 95% intervals overlap widely', 'Khoảng tin cậy Wilson 95% chồng lên nhau rất nhiều'),
    detail: L(`v12: ${range(small.base)}. v13: ${range(small.candidate)}. Each is about ${Math.round((small.base.high - small.base.low) * 100)} points wide, several times the gap we are asking about.`, `v12: ${comma(range(small.base))}. v13: ${comma(range(small.candidate))}. Mỗi khoảng rộng chừng ${Math.round((small.base.high - small.base.low) * 100)} điểm, gấp nhiều lần khoảng cách mà ta đang hỏi.`),
    state: [{ id: 'intervals', nodeId: 'report', title: L('Pass rates', 'Tỷ lệ đạt'), columns: [L('version', 'phiên bản'), L('passed', 'đạt'), L('rate', 'tỷ lệ'), L('95% interval', 'khoảng tin cậy 95%')], rows: [['v12', `${passed.base}/${n}`, pct(small.base.rate), range(small.base)], ['v13', `${passed.candidate}/${n}`, pct(small.candidate.rate), range(small.candidate)]] }],
  });
  t.local('report', {
    title: L(`Pair the results: ${fixed} fixed, ${broken} broken`, `So theo cặp: ${fixed} câu được sửa, ${broken} câu bị hỏng`),
    detail: L(`On ${n - fixed - broken} questions both versions got the same verdict, and those say nothing about which is better. McNemar’s test asks how often ${fixed + broken} fair coin flips split ${fixed} to ${broken} or worse: ${pText(small.p)}. Treating the two runs as unrelated samples gives ${pText(unpaired)}.`, `Ở ${n - fixed - broken} câu hỏi, hai phiên bản nhận cùng một kết quả, và những câu đó không cho biết bản nào tốt hơn. Phép kiểm định McNemar hỏi: tung ${fixed + broken} đồng xu cân bằng thì bao lâu một lần chia ${fixed}–${broken} hoặc lệch hơn thế: ${comma(pText(small.p))}. Nếu coi hai lượt chạy là hai mẫu không liên quan thì ${comma(pText(unpaired))}.`),
    state: [{ id: 'pairs', nodeId: 'report', title: L('The same questions, side by side', 'Cùng câu hỏi, đặt cạnh nhau'), columns: ['', L('v13 pass', 'v13 đạt'), L('v13 fail', 'v13 trượt')], rows: [[L('v12 pass', 'v12 đạt'), String(passed.base - broken), String(broken)], [L('v12 fail', 'v12 trượt'), String(fixed), String(n - passed.base - fixed)]] }],
  });
  t.local('report', { title: L(`At best: ${gap} fixed, 0 broken`, `Tốt nhất có thể: ${gap} được sửa, 0 bị hỏng`), detail: L(`A gap of ${gap} on ${n} questions can never be convincing. Even if v13 had broken nothing, McNemar’s test would give ${pText(mcnemar(gap, 0))}. It takes at least 6 one-sided changes to get below 0.05.`, `Khoảng cách ${gap} câu trên ${n} câu hỏi không bao giờ đủ thuyết phục. Kể cả khi v13 không làm hỏng câu nào, McNemar vẫn chỉ cho ${comma(pText(mcnemar(gap, 0)))}. Cần ít nhất 6 thay đổi nghiêng hẳn về một phía mới xuống dưới 0,05.`) });
  t.phase(L('Draw again', 'Lấy mẫu lại'));
  const fresh = FRESH_SEEDS.map((seed) => equalVersions(sampleTraffic(n, seed)));
  const sign = (value: number) => (value > 0 ? 'v13' : value < 0 ? 'v12' : L('tie', 'hoà'));
  const behind = fresh.filter((result) => result.passed.candidate <= result.passed.base).length;
  const alarm = fresh.find((result) => result.p < 0.05);
  const swing = Math.round((Math.max(...fresh.map((result) => result.base.rate)) - Math.min(...fresh.map((result) => result.base.rate))) * 100);
  t.local('report', {
    title: L(`Five fresh samples of ${n}`, `Năm mẫu mới, mỗi mẫu ${n} câu`),
    detail: L(
      `The same two versions, other questions. v13 fails to win in ${behind} of the 5, and v12’s own score moves by up to ${swing} points between samples.${alarm ? ` One sample even reaches ${pText(alarm.p)}: with a 5% threshold, up to 1 comparison in 20 between equal versions looks significant. Rerunning until one does is how teams fool themselves.` : ''}`,
      `Vẫn hai phiên bản đó, với câu hỏi khác. v13 không thắng ở ${behind} trong 5 mẫu, và điểm của chính v12 dao động tới ${swing} điểm giữa các mẫu.${alarm ? ` Có một mẫu thậm chí đạt ${comma(pText(alarm.p))}: với ngưỡng 5%, cứ 20 lần so sánh hai phiên bản như nhau thì có thể tới 1 lần trông có ý nghĩa thống kê. Chạy đi chạy lại cho tới khi gặp lần đó chính là cách các đội tự lừa mình.` : ''}`,
    ),
    state: [{ id: 'fresh', nodeId: 'report', title: L('Repeated runs', 'Các lần chạy lặp lại'), columns: [L('sample', 'mẫu'), 'v12', 'v13', L('ahead', 'dẫn trước'), 'p'], rows: fresh.map((result, index) => [String(index + 1), String(result.passed.base), String(result.passed.candidate), sign(result.passed.candidate - result.passed.base), pValue(result.p)]) }],
  });
  t.local('report', {
    status: 'success',
    title: L(`${LARGE.toLocaleString('en-US')} examples: ${points(large.base.rate, large.candidate.rate)} points`, `${LARGE.toLocaleString('de-DE')} ví dụ: ${comma(points(large.base.rate, large.candidate.rate))} điểm`),
    detail: L(`v12 ${pct(large.base.rate)}, v13 ${pct(large.candidate.rate)}, ${pText(large.p)}. In this model v13 has exactly the same chance of being right as v12; it only writes longer answers. The three points were luck.`, `v12 ${comma(pct(large.base.rate))}, v13 ${comma(pct(large.candidate.rate))}, ${comma(pText(large.p))}. Trong mô hình này, xác suất trả lời đúng của v13 bằng hệt v12; nó chỉ viết dài hơn. Ba điểm kia là do may mắn.`),
    state: [{ id: 'widths', nodeId: 'report', title: L('Interval width at a pass rate near 84%', 'Độ rộng khoảng tin cậy khi tỷ lệ đạt gần 84%'), columns: [L('examples', 'số ví dụ'), L('95% interval', 'khoảng tin cậy 95%'), L('width', 'độ rộng')], rows: [100, 400, 1600, 6400].map((size) => { const interval = wilson(Math.round(0.84 * size), size); const width = ((interval.high - interval.low) * 100).toFixed(1); return [String(size), range(interval), L(`${width} pts`, `${width} điểm`)]; }) }],
  });
  t.phase(L('How many would we need?', 'Cần bao nhiêu?'));
  t.local('report', { title: L(`To see a real ${gap}-point gain`, `Để thấy một mức tăng ${gap} điểm có thật`), detail: L(`About ${needUnpaired} examples per version when each version gets its own questions, or about ${needPaired} when both answer the same ones and disagree on ${pct(disagreement)} of them (5% significance, 80% power). Pairing removes the noise of easy and hard questions.`, `Khoảng ${needUnpaired} ví dụ cho mỗi phiên bản nếu mỗi bản nhận câu hỏi riêng, hoặc khoảng ${needPaired} nếu cả hai trả lời cùng những câu hỏi và khác nhau ở ${comma(pct(disagreement))} số câu (mức ý nghĩa 5%, power 80%). So theo cặp loại bỏ được nhiễu do câu dễ, câu khó.`) });
  return t.build(
    {
      ok: true,
      code: 'noise',
      summary: L(
        `${passed.base} against ${passed.candidate} out of ${n} is compatible with no difference at all (${pText(small.p)}), and here there was none. Decide with an interval and a paired test, not with the larger number.`,
        `${passed.base} so với ${passed.candidate} trên ${n} hoàn toàn có thể xảy ra khi không có khác biệt nào (${comma(pText(small.p))}), và ở đây đúng là không có. Hãy quyết định bằng khoảng tin cậy và phép kiểm định theo cặp, đừng dựa vào con số lớn hơn.`,
      ),
    },
    { base: passed.base, candidate: passed.candidate, fixed, broken, p: small.p, unpaired, largeGap: large.candidate.rate - large.base.rate, needUnpaired, needPaired },
  );
}

// --- Scenario 3: grade the grader ----------------------------------------------------------------

const AUDIT_SEED = 77;
const AUDIT_VERSIONS: VersionId[] = ['v12', 'verbose'];

export interface GraderAudit {
  labels: boolean[];
  agreement: Agreement;
  observed: number;
  kappa: number;
  /** Wrong answers (according to people) that the grader passed, by answer length. */
  falsePass: Record<'short' | 'long', { passed: number; wrong: number }>;
}

/** 100 questions answered by a terse and a verbose version: 200 answers, labelled by people. */
const AUDIT_SET = sampleTraffic(100, AUDIT_SEED).flatMap((example) => AUDIT_VERSIONS.map((version) => ({ example, version, long: answer(version, example).long })));
const labelsBy = (grader: GraderId, rater = 0) => AUDIT_SET.map(({ example, version }) => grade(grader, version, example, rater));

export function auditGrader(verdicts: boolean[]): GraderAudit {
  const labels = labelsBy('people');
  const agreement = agreementOf(labels, verdicts);
  const { observed, kappa } = cohenKappa(agreement);
  const tally = (long: boolean) => {
    const wrong = AUDIT_SET.flatMap((entry, index) => (entry.long === long && !labels[index] ? [index] : []));
    return { passed: wrong.filter((index) => verdicts[index]).length, wrong: wrong.length };
  };
  return { labels, agreement, observed, kappa, falsePass: { short: tally(false), long: tally(true) } };
}

export const audits = () => ({
  secondPerson: auditGrader(labelsBy('people', 1)),
  vague: auditGrader(labelsBy('judge-vague')),
  alwaysPass: auditGrader(AUDIT_SET.map(() => true)),
  rubric: auditGrader(labelsBy('judge-rubric')),
});

const JUDGE_NODES: TraceNode[] = [
  { id: 'answers', kind: 'storage', label: L('Answers to audit', 'Câu trả lời để kiểm định'), caption: L(`${AUDIT_SET.length} answers`, `${AUDIT_SET.length} câu trả lời`), position: { x: 0, y: 140 } },
  { id: 'people', kind: 'user', label: L('Two reviewers', 'Hai người chấm'), caption: L('blind, independent', 'chấm mù, độc lập'), position: { x: 280, y: 40 } },
  { id: 'judge', kind: 'model', label: L('Toy judge (rule-based)', 'Judge đồ chơi (dựa trên luật)'), caption: L('pass / fail', 'đạt / trượt'), position: { x: 280, y: 250 } },
  { id: 'report', kind: 'process', label: L('Agreement report', 'Báo cáo độ đồng thuận'), caption: 'Cohen’s kappa', position: { x: 580, y: 140 } },
];
const JUDGE_LINKS: TraceLink[] = [
  { id: 'answers-people', a: 'answers', b: 'people', label: L('answers', 'câu trả lời'), logical: true },
  { id: 'answers-judge', a: 'answers', b: 'judge', label: L('answers', 'câu trả lời'), logical: true },
  { id: 'people-report', a: 'people', b: 'report', label: L('labels', 'nhãn'), logical: true },
  { id: 'judge-report', a: 'judge', b: 'report', label: L('verdicts', 'phán quyết'), logical: true },
];

const passedBy = (grader: LocalizedText) => L(`${grader.en} pass`, `${grader.vi} cho đạt`);
const failedBy = (grader: LocalizedText) => L(`${grader.en} fail`, `${grader.vi} đánh trượt`);

function confusionPanel(id: string, title: StatePanel['title'], audit: GraderAudit, [rows, cols] = [L('people', 'con người'), same('judge')] as const): StatePanel {
  const { passPass, passFail, failPass, failFail } = audit.agreement;
  return { id, nodeId: 'report', title, columns: ['', passedBy(cols), failedBy(cols)], rows: [[passedBy(rows), String(passPass), String(passFail)], [failedBy(rows), String(failPass), String(failFail)], [L('agreement', 'đồng thuận'), pct(audit.observed), ''], ['kappa', f2(audit.kappa), '']] };
}

const lengthPanel = (audit: GraderAudit): StatePanel => ({ id: 'by-length', nodeId: 'report', title: L('Wrong answers the judge passed', 'Câu trả lời sai mà judge cho đạt'), columns: [L('answer', 'câu trả lời'), L('passed', 'cho đạt'), L('of', 'trên tổng'), L('share', 'tỷ lệ')], rows: (['short', 'long'] as const).map((length) => { const { passed, wrong } = audit.falsePass[length]; return [length === 'short' ? L('short', 'ngắn') : L('long', 'dài'), String(passed), String(wrong), pct(passed / Math.max(1, wrong), 0)]; }) });

export function judgeTheJudge(): Trace {
  const { secondPerson, vague, alwaysPass, rubric } = audits();
  const t = traceBuilder({ id: 'ai-eval-judge-the-judge', title: L('Grade the grader', 'Chấm điểm người chấm'), nodes: JUDGE_NODES, links: JUDGE_LINKS, lanes: ['answers', 'people', 'judge', 'report'] });
  const share = vague.labels.filter(Boolean).length / vague.labels.length;
  const lengthGap = (audit: GraderAudit, length: 'short' | 'long') => `${audit.falsePass[length].passed}/${audit.falsePass[length].wrong}`;

  t.phase(L('Labels from people', 'Nhãn từ con người'));
  t.hop('answers', 'people', { duration: 1000, title: L(`Two people label ${vague.labels.length} answers`, `Hai người gán nhãn ${vague.labels.length} câu trả lời`), detail: L('Each works alone and does not see which version wrote the answer. Half the answers are from a terse version, half from a verbose one.', 'Mỗi người làm việc độc lập và không biết phiên bản nào đã viết câu trả lời. Một nửa là từ phiên bản viết gọn, một nửa từ phiên bản viết dài.') });
  t.hop('people', 'report', { duration: 5, title: L(`Reviewer 1 passes ${pct(share)}; the two agree with κ = ${f2(secondPerson.kappa)}`, `Người chấm 1 cho đạt ${comma(pct(share))}; hai người đồng thuận với κ = ${comma(f2(secondPerson.kappa))}`), detail: L('Agreement between people is the ceiling. If two reviewers cannot agree, the criterion is unclear, and no judge can learn it.', 'Mức đồng thuận giữa người với người là trần trên. Nếu hai người chấm không thống nhất được thì tiêu chí chưa rõ, và không judge nào học được nó.'), state: [confusionPanel('people', L('Reviewer 1 against reviewer 2', 'Người chấm 1 so với người chấm 2'), secondPerson, [L('first', 'người chấm 1'), L('second', 'người chấm 2')])] });
  t.phase(L('“Is this a good answer?”', '“Câu trả lời này có tốt không?”'));
  t.hop('answers', 'judge', { duration: 400, title: L('A vague prompt', 'Một prompt mơ hồ'), detail: L('The judge sees the question and the answer, but no reference answer and no criteria.', 'Judge thấy câu hỏi và câu trả lời, nhưng không có đáp án tham chiếu và không có tiêu chí.') });
  t.hop('judge', 'report', { duration: 5, status: 'error', title: L(`${pct(vague.observed)} agreement, κ = ${f2(vague.kappa)}`, `Đồng thuận ${comma(pct(vague.observed))}, κ = ${comma(f2(vague.kappa))}`), detail: L(`${pct(vague.observed)} sounds good. But a “judge” that always says pass would reach ${pct(alwaysPass.observed)} with κ = ${f2(alwaysPass.kappa)}, because most answers do pass. Kappa subtracts the agreement that chance alone explains.`, `${comma(pct(vague.observed))} nghe có vẻ tốt. Nhưng một “judge” lúc nào cũng cho đạt vẫn được ${comma(pct(alwaysPass.observed))}, với κ = ${comma(f2(alwaysPass.kappa))}, vì phần lớn câu trả lời vốn đạt. Kappa trừ đi phần đồng thuận mà chỉ riêng may rủi cũng giải thích được.`), state: [confusionPanel('vague', L('People against the vague judge', 'Con người so với judge mơ hồ'), vague), confusionPanel('always', L('People against “always pass”', 'Con người so với “luôn cho đạt”'), alwaysPass)] });
  t.local('report', { status: 'error', title: L('It rewards length', 'Nó thưởng cho độ dài'), detail: L(`Among the answers people failed, it passed ${lengthGap(vague, 'short')} of the short ones and ${lengthGap(vague, 'long')} of the long ones. With this judge, a version that only writes more looks better.`, `Trong số câu trả lời mà con người đánh trượt, nó cho đạt ${lengthGap(vague, 'short')} câu ngắn và ${lengthGap(vague, 'long')} câu dài. Với judge này, một phiên bản chỉ cần viết dài hơn là trông đã tốt hơn.`), state: [lengthPanel(vague)] });
  t.phase(L('A rubric and a reference answer', 'Rubric và đáp án tham chiếu'));
  t.hop('answers', 'judge', { duration: 600, title: L('One yes/no question per criterion', 'Mỗi tiêu chí một câu hỏi có/không'), detail: L('Does it contain every fact in the reference? Does it add anything that contradicts it? Length is not a criterion, and the prompt says so.', 'Có đủ mọi dữ kiện trong đáp án tham chiếu không? Có thêm điều gì mâu thuẫn với đáp án không? Độ dài không phải là tiêu chí, và prompt nói rõ điều đó.') });
  t.hop('judge', 'report', { duration: 5, status: 'success', title: L(`${pct(rubric.observed)} agreement, κ = ${f2(rubric.kappa)}`, `Đồng thuận ${comma(pct(rubric.observed))}, κ = ${comma(f2(rubric.kappa))}`), detail: L(`Close to the ${f2(secondPerson.kappa)} that two people reach. It passed ${lengthGap(rubric, 'short')} of the short failures and ${lengthGap(rubric, 'long')} of the long ones.`, `Gần với mức ${comma(f2(secondPerson.kappa))} mà hai người đạt được. Nó cho đạt ${lengthGap(rubric, 'short')} câu sai ngắn và ${lengthGap(rubric, 'long')} câu sai dài.`), state: [confusionPanel('rubric', L('People against the rubric judge', 'Con người so với judge dùng rubric'), rubric), lengthPanel(rubric)] });
  return t.build(
    {
      ok: rubric.kappa > vague.kappa,
      code: 'judge-validated',
      summary: L(
        `Agreement: ${pct(vague.observed)} for the vague judge, ${pct(rubric.observed)} with a rubric. Kappa: ${f2(vague.kappa)} and ${f2(rubric.kappa)}. Validate a judge on labelled answers before you believe its scores, and again whenever its prompt or model changes.`,
        `Tỷ lệ đồng thuận: ${comma(pct(vague.observed))} với judge mơ hồ, ${comma(pct(rubric.observed))} khi có rubric. Kappa: ${comma(f2(vague.kappa))} và ${comma(f2(rubric.kappa))}. Hãy kiểm định judge trên các câu trả lời đã gán nhãn trước khi tin điểm của nó, và làm lại mỗi khi prompt hay mô hình của judge thay đổi.`,
      ),
    },
    { people: secondPerson.kappa, vague: vague.kappa, rubric: rubric.kappa, alwaysPass: alwaysPass.kappa, vagueAgreement: vague.observed, alwaysPassAgreement: alwaysPass.observed },
  );
}
