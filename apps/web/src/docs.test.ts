import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * docs/en and docs/vi are mirrors. A translation may word things differently,
 * but it must have the same files, the same heading outline, and the same
 * number of code blocks and table rows, so a section can never be missing on
 * one side.
 */
const root = join(dirname(fileURLToPath(import.meta.url)), '../../..');
const docs = join(root, 'docs');

function files(dir: string, prefix = ''): string[] {
  return readdirSync(join(dir, prefix), { withFileTypes: true })
    .flatMap((entry) => (entry.isDirectory() ? files(dir, join(prefix, entry.name)) : [join(prefix, entry.name)]))
    .filter((path) => path.endsWith('.md'))
    .sort();
}

function shape(markdown: string) {
  const lines = markdown.split('\n');
  let inCode = false;
  const outline: string[] = [];
  let codeBlocks = 0;
  let tableRows = 0;
  for (const line of lines) {
    if (line.startsWith('```')) {
      if (!inCode) codeBlocks += 1;
      inCode = !inCode;
      continue;
    }
    if (inCode) continue;
    const heading = /^(#{1,6}) /.exec(line);
    if (heading) outline.push(heading[1]);
    if (line.startsWith('|')) tableRows += 1;
  }
  return { outline: outline.join(' '), codeBlocks, tableRows };
}

/** Relative links to other docs, without their #anchors. */
function localLinks(markdown: string): string[] {
  return [...markdown.matchAll(/\]\(([^)#\s]+\.md)(?:#[^)]*)?\)/g)].map((match) => match[1]);
}

describe('documentation', () => {
  const en = files(join(docs, 'en'));
  const vi = files(join(docs, 'vi'));

  it('has the same files in English and Vietnamese', () => {
    expect(en.length).toBeGreaterThan(0);
    expect(vi).toEqual(en);
  });

  it.each(en)('%s has the same structure in both languages', (file) => {
    const english = shape(readFileSync(join(docs, 'en', file), 'utf8'));
    const vietnamese = shape(readFileSync(join(docs, 'vi', file), 'utf8'));
    expect(vietnamese).toEqual(english);
  });

  it('has links that point at existing files', () => {
    const sources = [
      ...en.map((file) => join(docs, 'en', file)),
      ...vi.map((file) => join(docs, 'vi', file)),
      join(root, 'README.md'),
      join(root, 'README.vi.md'),
    ];
    for (const source of sources) {
      for (const link of localLinks(readFileSync(source, 'utf8'))) {
        expect(existsSync(join(dirname(source), link)), `${source} → ${link}`).toBe(true);
      }
    }
  });

  it('has a README in both languages at the repository root', () => {
    expect(shape(readFileSync(join(root, 'README.vi.md'), 'utf8'))).toEqual(shape(readFileSync(join(root, 'README.md'), 'utf8')));
  });
});
