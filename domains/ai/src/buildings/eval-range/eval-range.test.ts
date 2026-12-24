import { describe, expect, test } from 'vitest';
import type { UnitContent } from '@techverse/domain-contracts';
import type { LabDefinition } from '@techverse/lab-engine';
import { gateYaml, historyTable, judgeAudit, replay, reviewTable, suiteReport } from './always-green';
import { runGate, type GateConfig } from './gate';
import { content } from './index';
import { lesson as en } from './lessons/eval-primer.en';
import { lesson as vi } from './lessons/eval-primer.vi';
import { CANDIDATES, compareVersions, GRADERS, sampleTraffic, SHARE, SLICES, topUp, trueRate, truth } from './model';
import { chanceOfA, PRODUCTION, productionWeek, runPairwise } from './pairwise';
import { BUDGET } from './release-lab';
import { audits } from './scenarios';
import { coinTest, cohenKappa, dcg, mcnemar, ndcgAtK, normalP, precisionAtK, recallAtK, reciprocalRank, sampleSizePaired, sampleSizeUnpaired, unpairedTest, wilson } from './stats';

const ID = 'ai.eval-range';

function unit(name: string): UnitContent {
  const found = content.units[`${ID}.${name}`];
  if (!found) throw new Error(`missing unit ${name}`);
  return found;
}

function run(definition: LabDefinition, config: Record<string, unknown>) {
  const defaults = Object.fromEntries(definition.params.map((param) => [param.id, param.default]));
  const merged = { ...defaults, ...config } as Parameters<LabDefinition['simulate']>[0];
  const trace = definition.simulate(merged);
  const checks = definition.evaluate(trace, merged);
  return { trace, failed: checks.filter((check) => !check.passed).map((check) => check.id) };
}

describe('retrieval metrics, against values worked by hand', () => {
  const grades = { a: 3, b: 1 };

  test('precision, recall and reciprocal rank', () => {
    expect(precisionAtK(['x', 'a', 'b'], grades, 3)).toBeCloseTo(2 / 3, 12);
    expect(precisionAtK(['a'], grades, 3)).toBeCloseTo(1 / 3, 12);
    expect(recallAtK(['x', 'a', 'b'], grades, 2)).toBe(0.5);
    expect(recallAtK(['x', 'a', 'b'], grades, 3)).toBe(1);
    expect(reciprocalRank(['x', 'a', 'b'], grades)).toBe(0.5);
    expect(reciprocalRank(['x', 'y'], grades)).toBe(0);
  });

  test('nDCG with linear gains', () => {
    // 0/1 + 3/log2(3) + 1/2 = 1.89279 + 0.5; ideal 3 + 1/log2(3) = 3.63093.
    expect(dcg([0, 3, 1])).toBeCloseTo(2.39279, 5);
    expect(dcg([3, 1])).toBeCloseTo(3.63093, 5);
    expect(ndcgAtK(['x', 'a', 'b'], grades, 3)).toBeCloseTo(0.659, 3);
    expect(ndcgAtK(['a', 'b', 'x'], grades, 3)).toBe(1);
    // (5 + 1/log2(3) + 10/log2(6)) / (10 + 5/log2(3) + 1/2) = 9.49946 / 13.65465.
    expect(ndcgAtK(['e', 'd', 'c', 'b', 'a'], { a: 10, d: 1, e: 5 }, 5)).toBeCloseTo(0.6957, 4);
  });

  test('a question without a relevant document has no recall', () => {
    expect(() => recallAtK(['x'], {}, 3)).toThrow(/undefined/);
  });
});

