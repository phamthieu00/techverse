import { describe, expect, test } from 'vitest';
import { defaultLabConfig, type LabConfig } from '@techverse/lab-engine';
import { flatteringJudgeChallenge } from './flattering-judge';
import { CANDIDATES, runExperiment, type Candidate, type Plan } from './live';
import { liveLab } from './live-lab';
import { feedbackNumbers, luckyStart, shadowThenCanary, whoAnswers } from './live-scenarios';

function run(config: LabConfig) {
  const merged = { ...defaultLabConfig(liveLab), ...config };
  const trace = liveLab.simulate(merged);
  return { trace, failed: liveLab.evaluate(trace, merged).filter((check) => !check.passed).map((check) => check.id) };
}
const GOOD = { metric: 'solved', unit: 'user', share: 20, days: 14, stopping: 'fixed', guardrail: 'block' };

describe('quality after release', () => {
  const plan: Plan = { unit: 'user', share: 0.2, days: 14, metric: 'solved', stopping: 'fixed', guardrail: 'none' };
  const [steps, , , greeting] = CANDIDATES as [Candidate, Candidate, Candidate, Candidate];

  test('results wait for the customers who may still come back', () => {
    expect(runExperiment(plan, steps).readings[0]?.day).toBe(4);
    expect(runExperiment({ ...plan, metric: 'judge' }, steps).readings[0]?.day).toBe(1);
  });

  test('a change without effect wins only when somebody looks every day', () => {
    expect(runExperiment({ ...plan, stopping: 'daily' }, greeting).shipped).toBe(true);
    expect(runExperiment(plan, greeting).shipped).toBe(false);
  });

  test('weights turn a mixed sample back into the true rate', () => {
    const { thumbs, mixed, weighted } = feedbackNumbers();
    expect(weighted).toBeCloseTo(0.72);
    expect(mixed).toBeLessThan(0.6);
    expect(thumbs).toBeLessThan(0.5);
  });

  test('visualization: a false winner, a weighted sample, a canary that is rolled back', () => {
    expect(luckyStart().facts).toMatchObject({ peekShipped: true, peekDay: 6, fullShipped: false, realShipped: true });
    expect(luckyStart().outcome.ok).toBe(false);
    expect(whoAnswers().outcome.ok).toBe(true);
    expect(shadowThenCanary().facts).toMatchObject({ rolledBack: true });
  });

  test('lab: each shortcut makes its own wrong decision', () => {
    expect(run({}).failed.length).toBeGreaterThan(0);
    expect(run(GOOD).failed).toEqual([]);
    expect(run({ ...GOOD, metric: 'judge' }).failed).toEqual(['tone']);
    expect(run({ ...GOOD, metric: 'thumbs' }).failed).toContain('tone');
    expect(run({ ...GOOD, unit: 'conversation' }).failed).toEqual(['good']);
    expect(run({ ...GOOD, share: 2 }).failed).toEqual(['good']);
    expect(run({ ...GOOD, stopping: 'daily' }).failed).toContain('chance');
    expect(run({ ...GOOD, guardrail: 'warn' }).failed).toEqual(['slow']);
    expect(run({ ...GOOD, share: 50, days: 21 }).failed).toEqual(['harm']);
  });

  test('challenge: only a judge that asks for the outcome chooses the right release', () => {
    const challenge = flatteringJudgeChallenge;
    const solved = Object.fromEntries(challenge.fixes.map((fix) => [fix.id, challenge.attempt(fix.id).solved]));
    expect(solved).toEqual({ 'grade-more': false, 'outcome-rubric': true, 'pin-judge': false, 'large-judge': false, rollback: false });
    const symptom = challenge.symptom().facts;
    expect(symptom?.chosen).toBe('r45-warm');
    expect(Number(symptom?.last)).toBeGreaterThan(Number(symptom?.first));
    const output = (id: string) => String(challenge.diagnostics.find((diagnostic) => diagnostic.id === id)?.run());
    const kappa = (row: string) => Number(output('agreement').split('\n').find((line) => line.startsWith(row))?.trim().split(/\s+/).pop());
    expect(kappa('up to 120')).toBeGreaterThan(kappa('over 120') + 0.2);
  });
});
