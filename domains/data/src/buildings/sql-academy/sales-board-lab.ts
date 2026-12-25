import { L, same, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type LabCheckResult, type LabConfig, type LabDefinition, type Trace, type TraceLink, type TraceNode } from '@techverse/lab-engine';
import { groupBy, rowsPanel, sum, type Row } from './engine';
import { queryPacket } from './scenarios';
import { denseRank, frameSql, orderSql, rank, rowNumber, sumOver, windowed, type Frame, type OrderKey, type WindowFunction } from './window';

/**
 * A sales board built from raw payment events in three window steps: keep the
 * newest event of each payment, add up the last three calendar days per
 * branch, and mark the days with the two best amounts. Each step has a frame,
 * order or function that looks right and is not.
 */
type Dedupe = 'none' | 'distinct' | 'row_number' | 'rank';
type Newest = 'asc' | 'desc' | 'desc-id';
type FrameId = 'default' | 'rows' | 'range' | 'full';
type Best = 'row_number' | 'rank' | 'dense_rank';

interface Settings {
  dedupe: Dedupe;
  newest: Newest;
  partition: 'none' | 'branch';
  frame: FrameId;
  best: Best;
}

const COLUMNS = ['event_id', 'payment_id', 'branch', 'paid_on', 'amount', 'received_at'];

/** `event_id` follows the order of arrival; the queue delivers some events twice and sends corrections. */
const EVENTS: Row[] = (
  [
    [1, 'P1', 'Hanoi', '2026-05-01', 400, '05-01 09:00'],
    [2, 'P2', 'Hanoi', '2026-05-01', 500, '05-01 11:00'],
    [3, 'P3', 'Hanoi', '2026-05-02', 300, '05-02 10:00'],
    [4, 'P3', 'Hanoi', '2026-05-02', 700, '05-02 10:00'],
    [5, 'P4', 'Hanoi', '2026-05-05', 900, '05-05 15:00'],
    [6, 'P4', 'Hanoi', '2026-05-05', 900, '05-05 15:02'],
    [7, 'P5', 'Hanoi', '2026-05-06', 200, '05-06 08:30'],
    [8, 'P6', 'Saigon', '2026-05-01', 600, '05-01 12:00'],
    [9, 'P7', 'Saigon', '2026-05-02', 800, '05-02 13:00'],
    [10, 'P7', 'Saigon', '2026-05-02', 350, '05-02 18:00'],
    [11, 'P8', 'Saigon', '2026-05-03', 450, '05-03 09:30'],
    [12, 'P9', 'Saigon', '2026-05-06', 600, '05-06 17:00'],
  ] as const
).map((cells) => Object.fromEntries(COLUMNS.map((column, index) => [column, cells[index]])));

const PAYMENTS = new Set(EVENTS.map((event) => event.payment_id)).size;

const FRAMES: Record<FrameId, Frame | undefined> = {
  default: undefined,
  rows: { mode: 'ROWS', start: 2, end: 'current' },
  range: { mode: 'RANGE', start: 2, end: 'current' },
  full: { mode: 'ROWS', start: 'unbounded', end: 'unbounded' },
};
const BEST: Record<Best, WindowFunction> = { row_number: rowNumber, rank, dense_rank: denseRank };

function newestKeys(newest: Newest): OrderKey[] {
  if (newest === 'asc') return [{ column: 'received_at' }];
  if (newest === 'desc') return [{ column: 'received_at', desc: true }];
  return [{ column: 'received_at', desc: true }, { column: 'event_id', desc: true }];
}

function deduplicate(settings: Settings): Row[] {
  if (settings.dedupe === 'none') return EVENTS;
  if (settings.dedupe === 'distinct') {
    // DISTINCT over the columns the board needs: it removes equal rows, and a correction is not an equal row.
    const seen = new Set<string>();
    return EVENTS.filter((event) => {
      const key = JSON.stringify([event.payment_id, event.branch, event.paid_on, event.amount]);
      return seen.has(key) ? false : Boolean(seen.add(key));
    });
  }
  const fn = settings.dedupe === 'rank' ? rank : rowNumber;
  return windowed(EVENTS, { partitionBy: ['payment_id'], orderBy: newestKeys(settings.newest) }, { rn: fn }).filter((row) => row.rn === 1);
}

