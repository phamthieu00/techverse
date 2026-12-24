import { accountOf, clock, failure, flags, identity, joined, writeShadow, type Command, type Ctx, type Effect, type FirewallRule, type Host, type Result, type Service } from '@techverse/practice-room';
import { applyConfig, configError, configOnDisk, listeners, sshdSettings } from '../services';

/** Users, services, the firewall: what an administrator of the lab machines works with. */

const isRoot = (ctx: Ctx): boolean => identity(ctx).uid === 0;

const passwd: Command = (ctx, args) => {
  const caller = ctx.caller ?? ctx.user;
  const options = flags(args);
  const user = options.rest[0] ?? caller;
  const root = accountOf(ctx.host, caller)?.uid === 0;
  if (!accountOf(ctx.host, user)) return failure(`passwd: user '${user}' does not exist`);
  if (!root && (user !== caller || options.has('l', 'u', 'd'))) return failure(`passwd: You may not view or modify password information for ${user}.`);
  const { passwords } = ctx.host;
  if (options.has('S')) return { out: `${user} ${passwords.get(user) ? 'P' : 'L'} 2026-11-14 0 99999 7 -1\n` };
  if (options.has('l')) {
    passwords.set(user, null);
    writeShadow(ctx.host);
    return { out: 'passwd: password changed.\n' };
  }
  if (!ctx.tty) return failure('passwd: Authentication token manipulation error');
  const change = (): Result => ({
    effect: {
      type: 'ask',
      secret: true,
      prompt: 'New password: ',
      then: (first) => {
        if (first === '') return failure('No password has been supplied.\npasswd: Authentication token manipulation error\npasswd: password unchanged');
        const weak = first.length < 8 ? 'BAD PASSWORD: The password is shorter than 8 characters\n' : '';
        if (weak && !root) return { ...failure(`${weak}passwd: Authentication token manipulation error\npasswd: password unchanged`) };
        const again: Effect = {
          type: 'ask',
          secret: true,
          prompt: 'Retype new password: ',
          then: (second) => {
            if (second !== first) return failure('Sorry, passwords do not match.\npasswd: Authentication token manipulation error\npasswd: password unchanged');
            passwords.set(user, first);
            writeShadow(ctx.host);
            return { out: 'passwd: password updated successfully\n' };
          },
        };
        return { err: weak, effect: again };
      },
    },
  });
  if (root) return change();
  return { out: `Changing password for ${user}.\n`, effect: { type: 'ask', secret: true, prompt: 'Current password: ', then: (answer) => (answer === passwords.get(user) ? change() : failure('passwd: Authentication failure\npasswd: password unchanged')) } };
};

function editLines(host: Host, path: string, edit: (line: string) => string | null): void {
  const node = host.fs.stat(path);
  if (node.type !== 'file') return;
  node.content = joined(node.content.replace(/\n$/, '').split('\n').flatMap((line) => edit(line) ?? []));
}

const usermod: Command = (ctx, args) => {
  if (!isRoot(ctx)) return failure('usermod: Permission denied.\nusermod: cannot lock /etc/passwd; try again later.');
  const options = flags(args, ['G', 's', 'd']);
  const [user] = options.rest;
  if (!user || !accountOf(ctx.host, user)) return failure(`usermod: user '${user ?? ''}' does not exist`, 6);
  if (options.has('L')) ctx.host.passwords.set(user, null);
  const shell = options.value('s');
  if (shell) editLines(ctx.host, '/etc/passwd', (line) => (line.startsWith(`${user}:`) ? line.replace(/[^:]*$/, shell) : line));
  const groups = options.value('G')?.split(',').filter(Boolean);
  if (groups) {
    editLines(ctx.host, '/etc/group', (line) => {
      const [name, x, gid, members = ''] = line.split(':');
      const without = members.split(',').filter((member) => member && member !== user);
      const keep = groups.includes(name) || (options.has('a') && members.split(',').includes(user));
      return [name, x, gid, (keep ? [...without, user] : without).join(',')].join(':');
    });
  }
  writeShadow(ctx.host);
  return {};
};

