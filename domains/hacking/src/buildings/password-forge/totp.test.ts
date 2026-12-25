import type { UnitContent } from '@techverse/domain-contracts';
import { defaultLabConfig, type LabConfig } from '@techverse/lab-engine';
import { describe, expect, test } from 'vitest';
import { ACCEPTABLE, checkAfter, judgeNight } from './code-challenge';
import { content } from './index';
import { judgeFactor } from './second-factor-lab';
import { alwaysAccepted, evenChanceAfter, guessChance, hotp, percent, RFC_SECRET, totp, verify } from './totp';

function unit(name: string): UnitContent {
  const found = content.units[`hacking.password-forge.${name}`];
  if (!found) throw new Error(`missing unit ${name}`);
  return found;
}

describe('one-time codes', () => {
  test('RFC 4226, appendix D', () => {
    expect(Array.from({ length: 10 }, (_, counter) => hotp(RFC_SECRET, counter).code)).toEqual(['755224', '287082', '359152', '969429', '338314', '254676', '287922', '162583', '399871', '520489']);
    expect(hotp(RFC_SECRET, 0)).toMatchObject({ hmac: 'cc93cf18508d94934c64b65d8ba7667fb7cde4b0', truncated: 0x4c93cf18 });
    expect(hotp(RFC_SECRET, 1)).toMatchObject({ hmac: '75a48a19d4cbe100644e8ac1397eea747a2d33ab', offset: 11, truncated: 0x41397eea });
  });

  test('RFC 6238, appendix B (SHA-1)', () => {
    const vectors: [number, string][] = [
      [59, '94287082'],
      [1111111109, '07081804'],
      [1111111111, '14050471'],
      [1234567890, '89005924'],
      [2000000000, '69279037'],
      [20000000000, '65353130'],
    ];
    for (const [time, code] of vectors) expect(totp(RFC_SECRET, time, 8).code).toBe(code);
  });

  test('window and reuse', () => {
    const { code, counter } = totp(RFC_SECRET, 59);
    expect(verify({ secret: RFC_SECRET, window: 1 }, code, 80)).toEqual({ ok: true, counter });
    expect(verify({ secret: RFC_SECRET, window: 0 }, code, 80)).toEqual({ ok: false, reason: 'no-match' });
    expect(verify({ secret: RFC_SECRET, window: 1, lastUsed: counter }, code, 80)).toEqual({ ok: false, reason: 'already-used' });
  });

  test('the numbers quoted in the lesson', () => {
    expect([0, 1, 4, 10].map((window) => percent(guessChance(100, window)))).toEqual(['0.01%', '0.03%', '0.09%', '0.21%']);
    expect([alwaysAccepted(20, 10, 1), alwaysAccepted(21, 10, 1), alwaysAccepted(110, 10, 4), alwaysAccepted(290, 10, 10), alwaysAccepted(0, 10, 0)]).toEqual([true, false, true, true, false]);
    expect(Math.round(evenChanceAfter(1) / 1000)).toBe(231);
  });
});

test('three sign-ins', () => {
  const viz = unit('six-digit-code');
  if (viz.kind !== 'visualization') throw new Error('not a visualization');
  const results = viz.scenarios.map((scenario) => {
    const trace = scenario.build();
    expect(trace.steps.length).toBeGreaterThanOrEqual(6);
    expect(trace.steps.length).toBeLessThanOrEqual(14);
    return [scenario.id, trace.outcome.ok, trace.outcome.code];
  });
  expect(results).toEqual([
    ['compute', true, 'accepted-once'],
    ['drift', false, 'clock-drift'],
    ['relay', false, 'relayed'],
  ]);
});

describe('tune the second factor', () => {
  const found = unit('tune-second-factor');
  if (found.kind !== 'lab') throw new Error('not a lab');
  const { lab } = found;
  const solution: LabConfig = { window: 1, remember: true, maxFailures: 5, lockMinutes: 120, admins: 'passkey', fallback: 'codes' };
  const failed = (config: Partial<LabConfig>) => {
    const merged = { ...defaultLabConfig(lab), ...config } as LabConfig;
    const trace = lab.simulate(merged);
    const checks = lab.evaluate(trace, merged);
    expect(checks.every((check) => check.passed)).toBe(trace.outcome.ok);
    return checks.filter((check) => !check.passed).map((check) => check.id);
  };

  test('the default gives way, the solution holds', () => {
    expect(failed({})).toEqual(['phones', 'guessing', 'replay', 'admins', 'recovery']);
    expect(failed(solution)).toEqual([]);
    expect(failed({ ...solution, maxFailures: 3, lockMinutes: 60 })).toEqual([]);
  });

  test('every part is needed', () => {
    expect(failed({ ...solution, window: 0 })).toEqual(['phones']);
    expect(failed({ ...solution, window: 3 })).toEqual(['guessing']);
    expect(failed({ ...solution, remember: false })).toEqual(['replay']);
    expect(failed({ ...solution, lockMinutes: 15 })).toEqual(['guessing']);
    for (const admins of ['totp', 'push', 'push-number']) expect(failed({ ...solution, admins })).toEqual(['admins']);
    for (const fallback of ['sms', 'questions', 'none']) expect(failed({ ...solution, fallback })).toEqual(['recovery']);
  });

  test('the strictest limits lock out the owner', () => {
    expect(failed({ ...solution, maxFailures: 1 })).toEqual(['honest']);
    expect(failed({ ...solution, lockMinutes: 1440 })).toEqual(['honest']);
    expect(judgeFactor(solution).guessesPerMonth).toBe(1800);
  });
});

describe('the right code from the wrong person', () => {
  const found = unit('right-code-wrong-person');
  if (found.kind !== 'challenge') throw new Error('not a challenge');
  const { challenge } = found;

  test('only a counter per account limits the guesses', () => {
    const outcomes = Object.fromEntries(challenge.fixes.map((fix) => [fix.id, challenge.attempt(fix.id).trace.outcome.code]));
    expect(outcomes).toEqual({ 'three-per-session': 'guessable', 'eight-digits': 'guessable', 'zero-window': 'guessable', 'block-addresses': 'guessable', 'new-password': 'guessable', 'per-account': 'limited' });
    expect(judgeNight(checkAfter('eight-digits')).chance).toBeGreaterThan(ACCEPTABLE);
    expect(judgeNight(checkAfter('eight-digits')).customersGetIn).toBe(false);
    expect(judgeNight(checkAfter('per-account')).chance).toBeCloseTo(0.00003, 6);
  });

  test('diagnostics show the clues', () => {
    const output = (id: string) => String(challenge.diagnostics.find((diagnostic) => diagnostic.id === id)?.run());
    expect(output('signin')).toContain('Mon 04:25');
    expect(output('failures')).toMatch(/total\s+231049/);
    expect(output('failures')).toMatch(/most in one session\s+5/);
    expect(output('settings')).toContain('counted_per:  session');
    expect(output('odds')).toMatch(/231049\s+50%/);
  });
});
