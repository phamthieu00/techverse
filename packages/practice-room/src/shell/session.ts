import { L, type LocalizedText } from '@techverse/i18n';
import { basename, dirname, FsError, resolvePath, type Identity } from './fs';
import { commandsOf, globToRegExp, isUnfinished, loopOf, parseLine, ShellSyntaxError, type Loop, type Redirect, type SimpleCommand, type Word } from './parse';
import { accountOf, appendLog, clock, identityOf, programName, type Host, type World } from './world';

/**
 * One sitting at the terminal: a stack of shells (your own machine at the
 * bottom, every ssh or root shell on top of it), the transcript, and whatever
 * the running program is waiting for. All input goes through `send`, so a
 * session can be rebuilt by replaying what was typed.
 */
export type InputEvent =
  | { kind: 'line'; text: string }
  /** Closes the editor and keeps the text. */
  | { kind: 'save'; text: string }
  /** Closes the editor without saving, or Ctrl+C at a prompt. */
  | { kind: 'cancel' };

export interface Line {
  id: number;
  kind: 'command' | 'out' | 'err' | 'note';
  /** The prompt in front of a command. */
  prompt?: string;
  text: string | LocalizedText;
}

/** A program that reads its own lines, such as `redis-cli` or `psql`, until it is told to quit. */
export interface Interactive {
  prompt: string;
  /** Returns the answer, or `null` to leave the program. */
  line(text: string): Result | null;
}

export interface Frame {
  host: Host;
  user: string;
  cwd: string;
  via: 'local' | 'ssh' | 'sudo' | 'su' | 'program';
  program?: Interactive;
  /** Runs when the learner leaves. What it returns is printed. */
  onLeave?: () => string;
}

export interface Editor {
  path: string;
  text: string;
  host: Host;
  user: string;
  isNew: boolean;
  readOnly: boolean;
  /** Runs before the text is kept. What it returns is shown, and the editor stays open. */
  validate?: (text: string) => string | null;
  /** Takes the text instead of a file, as `kubectl edit` does. */
  submit?: (text: string) => Result;
  message?: string;
}

export type Effect =
  | { type: 'push'; frame: Frame }
  | { type: 'ask'; prompt: string; secret: boolean; then: (answer: string) => Result }
  | ({ type: 'edit'; path: string; user: string; text?: string } & Pick<Editor, 'validate' | 'submit'>)
  | { type: 'exit' }
  | { type: 'clear' };

export interface Result {
  out?: string;
  err?: string;
  code?: number;
  /** How many bytes `out` stands for, when the lab writes less than the real program would. A file made from it shows this size. */
  weight?: number;
  /** A remark from the lab itself, in the learner's language. */
  note?: LocalizedText;
  effect?: Effect;
}

export interface Ctx {
  session: Session;
  world: World;
  host: Host;
  /** The user whose permissions apply. */
  user: string;
  /** Who started a SUID program. */
  caller?: string;
  cwd: string;
  stdin: string | null;
  /** Attached to the terminal: may ask questions, open an editor or start a shell. */
  tty: boolean;
  depth: number;
}

export type Command = (ctx: Ctx, args: string[], name: string) => Result;

const PATH = ['/usr/local/sbin', '/usr/local/bin', '/usr/sbin', '/usr/bin', '/bin'];
const COMMAND_TIME = 4000;
const MAX_LINES = 600;
const KEYWORDS = new Set(['for', 'while', 'until', 'if', 'case', 'select', 'function']);

export const who = (ctx: Pick<Ctx, 'host' | 'user'>): Identity => identityOf(ctx.host, ctx.user);

interface Chunk {
  kind: 'out' | 'err' | 'note';
  text: string | LocalizedText;
}

