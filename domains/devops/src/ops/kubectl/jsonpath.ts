import { KubectlError } from './call';

/** kubectl's JSONPath: `{.items[*].metadata.name}`, filters, `range … end`, and text in quotes. */
type Part = { text: string } | { path: string } | { range: string; body: Part[] };

function parse(template: string): Part[] {
  const stack: { parts: Part[]; range?: string }[] = [{ parts: [] }];
  const top = () => stack[stack.length - 1];
  let at = 0;
  while (at < template.length) {
    const open = template.indexOf('{', at);
    if (open < 0) {
      top().parts.push({ text: template.slice(at) });
      break;
    }
    if (open > at) top().parts.push({ text: template.slice(at, open) });
    let close = open + 1;
    let quote = '';
    while (close < template.length && (quote || template[close] !== '}')) {
      if (quote ? template[close] === quote : /["']/.test(template[close])) quote = quote ? '' : template[close];
      close++;
    }
    if (close >= template.length) throw new KubectlError('error parsing jsonpath ' + template + ', unclosed action');
    const code = template.slice(open + 1, close).trim();
    at = close + 1;
    if (code.startsWith('range ')) stack.push({ parts: [], range: code.slice(6).trim() });
    else if (code === 'end') {
      const done = stack.pop();
      if (!done?.range) throw new KubectlError(`error parsing jsonpath ${template}, not in range, nothing to end`);
      top().parts.push({ range: done.range, body: done.parts });
    } else {
      for (const piece of code.match(/"[^"]*"|'[^']*'|(?:\[(?:[^\]"']|"[^"]*"|'[^']*')*\]|\\.|[^\s"'[\]])+/g) ?? []) {
        if (/^["']/.test(piece) && piece.length > 1) top().parts.push({ text: piece.slice(1, -1).replace(/\\n/g, '\n').replace(/\\t/g, '\t') });
        else top().parts.push({ path: piece });
      }
    }
  }
  if (stack.length > 1) throw new KubectlError(`error parsing jsonpath ${template}, unterminated range`);
  return stack[0].parts;
}

/** Follows a path and returns everything it hits. */
export function follow(root: unknown, path: string, current: unknown = root): unknown[] {
  let values = path.startsWith('$') ? [root] : [current];
  const steps = path.replace(/^[$@]/, '').match(/\.\.|\.?(?:[^.[\]\\]|\\.)+|\[(?:[^\]"']|"[^"]*"|'[^']*')*\]/g) ?? [];
  for (const step of steps) {
    if (step === '.' || step === '..') continue;
    if (step.startsWith('[')) {
      const inner = step.slice(1, -1).trim();
      const filter = /^\?\(\s*@([^=!<>\s]*)\s*(?:(==|!=|<=|>=|<|>)\s*(.+?))?\s*\)$/.exec(inner);
      values = values.flatMap((value) => {
        if (filter) {
          const [, field, operator, raw] = filter;
          const wanted = raw?.replace(/^["']|["']$/g, '');
          return (Array.isArray(value) ? (value as unknown[]) : []).filter((entry) => {
            const [found] = follow(entry, field);
            if (!operator) return found !== undefined;
            if (operator === '==' || operator === '!=') return (String(found) === wanted) === (operator === '==');
            const [a, b] = [Number(found), Number(wanted)];
            return operator === '<' ? a < b : operator === '>' ? a > b : operator === '<=' ? a <= b : a >= b;
          });
        }
        if (inner === '*') return Array.isArray(value) ? (value as unknown[]) : value && typeof value === 'object' ? Object.values(value) : [];
        const key = /^["'](.*)["']$/.exec(inner)?.[1];
        if (key !== undefined) return value && typeof value === 'object' && key in value ? [(value as Record<string, unknown>)[key]] : [];
        if (!Array.isArray(value)) return [];
        const list = value as unknown[];
        if (inner.includes(':')) {
          const [from, to] = inner.split(':');
          return list.slice(from === '' ? 0 : Number(from), to === '' ? undefined : Number(to));
        }
        return inner.split(',').flatMap((index) => {
          const found = list.at(Number(index));
          return found === undefined ? [] : [found];
        });
      });
      continue;
    }
    const key = step.replace(/^\./, '').replace(/\\(.)/g, '$1');
    if (key === '') continue;
    values = values.flatMap((value) => {
      if (key === '*') return value && typeof value === 'object' ? Object.values(value) : [];
      const found = value && typeof value === 'object' ? (value as Record<string, unknown>)[key] : undefined;
      return found === undefined ? [] : [found];
    });
  }
  return values;
}

export const show = (value: unknown): string => (value === null || value === undefined ? '' : typeof value === 'object' ? JSON.stringify(value) : String(value));

export function jsonpath(root: unknown, template: string): string {
  const run = (parts: Part[], current: unknown): string =>
    parts
      .map((part) => {
        if ('text' in part) return part.text;
        if ('range' in part) return follow(root, part.range, current).map((entry) => run(part.body, entry)).join('');
        return follow(root, part.path, current).map(show).join(' ');
      })
      .join('');
  // Without braces kubectl is lenient and adds them.
  const text = template.includes('{') ? template : `{${template.startsWith('.') ? '' : '.'}${template}}`;
  return run(parse(text), root);
}
