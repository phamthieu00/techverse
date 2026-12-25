import { L, same, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type ChallengeDefinition, type Trace, type TraceLink, type TraceNode } from '@techverse/lab-engine';
import { psql, type Value } from '../../sim/table';
import { asValues, rowsPanel, type Row } from './engine';
import { queryPacket } from './scenarios';
import { countOver, DEFAULT_FRAME, lastValue, sumOver, windowed, type Frame, type WindowSpec } from './window';

/**
 * A gift-card statement computes the balance after each entry with
 * SUM(amount) OVER (PARTITION BY card ORDER BY booked_on). Entries of one day
 * are peers, so the default RANGE frame gives all of them the balance at the
 * end of the day. A ROWS frame alone does not repair it: peers still have no
 * defined order, and here the scan returns two edited rows last. The app
 * stored the true balance with every entry, which is what finance compares to.
 */

type FixId = 'outer-order' | 'full-frame' | 'partition-day' | 'rows-frame' | 'tiebreaker';

interface Entry {
  entry_id: number;
  card: string;
  booked_on: string;
  kind: 'load' | 'purchase' | 'refund';
  amount: number;
}

/** In the order in which the application booked them. */
const ENTRIES: Entry[] = [
  { entry_id: 1, card: 'GC-204', booked_on: '2026-04-02', kind: 'load', amount: 500000 },
  { entry_id: 2, card: 'GC-204', booked_on: '2026-04-05', kind: 'purchase', amount: -180000 },
  { entry_id: 3, card: 'GC-311', booked_on: '2026-04-05', kind: 'load', amount: 300000 },
  { entry_id: 4, card: 'GC-311', booked_on: '2026-04-05', kind: 'purchase', amount: -120000 },
  { entry_id: 5, card: 'GC-204', booked_on: '2026-04-05', kind: 'purchase', amount: -250000 },
  { entry_id: 6, card: 'GC-311', booked_on: '2026-04-08', kind: 'purchase', amount: -60000 },
  { entry_id: 7, card: 'GC-204', booked_on: '2026-04-05', kind: 'refund', amount: 180000 },
  { entry_id: 8, card: 'GC-311', booked_on: '2026-04-10', kind: 'load', amount: 200000 },
  { entry_id: 9, card: 'GC-204', booked_on: '2026-04-09', kind: 'purchase', amount: -90000 },
];

/** Support corrected the note on these two. An UPDATE writes a new row version, here at the end of the table. */
const UPDATED = [2, 3];
const HEAP: Entry[] = [...ENTRIES.filter((entry) => !UPDATED.includes(entry.entry_id)), ...ENTRIES.filter((entry) => UPDATED.includes(entry.entry_id))];
/** Line pointers: the first versions of 2 and 3 are dead, the new ones got the next free positions. */
const ctid = (entry: Entry) => `(0,${UPDATED.includes(entry.entry_id) ? ENTRIES.length + UPDATED.indexOf(entry.entry_id) + 1 : entry.entry_id})`;

const heapRows = (): Row[] => HEAP.map((entry) => ({ ...entry }));

/** The balance the application stored with each entry. */
function booked(): Map<number, number> {
  const running = new Map<string, number>();
  const after = new Map<number, number>();
  for (const entry of ENTRIES) {
    const balance = (running.get(entry.card) ?? 0) + entry.amount;
    running.set(entry.card, balance);
    after.set(entry.entry_id, balance);
  }
  return after;
}

const ROWS_FRAME: Frame = { mode: 'ROWS', start: 'unbounded', end: 'current' };
const FULL_FRAME: Frame = { mode: 'ROWS', start: 'unbounded', end: 'unbounded' };

function specFor(fix?: FixId): WindowSpec {
  const day = { column: 'booked_on' };
  if (fix === 'full-frame') return { partitionBy: ['card'], orderBy: [day], frame: FULL_FRAME };
  if (fix === 'rows-frame') return { partitionBy: ['card'], orderBy: [day], frame: ROWS_FRAME };
  if (fix === 'partition-day') return { partitionBy: ['card', 'booked_on'], orderBy: [{ column: 'entry_id' }] };
  if (fix === 'tiebreaker') return { partitionBy: ['card'], orderBy: [day, { column: 'entry_id' }] };
  return { partitionBy: ['card'], orderBy: [day] };
}

