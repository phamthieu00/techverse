import { L, type LocalizedText } from '@techverse/i18n';
import type { ChallengeDefinition, StatePanel, Trace } from '@techverse/lab-engine';
import { num, say } from '../../text';
import { corpus, DOCS, FULL_DIMS, K, lifecycleStage, type Space } from './lifecycle';
import { dot, exactSearch, norm } from './vectors';

/**
 * Challenge: an image update moved the ingest worker, and only the worker, to
 * another embedding model with the same number of dimensions. Articles written
 * since then live in a space the queries never visit.
 */

/** Articles are numbered by the time they were last written; the last 18% came after the update. */
const FIRST_FRESH = 984;
const TARGET = 0.95;

interface Setup {
  query: Space;
  /** Model of the stored vectors, before and after the update. */
  old: Space;
  fresh: Space;
}

const BROKEN: Setup = { query: 'embed-a', old: 'embed-a', fresh: 'embed-b' };

type FixId = 'move-queries' | 'exact-search' | 'reindex' | 'pin-worker' | 'pin-and-embed';
const FIXES: Record<FixId, Setup> = {
  'move-queries': { ...BROKEN, query: 'embed-b' },
  'exact-search': BROKEN,
  reindex: BROKEN,
  // Only articles written from now on change; none of the labelled ones does.
  'pin-worker': BROKEN,
  'pin-and-embed': { ...BROKEN, fresh: 'embed-a' },
};

const isFresh = (id: number) => id >= FIRST_FRESH;

function stored(setup: Setup): number[][] {
  const { docs } = corpus();
  return docs[setup.old].map((vector, id) => (isFresh(id) ? (docs[setup.fresh][id] ?? []) : vector));
}

interface Slice {
  asked: number;
  found: number;
  /** Mean cosine between a query and its own article. */
  own: number;
}

function evaluate(setup: Setup): { old: Slice; fresh: Slice } {
  const vectors = stored(setup);
  const slice = (fresh: boolean): Slice => {
    const queries = corpus().queries.filter((query) => isFresh(query.target) === fresh);
    const found = queries.filter((query) => exactSearch(vectors, query.vector[setup.query], 'dot', K).hits.some((hit) => hit.id === query.target)).length;
    const own = queries.reduce((sum, query) => sum + dot(query.vector[setup.query], vectors[query.target] ?? []), 0) / queries.length;
    return { asked: queries.length, found, own };
  };
  return { old: slice(false), fresh: slice(true) };
}

const share = (slice: Slice) => slice.found / slice.asked;

function resultPanel(result: ReturnType<typeof evaluate>): StatePanel {
  const row = (label: LocalizedText, slice: Slice) => [label, String(slice.asked), String(slice.found), slice.own.toFixed(3)];
  return {
    id: 'hits',
    nodeId: 'old',
    title: L('Labelled questions: is the right article in the top 10?', 'Câu hỏi có nhãn: bài đúng có trong top 10 không?'),
    columns: [L('article written', 'bài viết ghi'), L('questions', 'số câu hỏi'), L('found', 'tìm thấy'), L('mean cosine to it', 'cosine trung bình tới nó')],
    rows: [row(L('before the update', 'trước lần cập nhật'), result.old), row(L('after the update', 'sau lần cập nhật'), result.fresh)],
  };
}

