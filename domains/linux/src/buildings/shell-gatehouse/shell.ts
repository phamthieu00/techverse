/**
 * A small model of how bash finds and starts a program: files with owners and
 * mode bits, the execute-permission check, and the PATH search exactly as
 * bash does it (empty and relative entries mean the current directory, a
 * non-executable match is skipped while the search continues, and only if no
 * executable is found anywhere does bash try the first one and fail with 126).
 */

export interface FileEntry {
  path: string;
  /** Permission bits, e.g. 0o755. */
  mode: number;
  owner: string;
  group: string;
  size: number;
  /** What the program prints for `--version`, or for a plain run. */
  prints: string;
}

export interface User {
  name: string;
  uid: number;
  groups: string[];
}

export const DEV: User = { name: 'dev', uid: 1000, groups: ['dev'] };

/** The bits that apply to this user: owner, else group, else other. Root may execute if any x bit is set. */
export function canExecute(file: FileEntry, user: User): boolean {
  if (user.uid === 0) return (file.mode & 0o111) !== 0;
  if (file.owner === user.name) return (file.mode & 0o100) !== 0;
  if (user.groups.includes(file.group)) return (file.mode & 0o010) !== 0;
  return (file.mode & 0o001) !== 0;
}

/** `-rwxr-xr-x`, as `ls -l` prints a regular file's mode. */
export function modeString(mode: number): string {
  const triplet = (bits: number) => `${bits & 4 ? 'r' : '-'}${bits & 2 ? 'w' : '-'}${bits & 1 ? 'x' : '-'}`;
  return `-${triplet((mode >> 6) & 7)}${triplet((mode >> 3) & 7)}${triplet(mode & 7)}`;
}

export const octal = (mode: number) => mode.toString(8).padStart(3, '0');

function join(dir: string, name: string): string {
  return dir.endsWith('/') ? `${dir}${name}` : `${dir}/${name}`;
}

/** Resolves a PATH entry the way the kernel would see it: empty means ".", relative is relative to cwd. */
export function absoluteDir(entry: string, cwd: string): string {
  if (entry === '' || entry === '.') return cwd;
  if (entry.startsWith('/')) return entry.replace(/\/+$/, '') || '/';
  return join(cwd, entry.replace(/^\.\//, ''));
}

export type ProbeResult = 'missing' | 'not executable' | 'found';

export interface PathProbe {
  /** The PATH entry as written, `''` for an empty one. */
  entry: string;
  candidate: string;
  result: ProbeResult;
}

export interface Resolution {
  probes: PathProbe[];
  /** The file bash will try to execute, if any. */
  file?: FileEntry;
  outcome: 'executed' | 'permission-denied' | 'not-found';
  /** Shell-visible exit status of running it: the program's 0, or 126/127. */
  status: number;
  /** What the terminal shows. */
  output: string;
}

export function splitPath(path: string): string[] {
  return path.split(':');
}

/** Bash's lookup for a command name without a slash. */
export function resolveCommand(name: string, path: string, cwd: string, files: readonly FileEntry[], user: User): Resolution {
  const byPath = new Map(files.map((file) => [file.path, file]));
  const probes: PathProbe[] = [];
  let firstNonExecutable: FileEntry | undefined;
  for (const entry of splitPath(path)) {
    const candidate = join(absoluteDir(entry, cwd), name);
    const file = byPath.get(candidate);
    if (!file) {
      probes.push({ entry, candidate, result: 'missing' });
      continue;
    }
    if (canExecute(file, user)) {
      probes.push({ entry, candidate, result: 'found' });
      return { probes, file, outcome: 'executed', status: 0, output: file.prints };
    }
    probes.push({ entry, candidate, result: 'not executable' });
    firstNonExecutable ??= file;
  }
  if (firstNonExecutable) {
    return {
      probes,
      file: firstNonExecutable,
      outcome: 'permission-denied',
      status: 126,
      output: `bash: ${firstNonExecutable.path}: Permission denied`,
    };
  }
  return { probes, outcome: 'not-found', status: 127, output: `bash: ${name}: command not found` };
}

/** Entries that make the lookup depend on the current directory. */
export function unsafeEntries(path: string): string[] {
  return splitPath(path).filter((entry) => !entry.startsWith('/'));
}

/** One `ls -l` line. `when` is the timestamp column, e.g. `Dec 22 02:30`. */
export function lsLine(file: Pick<FileEntry, 'mode' | 'owner' | 'group' | 'size'>, name: string, when: string, sizeWidth = 5): string {
  return `${modeString(file.mode)} 1 ${file.owner} ${file.group} ${String(file.size).padStart(sizeWidth)} ${when} ${name}`;
}
