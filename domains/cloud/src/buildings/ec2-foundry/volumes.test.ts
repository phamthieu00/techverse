import { describe, expect, test } from 'vitest';
import type { UnitContent } from '@techverse/domain-contracts';
import type { LabConfig, LabDefinition } from '@techverse/lab-engine';
import { content } from './index';
import { instanceLimitScenario, lazyRestoreScenario, PLAIN, requestSizeScenario } from './volume-scenarios';
import { deliver, EBS_LIMITS, minutesToRead, readyAfter, toMibps, volumeCost, volumeError, volumeRate } from './volumes';

function unit(name: string): UnitContent {
  const found = content.units[`cloud.ec2-foundry.${name}`];
  if (!found) throw new Error(`missing unit ${name}`);
  return found;
}

function run(definition: LabDefinition, config: LabConfig) {
  const defaults = Object.fromEntries(definition.params.map((param) => [param.id, param.default])) as LabConfig;
  const merged = { ...defaults, ...config };
  const trace = definition.simulate(merged);
  return { trace, checks: Object.fromEntries(definition.evaluate(trace, merged).map((check) => [check.id, check.passed])) };
}

describe('the volume model', () => {
  test('the size of a gp3 volume does not change its speed, that of st1 does', () => {
    expect(volumeRate({ ...PLAIN, sizeGiB: 4000 })).toEqual(volumeRate(PLAIN));
    expect(volumeRate({ type: 'st1', sizeGiB: 2048, iops: 0, mibps: 0 }).mibps).toBe(80);
  });

  test('small requests end at the IOPS, large ones at the throughput', () => {
    const load = (ioKiB: number) => deliver(PLAIN, 'm7g.2xlarge', { iops: Number.POSITIVE_INFINITY, ioKiB }, false);
    expect(load(16)).toMatchObject({ iops: 3000, limit: 'volume-iops' });
    expect(load(256)).toMatchObject({ iops: 500, mibps: 125, limit: 'volume-throughput' });
    expect(load(1024).iops).toBe(125);
  });

  test('the instance has a limit of its own, in other units', () => {
    expect(toMibps(EBS_LIMITS['m7g.xlarge'].baselineMbps)).toBeCloseTo(149, 0);
    const fast = { ...PLAIN, iops: 8000, mibps: 1000 };
    expect(deliver(fast, 'm7g.xlarge', { iops: 1e9, ioKiB: 256 }, false).limit).toBe('instance-throughput');
    expect(minutesToRead(fast, 'm7g.xlarge', 100, 256)).toBeCloseTo(1.7, 1);
  });

  test('provisioning rules and prices', () => {
    expect(volumeError({ ...PLAIN, mibps: 1000 })).toBeDefined();
    expect(volumeError({ ...PLAIN, iops: 4000, mibps: 1000 })).toBeUndefined();
    expect(volumeCost(PLAIN)).toBeCloseTo(44, 6);
    expect(readyAfter('rate-300', 600)).toBeCloseTo(34.1, 1);
    expect(readyAfter('lazy', 600)).toBeUndefined();
  });
});

describe('the volume scenarios', () => {
  test('end as they are meant to', () => {
    expect(requestSizeScenario().outcome).toMatchObject({ ok: true, code: 'two-limits' });
    expect(instanceLimitScenario().outcome).toMatchObject({ ok: false, code: 'instance-throughput' });
    expect(lazyRestoreScenario().outcome).toMatchObject({ ok: false, code: 'lazy-loading' });
  });
});

describe('the volume lab', () => {
  const found = unit('size-the-volume');
  if (found.kind !== 'lab') throw new Error('not a lab');
  const { lab } = found;
  const SOLUTION: LabConfig = { type: 'gp3', size: 800, iops: 6000, throughput: 250, instance: 'm7g.xlarge', recovery: 'rate-300' };

  test('the default fails and a balanced setup passes', () => {
    expect(run(lab, {}).trace.outcome).toMatchObject({ ok: false, code: 'day-too-slow' });
    const solved = run(lab, SOLUTION);
    expect(solved.checks).toEqual({ day: true, night: true, recover: true, room: true, budget: true });
    expect(solved.trace.outcome.ok).toBe(true);
  });

  test.each<[string, LabConfig, string]>([
    ['the included IOPS are too few', { iops: 3000 }, 'day'],
    ['the small instance loses its burst', { instance: 'm7g.large' }, 'day'],
    ['the included throughput is too low for the night', { throughput: 125 }, 'night'],
    ['the large instance is too expensive', { instance: 'm7g.2xlarge' }, 'budget'],
    ['io2 is too expensive', { type: 'io2' }, 'budget'],
    ['a hard disk cannot do random reads', { type: 'st1' }, 'day'],
    ['a snapshot loads lazily', { recovery: 'lazy' }, 'recover'],
    ['100 MiB/s takes too long', { recovery: 'rate-100' }, 'recover'],
    ['fast snapshot restore is billed all month', { recovery: 'fast-restore' }, 'budget'],
    ['no room to grow', { size: 700 }, 'room'],
    ['too much room', { size: 2000 }, 'budget'],
    ['more throughput than the IOPS allow', { throughput: 2000 }, 'day'],
    ['everything at its maximum', { size: 4000, iops: 20_000, throughput: 2000, instance: 'm7g.2xlarge', recovery: 'fast-restore' }, 'budget'],
  ])('%s', (_, change, failing) => {
    expect(run(lab, { ...SOLUTION, ...change }).checks[failing]).toBe(false);
  });
});

describe('the volume that grew', () => {
  const found = unit('bigger-not-faster');
  if (found.kind !== 'challenge') throw new Error('not a challenge');
  const { challenge } = found;

  test('only provisioned IOPS remove the queue', () => {
    expect(challenge.symptom().outcome).toMatchObject({ ok: false, code: 'queueing' });
    expect(challenge.fixes.filter((fix) => challenge.attempt(fix.id).solved).map((fix) => fix.id)).toEqual(['more-iops']);
  });

  test('the diagnostics point at the volume, not at the instance or the file system', () => {
    const output = Object.fromEntries(challenge.diagnostics.map((entry) => [entry.id, entry.run()]));
    expect(output.volume).toBe('gp3\t2000\t3000\t125');
    expect(output.modification).toMatch(/"TargetIops": 3000/);
    expect(output['volume-metrics']).toMatch(/VolumeIOPSExceededCheck\s+1/);
    expect(output['instance-metrics']).toMatch(/InstanceEBSIOPSExceededCheck\s+0/);
    expect(output.filesystem).toContain('xfs');
  });
});
