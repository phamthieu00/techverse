import { describe, expect, test } from 'vitest';
import type { UnitContent } from '@techverse/domain-contracts';
import type { LabDefinition } from '@techverse/lab-engine';
import { content } from './index';
import { evalTenant } from './tenant-search';
import { buildIvf, cosineSim, dot, exactSearch, l2, normalize, recallAt, searchIvf } from './vectors';

const ID = 'ai.embedding-observatory';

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

describe('vector arithmetic', () => {
  test('the worked example in the lesson', () => {
    const q = [0.6, 0.8];
    expect(cosineSim(q, [3, 4])).toBeCloseTo(1, 12);
    expect(dot(q, [3, 4])).toBeCloseTo(5, 12);
    expect(l2(q, [3, 4])).toBeCloseTo(4, 12);
    expect(l2(q, [0.8, 0.6])).toBeCloseTo(0.283, 3);
    expect(l2(q, [0, 1])).toBeCloseTo(0.632, 3);
    // ‖a − b‖² = 2 − 2·cos on unit vectors
    expect(l2(q, [0.8, 0.6]) ** 2).toBeCloseTo(2 - 2 * cosineSim(q, [0.8, 0.6]), 12);
  });

  test('IVF with every list probed is exact, and fewer probes never beat it', () => {
    const vectors = Array.from({ length: 200 }, (_, i) => normalize([Math.sin(i), Math.cos(i * 1.7), Math.sin(i * 0.3), 1]));
    const index = buildIvf(vectors, 16, 'cosine');
    const query = normalize([0.2, -0.4, 0.9, 1]);
    const truth = exactSearch(vectors, query, 'cosine', 10).hits;
    expect(recallAt(searchIvf(index, query, 16, 10).hits, truth)).toBe(1);
    expect(searchIvf(index, query, 16, 10).cost).toBe(16 + 200);
    expect(recallAt(searchIvf(index, query, 1, 10).hits, truth)).toBeLessThanOrEqual(1);
    expect(index.lists.flat().sort((a, b) => a - b)).toEqual(vectors.map((_, i) => i));
  });
});

describe('embedding observatory', () => {
  test('visualization: metrics agree on unit vectors, IVF recall rises with nprobe, dedupe frees the top 5', () => {
    const viz = unit('vector-space');
    if (viz.kind !== 'visualization') throw new Error('not a visualization');
    const build = (id: string) => viz.scenarios.find((scenario) => scenario.id === id)?.build();
    expect(build('three-metrics')?.facts).toMatchObject({ unitWinner: 'retry-after', unitAgree: true, rawDotWinner: 'webhook-guide', rawCosineWinner: 'retry-after' });
    const ivf = build('exact-vs-ivf')?.facts ?? {};
    expect(Number(ivf.recall1)).toBeLessThan(Number(ivf.recall4));
    expect(Number(ivf.recall4)).toBeLessThan(Number(ivf.recall8));
    expect(Number(ivf.cost8)).toBeLessThan(2000);
    const duplicates = build('duplicates');
    expect(duplicates?.facts).toMatchObject({ distinctBefore: 2, distinctAfter: 5, merged: 3 });
    const panel = (id: string) => JSON.stringify(duplicates?.steps.flatMap((step) => step.state ?? []).find((state) => state.id === id)?.rows);
    expect(panel('before')).toContain('macro-117');
    expect(panel('after')).not.toContain('macro-117');
    expect(panel('after')).toContain('webhooks.md#2');
    expect(panel('before')).not.toContain('webhooks.md#2');
  });

  test('index lab: the defaults fail on the metric; normalized or cosine with nprobe 8 passes; exhaustive probing is over budget', () => {
    const found = unit('index-tuning');
    if (found.kind !== 'lab') throw new Error('not a lab');
    const lab = found.lab;

    const defaults = run(lab, {});
    expect(defaults.checks).toEqual({ 'metric-matches': false, recall: false, budget: true });
    expect(defaults.trace.outcome.code).toBe('wrong-metric');

    expect(run(lab, { normalize: true }).checks).toEqual({ 'metric-matches': true, recall: false, budget: true });

    const tuned = run(lab, { normalize: true, nprobe: 8 });
    expect(tuned.checks).toEqual({ 'metric-matches': true, recall: true, budget: true });
    expect(tuned.trace.outcome.ok).toBe(true);
    expect(run(lab, { metric: 'cosine', nprobe: 8 }).trace.outcome.ok).toBe(true);
    expect(run(lab, { metric: 'l2', normalize: true, nprobe: 8 }).trace.outcome.ok).toBe(true);

    expect(run(lab, { metric: 'l2', nprobe: 8 }).checks).toMatchObject({ 'metric-matches': false });
    expect(run(lab, { normalize: true, nprobe: 64 }).checks).toEqual({ 'metric-matches': true, recall: true, budget: false });
    expect(run(lab, { normalize: true, nlist: 32, nprobe: 6 }).checks).toEqual({ 'metric-matches': true, recall: true, budget: false });
  });

  test('tenant search: post-filtering starves acme, and only filtering first fixes every query', () => {
    expect(evalTenant('post-filter', 'acme').returned).toBeLessThan(1);
    expect(evalTenant('post-filter', 'globex').returned).toBeGreaterThan(8);

    const found = unit('tenant-search');
    if (found.kind !== 'challenge') throw new Error('not a challenge');
    const challenge = found.challenge;
    expect(challenge.symptom().outcome).toMatchObject({ ok: false, code: 'short-results' });

    const solved = Object.fromEntries(challenge.fixes.map((fix) => [fix.id, challenge.attempt(fix.id).solved]));
    expect(solved).toEqual({ 'probe-all': false, oversample: false, 'more-lists': false, 'filter-in-scan': false, 'pre-filter': true });
    expect(challenge.attempt('pre-filter').trace.facts).toMatchObject({ returned: 10, recall: 1, cost: 70, plan: 'exact over tenant rows' });
    expect(challenge.attempt('probe-all').trace.facts).toMatchObject({ cost: 2464 });
    expect(Number(challenge.attempt('filter-in-scan').trace.facts?.short)).toBeGreaterThan(0);

    const output = (id: string) => String(challenge.diagnostics.find((diagnostic) => diagnostic.id === id)?.run());
    expect(output('explain')).toContain('returned to client: 1 of 10');
    expect(output('stats')).toMatch(/acme\s+70\s+2\.9%/);
    expect(output('exact')).toContain('rows matching tenant=acme: 70');
    expect(output('config')).toContain('search.filter: none');
  });
});
