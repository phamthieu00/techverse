import { basename, dirname, modeString, resolvePath, sizeOf, type FsNode } from '../fs';
import { md5 } from '../md5';
import { basicToRegExp, globToRegExp } from '../parse';
import type { Command, Ctx, Result } from '../session';
import { accountOf, clock, identityOf } from '../world';

/** Files and text: the everyday half of the shell. */

export const identity = (ctx: Ctx) => identityOf(ctx.host, ctx.user);
export const pathOf = (ctx: Ctx, path: string): string => resolvePath(ctx.cwd, path);
export const failure = (message: string, code = 1): Result => ({ err: `${message}\n`, code });
export const reasonOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));

export interface Flags {
  has(...names: string[]): boolean;
  value(...names: string[]): string | undefined;
  rest: string[];
}

/** Splits options from operands. `valued` lists the options that take a value, e.g. `['n', 'wordlist']`. */
export function flags(args: readonly string[], valued: readonly string[] = [], words = false): Flags {
  const found = new Map<string, string>();
  const rest: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === '--') {
      rest.push(...args.slice(i + 1));
      break;
    }
    const long = arg.startsWith('--') || (words && /^-\w\w/.test(arg));
    if (long) {
      const [name, value] = arg.replace(/^--?/, '').split(/=(.*)/s);
      if (value !== undefined) found.set(name, value);
      else if (valued.includes(name)) found.set(name, args[++i] ?? '');
      else found.set(name, '');
    } else if (arg.length > 1 && arg.startsWith('-')) {
      for (let j = 1; j < arg.length; j++) {
        if (valued.includes(arg[j])) {
          found.set(arg[j], arg.slice(j + 1) || (args[++i] ?? ''));
          break;
        }
        found.set(arg[j], '');
      }
    } else rest.push(arg);
  }
  return {
    has: (...names) => names.some((name) => found.has(name)),
    value: (...names) => names.map((name) => found.get(name)).find((value) => value !== undefined),
    rest,
  };
}

/** Reads a file for the learner and remembers that it was read. */
export function readFile(ctx: Ctx, path: string): string {
  const full = pathOf(ctx, path);
  const text = ctx.host.fs.read(full, identity(ctx));
  ctx.world.facts.add(`read:${ctx.host.id}:${full}`);
  return text;
}

/** The text a filter works on: the named files, or what came through the pipe. */
function inputs(ctx: Ctx, name: string, files: readonly string[]): { parts: { name: string; text: string }[]; err: string } {
  if (files.length === 0) return { parts: [{ name: '-', text: ctx.stdin ?? '' }], err: '' };
  let err = '';
  const parts = files.flatMap((file) => {
    try {
      return [{ name: file, text: file === '-' ? (ctx.stdin ?? '') : readFile(ctx, file) }];
    } catch (error) {
      err += `${name}: ${file}: ${reasonOf(error)}\n`;
      return [];
    }
  });
  return { parts, err };
}

export const linesOf = (text: string): string[] => (text === '' ? [] : text.replace(/\n$/, '').split('\n'));
export const joined = (lines: readonly string[]): string => (lines.length === 0 ? '' : `${lines.join('\n')}\n`);

/** A filter over all input lines. */
const filter =
  (transform: (lines: string[], options: Flags) => string[] | Result, valued: string[] = []): Command =>
  (ctx, args, name) => {
    const options = flags(args, valued);
    const { parts, err } = inputs(ctx, name, options.rest);
    const result = transform(parts.flatMap((part) => linesOf(part.text)), options);
    if (!Array.isArray(result)) return result;
    return { out: joined(result), err, code: err ? 1 : 0 };
  };

const cat: Command = (ctx, args, name) => {
  const options = flags(args);
  if (options.rest.length === 0 && ctx.stdin === null) return failure(`${name}: give it a file to print, for example: ${name} notes.txt`);
  const { parts, err } = inputs(ctx, name, options.rest);
  const text = parts.map((part) => part.text).join('');
  const out = options.has('n') ? joined(linesOf(text).map((line, index) => `${String(index + 1).padStart(6)}\t${line}`)) : text;
  return { out, err, code: err ? 1 : 0 };
};

const count = (fallback: number): ((options: Flags) => number) => (options) => Math.abs(Number(options.value('n') ?? fallback)) || 0;
/** `head -20` is short for `head -n 20`. */
const shortCount = (command: Command): Command => (ctx, args, name) => command(ctx, args.flatMap((arg) => (/^-\d+$/.test(arg) ? ['-n', arg.slice(1)] : [arg])), name);

