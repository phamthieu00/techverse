import { L, same, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type ChallengeDefinition, type Trace, type TraceLink, type TraceNode } from '@techverse/lab-engine';
import { availBlocks, dfHuman, dfInodes, freeBlocks, freeInodes, human, STRERROR, percentUsed, writeError, type FsStats } from './fs';

/**
 * Challenge: "No space left on device" with a third of the disk free. /var is
 * a 20 GiB ext4 filesystem made with the default 16 KiB per inode, so it has
 * 1,310,720 inodes and can never hold more files than that. A thumbnail
 * service writes one small file per image into a flat cache directory and
 * never evicts anything; after 60 days the cache has used every inode. df -h
 * looks healthy, df -i says 100%.
 *
 * The state below is the whole of /var as a few counters. Every diagnostic
 * and every fix is computed from it.
 */

const BLOCK = 4096;
const DEVICE = '/dev/nvme1n1';
const BLOCKS = 5_242_880; // 20 GiB
const INODES = 1_310_720; // 20 GiB / 16 KiB
const RESERVED = 262_144; // 5%
const CACHE = '/var/cache/thumbs';
const DAYS = 60;
/** One hour of traffic: the number of new thumbnails thumbd must be able to write. */
export const HOUR_WRITES = 9_000;

/** Inodes in use per top-level directory of /var, apart from the cache. */
const OTHER_INODES: Record<string, number> = {
  '/var/backups': 9,
  '/var/lib': 31_402,
  '/var/log': 1_203,
  '/var/mail': 7,
  '/var/spool': 64,
  '/var/tmp': 17,
  '/var/cache': 15_523,
};
/** ext4 marks inodes 1 to 10 as used from the start (2 is the root directory, here /var); 11 is lost+found. */
const FIXED_INODES = 11;
const OTHER_BLOCKS = 1_172_386;
const ARCHIVE_BLOCKS = 812_647; // /var/log/app/archive-2026-11.tar.gz, 3.1 GiB
const DELETED_LOG_BLOCKS = 3_072; // nginx's rotated access.log.1, 12 MiB, deleted but open
const THUMB_NAME = `${CACHE}/0123456789abcdef.webp`;

export interface VarState {
  /** Thumbnails by age in days, index 0 = today. Each uses one inode and one 4 KiB block. */
  thumbs: number[];
  archive: boolean;
  deletedLog: boolean;
  reservedBlocks: number;
}

const otherInodeTotal = Object.values(OTHER_INODES).reduce((sum, count) => sum + count, 0);

function initialThumbs(): number[] {
  const total = INODES - FIXED_INODES - otherInodeTotal - 2; // the archive and the deleted log
  const base = Math.floor(total / DAYS);
  const extra = total - base * DAYS;
  return Array.from({ length: DAYS }, (_, day) => base + (day < extra ? 1 : 0));
}

export function brokenState(): VarState {
  return { thumbs: initialThumbs(), archive: true, deletedLog: true, reservedBlocks: RESERVED };
}

const sum = (values: number[]) => values.reduce((total, value) => total + value, 0);

export function stats(state: VarState): FsStats {
  const thumbs = sum(state.thumbs);
  const extra = (state.archive ? 1 : 0) + (state.deletedLog ? 1 : 0);
  return {
    device: DEVICE,
    mount: '/var',
    blockSize: BLOCK,
    blocks: BLOCKS,
    usedBlocks: OTHER_BLOCKS + thumbs + (state.archive ? ARCHIVE_BLOCKS : 0) + (state.deletedLog ? DELETED_LOG_BLOCKS : 0),
    reservedBlocks: state.reservedBlocks,
    inodes: INODES,
    usedInodes: FIXED_INODES + otherInodeTotal + thumbs + extra,
  };
}

export interface HourResult {
  written: number;
  failedAt?: number;
  after: FsStats;
}

/** thumbd's next hour: each thumbnail is one new inode and one block, written as user thumbd. */
export function nextHour(state: VarState): HourResult {
  let fs = stats(state);
  for (let index = 0; index < HOUR_WRITES; index += 1) {
    if (writeError(fs, 1)) return { written: index, failedAt: index + 1, after: fs };
    fs = { ...fs, usedBlocks: fs.usedBlocks + 1, usedInodes: fs.usedInodes + 1 };
  }
  return { written: HOUR_WRITES, after: fs };
}

