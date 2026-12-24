import { describe, expect, test } from 'vitest';
import type { UnitContent } from '@techverse/domain-contracts';
import { defaultLabConfig, type LabConfig, type LabDefinition } from '@techverse/lab-engine';
import { content } from './index';
import { base64 } from './scenarios';
import { applyLeakFix, fakeKey, judge, LEAKED, publicKeys, runRotation } from './secrets';

const ID = 'security.secrets-vault';

function unit(name: string): UnitContent {
  const found = content.units[`${ID}.${name}`];
  if (!found) throw new Error(`missing unit ${name}`);
  return found;
}

describe('secrets model', () => {
  test('base64 is the standard encoding', () => {
    expect(base64('EXAMPLE-v2-xxxxxxxx')).toBe('RVhBTVBMRS12Mi14eHh4eHh4eA==');
    expect(base64('ab')).toBe('YWI=');
    expect(base64('abc')).toBe('YWJj');
  });

  test('fake keys carry the EXAMPLE marker', () => {
    expect(fakeKey(2)).toMatch(/^prc_demo_v2_EXAMPLEx+$/);
  });

  test('a single-user rotation with env vars fails every login after minute 0', () => {
    const run = runRotation({ strategy: 'single-user', delivery: 'env', restart: false, grace: 0 });
    expect(run.converged).toBe(0);
    expect(run.pods.every((pod) => pod.attempts === pod.failures)).toBe(true);
  });

  test('the leaked world: the attacker holds v2, which is active and only in image layers', () => {
    expect(publicKeys(LEAKED)).toEqual([1, 2]);
    expect(judge(LEAKED)).toMatchObject({ held: [1, 2], usable: [2], appWorks: true, bakesKey: true });
    expect(publicKeys(applyLeakFix('purge-history'))).toEqual([2]);
  });
});

describe('secret paths', () => {
  test('every scenario plays as intended', () => {
    const viz = unit('secret-paths');
    if (viz.kind !== 'visualization') throw new Error('not a visualization');
    const codes = Object.fromEntries(viz.scenarios.map((scenario) => {
      const trace = scenario.build();
      expect(trace.outcome.ok).toBe(true);
      return [scenario.id, trace.outcome.code];
    }));
    expect(codes).toEqual({ dynamic: 'leased', plaintext: 'stored-plaintext', kms: 'envelope-encrypted' });
  });
});

describe('dual-credential rotation lab', () => {
  const found = unit('dual-credential-rotation');
  if (found.kind !== 'lab') throw new Error('not a lab');
  const lab: LabDefinition = found.lab;
  const run = (config: Partial<LabConfig>) => {
    const merged = { ...defaultLabConfig(lab), ...config } as LabConfig;
    const trace = lab.simulate(merged);
    return { trace, checks: Object.fromEntries(lab.evaluate(trace, merged).map((check) => [check.id, check.passed])) };
  };

  test('the default changes the password in place and no pod ever picks it up', () => {
    const { checks, trace } = run({});
    expect(checks).toEqual({ 'no-failures': false, 'leak-window': true, converged: false });
    expect(trace.outcome.ok).toBe(false);
  });

  test('a single user fails even with a volume that updates within two minutes', () => {
    const { checks, trace } = run({ delivery: 'volume' });
    expect(checks).toEqual({ 'no-failures': false, 'leak-window': true, converged: true });
    expect(Number(trace.facts?.failures)).toBeGreaterThan(0);
  });

  test('alternating users with a volume and a short grace period pass', () => {
    const { checks, trace } = run({ strategy: 'alternating-users', delivery: 'volume', grace: 10 });
    expect(Object.values(checks).every(Boolean)).toBe(true);
    expect(trace.outcome).toMatchObject({ ok: true, code: 'rotated' });
    expect(trace.facts).toMatchObject({ failures: 0, converged: 12, 'leak-window': 10 });
  });

  test('alternating users with env vars need a restart and a grace period that outlasts it', () => {
    expect(run({ strategy: 'alternating-users', grace: 30 }).checks).toEqual({ 'no-failures': false, 'leak-window': true, converged: false });
    expect(run({ strategy: 'alternating-users', restart: true, grace: 10 }).checks).toMatchObject({ 'no-failures': false, converged: true });
    expect(Object.values(run({ strategy: 'alternating-users', restart: true, grace: 15 }).checks).every(Boolean)).toBe(true);
    expect(Object.values(run({ strategy: 'alternating-users', delivery: 'subpath', restart: true, grace: 20 }).checks).every(Boolean)).toBe(true);
  });

  test('a subPath mount never updates, and a long grace period breaks the leak budget', () => {
    expect(run({ strategy: 'alternating-users', delivery: 'subpath', grace: 30 }).checks).toMatchObject({ 'no-failures': false, converged: false });
    expect(run({ strategy: 'alternating-users', delivery: 'volume', grace: 120 }).checks).toEqual({ 'no-failures': true, 'leak-window': false, converged: true });
    expect(run({ strategy: 'alternating-users', delivery: 'volume', grace: 0 }).checks).toMatchObject({ 'no-failures': false });
  });
});

describe('the rotated key is still abused', () => {
  const found = unit('leaked-key-in-image');
  if (found.kind !== 'challenge') throw new Error('not a challenge');
  const challenge = found.challenge;

  test('the symptom: v2 works for the attacker', () => {
    expect(challenge.symptom().facts).toMatchObject({ held: '1,2', usable: '2', 'app-works': true, 'bakes-key': true });
  });

  test('only moving the key out of the build and rotating solves it', () => {
    const solved = Object.fromEntries(challenge.fixes.map((fix) => [fix.id, challenge.attempt(fix.id).solved]));
    expect(solved).toEqual({ 'purge-history': false, 'private-registry': false, 'rotate-again': false, 'multi-stage': false, 'runtime-secret': true });
    expect(challenge.attempt('rotate-again').trace.facts).toMatchObject({ usable: '3', public: '1,2,3' });
    expect(challenge.attempt('private-registry').trace.facts).toMatchObject({ usable: '2', public: '1' });
    expect(challenge.attempt('multi-stage').trace.facts).toMatchObject({ usable: '2', 'bakes-key': false });
    expect(challenge.attempt('runtime-secret').trace.facts).toMatchObject({ held: '1,2', usable: '', 'app-works': true, 'bakes-key': false });
  });

  test('diagnostics are computed from the model', () => {
    const output = (id: string) => String(challenge.diagnostics.find((diagnostic) => diagnostic.id === id)?.run());
    expect(output('usage')).toMatch(/key_EXAMPLE_002 +198\.51\.100\.73 +347 +201/);
    expect(output('usage')).toMatch(/key_EXAMPLE_001 +revoked/);
    expect(output('gitleaks')).toContain('WRN leaks found: 1');
    expect(output('gitleaks')).toContain(`Secret:      ${fakeKey(1)}`);
    expect(output('gitleaks')).not.toContain(fakeKey(2));
    expect(output('registry')).toContain('"tags":["2.4.0","2.4.1"]');
    expect(output('history')).toMatch(/COPY \. \/app/);
    expect(output('layers')).toContain('No such file or directory');
    expect(output('layers')).toContain(`PARCELO_API_KEY=${fakeKey(2)}`);
    expect(output('pipeline')).toContain('> .env');
  });
});
