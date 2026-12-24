import type { Command, Result } from '@techverse/practice-room';
import { failure, flags, linesOf, pathOf, who } from '@techverse/practice-room';

/** Small programs people put behind a pipe when they work with a cluster. */

/** What a filter reads: its file, or what came through the pipe. */
function input(ctx: Parameters<Command>[0], file: string | undefined): string | null {
  if (file === undefined || file === '-') return ctx.stdin;
  const path = pathOf(ctx, file);
  return ctx.host.fs.exists(path) ? ctx.host.fs.read(path, who(ctx)) : null;
}

const base64: Command = (ctx, args) => {
  const options = flags(args, ['w', 'wrap']);
  const text = input(ctx, options.rest[0]);
  if (text === null) return failure(options.rest[0] ? `base64: ${options.rest[0]}: No such file or directory` : 'base64: nothing to read: put it behind a pipe, or name a file');
  if (!options.has('d', 'D', 'decode')) {
    const coded = btoa(String.fromCharCode(...new TextEncoder().encode(text)));
    const width = Number(options.value('w', 'wrap') ?? 76);
    return { out: `${width > 0 ? coded.replace(new RegExp(`(.{${width}})(?=.)`, 'g'), '$1\n') : coded}\n` };
  }
  try {
    return { out: new TextDecoder().decode(Uint8Array.from(atob(text.replace(/\s/g, '')), (char) => char.charCodeAt(0))) };
  } catch {
    return failure('base64: invalid input');
  }
};

const xargs: Command = (ctx, args) => {
  let [at, size] = [0, Infinity];
  let place: string | undefined;
  for (; at < args.length && args[at].startsWith('-'); at++) {
    if (args[at] === '-n') size = Number(args[++at]);
    else if (args[at] === '-I') place = args[++at];
    else if (/^-n\d+$/.test(args[at])) size = Number(args[at].slice(2));
  }
  const command = args.slice(at);
  const lines = linesOf(ctx.stdin ?? '').filter((line) => line.trim() !== '');
  if (lines.length === 0 && args.includes('-r')) return {};
  const words = lines.flatMap((line) => line.trim().split(/\s+/));
  const calls: string[][] = [];
  if (place !== undefined) for (const line of lines) calls.push(command.map((word) => word.replaceAll(place, line.trim())));
  else for (let i = 0; i < Math.max(1, words.length); i += Math.min(size, words.length || 1)) calls.push([...(command.length > 0 ? command : ['echo']), ...words.slice(i, i + size)]);
  let [out, err, code] = ['', '', 0];
  for (const call of calls) {
    const result = ctx.session.exec({ ...ctx, stdin: null, tty: false, depth: ctx.depth + 1 }, call);
    out += result.out ?? '';
    err += result.err ?? '';
    if (result.code) code = 123;
  }
  return { out, err, code };
};

/** Repeats a command. The lab shows a few rounds and then gives the prompt back. */
const ROUNDS = 5;
const watch: Command = (ctx, args) => {
  let [at, every] = [0, 2];
  for (; at < args.length && args[at].startsWith('-'); at++) {
    if (args[at] === '-n') every = Number(args[++at]);
    else if (/^-n\d/.test(args[at])) every = Number(args[at].slice(2));
  }
  const command = args.slice(at).join(' ');
  if (command === '') return failure('Usage: watch [-n SECONDS] command');
  every = Math.min(60, Math.max(1, every || 2));
  let [out, err] = ['', ''];
  for (let round = 0; round < ROUNDS; round++) {
    if (round > 0) ctx.session.advance(every * 1000);
    const { chunks } = ctx.session.runLine({ ...ctx, stdin: null, tty: false, depth: ctx.depth + 1 }, command);
    const text = chunks.map((chunk) => (typeof chunk.text === 'string' ? chunk.text.replace(/\n?$/, '\n') : '')).join('');
    out += `${round > 0 ? '\n' : ''}Every ${every}.0s: ${command}    +${round * every}s\n\n${text}`;
    err = '';
  }
  return { out: `${out}^C\n`, err };
};

// --- jq ---------------------------------------------------------------------------------------------------

type Json = unknown;
class JqError extends Error {}

