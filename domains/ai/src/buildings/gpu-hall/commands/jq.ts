import { failure, flags, readFile, reasonOf, type Command, type Result } from '@techverse/practice-room';

/** A small jq: paths, pipes, commas, comparisons, constructors and the functions people use on answers of an API. */

type Json = unknown;
class JqError extends Error {}

/** Splits at a sign that stands outside quotes and brackets. */
function split(text: string, sign: string): string[] {
  const parts: string[] = [];
  let [depth, start, quoted] = [0, 0, false];
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '"' && text[i - 1] !== '\\') quoted = !quoted;
    if (quoted) continue;
    if ('([{'.includes(text[i])) depth++;
    if (')]}'.includes(text[i])) depth--;
    if (depth !== 0 || !text.startsWith(sign, i)) continue;
    parts.push(text.slice(start, i));
    start = i + sign.length;
    i = start - 1;
  }
  return [...parts, text.slice(start)].map((part) => part.trim());
}

const kind = (value: Json): string => (value === null || value === undefined ? 'null' : Array.isArray(value) ? 'array' : typeof value);
const truthy = (value: Json): boolean => value !== null && value !== undefined && value !== false;
const show = (value: Json, raw: boolean, indent?: number): string => (raw && typeof value === 'string' ? value : JSON.stringify(value ?? null, null, indent));

const COMPARE: Record<string, (a: Json, b: Json) => Json> = {
  '==': (a, b) => JSON.stringify(a) === JSON.stringify(b),
  '!=': (a, b) => JSON.stringify(a) !== JSON.stringify(b),
  '>=': (a, b) => (a as number) >= (b as number),
  '<=': (a, b) => (a as number) <= (b as number),
  '>': (a, b) => (a as number) > (b as number),
  '<': (a, b) => (a as number) < (b as number),
  '//': (a, b) => (truthy(a) ? a : b),
  '+': (a, b) => (typeof a === 'number' && typeof b === 'number' ? a + b : Array.isArray(a) && Array.isArray(b) ? [...(a as Json[]), ...(b as Json[])] : `${String(a ?? '')}${String(b ?? '')}`),
};

const FUNCTIONS: Record<string, (value: Json, inner: (entry: Json) => Json[]) => Json[]> = {
  select: (value, inner) => (truthy(inner(value)[0]) ? [value] : []),
  map: (value, inner) => [listOf(value).flatMap(inner)],
  length: (value) => [value === null ? 0 : typeof value === 'number' ? Math.abs(value) : typeof value === 'string' || Array.isArray(value) ? value.length : Object.keys(value as object).length],
  keys: (value) => [Array.isArray(value) ? value.map((_, index) => index) : Object.keys(objectOf(value)).sort()],
  add: (value) => [listOf(value).length === 0 ? null : listOf(value).reduce((sum, entry) => COMPARE['+'](sum, entry))],
  not: (value) => [!truthy(value)],
  first: (value) => listOf(value).slice(0, 1),
  last: (value) => listOf(value).slice(-1),
  sort_by: (value, inner) => [[...listOf(value)].sort((a, b) => ((inner(a)[0] as number) < (inner(b)[0] as number) ? -1 : 1))],
  join: (value, inner) => [listOf(value).map((entry) => String(entry)).join(String(inner(value)[0]))],
  test: (value, inner) => [new RegExp(String(inner(value)[0])).test(String(value))],
  contains: (value, inner) => [String(value).includes(String(inner(value)[0]))],
  tostring: (value) => [show(value, true)],
  tonumber: (value) => [Number(value)],
  fromjson: (value) => [JSON.parse(String(value))],
};

function listOf(value: Json): Json[] {
  if (!Array.isArray(value)) throw new JqError(`Cannot iterate over ${kind(value)}`);
  return value;
}
function objectOf(value: Json): object {
  if (kind(value) !== 'object') throw new JqError(`${kind(value)} (${show(value, false)}) has no keys`);
  return value as object;
}

