import { basename } from '../fs';
import type { Command, Ctx, Result } from '../session';
import { matchRule, parseSudoers, rulesFor, sudoRules } from '../sudo';
import { accountOf, clock, groupsOf, logAuth } from '../world';
import { failure, identity, joined, pathOf, reasonOf } from './files';

/** Shells, identities and the small programs every machine has. */

const isRoot = (ctx: Ctx): boolean => identity(ctx).uid === 0;

// --- Shells and identities --------------------------------------------------------

/** Who logged in on this machine, below any root shell opened since. */
function loginUser(ctx: Ctx): string {
  return [...ctx.session.frames].reverse().find((frame) => frame.host === ctx.host && (frame.via === 'ssh' || frame.via === 'local'))?.user ?? ctx.user;
}

function openShell(ctx: Ctx, user: string, via: 'sudo' | 'su' | 'program', cwd = ctx.cwd): Result {
  if (!ctx.tty) return {};
  if (accountOf(ctx.host, user)?.uid === 0) ctx.world.facts.add(`root:${ctx.host.id}:${loginUser(ctx)}`);
  return { effect: { type: 'push', frame: { host: ctx.host, user, cwd, via } } };
}

const bash: Command = (ctx, args) => {
  // bash gives up SUID rights unless it is told to keep them.
  const user = ctx.caller !== undefined && !args.some((arg) => /^-\w*p/.test(arg)) ? ctx.caller : ctx.user;
  const inner: Ctx = { ...ctx, user, caller: undefined, depth: ctx.depth + 1 };
  const command = args.indexOf('-c');
  if (command >= 0) {
    const line = args[command + 1] ?? '';
    if (ctx.tty && /^\s*(\/bin\/)?(ba)?sh(\s+-\w+)*\s*$/.test(line)) return openShell(inner, user, 'program');
    return ctx.session.runScript({ ...inner, tty: false }, line);
  }
  const script = args.find((arg) => !arg.startsWith('-'));
  if (script === undefined) return ctx.stdin !== null ? ctx.session.runScript({ ...inner, tty: false, stdin: null }, ctx.stdin) : openShell(inner, user, 'program');
  try {
    return ctx.session.runScript({ ...inner, tty: false }, ctx.host.fs.read(pathOf(ctx, script), identity(inner)));
  } catch (error) {
    return failure(`bash: ${script}: ${reasonOf(error)}`, 127);
  }
};

const askPassword = (ctx: Ctx, user: string, prompt: string, then: () => Result, denied: string, attempt = 1): Result => ({
  effect: {
    type: 'ask',
    secret: true,
    prompt,
    then: (answer) => {
      if (ctx.host.passwords.get(user) && ctx.host.passwords.get(user) === answer) return then();
      if (attempt >= 3) return failure(denied);
      return { err: 'Sorry, try again.\n', code: 1, ...askPassword(ctx, user, prompt, then, denied, attempt + 1) };
    },
  },
});

