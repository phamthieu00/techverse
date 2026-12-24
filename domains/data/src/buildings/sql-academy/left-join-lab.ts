import { L, same } from '@techverse/i18n';
import { traceBuilder, type LabCheckResult, type LabConfig, type LabDefinition, type Trace } from '@techverse/lab-engine';
import { and, columnsOf, count, countStar, CUSTOMERS, eq, gte, groupBy, join, MARCH, orderBy, ORDERS, rowsPanel, scan, where, type Row } from './engine';
import { LINKS, NODES, readTables } from './scenarios';

/**
 * "Every customer with the number of orders they placed in March, zero
 * included." Three independent choices decide whether the answer is right:
 * the join type, where the date filter goes, and what is counted.
 */

export type JoinKind = 'inner' | 'left';
export type FilterPlace = 'on' | 'where' | 'none';
export type CountKind = 'star' | 'column';

export function labSql(kind: JoinKind, filter: FilterPlace, counted: CountKind): string {
  const joinLine = `${kind === 'left' ? 'LEFT JOIN' : 'JOIN'} orders o ON o.customer_id = c.customer_id`;
  return [
    `SELECT c.name, ${counted === 'star' ? 'COUNT(*)' : 'COUNT(o.order_id)'} AS march_orders`,
    'FROM customers c',
    filter === 'on' ? `${joinLine}\n${' '.repeat(joinLine.indexOf('o.customer_id'))}AND o.ordered_on >= '${MARCH}'` : joinLine,
    ...(filter === 'where' ? [`WHERE o.ordered_on >= '${MARCH}'`] : []),
    'GROUP BY c.customer_id, c.name',
    'ORDER BY c.customer_id;',
  ].join('\n');
}

/** What the answer must be, computed straight from the data rather than through SQL. */
export function expectedCounts(): Record<number, number> {
  return Object.fromEntries(CUSTOMERS.map((customer) => [customer.customer_id, ORDERS.filter((order) => order.customer_id === customer.customer_id && order.ordered_on >= MARCH).length]));
}

export function runMarchQuery(kind: JoinKind, filter: FilterPlace, counted: CountKind): Trace {
  const sql = labSql(kind, filter, counted);
  const t = traceBuilder({ id: `left-join-lab-${kind}-${filter}-${counted}`, title: L('March orders per customer', 'Số đơn tháng 3 của từng khách hàng'), nodes: NODES, links: LINKS });
  readTables(t, sql);
  const inMarch = (row: Row) => gte(row['o.ordered_on'], MARCH);
  const joined = join(scan('c', CUSTOMERS), scan('o', ORDERS), columnsOf('o', ORDERS), (l, r) => {
    const sameCustomer = eq(r['o.customer_id'], l['c.customer_id']);
    return filter === 'on' ? and(sameCustomer, inMarch(r)) : sameCustomer;
  }, kind);
  const joinedColumns = ['c.customer_id', 'c.name', 'o.order_id', 'o.ordered_on'];
  t.local('from', {
    duration: 40,
    title: { en: `${kind === 'left' ? 'LEFT JOIN' : 'JOIN'}: ${joined.length} rows`, vi: `${kind === 'left' ? 'LEFT JOIN' : 'JOIN'}: ${joined.length} dòng` },
    detail: kind === 'left'
      ? L('Customers without a matching order are kept once, with NULL in every orders column.', 'Khách hàng không khớp đơn nào vẫn được giữ một dòng, với NULL ở mọi cột của orders.')
      : L('Only customer–order pairs that match are kept.', 'Chỉ giữ những cặp khách hàng–đơn hàng khớp nhau.'),
    state: [rowsPanel('joined', L('After the join', 'Sau phép join'), joinedColumns, joined)],
  });
  t.hop('from', 'where', { duration: 20, title: { en: `${joined.length} rows`, vi: `${joined.length} dòng` }, detail: L('The joined rows reach WHERE.', 'Các dòng đã join tới WHERE.') });
  const filtered = filter === 'where' ? where(joined, inMarch) : joined;
  t.local('where', {
    duration: 30,
    title: filter === 'where' ? { en: `WHERE: ${filtered.length} rows left`, vi: `WHERE: còn ${filtered.length} dòng` } : L('No WHERE clause', 'Không có mệnh đề WHERE'),
    detail: filter === 'where'
      ? { en: `${joined.length - filtered.length} rows were FALSE or UNKNOWN and are gone.`, vi: `${joined.length - filtered.length} dòng cho ra FALSE hoặc UNKNOWN và đã bị loại.` }
      : L('Every joined row passes through.', 'Mọi dòng đã join đều đi qua.'),
    ...(filter === 'where' ? { state: [rowsPanel('filtered', L('After WHERE', 'Sau WHERE'), joinedColumns, filtered)] } : {}),
  });
  t.hop('where', 'group', { duration: 20, title: { en: `${filtered.length} rows`, vi: `${filtered.length} dòng` }, detail: L('The rows are grouped per customer.', 'Các dòng được gom nhóm theo khách hàng.') });
  const grouped = orderBy(groupBy(filtered, ['c.customer_id', 'c.name'], { march_orders: counted === 'star' ? countStar : count('o.order_id') }), 'c.customer_id');
  t.local('group', {
    duration: 30,
    title: { en: `GROUP BY: ${grouped.length} groups`, vi: `GROUP BY: ${grouped.length} nhóm` },
    detail: counted === 'star'
      ? L('COUNT(*) counts rows in each group, whatever they contain, a NULL-padded row included.', 'COUNT(*) đếm số dòng trong mỗi nhóm, bất kể nội dung, kể cả dòng đệm NULL.')
      : L('COUNT(o.order_id) counts only the rows where o.order_id is not NULL.', 'COUNT(o.order_id) chỉ đếm những dòng có o.order_id khác NULL.'),
  });
  t.hop('group', 'select', { duration: 20, title: { en: `${grouped.length} rows`, vi: `${grouped.length} dòng` }, detail: L('SELECT keeps the name and the count.', 'SELECT giữ lại tên và số đếm.') });

  const expected = expectedCounts();
  const facts: Record<string, number> = { rows: grouped.length };
  for (const customer of CUSTOMERS) {
    const row = grouped.find((candidate) => candidate['c.customer_id'] === customer.customer_id);
    facts[`count_${customer.customer_id}`] = row ? Number(row.march_orders) : -1;
  }
  const ok = CUSTOMERS.every((customer) => facts[`count_${customer.customer_id}`] === expected[customer.customer_id]);
  t.hop('select', 'result', {
    status: ok ? 'success' : 'error',
    duration: 20,
    title: { en: `${grouped.length} rows`, vi: `${grouped.length} dòng` },
    detail: ok ? L('Every customer, with the right count.', 'Đủ mọi khách hàng, với số đếm đúng.') : L('Compare each row with the orders table.', 'Hãy so từng dòng với bảng orders.'),
    state: [rowsPanel('result', L('Result', 'Kết quả'), ['c.name', 'march_orders'], grouped)],
  });
  const text = (lang: 'en' | 'vi') =>
    CUSTOMERS.map((customer) => {
      const value = facts[`count_${customer.customer_id}`];
      return `${customer.name}: ${value < 0 ? (lang === 'en' ? 'missing' : 'thiếu') : value}`;
    }).join(' · ');
  return t.build({ ok, code: ok ? 'correct' : 'wrong', summary: { en: text('en'), vi: text('vi') } }, facts);
}