const ls: Command = (ctx, args) => {
  const options = flags(args);
  const targets = options.rest.length > 0 ? options.rest : ['.'];
  let out = '';
  let err = '';
  const format = (entries: [string, FsNode][]): string => {
    if (!options.has('l')) return entries.length === 0 ? '' : `${entries.map(([name, node]) => (node.type === 'dir' ? `${name}/` : name)).join('  ')}\n`;
    const width = (pick: (node: FsNode) => string) => Math.max(0, ...entries.map(([, node]) => pick(node).length));
    const size = (node: FsNode) => String(node.type === 'dir' ? 4096 : sizeOf(node));
    const [owner, group, bytes] = [width((node) => node.owner), width((node) => node.group), width(size)];
    return joined(entries.map(([name, node]) => `${modeString(node)} ${node.type === 'dir' ? 2 : 1} ${node.owner.padEnd(owner)} ${node.group.padEnd(group)} ${size(node).padStart(bytes)} ${clock.listing(node.mtime)} ${name}`));
  };
  for (const target of targets) {
    try {
      const path = pathOf(ctx, target);
      const node = ctx.host.fs.stat(path, identity(ctx));
      if (node.type === 'file' || options.has('d')) {
        out += format([[target, node]]);
        continue;
      }
      let entries = ctx.host.fs.list(path, identity(ctx)).filter(([name]) => options.has('a', 'A') || !name.startsWith('.'));
      if (options.has('a')) entries = [['.', node], ['..', ctx.host.fs.stat(dirname(path))], ...entries];
      if (targets.length > 1) out += `${out ? '\n' : ''}${target}:\n`;
      if (options.has('l')) out += `total ${entries.reduce((sum, [, entry]) => sum + (entry.type === 'dir' ? 4 : 4 * Math.ceil(sizeOf(entry) / 4096)), 0)}\n`;
      out += format(entries);
    } catch (error) {
      err += `ls: cannot ${error instanceof Error && error.message === 'Permission denied' ? 'open directory' : 'access'} '${target}': ${reasonOf(error)}\n`;
    }
  }
  return { out, err, code: err ? 2 : 0 };
};

const grep: Command = (ctx, args) => {
  const options = flags(args, ['e', 'm', 'A', 'B', 'C']);
  const [pattern, ...files] = options.value('e') !== undefined ? [options.value('e') as string, ...options.rest] : options.rest;
  if (pattern === undefined) return failure('Usage: grep [OPTION]... PATTERNS [FILE]...', 2);
  let test: RegExp;
  try {
    const flag = options.has('i') ? 'gi' : 'g';
    const source = options.has('F') ? pattern.replace(/[.*+?^${}()|\\[\]]/g, '\\$&') : pattern;
    const expression = options.has('E', 'F', 'P') ? new RegExp(source, flag) : basicToRegExp(source, flag);
    test = options.has('w') ? new RegExp(`\\b(?:${expression.source})\\b`, flag) : expression;
  } catch {
    return failure(`grep: Invalid regular expression: ${pattern}`, 2);
  }

  const recursive = options.has('r', 'R');
  let err = '';
  const names = !recursive
    ? files
    : (files.length > 0 ? files : ['.']).flatMap((root) => {
        try {
          const base = pathOf(ctx, root);
          return [...ctx.host.fs.walk(base, identity(ctx))].filter(([, node]) => node.type === 'file').map(([path]) => (root.startsWith('/') ? path : `${root}${path.slice(base.length)}`));
        } catch (error) {
          err += `grep: ${root}: ${reasonOf(error)}\n`;
          return [];
        }
      });
  if (recursive && names.length === 0) return { err, code: 2 };
  const input = inputs(ctx, 'grep', names);
  err += input.err;
  const label = (recursive || names.length > 1) && !options.has('h');
  let total = 0;
  const out: string[] = [];
  for (const part of input.parts) {
    let matches = 0;
    const before = Number(options.value('B') ?? options.value('C') ?? 0);
    const after = Number(options.value('A') ?? options.value('C') ?? 0);
    const lines = linesOf(part.text);
    let printed = -1;
    lines.forEach((line, index) => {
      test.lastIndex = 0;
      if (test.test(line) === options.has('v')) return;
      matches++;
      if (options.has('c', 'l', 'q') || (options.value('m') !== undefined && matches > Number(options.value('m')))) return;
      const prefix = (at: number, mark: string) => `${label ? `${part.name}${mark}` : ''}${options.has('n') ? `${at + 1}${mark}` : ''}`;
      if (options.has('o')) {
        // matchAll starts where the last test stopped.
        test.lastIndex = 0;
        for (const match of line.matchAll(test)) out.push(prefix(index, ':') + match[0]);
        return;
      }
      for (let at = Math.max(printed + 1, index - before); at <= Math.min(lines.length - 1, index + after); at++) {
        out.push(prefix(at, at === index ? ':' : '-') + lines[at]);
        printed = at;
      }
    });
    total += matches;
    if (options.has('c')) out.push(`${label ? `${part.name}:` : ''}${matches}`);
    if (options.has('l') && matches > 0) out.push(part.name);
  }
  return { out: options.has('q') ? '' : joined(out), err, code: total > 0 ? 0 : err ? 2 : 1 };
};

