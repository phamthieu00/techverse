import type { UnitContent } from '@techverse/domain-contracts';
import { defaultLabConfig, type LabConfig } from '@techverse/lab-engine';
import { describe, expect, test } from 'vitest';
import { blamed } from './blame-challenge';
import { at, clockError, corrected, gaps, holderAt, HOUR, MINUTE, printed, syslogText, utcText, type Clock } from './clocks';
import { FIRST_ACCESS_DAYS, LONGEST_RETENTION } from './evidence-lab';
import { content } from './index';

function unit(name: string): UnitContent {
  const found = content.units[`hacking.night-watch.${name}`];
  if (!found) throw new Error(`missing unit ${name}`);
  return found;
}

describe('clocks', () => {
  const gateway: Clock = { zone: 7 * HOUR, ahead: 22 * MINUTE };

  test('printing and correcting are inverse', () => {
    const real = at(2, 31, 7);
    expect(utcText(real)).toBe('2026-11-03T02:31:07Z');
    expect(syslogText(printed(real, gateway))).toBe('Nov 03 09:53:07');
    expect(corrected(printed(real, gateway), gateway)).toBe(real);
    expect(clockError(printed(real, gateway), gateway.zone, real)).toBe(22 * MINUTE);
  });

  test('gaps and leases', () => {
    expect(gaps([0, 300, 600, 2700, 3000], 300)).toEqual([{ from: 600, to: 2700 }]);
    const leases = [{ account: 'a', from: 0, to: 10 }, { account: 'b', from: 10, to: 20 }];
    expect([holderAt(leases, 9), holderAt(leases, 10), holderAt(leases, 20)]).toEqual(['a', 'b', undefined]);
  });
});

test('three merges', () => {
  const viz = unit('one-timeline');
  if (viz.kind !== 'visualization') throw new Error('not a visualization');
  const results = viz.scenarios.map((scenario) => {
    const trace = scenario.build();
    expect(trace.steps.length).toBeGreaterThanOrEqual(6);
    expect(trace.steps.length).toBeLessThanOrEqual(14);
    return [scenario.id, trace.outcome.ok, trace.outcome.code, trace.facts];
  });
  expect(results).toEqual([
    ['printed', false, 'wrong-order', { inOrder: false }],
    ['corrected', true, 'consistent', { inOrder: true, databaseError: -26 * MINUTE }],
    ['cut', true, 'gap-explained', { gaps: 1, minutes: 35 }],
  ]);
});

describe('before the rebuild', () => {
  const found = unit('before-the-rebuild');
  if (found.kind !== 'lab') throw new Error('not a lab');
  const { lab } = found;
  const solution: LabConfig = { isolation: 'network', first: 'volatile', disk: 'snapshot', proof: 'now', central: true, retention: 90 };
  const failed = (config: Partial<LabConfig>) => {
    const merged = { ...defaultLabConfig(lab), ...config } as LabConfig;
    const trace = lab.simulate(merged);
    const checks = lab.evaluate(trace, merged);
    expect(checks.every((check) => check.passed)).toBe(trace.outcome.ok);
    return checks.filter((check) => !check.passed).map((check) => check.id);
  };

  test('the default loses most of it, the solution keeps everything', () => {
    expect(failed({})).toEqual(['volatile', 'time', 'proof', 'beginning']);
    expect(failed(solution)).toEqual([]);
  });

  test('every part is needed', () => {
    expect(failed({ ...solution, isolation: 'power' })).toEqual(['volatile']);
    expect(failed({ ...solution, isolation: 'none' })).toEqual(['spread']);
    expect(failed({ ...solution, first: 'disk' })).toEqual(['volatile']);
    expect(failed({ ...solution, disk: 'files' })).toEqual(['disk']);
    for (const proof of ['none', 'later']) expect(failed({ ...solution, proof })).toEqual(['proof']);
    expect(failed({ ...solution, central: false })).toEqual(['beginning']);
  });

  test('as much as possible is not the answer', () => {
    expect(failed({ ...solution, disk: 'full' })).toEqual(['time']);
    expect(failed({ ...solution, retention: 400 })).toEqual(['policy']);
    expect(failed({ ...solution, retention: FIRST_ACCESS_DAYS })).toEqual([]);
    expect(failed({ ...solution, retention: LONGEST_RETENTION })).toEqual([]);
  });
});

describe('blamed by the clock', () => {
  const found = unit('blamed-by-the-clock');
  if (found.kind !== 'challenge') throw new Error('not a challenge');
  const { challenge } = found;

  test('each correction left out names somebody else', () => {
    expect(Object.fromEntries(challenge.fixes.map((fix) => [fix.id, blamed(fix.id)]))).toEqual({ 'as-printed': 'minh', 'shop-is-local': 'minh', 'add-seven': undefined, 'zone-only': 'lan', 'zone-and-clock': 'maint' });
    expect(challenge.fixes.filter((fix) => challenge.attempt(fix.id).solved).map((fix) => fix.id)).toEqual(['zone-and-clock']);
  });

  test('diagnostics show the clues', () => {
    const output = (id: string) => String(challenge.diagnostics.find((diagnostic) => diagnostic.id === id)?.run());
    expect(output('export')).toContain('2026-11-03T02:31:07Z');
    expect(output('leases')).toContain('Nov 03 02:27:00 vpn-gw: user=minh assigned 10.8.0.14');
    expect(output('gateway')).toContain('UTC+7');
    expect(output('probe')).toContain('01:00:00Z');
    expect(output('probe')).toContain('08:22:00');
  });
});
