import { L, same } from '@techverse/i18n';
import { traceBuilder, type Label, type Trace } from '@techverse/lab-engine';
import { gib, joinStages, millionRows, minutes, runStages, SLOT_LANES, SLOT_LINKS, SLOT_NODES, splitStages, stagesPanel, timelineAt, type JoinQuery } from './slots';

const builder = (id: string, title: ReturnType<typeof L>) => traceBuilder({ id, title, nodes: SLOT_NODES, links: SLOT_LINKS, lanes: SLOT_LANES });
const SLOTS = 200;

/** The same join against a small and a large dimension. */
export function twoJoins(): Trace {
  const t = builder('bigquery-two-joins', L('Two ways to bring keys together', 'Hai cách đưa các khoá về cùng một chỗ'));
  const small: JoinQuery = { factTable: 'orders', fact: 600, dimension: 2, kind: 'broadcast', slices: 200, hotShare: 0 };
  const large: JoinQuery = { ...small, dimension: 200, kind: 'hash' };
  const broadcast = runStages(joinStages(small), SLOTS);
  const hash = runStages(joinStages(large), SLOTS);
  const shuffled = (run: typeof hash) => run.stages.reduce((sum, entry) => sum + entry.stage.shuffled, 0);
  t.phase(L('A small dimension', 'Một dimension nhỏ'));
  t.hop('job', 'slots', { title: L('The query becomes stages, stages become tasks', 'Query thành các stage, stage thành các task'), detail: L(`Each task is one slice of the data and runs on one slot. ${SLOTS} slots are available.`, `Mỗi task là một lát dữ liệu và chạy trên một slot. Có ${SLOTS} slot.`), state: [stagesPanel(broadcast)] });
  t.hop('storage', 'slots', { title: L(`Read ${millionRows(small.dimension)} customers`, `Đọc ${millionRows(small.dimension)} khách hàng`), detail: L('Few rows, few tasks. BigQuery sees that the result fits into the memory of one slot.', 'Ít dòng, ít task. BigQuery thấy kết quả vừa trong bộ nhớ của một slot.') });
  t.hop('slots', 'shuffle', { title: L('Copy it to every slot', 'Chép nó tới mọi slot'), detail: L('A **broadcast join**. The step is called `JOIN EACH WITH ALL`: each slice of orders meets all customers.', 'Đây là **broadcast join**. Bước này tên là `JOIN EACH WITH ALL`: mỗi lát của orders gặp toàn bộ khách hàng.') });
  t.local('slots', { status: 'success', title: L(`Done after ${minutes(broadcast.seconds)}`, `Xong sau ${minutes(broadcast.seconds)}`), detail: L(`The ${millionRows(small.fact)} orders never left the slot that read them. Only ${gib(shuffled(broadcast))} were shuffled.`, `${millionRows(small.fact)} đơn hàng không hề rời slot đã đọc chúng. Chỉ có ${gib(shuffled(broadcast))} phải shuffle.`) });
  t.phase(L('A large dimension', 'Một dimension lớn'));
  t.hop('storage', 'slots', { title: L(`Read ${millionRows(large.dimension)} customers and ${millionRows(large.fact)} orders`, `Đọc ${millionRows(large.dimension)} khách hàng và ${millionRows(large.fact)} đơn hàng`), detail: L('Now neither side fits into one slot.', 'Giờ không bên nào vừa trong một slot.') });
  t.hop('slots', 'shuffle', { title: L(`Shuffle ${gib(shuffled(hash))}`, `Shuffle ${gib(shuffled(hash))}`), detail: L('Every row of **both** tables is sent to a slice chosen by the hash of its join key, so equal keys end up together.', 'Mọi dòng của **cả hai** bảng được gửi tới một lát chọn theo mã băm của khoá join, nên các khoá bằng nhau sẽ về cùng một chỗ.') });
  t.hop('shuffle', 'slots', { title: same('JOIN EACH WITH EACH'), detail: L('A **hash join**. Each task joins one slice from the left with the same slice from the right.', 'Đây là **hash join**. Mỗi task join một lát bên trái với đúng lát đó bên phải.'), state: [stagesPanel(hash)] });
  t.local('slots', { status: 'success', title: L(`Done after ${minutes(hash.seconds)}`, `Xong sau ${minutes(hash.seconds)}`), detail: L('Average and maximum are equal here, because the keys are spread evenly. That is the assumption the next scenario breaks.', 'Ở đây trung bình và tối đa bằng nhau, vì các khoá được trải đều. Đó chính là giả định mà kịch bản sau sẽ phá vỡ.') });
  t.phase(undefined);
  return t.build({ ok: true, code: 'joined', summary: L('A broadcast copies the small side, a hash join moves both.', 'Broadcast chép bên nhỏ, hash join di chuyển cả hai bên.') }, { broadcast: Math.round(broadcast.seconds), hash: Math.round(hash.seconds) });
}