// --- Diagnostics ---------------------------------------------------------------------------------

export function touchProbe(state: VarState): string {
  const errno = writeError(stats(state), 0);
  return ['$ touch /var/tmp/probe; echo $?', ...(errno ? [`touch: cannot touch '/var/tmp/probe': ${STRERROR[errno]}`, '1'] : ['0'])].join('\n');
}

export function journal(state: VarState): string {
  const hour = nextHour(state);
  const lines = ['$ journalctl -u thumbd -n 4 --no-hostname -o short-iso'];
  if (hour.failedAt === undefined) return [...lines, '2026-12-23T09:41:07+0000 thumbd[1187]: wrote 9000 thumbnails in the last hour'].join('\n');
  const stamp = (second: number) => `2026-12-23T09:41:${String(second).padStart(2, '0')}+0000`;
  return [
    ...lines,
    `${stamp(5)} thumbd[1187]: GET /thumb/8812734?w=320 500`,
    `${stamp(5)} thumbd[1187]: OSError: [Errno 28] ${STRERROR.ENOSPC}: '${CACHE}/9f2c41d07a6b3e85.webp'`,
    `${stamp(6)} thumbd[1187]: GET /thumb/8812735?w=320 500`,
    `${stamp(6)} thumbd[1187]: OSError: [Errno 28] ${STRERROR.ENOSPC}: '${CACHE}/04e7b9a1c3d25f60.webp'`,
  ].join('\n');
}

export function dfH(state: VarState): string {
  return ['$ df -h /var', ...dfHuman(stats(state))].join('\n');
}

export function dfI(state: VarState): string {
  return ['$ df -i /var', ...dfInodes(stats(state))].join('\n');
}

export function lsofDeleted(state: VarState): string {
  const header = 'COMMAND  PID     USER   FD   TYPE DEVICE SIZE/OFF NLINK    NODE NAME';
  if (!state.deletedLog) return '$ sudo lsof +L1 /var\n(no output)';
  return ['$ sudo lsof +L1 /var', header, `nginx   1043 www-data    7w   REG  259,2 ${String(DELETED_LOG_BLOCKS * BLOCK).padStart(8)}     0 1048601 /var/log/nginx/access.log.1 (deleted)`].join('\n');
}

export function duInodes(state: VarState): string {
  const rows = Object.entries(OTHER_INODES).map(([dir, count]): [string, number] => {
    if (dir === '/var/cache') return [dir, count + sum(state.thumbs)];
    if (dir === '/var/log') return [dir, count + (state.archive ? 1 : 0)];
    return [dir, count];
  });
  rows.push(['/var/lost+found', 1]);
  // du counts /var itself (inode 2) but not the other reserved inodes or a deleted file.
  const total = sum(rows.map(([, count]) => count)) + 1;
  rows.push(['/var', total]);
  rows.sort((a, b) => a[1] - b[1]);
  return ['$ sudo du --inodes -x -d 1 /var | sort -n', ...rows.map(([dir, count]) => `${count}\t${dir}`)].join('\n');
}

export function tune2fs(state: VarState): string {
  const fs = stats(state);
  const row = (label: string, value: number) => `${`${label}:`.padEnd(26)}${value}`;
  return [
    `$ sudo tune2fs -l ${DEVICE} | grep -E '^(Inode count|Block count|Reserved block count|Free blocks|Free inodes|Block size|Inode size)'`,
    row('Inode count', fs.inodes),
    row('Block count', fs.blocks),
    row('Reserved block count', fs.reservedBlocks),
    row('Free blocks', freeBlocks(fs)),
    row('Free inodes', freeInodes(fs)),
    row('Block size', BLOCK),
    row('Inode size', 256),
  ].join('\n');
}

// --- Fixes ---------------------------------------------------------------------------------------

type FixId = 'archive' | 'restart-nginx' | 'reserved' | 'rm-glob' | 'find-delete';

/** Linux allows 2 MiB of arguments and environment with the usual 8 MiB stack limit (a quarter of it). */
const ARG_MAX = 2 * 1024 * 1024;

