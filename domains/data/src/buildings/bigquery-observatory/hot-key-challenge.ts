import { L, same, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type ChallengeDefinition, type Trace } from '@techverse/lab-engine';
import { bqTable, dayNumber, dayString } from './bigquery';
import { gib, joinStages, millionRows, minutes, runStages, SLOT_LANES, SLOT_LINKS, SLOT_NODES, splitStages, stagesPanel, timelineAt, type JoinQuery, type QueryRun } from './slots';

/**
 * A morning report joins 28 days of `shop.page_events` with `shop.customers`.
 * Since 10 March the tracker also logs visitors who are not logged in, all of
 * them with `customer_id = 0`. Four weeks later that key has half of all rows,
 * and one task has to join them alone.
 */
type FixId = 'more-slots' | 'cluster' | 'filter-guests' | 'split' | 'swap-sides';

const SLOTS = 400;
const LAUNCH = dayNumber('2026-03-10');
const TODAY = dayNumber('2026-04-07');
const WINDOW = 28;
const ROWS = 1200;
const CUSTOMERS = 60;
const DEADLINE = 5 * 60;

/** The window fills up with guest traffic one day at a time. */
const guestShare = (day: number) => Math.min(WINDOW, Math.max(0, day - LAUNCH)) / WINDOW / 2;
const queryOn = (day: number, change: Partial<JoinQuery> = {}): JoinQuery => ({ factTable: 'page_events', fact: ROWS, dimension: CUSTOMERS, kind: 'hash', slices: 400, hotShare: guestShare(day), ...change });
const runOn = (day: number) => runStages(joinStages(queryOn(day)), SLOTS);

/** What each fix does to the plan, and how many events its report still counts. */
function outcomeOf(fix?: FixId): { run: QueryRun; slots: number; counted: number } {
  const query = queryOn(TODAY);
  const guests = ROWS * query.hotShare;
  if (fix === 'more-slots') return { run: runStages(joinStages(query), SLOTS * 4), slots: SLOTS * 4, counted: ROWS };
  if (fix === 'filter-guests') return { run: runStages(joinStages({ ...query, fact: ROWS - guests, hotShare: 0 }), SLOTS), slots: SLOTS, counted: ROWS - guests };
  if (fix === 'split') return { run: runStages(splitStages(query), SLOTS), slots: SLOTS, counted: ROWS };
  return { run: runStages(joinStages(query), SLOTS), slots: SLOTS, counted: ROWS };
}

const FIX_STEP: Record<FixId, { title: LocalizedText; detail: LocalizedText }> = {
  'more-slots': { title: L(`Maximum reservation size ${SLOTS * 4}`, `Kích thước tối đa của reservation: ${SLOTS * 4}`), detail: L('The reservation may now scale to four times as many slots.', 'Reservation giờ có thể mở rộng tới gấp bốn lần số slot.') },
  cluster: { title: same('CLUSTER BY customer_id'), detail: L('Both tables are rewritten, sorted by the join key.', 'Cả hai bảng được ghi lại, sắp xếp theo khoá join.') },
  'filter-guests': { title: same('WHERE e.customer_id != 0'), detail: L('The rows of the hot key never reach the join.', 'Các dòng của khoá nóng không bao giờ tới được bước join.') },
  split: { title: L('Two queries and UNION ALL', 'Hai query và UNION ALL'), detail: L('Customers are joined as before. Guests are counted in a second query, which writes the segment name itself.', 'Khách hàng được join như cũ. Khách vãng lai được đếm trong query thứ hai, và query này tự ghi tên nhóm.') },
  'swap-sides': { title: same('FROM customers JOIN page_events'), detail: L('The smaller table is now written first.', 'Bảng nhỏ hơn giờ được viết trước.') },
};

