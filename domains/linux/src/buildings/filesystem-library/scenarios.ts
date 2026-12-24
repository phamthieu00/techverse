import { L, same } from '@techverse/i18n';
import { traceBuilder, type StatePanel, type Trace, type TraceLink, type TraceNode } from '@techverse/lab-engine';
import { dfHuman, human, lsLine, type FsStats, type Node } from './fs';

/**
 * Three looks under the file names: what hard and symbolic links really are,
 * why deleting a file that a process holds open frees nothing, and how a
 * mount can hide files that still fill the disk underneath. Each scenario
 * keeps a small inode table or block count and prints from it.
 */

const BLOCK = 4096;
const GiB = 1024 ** 3;
const blocksOf = (bytes: number) => Math.ceil(bytes / BLOCK);

// --- Scenario 1: names, inodes and links --------------------------------------------------------

interface Inode {
  ino: number;
  node: Node;
  nlink: number;
  size: number;
  /** File contents, or a symlink's target path. */
  data: string;
}

const DEV_FILE: Node = { type: 'file', mode: 0o644, owner: 'dev', group: 'dev' };
const DEV_LINK: Node = { type: 'symlink', mode: 0o777, owner: 'dev', group: 'dev' };
const WHEN = 'Dec 23 10:02';
const REPORTS = '/srv/reports';

class Directory {
  readonly entries = new Map<string, number>();
  readonly inodes = new Map<number, Inode>();

  add(name: string, inode: Inode): void {
    this.inodes.set(inode.ino, inode);
    this.entries.set(name, inode.ino);
  }

  link(existing: string, name: string): Inode {
    const inode = this.lookup(existing);
    if (!inode) throw new Error(`no ${existing}`);
    inode.nlink += 1;
    this.entries.set(name, inode.ino);
    return inode;
  }

  unlink(name: string): Inode | undefined {
    const inode = this.lookup(name);
    if (!inode) return undefined;
    this.entries.delete(name);
    inode.nlink -= 1;
    if (inode.nlink === 0) this.inodes.delete(inode.ino);
    return inode;
  }

  lookup(name: string): Inode | undefined {
    const ino = this.entries.get(name);
    return ino === undefined ? undefined : this.inodes.get(ino);
  }

  /** Follows symlinks the way open() does, up to a small limit. Returns the file or the errno. */
  resolve(name: string, depth = 0): Inode | 'ENOENT' | 'ELOOP' {
    if (depth > 40) return 'ELOOP';
    const inode = this.lookup(name);
    if (!inode) return 'ENOENT';
    return inode.node.type === 'symlink' ? this.resolve(inode.data, depth + 1) : inode;
  }

  /** `ls -li`, sorted by name as ls does. */
  lsLi(): string[] {
    return [...this.entries.keys()].sort().map((name) => {
      const inode = this.lookup(name) as Inode;
      const suffix = inode.node.type === 'symlink' ? ` -> ${inode.data}` : '';
      return `${lsLine(inode.node, inode.nlink, inode.size, WHEN, name, inode.ino)}${suffix}`;
    });
  }

  dentryPanel(): StatePanel {
    return { id: 'dentries', nodeId: 'dentries', title: L(`Entries of ${REPORTS}`, `Các mục của ${REPORTS}`), columns: [L('name', 'tên'), 'inode'], rows: [...this.entries.entries()].map(([name, ino]) => [name, String(ino)]) };
  }

  inodePanel(): StatePanel {
    return {
      id: 'inodes',
      nodeId: 'inodes',
      title: L('Inode table', 'Bảng inode'),
      columns: ['inode', L('type', 'loại'), L('links', 'số link'), L('size', 'kích thước'), L('data', 'dữ liệu')],
      rows: [...this.inodes.values()].map((inode) => [String(inode.ino), inode.node.type, String(inode.nlink), String(inode.size), inode.node.type === 'symlink' ? L(`"${inode.data}" (in the inode)`, `"${inode.data}" (nằm trong inode)`) : `block → "${inode.data.trimEnd()}"`]),
    };
  }
}

