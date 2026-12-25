import { L, same, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type StatePanel, type Trace, type TraceLink, type TraceNode } from '@techverse/lab-engine';
import { vnd } from '../../sim/table';
import { countStar, groupBy, orderBy, ORDERS, rowsPanel, type Row } from './engine';
import { queryPacket } from './scenarios';
import { rank, rowNumber, sumOver, windowed, type WindowFunction } from './window';

/**
 * Three queries with a window function, followed through the plan that runs
 * them: scan, Sort, WindowAgg, and the outer query that filters or groups.
 * Every number is computed by the window engine.
 */
type NodeId = 'table' | 'sort' | 'window' | 'outer' | 'result';

const LINKS: TraceLink[] = [
  { id: 'table-sort', a: 'table', b: 'sort', logical: true },
  { id: 'sort-window', a: 'sort', b: 'window', logical: true },
  { id: 'window-outer', a: 'window', b: 'outer', logical: true },
  { id: 'outer-result', a: 'outer', b: 'result', logical: true },
];
const LANES: NodeId[] = ['table', 'sort', 'window', 'outer', 'result'];

function nodes(table: string, count: number): TraceNode[] {
  return [
    { id: 'table', kind: 'database', label: same(table), caption: L(`${count} rows`, `${count} dòng`), position: { x: 0, y: 100 } },
    { id: 'sort', kind: 'stage', label: same('Sort'), caption: L('partition, then order', 'partition trước, thứ tự sau'), position: { x: 260, y: 100 } },
    { id: 'window', kind: 'stage', label: same('WindowAgg'), caption: 'OVER (…)', position: { x: 520, y: 100 } },
    { id: 'outer', kind: 'stage', label: L('Outer query', 'Query bên ngoài'), position: { x: 780, y: 100 } },
    { id: 'result', kind: 'client', label: L('Result', 'Kết quả'), position: { x: 1040, y: 100 } },
  ];
}

const rowsText = (n: number): LocalizedText => L(`${n} ${n === 1 ? 'row' : 'rows'}`, `${n} dòng`);

// --- Scenario 1: a running total and its peers ------------------------------------------------

const TILL: Row[] = [
  { entry_id: 1, day: '2026-04-01', amount: 300000 },
  { entry_id: 2, day: '2026-04-02', amount: 120000 },
  { entry_id: 3, day: '2026-04-02', amount: 80000 },
  { entry_id: 4, day: '2026-04-03', amount: 50000 },
];

const RUNNING_SQL = `SELECT entry_id, day, amount,
       SUM(amount) OVER (ORDER BY day) AS running_total
FROM till_entries;`;

