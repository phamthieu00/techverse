import { L, type LocalizedText } from '@techverse/i18n';
import type { ChallengeDefinition, Trace } from '@techverse/lab-engine';
import { psqlTable, wallClock } from '../../psql';
import { say } from '../../text';
import { ERRORS, runEngine, type EngineOptions, type EngineRun, type Op, type Program } from './engine';
import { renderRun } from './trace';

/**
 * The nightly payout batch moves money between merchant accounts. It used to
 * run on one worker; now five workers take transfers in parallel, and each
 * transfer debits one account and credits another in a single transaction.
 */

export type PayoutFix = 'retry' | 'deadlock-timeout' | 'serializable' | 'lock-timeout' | 'order-locks';

interface Transfer {
  id: number;
  from: number;
  to: number;
  amount: number;
  start: number;
}

const TRANSFERS: Transfer[] = [
  { id: 8811, from: 1, to: 2, amount: 250, start: 0 },
  { id: 8812, from: 2, to: 3, amount: 120, start: 1 },
  { id: 8813, from: 3, to: 1, amount: 80, start: 2 },
  { id: 8814, from: 1, to: 3, amount: 60, start: 1500 },
  { id: 8815, from: 3, to: 1, amount: 95, start: 1501 },
];

const BALANCES = { 'accounts[1]': 5000, 'accounts[2]': 3000, 'accounts[3]': 2000 };
const ROW = (id: number) => `accounts[${id}]`;
/** The batch starts at 02:00:00 server time. */
const BATCH_START = 2 * 3600;

const debit = (t: Transfer): Op => ({ kind: 'update', row: ROW(t.from), sql: `UPDATE accounts SET balance = balance - ${t.amount} WHERE id = ${t.from}`, set: (current) => current - t.amount });
const credit = (t: Transfer): Op => ({ kind: 'update', row: ROW(t.to), sql: `UPDATE accounts SET balance = balance + ${t.amount} WHERE id = ${t.to}`, set: (current) => current + t.amount });
const record = (t: Transfer): Op => ({ kind: 'insert', sql: `INSERT INTO transfers (id, from_account, to_account, amount) VALUES (${t.id}, ${t.from}, ${t.to}, ${t.amount})` });
const lockRow = (id: number): Op => ({ kind: 'select', row: ROW(id), sql: `SELECT balance FROM accounts WHERE id = ${id} FOR UPDATE`, into: `balance${id}`, forUpdate: true });

function program(t: Transfer, index: number, ordered: boolean): Program {
  const ops: Op[] = ordered
    ? [lockRow(Math.min(t.from, t.to)), lockRow(Math.max(t.from, t.to)), debit(t), credit(t), record(t), { kind: 'commit' }]
    : [debit(t), record(t), credit(t), { kind: 'commit' }];
  return { name: `worker-${index + 1}`, start: t.start, ops };
}

function options(fix?: string): EngineOptions {
  const base: EngineOptions = { isolation: 'read-committed', rows: BALANCES, table: 'accounts', deadlockTimeout: 1000 };
  switch (fix) {
    case 'retry':
      return { ...base, retryOn: ['40P01'], maxRetries: 3 };
    case 'deadlock-timeout':
      return { ...base, deadlockTimeout: 10_000 };
    case 'serializable':
      return { ...base, isolation: 'serializable' };
    case 'lock-timeout':
      return { ...base, lockTimeout: 500 };
    default:
      return base;
  }
}

const memo = new Map<string, EngineRun>();

export function runPayouts(fix?: string): EngineRun {
  const key = fix ?? '';
  const cached = memo.get(key);
  if (cached) return cached;
  const run = runEngine(
    TRANSFERS.map((t, index) => program(t, index, fix === 'order-locks')),
    options(fix),
  );
  memo.set(key, run);
  return run;
}

export function payoutVerdict(run: EngineRun) {
  const committed = run.results.filter((result) => result.outcome === 'committed').length;
  const aborted = run.errors.reduce((sum, error) => sum + error.count, 0);
  const total = Object.values(run.rows).reduce((sum, value) => sum + value, 0);
  return { committed, aborted, total, ok: committed === TRANSFERS.length && aborted === 0, seconds: Math.round(run.finishedAt / 100) / 10 };
}

