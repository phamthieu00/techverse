import { stringify } from 'yaml';
import { decode, digest, encode } from './cluster/units';

/** The part of Go templates that Helm charts live on, and that `docker --format` and `kubectl -o go-template` take. */
export class TemplateError extends Error {}

type Node =
  | { kind: 'text'; text: string }
  | { kind: 'print'; code: string }
  | { kind: 'if' | 'with'; branches: { code: string | null; body: Node[] }[] }
  | { kind: 'range'; code: string; body: Node[]; otherwise: Node[] };

type Functions = Record<string, (...args: never[]) => unknown>;

interface Scope {
  dot: unknown;
  variables: Map<string, unknown>;
}

export class Templates {
  private readonly named = new Map<string, Node[]>();
  private readonly root: unknown;
  private readonly functions: Functions;
  /** What stands for a value that is not there. */
  private readonly missing: string;
  private file = '';

  constructor(root: unknown, { functions = {}, missing = '' }: { functions?: Functions; missing?: string } = {}) {
    this.root = root;
    this.functions = { ...FUNCTIONS, ...functions };
    this.missing = missing;
  }

  /** Reads a file. What it defines can be used by every other one. */
  parse(file: string, text: string): Node[] {
    // `{{-` eats the space before it, `-}}` the space behind it.
    const trimmed = text.replace(/\s*\{\{- /g, '{{ ').replace(/ -\}\}\s*/g, ' }}').replace(/\s*\{\{-\/\*/g, '{{/*').replace(/\*\/-\}\}\s*/g, '*/}}').replace(/\{\{\/\*[\s\S]*?\*\/\}\}/g, '');
    const parts = trimmed.split(/(\{\{[\s\S]*?\}\})/);
    let at = 0;
    const line = () => parts.slice(0, at).join('').split('\n').length;
    const body = (stops: string[]): { nodes: Node[]; stop: string } => {
      const nodes: Node[] = [];
      while (at < parts.length) {
        const part = parts[at++];
        if (!part.startsWith('{{')) {
          if (part !== '') nodes.push({ kind: 'text', text: part });
          continue;
        }
        if (!part.endsWith('}}')) throw new TemplateError(`parse error at (${file}:${line()}): unclosed action`);
        const code = part.slice(2, -2).trim();
        const [word] = code.split(/\s+/);
        const rest = code.slice(word.length).trim();
        if (stops.includes(word)) return { nodes, stop: code };
        if (word === 'if' || word === 'with') {
          const branches: { code: string | null; body: Node[] }[] = [];
          let test: string | null = rest;
          for (;;) {
            const inner = body(['else', 'end']);
            branches.push({ code: test, body: inner.nodes });
            if (inner.stop === 'end') break;
            test = /^else\s+(?:if|with)\s+/.test(inner.stop) ? inner.stop.replace(/^else\s+(?:if|with)\s+/, '') : null;
          }
          nodes.push({ kind: word, branches });
        } else if (word === 'range') {
          const inner = body(['else', 'end']);
          nodes.push({ kind: 'range', code: rest, body: inner.nodes, otherwise: inner.stop === 'else' ? body(['end']).nodes : [] });
        } else if (word === 'define') this.named.set(rest.replace(/"/g, ''), body(['end']).nodes);
        else if (word === 'end' || word === 'else') throw new TemplateError(`parse error at (${file}:${line()}): unexpected {{${word}}}`);
        else nodes.push({ kind: 'print', code });
      }
      if (stops.length > 0) throw new TemplateError(`parse error at (${file}:${line()}): unexpected EOF`);
      return { nodes, stop: '' };
    };
    return body([]).nodes;
  }

  render(file: string, nodes: Node[]): string {
    this.file = file;
    return this.run(nodes, { dot: this.root, variables: new Map() });
  }

  private run(nodes: Node[], scope: Scope): string {
    let out = '';
    for (const node of nodes) {
      if (node.kind === 'text') out += node.text;
      else if (node.kind === 'print') {
        const assign = /^\$(\w+)\s*:?=\s*([\s\S]+)$/.exec(node.code);
        if (assign) scope.variables.set(assign[1], this.evaluate(assign[2], scope));
        else out += show(this.evaluate(node.code, scope) ?? this.missing);
      } else if (node.kind === 'range') {
        const names = /^(?:\$(\w+)\s*,\s*)?\$(\w+)\s*:=\s*([\s\S]+)$/.exec(node.code);
        const list = this.evaluate(names ? names[3] : node.code, scope);
        const entries: [unknown, unknown][] = Array.isArray(list) ? list.map((value, index) => [index, value]) : typeof list === 'object' && list !== null ? Object.entries(list).sort(([a], [b]) => (a < b ? -1 : 1)) : [];
        if (entries.length === 0) out += this.run(node.otherwise, scope);
        for (const [key, value] of entries) {
          const variables = new Map(scope.variables);
          if (names?.[1]) variables.set(names[1], key);
          if (names) variables.set(names[2], value);
          out += this.run(node.body, { dot: value, variables });
        }
      } else {
        for (const { code, body } of node.branches) {
          const value = code === null ? true : this.evaluate(code, scope);
          if (!truthy(value)) continue;
          out += this.run(body, node.kind === 'with' && code !== null ? { ...scope, dot: value } : scope);
          break;
        }
      }
    }
    return out;
  }

  private evaluate(code: string, scope: Scope): unknown {
    const stages = split(code, '|');
    let value: unknown;
    stages.forEach((stage, index) => {
      value = this.call(split(stage, ' '), scope, index > 0 ? [value] : [], code);
    });
    return value;
  }

  private call(words: string[], scope: Scope, piped: unknown[], code: string): unknown {
    const [name, ...rest] = words;
    if (piped.length === 0 && rest.length === 0 && !Object.hasOwn(this.functions, name)) return this.value(name, scope, code);
    const args = () => [...rest.map((word) => this.value(word, scope, code)), ...piped];
    if (name === 'include' || name === 'template') {
      const [which, dot] = args() as [string, unknown];
      const found = this.named.get(which);
      if (!found) throw this.fail(code, `error calling include: template: no template "${which}" associated with template "gotpl"`);
      return this.run(found, { dot: dot ?? scope.dot, variables: new Map() });
    }
    // Lazy, so that `and .Values.a .Values.a.b` stops early.
    if (name === 'and' || name === 'or') {
      let last: unknown;
      for (const word of rest) {
        last = this.value(word, scope, code);
        if (truthy(last) === (name === 'or')) return last;
      }
      return piped.length > 0 ? piped[0] : last;
    }
    if (!Object.hasOwn(this.functions, name)) throw new TemplateError(`parse error at (${this.file}): function "${name}" not defined`);
    try {
      return (this.functions[name] as (...values: unknown[]) => unknown)(...args());
    } catch (error) {
      if (error instanceof TemplateError) throw error;
      throw this.fail(code, `error calling ${name}: ${(error as Error).message}`);
    }
  }

  private fail(code: string, message: string): TemplateError {
    return new TemplateError(`execution error at (${this.file}): <${code}>: ${message}`);
  }

  private value(word: string, scope: Scope, code: string): unknown {
    if (word.startsWith('(')) {
      const end = word.lastIndexOf(')');
      const inner = this.evaluate(word.slice(1, end), scope);
      return walk(inner, word.slice(end + 1));
    }
    if (/^"/.test(word)) return JSON.parse(word) as string;
    if (/^`/.test(word)) return word.slice(1, -1);
    if (/^-?\d+(\.\d+)?$/.test(word)) return Number(word);
    if (word === 'true' || word === 'false') return word === 'true';
    if (word === 'nil') return null;
    const path = /^(\$\w*)?((?:\.[\w-]+)*)\.?$/.exec(word);
    if (!path) throw new TemplateError(`parse error at (${this.file}): function "${word}" not defined`);
    const base = path[1] === undefined ? scope.dot : path[1] === '$' ? this.root : scope.variables.get(path[1].slice(1));
    if (path[1] !== undefined && path[1] !== '$' && !scope.variables.has(path[1].slice(1))) throw new TemplateError(`parse error at (${this.file}): undefined variable "${path[1]}"`);
    try {
      return walk(base, path[2]);
    } catch (error) {
      throw this.fail(code, (error as Error).message);
    }
  }
}

function walk(base: unknown, path: string): unknown {
  let current = base;
  for (const key of path.split('.').filter(Boolean)) {
    if (current === null || current === undefined) throw new Error(`nil pointer evaluating interface {}.${key}`);
    current = (current as Record<string, unknown>)[key];
  }
  return current;
}

/** Splits at a separator outside of quotes and brackets. */
function split(code: string, by: '|' | ' '): string[] {
  const parts: string[] = [];
  let [current, depth, quote] = ['', 0, ''];
  for (let i = 0; i < code.length; i++) {
    const char = code[i];
    if (quote) {
      if (char === '\\' && quote === '"') current += code[i++];
      else if (char === quote) quote = '';
    } else if (char === '"' || char === '`') quote = char;
    else if (char === '(') depth++;
    else if (char === ')') depth--;
    else if (depth === 0 && (by === ' ' ? /\s/.test(char) : char === by)) {
      if (current.trim() !== '') parts.push(current.trim());
      current = '';
      continue;
    }
    current += code[i];
  }
  if (current.trim() !== '') parts.push(current.trim());
  return parts;
}

const truthy = (value: unknown): boolean => (Array.isArray(value) ? value.length > 0 : typeof value === 'object' && value !== null ? Object.keys(value).length > 0 : Boolean(value));
const show = (value: unknown): string => (value === undefined || value === null ? '' : Array.isArray(value) ? `[${value.map(show).join(' ')}]` : typeof value === 'object' ? `map[${Object.entries(value).map(([key, entry]) => `${key}:${show(entry)}`).join(' ')}]` : String(value));
const toYaml = (value: unknown): string => stringify(value ?? null, { lineWidth: 0 }).replace(/\n$/, '');
const indent = (count: number, text: string): string => text.split('\n').map((line) => (line === '' ? line : ' '.repeat(count) + line)).join('\n');

/** The arguments in the order Go passes them: a piped value comes last. */
const FUNCTIONS: Functions = {
  default: (usual: unknown, value: unknown) => (truthy(value) ? value : usual),
  quote: (value: unknown) => (value === undefined || value === null ? '' : JSON.stringify(show(value))),
  squote: (value: unknown) => `'${show(value)}'`,
  upper: (text: string) => text.toUpperCase(),
  lower: (text: string) => text.toLowerCase(),
  title: (text: string) => text.replace(/\b\w/g, (char) => char.toUpperCase()),
  trim: (text: string) => text.trim(),
  trunc: (length: number, text: string) => text.slice(0, length),
  trimSuffix: (end: string, text: string) => (text.endsWith(end) ? text.slice(0, -end.length) : text),
  trimPrefix: (start: string, text: string) => (text.startsWith(start) ? text.slice(start.length) : text),
  replace: (from: string, to: string, text: string) => text.replaceAll(from, to),
  contains: (part: string, text: string) => text.includes(part),
  hasPrefix: (start: string, text: string) => text.startsWith(start),
  hasKey: (map: Record<string, unknown>, key: string) => key in map,
  indent: (count: number, text: string) => indent(count, text),
  nindent: (count: number, text: string) => `\n${indent(count, text)}`,
  toYaml: (value: unknown) => toYaml(value),
  toJson: (value: unknown) => JSON.stringify(value),
  printf: (format: string, ...values: unknown[]) => format.replace(/%[svdq%]/g, (kind) => (kind === '%%' ? '%' : kind === '%q' ? JSON.stringify(show(values.shift())) : show(values.shift()))),
  eq: (a: unknown, ...others: unknown[]) => others.includes(a),
  ne: (a: unknown, b: unknown) => a !== b,
  not: (value: unknown) => !truthy(value),
  gt: (a: number, b: number) => a > b,
  ge: (a: number, b: number) => a >= b,
  lt: (a: number, b: number) => a < b,
  le: (a: number, b: number) => a <= b,
  add: (...values: number[]) => values.reduce((sum, value) => sum + value, 0),
  int: (value: unknown) => Math.trunc(Number(value)) || 0,
  len: (value: unknown) => (typeof value === 'object' && value !== null ? Object.keys(value).length : show(value).length),
  index: (holder: unknown, ...keys: (string | number)[]) => keys.reduce<unknown>((value, key) => (value === null || value === undefined ? undefined : (value as Record<string, unknown>)[key]), holder),
  println: (...values: unknown[]) => `${values.map(show).join(' ')}\n`,
  b64enc: (text: string) => encode(text),
  b64dec: (text: string) => decode(text) ?? '',
  sha256sum: (text: string) => digest(text),
  list: (...values: unknown[]) => values,
  dict: (...values: unknown[]) => Object.fromEntries(values.flatMap((value, index) => (index % 2 === 0 ? [[String(value), values[index + 1]]] : []))),
  empty: (value: unknown) => !truthy(value),
  coalesce: (...values: unknown[]) => values.find(truthy),
  ternary: (yes: unknown, no: unknown, test: unknown) => (test ? yes : no),
  required: (message: string, value: unknown) => {
    if (value === undefined || value === null || value === '') throw new TemplateError(message);
    return value;
  },
  fail: (message: string) => {
    throw new TemplateError(message);
  },
};

/** Fills one template that was given on a command line. */
export function fill(template: string, root: unknown, functions: Functions = {}): string {
  const engine = new Templates(root, { functions, missing: '<no value>' });
  return engine.render('output', engine.parse('output', template));
}
