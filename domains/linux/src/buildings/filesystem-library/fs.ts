/**
 * A small model of the parts of a Linux filesystem this building teaches:
 * mode bits including setuid, setgid and sticky, the permission checks the
 * kernel makes for creating, opening and unlinking a name, how the umask and
 * a setgid directory shape a new file, and the block and inode accounting
 * that `df` and `df -i` report.
 *
 * Simplifications: there is no root user, ACLs or capabilities, and a
 * filesystem's size is taken to be statfs's f_blocks directly (ext4 has
 * already subtracted its metadata overhead from that number).
 */

export interface User {
  name: string;
  /** Primary group first. */
  groups: string[];
}

export interface Node {
  type: 'file' | 'dir' | 'symlink';
  /** Permission bits including the special ones, e.g. 0o3770. */
  mode: number;
  owner: string;
  group: string;
}

export const S_ISUID = 0o4000;
export const S_ISGID = 0o2000;
export const S_ISVTX = 0o1000;

const TYPE_CHAR: Record<Node['type'], string> = { file: '-', dir: 'd', symlink: 'l' };

/** `drwxrws--T`, as `ls -l` prints a mode, with s/S and t/T for the special bits. */
export function modeString(node: Pick<Node, 'type' | 'mode'>): string {
  const { mode } = node;
  const bit = (mask: number, char: string) => (mode & mask ? char : '-');
  const special = (execMask: number, specialMask: number, lower: string) => {
    const x = (mode & execMask) !== 0;
    if (mode & specialMask) return x ? lower : lower.toUpperCase();
    return x ? 'x' : '-';
  };
  return [
    TYPE_CHAR[node.type],
    bit(0o400, 'r'),
    bit(0o200, 'w'),
    special(0o100, S_ISUID, 's'),
    bit(0o040, 'r'),
    bit(0o020, 'w'),
    special(0o010, S_ISGID, 's'),
    bit(0o004, 'r'),
    bit(0o002, 'w'),
    special(0o001, S_ISVTX, 't'),
  ].join('');
}

/** `3770`: four octal digits when a special bit is set, three otherwise. */
export function octal(mode: number): string {
  return (mode & 0o7000 ? mode & 0o7777 : mode & 0o777).toString(8).padStart(mode & 0o7000 ? 4 : 3, '0');
}

/** The rwx triplet that applies: owner, else any of the user's groups, else other. */
export function classBits(node: Node, user: User): number {
  if (node.owner === user.name) return (node.mode >> 6) & 7;
  if (user.groups.includes(node.group)) return (node.mode >> 3) & 7;
  return node.mode & 7;
}

export const R = 4;
export const W = 2;
export const X = 1;

export function may(node: Node, user: User, want: number): boolean {
  return (classBits(node, user) & want) === want;
}

export type Errno = 'EACCES' | 'EPERM' | 'ENOENT' | 'ENOSPC' | 'EXDEV' | 'E2BIG';

export const STRERROR: Record<Errno, string> = {
  EACCES: 'Permission denied',
  EPERM: 'Operation not permitted',
  ENOENT: 'No such file or directory',
  ENOSPC: 'No space left on device',
  EXDEV: 'Invalid cross-device link',
  E2BIG: 'Argument list too long',
};

/** Creating a name needs write and search (x) permission on the directory. */
export function createError(dir: Node, user: User): Errno | undefined {
  return may(dir, user, W | X) ? undefined : 'EACCES';
}

/**
 * The file a successful create produces: mode `0666 & ~umask` (`0777` for a
 * directory), owned by the creator, and in the creator's primary group unless
 * the directory is setgid, in which case it takes the directory's group (and
 * a new subdirectory inherits the setgid bit too).
 */
export function newNode(dir: Node, user: User, umask: number, type: 'file' | 'dir' = 'file'): Node {
  const setgid = (dir.mode & S_ISGID) !== 0;
  const base = (type === 'dir' ? 0o777 : 0o666) & ~umask;
  return {
    type,
    mode: type === 'dir' && setgid ? base | S_ISGID : base,
    owner: user.name,
    group: setgid ? dir.group : (user.groups[0] ?? user.name),
  };
}