const userdel: Command = (ctx, args) => {
  if (!isRoot(ctx)) return failure('userdel: Permission denied.\nuserdel: cannot lock /etc/passwd; try again later.');
  const options = flags(args);
  const [user] = options.rest;
  const account = user ? accountOf(ctx.host, user) : undefined;
  if (!user || !account) return failure(`userdel: user '${user ?? ''}' does not exist`, 6);
  const login = ctx.host.logins.find((entry) => entry.user === user);
  if (login && !options.has('f')) return failure(`userdel: user ${user} is currently used by process ${login.pid}`, 8);
  editLines(ctx.host, '/etc/passwd', (line) => (line.startsWith(`${user}:`) ? null : line));
  editLines(ctx.host, '/etc/group', (line) => (line.startsWith(`${user}:`) ? null : line.replace(new RegExp(`(?<=[:,])${user}(,|$)`), '').replace(/,$/, '')));
  ctx.host.passwords.delete(user);
  if (options.has('r') && account.home !== '/root' && ctx.host.fs.exists(account.home)) ctx.host.fs.remove(account.home, { name: 'root', uid: 0, groups: [] }, true);
  writeShadow(ctx.host);
  return {};
};

// --- Processes and logins ------------------------------------------------------------

const PROCESS: Record<string, { user: string; command: string }> = {
  nginx: { user: 'root', command: 'nginx: master process /usr/sbin/nginx' },
  ssh: { user: 'root', command: 'sshd: /usr/sbin/sshd -D [listener] 0 of 10-100 startups' },
  redis: { user: 'redis', command: '/usr/bin/redis-server' },
  shop: { user: 'shop', command: 'node /srv/shop/server.js' },
};

function processes(host: Host): { pid: number; user: string; command: string; start: number }[] {
  const services = [...host.services.values()].filter((service) => service.running).map((service) => ({ pid: service.pid, start: service.since, ...(PROCESS[service.id] ?? { user: 'root', command: service.unit }) }));
  const logins = host.logins.flatMap((login) => [
    { pid: login.pid, user: login.user, command: `sshd: ${login.user}@${login.tty}`, start: login.since },
    { pid: login.pid + 1, user: login.user, command: '-bash', start: login.since },
  ]);
  return [{ pid: 1, user: 'root', command: '/sbin/init', start: 0 }, ...services, ...logins].sort((a, b) => a.pid - b.pid);
}

const ps: Command = (ctx) => ({
  out: joined([
    'USER         PID START COMMAND',
    ...processes(ctx.host).map((entry) => `${entry.user.padEnd(10)} ${String(entry.pid).padStart(5)} ${entry.start === 0 ? 'Dec01' : clock.time(entry.start).slice(0, 5)} ${entry.command}`),
  ]),
});

const who: Command = (ctx, _args, name) => ({
  out: joined([
    ...(name === 'w' ? [`${'USER'.padEnd(9)}${'TTY'.padEnd(9)}${'FROM'.padEnd(17)}LOGIN@`] : []),
    ...ctx.host.logins.map((login) => (name === 'w' ? `${login.user.padEnd(9)}${login.tty.padEnd(9)}${login.from.padEnd(17)}${clock.time(login.since).slice(0, 5)}` : `${login.user.padEnd(8)} ${login.tty.padEnd(12)} ${clock.minute(login.since)} (${login.from})`)),
  ]),
});

const last: Command = (ctx) => {
  const past = ctx.host.fs.exists('/var/log/wtmp') ? ctx.host.fs.read('/var/log/wtmp') : '';
  const now = ctx.host.logins.map((login) => `${login.user.padEnd(8)} ${login.tty.padEnd(8)} ${login.from.padEnd(16)} ${clock.date(login.since).slice(0, 16)}   still logged in`);
  return { out: joined([...now].reverse()) + past };
};

