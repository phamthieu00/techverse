import { describe, expect, test } from 'vitest';
import { defaultLabConfig, type LabConfig } from '@techverse/lab-engine';
import { arrayLab } from './array-lab';
import { mdstat, rebuildHours, usable, weekend, writeRate, type ArrayPlan } from './raid';
import { df, enlarged, freeExtents, freshStack, growFileSystem, growpart, lsblk, lvextend, lvmSize, pvresize } from './stack';
import { bootScenario, rebuildScenario, snapshotScenario } from './storage-scenarios';
import { stillFull } from './volume-challenge';

const plan = (patch: Partial<ArrayPlan>): ArrayPlan => ({ level: 6, disks: 8, terabytes: 4, spare: false, scrub: true, ...patch });

describe('RAID model', () => {
  test('capacity and small writes per level', () => {
    expect(([0, 1, 5, 6, 10] as const).map((level) => usable(plan({ level })))).toEqual([32, 4, 28, 24, 16]);
    expect(([0, 1, 5, 6, 10] as const).map((level) => writeRate(plan({ level })))).toEqual([1200, 150, 300, 200, 600]);
  });

  test('a mirror is rebuilt faster than parity', () => {
    expect(rebuildHours(plan({ level: 10, terabytes: 8 }))).toBeCloseTo(12.3, 1);
    expect(rebuildHours(plan({ level: 6, terabytes: 8 }))).toBeCloseTo(37, 0);
  });

  test('what two failures leave behind', () => {
    expect(weekend(plan({ level: 0 })).arrayLost).toBe(true);
    expect(weekend(plan({ level: 5, spare: true })).arrayLost).toBe(true);
    expect(weekend(plan({ level: 6 }))).toMatchObject({ overlapped: true, arrayLost: false, sectorsLost: false });
    expect(weekend(plan({ level: 6, scrub: false }))).toMatchObject({ arrayLost: false, sectorsLost: true });
    expect(weekend(plan({ level: 10, terabytes: 8, spare: true })).arrayLost).toBe(false);
    expect(weekend(plan({ level: 10, terabytes: 12, spare: true })).arrayLost).toBe(true);
    expect(weekend(plan({ level: 10, terabytes: 8 })).arrayLost).toBe(true);
  });

  test('mdstat names the missing place', () => {
    const lines = mdstat(plan({ disks: 4, terabytes: 8 }), { failed: 1, percent: 27.3 });
    expect(lines[0]).toContain('sdc[1](F)');
    expect(lines[1]).toBe('      15624999936 blocks super 1.2 level 6, 512k chunk, algorithm 2 [4/3] [U_UU]');
    expect(lines[2]).toContain('recovery = 27.3% (2132812491/7812499968) finish=1615.6min');
  });
});

describe('storage stack', () => {
  const stack = enlarged(freshStack(100), 200);

  test('a larger disk changes nothing above it', () => {
    expect(freeExtents(stack)).toBe(0);
    expect(lsblk(stack).join('\n')).toMatch(/vda +200G[\s\S]*vda3 +99G/);
    expect(lvmSize(stack.physical)).toBe('<99.00g');
  });

  test('every layer stops at the one below', () => {
    expect(pvresize(stack).stack).toEqual(stack);
    expect(lvextend(stack, true).ok).toBe(false);
    expect(growFileSystem(stack).ok).toBe(false);
    const partition = growpart(stack).stack;
    expect(freeExtents(partition)).toBe(0);
    expect(freeExtents(pvresize(partition).stack)).toBe(25_600);
    expect(growpart(partition).ok).toBe(false);
  });

  test('without -r only the volume grows', () => {
    const ready = pvresize(growpart(stack).stack).stack;
    expect(df(lvextend(ready, false).stack)).toEqual(df(stack));
    expect(df(lvextend(ready, true).stack)[1]).toContain('169G');
  });
});

test('three-bad-days outcomes', () => {
  expect(rebuildScenario()).toMatchObject({ outcome: { ok: false, code: 'stripe-lost' }, facts: { read: 24 } });
  expect(snapshotScenario().outcome).toMatchObject({ ok: false, code: 'snapshot-invalid' });
  expect(bootScenario().outcome).toMatchObject({ ok: true, code: 'reachable' });
});

describe('plan-the-array lab', () => {
  const run = (config: Partial<LabConfig>) => {
    const merged = { ...defaultLabConfig(arrayLab), ...config } as LabConfig;
    const trace = arrayLab.simulate(merged);
    const checks = arrayLab.evaluate(trace, merged);
    expect(checks.every((check) => check.passed)).toBe(trace.outcome.ok);
    return checks.filter((check) => !check.passed).map((check) => check.id);
  };
  const SIX: Partial<LabConfig> = { level: '6', disks: 8, size: '4', spare: false, scrub: true, backup: true };
  const TEN: Partial<LabConfig> = { level: '10', disks: 6, size: '8', spare: true, scrub: true, backup: true };

  test('the default, a RAID 5 of four large disks, fails', () => {
    expect(run({})).toEqual(['writes', 'weekend', 'monday']);
  });

  test('RAID 6 and RAID 10 both have a way', () => {
    expect(run(SIX)).toEqual([]);
    expect(run(TEN)).toEqual([]);
  });

  test.each<[string, Partial<LabConfig>, string[]]>([
    ['no backup', { ...SIX, backup: false }, ['monday']],
    ['no scrub', { ...SIX, scrub: false }, ['weekend']],
    ['RAID 5 with a spare', { ...SIX, level: '5', disks: 7, spare: true }, ['weekend']],
    ['RAID 10 without a spare', { ...TEN, spare: false }, ['weekend']],
    ['RAID 6 with few large disks', { ...SIX, disks: 4, size: '12' }, ['writes']],
    ['everything at its maximum', { level: '6', disks: 8, size: '12', spare: true, scrub: true, backup: true }, ['order']],
  ])('%s', (_, config, failed) => {
    expect(run(config)).toEqual(failed);
  });
});

test('still-full: only all four layers solve it', () => {
  expect(stillFull.symptom().outcome.ok).toBe(false);
  expect(stillFull.fixes.filter((fix) => stillFull.attempt(fix.id).solved).map((fix) => fix.id)).toEqual(['all']);
});
