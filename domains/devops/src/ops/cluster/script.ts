/**
 * The small shell scripts that containers run as their main program:
 * `until nslookup db; do sleep 2; done`, `echo hi; sleep 5; exit 1`.
 * A script is played step by step, because the cluster moves on while it waits.
 */
type Join = ';' | '&&' | '||';

export type Step =
  | { join: Join; run: string }
  | { join: Join; loop: 'until' | 'while'; condition: Step[]; body: Step[] }
  | { join: Join; test: Step[]; then: Step[]; otherwise: Step[] };

/** Cuts a script at `;`, `&&`, `||`, `&` and line ends, but not inside quotes or `$(…)`. */
function segments(text: string): { join: Join; text: string }[] {
  const out: { join: Join; text: string }[] = [];
  let join: Join = ';';
  let part = '';
  let quote = '';
  let depth = 0;
  const flush = (next: Join) => {
    if (part.trim() !== '') out.push({ join, text: part.trim() });
    if (part.trim() !== '' || next !== ';') join = next;
    part = '';
  };
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (quote) {
      if (char === quote) quote = '';
      part += char;
    } else if (char === '"' || char === "'") {
      quote = char;
      part += char;
    } else if (char === '\\' && text[i + 1] === '\n') i++;
    else if (char === '$' && text[i + 1] === '(') {
      depth++;
      part += '$(';
      i++;
    } else if (char === ')' && depth > 0) {
      depth--;
      part += char;
    } else if (depth > 0) part += char;
    else if (char === '#' && /(^|\s)$/.test(part)) while (i + 1 < text.length && text[i + 1] !== '\n') i++;
    else if (text.startsWith('&&', i) || text.startsWith('||', i)) {
      flush(text.slice(i, i + 2) as Join);
      i++;
    } else if (char === ';' || char === '\n') flush(';');
    else part += char;
  }
  flush(';');
  return out;
}

const KEYWORD = /^(until|while|if|do|then|else|done|fi)\b\s*(.*)$/s;

export function parseScript(text: string): Step[] {
  const parts = segments(text);
  let at = 0;
  const block = (ends: string[]): Step[] => {
    const steps: Step[] = [];
    while (at < parts.length) {
      const { join, text: code } = parts[at];
      const [, word, rest] = KEYWORD.exec(code) ?? [];
      if (word && ends.includes(word)) return steps;
      // What follows a keyword on the same line belongs to the block it opens.
      const open = () => {
        if (rest) parts[at] = { join: ';', text: rest };
        else at++;
      };
      const enter = () => {
        const tail = KEYWORD.exec(parts[at]?.text ?? '')?.[2];
        if (tail) parts[at] = { join: ';', text: tail };
        else at++;
      };
      if (word === 'until' || word === 'while') {
        open();
        const condition = block(['do']);
        enter();
        const body = block(['done']);
        at++;
        steps.push({ join, loop: word, condition, body });
      } else if (word === 'if') {
        open();
        const test = block(['then']);
        enter();
        const then = block(['else', 'fi']);
        let otherwise: Step[] = [];
        if (/^else\b/.test(parts[at]?.text ?? '')) {
          enter();
          otherwise = block(['fi']);
        }
        at++;
        steps.push({ join, test, then, otherwise });
      } else {
        at++;
        if (!word) steps.push({ join, run: code });
      }
    }
    return steps;
  };
  return block([]);
}

export interface ScriptIo {
  exec(line: string): { out: string; err: string; code: number };
  print(text: string): void;
}

/** Plays a script. Yields the seconds until it wants to go on, and returns its exit code. */
export function* play(steps: readonly Step[], io: ScriptIo): Generator<number, number> {
  const state = { exit: null as number | null, strict: false };
  function* run(list: readonly Step[]): Generator<number, number> {
    let code = 0;
    for (const step of list) {
      if (state.exit !== null) return state.exit;
      if ((step.join === '&&' && code !== 0) || (step.join === '||' && code === 0)) continue;
      if ('loop' in step) {
        for (;;) {
          let waited = 0;
          const pass = yield* count(step.condition, (seconds) => (waited += seconds));
          if (state.exit !== null) return state.exit;
          if ((pass === 0) === (step.loop === 'until')) break;
          yield* count(step.body, (seconds) => (waited += seconds));
          if (state.exit !== null) return state.exit;
          if (waited === 0) yield 1;
        }
        code = 0;
        continue;
      }
      if ('test' in step) {
        const pass = yield* run(step.test);
        if (state.exit === null) code = yield* run(pass === 0 ? step.then : step.otherwise);
        continue;
      }
      const line = step.run.replace(/^exec\s+/, '');
      const sleep = /^(?:\/bin\/)?sleep\s+(\d+(?:\.\d+)?|infinity)([smhd]?)$/.exec(line);
      const exit = /^exit(?:\s+(\d+))?$/.exec(line);
      if (sleep) {
        yield sleep[1] === 'infinity' ? 1e9 : Math.max(1, Math.round(Number(sleep[1]) * { '': 1, s: 1, m: 60, h: 3600, d: 86_400 }[sleep[2] as '' | 's']));
        code = 0;
      } else if (exit) {
        state.exit = exit[1] === undefined ? code : Number(exit[1]);
        return state.exit;
      } else if (/^set\s+-\w*e/.test(line)) state.strict = true;
      else if (/^(set|trap)\b/.test(line)) code = 0;
      else {
        const result = io.exec(line);
        if (result.err) io.print(result.err);
        if (result.out) io.print(result.out);
        code = result.code;
        // Programs take a moment; the words of the shell itself do not.
        if (!/^(echo|true|false|cd|date|cat|\w+=)/.test(line)) yield 1;
      }
      if (state.strict && code !== 0) {
        state.exit = code;
        return code;
      }
    }
    return code;
  }
  function* count(list: readonly Step[], waited: (seconds: number) => void): Generator<number, number> {
    const inner = run(list);
    for (;;) {
      const next = inner.next();
      if (next.done) return next.value;
      waited(next.value);
      yield next.value;
    }
  }
  return yield* run(steps);
}
