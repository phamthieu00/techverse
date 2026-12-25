import { L, same, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type StatePanel, type Trace, type TraceBuilder, type TraceLink, type TraceNode } from '@techverse/lab-engine';
import { digits, say } from '../../text';
import { definition, explain, HEAP_PAGES, pathName, plan, PRIMARY_KEY, QUERIES, terminal, type Index, type Plan, type Query } from './planner';

/**
 * Visualization: one query and the index that fits it, the same two columns in
 * the wrong order, and an index that the planner is right not to use.
 */

const NODES: TraceNode[] = [
  { id: 'app', kind: 'client', label: L('Orders API', 'API đơn hàng'), caption: 'psql', position: { x: 0, y: 120 } },
  { id: 'planner', kind: 'process', label: L('Planner', 'Planner'), caption: L('estimates and compares', 'ước lượng và so sánh'), position: { x: 260, y: 120 } },
  { id: 'index', kind: 'storage', label: L('B-tree index', 'Index B-tree'), caption: L('sorted entries', 'các mục đã sắp xếp'), position: { x: 540, y: 20 } },
  { id: 'heap', kind: 'database', label: L('Table orders', 'Bảng orders'), caption: L('12 million rows, 150,000 pages', '12 triệu dòng, 150.000 trang'), position: { x: 540, y: 220 } },
];
const LINKS: TraceLink[] = [
  { id: 'app-planner', a: 'app', b: 'planner', label: 'SQL' },
  { id: 'planner-index', a: 'planner', b: 'index', label: L('index scan', 'quét index') },
  { id: 'planner-heap', a: 'planner', b: 'heap', label: L('table pages', 'trang của bảng') },
  { id: 'index-heap', a: 'index', b: 'heap', label: L('row pointers', 'con trỏ tới dòng') },
];

export function candidatesPanel(result: Plan): StatePanel {
  return {
    id: 'paths',
    nodeId: 'planner',
    title: L('Paths and their estimated cost', 'Các đường đi và chi phí ước lượng'),
    columns: [L('path', 'đường đi'), L('cost', 'chi phí')],
    rows: [
      ...result.considered.map((path) => [pathName(path), Math.round(path.cost).toLocaleString('en-US')]),
      ...result.ignored.filter((entry) => entry.index.name !== PRIMARY_KEY.name).map((entry) => [entry.index.name, entry.why]),
    ],
  };
}

/** Plays the chosen plan: planner, index, table. Shared with the lab and the challenge. */
export function playPlan(t: TraceBuilder, query: Query, result: Plan, limitPages: number): void {
  const { chosen } = result;
  t.hop('app', 'planner', { title: L('Send the query', 'Gửi câu truy vấn'), detail: same(`\`${query.sql.join('').replace(/\s+/g, ' ')}\``) });
  t.local('planner', {
    title: say('Cheapest path: {p}', 'Đường rẻ nhất: {p}', { p: pathName(chosen) }),
    detail: L('The planner lists the ways to answer the query, estimates the pages and rows of each from the statistics, and takes the lowest cost.', 'Planner liệt kê các cách trả lời câu truy vấn, ước lượng số trang và số dòng của từng cách từ thống kê, rồi lấy chi phí thấp nhất.'),
    state: [candidatesPanel(result)],
  });
  if (chosen.index) {
    const wasted = chosen.entries > chosen.fetched * 5;
    t.hop('planner', 'index', { title: L('Descend from the root to a leaf', 'Đi từ gốc xuống lá'), detail: say('Three pages lead to the first entry that can match: {c}.', 'Ba trang dẫn tới mục đầu tiên có thể khớp: {c}.', { c: chosen.indexCond.map((cond) => `\`${cond}\``).join(', ') || '`pending`' }) });
    t.local('index', {
      status: wasted ? 'error' : 'success',
      duration: Math.max(1, Math.round(chosen.entries * 0.000_06)),
      title: say('Walk over {n} entries', 'Đi qua {n} mục', { n: digits(chosen.entries) }),
      detail: wasted
        ? say('The index is sorted by date first, so the entries of this customer are scattered among everybody’s. {n} entries are read to find {f}.', 'Index được sắp theo ngày trước, nên các mục của khách này nằm rải rác giữa mục của mọi người. Phải đọc {n} mục để tìm ra {f}.', { n: digits(chosen.entries), f: digits(chosen.fetched) })
        : say('All matching entries lie next to each other, on {p} leaf page(s).', 'Mọi mục khớp nằm cạnh nhau, trên {p} trang lá.', { p: digits(Math.max(1, chosen.leafPages - 2)) }),
    });
    if (chosen.heapPages > 0) t.hop('index', 'heap', { title: say('Fetch {n} rows', 'Lấy {n} dòng', { n: digits(chosen.fetched) }), detail: say('Each entry points to a row. They lie on {p} different pages of the table.', 'Mỗi mục trỏ tới một dòng. Chúng nằm trên {p} trang khác nhau của bảng.', { p: digits(chosen.heapPages) }) });
    else t.local('index', { status: 'success', title: L('No visit to the table', 'Không cần ghé bảng'), detail: L('The index holds every column the query needs, and the visibility map says that the pages are all-visible.', 'Index chứa mọi cột câu truy vấn cần, và visibility map cho biết các trang đều all-visible.') });
  } else {
    t.hop('planner', 'heap', { duration: Math.round(result.ms), title: say('Read all {p} pages', 'Đọc cả {p} trang', { p: digits(HEAP_PAGES) }), detail: say('One page after the other, checking every row. {n} of 12,000,000 stay.', 'Lần lượt từng trang, kiểm tra từng dòng. {n} trên 12.000.000 dòng được giữ lại.', { n: digits(chosen.rows) }) });
  }
  t.hop('planner', 'app', {
    status: result.pages <= limitPages ? 'success' : 'error',
    title: say('{p} pages, {ms} ms', '{p} trang, {ms} ms', { p: digits(result.pages), ms: Math.round(result.ms * 100) / 100 }),
    detail: L('Read the plan from the innermost line outwards and look at `Buffers` first.', 'Hãy đọc plan từ dòng trong cùng ra ngoài, và nhìn vào `Buffers` trước tiên.'),
    state: [terminal('explain', 'app', 'EXPLAIN (ANALYZE, BUFFERS) …', explain(query, result))],
  });
}