export function globBytes(state: VarState): number {
  return sum(state.thumbs) * (THUMB_NAME.length + 1);
}

/** Applies a fix and says what the shell printed doing it, if anything. */
export function applyFix(fix: FixId, state: VarState): { state: VarState; output?: string } {
  switch (fix) {
    case 'archive':
      return { state: { ...state, archive: false } };
    case 'restart-nginx':
      return { state: { ...state, deletedLog: false } };
    case 'reserved':
      return { state: { ...state, reservedBlocks: 0 }, output: `Setting reserved blocks percentage to 0% (0 blocks)` };
    case 'rm-glob':
      return globBytes(state) > ARG_MAX ? { state, output: `-bash: /usr/bin/rm: ${STRERROR.E2BIG}` } : { state: { ...state, thumbs: state.thumbs.map(() => 0) } };
    case 'find-delete':
      return { state: { ...state, thumbs: state.thumbs.map((count, day) => (day < 7 ? count : 0)) } };
  }
}

// --- Trace ---------------------------------------------------------------------------------------

const NODES: TraceNode[] = [
  { id: 'client', kind: 'client', label: L('Web pages', 'Trang web'), caption: '<img src=/thumb/…>', position: { x: 0, y: 160 } },
  { id: 'thumbd', kind: 'process', label: same('thumbd'), caption: 'PID 1187 · user thumbd', position: { x: 220, y: 160 } },
  { id: 'kernel', kind: 'service', label: L('Linux kernel', 'Kernel Linux'), caption: L('ext4 allocator', 'bộ cấp phát của ext4'), position: { x: 440, y: 160 } },
  { id: 'var', kind: 'storage', label: same('/var'), caption: `${DEVICE} · 20G ext4`, position: { x: 660, y: 160 } },
];
const LINKS: TraceLink[] = [
  { id: 'client-thumbd', a: 'client', b: 'thumbd', label: 'HTTP' },
  { id: 'thumbd-kernel', a: 'thumbd', b: 'kernel', label: 'openat(O_CREAT)', logical: true },
  { id: 'kernel-var', a: 'kernel', b: 'var', label: 'block I/O' },
];

