import { L, same } from '@techverse/i18n';
import { traceBuilder, type Label, type Trace } from '@techverse/lab-engine';
import { finishedAt, FLEET_LANES, FLEET_LINKS, FLEET_NODES, INSTALLATION, simulateNight, slotsPanel, slotUse, timeFrom, type Installation, type SensorMode, type TaskSpec } from './slots';

const clock = timeFrom(1);
const builder = (id: string, title: ReturnType<typeof L>) => traceBuilder({ id, title, nodes: FLEET_NODES, links: FLEET_LINKS, lanes: FLEET_LANES });
const range = (length: number) => Array.from({ length }, (_, index) => index);

/** Forty mapped tasks meet one limit after another. */
export function limitsInTurn(): Trace {
  const t = builder('airflow-limits', L('Forty tasks and four limits', 'Bốn mươi task và bốn giới hạn'));
  const mapped = (dag: string, count: number, pool?: string): TaskSpec[] => range(count).map((index) => ({ dag, task: 'load_file', index, minutes: 10, priority: 1, after: [], ...(pool ? { pool } : {}) }));
  const peak = (dags: string[], installation: Partial<Installation>, pool?: string, count = 40) => {
    const night = simulateNight(dags.map((dag) => ({ created: 0, tasks: mapped(dag, count / dags.length, pool) })), { ...INSTALLATION, parallelism: 32, ...installation }, 600);
    return { running: night.timeline[0].running, scheduled: night.timeline[0].scheduled, end: Math.max(...night.tasks.map((task) => task.end ?? 0)) };
  };
  const one = peak(['ingest'], {});
  const three = peak(['ingest_a', 'ingest_b', 'ingest_c', 'ingest_d'], {}, undefined, 80);
  const pooled = peak(['ingest'], { pools: { default_pool: 128, warehouse: 8 } }, 'warehouse');
  const row = (label: ReturnType<typeof L>, result: typeof one, limit: Label): Label[] => [label, String(result.running), String(result.scheduled), `${result.end} min`, limit];
  const rows = [row(L('one run, 40 tasks', 'một run, 40 task'), one, 'max_active_tasks = 16'), row(L('four runs, 80 tasks', 'bốn run, 80 task'), three, 'parallelism = 32'), row(L('one run, 40 tasks, pool', 'một run, 40 task, pool'), pooled, 'pool warehouse = 8')];
  const panel = (count: number) => [{ id: 'limits', nodeId: 'scheduler', title: L('Which limit decides', 'Giới hạn nào quyết định'), columns: [L('Case', 'Trường hợp'), 'running', 'scheduled', L('all done after', 'xong hết sau'), L('held back by', 'bị giữ bởi')], rows: rows.slice(0, count) }];

  t.phase(L('One DAG', 'Một DAG'));
  t.local('scheduler', { title: L('Forty tasks are ready', 'Bốn mươi task đã sẵn sàng'), detail: L('A mapped task has expanded to forty instances. Their upstream is done, so all forty are `scheduled`: ready, waiting for a slot.', 'Một mapped task đã nở ra thành bốn mươi instance. Upstream của chúng đã xong, nên cả bốn mươi đều ở trạng thái `scheduled`: sẵn sàng, đang chờ slot.') });
  t.hop('scheduler', 'workers', { title: L(`${one.running} start, ${one.scheduled} wait`, `${one.running} task chạy, ${one.scheduled} task chờ`), detail: L('There are 32 worker slots, and half stay empty. `max_active_tasks` allows 16 tasks per DAG run by default. In Airflow 2 the same setting counted all runs of the DAG together.', 'Có 32 slot worker, và một nửa để trống. `max_active_tasks` mặc định cho phép 16 task mỗi DAG run. Ở Airflow 2, cũng thiết lập này lại đếm gộp mọi run của DAG.'), state: panel(1) });
  t.phase(L('Many DAGs', 'Nhiều DAG'));
  t.hop('scheduler', 'workers', { title: L(`Four runs: ${three.running} start, ${three.scheduled} wait`, `Bốn run: ${three.running} task chạy, ${three.scheduled} task chờ`), detail: L('Each run could have 16. Now `parallelism` is reached: 32 running tasks for the whole scheduler.', 'Mỗi run được 16. Giờ chạm tới `parallelism`: 32 task đang chạy cho cả scheduler.'), state: panel(2) });
  t.hop('workers', 'warehouse', { status: 'error', title: L(`${three.running} heavy queries at once`, `${three.running} query nặng cùng lúc`), detail: L('Airflow is satisfied, the warehouse is not. Neither limit knows what the tasks do to other systems.', 'Airflow thì ổn, kho dữ liệu thì không. Cả hai giới hạn trên đều không biết các task làm gì với hệ thống khác.') });
  t.phase(L('A pool', 'Một pool'));
  t.local('scheduler', { title: same("pool='warehouse'"), detail: L('A pool counts tasks from every DAG that names it. This one has 8 slots, because the warehouse copes with 8 heavy queries.', 'Một pool đếm task từ mọi DAG có khai báo nó. Pool này có 8 slot, vì kho dữ liệu chịu được 8 query nặng.') });
  t.hop('scheduler', 'workers', { title: L(`${pooled.running} start, ${pooled.scheduled} wait`, `${pooled.running} task chạy, ${pooled.scheduled} task chờ`), detail: L('Tasks without a slot stay `scheduled`. Of those waiting, the highest `priority_weight` goes first.', 'Task chưa có slot vẫn ở `scheduled`. Trong số đang chờ, `priority_weight` cao nhất đi trước.'), state: panel(3) });
  t.hop('workers', 'warehouse', { status: 'success', title: L(`${pooled.running} heavy queries at once`, `${pooled.running} query nặng cùng lúc`), detail: L(`The work takes ${pooled.end} minutes instead of ${one.end}, and every query finishes.`, `Công việc mất ${pooled.end} phút thay vì ${one.end}, và query nào cũng xong.`) });
  t.phase(undefined);
  return t.build({ ok: true, code: 'limited', summary: L('The smallest limit that applies decides. Raising any other changes nothing.', 'Giới hạn nhỏ nhất đang áp dụng sẽ quyết định. Tăng giới hạn khác thì không có gì thay đổi.') }, { perRun: one.running, overall: three.running, pooled: pooled.running });
}