const wc: Command = (ctx, args) => {
  const options = flags(args);
  const { parts, err } = inputs(ctx, 'wc', options.rest);
  const all = !options.has('l', 'w', 'c');
  const out = parts.map(({ name, text }) => {
    const numbers = [
      ...(all || options.has('l') ? [text.split('\n').length - 1] : []),
      ...(all || options.has('w') ? [text.split(/\s+/).filter(Boolean).length] : []),
      ...(all || options.has('c') ? [new TextEncoder().encode(text).length] : []),
    ];
    return `${numbers.map((value) => (numbers.length > 1 ? String(value).padStart(7) : String(value))).join(' ')}${name === '-' ? '' : ` ${name}`}`;
  });
  return { out: joined(out), err, code: err ? 1 : 0 };
};

const sort = filter((lines, options) => {
  const field = Number((options.value('k') ?? '').split(/[,.]/)[0]) || 0;
  const separator = options.value('t');
  const key = (line: string) => (field === 0 ? line : ((separator ? line.split(separator) : line.trim().split(/\s+/)).slice(field - 1).join(' ') ?? ''));
  const compare = (a: string, b: string) => {
    if (options.has('n')) {
      const difference = (parseFloat(key(a)) || 0) - (parseFloat(key(b)) || 0);
      if (difference !== 0) return difference;
    }
    return key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0;
  };
  const sorted = [...lines].sort(compare);
  if (options.has('r')) sorted.reverse();
  return options.has('u') ? sorted.filter((line, index) => index === 0 || line !== sorted[index - 1]) : sorted;
}, ['k', 't']);

const uniq = filter((lines, options) => {
  const runs: { line: string; times: number }[] = [];
  for (const line of lines) {
    const last = runs[runs.length - 1];
    if (last?.line === line) last.times++;
    else runs.push({ line, times: 1 });
  }
  return runs.filter((run) => !options.has('d') || run.times > 1).map((run) => (options.has('c') ? `${String(run.times).padStart(7)} ${run.line}` : run.line));
});

const cut = filter((lines, options) => {
  const wanted = options.value('f');
  if (!wanted) return failure('cut: you must specify a list of fields, for example: cut -d: -f1');
  const delimiter = options.value('d') ?? '\t';
  const picks = wanted.split(',').map((range) => {
    const [from, to] = range.includes('-') ? range.split('-') : [range, range];
    return [Number(from) || 1, to === '' ? Infinity : Number(to)];
  });
  return lines.map((line) => (line.includes(delimiter) ? line.split(delimiter).filter((_, index) => picks.some(([from, to]) => index + 1 >= from && index + 1 <= to)).join(delimiter) : line));
}, ['f', 'd']);

