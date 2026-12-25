import { describe, expect, test } from 'vitest';
import { defaultLabConfig, type LabConfig } from '@techverse/lab-engine';
import { releaseLab } from './release-lab';
import { strangerPod } from './stranger-pod-challenge';
import { admit, badDay, branchBuild, lookup, releases, restartPulls, SUBSTITUTE, type Pipeline } from './supply-chain';
import { libraryDay, poisonedAction, releaseWithPapers } from './supply-chain-scenarios';

const CAREFUL: Pipeline = { actions: 'sha', base: 'digest-bot', signing: 'keyless', identity: 'release', admission: 'digest', sbom: 'attested' };

describe('supply chain model', () => {
  test('a key has no identity, so a branch signs like a release', () => {
    expect(admit(CAREFUL, branchBuild(CAREFUL)).admitted).toBe(false);
    const withKey: Pipeline = { ...CAREFUL, signing: 'key' };
    expect(admit(withKey, branchBuild(withKey)).admitted).toBe(true);
  });

  test('admission refuses the substitute, a restart does not ask', () => {
    const byTag: Pipeline = { ...CAREFUL, admission: 'tag' };
    const [first] = releases(byTag);
    expect(admit(byTag, SUBSTITUTE)).toMatchObject({ admitted: false, error: 'no signatures found' });
    expect(first && restartPulls(byTag, first, SUBSTITUTE).contents).toBe('substitute');
    expect(first && restartPulls(CAREFUL, first, SUBSTITUTE).contents).toBe('ours');
  });

  test('a poisoned build is admitted with a correct signature', () => {
    const pipeline: Pipeline = { ...CAREFUL, actions: 'tag' };
    expect(badDay(pipeline)).toMatchObject({ via: ['action'], build: { contents: 'poisoned' } });
    expect(admit(pipeline, badDay(pipeline).build).admitted).toBe(true);
  });

  test('the lockfile misses what the base image brings', () => {
    expect([lookup('none').length, lookup('lockfile').length, lookup('attested').length]).toEqual([0, 1, 3]);
  });
});

test('visualization outcomes', () => {
  expect(releaseWithPapers().outcome).toMatchObject({ ok: true, code: 'verified' });
  expect(poisonedAction()).toMatchObject({ outcome: { ok: false, code: 'signed-poison' }, facts: { admitted: true, contents: 'poisoned', pinned: 'ours' } });
  expect(libraryDay()).toMatchObject({ outcome: { ok: true }, facts: { byLockfile: 1, byImage: 3 } });
});

describe('release lab', () => {
  const failed = (config: Partial<LabConfig>) => {
    const merged = { ...defaultLabConfig(releaseLab), ...config } as LabConfig;
    return releaseLab.evaluate(releaseLab.simulate(merged), merged).filter((check) => !check.passed).map((check) => check.id);
  };

  test('the default fails, the intended configuration passes', () => {
    expect(failed({})).toEqual(['substitute', 'branch', 'poisoned', 'library']);
    expect(failed({ ...CAREFUL })).toEqual([]);
  });

  test('tempting configurations fail for their own reason', () => {
    expect(failed({ ...CAREFUL, identity: 'exact' })).toEqual(['releases']);
    expect(failed({ ...CAREFUL, identity: 'any' })).toEqual(['branch']);
    expect(failed({ ...CAREFUL, signing: 'key' })).toEqual(['branch']);
    expect(failed({ ...CAREFUL, signing: 'none' })).toEqual(['releases']);
    expect(failed({ ...CAREFUL, admission: 'tag' })).toEqual(['substitute']);
    expect(failed({ ...CAREFUL, admission: 'ci-only' })).toEqual(['substitute', 'branch']);
    expect(failed({ ...CAREFUL, base: 'digest' })).toEqual(['patch']);
    expect(failed({ ...CAREFUL, base: 'tag' })).toEqual(['poisoned']);
    expect(failed({ ...CAREFUL, actions: 'tag' })).toEqual(['poisoned']);
    expect(failed({ ...CAREFUL, sbom: 'lockfile' })).toEqual(['library']);
  });
});

describe('stranger pod', () => {
  const output = (id: string) => String(strangerPod.diagnostics.find((diagnostic) => diagnostic.id === id)?.run());

  test('only the digest in the pod solves it', () => {
    expect(Object.fromEntries(strangerPod.fixes.map((fix) => [fix.id, strangerPod.attempt(fix.id).solved]))).toEqual({ 'sign-it': false, 'strict-identity': false, 'failure-policy': false, 'if-not-present': false, 'pin-digest': true });
    expect(strangerPod.attempt('if-not-present').trace.facts).toMatchObject({ foreign: 1 });
    expect(strangerPod.attempt('sign-it').trace.facts).toMatchObject({ foreign: 3 });
  });

  test('diagnostics are computed', () => {
    expect(output('pods').split('\n').filter((line) => line.includes('e40d87aa13f5'))).toHaveLength(1);
    expect(output('verify')).toContain('no signatures found');
    expect(output('tag')).toContain('e40d87aa13f5');
    expect(output('requests')).not.toContain('e40d87aa13f5');
  });
});