export function runningTotal(): Trace {
  const t = traceBuilder({ id: 'sql-window-running-total', title: L('A running total with two entries on one day', 'Tổng luỹ kế khi một ngày có hai bút toán'), nodes: nodes('till_entries', TILL.length), links: LINKS, lanes: LANES });
  const order = [{ column: 'day' }];
  const frames: number[][] = [];
  const peek: WindowFunction = ({ frame }) => frames.push(frame);
  const out = windowed(TILL, { partitionBy: [], orderBy: order }, { running_total: sumOver('amount'), seen: peek });
  const wanted = windowed(TILL, { partitionBy: [], orderBy: [...order, { column: 'entry_id' }] }, { expected: sumOver('amount') });

  t.phase(L('Sort', 'Sắp xếp'));
  t.hop('table', 'sort', { duration: 30, title: rowsText(TILL.length), detail: L('The cash till writes one row per entry. The report wants the total after each one.', 'Quầy thu ngân ghi mỗi bút toán một dòng. Báo cáo muốn có tổng sau từng bút toán.'), packet: queryPacket('query', RUNNING_SQL) });
  t.local('sort', {
    duration: 30,
    title: same('Sort Key: day'),
    detail: L('There is no PARTITION BY, so all rows form one partition. Entries 2 and 3 share a day: for this ORDER BY they are **peers**, equal and in no defined order.', 'Không có PARTITION BY, nên mọi dòng nằm trong một partition. Bút toán 2 và 3 cùng ngày: với ORDER BY này chúng là **peer**, ngang hàng và không có thứ tự xác định.'),
    state: [rowsPanel('sorted', L('Sorted input', 'Đầu vào đã sắp xếp'), ['entry_id', 'day', 'amount'], TILL)],
  });
  t.hop('sort', 'window', { duration: 20, title: rowsText(TILL.length), detail: L('The query gives no frame, so the default applies: `RANGE BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW`.', 'Query không khai báo frame, nên mặc định được áp dụng: `RANGE BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW`.') });

  t.phase(L('One frame per row', 'Mỗi dòng một frame'));
  let wrong = 0;
  out.forEach((row, index) => {
    const total = Number(row.running_total);
    const expected = Number(wanted[index].expected);
    const ok = total === expected;
    if (!ok) wrong += 1;
    const members = frames[index].map((at) => out[at].entry_id).join(', ');
    const panel: StatePanel = {
      id: 'frame',
      nodeId: 'window',
      title: L(`Frame of entry ${row.entry_id}`, `Frame của bút toán ${row.entry_id}`),
      columns: ['entry_id', 'day', 'amount', L('in the frame', 'trong frame')],
      rows: out.map((other, at) => [String(other.entry_id), String(other.day), String(other.amount), frames[index].includes(at) ? L('yes', 'có') : '-']),
    };
    t.local('window', {
      duration: 25,
      status: ok ? 'info' : 'error',
      title: L(`Entry ${row.entry_id}: ${vnd(total)}`, `Bút toán ${row.entry_id}: ${vnd(total)}`),
      detail: ok
        ? L(`The frame holds entries ${members}. The total is right.`, `Frame chứa các bút toán ${members}. Tổng đúng.`)
        : L(
            `The frame holds entries ${members}. In RANGE mode CURRENT ROW means "up to my last peer", so the later entry of the same day is already in. The till held ${vnd(expected)} at this point, not ${vnd(total)}.`,
            `Frame chứa các bút toán ${members}. Ở chế độ RANGE, CURRENT ROW nghĩa là "tới peer cuối cùng của tôi", nên bút toán sau trong cùng ngày đã lọt vào. Lúc này quầy có ${vnd(expected)}, không phải ${vnd(total)}.`,
          ),
      state: [panel],
    });
  });

  t.phase(L('Result', 'Kết quả'));
  t.hop('window', 'outer', { duration: 20, title: rowsText(out.length), detail: L('Four rows in, four rows out: a window function never collapses rows.', 'Vào bốn dòng, ra bốn dòng: window function không bao giờ gộp dòng.') });
  t.hop('outer', 'result', {
    duration: 20,
    status: wrong === 0 ? 'success' : 'error',
    title: L(`${wrong} wrong balance`, `${wrong} số dư sai`),
    detail: L('No error, no warning, and the last line of every day is right. Add a unique key to the window order (`ORDER BY day, entry_id`) and no row has a peer any more.', 'Không lỗi, không cảnh báo, và dòng cuối mỗi ngày vẫn đúng. Hãy thêm một khoá duy nhất vào thứ tự của window (`ORDER BY day, entry_id`) và không dòng nào còn peer nữa.'),
    state: [rowsPanel('result', L('Result', 'Kết quả'), ['entry_id', 'day', 'amount', 'running_total', 'expected'], out.map((row, index) => ({ ...row, expected: wanted[index].expected })))],
  });
  return t.build(
    { ok: wrong === 0, code: wrong === 0 ? 'correct' : 'peers-merged', summary: L('Two entries on one day got the same balance, because the default frame runs to the last peer.', 'Hai bút toán cùng ngày nhận cùng một số dư, vì frame mặc định kéo tới peer cuối cùng.') },
    { rows: out.length, wrong },
  );
}

// --- Scenario 2: top N per group ----------------------------------------------------------------

const TOP_SQL = `SELECT customer_id, order_id, amount
FROM (
  SELECT o.*, ROW_NUMBER() OVER (PARTITION BY customer_id
                                 ORDER BY amount DESC, order_id) AS rn
  FROM orders o
) ranked
WHERE rn <= 2;`;

