import { describe, expect, test } from 'vitest';
import { defaultLabConfig, type LabConfig } from '@techverse/lab-engine';
import { recommend, settle, upLimit, type Past } from './hpa';
import { followsEveryWave, growsInTime, neverScales } from './hpa-scenarios';
import { queueBlindHpa } from './queue-blind-hpa';
import { saleDayLab } from './sale-day-lab';

function run(config: LabConfig) {
  const merged = { ...defaultLabConfig(saleDayLab), ...config };
  const trace = saleDayLab.simulate(merged);
  return { trace, checks: Object.fromEntries(saleDayLab.evaluate(trace, merged).map((check) => [check.id, check.passed])) };
}
const GOOD: LabConfig = { target: 60, minReplicas: 6, maxReplicas: 30, stabilizationS: 300, pdb: 'max-unavailable-1' };

describe('autoscaling', () => {
  test('the formula rounds up, tolerates 10% and does not order a wave twice', () => {
    expect(recommend(3, 0, 600, 250, 60)).toEqual({ utilization: 240, desired: 12 });
    expect(recommend(4, 0, 164, 250, 60).desired).toBe(4);
    expect(recommend(4, 0, 170, 250, 60).desired).toBe(5);
    // 3 busy pods and 9 starting ones: the 9 count as idle, so 12 stays 12.
    expect(recommend(3, 9, 600, 250, 60).desired).toBe(12);
    expect([upLimit(1), upLimit(3), upLimit(10)]).toEqual([5, 7, 20]);
  });

  test('scaling down waits for the highest recommendation in the window to leave it', () => {
    const spec = { minReplicas: 2, maxReplicas: 20, target: 60, stabilizationS: 300 };
    const history: Past[] = [{ second: 0, desired: 12 }];
    expect(settle(12, 6, 285, spec, history)).toBe(12);
    expect(settle(12, 6, 300, spec, history)).toBe(6);
    expect(settle(12, 6, 15, { ...spec, stabilizationS: 0 }, [{ second: 0, desired: 12 }])).toBe(6);
  });

  test('scenarios: in time, without a number, and one wave late', () => {
    expect(growsInTime().outcome).toMatchObject({ ok: true, code: 'scaled-in-time' });
    expect(growsInTime().facts?.replicas).toBe(12);
    expect(neverScales().outcome).toMatchObject({ ok: false, code: 'no-metric' });
    const waves = followsEveryWave();
    expect(waves.outcome).toMatchObject({ ok: false, code: 'flapping' });
    expect(Number(waves.facts?.reversals)).toBeGreaterThan(4);
    expect(waves.facts).toMatchObject({ patientReversals: 0, patientLost: 0 });
  });

  test('sale day lab: the default fails, a target with headroom passes', () => {
    expect(run({}).trace.outcome.ok).toBe(false);
    expect(run(GOOD).trace.outcome).toMatchObject({ ok: true, code: 'day-survived' });
    expect(run({ ...GOOD, target: 70, minReplicas: 8 }).trace.outcome.ok).toBe(true);
  });

  test('sale day lab: no single change to the default is enough', () => {
    for (const [id, value] of Object.entries(GOOD)) expect(run({ [id]: value }).trace.outcome.ok).toBe(false);
    for (let minReplicas = 1; minReplicas <= 30; minReplicas += 1) expect(run({ minReplicas }).trace.outcome.ok).toBe(false);
  });

  test('sale day lab: tempting settings fail for their own reason', () => {
    expect(run({ ...GOOD, target: 90 }).checks.served).toBe(false);
    expect(run({ ...GOOD, target: 95 }).trace.facts?.peakReplicas).toBe(6);
    expect(run({ ...GOOD, target: 30 }).checks.budget).toBe(false);
    expect(run({ ...GOOD, maxReplicas: 10 }).checks.served).toBe(false);
    expect(run({ ...GOOD, stabilizationS: 0 }).checks.steady).toBe(false);
    expect(run({ ...GOOD, stabilizationS: 900 }).checks.budget).toBe(false);
    expect(run({ ...GOOD, pdb: 'none' }).checks['drain-quiet']).toBe(false);
    expect(run({ ...GOOD, pdb: 'min-available-100' }).checks.drained).toBe(false);
    expect(run({ target: 20, minReplicas: 30, maxReplicas: 40, stabilizationS: 900, pdb: 'min-available-100' }).checks).toMatchObject({ served: true, budget: false, drained: false });
  });

  test('queue-blind autoscaler: only the queue metric drains the backlog', () => {
    expect(queueBlindHpa.symptom().outcome).toMatchObject({ ok: false, code: 'still-growing' });
    expect(queueBlindHpa.fixes.filter((fix) => queueBlindHpa.attempt(fix.id).solved).map((fix) => fix.id)).toEqual(['queue-metric']);
    const workers = (id: string) => queueBlindHpa.attempt(id).trace.facts?.workers;
    expect([workers('lower-target'), workers('raise-max'), workers('halve-request'), workers('scale-by-hand')]).toEqual([2, 2, 2, 2]);
    expect(queueBlindHpa.attempt('queue-metric').trace.facts?.most).toBe(20);
    const output = (id: string) => String(queueBlindHpa.diagnostics.find((diagnostic) => diagnostic.id === id)?.run());
    expect(output('hpa')).toContain('cpu: 21%/70%');
    expect(output('describe')).toContain('TooFewReplicas');
    expect(output('queue')).toMatch(/invoices\t54000\t2/);
  });
});