/** One key with a third of all rows, and what more slots do about it. */
export function oneHotKey(): Trace {
  const t = builder('bigquery-hot-key', L('199 slots watch one slot work', '199 slot ngồi nhìn một slot làm việc'));
  const even: JoinQuery = { factTable: 'orders', fact: 600, dimension: 40, kind: 'hash', slices: 200, hotShare: 0 };
  const skewed: JoinQuery = { ...even, hotShare: 1 / 3 };
  const before = runStages(joinStages(even), SLOTS);
  const after = runStages(joinStages(skewed), SLOTS);
  const more = runStages(joinStages(skewed), SLOTS * 4);
  const split = runStages(splitStages(skewed), SLOTS);
  const join = after.stages[2];
  const middle = (join.start + join.end) / 2;
  const now = timelineAt(after, middle);
  t.phase(L('Last month', 'Tháng trước'));
  t.hop('job', 'slots', { title: L(`The join takes ${minutes(before.seconds)}`, `Join mất ${minutes(before.seconds)}`), detail: L('Two hundred slices of about the same size.', 'Hai trăm lát có kích thước gần bằng nhau.'), state: [stagesPanel(before)] });
  t.phase(L('Today', 'Hôm nay'));
  t.hop('slots', 'shuffle', { title: L('A third of the rows share one key', 'Một phần ba số dòng có chung một khoá'), detail: L(`They hash to the same slice. It is far larger than its memory, so ${gib(after.stages[1].stage.spilled)} are written to disk instead: \`shuffleOutputBytesSpilled\`.`, `Chúng băm vào cùng một lát. Lát này lớn hơn nhiều so với bộ nhớ của nó, nên ${gib(after.stages[1].stage.spilled)} phải ghi ra đĩa: \`shuffleOutputBytesSpilled\`.`) });
  t.hop('shuffle', 'slots', { title: L('199 tasks finish within seconds', '199 task xong trong vài giây'), detail: L('BigQuery can split a slice with many keys while the query runs. It cannot split one key: all its rows have to meet the same customer row.', 'BigQuery có thể chia nhỏ một lát chứa nhiều khoá ngay khi query đang chạy. Nó không chia được một khoá duy nhất: mọi dòng của khoá đó phải gặp cùng một dòng khách hàng.') });
  t.local('slots', { status: 'error', wait: 1000, title: L(`At ${minutes(middle)}: ${now.active} task active, ${now.runnable} waiting`, `Lúc ${minutes(middle)}: ${now.active} task đang chạy, ${now.runnable} task chờ`), detail: L('Nothing waits for a slot. This is the difference from contention, and the reason why the average looks harmless.', 'Không gì phải chờ slot cả. Đây là điểm khác với tranh chấp slot, và cũng là lý do giá trị trung bình trông vô hại.'), state: [stagesPanel(after)] });
  t.phase(L('Four times the slots', 'Gấp bốn lần slot'));
  t.hop('job', 'slots', { status: 'error', title: L(`${SLOTS * 4} slots: ${minutes(more.seconds)} instead of ${minutes(after.seconds)}`, `${SLOTS * 4} slot: ${minutes(more.seconds)} thay vì ${minutes(after.seconds)}`), detail: L('Reading got faster. The long task is still one task on one slot.', 'Phần đọc nhanh hơn. Task dài vẫn là một task trên một slot.'), state: [stagesPanel(more)] });
  t.phase(L('The key on its own', 'Tách riêng khoá đó'));
  t.hop('job', 'slots', { status: 'success', title: L(`${SLOTS} slots, two queries, UNION ALL: ${minutes(split.seconds)}`, `${SLOTS} slot, hai query, UNION ALL: ${minutes(split.seconds)}`), detail: L('One part joins every other key. The second part needs no shuffle by key: it needs one customer row and can read the orders in any order.', 'Một phần join mọi khoá còn lại. Phần thứ hai không cần shuffle theo khoá: nó chỉ cần một dòng khách hàng và đọc đơn hàng theo thứ tự nào cũng được.'), state: [stagesPanel(split)] });
  t.phase(undefined);
  return t.build({ ok: false, code: 'skewed', summary: L('A stage is as slow as its largest slice.', 'Một stage chậm đúng bằng lát lớn nhất của nó.') }, { even: Math.round(before.seconds), skewed: Math.round(after.seconds), fourTimes: Math.round(more.seconds), split: Math.round(split.seconds) });
}

