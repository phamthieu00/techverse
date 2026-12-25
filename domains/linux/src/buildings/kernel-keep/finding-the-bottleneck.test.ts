import { describe, expect, test } from 'vitest';
import { defaultLabConfig, type LabConfig } from '@techverse/lab-engine';
import { bottleneckLab } from './bottleneck-lab';
import { content } from './index';
import { loadForty } from './load-challenge';
import { cpuWait, pressure, readers, solve, type Host, type Service } from './pressure';
import { CPU_CASES, cpuScenario, utilScenario } from './pressure-scenarios';

describe('pressure model', () => {
  const host: Host = { cpus: 4, volume: { name: 'sda', maxIops: 1000, serviceMs: 1 } };
  const service: Service = { workers: 10, cpuMs: 10, waitMs: 0, readsPerRequest: 10, writesPerRequest: 0, workingSetMiB: 1000, baseMiB: 0, perWorkerMiB: 0, limitMiB: 2000 };

  test('PSI follows the formula in kernel/sched/psi.c', () => {
    expect(pressure(1, 256, 257, 256).some).toBeCloseTo(0.39, 2);
    expect(pressure(1, 256, 257, 256).full).toBe(0);
    expect(pressure(1, 3, 4, 4)).toEqual({ some: 25, full: 25 });
  });

  test('the scarcest resource sets the throughput and collects the queue', () => {
    expect(solve(host, service, 100)).toMatchObject({ bottleneck: 'none', rps: 100, runQueue: 0, inDisk: 0 });
    expect(solve(host, service, 1000)).toMatchObject({ bottleneck: 'cpu', rps: 400, running: 4, runQueue: 6, load: 10 });
    expect(solve(host, { ...service, quotaCpus: 2 }, 1000)).toMatchObject({ bottleneck: 'quota', rps: 200, throttled: 8, load: 2 });
    const thrashing = solve(host, { ...service, limitMiB: 500 }, 1000);
    expect(thrashing).toMatchObject({ bottleneck: 'disk', rps: 200, missShare: 0.5, running: 2 });
    expect(thrashing.inDisk).toBeCloseTo(8);
    expect(thrashing.memoryPressure.some).toBe(100);
    expect(solve(host, { ...service, perWorkerMiB: 300 }, 100).oom).toBe(true);
  });

  test('one reader keeps %util at 100 long before the device is full', () => {
    const volume = { name: 'nvme', maxIops: 100_000, serviceMs: 0.1 };
    expect(readers(volume, 1)).toMatchObject({ util: 100, awaitMs: 0.1 });
    expect(readers(volume, 100)).toMatchObject({ util: 100, iops: 100_000, awaitMs: 1 });
  });

  test('more CPUs shorten a run queue, but neither steal nor a quota', () => {
    const wall = (id: keyof typeof CPU_CASES, factor: number) => cpuWait({ ...CPU_CASES[id], cpus: CPU_CASES[id].cpus * factor }, 20).wallMs;
    expect(wall('queue', 2)).toBeLessThan(wall('queue', 1));
    expect(wall('steal', 2)).toBeCloseTo(wall('steal', 1));
    expect(wall('quota', 2)).toBe(wall('quota', 1));
    expect(cpuWait(CPU_CASES.steal, 20)).toMatchObject({ hostSome: 0, groupSome: 0 });
    expect(cpuWait(CPU_CASES.quota, 20)).toMatchObject({ idle: 75, hostSome: 0, throttledPeriods: 100 });
  });
});

describe('busy-is-not-full', () => {
  test('outcomes', () => {
    expect(utilScenario()).toMatchObject({ outcome: { ok: true, code: 'await-tells' }, facts: { singleUtil: 100 } });
    expect(cpuScenario()).toMatchObject({ outcome: { ok: false, code: 'three-causes' }, facts: { helped: 1 } });
  });
});

describe('next-bottleneck lab', () => {
  const run = (config: Partial<LabConfig>) => {
    const merged = { ...defaultLabConfig(bottleneckLab), ...config } as LabConfig;
    const trace = bottleneckLab.simulate(merged);
    const checks = bottleneckLab.evaluate(trace, merged);
    expect(checks.every((check) => check.passed)).toBe(trace.outcome.ok);
    return { code: trace.outcome.code, failed: checks.filter((check) => !check.passed).map((check) => check.id) };
  };
  const GOOD: Partial<LabConfig> = { vcpus: '8', quota: '600', memory: '8', iops: '3000', workers: 32 };

  test('the bottleneck moves with every cure', () => {
    expect(run({}).code).toBe('disk');
    expect(run({ memory: '8' }).code).toBe('quota');
    expect(run({ memory: '8', quota: 'none' }).code).toBe('cpu');
    expect(run({ memory: '8', quota: 'none', vcpus: '8' })).toEqual({ code: 'served', failed: [] });
    expect(run(GOOD)).toEqual({ code: 'served', failed: [] });
  });

  test('too few, too many and the most of everything fail', () => {
    expect(run({ ...GOOD, workers: 16 }).code).toBe('workers');
    expect(run({ ...GOOD, workers: 160 }).failed).not.toEqual([]);
    expect(run({ workers: 96 }).code).toBe('oom');
    expect(run({ vcpus: '16', quota: 'none', memory: '8', iops: '16000', workers: 64 }).failed).toEqual(['budget']);
    expect(run({ ...GOOD, memory: '4', iops: '16000' }).failed).toContain('budget');
  });
});

describe('load-forty challenge', () => {
  const output = (id: string) => String(loadForty.diagnostics.find((diagnostic) => diagnostic.id === id)?.run());

  test('diagnostics follow from the model', () => {
    expect(output('uptime')).toMatch(/load average: 40/);
    expect(output('states')).toMatch(/39 Dl/);
    expect(output('iostat')).toContain('3000.00');
    expect(output('pressure')).toContain('/proc/pressure/cpu: some avg10=0.00');
    expect(output('pressure')).toContain('/proc/pressure/memory: some avg10=100.00');
    expect(output('cgroup')).toContain('3221225472');
  });

  test('only the memory limit solves it', () => {
    expect(loadForty.symptom()).toMatchObject({ outcome: { ok: false }, facts: { bottleneck: 'disk' } });
    expect(loadForty.fixes.filter((fix) => loadForty.attempt(fix.id).solved).map((fix) => fix.id)).toEqual(['memory']);
    expect(Number(loadForty.attempt('workers').trace.facts?.load)).toBeLessThan(11);
  });

  test('the units are wired', () => {
    for (const slug of ['finding-the-bottleneck', 'busy-is-not-full', 'next-bottleneck', 'load-forty']) expect(content.units[`linux.kernel-keep.${slug}`]).toBeDefined();
  });
});
