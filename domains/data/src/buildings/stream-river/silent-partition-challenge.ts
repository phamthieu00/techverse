import { L, same, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type ChallengeDefinition, type Label, type Trace, type TraceLink, type TraceNode } from '@techverse/lab-engine';
import { psql } from '../../sim/table';
import { clock, delayFor, minute, runStream, sequence, type StreamEvent, type StreamRun } from './stream';

/**
 * Orders of four warehouses, one Kafka partition each. At 22:00 the warehouse
 * in Huế closes for stocktaking and its partition goes silent. The watermark
 * of the job is the minimum over all partitions, so event time stops.
 */
type FixId = 'restart' | 'parallelism' | 'bound' | 'idleness' | 'processing-time';

const WAREHOUSES = ['hanoi', 'danang', 'saigon', 'hue'];
const FROM = 21 * 3600 + 1800;
const SILENT = 22 * 3600;
const NOW = 22 * 3600 + 45 * 60;
/** Ten minutes after the change, the result is looked at. */
const LATER = NOW + 600;
const SIZE = 60;
const BOUND = 10;
const IDLE_SECONDS = 60;
/** The screen may be this many minutes behind. */
const ALLOWED_BEHIND = 3 * 60;

const STREAM: StreamEvent[] = (() => {
  const next = sequence(5_309);
  const result: StreamEvent[] = [];
  for (let time = FROM; time < LATER; time += 1) {
    WAREHOUSES.forEach((_, partition) => {
      if (partition === 3 && time >= SILENT) return;
      // Short delays only: late events are not today's problem.
      if (next() < 0.5) result.push({ id: result.length, partition, eventTime: time, arrival: time + Math.min(8, delayFor(next())) });
    });
  }
  return result;
})();

const BASE = { size: SIZE, bound: BOUND, allowedLateness: 0, partitions: WAREHOUSES.length, from: FROM };
const today = (() => {
  let cached: StreamRun | undefined;
  return () => (cached ??= runStream(STREAM, { ...BASE, until: NOW }));
})();

function runWith(fix?: FixId): StreamRun {
  if (fix === undefined) return today();
  if (fix === 'processing-time') {
    // Records already read are not read again: the new job starts at the stored offsets.
    const before = today();
    const after = runStream(STREAM.filter((event) => event.arrival > NOW), { ...BASE, processingTime: true, from: NOW, until: LATER });
    return { ...after, firings: [...before.firings, ...after.firings] };
  }
  const restart = { at: NOW, ...(fix === 'idleness' ? { idleAfter: IDLE_SECONDS } : {}), ...(fix === 'parallelism' ? { partitions: WAREHOUSES.length * 2 } : {}) };
  if (fix !== 'bound') return runStream(STREAM, { ...BASE, until: LATER, restart });
  const wider = runStream(STREAM, { ...BASE, bound: 600, until: LATER, restart });
  return { ...wider, firings: today().firings };
}

const truth = (start: number) => STREAM.filter((event) => event.eventTime >= start && event.eventTime < start + SIZE).length;

/** Windows that should be on the screen, and what became of them. */
function judge(run: StreamRun, now: number) {
  const due = Array.from({ length: Math.floor((now - ALLOWED_BEHIND - FROM) / SIZE) }, (_, index) => FROM + index * SIZE);
  const counts = new Map(run.firings.map((firing) => [firing.start, firing.count]));
  const missing = due.filter((start) => !counts.has(start)).length;
  const wrong = due.filter((start) => counts.has(start) && counts.get(start) !== truth(start)).length;
  const last = Math.max(...counts.keys());
  return { due: due.length, missing, wrong, last, stalled: now - last - SIZE > ALLOWED_BEHIND, counts };
}

const NODES: TraceNode[] = [
  { id: 'warehouses', kind: 'client', label: L('Four warehouses', 'Bốn kho hàng'), position: { x: 0, y: 130 } },
  { id: 'topic', kind: 'queue', label: L('Topic orders', 'Topic orders'), caption: L('one partition per warehouse', 'mỗi kho một partition'), position: { x: 240, y: 130 } },
  { id: 'window', kind: 'process', label: L('Window operator', 'Operator cửa sổ'), caption: L('orders per minute', 'số đơn mỗi phút'), position: { x: 480, y: 130 } },
  { id: 'dashboard', kind: 'database', label: L('Dashboard', 'Dashboard'), position: { x: 720, y: 130 } },
];
const LINKS: TraceLink[] = [
  { id: 'warehouses-topic', a: 'warehouses', b: 'topic' },
  { id: 'topic-window', a: 'topic', b: 'window' },
  { id: 'window-dashboard', a: 'window', b: 'dashboard' },
];