const LINK_NODES: TraceNode[] = [
  { id: 'shell', kind: 'process', label: same('bash'), caption: `dev · cwd ${REPORTS}`, position: { x: 0, y: 160 } },
  { id: 'kernel', kind: 'service', label: L('Linux kernel', 'Kernel Linux'), caption: 'VFS · ext4', position: { x: 240, y: 160 } },
  { id: 'dentries', kind: 'storage', label: L('Directory', 'Thư mục'), caption: REPORTS, position: { x: 480, y: 20 } },
  { id: 'inodes', kind: 'storage', label: L('Inode table', 'Bảng inode'), caption: '/dev/nvme0n1p1', position: { x: 480, y: 160 } },
  { id: 'blocks', kind: 'storage', label: L('Data blocks', 'Block dữ liệu'), caption: L('4 KiB each', 'mỗi block 4 KiB'), position: { x: 480, y: 300 } },
];
const LINK_LINKS: TraceLink[] = [
  { id: 'shell-kernel', a: 'shell', b: 'kernel', label: 'syscall', logical: true },
  { id: 'kernel-dentries', a: 'kernel', b: 'dentries', label: L('lookup', 'tra tên') },
  { id: 'kernel-inodes', a: 'kernel', b: 'inodes', label: 'inode' },
  { id: 'kernel-blocks', a: 'kernel', b: 'blocks', label: 'block I/O' },
];

