import { describe, expect, test } from 'vitest';
import { defaultLabConfig, type LabConfig, type LabDefinition } from '@techverse/lab-engine';
import type { UnitContent } from '@techverse/domain-contracts';
import { content } from './index';
import { badness, fixedLoads, freeM, loadText, loadTick, oomScore, report, totalPagesFor, vmstatLine, type OomTask } from './kernel';
import { playNight, REDIS_ADJ, REPORT_ADJ, SWAP } from './oom-lab';
import { ALLOCATIONS, applyFix, afterReboot, brokenHost, commitLimitKb, runJob, BASE_COMMIT, JOB_PEAK } from './commit-challenge';
import { straceSummary } from './scenarios';

const ID = 'linux.kernel-keep';

function unit(name: string): UnitContent {
  const found = content.units[`${ID}.${name}`];
  if (!found) throw new Error(`missing unit ${name}`);
  return found;
}

describe('kernel model', () => {
  test('free -m columns line up and used = total - free - buff/cache', () => {
    const lines = freeM({ anon: 1100, kernel: 380, cache: 520, shared: 14, swapTotal: 0, swapUsed: 0 });
    expect(lines[0]).toBe('               total        used        free      shared  buff/cache   available');
    expect(lines[1]).toBe('Mem:            7851        1480        5851          14         520        6179');
    expect(lines[2]).toBe('Swap:              0           0           0');
    const r = report({ anon: 4680, kernel: 0, cache: 3040, shared: 14, swapTotal: 0, swapUsed: 0 });
    expect([r.used, r.free, r.available]).toEqual([4680, 131, 2979]);
  });

  test('load average follows the kernel fixed-point recurrence', () => {
    let loads = fixedLoads([0, 0, 0]);
    for (let tick = 0; tick < 12; tick += 1) loads = loadTick(loads, 1);
    // One busy task for a minute: 1 - e^-1 of the way to 1.
    expect(loadText(loads[0])).toBe('0.63');
    for (let tick = 0; tick < 1000; tick += 1) loads = loadTick(loads, 4);
    expect(loads.map(loadText)).toEqual(['4.00', '4.00', '4.00']);
  });

  test('vmstat uses procps widths', () => {
    expect(vmstatLine({ r: 1, b: 12, swpd: 0, free: 513024, buff: 86420, cache: 1654320, si: 0, so: 0, bi: 12, bo: 34, in: 210, cs: 380, us: 2, sy: 1, id: 97, wa: 0, st: 0 })).toBe(
      ' 1 12      0 513024  86420 1654320    0    0    12    34  210  380  2  1 97  0  0',
    );
  });

  test('oom_badness and oom_score_adj', () => {
    const task: OomTask = { pid: 1, uid: 0, name: 'x', vsz: 100, anon: 1000, file: 0, swap: 0, pgtablesKb: 0, adj: 0, unit: 'x.service' };
    const pages = totalPagesFor(0);
    expect(badness(task, pages)).toBe(256_000);
    expect(badness({ ...task, adj: -1000 }, pages)).toBeUndefined();
    expect(oomScore({ ...task, adj: 1000 }, pages)).toBeGreaterThan(1900);
  });

  test('strace -c totals add up', () => {
    const lines = straceSummary(180);
    expect(lines[2]).toBe(' 98.82    0.092520         180       514           read');
    expect(lines.at(-1)).toBe('100.00    0.093623          88      1066         1 total');
  });
});

describe('kernel keep: visualization', () => {
  test('scenarios compute their facts', () => {
    const viz = unit('kernel-at-work');
    if (viz.kind !== 'visualization') throw new Error('not a visualization');
    const facts = Object.fromEntries(viz.scenarios.map((scenario) => [scenario.id, scenario.build().facts]));
    expect(facts.syscalls).toMatchObject({ reads: 514, coldUsecs: 180, warmUsecs: 14 });
    // Dropping the caches makes free jump and leaves available where it was.
    expect(facts['page-cache']?.availableAfterDrop).toBe(facts['page-cache']?.availableBeforeDrop);
    expect(Number(facts['page-cache']?.freeAfterBackup)).toBeLessThan(1000);
    expect(Number(facts.load?.load1)).toBeGreaterThan(10);
    expect(facts.load?.idle).toBeGreaterThan(20);
  });
});

