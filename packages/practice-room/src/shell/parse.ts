/** The part of POSIX shell grammar the lab terminal understands: quoting, pipes, lists and redirections. */
export interface WordPart {
  text: string;
  quote: 'none' | 'single' | 'double';
  /** `$(…)`: the command whose output goes here. */
  command?: string;
}
export type Word = WordPart[];

export interface Redirect {
  stream: 'out' | 'err' | 'both' | 'in';
  append: boolean;
  /** Absent for `2>&1` and for text that is given in place. */
  target?: Word;
  /** What `<<END` or `<<<` hands to the command. */
  body?: Word;
}

export interface SimpleCommand {
  words: Word[];
  redirects: Redirect[];
}

export interface Pipeline {
  commands: SimpleCommand[];
  /** How this pipeline is joined to the one before it. */
  join: ';' | '&&' | '||';
}

export class ShellSyntaxError extends Error {}

type Token = { kind: 'word'; word: Word } | { kind: 'op'; op: string; body?: Word };

/** Where the `)` is that closes the `$(` at `start`. */
function closing(line: string, start: number): number {
  let depth = 0;
  for (let i = start + 1; i < line.length; i++) {
    if (line[i] === "'") i = Math.max(i, line.indexOf("'", i + 1));
    else if (line[i] === '(') depth++;
    else if (line[i] === ')' && --depth === 0) return i;
  }
  throw new ShellSyntaxError('unexpected EOF while looking for matching `)\'');
}

const OPERATORS = ['&&', '||', '2>&1', '&>', '2>>', '2>', '>>', '1>', '<<<', '<<', '|', ';', '>', '<', '&'];

/** `<<END`, `<<-END` or `<<'END'` at `start`: the word that ends the text, and how to treat the text. */
function hereMark(line: string, start: number): { end: string; literal: boolean; tabs: boolean; length: number } | null {
  const match = /^<<(-?)[ \t]*(?:'([^'\n]+)'|"([^"\n]+)"|\\?([\w.-]+))/.exec(line.slice(start));
  return match && { end: match[2] ?? match[3] ?? match[4], literal: match[4] === undefined || match[0].includes('\\'), tabs: match[1] === '-', length: match[0].length };
}

/** Text in double quotes, or in a here-document: `$(…)` stands apart, a backslash protects. */
function doubleQuoted(text: string, escapes: string): Word {
  const word: Word = [];
  let plain = '';
  for (let i = 0; i < text.length; ) {
    if (text.startsWith('$(', i)) {
      const end = closing(text, i);
      word.push({ text: plain, quote: 'double' }, { text: '', quote: 'double', command: text.slice(i + 2, end) });
      plain = '';
      i = end + 1;
      continue;
    }
    if (text[i] === '\\' && text[i + 1] === '$') {
      word.push({ text: plain, quote: 'double' }, { text: '$', quote: 'single' });
      plain = '';
      i += 2;
      continue;
    }
    if (text[i] === '\\' && escapes.includes(text[i + 1] ?? ' ')) i++;
    plain += text[i++];
  }
  word.push({ text: plain, quote: 'double' });
  return word;
}

export interface Loop {
  name: string;
  list: string;
  body: string;
  /** What follows `done`, and the sign between the two. */
  rest: string;
  join: string;
}

/** `for NAME in WORDS; do …; done`, on one line or on several, with other commands behind it. */
export function loopOf(line: string): Loop | null {
  const match = /^\s*for\s+([A-Za-z_]\w*)\s+in\s+([^;\n]*?)\s*[;\n]\s*do\s+([\s\S]+?)[\s;]*[;\n]\s*done(?:\s*(;|\n|&&|\|(?!\|))\s*([\s\S]*?))?\s*$/.exec(line);
  if (!match) return null;
  const [, name, words, body, join = '', rest = ''] = match;
  const list = words.replace(/\{(\d+)\.\.(\d+)\}/g, (_, from: string, to: string) => Array.from({ length: Math.min(200, Math.max(0, Number(to) - Number(from) + 1)) }, (_entry, index) => Number(from) + index).join(' '));
  return { name, list, body, rest, join };
}

