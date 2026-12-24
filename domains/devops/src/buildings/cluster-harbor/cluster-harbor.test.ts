import { describe, expect, test } from 'vitest';
import type { UnitContent } from '@techverse/domain-contracts';
import type { LabDefinition } from '@techverse/lab-engine';
import { content } from './index';
import { backoffSeconds, cloneNodes, schedule, tolerates } from './kube';
import { loadTest, PEAK_MI } from './schedule-lab';
import { CLUSTER } from './story';

const ID = 'devops.cluster-harbor';

function unit(name: string): UnitContent {
  const found = content.units[`${ID}.${name}`];
  if (!found) throw new Error(`missing unit ${name}`);
  return found;
}

function run(config: Record<string, unknown>) {
  const found = unit('schedule-and-serve');
  if (found.kind !== 'lab') throw new Error('not a lab');
  const lab: LabDefinition = found.lab;
  const defaults = Object.fromEntries(lab.params.map((param) => [param.id, param.default]));
  const merged = { ...defaults, ...config } as Parameters<LabDefinition['simulate']>[0];
  const trace = lab.simulate(merged);
  return { trace, checks: Object.fromEntries(lab.evaluate(trace, merged).map((check) => [check.id, check.passed])) };
}

const PASSING = { memRequest: '512Mi', memLimit: '512Mi', selector: 'app: checkout-api', targetPort: '3000' };

describe('kubernetes model', () => {
  test('the scheduler filters on taints and requests and reports in its own format', () => {
    const nodes = cloneNodes(CLUSTER);
    const big = { requests: { cpuM: 250, memMi: 1024 }, tolerations: [] };
    expect(schedule(nodes, big).node).toBe('worker-a');
    expect(schedule(nodes, big).node).toBe('worker-b');
    const third = schedule(nodes, big);
    expect(third.node).toBeUndefined();
    expect(third.message).toBe(
      '0/3 nodes are available: 1 node(s) had untolerated taint {dedicated: batch}, 2 Insufficient memory. preemption: 0/3 nodes are available: 1 Preemption is not helpful for scheduling, 2 No preemption victims found for incoming pod.',
    );
    // The original cluster is untouched, and a matching toleration lets worker-c be considered.
    expect(CLUSTER[0]?.requested.memMi).toBe(1880);
    const taint = { key: 'dedicated', value: 'batch', effect: 'NoSchedule' as const };
    expect(tolerates([{ key: 'dedicated', operator: 'Equal', value: 'batch', effect: 'NoSchedule' }], taint)).toBe(true);
    expect(tolerates([{ key: 'dedicated', operator: 'Exists' }], taint)).toBe(true);
    expect(tolerates([{ key: 'dedicated', operator: 'Equal', value: 'web' }], taint)).toBe(false);
  });

  test('back-off doubles from 10s to a 300s cap; a low limit OOM-kills under load', () => {
    expect([1, 2, 3, 4, 5, 6, 7].map(backoffSeconds)).toEqual([10, 20, 40, 80, 160, 300, 300]);
    expect(loadTest(512)).toMatchObject({ restarts: 0, peakMi: PEAK_MI });
    const oom = loadTest(256);
    expect(oom.restarts).toBeGreaterThan(2);
    expect(oom.final).toBe('CrashLoopBackOff');
  });
});

describe('cluster harbor', () => {
  test('control loop scenarios: reconcile, self-heal, one pod left Pending', () => {
    const viz = unit('control-loop');
    if (viz.kind !== 'visualization') throw new Error('not a visualization');
    const results = Object.fromEntries(viz.scenarios.map((scenario) => [scenario.id, scenario.build()]));
    expect(results.apply?.outcome).toMatchObject({ ok: true, code: 'reconciled' });
    expect(results.apply?.facts?.placed).toBe(3);
    expect(results['self-heal']?.outcome.code).toBe('healed');
    expect(results.pending?.outcome).toMatchObject({ ok: false, code: 'pending' });
    expect(results.pending?.facts).toMatchObject({ placed: 4, pending: 1 });
    expect(String(results.pending?.facts?.message)).toContain('1 node(s) had untolerated taint {dedicated: batch}');
  });

  test('lab: the defaults fail, the intended configuration passes every check', () => {
    expect(run({}).checks).toMatchObject({ scheduled: false, endpoints: false, served: false });
    expect(run({}).trace.facts?.pending).toBe(1);

    const intended = run(PASSING);
    expect(intended.checks).toEqual({ scheduled: true, 'no-restarts': true, 'within-request': true, endpoints: true, served: true });
    expect(intended.trace.outcome.ok).toBe(true);
    expect(run({ ...PASSING, memLimit: '1Gi' }).trace.outcome.ok).toBe(true);

    // Each wrong choice, alone, breaks the check it is about.
    expect(run({ ...PASSING, memRequest: '1Gi', memLimit: '1Gi' }).checks).toMatchObject({ scheduled: false, endpoints: false, served: true });
    expect(run({ ...PASSING, memRequest: '256Mi', memLimit: '256Mi' }).checks).toMatchObject({ scheduled: true, 'no-restarts': false });
    expect(run({ ...PASSING, memRequest: '256Mi' }).checks).toMatchObject({ 'no-restarts': true, 'within-request': false, served: true });
    expect(run({ ...PASSING, memRequest: '1Gi' }).trace.outcome.code).toBe('rejected');
    expect(run({ ...PASSING, selector: 'app: checkout' }).checks).toMatchObject({ scheduled: true, endpoints: false, served: false });
    const wrongPort = run({ ...PASSING, targetPort: '80' });
    expect(wrongPort.checks).toMatchObject({ endpoints: true, served: false });
    expect(wrongPort.trace.facts?.curl).toContain("Couldn't connect to server");
  });

  test('restart storm: only a shallow liveness probe stops the restarts and still catches a hang', () => {
    const found = unit('restart-storm');
    if (found.kind !== 'challenge') throw new Error('not a challenge');
    const challenge = found.challenge;
    expect(challenge.symptom().outcome.code).toBe('restart-storm');

    const solved = Object.fromEntries(challenge.fixes.map((fix) => [fix.id, challenge.attempt(fix.id).solved]));
    expect(solved).toEqual({ memory: false, 'rollout-restart': false, timeout: false, 'remove-liveness': false, livez: true });
    expect(challenge.attempt('remove-liveness').trace.outcome.code).toBe('hung-pod-kept');

    const output = (id: string) => String(challenge.diagnostics.find((diagnostic) => diagnostic.id === id)?.run());
    expect(output('describe')).toContain('Exit Code:    143');
    expect(output('describe')).toContain('Container api failed liveness probe, will be restarted');
    expect(output('describe')).not.toContain('OOMKilled');
    expect(output('pods')).toContain('CrashLoopBackOff');
    expect(output('top')).toMatch(/2\d\dMi/);
    expect(output('timing')).toMatch(/200 3\.\d{3}s {2}\/healthz/);
    expect(output('timing')).toContain('200 0.002s  /livez');
    expect(output('cron')).toContain('nightly-report');
  });
});
