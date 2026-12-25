import { L, same, type LocalizedText } from '@techverse/i18n';

/**
 * What a power cut can leave behind while a program replaces a file. A
 * program is a list of system calls; for the moment after each of them,
 * `reachable` returns every state the target file can be in after a reboot.
 *
 * The rules, for ext4 with its defaults and for XFS:
 *  - write() only fills the page cache. Its data may reach the disk at any
 *    later time, and must have done so only once fsync() on the file returns.
 *  - Metadata changes (truncate, create, rename) go through the journal in
 *    order. Any prefix of them may be on disk; fsync() on the directory forces
 *    them all, fsync() on the file only what concerns the file itself.
 *  - ext4 (auto_da_alloc, data=ordered) writes the data of a file that
 *    replaces another by rename before it commits that rename. XFS does not.
 *
 * This is deliberately strict: in practice fsync() on a new file often
 * commits the directory entry as well, but no standard promises it. Torn
 * sectors, broken drives and disks that lie about flushes are left out.
 */

export type Fs = 'ext4' | 'xfs';
export type FileSync = 'none' | 'direct' | 'each' | 'before' | 'after';

export interface SavePlan {
  method: 'in-place' | 'rename';
  fileSync: FileSync;
  dirSync: boolean;
  /** Whether the temporary file is on the same filesystem as the target. */
  sameFs: boolean;
  bytes: number;
  /** Number of write() calls. */
  writes: number;
}

export type Op = 'truncate' | 'create' | 'write' | 'fsync-file' | 'close' | 'rename' | 'rename-exdev' | 'fsync-dir' | 'report';

/** What the target file holds after the reboot. */
export type Survivor = 'old' | 'new' | 'empty' | 'partial';

export function program(plan: SavePlan): Op[] {
  const ops: Op[] = [plan.method === 'in-place' ? 'truncate' : 'create'];
  for (let index = 0; index < plan.writes; index += 1) {
    ops.push('write');
    if (plan.fileSync === 'each') ops.push('fsync-file');
  }
  const late = plan.fileSync === 'after' && plan.method === 'rename';
  if (plan.fileSync === 'before' || (plan.fileSync === 'after' && !late)) ops.push('fsync-file');
  if (!late) ops.push('close');
  if (plan.method === 'rename') {
    if (!plan.sameFs) return [...ops, ...(late ? (['close'] as const) : []), 'rename-exdev'];
    ops.push('rename');
  }
  if (late) ops.push('fsync-file', 'close');
  if (plan.dirSync) ops.push('fsync-dir');
  ops.push('report');
  return ops;
}

/** Every state the target can be in if the power fails right after the first `done` calls. */
export function reachable(ops: readonly Op[], done: number, fs: Fs): Survivor[] {
  const total = ops.filter((op) => op === 'write').length;
  const journal: ('truncate' | 'create' | 'rename')[] = [];
  let forced = 0;
  let written = 0;
  let synced = 0;
  let writtenAtRename = 0;
  for (const op of ops.slice(0, done)) {
    if (op === 'truncate' || op === 'create' || op === 'rename') journal.push(op);
    if (op === 'rename') writtenAtRename = written;
    if (op === 'write') written += 1;
    if (op === 'fsync-file') {
      synced = written;
      forced = Math.max(forced, journal.lastIndexOf('truncate') + 1);
    }
    if (op === 'fsync-dir') forced = journal.length;
  }
  const found = new Set<Survivor>();
  for (let committed = forced; committed <= journal.length; committed += 1) {
    const onDisk = journal.slice(0, committed);
    const replaced = onDisk.includes('truncate') || onDisk.includes('rename');
    if (!replaced) {
      found.add('old');
      continue;
    }
    const least = fs === 'ext4' && onDisk.includes('rename') ? Math.max(synced, writtenAtRename) : synced;
    for (let blocks = least; blocks <= written; blocks += 1) found.add(blocks === total ? 'new' : blocks === 0 ? 'empty' : 'partial');
  }
  return (['old', 'new', 'empty', 'partial'] as const).filter((state) => found.has(state));
}

export const isTorn = (states: readonly Survivor[]) => states.includes('empty') || states.includes('partial');

export interface Sweep {
  /** One entry per crash point, starting with "after the first call". */
  points: { after: Op; states: Survivor[] }[];
  /** Some crash point can leave an empty or cut-off file. */
  torn: boolean;
  /** The program said "saved", and a crash after that can still lose the new version. */
  lostAfterReport: boolean;
  reported: boolean;
}

