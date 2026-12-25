import { describe, expect, test } from 'vitest';
import type { UnitContent } from '@techverse/domain-contracts';
import type { LabConfig } from '@techverse/lab-engine';
import { content } from './index';
import { playReindex } from './reindex';
import { relevanceLab } from './relevance-lab';
import { analyze, fold, InvertedIndex, match, matchPhrase, neededTerms } from './search';

function unit(name: string): UnitContent {
  const found = content.units[`backend.search-hall.${name}`];
  if (!found) throw new Error(`missing unit ${name}`);
  return found;
}

describe('the search model', () => {
  test('analysis: words, case, diacritics, plural', () => {
    expect(analyze('Áo khoác KB-2201, 3 lớp')).toEqual(['áo', 'khoác', 'kb', '2201', '3', 'lớp']);
    expect(analyze('Đèn bàn Điện', { fold: true })).toEqual(['den', 'ban', 'dien']);
    expect(analyze('Red shoes, glass', { stem: true })).toEqual(['red', 'shoe', 'glass']);
    // Composed and decomposed spellings of one word become the same term.
    expect(analyze('khoác'.normalize('NFD'))).toEqual(analyze('khoác'.normalize('NFC')));
    expect(fold('đường')).toBe('duong');
  });

  test('BM25 equals the formula worked out by hand', () => {
    const index = new InvertedIndex([{ id: 'a', text: 'lamp' }, { id: 'b', text: 'lamp lamp desk' }, { id: 'c', text: 'chair and desk' }]);
    const idf = Math.log(1 + (3 - 2 + 0.5) / 2.5);
    const average = 7 / 3;
    expect(index.idf('lamp')).toBeCloseTo(idf, 10);
    expect(match(index, ['lamp']).find((hit) => hit.id === 'b')?.score).toBeCloseTo((idf * 2) / (2 + 1.2 * (0.25 + (0.75 * 3) / average)), 10);
  });

  test('occurrences saturate, b = 0 ignores the length', () => {
    const index = new InvertedIndex([{ id: 'one', text: 'x a b c' }, { id: 'ten', text: Array(10).fill('x').join(' ') }]);
    const bm25 = { k1: 1.2, b: 0 };
    expect(index.tf(10, 'ten', bm25) / index.tf(1, 'one', bm25)).toBeLessThan(2.2);
    expect(index.tf(1, 'ten', bm25)).toBe(index.tf(1, 'one', bm25));
  });

  test('phrases need order, minimum_should_match rounds down', () => {
    const index = new InvertedIndex([{ id: '1', text: 'đèn bàn học' }, { id: '2', text: 'bàn đèn' }]);
    expect(matchPhrase(index, ['đèn', 'bàn']).map((hit) => hit.id)).toEqual(['1']);
    expect([neededTerms(2, '75%'), neededTerms(4, '75%'), neededTerms(2, '2<75%'), neededTerms(4, '2<75%')]).toEqual([1, 3, 2, 3]);
  });

  test('reindex: each strategy leaves its own differences', () => {
    const wrong = (strategy = {}) => playReindex(strategy).wrong.map((row) => row.id);
    expect(wrong()).toEqual(['p11', 'p16', 'p17', 'p19']);
    expect(wrong({ dualWrite: true })).toEqual(['p16', 'p17']);
    expect(wrong({ dualWrite: true, createOnly: true })).toEqual(['p17']);
    expect(wrong({ again: true })).toContain('p12');
    expect(wrong({ catchUp: true })).toEqual([]);
  });
});

test('text-to-hits visualization: ranked, nothing, a second later', () => {
  const viz = unit('text-to-hits');
  if (viz.kind !== 'visualization') throw new Error('not a visualization');
  const traces = viz.scenarios.map((scenario) => scenario.build());
  expect(traces.map((trace) => trace.outcome.code)).toEqual(['ranked', 'no-hits', 'near-real-time']);
  expect(traces[0]?.facts).toEqual({ hits: 3, first: '4' });
  expect(traces[2]?.facts).toEqual({ before: 3, after: 4 });
});

describe('relevance lab', () => {
  const run = (config: LabConfig) => {
    const merged = { ...Object.fromEntries(relevanceLab.params.map((param) => [param.id, param.default])), ...config } as LabConfig;
    const trace = relevanceLab.simulate(merged);
    return { trace, failed: relevanceLab.evaluate(trace, merged).filter((check) => !check.passed).map((check) => check.id) };
  };
  const pass = { title: 'both', needed: '2<75%', sku: 'keyword-lowercase', b: 0.75, phrase: 2 };

  test('the default mapping disappoints', () => {
    const { trace, failed } = run({});
    expect(trace.outcome.ok).toBe(false);
    expect(failed).toEqual(expect.arrayContaining(['plain', 'both-words', 'missing-word', 'sku']));
  });

  test('two title fields, a conditional minimum, a normalized SKU and a phrase boost pass', () => {
    expect(run(pass).failed).toEqual([]);
    expect(run(pass).trace.outcome.ok).toBe(true);
  });

  test('every other choice fails for its own query', () => {
    expect(run({ ...pass, title: 'exact' }).failed).toEqual(['plain']);
    expect(run({ ...pass, title: 'folded' }).failed).toEqual(['accent']);
    expect(run({ ...pass, needed: 'any' }).failed).toEqual(['both-words', 'missing-word']);
    expect(run({ ...pass, needed: 'all' }).failed).toEqual(['missing-word']);
    expect(run({ ...pass, needed: '75%' }).failed).toEqual(['both-words']);
    expect(run({ ...pass, sku: 'text' }).failed).toEqual(['sku']);
    expect(run({ ...pass, sku: 'keyword' }).failed).toEqual(['sku']);
    expect(run({ ...pass, b: 0 }).failed).toEqual(['stuffed']);
    expect(run({ ...pass, phrase: 0 }).failed).toEqual(['long-title']);
  });
});

describe('stale after the swap', () => {
  const found = unit('stale-after-swap');
  if (found.kind !== 'challenge') throw new Error('not a challenge');
  const { challenge } = found;
  const output = (id: string) => String(challenge.diagnostics.find((diagnostic) => diagnostic.id === id)?.run());

  test('the diagnostics agree with the symptom', () => {
    expect(challenge.symptom().facts).toEqual({ wrong: 4, zombies: 1 });
    expect(output('compare')).toMatch(/p17 \| - +\| 250\.000/);
    expect(output('log')).toContain('22:21 bulk delete id=p17 alias=products index=products_v7');
    expect(output('task')).toContain('"created":8');
  });

  test('only a replay with deletions and versions solves it', () => {
    expect(Object.fromEntries(challenge.fixes.map((fix) => [fix.id, challenge.attempt(fix.id).trace.facts?.wrong]))).toEqual({ refresh: 4, again: 5, 'dual-write': 2, 'dual-write-create': 1, 'catch-up': 0 });
  });
});
