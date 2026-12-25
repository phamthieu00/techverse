import { describe, expect, test } from 'vitest';
import { defaultLabConfig, type LabConfig } from '@techverse/lab-engine';
import { brokenTrail } from './broken-trail';
import { judge, LOST_INVOICE, NUM_TRACES, runDay, spansOf } from './journey';
import { BY_TRACE, contextCarried, contextLost, halvesJudged } from './journey-scenarios';
import { BUDGET_SHARE, requestTrailLab } from './request-trail-lab';

function run(config: LabConfig) {
  const merged = { ...defaultLabConfig(requestTrailLab), ...config };
  const trace = requestTrailLab.simulate(merged);
  return { ok: trace.outcome.ok, checks: Object.fromEntries(requestTrailLab.evaluate(trace, merged).map((check) => [check.id, check.passed])) };
}
const GOOD: LabConfig = { carry: 'row', sampler: 'tail-trace', share: '1', wait: '60', logs: 'json', body: false };

describe('following one request', () => {
  test('only a context stored with the order keeps one trace id', () => {
    const ids = (carry: 'none' | 'relay' | 'row') => new Set(spansOf(LOST_INVOICE, carry).map((span) => span.traceId)).size;
    expect([ids('none'), ids('relay'), ids('row')]).toEqual([3, 2, 1]);
  });

  test('a decision needs all spans in one place and enough time', () => {
    const spans = spansOf(LOST_INVOICE, 'row');
    expect(judge(spans, BY_TRACE).map((one) => one.reason)).toEqual(['error']);
    expect(judge(spans, { ...BY_TRACE, wait: 10 }).some((one) => one.reason === 'error')).toBe(false);
    expect(judge(spans, { ...BY_TRACE, routing: 'any' }).length).toBeGreaterThan(1);
  });

  test('waiting too long evicts every trace', () => {
    const day = runDay('row', { ...BY_TRACE, wait: 300 });
    expect(day.waiting).toBeGreaterThan(NUM_TRACES);
    expect(day.stored).toBe(0);
  });

  test('scenarios: whole, broken, fragments', () => {
    expect(contextCarried()).toMatchObject({ outcome: { ok: true }, facts: { traces: 1, kept: 1 } });
    expect(contextLost()).toMatchObject({ outcome: { ok: false, code: 'broken-trace' }, facts: { traces: 3 } });
    const halves = halvesJudged();
    expect(halves).toMatchObject({ outcome: { ok: false, code: 'fragments' }, facts: { hasty: 0 } });
    expect(Number(halves.facts?.stored)).toBeGreaterThan(0);
    expect(Number(halves.facts?.stored)).toBeLessThan(6);
  });

  test('trail lab: the default fails, a sensible setup passes, no weaker choice does', () => {
    expect(run({}).ok).toBe(false);
    expect(run(GOOD)).toEqual({ ok: true, checks: { explained: true, cost: true, linked: true, streams: true, privacy: true } });
    for (const carry of ['none', 'relay']) expect(run({ ...GOOD, carry }).checks.explained).toBe(false);
    for (const sampler of ['head', 'tail-any']) expect(run({ ...GOOD, sampler }).checks.explained).toBe(false);
    for (const wait of ['10', '300']) expect(run({ ...GOOD, wait }).checks.explained).toBe(false);
    for (const share of ['10', '100']) expect(run({ ...GOOD, share }).checks).toMatchObject({ explained: true, cost: false });
    expect(run({ ...GOOD, logs: 'text' }).checks.linked).toBe(false);
    expect(run({ ...GOOD, logs: 'label' }).checks.streams).toBe(false);
    expect(run({ ...GOOD, body: true }).checks.privacy).toBe(false);
  });

  test('head sampling at 100% explains everything and breaks the budget', () => {
    const day = runDay('row', { ...BY_TRACE, kind: 'head', share: 1 });
    expect(day.explained).toBe(day.failed);
    expect(day.stored / day.spans).toBeGreaterThan(BUDGET_SHARE);
  });

  test('broken trail: only the stored context solves it', () => {
    expect(brokenTrail.symptom().outcome).toMatchObject({ ok: false, code: 'disconnected' });
    expect(brokenTrail.fixes.filter((fix) => brokenTrail.attempt(fix.id).solved).map((fix) => fix.id)).toEqual(['row']);
    const output = (id: string) => String(brokenTrail.diagnostics.find((diagnostic) => diagnostic.id === id)?.run());
    expect(output('headers')).not.toContain('traceparent');
    expect(output('worker-trace')).not.toContain('POST /checkout');
    expect(output('checkout-trace')).toContain('INSERT orders');
  });
});