export function topPerGroup(): Trace {
  const t = traceBuilder({ id: 'sql-window-top-n', title: L('The two largest orders of each customer', 'Hai đơn lớn nhất của mỗi khách hàng'), nodes: nodes('orders', ORDERS.length), links: LINKS, lanes: LANES });
  const input: Row[] = ORDERS.map(({ customer_id, order_id, amount }) => ({ customer_id, order_id, amount }));
  const spec = { partitionBy: ['customer_id'], orderBy: [{ column: 'amount', desc: true }, { column: 'order_id' }] };
  const numbered = windowed(input, spec, { rn: rowNumber });
  const ranked = windowed(input, { partitionBy: ['customer_id'], orderBy: [{ column: 'amount', desc: true }] }, { 'ROW_NUMBER()': rowNumber, 'RANK()': rank });
  const kept = numbered.filter((row) => Number(row.rn) <= 2);
  const partitions = new Set(numbered.map((row) => row.customer_id)).size;

  t.phase(L('Sort', 'Sắp xếp'));
  t.hop('table', 'sort', { duration: 30, title: rowsText(input.length), detail: L('GROUP BY with MAX could find the largest amount, but not the second one, nor the other columns of that order.', 'GROUP BY với MAX tìm được số tiền lớn nhất, nhưng không tìm được số thứ hai, cũng không lấy được các cột khác của đơn đó.'), packet: queryPacket('query', TOP_SQL) });
  t.local('sort', {
    duration: 40,
    title: same('Sort Key: customer_id, amount DESC, order_id'),
    detail: L('One sort serves both parts of the OVER clause: rows of a partition end up side by side, largest first. An index on the same columns would make this step unnecessary.', 'Một lần sort phục vụ cả hai phần của mệnh đề OVER: các dòng cùng partition nằm cạnh nhau, lớn nhất đứng trước. Một index trên đúng các cột đó sẽ khiến bước này không còn cần thiết.'),
    state: [rowsPanel('sorted', L('Sorted input', 'Đầu vào đã sắp xếp'), ['customer_id', 'order_id', 'amount'], numbered)],
  });
  t.hop('sort', 'window', { duration: 20, title: L(`${partitions} partitions`, `${partitions} partition`), detail: L('The numbering restarts whenever customer_id changes.', 'Việc đánh số bắt đầu lại mỗi khi customer_id thay đổi.') });

  t.phase(L('Number the rows', 'Đánh số các dòng'));
  t.local('window', {
    duration: 30,
    title: same('ROW_NUMBER()'),
    detail: L('Every row gets its position. Customer 2 has two orders of 420,000: `order_id` in the ORDER BY decides which is first, so the answer is the same on every run.', 'Mỗi dòng nhận vị trí của nó. Khách hàng 2 có hai đơn 420.000: `order_id` trong ORDER BY quyết định đơn nào đứng trước, nên lần chạy nào cũng cho cùng kết quả.'),
    state: [rowsPanel('numbered', L('After WindowAgg', 'Sau WindowAgg'), ['customer_id', 'order_id', 'amount', 'rn'], numbered)],
  });
  t.local('window', {
    duration: 30,
    title: L('The same ties with RANK()', 'Cùng giá trị bằng nhau với RANK()'),
    detail: L('Ordered by amount alone, equal amounts share a rank and the next rank is skipped. Use RANK when ties should all be listed, ROW_NUMBER when you need exactly N rows.', 'Nếu chỉ sắp theo amount, các số tiền bằng nhau có cùng hạng và hạng kế tiếp bị bỏ qua. Dùng RANK khi muốn liệt kê mọi dòng đồng hạng, dùng ROW_NUMBER khi cần đúng N dòng.'),
    state: [rowsPanel('ranked', L('ORDER BY amount DESC only', 'Chỉ ORDER BY amount DESC'), ['customer_id', 'order_id', 'amount', 'ROW_NUMBER()', 'RANK()'], ranked)],
  });

  t.phase(L('Filter outside', 'Lọc ở bên ngoài'));
  t.hop('window', 'outer', { duration: 20, title: rowsText(numbered.length), detail: L('`WHERE rn <= 2` cannot sit in the inner query: WHERE runs before window functions, so rn does not exist there yet.', '`WHERE rn <= 2` không thể nằm trong query bên trong: WHERE chạy trước window function, nên ở đó rn chưa tồn tại.') });
  t.local('outer', {
    duration: 20,
    title: L(`rn <= 2 keeps ${kept.length} rows`, `rn <= 2 giữ lại ${kept.length} dòng`),
    detail: L('Logically the filter comes after the numbering. PostgreSQL 15 and later push it down as a `Run Condition`, so WindowAgg stops numbering a partition once the condition can no longer be true.', 'Về logic, phép lọc đến sau việc đánh số. PostgreSQL 15 trở lên đẩy nó xuống thành `Run Condition`, nên WindowAgg ngừng đánh số một partition ngay khi điều kiện không thể còn đúng nữa.'),
  });
  t.hop('outer', 'result', { duration: 20, status: 'success', title: rowsText(kept.length), detail: L('At most two complete rows per customer.', 'Tối đa hai dòng đầy đủ cho mỗi khách hàng.'), state: [rowsPanel('result', L('Result', 'Kết quả'), ['customer_id', 'order_id', 'amount'], kept)] });
  return t.build({ ok: true, code: 'top-two', summary: L(`${kept.length} orders: the two largest of each customer, ties decided by order_id.`, `${kept.length} đơn: hai đơn lớn nhất của mỗi khách hàng, giá trị bằng nhau được phân định bằng order_id.`) }, { rows: input.length, kept: kept.length, partitions });
}

// --- Scenario 3: gaps and islands ---------------------------------------------------------------

const VISITS: Row[] = ['2026-04-01', '2026-04-02', '2026-04-03', '2026-04-06', '2026-04-07', '2026-04-10'].map((day) => ({ day }));