const sudo: Command = (ctx, args) => {
  const caller = ctx.caller ?? ctx.user;
  let runAs = 'root';
  let list = false;
  let shell = false;
  let login = false;
  let ask = ctx.tty;
  let at = 0;
  for (; at < args.length && args[at].startsWith('-'); at++) {
    const option = args[at];
    if (option === '-u') runAs = args[++at] ?? 'root';
    else if (option === '-l' || option === '-ll') list = true;
    else if (option === '-i') [shell, login] = [true, true];
    else if (option === '-s') shell = true;
    else if (option === '-n') ask = false;
    else if (option === '--') {
      at++;
      break;
    } else if (!['-k', '-E', '-H', '-v'].includes(option)) return failure(`sudo: unrecognized option '${option}'`);
  }
  const { errors } = sudoRules(ctx.host);
  const warning = errors.map((error) => `${error}\n`).join('');
  const rules = rulesFor(ctx.host, caller);
  const callerIsRoot = accountOf(ctx.host, caller)?.uid === 0;
  const withWarning = (result: Result): Result => (warning ? { ...result, err: warning + (result.err ?? '') } : result);
  const prompt = `[sudo] password for ${caller}: `;
  const tooMany = 'sudo: 3 incorrect password attempts';

  if (list) {
    const show = (): Result => {
      ctx.world.facts.add(`sudo-l:${ctx.host.id}:${caller}`);
      if (rules.length === 0) return failure(`Sorry, user ${caller} may not run sudo on ${ctx.host.name}.`);
      const lines = rules.map((rule) => `    (${rule.runAs.join(', ')}${rule.runAs[0] === 'ALL' ? ' : ALL' : ''}) ${rule.nopasswd ? 'NOPASSWD: ' : ''}${rule.command}`);
      return { out: `Matching Defaults entries for ${caller} on ${ctx.host.name}:\n    env_reset, secure_path=/usr/local/sbin\\:/usr/local/bin\\:/usr/sbin\\:/usr/bin\\:/sbin\\:/bin\n\nUser ${caller} may run the following commands on ${ctx.host.name}:\n${joined(lines)}` };
    };
    return withWarning(callerIsRoot || rules.some((rule) => rule.nopasswd) || !ask ? show() : askPassword(ctx, caller, prompt, show, tooMany));
  }

  const argv = shell ? ['bash', ...args.slice(at)] : args.slice(at);
  if (argv.length === 0) return failure('usage: sudo -l\nusage: sudo [-u user] command');
  if (!accountOf(ctx.host, runAs)) return failure(`sudo: unknown user ${runAs}`);
  // The program is looked up as root would find it, so a private directory does not hide it.
  const program = ctx.session.locate({ ...ctx, user: 'root' }, argv[0]);
  if (!program || !ctx.host.fs.exists(program)) return withWarning(failure(`sudo: ${argv[0]}: command not found`));
  const commandLine = [program, ...argv.slice(1)].join(' ');
  const rule = callerIsRoot ? undefined : matchRule(ctx.host, caller, runAs, program, argv.slice(1));
  if (!callerIsRoot && !rule) {
    logAuth(ctx.world, ctx.host, 'sudo', `${caller} : ${rules.length === 0 ? 'user NOT in sudoers' : 'command not allowed'} ; PWD=${ctx.cwd} ; USER=${runAs} ; COMMAND=${commandLine}`);
    ctx.world.facts.add(`sudo-denied:${ctx.host.id}:${caller}`);
    return withWarning(failure(rules.length === 0 ? `${caller} is not in the sudoers file.` : `Sorry, user ${caller} is not allowed to execute '${commandLine}' as ${runAs} on ${ctx.host.name}.`));
  }
  const run = (): Result => {
    logAuth(ctx.world, ctx.host, 'sudo', `${caller} : TTY=pts/0 ; PWD=${ctx.cwd} ; USER=${runAs} ; COMMAND=${commandLine}`);
    const inner: Ctx = { ...ctx, user: runAs, caller: undefined, depth: ctx.depth + 1 };
    if (['bash', 'sh'].includes(basename(program)) && argv.length === 1) return openShell(inner, runAs, 'sudo', login ? accountOf(ctx.host, runAs)?.home : ctx.cwd);
    return ctx.session.exec(inner, [program, ...argv.slice(1)]);
  };
  if (callerIsRoot || rule?.nopasswd) return withWarning(run());
  return ask ? withWarning(askPassword(ctx, caller, prompt, run, tooMany)) : withWarning(failure('sudo: a password is required'));
};

const su: Command = (ctx, args) => {
  const caller = ctx.caller ?? ctx.user;
  const user = args.find((arg) => !arg.startsWith('-')) ?? 'root';
  const account = accountOf(ctx.host, user);
  if (!account) return failure(`su: user ${user} does not exist or the user entry does not contain all the required fields`);
  const open = () => openShell(ctx, user, 'su', args.some((arg) => arg.startsWith('-')) ? account.home : ctx.cwd);
  if (accountOf(ctx.host, caller)?.uid === 0) return open();
  if (!ctx.tty) return failure('su: must be run from a terminal');
  return { effect: { type: 'ask', secret: true, prompt: 'Password: ', then: (answer) => (ctx.host.passwords.get(user) && ctx.host.passwords.get(user) === answer ? open() : failure('su: Authentication failure')) } };
};

const id: Command = (ctx, args) => {
  const user = args[0] ?? ctx.user;
  const account = accountOf(ctx.host, user);
  if (!account) return failure(`id: '${user}': no such user`);
  const groups = groupsOf(ctx.host, user);
  const primary = groups[0] ?? { name: user, gid: account.gid };
  // A SUID program that kept its rights shows both identities, which is how you recognise one.
  return { out: `uid=${account.uid}(${user}) gid=${primary.gid}(${primary.name}) groups=${groups.map((group) => `${group.gid}(${group.name})`).join(',')}\n` };
};

// --- Editors and small things ------------------------------------------------------------------

