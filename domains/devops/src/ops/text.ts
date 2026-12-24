/** A unified diff of two texts, with three lines of context; empty when they are the same. */
export function unified(before: string, after: string, names: [string, string]): string {
  const [a, b] = [before.split('\n'), after.split('\n')];
  const lengths = Array.from({ length: a.length + 1 }, () => new Uint16Array(b.length + 1));
  for (let i = a.length - 1; i >= 0; i--) for (let j = b.length - 1; j >= 0; j--) lengths[i][j] = a[i] === b[j] ? lengths[i + 1][j + 1] + 1 : Math.max(lengths[i + 1][j], lengths[i][j + 1]);
  const lines: { mark: ' ' | '-' | '+'; text: string; i: number; j: number }[] = [];
  let [i, j] = [0, 0];
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) lines.push({ mark: ' ', text: a[i], i: i++, j: j++ });
    else if (i < a.length && (j >= b.length || lengths[i + 1][j] >= lengths[i][j + 1])) lines.push({ mark: '-', text: a[i], i: i++, j });
    else lines.push({ mark: '+', text: b[j], i, j: j++ });
  }
  const near = lines.map((_, index) => lines.slice(Math.max(0, index - 3), index + 4).some((line) => line.mark !== ' '));
  let out = '';
  for (let at = 0; at < lines.length; at++) {
    if (!near[at]) continue;
    let end = at;
    while (end < lines.length && near[end]) end++;
    const hunk = lines.slice(at, end);
    const count = (skip: string) => hunk.filter((line) => line.mark !== skip).length;
    out += `@@ -${hunk[0].i + 1},${count('+')} +${hunk[0].j + 1},${count('-')} @@\n${hunk.map((line) => `${line.mark}${line.text}\n`).join('')}`;
    at = end;
  }
  return out === '' ? '' : `--- ${names[0]}\n+++ ${names[1]}\n${out}`;
}

/** `30s`, `5m`, `1h30m`, `0` or plain seconds; NaN when it is none of these. */
export function seconds(text: string): number {
  if (/^\d+$/.test(text)) return Number(text);
  const parts = [...text.matchAll(/(\d+(?:\.\d+)?)(ms|h|m|s)/g)];
  if (parts.length === 0 || parts.map((part) => part[0]).join('') !== text) return NaN;
  return parts.reduce((sum, [, value, unit]) => sum + Number(value) * { ms: 0.001, s: 1, m: 60, h: 3600 }[unit as 's']!, 0);
}