function run(fix?: FixId): Trace {
  const { run: result, slots, counted } = outcomeOf(fix);
  const longest = result.stages.reduce((a, b) => (b.max > a.max ? b : a));
  const complete = counted === ROWS;
  const inTime = result.seconds <= DEADLINE;
  const skewed = longest.max > longest.avg * 10;
  const t = traceBuilder({ id: fix ? `bigquery-hot-key-${fix}` : 'bigquery-hot-key', title: L('The segment report on 7 April', 'Báo cáo theo nhóm khách ngày 7/4'), nodes: SLOT_NODES, links: SLOT_LINKS, lanes: SLOT_LANES });
  if (fix) {
    t.phase(L('Your change', 'Thay đổi của bạn'));
    t.local('job', FIX_STEP[fix]);
  }
  t.phase(L('Reading', 'Đọc'));
  t.hop('storage', 'slots', { title: L(`${millionRows(ROWS)} events and ${millionRows(CUSTOMERS)} customers`, `${millionRows(ROWS)} sự kiện và ${millionRows(CUSTOMERS)} khách hàng`), detail: L(`${slots} slots read both tables within seconds.`, `${slots} slot đọc xong cả hai bảng trong vài giây.`) });
  t.hop('slots', 'shuffle', { title: L('Rows are sent on by customer_id', 'Các dòng được chuyển tiếp theo customer_id'), detail: L(`${gib(result.stages.reduce((sum, entry) => sum + entry.stage.shuffled, 0))} shuffled, ${gib(result.stages.reduce((sum, entry) => sum + entry.stage.spilled, 0))} of them spilled to disk.`, `${gib(result.stages.reduce((sum, entry) => sum + entry.stage.shuffled, 0))} được shuffle, trong đó ${gib(result.stages.reduce((sum, entry) => sum + entry.stage.spilled, 0))} bị tràn ra đĩa.`) });
  t.phase(L('Joining', 'Join'));
  t.hop('shuffle', 'slots', { status: skewed ? 'error' : 'delivered', title: L(`Slowest stage: ${longest.stage.name}`, `Stage chậm nhất: ${longest.stage.name}`), detail: L(`The average task takes ${longest.avg.toFixed(1)} s, the slowest ${longest.max.toFixed(1)} s.`, `Task trung bình mất ${longest.avg.toFixed(1)} giây, task chậm nhất ${longest.max.toFixed(1)} giây.`), state: [stagesPanel(result)] });
  t.phase(L('Result', 'Kết quả'));
  t.hop('slots', 'job', { status: complete && inTime ? 'success' : 'error', duration: 40, title: L(`${minutes(result.seconds)} minutes, ${millionRows(counted)} events counted`, `${minutes(result.seconds)} phút, đếm được ${millionRows(counted)} sự kiện`), detail: !complete ? L('The guests are gone from the report.', 'Khách vãng lai biến mất khỏi báo cáo.') : inTime ? L('Every event is in the report, in time.', 'Mọi sự kiện đều có trong báo cáo, kịp giờ.') : L('Complete, and much too late.', 'Đầy đủ, và quá muộn.') });
  t.phase(undefined);
  const ok = complete && inTime;
  return t.build({ ok, code: ok ? 'balanced' : complete ? 'one-slow-task' : 'rows-missing', summary: ok ? L('No task is much longer than the others.', 'Không task nào dài hơn hẳn các task khác.') : complete ? L('Hundreds of slots wait for one task.', 'Hàng trăm slot chờ một task.') : L('Fast, and wrong.', 'Nhanh, mà sai.') }, { seconds: Math.round(result.seconds), counted });
}

const today = () => outcomeOf().run;
const HISTORY = [TODAY - 35, TODAY - 28, TODAY - 21, TODAY - 14, TODAY - 7, TODAY];