export interface SessionOptions {
  world: World;
  /** Where the learner sits. */
  host: Host;
  user: string;
  /** Programs that exist as files on the hosts, by name. */
  programs: Readonly<Record<string, Command>>;
  /** Part of the shell itself. */
  builtins: Readonly<Record<string, Command>>;
  /** Commands of one lab. They work on every host and win over everything else. */
  extra?: Readonly<Record<string, Command>>;
  /** Candidates for the last word of a line, e.g. names of pods. `null` leaves it to the file system. */
  suggest?: (frame: Frame, words: readonly string[], last: string) => string[] | null;
}

export class Session {
  readonly world: World;
  readonly extra: ReadonlyMap<string, Command>;
  private readonly options: SessionOptions;
  frames: Frame[];
  lines: Line[] = [];
  editor: Editor | null = null;
  history: string[] = [];
  private asking: Extract<Effect, { type: 'ask' }> | null = null;
  /** The lines so far of a command that goes on. */
  private started: string | null = null;
  private nextLine = 1;
  private lastCode = 0;
  /** Shell variables, for each account on each host. */
  private readonly variables = new Map<string, Record<string, string>>();

  constructor(options: SessionOptions) {
    const { world, host, user } = options;
    this.options = options;
    this.world = world;
    this.extra = new Map(Object.entries(options.extra ?? {}));
    this.frames = [{ host, user, cwd: accountOf(host, user)?.home ?? '/', via: 'local' }];
  }

  get frame(): Frame {
    return this.frames[this.frames.length - 1];
  }

  /** What stands in front of the cursor, and whether typing is hidden. */
  get prompt(): { text: string; secret: boolean; asking: boolean } {
    if (this.asking) return { text: this.asking.prompt, secret: this.asking.secret, asking: true };
    const { frame } = this;
    if (this.started !== null) return { text: '> ', secret: false, asking: false };
    if (frame.program) return { text: frame.program.prompt, secret: false, asking: false };
    const home = accountOf(frame.host, frame.user)?.home;
    const cwd = home && home !== '/' && (frame.cwd === home || frame.cwd.startsWith(`${home}/`)) ? `~${frame.cwd.slice(home.length)}` : frame.cwd;
    return { text: `${frame.user}@${frame.host.name}:${cwd}${accountOf(frame.host, frame.user)?.uid === 0 ? '#' : '$'} `, secret: false, asking: false };
  }

  send(event: InputEvent): void {
    if (this.editor) {
      if (event.kind === 'save') this.saveEditor(event.text);
      else if (event.kind === 'cancel') this.editor = null;
    } else if (event.kind === 'cancel') {
      this.print('command', '^C', this.prompt.text);
      this.asking = null;
      this.started = null;
    } else if (event.kind === 'line') {
      this.submit(event.text);
    }
    this.advance(COMMAND_TIME);
    if (this.lines.length > MAX_LINES) this.lines = this.lines.slice(-MAX_LINES);
  }

  /** Puts a remark of the lab on the screen, for something that happens without being asked for. */
  tell(note: LocalizedText): void {
    this.print('note', note);
  }

  private print(kind: Line['kind'], text: string | LocalizedText, prompt?: string): void {
    const body = typeof text === 'string' ? text.replace(/\n$/, '') : text;
    if (body === '' && kind !== 'command' && text !== '\n') return;
    this.lines.push({ id: this.nextLine++, kind, text: body, ...(prompt !== undefined ? { prompt } : {}) });
  }

  private submit(text: string): void {
    const { prompt } = this;
    this.print('command', prompt.secret ? '' : text, prompt.text);
    if (this.asking) {
      const { then } = this.asking;
      this.asking = null;
      this.settle(then(text));
      return;
    }
    const whole = this.started === null ? text : `${this.started}\n${text}`;
    if (!this.frame.program && isUnfinished(whole)) {
      this.started = whole;
      return;
    }
    this.started = null;
    const line = whole.trim();
    if (line === '') return;
    // A here-document does not fit on the one line of the prompt.
    this.history.push(line.replace(/\\\n\s*/g, '').split('\n')[0]);
    if (this.frame.program) {
      const result = this.frame.program.line(line);
      if (result) this.settle(result);
      else this.frames.pop();
      return;
    }

    const ctx: Ctx = { session: this, world: this.world, host: this.frame.host, user: this.frame.user, cwd: this.frame.cwd, stdin: null, tty: true, depth: 0 };
    const frame = this.frame;
    const { chunks, effect } = this.runLine(ctx, line);
    frame.cwd = ctx.cwd;
    for (const chunk of chunks) this.print(chunk.kind, chunk.text);
    if (effect) this.apply(effect);
  }