/** Whether a command goes on in the next line: after a backslash, inside a here-document, or before the `done` of a loop. */
export function isUnfinished(text: string): boolean {
  const waiting: { end: string; tabs: boolean }[] = [];
  const lines = text.split('\n');
  for (const [index, line] of lines.entries()) {
    if (waiting.length > 0) {
      if ((waiting[0].tabs ? line.replace(/^\t+/, '') : line) === waiting[0].end) waiting.shift();
      continue;
    }
    let quote = '';
    for (let i = 0; i < line.length; i++) {
      const char = line[i];
      if (quote !== '') {
        if (char === '\\' && quote === '"') i++;
        else if (char === quote) quote = '';
      } else if (char === '\\') {
        if (i === line.length - 1 && index === lines.length - 1) return true;
        i++;
      } else if (char === "'" || char === '"') quote = char;
      else if (char === '#' && (i === 0 || /\s/.test(line[i - 1]))) break;
      else if (line.startsWith('<<<', i)) i += 2;
      else if (line.startsWith('<<', i)) {
        const mark = hereMark(line, i);
        if (!mark) break;
        waiting.push(mark);
        i += mark.length - 1;
      }
    }
  }
  return waiting.length > 0 || (/^\s*for\s+\w+\s+in\s/.test(text) && !/\bdone\b/.test(text));
}

/** The commands of a script, with those that go over several lines in one piece. */
export function commandsOf(text: string): string[] {
  const lines: string[] = [];
  for (const line of text.split('\n')) {
    const last = lines.at(-1);
    if (last !== undefined && isUnfinished(last)) lines[lines.length - 1] = `${last}\n${line}`;
    else lines.push(line);
  }
  return lines;
}

function tokenize(line: string): Token[] {
  const tokens: Token[] = [];
  let word: Word | null = null;
  const push = (text: string, quote: WordPart['quote']) => {
    word ??= [];
    const last = word[word.length - 1];
    if (last && last.quote === quote && last.command === undefined) last.text += text;
    else word.push({ text, quote });
  };
  const substitute = (start: number, quote: WordPart['quote']): number => {
    const end = closing(line, start);
    word ??= [];
    word.push({ text: '', quote, command: line.slice(start + 2, end) });
    return end + 1;
  };
  /** Here-documents whose text starts on the next line. */
  const waiting: { token: Token; mark: NonNullable<ReturnType<typeof hereMark>> }[] = [];
  const flush = () => {
    if (word) tokens.push({ kind: 'word', word });
    word = null;
  };

  for (let i = 0; i < line.length; ) {
    const char = line[i];
    if (/\s/.test(char)) {
      flush();
      i++;
      if (char !== '\n') continue;
      for (const { token, mark } of waiting.splice(0)) {
        const lines: string[] = [];
        for (;;) {
          if (i >= line.length) throw new ShellSyntaxError(`here-document delimited by end-of-file (wanted \`${mark.end}')`);
          const stop = line.indexOf('\n', i);
          const raw = line.slice(i, stop < 0 ? line.length : stop);
          i = stop < 0 ? line.length : stop + 1;
          const own = mark.tabs ? raw.replace(/^\t+/, '') : raw;
          if (own === mark.end) break;
          lines.push(`${own}\n`);
        }
        const text = lines.join('');
        if (token.kind === 'op') token.body = mark.literal ? [{ text, quote: 'single' }] : doubleQuoted(text, '\\`');
      }
      tokens.push({ kind: 'op', op: ';' });
      continue;
    }
    if (char === '#' && !word) {
      while (i < line.length && line[i] !== '\n') i++;
      continue;
    }
    if (char === '\\') {
      if (i + 1 >= line.length) throw new ShellSyntaxError('syntax error: unexpected end of line');
      if (line[i + 1] === '\n') {
        i += 2;
        continue;
      }
      push(line[i + 1], 'single');
      i += 2;
      continue;
    }
    if (char === "'") {
      const end = line.indexOf("'", i + 1);
      if (end < 0) throw new ShellSyntaxError("unexpected EOF while looking for matching `''");
      push(line.slice(i + 1, end), 'single');
      i = end + 1;
      continue;
    }
    if (char === '"') {
      let text = '';
      let j = i + 1;
      while (j < line.length && line[j] !== '"') {
        if (line.startsWith('$(', j)) {
          push(text, 'double');
          text = '';
          j = substitute(j, 'double');
          continue;
        }
        if (line[j] === '\\' && '"\\$`'.includes(line[j + 1] ?? '')) j++;
        text += line[j++];
      }
      if (j >= line.length) throw new ShellSyntaxError('unexpected EOF while looking for matching `"\'');
      push(text, 'double');
      i = j + 1;
      continue;
    }
    if (char === '`') throw new ShellSyntaxError('backticks are not available in this lab shell, write $(command) instead');
    if (line.startsWith('$(', i)) {
      i = substitute(i, 'none');
      continue;
    }
    // `2>` is a redirection only at the start of a word: `file2>x` writes to x.
    const op = OPERATORS.find((candidate) => line.startsWith(candidate, i) && !(/^\d/.test(candidate) && word));
    if (op) {
      flush();
      const token: Token = { kind: 'op', op };
      tokens.push(token);
      i += op.length;
      if (op === '<<') {
        const mark = hereMark(line, i - 2);
        if (!mark) throw new ShellSyntaxError("syntax error near unexpected token `newline'");
        waiting.push({ token, mark });
        i += mark.length - 2;
      }
      continue;
    }
    push(char, 'none');
    i++;
  }
  flush();
  if (waiting.length > 0) throw new ShellSyntaxError(`here-document delimited by end-of-file (wanted \`${waiting[0].mark.end}')`);
  return tokens;
}