/** Splits at a separator that stands outside quotes and brackets. */
function split(text: string, separator: string): string[] {
  const parts: string[] = [];
  let [depth, start, quoted] = [0, 0, false];
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (char === '"' && text[i - 1] !== '\\') quoted = !quoted;
    if (quoted) continue;
    if ('([{'.includes(char)) depth++;
    if (')]}'.includes(char)) depth--;
    if (depth === 0 && text.startsWith(separator, i)) {
      parts.push(text.slice(start, i));
      start = i + separator.length;
      i += separator.length - 1;
    }
  }
  return [...parts, text.slice(start)].map((part) => part.trim());
}

const truthy = (value: Json): boolean => value !== null && value !== undefined && value !== false;

/** A useful part of jq: paths, pipes, select, comparisons, arrays, objects and a few functions. */
function jqRun(filter: string, value: Json): Json[] {
  const text = filter.trim();
  const pipes = split(text, '|');
  if (pipes.length > 1) return pipes.reduce<Json[]>((values, part) => values.flatMap((entry) => jqRun(part, entry)), [value]);
  const commas = split(text, ',');
  if (commas.length > 1) return commas.flatMap((part) => jqRun(part, value));
  for (const word of [' or ', ' and ']) {
    const sides = split(text, word);
    if (sides.length > 1) return [word === ' or ' ? sides.some((side) => jqRun(side, value).some(truthy)) : sides.every((side) => jqRun(side, value).some(truthy))];
  }
  const compared = /^(.+?)\s*(==|!=|>=|<=|>|<|\/\/|\+)\s*(.+)$/.exec(text);
  if (compared && split(text, compared[2]).length === 2) {
    const [left, right] = split(text, compared[2]).map((side) => jqRun(side, value)[0]);
    const same = JSON.stringify(left) === JSON.stringify(right);
    const answers: Record<string, () => Json> = { '==': () => same, '!=': () => !same, '>': () => (left as number) > (right as number), '<': () => (left as number) < (right as number), '>=': () => (left as number) >= (right as number), '<=': () => (left as number) <= (right as number), '//': () => (truthy(left) ? left : right), '+': () => (Array.isArray(left) && Array.isArray(right) ? [...left, ...right] : ((left ?? '') as string) + ((right ?? '') as string)) };
    return [answers[compared[2]]()];
  }
  if (/^".*"$/s.test(text)) {
    const parts = text.slice(1, -1).split(/(\\\([^)]*\))/);
    return [parts.map((part) => (part.startsWith('\\(') ? show(jqRun(part.slice(2, -1), value)[0], true, false) : (JSON.parse(`"${part}"`) as string))).join('')];
  }
  if (/^-?\d+(\.\d+)?$|^(true|false|null)$/.test(text)) return [JSON.parse(text)];
  if (text.startsWith('[') && text.endsWith(']')) return [text === '[]' ? [] : jqRun(text.slice(1, -1), value)];
  if (text.startsWith('{') && text.endsWith('}')) {
    return [Object.fromEntries(split(text.slice(1, -1), ',').map((entry) => {
      const [key, body] = split(entry, ':');
      return [key.replace(/^"|"$/g, ''), jqRun(body ?? `.${key}`, value)[0] ?? null];
    }))];
  }
  const call = /^([a-z_]+)(?:\((.*)\))?$/s.exec(text);
  if (call) {
    const [, name, inner = '.'] = call;
    const list = Array.isArray(value) ? (value as Json[]) : [];
    const by = (entry: Json) => jqRun(inner, entry)[0] as string | number;
    switch (name) {
      case 'select':
        return truthy(jqRun(inner, value)[0]) ? [value] : [];
      case 'map':
        return [list.flatMap((entry) => jqRun(inner, entry))];
      case 'length':
        return [value === null || value === undefined ? 0 : typeof value === 'string' || Array.isArray(value) ? value.length : Object.keys(value as object).length];
      case 'keys':
        return [Array.isArray(value) ? value.map((_, index) => index) : Object.keys((value ?? {}) as object).sort()];
      case 'not':
        return [!truthy(value)];
      case 'has':
        return [typeof value === 'object' && value !== null && String(jqRun(inner, value)[0]) in value];
      case 'contains':
      case 'startswith':
      case 'endswith':
      case 'test': {
        const [subject, wanted] = [String(value ?? ''), String(jqRun(inner, value)[0])];
        return [name === 'contains' ? subject.includes(wanted) : name === 'startswith' ? subject.startsWith(wanted) : name === 'endswith' ? subject.endsWith(wanted) : new RegExp(wanted).test(subject)];
      }
      case 'sort_by':
      case 'group_by':
      case 'unique_by': {
        const sorted = [...list].sort((a, b) => (by(a) < by(b) ? -1 : by(a) > by(b) ? 1 : 0));
        if (name === 'sort_by') return [sorted];
        const found = new Map<string | number, Json[]>();
        for (const entry of sorted) found.set(by(entry), [...(found.get(by(entry)) ?? []), entry]);
        const groups = [...found.values()];
        return [name === 'group_by' ? groups : groups.map((group) => group[0])];
      }
      case 'unique':
      case 'sort':
        return [[...(name === 'unique' ? new Set(list) : list)].sort()];
      case 'add':
        return [list.length === 0 ? null : list.every((entry) => typeof entry === 'number') ? (list as number[]).reduce((sum, entry) => sum + entry, 0) : list.join('')];
      case 'first':
        return list.slice(0, 1);
      case 'last':
        return list.slice(-1);
      case 'join':
        return [list.join(String(jqRun(inner, value)[0]))];
      case 'to_entries':
        return [Object.entries((value ?? {}) as Record<string, Json>).map(([key, entry]) => ({ key, value: entry }))];
      case 'tostring':
        return [show(value, true, false)];
      case 'tonumber':
        return [Number(value)];
      case 'fromjson':
        return [JSON.parse(String(value))];
      default:
        throw new JqError(`${name}/${call[2] === undefined ? 0 : 1} is not defined at <top-level>, line 1:\n${filter}`);
    }
  }
  if (text === '@base64d') return [new TextDecoder().decode(Uint8Array.from(atob(String(value)), (char) => char.charCodeAt(0)))];
  if (!text.startsWith('.')) throw new JqError(`syntax error, unexpected ${text === '' ? 'end of file' : `'${text}'`} (Unix shell quoting issues?) at <top-level>, line 1:\n${filter}`);
  // A path: .a.b["c"].d[0][]
  const steps = text.match(/\.?\["[^"]*"\]\??|\.[\w-]+\??|\.?\[-?\d*\]\??|\."[^"]*"\??|^\.$/g) ?? [];
  if (steps.join('') !== text) throw new JqError(`syntax error, unexpected INVALID_CHARACTER at <top-level>, line 1:\n${filter}`);
  return steps.reduce<Json[]>((values, step) => {
    if (step === '.') return values;
    const name = step.replace(/\?$/, '').replace(/^\.?\["?|"?\]$|^\."?|"$/g, '');
    return values.flatMap((entry) => {
      if (/\[\]\??$/.test(step)) {
        if (entry === null || entry === undefined || typeof entry !== 'object') {
          if (step.endsWith('?')) return [];
          throw new JqError(`Cannot iterate over ${entry === null || entry === undefined ? 'null' : typeof entry}`);
        }
        return Object.values(entry);
      }
      if (entry === null || entry === undefined) return [null];
      if (Array.isArray(entry)) {
        if (!/^-?\d+$/.test(name)) throw new JqError(`Cannot index array with "${name}"`);
        return [entry.at(Number(name)) ?? null];
      }
      if (typeof entry !== 'object') throw new JqError(`Cannot index ${typeof entry} with "${name}"`);
      return [(entry as Record<string, Json>)[name] ?? null];
    });
  }, [value]);
}

const show = (value: Json, raw: boolean, pretty: boolean): string => (raw && typeof value === 'string' ? value : JSON.stringify(value ?? null, null, pretty ? 2 : undefined));

const jq: Command = (ctx, args): Result => {
  const options = flags(args, []);
  const [filter = '.', file] = options.rest;
  const text = input(ctx, file);
  if (text === null) return failure(file ? `jq: error: Could not open file ${file}: No such file or directory` : 'jq: nothing to read: put it behind a pipe, or name a file', 2);
  if (text.trim() === '') return {};
  try {
    const value = JSON.parse(text) as Json;
    const values = jqRun(filter, value);
    return { out: values.map((entry) => `${show(entry, options.has('r', 'raw-output'), !options.has('c', 'compact-output'))}\n`).join('') };
  } catch (error) {
    if (error instanceof JqError) return failure(`jq: ${error.message.startsWith('Cannot') ? `error (at <stdin>:0): ${error.message}` : `error: ${error.message}\njq: 1 compile error`}`, error.message.startsWith('Cannot') ? 5 : 3);
    return failure(`jq: parse error: ${(error as Error).message.split('\n')[0]}`, 5);
  }
};

export const SMALL_TOOLS: Record<string, Command> = { base64, jq, watch, xargs };
