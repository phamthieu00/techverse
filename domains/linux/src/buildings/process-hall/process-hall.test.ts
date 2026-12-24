import { describe, expect, test } from 'vitest';
import { defaultLabConfig, type LabConfig, type LabDefinition } from '@techverse/lab-engine';
import type { UnitContent } from '@techverse/domain-contracts';
import { content } from './index';
import { stopOutcome } from './stop-lab';
import { BATCH } from './zombie-challenge';

const ID = 'linux.process-hall';

function unit(name: string): UnitContent {
  const found = content.units[`${ID}.${name}`];
  if (!found) throw new Error(`missing unit ${name}`);
  return found;
}

function lab(): LabDefinition {
  const found = unit('graceful-stop');
  if (found.kind !== 'lab') throw new Error('not a lab');
  return found.lab;
}

function run(config: Partial<LabConfig>) {
  const definition = lab();
  const merged = { ...defaultLabConfig(definition), ...config } as LabConfig;
  const trace = definition.simulate(merged);
  return { trace, checks: Object.fromEntries(definition.evaluate(trace, merged).map((check) => [check.id, check.passed])) };
}

describe('process hall: graceful-stop lab', () => {
  const good = { sigterm: 'handler', drainTimeout: 8, stopSignal: 'SIGTERM', grace: 10, reap: true };

  test('the defaults fail: SIGTERM kills at once with 143 and leaves a zombie', () => {
    const { trace, checks } = run({});
    expect(trace.facts).toMatchObject({ exitStatus: 143, termSignal: 15, sigkill: false, zombie: true, requestsLost: 1 });
    expect(checks).toEqual({ 'request-finished': false, 'exit-zero': false, 'no-sigkill': true, reaped: false });
  });

  test('a draining handler, a long enough grace period and a reaping parent pass', () => {
    const { trace, checks } = run(good);
    expect(trace.outcome.ok).toBe(true);
    expect(trace.facts).toMatchObject({ exitStatus: 0, termSignal: 0, sigkill: false, zombie: false, requestsLost: 0 });
    expect(Object.values(checks).every(Boolean)).toBe(true);
  });

  test('wrong settings fail for the right reason', () => {
    expect(run({ ...good, sigterm: 'ignore' }).trace.facts).toMatchObject({ exitStatus: 137, sigkill: true, stopMs: 10_000 });
    expect(run({ ...good, stopSignal: 'SIGKILL' }).trace.facts).toMatchObject({ exitStatus: 137, sigkill: true, stopMs: 0 });
    expect(run({ ...good, stopSignal: 'SIGINT' }).trace.facts).toMatchObject({ exitStatus: 130, termSignal: 2 });
    // Handler drains, but the grace period is shorter than the 6 s upload.
    expect(run({ ...good, grace: 6 }).checks).toMatchObject({ 'no-sigkill': false, 'exit-zero': false, 'request-finished': false });
    // Handler exits 0 on time but gives up on the upload after 3 s.
    expect(run({ ...good, drainTimeout: 3 }).checks).toEqual({ 'request-finished': false, 'exit-zero': true, 'no-sigkill': true, reaped: true });
    expect(run({ ...good, reap: false }).checks).toMatchObject({ reaped: false, 'exit-zero': true });
  });

  test('the shortest passing grace period is 7 s', () => {
    expect(stopOutcome({ sigterm: 'handler', drainTimeout: 6, stopSignal: 'SIGTERM', grace: 7, reap: true })).toMatchObject({ shellStatus: 0, requestFinished: true, sigkillSent: false });
    expect(stopOutcome({ sigterm: 'handler', drainTimeout: 6, stopSignal: 'SIGTERM', grace: 6, reap: true }).sigkillSent).toBe(true);
  });
});

describe('process hall: zombie-horde challenge', () => {
  const found = unit('zombie-horde');
  if (found.kind !== 'challenge') throw new Error('not a challenge');
  const challenge = found.challenge;
  const output = (id: string) => String(challenge.diagnostics.find((diagnostic) => diagnostic.id === id)?.run());

  test('the symptom: 63 zombies fill TasksMax=64 and 7 forks fail', () => {
    const trace = challenge.symptom();
    expect(trace.outcome.ok).toBe(false);
    expect(trace.facts).toMatchObject({ started: 63, failed: BATCH - 63, zombies: 63, recorded: 0, pidsCurrent: 64, pidsMax: 64 });
  });

  test('only a reaping SIGCHLD handler solves it', () => {
    const solved = Object.fromEntries(challenge.fixes.map((fix) => [fix.id, challenge.attempt(fix.id).solved]));
    expect(solved).toEqual({ 'kill-zombies': false, 'raise-tasksmax': false, 'restart-jobd': false, 'sigchld-ign': false, 'reap-handler': true });
    expect(challenge.attempt('reap-handler').trace.facts).toMatchObject({ started: 70, failed: 0, zombies: 0, recorded: 70 });
    expect(challenge.attempt('sigchld-ign').trace.facts).toMatchObject({ started: 70, zombies: 0, recorded: 0 });
    expect(challenge.attempt('raise-tasksmax').trace.facts).toMatchObject({ started: 70, zombies: 70 });
    expect(challenge.attempt('restart-jobd').trace.facts).toMatchObject({ failed: 7, zombies: 63 });
    expect(challenge.attempt('kill-zombies').trace.facts).toMatchObject({ started: 0, failed: 7 });
  });

  test('diagnostics are computed from the broken state', () => {
    expect(output('systemctl')).toContain('Tasks: 64 (limit: 64)');
    expect(output('systemctl')).toContain('job 70: fork: Resource temporarily unavailable');
    expect(output('ps')).toMatch(/^\s+20431\s+812 Z\s+\[jobd-worker\] <defunct>$/m);
    expect(output('ps').trim().endsWith('\n63')).toBe(true);
    expect(output('cgroup')).toMatch(/\n64\n64$/);
    // SIGHUP (1) and SIGTERM (15) caught, SIGPIPE (13) ignored, SIGCHLD (17) neither.
    expect(output('proc-status')).toContain('SigCgt:\t0000000000004001');
    expect(output('proc-status')).toContain('SigIgn:\t0000000000001000');
    expect(output('strace')).toContain('= -1 EAGAIN (Resource temporarily unavailable)');
    expect(output('strace')).not.toContain('wait4(');
  });
});