describe('intervals, tests and agreement, against values worked by hand', () => {
  test('Wilson interval', () => {
    const low = wilson(82, 100);
    expect([low.low, low.high].map((value) => value.toFixed(4))).toEqual(['0.7333', '0.8830']);
    const high = wilson(85, 100);
    expect([high.low, high.high].map((value) => value.toFixed(4))).toEqual(['0.7672', '0.9069']);
    // At 0 of n the bounds are 0 and z²/(n + z²): 3.8415 / 13.8415.
    expect(wilson(0, 10).low).toBe(0);
    expect(wilson(0, 10).high).toBeCloseTo(0.27753, 4);
  });

  test('McNemar’s exact test is a two-sided coin test on the disagreements', () => {
    expect(mcnemar(6, 3)).toBeCloseTo((2 * (1 + 9 + 36 + 84)) / 512, 12);
    expect(mcnemar(3, 0)).toBeCloseTo(0.25, 12);
    expect(mcnemar(5, 0)).toBeCloseTo(0.0625, 12);
    expect(mcnemar(6, 0)).toBeCloseTo(0.03125, 12);
    expect(mcnemar(4, 4)).toBe(1);
    expect(mcnemar(0, 0)).toBe(1);
    // Large counts must not underflow to 0 or NaN.
    expect(coinTest(1000, 2100)).toBeGreaterThan(0.02);
    expect(coinTest(1000, 2100)).toBeLessThan(0.04);
  });

  test('unpaired test and the normal distribution', () => {
    expect(normalP(0)).toBeCloseTo(1, 6);
    expect(normalP(1.959964)).toBeCloseTo(0.05, 6);
    // pooled 0.835, se 0.052493, z 0.5715.
    expect(unpairedTest(82, 100, 85, 100)).toBeCloseTo(0.568, 3);
  });

  test('sample sizes quoted in the lesson', () => {
    // (1.95996 + 0.84162)² × (0.1476 + 0.1275) / 0.03² = 7.8489 × 305.67.
    expect(sampleSizeUnpaired(0.82, 0.85)).toBe(2400);
    expect(sampleSizePaired(0.07, 0.03)).toBeGreaterThan(590);
    expect(sampleSizePaired(0.07, 0.03)).toBeLessThan(620);
  });

  test('Cohen’s kappa', () => {
    // A textbook table: observed 0.70, expected 0.5 × 0.6 + 0.5 × 0.4 = 0.50.
    const kappa = cohenKappa({ passPass: 20, passFail: 5, failPass: 10, failFail: 15 });
    expect(kappa.observed).toBeCloseTo(0.7, 12);
    expect(kappa.expected).toBeCloseTo(0.5, 12);
    expect(kappa.kappa).toBeCloseTo(0.4, 12);
    expect(cohenKappa({ passPass: 167, passFail: 0, failPass: 33, failFail: 0 }).kappa).toBeCloseTo(0, 12);
  });
});

describe('the simulated traffic', () => {
  test('samples are repeatable, nested and close to the stated probabilities', () => {
    const large = sampleTraffic(20_000, 5);
    expect(sampleTraffic(100, 5)).toEqual(large.slice(0, 100));
    for (const slice of SLICES) expect(Math.abs(large.filter((example) => example.slice === slice).length / large.length - SHARE[slice])).toBeLessThan(0.01);
    for (const version of CANDIDATES) expect(Math.abs(compareVersions('v12', version, large, truth).candidate.rate - trueRate(version))).toBeLessThan(0.01);
  });

  test('topping up fills only the small slices', () => {
    const headline = sampleTraffic(500, 139);
    const all = [...headline, ...topUp(headline, 100, 139)];
    for (const slice of SLICES) expect(all.filter((example) => example.slice === slice).length).toBeGreaterThanOrEqual(100);
    expect(topUp(headline, 100, 139).some((example) => example.slice === 'how-to')).toBe(false);
  });

  test('a sound gate is usually right on other samples too, and each shortcut usually wrong', () => {
    const sound: GateConfig = { sampling: 'topped-up', size: 500, split: 'held-out', grader: 'judge-rubric', rule: 'slices' };
    const seeds = Array.from({ length: 60 }, (_, index) => 1000 + index);
    const shipped = (config: Partial<GateConfig>, version: string) => seeds.filter((seed) => runGate({ ...sound, ...config }, seed).decisions.some((decision) => decision.version === version && decision.ship)).length / seeds.length;
    expect(shipped({}, 'rerank')).toBeGreaterThan(0.85);
    for (const version of ['verbose', 'few-shot', 'compact']) expect(shipped({}, version)).toBeLessThan(0.1);
    expect(shipped({ grader: 'judge-vague' }, 'verbose')).toBeGreaterThan(0.5);
    expect(shipped({ split: 'tuning' }, 'few-shot')).toBeGreaterThan(0.9);
    expect(shipped({ rule: 'significant' }, 'compact')).toBeGreaterThan(0.5);
    expect(shipped({ sampling: 'traffic' }, 'compact')).toBeGreaterThan(0.5);
  });
});