const OVER: Record<FixId | 'broken', string> = {
  broken: 'PARTITION BY card ORDER BY booked_on',
  'outer-order': 'PARTITION BY card ORDER BY booked_on',
  'full-frame': 'PARTITION BY card ORDER BY booked_on\n         ROWS BETWEEN UNBOUNDED PRECEDING AND UNBOUNDED FOLLOWING',
  'rows-frame': 'PARTITION BY card ORDER BY booked_on\n         ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW',
  'partition-day': 'PARTITION BY card, booked_on ORDER BY entry_id',
  tiebreaker: 'PARTITION BY card ORDER BY booked_on, entry_id',
};

const sqlFor = (fix?: FixId) => `SELECT entry_id, card, booked_on, kind, amount,
       SUM(amount) OVER (${OVER[fix ?? 'broken']}) AS balance
FROM gift_card_entries${fix === 'outer-order' ? '\nORDER BY card, booked_on, entry_id' : ''};`;

export function statement(fix?: FixId): Row[] {
  const rows = windowed(heapRows(), specFor(fix), { balance: sumOver('amount') });
  if (fix !== 'outer-order') return rows;
  return [...rows].sort((a, b) => (a.card === b.card ? Number(a.entry_id) - Number(b.entry_id) : String(a.card) < String(b.card) ? -1 : 1));
}

const COLUMNS = ['entry_id', 'card', 'booked_on', 'kind', 'amount', 'balance'];

const NODES: TraceNode[] = [
  { id: 'app', kind: 'server', label: L('Gift-card app', 'Ứng dụng thẻ quà tặng'), caption: 'balance_after', position: { x: 0, y: 0 } },
  { id: 'table', kind: 'database', label: same('gift_card_entries'), caption: L(`${ENTRIES.length} rows`, `${ENTRIES.length} dòng`), position: { x: 0, y: 200 } },
  { id: 'window', kind: 'stage', label: same('Sort · WindowAgg'), caption: 'SUM(amount) OVER (…)', position: { x: 320, y: 200 } },
  { id: 'finance', kind: 'user', label: L('Finance', 'Kế toán'), caption: L('card statement', 'sao kê thẻ'), position: { x: 640, y: 100 } },
];
const LINKS: TraceLink[] = [
  { id: 'app-table', a: 'app', b: 'table', label: 'INSERT' },
  { id: 'table-window', a: 'table', b: 'window', logical: true },
  { id: 'window-finance', a: 'window', b: 'finance', logical: true },
  { id: 'app-finance', a: 'app', b: 'finance', label: L('stored balances', 'số dư đã lưu'), logical: true },
];