  /** Prints a result and performs its effect. */
  private settle(result: Result): void {
    if (result.out) this.print('out', result.out);
    if (result.err) this.print('err', result.err);
    if (result.note) this.print('note', result.note);
    this.lastCode = result.code ?? 0;
    if (result.effect) this.apply(result.effect);
  }

  private apply(effect: Effect): void {
    switch (effect.type) {
      case 'push':
        this.frames.push(effect.frame);
        break;
      case 'ask':
        this.asking = effect;
        break;
      case 'clear':
        this.lines = [];
        break;
      case 'exit':
        this.leave();
        break;
      case 'edit':
        this.openEditor(effect);
        break;
    }
  }

  private leave(): void {
    if (this.frames.length === 1) return;
    const frame = this.frames.pop();
    if (frame?.via !== 'ssh') {
      this.print('out', 'exit');
      this.print('out', frame?.onLeave?.() ?? '');
      return;
    }
    const index = frame.host.logins.findIndex((login) => login.user === frame.user && login.from === this.frame.host.ip);
    if (index >= 0) frame.host.logins.splice(index, 1);
    this.print('out', `logout\nConnection to ${frame.host.ip} closed.`);
  }

  private openEditor({ path, user, text, validate, submit }: Extract<Effect, { type: 'edit' }>): void {
    const { host } = this.frame;
    const hooks = { ...(validate ? { validate } : {}), ...(submit ? { submit } : {}) };
    if (submit) {
      this.editor = { path, host, user, text: text ?? '', isNew: false, readOnly: false, ...hooks };
      return;
    }
    const identity = identityOf(host, user);
    try {
      const isNew = !host.fs.exists(path, identity);
      if (isNew && !host.fs.exists(dirname(path), identity)) throw new FsError('ENOENT');
      this.editor = {
        path,
        host,
        user,
        text: isNew ? '' : host.fs.read(path, identity),
        isNew,
        readOnly: isNew ? !host.fs.can(dirname(path), identity, 'write') : !host.fs.can(path, identity, 'write'),
        ...hooks,
      };
    } catch (error) {
      this.print('err', `nano: ${path}: ${(error as Error).message}`);
    }
  }

  private saveEditor(text: string): void {
    const { editor } = this;
    if (!editor) return;
    const problem = editor.validate?.(text) ?? null;
    if (problem !== null) {
      this.editor = { ...editor, text, message: problem };
      return;
    }
    if (editor.submit) {
      this.editor = null;
      this.settle(editor.submit(text));
      return;
    }
    try {
      editor.host.fs.write(editor.path, text, identityOf(editor.host, editor.user), this.world.now);
      this.editor = null;
    } catch (error) {
      this.editor = { ...editor, text, message: `[ Error writing ${editor.path}: ${(error as Error).message} ]` };
    }
  }

  // --- Running commands --------------------------------------------------------

  /** The output of `$(command)`, without its last newlines. */
  private substitute(ctx: Ctx, command: string, chunks: Chunk[]): string {
    if (ctx.depth > 12) return '';
    const result = this.runLine({ ...ctx, stdin: null, tty: false, depth: ctx.depth + 1 }, command);
    chunks.push(...result.chunks.filter((chunk) => chunk.kind !== 'out'));
    return result.chunks
      .flatMap((chunk) => (chunk.kind === 'out' && typeof chunk.text === 'string' ? [chunk.text] : []))
      .join('')
      .replace(/\n+$/, '');
  }