const nano: Command = (ctx, args, name) => {
  const [file] = args.filter((arg) => !arg.startsWith('-') && !arg.startsWith('+'));
  if (!file) return failure(`${name}: give it a file, for example: ${name} notes.txt`);
  if (!ctx.tty) return failure('Too many errors from stdin');
  const path = pathOf(ctx, file);
  if (ctx.host.fs.exists(path) && ctx.host.fs.stat(path).type === 'dir') return failure(`[ ${file} is a directory ]`);
  return { effect: { type: 'edit', path, user: ctx.user } };
};

/** `visudo` refuses to save a file it cannot parse. */
const sudoersProblem = (path: string, text: string): string | null => {
  const [error] = parseSudoers(path, text).errors;
  return error ? `>>> ${error}` : null;
};

const visudo: Command = (ctx, args) => {
  if (!isRoot(ctx)) return failure('visudo: /etc/sudoers: Permission denied');
  const at = args.indexOf('-f');
  const path = at >= 0 ? pathOf(ctx, args[at + 1] ?? '') : '/etc/sudoers';
  if (args.includes('-c')) {
    const { errors } = sudoRules(ctx.host);
    return errors.length > 0 ? failure(errors.join('\n')) : { out: '/etc/sudoers: parsed OK\n' };
  }
  return ctx.tty ? { effect: { type: 'edit', path, user: ctx.user, validate: (text) => sudoersProblem(path, text) } } : failure('visudo: no terminal');
};

const openssl: Command = (ctx, args) => {
  if (args[0] !== 'rand') return failure('openssl: only `openssl rand -hex 32` is available in this lab');
  const size = Math.min(64, Number(args[args.length - 1]) || 32);
  let state = Math.floor(ctx.world.now / 1000) >>> 0;
  const bytes = Array.from({ length: size }, () => {
    state = (Math.imul(state ^ (state >>> 13), 1597334677) + 12345) >>> 0;
    return (state >>> 11) & 255;
  });
  return { out: `${args.includes('-base64') ? btoa(String.fromCharCode(...bytes)) : bytes.map((byte) => byte.toString(16).padStart(2, '0')).join('')}\n` };
};

const sleep: Command = (ctx, args) => {
  const match = /^(\d+(?:\.\d+)?)([smh]?)$/.exec(args[0] ?? '');
  if (!match) return failure(`sleep: invalid time interval '${args[0] ?? ''}'`);
  const seconds = Math.min(3600, Number(match[1]) * ({ s: 1, m: 60, h: 3600 }[match[2] || 's'] ?? 1));
  // Scripts run by cron must not move the clock they are driven by.
  if (ctx.tty) ctx.session.advance(seconds * 1000);
  return {};
};

const env: Command = (ctx) => {
  const account = accountOf(ctx.host, ctx.user);
  return { out: joined([`USER=${ctx.user}`, `HOME=${account?.home ?? '/'}`, `SHELL=${account?.shell ?? ''}`, `PWD=${ctx.cwd}`, 'PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin', ...Object.entries(ctx.host.env).map(([key, value]) => `${key}=${value}`)]) };
};

/** `date +%F`: the few letters that scripts use. The clock of the lab shows local time, seven hours ahead of UTC. */
function dateAs(format: string, now: number, utc: boolean): string {
  const text = new Date(utc ? now - 25_200_000 : now).toISOString();
  const parts: Record<string, string> = { F: text.slice(0, 10), T: text.slice(11, 19), Y: text.slice(0, 4), m: text.slice(5, 7), d: text.slice(8, 10), H: text.slice(11, 13), M: text.slice(14, 16), S: text.slice(17, 19), s: String((now - 25_200_000) / 1000), '%': '%' };
  return format.replace(/%([a-zA-Z%])/g, (whole, letter: string) => parts[letter] ?? whole);
}

export const SYSTEM_COMMANDS: Record<string, Command> = {
  bash,
  date: (ctx, args) => {
    const format = args.find((arg) => arg.startsWith('+'));
    return { out: `${format ? dateAs(format.slice(1), ctx.world.now, args.includes('-u')) : clock.date(ctx.world.now)}\n` };
  },
  env,
  hostname: (ctx, args) => ({ out: `${args.includes('-I') ? ctx.host.ip : args.includes('-f') ? ctx.host.fqdn : ctx.host.name}\n` }),
  id,
  nano,
  openssl,
  sh: bash,
  sleep,
  su,
  sudo,
  uname: (ctx, args) => ({ out: args.includes('-a') ? `Linux ${ctx.host.name} 6.8.0-49-generic #49-Ubuntu SMP x86_64 GNU/Linux\n` : `${args.includes('-r') ? '6.8.0-49-generic' : 'Linux'}\n` }),
  vi: nano,
  vim: nano,
  visudo,
  whoami: (ctx) => ({ out: `${ctx.user}\n` }),
};
