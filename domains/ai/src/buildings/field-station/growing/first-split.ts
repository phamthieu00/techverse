import { L } from '@techverse/i18n';
import { traceBuilder, type Label, type StatePanel, type Trace, type TraceNode } from '@techverse/lab-engine';
import { num, say } from '../../../text';
import type { Table } from '../engine/table';
import { allSplits, gini, growTree, type Split } from '../engine/tree';

/** Twelve customers, small enough to check every number by hand. The third lesson works with the same table. */

export const FEW_COLUMNS = ['logins_30d', 'tenure_months'] as const;
const ROWS: readonly (readonly [number, number, 0 | 1])[] = [
  [2, 5, 1],
  [3, 28, 1],
  [5, 30, 0],
  [6, 3, 1],
  [8, 9, 1],
  [11, 26, 0],
  [12, 4, 0],
  [14, 40, 0],
  [15, 8, 0],
  [18, 2, 1],
  [21, 12, 0],
  [24, 33, 0],
];

export const FEW: Table = {
  columns: [0, 1].map((c) => Float64Array.from(ROWS, (row) => row[c])),
  y: Uint8Array.from(ROWS, (row) => row[2]),
  rows: ROWS.length,
};

const nodes: TraceNode[] = [
  { id: 'table', kind: 'storage', label: L('Training table', 'Bảng huấn luyện'), caption: L('12 customers', '12 khách hàng'), position: { x: 0, y: 180 } },
  { id: 'search', kind: 'process', label: L('Search', 'Tìm kiếm'), caption: L('tries every cut', 'thử mọi vị trí cắt'), position: { x: 220, y: 180 } },
  { id: 'root', kind: 'model', label: L('Question 1', 'Câu hỏi 1'), caption: L('all rows', 'mọi dòng'), position: { x: 440, y: 180 } },
  { id: 'yes', kind: 'model', label: L('Question 2', 'Câu hỏi 2'), caption: L('the yes side', 'nhánh có'), position: { x: 660, y: 70 } },
  { id: 'no', kind: 'model', label: L('Question 3', 'Câu hỏi 3'), caption: L('the no side', 'nhánh không'), position: { x: 660, y: 290 } },
  { id: 'a', kind: 'stage', label: L('Leaf A', 'Lá A'), caption: L('yes, yes', 'có, có'), position: { x: 880, y: 0 } },
  { id: 'b', kind: 'stage', label: L('Leaf B', 'Lá B'), caption: L('yes, no', 'có, không'), position: { x: 880, y: 120 } },
  { id: 'c', kind: 'stage', label: L('Leaf C', 'Lá C'), caption: L('no, yes', 'không, có'), position: { x: 880, y: 240 } },
  { id: 'd', kind: 'stage', label: L('Leaf D', 'Lá D'), caption: L('no, no', 'không, không'), position: { x: 880, y: 360 } },
];

const link = (a: string, b: string, label?: Label) => ({ id: `${a}-${b}`, a, b, ...(label ? { label } : {}), logical: true });
const yes = L('yes', 'có');
const no = L('no', 'không');

const best = (splits: readonly Split[]) => splits.reduce((a, b) => (b.impurity < a.impurity ? b : a));

function cutsPanel(column: number): StatePanel {
  const splits = allSplits(FEW.columns[column], FEW.y);
  const winner = best(splits);
  return {
    id: `cuts-${column}`,
    nodeId: 'search',
    title: say('Every cut of {c}', 'Mọi vị trí cắt của {c}', { c: FEW_COLUMNS[column] }),
    columns: [L('cut', 'vị trí cắt'), L('yes side: left / all', 'nhánh có: rời đi / tất cả'), L('no side: left / all', 'nhánh không: rời đi / tất cả'), L('Gini after', 'Gini sau khi cắt'), ''],
    rows: splits.map((split) => [say('≤ {c}', '≤ {c}', { c: num(split.threshold, 1) }), `${split.left.ones} / ${split.left.rows}`, `${split.right.ones} / ${split.right.rows}`, num(split.impurity, 3), split === winner ? L('best', 'tốt nhất') : '']),
  };
}

