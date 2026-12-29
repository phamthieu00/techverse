import { L } from '@techverse/i18n';
import { clock, dirname, failure, flags, identityOf, joined, resolvePath, sizeOf, type Command, type Ctx, type Result } from '@techverse/practice-room';
import type { Process, Signal } from '../engine/machine';
import type { GpuLab } from '../lab';

/** Processes, memory and disks of the machine. */

const SIGNALS: Record<string, Signal> = { '1': 'TERM', '2': 'INT', '9': 'KILL', '15': 'TERM', INT: 'INT', TERM: 'TERM', KILL: 'KILL', HUP: 'TERM', SIGINT: 'INT', SIGTERM: 'TERM', SIGKILL: 'KILL', SIGHUP: 'TERM' };

const span = (seconds: number): string => {
  const [days, hours, minutes, rest] = [Math.floor(seconds / 86_400), Math.floor(seconds / 3600) % 24, Math.floor(seconds / 60) % 60, Math.floor(seconds) % 60];
  const two = (value: number) => String(value).padStart(2, '0');
  return days > 0 ? `${days}-${two(hours)}:${two(minutes)}:${two(rest)}` : hours > 0 ? `${two(hours)}:${two(minutes)}:${two(rest)}` : `${two(minutes)}:${two(rest)}`;
};

/** Programs that a real machine has and a learner may try, but this lab does not. */
export const ABSENT = ['apt', 'fg', 'git', 'htop', 'lsof', 'lspci', 'nvtop', 'pip', 'screen', 'tmux', 'top', 'uv', 'wait', 'wget', 'which'];

