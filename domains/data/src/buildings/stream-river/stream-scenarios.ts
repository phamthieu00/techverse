import { L, same, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type Label, type StatePanel, type Trace, type TraceLink, type TraceNode } from '@techverse/lab-engine';
import { clock, minute, runStream, sessions, slidingStarts, type StreamEvent, type StreamOptions } from './stream';

const NODES: TraceNode[] = [
  { id: 'phones', kind: 'client', label: L('Phones', 'Điện thoại'), caption: L('orders happen here', 'đơn hàng phát sinh ở đây'), position: { x: 0, y: 130 } },
  { id: 'topic', kind: 'queue', label: L('Kafka topic', 'Topic Kafka'), caption: L('orders', 'đơn hàng'), position: { x: 240, y: 130 } },
  { id: 'job', kind: 'process', label: L('Flink job', 'Job Flink'), caption: L('windows of one minute', 'cửa sổ một phút'), position: { x: 480, y: 130 } },
  { id: 'checkpoint', kind: 'storage', label: L('Checkpoints', 'Checkpoint'), caption: L('object storage', 'object storage'), position: { x: 480, y: 310 } },
  { id: 'table', kind: 'database', label: L('Dashboard table', 'Bảng dashboard'), position: { x: 740, y: 130 } },
];
const LINKS: TraceLink[] = [
  { id: 'phones-topic', a: 'phones', b: 'topic' },
  { id: 'topic-job', a: 'topic', b: 'job' },
  { id: 'job-checkpoint', a: 'job', b: 'checkpoint' },
  { id: 'job-table', a: 'job', b: 'table' },
];
const builder = (id: string, title: LocalizedText, without: string[]) => {
  const nodes = NODES.filter((node) => !without.includes(node.id));
  return traceBuilder({ id, title, nodes, links: LINKS.filter((link) => !without.includes(link.a) && !without.includes(link.b)), lanes: nodes.map((node) => node.id) });
};

const NOON = 12 * 3600;
const at = (id: number, eventTime: number, arrival: number): StreamEvent => ({ id, partition: 0, eventTime: NOON + eventTime, arrival: NOON + arrival });
/** Nine orders. Number 4 was made in a lift, number 6 on a plane. */
const ORDERS: StreamEvent[] = [at(1, 5, 6), at(2, 21, 23), at(3, 52, 54), at(4, 40, 78), at(5, 66, 67), at(6, 30, 150), at(7, 74, 76), at(8, 95, 96), at(9, 132, 133)];