function hourTrace(state: VarState, id: string, applied?: string): Trace {
  const t = traceBuilder({ id, title: L('No space left on device', 'Không còn chỗ trống trên thiết bị'), nodes: NODES, links: LINKS });
  const before = stats(state);
  if (applied) {
    t.phase(L('The fix', 'Bản sửa'));
    t.local('var', { title: same(applied), detail: L('Applied to /var before the next hour of traffic.', 'Được áp dụng lên /var trước giờ truy cập tiếp theo.'), state: [{ id: 'df-fix', nodeId: 'var', title: same('df -h /var; df -i /var'), rows: [...dfHuman(before), ...dfInodes(before).slice(1)].map((line) => [line]) }] });
  }
  const hour = nextHour(state);
  t.phase(L('09:00 to 10:00, ordinary traffic', '09:00 tới 10:00, lưu lượng bình thường'));
  t.hop('client', 'thumbd', { duration: 5, title: same('GET /thumb/8812734?w=320'), detail: L(`Pages ask for about ${HOUR_WRITES} new thumbnails an hour. Each becomes a file of about 2 KiB in ${CACHE}.`, `Các trang web yêu cầu khoảng ${HOUR_WRITES} thumbnail mới mỗi giờ. Mỗi cái thành một file khoảng 2 KiB trong ${CACHE}.`) });
  t.hop('thumbd', 'kernel', {
    duration: 1,
    title: same(`openat(AT_FDCWD, "${CACHE}/9f2c41d07a6b3e85.webp", O_WRONLY|O_CREAT|O_EXCL, 0644)`),
    detail: L('A new file needs a free inode, then a block for its data.', 'Một file mới cần một inode trống, rồi một block cho dữ liệu.'),
  });
  const failed = hour.failedAt !== undefined;
  t.hop('kernel', 'var', {
    duration: 2,
    status: failed ? 'error' : 'success',
    title: failed ? same(`-1 ENOSPC (${STRERROR.ENOSPC})`) : L(`${hour.written} files written`, `Đã ghi ${hour.written} file`),
    detail: failed
      ? L(
          `${hour.written} of ${HOUR_WRITES} thumbnails could be written: ${freeInodes(before)} free inodes and ${availBlocks(before)} available blocks. ext4 returns the same ENOSPC whether it ran out of blocks or of inodes.`,
          `Chỉ ghi được ${hour.written} trên ${HOUR_WRITES} thumbnail: còn ${freeInodes(before)} inode trống và ${availBlocks(before)} block khả dụng. ext4 trả về cùng một lỗi ENOSPC dù hết block hay hết inode.`,
        )
      : L(`Every write succeeded. Inodes in use: ${percentUsed(hour.after.usedInodes, freeInodes(hour.after))}.`, `Mọi lần ghi đều thành công. Inode đã dùng: ${percentUsed(hour.after.usedInodes, freeInodes(hour.after))}.`),
    state: [{ id: 'df-hour', nodeId: 'var', title: same('df -h /var; df -i /var'), rows: [...dfHuman(hour.after), ...dfInodes(hour.after).slice(1)].map((line) => [line]) }],
  });
  t.hop('thumbd', 'client', { duration: 1, status: failed ? 'error' : 'success', title: same(failed ? 'HTTP/1.1 500 Internal Server Error' : 'HTTP/1.1 200 OK'), detail: failed ? L('Every page shows broken images.', 'Mọi trang đều hiện ảnh hỏng.') : L('Thumbnails are served again.', 'Thumbnail được phục vụ trở lại.') });
  const ok = !failed;
  return t.build(
    {
      ok,
      code: ok ? 'writes-succeed' : 'enospc',
      summary: L(
        `${hour.written}/${HOUR_WRITES} thumbnails written. Blocks ${percentUsed(before.usedBlocks, availBlocks(before))} used, inodes ${percentUsed(before.usedInodes, freeInodes(before))} used before the hour.`,
        `Đã ghi ${hour.written}/${HOUR_WRITES} thumbnail. Trước giờ đó, block đã dùng ${percentUsed(before.usedBlocks, availBlocks(before))}, inode đã dùng ${percentUsed(before.usedInodes, freeInodes(before))}.`,
      ),
    },
    { written: hour.written, freeInodes: freeInodes(before), availBlocks: availBlocks(before) },
  );
}

const FIX_LABEL: Record<FixId, string> = {
  archive: 'rm /var/log/app/archive-2026-11.tar.gz',
  'restart-nginx': 'systemctl restart nginx',
  reserved: `tune2fs -m 0 ${DEVICE}`,
  'rm-glob': `rm ${CACHE}/*`,
  'find-delete': `find ${CACHE} -type f -mtime +6 -delete`,
};

const FEEDBACK: Record<FixId, LocalizedText> = {
  archive: L(
    `That frees ${human(ARCHIVE_BLOCKS * BLOCK)} of blocks but only one inode, and blocks were never the problem. thumbd writes one more thumbnail and then hits ENOSPC again. Compare df -h with df -i.`,
    `Việc này giải phóng ${human(ARCHIVE_BLOCKS * BLOCK)} block nhưng chỉ một inode, mà block chưa bao giờ là vấn đề. thumbd ghi thêm được một thumbnail rồi lại gặp ENOSPC. Hãy so sánh df -h với df -i.`,
  ),
  'restart-nginx': L(
    'Restarting nginx closes the deleted access.log.1, which releases 12 MiB and a single inode. lsof +L1 was worth checking, but the deleted file is not what filled the disk.',
    'Khởi động lại nginx sẽ đóng access.log.1 đã bị xoá, giải phóng 12 MiB và đúng một inode. Kiểm tra lsof +L1 là đáng làm, nhưng file đã xoá đó không phải thứ làm đầy đĩa.',
  ),
  reserved: L(
    'The root reserve is a number of blocks. It does not create a single inode: the inode count of ext4 is fixed when mkfs runs. Writes still fail, and root has lost its safety margin.',
    'Phần dự trữ cho root là một số block. Nó không tạo ra thêm inode nào: số inode của ext4 được cố định khi chạy mkfs. Các lần ghi vẫn thất bại, còn root thì mất đi khoảng an toàn của mình.',
  ),
  'rm-glob': L(
    `The shell expands the * into ${sum(brokenState().thumbs)} names, ${human(globBytes(brokenState()))} of arguments, far over the ${human(ARG_MAX)} the kernel accepts for execve(). rm never starts and nothing is deleted. find -delete removes files without building an argument list.`,
    `Shell khai triển dấu * thành ${sum(brokenState().thumbs)} tên, tức ${human(globBytes(brokenState()))} đối số, vượt xa ${human(ARG_MAX)} mà kernel chấp nhận cho execve(). rm không bao giờ khởi động và không có gì bị xoá. find -delete xoá file mà không cần dựng danh sách đối số.`,
  ),
  'find-delete': L(
    'find deletes every thumbnail older than a week one unlink() at a time, which frees well over a million inodes. The hour of traffic fits easily; run the same command from a daily systemd timer so the cache never grows unbounded again.',
    'find xoá mọi thumbnail cũ hơn một tuần, mỗi lần một lời gọi unlink(), giải phóng hơn một triệu inode. Lưu lượng một giờ giờ vừa vặn thoải mái; hãy chạy cùng lệnh đó bằng một systemd timer hằng ngày để cache không bao giờ phình vô hạn nữa.',
  ),
};