export function linksScenario(): Trace {
  const t = traceBuilder({ id: 'linux-fs-links', title: L('Names, inodes and links', 'Tên, inode và link'), nodes: LINK_NODES, links: LINK_LINKS, lanes: ['shell', 'kernel', 'dentries', 'inodes', 'blocks'] });
  const dir = new Directory();
  const content = 'Q4 revenue\n';

  t.phase(same("echo 'Q4 revenue' > report.txt"));
  t.hop('shell', 'kernel', { duration: 1, title: same('openat(AT_FDCWD, "report.txt", O_WRONLY|O_CREAT|O_TRUNC, 0666) = 3'), detail: L('The redirection asks the kernel to create the file. With umask 022 the mode becomes 0644.', 'Phép chuyển hướng yêu cầu kernel tạo file. Với umask 022, mode thành 0644.') });
  dir.add('report.txt', { ino: 1835012, node: DEV_FILE, nlink: 1, size: content.length, data: content });
  t.hop('kernel', 'inodes', {
    duration: 1,
    title: L('Allocate inode 1835012', 'Cấp phát inode 1835012'),
    detail: L('The inode holds everything about the file except its name: type, mode, owner, size, timestamps, the link count and where the data blocks are.', 'Inode chứa mọi thứ về file trừ tên của nó: loại, mode, chủ sở hữu, kích thước, mốc thời gian, số link và vị trí các block dữ liệu.'),
  });
  t.hop('kernel', 'blocks', { duration: 2, title: L(`write(3, …, ${content.length}) into one block`, `write(3, …, ${content.length}) vào một block`), detail: L('Even 11 bytes occupy a whole 4 KiB block on disk.', 'Dù chỉ 11 byte, nó vẫn chiếm trọn một block 4 KiB trên đĩa.') });
  t.hop('kernel', 'dentries', {
    duration: 1,
    title: same('report.txt → 1835012'),
    detail: L('The name lives in the directory, not in the inode. A directory is just a table from names to inode numbers.', 'Tên nằm trong thư mục, không nằm trong inode. Thư mục chỉ là một bảng ánh xạ từ tên sang số inode.'),
    state: [dir.dentryPanel(), dir.inodePanel()],
  });

  t.phase(same('ln report.txt final.txt'));
  t.hop('shell', 'kernel', { duration: 1, title: same('linkat(AT_FDCWD, "report.txt", AT_FDCWD, "final.txt", 0) = 0'), detail: L('A hard link is a second name for the same inode. No data is copied.', 'Hard link là một cái tên thứ hai cho cùng một inode. Không có dữ liệu nào được sao chép.') });
  const shared = dir.link('report.txt', 'final.txt');
  t.hop('kernel', 'dentries', {
    duration: 1,
    title: same(`final.txt → ${shared.ino}, links: ${shared.nlink}`),
    detail: L('Both names point at inode 1835012, and its link count goes up to 2. Neither name is the "original": they are equal.', 'Cả hai tên đều trỏ tới inode 1835012, và số link của nó tăng lên 2. Không tên nào là "bản gốc": chúng ngang hàng nhau.'),
    state: [dir.dentryPanel(), dir.inodePanel()],
  });

  t.phase(same('ln -s report.txt latest'));
  t.hop('shell', 'kernel', { duration: 1, title: same('symlinkat("report.txt", AT_FDCWD, "latest") = 0'), detail: L('A symbolic link is a new, tiny file whose content is a path.', 'Symbolic link là một file mới, rất nhỏ, có nội dung là một đường dẫn.') });
  dir.add('latest', { ino: 1835019, node: DEV_LINK, nlink: 1, size: 'report.txt'.length, data: 'report.txt' });
  t.hop('kernel', 'inodes', {
    duration: 1,
    title: L('New inode 1835019, type symlink', 'Inode mới 1835019, loại symlink'),
    detail: L('It has its own inode and its own link count. ext4 stores a target shorter than 60 bytes inside the inode itself, so it uses no data block. Its mode is always 777; what counts is the permission on the target.', 'Nó có inode riêng và số link riêng. ext4 lưu đường dẫn đích ngắn hơn 60 byte ngay trong inode, nên không tốn block dữ liệu nào. Mode của nó luôn là 777; điều quyết định là quyền trên file đích.'),
    state: [dir.dentryPanel(), dir.inodePanel(), { id: 'ls-li', nodeId: 'shell', title: same('ls -li'), rows: dir.lsLi().map((line) => [line]) }],
  });

  t.phase(same('rm report.txt'));
  t.hop('shell', 'kernel', { duration: 1, title: same('unlinkat(AT_FDCWD, "report.txt", 0) = 0'), detail: L('rm does not "delete a file". It removes one name, which is why the system call is unlink.', 'rm không "xoá file". Nó gỡ bỏ một cái tên, vì vậy system call mới tên là unlink.') });
  const after = dir.unlink('report.txt');
  t.hop('kernel', 'dentries', {
    duration: 1,
    title: same(`report.txt removed, links: ${after?.nlink ?? 0}`),
    detail: L('The link count drops to 1. The data is freed only when the count reaches 0 and no process has the file open, so nothing is lost yet.', 'Số link giảm xuống 1. Dữ liệu chỉ được giải phóng khi số link về 0 và không tiến trình nào còn mở file, nên chưa có gì bị mất.'),
    state: [dir.dentryPanel(), dir.inodePanel()],
  });

  t.phase(same('cat final.txt; cat latest'));
  const viaHard = dir.resolve('final.txt');
  t.hop('kernel', 'shell', {
    duration: 1,
    status: 'success',
    title: same(typeof viaHard === 'string' ? viaHard : viaHard.data.trimEnd()),
    detail: L('final.txt leads straight to inode 1835012, and its data is intact.', 'final.txt dẫn thẳng tới inode 1835012, và dữ liệu vẫn nguyên vẹn.'),
  });
  const viaSoft = dir.resolve('latest');
  t.hop('kernel', 'dentries', {
    duration: 1,
    status: 'error',
    title: same(typeof viaSoft === 'string' ? `cat: latest: ${viaSoft === 'ENOENT' ? 'No such file or directory' : 'Too many levels of symbolic links'}` : viaSoft.data),
    detail: L('The kernel reads the path stored in latest, "report.txt", and looks that name up again. The name is gone, so the symlink dangles. ls still lists it, often in red.', 'Kernel đọc đường dẫn lưu trong latest, "report.txt", rồi tra lại tên đó. Tên ấy đã mất, nên symlink bị treo (dangling). ls vẫn liệt kê nó, thường tô màu đỏ.'),
  });

  t.phase(same('ln final.txt /home/dev/final.txt'));
  t.local('kernel', {
    duration: 1,
    status: 'error',
    title: same(`ln: failed to create hard link '/home/dev/final.txt' => 'final.txt': Invalid cross-device link`),
    detail: L(
      'On this host /home is a separate filesystem. An inode number only means something inside its own filesystem, so linkat() fails with EXDEV. A symbolic link would work, because it stores a path. Hard links to directories are refused too, to keep the tree free of loops.',
      'Trên máy này /home là một filesystem riêng. Số inode chỉ có nghĩa bên trong filesystem của chính nó, nên linkat() thất bại với EXDEV. Một symbolic link thì được, vì nó lưu đường dẫn. Hard link tới thư mục cũng bị từ chối, để cây thư mục không có vòng lặp.',
    ),
  });

  const dangling = typeof viaSoft === 'string';
  return t.build(
    {
      ok: true,
      code: 'links',
      summary: L(
        `After rm, final.txt still reads "${typeof viaHard === 'string' ? '' : viaHard.data.trimEnd()}" through inode 1835012 (links ${after?.nlink ?? 0}), while latest ${dangling ? 'dangles' : 'still works'}: a hard link names an inode, a symlink names a path.`,
        `Sau rm, final.txt vẫn đọc được "${typeof viaHard === 'string' ? '' : viaHard.data.trimEnd()}" qua inode 1835012 (số link ${after?.nlink ?? 0}), còn latest ${dangling ? 'bị treo' : 'vẫn chạy'}: hard link gọi tên một inode, symlink gọi tên một đường dẫn.`,
      ),
    },
    { linksAfterRm: after?.nlink ?? 0, dangling, hardReads: typeof viaHard !== 'string', listing: dir.lsLi().join('\n') },
  );
}