/** The event that arrived last for every payment, found without any window function. */
function latestEvents(): Map<string, number> {
  const latest = new Map<string, number>();
  for (const event of EVENTS) latest.set(String(event.payment_id), Number(event.event_id));
  return latest;
}

/** Payments whose chosen row depends on how ties happen to be sorted. */
function tiedPayments(settings: Settings): string[] {
  if (settings.dedupe !== 'row_number') return [];
  const first = windowed(EVENTS, { partitionBy: ['payment_id'], orderBy: newestKeys(settings.newest) }, { r: rank }).filter((row) => row.r === 1);
  const ids = first.map((row) => String(row.payment_id));
  return [...new Set(ids.filter((id, index) => ids.indexOf(id) !== index))];
}

interface Board {
  kept: Row[];
  rows: Row[];
}

function build(settings: Settings): Board {
  const kept = deduplicate(settings);
  const daily = groupBy(kept, ['branch', 'paid_on'], { revenue: sum('amount') });
  const partitionBy = settings.partition === 'branch' ? ['branch'] : [];
  const rolling = windowed(daily, { partitionBy, orderBy: [{ column: 'paid_on' }], frame: FRAMES[settings.frame] }, { last_3_days: sumOver('revenue') });
  const ranked = windowed(rolling, { partitionBy, orderBy: [{ column: 'revenue', desc: true }] }, { place: BEST[settings.best] });
  const rows = ranked
    .map((row): Row => ({ ...row, best: Number(row.place) <= 2 ? 'yes' : '' }))
    .sort((a, b) => (String(a.branch) + String(a.paid_on) < String(b.branch) + String(b.paid_on) ? -1 : 1));
  return { kept, rows };
}

/** The right answers, worked out with plain loops from the newest events. */
export function expectedBoard(): Row[] {
  const newest = new Set(latestEvents().values());
  const daily = groupBy(EVENTS.filter((event) => newest.has(Number(event.event_id))), ['branch', 'paid_on'], { revenue: sum('amount') });
  const day = (row: Row) => Number(String(row.paid_on).slice(8));
  return daily.map((row) => {
    const branch = daily.filter((other) => other.branch === row.branch);
    const last = branch.filter((other) => day(other) <= day(row) && day(other) >= day(row) - 2).reduce((total, other) => total + Number(other.revenue), 0);
    const amounts = [...new Set(branch.map((other) => Number(other.revenue)))].sort((a, b) => b - a).slice(0, 2);
    return { ...row, last_3_days: last, best: amounts.includes(Number(row.revenue)) ? 'yes' : '' };
  });
}

function boardSql(settings: Settings): string {
  const partition = settings.partition === 'branch' ? 'PARTITION BY branch ' : '';
  const frame = frameSql(FRAMES[settings.frame]);
  const latest: Record<Dedupe, string> = {
    none: 'SELECT * FROM payment_events',
    distinct: 'SELECT DISTINCT payment_id, branch, paid_on, amount FROM payment_events',
    row_number: `SELECT * FROM (\n    SELECT e.*, ROW_NUMBER() OVER (PARTITION BY payment_id ORDER BY ${orderSql(newestKeys(settings.newest))}) AS rn\n    FROM payment_events e\n  ) x WHERE rn = 1`,
    rank: `SELECT * FROM (\n    SELECT e.*, RANK() OVER (PARTITION BY payment_id ORDER BY ${orderSql(newestKeys(settings.newest))}) AS rn\n    FROM payment_events e\n  ) x WHERE rn = 1`,
  };
  return `WITH latest AS (\n  ${latest[settings.dedupe]}\n), daily AS (\n  SELECT branch, paid_on, SUM(amount) AS revenue\n  FROM latest GROUP BY branch, paid_on\n)\nSELECT branch, paid_on, revenue,\n       SUM(revenue) OVER (${partition}ORDER BY paid_on${frame ? `\n         ${frame}` : ''}) AS last_3_days,\n       ${settings.best.toUpperCase()}() OVER (${partition}ORDER BY revenue DESC) <= 2 AS best\nFROM daily\nORDER BY branch, paid_on;`;
}