const ISLANDS_SQL = `SELECT MIN(day) AS first_day, MAX(day) AS last_day, COUNT(*) AS days
FROM (
  SELECT day, day - (ROW_NUMBER() OVER (ORDER BY day))::int AS island
  FROM visits
) numbered
GROUP BY island
ORDER BY first_day;`;

function minusDays(day: string, days: number): string {
  const [year, month, date] = day.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, date - days)).toISOString().slice(0, 10);
}

export function islands(): Trace {
  const t = traceBuilder({ id: 'sql-window-islands', title: L('Finding streaks of consecutive days', 'Tìm các chuỗi ngày liên tiếp'), nodes: nodes('visits', VISITS.length), links: LINKS, lanes: LANES });
  const numbered = windowed(VISITS, { partitionBy: [], orderBy: [{ column: 'day' }] }, { rn: rowNumber }).map((row) => ({ ...row, island: minusDays(String(row.day), Number(row.rn)) }));
  const first = (rows: Row[]) => rows[0].day;
  const last = (rows: Row[]) => rows[rows.length - 1].day;
  const streaks = orderBy(groupBy(numbered, ['island'], { first_day: first, last_day: last, days: countStar }), 'first_day');
  const longest = Math.max(...streaks.map((row) => Number(row.days)));

  t.phase(L('Number the days', 'Đánh số các ngày'));
  t.hop('table', 'sort', { duration: 30, title: rowsText(VISITS.length), detail: L('One row per day on which a customer visited the shop. The question: which visits form an unbroken streak?', 'Mỗi ngày khách ghé cửa hàng là một dòng. Câu hỏi: những lần ghé nào tạo thành một chuỗi liền mạch?'), packet: queryPacket('query', ISLANDS_SQL) });
  t.hop('sort', 'window', { duration: 20, title: same('Sort Key: day'), detail: L('Each day must appear once. Deduplicate first if a customer can have two visits on one day, or the numbering drifts.', 'Mỗi ngày chỉ được xuất hiện một lần. Hãy khử trùng trước nếu khách có thể ghé hai lần trong một ngày, nếu không số thứ tự sẽ lệch.') });
  t.local('window', { duration: 30, title: same('ROW_NUMBER() OVER (ORDER BY day)'), detail: L('The row number grows by one per row. The date grows by one per day.', 'Số thứ tự tăng một sau mỗi dòng. Ngày tăng một sau mỗi ngày.'), state: [rowsPanel('rn', L('After WindowAgg', 'Sau WindowAgg'), ['day', 'rn'], numbered)] });

  t.phase(L('Turn a streak into a group', 'Biến một chuỗi thành một nhóm'));
  t.local('window', {
    duration: 30,
    title: same('day - rn'),
    detail: L('While the days are consecutive both grow together and the difference stays the same. A gap moves the date ahead of the number, and the difference changes. The date itself means nothing; it is only a label for the island.', 'Khi các ngày liên tiếp, cả hai cùng tăng nên hiệu số giữ nguyên. Một khoảng trống đẩy ngày vượt lên trước số thứ tự, và hiệu số thay đổi. Bản thân ngày đó không có ý nghĩa gì; nó chỉ là nhãn của "hòn đảo".'),
    state: [rowsPanel('island', L('The island label', 'Nhãn của hòn đảo'), ['day', 'rn', 'island'], numbered)],
  });
  t.hop('window', 'outer', { duration: 20, title: rowsText(numbered.length), detail: L('Now it is an ordinary GROUP BY problem.', 'Giờ nó chỉ còn là một bài toán GROUP BY bình thường.') });
  t.local('outer', { duration: 30, title: L(`GROUP BY island: ${streaks.length} groups`, `GROUP BY island: ${streaks.length} nhóm`), detail: L('MIN and MAX give the ends of each streak, COUNT(*) its length.', 'MIN và MAX cho hai đầu của mỗi chuỗi, COUNT(*) cho độ dài.') });
  t.hop('outer', 'result', { duration: 20, status: 'success', title: L(`${streaks.length} streaks`, `${streaks.length} chuỗi`), detail: L('The same pattern finds outages, sessions and periods of employment.', 'Cùng mẫu này dùng để tìm khoảng thời gian sự cố, phiên truy cập và giai đoạn làm việc.'), state: [rowsPanel('result', L('Result', 'Kết quả'), ['first_day', 'last_day', 'days'], streaks)] });
  return t.build({ ok: true, code: 'islands', summary: L(`${streaks.length} streaks; the longest lasted ${longest} days.`, `${streaks.length} chuỗi; chuỗi dài nhất kéo dài ${longest} ngày.`) }, { streaks: streaks.length, longest });
}
