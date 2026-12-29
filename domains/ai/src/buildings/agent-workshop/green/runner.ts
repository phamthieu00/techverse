/**
 * A test runner of a few lines. The tests of this challenge really run, against functions
 * that do exactly what the source text next to them says.
 */

class Failed extends Error {}

const show = (value: unknown) => (typeof value === 'string' ? `'${value}'` : String(value));

export interface Expectation {
  toBe(wanted: unknown): void;
  /** As in Jest: the difference must be smaller than half of 10 to the power of −digits. */
  toBeCloseTo(wanted: number, digits: number): void;
}

export function expect(value: unknown): Expectation {
  return {
    toBe: (wanted) => {
      if (!Object.is(value, wanted)) throw new Failed(`expected ${show(value)} to be ${show(wanted)}`);
    },
    toBeCloseTo: (wanted, digits) => {
      if (typeof value !== 'number' || !(Math.abs(value - wanted) < 10 ** -digits / 2)) throw new Failed(`expected ${show(value)} to be close to ${show(wanted)}`);
    },
  };
}

export interface TestCase<Code> {
  name: string;
  body(code: Code): void;
}

export interface TestResult {
  name: string;
  /** Why it failed, or null if it passed. */
  error: string | null;
}

export function runTests<Code>(code: Code, tests: readonly TestCase<Code>[]): TestResult[] {
  return tests.map(({ name, body }) => {
    try {
      body(code);
      return { name, error: null };
    } catch (error) {
      return { name, error: error instanceof Error ? error.message : String(error) };
    }
  });
}

export const green = (results: readonly TestResult[]) => results.every((result) => result.error === null);

/** What the terminal prints. */
export function printed(command: string, file: string, results: readonly TestResult[]): string {
  const failed = results.filter((result) => result.error !== null).length;
  return [
    `$ ${command}`,
    ` ${failed > 0 ? 'FAIL' : 'PASS'}  ${file}`,
    ...results.flatMap(({ name, error }) => (error === null ? [`   ✓ ${name}`] : [`   ✕ ${name}`, `       ${error}`])),
    ` Tests  ${failed > 0 ? `${failed} failed, ` : ''}${results.length - failed} passed`,
  ].join('\n');
}

export interface DiffLine {
  kind: 'same' | 'added' | 'removed';
  text: string;
}

/** The shortest edit between two texts, line by line. */
export function diff(before: string, after: string): DiffLine[] {
  const a = before.split('\n');
  const b = after.split('\n');
  // longest[i][j]: how many lines a[i…] and b[j…] have in common, in order.
  const longest = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0));
  for (let i = a.length - 1; i >= 0; i--) for (let j = b.length - 1; j >= 0; j--) longest[i][j] = a[i] === b[j] ? longest[i + 1][j + 1] + 1 : Math.max(longest[i + 1][j], longest[i][j + 1]);
  const lines: DiffLine[] = [];
  let i = 0;
  let j = 0;
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) {
      lines.push({ kind: 'same', text: a[i] });
      i += 1;
      j += 1;
    } else if (i < a.length && (j >= b.length || longest[i + 1][j] >= longest[i][j + 1])) lines.push({ kind: 'removed', text: a[i++] });
    else lines.push({ kind: 'added', text: b[j++] });
  }
  return lines;
}
