/**
 * A very small model of how PostgreSQL runs concurrent transactions against a
 * few rows: MVCC snapshots (per statement in Read Committed, per transaction
 * in Repeatable Read and Serializable), row locks taken by UPDATE and
 * SELECT … FOR UPDATE, the re-check of an updated row in Read Committed,
 * `could not serialize access due to concurrent update` in the stricter
 * levels, `lock_timeout`, and the deadlock detector that runs once a waiter
 * has waited `deadlock_timeout`.
 *
 * Everything runs on a simulated millisecond clock; ties are broken by the
 * order of the programs, so a run is fully deterministic.
 */

export type Isolation = 'read-committed' | 'repeatable-read' | 'serializable';
export type Vars = Record<string, number>;

export type Op =
  | { kind: 'select'; row: string; sql: string; into: string; forUpdate?: boolean }
  | {
      kind: 'update';
      row: string;
      sql: string;
      /** New value from the row's current value (as this statement sees it) and the program's variables. */
      set: (current: number, vars: Vars) => number;
      /** Extra WHERE condition, re-checked against the newest version after a lock wait. */
      where?: (current: number) => boolean;
      /** Stores the row count (0 or 1). */
      into?: string;
      /** Bind parameters as shown next to the statement, e.g. `$1 = 2`. */
      params?: (vars: Vars) => string;
    }
  | { kind: 'insert'; sql: string }
  /** Work done in the application between statements. */
  | { kind: 'think'; ms: number }
  /** Application logic: if the test fails, ROLLBACK and finish with `outcome`. */
  | { kind: 'guard'; test: (vars: Vars) => boolean; outcome: string }
  | { kind: 'commit' };

export interface Program {
  /** Shown as the client's name: `checkout-1`, `worker-2`. */
  name: string;
  start: number;
  ops: Op[];
}

export interface EngineOptions {
  isolation: Isolation;
  rows: Record<string, number>;
  /** Retry a transaction that failed with one of these SQLSTATEs, up to `maxRetries` times. */
  retryOn?: string[];
  maxRetries?: number;
  deadlockTimeout?: number;
  /** 0 disables it, as in PostgreSQL. */
  lockTimeout?: number;
  /** Table name used in error contexts. */
  table?: string;
}

export type EventKind = 'begin' | 'stmt' | 'reply' | 'wait' | 'granted' | 'error' | 'commit' | 'rollback' | 'retry' | 'think';

export interface EngineEvent {
  at: number;
  tx: number;
  pid: number;
  xid: number;
  kind: EventKind;
  /** SQL sent, or the reply as psql would show it. */
  text: string;
  row?: string;
  /** Row value seen or written by the statement. */
  value?: number;
  /** For an UPDATE reply: the version the statement was applied to. */
  seen?: number;
  /** For `wait`: who holds the lock. */
  holderPid?: number;
  holderXid?: number;
  sqlstate?: string;
  /** For a deadlock: the DETAIL lines, the CONTEXT and the failed statement. */
  detail?: string[];
  context?: string;
  statement?: string;
  /** For a stmt or reply: what the snapshot or the re-check did. */
  note?: 'snapshot' | 'recheck' | 'stale-read' | 'zero-rows';
}

export interface TxResult {
  name: string;
  /** `committed`, a guard's outcome such as `sold-out`, or `error:<sqlstate>`. */
  outcome: string;
  attempts: number;
  finishedAt: number;
}

export interface WaitSnapshot {
  at: number;
  waiting: { pid: number; holderPid: number; holderXid: number; query: string }[];
}

export interface EngineRun {
  isolation: Isolation;
  rows: Record<string, number>;
  /** Every committed version of every row, oldest first. */
  history: Record<string, { value: number; xid: number; at: number }[]>;
  events: EngineEvent[];
  results: TxResult[];
  errors: { sqlstate: string; count: number }[];
  /** The lock waits as they stood when the first deadlock check ran. */
  firstCheck: WaitSnapshot | null;
  finishedAt: number;
}

export const STMT_MS = 2;
const COMMIT_MS = 3;
const FIRST_PID = 4127;
const FIRST_XID = 9011;

interface Version {
  value: number;
  seq: number;
  xid: number;
  /** Commit time. */
  at: number;
}

interface RowState {
  versions: Version[];
  holder: Tx | null;
  queue: Tx[];
}

interface Tx {
  index: number;
  program: Program;
  pid: number;
  xid: number;
  pc: number;
  readyAt: number;
  waitingFor: string | null;
  waitSince: number;
  checked: boolean;
  snapshot: number | null;
  vars: Vars;
  locks: Set<string>;
  pending: Map<string, number>;
  attempts: number;
  done: boolean;
  /** Set while the transaction is open, so BEGIN is only sent once per attempt. */
  open: boolean;
  /** The row whose lock was just handed over, so the waiting statement resumes instead of starting again. */
  granted: string | null;
}

