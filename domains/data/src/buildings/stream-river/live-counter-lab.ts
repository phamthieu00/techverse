import { L, same } from '@techverse/i18n';
import { traceBuilder, type Label, type LabCheckResult, type LabConfig, type LabDefinition, type Trace, type TraceLink, type TraceNode } from '@techverse/lab-engine';
import { clock, delayFor, minute, runStream, sequence, type StreamEvent } from './stream';

/**
 * One evening hour of a counter "orders per minute". Three stores write to
 * three partitions. Some phones deliver late, the job crashes once, and one
 * store closes before the hour is over.
 */
type Sink = 'append' | 'upsert' | 'transactional';

interface Settings {
  bound: number;
  allowedLateness: number;
  sideOutput: boolean;
  idleAfter?: number;
  checkpointEvery: number;
  sink: Sink;
}

const START = 20 * 3600;
const END = START + 3600;
/** The third store closes. No more orders until tomorrow. */
const STORE_CLOSES = START + 40 * 60;
const CRASH = START + 25 * 60 + 55;
const RESTART_SECONDS = 10;
/** After a restart the job reads five times faster than records arrive. */
const CATCH_UP = 5;
const SIZE = 60;
/** Each window keeps the set of customers it has seen. */
const MB_PER_WINDOW = 25;

const LIMITS = { delay: 45, counted: 0.99, stateMb: 300 };

function orders(): StreamEvent[] {
  const next = sequence(20_260_410);
  const result: StreamEvent[] = [];
  for (let time = START; time < END; time += 1) {
    for (let partition = 0; partition < 3; partition += 1) {
      if (partition === 2 && time >= STORE_CLOSES) continue;
      if (next() < 0.7) result.push({ id: result.length, partition, eventTime: time, arrival: time + delayFor(next()) });
    }
  }
  return result;
}

interface Hour {
  total: number;
  counted: number;
  lost: number;
  kept: number;
  extraRows: number;
  worstDelay: number;
  worstWindow: number;
  stateMb: number;
  backAt: number;
  rows: { window: number; rows: number; count: number; delay: number }[];
}

export function runHour(settings: Settings): Hour {
  const events = orders();
  const savedAt = START + Math.floor((CRASH - START) / settings.checkpointEvery) * settings.checkpointEvery;
  const backAt = Math.ceil(CRASH + RESTART_SECONDS + (CRASH - savedAt) / CATCH_UP);
  const run = runStream(events, { size: SIZE, bound: settings.bound, allowedLateness: settings.allowedLateness, ...(settings.idleAfter === undefined ? {} : { idleAfter: settings.idleAfter }), partitions: 3, from: START, until: END + 900, outage: { from: CRASH, to: backAt } });
  // Everything written between the checkpoint and the crash is computed again.
  const repeated = run.firings.filter((firing) => firing.at > savedAt && firing.at < CRASH);
  const visible = (at: number) => (settings.sink === 'transactional' ? START + Math.ceil((at - START) / settings.checkpointEvery) * settings.checkpointEvery : at);
  // After 21:00 nothing arrives that could move the watermark, so the last five minutes are not judged.
  const windows = Array.from({ length: 55 }, (_, index) => START + index * SIZE);
  const rows = windows.map((window) => {
    const firings = run.firings.filter((firing) => firing.start === window);
    const again = settings.sink === 'append' ? repeated.filter((firing) => firing.start === window).length : 0;
    const first = firings[0];
    return { window, rows: settings.sink === 'upsert' ? Math.min(1, firings.length) : firings.length + again, count: firings.at(-1)?.count ?? 0, delay: (first ? visible(first.at) : END + 900) - window - SIZE };
  });
  const worst = rows.reduce((a, b) => (b.delay > a.delay ? b : a));
  const late = run.tooLate.length;
  return {
    total: events.length,
    counted: events.length - late,
    lost: settings.sideOutput ? 0 : late,
    kept: settings.sideOutput ? late : 0,
    extraRows: rows.reduce((sum, row) => sum + Math.max(0, row.rows - 1), 0),
    worstDelay: worst.delay,
    worstWindow: worst.window,
    stateMb: run.maxOpen * MB_PER_WINDOW,
    backAt,
    rows,
  };
}