// --- Scenario 2: deleted but still open -------------------------------------------------------

const APP_PID = 2481;
const APP_LOG = '/var/log/app/app.log';

const ROOT_FS = (usedBlocks: number): FsStats => ({
  device: '/dev/nvme0n1p1',
  mount: '/',
  blockSize: BLOCK,
  blocks: (30 * GiB) / BLOCK,
  usedBlocks,
  reservedBlocks: Math.floor(((30 * GiB) / BLOCK) * 0.05),
  inodes: 1_966_080,
  usedInodes: 212_388,
});

const OPEN_NODES: TraceNode[] = [
  { id: 'shell', kind: 'process', label: same('bash'), caption: 'root', position: { x: 0, y: 60 } },
  { id: 'app', kind: 'process', label: same('java'), caption: `PID ${APP_PID} · fd 4 → app.log`, position: { x: 0, y: 260 } },
  { id: 'kernel', kind: 'service', label: L('Linux kernel', 'Kernel Linux'), caption: 'VFS · open file table', position: { x: 260, y: 160 } },
  { id: 'disk', kind: 'storage', label: same('/'), caption: '/dev/nvme0n1p1 · ext4', position: { x: 520, y: 160 } },
];
const OPEN_LINKS: TraceLink[] = [
  { id: 'shell-kernel', a: 'shell', b: 'kernel', label: 'syscall', logical: true },
  { id: 'app-kernel', a: 'app', b: 'kernel', label: 'write(4)', logical: true },
  { id: 'kernel-disk', a: 'kernel', b: 'disk', label: 'block I/O' },
];

function lsofLine(size: number): string {
  return `java    ${APP_PID}  app    4w   REG  259,1 ${String(size).padStart(10)}     0 524301 ${APP_LOG} (deleted)`;
}