function run(filter: string, value: Json, whole: string): Json[] {
  const text = filter.trim();
  const compile = (reason: string) => new JqError(`error: ${reason} at <top-level>, line 1:\n${whole}\njq: 1 compile error`);
  if (text === '') throw compile('syntax error, unexpected end of file (Unix shell quoting issues?)');
  const pipes = split(text, '|');
  if (pipes.length > 1) return pipes.reduce<Json[]>((values, part) => values.flatMap((entry) => run(part, entry, whole)), [value]);
  const commas = split(text, ',');
  if (commas.length > 1) return commas.flatMap((part) => run(part, value, whole));
  for (const [word, all] of [[' or ', false], [' and ', true]] as const) {
    const sides = split(text, word);
    if (sides.length > 1) return [all ? sides.every((side) => truthy(run(side, value, whole)[0])) : sides.some((side) => truthy(run(side, value, whole)[0]))];
  }
  for (const [sign, compute] of Object.entries(COMPARE)) {
    const sides = split(text, sign);
    if (sides.length === 2 && sides.every((side) => side !== '')) return [compute(run(sides[0], value, whole)[0], run(sides[1], value, whole)[0])];
  }
  if (/^".*"$/s.test(text)) return [text.slice(1, -1).split(/(\\\([^)]*\))/).map((part) => (part.startsWith('\\(') ? show(run(part.slice(2, -1), value, whole)[0], true) : (JSON.parse(`"${part}"`) as string))).join('')];
  if (/^-?\d+(\.\d+)?$|^(true|false|null)$/.test(text)) return [JSON.parse(text)];
  if (/^\(.*\)$/s.test(text)) return run(text.slice(1, -1), value, whole);
  if (/^\[.*\]$/s.test(text)) return [text === '[]' ? [] : run(text.slice(1, -1), value, whole)];
  if (/^\{.*\}$/s.test(text)) {
    const entries = split(text.slice(1, -1), ',').map((entry) => {
      const [key, body] = split(entry, ':');
      const name = key.replace(/^"|"$/g, '');
      return [name, run(body ?? `.${name}`, value, whole)[0] ?? null];
    });
    return [Object.fromEntries(entries)];
  }
  const call = /^([a-z_]+)(?:\((.*)\))?$/s.exec(text);
  if (call) {
    const found = FUNCTIONS[call[1]];
    if (!found) throw compile(`${call[1]}/${call[2] === undefined ? 0 : 1} is not defined`);
    return found(value, (entry) => run(call[2] ?? '.', entry, whole));
  }
  // A path: .choices[0].message.content
  const steps = text.match(/\.?\["[^"]*"\]\??|\.[A-Za-z_]\w*\??|\.?\[-?\d*\]\??|\."[^"]*"\??|^\.(?=$|\[)/g) ?? [];
  if (!text.startsWith('.') || steps.join('') !== text) throw compile(`syntax error, unexpected INVALID_CHARACTER (Unix shell quoting issues?)`);
  return steps.reduce<Json[]>((values, step) => values.flatMap((entry) => walk(entry, step)), [value]);
}

function walk(entry: Json, step: string): Json[] {
  if (step === '.') return [entry];
  const soft = step.endsWith('?');
  const name = step.replace(/\?$/, '').replace(/^\.?\["?|"?\]$|^\."?|"$/g, '');
  if (/\[\]\??$/.test(step)) {
    if (typeof entry === 'object' && entry !== null) return Object.values(entry);
    if (soft) return [];
    throw new JqError(`error (at <stdin>:1): Cannot iterate over ${kind(entry)}`);
  }
  if (entry === null || entry === undefined) return [null];
  if (Array.isArray(entry) && /^-?\d+$/.test(name)) return [entry.at(Number(name)) ?? null];
  if (kind(entry) === 'object' && !/^\.?\[-?\d+\]/.test(step)) return [(entry as Record<string, Json>)[name] ?? null];
  if (soft) return [];
  throw new JqError(`error (at <stdin>:1): Cannot index ${kind(entry)} with ${/^-?\d+$/.test(name) ? 'number' : `"${name}"`}`);
}

/** One value, or one on each line, as a streaming API sends them. */
function read(text: string): Json[] {
  try {
    return [JSON.parse(text)];
  } catch (error) {
    const lines = text.split('\n').filter((line) => line.trim() !== '');
    if (lines.length < 2) throw error;
    return lines.map((line) => JSON.parse(line) as Json);
  }
}

export const jq: Command = (ctx, args): Result => {
  const options = flags(args, ['indent']);
  const [filter = '.', file] = options.rest;
  let text = ctx.stdin;
  if (file !== undefined) {
    try {
      text = readFile(ctx, file);
    } catch (error) {
      return failure(`jq: error: Could not open ${file}: ${reasonOf(error)}`, 2);
    }
  }
  if (text === null) return failure('jq: nothing to read: put it behind a pipe, or name a file', 2);
  if (text.trim() === '') return {};
  let values: Json[];
  try {
    values = read(text);
  } catch {
    return failure(`jq: parse error: Invalid literal at line 1, column ${Math.min(text.length, 7)} (the input is not JSON: ${JSON.stringify(text.slice(0, 24))})`, 5);
  }
  try {
    const results = (options.has('s', 'slurp') ? [values] : values).flatMap((value) => run(filter, value, filter));
    return { out: results.map((entry) => `${show(entry, options.has('r', 'raw-output', 'j'), options.has('c', 'compact-output') ? undefined : 2)}${options.has('j') ? '' : '\n'}`).join('') };
  } catch (error) {
    if (error instanceof JqError) return failure(`jq: ${error.message}`, error.message.startsWith('error:') ? 3 : 5);
    return failure(`jq: error: ${reasonOf(error)}`, 5);
  }
};