function searchTrace(setup: Setup, id: string): Trace {
  const result = evaluate(setup);
  const ok = share(result.old) >= TARGET && share(result.fresh) >= TARGET;
  const t = lifecycleStage(id, L('Questions about old and new articles', 'Câu hỏi về bài cũ và bài mới'), ['app', 'old', 'worker', 'source']);
  t.phase(L('Ingest', 'Nạp dữ liệu'));
  t.hop('source', 'worker', { title: L('A new article is saved', 'Một bài mới được lưu'), detail: L('The worker picks it up within a minute, as always.', 'Worker lấy nó trong vòng một phút, như mọi khi.') });
  t.hop('worker', 'old', { status: 'success', title: say('A vector with {d} numbers is stored', 'Một vector {d} số được lưu', { d: num(FULL_DIMS) }), detail: L('The column accepts it, the index accepts it, the job reports success.', 'Cột chấp nhận nó, index chấp nhận nó, job báo thành công.') });
  t.phase(L('Search', 'Tìm kiếm'));
  t.hop('app', 'old', { status: share(result.old) >= TARGET ? 'success' : 'error', title: say('Older articles: {f} of {n} found', 'Bài cũ: tìm thấy {f} trên {n}', { f: result.old.found, n: result.old.asked }), detail: L('Questions whose answer was written before the update.', 'Những câu hỏi có câu trả lời được viết trước lần cập nhật.') });
  t.hop('app', 'old', { status: share(result.fresh) >= TARGET ? 'success' : 'error', title: say('Recent articles: {f} of {n} found', 'Bài gần đây: tìm thấy {f} trên {n}', { f: result.fresh.found, n: result.fresh.asked }), detail: L('Questions whose answer was written or edited since the update.', 'Những câu hỏi có câu trả lời được viết hoặc sửa từ lần cập nhật.'), state: [resultPanel(result)] });
  t.phase(undefined);
  return t.build(
    { ok, code: ok ? 'found' : share(result.old) < TARGET ? 'old-lost' : 'fresh-lost', summary: say('Older articles found: {a}%. Recent articles found: {b}%.', 'Bài cũ tìm thấy: {a}%. Bài gần đây tìm thấy: {b}%.', { a: num(share(result.old) * 100), b: num(share(result.fresh) * 100) }) },
    { oldFound: Number(share(result.old).toFixed(3)), freshFound: Number(share(result.fresh).toFixed(3)) },
  );
}

// --- Diagnostics --------------------------------------------------------------------------

const table = (rows: string[][], width: number) => rows.map((row) => row.map((cell) => cell.padEnd(width)).join('').trimEnd()).join('\n');

/** Four groups of articles by the time they were last written. The last one starts at the update. */
const PERIODS: [string, number, number][] = [
  ['2026-09', 0, 328],
  ['2026-10', 328, 656],
  ['2026-11', 656, FIRST_FRESH],
  ['2026-12', FIRST_FRESH, DOCS],
];

function byMonth(): string {
  const vectors = stored(BROKEN);
  const rows = PERIODS.map(([month, from, to]) => {
    const queries = corpus().queries.filter((query) => query.target >= from && query.target < to);
    const found = queries.filter((query) => exactSearch(vectors, query.vector['embed-a'], 'dot', K).hits.some((hit) => hit.id === query.target)).length;
    return [month, String(to - from), String(queries.length), String(found)];
  });
  return table([['written', 'articles', 'questions', 'found@10'], ...rows], 12);
}

function vectorStats(): string {
  const vectors = stored(BROKEN);
  const rows = PERIODS.map(([month, from, to]) => {
    const lengths = vectors.slice(from, to).map(norm);
    return [month, String(to - from), String(FULL_DIMS), Math.min(...lengths).toFixed(3), Math.max(...lengths).toFixed(3), '0'];
  });
  return table([['written', 'rows', 'dims', 'min_norm', 'max_norm', 'nulls'], ...rows], 11);
}

/** Each sampled article against its closest neighbour from each period. */
function neighbours(): string {
  const vectors = stored(BROKEN);
  const best = (id: number, from: number, to: number) => vectors.slice(from, to).reduce((max, vector, i) => (from + i === id ? max : Math.max(max, dot(vectors[id] ?? [], vector))), -1);
  const rows = PERIODS.map(([month, from, to]) => {
    const ids = [3, 41, 97, 160, 201].map((offset) => from + offset).filter((id) => id < to);
    return [month, ...PERIODS.map(([, f, u]) => (ids.reduce((sum, id) => sum + best(id, f, u), 0) / ids.length).toFixed(3))];
  });
  return `mean cosine to the closest article of each month\n\n${table([['written', ...PERIODS.map(([month]) => month)], ...rows], 11)}`;
}

/** The query service embeds the stored text again; the result is compared with the stored vector. */
function reembed(): string {
  const vectors = stored(BROKEN);
  const rows = [112, 540, 871, 1_003, 1_090, 1_171].map((id) => {
    const month = PERIODS.find(([, from, to]) => id >= from && id < to)?.[0] ?? '';
    return [`article-${id}`, month, dot(corpus().docs['embed-a'][id] ?? [], vectors[id] ?? []).toFixed(3)];
  });
  return table([['id', 'written', 'cosine(stored, embedded again)'], ...rows], 14);
}

function exactReport(): string {
  const result = evaluate(BROKEN);
  return ['method        questions   right article in top 10', `exact scan    ${String(result.old.asked + result.fresh.asked).padEnd(12)}${result.old.found + result.fresh.found}`, '', `rows scanned per query: ${DOCS.toLocaleString('en-US')} of ${DOCS.toLocaleString('en-US')}`].join('\n');
}

