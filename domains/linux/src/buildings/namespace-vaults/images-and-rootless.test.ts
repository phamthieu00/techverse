import { describe, expect, test } from 'vitest';
import { defaultLabConfig, type LabConfig } from '@techverse/lab-engine';
import { strangeOwner } from './owner-challenge';
import { allowed, DEPLOY, layer, OVERFLOW, remove, rootlessMap, stored, toHost, toInside, uidMapText, visible, write } from './rootless';
import { rootlessLab } from './rootless-lab';
import { layersScenario, ownersScenario, refusedScenario } from './rootless-scenarios';

describe('ID map', () => {
  const map = rootlessMap(65_536);
  const kept = rootlessMap(65_536, 999);

  test('root is the caller, the rest counts up from the subordinate range', () => {
    expect([0, 1, 33, 999, 65_536].map((uid) => toHost(map, uid))).toEqual([DEPLOY, 100_000, 100_032, 100_998, 165_535]);
    expect(toHost(map, 65_537)).toBeUndefined();
    expect(toInside(map, 1001)).toBe(OVERFLOW);
    expect(uidMapText(map)).toEqual(['         0       1000          1', '         1     100000      65536']);
  });

  test('keep-id puts the caller at 999, and the old files move to 998', () => {
    expect(toHost(kept, 999)).toBe(DEPLOY);
    expect(toInside(kept, 100_998)).toBe(998);
    expect(toHost(kept, 1000)).toBe(100_999);
  });

  test('root in the namespace overrides modes for mapped owners only', () => {
    expect(allowed({ uid: 100_998, mode: 0o600 }, DEPLOY, 'read', map)).toBe(true);
    expect(allowed({ uid: 100_998, mode: 0o600 }, DEPLOY, 'read')).toBe(false);
    expect(allowed({ uid: 1001, mode: 0o600 }, DEPLOY, 'read', map)).toBe(false);
  });
});

describe('layers', () => {
  const image = [layer('base', { '/a': 100 })];

  test('a deletion hides and frees nothing', () => {
    const after = [...image, remove(image, layer('top'), '/a')];
    expect(visible(after)).toBe(0);
    expect(stored(after)).toBe(100);
  });

  test('a write copies the whole file up and leaves the layer below alone', () => {
    const { upper, copied } = write(image, layer('top'), '/a');
    const after = [...image, upper];
    expect(copied).toBe(100);
    expect(visible(after)).toBe(100);
    expect(stored(after)).toBe(200);
    expect(stored(image)).toBe(100);
  });
});

test('layers-and-owners outcomes', () => {
  expect(layersScenario().outcome).toMatchObject({ ok: false, code: 'nothing-freed' });
  expect(ownersScenario().outcome).toMatchObject({ ok: true, code: 'mapped' });
  expect(refusedScenario().outcome).toMatchObject({ ok: false, code: 'refused' });
});

describe('run-it-rootless lab', () => {
  const run = (config: Partial<LabConfig>) => {
    const merged = { ...defaultLabConfig(rootlessLab), ...config } as LabConfig;
    const trace = rootlessLab.simulate(merged);
    const checks = rootlessLab.evaluate(trace, merged);
    expect(checks.every((check) => check.passed)).toBe(trace.outcome.ok);
    return { code: trace.outcome.code, failed: checks.filter((check) => !check.passed).map((check) => check.id) };
  };
  const GOOD: Partial<LabConfig> = { subuid: '65536', userns: 'keep-999', directory: 'plain', port: 'proxy', linger: true };

  test('the default cannot even unpack the image', () => {
    expect(run({}).code).toBe('no-ids');
    expect(run({ ...GOOD, subuid: '1000' }).code).toBe('no-ids');
  });

  test('two ways to port 80 pass', () => {
    expect(run(GOOD).failed).toEqual([]);
    expect(run({ ...GOOD, port: 'sysctl-80' }).failed).toEqual([]);
  });

  test.each<[Partial<LabConfig>, string[]]>([
    [{ userns: 'default' }, ['saves', 'backup']],
    [{ userns: 'default', directory: 'chown' }, ['backup']],
    [{ userns: 'default', directory: 'open' }, ['backup', 'private']],
    [{ directory: 'chown' }, ['saves', 'backup']],
    [{ directory: 'open' }, ['private']],
    [{ port: 'low' }, ['serves']],
    [{ port: 'sysctl-0' }, ['private']],
    [{ linger: false }, ['survives']],
  ])('%o fails for its own reason', (patch, failed) => {
    expect(run({ ...GOOD, ...patch }).failed).toEqual(failed);
  });

  test('plain keep-id overrides the user of the image', () => {
    expect(run({ ...GOOD, userns: 'keep' }).code).toBe('wrong-user');
  });
});

describe('owned-by-100998', () => {
  test('only the new map together with the new owner solves it', () => {
    expect(strangeOwner.symptom().outcome.ok).toBe(false);
    expect(Object.fromEntries(strangeOwner.fixes.map((fix) => [fix.id, strangeOwner.attempt(fix.id).trace.outcome.code]))).toEqual({ chown: 'app-broken', 'keep-only': 'app-broken', chmod: 'leaked', 'keep-and-chown': 'backed-up', root: 'no-backup' });
    expect(strangeOwner.fixes.filter((fix) => strangeOwner.attempt(fix.id).solved).map((fix) => fix.id)).toEqual(['keep-and-chown']);
  });

  test('the listing shows the same files under two numbers', () => {
    const text = (id: string) => strangeOwner.diagnostics.find((item) => item.id === id)?.run() ?? '';
    expect(text('host')).toContain('100998');
    expect(text('inside')).not.toContain('100998');
    expect(text('inside')).toContain('999');
  });
});