  private expand(ctx: Ctx, word: Word, chunks: Chunk[]): string[] {
    // On its own and unquoted, the output becomes as many words as it has.
    if (word.length === 1 && word[0].quote === 'none' && word[0].command !== undefined) return this.substitute(ctx, word[0].command, chunks).split(/\s+/).filter(Boolean);
    const account = accountOf(ctx.host, ctx.user);
    const variables: Record<string, string> = { USER: ctx.user, HOME: account?.home ?? '/', PWD: ctx.cwd, HOSTNAME: ctx.host.name, SHELL: account?.shell ?? '', PATH: PATH.join(':'), ...ctx.host.env, ...this.variables.get(`${ctx.host.id}:${ctx.user}`) };
    let isGlob = false;
    const text = word
      .map((part, index) => {
        if (part.command !== undefined) return this.substitute(ctx, part.command, chunks);
        if (part.quote === 'single') return part.text;
        let value = part.text.replace(/\$(\?|\w+|\{\w+\})/g, (_, name: string) => (name === '?' ? String(this.lastCode) : (variables[name.replace(/[{}]/g, '')] ?? '')));
        if (part.quote === 'none') {
          if (index === 0) value = value.replace(/^~(?=\/|$)/, variables.HOME);
          if (/[*?[]/.test(value)) isGlob = true;
        }
        return value;
      })
      .join('');
    if (!isGlob || !/[*?[]/.test(basename(text))) return [text];
    const dir = text.includes('/') ? text.slice(0, text.lastIndexOf('/') + 1) : '';
    const pattern = globToRegExp(text.slice(dir.length));
    try {
      const names = ctx.host.fs.list(resolvePath(ctx.cwd, dir || '.'), who(ctx)).map(([name]) => name);
      const matches = names.filter((name) => pattern.test(name) && (!name.startsWith('.') || text.slice(dir.length).startsWith('.')));
      return matches.length > 0 ? matches.map((name) => dir + name) : [text];
    } catch {
      return [text];
    }
  }

  private runLoop(ctx: Ctx, { name, list, body, rest, join }: Loop): { chunks: Chunk[]; code: number; effect?: Effect } {
    const chunks: Chunk[] = [];
    const key = `${ctx.host.id}:${ctx.user}`;
    const words = list === '' ? [] : parseLine(list)[0].commands[0].words.flatMap((word) => this.expand(ctx, word, chunks));
    this.lastCode = 0;
    for (const value of words) {
      this.variables.set(key, { ...this.variables.get(key), [name]: value });
      for (const line of commandsOf(body)) if (line.trim() !== '') chunks.push(...this.runLine({ ...ctx, depth: ctx.depth + 1 }, line).chunks);
    }
    if (rest === '' || (join === '&&' && this.lastCode !== 0)) return { chunks, code: this.lastCode };
    if (join !== '|') {
      const next = this.runLine(ctx, rest);
      return { ...next, chunks: [...chunks, ...next.chunks] };
    }
    const stdin = chunks.flatMap((chunk) => (chunk.kind === 'out' ? [chunk.text] : [])).join('');
    const next = this.runLine({ ...ctx, stdin }, rest);
    return { ...next, chunks: [...chunks.filter((chunk) => chunk.kind !== 'out'), ...next.chunks] };
  }

  /** Runs a whole line: lists, pipes and redirections. */
  runLine(ctx: Ctx, line: string): { chunks: Chunk[]; code: number; effect?: Effect } {
    const chunks: Chunk[] = [];
    const loop = loopOf(line);
    let pipelines;
    try {
      if (loop) return this.runLoop(ctx, loop);
      pipelines = parseLine(line);
    } catch (error) {
      if (!(error instanceof ShellSyntaxError)) throw error;
      this.lastCode = 2;
      return { chunks: [{ kind: 'err', text: `bash: ${error.message}` }], code: 2 };
    }
    // Better to say so than to answer "for: command not found".
    const startsWithKeyword = pipelines.some(({ commands: [{ words }] }) => words[0]?.length === 1 && words[0][0].quote === 'none' && KEYWORDS.has(words[0][0].text));
    if (startsWithKeyword) {
      this.lastCode = 2;
      const note = L('The only loop this shell knows is `for x in a b; do …; done`, and it has no conditions. Type the commands one after the other, or join them with ; and &&.', 'Shell này chỉ biết một loại vòng lặp là `for x in a b; do …; done`, và không có câu điều kiện. Hãy gõ lần lượt từng lệnh, hoặc nối chúng bằng ; và &&.');
      return { chunks: [{ kind: 'note', text: note }], code: 2 };
    }
    for (const pipeline of pipelines) {
      if ((pipeline.join === '&&' && this.lastCode !== 0) || (pipeline.join === '||' && this.lastCode === 0)) continue;
      let stdin: string | null = ctx.stdin;
      for (const [index, command] of pipeline.commands.entries()) {
        const last = index === pipeline.commands.length - 1;
        const child: Ctx = pipeline.commands.length === 1 ? ctx : { ...ctx };
        const { result, out, late } = this.runSimple(child, command, index === 0 ? ctx.stdin : stdin, last, chunks);
        stdin = out;
        this.lastCode = result.code ?? 0;
        if (last) {
          if (out) chunks.push({ kind: 'out', text: out });
          if (late) chunks.push({ kind: 'err', text: late });
          if (result.note) chunks.push({ kind: 'note', text: result.note });
          if (result.effect) return { chunks, code: this.lastCode, effect: result.effect };
        }
      }
    }
    return { chunks, code: this.lastCode };
  }

  private runSimple(ctx: Ctx, command: SimpleCommand, stdin: string | null, last: boolean, chunks: Chunk[]): { result: Result; out: string; late?: string } {
    const argv = command.words.flatMap((word) => this.expand(ctx, word, chunks));
    const error = (message: string) => chunks.push({ kind: 'err', text: `bash: ${message}` });
    const open = (redirect: Redirect): string | null => {
      const path = redirect.target ? this.expand(ctx, redirect.target, chunks)[0] : '';
      if (path === '/dev/null') return path;
      const full = resolvePath(ctx.cwd, path);
      try {
        ctx.host.fs.write(full, '', who(ctx), this.world.now, redirect.append);
        return full;
      } catch (cause) {
        error(`${path}: ${(cause as Error).message}`);
        return null;
      }
    };

    let input = stdin;
    let outFile: string | undefined;
    let errFile: string | undefined;
    let mergeErrors = false;
    for (const redirect of command.redirects) {
      if (redirect.body) {
        input = redirect.body.map((part) => (part.quote === 'single' ? part.text : this.expand(ctx, [{ ...part, quote: 'double' }], chunks)[0])).join('');
        continue;
      }
      if (redirect.stream === 'in') {
        try {
          input = ctx.host.fs.read(resolvePath(ctx.cwd, redirect.target ? this.expand(ctx, redirect.target, chunks)[0] : ''), who(ctx));
        } catch (cause) {
          error((cause as Error).message);
          return { result: { code: 1 }, out: '' };
        }
        continue;
      }
      if (!redirect.target) {
        mergeErrors = true;
        continue;
      }
      const path = open(redirect);
      if (path === null) return { result: { code: 1 }, out: '' };
      if (redirect.stream !== 'err') outFile = path;
      if (redirect.stream !== 'out') errFile = path;
    }

    const savedStdin = ctx.stdin;
    const savedTty = ctx.tty;
    ctx.stdin = input;
    ctx.tty = last && ctx.tty && outFile === undefined;
    const result = this.exec(ctx, argv);
    ctx.stdin = savedStdin;
    ctx.tty = savedTty;

    let out = result.out ?? '';
    let err = result.err ?? '';
    if (mergeErrors) [out, err] = [err + out, ''];
    const store = (path: string, text: string) => path !== '/dev/null' && ctx.host.fs.write(path, text, who(ctx), this.world.now, true);
    if (errFile !== undefined) {
      store(errFile, err);
      err = '';
    }
    if (outFile !== undefined) {
      store(outFile, out);
      if (result.weight !== undefined && outFile !== '/dev/null') ctx.host.fs.weigh(outFile, result.weight);
      out = '';
    }
    // A program that fails says why at the end; remarks of one that works come first.
    if (err && out && last && result.code) return { result, out, late: err };
    if (err) chunks.push({ kind: 'err', text: err });
    return { result, out };
  }

  /** Where the shell finds a program, as an absolute path. */
  locate(ctx: Ctx, name: string): string | null {
    if (name.includes('/')) return resolvePath(ctx.cwd, name);
    return PATH.map((dir) => `${dir}/${name}`).find((path) => ctx.host.fs.exists(path)) ?? null;
  }

  /** Runs one program with its arguments. */
  exec(ctx: Ctx, argv: string[]): Result {
    const assigned = argv.findIndex((word) => !/^[A-Za-z_]\w*=/.test(word));
    if (assigned !== 0) {
      if (assigned > 0) return this.exec(ctx, argv.slice(assigned));
      const key = `${ctx.host.id}:${ctx.user}`;
      this.variables.set(key, { ...this.variables.get(key), ...Object.fromEntries(argv.map((word) => [word.slice(0, word.indexOf('=')), word.slice(word.indexOf('=') + 1)])) });
      return {};
    }
    const [name, ...args] = argv;
    if (ctx.depth > 12) return { err: 'bash: too many nested commands\n', code: 126 };
    const builtin = this.extra.get(name) ?? this.options.builtins[name];
    if (builtin) return builtin(ctx, args, name);

    const path = this.locate(ctx, name);
    if (!path) return { err: `${name}: command not found\n`, code: 127 };
    const identity = who(ctx);
    try {
      const node = ctx.host.fs.stat(path, identity);
      if (node.type === 'dir') return { err: `bash: ${name}: Is a directory\n`, code: 126 };
      if (!ctx.host.fs.can(path, identity, 'execute')) return { err: `bash: ${name}: Permission denied\n`, code: 126 };
      const suid = (node.mode & 0o4000) !== 0 && node.owner !== ctx.user;
      const program = programName(node.content);
      if (program === null) return this.runScript({ ...ctx, tty: false, depth: ctx.depth + 1 }, ctx.host.fs.read(path, identity));
      const command = this.options.programs[program];
      if (!command) return { err: `${name}: not available in this lab\n`, code: 127 };
      return command(suid ? { ...ctx, user: node.owner, caller: ctx.user } : ctx, args, name);
    } catch (error) {
      return { err: `bash: ${name}: ${(error as Error).message}\n`, code: error instanceof FsError && error.code === 'EACCES' ? 126 : 127 };
    }
  }

  /** Runs a shell script line by line and collects its output. */
  runScript(ctx: Ctx, text: string): Result {
    let out = '';
    let err = '';
    let code = 0;
    for (const line of commandsOf(text)) {
      if (line.trim() === '' || line.trim().startsWith('#')) continue;
      if (/^\s*set\s+-/.test(line)) continue;
      const result = this.runLine(ctx, line);
      code = result.code;
      for (const chunk of result.chunks) {
        if (typeof chunk.text !== 'string') continue;
        if (chunk.kind === 'err') err += chunk.text.replace(/\n?$/, '\n');
        else out += chunk.text.replace(/\n?$/, '\n');
      }
    }
    return { out, err, code };
  }

  /** Runs a command line as another user, on this or another machine, and returns its output. */
  runAs(host: Host, user: string, line: string, depth = 1): Result {
    return this.runScript({ session: this, world: this.world, host, user, cwd: accountOf(host, user)?.home ?? '/', stdin: null, tty: false, depth }, line);
  }

  // --- Time ------------------------------------------------------------------------

  /** Moves the clock and runs every cron job that came due on the way. */
  advance(ms: number): void {
    const until = this.world.now + ms;
    for (;;) {
      const next = (Math.floor(this.world.now / 60_000) + 1) * 60_000;
      if (next > until) break;
      this.world.now = next;
      for (const host of this.world.hosts.values()) this.runCron(host);
    }
    this.world.now = until;
    this.world.onAdvance?.(until);
  }

  private runCron(host: Host): void {
    const date = new Date(this.world.now);
    const due = (field: string, value: number) => field === '*' || (field.startsWith('*/') ? value % Number(field.slice(2)) === 0 : field.split(',').map(Number).includes(value));
    for (const [, node] of host.fs.list('/etc/cron.d')) {
      if (node.type !== 'file' || node.owner !== 'root') continue;
      for (const line of node.content.split('\n')) {
        const match = /^\s*([\d*/,]+)\s+([\d*/,]+)\s+\S+\s+\S+\s+\S+\s+(\w[\w-]*)\s+(.+)$/.exec(line);
        if (!match || !due(match[1], date.getUTCMinutes()) || !due(match[2], date.getUTCHours()) || !accountOf(host, match[3])) continue;
        host.nextPid += 3;
        appendLog(this.world, host, '/var/log/syslog', `${clock.syslog(this.world.now)} ${host.name} CRON[${host.nextPid}]: (${match[3]}) CMD (${match[4]})`);
        this.world.facts.add(`cron:${host.id}`);
        this.runAs(host, match[3], match[4]);
      }
    }
  }

  // --- Tab completion ----------------------------------------------------------------

  /** Completes the last word. Returns the new line, and the candidates when there are several. */
  complete(line: string): { line: string; options: string[] } {
    if (this.asking || this.frame.program || this.started !== null) return { line, options: [] };
    const { host, user, cwd } = this.frame;
    const start = Math.max(line.lastIndexOf(' '), line.lastIndexOf('|'), line.lastIndexOf(';')) + 1;
    const word = line.slice(start);
    const before = line.slice(0, start).trim();
    const first = before === '' || /(^|[|;]|&&|\bsudo)$/.test(before);
    let options: string[];
    const suggested = first ? null : (this.options.suggest?.(this.frame, line.slice(0, start).split(/&&|[|;]/).at(-1)?.trim().split(/\s+/) ?? [], word) ?? null);
    if (suggested) options = suggested.filter((name) => name.startsWith(word));
    else if (first && !word.includes('/')) {
      const programs = PATH.flatMap((dir) => (host.fs.exists(dir) ? host.fs.list(dir).map(([name]) => name) : []));
      options = [...new Set([...programs, ...Object.keys(this.options.builtins), ...this.extra.keys()])].filter((name) => name.startsWith(word));
    } else {
      const slash = word.lastIndexOf('/') + 1;
      const typed = word.slice(0, slash);
      const home = accountOf(host, user)?.home ?? '/';
      try {
        const entries = host.fs.list(resolvePath(cwd, typed.replace(/^~/, home) || '.'), identityOf(host, user));
        options = entries
          .filter(([name]) => name.startsWith(word.slice(slash)) && (!name.startsWith('.') || word.slice(slash).startsWith('.')))
          .map(([name, node]) => `${typed}${name}${node.type === 'dir' ? '/' : ''}`);
      } catch {
        options = [];
      }
      if (typed === '' && word.length > 1) {
        const hosts = [...this.world.hosts.values()].filter((entry) => entry !== host).flatMap((entry) => [entry.fqdn, entry.ip]);
        options.push(...hosts.filter((name) => name.startsWith(word)));
      }
    }
    options.sort();
    if (options.length === 0) return { line, options };
    let shared = options[0];
    for (const option of options) while (!option.startsWith(shared)) shared = shared.slice(0, -1);
    const done = options.length === 1;
    return { line: line.slice(0, start) + shared + (done && !/[/=]$/.test(shared) ? ' ' : ''), options: done ? [] : options };
  }
}