/** The same eight sensors in three modes, beside work that wants their slots. */
export function threeWaysToWait(): Trace {
  const t = builder('airflow-waiting', L('Three ways to wait an hour', 'Ba cách chờ một giờ'));
  const SENSORS = 8;
  const ARRIVES = 60;
  const run = (mode: SensorMode) => {
    const installation: Installation = { ...INSTALLATION, parallelism: 10, mode };
    const waiting = range(SENSORS).map((index) => ({ created: 0, tasks: [{ dag: `partner_${index + 1}`, task: 'wait_for_file', minutes: 1, priority: 1, after: [], waitsFor: ARRIVES }] }));
    const work = { created: 5, tasks: range(20).map((index): TaskSpec => ({ dag: 'reports', task: 'build', index, minutes: 10, priority: 1, after: [] })) };
    const night = simulateNight([...waiting, work], installation, 300);
    return { installation, night, done: finishedAt(night, 'reports') ?? -1, use: slotUse(night) };
  };
  const results = { poke: run('poke'), reschedule: run('reschedule'), deferrable: run('deferrable') };
  const panel = (mode: SensorMode) => [slotsPanel(results[mode].night, results[mode].installation, [0, 10, 30, 61], clock)];
  t.local('scheduler', { title: L('Ten slots, eight sensors, twenty reports', 'Mười slot, tám sensor, hai mươi báo cáo'), detail: L(`The files arrive at ${clock(ARRIVES)}. The reports do not need them; they need slots.`, `Các file tới lúc ${clock(ARRIVES)}. Các báo cáo không cần chúng; chúng cần slot.`) });
  t.phase(same('poke'));
  t.hop('scheduler', 'workers', { status: 'error', title: L('Eight slots are asleep', 'Tám slot đang ngủ'), detail: L('A sensor in poke mode is a running task that sleeps between checks. The scheduler cannot tell the difference.', 'Sensor ở chế độ poke là một task đang chạy, ngủ giữa các lần kiểm tra. Scheduler không phân biệt được.'), state: panel('poke') });
  t.hop('workers', 'warehouse', { title: L(`Reports done at ${clock(results.poke.done)}`, `Báo cáo xong lúc ${clock(results.poke.done)}`), detail: L(`Sensors used ${results.poke.use.sensors} slot-minutes to wait for one hour.`, `Các sensor tốn ${results.poke.use.sensors} phút-slot để chờ một giờ.`) });
  t.phase(same('reschedule'));
  t.hop('scheduler', 'workers', { title: L('Check, leave, come back', 'Kiểm tra, rời đi, quay lại'), detail: L('Each check is a short task. In between the state is `up_for_reschedule` and no slot is taken. Every check goes through the scheduler again, so do not ask every few seconds.', 'Mỗi lần kiểm tra là một task ngắn. Ở giữa, trạng thái là `up_for_reschedule` và không giữ slot nào. Lần kiểm tra nào cũng đi qua scheduler, nên đừng hỏi vài giây một lần.'), state: panel('reschedule') });
  t.hop('workers', 'warehouse', { status: 'success', title: L(`Reports done at ${clock(results.reschedule.done)}`, `Báo cáo xong lúc ${clock(results.reschedule.done)}`), detail: L(`Sensors used ${results.reschedule.use.sensors} slot-minutes in this model. Real checks take seconds.`, `Trong mô hình này các sensor tốn ${results.reschedule.use.sensors} phút-slot. Lần kiểm tra thật chỉ mất vài giây.`) });
  t.phase(same('deferrable'));
  t.hop('workers', 'triggerer', { title: L('Hand over the waiting', 'Bàn giao việc chờ'), detail: L('The task stores a trigger and ends in the state `deferred`. One triggerer process waits for up to 1,000 triggers by default in a single event loop.', 'Task lưu một trigger rồi kết thúc ở trạng thái `deferred`. Một tiến trình triggerer mặc định chờ tối đa 1.000 trigger trong cùng một event loop.'), state: panel('deferrable') });
  t.hop('triggerer', 'scheduler', { title: L(`The files are here, ${clock(ARRIVES)}`, `Các file đã tới, ${clock(ARRIVES)}`), detail: L('The trigger fires, the task is scheduled again and finishes in a worker.', 'Trigger phát tín hiệu, task được xếp lịch lại và kết thúc trong một worker.') });
  t.hop('workers', 'warehouse', { status: 'success', title: L(`Reports done at ${clock(results.deferrable.done)}`, `Báo cáo xong lúc ${clock(results.deferrable.done)}`), detail: L(`Sensors used ${results.deferrable.use.sensors} slot-minutes. This needs a running triggerer; without one a deferred task never wakes up.`, `Các sensor tốn ${results.deferrable.use.sensors} phút-slot. Cách này cần một triggerer đang chạy; không có nó, task đã defer không bao giờ thức dậy.`) });
  t.phase(undefined);
  return t.build(
    { ok: true, code: 'waited', summary: L('Waiting is free only when it happens outside a worker slot.', 'Chờ đợi chỉ miễn phí khi nó diễn ra ngoài slot worker.') },
    { poke: results.poke.done, reschedule: results.reschedule.done, deferrable: results.deferrable.done, pokeSlots: results.poke.use.sensors },
  );
}