// --- Fixes --------------------------------------------------------------------------------

function feedback(id: FixId): LocalizedText {
  const result = evaluate(FIXES[id]);
  const vars = { of: result.old.found, on: result.old.asked, ff: result.fresh.found, fn: result.fresh.asked };
  switch (id) {
    case 'move-queries':
      return say('Now the queries speak the language of the new vectors: {ff} of {fn} recent articles are found. The other 82% of the index still speaks the old one, and only {of} of {on} older articles are left. A query model can only be switched together with every vector it searches.', 'Giờ truy vấn nói cùng ngôn ngữ với các vector mới: tìm thấy {ff} trên {fn} bài gần đây. 82% còn lại của index vẫn nói ngôn ngữ cũ, và chỉ còn {of} trên {on} bài cũ. Mô hình truy vấn chỉ có thể chuyển cùng lúc với mọi vector mà nó tìm trên đó.', vars);
    case 'exact-search':
      return say('An exact scan looks at every row, and it still finds only {ff} of {fn}. The index was not hiding the articles. Their scores are low, and a perfect search returns the highest scores.', 'Quét chính xác xem mọi dòng, và vẫn chỉ tìm thấy {ff} trên {fn}. Index không giấu bài nào. Điểm của chúng thấp, mà tìm kiếm hoàn hảo thì trả về điểm cao nhất.', vars);
    case 'reindex':
      return say('The graph is new, the vectors in it are the same. {ff} of {fn} recent articles are found, as before. `REINDEX` repairs a damaged or bloated index; it does not embed anything.', 'Đồ thị thì mới, vector bên trong vẫn như cũ. Tìm thấy {ff} trên {fn} bài gần đây, y như trước. `REINDEX` sửa một index hỏng hoặc phình to; nó không embed lại gì cả.', vars);
    case 'pin-worker':
      return say('This stops the damage: articles saved from now on are findable. Those written since the update keep their foreign vectors, so {ff} of {fn} is all you get for them. Half of the repair is missing.', 'Cách này chặn thiệt hại lan thêm: bài lưu từ giờ sẽ tìm được. Những bài viết từ lần cập nhật vẫn giữ vector lạ, nên với chúng bạn chỉ được {ff} trên {fn}. Còn thiếu một nửa việc sửa chữa.', vars);
    case 'pin-and-embed':
      return say('One model for queries and for every stored vector: {of} of {on} older and {ff} of {fn} recent articles are found. Only the rows written since the update had to be embedded again. If the new model is worth having, move to it on purpose: second index, dual writes, comparison, switch.', 'Một mô hình cho truy vấn và cho mọi vector đã lưu: tìm thấy {of} trên {on} bài cũ và {ff} trên {fn} bài gần đây. Chỉ những dòng ghi từ lần cập nhật phải embed lại. Nếu mô hình mới đáng dùng, hãy chuyển sang nó một cách có chủ đích: index thứ hai, ghi song song, so sánh, rồi chuyển.', vars);
  }
}

