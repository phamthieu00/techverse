import { failure, flags, type Command } from '@techverse/practice-room';

/** Sums at the prompt: how much memory does this take? */

class SumError extends Error {}

/** `+ - * / // % **`, brackets and numbers, with the usual order. */
export function compute(text: string): number {
  const tokens = text.match(/\d+(?:\.\d+)?(?:e[+-]?\d+)?|\*\*|\/\/|[-+*/%()]|\S/gi) ?? [];
  let at = 0;
  const atom = (): number => {
    const token = tokens[at++];
    if (token === '-') return -power();
    if (token === '(') {
      const value = sum();
      if (tokens[at++] !== ')') throw new SumError("'(' was never closed");
      return value;
    }
    if (token === undefined || !/^\d/.test(token)) throw new SumError('invalid syntax');
    return Number(token);
  };
  const power = (): number => {
    const base = atom();
    if (tokens[at] !== '**') return base;
    at++;
    return base ** power();
  };
  const product = (): number => {
    let value = power();
    while (['*', '/', '//', '%'].includes(tokens[at])) {
      const sign = tokens[at++];
      const next = power();
      if (next === 0 && sign !== '*') throw new SumError('division by zero');
      value = sign === '*' ? value * next : sign === '/' ? value / next : sign === '//' ? Math.floor(value / next) : value % next;
    }
    return value;
  };
  const sum = (): number => {
    let value = product();
    while (tokens[at] === '+' || tokens[at] === '-') value += tokens[at++] === '+' ? product() : -product();
    return value;
  };
  const value = sum();
  if (at < tokens.length) throw new SumError('invalid syntax');
  return value;
}

const text = (value: number): string => (Number.isInteger(value) ? String(value) : String(Number(value.toPrecision(12))));

const python: Command = (ctx, args) => {
  if (args[0] === '--version' || args[0] === '-V') return { out: 'Python 3.12.3\n' };
  if (args[0] === '-m' && args[1] === 'json.tool') {
    try {
      return { out: `${JSON.stringify(JSON.parse(ctx.stdin ?? ''), null, 4)}\n` };
    } catch {
      return failure('Expecting value: line 1 column 1 (char 0)');
    }
  }
  const code = args[0] === '-c' ? /^\s*print\((.*)\)\s*;?\s*$/s.exec(args[1] ?? '')?.[1] : undefined;
  if (code === undefined) return failure('python3: this lab has no real Python. It can do sums, `python3 -c "print(8.6e9 / 1024**3)"`, and `python3 -m json.tool`.', 2);
  try {
    // round(x, 2) is what people wrap around such a sum.
    const round = /^round\((.*),\s*(\d+)\)$/s.exec(code.trim());
    const value = compute(round ? round[1] : code);
    return { out: `${round ? text(Number(value.toFixed(Number(round[2])))) : text(value)}\n` };
  } catch (error) {
    if (!(error instanceof SumError)) throw error;
    if (error.message === 'division by zero') return failure('Traceback (most recent call last):\n  File "<string>", line 1, in <module>\nZeroDivisionError: division by zero');
    return failure(`  File "<string>", line 1\n    print(${code})\nSyntaxError: ${error.message} (this lab only does sums)`);
  }
};

const bc: Command = (ctx, args) => {
  if (ctx.stdin === null) return failure('bc: give it a sum through a pipe, for example: echo "16 * 4000 * 147456 / 1024^3" | bc -l');
  const exact = flags(args).has('l');
  let out = '';
  for (const line of ctx.stdin.split('\n').filter((entry) => entry.trim() !== '')) {
    const scale = /scale\s*=\s*(\d+)\s*;?/.exec(line);
    try {
      const value = compute(line.replace(/scale\s*=\s*\d+\s*;?/, '').replaceAll('^', '**'));
      const digits = scale ? Number(scale[1]) : exact ? 10 : 0;
      out += `${Number.isInteger(value) ? value : (Math.trunc(value * 10 ** digits) / 10 ** digits).toFixed(digits)}\n`;
    } catch (error) {
      if (!(error instanceof SumError)) throw error;
      return { out, err: '(standard_in) 1: syntax error\n', code: 1 };
    }
  }
  return { out };
};

export const NUMBER_COMMANDS: Record<string, Command> = { bc, python: python, python3: python };