/** Ends login sessions and stops services by process id. */
function killPids(ctx: Ctx, pids: readonly number[]): Result {
  let err = '';
  for (const pid of pids) {
    const target = processes(ctx.host).find((entry) => entry.pid === pid);
    if (!target) err += `kill: (${pid}) - No such process\n`;
    else if (!isRoot(ctx) && target.user !== ctx.user) err += `kill: (${pid}) - Operation not permitted\n`;
    else {
      ctx.host.logins = ctx.host.logins.filter((login) => login.pid !== pid && login.pid + 1 !== pid);
      for (const service of ctx.host.services.values()) if (service.pid === pid) service.running = false;
    }
  }
  return { err, code: err ? 1 : 0 };
}

const kill: Command = (ctx, args) => {
  const pids = args.filter((arg) => !/^-(\d+|[A-Z]+|s)$/.test(arg)).map(Number);
  if (pids.length === 0 || pids.some(Number.isNaN)) return failure('kill: usage: kill [-s sigspec | -signum] pid');
  return killPids(ctx, pids);
};

const pkill: Command = (ctx, args) => {
  const options = flags(args.filter((arg) => !/^-(\d+|KILL|TERM|HUP)$/.test(arg)), ['u', 't', 's']);
  const user = options.value('u');
  const tty = options.value('t');
  const [pattern] = options.rest;
  const matches = tty !== undefined ? ctx.host.logins.filter((login) => login.tty === tty).map((login) => login.pid) : processes(ctx.host).filter((entry) => (user === undefined || entry.user === user) && (pattern === undefined || entry.command.includes(pattern)) && entry.pid !== 1).map((entry) => entry.pid);
  if (user === undefined && tty === undefined && pattern === undefined) return failure('pkill: no matching criteria specified', 2);
  return matches.length === 0 ? { code: 1 } : { ...killPids(ctx, matches.filter((pid) => processes(ctx.host).some((entry) => entry.pid === pid))) };
};

// --- Services ----------------------------------------------------------------------------

const ALIASES: Record<string, string> = { sshd: 'ssh', redis: 'redis-server' };

function serviceNamed(host: Host, name: string): Service | undefined {
  const unit = name.replace(/\.service$/, '');
  return [...host.services.values()].find((service) => service.unit === (ALIASES[unit] ?? unit));
}

const failedJob = (unit: string) => failure(`Job for ${unit}.service failed because the control process exited with error code.\nSee "systemctl status ${unit}.service" and "journalctl -xeu ${unit}.service" for details.`);