const FIX_STEP: Record<FixId, { title: LocalizedText; detail: LocalizedText }> = {
  restart: { title: L('Stop with a savepoint and start again', 'Dừng với savepoint rồi chạy lại'), detail: L('The same program with the same state.', 'Cùng chương trình, cùng state.') },
  parallelism: { title: L(`Source parallelism ${WAREHOUSES.length * 2}`, `Parallelism của source: ${WAREHOUSES.length * 2}`), detail: L(`Twice as many readers for ${WAREHOUSES.length} partitions.`, `Gấp đôi số bộ đọc cho ${WAREHOUSES.length} partition.`) },
  bound: { title: same('forBoundedOutOfOrderness(Duration.ofMinutes(10))'), detail: L('The watermark stays ten minutes behind instead of ten seconds.', 'Watermark đi sau mười phút thay vì mười giây.') },
  idleness: { title: same(`.withIdleness(Duration.ofSeconds(${IDLE_SECONDS}))`), detail: L('The job starts again from a savepoint, with the open windows in its state.', 'Job chạy lại từ savepoint, mang theo các cửa sổ đang mở trong state.') },
  'processing-time': { title: same('TumblingProcessingTimeWindows.of(Duration.ofMinutes(1))'), detail: L('Windows now follow the clock of the machine. The old window state does not fit the new operator and is left behind.', 'Cửa sổ giờ theo đồng hồ của máy. State cửa sổ cũ không khớp với operator mới nên bị bỏ lại.') },
};

function run(fix?: FixId): Trace {
  const result = runWith(fix);
  const now = fix === undefined ? NOW : LATER;
  const verdict = judge(result, now);
  const ok = !verdict.stalled && verdict.missing === 0 && verdict.wrong === 0;
  const received = STREAM.filter((event) => event.arrival > now - 60 && event.arrival <= now).length;
  const sample = [SILENT - 120, SILENT - 60, SILENT, SILENT + 1200, NOW - 60, now - 240];
  const t = traceBuilder({ id: fix ? `stream-silent-${fix}` : 'stream-silent', title: L(`Orders per minute, seen at ${minute(now)}`, `Số đơn mỗi phút, nhìn lúc ${minute(now)}`), nodes: NODES, links: LINKS, lanes: NODES.map((node) => node.id) });
  if (fix) {
    t.phase(L('Your change', 'Thay đổi của bạn'));
    t.local('window', FIX_STEP[fix]);
  }
  t.phase(L('The stream', 'Luồng dữ liệu'));
  t.hop('warehouses', 'topic', { title: L(`${received} orders in the last minute`, `${received} đơn trong phút vừa qua`), detail: L('Customers are buying.', 'Khách vẫn đang mua hàng.') });
  t.hop('topic', 'window', { title: L('The job reads all of them', 'Job đọc hết tất cả'), detail: L(`Nothing waits in the topic. The state holds ${result.open} open windows.`, `Không có gì chờ trong topic. State đang giữ ${result.open} cửa sổ mở.`) });
  t.phase(L('The screen', 'Màn hình'));
  t.hop('window', 'dashboard', {
    status: ok ? 'success' : 'error',
    title: L(`The newest minute is ${minute(verdict.last)}`, `Phút mới nhất là ${minute(verdict.last)}`),
    detail: ok ? L('Every minute is there, with the right number.', 'Đủ mọi phút, với con số đúng.') : verdict.stalled ? L('No error, no restart, and no new numbers.', 'Không lỗi, không restart, và cũng không có số mới.') : L(`New numbers again, but ${verdict.missing} minutes are missing and ${verdict.wrong} are wrong.`, `Lại có số mới, nhưng thiếu ${verdict.missing} phút và sai ${verdict.wrong} phút.`),
    state: [{ id: 'screen', nodeId: 'dashboard', title: L('Some minutes', 'Vài phút tiêu biểu'), columns: [L('minute', 'phút'), L('on the screen', 'trên màn hình'), L('in the topic', 'trong topic')], rows: sample.map((start): Label[] => [minute(start), verdict.counts.has(start) ? String(verdict.counts.get(start)) : '-', String(truth(start))]) }],
  });
  t.phase(undefined);
  return t.build({ ok, code: ok ? 'flowing' : verdict.stalled ? 'stalled' : 'wrong-minutes', summary: ok ? L('Event time moves again, and the windows that were held back are complete.', 'Event time lại trôi, và các cửa sổ bị giữ lại đều đầy đủ.') : verdict.stalled ? L('Events flow in, results do not flow out.', 'Sự kiện vẫn vào, kết quả thì không ra.') : L('The screen moves, and part of the evening is gone.', 'Màn hình chạy lại, và một phần buổi tối đã mất.') }, { last: minute(verdict.last), missing: verdict.missing, wrong: verdict.wrong, open: result.open });
}

