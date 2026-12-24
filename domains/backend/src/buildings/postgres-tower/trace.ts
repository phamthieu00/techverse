import { L, same, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type StatePanel, type Trace, type TraceLink, type TraceNode, type TraceOutcome } from '@techverse/lab-engine';
import { say } from '../../text';
import type { EngineEvent, EngineRun, Isolation } from './engine';

export const ISOLATION_NAME: Record<Isolation, string> = {
  'read-committed': 'READ COMMITTED',
  'repeatable-read': 'REPEATABLE READ',
  serializable: 'SERIALIZABLE',
};

export interface RenderOptions {
  id: string;
  title: LocalizedText;
  /** Client names, in program order. */
  clients: string[];
  /** How a row id is shown: `inventory 42`, `account 1`. */
  rowLabel: (row: string) => string;
  intro: LocalizedText;
  outcome: TraceOutcome;
  facts?: Trace['facts'];
  /** Extra panel shown on the final step. */
  summary?: StatePanel;
}

function committedAt(run: EngineRun, at: number): StatePanel {
  return {
    id: 'committed',
    nodeId: 'postgres',
    title: L('Committed rows', 'Các dòng đã commit'),
    rows: Object.entries(run.history).map(([row, versions]) => {
      const seen = versions.filter((version) => version.at <= at);
      const current = seen[seen.length - 1];
      return { label: row, value: `${current?.value ?? ''} (xmin ${current?.xid ?? 1})`, changed: current !== undefined && current.at === at && current.at > 0 };
    }),
  };
}

const SQLSTATE_TEXT: Record<string, LocalizedText> = {
  '40001': L(
    'SQLSTATE 40001. In Repeatable Read and Serializable a transaction may not update a row that another transaction changed and committed after this transaction’s snapshot. PostgreSQL aborts it rather than overwrite a version it never saw; the application is expected to retry the whole transaction.',
    'SQLSTATE 40001. Ở Repeatable Read và Serializable, một transaction không được cập nhật một dòng mà transaction khác đã sửa và commit sau snapshot của nó. PostgreSQL huỷ transaction thay vì ghi đè lên một phiên bản nó chưa từng thấy; ứng dụng phải tự chạy lại toàn bộ transaction.',
  ),
  '40P01': L(
    'SQLSTATE 40P01. After waiting deadlock_timeout, this backend ran the deadlock detector and found a cycle in the wait-for graph. It aborts its own transaction so that the others can go on.',
    'SQLSTATE 40P01. Sau khi chờ hết deadlock_timeout, backend này chạy bộ phát hiện deadlock và tìm thấy một vòng tròn trong đồ thị chờ. Nó huỷ chính transaction của mình để các transaction khác chạy tiếp.',
  ),
  '55P03': L(
    'SQLSTATE 55P03. The statement waited longer than lock_timeout for a row lock and was cancelled, which aborts the transaction.',
    'SQLSTATE 55P03. Câu lệnh chờ row lock lâu hơn lock_timeout nên bị huỷ, kéo theo cả transaction bị huỷ.',
  ),
};

