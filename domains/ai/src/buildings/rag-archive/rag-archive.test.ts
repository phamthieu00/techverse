import { describe, expect, test } from 'vitest';
import type { UnitContent } from '@techverse/domain-contracts';
import type { LabDefinition } from '@techverse/lab-engine';
import { content } from './index';
import { chunkCorpus, cosine, embed } from './retrieval';

const ID = 'ai.rag-archive';

function unit(name: string): UnitContent {
  const found = content.units[`${ID}.${name}`];
  if (!found) throw new Error(`missing unit ${name}`);
  return found;
}

function run(definition: LabDefinition, config: Record<string, unknown>) {
  const defaults = Object.fromEntries(definition.params.map((param) => [param.id, param.default]));
  const merged = { ...defaults, ...config } as Parameters<LabDefinition['simulate']>[0];
  const trace = definition.simulate(merged);
  return { trace, checks: Object.fromEntries(definition.evaluate(trace, merged).map((check) => [check.id, check.passed])) };
}

describe('retrieval primitives', () => {
  test('cosine similarity is the real formula', () => {
    expect(cosine([0.6, 0.8], [0.8, 0.6])).toBeCloseTo(0.96, 10);
    expect(cosine([0.6, 0.8], [-0.8, 0.6])).toBeCloseTo(0, 10);
    expect(cosine([2, 0], [5, 0])).toBeCloseTo(1, 10);
    expect(cosine([0, 0], [1, 0])).toBe(0);
  });

  test('embeddings are unit vectors and the two toy models live in different spaces', () => {
    const text = 'The Export API allows 60 requests per minute for each API key.';
    const v1 = embed(text, 'toy-embed-v1');
    const v2 = embed(text, 'toy-embed-v2');
    expect(Math.hypot(...v1)).toBeCloseTo(1, 10);
    expect(Math.hypot(...v2)).toBeCloseTo(1, 10);
    expect(v1).toHaveLength(v2.length);
    expect(cosine(v1, v2)).toBeLessThan(0.5);
  });

  test('chunking respects size, overlap and document boundaries', () => {
    expect(chunkCorpus({ size: 1, overlap: 0 })).toHaveLength(11);
    expect(chunkCorpus({ size: 2, overlap: 0 }).map((chunk) => chunk.id)).toEqual([
      'rate-limits.md#1-2', 'rate-limits.md#3-4', 'rate-limits.md#5', 'webhooks.md#1-2', 'webhooks.md#3', 'auth.md#1-2', 'auth.md#3',
    ]);
    expect(chunkCorpus({ size: 2, overlap: 1 }).map((chunk) => chunk.id)).toContain('rate-limits.md#2-3');
    // Overlap is clamped below the chunk size.
    expect(chunkCorpus({ size: 1, overlap: 2 })).toHaveLength(11);
  });
});

describe('rag archive', () => {
  test('retrieval tuning: the defaults miss context; a tuned configuration passes every check', () => {
    const found = unit('retrieval-tuning');
    if (found.kind !== 'lab') throw new Error('not a lab');
    const lab = found.lab;

    // One sentence per chunk, top-1: the 429 sentence outranks the limit, and the timeout sentence outranks the retry window.
    expect(run(lab, {}).checks).toEqual({ 'q1-recall': false, 'q2-recall': false, 'q3-declines': true, budget: true });

    const tuned = run(lab, { chunkSize: 2, overlap: 0, topK: 2, threshold: 0.5 });
    expect(tuned.checks).toEqual({ 'q1-recall': true, 'q2-recall': true, 'q3-declines': true, budget: true });
    expect(tuned.trace.outcome.ok).toBe(true);

    // Everything in: recall is fine but the off-topic question gets context and prompts blow the budget.
    expect(run(lab, { chunkSize: 2, overlap: 0, topK: 5, threshold: 0 }).checks).toMatchObject({ 'q3-declines': false, budget: false });

    // Overlap creates near-duplicates that crowd out the limit sentence at top-2.
    expect(run(lab, { chunkSize: 2, overlap: 1, topK: 2, threshold: 0.5 }).checks).toMatchObject({ 'q1-recall': false });
  });

  test('scrambled retrieval: only using one embedding model on both sides fixes the eval', () => {
    const found = unit('scrambled-retrieval');
    if (found.kind !== 'challenge') throw new Error('not a challenge');
    const challenge = found.challenge;

    expect(challenge.symptom().facts).toMatchObject({ q1: 'declined', q2: 'declined', q3: 'off-topic', passed: 0 });

    const solved = Object.fromEntries(challenge.fixes.map((fix) => [fix.id, challenge.attempt(fix.id).solved]));
    expect(solved).toEqual({ 'lower-threshold': false, 'raise-top-k': false, 'bigger-chunks': false, 'reindex-v2': true, 'pin-query-v1': true });
    expect(challenge.attempt('lower-threshold').trace.facts).toMatchObject({ q1: 'missing', q3: 'off-topic' });

    const output = (id: string) => String(challenge.diagnostics.find((diagnostic) => diagnostic.id === id)?.run());
    expect(output('index-stats')).toContain('embedded by:  toy-embed-v1');
    expect(output('query-embedder')).toContain('toy-embed-v2');
    const selfTest = output('self-retrieval');
    const hits = Number(/self-hit@1: (\d+)\/7/.exec(selfTest)?.[1]);
    expect(hits).toBeLessThan(4);
    expect(output('eval-verbose')).toMatch(/q3 .*\n\s+1\s+0\.553\s+kept\s+rate-limits\.md#1-2/);
  });
});
