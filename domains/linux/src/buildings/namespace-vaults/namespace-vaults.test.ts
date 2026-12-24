import { describe, expect, test } from 'vitest';
import type { UnitContent } from '@techverse/domain-contracts';
import { localize } from '@techverse/i18n';
import { defaultLabConfig, type LabConfig, type LabDefinition } from '@techverse/lab-engine';
import { applyFix, BROKEN, clockOf, JOBS, playDay, victimOf } from './exit-challenge';
import { content } from './index';
import { CALLS, DOCKER_DEFAULT, rootMatrix, USERNS_BOX } from './scenarios';
import { CACHE, CPU, HOST_CPUS, MEMORY_MAX, periodLatencies, playImport, WORKERS } from './sizing-lab';
import { ALL_CAPS, capMask, cpuMaxFile, decide, deliver, DOCKER_CAPS, highDelayMs, memcgReport, planPeriod, psThrough, uidMapLine } from './vault';

const ID = 'linux.namespace-vaults';

function unit(name: string): UnitContent {
  const found = content.units[`${ID}.${name}`];
  if (!found) throw new Error(`missing unit ${name}`);
  return found;
}

describe('vault model', () => {
  test('a procfs shows the PID namespace it was mounted from', () => {
    const tasks = [
      { hostPid: 1, stat: 'Ss', comm: 'systemd' },
      { hostPid: 4437, boxPid: 1, stat: 'S', comm: 'sh' },
    ];
    expect(psThrough('host', tasks)).toEqual(['    PID STAT COMMAND', '      1 Ss   systemd', '   4437 S    sh']);
    expect(psThrough('box', tasks)).toEqual(['PID   STAT COMMAND', '    1 S    sh']);
  });

  test('PID 1 receives only what it handles, except SIGKILL from an ancestor namespace', () => {
    const app = { isInit: true, hasHandler: false };
    expect(deliver('SIGTERM', app, 'ancestor')).toBe('dropped');
    expect(deliver('SIGKILL', app, 'inside')).toBe('dropped');
    expect(deliver('SIGKILL', app, 'ancestor')).toBe('killed');
    expect(deliver('SIGTERM', { ...app, hasHandler: true }, 'ancestor')).toBe('handled');
    expect(deliver('SIGTERM', { ...app, isInit: false }, 'inside')).toBe('killed');
  });

  test('capability masks match /proc/PID/status', () => {
    expect(capMask(DOCKER_CAPS)).toBe('00000000a80425fb');
    expect(capMask(ALL_CAPS)).toBe('000001ffffffffff');
    expect(uidMapLine(DOCKER_DEFAULT)).toBe('         0          0 4294967295');
    expect(uidMapLine(USERNS_BOX)).toBe('         0       1000          1');
  });

  test('seccomp answers before the capability check, and a user namespace owns only its own things', () => {
    expect(decide(CALLS.mount, DOCKER_DEFAULT)).toEqual({ ok: false, by: 'seccomp', errno: 'EPERM' });
    expect(decide(CALLS.link, DOCKER_DEFAULT)).toEqual({ ok: false, by: 'capability', errno: 'EPERM' });
    expect(decide(CALLS.mount, { ...DOCKER_DEFAULT, caps: [...DOCKER_CAPS, 'sys_admin'] }).ok).toBe(true);
    expect(decide(CALLS.mount, USERNS_BOX).ok).toBe(true);
    expect(decide(CALLS.clock, USERNS_BOX)).toEqual({ ok: false, by: 'capability', errno: 'EPERM' });
  });

  test('a quota freezes the group, a weight only shares', () => {
    // 16 threads against an idle neighbour: 200 ms are gone after 12.5 ms.
    expect(planPeriod({ quotaMs: 200, weight: 100 }, 16, 16, 0)).toEqual({ running: 16, frozenAt: 12.5, usedMs: 200 });
    // Against a busy neighbour of equal weight they get 8 CPUs, so it takes twice as long.
    expect(planPeriod({ quotaMs: 200, weight: 100 }, 16, 16).frozenAt).toBe(25);
    expect(planPeriod({ weight: 20 }, 16, 16).running).toBeCloseTo(16 / 6);
    expect(planPeriod({ quotaMs: 200, weight: 100 }, 1, 16)).toEqual({ running: 1, usedMs: 100 });
    expect(cpuMaxFile({ quotaMs: 200, weight: 100 })).toBe('200000 100000');
    expect(cpuMaxFile({ weight: 100 })).toBe('max 100000');
  });

  test('memory.high delays match the table in mm/memcontrol.c', () => {
    const table: [usage: number, ms: number][] = [[100, 0], [102, 25], [103, 57], [105, 159], [110, 639], [115, 1439], [117, 1849], [118, 2000], [120, 2000]];
    for (const [usage, ms] of table) expect(Math.abs(highDelayMs(usage, 100) - ms)).toBeLessThanOrEqual(1);
    // The table's 6 ms at 101M is below the 10 ms the kernel does not bother to sleep.
    expect(highDelayMs(101, 100)).toBe(0);
  });

  test('a cgroup OOM report names the cgroup, not the host', () => {
    const task = { pid: 20814, uid: 1001, name: 'python3', vsz: 3006, anon: 1018, file: 14, swap: 0, pgtablesKb: 2560, adj: 0, unit: 'x.scope' };
    const lines = memcgReport(100, task, [task], task, { scope: 'x.scope', limitMiB: 1024, failcnt: 3 });
    expect(lines[0]).toBe('[  100.000000] python3 invoked oom-killer: gfp_mask=0xcc0(GFP_KERNEL), order=0, oom_score_adj=0');
    expect(lines).toContain('[  100.000201] memory: usage 1048576kB, limit 1048576kB, failcnt 3');
    expect(lines.filter((line) => line.includes('python3')).length).toBe(5);
    expect(lines.join('\n')).not.toMatch(/global_oom|Mem-Info/);
    expect(lines.at(-2)).toContain('oom-kill:constraint=CONSTRAINT_MEMCG,nodemask=(null),cpuset=x.scope,mems_allowed=0,oom_memcg=/system.slice/x.scope,task_memcg=/system.slice/x.scope,task=python3,pid=20814,uid=1001');
    expect(lines.at(-1)).toContain('Memory cgroup out of memory: Killed process 20814 (python3) total-vm:3078144kB, anon-rss:1042432kB, file-rss:14336kB, shmem-rss:0kB, UID:1001 pgtables:2560kB oom_score_adj:0');
  });
});

