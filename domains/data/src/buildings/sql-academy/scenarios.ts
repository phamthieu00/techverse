import { L, same, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type Packet, type Trace, type TraceBuilder, type TraceLink, type TraceNode } from '@techverse/lab-engine';
import { and, columnsOf, countStar, CUSTOMERS, eq, gt, gte, groupBy, join, MARCH, orderBy, ORDERS, rowsPanel, scan, sum, where, type Row, type Truth } from './engine';

/**
 * Queries shown clause by clause in their logical order. Every row count and
 * every intermediate table is computed by the engine from the sample data.
 */

export const NODES: TraceNode[] = [
  { id: 'customers', kind: 'database', label: L('customers', 'customers'), caption: L(`${CUSTOMERS.length} rows`, `${CUSTOMERS.length} dòng`), position: { x: 0, y: 0 } },
  { id: 'orders', kind: 'database', label: L('orders', 'orders'), caption: L(`${ORDERS.length} rows`, `${ORDERS.length} dòng`), position: { x: 0, y: 200 } },
  { id: 'from', kind: 'stage', label: same('FROM · JOIN'), position: { x: 230, y: 100 } },
  { id: 'where', kind: 'stage', label: same('WHERE'), position: { x: 460, y: 100 } },
  { id: 'group', kind: 'stage', label: same('GROUP BY · HAVING'), position: { x: 690, y: 100 } },
  { id: 'select', kind: 'stage', label: same('SELECT · ORDER BY'), position: { x: 920, y: 100 } },
  { id: 'result', kind: 'client', label: L('Result', 'Kết quả'), position: { x: 1150, y: 100 } },
];

export const LINKS: TraceLink[] = [
  { id: 'customers-from', a: 'customers', b: 'from', logical: true },
  { id: 'orders-from', a: 'orders', b: 'from', logical: true },
  { id: 'from-where', a: 'from', b: 'where', logical: true },
  { id: 'where-group', a: 'where', b: 'group', logical: true },
  { id: 'group-select', a: 'group', b: 'select', logical: true },
  { id: 'select-result', a: 'select', b: 'result', logical: true },
];

const LANES = ['customers', 'orders', 'from', 'where', 'group', 'select', 'result'];

export function queryPacket(id: string, sql: string): Packet {
  return { id, summary: sql.replace(/\s+/g, ' '), tone: 'data', layers: [{ name: 'SQL', fields: [{ name: 'Statement', value: sql }] }] };
}

const rowsText = (n: number): LocalizedText => ({ en: `${n} ${n === 1 ? 'row' : 'rows'}`, vi: `${n} dòng` });

export const truthText = (value: Truth) => (value === null ? 'UNKNOWN' : value ? 'TRUE' : 'FALSE');

export function readTables(t: TraceBuilder, sql: string): void {
  t.phase(same('FROM'));
  t.hop('customers', 'from', {
    duration: 30,
    title: { en: `customers c: ${CUSTOMERS.length} rows`, vi: `customers c: ${CUSTOMERS.length} dòng` },
    detail: L('Logically, a query starts with FROM: the database first decides which rows exist at all. SELECT, though written first, runs almost last.', 'Về mặt logic, một câu query bắt đầu từ FROM: trước hết cơ sở dữ liệu xác định những dòng nào tồn tại. SELECT tuy được viết đầu tiên nhưng chạy gần như sau cùng.'),
    packet: queryPacket('query', sql),
  });
  t.hop('orders', 'from', {
    duration: 30,
    title: { en: `orders o: ${ORDERS.length} rows`, vi: `orders o: ${ORDERS.length} dòng` },
    detail: L('The second table of the join.', 'Bảng thứ hai của phép join.'),
  });
}

const JOINED_COLUMNS = ['c.name', 'c.city', 'o.order_id', 'o.status', 'o.amount', 'o.ordered_on'];
const ORDER_COLUMNS = columnsOf('o', ORDERS);
const sameCustomer = (l: Row, r: Row) => eq(r['o.customer_id'], l['c.customer_id']);

// --- Scenario 1: the logical order of a grouped query ------------------------------------

