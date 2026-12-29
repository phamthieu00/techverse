import type { LocalizedText } from '@techverse/i18n';

/** One configuration file as it would lie on a machine or in the repository. */
export interface ConfigFile {
  /** Path or resource, e.g. '/etc/haproxy/haproxy.cfg', 'modules/shop/alb.tf' */
  path: string;
  /** For a small badge: 'haproxy' | 'nginx' | 'yaml' | 'ini' | 'hcl' | 'conf' | 'shell' | 'json' | ... */
  language: string;
  text: string;
  /** The three to six lines a learner should understand: the exact line text (it occurs in `text`) and what it does. */
  notes: { line: string; text: LocalizedText }[];
}

/** A piece of the line to explain, and the explanation; several spaces count as one. `false`: this plan has no such line. */
export type Note = readonly [fragment: string, text: LocalizedText] | false;

/** Aligned columns move with the longest name in a block, so spaces do not count. */
const tight = (text: string): string => text.replace(/\s+/g, ' ');

export function file(path: string, language: string, text: string, notes: Note[]): ConfigFile {
  const lines = text.split('\n');
  return {
    path,
    language,
    text,
    notes: notes
      .filter((note) => note !== false)
      .map(([fragment, explanation]) => {
        const line = lines.find((candidate) => tight(candidate).includes(tight(fragment)));
        if (line === undefined) throw new Error(`${path} has no line with "${fragment}"`);
        return { line, text: explanation };
      }),
  };
}

type Piece = string | number | boolean | null | undefined | readonly (string | false)[];

const MARK = '\uE000';

/**
 * A file as a template. The common indentation goes away. A value that stands
 * alone on a line may be several lines (each gets the indentation of that
 * line), or `false`, which takes the line away. An empty string in a list is an
 * empty line, and there is never more than one empty line in a row.
 */
export function doc(strings: TemplateStringsArray, ...values: Piece[]): string {
  const marked = strings.reduce((all, part, index) => (index === 0 ? part : `${all}${MARK}${index - 1}${MARK}${part}`), '');
  const lines = marked.replace(/^\n/, '').replace(/\n[ ]*$/, '').split('\n');
  const margin = Math.min(...lines.filter((line) => line.trim() !== '').map((line) => line.length - line.trimStart().length));
  const alone = new RegExp(`^( *)${MARK}(\\d+)${MARK}$`);
  const inside = new RegExp(`${MARK}(\\d+)${MARK}`, 'g');
  return lines
    .flatMap((raw) => {
      const line = raw.slice(margin);
      const match = alone.exec(line);
      if (!match) return [line.replace(inside, (_, index: string) => String(values[Number(index)]))];
      const value = values[Number(match[2])];
      const pieces = Array.isArray(value) ? value : value === '' ? [] : [value];
      return pieces
        .filter((piece) => piece !== false && piece !== null && piece !== undefined)
        .flatMap((piece) => String(piece).split('\n'))
        .map((piece) => (piece === '' ? '' : `${match[1]}${piece}`));
    })
    .join('\n')
    .replace(/\n{3,}/g, '\n\n');
}

const ASSIGNMENT = /^(\s*)([\w.-]+|"[^"]+")\s+=\s+(.*)$/;
const open = (value: string): boolean => {
  const code = value.replace(/"(?:[^"\\]|\\.)*"/g, '');
  return (code.match(/[{[(]/g)?.length ?? 0) > (code.match(/[}\])]/g)?.length ?? 0) || code.includes('<<');
};

/** Terraform code. Neighbouring `name = value` lines are aligned the way `terraform fmt` does it. */
export function hcl(strings: TemplateStringsArray, ...values: Piece[]): string {
  const lines = doc(strings, ...values).split('\n');
  const out: string[] = [];
  let run: RegExpExecArray[] = [];
  const flush = () => {
    const width = Math.max(0, ...run.map(([, , name]) => name.length));
    out.push(...run.map(([, indent, name, value]) => `${indent}${name.padEnd(width)} = ${value}`));
    run = [];
  };
  for (const line of lines) {
    const match = ASSIGNMENT.exec(line);
    if (match && !open(match[3])) {
      run.push(match);
      continue;
    }
    flush();
    out.push(line);
  }
  flush();
  return out.join('\n');
}

/** One entry for each of `count`. More than `most`: the first three, how many are left out, and the last one. */
export function rows(count: number, entry: (n: number) => string, comment = '#', most = 6): string[] {
  if (count <= most) return Array.from({ length: count }, (_, index) => entry(index + 1));
  return [entry(1), entry(2), entry(3), `${comment} ... and ${count - 4} more like these`, entry(count)];
}

/** Blocks with an empty line between them. */
export const spaced = (blocks: string[]): string => blocks.join('\n\n');

/** 'both gateways', 'all 3 gateways' */
export const all = (count: number, what: string): string => (count === 2 ? `both ${what}` : `all ${count} ${what}`);

/** 1 to `count`. */
export const upTo = (count: number): number[] => Array.from({ length: count }, (_, index) => index + 1);
