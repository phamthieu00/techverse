import type { UnitContent } from '@techverse/domain-contracts';
import { defaultLabConfig, type LabConfig } from '@techverse/lab-engine';
import { describe, expect, test } from 'vitest';
import { content } from './index';
import { AES_AND_RC4, AES_ONLY, ALL_KEYS, guessable, LEGACY, MODERN, rc4Obtainable, serviceTicket, type ServiceAccount } from './kdc';
import { directoryAfter, replayMorning } from './labels-challenge';

function unit(name: string): UnitContent {
  const found = content.units[`hacking.directory-keep.${name}`];
  if (!found) throw new Error(`missing unit ${name}`);
  return found;
}

describe('service tickets', () => {
  const account: ServiceAccount = { name: 'a', spn: 'HTTP/a', keys: ALL_KEYS, password: 'human', passwordSet: '2020-01-01' };

  test('the strongest type that is permitted and has a key', () => {
    expect(serviceTicket(account, MODERN, AES_AND_RC4)).toEqual({ ok: true, etype: 'AES256' });
    expect(serviceTicket(account, LEGACY, AES_AND_RC4)).toEqual({ ok: true, etype: 'RC4' });
    expect(rc4Obtainable(account, AES_ONLY)).toBe(false);
    expect(rc4Obtainable({ ...account, supported: AES_AND_RC4 }, AES_ONLY)).toBe(true);
  });

  test('refusals name the reason', () => {
    const old = { ...account, keys: ['RC4'] as const };
    expect(serviceTicket(old, MODERN, AES_ONLY)).toEqual({ ok: false, code: '0xE', event: 204 });
    expect(serviceTicket({ ...old, supported: AES_ONLY }, MODERN, AES_AND_RC4)).toEqual({ ok: false, code: '0xE', event: 209 });
    expect(serviceTicket(account, LEGACY, AES_ONLY)).toEqual({ ok: false, code: '0xE', event: 203 });
    expect(serviceTicket({ ...account, supported: AES_ONLY }, LEGACY, AES_ONLY)).toEqual({ ok: false, code: '0xE', event: 208 });
  });

  test('AES delays a human password, only length and chance stop the guessing', () => {
    expect(guessable('human', 'AES256')).toBe(true);
    expect(guessable('random', 'RC4')).toBe(false);
    expect(guessable('managed', 'RC4')).toBe(false);
  });
});

test('three times the same request', () => {
  const viz = unit('ticket-for-a-service');
  if (viz.kind !== 'visualization') throw new Error('not a visualization');
  const results = viz.scenarios.map((scenario) => {
    const trace = scenario.build();
    expect(trace.steps.length).toBeGreaterThanOrEqual(6);
    expect(trace.steps.length).toBeLessThanOrEqual(14);
    return [scenario.id, trace.outcome.ok, trace.outcome.code, trace.facts?.etype];
  });
  expect(results).toEqual([
    ['ordinary', true, 'served', 'AES256'],
    ['forgotten', false, 'guessed', 'RC4'],
    ['managed', true, 'not-guessed', 'AES256'],
  ]);
});

describe('hold the keep', () => {
  const found = unit('hold-the-keep');
  if (found.kind !== 'lab') throw new Error('not a lab');
  const { lab } = found;
  const solution: LabConfig = { passwords: 'managed', rc4: 'exception', localAdmin: 'laps', admins: 'tiered', protectedUsers: 'admins', serviceIsAdmin: false };
  const failed = (config: Partial<LabConfig>) => {
    const merged = { ...defaultLabConfig(lab), ...config } as LabConfig;
    const trace = lab.simulate(merged);
    const checks = lab.evaluate(trace, merged);
    expect(checks.every((check) => check.passed)).toBe(trace.outcome.ok);
    return checks.filter((check) => !check.passed).map((check) => check.id);
  };

  test('the default keeps only the work going, the solution holds', () => {
    expect(failed({})).toEqual(['guess', 'blast', 'spread', 'admins', 'delegation', 'alarm']);
    expect(failed(solution)).toEqual([]);
  });

  test('every part is needed', () => {
    for (const passwords of ['old', 'policy']) expect(failed({ ...solution, passwords })).toEqual(['guess']);
    expect(failed({ ...solution, rc4: 'everywhere' })).toEqual(['alarm']);
    expect(failed({ ...solution, localAdmin: 'same' })).toEqual(['spread']);
    for (const admins of ['daily', 'second']) expect(failed({ ...solution, admins })).toEqual(['admins']);
    expect(failed({ ...solution, protectedUsers: 'nobody' })).toEqual(['delegation']);
    expect(failed({ ...solution, serviceIsAdmin: true })).toEqual(['blast']);
  });

  test('the strictest settings stop the work', () => {
    expect(failed({ ...solution, rc4: 'nowhere' })).toEqual(['work']);
    expect(failed({ ...solution, protectedUsers: 'everybody' })).toEqual(['work']);
  });
});

describe('labels stopped printing', () => {
  const found = unit('labels-stopped-printing');
  if (found.kind !== 'challenge') throw new Error('not a challenge');
  const { challenge } = found;

  test('only a new password brings labels without RC4', () => {
    expect(challenge.symptom().outcome.code).toBe('no-ticket');
    expect(Object.fromEntries(challenge.fixes.map((fix) => [fix.id, replayMorning(directoryAfter(fix.id))]))).toEqual({
      'old-switch': { prints: false, exposed: [] },
      'domain-default': { prints: true, exposed: ['svc-labels', 'svc-backup', 'svc-stock'] },
      'aes-only': { prints: false, exposed: [] },
      'rc4-on-account': { prints: true, exposed: ['svc-labels'] },
      'new-password': { prints: true, exposed: [] },
    });
    expect(challenge.fixes.filter((fix) => challenge.attempt(fix.id).solved).map((fix) => fix.id)).toEqual(['new-password']);
  });

  test('diagnostics show the clues', () => {
    const output = (id: string) => String(challenge.diagnostics.find((diagnostic) => diagnostic.id === id)?.run());
    expect(output('security')).toMatch(/svc-labels\s+0xFFFFFFFF\s+0xE/);
    expect(output('security')).toMatch(/svc-backup\s+0x12\s+0x0/);
    expect(output('system')).toMatch(/Kdcsvc\s+204\s+svc-labels/);
    expect(output('attributes')).toMatch(/svc-labels\s+-\s+2007-03-19/);
    expect(output('keys')).toMatch(/svc-labels\s+RC4$/m);
  });
});