/** Cuts the power after every single call. */
export function sweep(ops: readonly Op[], fs: Fs): Sweep {
  const points = ops.map((after, index) => ({ after, states: reachable(ops, index + 1, fs) }));
  const last = points[points.length - 1];
  const reported = last?.after === 'report';
  return { points, torn: points.some((point) => isTorn(point.states)), reported, lostAfterReport: reported && last.states.some((state) => state !== 'new') };
}

// --- Cost ----------------------------------------------------------------------------------------

/** One flush of the device cache plus the journal write: a mid-range SSD without power-loss protection. */
export const FLUSH_MS = 4;
/** Sequential write speed, in bytes per millisecond (500 MB/s). */
const BYTES_PER_MS = 500_000;

/** How long the program waits for the disk. Buffered writes are counted as free. */
export function saveMs(plan: SavePlan): number {
  const ops = program(plan);
  const flushes = ops.filter((op) => op === 'fsync-file' || op === 'fsync-dir').length;
  const waitsForData = plan.fileSync === 'none' ? 0 : plan.bytes / BYTES_PER_MS;
  return Math.round((flushes * FLUSH_MS + waitsForData) * 10) / 10;
}

// --- Words ---------------------------------------------------------------------------------------

export const SURVIVOR: Record<Survivor, LocalizedText> = {
  old: L('old, complete', 'bản cũ, nguyên vẹn'),
  new: L('new, complete', 'bản mới, nguyên vẹn'),
  empty: L('0 bytes', '0 byte'),
  partial: L('cut off', 'bị cụt'),
};

export function survivorsText(states: readonly Survivor[]): LocalizedText {
  return L(states.map((state) => SURVIVOR[state].en).join(' / '), states.map((state) => SURVIVOR[state].vi).join(' / '));
}

export interface Names {
  dir: string;
  target: string;
  temp: string;
}

/** The call as strace prints it. */
export function callText(op: Op, plan: SavePlan, names: Names): string {
  const size = Math.floor(plan.bytes / plan.writes);
  const direct = plan.fileSync === 'direct' ? '|O_DIRECT' : '';
  switch (op) {
    case 'truncate':
      return `openat(AT_FDCWD, "${names.target}", O_WRONLY|O_CREAT|O_TRUNC${direct}|O_CLOEXEC, 0644) = 7`;
    case 'create':
      return `openat(AT_FDCWD, "${names.temp}", O_WRONLY|O_CREAT|O_TRUNC${direct}|O_CLOEXEC, 0644) = 7`;
    case 'write':
      return `write(7, "{\\"version\\":4182,\\"items\\":[{\\"sku\\":"..., ${size}) = ${size}`;
    case 'fsync-file':
      return 'fsync(7) = 0';
    case 'close':
      return 'close(7) = 0';
    case 'rename':
      return `rename("${names.temp}", "${names.target}") = 0`;
    case 'rename-exdev':
      return `rename("${names.temp}", "${names.target}") = -1 EXDEV (Invalid cross-device link)`;
    case 'fsync-dir':
      return `openat(AT_FDCWD, "${names.dir}", O_RDONLY|O_CLOEXEC|O_DIRECTORY) = 7\nfsync(7) = 0`;
    case 'report':
      return `write(2, "saved ${names.target}\\n", ${`saved ${names.target}\n`.length}) = ${`saved ${names.target}\n`.length}`;
  }
}

/** A short name for a crash point. */
export const OP_LABEL: Record<Op, LocalizedText> = {
  truncate: L('open with O_TRUNC', 'open với O_TRUNC'),
  create: L('create the temporary file', 'tạo file tạm'),
  write: same('write()'),
  'fsync-file': same('fsync(file)'),
  close: same('close()'),
  rename: same('rename()'),
  'rename-exdev': L('rename() fails', 'rename() thất bại'),
  'fsync-dir': L('fsync(directory)', 'fsync(thư mục)'),
  report: L('"saved" is reported', 'báo "đã lưu"'),
};

/** The crash table: calls with the same name and the same result share a row, in the order they first happen. */
export function sweepRows(result: Sweep): [LocalizedText, LocalizedText][] {
  const rows = new Map<string, { op: Op; states: Survivor[]; count: number }>();
  for (const { after, states } of result.points) {
    const key = `${after} ${states.join()}`;
    const row = rows.get(key);
    if (row) row.count += 1;
    else rows.set(key, { op: after, states, count: 1 });
  }
  return [...rows.values()].map((row) => {
    const label = OP_LABEL[row.op];
    return [row.count > 1 ? L(`${label.en} × ${row.count}`, `${label.vi} × ${row.count}`) : label, survivorsText(row.states)];
  });
}
