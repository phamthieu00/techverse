import { describe, expect, test } from 'vitest';
import type { UnitContent } from '@techverse/domain-contracts';
import type { LabDefinition } from '@techverse/lab-engine';
import { content } from './index';
import { LAB_REPLICAS, simulateRollout } from './pipeline-lab';

const ID = 'devops.pipeline-foundry';

function unit(name: string): UnitContent {
  const found = content.units[`${ID}.${name}`];
  if (!found) throw new Error(`missing unit ${name}`);
  return found;
}

function lab(): LabDefinition {
  const found = unit('pipeline-config');
  if (found.kind !== 'lab') throw new Error('not a lab');
  return found.lab;
}

function run(config: Record<string, unknown>) {
  const definition = lab();
  const defaults = Object.fromEntries(definition.params.map((param) => [param.id, param.default]));
  const merged = { ...defaults, ...config } as Parameters<LabDefinition['simulate']>[0];
  const trace = definition.simulate(merged);
  return { trace, checks: Object.fromEntries(definition.evaluate(trace, merged).map((check) => [check.id, check.passed])) };
}

const INTENDED = { allowFailure: false, deployWhen: 'on_success', tagMode: 'sha', maxSurge: 1, maxUnavailable: 0 };

describe('pipeline foundry', () => {
  test('rolling update arithmetic matches maxSurge / maxUnavailable', () => {
    // Kubernetes default 25 % / 25 % on 4 replicas: one extra pod, one missing.
    expect(simulateRollout(4, 1, 1, true)).toMatchObject({ complete: true, minAvailable: 3, maxPods: 5 });
    expect(simulateRollout(4, 1, 0, true)).toMatchObject({ complete: true, minAvailable: 4, maxPods: 5 });
    expect(simulateRollout(4, 0, 4, true)).toMatchObject({ complete: true, minAvailable: 0, maxPods: 4 });
    // New pods that never become ready: surge 1, unavailable 0 holds at full capacity and stalls.
    expect(simulateRollout(4, 1, 0, false)).toMatchObject({ complete: false, minAvailable: 4 });
    expect(simulateRollout(4, 1, 1, false)).toMatchObject({ complete: false, minAvailable: 3 });
  });

  test('pipeline lab: the cluster caption names the replica count the lab runs', () => {
    const cluster = run({}).trace.nodes.find((node) => node.id === 'cluster');
    expect(cluster?.caption).toEqual({
      en: `deployment/checkout-api · ${LAB_REPLICAS} pods`,
      vi: `deployment/checkout-api · ${LAB_REPLICAS} pod`,
    });
  });

  test('pipeline lab: the default fails every check', () => {
    const { trace, checks } = run({});
    expect(checks).toEqual({ 'good-ships': false, 'bad-stopped': false, capacity: false, traceable: false });
    // latest → latest: the pod template never changes, so nothing rolls out.
    expect(trace.facts).toMatchObject({ rollouts: 0, servedAfterGood: '4c81d02', badPublished: true });
    expect(trace.outcome.ok).toBe(false);
  });

  test('pipeline lab: the intended configuration passes', () => {
    const { trace, checks } = run(INTENDED);
    expect(checks).toEqual({ 'good-ships': true, 'bad-stopped': true, capacity: true, traceable: true });
    expect(trace.outcome.ok).toBe(true);
    expect(trace.facts).toMatchObject({ rollouts: 1, minAvailable: 4, runningSha: '9f2c1e7', templateTag: '9f2c1e7' });
  });

  test('pipeline lab: each wrong setting breaks exactly what it should', () => {
    expect(run({ ...INTENDED, maxUnavailable: 1 }).checks).toMatchObject({ capacity: false, 'good-ships': true });
    expect(run({ ...INTENDED, allowFailure: true }).checks).toMatchObject({ 'bad-stopped': false });
    expect(run({ ...INTENDED, deployWhen: 'manual' }).checks).toMatchObject({ 'good-ships': false });
    const always = run({ ...INTENDED, deployWhen: 'always' });
    expect(always.checks).toMatchObject({ 'bad-stopped': false, 'good-ships': true });
    expect(always.trace.facts?.deploys).toBe('rolled-out,image-pull-failed');
    expect(run({ ...INTENDED, tagMode: 'latest' }).checks).toMatchObject({ 'good-ships': false, traceable: false });
    const invalid = run({ ...INTENDED, maxSurge: 0, maxUnavailable: 0 });
    expect(invalid.trace.facts?.deploys).toBe('invalid,skipped');
    expect(invalid.checks['good-ships']).toBe(false);
  });

  test('stuck rollout: only pointing the probe at /readyz solves it', () => {
    const found = unit('stuck-rollout');
    if (found.kind !== 'challenge') throw new Error('not a challenge');
    const challenge = found.challenge;
    const symptom = challenge.symptom();
    expect(symptom.outcome.code).toBe('timeout');
    expect(symptom.facts).toMatchObject({ probeStatus: 404, waitedS: 120, probeFailures: 11, newReady: 0 });

    const solved = Object.fromEntries(challenge.fixes.map((fix) => [fix.id, challenge.attempt(fix.id).solved]));
    expect(solved).toEqual({ 'longer-timeout': false, 'initial-delay': false, 'remove-probe': false, 'rollout-undo': false, 'probe-path': true });
    expect(challenge.attempt('longer-timeout').trace.outcome.code).toBe('progress-deadline');
    expect(challenge.attempt('remove-probe').trace.outcome.code).toBe('unguarded');
    expect(challenge.attempt('rollout-undo').trace.facts?.servingSha).toBe('4c81d02');

    const output = (id: string) => String(challenge.diagnostics.find((diagnostic) => diagnostic.id === id)?.run());
    expect(output('rollout-status')).toContain('error: timed out waiting for the condition');
    expect(output('describe')).toContain('Readiness probe failed: HTTP probe failed with statuscode: 404');
    expect(output('describe')).toContain('7s (x11 over 100s)');
    expect(output('get-pods')).toMatch(/checkout-api-79b5d6c8f4-h7tmz\s+0\/1\s+Running\s+0/);
    expect(output('curl-old-new')).toMatch(/4c81d02[\s\S]*\n200\n[\s\S]*9f2c1e7[\s\S]*\n404\n/);
  });
});