const FEEDBACK: Record<FixId, LocalizedText> = {
  'more-slots': L('The report got a few seconds faster, because the tables are read by more slots. The stage that takes the time has one unfinished task, and a task runs on one slot. `estimated_runnable_units` was 0: nothing was waiting for a slot.', 'Báo cáo nhanh hơn được vài giây, vì các bảng được nhiều slot đọc hơn. Còn stage ngốn thời gian thì chỉ có một task chưa xong, và một task chạy trên một slot. `estimated_runnable_units` bằng 0: không có gì phải chờ slot.'),
  cluster: L('Clustering helps to skip blocks when you filter by `customer_id`. This query filters by date and joins all customers. In the join, equal keys still have to meet in one place, and half of the rows still have the same key.', 'Cluster giúp bỏ qua các block khi bạn lọc theo `customer_id`. Query này lọc theo ngày và join mọi khách hàng. Trong bước join, các khoá bằng nhau vẫn phải gặp nhau ở một chỗ, và một nửa số dòng vẫn mang cùng một khoá.'),
  'filter-guests': L(`Fast, and the report lost half of the traffic. Marketing asked for guests as a segment of their own. Filtering the hot key out is the right answer only when nobody needs those rows, which is often true for \`NULL\` keys.`, `Nhanh, nhưng báo cáo mất một nửa lưu lượng. Marketing đã yêu cầu khách vãng lai là một nhóm riêng. Lọc bỏ khoá nóng chỉ đúng khi không ai cần những dòng đó, điều thường đúng với các khoá \`NULL\`.`),
  split: L('The join now sees only real customers, evenly spread. Guests need no join at all: their segment is known in advance, so each slot counts the guests it reads and passes on one number. The same rows are counted, in a tiny part of the time.', 'Bước join giờ chỉ thấy khách hàng thật, được trải đều. Khách vãng lai không cần join: nhóm của họ đã biết trước, nên mỗi slot tự đếm số khách nó đọc được rồi chuyển đi một con số. Vẫn đếm đúng ngần ấy dòng, trong một phần rất nhỏ thời gian.'),
  'swap-sides': L('The optimizer can choose the sides itself, and either way `customers` is too large to be copied to every slot. So it stays a hash join, and the hot key still goes to one slice.', 'Bộ tối ưu tự chọn được hai bên của phép join, và viết kiểu nào thì `customers` cũng quá lớn để chép tới mọi slot. Vì vậy nó vẫn là hash join, và khoá nóng vẫn dồn về một lát.'),
};

const S = (name: string) => ({ name, type: 'STRING' as const });
const N = (name: string) => ({ name, type: 'INT64' as const });
const F = (name: string) => ({ name, type: 'FLOAT64' as const });
const one = (value: number) => Number(value.toFixed(1));

