import { L, same } from '@techverse/i18n';
import { traceBuilder, type StatePanel, type Trace, type TraceLink, type TraceNode } from '@techverse/lab-engine';
import { decimal, say } from '../../text';
import { analyze, DEFAULTS, InvertedIndex, match, type Analyzer, type Doc } from './search';

/** Visualization: a query from text to ranking, the same query with a second analyzer, and a write that search cannot see yet. */

const DOCS: Doc[] = [
  { id: '1', text: 'Áo khoác nam chống nước' },
  { id: '2', text: 'Áo thun nam' },
  { id: '3', text: 'Áo khoác nữ dáng dài, áo khoác mùa đông có mũ' },
  { id: '4', text: 'Giá treo áo khoác' },
];
const QUERY = 'Áo KHOÁC';
const FOLDED: Analyzer = { fold: true };
const REFRESH_MS = 1_000;

const NODES: TraceNode[] = [
  { id: 'app', kind: 'client', label: same('shop'), caption: L('search box', 'ô tìm kiếm'), position: { x: 0, y: 100 } },
  { id: 'analyzer', kind: 'process', label: L('Analyzer', 'Analyzer'), caption: L('text to terms', 'văn bản thành term'), position: { x: 260, y: 0 } },
  { id: 'index', kind: 'storage', label: L('Inverted index', 'Inverted index'), caption: L('one shard', 'một shard'), position: { x: 520, y: 100 } },
];
const LINKS: TraceLink[] = [
  { id: 'app-analyzer', a: 'app', b: 'analyzer', label: 'JSON' },
  { id: 'analyzer-index', a: 'analyzer', b: 'index' },
  { id: 'app-index', a: 'app', b: 'index', label: 'HTTP' },
];
const LANES = ['app', 'analyzer', 'index'];
const fixed = (n: number) => n.toFixed(2);

function postingsPanel(index: InvertedIndex, terms: string[]): StatePanel {
  return {
    id: 'postings',
    nodeId: 'index',
    title: L('Inverted index, a few terms', 'Inverted index, vài term'),
    columns: ['term', L('documents (occurrences)', 'tài liệu (số lần)'), 'idf'],
    rows: terms.map((term) => [term, index.postings.get(term)?.map((posting) => `${posting.id} (${posting.positions.length})`).join(', ') ?? '-', index.postings.has(term) ? fixed(index.idf(term)) : '-']),
  };
}

const tokens = (id: string, text: string, analyzer: Analyzer): StatePanel => ({
  id,
  nodeId: 'analyzer',
  title: L('Output of the analyzer', 'Kết quả của analyzer'),
  rows: [
    { label: L('text', 'văn bản'), value: text },
    { label: 'standard tokenizer', value: analyze(text).length > 0 ? (text.match(/[\p{L}\p{N}]+/gu) ?? []).join(' | ') : '' },
    { label: 'lowercase', value: analyze(text).join(' | ') },
    ...(analyzer.fold ? [{ label: 'asciifolding', value: analyze(text, analyzer).join(' | '), changed: true }] : []),
  ],
});

