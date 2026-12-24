import { L, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type ChallengeDefinition, type Trace, type TraceLink, type TraceNode } from '@techverse/lab-engine';
import { psql, vnd } from '../../sim/table';
import {
  and,
  asValues,
  columnsOf,
  count,
  countDistinct,
  CUSTOMERS,
  eq,
  gte,
  groupBy,
  join,
  MARCH,
  orderBy,
  ORDERS,
  rowsPanel,
  scan,
  SHIPMENTS,
  sum,
  sumDistinct,
  where,
  type Row,
} from './engine';

/**
 * A per-customer report joins orders to shipments to count packages, and
 * SUM(o.amount) then adds each order once per package. Every candidate fix is
 * a real rewrite of the query, executed by the engine.
 */

type Variant = 'broken' | 'select-distinct' | 'sum-distinct' | 'left-join' | 'count-distinct' | 'pre-aggregate';

const WHERE_SQL = `WHERE o.status = 'paid' AND o.ordered_on >= '${MARCH}'`;

const SQL: Record<Variant, string> = {
  broken: `SELECT c.name, SUM(o.amount) AS revenue, COUNT(s.shipment_id) AS packages
FROM customers c
JOIN orders o    ON o.customer_id = c.customer_id
JOIN shipments s ON s.order_id = o.order_id
${WHERE_SQL}
GROUP BY c.name
ORDER BY c.name;`,
  'select-distinct': `SELECT DISTINCT c.name, SUM(o.amount) AS revenue, COUNT(s.shipment_id) AS packages
FROM customers c
JOIN orders o    ON o.customer_id = c.customer_id
JOIN shipments s ON s.order_id = o.order_id
${WHERE_SQL}
GROUP BY c.name
ORDER BY c.name;`,
  'sum-distinct': `SELECT c.name, SUM(DISTINCT o.amount) AS revenue, COUNT(s.shipment_id) AS packages
FROM customers c
JOIN orders o    ON o.customer_id = c.customer_id
JOIN shipments s ON s.order_id = o.order_id
${WHERE_SQL}
GROUP BY c.name
ORDER BY c.name;`,
  'left-join': `SELECT c.name, SUM(o.amount) AS revenue, COUNT(s.shipment_id) AS packages
FROM customers c
JOIN orders o         ON o.customer_id = c.customer_id
LEFT JOIN shipments s ON s.order_id = o.order_id
${WHERE_SQL}
GROUP BY c.name
ORDER BY c.name;`,
  'count-distinct': `SELECT c.name, SUM(o.amount) AS revenue, COUNT(DISTINCT s.shipment_id) AS packages
FROM customers c
JOIN orders o    ON o.customer_id = c.customer_id
JOIN shipments s ON s.order_id = o.order_id
${WHERE_SQL}
GROUP BY c.name
ORDER BY c.name;`,
  'pre-aggregate': `WITH pkg AS (
  SELECT order_id, COUNT(*) AS packages
  FROM shipments
  GROUP BY order_id
)
SELECT c.name, SUM(o.amount) AS revenue, SUM(p.packages) AS packages
FROM customers c
JOIN orders o ON o.customer_id = c.customer_id
JOIN pkg p    ON p.order_id = o.order_id
${WHERE_SQL}
GROUP BY c.name
ORDER BY c.name;`,
};

const NODES: TraceNode[] = [
  { id: 'customers', kind: 'database', label: L('customers', 'customers'), position: { x: 0, y: 0 } },
  { id: 'orders', kind: 'database', label: L('orders', 'orders'), position: { x: 0, y: 150 } },
  { id: 'shipments', kind: 'database', label: L('shipments', 'shipments'), position: { x: 0, y: 300 } },
  { id: 'from', kind: 'stage', label: L('FROM · JOIN', 'FROM · JOIN'), position: { x: 240, y: 150 } },
  { id: 'where', kind: 'stage', label: L('WHERE', 'WHERE'), position: { x: 480, y: 150 } },
  { id: 'group', kind: 'stage', label: L('GROUP BY', 'GROUP BY'), position: { x: 720, y: 150 } },
  { id: 'report', kind: 'client', label: L('Customer report', 'Báo cáo khách hàng'), position: { x: 960, y: 150 } },
];

