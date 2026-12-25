import { describe, expect, test } from 'vitest';
import { defaultLabConfig, type LabConfig } from '@techverse/lab-engine';
import { brokenRollback } from './broken-rollback';
import { canaryLab } from './canary-lab';
import { canaryCatches, canaryTooFast, rollingUpdate } from './canary-scenarios';
import { RELEASES, runRelease, weightsFrom } from './canary';

function run(config: LabConfig) {
  const merged = { ...defaultLabConfig(canaryLab), ...config };
  const trace = canaryLab.simulate(merged);
  return { trace, checks: Object.fromEntries(canaryLab.evaluate(trace, merged).map((check) => [check.id, check.passed])) };
}
const GOOD: LabConfig = { firstWeight: 5, growth: 'five', stepMinutes: 10, metric: 'compare', failureLimit: 1 };

describe('progressive delivery', () => {
  test('steps grow until the next one would be everybody', () => {
    expect(weightsFrom(5, 5)).toEqual([5, 25]);
    expect(weightsFrom(5, 2)).toEqual([5, 10, 20, 40, 80]);
    expect(weightsFrom(25, 100)).toEqual([25]);
  });

  test('the whole-service error rate hides a small bad canary', () => {
    const plan = { weights: [5], stepMinutes: 10, failureLimit: 0 };
    expect(runRelease({ ...plan, metric: 'total' }, RELEASES.crash).outcome).toBe('promoted');
    expect(runRelease({ ...plan, metric: 'canary' }, RELEASES.crash).outcome).toBe('aborted');
  });

  test('a rolling update hurts far more than an analysed canary, and a hurried one misses the leak', () => {
    const [rolling, canary, hurried] = [rollingUpdate(), canaryCatches(), canaryTooFast()];
    expect(rolling.outcome).toMatchObject({ ok: false, code: 'noticed-late' });
    expect(canary.outcome).toMatchObject({ ok: true, code: 'aborted-early' });
    expect(hurried.outcome).toMatchObject({ ok: false, code: 'promoted-bad' });
    expect(Number(rolling.facts?.hurt)).toBeGreaterThan(100 * Number(canary.facts?.hurt));
    expect(hurried.facts?.outcome).toBe('promoted');
  });

  test('canary plan lab: the default fails, a patient comparison passes', () => {
    expect(run({}).trace.outcome.ok).toBe(false);
    expect(run(GOOD).trace.outcome).toMatchObject({ ok: true, code: 'plan-holds' });
    // Without a comparison the tolerance has to absorb the hiccup, and the steps have to be longer.
    expect(run({ ...GOOD, metric: 'canary', stepMinutes: 15, failureLimit: 2 }).trace.outcome.ok).toBe(true);
  });

  test('canary plan lab: tempting settings fail for their own reason', () => {
    expect(run({ ...GOOD, metric: 'total' }).checks['crash-stopped']).toBe(false);
    expect(run({ ...GOOD, metric: 'canary', failureLimit: 0 }).checks['good-ships']).toBe(false);
    expect(run({ ...GOOD, stepMinutes: 3 }).checks['leak-stopped']).toBe(false);
    expect(run({ ...GOOD, stepMinutes: 30 }).checks['in-time']).toBe(false);
    expect(run({ ...GOOD, firstWeight: 1, growth: 'jump', failureLimit: 0, stepMinutes: 15 }).checks['good-ships']).toBe(false);
    expect(run({ ...GOOD, firstWeight: 50 }).checks['leak-cheap']).toBe(false);
    expect(run({ ...GOOD, failureLimit: 10 }).checks['leak-cheap']).toBe(false);
  });

  test('broken rollback: only the rename back restores 2.8.3 with its data', () => {
    expect(brokenRollback.symptom().outcome).toMatchObject({ ok: false, code: 'stable-broken' });
    expect(Object.fromEntries(brokenRollback.fixes.map((fix) => [fix.id, brokenRollback.attempt(fix.id).trace.outcome.code]))).toEqual({
      'abort-again': 'stable-broken',
      promote: 'new-bug',
      'empty-column': 'data-hidden',
      restore: 'orders-lost',
      'rename-back': 'recovered',
    });
    const output = (id: string) => String(brokenRollback.diagnostics.find((diagnostic) => diagnostic.id === id)?.run());
    expect(output('logs')).toContain('column "phone" does not exist');
    expect(output('table')).toMatch(/phone_number/);
    expect(output('table')).not.toMatch(/ phone +\|/);
    expect(output('migrations')).toContain('0118_phone_number');
  });
});