export function textToRanking(): Trace {
  const index = new InvertedIndex(DOCS, FOLDED);
  const terms = analyze(QUERY, FOLDED);
  const hits = match(index, terms, 'all');
  const t = traceBuilder({ id: 'backend-search-ranking', title: L('From text to a ranking', 'Từ văn bản tới thứ hạng'), nodes: NODES, links: LINKS, lanes: LANES });
  t.phase(L('Indexing', 'Đánh index'));
  t.hop('app', 'analyzer', { title: same('PUT /products/_doc/1'), detail: L('The title is cut into words, lowercased, and stripped of its diacritics. What comes out are the **terms**.', 'Tiêu đề được cắt thành từ, đổi sang chữ thường và bỏ dấu. Kết quả là các **term**.'), state: [tokens('doc', DOCS[0]?.text ?? '', FOLDED)] });
  t.hop('analyzer', 'index', { title: L('Terms go into the index', 'Term được đưa vào index'), detail: L('For each term the index keeps the list of documents that contain it, how often, and where. The other three products are already in it.', 'Với mỗi term, index giữ danh sách các tài liệu chứa nó, bao nhiêu lần và ở vị trí nào. Ba sản phẩm kia đã có sẵn.'), state: [postingsPanel(index, ['ao', 'khoac', 'nam', 'nuoc'])] });
  t.phase(L('Searching', 'Tìm kiếm'));
  t.hop('app', 'analyzer', { title: same(`match: "${QUERY}"`), detail: L('The query goes through the **same** analyzer.', 'Truy vấn đi qua **cùng** một analyzer.'), state: [tokens('query', QUERY, FOLDED)] });
  t.hop('analyzer', 'index', { title: L('Two lookups', 'Hai lần tra'), detail: say('No product is read. The lists of {a} and {b} are fetched and intersected: {n} documents contain both.', 'Không sản phẩm nào phải đọc. Danh sách của {a} và {b} được lấy ra rồi giao nhau: {n} tài liệu chứa cả hai.', { a: terms[0] ?? '', b: terms[1] ?? '', n: hits.length }), state: [postingsPanel(index, terms)] });
  t.local('index', {
    title: same('BM25'),
    detail: L('`ao` is in every document and has almost no weight. `khoac` decides. A second occurrence helps a little, and a long title counts against the document.', '`ao` có trong mọi tài liệu nên gần như không có trọng lượng. `khoac` mới quyết định. Lần xuất hiện thứ hai giúp thêm một chút, còn tiêu đề dài thì làm giảm điểm.'),
    state: [
      {
        id: 'bm25',
        nodeId: 'index',
        title: say('Scores, average length {n}', 'Điểm số, độ dài trung bình {n}', { n: decimal(Math.round(index.averageLength * 100) / 100) }),
        columns: [L('doc', 'tài liệu'), L('length', 'độ dài'), ...terms.map((term) => `idf × tf (${term})`), L('score', 'điểm')],
        rows: hits.map((hit) => [hit.id, String(index.lengths.get(hit.id) ?? 0), ...terms.map((term) => `${fixed(index.idf(term))} × ${fixed(index.tf(index.frequency(term, hit.id), hit.id, DEFAULTS))}`), fixed(hit.score)]),
      },
    ],
  });
  t.hop('index', 'app', { status: 'success', title: say('{n} hits', '{n} kết quả', { n: hits.length }), detail: say('Order: {o}. A person who wants a jacket may disagree with the clothes hanger. That is a question of relevance, and no formula knows the shop.', 'Thứ tự: {o}. Người muốn mua áo khoác có thể không đồng ý với cái giá treo. Đó là chuyện về độ phù hợp, và không công thức nào hiểu cửa hàng của bạn.', { o: hits.map((hit) => hit.id).join(', ') }) });
  return t.build({ ok: hits.length > 0, code: 'ranked', summary: say('{n} documents found by looking up two terms, and ranked by how rare the terms are, how often they occur and how long the title is.', 'Tìm được {n} tài liệu chỉ bằng hai lần tra term, và xếp hạng theo độ hiếm của term, số lần xuất hiện và độ dài tiêu đề.', { n: hits.length }) }, { hits: hits.length, first: hits[0]?.id ?? '' });
}

export function twoAnalyzers(): Trace {
  const index = new InvertedIndex(DOCS, FOLDED);
  const terms = analyze(QUERY);
  const hits = match(index, terms);
  const t = traceBuilder({ id: 'backend-search-mismatch', title: L('Two analyzers that disagree', 'Hai analyzer không khớp nhau'), nodes: NODES, links: LINKS, lanes: LANES });
  t.phase(L('Indexing', 'Đánh index'));
  t.hop('app', 'analyzer', { title: same('PUT /products/_doc/1'), detail: L('The field has `"analyzer": "folded"`, so diacritics are removed.', 'Field này có `"analyzer": "folded"`, nên dấu bị bỏ.'), state: [tokens('doc', DOCS[0]?.text ?? '', FOLDED)] });
  t.hop('analyzer', 'index', { title: L('Terms go into the index', 'Term được đưa vào index'), detail: L('Only terms without diacritics exist in it.', 'Trong đó chỉ có các term không dấu.'), state: [postingsPanel(index, analyze(QUERY, FOLDED))] });
  t.phase(L('Searching', 'Tìm kiếm'));
  t.hop('app', 'analyzer', { title: same(`match: "${QUERY}"`), detail: L('Somebody has set `"search_analyzer": "standard"` to "respect the accents of the customer".', 'Ai đó đã đặt `"search_analyzer": "standard"` để "tôn trọng dấu của khách hàng".'), state: [tokens('query', QUERY, {})] });
  t.hop('analyzer', 'index', { status: 'error', title: L('Two lookups, nothing found', 'Hai lần tra, không thấy gì'), detail: L('The index compares bytes, not meanings. The accented term is simply another term.', 'Index so từng byte, không so ý nghĩa. Term có dấu đơn giản là một term khác.'), state: [postingsPanel(index, terms)] });
  t.hop('index', 'app', { status: 'error', title: say('{n} hits', '{n} kết quả', { n: hits.length }), detail: L('HTTP 200, no error, no log line. Customers who type correctly find nothing, and those who leave out the accents find everything.', 'HTTP 200, không lỗi, không dòng log nào. Khách gõ đúng dấu không tìm thấy gì, còn khách gõ không dấu thì thấy hết.') });
  const summary = L('The terms of the query must be made the same way as the terms of the index. Check both with _analyze.', 'Term của truy vấn phải được tạo ra theo cùng cách với term trong index. Hãy kiểm tra cả hai bằng _analyze.');
  return t.build({ ok: hits.length > 0, code: hits.length > 0 ? 'found' : 'no-hits', summary }, { hits: hits.length });
}