const LINKS: TraceLink[] = [
  { id: 'customers-from', a: 'customers', b: 'from', logical: true },
  { id: 'orders-from', a: 'orders', b: 'from', logical: true },
  { id: 'shipments-from', a: 'shipments', b: 'from', logical: true },
  { id: 'from-where', a: 'from', b: 'where', logical: true },
  { id: 'where-group', a: 'where', b: 'group', logical: true },
  { id: 'group-report', a: 'group', b: 'report', logical: true },
];

const isTarget = (row: Row) => and(eq(row['o.status'], 'paid'), gte(row['o.ordered_on'], MARCH));

/** The rows entering GROUP BY for a variant. */
function joinedRows(variant: Variant): Row[] {
  const withOrders = join(scan('c', CUSTOMERS), scan('o', ORDERS), columnsOf('o', ORDERS), (l, r) => eq(r['o.customer_id'], l['c.customer_id']), 'inner');
  if (variant === 'pre-aggregate') {
    const pkg = groupBy(scan('p', SHIPMENTS), ['p.order_id'], { 'p.packages': count('p.shipment_id') });
    return where(join(withOrders, pkg, ['p.order_id', 'p.packages'], (l, r) => eq(r['p.order_id'], l['o.order_id']), 'inner'), isTarget);
  }
  const kind = variant === 'left-join' ? 'left' : 'inner';
  return where(join(withOrders, scan('s', SHIPMENTS), columnsOf('s', SHIPMENTS), (l, r) => eq(r['s.order_id'], l['o.order_id']), kind), isTarget);
}

export function report(variant: Variant): Row[] {
  const rows = joinedRows(variant);
  const revenue = variant === 'sum-distinct' ? sumDistinct('o.amount') : sum('o.amount');
  const packages = variant === 'pre-aggregate' ? sum('p.packages') : variant === 'count-distinct' ? countDistinct('s.shipment_id') : count('s.shipment_id');
  const grouped = orderBy(groupBy(rows, ['c.name'], { revenue, packages }), 'c.name');
  if (variant !== 'select-distinct') return grouped;
  // DISTINCT runs on the output rows, after GROUP BY.
  return grouped.filter((row, index) => grouped.findIndex((other) => JSON.stringify(other) === JSON.stringify(row)) === index);
}

/** What finance booked and what the warehouse shipped, computed from the base tables directly. */
export function truth(): Row[] {
  const target = ORDERS.filter((order) => order.status === 'paid' && order.ordered_on >= MARCH);
  return CUSTOMERS.filter((customer) => target.some((order) => order.customer_id === customer.customer_id))
    .map((customer) => {
      const mine = target.filter((order) => order.customer_id === customer.customer_id);
      return {
        'c.name': customer.name,
        revenue: mine.reduce((total, order) => total + order.amount, 0),
        packages: SHIPMENTS.filter((shipment) => mine.some((order) => order.order_id === shipment.order_id)).length,
      };
    })
    .sort((a, b) => (a['c.name'] < b['c.name'] ? -1 : 1));
}

const REPORT_COLUMNS = ['c.name', 'revenue', 'packages'];

