import { L, same, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type Label, type StatePanel, type Trace } from '@techverse/lab-engine';
import { applyBatch, CDC_LANES, CDC_LINKS, cdcNodes, CHANGES, compare, eventPacket, eventsPanel, logBatches, poll, pollingBatches, replicaPanel, sourceAt, sourcePanel, START_LSN, visible, type ApplyPlan, type Change, type Comparison, type ReplicaRow } from './cdc';

/** The same ten changes captured by polling, by reading the log, and by a log reader that crashes. */

const FULL_PLAN: ApplyPlan = { reduce: 'lsn', write: 'merge-guard', deletes: 'soft' };
const LAST_LSN = CHANGES[CHANGES.length - 1].lsn;
const between = (from: number, to: number) => CHANGES.filter((entry) => entry.lsn >= from && entry.lsn <= to);
const ids = (list: number[]) => (list.length ? list.join(', ') : '-');

export function comparisonPanel(result: Comparison): StatePanel {
  const row = (label: LocalizedText, value: string): Label[] => [label, value];
  return {
    id: 'comparison',
    nodeId: 'warehouse',
    title: L('Replica against the source', 'Bản sao so với nguồn'),
    columns: [L('Problem', 'Vấn đề'), L('Orders', 'Đơn hàng')],
    rows: [row(L('missing', 'thiếu'), ids(result.missing)), row(L('out of date', 'lỗi thời'), ids(result.stale)), row(L('deleted at the source, still here', 'đã xoá ở nguồn, vẫn còn đây'), ids(result.ghosts)), row(L('extra copies', 'bản thừa'), String(result.duplicates))],
  };
}

export function pollingMisses(): Trace {
  const t = traceBuilder({ id: 'cdc-polling', title: L('Polling a table for changes', 'Polling một bảng để tìm thay đổi'), nodes: cdcNodes('poll'), links: CDC_LINKS, lanes: CDC_LANES });
  const plan: ApplyPlan = { reduce: 'none', write: 'merge', deletes: 'ignore' };
  let target: ReplicaRow[] = [];
  const batches = pollingBatches(true).filter((batch) => !batch.replay).slice(0, 3);
  const [initial, first, second] = batches;
  target = applyBatch(target, initial.events, plan, new Set()).target;

  t.phase(L('Before 09:00', 'Trước 09:00'));
  t.local('warehouse', { title: L('The replica starts as a full copy', 'Bản sao khởi đầu là một bản chép đầy đủ'), detail: L('Five orders, and a watermark of 08:50: the newest `updated_at` seen so far.', 'Năm đơn hàng, và watermark là 08:50: `updated_at` mới nhất đã thấy.'), state: [replicaPanel(target)] });
  t.phase(L('09:05 to 09:16', '09:05 tới 09:16'));
  t.hop('app', 'source', { title: L('Six changes commit', 'Sáu thay đổi được commit'), detail: L('Order 1002 is paid. 1005 is created, then cancelled. 1003 changes its amount and then its status inside one transaction. 1001 is deleted.', 'Đơn 1002 được thanh toán. 1005 được tạo rồi bị huỷ. 1003 đổi số tiền rồi đổi trạng thái trong cùng một transaction. 1001 bị xoá.'), state: [eventsPanel(between(101, 106), 'source')] });
  t.hop('source', 'capture', { title: same("WHERE updated_at > '08:50'"), detail: L(`The poll at 09:16 finds ${first.events.length} rows, one per order that still exists.`, `Lần poll lúc 09:16 tìm thấy ${first.events.length} dòng, mỗi đơn còn tồn tại một dòng.`), state: [eventsPanel(first.events, 'capture')] });
  t.local('capture', { status: 'error', title: L('What a table cannot tell', 'Điều một bảng không thể kể'), detail: L('The table holds only the present. That 1005 was ever pending is lost, which matters if someone counts status changes. And no query can return order 1001: a deleted row has no `updated_at` to filter on.', 'Bảng chỉ giữ hiện tại. Việc 1005 từng ở trạng thái pending đã mất, điều này quan trọng nếu có ai đếm số lần đổi trạng thái. Và không query nào trả về được đơn 1001: một dòng đã xoá không còn `updated_at` để mà lọc.') });
  target = applyBatch(target, first.events, plan, new Set()).target;
  t.hop('capture', 'topic', { title: L(`${first.events.length} rows`, `${first.events.length} dòng`), detail: L('The new watermark is 09:15.', 'Watermark mới là 09:15.') });
  t.hop('topic', 'warehouse', { title: same('MERGE'), detail: L('Rows are updated or inserted by order_id.', 'Các dòng được cập nhật hoặc chèn theo order_id.'), state: [replicaPanel(target)] });

  t.phase(L('09:16 to 09:30', '09:16 tới 09:30'));
  t.hop('app', 'source', { title: L('A late commit', 'Một commit muộn'), detail: L('An import began at 09:08 and commits at 09:18. Order 1006 carries `updated_at = 09:08`, because `now()` in PostgreSQL is the time the transaction **started**. Then 1002 is refunded and 1005 is deleted.', 'Một lượt import bắt đầu lúc 09:08 và commit lúc 09:18. Đơn 1006 mang `updated_at = 09:08`, vì `now()` trong PostgreSQL là lúc transaction **bắt đầu**. Sau đó 1002 được hoàn tiền và 1005 bị xoá.'), state: [eventsPanel(between(107, 109), 'source')] });
  t.hop('source', 'capture', { title: same("WHERE updated_at > '09:15'"), detail: L('The poll at 09:30 returns 1002 only. Order 1006 was invisible at 09:16, since its transaction was still open, and is older than the watermark now. No later poll will ever return it, unless somebody updates it.', 'Lần poll lúc 09:30 chỉ trả về 1002. Lúc 09:16 đơn 1006 còn vô hình vì transaction của nó vẫn mở, còn bây giờ nó cũ hơn watermark. Không lần poll nào về sau trả về nó nữa, trừ khi có ai cập nhật nó.'), status: 'error', state: [eventsPanel(poll('09:30', '09:15'), 'capture')] });
  t.hop('capture', 'topic', { title: L(`${second.events.length} row`, `${second.events.length} dòng`), detail: L('The job reports success.', 'Job báo thành công.') });
  target = applyBatch(target, second.events, plan, new Set()).target;
  const result = compare(target, sourceAt(109));
  t.hop('topic', 'warehouse', { status: 'error', title: L('One order missing, two too many', 'Thiếu một đơn, thừa hai đơn'), detail: L('A reread of the last few minutes (an overlap) would catch the late commit. Deletes need another answer: a `deleted_at` column in the application, or a regular comparison of all keys.', 'Đọc lại vài phút gần nhất (một khoảng gối đầu) sẽ bắt được commit muộn. Lệnh xoá cần câu trả lời khác: một cột `deleted_at` trong ứng dụng, hoặc định kỳ so sánh toàn bộ khoá.'), state: [replicaPanel(target), sourcePanel(109), comparisonPanel(result)] });
  return t.build(
    { ok: false, code: 'changes-missed', summary: L('Every poll succeeded, yet the replica lacks a row that exists and keeps two that do not.', 'Mọi lần poll đều thành công, vậy mà bản sao thiếu một dòng có thật và giữ hai dòng không còn tồn tại.') },
    { missing: result.missing.length, ghosts: result.ghosts.length, stale: result.stale.length },
  );
}