/** Data-aware scheduling, and the silence when one producer fails. */
export function silentConsumer(): Trace {
  const t = builder('airflow-assets', L('Scheduled by data, not by time', 'Lên lịch theo dữ liệu, không theo giờ'));
  const PRODUCERS = ['ingest_orders', 'ingest_customers'];
  const night = (failing?: string) => {
    const producers = PRODUCERS.map((dag, index) => ({ created: 0, tasks: [{ dag, task: 'load', minutes: 20 + index * 15, priority: 1, after: [], ...(dag === failing ? { fails: true } : {}) }] }));
    const result = simulateNight(producers, INSTALLATION, 120);
    const events = PRODUCERS.map((dag) => ({ asset: `warehouse/${dag.replace('ingest_', '')}`, at: finishedAt(result, dag) }));
    const complete = events.every((event) => event.at !== undefined);
    return { events, startsAt: complete ? Math.max(...events.map((event) => event.at ?? 0)) : undefined };
  };
  const good = night();
  const bad = night('ingest_customers');
  const panel = (events: typeof good.events) => [{ id: 'assets', nodeId: 'scheduler', title: L('Asset events since the last run of mart_sales', 'Asset event kể từ run trước của mart_sales'), columns: ['asset', L('updated', 'cập nhật lúc')], rows: events.map((event): Label[] => [event.asset, event.at === undefined ? L('not yet', 'chưa') : clock(event.at)]) }];
  t.phase(L('Monday', 'Thứ Hai'));
  t.local('scheduler', { title: same('schedule=[orders, customers]'), detail: L('`mart_sales` has no cron expression. It runs when both assets have been updated since its last run.', '`mart_sales` không có biểu thức cron. Nó chạy khi cả hai asset đã được cập nhật kể từ run trước của nó.') });
  t.hop('workers', 'scheduler', { title: L(`orders updated at ${clock(good.events[0].at ?? 0)}`, `orders cập nhật lúc ${clock(good.events[0].at ?? 0)}`), detail: L('The task declares `outlets=[orders]`. The event is recorded when the task succeeds.', 'Task khai báo `outlets=[orders]`. Sự kiện được ghi khi task thành công.'), state: panel([good.events[0], { ...good.events[1], at: undefined }]) });
  t.hop('workers', 'scheduler', { title: L(`customers updated at ${clock(good.events[1].at ?? 0)}`, `customers cập nhật lúc ${clock(good.events[1].at ?? 0)}`), detail: L('Now the condition is complete.', 'Giờ điều kiện đã đủ.'), state: panel(good.events) });
  t.hop('scheduler', 'workers', { status: 'success', title: L(`mart_sales starts at ${clock(good.startsAt ?? 0)}`, `mart_sales bắt đầu lúc ${clock(good.startsAt ?? 0)}`), detail: L('No sensor, no slot spent on waiting, no guess about how long the ingest takes.', 'Không sensor, không tốn slot để chờ, không phải đoán lượt nạp mất bao lâu.') });
  t.phase(L('Tuesday', 'Thứ Ba'));
  t.hop('workers', 'scheduler', { title: L(`orders updated at ${clock(bad.events[0].at ?? 0)}`, `orders cập nhật lúc ${clock(bad.events[0].at ?? 0)}`), detail: L('As on Monday.', 'Như thứ Hai.'), state: panel([bad.events[0], { ...bad.events[1], at: undefined }]) });
  t.local('workers', { status: 'error', title: L('ingest_customers fails', 'ingest_customers thất bại'), detail: L('A failed or skipped task records no asset event.', 'Task thất bại hoặc bị skip không ghi asset event nào.') });
  t.local('scheduler', { status: 'error', title: L('Nothing happens', 'Không có gì xảy ra'), detail: L('`mart_sales` is not late and has not failed. It has no run at all, so its failure callback and its deadline have nothing to act on.', '`mart_sales` không trễ và cũng không thất bại. Nó không có run nào cả, nên callback khi lỗi và deadline của nó không có gì để phản ứng.'), state: panel(bad.events) });
  t.hop('workers', 'warehouse', { status: 'error', title: L('The dashboard shows Monday', 'Dashboard vẫn hiện số liệu thứ Hai'), detail: L('Watch the freshness of the table itself, or combine the assets with a time using `AssetOrTimeSchedule`.', 'Hãy theo dõi độ mới của chính bảng dữ liệu, hoặc kết hợp asset với thời gian bằng `AssetOrTimeSchedule`.') });
  t.phase(undefined);
  return t.build({ ok: false, code: 'never-triggered', summary: L('A consumer that waits for data stays silent when the data does not come.', 'Bên tiêu thụ chờ dữ liệu sẽ im lặng khi dữ liệu không tới.') }, { monday: good.startsAt ?? -1, tuesday: bad.startsAt ?? -1 });
}
