/**
 * What a systemd unit lets its processes do, for the few settings this
 * building teaches. Two questions are asked of the same model: can the
 * service still do its work, and what can an intruder inside it reach?
 *
 * Simplified: file permissions are owner and "others", and only the system
 * call groups that matter here are known. The rules follow systemd.exec(5).
 */

export type User = 'root' | 'static' | 'dynamic';
export type ProtectSystem = 'no' | 'yes' | 'full' | 'strict';
export type Storage = 'none' | 'paths' | 'state';
export type Port = 'default' | 'cap' | 'none' | 'socket';
export type Filter = 'none' | 'service' | 'tight';

export interface Sandbox {
  user: User;
  protectSystem: ProtectSystem;
  protectHome: boolean;
  storage: Storage;
  port: Port;
  filter: Filter;
}

export const STATE_DIR = '/var/lib/invoices';

const under = (path: string, dirs: readonly string[]) => dirs.some((dir) => path === dir || path.startsWith(`${dir}/`));

const READ_ONLY: Record<Exclude<ProtectSystem, 'strict'>, readonly string[]> = {
  no: [],
  yes: ['/usr', '/boot', '/efi'],
  full: ['/usr', '/boot', '/efi', '/etc'],
};

/** Is the mount that holds `path` read-only inside the unit? */
export function mountedReadOnly(path: string, mode: ProtectSystem, writable: readonly string[]): boolean {
  if (under(path, writable)) return false;
  return mode === 'strict' ? !under(path, ['/dev', '/proc', '/sys']) : under(path, READ_ONLY[mode]);
}

/** DynamicUser= implies ProtectSystem=strict and cannot be combined with less. */
export const effectiveProtect = (box: Sandbox): ProtectSystem => (box.user === 'dynamic' ? 'strict' : box.protectSystem);

const writablePaths = (box: Sandbox): string[] => (box.storage === 'none' ? [] : [STATE_DIR]);

/** Root ignores mode bits only while it holds CAP_DAC_OVERRIDE. */
const overridesModes = (box: Sandbox) => box.user === 'root' && box.port === 'default';

export type Errno = 'EROFS' | 'EACCES' | 'SIGSYS';

/** Why opening the state file for writing fails, or undefined when it works. */
export function storeError(box: Sandbox): Errno | undefined {
  if (mountedReadOnly(STATE_DIR, effectiveProtect(box), writablePaths(box))) return 'EROFS';
  // StateDirectory= hands the directory to whatever user the unit runs as.
  if (box.storage === 'state' || box.user === 'static' || overridesModes(box)) return undefined;
  return 'EACCES';
}

/** Why the service cannot listen on port 443, or undefined when it can. */
export function listenError(box: Sandbox): Errno | undefined {
  if (box.filter === 'tight') return 'SIGSYS';
  if (box.port === 'socket' || box.port === 'cap') return undefined;
  return box.port === 'default' && box.user === 'root' ? undefined : 'EACCES';
}

export type ProbeId = 'dump' | 'assets' | 'binary' | 'core-pattern' | 'debug-call';

export interface Probe {
  id: ProbeId;
  /** What the intruder types or calls. */
  command: string;
  /** What stopped it, or undefined when it worked. */
  blockedBy?: string;
}

/** Five things to try from a shell inside the service. */
export function probes(box: Sandbox): Probe[] {
  const mode = effectiveProtect(box);
  const by = mode === 'strict' && box.user === 'dynamic' ? 'DynamicUser=yes' : `ProtectSystem=${mode}`;
  const readOnly = (path: string) => (mountedReadOnly(path, mode, writablePaths(box)) ? by : undefined);
  const notRoot = box.user === 'root' ? undefined : box.user === 'static' ? 'User=invoices' : 'DynamicUser=yes';
  return [
    { id: 'dump', command: 'cat /home/minh/customers.sql', blockedBy: box.protectHome ? 'ProtectHome=yes' : undefined },
    { id: 'assets', command: 'echo … >> /srv/shop/assets/app.js', blockedBy: readOnly('/srv/shop/assets/app.js') },
    { id: 'binary', command: 'cp backdoor /usr/local/bin/backup.sh', blockedBy: readOnly('/usr/local/bin/backup.sh') ?? notRoot },
    { id: 'core-pattern', command: 'echo "|/tmp/x" > /proc/sys/kernel/core_pattern', blockedBy: notRoot },
    { id: 'debug-call', command: 'ptrace(PTRACE_TRACEME, …)', blockedBy: box.filter === 'none' ? undefined : 'SystemCallFilter=' },
  ];
}

/** The lines the settings add to the unit. */
export function unitLines(box: Sandbox): string[] {
  const lines = ['[Service]', 'ExecStart=/opt/invoices/invoice-web', 'NoNewPrivileges=yes', 'PrivateTmp=yes'];
  if (box.user === 'static') lines.push('User=invoices');
  if (box.user === 'dynamic') lines.push('DynamicUser=yes');
  if (box.protectSystem !== 'no') lines.push(`ProtectSystem=${box.protectSystem}`);
  if (box.protectHome) lines.push('ProtectHome=yes');
  if (box.storage === 'state') lines.push('StateDirectory=invoices');
  if (box.storage === 'paths') lines.push(`ReadWritePaths=${STATE_DIR}`);
  if (box.port === 'cap') lines.push('CapabilityBoundingSet=CAP_NET_BIND_SERVICE', 'AmbientCapabilities=CAP_NET_BIND_SERVICE');
  if (box.port === 'none' || box.port === 'socket') lines.push('CapabilityBoundingSet=');
  if (box.port === 'socket') lines.push('# invoices.socket: ListenStream=443');
  if (box.filter === 'service') lines.push('SystemCallFilter=@system-service');
  if (box.filter === 'tight') lines.push('SystemCallFilter=@basic-io @file-system @io-event @signal');
  return lines;
}

// --- Drop-ins ---------------------------------------------------------------------------------------

export interface UnitFile {
  path: string;
  lines: readonly string[];
}

/**
 * Merges a unit with its drop-ins: files in order of their names, a later
 * single value wins, lists append, and an empty assignment empties the list.
 */
export function mergeUnit(files: readonly UnitFile[], lists: readonly string[]): Map<string, string[]> {
  const merged = new Map<string, string[]>();
  const name = (path: string) => path.slice(path.lastIndexOf('/') + 1);
  const [main, ...dropIns] = files;
  const ordered = [...(main ? [main] : []), ...dropIns.sort((a, b) => (name(a.path) < name(b.path) ? -1 : 1))];
  for (const file of ordered) for (const line of file.lines) {
    const at = line.indexOf('=');
    if (at < 1 || line.startsWith('#')) continue;
    const key = line.slice(0, at);
    const value = line.slice(at + 1).trim();
    if (value === '') merged.set(key, []);
    else if (lists.includes(key)) merged.set(key, [...(merged.get(key) ?? []), ...value.split(/\s+/)]);
    else merged.set(key, [value]);
  }
  return merged;
}