export const hotKeyChallenge: ChallengeDefinition = {
  brief: L(
    `The segment report runs every morning in a reservation of ${SLOTS} slots (Enterprise edition). It joins the last ${WINDOW} days of \`shop.page_events\` with \`shop.customers\` and counts events per segment. In early March it took seconds. This morning it took more than twenty minutes and missed the meeting. The SQL has not changed, the number of rows is what it always was, and no error is reported. Since 10 March the site has also been tracking visitors who are not logged in, and marketing wants to see them as the segment \`guest\`.`,
    `Báo cáo theo nhóm khách chạy mỗi sáng trong một reservation ${SLOTS} slot (edition Enterprise). Nó join ${WINDOW} ngày gần nhất của \`shop.page_events\` với \`shop.customers\` rồi đếm sự kiện theo nhóm. Đầu tháng 3 nó mất vài giây. Sáng nay nó mất hơn hai mươi phút và lỡ cuộc họp. Câu SQL không đổi, số dòng vẫn như mọi khi, và không có lỗi nào được báo. Từ 10/3, trang web theo dõi cả những người chưa đăng nhập, và marketing muốn thấy họ như một nhóm tên \`guest\`.`,
  ),
  objective: L(`The report is ready within ${DEADLINE / 60} minutes and still counts all ${millionRows(ROWS)} events, guests included.`, `Báo cáo xong trong vòng ${DEADLINE / 60} phút và vẫn đếm đủ ${millionRows(ROWS)} sự kiện, kể cả khách vãng lai.`),
  symptom: () => run(),
  diagnostics: [
    {
      id: 'history',
      label: L('Compare this job on the last six Tuesdays', 'So job này trong sáu ngày thứ Ba gần nhất'),
      command: "SELECT DATE(creation_time) AS day, TIMESTAMP_DIFF(end_time, start_time, SECOND) AS elapsed_s, ROUND(total_slot_ms / 1000) AS slot_s, ROUND(total_slot_ms / TIMESTAMP_DIFF(end_time, start_time, MILLISECOND), 1) AS avg_slots FROM `region-us`.INFORMATION_SCHEMA.JOBS WHERE query_info.query_hashes.normalized_literals = '6cba0a7b' AND EXTRACT(DAYOFWEEK FROM creation_time) = 3 ORDER BY day",
      run: () => bqTable([{ name: 'day', type: 'DATE' }, N('elapsed_s'), N('slot_s'), F('avg_slots')], HISTORY.map((day) => { const past = runOn(day); return [dayString(day), Math.round(past.seconds), Math.round(past.slotSeconds), one(past.slotSeconds / past.seconds)]; })),
    },
    {
      id: 'stages',
      label: L('List the stages of this morning\'s job', 'Liệt kê các stage của job sáng nay'),
      command: "SELECT s.name, s.parallel_inputs, ROUND(s.compute_ms_avg / 1000, 1) AS compute_s_avg, ROUND(s.compute_ms_max / 1000, 1) AS compute_s_max, s.shuffle_output_bytes_spilled FROM `region-us`.INFORMATION_SCHEMA.JOBS, UNNEST(job_stages) AS s WHERE job_id = 'bquxjob_5d1c' ORDER BY s.id",
      run: () => bqTable([S('name'), N('parallel_inputs'), F('compute_s_avg'), F('compute_s_max'), N('shuffle_output_bytes_spilled')], today().stages.map((entry) => [entry.stage.name, entry.stage.tasks.length, one(entry.avg), one(entry.max), Math.round(entry.stage.spilled)])),
    },
    {
      id: 'timeline',
      label: L('Was the job waiting for slots?', 'Job có phải chờ slot không?'),
      command: "SELECT DIV(t.elapsed_ms, 1000) AS elapsed_s, t.active_units, t.estimated_runnable_units FROM `region-us`.INFORMATION_SCHEMA.JOBS, UNNEST(timeline) AS t WHERE job_id = 'bquxjob_5d1c' ORDER BY 1",
      run: () => { const job = today(); return bqTable([N('elapsed_s'), N('active_units'), N('estimated_runnable_units')], [1, 30, 300, 600, 900, 1200].map((at) => { const point = timelineAt(job, at); return [at, point.active, point.runnable]; })); },
    },
    {
      id: 'top-keys',
      label: L('Find the most frequent join keys', 'Tìm các khoá join xuất hiện nhiều nhất'),
      command: `SELECT k.value AS customer_id, k.count AS events FROM (SELECT APPROX_TOP_COUNT(customer_id, 4) AS top FROM shop.page_events WHERE event_date >= '${dayString(TODAY - WINDOW)}'), UNNEST(top) AS k`,
      run: () => bqTable([N('customer_id'), N('events')], [[0, ROWS * guestShare(TODAY) * 1e6], ...[48_213, 7_904, 551_337].map((id, index) => [id, Math.round((ROWS * 1e6 * (1 - guestShare(TODAY))) / (CUSTOMERS * 1e6) * (30 - index * 4))])]),
    },
    {
      id: 'sql',
      label: L('Read the query', 'Đọc câu query'),
      command: 'cat reports/segments.sql',
      run: () => ['SELECT c.segment, COUNT(*) AS events', 'FROM shop.page_events AS e', 'JOIN shop.customers AS c ON c.customer_id = e.customer_id   -- customers has a row 0, segment guest', `WHERE e.event_date >= DATE_SUB(@run_date, INTERVAL ${WINDOW} DAY)`, 'GROUP BY c.segment'].join('\n'),
    },
  ],
  fixes: [
    { id: 'more-slots', label: L(`Raise the maximum size of the reservation from ${SLOTS} to ${SLOTS * 4} slots`, `Tăng kích thước tối đa của reservation từ ${SLOTS} lên ${SLOTS * 4} slot`) },
    { id: 'split', label: L('Join only `customer_id != 0`, count the guests in a second query, and combine them with `UNION ALL`', 'Chỉ join `customer_id != 0`, đếm khách vãng lai trong query thứ hai, rồi gộp bằng `UNION ALL`') },
    { id: 'cluster', label: L('Cluster both tables by `customer_id`', 'Cluster cả hai bảng theo `customer_id`') },
    { id: 'swap-sides', label: L('Write `customers` first in the join, so that it is the small side', 'Viết `customers` trước trong phép join để nó thành bên nhỏ') },
    { id: 'filter-guests', label: L('Add `WHERE e.customer_id != 0`', 'Thêm `WHERE e.customer_id != 0`') },
  ],
  attempt(fixId) {
    const known = (Object.keys(FEEDBACK) as FixId[]).find((id) => id === fixId);
    const trace = run(known);
    return { solved: trace.outcome.ok, trace, feedback: known ? FEEDBACK[known] : L('Nothing changed.', 'Không có gì thay đổi.') };
  },
  hints: [
    L('Compare elapsed time and slot time over the weeks. The work hardly grew. What does an average of a few slots in a reservation of 400 tell you?', 'So thời gian trôi qua với slot time qua các tuần. Khối lượng công việc gần như không tăng. Trung bình chỉ vài slot trong một reservation 400 slot nói lên điều gì?'),
    L('Look for a stage whose maximum compute time is far above its average.', 'Tìm stage có thời gian tính toán tối đa cao hơn hẳn trung bình.'),
    L('All rows with one key must meet in one task. Which key has the most rows, and does it need the join at all?', 'Mọi dòng cùng khoá phải gặp nhau trong một task. Khoá nào có nhiều dòng nhất, và nó có thật sự cần tới phép join không?'),
  ],
  solution: L(
    `This is **data skew**. A hash join sends rows with the same key to the same slice, and one slice is one task on one slot. Since 10 March every anonymous visitor has \`customer_id = 0\`, so today that single key has ${Math.round(guestShare(TODAY) * 100)}% of the rows. One task joins them all while the other slots have nothing to do. The signs are a maximum far above the average in one stage, few active units, and no runnable ones. Contention would show the opposite: many runnable units and long waits. The cure is to keep the key away from the join. Here the segment of a guest is known, so a second query counts guests and \`UNION ALL\` adds them. Another good way is to aggregate before joining: \`GROUP BY customer_id\` first leaves one row per customer, and each slot can shrink the hot key before anything is shuffled. When the hot rows are \`NULL\` keys in an inner join they match nothing, so filter them. In the long run, ask whether "unknown" should be stored as one magic id at all.`,
    `Đây là **lệch dữ liệu** (data skew). Hash join gửi các dòng cùng khoá tới cùng một lát, và một lát là một task trên một slot. Từ 10/3 mọi khách vô danh đều có \`customer_id = 0\`, nên hôm nay riêng khoá đó chiếm ${Math.round(guestShare(TODAY) * 100)}% số dòng. Một task join tất cả chúng trong khi các slot khác không có gì làm. Dấu hiệu là một stage có giá trị tối đa cao hơn hẳn trung bình, ít đơn vị đang chạy, và không có đơn vị nào chờ chạy. Tranh chấp slot thì cho thấy điều ngược lại: nhiều đơn vị chờ chạy và thời gian chờ dài. Cách chữa là giữ khoá đó tránh xa phép join. Ở đây nhóm của khách vãng lai đã biết trước, nên query thứ hai đếm họ và \`UNION ALL\` cộng vào. Một cách tốt khác là gom nhóm trước khi join: \`GROUP BY customer_id\` trước sẽ để lại mỗi khách hàng một dòng, và mỗi slot thu nhỏ được khoá nóng trước khi có gì phải shuffle. Khi các dòng nóng là khoá \`NULL\` trong một inner join thì chúng không khớp với gì cả, vậy hãy lọc bỏ. Về lâu dài, hãy tự hỏi có nên lưu "không rõ" thành một id đặc biệt hay không.`,
  ),
};