function run(fix?: FixId): Trace {
  const spec = specFor(fix);
  const sql = sqlFor(fix);
  const rows = statement(fix);
  const truth = booked();
  const wrong = rows.filter((row) => truth.get(Number(row.entry_id)) !== row.balance);
  const negative = rows.filter((row) => Number(row.balance) < 0).length;
  const t = traceBuilder({ id: fix ? `gift-cards-${fix}` : 'gift-cards', title: L('Gift-card statement, April', 'Sao kê thẻ quà tặng, tháng 4'), nodes: NODES, links: LINKS, lanes: ['app', 'table', 'window', 'finance'] });
  t.phase(L('Booking', 'Ghi sổ'));
  t.hop('app', 'table', { title: L(`${ENTRIES.length} entries booked`, `Ghi ${ENTRIES.length} bút toán`), detail: L('The app books entries one at a time, in `entry_id` order, and stores the balance it computed in `balance_after`. The column `booked_on` is a date, without a time.', 'Ứng dụng ghi từng bút toán một, theo thứ tự `entry_id`, và lưu số dư nó tính được vào `balance_after`. Cột `booked_on` là một ngày, không có giờ.') });
  t.phase(L('Statement', 'Sao kê'));
  t.hop('table', 'window', { title: L(`Seq Scan: ${rows.length} rows`, `Seq Scan: ${rows.length} dòng`), detail: L('The statement query computes the balance again from the amounts.', 'Query sao kê tính lại số dư từ các số tiền.'), packet: queryPacket('statement', sql) });
  const [spotlight] = wrong.length > 0 ? wrong : rows;
  const probe = windowed(heapRows(), spec, { size: countOver, last: lastValue('entry_id') }).find((row) => row.entry_id === spotlight.entry_id);
  t.local('window', {
    title: L('Compute the balances', 'Tính các số dư'),
    detail: L(
      `One sum per row over that row's frame. For entry ${spotlight.entry_id} the frame holds ${probe?.size ?? 0} rows and ends at entry ${probe?.last ?? 0}.`,
      `Mỗi dòng một tổng trên frame của chính dòng đó. Với bút toán ${spotlight.entry_id}, frame chứa ${probe?.size ?? 0} dòng và kết thúc ở bút toán ${probe?.last ?? 0}.`,
    ),
    state: [rowsPanel('statement', L('The statement', 'Bản sao kê'), COLUMNS, rows)],
  });
  t.phase(L('Reconciliation', 'Đối soát'));
  t.hop('window', 'finance', { title: L(`${rows.length} lines`, `${rows.length} dòng`), detail: L('Finance receives the statement.', 'Kế toán nhận bản sao kê.') });
  const ok = wrong.length === 0;
  t.hop('app', 'finance', {
    status: ok ? 'success' : 'error',
    title: ok ? L('Every balance matches', 'Mọi số dư đều khớp') : L(`${wrong.length} balances differ`, `${wrong.length} số dư bị lệch`),
    detail: ok
      ? L('Each line shows the balance the card really had after that entry.', 'Mỗi dòng cho thấy đúng số dư của thẻ ngay sau bút toán đó.')
      : L('The app knows what each card held after each entry. The statement says something else.', 'Ứng dụng biết mỗi thẻ còn bao nhiêu sau từng bút toán. Bản sao kê lại nói khác.'),
    state: [rowsPanel('compare', L('Statement against the app', 'Sao kê so với ứng dụng'), ['entry_id', 'card', 'balance', 'balance_after'], (ok ? rows : wrong).map((row) => ({ ...row, balance_after: truth.get(Number(row.entry_id)) ?? null })))],
  });
  return t.build(
    {
      ok,
      code: ok ? 'reconciled' : 'balances-differ',
      summary: ok
        ? L(`All ${rows.length} balances match the application.`, `Cả ${rows.length} số dư đều khớp với ứng dụng.`)
        : L(`${wrong.length} of ${rows.length} balances do not match the application.`, `${wrong.length} trên ${rows.length} số dư không khớp với ứng dụng.`),
    },
    { rows: rows.length, wrong: wrong.length, negative },
  );
}

const FEEDBACK: Record<FixId, LocalizedText> = {
  'outer-order': L(
    'The lines are now printed in booking order, which is worth having, but every number is the same as before. The ORDER BY of the query sorts finished rows; only the ORDER BY inside OVER decides what a window function adds up.',
    'Giờ các dòng được in theo đúng thứ tự ghi sổ, điều đó cũng đáng làm, nhưng mọi con số vẫn như cũ. ORDER BY của query sắp xếp những dòng đã tính xong; chỉ ORDER BY bên trong OVER mới quyết định window function cộng những gì.',
  ),
  'full-frame': L(
    'Now every line of a card shows its final balance. This frame is the right one for `LAST_VALUE`, where you want the end of the partition. A running balance must stop at the current row.',
    'Giờ mọi dòng của một thẻ đều hiện số dư cuối cùng. Frame này đúng cho `LAST_VALUE`, khi bạn muốn giá trị ở cuối partition. Số dư luỹ kế thì phải dừng ở dòng hiện tại.',
  ),
  'partition-day': L(
    'Entries of one day are added one by one now, but the sum starts again from zero every day, so purchases show up as negative balances. PARTITION BY says where to start over, and a card balance never does.',
    'Các bút toán trong một ngày giờ được cộng từng cái một, nhưng tổng lại bắt đầu từ 0 mỗi ngày, nên các lần mua hiện thành số dư âm. PARTITION BY cho biết chỗ nào bắt đầu lại, mà số dư thẻ thì không bao giờ bắt đầu lại.',
  ),
  'rows-frame': L(
    'Close. Each line now has its own frame, but the order inside a day is still undefined, and here the scan returns the two edited entries last. GC-311 even goes negative: its purchase is counted before the load that paid for it. On another day, or after a VACUUM, the lines would come out differently.',
    'Gần đúng. Mỗi dòng giờ có frame riêng, nhưng thứ tự bên trong một ngày vẫn không xác định, và ở đây phép quét trả về hai bút toán đã sửa sau cùng. GC-311 thậm chí bị âm: lần mua được tính trước lần nạp tiền trả cho nó. Vào một ngày khác, hoặc sau một lần VACUUM, các dòng sẽ ra khác đi.',
  ),
  tiebreaker: L(
    '`entry_id` is unique and follows the order of booking, so no two rows are peers any more. Every frame ends exactly at its own row, whatever order the scan returns, and all balances match.',
    '`entry_id` là duy nhất và đi theo thứ tự ghi sổ, nên không còn hai dòng nào là peer của nhau. Mỗi frame kết thúc đúng tại dòng của nó, bất kể phép quét trả về theo thứ tự nào, và mọi số dư đều khớp.',
  ),
};