const NODES: TraceNode[] = [
  { id: 'stores', kind: 'client', label: L('Three stores', 'Ba cửa hàng'), caption: L('one partition each', 'mỗi nơi một partition'), position: { x: 0, y: 120 } },
  { id: 'job', kind: 'process', label: L('Flink job', 'Job Flink'), caption: L('orders per minute', 'số đơn mỗi phút'), position: { x: 280, y: 120 } },
  { id: 'late', kind: 'queue', label: L('Late orders', 'Đơn tới muộn'), caption: L('side output', 'side output'), position: { x: 280, y: 300 } },
  { id: 'table', kind: 'database', label: L('Dashboard table', 'Bảng dashboard'), position: { x: 560, y: 120 } },
];
const LINKS: TraceLink[] = [
  { id: 'stores-job', a: 'stores', b: 'job' },
  { id: 'job-late', a: 'job', b: 'late' },
  { id: 'job-table', a: 'job', b: 'table' },
];

const SINK_TEXT: Record<Sink, string> = {
  append: 'INSERT INTO live_orders VALUES (?, ?)',
  upsert: 'INSERT ... ON CONFLICT (window_start) DO UPDATE',
  transactional: 'INSERT, committed with each checkpoint',
};

function jobLines(settings: Settings): string[] {
  return [
    `env.enableCheckpointing(${settings.checkpointEvery * 1000});`,
    `WatermarkStrategy.<Order>forBoundedOutOfOrderness(Duration.ofSeconds(${settings.bound}))`,
    ...(settings.idleAfter === undefined ? [] : [`    .withIdleness(Duration.ofSeconds(${settings.idleAfter}))`]),
    'orders.windowAll(TumblingEventTimeWindows.of(Duration.ofMinutes(1)))',
    ...(settings.allowedLateness === 0 ? [] : [`    .allowedLateness(Duration.ofSeconds(${settings.allowedLateness}))`]),
    ...(settings.sideOutput ? ['    .sideOutputLateData(lateOrders)'] : []),
    `// sink: ${SINK_TEXT[settings.sink]}`,
  ];
}