export function renderRun(run: EngineRun, options: RenderOptions): Trace {
  const clientIds = options.clients.map((_, index) => `c${index}`);
  const middle = ((options.clients.length - 1) * 110) / 2;
  const nodes: TraceNode[] = [
    ...options.clients.map((name, index): TraceNode => ({ id: `c${index}`, kind: 'service', label: same(name), caption: `pid ${4127 + index * 4}`, position: { x: 0, y: index * 110 } })),
    { id: 'postgres', kind: 'database', label: same('PostgreSQL'), caption: ISOLATION_NAME[run.isolation], position: { x: 360, y: middle } },
  ];
  const links: TraceLink[] = clientIds.map((id) => ({ id: `${id}-pg`, a: id, b: 'postgres', label: 'SQL', logical: true }));
  const lanes = clientIds.length === 2 ? ['c0', 'postgres', 'c1'] : [...clientIds, 'postgres'];
  const t = traceBuilder({ id: options.id, title: options.title, nodes, links, lanes });
  const wait = (at: number) => Math.max(0, at - t.now);
  const client = (event: EngineEvent) => `c${event.tx}`;
  const who = (event: EngineEvent) => options.clients[event.tx] ?? `pid ${event.pid}`;

  t.phase(L('Setup', 'Thiết lập'));
  t.local('postgres', { title: same(ISOLATION_NAME[run.isolation]), detail: options.intro, state: [committedAt(run, 0)] });

  let lastPhase = -1;
  for (const event of run.events) {
    const second = Math.floor(event.at / 1000);
    if (second !== lastPhase && event.at >= 1000) {
      t.phase(say('After {s} s', 'Sau {s} giây', { s: second }));
      lastPhase = second;
    }
    const name = who(event);
    switch (event.kind) {
      case 'begin':
        t.hop(client(event), 'postgres', {
          wait: wait(event.at),
          duration: 1,
          title: same(event.text),
          detail: run.isolation === 'read-committed'
            ? say('{who} opens transaction {xid}. In Read Committed every statement takes a fresh snapshot, so it always sees the latest committed data.', '{who} mở transaction {xid}. Ở Read Committed mỗi câu lệnh lấy một snapshot mới, nên luôn thấy dữ liệu đã commit mới nhất.', { who: name, xid: event.xid })
            : say('{who} opens transaction {xid}. No snapshot yet: it is taken by the first statement and kept until the end.', '{who} mở transaction {xid}. Chưa có snapshot: nó được lấy ở câu lệnh đầu tiên và giữ tới cuối.', { who: name, xid: event.xid }),
        });
        break;
      case 'stmt':
        if (event.text === 'COMMIT') break;
        t.hop(client(event), 'postgres', {
          wait: wait(event.at),
          duration: 1,
          title: same(event.text),
          detail: event.note === 'snapshot'
            ? say('{who}: the first statement of the transaction, so the snapshot is taken now. Anything committed after this moment stays invisible to it.', '{who}: câu lệnh đầu tiên của transaction, nên snapshot được lấy ngay lúc này. Mọi thứ commit sau thời điểm này đều vô hình với nó.', { who: name })
            : say('{who} sends the statement.', '{who} gửi câu lệnh.', { who: name }),
        });
        break;
      case 'reply': {
        const isWrite = event.text.startsWith('UPDATE') || event.text.startsWith('INSERT');
        const label = event.row ? options.rowLabel(event.row) : '';
        const detail: LocalizedText =
          event.note === 'zero-rows'
            ? say('The row was re-checked after the lock wait: {row} is now {value}, which no longer matches the WHERE clause. Nothing is updated.', 'Dòng được kiểm tra lại sau khi chờ lock: {row} giờ là {value}, không còn khớp mệnh đề WHERE. Không có gì được cập nhật.', { row: label, value: event.value ?? 0 })
            : event.note === 'recheck'
              ? isWrite
                ? say('The lock is free. Read Committed re-reads the newest committed version ({row} = {seen}) and applies the statement to it: {row} becomes {value} (not yet committed).', 'Lock đã được nhả. Read Committed đọc lại phiên bản đã commit mới nhất ({row} = {seen}) và áp câu lệnh lên đó: {row} thành {value} (chưa commit).', { row: label, seen: event.seen ?? 0, value: event.value ?? 0 })
                : say('The lock is free and the newest committed version comes back: {row} = {value}.', 'Lock đã được nhả và phiên bản đã commit mới nhất được trả về: {row} = {value}.', { row: label, value: event.value ?? 0 })
              : isWrite
                ? event.value !== undefined
                  ? say('{row} becomes {value} inside this transaction; the row stays locked until COMMIT or ROLLBACK.', '{row} thành {value} bên trong transaction này; dòng bị khoá cho tới khi COMMIT hoặc ROLLBACK.', { row: label, value: event.value })
                  : L('One row inserted.', 'Đã chèn một dòng.')
                : say('{who} reads {row} = {value}.', '{who} đọc được {row} = {value}.', { who: name, row: label, value: event.value ?? 0 });
        t.hop('postgres', client(event), {
          wait: wait(event.at),
          duration: 1,
          title: same(isWrite || event.value === undefined ? event.text : `${label} = ${event.value}`),
          detail,
        });
        break;
      }
      case 'wait':
        t.local('postgres', {
          wait: wait(event.at),
          duration: 1,
          title: say('pid {pid} waits for pid {holder}', 'pid {pid} chờ pid {holder}', { pid: event.pid, holder: event.holderPid ?? 0 }),
          detail: say(
            '{row} is locked by transaction {xid} (pid {holder}). {who} waits for ShareLock on that transaction until it commits or rolls back.',
            '{row} đang bị transaction {xid} (pid {holder}) khoá. {who} chờ ShareLock trên transaction đó cho tới khi nó commit hoặc rollback.',
            { row: event.row ? options.rowLabel(event.row) : '', xid: event.holderXid ?? 0, holder: event.holderPid ?? 0, who: name },
          ),
        });
        break;
      case 'granted':
        t.local('postgres', {
          wait: wait(event.at),
          duration: 1,
          title: say('Lock on {row} → pid {pid}', 'Lock trên {row} → pid {pid}', { row: event.row ? options.rowLabel(event.row) : '', pid: event.pid }),
          detail: say('pid {holder} has finished, so the lock passes to the next waiter, {who}.', 'pid {holder} đã xong, nên lock được chuyển cho bên chờ kế tiếp, {who}.', { holder: event.holderPid ?? 0, who: name }),
        });
        break;
      case 'error':
        t.hop('postgres', client(event), {
          wait: wait(event.at),
          duration: 1,
          status: 'error',
          title: same(event.text),
          detail: event.detail ? { en: `${SQLSTATE_TEXT[event.sqlstate ?? '']?.en ?? ''} ${event.detail.join(' ')}`, vi: `${SQLSTATE_TEXT[event.sqlstate ?? '']?.vi ?? ''} ${event.detail.join(' ')}` } : (SQLSTATE_TEXT[event.sqlstate ?? ''] ?? same(event.text)),
          state: [committedAt(run, event.at)],
        });
        break;
      case 'rollback':
        t.hop(client(event), 'postgres', {
          wait: wait(event.at),
          duration: 1,
          title: same('ROLLBACK'),
          detail: say('{who} ends transaction {xid} without changing anything; its locks are released.', '{who} kết thúc transaction {xid} mà không thay đổi gì; các lock của nó được nhả.', { who: name, xid: event.xid }),
        });
        break;
      case 'retry':
        t.local(client(event), {
          wait: wait(event.at),
          duration: 1,
          title: L('Retry', 'Chạy lại'),
          detail: say('{who} catches the error and runs the whole transaction again in {ms} ms, with a new snapshot.', '{who} bắt lỗi và chạy lại toàn bộ transaction sau {ms} ms, với một snapshot mới.', { who: name, ms: event.text }),
        });
        break;
      case 'think':
        t.local(client(event), {
          wait: wait(event.at),
          duration: 1,
          title: say('Application code ({ms} ms)', 'Mã ứng dụng ({ms} ms)', { ms: event.text }),
          detail: say('{who} works in application code between two statements; its transaction, and any lock it holds, stays open.', '{who} xử lý trong mã ứng dụng giữa hai câu lệnh; transaction của nó, cùng mọi lock nó đang giữ, vẫn mở.', { who: name }),
        });
        break;
      case 'commit':
        t.hop('postgres', client(event), {
          wait: wait(event.at),
          duration: 1,
          status: 'success',
          title: same('COMMIT'),
          detail: say('Transaction {xid} of {who} commits: its row versions become visible to every snapshot taken from now on, and its locks are released.', 'Transaction {xid} của {who} commit: các phiên bản dòng của nó hiện ra với mọi snapshot lấy từ giờ trở đi, và các lock của nó được nhả.', { xid: event.xid, who: name }),
          state: [committedAt(run, event.at)],
        });
        break;
    }
  }

  t.phase(L('Result', 'Kết quả'));
  t.local('postgres', {
    wait: 1,
    status: options.outcome.ok ? 'success' : 'error',
    title: L('Final state', 'Trạng thái cuối'),
    detail: options.outcome.summary,
    state: [committedAt(run, Number.MAX_SAFE_INTEGER), ...(options.summary ? [options.summary] : [])],
  });
  return t.build(options.outcome, options.facts);
}