export function processCommands(lab: GpuLab): Record<string, Command> {
  const { machine } = lab;
  const elsewhere = (ctx: Ctx, name: string): Result | null => (ctx.host === lab.host ? null : failure(`${name}: on ${ctx.host.name} this lab runs the web application only, there is nothing to see`));
  const all = (): Process[] => [...machine.processes.values()].sort((a, b) => a.pid - b.pid);
  const age = (entry: Process): number => Math.max(0, (machine.now - entry.started) / 1000);
  const cpuTime = (entry: Process): number => (age(entry) * entry.cpu) / 100;

  const COLUMNS: Record<string, { title: string; width: number; read(entry: Process): string }> = {
    pid: { title: 'PID', width: 7, read: (entry) => String(entry.pid) },
    ppid: { title: 'PPID', width: 7, read: (entry) => String(entry.ppid) },
    user: { title: 'USER', width: -8, read: (entry) => entry.user },
    '%cpu': { title: '%CPU', width: 5, read: (entry) => entry.cpu.toFixed(1) },
    pcpu: { title: '%CPU', width: 5, read: (entry) => entry.cpu.toFixed(1) },
    '%mem': { title: '%MEM', width: 5, read: (entry) => ((100 * entry.ramMiB) / machine.ramMiB).toFixed(1) },
    rss: { title: 'RSS', width: 9, read: (entry) => String(entry.ramMiB * 1024) },
    tty: { title: 'TT', width: -6, read: (entry) => entry.tty },
    etime: { title: 'ELAPSED', width: 11, read: (entry) => span(age(entry)) },
    time: { title: 'TIME', width: 10, read: (entry) => span(cpuTime(entry)) },
    start: { title: 'STARTED', width: 8, read: (entry) => startOf(entry) },
    lstart: { title: 'STARTED', width: 24, read: (entry) => clock.date(entry.started).replace(' +07', '') },
    stat: { title: 'STAT', width: -4, read: (entry) => (entry.cpu > 50 ? 'Rl' : 'Ssl') },
    comm: { title: 'COMMAND', width: -16, read: (entry) => entry.command.split(' ')[0].split('/').at(-1) ?? '' },
    cmd: { title: 'CMD', width: 0, read: (entry) => entry.command },
    args: { title: 'COMMAND', width: 0, read: (entry) => entry.command },
    command: { title: 'COMMAND', width: 0, read: (entry) => entry.command },
  };
  const startOf = (entry: Process): string => (age(entry) < 86_400 ? clock.time(entry.started).slice(0, 5) : clock.syslog(entry.started).slice(0, 6).replace(/\s+/, ''));

  const ps: Command = (ctx, args) => {
    const other = elsewhere(ctx, 'ps');
    if (other) return other;
    // `ps -aux` means `ps aux`, as in the real program.
    const options = flags(args.map((arg) => (arg === '-aux' ? 'aux' : arg)), ['p', 'o', 'u', 'C', 'sort', 'pid', 'format']);
    const loose = options.rest.filter((word) => !/^\d+$/.test(word));
    if (loose.some((word) => !/^[auxwf]+$/.test(word))) return failure('error: unsupported option (BSD syntax)\nThis lab knows ps aux, ps -ef, ps -u USER, ps -p PID and ps -o COLUMNS.');
    const aux = loose.length > 0;
    ctx.world.facts.add('saw:processes');
    let shown = all();
    const pids = options.value('p', 'pid') ?? options.rest.find((word) => /^\d+$/.test(word));
    if (pids !== undefined) shown = shown.filter((entry) => pids.split(',').includes(String(entry.pid)));
    else if (!aux && !options.has('e', 'A') && options.value('u') === undefined && options.value('C') === undefined) shown = shown.filter((entry) => entry.tty.startsWith('pts'));
    if (options.value('u') !== undefined && !aux) shown = shown.filter((entry) => entry.user === options.value('u'));
    if (options.value('C') !== undefined) shown = shown.filter((entry) => COLUMNS.comm.read(entry) === options.value('C'));
    const sort = options.value('sort');
    if (sort?.includes('mem') || sort?.includes('rss')) shown.sort((a, b) => b.ramMiB - a.ramMiB);
    else if (sort?.includes('cpu')) shown.sort((a, b) => b.cpu - a.cpu);
    const format = options.value('o', 'format') ?? (options.has('f') ? 'user,pid,ppid,start,tty,time,cmd' : aux ? 'user,pid,%cpu,%mem,rss,tty,stat,start,time,args' : 'pid,tty,time,comm');
    const wanted = format.split(',').map((name) => name.trim().replace(/=.*$/, '').toLowerCase());
    const unknown = wanted.find((name) => !(name in COLUMNS));
    if (unknown !== undefined) return failure(`error: unknown user-defined format specifier "${unknown}"`);
    const pad = (text: string, width: number) => (width < 0 ? text.padEnd(-width) : text.padStart(width));
    const line = (read: (column: (typeof COLUMNS)[string]) => string) => wanted.map((name) => pad(read(COLUMNS[name]), COLUMNS[name].width)).join(' ').trimEnd();
    return { out: joined([line((column) => column.title), ...shown.map((entry) => line((column) => column.read(entry)))]), code: shown.length === 0 ? 1 : 0 };
  };

  const send = (ctx: Ctx, entry: Process, signal: Signal, name: string): string | null => {
    if (identityOf(ctx.host, ctx.user).uid !== 0 && entry.user !== ctx.user) return `${name}: (${entry.pid}) - Operation not permitted`;
    lab.signals.push({ at: machine.now, pid: entry.pid, user: entry.user, command: entry.command, signal });
    entry.signal(signal);
    return null;
  };
  const remark = (): Pick<Result, 'note'> => {
    const [note] = machine.remarks.splice(0);
    return note ? { note } : {};
  };

  const kill: Command = (ctx, args) => {
    const other = elsewhere(ctx, 'kill');
    if (other) return other;
    if (args[0] === '-l') return { out: ' 1) SIGHUP   2) SIGINT   9) SIGKILL   15) SIGTERM\n' };
    let signal: Signal = 'TERM';
    const targets: string[] = [];
    for (let i = 0; i < args.length; i++) {
      const word = args[i] === '-s' ? args[++i] : /^-/.test(args[i]) ? args[i].slice(1) : null;
      if (word === null) targets.push(args[i]);
      else if (word in SIGNALS) signal = SIGNALS[word];
      else return failure(`bash: kill: ${word}: invalid signal specification`);
    }
    if (targets.length === 0) return failure('kill: usage: kill [-s sigspec | -n signum | -sigspec] pid | jobspec ... or kill -l [sigspec]', 2);
    let err = '';
    for (const target of targets) {
      const job = /^%(\d+)$/.exec(target);
      const pid = job ? lab.jobs.find((entry) => entry.id === Number(job[1]))?.pid : /^\d+$/.test(target) ? Number(target) : undefined;
      if (pid === undefined) err += `bash: kill: ${target}: ${job ? 'no such job' : 'arguments must be process or job IDs'}\n`;
      else {
        const entry = machine.processes.get(pid);
        const problem = entry ? send(ctx, entry, signal, 'bash: kill') : `bash: kill: (${pid}) - No such process`;
        if (problem) err += `${problem}\n`;
      }
    }
    return { err, code: err ? 1 : 0, ...remark() };
  };

  /** Null when neither a name nor a user was given. */
  const matching = (args: string[]): { found: Process[] | null; signal: Signal; long: boolean } => {
    const named = args.find((arg) => arg.startsWith('-') && arg.slice(1) in SIGNALS);
    const options = flags(args.filter((arg) => arg !== named), ['u']);
    const [pattern] = options.rest;
    const user = options.value('u');
    const text = new RegExp((pattern ?? '').replace(/[()[\]*+?\\]/g, '\\$&'));
    const found = pattern === undefined && user === undefined ? null : all().filter((entry) => (user === undefined || entry.user === user) && text.test(options.has('f') ? entry.command : COLUMNS.comm.read(entry)));
    return { found, signal: named ? SIGNALS[named.slice(1)] : 'TERM', long: options.has('a', 'l') };
  };

  const pkill: Command = (ctx, args) => {
    const { found, signal } = matching(args);
    if (found === null) return failure('pkill: no matching criteria specified', 2);
    const problems = found.map((entry) => send(ctx, entry, signal, 'pkill: killing pid')).filter((problem) => problem !== null);
    return { err: joined(problems), code: found.length === 0 || problems.length > 0 ? 1 : 0, ...remark() };
  };
  const pgrep: Command = (_ctx, args) => {
    const { found, long } = matching(args);
    if (found === null) return failure('pgrep: no matching criteria specified', 2);
    return { out: joined(found.map((entry) => (long ? `${entry.pid} ${entry.command}` : String(entry.pid)))), code: found.length === 0 ? 1 : 0 };
  };

  const jobs: Command = () => ({ out: joined(lab.jobs.filter((job) => job.ended === null).map((job, index, list) => `[${job.id}]${index === list.length - 1 ? '+' : '-'}  Running                 ${job.line} &`)) });

  const free: Command = (ctx, args) => {
    const other = elsewhere(ctx, 'free');
    if (other) return other;
    ctx.world.facts.add('saw:ram');
    const used = all().reduce((sum, entry) => sum + entry.ramMiB, 1900);
    const cache = Math.min(machine.ramMiB - used - 2000, 9_400 + machine.pageCache.size * 8_000);
    const options = flags(args);
    const human = options.has('h', 'human');
    const giga = options.has('g', 'gibi');
    const show = (value: number) => (human ? (value === 0 ? '0B' : value >= 1024 ? `${(value / 1024).toFixed(value >= 10_240 ? 0 : 1)}Gi` : `${value}Mi`) : giga ? String(Math.floor(value / 1024)) : options.has('m', 'mebi') ? String(value) : String(value * 1024));
    const line = (name: string, values: number[]) => name.padEnd(8) + values.map((value) => show(value).padStart(12)).join('');
    return { out: joined([' '.repeat(8) + ['total', 'used', 'free', 'shared', 'buff/cache', 'available'].map((name) => name.padStart(12)).join(''), line('Mem:', [machine.ramMiB, used, machine.ramMiB - used - cache, 42, cache, machine.ramMiB - used - 600]), line('Swap:', [8191, 0, 8191])]) };
  };

  const df: Command = (ctx, args) => {
    const other = elsewhere(ctx, 'df');
    if (other) return other;
    ctx.world.facts.add('saw:disk');
    const { size } = machine.disk;
    const free = lab.freeDisk();
    const options = flags(args);
    const human = options.has('h', 'H', 'human-readable', 'si');
    const lost = options.rest.find((path) => !ctx.host.fs.exists(resolvePath(ctx.cwd, path)));
    if (lost !== undefined) return failure(`df: ${lost}: No such file or directory`);
    const show = (bytes: number) => (human ? (bytes === 0 ? '0' : bytes >= 1024 ** 3 ? `${Math.round(bytes / 1024 ** 3)}G` : `${Math.round(bytes / 1024 ** 2)}M`) : String(Math.round(bytes / 1024)));
    const line = (name: string, total: number, used: number, place: string) => `${name.padEnd(16)}${show(total).padStart(10)}${show(used).padStart(10)}${show(total - used).padStart(10)}${`${Math.ceil((100 * used) / total)}%`.padStart(5)} ${place}`;
    return { out: joined([`${'Filesystem'.padEnd(16)}${(human ? 'Size' : '1K-blocks').padStart(10)}${'Used'.padStart(10)}${(human ? 'Avail' : 'Available').padStart(10)}${'Use%'.padStart(5)} Mounted on`, ...(options.rest.length > 0 ? [] : [line('tmpfs', 13.5e9, 2.1e6, '/run')]), line('/dev/nvme0n1p2', size, size - free, '/'), ...(options.rest.length > 0 ? [] : [line('tmpfs', 67.5e9, 0, '/dev/shm')])]) };
  };

  const du: Command = (ctx, args) => {
    const options = flags(args, ['d', 'max-depth']);
    const human = options.has('h', 'human-readable');
    const depth = options.has('s', 'summarize') ? 0 : Number(options.value('d', 'max-depth') ?? 99);
    if (!Number.isInteger(depth)) return failure(`du: invalid maximum depth '${options.value('d', 'max-depth')}'`);
    const show = (bytes: number) => (human ? (bytes >= 1024 ** 3 ? `${(bytes / 1024 ** 3).toFixed(bytes >= 10 * 1024 ** 3 ? 0 : 1)}G` : bytes >= 1024 ** 2 ? `${Math.round(bytes / 1024 ** 2)}M` : `${Math.max(4, Math.ceil(bytes / 1024))}K`) : String(Math.max(4, Math.ceil(bytes / 1024))));
    let [out, err] = ['', ''];
    for (const target of options.rest.length > 0 ? options.rest : ['.']) {
      const path = resolvePath(ctx.cwd, target);
      if (!ctx.host.fs.exists(path)) {
        err += `du: cannot access '${target}': No such file or directory\n`;
        continue;
      }
      // Every directory carries what lies below it, so sizes are added on the way up.
      const sums = new Map<string, number>();
      for (const [at, node] of ctx.host.fs.walk(path, identityOf(ctx.host, ctx.user), (closed) => (err += `du: cannot read directory '${closed}': Permission denied\n`))) {
        const bytes = node.type === 'file' ? sizeOf(node) : 4096;
        if (node.type === 'dir' || at === path) sums.set(at, 0);
        for (let up = at; ; up = dirname(up)) {
          if (sums.has(up)) sums.set(up, (sums.get(up) ?? 0) + bytes);
          if (up === path || up === '/') break;
        }
      }
      const level = (at: string) => (at === path ? 0 : at.slice(path === '/' ? 0 : path.length).split('/').length - 1);
      out += [...sums].reverse().filter(([at]) => level(at) <= depth).map(([at, bytes]) => `${show(bytes)}\t${at === path ? target : `${target.replace(/\/$/, '')}${at.slice(path === '/' ? 0 : path.length)}`}\n`).join('');
    }
    return { out, err, code: err ? 1 : 0 };
  };

  const ss: Command = (ctx, args) => {
    const other = elsewhere(ctx, 'ss');
    if (other) return other;
    const names = args.some((arg) => /^-\w*p/.test(arg));
    const root = identityOf(ctx.host, ctx.user).uid === 0;
    const rows = [...machine.listeners, { port: 22, address: '0.0.0.0', pid: 812, program: 'sshd' }].sort((a, b) => a.port - b.port).map(({ port, address, pid, program }) => `LISTEN 0      ${port === 22 ? '128 ' : '2048'}   ${`${address}:${port}`.padStart(22)}      0.0.0.0:*${names && (root || machine.processes.get(pid)?.user === ctx.user) ? `    users:(("${program}",pid=${pid},fd=17))` : ''}`);
    return { out: joined([`State  Recv-Q Send-Q ${'Local Address:Port'.padStart(23)} Peer Address:Port${names ? ' Process' : ''}`, ...rows]) };
  };

  const setVariable: Command = (ctx, args) => {
    if (args.length === 0) return { out: joined(Object.entries(ctx.host.env).map(([name, value]) => `declare -x ${name}="${value}"`)) };
    for (const arg of args) {
      const at = arg.indexOf('=');
      const name = at < 0 ? arg : arg.slice(0, at);
      if (!/^[A-Za-z_]\w*$/.test(name)) return failure(`bash: export: \`${arg}': not a valid identifier`);
      if (at >= 0) ctx.host.env[name] = arg.slice(at + 1);
    }
    return {};
  };

  /** Repeats a command. The lab shows a few rounds and then gives the prompt back. */
  const watch: Command = (ctx, args) => {
    let [at, every] = [0, 2];
    for (; at < args.length && args[at].startsWith('-'); at++) {
      const joinedValue = /^(?:-n|--interval=)(.+)$/.exec(args[at])?.[1];
      every = Number(joinedValue ?? args[++at]);
    }
    const command = args.slice(at).join(' ');
    if (command === '') return failure('Usage: watch [options] command');
    every = Math.min(60, Math.max(1, every || 2));
    let out = '';
    for (let round = 0; round < 4; round++) {
      if (round > 0 && ctx.tty) ctx.session.advance(every * 1000);
      const { chunks } = ctx.session.runLine({ ...ctx, stdin: null, tty: false, depth: ctx.depth + 1 }, command);
      out += `${round > 0 ? '\n' : ''}Every ${every}.0s: ${command}    ${clock.time(ctx.world.now)}\n\n${chunks.map((chunk) => (typeof chunk.text === 'string' ? chunk.text.replace(/\n?$/, '\n') : '')).join('')}`;
    }
    return { out: `${out}^C\n` };
  };

  const missing = (name: string): Command => () => ({ code: 127, note: L(`${name} is not in this lab. Look at the list of commands with help.`, `${name} không có trong lab này. Xem danh sách lệnh bằng help.`) });

  return {
    ps,
    kill,
    pkill,
    pgrep,
    jobs,
    free,
    df,
    du,
    ss,
    watch,
    nproc: () => ({ out: '32\n' }),
    export: setVariable,
    unset: (ctx, args) => {
      for (const name of args) delete ctx.host.env[name];
      return {};
    },
    nohup: (ctx, args) => (args.length === 0 ? failure("nohup: missing operand\nTry 'nohup --help' for more information.", 125) : ctx.session.exec(ctx, args)),
    ...Object.fromEntries(ABSENT.map((name) => [name, missing(name)])),
  };
}
