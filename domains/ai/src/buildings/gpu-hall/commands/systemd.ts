import { accountOf, clock, dirname, failure, flags, groupsOf, joined, type Command, type Ctx, type Result } from '@techverse/practice-room';
import type { JournalEntry } from '../engine/machine';
import type { GpuLab } from '../lab';

/** `systemctl` and `journalctl`. */

const unitName = (name: string): string => name.replace(/\.service$/, '');
const VERBS = ['start', 'stop', 'restart', 'status', 'enable', 'disable', 'is-active', 'is-enabled', 'is-failed', 'daemon-reload', 'cat', 'edit', 'show', 'list-units', 'list-unit-files', 'reset-failed', 'reload', 'try-restart'];

const ago = (seconds: number): string => {
  if (seconds < 60) return `${Math.round(seconds)}s ago`;
  if (seconds < 3600) return `${Math.floor(seconds / 60)}min ${Math.round(seconds % 60)}s ago`;
  if (seconds < 86_400) return `${Math.floor(seconds / 3600)}h ${Math.floor((seconds % 3600) / 60)}min ago`;
  return `${Math.floor(seconds / 86_400)} days ago`;
};
/** `Tue 2026-12-29 09:12:01 +07` */
const longTime = (at: number): string => `${clock.date(at).slice(0, 3)} ${clock.minute(at).slice(0, 10)} ${clock.time(at)} +07`;

export function lineOf(host: string, entry: JournalEntry): string {
  return `${clock.syslog(entry.at)} ${host} ${entry.ident}[${entry.pid}]: ${entry.text}`;
}