describe('evaluation range', () => {
  test('the numbers written into the lessons are the model’s numbers', () => {
    const percent = (value: number, digits = 0) => `${(value * 100).toFixed(digits)}%`;
    const slices = [
      ['how-to', '55%', '88%', '95%'],
      ['errors', '28%', '80%', '91%'],
      ['billing', '14%', '80%', '80%'],
      ['vietnamese', '3%', '80%', '50%'],
    ];
    expect(SLICES.map((slice) => [slice, percent(SHARE[slice]), percent(trueRate('v12', slice)), percent(trueRate('compact', slice))])).toEqual(slices);
    expect([percent(trueRate('v12'), 1), percent(trueRate('compact'), 1)]).toEqual(['84.4%', '90.4%']);
    expect(GRADERS['judge-rubric'].cost * 1000).toBeCloseTo(12, 9);
    expect(GRADERS.people.cost * 1000).toBeCloseTo(1500, 9);

    for (const lesson of [en, vi]) {
      const tables = lesson.blocks.filter((block) => block.type === 'table');
      const written = tables.flatMap((block) => (block.type === 'table' && block.head[2] === 'v12' ? block.rows : []));
      expect(written.slice(0, 4).map((row) => row.slice(1, 4))).toEqual(slices.map((row) => row.slice(1)));
      expect(written[4]?.slice(2, 4).map((cell) => cell.replace(',', '.'))).toEqual(['84.4%', '90.4%']);
      const prices = tables.flatMap((block) => (block.type === 'table' && block.head.length === 4 ? block.rows.map((row) => row[3]) : []));
      expect(prices).toEqual(expect.arrayContaining(['$12', '$1,500']));
    }
  });

  test('visualization: hand-worked metrics, a lucky gap and a judge that rewards length', () => {
    const viz = unit('measured-claims');
    if (viz.kind !== 'visualization') throw new Error('not a visualization');
    const facts = (id: string) => viz.scenarios.find((scenario) => scenario.id === id)?.build().facts ?? {};
    expect(facts('retrieval')).toMatchObject({ precision: 2 / 3, recall: 1, rr: 0.5 });
    expect(Number(facts('retrieval').ndcg)).toBeCloseTo(0.659, 3);
    expect(facts('noise')).toMatchObject({ base: 82, candidate: 85, fixed: 6, broken: 3, needUnpaired: 2400 });
    expect(Math.abs(Number(facts('noise').largeGap))).toBeLessThan(0.01);

    // The table in the lesson.
    const { vague, rubric, alwaysPass, secondPerson } = audits();
    expect(vague.agreement).toEqual({ passPass: 157, passFail: 10, failPass: 21, failFail: 12 });
    expect(vague.kappa).toBeCloseTo(0.35, 2);
    expect(vague.observed).toBeCloseTo(0.845, 12);
    expect(alwaysPass.observed).toBeCloseTo(0.835, 12);
    expect(alwaysPass.kappa).toBe(0);
    expect(rubric.kappa).toBeGreaterThan(0.7);
    expect(secondPerson.kappa).toBeGreaterThan(rubric.kappa);
    expect(vague.falsePass.long.passed / vague.falsePass.long.wrong).toBeGreaterThan(2 * (vague.falsePass.short.passed / vague.falsePass.short.wrong));
  });

  test('release gate: the defaults fail, and every setting matters', () => {
    const found = unit('release-gate');
    if (found.kind !== 'lab') throw new Error('not a lab');
    const lab = found.lab;
    const sound = { sampling: 'topped-up', size: 500, split: 'held-out', grader: 'judge-rubric', rule: 'slices' };

    const defaults = run(lab, {});
    expect(defaults.trace.outcome.ok).toBe(false);
    expect(defaults.failed).toEqual(['ships-rerank', 'holds-verbose', 'holds-few-shot', 'holds-compact', 'estimate']);

    for (const size of [300, 400, 500, 600]) {
      const passing = run(lab, { ...sound, size });
      expect(passing.failed).toEqual([]);
      expect(passing.trace.outcome.ok).toBe(true);
    }

    // Too few examples to be sure of a real gain; too many for the budget.
    expect(run(lab, { ...sound, size: 200 }).failed).toEqual(['ships-rerank']);
    expect(run(lab, { ...sound, size: 700 }).failed).toEqual(['budget']);
    // Demo questions: the score is far too high, and nobody asks in Vietnamese.
    expect(run(lab, { ...sound, sampling: 'favourites' }).failed).toEqual(['holds-compact', 'estimate']);
    // A random sample holds too few Vietnamese questions, even at the largest size the budget allows.
    expect(run(lab, { ...sound, sampling: 'traffic' }).failed).toEqual(['holds-compact']);
    expect(run(lab, { ...sound, sampling: 'traffic', size: 750 }).failed).toEqual(['holds-compact']);
    // Leakage.
    expect(run(lab, { ...sound, split: 'tuning' }).failed).toEqual(['holds-few-shot']);
    // Graders.
    expect(run(lab, { ...sound, grader: 'exact' }).failed).toEqual(['ships-rerank', 'estimate']);
    expect(run(lab, { ...sound, grader: 'judge-vague' }).failed).toContain('holds-verbose');
    expect(run(lab, { ...sound, grader: 'people' }).failed).toEqual(['budget']);
    // Rules.
    expect(run(lab, { ...sound, rule: 'significant' }).failed).toEqual(['holds-compact']);
    expect(run(lab, { ...sound, rule: 'higher' }).failed).toEqual(['holds-verbose', 'holds-compact']);
    expect(Number(run(lab, sound).trace.facts?.cost)).toBeLessThanOrEqual(BUDGET);
  });

  test('always green: a judge with a position bias approves anything', () => {
    // softmax([1, 0]) = e / (e + 1).
    expect(chanceOfA(true, true, false)).toBeCloseTo(Math.E / (Math.E + 1), 12);
    expect(chanceOfA(true, true, true)).toBeLessThan(chanceOfA(true, true, false));
    const self = runPairwise(PRODUCTION, 'v30', 'v30');
    expect(self.pairs.every((pair) => pair.reference === 'same')).toBe(true);
    expect(self.pass).toBe(true);
    expect(self.winRate.rate).toBeGreaterThan(0.65);
    const fair = runPairwise({ ...PRODUCTION, order: 'both-orders' }, 'v30', 'v30');
    expect(fair.pass).toBe(false);
    expect(fair.wins + fair.losses + fair.ties).toBe(PRODUCTION.pairs);
    expect(replay(PRODUCTION)).toMatchObject({ solved: false, worse: { pass: true }, better: { pass: true } });
  });

  test('always green: only judging both orders solves it', () => {
    const found = unit('always-green');
    if (found.kind !== 'challenge') throw new Error('not a challenge');
    const challenge = found.challenge;
    expect(challenge.symptom().outcome.code).toBe('regression-shipped');

    const solved = Object.fromEntries(challenge.fixes.map((fix) => [fix.id, challenge.attempt(fix.id).solved]));
    expect(solved).toEqual({ 'more-pairs': false, 'majority-vote': false, 'impartial-prompt': false, 'raise-bar': false, 'both-orders': true });
    expect(challenge.attempt('raise-bar').trace.facts).toMatchObject({ worseShipped: false, betterShipped: false });
    expect(challenge.attempt('majority-vote').trace.facts).toMatchObject({ worseShipped: true, betterShipped: true });
    expect(challenge.attempt('both-orders').trace.facts).toMatchObject({ worseShipped: false, betterShipped: true });
  });

  test('always green: the diagnostics are computed and consistent with the lesson', () => {
    expect(historyTable().split('\n')).toHaveLength(8);
    expect(historyTable()).not.toContain('FAIL');
    expect(historyTable()).toMatch(/^v31\s+v30\s+400\s+65\.3%/m);
    expect(gateYaml(PRODUCTION)).toContain('Answer A: {{ candidate.answer }}');
    expect(judgeAudit()).toMatch(/^equally good\s+345\s+249\s+96\s+72%$/m);
    expect(suiteReport()).toContain('400 questions');
    const week = productionWeek('v30');
    expect(week.passed / 300).toBeCloseTo(0.86, 12);
    expect(Math.round((week.thumbsUp / week.ratings) * 100)).toBe(43);
    expect(reviewTable()).toMatch(/^v30\s+300\s+258\s+86\.0%.*43%$/m);
  });
});