/** The two shapes of awk people really type: `{print $n, …}`, optionally after `/pattern/` or `$n == "x"`. */
const awk: Command = (ctx, args) => {
  const options = flags(args, ['F']);
  const [program, ...files] = options.rest;
  const match = /^\s*(?:\/((?:[^/\\]|\\.)*)\/|\$(\d+)\s*(==|!=|~)\s*(?:"([^"]*)"|\/([^/]*)\/|(\d+)))?\s*(?:\{\s*print\s*([^}]*)\})?\s*$/.exec(program ?? '');
  if (!program || !match) return failure("awk: this lab understands programs such as '{print $1, $4}', '/Failed/ {print $11}' and '$9 == \"404\"'", 2);
  const { parts, err } = inputs(ctx, 'awk', files);
  const [, pattern, field, operator, text, expression, number, list] = match;
  const out: string[] = [];
  for (const line of parts.flatMap((part) => linesOf(part.text))) {
    const separator = options.value('F');
    const cells = separator ? line.split(separator) : line.trim().split(/\s+/);
    const cell = (index: string) => (index === '0' ? line : index === 'NF' ? (cells[cells.length - 1] ?? '') : (cells[Number(index) - 1] ?? ''));
    if (pattern !== undefined && !new RegExp(pattern).test(line)) continue;
    if (field !== undefined) {
      const value = cell(field);
      const wanted = text ?? number ?? '';
      if (operator === '~' ? !new RegExp(expression ?? wanted).test(value) : (value === wanted) !== (operator === '==')) continue;
    }
    const print = (list ?? '').trim();
    out.push(print === '' ? line : print.split(/\s*,\s*/).map((part) => part.replace(/"([^"]*)"|\$(NF|\d+)|\s+/g, (_, literal?: string, index?: string) => (literal !== undefined ? literal : index !== undefined ? cell(index) : ''))).join(' '));
  }
  return { out: joined(out), err, code: err ? 2 : 0 };
};

const sed: Command = (ctx, args) => {
  const inPlace = args.some((arg) => /^-\w*i/.test(arg) || arg.startsWith('--in-place'));
  const options = flags(args.map((arg) => (arg.startsWith('--') ? arg : arg.replace(/^-(\w*)i.*$/, '-$1'))).filter((arg) => arg !== '-'), ['e']);
  const [script, ...files] = options.value('e') !== undefined ? [options.value('e') as string, ...options.rest] : options.rest;
  if (script === undefined) return failure("Usage: sed [-i] 's/old/new/' FILE");
  const regex = (source: string, flag: string) => (options.has('E', 'r') ? new RegExp(source, flag) : basicToRegExp(source, flag));
  const steps: ((line: string, number: number, last: boolean) => string | null | [string])[] = [];
  for (const part of script.split(/;\s*(?=(?:\d+|\/)|s\W)/)) {
    const substitute = /^\s*(?:(\d+)|\/((?:[^/\\]|\\.)*)\/)?\s*s([^\w\s])(.*)$/s.exec(part);
    const other = /^\s*(?:(\d+|\$)(?:,(\d+|\$))?|\/((?:[^/\\]|\\.)*)\/)\s*([dp])\s*$/.exec(part);
    try {
      if (substitute) {
        const [, line, address, separator, body] = substitute;
        const pieces = body.split(new RegExp(`(?<!\\\\)${separator.replace(/[.*+?^${}()|\\[\]]/g, '\\$&')}`));
        if (pieces.length !== 3) return failure(`sed: -e expression #1, char ${part.length}: unterminated \`s' command`);
        const unescape = (text: string) => text.replaceAll(`\\${separator}`, separator);
        const search = regex(unescape(pieces[0]), `${pieces[2].includes('g') ? 'g' : ''}${/[iI]/.test(pieces[2]) ? 'i' : ''}`);
        const replacement = unescape(pieces[1]).replace(/\$/g, '$$$$').replace(/\\(\d)/g, '$$$1').replace(/(?<!\\)&/g, '$$&').replace(/\\&/g, '&').replace(/\\n/g, '\n');
        const where = address !== undefined ? regex(address, '') : null;
        steps.push((text, number) => ((line !== undefined && Number(line) !== number) || (where && !where.test(text)) ? text : text.replace(search, replacement)));
      } else if (other) {
        const [, from, to, address, action] = other;
        const where = address !== undefined ? regex(address, '') : null;
        const at = (value: string, last: boolean, number: number) => (value === '$' ? last : Number(value) === number);
        const selected = (text: string, number: number, last: boolean) =>
          where ? where.test(text) : to === undefined ? at(from, last, number) : number >= Number(from) && (to === '$' || number <= Number(to));
        steps.push((text, number, last) => (selected(text, number, last) ? (action === 'd' ? null : [text]) : text));
      } else return failure(`sed: -e expression #1, char 1: this lab understands s/old/new/, /pattern/d and /pattern/p`);
    } catch {
      return failure(`sed: -e expression #1, char ${part.length}: Invalid regular expression`);
    }
  }
  const quiet = options.has('n');
  const edit = (text: string): string => {
    const lines = linesOf(text);
    const out: string[] = [];
    lines.forEach((original, index) => {
      let line: string | null = original;
      const extra: string[] = [];
      for (const step of steps) {
        if (line === null) break;
        const result = step(line, index + 1, index === lines.length - 1);
        if (Array.isArray(result)) extra.push(result[0]);
        else line = result;
      }
      out.push(...extra, ...(line !== null && !quiet ? [line] : []));
    });
    return joined(out);
  };
  if (!inPlace) {
    const { parts, err } = inputs(ctx, 'sed', files);
    return { out: edit(parts.map((part) => part.text).join('')), err, code: err ? 2 : 0 };
  }
  if (files.length === 0) return failure('sed: no input files');
  for (const file of files) {
    const path = pathOf(ctx, file);
    try {
      const text = ctx.host.fs.read(path, identity(ctx));
      // `sed -i` writes a new file next to the old one, so it needs the directory, not the file.
      if (!ctx.host.fs.can(dirname(path), identity(ctx), 'write')) return failure(`sed: couldn't open temporary file ${dirname(path)}/sedR4x2Kp: Permission denied`, 4);
      const node = ctx.host.fs.stat(path);
      if (node.type === 'file') [node.content, node.mtime] = [edit(text), ctx.world.now];
    } catch (error) {
      return failure(`sed: can't read ${file}: ${reasonOf(error)}`, 2);
    }
  }
  return {};
};

const echo: Command = (_ctx, args) => {
  const plain = args[0] === '-n' || args[0] === '-e' ? args.slice(1) : args;
  const text = plain.join(' ');
  return { out: `${args[0] === '-e' ? text.replace(/\\n/g, '\n').replace(/\\t/g, '\t') : text}${args[0] === '-n' ? '' : '\n'}` };
};

/** Understands `%s`, `%d`, `%%` and the usual escapes, and starts over while words are left. */
const printf: Command = (_ctx, args) => {
  const [format, ...values] = args[0] === '--' ? args.slice(1) : args;
  if (format === undefined) return failure('printf: usage: printf format [arguments]', 2);
  const pattern = format.replace(/\\([nt\\])/g, (_, char: string) => ({ n: '\n', t: '\t' })[char] ?? '\\');
  let out = '';
  do {
    const before = values.length;
    out += pattern.replace(/%(-?\d*)([sd%])/g, (_, width: string, kind: string) => {
      if (kind === '%') return '%';
      const value = values.shift() ?? (kind === 'd' ? '0' : '');
      return width.startsWith('-') ? value.padEnd(Number(width.slice(1))) : value.padStart(Number(width));
    });
    if (values.length === before) break;
  } while (values.length > 0);
  return { out };
};

const tee: Command = (ctx, args) => {
  const options = flags(args);
  let err = '';
  for (const file of options.rest) {
    if (file === '/dev/null') continue;
    try {
      ctx.host.fs.write(pathOf(ctx, file), ctx.stdin ?? '', identity(ctx), ctx.world.now, options.has('a'));
    } catch (error) {
      err += `tee: ${file}: ${reasonOf(error)}\n`;
    }
  }
  return { out: ctx.stdin ?? '', err, code: err ? 1 : 0 };
};

/** `cp`/`mv` into a directory keep the file name. */
function destination(ctx: Ctx, source: string, target: string): string {
  const path = pathOf(ctx, target);
  return ctx.host.fs.exists(path, identity(ctx)) && ctx.host.fs.stat(path, identity(ctx)).type === 'dir' ? resolvePath(path, basename(pathOf(ctx, source))) : path;
}

const cp: Command = (ctx, args) => {
  const options = flags(args);
  const sources = options.rest.slice(0, -1);
  const target = options.rest[options.rest.length - 1];
  if (sources.length === 0) return failure('cp: missing destination file operand');
  const user = identity(ctx);
  for (const source of sources) {
    try {
      const path = pathOf(ctx, source);
      const node = ctx.host.fs.stat(path, user);
      const to = destination(ctx, source, target);
      if (node.type === 'dir') {
        if (!options.has('r', 'R', 'a')) return failure(`cp: -r not specified; omitting directory '${source}'`);
        for (const [from, entry] of ctx.host.fs.walk(path, user)) {
          const copy = to + from.slice(path.length);
          if (entry.type === 'dir') {
            if (!ctx.host.fs.exists(copy)) ctx.host.fs.mkdir(copy, user, ctx.world.now);
          } else ctx.host.fs.write(copy, ctx.host.fs.read(from, user), user, ctx.world.now);
        }
        continue;
      }
      const isNew = !ctx.host.fs.exists(to);
      ctx.host.fs.write(to, ctx.host.fs.read(path, user), user, ctx.world.now);
      // A copy belongs to whoever made it and never inherits SUID, unless `-p` keeps the mode.
      if (isNew) ctx.host.fs.stat(to).mode = options.has('p', 'a') ? node.mode : node.mode & 0o777;
    } catch (error) {
      return failure(`cp: cannot copy '${source}' to '${target}': ${reasonOf(error)}`);
    }
  }
  return {};
};

const mv: Command = (ctx, args) => {
  const { rest } = flags(args);
  if (rest.length < 2) return failure('mv: missing destination file operand');
  const target = rest[rest.length - 1];
  for (const source of rest.slice(0, -1)) {
    try {
      ctx.host.fs.move(pathOf(ctx, source), destination(ctx, source, target), identity(ctx));
    } catch (error) {
      return failure(`mv: cannot move '${source}' to '${target}': ${reasonOf(error)}`);
    }
  }
  return {};
};

const rm: Command = (ctx, args) => {
  const options = flags(args);
  let err = '';
  if (options.rest.length === 0 && !options.has('f')) return failure('rm: missing operand');
  for (const target of options.rest) {
    const path = pathOf(ctx, target);
    if (path === '/') return failure("rm: it is dangerous to operate recursively on '/'\nrm: use --no-preserve-root to override this failsafe");
    try {
      ctx.host.fs.remove(path, identity(ctx), options.has('r', 'R', 'recursive'));
    } catch (error) {
      if (options.has('f') && reasonOf(error) === 'No such file or directory') continue;
      err += `rm: cannot remove '${target}': ${reasonOf(error)}\n`;
    }
  }
  return { err, code: err ? 1 : 0 };
};

const mkdir: Command = (ctx, args) => {
  const options = flags(args, ['m']);
  for (const target of options.rest) {
    const path = pathOf(ctx, target);
    const missing = options.has('p') ? path.split('/').slice(1).map((_, index, all) => `/${all.slice(0, index + 1).join('/')}`).filter((dir) => !ctx.host.fs.exists(dir)) : [path];
    try {
      for (const dir of missing) ctx.host.fs.mkdir(dir, identity(ctx), ctx.world.now);
    } catch (error) {
      return failure(`mkdir: cannot create directory '${target}': ${reasonOf(error)}`);
    }
  }
  return {};
};

const rmdir: Command = (ctx, args) => {
  for (const target of args) {
    try {
      const path = pathOf(ctx, target);
      if (ctx.host.fs.list(path, identity(ctx)).length > 0) return failure(`rmdir: failed to remove '${target}': Directory not empty`);
      ctx.host.fs.remove(path, identity(ctx), true);
    } catch (error) {
      return failure(`rmdir: failed to remove '${target}': ${reasonOf(error)}`);
    }
  }
  return {};
};

const touch: Command = (ctx, args) => {
  for (const target of flags(args).rest) {
    try {
      ctx.host.fs.write(pathOf(ctx, target), '', identity(ctx), ctx.world.now, true);
    } catch (error) {
      return failure(`touch: cannot touch '${target}': ${reasonOf(error)}`);
    }
  }
  return {};
};

/** `640`, `4755`, `u+s`, `go-w`, `o=`, `+x`. */
export function parseMode(text: string, current: number): number | null {
  if (/^[0-7]{3,4}$/.test(text)) return parseInt(text, 8);
  let mode = current;
  for (const clause of text.split(',')) {
    const match = /^([ugoa]*)([+\-=])([rwxst]*)$/.exec(clause);
    if (!match) return null;
    const [, targets, operator, letters] = match;
    const groups = targets === '' || targets.includes('a') ? 'ugo' : targets;
    let bits = 0;
    let mask = 0;
    for (const [group, shift] of [['u', 6], ['g', 3], ['o', 0]] as const) {
      if (!groups.includes(group)) continue;
      mask |= 7 << shift;
      for (const [letter, value] of [['r', 4], ['w', 2], ['x', 1]] as const) if (letters.includes(letter)) bits |= value << shift;
      if (letters.includes('s') && group !== 'o') bits |= group === 'u' ? 0o4000 : 0o2000;
    }
    if (letters.includes('t')) bits |= 0o1000;
    mode = operator === '+' ? mode | bits : operator === '-' ? mode & ~bits : (mode & ~mask) | bits;
  }
  return mode;
}

const chmod: Command = (ctx, args) => {
  // `go-w` and `-w` are modes, not options.
  const recursive = args.includes('-R');
  const [mode, ...targets] = args.filter((arg) => arg !== '-R' && arg !== '-v');
  if (!mode || targets.length === 0) return failure('chmod: missing operand');
  for (const target of targets) {
    try {
      const path = pathOf(ctx, target);
      const nodes = recursive ? [...ctx.host.fs.walk(path, identity(ctx))] : [[path, ctx.host.fs.stat(path, identity(ctx))] as [string, FsNode]];
      for (const [each, node] of nodes) {
        const next = parseMode(mode, node.mode);
        if (next === null) return failure(`chmod: invalid mode: '${mode}'`);
        ctx.host.fs.chmod(each, next, identity(ctx));
      }
    } catch (error) {
      return failure(`chmod: ${reasonOf(error) === 'Operation not permitted' ? 'changing permissions of' : 'cannot access'} '${target}': ${reasonOf(error)}`);
    }
  }
  return {};
};

const chown: Command = (ctx, args) => {
  const options = flags(args);
  const [owner, ...targets] = options.rest;
  if (!owner || targets.length === 0) return failure('chown: missing operand');
  const [user, group] = owner.split(':');
  if (user && !accountOf(ctx.host, user)) return failure(`chown: invalid user: '${owner}'`);
  for (const target of targets) {
    try {
      const path = pathOf(ctx, target);
      const paths = options.has('R') ? [...ctx.host.fs.walk(path, identity(ctx))].map(([each]) => each) : [path];
      for (const each of paths) ctx.host.fs.chown(each, user || undefined, group || undefined, identity(ctx));
    } catch (error) {
      return failure(`chown: ${reasonOf(error) === 'Operation not permitted' ? 'changing ownership of' : 'cannot access'} '${target}': ${reasonOf(error)}`);
    }
  }
  return {};
};

const stat: Command = (ctx, args) => {
  const target = flags(args, ['c']).rest[0];
  if (!target) return failure('stat: missing operand');
  try {
    const node = ctx.host.fs.stat(pathOf(ctx, target), identity(ctx));
    const octal = (node.mode & 0o7777).toString(8).padStart(4, '0');
    return { out: `  File: ${target}\n  Type: ${node.type === 'dir' ? 'directory' : 'regular file'}\nAccess: (${octal}/${modeString(node)})  Uid: ${node.owner}   Gid: ${node.group}\nModify: ${clock.minute(node.mtime)}\n` };
  } catch (error) {
    return failure(`stat: cannot statx '${target}': ${reasonOf(error)}`);
  }
};

const md5sum: Command = (ctx, args) => {
  const { parts, err } = inputs(ctx, 'md5sum', flags(args).rest);
  return { out: joined(parts.map((part) => `${md5(part.text)}  ${part.name}`)), err, code: err ? 1 : 0 };
};

const diff: Command = (ctx, args) => {
  const { parts, err } = inputs(ctx, 'diff', flags(args).rest);
  if (parts.length < 2) return { err: err || 'diff: give it two files\n', code: 2 };
  const [a, b] = parts.map((part) => linesOf(part.text));
  const out = [...a.filter((line) => !b.includes(line)).map((line) => `< ${line}`), ...b.filter((line) => !a.includes(line)).map((line) => `> ${line}`)];
  return { out: joined(out), code: out.length > 0 ? 1 : 0 };
};

const find: Command = (ctx, args) => {
  const roots: string[] = [];
  let index = 0;
  while (index < args.length && !args[index].startsWith('-')) roots.push(args[index++]);
  const tests: ((path: string, node: FsNode) => boolean)[] = [];
  let action: 'print' | 'delete' | string[] = 'print';
  for (; index < args.length; index++) {
    const option = args[index];
    const value = () => args[++index] ?? '';
    if (option === '-name' || option === '-iname') {
      const pattern = globToRegExp(value(), true);
      const test = option === '-iname' ? new RegExp(pattern.source, 'is') : pattern;
      tests.push((path) => test.test(basename(path)));
    } else if (option === '-type') {
      const wanted = value();
      tests.push((_, node) => (wanted === 'd') === (node.type === 'dir'));
    } else if (option === '-user') {
      const wanted = value();
      tests.push((_, node) => node.owner === wanted);
    } else if (option === '-perm') {
      const text = value();
      const digits = text.replace(/^[-/]/, '');
      const wanted = /^[0-7]+$/.test(digits) ? parseInt(digits, 8) : parseMode(digits, 0);
      if (wanted === null) return failure(`find: invalid mode '${text}'`);
      tests.push((_, node) => (text.startsWith('-') ? (node.mode & wanted) === wanted : text.startsWith('/') ? (node.mode & wanted) !== 0 : (node.mode & 0o7777) === wanted));
    } else if (option === '-writable') tests.push((path) => ctx.host.fs.can(path, identity(ctx), 'write'));
    else if (option === '-mtime') {
      const text = value();
      const days = Math.abs(Number(text));
      tests.push((_, node) => {
        const age = Math.floor((ctx.world.now - node.mtime) / 86_400_000);
        return text.startsWith('+') ? age > days : text.startsWith('-') ? age < days : age === days;
      });
    } else if (option === '-maxdepth') {
      const depth = Number(value());
      tests.push((path) => roots.some((root) => path.startsWith(root) && path.slice(root.length).split('/').filter(Boolean).length <= depth));
    } else if (option === '-exec') {
      const end = args.findIndex((arg, at) => at > index && (arg === ';' || arg === '+'));
      if (end < 0) return failure("find: missing argument to `-exec'");
      action = args.slice(index + 1, end);
      index = end;
    } else if (option === '-delete') action = 'delete';
    else if (option !== '-print' && option !== '-ls') return failure(`find: unknown predicate \`${option}'`);
  }
  if (roots.length === 0) roots.push('.');

  let out = '';
  let err = '';
  for (const root of roots) {
    const base = pathOf(ctx, root);
    const shown = (path: string) => (root.startsWith('/') ? path : root + path.slice(base === '/' ? 0 : base.length));
    try {
      const matches = [...ctx.host.fs.walk(base, identity(ctx), (path) => (err += `find: '${shown(path)}': Permission denied\n`))].filter(([path, node]) => tests.every((test) => test(shown(path), node)));
      for (const [path] of matches) {
        if (action === 'print') out += `${shown(path)}\n`;
        else if (action === 'delete') {
          if (path !== base) ctx.host.fs.remove(path, identity(ctx), true);
        } else {
          const result = ctx.session.exec({ ...ctx, depth: ctx.depth + 1 }, action.map((arg) => arg.replaceAll('{}', shown(path))));
          out += result.out ?? '';
          err += result.err ?? '';
          // A shell started from here takes over the terminal; find would continue once it exits.
          if (result.effect) return { out, err, effect: result.effect };
        }
      }
    } catch (error) {
      err += `find: '${root}': ${reasonOf(error)}\n`;
    }
  }
  return { out, err, code: err ? 1 : 0 };
};

const pwd: Command = (ctx) => ({ out: `${ctx.cwd}\n` });

const cd: Command = (ctx, args) => {
  const target = args[0] ?? accountOf(ctx.host, ctx.user)?.home ?? '/';
  try {
    const path = pathOf(ctx, target);
    const node = ctx.host.fs.stat(path, identity(ctx));
    if (node.type !== 'dir') return failure(`bash: cd: ${target}: Not a directory`);
    if (!ctx.host.fs.can(path, identity(ctx), 'execute')) return failure(`bash: cd: ${target}: Permission denied`);
    ctx.cwd = path;
    return {};
  } catch (error) {
    return failure(`bash: cd: ${target}: ${reasonOf(error)}`);
  }
};

const tr: Command = (ctx, args) => {
  const options = flags(args);
  const set = (text = '') => text.replace(/\\n/g, '\n').replace(/(.)-(.)/g, (_, from: string, to: string) => Array.from({ length: to.charCodeAt(0) - from.charCodeAt(0) + 1 }, (_unused, i) => String.fromCharCode(from.charCodeAt(0) + i)).join(''));
  const [from, to] = options.rest.map(set);
  const text = ctx.stdin ?? '';
  if (options.has('d')) return { out: [...text].filter((char) => !from.includes(char)).join('') };
  return { out: [...text].map((char) => (from.includes(char) ? (to[Math.min(from.indexOf(char), to.length - 1)] ?? '') : char)).join('') };
};

export const FILE_COMMANDS: Record<string, Command> = {
  awk,
  cat,
  chmod,
  chown,
  cp,
  cut,
  diff,
  find,
  grep,
  head: shortCount(filter((lines, options) => lines.slice(0, count(10)(options)), ['n'])),
  less: cat,
  ls,
  md5sum,
  mkdir,
  more: cat,
  mv,
  rm,
  rmdir,
  sed,
  sort,
  stat,
  tail: shortCount(filter((lines, options) => lines.slice(Math.max(0, lines.length - count(10)(options))), ['n'])),
  tee,
  touch,
  tr,
  uniq,
  wc,
};

export const FILE_BUILTINS: Record<string, Command> = { cd, echo, printf, pwd };