export const ERRORS: Record<string, string> = {
  '40001': 'could not serialize access due to concurrent update',
  '40P01': 'deadlock detected',
  '55P03': 'canceling statement due to lock timeout',
};

const BEGIN_SQL: Record<Isolation, string> = {
  'read-committed': 'BEGIN',
  'repeatable-read': 'BEGIN ISOLATION LEVEL REPEATABLE READ',
  serializable: 'BEGIN ISOLATION LEVEL SERIALIZABLE',
};

export function runEngine(programs: Program[], options: EngineOptions): EngineRun {
  const { isolation } = options;
  const deadlockTimeout = options.deadlockTimeout ?? 1000;
  const lockTimeout = options.lockTimeout ?? 0;
  const retryOn = new Set(options.retryOn ?? []);
  const maxRetries = options.maxRetries ?? 0;
  const table = options.table ?? 'accounts';
  const strict = isolation !== 'read-committed';
  let seq = 0;
  let nextXid = FIRST_XID;
  const rowIds = Object.keys(options.rows);
  const rows = new Map<string, RowState>(rowIds.map((id) => [id, { versions: [{ value: options.rows[id] ?? 0, seq: 0, xid: 1, at: 0 }], holder: null, queue: [] }]));
  const events: EngineEvent[] = [];
  const results: TxResult[] = [];
  const errorCounts = new Map<string, number>();
  let firstCheck: WaitSnapshot | null = null;

  const txs: Tx[] = programs.map((program, index) => ({
    index,
    program,
    pid: FIRST_PID + index * 4,
    xid: 0,
    pc: 0,
    readyAt: program.start,
    waitingFor: null,
    waitSince: 0,
    checked: false,
    snapshot: null,
    vars: {},
    locks: new Set(),
    pending: new Map(),
    attempts: 1,
    done: false,
    open: false,
    granted: null,
  }));

  const row = (id: string): RowState => {
    const state = rows.get(id);
    if (!state) throw new Error(`engine: unknown row ${id}`);
    return state;
  };
  const latest = (state: RowState): Version => state.versions[state.versions.length - 1] ?? { value: 0, seq: 0, xid: 1, at: 0 };
  const visible = (tx: Tx, id: string): number => {
    const pending = tx.pending.get(id);
    if (pending !== undefined) return pending;
    const state = row(id);
    if (tx.snapshot === null) return latest(state).value;
    const snap = tx.snapshot;
    const seen = [...state.versions].reverse().find((version) => version.seq <= snap);
    return seen?.value ?? latest(state).value;
  };
  const log = (tx: Tx, at: number, kind: EventKind, text: string, extra: Partial<EngineEvent> = {}) => {
    events.push({ at, tx: tx.index, pid: tx.pid, xid: tx.xid, kind, text, ...extra });
  };

  const release = (tx: Tx, at: number) => {
    for (const id of tx.locks) {
      const state = row(id);
      if (state.holder !== tx) continue;
      state.holder = null;
      const next = state.queue.shift();
      if (next) {
        state.holder = next;
        next.locks.add(id);
        next.waitingFor = null;
        next.granted = id;
        next.readyAt = at;
        log(next, at, 'granted', `${tx.pid}`, { row: id, holderPid: tx.pid, holderXid: tx.xid });
      }
    }
    tx.locks.clear();
    tx.pending.clear();
    for (const state of rows.values()) state.queue = state.queue.filter((waiter) => waiter !== tx);
  };

  const finish = (tx: Tx, at: number, outcome: string) => {
    tx.done = true;
    tx.open = false;
    results[tx.index] = { name: tx.program.name, outcome, attempts: tx.attempts, finishedAt: at };
  };

  const fail = (tx: Tx, at: number, sqlstate: string, extra: Partial<EngineEvent> = {}) => {
    errorCounts.set(sqlstate, (errorCounts.get(sqlstate) ?? 0) + 1);
    log(tx, at, 'error', `ERROR:  ${ERRORS[sqlstate] ?? sqlstate}`, { sqlstate, ...extra });
    if (tx.waitingFor) {
      const state = row(tx.waitingFor);
      state.queue = state.queue.filter((waiter) => waiter !== tx);
      tx.waitingFor = null;
    }
    log(tx, at + 1, 'rollback', 'ROLLBACK');
    release(tx, at + 1);
    if (retryOn.has(sqlstate) && tx.attempts <= maxRetries) {
      const backoff = (3 + tx.index * 2) * tx.attempts;
      tx.attempts += 1;
      tx.pc = 0;
      tx.vars = {};
      tx.granted = null;
      tx.snapshot = null;
      tx.open = false;
      tx.readyAt = at + 2 + backoff;
      log(tx, at + 2, 'retry', `${backoff}`);
    } else {
      finish(tx, at + 2, `error:${sqlstate}`);
    }
  };

  /** Takes the row lock, or queues behind its holder. Returns false when the transaction now waits. */
  const lock = (tx: Tx, id: string, at: number, sql: string): boolean => {
    const state = row(id);
    if (state.holder === null || state.holder === tx) {
      state.holder = tx;
      tx.locks.add(id);
      return true;
    }
    const holder = state.holder;
    state.queue.push(tx);
    tx.waitingFor = id;
    tx.waitSince = at;
    tx.checked = false;
    log(tx, at, 'wait', sql, { row: id, holderPid: holder.pid, holderXid: holder.xid });
    return false;
  };

  /** Repeatable Read and Serializable may not overwrite a version they cannot see. */
  const concurrentUpdate = (tx: Tx, id: string): boolean => {
    if (!strict || tx.snapshot === null) return false;
    const newest = latest(row(id));
    return newest.seq > tx.snapshot && newest.xid !== tx.xid;
  };

  const step = (tx: Tx, at: number) => {
    if (!tx.open) {
      tx.open = true;
      tx.xid = nextXid;
      nextXid += 1;
      log(tx, at, 'begin', BEGIN_SQL[isolation]);
      tx.readyAt = at + 1;
      return;
    }
    const op = tx.program.ops[tx.pc];
    if (!op) {
      finish(tx, at, 'committed');
      return;
    }
    const takeSnapshot = () => {
      const first = tx.snapshot === null;
      if (strict && first) tx.snapshot = seq;
      return strict && first;
    };
    switch (op.kind) {
      case 'think':
        log(tx, at, 'think', `${op.ms}`);
        tx.pc += 1;
        tx.readyAt = at + op.ms;
        return;
      case 'guard':
        if (op.test(tx.vars)) {
          tx.pc += 1;
          tx.readyAt = at;
          return;
        }
        log(tx, at, 'rollback', 'ROLLBACK');
        release(tx, at);
        finish(tx, at + 1, op.outcome);
        return;
      case 'insert':
        log(tx, at, 'stmt', op.sql);
        log(tx, at + STMT_MS, 'reply', 'INSERT 0 1');
        tx.pc += 1;
        tx.readyAt = at + STMT_MS;
        return;
      case 'commit': {
        log(tx, at, 'stmt', 'COMMIT');
        for (const [id, value] of tx.pending) {
          seq += 1;
          row(id).versions.push({ value, seq, xid: tx.xid, at: at + COMMIT_MS });
        }
        log(tx, at + COMMIT_MS, 'commit', 'COMMIT');
        release(tx, at + COMMIT_MS);
        finish(tx, at + COMMIT_MS, 'committed');
        return;
      }
      case 'select': {
        const isRetryOfWait = tx.granted === op.row;
        tx.granted = null;
        const snapped = isRetryOfWait ? false : takeSnapshot();
        if (!isRetryOfWait) log(tx, at, 'stmt', op.sql, snapped ? { note: 'snapshot' } : {});
        if (op.forUpdate && !lock(tx, op.row, at, op.sql)) return;
        if (op.forUpdate && concurrentUpdate(tx, op.row)) {
          fail(tx, at + 1, '40001', { row: op.row });
          return;
        }
        const value = op.forUpdate ? (tx.pending.get(op.row) ?? (strict ? visible(tx, op.row) : latest(row(op.row)).value)) : visible(tx, op.row);
        tx.vars[op.into] = value;
        log(tx, at + STMT_MS, 'reply', `${value}`, { row: op.row, value, ...(isRetryOfWait ? { note: 'recheck' as const } : {}) });
        tx.pc += 1;
        tx.readyAt = at + STMT_MS;
        return;
      }
      case 'update': {
        const resumed = tx.granted === op.row;
        tx.granted = null;
        const snapped = resumed ? false : takeSnapshot();
        if (!resumed) log(tx, at, 'stmt', op.params ? `${op.sql}  -- ${op.params(tx.vars)}` : op.sql, snapped ? { note: 'snapshot' } : {});
        if (!lock(tx, op.row, at, op.sql)) return;
        if (concurrentUpdate(tx, op.row)) {
          fail(tx, at + 1, '40001', { row: op.row });
          return;
        }
        // Read Committed re-reads the newest committed version after a wait.
        const current = tx.pending.get(op.row) ?? (strict ? visible(tx, op.row) : latest(row(op.row)).value);
        if (op.where && !op.where(current)) {
          if (op.into) tx.vars[op.into] = 0;
          log(tx, at + STMT_MS, 'reply', 'UPDATE 0', { row: op.row, value: current, note: 'zero-rows' });
        } else {
          const value = op.set(current, tx.vars);
          tx.pending.set(op.row, value);
          if (op.into) tx.vars[op.into] = 1;
          log(tx, at + STMT_MS, 'reply', 'UPDATE 1', { row: op.row, value, seen: current, ...(resumed ? { note: 'recheck' as const } : {}) });
        }
        tx.pc += 1;
        tx.readyAt = at + STMT_MS;
        return;
      }
    }
  };

  const deadlockCycle = (tx: Tx): Tx[] | null => {
    const path: Tx[] = [tx];
    let current = tx;
    for (let guard = 0; guard < txs.length + 1; guard += 1) {
      const waitingFor = current.waitingFor;
      if (!waitingFor) return null;
      const holder = row(waitingFor).holder;
      if (!holder) return null;
      if (holder === tx) return path;
      if (path.includes(holder)) return null;
      path.push(holder);
      current = holder;
    }
    return null;
  };

  let clock = 0;
  for (let iteration = 0; iteration < 20_000; iteration += 1) {
    // The next thing to happen: a runnable transaction, a lock timeout, or a deadlock check.
    let best: { at: number; rank: number; tx: Tx; kind: 'run' | 'timeout' | 'check' } | null = null;
    const consider = (at: number, rank: number, tx: Tx, kind: 'run' | 'timeout' | 'check') => {
      if (!best || at < best.at || (at === best.at && rank < best.rank)) best = { at, rank, tx, kind };
    };
    for (const tx of txs) {
      if (tx.done) continue;
      if (tx.waitingFor === null) consider(tx.readyAt, tx.index, tx, 'run');
      else {
        if (lockTimeout > 0) consider(tx.waitSince + lockTimeout, 1000 + tx.index, tx, 'timeout');
        if (!tx.checked) consider(tx.waitSince + deadlockTimeout, 2000 + tx.index, tx, 'check');
      }
    }
    const next = best as { at: number; rank: number; tx: Tx; kind: 'run' | 'timeout' | 'check' } | null;
    if (!next) break;
    clock = Math.max(clock, next.at);
    if (next.kind === 'run') {
      step(next.tx, next.at);
    } else if (next.kind === 'timeout') {
      fail(next.tx, next.at, '55P03', { row: next.tx.waitingFor ?? undefined });
    } else {
      const tx = next.tx;
      tx.checked = true;
      if (!firstCheck) {
        firstCheck = {
          at: next.at,
          waiting: txs
            .filter((other) => !other.done && other.waitingFor !== null)
            .map((other) => {
              const holder = row(other.waitingFor ?? '').holder;
              const op = other.program.ops[other.pc];
              return { pid: other.pid, holderPid: holder?.pid ?? 0, holderXid: holder?.xid ?? 0, query: op && 'sql' in op ? op.sql : '' };
            }),
        };
      }
      const cycle = deadlockCycle(tx);
      if (cycle) {
        const waits = cycle.map((member, index) => {
          const blocker = cycle[(index + 1) % cycle.length] ?? member;
          return `Process ${member.pid} waits for ShareLock on transaction ${blocker.xid}; blocked by process ${blocker.pid}.`;
        });
        const queries = cycle.map((member) => {
          const op = member.program.ops[member.pc];
          return `Process ${member.pid}: ${op && 'sql' in op ? op.sql : ''}`;
        });
        const tuple = rowIds.indexOf(tx.waitingFor ?? '') + 1;
        const waitingOp = tx.program.ops[tx.pc];
        fail(tx, next.at, '40P01', {
          detail: [...waits, ...queries],
          context: `while ${waitingOp?.kind === 'select' ? 'locking' : 'updating'} tuple (0,${tuple}) in relation "${table}"`,
          statement: waitingOp && 'sql' in waitingOp ? waitingOp.sql : '',
          row: tx.waitingFor ?? undefined,
        });
      }
    }
  }

  const history = Object.fromEntries([...rows.entries()].map(([id, state]) => [id, state.versions.map(({ value, xid, at }) => ({ value, xid, at }))]));
  return {
    isolation,
    rows: Object.fromEntries([...rows.entries()].map(([id, state]) => [id, latest(state).value])),
    history,
    events: [...events].sort((a, b) => a.at - b.at),
    results,
    errors: [...errorCounts.entries()].map(([sqlstate, count]) => ({ sqlstate, count })),
    firstCheck,
    finishedAt: Math.max(clock, ...results.map((result) => result.finishedAt)),
  };
}