export function logCapture(): Trace {
  const t = traceBuilder({ id: 'cdc-log', title: L('Reading the log instead of the table', 'Đọc log thay vì đọc bảng'), nodes: cdcNodes('log'), links: CDC_LINKS, lanes: CDC_LANES });
  const snapshot = logBatches(true)[0].events;
  let target: ReplicaRow[] = [];
  t.phase(L('Initial snapshot', 'Snapshot ban đầu'));
  t.hop('capture', 'source', { title: same('CREATE_REPLICATION_SLOT'), detail: L(`The slot marks position ${START_LSN} in the write-ahead log (WAL) and exports a snapshot of the table as it was at exactly that position. From now on PostgreSQL keeps all WAL this slot has not confirmed.`, `Slot đánh dấu vị trí ${START_LSN} trong write-ahead log (WAL) và xuất một snapshot của bảng đúng tại vị trí đó. Từ giờ PostgreSQL giữ mọi WAL mà slot này chưa xác nhận.`) });
  t.hop('source', 'capture', { title: L(`${snapshot.length} rows, op r`, `${snapshot.length} dòng, op r`), detail: L('The log holds only recent changes, so rows that have not changed for years must be read from the table once. Because snapshot and slot share one position, no change falls between them and none is counted twice.', 'Log chỉ giữ những thay đổi gần đây, nên các dòng nhiều năm không đổi phải được đọc từ bảng một lần. Vì snapshot và slot dùng chung một vị trí, không thay đổi nào rơi vào giữa hai thứ và cũng không thay đổi nào bị tính hai lần.'), state: [eventsPanel(snapshot, 'capture')] });
  t.hop('capture', 'topic', { title: L('Snapshot events', 'Sự kiện snapshot'), detail: L('They look like other events, with `op` set to `r` for read.', 'Chúng trông như mọi sự kiện khác, với `op` là `r` (read).') });
  target = applyBatch(target, snapshot, FULL_PLAN, new Set()).target;
  t.hop('topic', 'warehouse', { title: same('MERGE'), detail: L('The replica starts complete.', 'Bản sao khởi đầu đã đầy đủ.'), state: [replicaPanel(target)] });

  t.phase(L('Streaming', 'Streaming'));
  t.hop('app', 'source', { title: L(`${CHANGES.length} changes commit`, `${CHANGES.length} thay đổi được commit`), detail: L('The application does nothing special. PostgreSQL writes every change to the WAL anyway, for its own crash recovery.', 'Ứng dụng không phải làm gì đặc biệt. PostgreSQL vốn đã ghi mọi thay đổi vào WAL để tự phục hồi sau sự cố.') });
  t.hop('source', 'capture', { title: L('Decoded in commit order', 'Giải mã theo thứ tự commit'), detail: L('Logical decoding turns WAL records back into rows, transaction by transaction, in the order of their commits. Both versions of 1003 are here, and so are the two deletes and the late import, 107.', 'Logical decoding biến các bản ghi WAL trở lại thành dòng dữ liệu, từng transaction một, theo thứ tự commit. Có cả hai phiên bản của 1003, có hai lệnh xoá và lượt import muộn, 107.'), state: [eventsPanel(CHANGES, 'capture')] });
  const deletion = CHANGES.find((entry) => entry.op === 'd') as Change;
  t.hop('capture', 'topic', { title: L('A delete becomes two messages', 'Một lệnh xoá thành hai message'), detail: L('First an event with `op` = `d`, which consumers act on. Then a **tombstone**: the same key with a null value, which tells Kafka\'s log compaction that it may drop every older message with this key.', 'Đầu tiên là sự kiện có `op` = `d` để consumer xử lý. Sau đó là một **tombstone** (bia mộ): cùng khoá với giá trị null, báo cho cơ chế log compaction của Kafka biết nó có thể bỏ mọi message cũ hơn có cùng khoá.'), packet: eventPacket(deletion) });
  const partitions: Label[][] = [0, 1].map((partition) => [String(partition), CHANGES.filter((entry) => entry.order_id % 2 === partition).map((entry) => `${entry.lsn}:${entry.order_id}`).join('  ')]);
  t.local('topic', { title: L('One key, one partition', 'Một khoá, một partition'), detail: L('The message key is the primary key, so all changes of one order are in one partition, in order. Between different orders there is no order, and a replica does not need one.', 'Khoá của message là khoá chính, nên mọi thay đổi của một đơn nằm trong một partition, đúng thứ tự. Giữa các đơn khác nhau thì không có thứ tự, và một bản sao cũng không cần.'), state: [{ id: 'partitions', nodeId: 'topic', title: L('Topic, as lsn:order_id', 'Topic, dạng lsn:order_id'), columns: ['partition', L('messages', 'message')], rows: partitions }] });
  target = applyBatch(target, CHANGES, FULL_PLAN, new Set()).target;
  const result = compare(target, sourceAt(LAST_LSN));
  const ok = result.missing.length + result.stale.length + result.ghosts.length + result.duplicates === 0;
  t.hop('topic', 'warehouse', { status: ok ? 'success' : 'error', title: L('Apply the newest change of each key', 'Áp dụng thay đổi mới nhất của mỗi khoá'), detail: L('The deleted orders stay as rows marked `is_deleted`; readers use a view that hides them. The next scenario shows what those rows are for.', 'Các đơn đã xoá ở lại dưới dạng dòng đánh dấu `is_deleted`; người đọc dùng một view che chúng đi. Kịch bản kế tiếp cho thấy các dòng đó để làm gì.'), state: [replicaPanel(target), comparisonPanel(result)] });
  return t.build({ ok, code: ok ? 'in-sync' : 'drifted', summary: L(`${visible(target).length} live orders, identical to the source, deletes and late commits included.`, `${visible(target).length} đơn còn sống, giống hệt nguồn, kể cả các lệnh xoá và commit muộn.`) }, { rows: visible(target).length, missing: result.missing.length, ghosts: result.ghosts.length });
}

