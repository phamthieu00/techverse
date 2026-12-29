import { accountOf, basename, resolvePath } from '@techverse/practice-room';
import type { Daemon, Machine } from './machine';
import { failed, launch, type Launcher, type Program } from './programs';
import { hubDir } from './hub';

/** The part of systemd that keeps a server running: unit files, drop-ins, restarts and the journal. */

export interface Unit {
  name: string;
  /** The files it was read from, the unit first. */
  files: string[];
  text: string;
  description: string;
  exec: string[];
  user: string;
  cwd: string;
  environment: Record<string, string>;
  environmentFiles: { path: string; optional: boolean }[];
  restart: string;
  restartMs: number;
  wantedBy: string | null;
  /** Lines that systemd does not understand. */
  problems: string[];
}

export interface UnitState {
  active: 'active' | 'activating' | 'inactive' | 'failed';
  since: number;
  pid: number;
  /** How the last run ended, e.g. `code=exited, status=1/FAILURE`. */
  ended: string | null;
  result: string;
  restarts: number;
}

interface Running extends UnitState {
  program: Program | null;
  restartAt: number | null;
  stopping: boolean;
  /** Recent starts, for the limit on starts that follow each other too fast. */
  starts: number[];
}

const DIRS = ['/etc/systemd/system', '/usr/lib/systemd/system'];
const KNOWN = new Set(['Description', 'After', 'Wants', 'Requires', 'Before', 'Documentation', 'StartLimitIntervalSec', 'StartLimitBurst', 'Type', 'ExecStart', 'ExecStartPre', 'ExecStop', 'ExecReload', 'User', 'Group', 'SupplementaryGroups', 'WorkingDirectory', 'Environment', 'EnvironmentFile', 'Restart', 'RestartSec', 'TimeoutStartSec', 'TimeoutStopSec', 'LimitNOFILE', 'LimitMEMLOCK', 'NoNewPrivileges', 'PrivateTmp', 'ProtectSystem', 'ProtectHome', 'StandardOutput', 'StandardError', 'KillSignal', 'KillMode', 'WantedBy', 'Alias', 'SyslogIdentifier', 'MemoryMax']);