export function parseLine(line: string): Pipeline[] {
  const tokens = tokenize(line);
  const pipelines: Pipeline[] = [];
  let join: Pipeline['join'] = ';';
  let commands: SimpleCommand[] = [];
  let current: SimpleCommand = { words: [], redirects: [] };

  const endCommand = (op: string) => {
    if (current.words.length === 0) throw new ShellSyntaxError(`syntax error near unexpected token \`${op}'`);
    commands.push(current);
    current = { words: [], redirects: [] };
  };

  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i];
    if (token.kind === 'word') {
      current.words.push(token.word);
      continue;
    }
    const { op } = token;
    if (op === '|') {
      endCommand(op);
      if (!tokens.slice(i + 1).some((entry) => entry.kind === 'word')) throw new ShellSyntaxError('syntax error: unexpected end of line');
    } else if (op === ';' || op === '&&' || op === '||' || op === '&') {
      if (current.words.length === 0 && commands.length === 0 && op === ';') continue;
      endCommand(op);
      pipelines.push({ commands, join });
      commands = [];
      join = op === '&' ? ';' : op;
    } else if (op === '2>&1') {
      current.redirects.push({ stream: 'err', append: true });
    } else if (op === '<<') {
      current.redirects.push({ stream: 'in', append: false, body: token.body ?? [] });
    } else if (op === '<<<') {
      const next = tokens[++i];
      if (next?.kind !== 'word') throw new ShellSyntaxError("syntax error near unexpected token `newline'");
      current.redirects.push({ stream: 'in', append: false, body: [...next.word, { text: '\n', quote: 'single' }] });
    } else {
      const next = tokens[++i];
      if (next?.kind !== 'word') throw new ShellSyntaxError("syntax error near unexpected token `newline'");
      const stream = op === '<' ? 'in' : op === '&>' ? 'both' : op.startsWith('2') ? 'err' : 'out';
      current.redirects.push({ stream, append: op.endsWith('>>'), target: next.word });
    }
  }
  if (current.words.length > 0 || commands.length > 0) {
    endCommand('newline');
    pipelines.push({ commands, join });
  }
  return pipelines;
}

/** Turns a shell pattern into a regular expression; `*` stops at a slash unless told otherwise. */
export function globToRegExp(pattern: string, crossSlash = false): RegExp {
  let source = '';
  for (let i = 0; i < pattern.length; i++) {
    const char = pattern[i];
    if (char === '*') source += crossSlash ? '.*' : '[^/]*';
    else if (char === '?') source += crossSlash ? '.' : '[^/]';
    else if (char === '[' && pattern.indexOf(']', i + 1) > 0) {
      const end = pattern.indexOf(']', i + 1);
      source += pattern.slice(i, end + 1).replace(/^\[!/, '[^');
      i = end;
    } else source += char.replace(/[.+^${}()|\\[\]]/g, '\\$&');
  }
  return new RegExp(`^${source}$`, 's');
}

/** Basic regular expressions (grep, sed) treat `+ ? | ( ) { }` as plain characters unless escaped. */
export function basicToRegExp(pattern: string, flags = ''): RegExp {
  let source = '';
  for (let i = 0; i < pattern.length; i++) {
    const char = pattern[i];
    if (char === '\\' && i + 1 < pattern.length) {
      const next = pattern[++i];
      source += '+?|(){}'.includes(next) ? next : `\\${next}`;
    } else source += '+?|(){}'.includes(char) ? `\\${char}` : char;
  }
  return new RegExp(source, flags);
}