const NODES: TraceNode[] = [
  { id: 'events', kind: 'queue', label: same('payment_events'), caption: L(`${EVENTS.length} events, ${PAYMENTS} payments`, `${EVENTS.length} sự kiện, ${PAYMENTS} khoản thanh toán`), position: { x: 0, y: 100 } },
  { id: 'latest', kind: 'stage', label: L('latest', 'latest'), caption: L('one row per payment', 'mỗi khoản một dòng'), position: { x: 260, y: 100 } },
  { id: 'daily', kind: 'stage', label: L('daily', 'daily'), caption: 'GROUP BY branch, paid_on', position: { x: 520, y: 100 } },
  { id: 'window', kind: 'stage', label: same('WindowAgg'), caption: L('rolling sum, ranking', 'tổng trượt, xếp hạng'), position: { x: 780, y: 100 } },
  { id: 'board', kind: 'client', label: L('Sales board', 'Bảng doanh số'), position: { x: 1040, y: 100 } },
];
const LINKS: TraceLink[] = [
  { id: 'events-latest', a: 'events', b: 'latest', logical: true },
  { id: 'latest-daily', a: 'latest', b: 'daily', logical: true },
  { id: 'daily-window', a: 'daily', b: 'window', logical: true },
  { id: 'window-board', a: 'window', b: 'board', logical: true },
];