/** The same query alone at night, and in a busy hour. */
export function sameQueryTwice(): Trace {
  const t = builder('bigquery-contention', L('The same query at 03:00 and at 09:00', 'Cùng một query lúc 03:00 và lúc 09:00'));
  const query: JoinQuery = { factTable: 'orders', fact: 2400, dimension: 40, kind: 'hash', slices: 400, hotShare: 0 };
  const alone = runStages(joinStages(query), 400);
  const PROJECTS = 4;
  const busy = runStages(joinStages(query), 400 / PROJECTS);
  const at = (run: typeof alone, seconds: number) => timelineAt(run, seconds);
  const rows = (run: typeof alone): Label[] => [minutes(run.seconds), String(Math.round(run.slotSeconds)), String(Math.round(run.slotSeconds / run.seconds)), String(at(run, 1).runnable)];
  t.phase(L('03:00', '03:00'));
  t.hop('job', 'slots', { title: L('Alone in a reservation of 400 slots', 'Một mình trong reservation 400 slot'), detail: L(`The first stages offer ${alone.stages[0].stage.tasks.length + alone.stages[1].stage.tasks.length} tasks. The query uses every slot there is, and even then some tasks queue for a moment.`, `Các stage đầu đưa ra ${alone.stages[0].stage.tasks.length + alone.stages[1].stage.tasks.length} task. Query dùng mọi slot hiện có, và ngay cả thế vẫn có task phải xếp hàng một lát.`), state: [stagesPanel(alone)] });
  t.local('slots', { status: 'success', title: L(`Done after ${minutes(alone.seconds)}`, `Xong sau ${minutes(alone.seconds)}`), detail: L('Queueing tasks is normal. More slots than tasks would be a waste.', 'Task phải xếp hàng là bình thường. Có nhiều slot hơn task mới là lãng phí.') });
  t.phase(L('09:00', '09:00'));
  t.hop('job', 'slots', { title: L(`${PROJECTS} projects are running`, `${PROJECTS} project đang chạy`), detail: L(`Fair scheduling divides the reservation between **projects** first, then between the jobs of each project. This one gets ${400 / PROJECTS} slots.`, `Fair scheduling chia reservation giữa các **project** trước, rồi mới giữa các job trong mỗi project. Project này được ${400 / PROJECTS} slot.`) });
  t.local('slots', { status: 'error', title: L(`One second in: ${at(busy, 1).runnable} tasks want a slot`, `Sau một giây: ${at(busy, 1).runnable} task đang cần slot`), detail: L('`estimated_runnable_units` in the timeline is this number. High for most of the run means slot contention.', '`estimated_runnable_units` trong timeline chính là con số này. Cao trong phần lớn thời gian chạy nghĩa là tranh chấp slot.'), state: [stagesPanel(busy)] });
  t.local('slots', { status: 'error', title: L(`Done after ${minutes(busy.seconds)}`, `Xong sau ${minutes(busy.seconds)}`), detail: L('The work is identical. Only the elapsed time grew, and the wait times show where it went.', 'Khối lượng công việc y hệt. Chỉ thời gian trôi qua tăng lên, và thời gian chờ cho thấy nó đi đâu.') });
  t.phase(L('Side by side', 'Đặt cạnh nhau'));
  t.hop('slots', 'job', { title: L('Same slot time, different elapsed time', 'Cùng slot time, khác thời gian trôi qua'), detail: L('If the slot time is unchanged, the query is innocent. If it grew, look at the data or the SQL.', 'Nếu slot time không đổi, query vô can. Nếu nó tăng, hãy xem lại dữ liệu hoặc câu SQL.'), state: [{ id: 'compare', nodeId: 'job', title: L('One query, two runs', 'Một query, hai lượt chạy'), columns: ['', L('elapsed', 'trôi qua'), L('slot seconds', 'giây slot'), L('average slots', 'slot trung bình'), 'estimated_runnable_units'], rows: [['03:00', ...rows(alone)], ['09:00', ...rows(busy)]] }] });
  t.phase(undefined);
  return t.build({ ok: false, code: 'contention', summary: L('The query did not get slower. It got fewer slots.', 'Query không chậm đi. Nó nhận được ít slot hơn.') }, { alone: Math.round(alone.seconds), busy: Math.round(busy.seconds), sameWork: alone.slotSeconds === busy.slotSeconds });
}
