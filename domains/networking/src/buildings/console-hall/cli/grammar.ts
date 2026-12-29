/**
 * The way network devices read a line: word by word, every word may be cut
 * short as long as it stays unambiguous, and a question mark asks what could
 * come next. A command is written the way a manual prints it:
 *
 *   'switchport trunk allowed vlan add <vlans:vlans>'
 */

export interface Reading {
  value: unknown;
  /** How many words it took: `gi 1/0/1` is one interface in two. */
  used: number;
}

export interface Kind {
  /** What a question mark shows: `A.B.C.D`. */
  label: string;
  help: string;
  read(words: readonly string[], at: number): Reading | null;
  /** Names that Tab can finish. */
  names?(): readonly string[];
}

export type Kinds = Record<string, Kind>;

/** What was typed in place of the `<slots>`. */
export class Args {
  constructor(private readonly values: ReadonlyMap<string, unknown>) {}
  num(name: string): number {
    return this.values.get(name) as number;
  }
  str(name: string): string {
    return this.values.get(name) as string;
  }
  get<T>(name: string): T {
    return this.values.get(name) as T;
  }
  has(name: string): boolean {
    return this.values.has(name);
  }
}

type Part = string | { name: string; kind: Kind };

export interface Command<C> {
  parts: Part[];
  run(context: C, args: Args): string[] | void;
}

export type Table<C> = Record<string, (context: C, args: Args) => string[] | void>;

/** Turns `{ 'show version': run }` into commands. */
export function commands<C>(kinds: Kinds, table: Table<C>): Command<C>[] {
  return Object.entries(table).map(([text, run]) => ({
    run,
    parts: text.split(' ').map((word): Part => {
      const slot = /^<([\w-]+):([\w-]+)>$/.exec(word);
      if (!slot) return word;
      const kind = kinds[slot[2]];
      if (!kind) throw new Error(`${text}: no kind called ${slot[2]}`);
      return { name: slot[1], kind };
    }),
  }));
}

export interface Word {
  text: string;
  at: number;
}

export function split(line: string): Word[] {
  return [...line.matchAll(/"[^"]*"?|\S+/g)].map((match) => ({ text: match[0].replace(/^"|"$/g, ''), at: match.index }));
}

export type Parsed<C> =
  | { ok: true; command: Command<C>; args: Args }
  /** `at` is the place in the line where the device stopped understanding. */
  | { ok: false; why: 'unknown' | 'ambiguous' | 'incomplete'; at: number; word: string; index: number };

interface Live<C> {
  command: Command<C>;
  part: number;
  values: Map<string, unknown>;
}

interface Walked<C> {
  live: Live<C>[];
  failed?: Extract<Parsed<C>, { ok: false }>;
}

function walk<C>(list: readonly Command<C>[], words: readonly Word[]): Walked<C> {
  let live = list.map((command): Live<C> => ({ command, part: 0, values: new Map() }));
  const texts = words.map((word) => word.text);
  let at = 0;
  while (at < words.length) {
    const word = texts[at].toLowerCase();
    const literals = new Set(live.flatMap(({ command, part }) => (typeof command.parts[part] === 'string' && (command.parts[part] as string).startsWith(word) ? [command.parts[part] as string] : [])));
    const literal = literals.has(word) ? word : literals.size === 1 ? [...literals][0] : null;
    const fail = (why: 'unknown' | 'ambiguous'): Walked<C> => ({ live, failed: { ok: false, why, at: words[at].at, word: texts[at], index: at } });
    if (literal !== null) {
      live = live.filter(({ command, part }) => command.parts[part] === literal).map((entry) => ({ ...entry, part: entry.part + 1 }));
      at += 1;
      continue;
    }
    if (literals.size > 1) return fail('ambiguous');
    let used = 0;
    const next: Live<C>[] = [];
    for (const entry of live) {
      const part = entry.command.parts[entry.part];
      if (part === undefined || typeof part === 'string') continue;
      const reading = part.kind.read(texts, at);
      if (!reading || (used > 0 && reading.used !== used)) continue;
      used = reading.used;
      next.push({ command: entry.command, part: entry.part + 1, values: new Map(entry.values).set(part.name, reading.value) });
    }
    if (next.length === 0) return fail('unknown');
    live = next;
    at += used;
  }
  return { live };
}

export function parse<C>(list: readonly Command<C>[], line: string): Parsed<C> {
  const words = split(line);
  const { live, failed } = walk(list, words);
  if (failed) return failed;
  const done = live.find(({ command, part }) => part === command.parts.length);
  if (done) return { ok: true, command: done.command, args: new Args(done.values) };
  return { ok: false, why: 'incomplete', at: line.trimEnd().length, word: '', index: words.length };
}

export interface Suggestion {
  word: string;
  help: string;
  /** Can be typed as it is; the others stand for a value. */
  literal: boolean;
}

/** What could stand at the end of this line. `<cr>` means that it may also end here. */
export function suggest<C>(list: readonly Command<C>[], line: string, helps: Readonly<Record<string, string>> = {}): Suggestion[] {
  const words = split(line);
  const open = line === '' || /\s$/.test(line) ? '' : (words.pop()?.text ?? '');
  const { live, failed } = walk(list, words);
  if (failed) return [];
  const found = new Map<string, Suggestion>();
  for (const { command, part } of live) {
    const next = command.parts[part];
    if (next === undefined) {
      if (open === '') found.set('<cr>', { word: '<cr>', help: '', literal: false });
    } else if (typeof next === 'string') {
      if (next.startsWith(open.toLowerCase())) found.set(next, { word: next, help: helps[next] ?? '', literal: true });
    } else if (open === '') {
      found.set(next.kind.label, { word: next.kind.label, help: next.kind.help, literal: false });
    } else {
      for (const name of next.kind.names?.() ?? []) if (name.toLowerCase().startsWith(open.toLowerCase())) found.set(name, { word: name, help: '', literal: true });
    }
  }
  const order = (entry: Suggestion) => (entry.word === '<cr>' ? 2 : entry.literal ? 1 : 0);
  return [...found.values()].sort((a, b) => order(a) - order(b) || (a.word < b.word ? -1 : 1));
}

/** What Tab does: finishes the word when there is only one way, or as far as all ways agree. */
export function finish(line: string, options: readonly string[]): { line: string; options: string[] } {
  if (options.length === 0) return { line, options: [] };
  const open = /\s$/.test(line) ? '' : (split(line).at(-1)?.text ?? '');
  const base = line.slice(0, line.length - open.length);
  if (options.length === 1) return { line: `${base}${options[0]} `, options: [] };
  let shared = options[0];
  for (const option of options) while (!option.toLowerCase().startsWith(shared.toLowerCase())) shared = shared.slice(0, -1);
  return { line: shared.length > open.length ? base + shared : line, options: [...options] };
}