describe('kernel keep: OOM lab', () => {
  const found = unit('oom-lab');
  if (found.kind !== 'lab') throw new Error('not a lab');
  const lab: LabDefinition = found.lab;
  const run = (config: Partial<LabConfig>) => {
    const merged = { ...defaultLabConfig(lab), ...config } as LabConfig;
    const trace = lab.simulate(merged);
    return { trace, ok: trace.outcome.ok, checks: Object.fromEntries(lab.evaluate(trace, merged).map((check) => [check.id, check.passed])) };
  };

  test('defaults fail: redis is the biggest process, so it dies first', () => {
    const { ok, checks, trace } = run({});
    expect(ok).toBe(false);
    expect(trace.facts).toMatchObject({ kills: 'redis-server,python3', redisKilled: true });
    expect(checks).toEqual({ 'redis-survives': false, 'report-stopped': false, 'api-responsive': true });
  });

  test('protecting redis or volunteering the job passes', () => {
    expect(run({ redisAdj: '-500' }).ok).toBe(true);
    expect(run({ redisAdj: '-1000' }).ok).toBe(true);
    expect(run({ reportAdj: '1000' }).ok).toBe(true);
    expect(run({ redisAdj: '-500' }).trace.facts).toMatchObject({ kills: 'python3', redisKilled: false });
  });

  test('swap only delays the kill and stalls the API', () => {
    // 2 GiB of swap: still redis first, after 16 s of swapping.
    expect(run({ swap: '2048' }).trace.facts).toMatchObject({ kills: 'redis-server,python3' });
    expect(run({ swap: '2048', redisAdj: '-500' }).checks).toEqual({ 'redis-survives': true, 'report-stopped': false, 'api-responsive': false });
    // 8 GiB: the job finally outgrows redis, but only after more than a minute of thrashing.
    const big = playNight({ redisAdj: 0, reportAdj: 0, swap: 8192 });
    expect(big.kills.map((kill) => kill.victim.name)).toEqual(['python3']);
    expect(big.kills[0]?.at).toBeGreaterThan(60);
  });

  test('exactly the no-swap configurations that move the scores pass', () => {
    const passing: string[] = [];
    for (const redisAdj of REDIS_ADJ) for (const reportAdj of REPORT_ADJ) for (const swap of SWAP) if (run({ redisAdj, reportAdj, swap }).ok) passing.push(`${redisAdj} ${reportAdj} ${swap}`);
    expect(passing).toEqual(['0 500 0', '0 1000 0', '-500 0 0', '-500 500 0', '-500 1000 0', '-1000 0 0', '-1000 500 0', '-1000 1000 0']);
  });
});

describe('kernel keep: out-of-commit challenge', () => {
  const found = unit('out-of-commit');
  if (found.kind !== 'challenge') throw new Error('not a challenge');
  const challenge = found.challenge;
  const output = (id: string) => String(challenge.diagnostics.find((diagnostic) => diagnostic.id === id)?.run());

  test('strict overcommit refuses the second allocation', () => {
    expect(commitLimitKb({ mode: 2, ratio: 50 }, 0)).toBe(4_019_712);
    expect(runJob(brokenHost().runtime, 0)).toMatchObject({ ok: false, failedAt: 1, limit: 3925 });
    expect(runJob({ mode: 0, ratio: 50 }, 0).ok).toBe(true);
    expect(BASE_COMMIT + JOB_PEAK).toBeGreaterThan(3925 + 2048);
    expect(ALLOCATIONS[1]?.human).toBe('1.10 GiB');
  });

  test('diagnostics are computed from the host', () => {
    expect(output('log')).toContain('Unable to allocate 1.10 GiB for an array with shape (147456000,) and data type float64');
    // /proc/meminfo: the label padded to 16 characters, the value to 8.
    expect(output('meminfo')).toMatch(/^CommitLimit: {5}4019712 kB$/m);
    expect(output('meminfo')).toMatch(/^Committed_AS: {4}3485964 kB$/m);
    expect(output('sysctl')).toContain('vm.overcommit_memory = 2');
    expect(output('sysctl-d')).toContain('/etc/sysctl.d/60-hardening.conf:6:vm.overcommit_memory = 2');
    expect(output('dmesg').split('\n').at(-1)).toBe('(no output)');
    expect(output('free')).toMatch(/^Mem: +7851 +/m);
    expect(output('ps').split('\n')[2]).toMatch(/ java$/);
  });

  test('only the persistent drop-in solves it', () => {
    const solved = Object.fromEntries(challenge.fixes.map((fix) => [fix.id, challenge.attempt(fix.id).solved]));
    expect(solved).toEqual({ 'drop-caches': false, swapfile: false, runtime: false, ulimit: false, dropin: true });
    expect(challenge.attempt('runtime').trace.facts).toMatchObject({ tonight: true, afterReboot: false, rebootMode: 2 });
    expect(runJob(applyFix('swapfile', brokenHost()).runtime, 2048)).toMatchObject({ ok: false, failedAt: 2 });
    expect(afterReboot(applyFix('dropin', brokenHost())).runtime.mode).toBe(0);
  });
});