describe('namespace vaults: visualization', () => {
  const viz = unit('piece-by-piece');
  if (viz.kind !== 'visualization') throw new Error('not a visualization');
  const traces = Object.fromEntries(viz.scenarios.map((scenario) => [scenario.id, scenario.build()]));

  test('scenarios compute their facts', () => {
    expect(traces['by-hand']?.facts).toEqual({ newNamespaces: 6, seenInside: 2, seenBeforeProc: 6 });
    expect(traces['pid-one']?.facts).toEqual({ aloneMs: 10_000, aloneExit: 137, initMs: 30, initExit: 143, killFromInside: 'dropped' });
    expect(traces['root-inside']?.facts).toEqual({ dockerCaps: '00000000a80425fb', dockerWritesHost: true, usernsWritesHost: false, mountRefusedBy: 'seccomp', linkRefusedBy: 'capability' });
  });

  test('only the user namespace is shared with the host in the hand-built box', () => {
    const panel = traces['by-hand']?.steps.flatMap((step) => step.state ?? []).find((state) => state.id === 'namespaces');
    const rows = (panel?.rows ?? []) as string[][];
    expect(rows.filter((row) => row[1] === row[2]).map((row) => row[0])).toEqual(['user']);
  });

  test('the same root in two sandboxes', () => {
    expect(rootMatrix().map((row) => row.map((cell) => localize(cell, 'en')))).toEqual([
      ['touch /host/etc/cron.d/x', 'ok', '-', 'EACCES (Permission denied)', 'mode bits'],
      ['mount -t tmpfs tmpfs /mnt', 'EPERM (Operation not permitted)', 'seccomp', 'ok', '-'],
      ['hostname vault', 'EPERM (Operation not permitted)', 'seccomp', 'ok', '-'],
      ['ip link set lo down','EPERM (Operation not permitted)', 'capability', 'ok', '-'],
      ["date -s '2030-01-01'", 'EPERM (Operation not permitted)', 'seccomp', 'EPERM (Operation not permitted)', 'capability'],
      ['insmod dummy.ko','EPERM (Operation not permitted)', 'seccomp', 'EPERM (Operation not permitted)', 'capability'],
    ]);
  });
});

