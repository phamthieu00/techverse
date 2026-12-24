import { FileSystem, type Identity, type SeedFile } from './fs';

/**
 * The simulated machines of a lab. Everything is plain data plus pure rules, and
 * the clock only moves when the learner acts, so replaying the same input
 * always rebuilds the same world.
 */
export interface FirewallRule {
  action: 'allow' | 'deny' | 'reject' | 'limit';
  /** `null` matches every port. */
  port: number | null;
  proto: 'tcp' | 'udp' | null;
  /** `any`, an address, or a CIDR block. */
  from: string;
}

export interface Firewall {
  active: boolean;
  incoming: 'allow' | 'deny' | 'reject';
  rules: FirewallRule[];
}

export interface LoginSession {
  user: string;
  tty: string;
  from: string;
  since: number;
  pid: number;
}

export interface Service {
  id: string;
  /** systemd unit, without `.service`. */
  unit: string;
  description: string;
  running: boolean;
  enabled: boolean;
  pid: number;
  since: number;
  /** The files as they were when the service last read them: editing a file changes nothing until a reload. */
  loaded: Record<string, string>;
}

export interface Host {
  id: string;
  name: string;
  fqdn: string;
  ip: string;
  os: string;
  fs: FileSystem;
  /** Clear-text stand-ins for what /etc/shadow would verify; `null` means password login is locked. */
  passwords: Map<string, string | null>;
  services: Map<string, Service>;
  firewall: Firewall;
  logins: LoginSession[];
  /** When each account last logged in, for the greeting of the next login. */
  lastLogin: Map<string, number>;
  /** Programs installed beyond the common ones. */
  tools: Set<string>;
  /** Keys and values held by Redis, if this host runs it. */
  redis: Map<string, string>;
  /** What every process on this host finds in its environment, e.g. inside a container. */
  env: Record<string, string>;
  nextPid: number;
}

export interface World {
  hosts: Map<string, Host>;
  /** Wall clock in milliseconds; read it with the UTC getters, it already is local time. */
  now: number;
  /** What has happened so far, e.g. `redis:read`. Objectives look here. */
  facts: Set<string>;
  /** The network this lab is about. */
  scope: string;
  /** Told whenever the clock has moved, for parts of a lab that live on their own time. */
  onAdvance?(now: number): void;
}

export interface Account {
  name: string;
  uid: number;
  gid: number;
  home: string;
  shell: string;
}

export interface HostSpec {
  id: string;
  name: string;
  /** Joined to the name with a dot. */
  domain?: string;
  ip: string;
  os?: string;
  accounts: { name: string; uid: number; password?: string; groups?: string[]; shell?: string; comment?: string; home?: string }[];
  files?: Record<string, SeedFile | string>;
  tools?: string[];
  services?: { id: string; unit: string; description: string; files: string[] }[];
  firewall?: Partial<Firewall>;
  redis?: Record<string, string>;
  env?: Record<string, string>;
  /** Programs in /usr/bin and /usr/sbin; a container has far fewer than a server. */
  programs?: readonly string[];
}

/** Every program that lives in /usr/bin or /usr/sbin on a stock server of the lab. */
export const STOCK_PROGRAMS = [
  'awk', 'bash', 'cat', 'chmod', 'chown', 'cp', 'curl', 'cut', 'date', 'diff', 'echo', 'env', 'find', 'grep', 'head', 'hostname', 'id', 'ip',
  'journalctl', 'kill', 'last', 'less', 'ls', 'md5sum', 'mkdir', 'more', 'mv', 'nano', 'openssl', 'passwd', 'ping', 'pkill', 'ps', 'rm', 'rmdir',
  'sed', 'sh', 'sleep', 'sort', 'ss', 'ssh', 'stat', 'su', 'sudo', 'systemctl', 'tail', 'tee', 'touch', 'tr', 'uname', 'uniq', 'vi', 'vim', 'w', 'wc', 'who', 'whoami',
] as const;
export const ADMIN_PROGRAMS = ['nginx', 'sshd', 'ufw', 'userdel', 'usermod', 'visudo'] as const;
const SUID_PROGRAMS = new Set(['sudo', 'su', 'passwd']);