export const freshArticlesChallenge: ChallengeDefinition = {
  brief: L(
    'The help centre of `shop.example` searches its articles by meaning. In early December the ingest worker received a routine image update: new base image, newer libraries, all tests green. The search service was not touched. Since then support agents report that search “gets worse every week”. The dashboard shows nothing unusual: no errors, normal latency, and the ingest job reports every article as indexed.',
    'Trung tâm trợ giúp của `shop.example` tìm bài viết theo ý nghĩa. Đầu tháng 12, worker nạp dữ liệu được cập nhật image định kỳ: base image mới, thư viện mới hơn, mọi test đều xanh. Dịch vụ tìm kiếm không bị đụng tới. Từ đó, nhân viên hỗ trợ báo rằng tìm kiếm “mỗi tuần một tệ hơn”. Dashboard không cho thấy gì bất thường: không lỗi, độ trễ bình thường, và job nạp dữ liệu báo mọi bài đều đã được index.',
  ),
  objective: say('At least {p}% of the labelled questions find their article in the top 10, for older articles and for recent ones.', 'Ít nhất {p}% câu hỏi có nhãn tìm thấy bài của mình trong top 10, với cả bài cũ lẫn bài gần đây.', { p: TARGET * 100 }),
  symptom: () => searchTrace(BROKEN, 'ai-fresh-articles'),
  diagnostics: [
    { id: 'by-month', label: L('Split the labelled questions by the age of the article', 'Tách các câu hỏi có nhãn theo tuổi của bài viết'), command: 'searchctl eval --labels help-centre.jsonl --group-by written_month', run: byMonth },
    { id: 'stats', label: L('Check the stored vectors: count, dimensions, length', 'Kiểm tra các vector đã lưu: số lượng, số chiều, độ dài'), command: 'psql -f vector_stats.sql', run: vectorStats },
    { id: 'exact', label: L('Bypass the index with an exact scan', 'Bỏ qua index bằng một lần quét chính xác'), command: 'searchctl eval --labels help-centre.jsonl --exact', run: exactReport },
    { id: 'neighbours', label: L('Compare articles of each month with their closest neighbours', 'So sánh bài của từng tháng với láng giềng gần nhất'), command: 'searchctl neighbours --sample 5 --by written_month', run: neighbours },
    { id: 'reembed', label: L('Embed six stored articles again with the search service', 'Embed lại sáu bài đã lưu bằng dịch vụ tìm kiếm'), command: 'searchctl verify --ids 112,540,871,1003,1090,1171', run: reembed },
  ],
  fixes: [
    { id: 'move-queries', label: L('Give the search service the same image update, so that both use the new model', 'Cập nhật image tương tự cho dịch vụ tìm kiếm, để cả hai dùng mô hình mới') },
    { id: 'exact-search', label: L('Replace the approximate index by exact search', 'Thay index xấp xỉ bằng tìm kiếm chính xác') },
    { id: 'reindex', label: L('Rebuild the vector index from the stored vectors', 'Dựng lại vector index từ các vector đã lưu') },
    { id: 'pin-worker', label: L('Pin the embedding model of the ingest worker to the old version', 'Ghim mô hình embedding của worker nạp dữ liệu về phiên bản cũ') },
    { id: 'pin-and-embed', label: L('Pin the model, and embed again every article written since the update', 'Ghim mô hình, và embed lại mọi bài được ghi từ lần cập nhật') },
  ],
  attempt(fixId) {
    const known = (Object.keys(FIXES) as FixId[]).find((id) => id === fixId);
    const trace = searchTrace(known ? FIXES[known] : BROKEN, `ai-fresh-articles-${fixId}`);
    return { solved: trace.outcome.ok, trace, feedback: known ? feedback(known) : L('Nothing changed.', 'Không có gì thay đổi.') };
  },
  hints: [
    L('“Worse every week” is an average. Find out which articles are not found, and what they have in common.', '“Mỗi tuần một tệ hơn” là một con số trung bình. Hãy tìm xem những bài nào không được tìm thấy, và chúng có điểm gì chung.'),
    L('Count, dimensions and length only describe the shape of a vector. Which check compares what a vector means?', 'Số lượng, số chiều và độ dài chỉ mô tả hình dạng của vector. Phép kiểm tra nào so sánh ý nghĩa của nó?'),
    L('The same text embedded by the same model gives a cosine of 1. If the search service embeds a stored article and the result points somewhere else, who wrote the stored vector?', 'Cùng một văn bản, embed bằng cùng một mô hình thì cosine bằng 1. Nếu dịch vụ tìm kiếm embed một bài đã lưu mà kết quả chỉ về hướng khác, thì ai đã ghi vector đang lưu?'),
  ],
  solution: L(
    'The update gave the worker another default embedding model. It returns the same number of dimensions and unit length, so the column, the index and every technical check accept it. But each model has its own space: for the queries of the old model, the articles of the new one lie in random directions. The damage grows with every article saved, which is why it looked like slow decay. Pin the model by exact name and revision in both services, store it with each row, refuse a write or a query whose model differs from the index, and run a canary: embed a few fixed texts every day and compare them with stored vectors.',
    'Lần cập nhật đã đổi mô hình embedding mặc định của worker. Nó trả về cùng số chiều và độ dài bằng 1, nên cột, index và mọi kiểm tra kỹ thuật đều chấp nhận. Nhưng mỗi mô hình có một không gian riêng: với truy vấn của mô hình cũ, bài của mô hình mới nằm ở những hướng ngẫu nhiên. Thiệt hại lớn dần theo mỗi bài được lưu, nên trông như một sự suy giảm chậm. Hãy ghim mô hình bằng tên và revision chính xác ở cả hai dịch vụ, lưu nó kèm từng dòng, từ chối mọi lần ghi hay truy vấn có mô hình khác với index, và chạy một phép thử canary: mỗi ngày embed vài văn bản cố định rồi so với vector đã lưu.',
  ),
};