const systemctl: Command = (ctx, args) => {
  const options = flags(args, ['type', 't'], false);
  const [action, ...names] = options.rest;
  if (action === undefined || action === 'list-units') {
    return { out: joined([`  ${'UNIT'.padEnd(24)} LOAD   ACTIVE   SUB     DESCRIPTION`, ...[...ctx.host.services.values()].map((service) => `  ${`${service.unit}.service`.padEnd(24)} loaded ${service.running ? 'active   running' : 'inactive dead   '} ${service.description}`)]) };
  }
  if (action === 'daemon-reload') return isRoot(ctx) ? {} : failure('Failed to reload daemon: Access denied');
  if (names.length === 0) return failure('Too few arguments.');
  let out = '';
  for (const name of names) {
    const service = serviceNamed(ctx.host, name);
    if (!service) return failure(`${action === 'status' ? '' : `Failed to ${action} ${name}.service: `}Unit ${name.replace(/\.service$/, '')}.service ${action === 'status' ? 'could not be found' : 'not found'}.`, action === 'status' ? 4 : 5);
    if (action === 'is-active' || action === 'is-enabled') {
      const yes = action === 'is-active' ? service.running : service.enabled;
      return { out: `${action === 'is-active' ? (yes ? 'active' : 'inactive') : yes ? 'enabled' : 'disabled'}\n`, code: yes ? 0 : 3 };
    }
    if (action === 'status') {
      const problem = configError(ctx.host, service.id);
      out += `${service.running ? '●' : '○'} ${service.unit}.service - ${service.description}\n     Loaded: loaded (/usr/lib/systemd/system/${service.unit}.service; ${service.enabled ? 'enabled' : 'disabled'}; preset: enabled)\n     Active: ${service.running ? `active (running) since ${clock.date(service.since)}` : 'inactive (dead)'}\n${service.running ? `   Main PID: ${service.pid}\n` : problem ? `        ${problem}\n` : ''}`;
      continue;
    }
    if (!['start', 'stop', 'restart', 'reload', 'enable', 'disable', 'mask', 'reload-or-restart'].includes(action)) return failure(`Unknown command verb '${action}'.`);
    if (!isRoot(ctx)) return failure(`Failed to ${action} ${service.unit}.service: Interactive authentication required.`);
    if (action === 'enable') service.enabled = true;
    if (action === 'disable' || action === 'mask') service.enabled = false;
    if (action === 'stop' || ((action === 'disable' || action === 'enable') && options.has('now') && action === 'disable')) service.running = false;
    if (action === 'start' || action === 'restart' || action === 'reload' || action === 'reload-or-restart' || (action === 'enable' && options.has('now'))) {
      if (action === 'start' && service.running) continue;
      if (action === 'reload' && !service.running) return failure(`Failed to reload ${service.unit}.service: Unit ${service.unit}.service is not active.`);
      if (action === 'reload' && (service.id === 'redis' || service.id === 'shop')) return failure(`Failed to reload ${service.unit}.service: Job type reload is not applicable for unit ${service.unit}.service.`);
      const ok = applyConfig(ctx.world, ctx.host, service.id);
      if (!ok) {
        if (!action.startsWith('reload')) service.running = false;
        return failedJob(service.unit);
      }
      if (!action.startsWith('reload')) service.pid = ctx.host.nextPid += 5;
      service.running = true;
      ctx.world.facts.add(`applied:${ctx.host.id}:${service.id}`);
    }
  }
  return { out };
};

const journalctl: Command = (ctx, args) => {
  const options = flags(args, ['u', 'n', 'S', 'U', 'since', 'until', 'unit']);
  const unit = options.value('u', 'unit');
  const service = unit ? serviceNamed(ctx.host, unit) : undefined;
  if (unit && !service) return { out: '-- No entries --\n' };
  if (!service || service.id === 'ssh') ctx.world.facts.add(`read:${ctx.host.id}:/var/log/auth.log`);
  const log = ctx.host.fs.read('/var/log/auth.log').split('\n').filter((line) => line && (!service || (service.id === 'ssh' && line.includes('sshd'))));
  const lines = service && service.id !== 'ssh' ? [`${clock.syslog(service.since)} ${ctx.host.name} systemd[1]: ${service.running ? 'Started' : 'Stopped'} ${service.unit}.service - ${service.description}.`] : log;
  return { out: joined(lines.slice(-(Number(options.value('n') ?? 40) || 40))) };
};

const nginx: Command = (ctx, args) => {
  if (!isRoot(ctx)) return failure('nginx: [alert] could not open error log file: open() "/var/log/nginx/error.log" failed (13: Permission denied)');
  const error = configError(ctx.host, 'nginx');
  if (args.includes('-t') || args.includes('-T')) {
    if (error) return failure(`nginx: [emerg] ${error}\nnginx: configuration file /etc/nginx/nginx.conf test failed`);
    const dump = args.includes('-T') ? Object.entries(configOnDisk(ctx.host, 'nginx')).map(([path, text]) => `# configuration file ${path}:\n${text}`).join('\n') : '';
    return { out: dump, err: 'nginx: the configuration file /etc/nginx/nginx.conf syntax is ok\nnginx: configuration file /etc/nginx/nginx.conf test is successful\n' };
  }
  if (args[0] === '-s' && args[1] === 'reload') return systemctl(ctx, ['reload', 'nginx'], 'systemctl');
  return failure('nginx: [emerg] bind() to 0.0.0.0:80 failed (98: Address already in use)');
};