/** The same orders by the clock on the wall and by the time in the event. */
export function lateOrders(): Trace {
  const t = builder('stream-late-orders', L('Which minute does an order belong to?', 'Một đơn hàng thuộc về phút nào?'), ['checkpoint']);
  const options: StreamOptions = { size: 60, bound: 5, allowedLateness: 60, partitions: 1, from: NOON, until: NOON + 160 };
  const byClock = runStream(ORDERS, { ...options, processingTime: true, allowedLateness: 0, until: NOON + 180 });
  const run = runStream(ORDERS, options);
  const truth = (start: number) => ORDERS.filter((order) => order.eventTime >= start && order.eventTime < start + 60).length;
  const [first, second, third] = run.firings;
  const watermarkAt = (now: number) => clock(runStream(ORDERS, { ...options, until: NOON + now }).watermark);
  const panel = (id: string, title: LocalizedText, firings: typeof run.firings): StatePanel => ({ id, nodeId: 'table', title, columns: [L('window', 'cửa sổ'), L('orders', 'số đơn'), L('written at', 'ghi lúc'), L('happened', 'thật ra')], rows: firings.map((firing): Label[] => [`${minute(firing.start)}-${minute(firing.end)}`, String(firing.count), clock(firing.at), String(truth(firing.start))]) });
  t.phase(L('By the clock of the server', 'Theo đồng hồ của server'));
  t.hop('phones', 'topic', { title: L('Order 4: made at 12:00:40, sent at 12:01:18', 'Đơn 4: đặt lúc 12:00:40, gửi lúc 12:01:18'), detail: L('The customer was in a lift without a signal. 12:00:40 is the **event time**, 12:01:18 the **processing time**.', 'Khách đang ở trong thang máy không có sóng. 12:00:40 là **event time**, 12:01:18 là **processing time**.') });
  t.hop('job', 'table', { status: 'error', title: L('Processing time: counted in the wrong minute', 'Processing time: đếm sai phút'), detail: L('Simple and quick, and the result depends on how fast the network was today. Run it again tomorrow over the same data, and everything lands in one window.', 'Đơn giản và nhanh, nhưng kết quả phụ thuộc hôm nay mạng nhanh chậm ra sao. Ngày mai chạy lại trên cùng dữ liệu, mọi thứ sẽ dồn vào một cửa sổ.'), state: [panel('clock', L('Windows by processing time', 'Cửa sổ theo processing time'), byClock.firings)] });
  t.phase(L('By the time in the event', 'Theo thời gian trong sự kiện'));
  t.local('job', { title: L('The watermark is 5 seconds behind the newest event', 'Watermark đi sau sự kiện mới nhất 5 giây'), detail: L(`After order 3 (12:00:52) the watermark is ${watermarkAt(54)}. It says: "I do not expect anything older any more." The window 12:00-12:01 stays open until the watermark reaches 12:01:00.`, `Sau đơn 3 (12:00:52), watermark là ${watermarkAt(54)}. Nó nói: "Tôi không chờ gì cũ hơn thế nữa." Cửa sổ 12:00-12:01 còn mở tới khi watermark chạm 12:01:00.`) });
  t.hop('job', 'table', { status: 'success', title: L(`${clock(first.at)}: the first window is written with ${first.count} orders`, `${clock(first.at)}: cửa sổ đầu tiên được ghi với ${first.count} đơn`), detail: L('Order 5, made at 12:01:06, moved the watermark past the end. Time only moves when events do.', 'Đơn 5, đặt lúc 12:01:06, đã đẩy watermark vượt qua điểm cuối. Thời gian chỉ trôi khi có sự kiện.'), state: [panel('first', L('Windows by event time', 'Cửa sổ theo event time'), [first])] });
  t.hop('job', 'table', { title: L(`${clock(second.at)}: order 4 arrives, and the result is written again: ${second.count}`, `${clock(second.at)}: đơn 4 tới, kết quả được ghi lại: ${second.count}`), detail: L('It is late, but within the **allowed lateness** of one minute, so the window was still in memory. The table gets a second result for the same minute and has to replace the first.', 'Nó tới muộn, nhưng vẫn trong **allowed lateness** một phút, nên cửa sổ còn trong bộ nhớ. Bảng nhận kết quả thứ hai cho cùng một phút và phải thay kết quả đầu.'), state: [panel('update', L('Windows by event time', 'Cửa sổ theo event time'), [second])] });
  t.hop('job', 'table', { status: 'success', title: L(`${clock(third.at)}: the second window, ${third.count} orders`, `${clock(third.at)}: cửa sổ thứ hai, ${third.count} đơn`), detail: L('The watermark is now also past 12:02:00. When it is one minute further than the end of a window, that window is deleted.', 'Watermark giờ cũng đã qua 12:02:00. Khi nó vượt quá điểm cuối của một cửa sổ thêm một phút, cửa sổ đó bị xoá.') });
  t.local('job', { status: 'error', title: L(`Order ${run.tooLate[0].id} comes 2 minutes late: window gone`, `Đơn ${run.tooLate[0].id} trễ 2 phút: cửa sổ không còn`), detail: L('By default Flink drops it without an error; only the metric `numLateRecordsDropped` counts it. With `sideOutputLateData` it goes to a second stream, and somebody can correct the total later.', 'Mặc định Flink bỏ nó đi mà không báo lỗi; chỉ metric `numLateRecordsDropped` đếm nó. Với `sideOutputLateData`, nó sang một luồng thứ hai để ai đó sửa lại con số sau.') });
  t.phase(undefined);
  return t.build({ ok: true, code: 'event-time', summary: L('Event time gives each order its own minute, and the watermark decides how long to wait.', 'Event time trả mỗi đơn về đúng phút của nó, và watermark quyết định chờ bao lâu.') }, { firstCount: first.count, updated: second.count, tooLate: run.tooLate.length, clockFirst: byClock.firings[0].count });
}

const CLICKS = [2, 8, 14, 31, 78, 84, 95, 200].map((second) => NOON + second);