function simulate(settings: Settings): Trace {
  const hour = runHour(settings);
  const t = traceBuilder({ id: 'stream-live-counter', title: L('One evening of the live counter', 'Một buổi tối của bộ đếm trực tiếp'), nodes: NODES, links: LINKS, lanes: NODES.map((node) => node.id) });
  const share = hour.counted / hour.total;
  const quick = hour.worstDelay <= LIMITS.delay;
  const complete = share >= LIMITS.counted && hour.lost === 0;
  const single = hour.extraRows === 0;
  const small = hour.stateMb <= LIMITS.stateMb;
  const row = (at: number) => hour.rows[Math.floor((at - START) / SIZE)];
  const shown = [row(START + 10 * 60), row(CRASH - SIZE), row(CRASH), row(STORE_CLOSES), row(END - 6 * SIZE)];
  const percent = `${(share * 100).toFixed(1)}%`;
  t.phase(L('The job', 'Job'));
  t.local('job', { title: L('What you deploy', 'Thứ bạn triển khai'), detail: L('Flink 2.4, DataStream API, shortened.', 'Flink 2.4, DataStream API, đã rút gọn.'), state: [{ id: 'code', nodeId: 'job', title: L('Job', 'Job'), columns: ['Java'], rows: jobLines(settings).map((line): Label[] => [line]) }] });
  t.phase(L('An ordinary quarter of an hour', 'Mười lăm phút bình thường'));
  t.hop('stores', 'job', { title: L(`${hour.total} orders this hour`, `${hour.total} đơn trong giờ này`), detail: L('Most arrive within three seconds. About one in fifty needs longer than twenty seconds, and a few phones report minutes later.', 'Phần lớn tới trong vòng ba giây. Khoảng một trên năm mươi mất hơn hai mươi giây, và vài chiếc điện thoại báo về muộn nhiều phút.') });
  t.hop('job', 'late', { status: complete ? 'success' : 'error', title: L(`${percent} counted, ${hour.kept} set aside, ${hour.lost} lost`, `${percent} được đếm, ${hour.kept} để riêng, ${hour.lost} bị mất`), detail: L('A longer wait or a larger allowed lateness counts more of the late orders. What comes after that is dropped unless there is a side output.', 'Chờ lâu hơn hoặc allowed lateness lớn hơn thì đếm được nhiều đơn muộn hơn. Những gì tới sau nữa sẽ bị bỏ, trừ khi có side output.') });
  t.local('job', { status: small ? 'success' : 'error', title: L(`Up to ${hour.stateMb} MB of state`, `State lên tới ${hour.stateMb} MB`), detail: L(`Each open window remembers which customers it has seen, ${MB_PER_WINDOW} MB. A window stays until the watermark has passed its end plus the allowed lateness.`, `Mỗi cửa sổ đang mở nhớ những khách đã thấy, ${MB_PER_WINDOW} MB. Cửa sổ còn đó tới khi watermark vượt qua điểm cuối cộng với allowed lateness.`) });
  t.phase(L(`${clock(CRASH)}, a machine dies`, `${clock(CRASH)}, một máy chết`));
  t.local('job', { title: L(`Caught up at ${clock(hour.backAt)}`, `Bắt kịp lúc ${clock(hour.backAt)}`), detail: L(`The restart takes ${RESTART_SECONDS} seconds. Then everything since the last checkpoint is read and computed again.`, `Khởi động lại mất ${RESTART_SECONDS} giây. Sau đó mọi thứ từ checkpoint cuối được đọc và tính lại.`) });
  t.hop('job', 'table', { status: single ? 'success' : 'error', title: single ? L('One row per minute', 'Mỗi phút một dòng') : L(`${hour.extraRows} rows too many`, `Thừa ${hour.extraRows} dòng`), detail: single ? L('Corrections and repeated results replace the row of the same minute.', 'Các bản sửa và kết quả lặp lại thay thế dòng của chính phút đó.') : L('A late order or a replay publishes a minute again, and the table keeps both rows. The dashboard adds them up.', 'Một đơn muộn hoặc một lần đọc lại công bố thêm lần nữa cho cùng phút, và bảng giữ cả hai dòng. Dashboard cộng chúng vào nhau.') });
  t.phase(L(`${minute(STORE_CLOSES)}, one store closes`, `${minute(STORE_CLOSES)}, một cửa hàng đóng cửa`));
  t.hop('job', 'table', {
    status: quick ? 'success' : 'error',
    title: L(`Longest wait for a minute: ${hour.worstDelay} s (${minute(hour.worstWindow)})`, `Lần chờ lâu nhất cho một phút: ${hour.worstDelay} giây (${minute(hour.worstWindow)})`),
    detail: L('Measured from the end of the minute until its first result can be read.', 'Đo từ lúc phút đó kết thúc tới khi đọc được kết quả đầu tiên của nó.'),
    state: [{ id: 'rows', nodeId: 'table', title: L('Some minutes', 'Vài phút tiêu biểu'), columns: [L('minute', 'phút'), L('orders', 'số đơn'), L('rows', 'số dòng'), L('delay', 'độ trễ')], rows: shown.map((entry): Label[] => [minute(entry.window), String(entry.count), String(entry.rows), `${entry.delay} s`]) }],
  });
  t.phase(undefined);
  const ok = quick && complete && single && small;
  return t.build(
    { ok, code: ok ? 'live' : !quick ? 'too-slow' : !complete ? 'incomplete' : !single ? 'double-rows' : 'state-too-large', summary: ok ? L('Quick, complete, and calm through a crash and a closed store.', 'Nhanh, đầy đủ, và bình thản qua một sự cố lẫn một cửa hàng đóng cửa.') : !quick ? L('At some point of the evening the counter stands still.', 'Có lúc trong buổi tối bộ đếm đứng yên.') : !complete ? L('Orders are missing, and nobody can say which.', 'Có đơn bị thiếu, và không ai nói được là đơn nào.') : !single ? L('Some minutes are counted twice.', 'Có những phút bị đếm hai lần.') : L('Correct, and the job no longer fits into its memory.', 'Đúng, nhưng job không còn vừa bộ nhớ.') },
    { delay: hour.worstDelay, counted: Number(share.toFixed(4)), lost: hour.lost, extraRows: hour.extraRows, stateMb: hour.stateMb },
  );
}

const pick = <T extends string>(value: unknown, options: readonly T[], fallback: T): T => options.find((option) => option === value) ?? fallback;