const REVENUE_SQL = `SELECT c.city, COUNT(*) AS orders, SUM(o.amount) AS revenue
FROM customers c
JOIN orders o ON o.customer_id = c.customer_id
WHERE o.status = 'paid'
GROUP BY c.city
HAVING SUM(o.amount) > 500000
ORDER BY revenue DESC;`;

export function logicalOrder(): Trace {
  const t = traceBuilder({ id: 'sql-logical-order', title: L('Paid revenue by city', 'Doanh thu đã thanh toán theo thành phố'), nodes: NODES, links: LINKS, lanes: LANES });
  readTables(t, REVENUE_SQL);
  const joined = join(scan('c', CUSTOMERS), scan('o', ORDERS), ORDER_COLUMNS, sameCustomer, 'inner');
  t.local('from', {
    duration: 40,
    title: { en: `JOIN: ${joined.length} rows`, vi: `JOIN: ${joined.length} dòng` },
    detail: L(
      'Each order is paired with the one customer it belongs to, so the join has one row per order. A customer with several orders now appears several times; Giang, who has none, disappears, because an inner join keeps only pairs that match.',
      'Mỗi đơn được ghép với đúng một khách hàng sở hữu nó, nên kết quả join có mỗi đơn một dòng. Một khách có nhiều đơn giờ xuất hiện nhiều lần; Giang không có đơn nào nên biến mất, vì inner join chỉ giữ những cặp khớp nhau.',
    ),
    state: [rowsPanel('joined', L('After FROM and JOIN', 'Sau FROM và JOIN'), JOINED_COLUMNS, joined)],
  });

  t.phase(same('WHERE'));
  const paid = where(joined, (row) => eq(row['o.status'], 'paid'));
  t.hop('from', 'where', { duration: 20, title: rowsText(joined.length), detail: L('The joined rows move on to WHERE.', 'Các dòng đã join đi tiếp sang WHERE.') });
  t.local('where', {
    duration: 30,
    title: { en: `WHERE o.status = 'paid': ${paid.length} rows`, vi: `WHERE o.status = 'paid': ${paid.length} dòng` },
    detail: {
      en: `WHERE filters individual rows before any grouping, so it cannot use SUM or COUNT. ${joined.length - paid.length} cancelled order is removed.`,
      vi: `WHERE lọc từng dòng riêng lẻ trước khi gom nhóm, nên nó không dùng được SUM hay COUNT. ${joined.length - paid.length} đơn đã huỷ bị loại.`,
    },
    state: [rowsPanel('paid', L('After WHERE', 'Sau WHERE'), JOINED_COLUMNS, paid)],
  });

  t.phase(same('GROUP BY · HAVING'));
  const grouped = groupBy(paid, ['c.city'], { orders: countStar, revenue: sum('o.amount') });
  t.hop('where', 'group', { duration: 20, title: rowsText(paid.length), detail: L('The surviving rows are handed to GROUP BY.', 'Các dòng còn lại được chuyển cho GROUP BY.') });
  t.local('group', {
    duration: 40,
    title: { en: `GROUP BY c.city: ${grouped.length} groups`, vi: `GROUP BY c.city: ${grouped.length} nhóm` },
    detail: L(
      'Rows with the same city collapse into one output row, and the aggregates are computed per group. From here on, only the grouping columns and aggregates exist; o.order_id no longer means anything.',
      'Những dòng cùng thành phố gộp lại thành một dòng đầu ra, và các hàm tổng hợp được tính cho từng nhóm. Từ đây chỉ còn các cột gom nhóm và giá trị tổng hợp; o.order_id không còn ý nghĩa gì nữa.',
    ),
    state: [rowsPanel('grouped', L('After GROUP BY', 'Sau GROUP BY'), ['c.city', 'orders', 'revenue'], grouped)],
  });
  const kept = where(grouped, (row) => gt(row.revenue, 500000));
  t.local('group', {
    duration: 30,
    title: { en: `HAVING SUM(o.amount) > 500000: ${kept.length} groups`, vi: `HAVING SUM(o.amount) > 500000: ${kept.length} nhóm` },
    detail: L('HAVING is a WHERE for groups: it runs after the aggregates exist, so it can filter on them.', 'HAVING là WHERE dành cho nhóm: nó chạy sau khi đã có giá trị tổng hợp, nên lọc được theo chúng.'),
    state: [rowsPanel('having', L('After HAVING', 'Sau HAVING'), ['c.city', 'orders', 'revenue'], kept)],
  });

  t.phase(same('SELECT · ORDER BY'));
  const ordered = orderBy(kept, 'revenue', 'desc');
  t.hop('group', 'select', { duration: 20, title: rowsText(kept.length), detail: L('The groups reach SELECT.', 'Các nhóm tới SELECT.') });
  t.local('select', {
    duration: 30,
    title: L('SELECT, then ORDER BY revenue DESC', 'SELECT, rồi ORDER BY revenue DESC'),
    detail: L(
      'SELECT computes the output columns and gives them their aliases. ORDER BY runs after SELECT, which is why it, and only it, may use the alias revenue.',
      'SELECT tính các cột đầu ra và đặt alias cho chúng. ORDER BY chạy sau SELECT, nên chỉ nó mới dùng được alias revenue.',
    ),
    state: [rowsPanel('result', L('Result', 'Kết quả'), ['c.city', 'orders', 'revenue'], ordered)],
  });
  t.hop('select', 'result', { status: 'success', duration: 20, title: rowsText(ordered.length), detail: L('The client receives the final rows.', 'Client nhận các dòng cuối cùng.') });
  return t.build(
    {
      ok: true,
      code: 'grouped',
      summary: {
        en: `${ORDERS.length} orders → ${joined.length} joined → ${paid.length} paid → ${grouped.length} groups → ${kept.length} after HAVING.`,
        vi: `${ORDERS.length} đơn → ${joined.length} dòng sau join → ${paid.length} đơn đã thanh toán → ${grouped.length} nhóm → ${kept.length} nhóm sau HAVING.`,
      },
    },
    { joined: joined.length, paid: paid.length, groups: grouped.length, kept: kept.length },
  );
}

