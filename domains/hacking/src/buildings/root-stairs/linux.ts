/**
 * The three questions every scenario of this building asks a Linux machine:
 * may this process touch that file, which file does a bare program name mean,
 * and with whose identity does a new program start.
 */

export interface Identity {
  user: string;
  uid: number;
  groups: string[];
}

export const ROOT: Identity = { user: 'root', uid: 0, groups: ['root'] };

export interface FileMeta {
  path: string;
  owner: string;
  group: string;
  /** Permission bits, including SUID as 0o4000. */
  mode: number;
  dir?: boolean;
  socket?: boolean;
}

export type Right = 'read' | 'write' | 'execute';

const BIT: Record<Right, number> = { read: 4, write: 2, execute: 1 };

/** The kernel picks one class (owner, then group, then others) and looks at nothing else. Root skips the check for reading and writing. */
export function can(who: Identity, right: Right, file: FileMeta): boolean {
  if (who.uid === 0) return right !== 'execute' || file.dir === true || (file.mode & 0o111) !== 0;
  const shift = who.user === file.owner ? 6 : who.groups.includes(file.group) ? 3 : 0;
  return ((file.mode >> shift) & BIT[right]) !== 0;
}

/** `-rwsr-xr-x`, as `ls -l` prints it. */
export function modeText(file: FileMeta): string {
  const bits = [6, 3, 0].map((shift) => {
    const value = (file.mode >> shift) & 7;
    const execute = shift === 6 && (file.mode & 0o4000) !== 0 ? (value & 1 ? 's' : 'S') : value & 1 ? 'x' : '-';
    return `${value & 4 ? 'r' : '-'}${value & 2 ? 'w' : '-'}${execute}`;
  });
  return `${file.dir ? 'd' : file.socket ? 's' : '-'}${bits.join('')}`;
}

export const listing = (file: FileMeta): string => `${modeText(file)} ${file.owner} ${file.group} ${file.path}`;

/** What a shell or `execlp` does with a program name: a path is used as it is, a bare name is searched for in PATH. */
export function resolveProgram(name: string, searchPath: string[], files: FileMeta[], who: Identity): string | null {
  const runnable = (path: string) => files.some((file) => file.path === path && can(who, 'execute', file));
  if (name.includes('/')) return runnable(name) ? name : null;
  return searchPath.map((dir) => `${dir}/${name}`).find(runnable) ?? null;
}

/** A program starts with the identity of whoever starts it, unless the file is SUID. */
export function startAs(who: Identity, file: FileMeta): Identity {
  if ((file.mode & 0o4000) === 0 || file.owner === who.user) return who;
  // Only the user changes. The groups stay those of the caller, as `id` shows after a real SUID escalation.
  return { user: file.owner, uid: file.owner === 'root' ? 0 : 65534, groups: who.groups };
}

const GROUP_IDS: Record<string, number> = { root: 0, staff: 50, docker: 998, web: 1002, helpdesk: 1003, intern: 1004, content: 1005, shoplog: 1100 };

/** What `id` prints. The first group is the primary one. */
export function idText(who: Identity): string {
  const groups = who.groups.map((group) => `${GROUP_IDS[group] ?? 1900}(${group})`);
  return `uid=${who.uid}(${who.user}) gid=${groups[0]} groups=${groups.join(',')}`;
}

/** Collapses `.` and `..`, the way the kernel walks a path. */
export function normalizePath(path: string): string {
  const parts: string[] = [];
  for (const part of path.split('/')) {
    if (part === '..') parts.pop();
    else if (part !== '' && part !== '.') parts.push(part);
  }
  return `/${parts.join('/')}`;
}

export const SHADOW: FileMeta = { path: '/etc/shadow', owner: 'root', group: 'shadow', mode: 0o640 };