export function deletedOpenScenario(): Trace {
  const t = traceBuilder({ id: 'linux-fs-deleted-open', title: L('Deleted, but still open', 'Đã xoá, nhưng vẫn đang mở'), nodes: OPEN_NODES, links: OPEN_LINKS, lanes: ['shell', 'app', 'kernel', 'disk'] });
  const other = 5_127_524;
  let logBytes = 8_375_238_656;
  const fsNow = () => ROOT_FS(other + blocksOf(logBytes));
  const dfPanel = (id: string): StatePanel => ({ id, nodeId: 'disk', title: same('df -h /'), rows: dfHuman(fsNow()).map((line) => [line]) });
  const dfBefore = dfHuman(fsNow())[1] ?? '';

  t.phase(L('A disk alert', 'Cảnh báo đầy đĩa'));
  t.local('shell', {
    duration: 2,
    status: 'error',
    title: same(`du -sh /var/log/app → ${human(blocksOf(logBytes) * BLOCK)}`),
    detail: L('The disk is almost full and the application log is the obvious culprit.', 'Đĩa gần đầy và log của ứng dụng rõ ràng là thủ phạm.'),
    state: [dfPanel('df-before')],
  });

  t.phase(same(`rm ${APP_LOG}`));
  t.hop('shell', 'kernel', { duration: 1, title: same(`unlinkat(AT_FDCWD, "${APP_LOG}", 0) = 0`), detail: L('rm succeeds at once and the name disappears from the directory.', 'rm thành công ngay và tên biến mất khỏi thư mục.') });
  t.hop('kernel', 'disk', {
    duration: 1,
    title: L('Links 0, but open by 1 process', 'Số link 0, nhưng 1 tiến trình còn mở'),
    detail: L(
      `java (PID ${APP_PID}) still has the file open as fd 4. The kernel keeps the inode and every block until the last open file descriptor is closed; ext4 puts it on its orphan list so a crash cannot leak it.`,
      `java (PID ${APP_PID}) vẫn mở file dưới dạng fd 4. Kernel giữ lại inode và mọi block cho tới khi file descriptor cuối cùng được đóng; ext4 đưa nó vào danh sách orphan để một lần crash không làm rò rỉ nó.`,
    ),
    state: [{ id: 'inode', nodeId: 'disk', title: L('Inode 524301', 'Inode 524301'), rows: [{ label: L('links', 'số link'), value: '0', changed: true }, { label: L('open by', 'đang được mở bởi'), value: `java ${APP_PID} fd 4` }, { label: L('size', 'kích thước'), value: String(logBytes) }] }],
  });
  t.local('shell', {
    duration: 2,
    status: 'error',
    title: same('du -sh /var/log/app → 4.0K'),
    detail: L('du walks names, and the name is gone, so du says the space is free. df asks the filesystem how many blocks are in use, and nothing was released.', 'du duyệt theo tên, mà tên đã mất, nên du bảo dung lượng đã trống. df hỏi filesystem có bao nhiêu block đang được dùng, và chưa có gì được giải phóng.'),
    state: [dfPanel('df-after-rm')],
  });
  const dfAfterRm = dfHuman(fsNow())[1] ?? '';

  t.phase(L('The application keeps writing', 'Ứng dụng vẫn tiếp tục ghi'));
  logBytes += 67_108_864;
  t.hop('app', 'kernel', { duration: 600_000, title: same('write(4, …) × 10 min → +64 MiB'), detail: L('Nothing has changed for the application: it writes to its file descriptor, into a file that no longer has a name.', 'Với ứng dụng thì chẳng có gì thay đổi: nó ghi vào file descriptor của mình, vào một file không còn tên.') });
  t.local('shell', {
    duration: 2,
    title: same('lsof +L1'),
    detail: L('+L1 lists open files with fewer than one link, which is exactly the deleted ones. ls -l /proc/2481/fd shows the same thing as a symlink ending in "(deleted)".', '+L1 liệt kê các file đang mở có ít hơn một link, tức chính là các file đã bị xoá. ls -l /proc/2481/fd cũng cho thấy điều này dưới dạng một symlink kết thúc bằng "(deleted)".'),
    state: [{ id: 'lsof', nodeId: 'shell', title: same('lsof +L1'), rows: [['COMMAND  PID USER   FD   TYPE DEVICE   SIZE/OFF NLINK   NODE NAME'], [lsofLine(logBytes)]] }],
  });

  t.phase(same(`: > /proc/${APP_PID}/fd/4`));
  t.hop('shell', 'kernel', {
    duration: 1,
    title: same(`openat(AT_FDCWD, "/proc/${APP_PID}/fd/4", O_WRONLY|O_TRUNC) = 3`),
    detail: L(
      '/proc/PID/fd/N reaches the open file even without a name, so truncating through it frees the blocks at once. The application opened the log with O_APPEND, so its next write lands at the new end; without O_APPEND it would write at its old offset and leave a sparse file. Restarting the application also works.',
      '/proc/PID/fd/N chạm tới file đang mở ngay cả khi nó không còn tên, nên cắt ngắn file qua đường này giải phóng block ngay lập tức. Ứng dụng mở log với O_APPEND, nên lần ghi tiếp theo rơi vào cuối file mới; nếu không có O_APPEND, nó sẽ ghi tại offset cũ và để lại một sparse file. Khởi động lại ứng dụng cũng được.',
    ),
  });
  const freed = blocksOf(logBytes);
  logBytes = 0;
  t.hop('kernel', 'disk', {
    duration: 3,
    status: 'success',
    title: L(`${human(freed * BLOCK)} freed`, `Đã giải phóng ${human(freed * BLOCK)}`),
    detail: L('Next time, let logrotate signal the application to reopen its log (postrotate), or use copytruncate, instead of deleting a file that is in use.', 'Lần sau, hãy để logrotate báo cho ứng dụng mở lại log (postrotate), hoặc dùng copytruncate, thay vì xoá một file đang được dùng.'),
    state: [dfPanel('df-after')],
  });
  const dfAfter = dfHuman(fsNow())[1] ?? '';

  return t.build(
    {
      ok: true,
      code: 'freed',
      summary: L(`rm alone freed nothing (df stayed at "${dfBefore.trim().split(/\s+/)[4] ?? ''}"); truncating the open file brought it to "${dfAfter.trim().split(/\s+/)[4] ?? ''}".`, `Chỉ rm thôi thì không giải phóng gì (df vẫn ở "${dfBefore.trim().split(/\s+/)[4] ?? ''}"); cắt ngắn file đang mở đưa nó về "${dfAfter.trim().split(/\s+/)[4] ?? ''}".`),
    },
    { dfBefore, dfAfterRm, dfAfter },
  );
}