/** Tumbling, sliding and session windows over the same clicks. */
export function threeWindows(): Trace {
  const t = builder('stream-three-windows', L('Eight clicks, three ways to group them', 'Tám cú click, ba cách gom nhóm'), ['checkpoint', 'phones']);
  const rows = (windows: { start: number; end: number; count: number }[]): Label[][] => windows.map((window) => [`${clock(window.start)}-${clock(window.end)}`, String(window.count)]);
  const panel = (id: string, title: LocalizedText, windows: { start: number; end: number; count: number }[]): StatePanel => ({ id, nodeId: 'job', title, columns: [L('window', 'cửa sổ'), L('clicks', 'số click')], rows: rows(windows) });
  const collect = (starts: (time: number) => number[], size: number) => {
    const counts = new Map<number, number>();
    for (const time of CLICKS) for (const start of starts(time)) counts.set(start, (counts.get(start) ?? 0) + 1);
    return [...counts].sort((a, b) => a[0] - b[0]).map(([start, count]) => ({ start, end: start + size, count }));
  };
  const tumbling = collect((time) => slidingStarts(time, 60, 60), 60);
  const sliding = collect((time) => slidingStarts(time, 60, 20), 60);
  const session = sessions(CLICKS, 30);
  const sum = (windows: { count: number }[]) => windows.reduce((total, window) => total + window.count, 0);
  t.phase(L('The clicks of one visitor', 'Các cú click của một khách'));
  t.hop('topic', 'job', { title: L(`${CLICKS.length} clicks between 12:00 and 12:04`, `${CLICKS.length} cú click trong khoảng 12:00 tới 12:04`), detail: L('Two busy moments and a single click later on.', 'Hai lúc bận rộn và một cú click lẻ sau đó.'), state: [{ id: 'clicks', nodeId: 'topic', title: L('Event times', 'Event time'), columns: [L('click', 'click')], rows: CLICKS.map((time): Label[] => [clock(time)]) }] });
  t.phase(same('Tumbling'));
  t.local('job', { title: L('Tumbling, 1 minute: no gaps, no overlap', 'Tumbling, 1 phút: không hở, không chồng'), detail: L(`Each click is in exactly one window, so the counts add up to ${sum(tumbling)}. Right for "per minute" and "per day". A burst across a boundary is cut in two.`, `Mỗi click nằm trong đúng một cửa sổ, nên các số đếm cộng lại bằng ${sum(tumbling)}. Hợp với "mỗi phút" và "mỗi ngày". Một đợt click vắt qua ranh giới sẽ bị cắt đôi.`), state: [panel('tumbling', same('TumblingEventTimeWindows.of(1 min)'), tumbling)] });
  t.phase(same('Sliding'));
  t.local('job', { title: L('Sliding, 1 minute every 20 seconds', 'Sliding, 1 phút, mỗi 20 giây'), detail: L(`Each click is in ${60 / 20} windows, so adding up the counts gives ${sum(sliding)}, which means nothing. Right for "the last minute, refreshed often". Size divided by slide is also the factor by which the state grows.`, `Mỗi click nằm trong ${60 / 20} cửa sổ, nên cộng các số đếm được ${sum(sliding)}, một con số vô nghĩa. Hợp với "một phút vừa qua, cập nhật liên tục". Kích thước chia cho bước trượt cũng là hệ số làm state phình lên.`), state: [panel('sliding', same('SlidingEventTimeWindows.of(1 min, 20 s)'), sliding)] });
  t.phase(same('Session'));
  t.local('job', { title: L(`Session with a gap of 30 seconds: ${session.length} visits`, `Session với khoảng nghỉ 30 giây: ${session.length} lượt ghé`), detail: L('A window lasts as long as clicks keep coming, and closes 30 seconds after the last one. The lengths differ per visitor. A late click can join two sessions into one.', 'Một cửa sổ kéo dài chừng nào còn click, và đóng 30 giây sau cú cuối. Độ dài mỗi khách mỗi khác. Một click tới muộn có thể nối hai session thành một.'), state: [panel('session', same('EventTimeSessionWindows.withGap(30 s)'), session)] });
  t.hop('job', 'table', { status: 'success', title: L('Pick the window from the question', 'Chọn cửa sổ từ câu hỏi'), detail: L('"Orders per minute" tumbles, "average of the last five minutes" slides, "how long was the visit" is a session.', '"Số đơn mỗi phút" là tumbling, "trung bình năm phút vừa qua" là sliding, "lượt ghé kéo dài bao lâu" là session.') });
  t.phase(undefined);
  return t.build({ ok: true, code: 'grouped', summary: L('The same clicks, and three different sets of numbers.', 'Vẫn những cú click ấy, và ba bộ số khác nhau.') }, { tumbling: tumbling.length, sliding: sliding.length, slidingSum: sum(sliding), sessions: session.length });
}

export type SinkKind = 'append' | 'upsert' | 'transactional';
const RESULTS = [{ window: '12:00', orders: 12 }, { window: '12:01', orders: 9 }, { window: '12:02', orders: 15 }, { window: '12:03', orders: 11 }, { window: '12:04', orders: 8 }];

/** What stands in the table if the job checkpoints after `saved` results, crashes after `written`, and starts again. */
export function afterCrash(sink: SinkKind, saved: number, written: number): { window: string; orders: number }[] {
  const committed = sink === 'transactional' ? RESULTS.slice(0, saved) : RESULTS.slice(0, written);
  const replayed = [...committed, ...RESULTS.slice(saved)];
  return sink === 'upsert' ? RESULTS.filter((result) => replayed.includes(result)) : replayed;
}

