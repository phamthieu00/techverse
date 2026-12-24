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
  /** Absent for `2>&1`. */
  target?: Word;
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

type Token = { kind: 'word'; word: Word } | { kind: 'op'; op: string };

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

const OPERATORS = ['&&', '||', '2>&1', '&>', '2>>', '2>', '>>', '1>', '|', ';', '>', '<', '&'];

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
  const flush = () => {
    if (word) tokens.push({ kind: 'word', word });
    word = null;
  };

  for (let i = 0; i < line.length; ) {
    const char = line[i];
    if (/\s/.test(char)) {
      flush();
      if (char === '\n') tokens.push({ kind: 'op', op: ';' });
      i++;
      continue;
    }
    if (char === '#' && !word) {
      while (i < line.length && line[i] !== '\n') i++;
      continue;
    }
    if (char === '\\') {
      if (i + 1 >= line.length) throw new ShellSyntaxError('syntax error: unexpected end of line');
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
      tokens.push({ kind: 'op', op });
      i += op.length;
      continue;
    }
    push(char, 'none');
    i++;
  }
  flush();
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