function scenario(id: string, title: LocalizedText, query: Query, index: Index, good: (result: Plan) => { ok: boolean; code: string; summary: LocalizedText }): Trace {
  const t = traceBuilder({ id: `backend-pg-${id}`, title, nodes: NODES, links: LINKS, lanes: ['app', 'planner', 'index', 'heap'] });
  t.phase(L('The index', 'Index'));
  t.local('index', { title: L('What exists', 'Những gì đang có'), detail: same(`\`${definition(index)}\``) });
  t.phase(L('The query', 'Câu truy vấn'));
  const result = plan(query, [PRIMARY_KEY, index]);
  const outcome = good(result);
  playPlan(t, query, result, outcome.ok ? Number.MAX_SAFE_INTEGER : 0);
  t.phase(L('Result', 'Kết quả'));
  t.local('planner', { status: outcome.ok ? 'success' : 'error', title: L('What to take away', 'Điều rút ra'), detail: outcome.summary });
  return t.build(outcome, { pages: result.pages, entries: result.chosen.entries, kind: result.chosen.kind, rows: result.chosen.rows });
}

export const equalityFirst = (): Trace =>
  scenario('equality-first', L('Equality first, then the range', 'Điều kiện bằng trước, khoảng sau'), QUERIES.history, { name: 'orders_customer_created_idx', keys: ['customer_id', 'created_at'] }, (result) => ({
    ok: true,
    code: 'narrow',
    summary: say('The index jumps to the customer and reads one short stretch: {e} entries for {r} rows.', 'Index nhảy thẳng tới khách hàng và đọc một đoạn ngắn: {e} mục cho {r} dòng.', { e: digits(result.chosen.entries), r: digits(result.chosen.rows) }),
  }));

export const rangeFirst = (): Trace =>
  scenario('range-first', L('The same columns, the other way round', 'Cùng hai cột, đảo thứ tự'), QUERIES.history, { name: 'orders_created_customer_idx', keys: ['created_at', 'customer_id'] }, (result) => ({
    ok: false,
    code: 'wide',
    summary: say('The plan says "index", yet {e} entries were read for {r} rows. A range on the first column uses up the order of the index.', 'Plan có chữ "index", nhưng đã đọc {e} mục cho {r} dòng. Một khoảng ở cột đầu tiên dùng hết thứ tự của index.', { e: digits(result.chosen.entries), r: digits(result.chosen.rows) }),
  }));

export const notSelective = (): Trace =>
  scenario('not-selective', L('An index the planner is right to ignore', 'Một index mà planner bỏ qua là đúng'), QUERIES.delivered, { name: 'orders_status_idx', keys: ['status'] }, (result) => ({
    ok: true,
    code: 'seq-scan',
    summary: say('{r} of 12,000,000 rows match. Going through the index would visit nearly every page anyway, plus the index itself.', '{r} trên 12.000.000 dòng khớp điều kiện. Đi qua index thì đằng nào cũng ghé gần hết mọi trang, cộng thêm chính index.', { r: digits(result.chosen.rows) }),
  }));