const pick = <T extends string>(value: unknown, options: T[], fallback: T): T => (options.includes(value as T) ? (value as T) : fallback);

export const leftJoinLab: LabDefinition = {
  driver: 'frontend-simulation',
  goal: L(
    'List all five customers with the number of orders each placed in March, showing 0 for anyone who placed none.',
    'Liệt kê đủ năm khách hàng cùng số đơn mỗi người đặt trong tháng 3, và hiện 0 cho người không đặt đơn nào.',
  ),
  brief: L(
    'Marketing wants to email customers who did not order in March, so the list must include them. **Chi** last ordered in February and **Giang** has never ordered. Build the query from three choices, run it, and check every row against the orders table shown in the trace.',
    'Bộ phận marketing muốn gửi email cho những khách hàng không đặt hàng trong tháng 3, nên danh sách phải có cả họ. **Chi** đặt đơn lần cuối vào tháng 2 và **Giang** chưa từng đặt đơn nào. Hãy dựng câu query từ ba lựa chọn, chạy nó, và đối chiếu từng dòng với bảng orders hiện trong trace.',
  ),
  params: [
    {
      id: 'join',
      kind: 'select',
      label: L('Join', 'Kiểu join'),
      options: [
        { value: 'inner', label: same('JOIN') },
        { value: 'left', label: same('LEFT JOIN') },
      ],
      default: 'inner',
    },
    {
      id: 'filter',
      kind: 'select',
      label: L('Where the March condition goes', 'Vị trí của điều kiện tháng 3'),
      options: [
        { value: 'where', label: L("In WHERE: o.ordered_on >= '2026-03-01'", "Trong WHERE: o.ordered_on >= '2026-03-01'") },
        { value: 'on', label: L("In the ON clause: AND o.ordered_on >= '2026-03-01'", "Trong mệnh đề ON: AND o.ordered_on >= '2026-03-01'") },
        { value: 'none', label: L('Nowhere', 'Không đặt ở đâu cả') },
      ],
      default: 'where',
    },
    {
      id: 'count',
      kind: 'select',
      label: L('What is counted', 'Đếm cái gì'),
      options: [
        { value: 'star', label: same('COUNT(*)') },
        { value: 'column', label: same('COUNT(o.order_id)') },
      ],
      default: 'star',
    },
  ],
  simulate(config: LabConfig) {
    return runMarchQuery(pick(config.join, ['inner', 'left'], 'inner'), pick(config.filter, ['on', 'where', 'none'], 'where'), pick(config.count, ['star', 'column'], 'star'));
  },
  evaluate(trace): LabCheckResult[] {
    const facts = trace.facts ?? {};
    const expected = expectedCounts();
    const value = (id: number) => Number(facts[`count_${id}`] ?? -1);
    const zero = CUSTOMERS.filter((customer) => expected[customer.customer_id] === 0);
    const some = CUSTOMERS.filter((customer) => expected[customer.customer_id] > 0);
    return [
      {
        id: 'all-customers',
        label: L('All five customers are listed', 'Đủ cả năm khách hàng'),
        passed: CUSTOMERS.every((customer) => value(customer.customer_id) >= 0),
        detail: { en: `${Number(facts.rows ?? 0)} rows`, vi: `${Number(facts.rows ?? 0)} dòng` },
      },
      {
        id: 'zeros',
        label: { en: `${zero.map((customer) => customer.name).join(' and ')} show 0`, vi: `${zero.map((customer) => customer.name).join(' và ')} hiện 0` },
        passed: zero.every((customer) => value(customer.customer_id) === 0),
      },
      {
        id: 'march-counts',
        label: {
          en: `The others count only March orders (${some.map((customer) => `${customer.name} ${expected[customer.customer_id]}`).join(', ')})`,
          vi: `Những người còn lại chỉ đếm đơn tháng 3 (${some.map((customer) => `${customer.name} ${expected[customer.customer_id]}`).join(', ')})`,
        },
        passed: some.every((customer) => value(customer.customer_id) === expected[customer.customer_id]),
      },
    ];
  },
};