describe('namespace vaults: sizing lab', () => {
  const found = unit('size-to-cgroup');
  if (found.kind !== 'lab') throw new Error('not a lab');
  const lab: LabDefinition = found.lab;
  const run = (config: Partial<LabConfig>) => {
    const merged = { ...defaultLabConfig(lab), ...config } as LabConfig;
    const trace = lab.simulate(merged);
    return { trace, ok: trace.outcome.ok, checks: Object.fromEntries(lab.evaluate(trace, merged).map((check) => [check.id, check.passed])) };
  };

  test('defaults fail: the pool is throttled and the cache is OOM-killed', () => {
    const { ok, trace, checks } = run({});
    expect(ok).toBe(false);
    // 90 MiB + 16 photos of 46 MiB leave 198 MiB: 22 photos' worth of thumbnails.
    expect(trace.facts).toMatchObject({ oomKilled: true, photos: 22, peakMiB: MEMORY_MAX });
    expect(checks).toEqual({ 'no-oom': false, 'import-done': false, latency: false, neighbour: true });
  });

  test('requests that arrive during the freeze wait for the next period', () => {
    expect(periodLatencies(undefined)).toEqual(Array(10).fill(4));
    // Frozen at 25 ms: requests from 25 ms on finish after the refill at 100 ms, one after the other.
    expect(periodLatencies(25)).toEqual([4, 4, 79, 70, 61, 52, 43, 34, 25, 16]);
  });

  test('a cache as large as memory.max is as bad as no limit', () => {
    expect(run({ workers: '2', cache: '1024' }).checks).toMatchObject({ 'no-oom': false, latency: true });
    expect(run({ workers: '2', cache: '1024' }).trace.facts).toMatchObject({ photos: run({ workers: '2' }).trace.facts?.photos });
  });

  test('one worker is safe but slow, four outrun the quota, equal weights starve the report', () => {
    expect(run({ workers: '1', cache: '512' }).checks).toEqual({ 'no-oom': true, 'import-done': false, latency: true, neighbour: true });
    expect(run({ workers: '4', cache: '512' }).checks).toEqual({ 'no-oom': true, 'import-done': true, latency: false, neighbour: true });
    expect(run({ workers: '4', cache: '512', cpu: 'weight-100' }).checks).toEqual({ 'no-oom': true, 'import-done': true, latency: true, neighbour: false });
  });

  test('two workers are still throttled in every period, for a few ms', () => {
    const result = playImport({ workers: 2, cacheMiB: 512, cpu: { quotaMs: 200, weight: 100 } });
    expect(result.throttled).toBeGreaterThan(result.periods - 3);
    expect(result.p99Ms).toBeLessThan(10);
    expect(result.serviceCpus + result.neighbourCpus).toBeCloseTo(HOST_CPUS);
  });

  test('exactly these configurations pass', () => {
    const passing: string[] = [];
    for (const workers of WORKERS) for (const cache of CACHE) for (const cpu of CPU) if (run({ workers, cache, cpu }).ok) passing.push(`${workers} ${cache} ${cpu}`);
    expect(passing).toEqual(['4 512 weight-20', '2 512 quota', '2 512 weight-100', '2 512 weight-20']);
  });
});

describe('namespace vaults: exit 137 challenge', () => {
  const found = unit('exit-137');
  if (found.kind !== 'challenge') throw new Error('not a challenge');
  const challenge = found.challenge;
  const output = (id: string) => String(challenge.diagnostics.find((diagnostic) => diagnostic.id === id)?.run());

  test('/work fills the cgroup at job 50 and stays full', () => {
    expect(playDay(BROKEN)).toEqual({ completed: 49, failure: 'oom', failedJob: 50, tmpfs: 694, peak: 1024 });
    expect(clockOf(50)).toBe('11:27');
    expect(victimOf(BROKEN).name).toBe('render-worker');
  });

  test('diagnostics are computed from the container', () => {
    expect(output('logs')).toContain('11:27:12 supervisor: render-worker exited: signal: killed (exit status 137)');
    expect(output('logs')).toContain('11:28:24 supervisor: render-worker exited');
    expect(output('dmesg')).toContain('constraint=CONSTRAINT_MEMCG');
    expect(output('dmesg')).toContain('(render-worker) total-vm:1269760kB, anon-rss:303104kB');
    expect(output('events')).toMatch(/oom 13\noom_kill 13$/);
    expect(output('events')).toContain(`==> memory.current <==\n${(290 + 694) * 1024 * 1024}`);
    expect(output('stat').split('\n').slice(1)).toEqual([`anon ${278 * 1024 * 1024}`, `file ${694 * 1024 * 1024}`, `shmem ${694 * 1024 * 1024}`]);
    expect(output('df')).toMatch(/^tmpfs +3\.9G +694M +3\.2G +18% \/work$/m);
    // The host itself has gigabytes to spare.
    expect(Number(/^Mem: .* (\d+)$/m.exec(output('free'))?.[1])).toBeGreaterThan(4000);
    // Every process together is far below the limit.
    const rss = output('ps').split('\n').slice(2).map((line) => Number(line.trim().split(/ +/)[1]));
    expect(rss.reduce((sum, value) => sum + value, 0)).toBeLessThan(330 * 1024);
  });

  test('only deleting the files solves it', () => {
    const solved = Object.fromEntries(challenge.fixes.map((fix) => [fix.id, challenge.attempt(fix.id).solved]));
    expect(solved).toEqual({ raise: false, 'host-swap': false, high: false, cap: false, cleanup: true });
  });

  test('each wrong fix fails in its own way', () => {
    expect(playDay(applyFix('raise', BROKEN))).toMatchObject({ failure: 'oom', failedJob: 123 });
    expect(playDay(applyFix('host-swap', BROKEN))).toEqual(playDay(BROKEN));
    expect(playDay(applyFix('cap', BROKEN))).toMatchObject({ failure: 'enospc', completed: 18 });
    const high = playDay(applyFix('high', BROKEN));
    expect(high.failure).toBe('timeout');
    expect(high.failedJob).toBeLessThan(50);
    expect(playDay(applyFix('cleanup', BROKEN))).toMatchObject({ completed: JOBS, peak: 344 });
  });
});