const FEEDBACK: Record<FixId, LocalizedText> = {
  restart: L('The state comes back, and so does the silence. After a restart every partition begins without a watermark and has to earn one with a record. One partition has none to offer, so the minimum is now even further back.', 'State trở lại, và sự im lặng cũng vậy. Sau khi khởi động lại, partition nào cũng bắt đầu mà chưa có watermark, phải có bản ghi thì mới có. Một partition không có bản ghi nào, nên giá trị nhỏ nhất giờ còn lùi xa hơn.'),
  parallelism: L('A partition is read by one reader. The additional readers have nothing to read, so they send no watermark either, and the window operator now waits for them as well. The job was not short of capacity: there was no lag and no backpressure.', 'Mỗi partition do một bộ đọc phụ trách. Các bộ đọc thêm vào không có gì để đọc nên cũng không gửi watermark, và giờ operator cửa sổ phải chờ cả chúng. Job không thiếu năng lực: không có lag và không có backpressure.'),
  bound: L('The bound says how far out of order events may be **within** a partition that has events. A larger one moves the watermark back, never forward.', 'Khoảng chờ (bound) cho biết sự kiện được phép lộn xộn tới đâu **bên trong** một partition có sự kiện. Tăng nó lên chỉ kéo watermark lùi lại, không bao giờ đẩy tới.'),
  idleness: L('After a minute without records the silent partition is marked idle and no longer counts for the minimum. The watermark jumps to the other three, and all windows that were waiting in the state come out at once, with the right numbers. When the warehouse sends orders again, its partition takes part again.', 'Sau một phút không có bản ghi, partition im lặng bị đánh dấu idle và không còn được tính vào giá trị nhỏ nhất. Watermark nhảy tới mức của ba partition kia, và mọi cửa sổ đang chờ trong state tuôn ra cùng lúc với con số đúng. Khi kho đó có đơn trở lại, partition của nó lại tham gia.'),
  'processing-time': L('The clock of a machine never stops, so there are results again. But the windows that were waiting in the state are lost, their orders are already read, and from now on an order counts for the minute in which it arrived. The next replay or delay will put thousands into one minute.', 'Đồng hồ của máy không bao giờ dừng, nên lại có kết quả. Nhưng các cửa sổ đang chờ trong state đã mất, đơn của chúng thì đã đọc rồi, và từ nay mỗi đơn được tính cho phút mà nó tới nơi. Lần đọc lại hoặc chậm trễ tiếp theo sẽ dồn hàng nghìn đơn vào một phút.'),
};

const offsets = (partition: number, until: number) => STREAM.filter((event) => event.partition === partition && event.arrival <= until).length;