// --- Scenario 3: files hidden under a mount point ----------------------------------------------

const SHADOW_BYTES = 14 * GiB;

const MOUNT_NODES: TraceNode[] = [
  { id: 'app', kind: 'process', label: same('uploads'), caption: 'uploads.service', position: { x: 0, y: 60 } },
  { id: 'shell', kind: 'process', label: same('bash'), caption: 'root', position: { x: 0, y: 260 } },
  { id: 'kernel', kind: 'service', label: L('Linux kernel', 'Kernel Linux'), caption: 'VFS · mount table', position: { x: 260, y: 160 } },
  { id: 'rootfs', kind: 'storage', label: same('/'), caption: '/dev/nvme0n1p1 · 30G', position: { x: 520, y: 60 } },
  { id: 'datafs', kind: 'storage', label: same('/data'), caption: '/dev/nvme1n1 · 100G', position: { x: 520, y: 260 } },
];
const MOUNT_LINKS: TraceLink[] = [
  { id: 'app-kernel', a: 'app', b: 'kernel', label: 'write', logical: true },
  { id: 'shell-kernel', a: 'shell', b: 'kernel', label: 'syscall', logical: true },
  { id: 'kernel-rootfs', a: 'kernel', b: 'rootfs', label: 'block I/O' },
  { id: 'kernel-datafs', a: 'kernel', b: 'datafs', label: 'block I/O' },
];