export function notYetVisible(): Trace {
  const saved: Doc = { id: '5', text: 'Áo khoác gió trẻ em' };
  const terms = analyze(QUERY, FOLDED);
  const before = match(new InvertedIndex(DOCS, FOLDED), terms, 'all');
  const after = match(new InvertedIndex([...DOCS, saved], FOLDED), terms, 'all');
  const t = traceBuilder({ id: 'backend-search-refresh', title: L('Saved, but not found yet', 'Đã lưu, nhưng chưa tìm thấy'), nodes: NODES, links: LINKS, lanes: LANES });
  const segments = (visible: boolean): StatePanel => ({
    id: 'segments',
    nodeId: 'index',
    title: L('Inside the shard', 'Bên trong shard'),
    rows: [
      { label: L('searchable segments', 'segment tìm được'), value: visible ? '1, 2, 3, 4 + 5' : '1, 2, 3, 4', changed: visible },
      { label: L('indexing buffer', 'indexing buffer'), value: visible ? '-' : '5', changed: true },
      { label: L('translog (on disk)', 'translog (trên đĩa)'), value: '5' },
    ],
  });
  t.phase(L('The write', 'Lượt ghi'));
  t.hop('app', 'analyzer', { title: same('PUT /products/_doc/5'), detail: L('A shop owner adds a windbreaker for children.', 'Chủ shop thêm một chiếc áo khoác gió trẻ em.'), state: [tokens('doc', saved.text, FOLDED)] });
  t.hop('analyzer', 'index', { title: L('Into the buffer and the translog', 'Vào buffer và translog'), detail: L('The write is safe: the translog has it. It is not part of any searchable segment yet.', 'Lượt ghi đã an toàn: translog đã có nó. Nhưng nó chưa thuộc segment nào tìm kiếm được.'), state: [segments(false)] });
  t.hop('index', 'app', { status: 'success', title: same('201 Created'), detail: L('The page of the owner reloads the list at once.', 'Trang của chủ shop tải lại danh sách ngay lập tức.') });
  t.phase(L('Right after it', 'Ngay sau đó'));
  t.hop('app', 'index', { title: same('GET /products/_doc/5'), detail: L('A read by id is served in real time, even before a refresh: `"found": true`.', 'Lượt đọc theo id được phục vụ theo thời gian thực, kể cả trước khi refresh: `"found": true`.') });
  t.hop('app', 'index', { status: 'error', title: same('GET /products/_search'), detail: say('{n} hits, without the new product. The owner thinks that saving failed and saves again.', '{n} kết quả, không có sản phẩm mới. Chủ shop tưởng lưu hỏng và lưu lại lần nữa.', { n: before.length }), state: [segments(false)] });
  t.phase(L('After the refresh', 'Sau khi refresh'));
  t.local('index', { wait: REFRESH_MS, title: say('Refresh, every {n} s', 'Refresh, mỗi {n} giây', { n: REFRESH_MS / 1_000 }), detail: L('The buffer becomes a new segment and is opened for searches. This is why search is called **near** real time.', 'Buffer trở thành một segment mới và được mở ra cho việc tìm kiếm. Vì vậy người ta gọi đây là tìm kiếm **gần** thời gian thực.'), state: [segments(true)] });
  t.hop('app', 'index', { status: 'success', title: same('GET /products/_search'), detail: say('{n} hits, the new product among them. If a page must show its own change, write with `refresh=wait_for`. Do not force a refresh on every write: each one creates a small segment that has to be merged later.', '{n} kết quả, trong đó có sản phẩm mới. Nếu một trang phải hiện ngay thay đổi của chính nó, hãy ghi với `refresh=wait_for`. Đừng ép refresh ở mỗi lượt ghi: mỗi lần tạo ra một segment nhỏ mà sau này phải merge.', { n: after.length }) });
  return t.build({ ok: after.length === before.length + 1, code: 'near-real-time', summary: L('The write was durable at once, readable by id at once, and searchable after the next refresh.', 'Lượt ghi bền ngay lập tức, đọc được theo id ngay lập tức, và tìm được sau lần refresh kế tiếp.') }, { before: before.length, after: after.length });
}