export function replayAfterCrash(): Trace {
  const t = traceBuilder({ id: 'cdc-replay', title: L('The connector crashes and repeats itself', 'Connector bị sập và lặp lại chính nó'), nodes: cdcNodes('log'), links: CDC_LINKS, lanes: CDC_LANES });
  const [initial, first, second, replay, rest] = logBatches(true);
  const gone = new Set(CHANGES.filter((entry) => entry.op === 'd').map((entry) => entry.order_id));
  const naivePlan: ApplyPlan = { reduce: 'lsn', write: 'merge', deletes: 'hard' };
  const settle = (plan: ApplyPlan) => [initial, first, second].reduce<ReplicaRow[]>((target, batch) => applyBatch(target, batch.events, plan, new Set()).target, []);
  const naive = settle(naivePlan);
  const guarded = settle(FULL_PLAN);

  t.phase(L('Up to 109', 'Tới 109'));
  t.local('warehouse', { title: L('In sync at 109', 'Khớp ở vị trí 109'), detail: L('Orders 1001 and 1005 are deleted, 1002 is refunded.', 'Đơn 1001 và 1005 đã bị xoá, 1002 đã hoàn tiền.'), state: [replicaPanel(guarded)] });
  t.local('capture', { status: 'error', title: L('The connector is killed', 'Connector bị kill'), detail: L('It had sent everything up to 109, but the last position it had stored was 101. Offsets are stored from time to time, not after each event.', 'Nó đã gửi tới 109, nhưng vị trí cuối cùng nó kịp lưu là 101. Offset được lưu theo từng quãng, không phải sau mỗi sự kiện.') });
  t.phase(L('Restart', 'Khởi động lại'));
  t.hop('capture', 'source', { title: L('Continue after 101', 'Tiếp tục sau 101'), detail: L('The slot still has the WAL, so nothing is lost. The price is that 102 to 109 come a second time: delivery is **at least once**.', 'Slot vẫn còn WAL nên không mất gì. Cái giá là 102 tới 109 tới lần thứ hai: việc giao là **ít nhất một lần**.') });
  t.hop('source', 'capture', { title: L('102 to 105, again', '102 tới 105, lần nữa'), detail: L('Among them the creation of order 1005, which was deleted long ago.', 'Trong đó có sự kiện tạo đơn 1005, đơn đã bị xoá từ lâu.'), state: [eventsPanel(replay.events, 'capture')] });
  t.hop('capture', 'topic', { title: L(`${replay.events.length} old events`, `${replay.events.length} sự kiện cũ`), detail: L('In the topic they look like any other message.', 'Trong topic, chúng trông như mọi message khác.') });

  t.phase(L('Two ways to apply them', 'Hai cách áp dụng chúng'));
  const wrong = applyBatch(naive, replay.events, naivePlan, gone);
  t.hop('topic', 'warehouse', { status: 'error', title: L('A plain MERGE goes back in time', 'MERGE thường đi ngược thời gian'), detail: L(`Order ${ids(wrong.regressed)} is back, although it no longer exists. When the replay catches up it will vanish again, but until then every report reads the past.`, `Đơn ${ids(wrong.regressed)} quay lại, dù nó không còn tồn tại. Khi phần phát lại đuổi kịp, nó sẽ biến mất lần nữa, nhưng cho tới lúc đó mọi báo cáo đều đọc quá khứ.`), state: [replicaPanel(wrong.target, L('Without a guard, deletes removed', 'Không có điều kiện chặn, xoá hẳn dòng'))] });
  const right = applyBatch(guarded, replay.events, FULL_PLAN, gone);
  t.local('warehouse', { status: 'success', title: L(`A guarded MERGE refuses ${right.refused} changes`, `MERGE có điều kiện từ chối ${right.refused} thay đổi`), detail: L('`WHEN MATCHED AND s.lsn > t.lsn`: a change counts only if it is newer than what the row already has. The row of 1005 is still there, marked as deleted at 109, and that is what refuses its creation at 102.', '`WHEN MATCHED AND s.lsn > t.lsn`: một thay đổi chỉ được tính nếu nó mới hơn thứ dòng đó đang có. Dòng của 1005 vẫn còn, đánh dấu đã xoá ở 109, và chính nó từ chối sự kiện tạo ở 102.'), state: [replicaPanel(right.target, L('With a guard, deletes marked', 'Có điều kiện chặn, đánh dấu xoá'))] });
  const final = applyBatch(right.target, rest.events, FULL_PLAN, gone);
  const result = compare(final.target, sourceAt(LAST_LSN));
  const ok = right.regressed.length === 0 && result.missing.length + result.stale.length + result.ghosts.length + result.duplicates === 0;
  t.hop('topic', 'warehouse', { status: ok ? 'success' : 'error', title: L('106 to 110', '106 tới 110'), detail: L('The rest of the replay changes nothing either; only 110 is new.', 'Phần còn lại của lần phát lại cũng không đổi gì; chỉ 110 là mới.'), state: [replicaPanel(final.target), comparisonPanel(result)] });
  return t.build({ ok, code: ok ? 'idempotent' : 'regressed', summary: L('Eight changes arrived twice and the replica never moved backwards.', 'Tám thay đổi tới hai lần và bản sao không lần nào đi lùi.') }, { refused: right.refused, resurrected: wrong.regressed.length, rows: visible(final.target).length });
}