/**
 * Removing or renaming a name needs write and search permission on the
 * directory; in a sticky directory the user must also own the file or the
 * directory, otherwise the kernel answers EPERM.
 */
export function unlinkError(dir: Node, file: Node, user: User): Errno | undefined {
  if (!may(dir, user, W | X)) return 'EACCES';
  if (dir.mode & S_ISVTX && file.owner !== user.name && dir.owner !== user.name) return 'EPERM';
  return undefined;
}

/** Opening an existing file: search on the directory, then the bits on the file. */
export function openError(dir: Node, file: Node | undefined, user: User, want: number): Errno | undefined {
  if (!may(dir, user, X)) return 'EACCES';
  if (!file) return 'ENOENT';
  return may(file, user, want) ? undefined : 'EACCES';
}

// --- Block and inode accounting ------------------------------------------------------------

export interface FsStats {
  device: string;
  mount: string;
  blockSize: number;
  /** statfs f_blocks. */
  blocks: number;
  usedBlocks: number;
  /** Blocks only root may use (`tune2fs -m`, 5% by default). */
  reservedBlocks: number;
  inodes: number;
  usedInodes: number;
}

export const freeBlocks = (fs: FsStats) => fs.blocks - fs.usedBlocks;
/** What an unprivileged process may still use: free minus the root reserve. */
export const availBlocks = (fs: FsStats) => Math.max(0, freeBlocks(fs) - fs.reservedBlocks);
export const freeInodes = (fs: FsStats) => fs.inodes - fs.usedInodes;

/** Why creating one more file of `blocks` blocks would fail for a normal user, if it would. */
export function writeError(fs: FsStats, blocks: number): Errno | undefined {
  if (freeInodes(fs) < 1) return 'ENOSPC';
  if (availBlocks(fs) < blocks) return 'ENOSPC';
  return undefined;
}

/** GNU `-h`: powers of 1024, rounded up, one decimal below 10. */
export function human(bytes: number): string {
  const units = ['', 'K', 'M', 'G', 'T'];
  let value = bytes;
  let index = 0;
  while (value >= 1024 && index < units.length - 1) {
    value /= 1024;
    index += 1;
  }
  if (index === 0) return String(bytes);
  const unit = units[index] ?? '';
  if (value < 10) {
    const tenths = Math.ceil(value * 10) / 10;
    return tenths < 10 ? `${tenths.toFixed(1)}${unit}` : `${Math.ceil(value)}${unit}`;
  }
  return `${Math.ceil(value)}${unit}`;
}

/** df rounds the percentage up, and computes it against used + available. */
export function percentUsed(used: number, avail: number): string {
  const total = used + avail;
  return total === 0 ? '-' : `${Math.ceil((used * 100) / total)}%`;
}

export function dfHuman(fs: FsStats): string[] {
  const bytes = (blocks: number) => human(blocks * fs.blockSize);
  return [
    'Filesystem      Size  Used Avail Use% Mounted on',
    `${fs.device.padEnd(15)} ${bytes(fs.blocks).padStart(4)} ${bytes(fs.usedBlocks).padStart(5)} ${bytes(availBlocks(fs)).padStart(5)} ${percentUsed(fs.usedBlocks, availBlocks(fs)).padStart(4)} ${fs.mount}`,
  ];
}

export function dfInodes(fs: FsStats): string[] {
  return [
    'Filesystem       Inodes   IUsed   IFree IUse% Mounted on',
    `${fs.device.padEnd(15)} ${String(fs.inodes).padStart(7)} ${String(fs.usedInodes).padStart(7)} ${String(freeInodes(fs)).padStart(7)} ${percentUsed(fs.usedInodes, freeInodes(fs)).padStart(5)} ${fs.mount}`,
  ];
}

/** One `ls -l` line; with `ino`, the `ls -li` form. */
export function lsLine(node: Node, links: number, size: number, when: string, name: string, ino?: number): string {
  const prefix = ino === undefined ? '' : `${ino} `;
  return `${prefix}${modeString(node)} ${links} ${node.owner} ${node.group} ${String(size).padStart(4)} ${when} ${name}`;
}