const print = (columns: string[], rows: Row[]) => psql(columns, asValues(rows, columns));

export const giftCardChallenge: ChallengeDefinition = {
  brief: L(
    'The shop sells gift cards. `gift_card_entries` has one row per load, purchase or refund, and the app stores the balance it computed in `balance_after`. Finance reads a view named `statement`, whose query computes the balance itself, "so that it is independent". For months both agreed. In April several lines differ, although the closing balance of every card is right and no entry is missing or duplicated. The statement query has not changed since it was written.',
    'Cửa hàng bán thẻ quà tặng. Bảng `gift_card_entries` có mỗi lần nạp, mua hay hoàn tiền một dòng, và ứng dụng lưu số dư nó tính được vào `balance_after`. Kế toán đọc view `statement`, có query tự tính số dư, "để cho độc lập". Nhiều tháng liền hai bên khớp nhau. Tháng 4 có vài dòng lệch, dù số dư cuối của mọi thẻ đều đúng và không bút toán nào thiếu hay trùng. Query sao kê chưa từng được sửa kể từ khi viết ra.',
  ),
  objective: L('Every line of the statement shows the balance the card had after that entry, on every run.', 'Mỗi dòng sao kê cho thấy đúng số dư của thẻ sau bút toán đó, ở mọi lần chạy.'),
  symptom: () => run(),
  diagnostics: [
    { id: 'statement', label: L('Run the statement query', 'Chạy query sao kê'), command: sqlFor(), run: () => print(COLUMNS, statement()) },
    {
      id: 'differences',
      label: L('Compare with the balances the app stored', 'So với số dư mà ứng dụng đã lưu'),
      command: 'SELECT s.entry_id, s.card, s.balance, e.balance_after FROM statement s JOIN gift_card_entries e USING (entry_id) WHERE s.balance <> e.balance_after ORDER BY entry_id;',
      run: () => {
        const truth = booked();
        const rows = statement('outer-order').filter((row) => truth.get(Number(row.entry_id)) !== row.balance).sort((a, b) => Number(a.entry_id) - Number(b.entry_id));
        return print(['entry_id', 'card', 'balance', 'balance_after'], rows.map((row) => ({ ...row, balance_after: truth.get(Number(row.entry_id)) ?? null })));
      },
    },
    {
      id: 'frame',
      label: L('Ask each row what its frame contains', 'Hỏi từng dòng xem frame của nó chứa gì'),
      command: 'SELECT entry_id, booked_on, COUNT(*) OVER w AS frame_rows, LAST_VALUE(entry_id) OVER w AS frame_ends_at FROM gift_card_entries WINDOW w AS (PARTITION BY card ORDER BY booked_on);',
      run: () => print(['entry_id', 'booked_on', 'frame_rows', 'frame_ends_at'], windowed(heapRows(), { ...specFor(), frame: DEFAULT_FRAME }, { frame_rows: countOver, frame_ends_at: lastValue('entry_id') })),
    },
    {
      id: 'per-day',
      label: L('Count the entries per card and day', 'Đếm số bút toán theo thẻ và ngày'),
      command: 'SELECT card, booked_on, COUNT(*) AS entries FROM gift_card_entries GROUP BY card, booked_on ORDER BY card, booked_on;',
      run: () => {
        const keys = [...new Set(ENTRIES.map((entry) => `${entry.card} ${entry.booked_on}`))].sort();
        const rows: Value[][] = keys.map((key) => [...key.split(' '), ENTRIES.filter((entry) => `${entry.card} ${entry.booked_on}` === key).length]);
        return psql(['card', 'booked_on', 'entries'], rows);
      },
    },
    {
      id: 'heap',
      label: L('See the order in which a sequential scan returns the rows', 'Xem thứ tự một sequential scan trả về các dòng'),
      command: 'SELECT ctid, entry_id, card, booked_on FROM gift_card_entries ORDER BY ctid;',
      run: () => psql(['ctid', 'entry_id', 'card', 'booked_on'], HEAP.map((entry) => [ctid(entry), entry.entry_id, entry.card, entry.booked_on])),
    },
  ],
  fixes: [
    { id: 'outer-order', label: L('Add `ORDER BY card, booked_on, entry_id` at the end of the query', 'Thêm `ORDER BY card, booked_on, entry_id` vào cuối query') },
    { id: 'full-frame', label: L('Give the window the whole partition: `ROWS BETWEEN UNBOUNDED PRECEDING AND UNBOUNDED FOLLOWING`', 'Cho window thấy cả partition: `ROWS BETWEEN UNBOUNDED PRECEDING AND UNBOUNDED FOLLOWING`') },
    { id: 'rows-frame', label: L('Keep the window order and add `ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW`', 'Giữ thứ tự của window và thêm `ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW`') },
    { id: 'partition-day', label: L('Treat each day on its own: `PARTITION BY card, booked_on ORDER BY entry_id`', 'Xử lý riêng từng ngày: `PARTITION BY card, booked_on ORDER BY entry_id`') },
    { id: 'tiebreaker', label: L('Order the window by `booked_on, entry_id`', 'Sắp thứ tự của window theo `booked_on, entry_id`') },
  ],
  attempt(fixId) {
    const known = (Object.keys(FEEDBACK) as FixId[]).find((id) => id === fixId);
    const trace = run(known);
    return { solved: trace.outcome.ok, trace, feedback: known ? FEEDBACK[known] : L('Nothing changed.', 'Không có gì thay đổi.') };
  },
  hints: [
    L('Look only at the lines that differ. What do their dates have in common, and which line of such a day is still right?', 'Hãy chỉ nhìn các dòng bị lệch. Ngày của chúng có điểm gì chung, và dòng nào của những ngày đó vẫn đúng?'),
    L('Ask each row what its frame contains. For the entries of a busy day, where does the frame end?', 'Hãy hỏi từng dòng xem frame của nó chứa gì. Với các bút toán của một ngày bận rộn, frame kết thúc ở đâu?'),
    L('Without a frame clause the frame ends at the last peer. Making rows count one by one is half of the answer; the other half is telling the database which entry of a day came first.', 'Khi không có mệnh đề frame, frame kết thúc ở peer cuối cùng. Khiến các dòng được tính từng cái một mới là nửa câu trả lời; nửa còn lại là cho cơ sở dữ liệu biết bút toán nào trong ngày đến trước.'),
  ],
  solution: L(
    'With ORDER BY and no frame clause, a window uses `RANGE BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW`, and in RANGE mode the current row stands for all of its peers. `booked_on` is a date, so all entries of one card on one day are peers and all of them received the balance at the end of that day. Until April no card had two entries on one day, which is why the query looked right for months. A ROWS frame gives each line its own sum, but the order among peers is still whatever the scan and the sort happen to deliver, and an UPDATE can move a row. Adding the unique `entry_id` to the window order removes the peers and defines the order at the same time. With a unique order RANGE and ROWS give the same result; writing `ROWS` as well states the intent and saves the engine the search for peers. Rule of thumb: the ORDER BY of a window should end in a unique key, unless ties are meant to be treated alike.',
    'Khi có ORDER BY mà không có mệnh đề frame, window dùng `RANGE BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW`, và ở chế độ RANGE, dòng hiện tại đại diện cho mọi peer của nó. `booked_on` là một ngày, nên mọi bút toán của một thẻ trong một ngày đều là peer và cùng nhận số dư cuối ngày. Cho tới tháng 4 chưa thẻ nào có hai bút toán trong một ngày, vì vậy query trông có vẻ đúng suốt nhiều tháng. Frame ROWS cho mỗi dòng một tổng riêng, nhưng thứ tự giữa các peer vẫn tuỳ vào những gì phép quét và phép sort tình cờ trả về, và một lệnh UPDATE có thể dời dòng đi chỗ khác. Thêm `entry_id` duy nhất vào thứ tự của window vừa xoá bỏ peer vừa xác định thứ tự. Với một thứ tự duy nhất, RANGE và ROWS cho cùng kết quả; viết thêm `ROWS` nói rõ ý định và giúp engine khỏi phải tìm peer. Quy tắc nên nhớ: ORDER BY của một window nên kết thúc bằng một khoá duy nhất, trừ khi bạn chủ ý muốn các giá trị bằng nhau được đối xử như nhau.',
  ),
};