function simulate(settings: Settings): Trace {
  const t = traceBuilder({ id: 'sql-sales-board', title: L('From payment events to the sales board', 'Từ sự kiện thanh toán tới bảng doanh số'), nodes: NODES, links: LINKS, lanes: ['events', 'latest', 'daily', 'window', 'board'] });
  const { kept, rows } = build(settings);
  const latest = latestEvents();
  const tied = tiedPayments(settings);
  const extra = kept.length - PAYMENTS;
  const outdated = kept.filter((row) => latest.get(String(row.payment_id)) !== row.event_id && EVENTS.some((event) => event.event_id === latest.get(String(row.payment_id)) && event.amount !== row.amount)).length;

  t.phase(L('Deduplicate', 'Khử trùng'));
  t.hop('events', 'latest', { duration: 30, title: L(`${EVENTS.length} events`, `${EVENTS.length} sự kiện`), detail: L('The queue delivers at least once, and the payment service sends a new event when it corrects an amount.', 'Hàng đợi giao ít nhất một lần, và dịch vụ thanh toán gửi một sự kiện mới khi nó sửa số tiền.'), packet: queryPacket('board', boardSql(settings)), state: [rowsPanel('events', same('payment_events'), COLUMNS, EVENTS)] });
  t.local('latest', {
    duration: 30,
    status: extra === 0 && outdated === 0 && tied.length === 0 ? 'success' : 'error',
    title: L(`${kept.length} rows for ${PAYMENTS} payments`, `${kept.length} dòng cho ${PAYMENTS} khoản thanh toán`),
    detail:
      extra > 0
        ? L(`${extra} rows too many: some payments still have more than one row, and every one of them will be added up.`, `Thừa ${extra} dòng: vài khoản thanh toán vẫn có nhiều hơn một dòng, và dòng nào cũng sẽ được cộng vào.`)
        : tied.length > 0
          ? L(`One row per payment, but for ${tied.join(', ')} two events tie for first place. Which of them wins is not defined.`, `Mỗi khoản một dòng, nhưng với ${tied.join(', ')} có hai sự kiện đồng hạng nhất. Dòng nào thắng là điều không xác định.`)
          : outdated > 0
            ? L(`One row per payment, but ${outdated} of them carry an amount that was corrected later.`, `Mỗi khoản một dòng, nhưng ${outdated} dòng mang số tiền đã được sửa về sau.`)
            : L('One row per payment, and each one is the newest event.', 'Mỗi khoản một dòng, và dòng nào cũng là sự kiện mới nhất.'),
    state: [rowsPanel('latest', same('latest'), ['event_id', 'payment_id', 'branch', 'paid_on', 'amount'], kept)],
  });

  t.phase(L('One row per branch and day', 'Mỗi chi nhánh và ngày một dòng'));
  t.hop('latest', 'daily', { duration: 20, title: same('GROUP BY branch, paid_on'), detail: L('Days without a payment have no row at all. Hanoi sold nothing on 3 and 4 May.', 'Ngày không có thanh toán thì hoàn toàn không có dòng nào. Hà Nội không bán được gì vào ngày 3 và 4 tháng 5.') });
  t.hop('daily', 'window', { duration: 20, title: L(`${rows.length} rows`, `${rows.length} dòng`), detail: L('Two window functions now run over the daily rows.', 'Giờ hai window function chạy trên các dòng theo ngày.') });

  const expected = new Map(expectedBoard().map((row) => [`${row.branch} ${row.paid_on}`, row]));
  const truth = (row: Row) => expected.get(`${row.branch} ${row.paid_on}`);
  const wrongRevenue = rows.filter((row) => truth(row)?.revenue !== row.revenue).length;
  const wrongRolling = rows.filter((row) => truth(row)?.last_3_days !== row.last_3_days).length;
  const wrongBest = rows.filter((row) => truth(row)?.best !== row.best).length;
  t.phase(L('Windows', 'Các window'));
  t.local('window', {
    duration: 30,
    status: wrongRolling === 0 ? 'success' : 'error',
    title: L(`Rolling sum: ${wrongRolling} of ${rows.length} wrong`, `Tổng trượt: sai ${wrongRolling} trên ${rows.length}`),
    detail:
      settings.frame === 'rows'
        ? L('`ROWS … 2 PRECEDING` counts rows. On 5 May it reaches back over the days without sales to 1 May.', '`ROWS … 2 PRECEDING` đếm số dòng. Vào ngày 5/5 nó với ngược qua những ngày không bán được gì, tới tận 1/5.')
        : settings.frame === 'range'
          ? L('`RANGE … INTERVAL` compares dates, so a day without a row simply adds nothing.', '`RANGE … INTERVAL` so sánh ngày, nên một ngày không có dòng nào đơn giản là không cộng thêm gì.')
          : L('This frame starts at the beginning of the partition, so the sum never lets go of old days.', 'Frame này bắt đầu từ đầu partition, nên tổng không bao giờ buông những ngày cũ.'),
    state: [rowsPanel('rolling', L('Rolling sum', 'Tổng trượt'), ['branch', 'paid_on', 'revenue', 'last_3_days', 'expected'], rows.map((row) => ({ ...row, expected: truth(row)?.last_3_days ?? null })))],
  });
  t.local('window', {
    duration: 30,
    status: wrongBest === 0 ? 'success' : 'error',
    title: L(`Best days: ${rows.filter((row) => row.best === 'yes').length} marked`, `Ngày tốt nhất: đánh dấu ${rows.filter((row) => row.best === 'yes').length}`),
    detail: L('The board marks every day that reached one of the two highest daily amounts of its branch, ties included.', 'Bảng đánh dấu mọi ngày đạt một trong hai mức doanh thu ngày cao nhất của chi nhánh, tính cả các ngày bằng nhau.'),
    state: [rowsPanel('best', L('Ranking', 'Xếp hạng'), ['branch', 'paid_on', 'revenue', 'place', 'best'], rows)],
  });

  t.phase(L('Publish', 'Công bố'));
  const ok = extra === 0 && outdated === 0 && tied.length === 0 && wrongRevenue === 0 && wrongRolling === 0 && wrongBest === 0;
  t.hop('window', 'board', {
    duration: 20,
    status: ok ? 'success' : 'error',
    title: ok ? L('The board is right', 'Bảng đúng') : L('The board is wrong', 'Bảng sai'),
    detail: ok ? L('Every number matches the payments.', 'Mọi con số khớp với các khoản thanh toán.') : L('The query ran without an error. Compare each step with what it should have produced.', 'Query chạy không lỗi. Hãy so từng bước với kết quả đáng lẽ phải có.'),
    state: [rowsPanel('board', L('Sales board', 'Bảng doanh số'), ['branch', 'paid_on', 'revenue', 'last_3_days', 'best'], rows)],
  });
  return t.build(
    {
      ok,
      code: ok ? 'correct' : 'wrong',
      summary: ok
        ? L(`${PAYMENTS} payments, ${rows.length} rows, every number right on every run.`, `${PAYMENTS} khoản thanh toán, ${rows.length} dòng, mọi con số đúng ở mọi lần chạy.`)
        : L(`${wrongRevenue} daily amounts, ${wrongRolling} rolling sums and ${wrongBest} marks are wrong.`, `Sai ${wrongRevenue} doanh thu ngày, ${wrongRolling} tổng trượt và ${wrongBest} dấu xếp hạng.`),
    },
    { kept: kept.length, extra, outdated, tied: tied.length, wrongRevenue, wrongRolling, wrongBest },
  );
}

