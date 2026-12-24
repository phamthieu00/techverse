/**
 * A small in-memory Unix file system: owners, groups, permission bits (SUID
 * included) and the traversal rules that decide who can read or change what.
 */
interface Meta {
  owner: string;
  group: string;
  mode: number;
  /** Wall-clock milliseconds. */
  mtime: number;
}

export interface FileNode extends Meta {
  type: 'file';
  content: string;
  /** Bytes, for a file that is too big to keep its content here. Writing to it makes it an ordinary file again. */
  size?: number;
}

/** How many bytes a file takes. */
export const sizeOf = (node: FileNode): number => node.size ?? new TextEncoder().encode(node.content).length;

export interface DirNode extends Meta {
  type: 'dir';
  entries: Map<string, FsNode>;
}

export type FsNode = FileNode | DirNode;

/** Who is asking. uid 0 passes every permission check. */
export interface Identity {
  name: string;
  uid: number;
  groups: readonly string[];
}

export const ROOT: Identity = { name: 'root', uid: 0, groups: ['root'] };

const MESSAGE = {
  ENOENT: 'No such file or directory',
  EACCES: 'Permission denied',
  ENOTDIR: 'Not a directory',
  EISDIR: 'Is a directory',
  EEXIST: 'File exists',
  ENOTEMPTY: 'Directory not empty',
  EPERM: 'Operation not permitted',
} as const;

export class FsError extends Error {
  readonly code: keyof typeof MESSAGE;
  constructor(code: keyof typeof MESSAGE) {
    super(MESSAGE[code]);
    this.code = code;
  }
}

const READ = 4;
const WRITE = 2;
const EXECUTE = 1;

function allowed(node: FsNode, who: Identity, bit: number): boolean {
  if (who.uid === 0) return bit !== EXECUTE || node.type === 'dir' || (node.mode & 0o111) !== 0;
  if (node.owner === who.name) return ((node.mode >> 6) & bit) !== 0;
  if (who.groups.includes(node.group)) return ((node.mode >> 3) & bit) !== 0;
  return (node.mode & bit) !== 0;
}

/** Joins and normalises: `resolvePath('/srv/shop', '../x')` is `/srv/x`. */
export function resolvePath(cwd: string, path: string): string {
  const parts: string[] = [];
  for (const part of (path.startsWith('/') ? path : `${cwd}/${path}`).split('/')) {
    if (part === '' || part === '.') continue;
    if (part === '..') parts.pop();
    else parts.push(part);
  }
  return `/${parts.join('/')}`;
}

export const dirname = (path: string): string => path.slice(0, Math.max(1, path.lastIndexOf('/')));
export const basename = (path: string): string => path.slice(path.lastIndexOf('/') + 1);

/** What `ls -l` prints: `drwxr-xr-x`, `-rwsr-xr-x`. */
export function modeString(node: FsNode): string {
  const bit = (shift: number, special: number, letter: string) => {
    const bits = (node.mode >> shift) & 7;
    const execute = (bits & 1) !== 0;
    const last = (node.mode & special) !== 0 ? (execute ? letter : letter.toUpperCase()) : execute ? 'x' : '-';
    return `${bits & 4 ? 'r' : '-'}${bits & 2 ? 'w' : '-'}${last}`;
  };
  return `${node.type === 'dir' ? 'd' : '-'}${bit(6, 0o4000, 's')}${bit(3, 0o2000, 's')}${bit(0, 0o1000, 't')}`;
}

export interface SeedFile {
  content?: string;
  owner?: string;
  group?: string;
  mode?: number;
  dir?: boolean;
  mtime?: number;
  size?: number;
}

export class FileSystem {
  readonly root: DirNode = { type: 'dir', owner: 'root', group: 'root', mode: 0o755, mtime: 0, entries: new Map() };
  private readonly epoch: number;

  constructor(epoch: number) {
    this.epoch = epoch;
    this.root.mtime = epoch;
  }

  /** Creates files with their parent directories, without any permission check. */
  seed(files: Record<string, SeedFile | string>): void {
    for (const [path, entry] of Object.entries(files)) {
      const spec = typeof entry === 'string' ? { content: entry } : entry;
      const parts = path.split('/').filter(Boolean);
      const name = parts.pop();
      if (!name) continue;
      let dir = this.root;
      for (const part of parts) {
        let next = dir.entries.get(part);
        if (!next) {
          next = { type: 'dir', owner: 'root', group: 'root', mode: 0o755, mtime: this.epoch, entries: new Map() };
          dir.entries.set(part, next);
        }
        if (next.type !== 'dir') throw new Error(`seed: ${path} goes through a file`);
        dir = next;
      }
      const meta = { owner: spec.owner ?? 'root', group: spec.group ?? spec.owner ?? 'root', mtime: spec.mtime ?? this.epoch };
      const existing = dir.entries.get(name);
      if (spec.dir) {
        dir.entries.set(name, { type: 'dir', ...meta, mode: spec.mode ?? 0o755, entries: existing?.type === 'dir' ? existing.entries : new Map() });
      } else {
        dir.entries.set(name, { type: 'file', ...meta, mode: spec.mode ?? 0o644, content: spec.content ?? '', ...(spec.size !== undefined ? { size: spec.size } : {}) });
      }
    }
  }

