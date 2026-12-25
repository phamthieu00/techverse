import { describe, expect, test } from 'vitest';
import type { LabConfig } from '@techverse/lab-engine';
import { defaultLabConfig } from '@techverse/lab-engine';
import { ATTENTION_QUERY, ATTENTION_ROWS, attend, expectedTokens, KIB, kvBytesPerToken, memoryPlan, MODEL_8B, serve, stepMs } from './serving';
import { LAB_REQUESTS, servingLab } from './serving-lab';
import { batchingCompared, longPrompt, oneRequest } from './serving-scenarios';
import { slowAfterLaunchChallenge } from './slow-after-launch';

function run(config: LabConfig) {
  const merged = { ...defaultLabConfig(servingLab), ...config };
  const trace = servingLab.simulate(merged);
  return { trace, failed: servingLab.evaluate(trace, merged).filter((check) => !check.passed).map((check) => check.id) };
}
const GOOD = { weights: 'int8', batching: 'continuous', maxSeqs: 24, tokenBudget: '512' };

describe('serving arithmetic', () => {
  test('the numbers of the lesson', () => {
    expect(kvBytesPerToken(MODEL_8B)).toBe(128 * KIB);
    expect(kvBytesPerToken({ ...MODEL_8B, layers: 80 })).toBe(320 * KIB);
    expect(kvBytesPerToken({ ...MODEL_8B, layers: 28, kvHeads: 4 })).toBe(56 * KIB);
    const { weights, output } = attend(ATTENTION_QUERY, ATTENTION_ROWS);
    expect(weights.map((w) => Number(w.toFixed(3)))).toEqual([0.768, 0.045, 0.187]);
    expect(output.map((v) => Number(v.toFixed(3)))).toEqual([0.861, 0.139]);
    expect(memoryPlan('fp16').kvTokens).toBeGreaterThan(45_000);
    expect(expectedTokens(0.8, 3)).toBeCloseTo(2.952, 3);
    expect(expectedTokens(0.5, 5)).toBeCloseTo(1.969, 3);
  });

  test('a decode step is dominated by the weights, a prefill step by the prompt', () => {
    expect(stepMs('fp16', 1_000, 0) / stepMs('int8', 1_000, 0)).toBeGreaterThan(1.7);
    expect(stepMs('int8', 1_000, 4_000) - stepMs('int8', 1_000, 0)).toBeCloseTo(1_000, 6);
  });

  test('every request is served in full and the cache never exceeds its size', () => {
    for (const weights of ['fp16', 'int8', 'int4'] as const) {
      const result = serve(LAB_REQUESTS, { weights, batching: 'continuous', maxSeqs: 64, tokenBudget: 1024 });
      expect(result.completed).toBe(true);
      expect(result.peakCachedTokens).toBeLessThanOrEqual(result.plan.kvTokens);
    }
  });
});

describe('serving units', () => {
  test('visualization: prefill then decode, static against continuous, and the long prompt that stalls', () => {
    expect(oneRequest().outcome.code).toBe('streamed');
    const batching = batchingCompared().facts ?? {};
    expect(Number(batching.continuousTtftC)).toBeLessThan(Number(batching.staticTtftC) / 3);
    const long = longPrompt();
    expect(long.outcome).toMatchObject({ ok: false, code: 'stalled' });
    expect(Number(long.facts?.chunkedGapMs)).toBeLessThan(200);
    expect(Number(long.facts?.longTtftChunkedMs)).toBeGreaterThan(Number(long.facts?.longTtftMs));
  });

  test('lab: the default fails, one balanced configuration passes, and each extreme fails for its own reason', () => {
    expect(run({}).failed).toContain('ttft');
    const good = run(GOOD);
    expect(good.failed).toEqual([]);
    expect(good.trace.outcome.ok).toBe(true);
    expect(run({ ...GOOD, weights: 'fp16' }).failed).toContain('no-preemption');
    expect(run({ ...GOOD, weights: 'int4' }).failed).toEqual(['quality']);
    expect(run({ ...GOOD, batching: 'static' }).failed).toEqual(['ttft']);
    expect(run({ ...GOOD, maxSeqs: 64 }).failed).toEqual(['speed']);
    expect(run({ ...GOOD, maxSeqs: 8 }).failed).toEqual(['ttft']);
    expect(run({ ...GOOD, tokenBudget: '16384' }).failed).toEqual(['gap']);
    expect(run({ ...GOOD, tokenBudget: '256' }).failed).toEqual(['ttft']);
  });

  test('challenge: only smaller, evaluated weights make room for the longer prompts', () => {
    const challenge = slowAfterLaunchChallenge;
    expect(challenge.symptom().outcome).toMatchObject({ ok: false, code: 'preempting' });
    const solved = Object.fromEntries(challenge.fixes.map((fix) => [fix.id, challenge.attempt(fix.id).solved]));
    expect(solved).toEqual({ 'more-slots': false, 'fewer-slots': false, 'small-chunks': false, 'draft-model': false, 'int8-weights': true });
    expect(challenge.attempt('fewer-slots').trace.outcome.code).toBe('queueing');
    expect(challenge.attempt('more-slots').trace.facts).toEqual(challenge.symptom().facts);
    const output = (id: string) => String(challenge.diagnostics.find((diagnostic) => diagnostic.id === id)?.run());
    expect(output('metrics')).toMatch(/chat-42.*100\.0%/);
    expect(output('memory')).toContain('131,072 bytes');
  });
});