function simulate(variant: Variant): Trace {
  const t = traceBuilder({ id: `fan-out-${variant}`, title: L('Revenue and packages per customer, March', 'Doanh thu và số kiện theo khách hàng, tháng 3'), nodes: NODES, links: LINKS });
  const target = ORDERS.filter((order) => order.status === 'paid' && order.ordered_on >= MARCH);
  t.phase(L('Read', 'Đọc'));
  t.hop('orders', 'from', {
    duration: 30,
    title: { en: `orders: ${target.length} paid in March`, vi: `orders: ${target.length} đơn đã thanh toán trong tháng 3` },
    detail: L('One row per order. order_id is the primary key.', 'Mỗi đơn một dòng. order_id là khoá chính.'),
    packet: { id: 'query', summary: SQL[variant].replace(/\s+/g, ' '), tone: 'data', layers: [{ name: 'SQL', fields: [{ name: 'Statement', value: SQL[variant] }] }] },
  });
  t.hop('shipments', 'from', {
    duration: 30,
    title: variant === 'pre-aggregate' ? L('pkg: one row per order', 'pkg: mỗi đơn một dòng') : { en: `shipments: ${SHIPMENTS.length} rows`, vi: `shipments: ${SHIPMENTS.length} dòng` },
    detail: variant === 'pre-aggregate'
      ? L('The CTE counts packages per order first, so it has exactly one row per order_id.', 'CTE đếm số kiện theo từng đơn trước, nên nó có đúng một dòng cho mỗi order_id.')
      : L('One row per package. An order can have several.', 'Mỗi kiện hàng một dòng. Một đơn có thể có nhiều kiện.'),
  });
  t.hop('customers', 'from', { duration: 30, title: { en: `customers: ${CUSTOMERS.length} rows`, vi: `customers: ${CUSTOMERS.length} dòng` }, detail: L('One row per customer.', 'Mỗi khách hàng một dòng.') });
  const rows = joinedRows(variant);
  const shown = variant === 'pre-aggregate' ? ['c.name', 'o.order_id', 'o.amount', 'p.packages'] : ['c.name', 'o.order_id', 'o.amount', 's.shipment_id'];
  t.phase(L('Join and filter', 'Join và lọc'));
  t.local('from', {
    duration: 40,
    title: { en: `${rows.length} rows for ${target.length} orders`, vi: `${rows.length} dòng cho ${target.length} đơn` },
    detail: L('The rows that survive the joins and the WHERE clause, as GROUP BY will see them.', 'Những dòng còn lại sau các phép join và mệnh đề WHERE, đúng như GROUP BY sẽ thấy.'),
    state: [rowsPanel('joined', L('Rows entering GROUP BY', 'Các dòng đi vào GROUP BY'), shown, rows)],
  });
  t.hop('from', 'where', { duration: 20, title: { en: `${rows.length} rows`, vi: `${rows.length} dòng` }, detail: L('Paid orders from March only.', 'Chỉ các đơn đã thanh toán trong tháng 3.') });
  t.hop('where', 'group', { duration: 20, title: L('GROUP BY c.name', 'GROUP BY c.name'), detail: L('One output row per customer.', 'Mỗi khách hàng một dòng đầu ra.') });
  const result = report(variant);
  const expected = truth();
  const ok = JSON.stringify(asValues(result, REPORT_COLUMNS)) === JSON.stringify(asValues(expected, REPORT_COLUMNS));
  const total = result.reduce((sumSoFar, row) => sumSoFar + Number(row.revenue ?? 0), 0);
  const booked = expected.reduce((sumSoFar, row) => sumSoFar + Number(row.revenue ?? 0), 0);
  t.hop('group', 'report', {
    status: ok ? 'success' : 'error',
    duration: 30,
    title: { en: `Report total ${vnd(total)} VND`, vi: `Tổng báo cáo ${vnd(total)} VND` },
    detail: { en: `Finance booked ${vnd(booked)} VND of paid March revenue.`, vi: `Kế toán ghi sổ ${vnd(booked)} VND doanh thu đã thanh toán trong tháng 3.` },
    state: [
      rowsPanel('report', L('The report', 'Báo cáo'), REPORT_COLUMNS, result),
      rowsPanel('truth', L('Finance and the warehouse', 'Kế toán và kho vận'), REPORT_COLUMNS, expected),
    ],
  });
  return t.build(
    {
      ok,
      code: ok ? 'reconciled' : 'mismatch',
      summary: ok
        ? { en: `Every customer’s revenue and package count matches: ${vnd(total)} VND in total.`, vi: `Doanh thu và số kiện của từng khách hàng đều khớp: tổng cộng ${vnd(total)} VND.` }
        : { en: `The report says ${vnd(total)} VND; finance booked ${vnd(booked)} VND.`, vi: `Báo cáo ghi ${vnd(total)} VND; kế toán ghi sổ ${vnd(booked)} VND.` },
    },
    { total, booked, joinedRows: rows.length },
  );
}