export function firstSplit(): Trace {
  const t = traceBuilder({
    id: 'ai-field-first-split',
    title: L('A tree chooses its questions', 'Cây chọn các câu hỏi của mình'),
    nodes,
    links: [link('table', 'search'), link('search', 'root'), link('root', 'yes', yes), link('root', 'no', no), link('yes', 'a', yes), link('yes', 'b', no), link('no', 'c', yes), link('no', 'd', no)],
  });
  const tree = growTree(FEW, { maxDepth: 5 });
  const [left, right] = [tree.left, tree.right];
  if (!left || !right) throw new Error('the example table has to split');
  const ones = FEW.y.reduce((a, b) => a + b, 0);
  const [logins, tenure] = FEW.columns.map((column) => best(allSplits(column, FEW.y)));
  const before = gini(ones / FEW.rows);

  t.phase(L('The table', 'Bảng dữ liệu'));
  t.local('table', {
    title: L('Twelve customers, five of whom left', 'Mười hai khách hàng, năm người đã rời đi'),
    detail: L('Two **features** describe each customer: logins in the last 30 days and months since they joined. The last column is the **label**, the thing to predict.', 'Hai **feature** (đặc trưng) mô tả mỗi khách hàng: số lần đăng nhập trong 30 ngày qua và số tháng từ khi tham gia. Cột cuối là **label** (nhãn), tức điều cần dự đoán.'),
    state: [{ id: 'rows', nodeId: 'table', title: L('Training rows', 'Các dòng huấn luyện'), columns: [...FEW_COLUMNS, L('left?', 'rời đi?')], rows: ROWS.map(([a, b, y]) => [String(a), String(b), y ? yes : no]) }],
  });
  t.local('table', {
    title: say('Impurity before any question: {g}', 'Độ lẫn khi chưa hỏi câu nào: {g}', { g: num(before, 3) }),
    detail: say(
      '**Gini impurity** says how mixed a group is. With a share of 5/12 leavers it is 1 − (5/12)² − (7/12)² = {g}. A group with a single label has 0, an even mix has 0.5.',
      '**Gini impurity** cho biết một nhóm lẫn lộn tới mức nào. Với tỷ lệ 5/12 rời đi, nó bằng 1 − (5/12)² − (7/12)² = {g}. Nhóm chỉ có một nhãn được 0, nhóm chia đôi đều được 0,5.',
      { g: num(before, 3) },
    ),
  });

  t.phase(L('Try every cut', 'Thử mọi vị trí cắt'));
  t.hop('table', 'search', {
    title: L('Sort the rows by each column', 'Sắp xếp các dòng theo từng cột'),
    detail: L('A question has the form “is the value at most x?”. Only the places between two neighbouring values can differ, so 12 different values give 11 cuts per column.', 'Mỗi câu hỏi có dạng “giá trị có không quá x không?”. Chỉ những chỗ nằm giữa hai giá trị kề nhau mới tạo ra khác biệt, nên 12 giá trị khác nhau cho 11 vị trí cắt mỗi cột.'),
  });
  t.local('search', {
    duration: 11,
    title: say('Logins: best cut at {c}, Gini {g}', 'Số lần đăng nhập: cắt tốt nhất tại {c}, Gini {g}', { c: num(logins.threshold, 1), g: num(logins.impurity, 3) }),
    detail: say(
      'Each side is weighted by its rows. At {c}: 5/12 × (1 − 0.8² − 0.2²) + 7/12 × (1 − (1/7)² − (6/7)²) = 5/12 × 0.320 + 7/12 × 0.245 = {g}.',
      'Mỗi nhánh được tính theo tỷ lệ số dòng. Tại {c}: 5/12 × (1 − 0,8² − 0,2²) + 7/12 × (1 − (1/7)² − (6/7)²) = 5/12 × 0,320 + 7/12 × 0,245 = {g}.',
      { c: num(logins.threshold, 1), g: num(logins.impurity, 3) },
    ),
    state: [cutsPanel(0)],
  });
  t.local('search', {
    duration: 11,
    title: say('Tenure: best cut at {c}, Gini {g}', 'Thâm niên: cắt tốt nhất tại {c}, Gini {g}', { c: num(tenure.threshold, 1), g: num(tenure.impurity, 3) }),
    detail: L('It isolates two newcomers perfectly and leaves ten mixed rows behind. A small pure group is worth less than a good division of everybody.', 'Nó tách riêng hoàn hảo hai khách mới và để lại mười dòng lẫn lộn. Một nhóm nhỏ thuần nhất có giá trị kém hơn một cách chia tốt cho tất cả.'),
    state: [cutsPanel(1)],
  });
  t.hop('search', 'root', {
    status: 'success',
    title: say('Question 1: at most {c} logins?', 'Câu hỏi 1: đăng nhập không quá {c} lần?', { c: num(logins.threshold, 1) }),
    detail: say('It lowers the impurity from {a} to {b}, more than any other of the 22 cuts. The tree is **greedy**: it takes the best question now and never looks ahead to see whether a worse one would pay off later.', 'Nó hạ độ lẫn từ {a} xuống {b}, nhiều hơn mọi vị trí khác trong 22 vị trí cắt. Cây có tính **tham lam** (greedy): nó lấy câu hỏi tốt nhất lúc này và không nhìn trước xem một câu kém hơn có lợi về sau hay không.', { a: num(before, 3), b: num(logins.impurity, 3) }),
  });

  t.phase(L('Repeat on each side', 'Lặp lại ở mỗi nhánh'));
  t.hop('root', 'yes', { title: say('{n} quiet customers go here', '{n} khách ít đăng nhập đi về đây', { n: left.rows }), detail: L('Four of the five left.', 'Bốn trong năm người đã rời đi.') });
  t.local('yes', {
    duration: 8,
    title: say('Question 2: at most {c} months?', 'Câu hỏi 2: không quá {c} tháng?', { c: left.threshold }),
    detail: L('The search starts again with these five rows only. This cut separates the two labels completely.', 'Việc tìm kiếm bắt đầu lại, chỉ với năm dòng này. Vị trí cắt này tách hai nhãn hoàn toàn.'),
  });
  t.hop('yes', 'a', { title: L('Leaf A: 4 of 4 left', 'Lá A: 4 trên 4 rời đi'), detail: L('A pure group needs no more questions. It becomes a **leaf**, and its share of leavers is the answer for everybody who ends up here.', 'Nhóm đã thuần nhất thì không cần hỏi thêm. Nó trở thành một **lá**, và tỷ lệ rời đi trong đó là câu trả lời cho mọi người rơi vào đây.') });
  t.hop('yes', 'b', { title: L('Leaf B: 0 of 1 left', 'Lá B: 0 trên 1 rời đi'), detail: L('One single customer sits here.', 'Chỉ có đúng một khách hàng ở đây.') });
  t.hop('root', 'no', { title: say('{n} active customers go here', '{n} khách hoạt động nhiều đi về đây', { n: right.rows }), detail: L('One of the seven left.', 'Một trong bảy người đã rời đi.') });
  t.local('no', { duration: 8, title: say('Question 3: at most {c} months?', 'Câu hỏi 3: không quá {c} tháng?', { c: right.threshold }), detail: L('The same column as in question 2, with another cut. A tree may use a column as often as it likes, and a threshold only holds inside its own branch. This is how trees express interactions.', 'Cùng cột với câu hỏi 2 nhưng cắt ở chỗ khác. Cây được dùng một cột bao nhiêu lần tuỳ ý, và mỗi ngưỡng chỉ có hiệu lực trong nhánh của nó. Đó là cách cây diễn tả sự tương tác giữa các cột.') });
  t.hop('no', 'c', { title: L('Leaf C: 1 of 1 left', 'Lá C: 1 trên 1 rời đi'), detail: L('Again a single customer.', 'Lại chỉ có một khách hàng.') });
  t.hop('no', 'd', { title: L('Leaf D: 0 of 6 left', 'Lá D: 0 trên 6 rời đi'), detail: L('Active customers beyond their first months.', 'Khách hoạt động nhiều và đã qua những tháng đầu.') });

  t.phase(L('What it learned', 'Nó đã học được gì'));
  t.local('b', {
    status: 'error',
    title: L('No error left, and little reason to believe it', 'Không còn lỗi nào, và ít lý do để tin nó'),
    detail: L(
      'All 12 training rows are right. But leaves B and C are rules built on one person each: “quiet customers of more than 29 months stay”, “active newcomers leave”. Limits such as a **minimum of 3 rows per leaf** forbid this. The five quiet customers would then stay together and get the answer 0.8.',
      'Cả 12 dòng huấn luyện đều đúng. Nhưng lá B và C là những luật dựng trên đúng một người mỗi lá: “khách ít đăng nhập đã trên 29 tháng thì ở lại”, “khách mới hoạt động nhiều thì rời đi”. Những giới hạn như **ít nhất 3 dòng mỗi lá** sẽ cấm điều này. Khi đó năm khách ít đăng nhập ở chung một lá và nhận câu trả lời 0,8.',
    ),
  });
  t.phase(undefined);
  return t.build(
    { ok: true, code: 'grown', summary: say('Of 22 cuts the tree took the one that left the least impurity ({b} instead of {a}), then did the same on each side.', 'Trong 22 vị trí cắt, cây chọn vị trí để lại ít độ lẫn nhất ({b} thay vì {a}), rồi làm y như vậy ở mỗi nhánh.', { a: num(before, 3), b: num(logins.impurity, 3) }) },
    { cut: logins.threshold, before: Number(before.toFixed(4)), after: Number(logins.impurity.toFixed(4)) },
  );
}