export const liveCounterLab: LabDefinition = {
  driver: 'frontend-simulation',
  goal: L('Configure a streaming job so that the counter is quick, complete and free of double rows, through a crash and a closed store.', 'Cấu hình một job streaming sao cho bộ đếm nhanh, đầy đủ và không có dòng trùng, qua cả một sự cố lẫn một cửa hàng đóng cửa.'),
  brief: L(
    `A screen in the office shows **orders per minute** from three stores, each with its own Kafka partition. Between 20:00 and 21:00 three things happen: some phones send their orders late, a machine dies at ${clock(CRASH)}, and at ${minute(STORE_CLOSES)} the third store closes. Every minute must be on the screen at most ${LIMITS.delay} seconds after it ended. At least ${LIMITS.counted * 100}% of the orders must be counted, and the others must be kept somewhere. The table must have one row per minute. The job may use ${LIMITS.stateMb} MB of state.`,
    `Một màn hình trong văn phòng hiển thị **số đơn mỗi phút** từ ba cửa hàng, mỗi nơi có partition Kafka riêng. Từ 20:00 tới 21:00 có ba chuyện xảy ra: vài chiếc điện thoại gửi đơn muộn, một máy chết lúc ${clock(CRASH)}, và lúc ${minute(STORE_CLOSES)} cửa hàng thứ ba đóng cửa. Mỗi phút phải lên màn hình chậm nhất ${LIMITS.delay} giây sau khi nó kết thúc. Ít nhất ${LIMITS.counted * 100}% số đơn phải được đếm, và số còn lại phải được giữ ở đâu đó. Bảng phải có đúng một dòng mỗi phút. Job được dùng ${LIMITS.stateMb} MB state.`,
  ),
  params: [
    { id: 'bound', kind: 'select', label: L('How far the watermark stays behind the newest event', 'Watermark đi sau sự kiện mới nhất bao xa'), options: ['0', '10', '120'].map((value) => ({ value, label: L(`${value} seconds`, `${value} giây`) })), default: '0' },
    { id: 'lateness', kind: 'select', label: L('Allowed lateness', 'Allowed lateness'), help: L('A window that has fired is kept for this long and can still be corrected.', 'Cửa sổ đã ra kết quả được giữ thêm ngần này và vẫn sửa được.'), options: [
      { value: '0', label: L('0 (default)', '0 (mặc định)') },
      { value: '180', label: L('3 minutes', '3 phút') },
      { value: '3600', label: L('1 hour', '1 giờ') },
    ], default: '0' },
    { id: 'sideOutput', kind: 'toggle', label: L('Send orders that are too late to a side output', 'Đưa đơn quá muộn vào side output'), default: false },
    { id: 'idle', kind: 'select', label: L('Ignore a partition without records after', 'Bỏ qua partition không có bản ghi sau'), options: [
      { value: 'off', label: L('never (default)', 'không bao giờ (mặc định)') },
      { value: '30', label: L('30 seconds', '30 giây') },
      { value: '600', label: L('10 minutes', '10 phút') },
    ], default: 'off' },
    { id: 'checkpoint', kind: 'select', label: L('A checkpoint every', 'Checkpoint mỗi'), options: [
      { value: '10', label: L('10 seconds', '10 giây') },
      { value: '60', label: L('1 minute', '1 phút') },
      { value: '600', label: L('10 minutes', '10 phút') },
    ], default: '60' },
    { id: 'sink', kind: 'select', label: L('How results reach the table', 'Kết quả vào bảng bằng cách nào'), options: [
      { value: 'append', label: L('INSERT a row', 'INSERT một dòng') },
      { value: 'transactional', label: L('INSERT, committed with the checkpoint', 'INSERT, commit cùng checkpoint') },
      { value: 'upsert', label: L('Upsert by minute', 'Upsert theo phút') },
    ], default: 'append' },
  ],
  simulate(config: LabConfig) {
    const idle = pick(config.idle, ['off', '30', '600'], 'off');
    return simulate({
      bound: Number(pick(config.bound, ['0', '10', '120'], '0')),
      allowedLateness: Number(pick(config.lateness, ['0', '180', '3600'], '0')),
      sideOutput: config.sideOutput === true,
      ...(idle === 'off' ? {} : { idleAfter: Number(idle) }),
      checkpointEvery: Number(pick(config.checkpoint, ['10', '60', '600'], '60')),
      sink: pick(config.sink, ['append', 'transactional', 'upsert'], 'append'),
    });
  },
  evaluate(trace): LabCheckResult[] {
    const facts = trace.facts ?? {};
    const counted = Number(facts.counted);
    const lost = Number(facts.lost);
    return [
      { id: 'delay', label: L(`Every minute is visible within ${LIMITS.delay} seconds`, `Mỗi phút hiện ra trong vòng ${LIMITS.delay} giây`), passed: Number(facts.delay) <= LIMITS.delay, detail: same(`${String(facts.delay)} s`) },
      { id: 'complete', label: L(`At least ${LIMITS.counted * 100}% of the orders are counted, none is lost`, `Ít nhất ${LIMITS.counted * 100}% số đơn được đếm, không đơn nào bị mất`), passed: counted >= LIMITS.counted && lost === 0, detail: L(`${(counted * 100).toFixed(1)}%, ${lost} lost`, `${(counted * 100).toFixed(1)}%, mất ${lost}`) },
      { id: 'single', label: L('The table has one row per minute', 'Bảng có đúng một dòng mỗi phút'), passed: Number(facts.extraRows) === 0, detail: L(`${String(facts.extraRows)} rows too many`, `thừa ${String(facts.extraRows)} dòng`) },
      { id: 'state', label: L(`The state stays below ${LIMITS.stateMb} MB`, `State dưới ${LIMITS.stateMb} MB`), passed: Number(facts.stateMb) <= LIMITS.stateMb, detail: same(`${String(facts.stateMb)} MB`) },
    ];
  },
};
