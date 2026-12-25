import { describe, expect, test } from 'vitest';
import { defaultLabConfig, type LabConfig } from '@techverse/lab-engine';
import { dirtyWindowS, emptyPrices, fleetSizes } from './crash-challenge';
import { program, reachable, sweep, type SavePlan } from './durable';
import { content } from './index';
import { saveLab } from './save-lab';
import { bufferedScenario, replaceScenario } from './write-scenarios';

const BASE: SavePlan = { method: 'rename', fileSync: 'none', dirSync: false, sameFs: true, bytes: 65_536, writes: 4 };

describe('crash model', () => {
  test('rename without fsync: ext4 saves you, XFS does not', () => {
    const ops = program(BASE);
    expect(reachable(ops, ops.length, 'ext4')).toEqual(['old', 'new']);
    expect(reachable(ops, ops.length, 'xfs')).toEqual(['old', 'new', 'empty', 'partial']);
  });

  test('truncating in place is torn on both, whatever is synced', () => {
    for (const fileSync of ['none', 'each', 'before', 'after', 'direct'] as const) for (const fs of ['ext4', 'xfs'] as const) expect(sweep(program({ ...BASE, method: 'in-place', fileSync, dirSync: true }), fs).torn).toBe(true);
  });

  test('fsync, rename, fsync(dir): old before, new after', () => {
    const result = sweep(program({ ...BASE, fileSync: 'before', dirSync: true }), 'xfs');
    expect(result.points.map((point) => point.states.join('/'))).toEqual(['old', 'old', 'old', 'old', 'old', 'old', 'old', 'old/new', 'new', 'new']);
  });

  test('syncing only the directory makes the empty file more likely, not less', () => {
    const ops = program({ ...BASE, dirSync: true });
    expect(reachable(ops, ops.length, 'xfs')).not.toContain('old');
    expect(reachable(ops, ops.length, 'xfs')).toContain('empty');
  });
});

describe('the-life-of-a-write', () => {
  test('outcomes', () => {
    expect(bufferedScenario().outcome).toMatchObject({ ok: false, code: 'lost' });
    expect(replaceScenario(true).facts).toMatchObject({ afterRename: 'old,new' });
    expect(replaceScenario(true).outcome.ok).toBe(true);
    expect(replaceScenario(false).facts).toMatchObject({ survivor: 'empty', afterRename: 'old,new,empty' });
  });
});

describe('survive-the-power-cut lab', () => {
  const run = (config: Partial<LabConfig>) => {
    const merged = { ...defaultLabConfig(saveLab), ...config } as LabConfig;
    const trace = saveLab.simulate(merged);
    return { trace, checks: Object.fromEntries(saveLab.evaluate(trace, merged).map((check) => [check.id, check.passed])) };
  };

  test('exactly one configuration passes', () => {
    const passing: string[] = [];
    for (const method of ['in-place', 'rename']) for (const tempDir of ['tmp', 'same']) for (const fileSync of ['none', 'direct', 'each', 'before', 'after']) for (const dirSync of [false, true]) {
      const { trace, checks } = run({ method, tempDir, fileSync, dirSync });
      expect(Object.values(checks).every(Boolean)).toBe(trace.outcome.ok);
      if (trace.outcome.ok) passing.push([method, tempDir, fileSync, dirSync].join(' '));
    }
    expect(passing).toEqual(['rename same before true']);
  });

  test('the default and the tempting settings fail for their own reasons', () => {
    expect(run({}).trace.outcome.code).toBe('torn');
    expect(run({ method: 'rename', tempDir: 'same' }).checks).toMatchObject({ ext4: true, xfs: false, durable: false });
    expect(run({ method: 'rename', tempDir: 'same', fileSync: 'each', dirSync: true }).checks).toEqual({ saved: true, ext4: true, xfs: true, durable: true, fast: false });
    expect(run({ method: 'rename', tempDir: 'same', fileSync: 'before' }).checks).toMatchObject({ xfs: true, durable: false });
    expect(run({ method: 'rename', tempDir: 'same', fileSync: 'after', dirSync: true }).checks).toMatchObject({ xfs: false, durable: true });
    expect(run({ method: 'rename', tempDir: 'tmp', fileSync: 'before', dirSync: true }).trace.outcome.code).toBe('not-saved');
  });
});

describe('empty-prices challenge', () => {
  const output = (id: string) => String(emptyPrices.diagnostics.find((diagnostic) => diagnostic.id === id)?.run());

  test('diagnostics follow from the model', () => {
    expect(output('ls')).toMatch(/ 0 Dec 22 17:42 prices\.json$/);
    expect(output('strace')).not.toContain('fsync(');
    expect(output('strace')).toContain('rename("/var/lib/till/prices.json.new", "/var/lib/till/prices.json") = 0');
    const sizes = fleetSizes();
    expect([...sizes.values()].reduce((a, b) => a + b, 0)).toBe(400);
    expect(sizes.get(0)).toBe(40);
    expect(output('fleet')).toContain('     40 0');
    expect(dirtyWindowS({ expire: 3000, writeback: 500 })).toBe(35);
  });

  test('only fsync before rename, then the directory, solves it', () => {
    expect(Object.fromEntries(emptyPrices.fixes.map((fix) => [fix.id, emptyPrices.attempt(fix.id).solved]))).toEqual({ 'dir-only': false, expire: false, 'in-place': false, 'fsync-late': false, 'fsync-first': true });
    expect(emptyPrices.attempt('fsync-late').trace.facts).toMatchObject({ torn: true, lostAfterReport: false });
  });

  test('the units are wired', () => {
    for (const slug of ['durable-writes', 'the-life-of-a-write', 'survive-the-power-cut', 'empty-after-the-crash']) expect(content.units[`linux.filesystem-library.${slug}`]).toBeDefined();
  });
});