const SYSTEM_ACCOUNTS = [
  { name: 'root', uid: 0, home: '/root', shell: '/bin/bash', comment: 'root' },
  { name: 'daemon', uid: 1, home: '/usr/sbin', shell: '/usr/sbin/nologin', comment: 'daemon' },
  { name: 'www-data', uid: 33, home: '/var/www', shell: '/usr/sbin/nologin', comment: 'www-data' },
];

/** What an executable of the lab contains; the shell reads the program name back from it. */
export const programFile = (name: string): string => `\u007fELF:${name}`;

export function programName(content: string): string | null {
  return content.startsWith('\u007fELF:') ? content.slice(5) : null;
}

export function createHost(spec: HostSpec, now: number): Host {
  const accounts = [...SYSTEM_ACCOUNTS.map((entry) => ({ ...entry, groups: [] as string[] })), ...spec.accounts].map((entry) => ({
    ...entry,
    home: entry.home ?? `/home/${entry.name}`,
    shell: entry.shell ?? '/bin/bash',
    comment: entry.comment ?? '',
  }));
  const groups = new Map<string, { gid: number; members: string[] }>();
  for (const entry of accounts) groups.set(entry.name, { gid: entry.uid, members: [] });
  let gid = 100;
  for (const entry of spec.accounts) {
    for (const name of entry.groups ?? []) {
      const group = groups.get(name) ?? { gid: name === 'sudo' ? 27 : ++gid, members: [] };
      group.members.push(entry.name);
      groups.set(name, group);
    }
  }

  const fs = new FileSystem(now - 40 * 86_400_000);
  const fqdn = spec.domain ? `${spec.name}.${spec.domain}` : spec.name;
  const programs = spec.programs
    ? spec.programs.map((name) => [`${name === 'sh' || name === 'bash' ? '/bin' : '/usr/bin'}/${name}`, name])
    : [...STOCK_PROGRAMS.map((name) => [`/usr/bin/${name}`, name]), ...ADMIN_PROGRAMS.map((name) => [`/usr/sbin/${name}`, name]), ['/bin/sh', 'sh'], ['/bin/bash', 'bash']];
  for (const [path, name] of programs) fs.seed({ [path]: { content: programFile(name), mode: SUID_PROGRAMS.has(name) ? 0o4755 : 0o755 } });
  for (const name of spec.tools ?? []) fs.seed({ [`/usr/bin/${name}`]: { content: programFile(name), mode: 0o755 } });
  fs.seed({
    '/etc/hostname': `${spec.name}\n`,
    '/etc/passwd': accounts.map((entry) => `${entry.name}:x:${entry.uid}:${entry.uid}:${entry.comment}:${entry.home}:${entry.shell}\n`).join(''),
    '/etc/group': [...groups].map(([name, group]) => `${name}:x:${group.gid}:${group.members.join(',')}\n`).join(''),
    '/etc/sudoers': {
      content: 'Defaults\tenv_reset\nDefaults\tsecure_path="/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin"\n\nroot\tALL=(ALL:ALL) ALL\n%sudo\tALL=(ALL:ALL) ALL\n\n@includedir /etc/sudoers.d\n',
      mode: 0o440,
    },
    '/etc/sudoers.d': { dir: true, mode: 0o750 },
    '/etc/cron.d': { dir: true },
    '/root': { dir: true, mode: 0o700 },
    '/tmp': { dir: true, mode: 0o1777 },
    '/var/log': { dir: true },
    '/var/log/auth.log': { content: '', group: 'adm', mode: 0o640 },
  });
  for (const entry of spec.accounts) {
    fs.seed({ [entry.home ?? `/home/${entry.name}`]: { dir: true, owner: entry.name, mode: 0o750 } });
  }
  fs.seed(spec.files ?? {});

  const host: Host = {
    id: spec.id,
    name: spec.name,
    fqdn,
    ip: spec.ip,
    os: spec.os ?? 'Ubuntu 24.04.1 LTS',
    fs,
    passwords: new Map(accounts.map((entry) => [entry.name, 'password' in entry ? (entry.password ?? null) : null])),
    services: new Map(),
    firewall: { active: false, incoming: 'deny', rules: [], ...spec.firewall },
    logins: [],
    lastLogin: new Map(),
    tools: new Set(spec.tools ?? []),
    redis: new Map(Object.entries(spec.redis ?? {})),
    env: { ...spec.env },
    nextPid: 2100,
  };
  let pid = 700;
  for (const service of spec.services ?? []) {
    pid += 61;
    host.services.set(service.id, {
      id: service.id,
      unit: service.unit,
      description: service.description,
      running: true,
      enabled: true,
      pid,
      since: now - 3 * 86_400_000,
      loaded: {},
    });
  }
  writeShadow(host);
  return host;
}