const FIX_IDS = Object.keys(FIX_LABEL) as FixId[];

export const noSpaceLeft: ChallengeDefinition = {
  brief: L(
    `Since 09:41 every thumbnail on the shop's pages is broken and thumbd logs \`No space left on device\`. The on-call engineer ran \`df -h\`, saw a third of /var free, and is confused. Nothing has been deployed for a week. Make thumbd able to write again.`,
    `Từ 09:41, mọi thumbnail trên các trang của cửa hàng đều hỏng và thumbd ghi log \`No space left on device\`. Kỹ sư trực chạy \`df -h\`, thấy /var còn trống một phần ba, và không hiểu chuyện gì. Cả tuần nay không có lần deploy nào. Hãy làm cho thumbd ghi được trở lại.`,
  ),
  objective: L(
    `thumbd can write the next hour of thumbnails, ${HOUR_WRITES} new files, into ${CACHE} without an error.`,
    `thumbd ghi được lượng thumbnail của giờ tới, ${HOUR_WRITES} file mới, vào ${CACHE} mà không gặp lỗi.`,
  ),
  symptom: () => hourTrace(brokenState(), 'linux-no-space-left'),
  diagnostics: [
    { id: 'journal', label: L('thumbd\'s log', 'Log của thumbd'), command: 'journalctl -u thumbd -n 4', run: () => journal(brokenState()) },
    { id: 'touch', label: L('Try to create a file', 'Thử tạo một file'), command: 'touch /var/tmp/probe', run: () => touchProbe(brokenState()) },
    { id: 'df-h', label: L('Free space', 'Dung lượng trống'), command: 'df -h /var', run: () => dfH(brokenState()) },
    { id: 'df-i', label: L('Free inodes', 'Inode trống'), command: 'df -i /var', run: () => dfI(brokenState()) },
    { id: 'lsof', label: L('Deleted files still open', 'File đã xoá nhưng còn mở'), command: 'lsof +L1 /var', run: () => lsofDeleted(brokenState()) },
    { id: 'du-inodes', label: L('Where the inodes went', 'Inode đi đâu cả rồi'), command: 'du --inodes -x -d 1 /var', run: () => duInodes(brokenState()) },
    { id: 'tune2fs', label: L('The filesystem\'s own counters', 'Bộ đếm của chính filesystem'), command: `tune2fs -l ${DEVICE}`, run: () => tune2fs(brokenState()) },
  ],
  fixes: FIX_IDS.map((id) => ({
    id,
    label: {
      archive: L(`Delete the 3.1 GiB archive: \`${FIX_LABEL.archive}\``, `Xoá file archive 3.1 GiB: \`${FIX_LABEL.archive}\``),
      'restart-nginx': L(`Release the deleted log: \`${FIX_LABEL['restart-nginx']}\``, `Giải phóng log đã xoá: \`${FIX_LABEL['restart-nginx']}\``),
      reserved: L(`Give the root reserve to users: \`${FIX_LABEL.reserved}\``, `Nhường phần dự trữ của root cho user: \`${FIX_LABEL.reserved}\``),
      'rm-glob': L(`Empty the cache: \`${FIX_LABEL['rm-glob']}\``, `Dọn sạch cache: \`${FIX_LABEL['rm-glob']}\``),
      'find-delete': L(`Delete thumbnails older than a week: \`${FIX_LABEL['find-delete']}\``, `Xoá thumbnail cũ hơn một tuần: \`${FIX_LABEL['find-delete']}\``),
    }[id],
  })),
  attempt(fixId) {
    const fix = FIX_IDS.find((id) => id === fixId);
    if (!fix) return { solved: false, trace: hourTrace(brokenState(), 'linux-no-space-left'), feedback: L('Nothing changed.', 'Không có gì thay đổi.') };
    const { state, output } = applyFix(fix, brokenState());
    const trace = hourTrace(state, `linux-no-space-left-${fix}`, `$ ${FIX_LABEL[fix]}${output ? `\n${output}` : ''}`);
    return { solved: trace.outcome.ok, trace, feedback: FEEDBACK[fix] };
  },
  hints: [
    L('df -h answers one question about the filesystem. There is a second resource every new file needs; which df option counts it?', 'df -h chỉ trả lời một câu hỏi về filesystem. Mỗi file mới còn cần một tài nguyên thứ hai; tuỳ chọn nào của df đếm nó?'),
    L('du --inodes shows which directory holds the files. How many files are in the cache, and how old are most of them?', 'du --inodes cho thấy thư mục nào chứa các file. Cache có bao nhiêu file, và phần lớn chúng bao nhiêu tuổi?'),
    L('Over a million names will not fit on one command line. Which tool deletes files as it finds them?', 'Hơn một triệu cái tên sẽ không vừa trên một dòng lệnh. Công cụ nào xoá file ngay khi tìm thấy?'),
  ],
  solution: L(
    `A file needs two things: blocks for its data and an inode for its metadata. ext4 creates all its inodes at mkfs time, one per 16 KiB by default, so this 20 GiB filesystem can never hold more than ${INODES} files. thumbd writes one small file per thumbnail and never evicts, and after 60 days the cache owns almost every inode: \`df -i\` shows 100% while \`df -h\` still shows gigabytes free, and the kernel reports both kinds of exhaustion as the same ENOSPC. Deleting the big archive, restarting nginx or lowering the root reserve frees blocks, not inodes. \`rm ${CACHE}/*\` fails with "Argument list too long" because the expanded names exceed ARG_MAX. \`find … -mtime +6 -delete\` removes the old files one unlink() at a time. Make it permanent with a daily timer or a cache with an eviction policy; for a filesystem meant to hold many small files, choose more inodes at mkfs time (\`mkfs.ext4 -i 4096\` or \`-N\`), or use XFS, which allocates inodes dynamically.`,
    `Một file cần hai thứ: block cho dữ liệu và một inode cho metadata. ext4 tạo toàn bộ inode của nó lúc chạy mkfs, mặc định cứ 16 KiB một inode, nên filesystem 20 GiB này không bao giờ chứa được quá ${INODES} file. thumbd ghi mỗi thumbnail một file nhỏ và không bao giờ dọn bớt, nên sau 60 ngày cache đã chiếm gần hết inode: \`df -i\` báo 100% trong khi \`df -h\` vẫn còn nhiều gigabyte trống, và kernel báo cả hai kiểu cạn kiệt bằng cùng một lỗi ENOSPC. Xoá file archive lớn, khởi động lại nginx hay giảm phần dự trữ cho root chỉ giải phóng block, không giải phóng inode. \`rm ${CACHE}/*\` thất bại với "Argument list too long" vì danh sách tên sau khi khai triển vượt quá ARG_MAX. \`find … -mtime +6 -delete\` xoá các file cũ, mỗi lần một lời gọi unlink(). Hãy biến nó thành lâu dài bằng một timer hằng ngày hoặc một cache có chính sách loại bỏ; với filesystem dành cho rất nhiều file nhỏ, hãy chọn nhiều inode hơn lúc mkfs (\`mkfs.ext4 -i 4096\` hoặc \`-N\`), hoặc dùng XFS, vốn cấp phát inode động.`,
  ),
};