export function payoutTrace(run: EngineRun, id: string): Trace {
  const verdict = payoutVerdict(run);
  const deadlocks = run.errors.find((error) => error.sqlstate === '40P01')?.count ?? 0;
  return renderRun(run, {
    id,
    title: L('The nightly payout batch', 'Lô chi trả ban đêm'),
    clients: run.results.map((result) => result.name),
    rowLabel: (row) => row.replace('accounts[', 'account ').replace(']', ''),
    intro: L(
      'Five workers start the payout batch at 02:00. Each transfer runs in one transaction: debit the sender, record the transfer, credit the receiver, commit.',
      'Năm worker bắt đầu lô chi trả lúc 02:00. Mỗi lần chuyển tiền chạy trong một transaction: trừ tiền bên gửi, ghi nhận giao dịch, cộng tiền bên nhận, commit.',
    ),
    outcome: {
      ok: verdict.ok,
      code: verdict.ok ? 'batch-complete' : deadlocks > 0 ? 'deadlock' : 'aborted',
      summary: say(
        '{committed} of {total} transfers committed, {aborted} transactions aborted ({deadlocks} deadlocks). The batch took {s} s.',
        '{committed} trên {total} giao dịch được commit, {aborted} transaction bị huỷ ({deadlocks} deadlock). Lô chạy mất {s} giây.',
        { committed: verdict.committed, total: TRANSFERS.length, aborted: verdict.aborted, deadlocks, s: verdict.seconds },
      ),
    },
    facts: { committed: verdict.committed, aborted: verdict.aborted, deadlocks, totalBalance: verdict.total, durationMs: run.finishedAt },
  });
}

// --- Diagnostics ---------------------------------------------------------------------------

function serverLog(run: EngineRun): string {
  const lines = run.events
    .filter((event) => event.kind === 'error')
    .flatMap((event) => {
      const prefix = `2026-12-23 ${wallClock(BATCH_START, event.at)} UTC [${event.pid}]`;
      const detail = event.detail ?? [];
      return [
        `${prefix} ERROR:  ${event.text.replace('ERROR:  ', '')}`,
        ...(detail.length > 0 ? [`${prefix} DETAIL:  ${detail[0]}`, ...detail.slice(1).map((line) => `\t${line}`)] : []),
        ...(event.sqlstate === '40P01' ? [`${prefix} HINT:  See server log for query details.`] : []),
        ...(event.context ? [`${prefix} CONTEXT:  ${event.context}`] : []),
        ...(event.statement ? [`${prefix} STATEMENT:  ${event.statement}`] : []),
      ];
    });
  return ['$ grep -A8 ERROR /var/log/postgresql/postgresql-16-main.log', ...(lines.length > 0 ? lines : ['(no output)'])].join('\n');
}

function workerLog(run: EngineRun): string {
  const lines = TRANSFERS.map((t, index) => {
    const result = run.results[index];
    const outcome = !result ? '?' : result.outcome === 'committed' ? 'ok' : `failed: ${ERRORS[result.outcome.slice(6)] ?? result.outcome}`;
    return `${wallClock(BATCH_START, t.start)} worker-${index + 1} transfer #${t.id} debit=${t.from} credit=${t.to} amount=${t.amount} → ${outcome}`;
  });
  return ['$ grep transfer /var/log/payouts/worker-*.log | sort', ...lines].join('\n');
}

function waiting(run: EngineRun): string {
  const snapshot = run.firstCheck;
  const rows = (snapshot?.waiting ?? []).map((wait) => [wait.pid, 'Lock', 'transactionid', `{${wait.holderPid}}`, wait.query]);
  return [
    `-- sampled at ${wallClock(BATCH_START, Math.max(0, (snapshot?.at ?? 1) - 1))}`,
    "=# SELECT pid, wait_event_type, wait_event, pg_blocking_pids(pid) AS blocked_by, query FROM pg_stat_activity WHERE wait_event_type = 'Lock' ORDER BY pid;",
    psqlTable(['pid', 'wait_event_type', 'wait_event', 'blocked_by', 'query'], rows),
  ].join('\n');
}

function settings(run: EngineRun): string {
  void run;
  return ['=# SHOW deadlock_timeout;', psqlTable(['deadlock_timeout'], [['1s']]), '=# SHOW lock_timeout;', psqlTable(['lock_timeout'], [['0']]), '=# SHOW default_transaction_isolation;', psqlTable(['default_transaction_isolation'], [['read committed']])].join('\n');
}

function balances(run: EngineRun): string {
  return ['=# SELECT id, balance FROM accounts ORDER BY id;', psqlTable(['id', 'balance'], Object.entries(run.rows).map(([row, value]) => [Number(row.replace(/\D/g, '')), value]))].join('\n');
}

// --- Challenge -----------------------------------------------------------------------------

