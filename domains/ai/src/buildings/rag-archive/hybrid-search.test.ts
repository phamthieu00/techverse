import { describe, expect, test } from 'vitest';
import { defaultLabConfig, type LabConfig } from '@techverse/lab-engine';
import { analyze, bm25, evaluatePipeline, fuse, idf, PAGES, QUESTIONS, TUNED, vectorSearch } from './hybrid';
import { hybridLab } from './hybrid-lab';
import { fuseAndRerank, lateFilter, nearMiss } from './hybrid-scenarios';
import { missingCodeChallenge } from './missing-code';

const list = (...ids: string[]) => ids.map((id) => ({ id, score: 0 }));

function run(config: LabConfig) {
  const merged = { ...defaultLabConfig(hybridLab), ...config };
  const trace = hybridLab.simulate(merged);
  return { trace, failed: hybridLab.evaluate(trace, merged).filter((check) => !check.passed).map((check) => check.id) };
}
const GOOD = { retriever: 'hybrid', candidates: 30, rerankDepth: 40, finalK: 5, filter: 'pre', headings: true };

describe('search and fusion', () => {
  test('every question is labelled with a page that exists', () => {
    for (const question of QUESTIONS) expect(PAGES.some((page) => page.id === question.answer && page.version === question.version)).toBe(true);
  });

  test('the analyzer decides whether a code survives', () => {
    expect(analyze('Error PAY-4012', 'standard')).toEqual(['error', 'pay', '4012']);
    expect(analyze('Error PAY-4012', 'simple')).toEqual(['error', 'pay']);
  });

  test('BM25 prefers rare terms and ignores documents without any', () => {
    expect(idf(10_000, 2)).toBeCloseTo(8.29, 2);
    expect(idf(10_000, 9_000)).toBeCloseTo(0.11, 2);
    const texts = new Map([['a', 'error pay 4012'], ['b', 'error pay 4021'], ['c', 'late parcels']]);
    const hits = bm25(texts, 'pay-4012', 'standard');
    expect(hits.map((hit) => hit.id)).toEqual(['a', 'b']);
    // A new analyzer on the question alone finds nothing in an index built without digits.
    expect(new Set(bm25(texts, 'pay-4012', 'simple', 'standard').map((hit) => hit.score.toFixed(6))).size).toBe(1);
  });

  test('rank fusion: second on both lists beats first on one', () => {
    const fused = fuse([{ ranked: list('A', 'B', 'C'), weight: 1 }, { ranked: list('D', 'B', 'E'), weight: 1 }]);
    expect(fused[0]?.id).toBe('B');
    expect(fused[0]?.score).toBeCloseTo(2 / 62, 6);
  });

  test('digits leave no trace in the toy embedding of a question', () => {
    const texts = new Map(PAGES.map((page) => [page.id, page.body]));
    expect(vectorSearch(texts, 'What does PAY-4012 mean?')).toEqual(vectorSearch(texts, 'What does PAY-4099 mean?'));
  });
});

describe('hybrid units', () => {
  test('visualization outcomes', () => {
    expect(nearMiss().outcome).toMatchObject({ ok: false, code: 'near-miss' });
    const fused = fuseAndRerank().facts;
    expect(fused).toMatchObject({ keywordPlace: 1, rerankedPlace: 1 });
    expect(Number(fused?.fusedPlace)).toBeGreaterThan(5);
    expect(lateFilter().facts).toMatchObject({ noneFound: false, postFound: false, preFound: true });
  });

  test('lab: the default fails, the balanced pipeline passes', () => {
    expect(run({}).failed).toEqual(['recall', 'version']);
    expect(run(GOOD).failed).toEqual([]);
    expect(run(GOOD).trace.outcome.code).toBe('grounded');
  });

  test('lab: every tempting shortcut fails for its own reason', () => {
    expect(run({ ...GOOD, retriever: 'vector' }).trace.facts?.identifiers).toBeLessThan(3);
    expect(run({ ...GOOD, retriever: 'keyword' }).trace.facts?.described).toBeLessThan(3);
    expect(run({ ...GOOD, headings: false }).trace.facts?.identifiers).toBe(0);
    expect(run({ ...GOOD, rerankDepth: 0 }).failed).toEqual(['recall']);
    expect(run({ ...GOOD, candidates: 200 }).failed).toEqual(['recall']);
    expect(run({ ...GOOD, candidates: 200, rerankDepth: 200 }).failed).toEqual(['latency']);
    expect(run({ ...GOOD, finalK: 20 }).failed).toEqual(['context']);
    expect(run({ ...GOOD, filter: 'none' }).failed).toContain('version');
    expect(run({ ...GOOD, filter: 'post' }).failed).toEqual(['recall']);
  });

  test('challenge: only indexing again with an analyzer that keeps digits solves it', () => {
    const challenge = missingCodeChallenge;
    expect(challenge.symptom().outcome.code).toBe('codes-missing');
    const solved = Object.fromEntries(challenge.fixes.map((fix) => [fix.id, challenge.attempt(fix.id).solved]));
    expect(solved).toEqual({ 'read-deeper': false, 'bigger-embedder': false, 'keyword-weight': false, 'query-analyzer': false, 'reindex-standard': true });
    expect(challenge.attempt('read-deeper').trace.outcome.code).toBe('too-slow');
    expect(evaluatePipeline(TUNED).recall).toBe(1);
    const output = (id: string) => String(challenge.diagnostics.find((diagnostic) => diagnostic.id === id)?.run());
    expect(output('analyze')).not.toContain('4103');
    expect(output('reranker')).toContain('pages it reads: no');
  });
});