/** Splits a line into words, as systemd and the shell both do it. */
export function wordsOf(line: string): string[] {
  return [...line.matchAll(/(?:"([^"]*)"|'([^']*)'|([^\s"']+))+/g)].map((match) => match[0].replace(/"([^"]*)"|'([^']*)'/g, (_, double?: string, single?: string) => double ?? single ?? ''));
}

const milliseconds = (text: string): number => {
  const match = /^(\d+(?:\.\d+)?)\s*(ms|s|min)?$/.exec(text.trim());
  return match ? Number(match[1]) * ({ ms: 1, s: 1000, min: 60_000 }[match[2] ?? 's'] ?? 1000) : 100;
};

export function parseUnit(name: string, files: readonly { path: string; text: string }[]): Unit {
  const unit: Unit = { name, files: files.map((file) => file.path), text: files.map((file) => `# ${file.path}\n${file.text.trimEnd()}\n`).join('\n'), description: name, exec: [], user: 'root', cwd: '/', environment: {}, environmentFiles: [], restart: 'no', restartMs: 100, wantedBy: null, problems: [] };
  for (const { path, text } of files) {
    const lines = text.replace(/\\\n\s*/g, ' ').split('\n');
    lines.forEach((raw, index) => {
      const line = raw.trim();
      if (line === '' || /^[#;[]/.test(line)) return;
      const at = line.indexOf('=');
      const key = line.slice(0, Math.max(0, at)).trim();
      const value = line.slice(at + 1).trim();
      if (at < 0) unit.problems.push(`${path}:${index + 1}: Missing '=', ignoring line.`);
      else if (!KNOWN.has(key)) unit.problems.push(`${path}:${index + 1}: Unknown key '${key}' in section, ignoring.`);
      if (key === 'Description') unit.description = value;
      else if (key === 'User') unit.user = value;
      else if (key === 'WorkingDirectory') unit.cwd = value;
      else if (key === 'Restart') unit.restart = value;
      else if (key === 'RestartSec') unit.restartMs = milliseconds(value);
      else if (key === 'WantedBy') unit.wantedBy = value;
      else if (key === 'Environment') {
        if (value === '') unit.environment = {};
        for (const word of wordsOf(value)) if (word.includes('=')) unit.environment[word.slice(0, word.indexOf('='))] = word.slice(word.indexOf('=') + 1);
      } else if (key === 'EnvironmentFile') {
        if (value === '') unit.environmentFiles = [];
        else unit.environmentFiles.push({ path: value.replace(/^-/, ''), optional: value.startsWith('-') });
      } else if (key === 'ExecStart') {
        if (value === '') unit.exec = [];
        else if (unit.exec.length > 0) unit.problems.push(`${path}:${index + 1}: Service has more than one ExecStart= setting, which is only allowed for Type=oneshot services. Refusing.`);
        else unit.exec = wordsOf(value);
      }
    });
  }
  return unit;
}

/** `KEY=value` lines of an environment file. */
export const parseEnv = (text: string): Record<string, string> =>
  Object.fromEntries(
    text
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line !== '' && !line.startsWith('#') && line.includes('='))
      .map((line) => [line.slice(0, line.indexOf('=')).trim(), line.slice(line.indexOf('=') + 1).trim().replace(/^(["'])(.*)\1$/, '$2')]),
  );

export class Units implements Daemon {
  private readonly machine: Machine;
  private readonly launchers: Readonly<Record<string, Launcher>>;
  /** Units as they were at the last `daemon-reload`. */
  private readonly loaded = new Map<string, Unit>();
  private readonly states = new Map<string, Running>();

  constructor(machine: Machine, launchers: Readonly<Record<string, Launcher>>) {
    this.machine = machine;
    this.launchers = launchers;
    machine.daemons.add(this);
    this.reload();
  }

  private read(name: string): Unit | null {
    const { fs } = this.machine.host;
    const path = DIRS.map((dir) => `${dir}/${name}.service`).find((entry) => fs.exists(entry));
    if (!path) return null;
    const extra = `/etc/systemd/system/${name}.service.d`;
    const drops = fs.exists(extra) ? fs.list(extra).filter(([file, node]) => node.type === 'file' && file.endsWith('.conf')).map(([file]) => `${extra}/${file}`) : [];
    return parseUnit(name, [path, ...drops].map((file) => ({ path: file, text: fs.read(file) })));
  }

  /** `systemctl daemon-reload` */
  reload(): void {
    const { fs } = this.machine.host;
    const names = DIRS.flatMap((dir) => (fs.exists(dir) ? fs.list(dir).flatMap(([file, node]) => (node.type === 'file' && file.endsWith('.service') ? [file.slice(0, -8)] : [])) : []));
    this.loaded.clear();
    for (const name of new Set(names)) {
      const unit = this.read(name);
      if (unit) this.loaded.set(name, unit);
    }
  }

  get names(): string[] {
    return [...this.loaded.keys()].sort();
  }

  /** A unit that was never seen before is read when it is asked for the first time. */
  get(name: string): Unit | null {
    const known = this.loaded.get(name);
    if (known) return known;
    const unit = this.read(name);
    if (unit) this.loaded.set(name, unit);
    return unit;
  }

  /** The files on the disk are not the ones systemd works with. */
  isStale(name: string): boolean {
    return this.loaded.has(name) && this.read(name)?.text !== this.loaded.get(name)?.text;
  }

  state(name: string): UnitState {
    return this.states.get(name) ?? this.fresh(name);
  }

  private fresh(name: string): Running {
    const state: Running = { active: 'inactive', since: this.machine.now, pid: 0, ended: null, result: 'success', restarts: 0, program: null, restartAt: null, stopping: false, starts: [] };
    this.states.set(name, state);
    return state;
  }

  isEnabled(name: string): boolean {
    const { fs } = this.machine.host;
    return fs.exists(this.link(name));
  }

  private link(name: string): string {
    return `/etc/systemd/system/${this.get(name)?.wantedBy ?? 'multi-user.target'}.wants/${name}.service`;
  }

  /** Returns the path of the link, or null when the unit has no `[Install]` section. */
  enable(name: string): string | null {
    const unit = this.get(name);
    if (!unit?.wantedBy) return null;
    const path = this.link(name);
    this.machine.host.fs.seed({ [path]: { content: `link to ${unit.files[0]}\n`, mode: 0o777, mtime: this.machine.now } });
    return path;
  }

  disable(name: string): void {
    const { fs } = this.machine.host;
    if (fs.exists(this.link(name))) fs.remove(this.link(name), { name: 'root', uid: 0, groups: [] });
  }

  private note(name: string, text: string, level = 6): void {
    this.machine.record({ at: this.machine.now, unit: name, ident: 'systemd', pid: 1, text, level });
  }

  /** Starts a unit. The text says what is wrong, if it cannot even be tried. */
  start(name: string): string | null {
    const unit = this.get(name);
    if (!unit) return `Failed to start ${name}.service: Unit ${name}.service not found.`;
    const state = this.states.get(name) ?? this.fresh(name);
    if (state.active === 'active') return null;
    state.restarts = 0;
    state.starts = [];
    return this.run(unit, state);
  }

  private run(unit: Unit, state: Running): string | null {
    const { machine } = this;
    const { fs } = machine.host;
    const { name } = unit;
    const now = machine.now;
    const see = `See "systemctl status ${name}.service" and "journalctl -xeu ${name}.service" for details.`;
    state.restartAt = null;
    state.stopping = false;
    if (unit.exec.length === 0) return `Failed to start ${name}.service: Unit ${name}.service has a bad unit file setting.\n${see}`;
    state.starts = [...state.starts.filter((at) => now - at < 10_000), now];
    const environment: Record<string, string> = { ...unit.environment };
    for (const file of unit.environmentFiles) {
      if (fs.exists(file.path)) Object.assign(environment, parseEnv(fs.read(file.path)));
      else if (!file.optional) {
        Object.assign(state, { active: 'failed', since: now, pid: 0, result: 'resources', ended: null });
        this.note(name, `${name}.service: Failed to load environment files: No such file or directory`, 4);
        this.note(name, `${name}.service: Failed with result 'resources'.`, 4);
        return `Job for ${name}.service failed because of unavailable resources or another system error.\n${see}`;
      }
    }
    const argv = unit.exec.flatMap((word) => {
      if (/^\$\w+$/.test(word)) return wordsOf(environment[word.slice(1)] ?? '');
      return [word.replace(/\$\{(\w+)\}/g, (_, key: string) => environment[key] ?? '')];
    });
    const program = argv[0].startsWith('/') ? argv[0] : ['/usr/local/bin', '/usr/bin', '/bin', '/usr/sbin'].map((dir) => `${dir}/${argv[0]}`).find((path) => fs.exists(path));
    this.note(name, `Started ${name}.service - ${unit.description}.`);
    const account = accountOf(machine.host, unit.user);
    if (!account) return this.stumble(unit, state, `${name}.service: Failed to determine user credentials: No such process`, 217, 'USER');
    if (!program || !fs.exists(program)) return this.stumble(unit, state, `${name}.service: Unable to locate executable '${argv[0]}': No such file or directory`, 203, 'EXEC');
    if (unit.cwd !== '/' && !fs.exists(unit.cwd)) return this.stumble(unit, state, `${name}.service: Changing to the requested working directory failed: No such file or directory`, 200, 'CHDIR');

    const ident = basename(argv[0]);
    let ended: number | null = null;
    const started = launch(machine, this.launchers, argv, {
      user: unit.user,
      env: environment,
      cwd: unit.cwd,
      tty: '?',
      command: argv.join(' '),
      sink: (pid) => machine.journalSink(name, ident, pid),
      cards: visibleCards(machine, environment),
      resolve: (path) => resolvePath(unit.cwd, path),
      hub: hubDir(account.home, environment),
      onExit: (code) => {
        ended = code;
        if (state.active === 'active') this.exited(unit, state, code);
      },
    });
    if (!started || failed(started)) {
      const pid = (machine.host.nextPid += 7);
      const text = started ? started.error : `${argv[0]}: this program does nothing in the lab`;
      machine.record({ at: now, unit: name, ident, pid, text, level: 3 });
      Object.assign(state, { pid, active: 'active', since: now });
      this.exited(unit, state, started ? started.code : 1);
      return null;
    }
    Object.assign(state, { active: 'active', since: now, pid: started.pid, program: started, result: 'success' });
    if (ended !== null) this.exited(unit, state, ended);
    return null;
  }

  private stumble(unit: Unit, state: Running, text: string, status: number, label: string): string | null {
    this.note(unit.name, text, 3);
    Object.assign(state, { pid: (this.machine.host.nextPid += 7), active: 'active', since: this.machine.now });
    this.exited(unit, state, status, label);
    return null;
  }

  private exited(unit: Unit, state: Running, code: number, label?: string): void {
    const { name } = unit;
    const { now } = this.machine;
    const killed = code === 137 ? '9/KILL' : null;
    const clean = code === 0 || code === 143 || code === 130;
    const reason = killed ? `code=killed, status=${killed}` : `code=exited, status=${code}/${label ?? (code === 0 ? 'SUCCESS' : code === 2 ? 'INVALIDARGUMENT' : 'FAILURE')}`;
    Object.assign(state, { program: null, ended: reason, since: now });
    if (clean || state.stopping) this.note(name, `${name}.service: Deactivated successfully.`);
    else {
      this.note(name, `${name}.service: Main process exited, ${reason}`, 5);
      this.note(name, `${name}.service: Failed with result '${killed ? 'signal' : 'exit-code'}'.`, 4);
    }
    state.result = clean || state.stopping ? 'success' : killed ? 'signal' : 'exit-code';
    const again = !state.stopping && (unit.restart === 'always' || (unit.restart === 'on-failure' && !clean));
    if (!again) {
      state.active = clean || state.stopping ? 'inactive' : 'failed';
      return;
    }
    state.active = 'activating';
    state.restartAt = now + unit.restartMs;
  }

  stop(name: string): string | null {
    const unit = this.get(name);
    if (!unit) return `Failed to stop ${name}.service: Unit ${name}.service not loaded.`;
    const state = this.states.get(name) ?? this.fresh(name);
    state.restartAt = null;
    if (state.program) {
      state.stopping = true;
      this.note(name, `Stopping ${name}.service - ${unit.description}...`);
      state.program.signal('TERM');
      // systemctl waits until the service is down.
      for (let i = 0; i < 20 && state.program; i++) this.machine.session.advance(500);
      this.note(name, `Stopped ${name}.service - ${unit.description}.`);
    }
    if (state.active !== 'failed') state.active = 'inactive';
    return null;
  }

  restart(name: string): string | null {
    const unit = this.get(name);
    if (!unit) return `Failed to restart ${name}.service: Unit ${name}.service not found.`;
    this.stop(name);
    return this.start(name);
  }

  resetFailed(name: string): void {
    const state = this.states.get(name);
    if (state?.active === 'failed') state.active = 'inactive';
  }

  tick(now: number): void {
    for (const [name, state] of this.states) {
      if (state.restartAt === null || state.restartAt > now) continue;
      const unit = this.get(name);
      if (!unit) continue;
      if (state.starts.filter((at) => now - at < 10_000).length >= 5) {
        Object.assign(state, { restartAt: null, active: 'failed', result: 'exit-code' });
        this.note(name, `${name}.service: Start request repeated too quickly.`, 4);
        this.note(name, `Failed to start ${name}.service - ${unit.description}.`, 3);
        continue;
      }
      state.restarts++;
      this.note(name, `${name}.service: Scheduled restart job, restart counter is at ${state.restarts}.`);
      this.run(unit, state);
    }
  }
}

/** `CUDA_VISIBLE_DEVICES` hides cards and changes their order. A number that does not exist hides everything after it. */
export function visibleCards(machine: Machine, env: Readonly<Record<string, string>>): number[] {
  const all = machine.cards.map((_, index) => index);
  const text = env.CUDA_VISIBLE_DEVICES;
  if (text === undefined) return all;
  const cards: number[] = [];
  for (const part of text.split(',').filter((entry) => entry.trim() !== '')) {
    const card = Number(part);
    if (!all.includes(card)) break;
    cards.push(card);
  }
  return cards;
}