const FEEDBACK: Record<PayoutFix, (run: EngineRun) => LocalizedText> = {
  retry: (run) => {
    const v = payoutVerdict(run);
    return say(
      'Retrying on 40P01 is good hygiene, and this time every transfer eventually commits. But the deadlocks still happen ({n} transactions aborted), each one costs a full deadlock_timeout of waiting, and the batch took {s} s. The cause is still there.',
      'Chạy lại khi gặp 40P01 là thói quen tốt, và lần này mọi giao dịch cuối cùng đều được commit. Nhưng deadlock vẫn xảy ra ({n} transaction bị huỷ), mỗi lần tốn trọn một deadlock_timeout để chờ, và lô chạy mất {s} giây. Nguyên nhân vẫn còn nguyên.',
      { n: v.aborted, s: v.seconds },
    );
  },
  'deadlock-timeout': (run) =>
    say(
      'deadlock_timeout only decides how long a backend waits before it looks for a cycle. The cycle is still there; it is now found after 10 s instead of 1 s, so the batch takes {s} s and the same transfers fail.',
      'deadlock_timeout chỉ quyết định một backend chờ bao lâu trước khi đi tìm vòng tròn. Vòng tròn vẫn còn đó; giờ nó bị phát hiện sau 10 giây thay vì 1 giây, nên lô chạy mất {s} giây và vẫn những giao dịch ấy thất bại.',
      { s: payoutVerdict(run).seconds },
    ),
  serializable: (run) =>
    say(
      'SERIALIZABLE does not change how UPDATE locks rows, so the same cycle forms. On top of that, a transaction that waited for a row another transaction then committed now fails with 40001. {n} transactions aborted.',
      'SERIALIZABLE không đổi cách UPDATE khoá dòng, nên vẫn hình thành đúng vòng tròn ấy. Thêm vào đó, transaction nào phải chờ một dòng mà transaction khác sau đó commit giờ sẽ thất bại với 40001. Có {n} transaction bị huỷ.',
      { n: payoutVerdict(run).aborted },
    ),
  'lock-timeout': (run) =>
    say(
      'With lock_timeout = 500ms the waiters give up before the deadlock detector runs: no “deadlock detected”, but {n} transactions are cancelled with 55P03 instead. You traded one error for another.',
      'Với lock_timeout = 500ms, các bên chờ bỏ cuộc trước khi bộ phát hiện deadlock kịp chạy: không còn “deadlock detected”, nhưng thay vào đó {n} transaction bị huỷ với 55P03. Bạn chỉ đổi lỗi này lấy lỗi khác.',
      { n: payoutVerdict(run).aborted },
    ),
  'order-locks': (run) =>
    say(
      'Every transfer now locks both accounts in ascending id order before changing either. Two transfers that touch the same accounts queue for the same first lock, so no cycle can form: all transfers commit in {s} s and the balances still add up to {total}.',
      'Giờ mọi giao dịch đều khoá cả hai tài khoản theo thứ tự id tăng dần trước khi sửa bất kỳ tài khoản nào. Hai giao dịch đụng tới cùng tài khoản sẽ xếp hàng chờ cùng một lock đầu tiên, nên không thể hình thành vòng tròn: mọi giao dịch được commit trong {s} giây và tổng số dư vẫn bằng {total}.',
      { s: payoutVerdict(run).seconds, total: payoutVerdict(run).total },
    ),
};

const FIX_IDS = Object.keys(FEEDBACK) as PayoutFix[];