const FEEDBACK: Record<string, LocalizedText> = {
  'select-distinct': L(
    'Nothing changed. DISTINCT runs on the output rows, after GROUP BY has already added up the repeated amounts, and the output rows are already distinct.',
    'Không có gì thay đổi. DISTINCT chạy trên các dòng đầu ra, sau khi GROUP BY đã cộng xong những giá trị bị lặp, và các dòng đầu ra vốn đã khác nhau.',
  ),
  'sum-distinct': L(
    'An is right now, but Bình dropped to half: orders 104 and 105 both cost 420,000, and SUM(DISTINCT) adds equal values only once. DISTINCT removes repeated values, not repeated orders.',
    'An giờ đã đúng, nhưng Bình lại tụt còn một nửa: đơn 104 và 105 đều có giá 420.000, và SUM(DISTINCT) chỉ cộng một lần các giá trị bằng nhau. DISTINCT loại bỏ giá trị lặp, chứ không loại bỏ đơn lặp.',
  ),
  'left-join': L(
    'Same numbers. A LEFT JOIN only differs for orders with no shipment at all, and every paid March order has at least one. The extra rows come from orders with several shipments.',
    'Vẫn những con số cũ. LEFT JOIN chỉ khác ở những đơn không có kiện hàng nào, mà đơn đã thanh toán nào trong tháng 3 cũng có ít nhất một kiện. Các dòng thừa đến từ những đơn có nhiều kiện.',
  ),
  'count-distinct': L(
    'packages was already right: each shipment_id appears once after the join. revenue is still inflated, because the amount, not the shipment, is what gets repeated.',
    'packages vốn đã đúng: mỗi shipment_id chỉ xuất hiện một lần sau phép join. revenue vẫn bị thổi phồng, vì thứ bị lặp lại là amount chứ không phải shipment.',
  ),
  'pre-aggregate': L(
    'The CTE reduces shipments to one row per order before the join, so each order, and its amount, enters GROUP BY exactly once. Revenue and packages both reconcile.',
    'CTE thu gọn shipments về mỗi đơn một dòng trước khi join, nên mỗi đơn, cùng với amount của nó, đi vào GROUP BY đúng một lần. Cả doanh thu lẫn số kiện đều khớp.',
  ),
};

/** psql prints column names without their table alias. */
const resultSet = (columns: string[], rows: Row[]) => psql(columns.map((column) => column.replace(/^[a-z]+\./, '')), asValues(rows, columns));