const pick = <T extends string>(value: unknown, options: readonly T[], fallback: T): T => options.find((option) => option === value) ?? fallback;

const option = (value: string, label: LocalizedText) => ({ value, label });

export const salesBoardLab: LabDefinition = {
  driver: 'frontend-simulation',
  goal: L('Build a board with the revenue of each branch and day, the sum of the last three calendar days, and a mark on the best days, right on every run.', 'Dựng một bảng có doanh thu của từng chi nhánh theo ngày, tổng ba ngày dương lịch gần nhất, và dấu đánh những ngày tốt nhất, đúng ở mọi lần chạy.'),
  brief: L(
    `\`payment_events\` holds ${EVENTS.length} events for ${PAYMENTS} payments. The queue sometimes delivers an event twice, and when the payment service corrects an amount it sends another event with the same \`payment_id\`; the newest event counts, and \`event_id\` grows in the order of arrival. The board needs, per branch: \`revenue\` per day, \`last_3_days\` (that day and the two calendar days before it, where a day without sales counts as zero), and a mark on every day that reached one of the **two highest daily amounts**, including all days that tie. Choose the five parts of the query. Amounts are in thousands of VND.`,
    `\`payment_events\` chứa ${EVENTS.length} sự kiện của ${PAYMENTS} khoản thanh toán. Hàng đợi đôi khi giao một sự kiện hai lần, và khi dịch vụ thanh toán sửa số tiền, nó gửi thêm một sự kiện với cùng \`payment_id\`; sự kiện mới nhất là sự kiện được tính, và \`event_id\` tăng theo thứ tự tới. Với mỗi chi nhánh, bảng cần: \`revenue\` theo ngày, \`last_3_days\` (ngày đó và hai ngày dương lịch trước nó, ngày không bán được gì tính là 0), và dấu ở mọi ngày đạt một trong **hai mức doanh thu ngày cao nhất**, kể cả mọi ngày bằng nhau. Hãy chọn năm phần của query. Đơn vị là nghìn đồng.`,
  ),
  params: [
    {
      id: 'dedupe',
      kind: 'select',
      label: L('Keep one row per payment with', 'Giữ mỗi khoản một dòng bằng'),
      options: [option('none', L('nothing: use the events as they are', 'không gì cả: dùng nguyên các sự kiện')), option('distinct', same('SELECT DISTINCT')), option('row_number', same('ROW_NUMBER() … = 1')), option('rank', same('RANK() … = 1'))],
      default: 'distinct',
    },
    {
      id: 'newest',
      kind: 'select',
      label: L('Order inside a payment (used by ROW_NUMBER and RANK)', 'Thứ tự trong một khoản (dùng cho ROW_NUMBER và RANK)'),
      options: [option('asc', same('ORDER BY received_at')), option('desc', same('ORDER BY received_at DESC')), option('desc-id', same('ORDER BY received_at DESC, event_id DESC'))],
      default: 'desc',
    },
    {
      id: 'partition',
      kind: 'select',
      label: L('Partition of the two board windows', 'Partition của hai window trên bảng'),
      options: [option('none', L('none: one window over all rows', 'không có: một window trên mọi dòng')), option('branch', same('PARTITION BY branch'))],
      default: 'none',
    },
    {
      id: 'frame',
      kind: 'select',
      label: L('Frame of last_3_days', 'Frame của last_3_days'),
      options: [
        option('default', L('no frame clause', 'không có mệnh đề frame')),
        option('rows', same('ROWS BETWEEN 2 PRECEDING AND CURRENT ROW')),
        option('range', same("RANGE BETWEEN INTERVAL '2 days' PRECEDING AND CURRENT ROW")),
        option('full', same('ROWS BETWEEN UNBOUNDED PRECEDING AND UNBOUNDED FOLLOWING')),
      ],
      default: 'default',
    },
    {
      id: 'best',
      kind: 'select',
      label: L('Function that marks the best days (value <= 2)', 'Hàm đánh dấu ngày tốt nhất (giá trị <= 2)'),
      options: [option('row_number', same('ROW_NUMBER()')), option('rank', same('RANK()')), option('dense_rank', same('DENSE_RANK()'))],
      default: 'rank',
    },
  ],
  simulate(config: LabConfig) {
    return simulate({
      dedupe: pick(config.dedupe, ['none', 'distinct', 'row_number', 'rank'], 'distinct'),
      newest: pick(config.newest, ['asc', 'desc', 'desc-id'], 'desc'),
      partition: pick(config.partition, ['none', 'branch'], 'none'),
      frame: pick(config.frame, ['default', 'rows', 'range', 'full'], 'default'),
      best: pick(config.best, ['row_number', 'rank', 'dense_rank'], 'rank'),
    });
  },
  evaluate(trace): LabCheckResult[] {
    const facts = trace.facts ?? {};
    const value = (name: string) => Number(facts[name] ?? -1);
    return [
      { id: 'one-row', label: L('Every payment is counted exactly once', 'Mỗi khoản thanh toán được tính đúng một lần'), passed: value('extra') === 0, detail: L(`${value('kept')} rows for ${PAYMENTS} payments`, `${value('kept')} dòng cho ${PAYMENTS} khoản`) },
      { id: 'newest', label: L('Each payment counts with its newest amount', 'Mỗi khoản được tính với số tiền mới nhất'), passed: value('extra') === 0 && value('outdated') === 0 },
      {
        id: 'stable',
        label: L('Ties cannot change the result from run to run', 'Các giá trị bằng nhau không thể làm kết quả đổi giữa các lần chạy'),
        passed: value('tied') === 0,
        ...(value('tied') > 0 ? { detail: L('two events of one payment have the same received_at', 'hai sự kiện của một khoản có cùng received_at') } : {}),
      },
      { id: 'rolling', label: L('last_3_days covers three calendar days of one branch', 'last_3_days phủ đúng ba ngày dương lịch của một chi nhánh'), passed: value('wrongRolling') === 0, detail: L(`${value('wrongRolling')} wrong`, `${value('wrongRolling')} dòng sai`) },
      { id: 'best', label: L('All days with one of the two best amounts are marked, and no others', 'Mọi ngày đạt một trong hai mức cao nhất được đánh dấu, và không ngày nào khác'), passed: value('wrongBest') === 0, detail: L(`${value('wrongBest')} wrong`, `${value('wrongBest')} dòng sai`) },
    ];
  },
};