const sshd: Command = (ctx, args) => {
  if (!isRoot(ctx)) return failure('sshd: no hostkeys available -- exiting.');
  const { settings, error } = sshdSettings(configOnDisk(ctx.host, 'ssh'));
  if (error) return failure(error, 255);
  if (args.includes('-T')) {
    ctx.world.facts.add(`sshd-T:${ctx.host.id}`);
    return { out: joined(Object.entries(settings).filter(([, value]) => value).map(([key, value]) => `${key} ${value}`)) };
  }
  return args.includes('-t') ? {} : failure('sshd: the service is managed by systemd here; use systemctl');
};

const ss: Command = (ctx, args) => {
  const letters = args.join('');
  const seen = letters.includes('p') && isRoot(ctx);
  const rows: string[][] = [];
  if (letters.includes('l')) {
    ctx.world.facts.add(`ss:${ctx.host.id}`);
    for (const entry of listeners(ctx.host)) {
      const owner = seen ? `users:(("${entry.process}",pid=${entry.service.pid},fd=6))` : '';
      rows.push(['LISTEN', '0', entry.process === 'nginx' || entry.process === 'node' || entry.process === 'redis-server' ? '511' : '128', `${entry.address}:${entry.port}`, '0.0.0.0:*', owner]);
    }
  } else {
    for (const login of ctx.host.logins) rows.push(['ESTAB', '0', '0', `${ctx.host.ip}:22`, `${login.from}:${40_000 + ((login.pid * 37) % 20_000)}`, seen ? `users:(("sshd",pid=${login.pid},fd=4))` : '']);
  }
  const head = ['State', 'Recv-Q', 'Send-Q', 'Local Address:Port', 'Peer Address:Port', letters.includes('p') ? 'Process' : ''];
  const all = [head, ...rows];
  const widths = head.map((_, column) => Math.max(...all.map((row) => row[column].length)));
  return { out: joined(all.map((row) => row.map((cell, column) => cell.padEnd(widths[column])).join('  ').trimEnd())) };
};

// --- Firewall --------------------------------------------------------------------------------

const APPS: Record<string, number> = { ssh: 22, openssh: 22, http: 80, 'nginx http': 80, https: 443, 'nginx https': 443, redis: 6379 };

/** `22`, `22/tcp`, `ssh`, `from 10.10.5.2 to any port 22 proto tcp`. */
function parseRule(action: FirewallRule['action'], words: readonly string[]): FirewallRule | null {
  const rule: FirewallRule = { action, port: null, proto: null, from: 'any' };
  const port = (text: string): boolean => {
    const match = /^(\d+)(?:\/(tcp|udp))?$/.exec(text);
    const value = match ? Number(match[1]) : APPS[text.toLowerCase()];
    if (value === undefined || value < 1 || value > 65535) return false;
    rule.port = value;
    if (match?.[2]) rule.proto = match[2] as 'tcp' | 'udp';
    return true;
  };
  const list = [...words].filter((word) => word !== 'in');
  if (list.length === 1) return port(list[0]) ? rule : null;
  for (let i = 0; i < list.length; i += 2) {
    const [key, value] = [list[i], list[i + 1]];
    if (value === undefined) return null;
    if (key === 'from') rule.from = value;
    else if (key === 'proto' && (value === 'tcp' || value === 'udp')) rule.proto = value;
    else if (key === 'port') {
      if (!port(value)) return null;
    } else if (key !== 'to') return null;
  }
  return rule;
}

const sameRule = (a: FirewallRule, b: FirewallRule) => a.action === b.action && a.port === b.port && a.proto === b.proto && a.from === b.from;