export const silentPartitionChallenge: ChallengeDefinition = {
  brief: L(
    `The screen in the operations room shows orders per minute. It is ${minute(NOW)}, and the newest minute on it is ${minute(judge(today(), NOW).last)}. The Flink job is \`RUNNING\`, it has not restarted, its checkpoints succeed, and nobody has deployed anything today. Orders keep arriving: customers get their confirmations. Somebody has already suggested to restart the job, and somebody else wants more machines.`,
    `Màn hình trong phòng vận hành hiển thị số đơn mỗi phút. Bây giờ là ${minute(NOW)}, và phút mới nhất trên đó là ${minute(judge(today(), NOW).last)}. Job Flink đang \`RUNNING\`, không hề restart, checkpoint vẫn thành công, và hôm nay không ai triển khai gì. Đơn hàng vẫn tới: khách vẫn nhận được xác nhận. Đã có người đề nghị restart job, còn người khác thì muốn thêm máy.`,
  ),
  objective: L(`Ten minutes after your change the screen is at most ${ALLOWED_BEHIND / 60} minutes behind, and no minute of the evening is missing or wrong.`, `Mười phút sau thay đổi của bạn, màn hình trễ tối đa ${ALLOWED_BEHIND / 60} phút, và không phút nào trong buổi tối bị thiếu hay sai.`),
  symptom: () => run(),
  diagnostics: [
    {
      id: 'load',
      label: L('Is the job overloaded?', 'Job có bị quá tải không?'),
      command: 'metrics window-operator numRecordsInPerSecond busyTimeMsPerSecond backPressuredTimeMsPerSecond',
      run: () => { const rate = STREAM.filter((event) => event.arrival > NOW - 60 && event.arrival <= NOW).length / 60; return psql(['metric', 'value'], [['numRecordsInPerSecond', Number(rate.toFixed(2))], ['busyTimeMsPerSecond', Math.round(rate * 6)], ['backPressuredTimeMsPerSecond', 0]]); },
    },
    {
      id: 'lag',
      label: L('Is anything waiting in the topic?', 'Có gì đang chờ trong topic không?'),
      command: 'kafka-consumer-groups.sh --bootstrap-server kafka:9092 --describe --group live-counter',
      run: () => [['GROUP', 'TOPIC', 'PARTITION', 'CURRENT-OFFSET', 'LOG-END-OFFSET', 'LAG'], ...WAREHOUSES.map((_, partition) => ['live-counter', 'orders', String(partition), String(offsets(partition, NOW)), String(offsets(partition, NOW)), '0'])].map((row) => row.map((cell) => cell.padEnd(15)).join(' ').trimEnd()).join('\n'),
    },
    {
      id: 'watermark',
      label: L('What time does the window operator think it is?', 'Operator cửa sổ nghĩ bây giờ là mấy giờ?'),
      command: 'metrics window-operator currentInputWatermark, once at 22:15, 22:30 and 22:45',
      run: () => psql(['wall_clock', 'currentInputWatermark'], [NOW - 1800, NOW - 900, NOW].map((now) => [clock(now), clock(runStream(STREAM, { ...BASE, until: now }).watermark)])),
    },
    {
      id: 'splits',
      label: L('Newest order in each partition', 'Đơn mới nhất trong từng partition'),
      command: 'SELECT kafka_partition, warehouse, COUNT(*) AS last_hour, MAX(ordered_at) AS newest FROM raw_orders GROUP BY 1, 2 ORDER BY 1',
      run: () => psql(['kafka_partition', 'warehouse', 'last_hour', 'newest'], WAREHOUSES.map((name, partition) => { const mine = STREAM.filter((event) => event.partition === partition && event.arrival <= NOW); return [partition, name, mine.filter((event) => event.eventTime > NOW - 3600).length, clock(Math.max(...mine.map((event) => event.eventTime)))]; })),
    },
    {
      id: 'state',
      label: L('How many windows are open?', 'Có bao nhiêu cửa sổ đang mở?'),
      command: 'window state, entries per checkpoint',
      run: () => psql(['checkpoint_at', 'open_windows'], [SILENT - 600, SILENT + 600, SILENT + 1800, NOW].map((now) => [minute(now), runStream(STREAM, { ...BASE, until: now }).open])),
    },
    {
      id: 'code',
      label: L('Read the watermark strategy', 'Đọc watermark strategy'),
      command: 'grep -n -A3 WatermarkStrategy LiveCounter.java',
      run: () => ['31:  WatermarkStrategy<Order> strategy = WatermarkStrategy', `32:      .<Order>forBoundedOutOfOrderness(Duration.ofSeconds(${BOUND}))`, '33-      .withTimestampAssigner((order, ts) -> order.orderedAt());', '34-  DataStream<Order> orders = env.fromSource(kafka, strategy, "orders");'].join('\n'),
    },
  ],
  fixes: [
    { id: 'restart', label: L('Take a savepoint and restart the job', 'Tạo savepoint rồi khởi động lại job') },
    { id: 'parallelism', label: L('Double the parallelism of the source', 'Tăng gấp đôi parallelism của source') },
    { id: 'idleness', label: L('Add `withIdleness` to the watermark strategy and restart from a savepoint', 'Thêm `withIdleness` vào watermark strategy rồi chạy lại từ savepoint') },
    { id: 'bound', label: L('Allow ten minutes of disorder instead of ten seconds', 'Cho phép lộn xộn mười phút thay vì mười giây') },
    { id: 'processing-time', label: L('Switch the windows to processing time', 'Chuyển cửa sổ sang processing time') },
  ],
  attempt(fixId) {
    const known = (Object.keys(FEEDBACK) as FixId[]).find((id) => id === fixId);
    const trace = run(known);
    return { solved: trace.outcome.ok, trace, feedback: known ? FEEDBACK[known] : L('Nothing changed.', 'Không có gì thay đổi.') };
  },
  hints: [
    L('The records arrive and are read. A window produces a result only when something tells it that its minute is over. What is that, and where does it stand?', 'Các bản ghi vẫn tới và được đọc. Cửa sổ chỉ cho kết quả khi có thứ gì đó báo rằng phút của nó đã hết. Đó là thứ gì, và nó đang dừng ở đâu?'),
    L('The watermark of an operator is the smallest one among its inputs. Compare the four partitions.', 'Watermark của một operator là giá trị nhỏ nhất trong các đầu vào. Hãy so bốn partition.'),
    L('One partition has had no order since 22:00. How could the job learn that there is nothing to wait for?', 'Một partition không có đơn nào từ 22:00. Làm sao để job biết rằng chẳng có gì phải chờ?'),
  ],
  solution: L(
    `An **idle partition** held the watermark back. Event time does not follow the clock, it follows the events, and with several inputs it follows the slowest one. The warehouse in Huế stopped at ${minute(SILENT)}, its partition kept the last watermark, and the minimum stood still. The other orders were read and put into windows that never became due, which is why there was no lag, no error, and a state that grew. \`withIdleness\` takes a partition out of the minimum when it has been silent for a while; in Flink SQL the setting is \`table.exec.source.idle-timeout\`, and it is off by default. Choose the time with care. If it is too short, a partition that only pauses is left out, and its next events are late. If every partition can be silent at the same time, even this does not help: nothing moves the watermark then, and producers have to send small heartbeat events. And set an alarm on the distance between \`currentInputWatermark\` and the clock. It is the one metric that would have shown this at five past ten.`,
    `Một **partition idle** đã giữ watermark lại. Event time không chạy theo đồng hồ mà chạy theo sự kiện, và khi có nhiều đầu vào thì nó theo đầu vào chậm nhất. Kho ở Huế dừng lúc ${minute(SILENT)}, partition của nó giữ nguyên watermark cuối, và giá trị nhỏ nhất đứng yên. Các đơn khác vẫn được đọc và xếp vào những cửa sổ không bao giờ tới hạn, vì vậy không có lag, không có lỗi, còn state thì phình lên. \`withIdleness\` loại một partition khỏi phép tính nhỏ nhất khi nó im lặng một lúc; trong Flink SQL, thiết lập đó là \`table.exec.source.idle-timeout\`, mặc định tắt. Hãy chọn khoảng thời gian cẩn thận. Quá ngắn thì một partition chỉ tạm nghỉ cũng bị loại ra, và các sự kiện tiếp theo của nó thành muộn. Nếu mọi partition có thể im lặng cùng lúc thì cách này cũng không giúp được: khi đó không gì đẩy watermark đi, và phía gửi phải phát những sự kiện heartbeat nhỏ. Và hãy đặt cảnh báo cho khoảng cách giữa \`currentInputWatermark\` với đồng hồ. Đó là metric duy nhất có thể báo chuyện này từ lúc mười giờ năm phút.`,
  ),
};