export const fanOutChallenge: ChallengeDefinition = {
  brief: L(
    'The monthly customer report puts March revenue far above what finance booked for paid March orders, and the gap is bigger for some customers than for others. The orders table has been checked: no order appears twice.',
    'Báo cáo khách hàng hằng tháng cho doanh thu tháng 3 cao hơn hẳn số kế toán ghi sổ cho các đơn đã thanh toán trong tháng 3, và mức chênh ở mỗi khách hàng mỗi khác. Bảng orders đã được kiểm tra: không đơn nào xuất hiện hai lần.',
  ),
  objective: L('Each customer’s revenue matches finance, and the package counts stay right.', 'Doanh thu của từng khách hàng khớp với kế toán, và số kiện hàng vẫn đúng.'),
  symptom: () => simulate('broken'),
  diagnostics: [
    { id: 'report', label: L('Run the report', 'Chạy báo cáo'), command: SQL.broken, run: () => resultSet(REPORT_COLUMNS, report('broken')) },
    {
      id: 'ledger',
      label: L('Finance’s numbers, from orders alone', 'Số liệu của kế toán, chỉ từ bảng orders'),
      command: `SELECT c.name, SUM(o.amount) AS revenue FROM customers c JOIN orders o ON o.customer_id = c.customer_id ${WHERE_SQL} GROUP BY c.name ORDER BY c.name;`,
      run: () => resultSet(['c.name', 'revenue'], truth()),
    },
    {
      id: 'orders-unique',
      label: L('Is any order duplicated?', 'Có đơn nào bị trùng không?'),
      command: 'SELECT COUNT(*) AS rows, COUNT(DISTINCT order_id) AS orders FROM orders;',
      run: () => psql(['rows', 'orders'], [[ORDERS.length, new Set(ORDERS.map((order) => order.order_id)).size]]),
    },
    {
      id: 'joined',
      label: L('The rows before GROUP BY', 'Các dòng trước GROUP BY'),
      command: `SELECT c.name, o.order_id, o.amount, s.shipment_id FROM customers c JOIN orders o ON o.customer_id = c.customer_id JOIN shipments s ON s.order_id = o.order_id ${WHERE_SQL} ORDER BY o.order_id, s.shipment_id;`,
      run: () => resultSet(['c.name', 'o.order_id', 'o.amount', 's.shipment_id'], orderBy(joinedRows('broken'), 'o.order_id')),
    },
  ],
  fixes: [
    { id: 'select-distinct', label: L('Change SELECT to SELECT DISTINCT', 'Đổi SELECT thành SELECT DISTINCT') },
    { id: 'sum-distinct', label: L('Use SUM(DISTINCT o.amount)', 'Dùng SUM(DISTINCT o.amount)') },
    { id: 'left-join', label: L('Make the shipments join a LEFT JOIN', 'Đổi phép join với shipments thành LEFT JOIN') },
    { id: 'count-distinct', label: L('Use COUNT(DISTINCT s.shipment_id)', 'Dùng COUNT(DISTINCT s.shipment_id)') },
    { id: 'pre-aggregate', label: L('Count packages per order in a CTE first, then join that', 'Đếm số kiện theo từng đơn trong một CTE trước, rồi join với nó') },
  ],
  attempt(fixId) {
    const variant = (fixId in FEEDBACK ? fixId : 'broken') as Variant;
    const trace = simulate(variant);
    return { solved: trace.outcome.ok, trace, feedback: FEEDBACK[fixId] ?? L('Nothing changed.', 'Không có gì thay đổi.') };
  },
  hints: [
    L(
      'The orders table is clean, yet the report adds up to more than the orders. Somewhere between FROM and GROUP BY there are more rows than orders.',
      'Bảng orders sạch, vậy mà báo cáo cộng ra nhiều hơn tổng các đơn. Đâu đó giữa FROM và GROUP BY đang có nhiều dòng hơn số đơn.',
    ),
    L(
      'Look at the rows before GROUP BY. Which orders appear more than once, and what do they have that the others do not?',
      'Hãy nhìn các dòng trước GROUP BY. Những đơn nào xuất hiện nhiều hơn một lần, và chúng có gì mà các đơn khác không có?',
    ),
    L(
      'Joining a one-to-many table repeats every column of the “one” side. Make the shipments side one row per order before it meets orders.',
      'Join với một bảng một-nhiều sẽ lặp lại mọi cột của phía “một”. Hãy đưa phía shipments về mỗi đơn một dòng trước khi nó gặp orders.',
    ),
  ],
  solution: L(
    'shipments has one row per package, and a large order ships in several. Joining it to orders produces one row per package, and every column from orders, amount included, is copied onto each of them. SUM(o.amount) then counts order 102 twice and order 105 three times. This is called fan-out, and it never raises an error. DISTINCT tricks do not fix it: SELECT DISTINCT acts after the sum, and SUM(DISTINCT) also merges different orders that happen to cost the same, as Bình’s two 420,000 orders show. The fix is to aggregate the many side to the grain of the other side first, here one row per order, and then join. A quick guard for any report: compare COUNT(*) after the joins with COUNT(DISTINCT key) of the table whose numbers you sum.',
    'Bảng shipments có mỗi kiện hàng một dòng, và một đơn lớn được giao thành nhiều kiện. Join nó với orders sinh ra mỗi kiện một dòng, và mọi cột của orders, kể cả amount, bị chép lên từng dòng đó. Thế là SUM(o.amount) cộng đơn 102 hai lần và đơn 105 ba lần. Hiện tượng này gọi là fan-out, và nó không bao giờ báo lỗi. Các mẹo DISTINCT không sửa được: SELECT DISTINCT tác động sau khi đã cộng xong, còn SUM(DISTINCT) gộp luôn cả những đơn khác nhau nhưng tình cờ cùng giá, như hai đơn 420.000 của Bình. Cách sửa là tổng hợp phía “nhiều” về đúng độ chi tiết (grain) của phía kia trước, ở đây là mỗi đơn một dòng, rồi mới join. Một phép kiểm tra nhanh cho mọi báo cáo: so COUNT(*) sau các phép join với COUNT(DISTINCT khoá) của bảng có cột số mà bạn đang cộng.',
  ),
};