export function systemdCommands(lab: GpuLab): Record<string, Command> {
  const { machine, units, host } = lab;

  const status = (name: string, count: number): Result => {
    const unit = units.get(name);
    if (!unit) return failure(`Unit ${name}.service could not be found.`, 4);
    const state = units.state(name);
    const word = { active: 'active (running)', activating: `activating (auto-restart) (Result: ${state.result})`, inactive: 'inactive (dead)', failed: `failed (Result: ${state.result})` }[state.active];
    const tree = [...machine.processes.values()].filter((entry) => entry.pid === state.pid || entry.ppid === state.pid);
    const drops = unit.files.slice(1);
    const log = machine.journal.filter((entry) => entry.unit === name).slice(-count);
    const lines = [
      `${{ active: '●', activating: '●', inactive: '○', failed: '×' }[state.active]} ${name}.service - ${unit.description}`,
      `     Loaded: loaded (${unit.files[0]}; ${units.isEnabled(name) ? 'enabled' : 'disabled'}; preset: enabled)`,
      ...(drops.length > 0 ? [`    Drop-In: ${dirname(drops[0])}`, `             └─${drops.map((file) => file.split('/').at(-1)).join(', ')}`] : []),
      `     Active: ${word} since ${longTime(state.since)}; ${ago((machine.now - state.since) / 1000)}`,
      ...(state.active === 'active' ? [`   Main PID: ${state.pid} (${tree[0]?.command.split(' ')[0].split('/').at(-1) ?? name})`] : state.ended ? [`    Process: ${state.pid} ExecStart=${unit.exec.join(' ')} (${state.ended})`] : []),
      ...(state.active === 'active' && tree.length > 0 ? [`     Memory: ${(tree.reduce((sum, entry) => sum + entry.ramMiB, 0) / 1024).toFixed(1)}G`, `     CGroup: /system.slice/${name}.service`, ...tree.map((entry, index) => `             ${index === tree.length - 1 ? '└─' : '├─'}${entry.pid} ${entry.command}`)] : []),
      ...(log.length > 0 ? ['', ...log.map((entry) => lineOf(host.name, entry))] : []),
    ];
    const warning = units.isStale(name) ? `Warning: The unit file, source configuration file or drop-ins of ${name}.service changed on disk. Run 'systemctl daemon-reload' to reload units.\n` : '';
    return { out: joined(lines), err: warning, code: state.active === 'active' ? 0 : 3 };
  };

  const systemctl: Command = (ctx, args) => {
    if (ctx.host !== host) return failure(`systemctl: on ${ctx.host.name} this lab runs the web application only, there is nothing to manage`);
    const options = flags(args, ['n', 'lines', 'p', 'property', 'type', 't', 'state']);
    const [verb, ...names] = options.rest;
    const list = verb === undefined || verb === 'list-units' || verb === 'list-unit-files';
    if (list) {
      const state = options.has('failed') ? 'failed' : options.value('state');
      const wanted = state === 'running' ? 'active' : state === 'dead' ? 'inactive' : state;
      const shown = units.names.filter((name) => (wanted !== undefined ? units.state(name).active === wanted : options.has('all', 'a') || verb === 'list-unit-files' || units.state(name).active !== 'inactive'));
      const row = (cells: string[]) => cells.map((cell, index) => cell.padEnd([28, 9, 11, 12, 0][index])).join(' ').trimEnd();
      if (verb === 'list-unit-files') return { out: joined([row(['UNIT FILE', 'STATE']), ...shown.map((name) => row([`${name}.service`, units.isEnabled(name) ? 'enabled' : 'disabled']))]) };
      return { out: joined([row(['UNIT', 'LOAD', 'ACTIVE', 'SUB', 'DESCRIPTION']), ...shown.map((name) => {
        const { active } = units.state(name);
        return row([`${name}.service`, 'loaded', active, { active: 'running', activating: 'auto-restart', inactive: 'dead', failed: 'failed' }[active], units.get(name)?.description ?? '']);
      }), '', `${shown.length} loaded units listed.`]) };
    }
    if (!VERBS.includes(verb)) return failure(`Unknown command verb '${verb}'.`, 1);
    const targets = names.map(unitName);
    const changes = !['status', 'is-active', 'is-enabled', 'is-failed', 'cat', 'show'].includes(verb);
    if (changes && ctx.user !== 'root') return failure(`Failed to ${verb} ${targets[0] ? `${targets[0]}.service` : 'daemon'}: Interactive authentication required.\nSee system logs and 'systemctl status ${targets[0] ?? ''}' for details.`);
    if (verb === 'daemon-reload') {
      units.reload();
      return {};
    }
    if (targets.length === 0) return failure('Too few arguments.');
    for (const name of targets) if (verb === 'status' || verb === 'cat' || verb === 'show') ctx.world.facts.add(`saw:unit:${name}`);
    if (verb === 'status') return status(targets[0], Math.max(1, Number(options.value('n', 'lines') ?? 10) || 10));
    if (verb === 'edit') return edit(ctx, targets[0], options.has('full'));

    let [out, err, code] = ['', '', 0];
    for (const name of targets) {
      const unit = units.get(name);
      const state = units.state(name);
      if (verb === 'is-active' || verb === 'is-failed') {
        out += `${state.active}\n`;
        if ((verb === 'is-active') !== (state.active === 'active') || (verb === 'is-failed' && state.active !== 'failed')) code = 3;
      } else if (verb === 'is-enabled') {
        if (!unit) [err, code] = [`${err}Failed to get unit file state for ${name}.service: No such file or directory\n`, 1];
        else {
          out += `${units.isEnabled(name) ? 'enabled' : 'disabled'}\n`;
          if (!units.isEnabled(name)) code = 1;
        }
      } else if (!unit) {
        const action = verb === 'try-restart' ? 'restart' : verb;
        [err, code] = [`${err}${action === 'cat' ? `No files found for ${name}.service.` : `Failed to ${action} ${name}.service: Unit ${name}.service not found.`}\n`, 5];
      } else if (verb === 'cat') out += unit.text;
      else if (verb === 'show') {
        const values: Record<string, string> = { ActiveState: state.active, MainPID: String(state.active === 'active' ? state.pid : 0), NRestarts: String(state.restarts), Result: state.result, User: unit.user, Restart: unit.restart, UnitFileState: units.isEnabled(name) ? 'enabled' : 'disabled', Environment: Object.entries(unit.environment).map(([key, value]) => `${key}=${value}`).join(' '), FragmentPath: unit.files[0], ExecStart: unit.exec.join(' ') };
        const wanted = options.value('p', 'property')?.split(',');
        out += joined(Object.entries(values).filter(([key]) => !wanted || wanted.includes(key)).map(([key, value]) => `${key}=${value}`));
      } else if (verb === 'reload') [err, code] = [`${err}Failed to reload ${name}.service: Job type reload is not applicable for unit ${name}.service.\n`, 1];
      else if (verb === 'reset-failed') units.resetFailed(name);
      else if (verb === 'enable') {
        const link = units.enable(name);
        err += link === null ? 'The unit files have no installation config (WantedBy=, RequiredBy=, UpheldBy=,\nAlias= settings in the [Install] section, and DefaultInstance= for template\nunits). This means they are not meant to be enabled or disabled using systemctl.\n' : `Created symlink ${link} → ${unit.files[0]}.\n`;
        if (options.has('now')) err += note(units.start(name));
      } else if (verb === 'disable') {
        units.disable(name);
        err += `Removed "/etc/systemd/system/${unit.wantedBy ?? 'multi-user.target'}.wants/${name}.service".\n`;
        if (options.has('now')) units.stop(name);
      } else {
        const stale = units.isStale(name) ? `Warning: The unit file, source configuration file or drop-ins of ${name}.service changed on disk. Run 'systemctl daemon-reload' to reload units.\n` : '';
        const problem = verb === 'start' ? units.start(name) : verb === 'stop' ? units.stop(name) : units.restart(name);
        err += stale + note(problem);
        if (problem !== null) code = 1;
      }
    }
    return { out, err, code };
  };
  const note = (problem: string | null): string => (problem === null ? '' : `${problem}\n`);

  const edit = (ctx: Ctx, name: string, full: boolean): Result => {
    const unit = units.get(name);
    if (!unit) return failure(`No files found for ${name}.service.\nRun 'systemctl edit --force --full ${name}.service' to create a new unit.`);
    if (!ctx.tty) return failure('Cannot edit units if not on a tty.');
    const path = full ? `/etc/systemd/system/${name}.service` : `/etc/systemd/system/${name}.service.d/override.conf`;
    const { fs } = ctx.host;
    if (!full && !fs.exists(dirname(path))) fs.seed({ [dirname(path)]: { dir: true } });
    return {
      effect: {
        type: 'edit',
        path,
        user: 'root',
        text: fs.exists(path) ? fs.read(path) : full ? fs.read(unit.files[0]) : '[Service]\n',
        submit: (text) => {
          fs.seed({ [path]: { content: text.endsWith('\n') ? text : `${text}\n`, mtime: ctx.world.now } });
          // Unlike an editor on the file itself, `systemctl edit` reloads systemd.
          units.reload();
          return { err: `Successfully installed edited file '${path}'.\n` };
        },
      },
    };
  };

  /** `-5 min`, `5 min ago`, `today`, `12:00`, `2026-12-29 12:00:00` */
  const moment = (text: string): number | null => {
    const day = machine.now - (machine.now % 86_400_000);
    if (text === 'today') return day;
    if (text === 'yesterday') return day - 86_400_000;
    if (text === 'now') return machine.now;
    const back = /^(?:-\s*)?(\d+)\s*(s|sec|second|m|min|minute|h|hour|d|day)s?(?:\s+ago)?$/.exec(text);
    if (back) return machine.now - Number(back[1]) * ({ s: 1000, m: 60_000, h: 3_600_000, d: 86_400_000 }[back[2][0]] ?? 0);
    const time = /^(?:(\d{4}-\d\d-\d\d)[ T])?(\d\d):(\d\d)(?::(\d\d))?$/.exec(text);
    if (!time) return null;
    const days = time[1] === undefined ? 0 : Math.round((Number(time[1].slice(8)) - Number(clock.minute(machine.now).slice(8, 10))) * 86_400_000);
    return day + days + Number(time[2]) * 3_600_000 + Number(time[3]) * 60_000 + Number(time[4] ?? 0) * 1000;
  };

  const journalctl: Command = (ctx, args) => {
    if (ctx.host !== host) return failure(`journalctl: on ${ctx.host.name} this lab keeps no journal`);
    const groups = groupsOf(host, ctx.user).map((group) => group.name);
    if (accountOf(host, ctx.user)?.uid !== 0 && !groups.includes('sudo') && !groups.includes('adm')) return { err: 'Hint: You are currently not seeing messages from other users and the system.\n      Users in groups \'adm\', \'systemd-journal\' can see all messages.\nNo journal files were opened due to insufficient permissions.\n', code: 1 };
    const options = flags(args, ['u', 'unit', 'n', 'lines', 'p', 'priority', 'g', 'grep', 'S', 'since', 'U', 'until', 'o', 'output']);
    const output = options.value('o', 'output') ?? 'short';
    if (!['short', 'cat'].includes(output)) return failure(`Unknown output '${output}'. This lab has short and cat.`);
    let shown = [...machine.journal];
    const units_ = args.flatMap((arg, index) => (arg === '-u' || arg === '--unit' ? [args[index + 1] ?? ''] : arg.startsWith('--unit=') ? [arg.slice(7)] : /^-\w*u$/.test(arg) ? [args[index + 1] ?? ''] : /^-u\w/.test(arg) ? [arg.slice(2)] : [])).map(unitName);
    if (units_.length > 0) shown = shown.filter((entry) => units_.includes(entry.unit));
    for (const [names, keep] of [[['S', 'since'], (at: number, limit: number) => at >= limit], [['U', 'until'], (at: number, limit: number) => at <= limit]] as const) {
      const text = options.value(...names);
      if (text === undefined) continue;
      const limit = moment(text);
      if (limit === null) return failure(`Failed to parse timestamp: ${text}`);
      shown = shown.filter((entry) => keep(entry.at, limit));
    }
    const priority = options.value('p', 'priority');
    if (priority !== undefined) {
      const level = { emerg: 0, alert: 1, crit: 2, err: 3, error: 3, warning: 4, notice: 5, info: 6, debug: 7 }[priority] ?? Number(priority);
      if (!(level >= 0 && level <= 7)) return failure(`Unknown log level ${priority}`);
      shown = shown.filter((entry) => entry.level <= level);
    }
    const pattern = options.value('g', 'grep');
    if (pattern !== undefined) shown = shown.filter((entry) => new RegExp(pattern.replace(/[[\]()\\]/g, '\\$&'), /[A-Z]/.test(pattern) ? '' : 'i').test(entry.text));
    // On a screen the pager shows a page; through a pipe comes everything.
    const count = options.value('n', 'lines') ?? (options.has('f', 'follow') ? '10' : ctx.tty ? '60' : undefined);
    if (count !== undefined && count !== 'all' && !/^\+?\d+$/.test(count)) return failure(`Failed to parse lines '${count}'`);
    if (count !== undefined && count !== 'all') shown = Number(count) === 0 ? [] : shown.slice(-Number(count));
    if (options.has('r', 'reverse')) shown.reverse();
    if (shown.length === 0) return { out: '-- No entries --\n' };
    for (const name of new Set(shown.map((entry) => entry.unit))) ctx.world.facts.add(`saw:journal:${name}`);
    return { out: joined(shown.map((entry) => (output === 'cat' ? entry.text : lineOf(host.name, entry)))) };
  };

  return { systemctl, journalctl };
}
