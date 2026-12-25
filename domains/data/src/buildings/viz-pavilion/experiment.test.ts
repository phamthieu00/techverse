import { describe, expect, test } from 'vitest';
import type { UnitContent } from '@techverse/domain-contracts';
import type { LabConfig } from '@techverse/lab-engine';
import { compare, constantBoundary, crossedBy, sampleSize, splitP, twoSided, Z95 } from './experiment';
import { content } from './index';

function unit(name: string): UnitContent {
  const found = content.units[`data.viz-pavilion.${name}`];
  if (!found) throw new Error(`missing unit ${name}`);
  return found;
}

describe('the statistics', () => {
  test('match textbook values', () => {
    expect(twoSided(Z95)).toBeCloseTo(0.05, 5);
    expect(twoSided(2.5758293)).toBeCloseTo(0.01, 5);
    expect([0.01, 0.004, 0.002, 0.001].map((effect) => sampleSize(0.04, effect))).toEqual([6743, 39_473, 154_302, 610_008]);
    expect(splitP(100, 100)).toBeCloseTo(1, 5);
    expect(splitP(110, 90)).toBeCloseTo(0.1573, 3);
  });

  test('repeated looks match the table of Armitage, McPherson and Rowe, and Pocock’s constants', () => {
    const errors = [1, 2, 5, 10, 20].map((looks) => Number(crossedBy(looks, Z95).at(-1)?.toFixed(3)));
    expect(errors).toEqual([0.05, 0.083, 0.142, 0.193, 0.248]);
    expect(constantBoundary(5)).toBeCloseTo(2.413, 3);
    expect(constantBoundary(10)).toBeCloseTo(2.555, 3);
  });

  test('a planned sample size gives 80% power', () => {
    const n = sampleSize(0.04, 0.004);
    const drift = 0.004 / Math.sqrt((0.04 * 0.96 + 0.044 * 0.956) / n);
    expect(crossedBy(1, Z95, drift)[0]).toBeCloseTo(0.8, 3);
  });

  test('an interval without zero and a p-value below 5% go together', () => {
    const result = compare({ visitors: 20_000, orders: 800 }, { visitors: 20_000, orders: 890 });
    expect(result.low).toBeGreaterThan(0);
    expect(result.p).toBeCloseTo(0.025, 3);
  });
});

test('chance-at-work: error bars, a false winner and three sizes', () => {
  const viz = unit('chance-at-work');
  if (viz.kind !== 'visualization') throw new Error('not a visualization');
  const traces = Object.fromEntries(viz.scenarios.map((scenario) => [scenario.id, scenario.build()]));
  expect(traces['error-bars'].facts).toEqual({ overlap: true, p: 0.025, packingHigh: -0.6 });
  expect(traces['daily-looks'].outcome).toMatchObject({ ok: false, code: 'false-winner' });
  expect(traces['daily-looks'].facts).toEqual({ day: 8, pFirst: 0.036, pLast: 0.103, falseWinners: 0.22 });
  expect(Number(traces.size.facts?.hugeHigh)).toBeLessThan(0.004);
  expect(Number(traces.size.facts?.rightLow)).toBeGreaterThanOrEqual(0.004);
});

describe('plan the test lab', () => {
  const found = unit('plan-the-test');
  if (found.kind !== 'lab') throw new Error('not a lab');
  const lab = found.lab;
  const run = (config: LabConfig) => {
    const merged = { ...Object.fromEntries(lab.params.map((param) => [param.id, param.default])), ...config } as LabConfig;
    const trace = lab.simulate(merged);
    const failed = lab.evaluate(trace, merged).filter((check) => !check.passed).map((check) => check.id);
    expect(trace.outcome.ok, JSON.stringify(config)).toBe(failed.length === 0);
    return failed;
  };
  const passing: LabConfig = { days: '28', share: '50', looks: 'sequential', metrics: 'one', unit: 'visitor' };

  test('the default fails and the named plan passes', () => {
    expect(run({})).toEqual(['alarm', 'power']);
    expect(run(passing)).toEqual([]);
  });

  test('each other choice breaks a promise', () => {
    expect(run({ ...passing, days: '14' })).toEqual(['power']);
    expect(run({ ...passing, days: '56' })).toEqual(['deadline']);
    expect(run({ ...passing, share: '10' })).toEqual(['power']);
    expect(run({ ...passing, share: '90' })).toEqual(['power', 'broken']);
    expect(run({ ...passing, looks: 'daily' })).toEqual(['alarm']);
    expect(run({ ...passing, looks: 'end' })).toEqual(['broken']);
    expect(run({ ...passing, metrics: 'any' })).toEqual(['alarm']);
    expect(run({ ...passing, unit: 'session' })).toEqual(['alarm']);
  });
});

describe('the win that was not challenge', () => {
  const found = unit('the-win-that-was-not');
  if (found.kind !== 'challenge') throw new Error('not a challenge');
  const challenge = found.challenge;
  const output = (id: string) => String(challenge.diagnostics.find((diagnostic) => diagnostic.id === id)?.run());

  test('only counting everybody who was assigned makes the groups comparable', () => {
    expect(challenge.symptom().outcome.code).toBe('split-broken');
    expect(challenge.symptom().facts?.win).toBe(true);
    const codes = Object.fromEntries(challenge.fixes.map((fix) => [fix.id, challenge.attempt(fix.id).trace.outcome.code]));
    expect(codes).toEqual({ longer: 'split-broken', downsample: 'still-biased', 'new-salt': 'split-broken', 'log-at-assignment': 'comparable', strict: 'split-broken' });
  });

  test('the server split evenly, and only slow phones are missing', () => {
    expect(output('split')).toContain('189692');
    expect(output('server-log')).toContain('199949');
    expect(output('segments')).toMatch(/desktop .* 49\.9%/);
    expect(output('segments')).toMatch(/mobile, slow .* 42\.9%/);
  });
});