// --- Accounts ----------------------------------------------------------------

/** /etc/passwd is the truth: deleting a line there deletes the account. */
export function accountsOf(host: Host): Account[] {
  return host.fs
    .read('/etc/passwd')
    .split('\n')
    .flatMap((line) => {
      const [name, , uid, gid, , home, shell] = line.split(':');
      return name && uid !== undefined && shell !== undefined ? [{ name, uid: Number(uid), gid: Number(gid), home, shell }] : [];
    });
}

export const accountOf = (host: Host, name: string): Account | undefined => accountsOf(host).find((entry) => entry.name === name);

export function groupsOf(host: Host, name: string): { name: string; gid: number }[] {
  const account = accountOf(host, name);
  const all = host.fs
    .read('/etc/group')
    .split('\n')
    .flatMap((line) => {
      const [group, , gid, members] = line.split(':');
      return group && gid !== undefined ? [{ name: group, gid: Number(gid), members: (members ?? '').split(',').filter(Boolean) }] : [];
    });
  const primary = all.filter((group) => account && group.gid === account.gid);
  const extra = all.filter((group) => group.members.includes(name) && !primary.includes(group));
  return [...primary, ...extra].map(({ name: group, gid }) => ({ name: group, gid }));
}

export function identityOf(host: Host, name: string): Identity {
  return { name, uid: accountOf(host, name)?.uid ?? 65534, groups: groupsOf(host, name).map((group) => group.name) };
}

/** A stable stand-in for a yescrypt hash: it changes with the password and reveals nothing. */
function fakeHash(text: string): string {
  let state = 2166136261;
  for (const char of text) state = Math.imul(state ^ char.charCodeAt(0), 16777619) >>> 0;
  let out = '';
  for (let i = 0; i < 43; i++) {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    out += './0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz'[state >>> 26];
  }
  return out;
}

/** Renders /etc/shadow from the password table. */
export function writeShadow(host: Host): void {
  const lines = accountsOf(host).map(({ name }) => {
    const password = host.passwords.get(name);
    const hash = fakeHash(`${host.name}:${name}:${password ?? ''}`);
    return `${name}:${password ? `$y$j9T$${hash.slice(0, 22)}$${hash}` : name === 'root' ? '*' : '!'}:20440:0:99999:7:::`;
  });
  host.fs.seed({ '/etc/shadow': { content: `${lines.join('\n')}\n`, group: 'shadow', mode: 0o640 } });
}

// --- Network -----------------------------------------------------------------

const toNumber = (ip: string): number => ip.split('.').reduce((sum, part) => sum * 256 + Number(part), 0);

export const isIPv4 = (text: string): boolean => /^\d{1,3}(\.\d{1,3}){3}$/.test(text) && text.split('.').every((part) => Number(part) < 256);

export function inNetwork(ip: string, network: string): boolean {
  if (network === 'any') return true;
  const [base, bits = '32'] = network.split('/');
  if (!isIPv4(base)) return false;
  const size = 2 ** (32 - Number(bits));
  return Math.floor(toNumber(ip) / size) === Math.floor(toNumber(base) / size);
}