const ufw: Command = (ctx, args) => {
  if (!isRoot(ctx)) return failure('ERROR: You need to be root to run this script');
  const { firewall } = ctx.host;
  const [verb, ...rest] = args.filter((arg) => arg !== '--force');
  const row = (rule: FirewallRule) => [rule.port === null ? 'Anywhere' : `${rule.port}${rule.proto ? `/${rule.proto}` : ''}`, `${rule.action.toUpperCase()} IN`, rule.from === 'any' ? 'Anywhere' : rule.from];
  switch (verb) {
    case 'status': {
      if (!firewall.active) return { out: 'Status: inactive\n' };
      const numbered = rest[0] === 'numbered';
      const head = `Status: active\n${rest[0] === 'verbose' ? `Default: ${firewall.incoming} (incoming), allow (outgoing), disabled (routed)\n` : ''}`;
      if (firewall.rules.length === 0) return { out: head };
      const lines = firewall.rules.map((rule, index) => `${numbered ? `[${String(index + 1).padStart(2)}] ` : ''}${row(rule).map((cell, column) => (column === 2 ? cell : cell.padEnd(column === 0 ? 27 : 12))).join('')}`);
      const indent = numbered ? '     ' : '';
      return { out: `${head}\n${indent}${'To'.padEnd(27)}${'Action'.padEnd(12)}From\n${indent}${'--'.padEnd(27)}${'------'.padEnd(12)}----\n${joined(lines)}` };
    }
    case 'enable': {
      const enable = (): Result => {
        firewall.active = true;
        return { out: 'Firewall is active and enabled on system startup\n' };
      };
      if (!ctx.tty || args.includes('--force')) return enable();
      return { effect: { type: 'ask', secret: false, prompt: 'Command may disrupt existing ssh connections. Proceed with operation (y|n)? ', then: (answer) => (/^y/i.test(answer) ? enable() : { out: 'Aborted\n' }) } };
    }
    case 'disable':
      firewall.active = false;
      return { out: 'Firewall stopped and disabled on system startup\n' };
    case 'default': {
      const [policy, direction = 'incoming'] = rest;
      if (!['allow', 'deny', 'reject'].includes(policy)) return failure('ERROR: Invalid syntax');
      if (direction === 'incoming') firewall.incoming = policy as 'allow' | 'deny' | 'reject';
      return { out: `Default ${direction} policy changed to '${policy}'\n(be sure to update your rules accordingly)\n` };
    }
    case 'allow':
    case 'deny':
    case 'reject':
    case 'limit': {
      const rule = parseRule(verb, rest);
      if (!rule) return failure('ERROR: Invalid syntax. Examples: ufw allow 22/tcp, ufw deny from 203.0.113.9');
      if (firewall.rules.some((entry) => sameRule(entry, rule))) return { out: 'Skipping adding existing rule\n' };
      firewall.rules.push(rule);
      return { out: firewall.active ? 'Rule added\n' : 'Rules updated\n' };
    }
    case 'insert': {
      const position = Number(rest[0]);
      const rule = ['allow', 'deny', 'reject', 'limit'].includes(rest[1]) ? parseRule(rest[1] as FirewallRule['action'], rest.slice(2)) : null;
      if (!rule || !Number.isInteger(position) || position < 1 || position > firewall.rules.length + 1) return failure(`ERROR: Invalid position '${rest[0]}'`);
      firewall.rules.splice(position - 1, 0, rule);
      return { out: 'Rule inserted\n' };
    }
    case 'delete': {
      const index = /^\d+$/.test(rest[0] ?? '') && rest.length === 1 ? Number(rest[0]) - 1 : firewall.rules.findIndex((rule) => sameRule(rule, parseRule(rest[0] as FirewallRule['action'], rest.slice(1)) ?? { ...rule, port: -1 }));
      if (!firewall.rules[index]) return failure('ERROR: Could not find a profile or rule matching that');
      firewall.rules.splice(index, 1);
      return { out: 'Rule deleted\n' };
    }
    default:
      return failure('Usage: ufw status [numbered] | enable | disable | default deny incoming | allow 22/tcp | deny from ADDRESS | insert 1 … | delete NUMBER');
  }
};

export const ADMIN_COMMANDS: Record<string, Command> = {
  journalctl,
  kill,
  last,
  nginx,
  passwd,
  pkill,
  ps,
  ss,
  sshd,
  systemctl,
  ufw,
  userdel,
  usermod,
  w: who,
  who,
};