export const payoutDeadlock: ChallengeDefinition = {
  brief: L(
    'Last week the nightly payout batch was split across five workers to finish faster. Since then a few transfers fail every night and have to be re-run by hand the next morning, and the batch is no faster than before. The transfer code has not changed.',
    'Tuần trước lô chi trả ban đêm được chia cho năm worker để chạy nhanh hơn. Từ đó tới nay đêm nào cũng có vài giao dịch thất bại và sáng hôm sau phải chạy lại bằng tay, mà lô cũng chẳng nhanh hơn trước. Mã xử lý chuyển tiền không hề thay đổi.',
  ),
  objective: L('Every transfer in the batch commits and no transaction is aborted.', 'Mọi giao dịch trong lô đều được commit và không transaction nào bị huỷ.'),
  symptom: () => payoutTrace(runPayouts(), 'backend-payout-deadlock'),
  diagnostics: [
    { id: 'worker-log', label: L('The workers’ transfer log', 'Log chuyển tiền của các worker'), command: 'grep transfer /var/log/payouts/worker-*.log', run: () => workerLog(runPayouts()) },
    { id: 'server-log', label: L('PostgreSQL server log', 'Log máy chủ PostgreSQL'), command: 'grep -A8 ERROR postgresql-16-main.log', run: () => serverLog(runPayouts()) },
    { id: 'waiting', label: L('Sessions waiting for a lock, mid-batch', 'Các phiên đang chờ lock giữa lúc chạy lô'), command: "SELECT … FROM pg_stat_activity WHERE wait_event_type = 'Lock'", run: () => waiting(runPayouts()) },
    { id: 'settings', label: L('Lock-related settings', 'Các thiết lập liên quan tới lock'), command: 'SHOW deadlock_timeout;', run: () => settings(runPayouts()) },
    { id: 'balances', label: L('Balances after the batch', 'Số dư sau khi chạy lô'), command: 'SELECT id, balance FROM accounts ORDER BY id;', run: () => balances(runPayouts()) },
  ],
  fixes: [
    { id: 'retry', label: L('Catch SQLSTATE 40P01 and retry the transfer (up to 3 times)', 'Bắt SQLSTATE 40P01 và chạy lại giao dịch (tối đa 3 lần)') },
    { id: 'deadlock-timeout', label: L('Raise deadlock_timeout from 1s to 10s', 'Tăng deadlock_timeout từ 1s lên 10s') },
    { id: 'serializable', label: L('Run transfers at SERIALIZABLE', 'Chạy giao dịch ở mức SERIALIZABLE') },
    { id: 'lock-timeout', label: L('Set lock_timeout = 500ms for the workers', 'Đặt lock_timeout = 500ms cho các worker') },
    { id: 'order-locks', label: L('Lock both accounts first, lowest id first (SELECT … FOR UPDATE), then debit and credit', 'Khoá cả hai tài khoản trước, id nhỏ trước (SELECT … FOR UPDATE), rồi mới trừ và cộng tiền') },
  ],
  attempt(fixId) {
    const fix = FIX_IDS.find((id) => id === fixId);
    const run = runPayouts(fix);
    const trace = payoutTrace(run, `backend-payout-${fix ?? 'none'}`);
    return { solved: trace.outcome.ok, trace, feedback: fix ? FEEDBACK[fix](run) : L('Nothing changed.', 'Không có gì thay đổi.') };
  },
  hints: [
    L('“deadlock detected” is not a bug in PostgreSQL: it is the database breaking a cycle of transactions that wait for each other. Read the DETAIL lines: who waits for whom?', '“deadlock detected” không phải lỗi của PostgreSQL: đó là cơ sở dữ liệu phá một vòng tròn các transaction chờ lẫn nhau. Hãy đọc các dòng DETAIL: ai đang chờ ai?'),
    L('Compare the worker log with the waits: in which order does each transfer lock the two accounts it touches?', 'So sánh log của worker với các lần chờ: mỗi giao dịch khoá hai tài khoản nó đụng tới theo thứ tự nào?'),
    L('A cycle needs two transactions that take the same locks in opposite orders. Settings change when the cycle is noticed, not whether it forms.', 'Một vòng tròn cần hai transaction lấy cùng các lock theo thứ tự ngược nhau. Các thiết lập chỉ đổi lúc vòng tròn bị phát hiện, chứ không đổi việc nó có hình thành hay không.'),
  ],
  solution: L(
    'Each transfer updates the sender first and the receiver second, so its row locks are taken in an order that depends on the direction of the money. With one worker that never mattered. With five, transfer 8811 (1→2) holds account 1 and waits for 2, 8812 (2→3) holds 2 and waits for 3, and 8813 (3→1) holds 3 and waits for 1: a cycle. After `deadlock_timeout` (1 s) the detector aborts one of them with `40P01`, and the same happens later between 8814 (1→3) and 8815 (3→1). Timeouts, isolation levels and retries only change what happens after the cycle forms. The fix is a global lock order: `SELECT … FROM accounts WHERE id IN ($1, $2) ORDER BY id FOR UPDATE` before the two UPDATEs, so two transfers that share an account always queue for the same first lock. Keep a retry on 40P01 and 40001 as a safety net anyway.',
    'Mỗi giao dịch cập nhật bên gửi trước và bên nhận sau, nên thứ tự lấy row lock phụ thuộc vào chiều của dòng tiền. Với một worker thì điều này chẳng bao giờ thành vấn đề. Với năm worker, giao dịch 8811 (1→2) giữ tài khoản 1 và chờ 2, 8812 (2→3) giữ 2 và chờ 3, còn 8813 (3→1) giữ 3 và chờ 1: một vòng tròn. Sau `deadlock_timeout` (1 giây), bộ phát hiện huỷ một trong số chúng với `40P01`, và chuyện tương tự lặp lại sau đó giữa 8814 (1→3) và 8815 (3→1). Timeout, mức cô lập hay retry chỉ thay đổi điều xảy ra sau khi vòng tròn đã hình thành. Cách sửa là một thứ tự khoá chung: `SELECT … FROM accounts WHERE id IN ($1, $2) ORDER BY id FOR UPDATE` trước hai câu UPDATE, để hai giao dịch dùng chung một tài khoản luôn xếp hàng chờ cùng một lock đầu tiên. Dù vậy vẫn nên giữ retry cho 40P01 và 40001 như một lưới an toàn.',
  ),
};