export function hostByIp(world: World, ip: string): Host | undefined {
  return [...world.hosts.values()].find((host) => host.ip === ip);
}

/** Resolves a name the way the lab does: /etc/hosts of the machine asking, then the lab's own names. */
export function resolveName(world: World, from: Host, name: string): string | null {
  if (isIPv4(name)) return name;
  if (name === 'localhost') return '127.0.0.1';
  if (from.fs.exists('/etc/hosts')) {
    for (const line of from.fs.read('/etc/hosts').split('\n')) {
      const [ip, ...names] = line.replace(/#.*/, '').trim().split(/\s+/);
      if (names.includes(name)) return ip;
    }
  }
  return [...world.hosts.values()].find((host) => host.fqdn === name)?.ip ?? null;
}

/** What the firewall of `host` does with a new connection. Traffic from the host to itself is never filtered. */
export function firewallVerdict(host: Host, from: string, port: number): 'pass' | 'drop' | 'reject' {
  if (!host.firewall.active || from === host.ip || from === '127.0.0.1') return 'pass';
  const rule = host.firewall.rules.find((entry) => (entry.port === null || entry.port === port) && entry.proto !== 'udp' && inNetwork(from, entry.from));
  const action = rule?.action ?? host.firewall.incoming;
  return action === 'allow' || action === 'limit' ? 'pass' : action === 'reject' ? 'reject' : 'drop';
}

// --- Time and logs -----------------------------------------------------------

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const two = (value: number) => String(value).padStart(2, '0');

export const clock = {
  /** `Dec 24 21:03:10`, as syslog writes it. */
  syslog(ms: number): string {
    const date = new Date(ms);
    return `${MONTHS[date.getUTCMonth()]} ${String(date.getUTCDate()).padStart(2)} ${clock.time(ms)}`;
  },
  /** `24/Dec/2026:21:03:10 +0700`, as nginx writes it. */
  access(ms: number): string {
    const date = new Date(ms);
    return `${two(date.getUTCDate())}/${MONTHS[date.getUTCMonth()]}/${date.getUTCFullYear()}:${clock.time(ms)} +0700`;
  },
  time(ms: number): string {
    const date = new Date(ms);
    return `${two(date.getUTCHours())}:${two(date.getUTCMinutes())}:${two(date.getUTCSeconds())}`;
  },
  minute(ms: number): string {
    const date = new Date(ms);
    return `${date.getUTCFullYear()}-${two(date.getUTCMonth() + 1)}-${two(date.getUTCDate())} ${two(date.getUTCHours())}:${two(date.getUTCMinutes())}`;
  },
  /** `Dec 24 21:03`, as `ls -l` prints it. */
  listing(ms: number): string {
    return clock.syslog(ms).slice(0, 12);
  },
  /** `Thu Dec 24 21:03:10 +07 2026`, as `date` prints it. */
  date(ms: number): string {
    const date = new Date(ms);
    return `${DAYS[date.getUTCDay()]} ${clock.syslog(ms)} +07 ${date.getUTCFullYear()}`;
  },
  /** `Thu, 24 Dec 2026 14:03:10 GMT`: web servers answer in GMT, seven hours behind. */
  http(ms: number): string {
    return new Date(ms - 7 * 3_600_000).toUTCString();
  },
};

export function appendLog(world: World, host: Host, path: string, line: string): void {
  if (!host.fs.exists(path)) host.fs.seed({ [path]: { content: '', group: 'adm', mode: 0o640 } });
  const node = host.fs.stat(path);
  if (node.type !== 'file') return;
  node.content += `${line}\n`;
  node.mtime = world.now;
}

export function logAuth(world: World, host: Host, program: string, message: string): void {
  appendLog(world, host, '/var/log/auth.log', `${clock.syslog(world.now)} ${host.name} ${program}: ${message}`);
}