// --- Scenarios 2 and 3: LEFT JOIN with the filter in WHERE or in ON ----------------------

export function leftJoin(placement: 'where' | 'on'): Trace {
  const sql =
    placement === 'where'
      ? `SELECT c.name, o.order_id, o.ordered_on
FROM customers c
LEFT JOIN orders o ON o.customer_id = c.customer_id
WHERE o.ordered_on >= '${MARCH}';`
      : `SELECT c.name, o.order_id, o.ordered_on
FROM customers c
LEFT JOIN orders o ON o.customer_id = c.customer_id
                  AND o.ordered_on >= '${MARCH}';`;
  const t = traceBuilder({
    id: `sql-left-join-${placement}`,
    title: placement === 'where' ? L('LEFT JOIN, filtered in WHERE', 'LEFT JOIN, lọc ở WHERE') : L('LEFT JOIN, filtered in ON', 'LEFT JOIN, lọc ở ON'),
    nodes: NODES,
    links: LINKS,
    lanes: LANES,
  });
  readTables(t, sql);
  const inMarch = (row: Row) => gte(row['o.ordered_on'], MARCH);
  const joined = join(scan('c', CUSTOMERS), scan('o', ORDERS), ORDER_COLUMNS, (l, r) => (placement === 'on' ? and(sameCustomer(l, r), inMarch(r)) : sameCustomer(l, r)), 'left');
  const columns = ['c.name', 'o.order_id', 'o.ordered_on'];
  const padded = joined.filter((row) => row['o.order_id'] === null).map((row) => String(row['c.name']));
  t.local('from', {
    duration: 40,
    title: { en: `LEFT JOIN: ${joined.length} rows`, vi: `LEFT JOIN: ${joined.length} dòng` },
    detail:
      placement === 'where'
        ? { en: `Every customer is kept. ${padded.join(' and ')} matched no order, so each gets one row with NULL in every orders column.`, vi: `Mọi khách hàng đều được giữ. ${padded.join(' và ')} không khớp đơn nào, nên mỗi người có một dòng với NULL ở mọi cột của orders.` }
        : { en: `The date test is now part of the match. Orders from February simply do not match, so ${padded.join(', ')} get a NULL-padded row instead of losing their place.`, vi: `Điều kiện ngày giờ là một phần của phép so khớp. Đơn tháng 2 đơn giản là không khớp, nên ${padded.join(', ')} nhận một dòng đệm NULL thay vì mất chỗ.` },
    state: [rowsPanel('joined', L('After LEFT JOIN', 'Sau LEFT JOIN'), columns, joined)],
  });

  t.phase(same('WHERE'));
  t.hop('from', 'where', { duration: 20, title: rowsText(joined.length), detail: L('The joined rows move on to WHERE.', 'Các dòng đã join đi tiếp sang WHERE.') });
  const filtered = placement === 'where' ? where(joined, inMarch) : joined;
  if (placement === 'where') {
    t.local('where', {
      status: 'error',
      duration: 40,
      title: { en: `WHERE o.ordered_on >= '${MARCH}': ${filtered.length} rows`, vi: `WHERE o.ordered_on >= '${MARCH}': ${filtered.length} dòng` },
      detail: L(
        'For the NULL-padded rows the comparison is NULL >= a date, which is UNKNOWN, not FALSE and not TRUE. WHERE keeps only TRUE, so the rows the LEFT JOIN worked to keep are thrown away. A filter on the right-hand table in WHERE turns a LEFT JOIN back into an inner join.',
        'Với những dòng đệm NULL, phép so sánh là NULL >= một ngày, cho ra UNKNOWN: không phải FALSE, cũng chẳng phải TRUE. WHERE chỉ giữ TRUE, nên chính những dòng LEFT JOIN đã cất công giữ lại bị vứt bỏ. Đặt điều kiện trên bảng bên phải vào WHERE sẽ biến LEFT JOIN trở lại thành inner join.',
      ),
      state: [
        {
          id: 'truth',
          nodeId: 'where',
          title: L('The condition, row by row', 'Điều kiện, xét từng dòng'),
          columns: ['c.name', 'o.order_id', 'o.ordered_on', `>= '${MARCH}'`],
          rows: joined.map((row) => [String(row['c.name']), row['o.order_id'] === null ? 'NULL' : String(row['o.order_id']), row['o.ordered_on'] === null ? 'NULL' : String(row['o.ordered_on']), truthText(inMarch(row))]),
        },
      ],
    });
  } else {
    t.local('where', { duration: 10, title: L('No WHERE clause', 'Không có mệnh đề WHERE'), detail: L('Every joined row passes through.', 'Mọi dòng đã join đều đi qua.') });
  }

  t.phase(same('SELECT'));
  t.hop('where', 'group', { duration: 10, title: L('No GROUP BY', 'Không có GROUP BY'), detail: L('Rows pass through unchanged.', 'Các dòng đi qua nguyên vẹn.') });
  t.hop('group', 'select', { duration: 20, title: rowsText(filtered.length), detail: L('SELECT keeps three columns.', 'SELECT giữ lại ba cột.') });
  const names = [...new Set(filtered.map((row) => String(row['c.name'])))];
  const missing = CUSTOMERS.map((customer) => customer.name).filter((name) => !names.includes(name));
  const ok = missing.length === 0;
  t.hop('select', 'result', {
    status: ok ? 'success' : 'error',
    duration: 20,
    title: { en: `${filtered.length} rows, ${names.length} of ${CUSTOMERS.length} customers`, vi: `${filtered.length} dòng, ${names.length} trên ${CUSTOMERS.length} khách hàng` },
    detail: ok
      ? L('Every customer is listed; those without a March order show NULL.', 'Mọi khách hàng đều được liệt kê; ai không có đơn tháng 3 thì hiện NULL.')
      : { en: `${missing.join(' and ')} vanished from a query that says LEFT JOIN.`, vi: `${missing.join(' và ')} biến mất khỏi một câu query ghi rõ LEFT JOIN.` },
    state: [rowsPanel('result', L('Result', 'Kết quả'), columns, filtered)],
  });
  return t.build(
    {
      ok,
      code: ok ? 'all-customers' : 'customers-lost',
      summary: ok
        ? { en: `All ${CUSTOMERS.length} customers kept: ${filtered.length} rows.`, vi: `Giữ đủ ${CUSTOMERS.length} khách hàng: ${filtered.length} dòng.` }
        : { en: `Lost ${missing.join(' and ')}: the WHERE condition was UNKNOWN for their NULL rows.`, vi: `Mất ${missing.join(' và ')}: điều kiện WHERE cho ra UNKNOWN trên các dòng NULL của họ.` },
    },
    { rows: filtered.length, customers: names.length },
  );
}