export function mountShadowScenario(): Trace {
  const t = traceBuilder({ id: 'linux-fs-mount-shadow', title: L('Files under a mount point', 'File nằm dưới một điểm mount'), nodes: MOUNT_NODES, links: MOUNT_LINKS, lanes: ['app', 'shell', 'kernel', 'rootfs', 'datafs'] });
  const base = blocksOf(11.2 * GiB);
  let hidden = 0;
  const rootNow = () => ROOT_FS(base + blocksOf(hidden));
  const dfRoot = (id: string): StatePanel => ({ id, nodeId: 'rootfs', title: same('df -h /'), rows: dfHuman(rootNow()).map((line) => [line]) });

  t.phase(L('Boot: the data volume is late', 'Khởi động: ổ dữ liệu đến muộn'));
  t.local('shell', {
    duration: 2,
    status: 'error',
    title: same('findmnt /data → (nothing, exit 1)'),
    detail: L(
      'The fstab line for /data has nofail, so when the volume was not attached in time the boot went on without it. /data is now just an empty directory on the root filesystem.',
      'Dòng fstab của /data có nofail, nên khi ổ chưa được gắn kịp, quá trình khởi động vẫn tiếp tục mà không có nó. /data giờ chỉ là một thư mục rỗng trên filesystem gốc.',
    ),
    state: [
      {
        id: 'lsblk',
        nodeId: 'shell',
        title: same('lsblk'),
        rows: [['NAME        MAJ:MIN RM  SIZE RO TYPE MOUNTPOINTS'], ['nvme0n1     259:0    0   30G  0 disk'], ['└─nvme0n1p1 259:1    0   30G  0 part /'], ['nvme1n1     259:2    0  100G  0 disk']],
      },
      { id: 'fstab', nodeId: 'shell', title: same('/etc/fstab'), rows: [['UUID=3f1c…  /      ext4  defaults         0 1'], ['UUID=9b07…  /data  ext4  defaults,nofail  0 2']] },
    ],
  });
  hidden = SHADOW_BYTES;
  t.hop('app', 'kernel', { duration: 3_600_000, title: L(`Writes ${human(SHADOW_BYTES)} to /data/uploads`, `Ghi ${human(SHADOW_BYTES)} vào /data/uploads`), detail: L('The service starts anyway and writes uploads for an hour. The path is /data, so the writes go to whatever filesystem /data is on: the root one.', 'Service vẫn khởi động và ghi file upload suốt một giờ. Đường dẫn là /data, nên dữ liệu đi vào filesystem chứa /data lúc đó: filesystem gốc.') });
  t.hop('kernel', 'rootfs', { duration: 2, status: 'error', title: L('The root filesystem fills up', 'Filesystem gốc đầy dần'), detail: L('Nothing fails yet, but the root disk was never meant to hold user data.', 'Chưa có gì lỗi, nhưng ổ gốc vốn không dành để chứa dữ liệu người dùng.'), state: [dfRoot('df-full')] });

  t.phase(same('mount /dev/nvme1n1 /data'));
  t.hop('shell', 'kernel', { duration: 1, title: same('mount("/dev/nvme1n1", "/data", "ext4", 0, NULL) = 0'), detail: L('Someone notices and mounts the volume by hand. Mounting onto a non-empty directory is allowed.', 'Có người phát hiện và mount ổ bằng tay. Mount lên một thư mục không rỗng là được phép.') });
  t.hop('kernel', 'datafs', {
    duration: 1,
    title: L('/data now shows the data volume', '/data giờ hiện nội dung của ổ dữ liệu'),
    detail: L('Path lookups that reach /data now cross into the mounted filesystem. The 14 GiB written earlier are still on the root disk, in the directory underneath, but no path leads to them any more.', 'Các lượt tra đường dẫn đi tới /data giờ sẽ đi sang filesystem được mount. 14 GiB đã ghi trước đó vẫn nằm trên ổ gốc, trong thư mục bên dưới, nhưng không còn đường dẫn nào dẫn tới chúng.'),
  });
  t.local('shell', {
    duration: 3,
    status: 'error',
    title: L(`du -xsh / → ${human(base * BLOCK)}, but df says ${human(rootNow().usedBlocks * BLOCK)} used`, `du -xsh / → ${human(base * BLOCK)}, nhưng df báo đã dùng ${human(rootNow().usedBlocks * BLOCK)}`),
    detail: L('du can only count what it can reach by name, and -x keeps it on the root filesystem. The gap between du and df is the hidden data, just as it was for deleted-but-open files.', 'du chỉ đếm được những gì nó với tới qua tên, và -x giữ nó trên filesystem gốc. Khoảng chênh giữa du và df chính là phần dữ liệu bị che, giống hệt trường hợp file đã xoá mà vẫn mở.'),
    state: [dfRoot('df-mounted')],
  });

  t.phase(same('mount --bind / /mnt/rootfs'));
  t.hop('shell', 'kernel', {
    duration: 1,
    title: same(`du -sh /mnt/rootfs/data → ${human(SHADOW_BYTES)}`),
    detail: L('A plain bind mount of / does not carry the mounts below it, so /mnt/rootfs/data is the directory underneath, with the hidden uploads in it.', 'Một bind mount đơn giản của / không mang theo các mount bên dưới nó, nên /mnt/rootfs/data là thư mục nằm bên dưới, cùng các file upload bị che.'),
  });
  t.hop('kernel', 'datafs', { duration: 120_000, title: same('rsync -a /mnt/rootfs/data/ /data/'), detail: L('Copy the uploads onto the real volume, then delete them from the root filesystem.', 'Sao chép các file upload sang ổ thật, rồi xoá chúng khỏi filesystem gốc.') });
  hidden = 0;
  t.hop('kernel', 'rootfs', {
    duration: 2,
    status: 'success',
    title: same('rm -rf /mnt/rootfs/data/*; umount /mnt/rootfs'),
    detail: L('The root disk is back to normal. To stop it happening again, add RequiresMountsFor=/data to the service unit so systemd never starts it without its volume.', 'Ổ gốc trở lại bình thường. Để không lặp lại, hãy thêm RequiresMountsFor=/data vào unit của service để systemd không bao giờ khởi động nó khi thiếu ổ.'),
    state: [dfRoot('df-fixed')],
  });

  return t.build(
    {
      ok: true,
      code: 'unshadowed',
      summary: L(
        `${human(SHADOW_BYTES)} written before the mount sat under /data, invisible to du but counted by df, until a bind mount of / revealed them.`,
        `${human(SHADOW_BYTES)} ghi trước lúc mount nằm dưới /data, du không thấy nhưng df vẫn tính, cho tới khi một bind mount của / làm lộ chúng ra.`,
      ),
    },
    { duRoot: human(base * BLOCK), hidden: human(SHADOW_BYTES), dfFull: dfHuman(ROOT_FS(base + blocksOf(SHADOW_BYTES)))[1] ?? '' },
  );
}