/** One crash, three kinds of sink. */
export function crashAndReplay(): Trace {
  const t = builder('stream-crash', L('Exactly once, until the last step', 'Exactly-once, trừ bước cuối cùng'), ['phones']);
  const SAVED = 2;
  const WRITTEN = 4;
  const total = (rows: { orders: number }[]) => rows.reduce((sum, row) => sum + row.orders, 0);
  const truth = total(RESULTS);
  const panel = (id: string, title: LocalizedText, rows: { window: string; orders: number }[]): StatePanel => ({ id, nodeId: 'table', title, columns: ['window_start', 'orders'], rows: [...rows.map((row): Label[] => [row.window, String(row.orders)]), ['SUM', String(total(rows))]] });
  const append = afterCrash('append', SAVED, WRITTEN);
  const upsert = afterCrash('upsert', SAVED, WRITTEN);
  const transactional = afterCrash('transactional', SAVED, WRITTEN);
  t.phase(L('Normal operation', 'Hoạt động bình thường'));
  t.hop('topic', 'job', { title: L('The job reads orders and counts them per minute', 'Job đọc đơn hàng và đếm theo phút'), detail: L('Its memory has two parts that belong together: the open windows, and the position in each partition of the topic.', 'Bộ nhớ của nó có hai phần đi liền với nhau: các cửa sổ đang mở, và vị trí đọc trong từng partition của topic.') });
  t.hop('job', 'checkpoint', { status: 'success', title: L(`A checkpoint after ${SAVED} results`, `Một checkpoint sau ${SAVED} kết quả`), detail: L('A barrier travels with the records through the job. Everything before it is in the snapshot, everything after it is not: state **and** offsets, at the same point in the stream.', 'Một barrier đi cùng các bản ghi qua khắp job. Mọi thứ trước nó nằm trong ảnh chụp, mọi thứ sau nó thì không: cả state **lẫn** offset, tại cùng một điểm của luồng.') });
  t.hop('job', 'table', { title: L(`Results 3 and ${WRITTEN} are written`, `Kết quả 3 và ${WRITTEN} được ghi`), detail: L('They are in the table and not yet in a checkpoint.', 'Chúng đã ở trong bảng nhưng chưa có trong checkpoint nào.'), state: [panel('before', L('Before the crash', 'Trước sự cố'), RESULTS.slice(0, WRITTEN))] });
  t.phase(L('Crash', 'Sự cố'));
  t.hop('checkpoint', 'job', { status: 'error', title: L('A machine dies, the job goes back to the checkpoint', 'Một máy chết, job quay về checkpoint'), detail: L('State and offsets are restored together, and the records after them are read again. Inside the job each record counts exactly once, as if nothing had happened. The table was not restored.', 'State và offset được khôi phục cùng nhau, rồi các bản ghi sau đó được đọc lại. Bên trong job, mỗi bản ghi tính đúng một lần như chưa có chuyện gì. Còn cái bảng thì không được khôi phục.') });
  t.hop('job', 'table', { status: 'error', title: L(`INSERT: ${total(append)} orders instead of ${truth}`, `INSERT: ${total(append)} đơn thay vì ${truth}`), detail: L('Two results are written a second time. The sink is **at-least-once**.', 'Hai kết quả được ghi thêm lần nữa. Sink này là **at-least-once**.'), state: [panel('append', L('Append', 'Ghi thêm'), append)] });
  t.phase(L('Two sinks that hold', 'Hai kiểu sink trụ được'));
  t.hop('job', 'table', { status: 'success', title: L(`Upsert by window: ${total(upsert)}`, `Upsert theo cửa sổ: ${total(upsert)}`), detail: L('`INSERT ... ON CONFLICT (window_start) DO UPDATE`. Writing the same result twice leaves one row. **Idempotent**: simple, and visible at once.', '`INSERT ... ON CONFLICT (window_start) DO UPDATE`. Ghi cùng một kết quả hai lần vẫn chỉ còn một dòng. Đây là **idempotent**: đơn giản, và nhìn thấy ngay.'), state: [panel('upsert', same('Upsert'), upsert)] });
  t.hop('job', 'table', { status: 'success', title: L(`Transaction per checkpoint: ${total(transactional)}`, `Mỗi checkpoint một transaction: ${total(transactional)}`), detail: L('Results 3 and 4 were in an open transaction, which was thrown away. The price: readers see a result only after the next checkpoint.', 'Kết quả 3 và 4 nằm trong một transaction còn mở, và nó bị huỷ. Cái giá: người đọc chỉ thấy kết quả sau checkpoint kế tiếp.'), state: [panel('transactional', L('Two-phase commit', 'Commit hai pha'), transactional)] });
  t.phase(undefined);
  return t.build({ ok: false, code: 'written-twice', summary: L('A checkpoint protects the job. The sink has to protect the table.', 'Checkpoint bảo vệ job. Còn bảo vệ cái bảng là việc của sink.') }, { truth, append: total(append), upsert: total(upsert), transactional: total(transactional) });
}