  /** Finds a node; every directory on the way must be searchable. */
  stat(path: string, who: Identity = ROOT): FsNode {
    let node: FsNode = this.root;
    for (const part of path.split('/').filter(Boolean)) {
      if (node.type !== 'dir') throw new FsError('ENOTDIR');
      if (!allowed(node, who, EXECUTE)) throw new FsError('EACCES');
      const next = node.entries.get(part);
      if (!next) throw new FsError('ENOENT');
      node = next;
    }
    return node;
  }

  exists(path: string, who: Identity = ROOT): boolean {
    try {
      this.stat(path, who);
      return true;
    } catch {
      return false;
    }
  }

  can(path: string, who: Identity, action: 'read' | 'write' | 'execute'): boolean {
    try {
      return allowed(this.stat(path, who), who, action === 'read' ? READ : action === 'write' ? WRITE : EXECUTE);
    } catch {
      return false;
    }
  }

  read(path: string, who: Identity = ROOT): string {
    const node = this.stat(path, who);
    if (node.type === 'dir') throw new FsError('EISDIR');
    if (!allowed(node, who, READ)) throw new FsError('EACCES');
    return node.content;
  }

  list(path: string, who: Identity = ROOT): [string, FsNode][] {
    const node = this.stat(path, who);
    if (node.type !== 'dir') throw new FsError('ENOTDIR');
    if (!allowed(node, who, READ)) throw new FsError('EACCES');
    return [...node.entries].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  }

  private parentOf(path: string, who: Identity): DirNode {
    const parent = this.stat(dirname(path), who);
    if (parent.type !== 'dir') throw new FsError('ENOTDIR');
    return parent;
  }

  /** The directory entry can be added or removed: write permission on the parent, minus the sticky bit rule. */
  private changeable(path: string, who: Identity): DirNode {
    const parent = this.parentOf(path, who);
    if (!allowed(parent, who, WRITE)) throw new FsError('EACCES');
    const node = parent.entries.get(basename(path));
    if (node && parent.mode & 0o1000 && who.uid !== 0 && node.owner !== who.name && parent.owner !== who.name) throw new FsError('EPERM');
    return parent;
  }

  write(path: string, content: string, who: Identity, now: number, append = false): void {
    const parent = this.parentOf(path, who);
    const existing = parent.entries.get(basename(path));
    if (existing?.type === 'dir') throw new FsError('EISDIR');
    if (existing) {
      if (!allowed(existing, who, WRITE)) throw new FsError('EACCES');
      existing.content = append ? existing.content + content : content;
      if (!append) delete existing.size;
      else if (existing.size !== undefined) existing.size += content.length;
      existing.mtime = now;
      return;
    }
    if (!allowed(parent, who, WRITE)) throw new FsError('EACCES');
    parent.entries.set(basename(path), { type: 'file', owner: who.name, group: who.groups[0] ?? who.name, mode: 0o644, mtime: now, content });
  }

  /** Gives a file the size of the real thing it stands for. */
  weigh(path: string, bytes: number): void {
    const node = this.stat(path);
    if (node.type === 'file') node.size = bytes;
  }

  mkdir(path: string, who: Identity, now: number): void {
    const parent = this.parentOf(path, who);
    if (parent.entries.has(basename(path))) throw new FsError('EEXIST');
    if (!allowed(parent, who, WRITE)) throw new FsError('EACCES');
    parent.entries.set(basename(path), { type: 'dir', owner: who.name, group: who.groups[0] ?? who.name, mode: 0o755, mtime: now, entries: new Map() });
  }

  remove(path: string, who: Identity, recursive = false): void {
    const node = this.stat(path, who);
    if (node.type === 'dir' && !recursive) throw new FsError('EISDIR');
    this.changeable(path, who).entries.delete(basename(path));
  }

  move(from: string, to: string, who: Identity): void {
    const node = this.stat(from, who);
    const source = this.changeable(from, who);
    const target = this.changeable(to, who);
    source.entries.delete(basename(from));
    target.entries.set(basename(to), node);
  }

  chmod(path: string, mode: number, who: Identity): void {
    const node = this.stat(path, who);
    if (who.uid !== 0 && node.owner !== who.name) throw new FsError('EPERM');
    node.mode = mode;
  }

  chown(path: string, owner: string | undefined, group: string | undefined, who: Identity): void {
    const node = this.stat(path, who);
    if (who.uid !== 0) throw new FsError('EPERM');
    if (owner) node.owner = owner;
    if (group) node.group = group;
  }

  /** Depth-first walk. `onDenied` hears about directories that could not be opened. */
  *walk(path: string, who: Identity, onDenied?: (path: string) => void): Generator<[string, FsNode]> {
    const node = this.stat(path, who);
    yield [path, node];
    if (node.type !== 'dir') return;
    if (!allowed(node, who, READ) || !allowed(node, who, EXECUTE)) {
      onDenied?.(path);
      return;
    }
    for (const [name] of [...node.entries].sort(([a], [b]) => (a < b ? -1 : 1))) {
      yield* this.walk(path === '/' ? `/${name}` : `${path}/${name}`, who, onDenied);
    }
  }
}
