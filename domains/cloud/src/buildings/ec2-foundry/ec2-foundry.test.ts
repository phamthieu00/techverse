import { describe, expect, test } from 'vitest';
import type { UnitContent } from '@techverse/domain-contracts';
import type { LabConfig, LabDefinition } from '@techverse/lab-engine';
import { MIN_GRACE } from './fleet-lab';
import { architectureError, AMIS, classifyUserData, GOOD_USER_DATA, healthyAt, instanceType, judgeHealth, resolveCredentials } from './foundry';
import { content } from './index';

const ID = 'cloud.ec2-foundry';

function unit(name: string): UnitContent {
  const found = content.units[`${ID}.${name}`];
  if (!found) throw new Error(`missing unit ${name}`);
  return found;
}

function run(definition: LabDefinition, config: LabConfig) {
  const defaults = Object.fromEntries(definition.params.map((param) => [param.id, param.default])) as LabConfig;
  const merged = { ...defaults, ...config };
  const trace = definition.simulate(merged);
  return { trace, checks: Object.fromEntries(definition.evaluate(trace, merged).map((check) => [check.id, check.passed])) };
}

describe('the EC2 model', () => {
  test('architectures must match', () => {
    expect(architectureError(instanceType('m7i.large'), AMIS.x86_64)).toBeUndefined();
    expect(architectureError(instanceType('m7i.large'), AMIS.arm64)).toContain("The architecture 'x86_64' of the specified instance type does not match the architecture 'arm64'");
  });

  test('cloud-init only acts on #! and #cloud-config', () => {
    expect(classifyUserData(GOOD_USER_DATA)).toBe('x-shellscript');
    expect(classifyUserData('#cloud-config\npackages: [docker]\n')).toBe('cloud-config');
    expect(classifyUserData(`# header\n${GOOD_USER_DATA}`)).toBe('x-not-multipart');
    expect(classifyUserData(`\n${GOOD_USER_DATA}`)).toBe('x-not-multipart');
  });

  test('IMDS: tokens, hop limits and the IMDSv1 fallback', () => {
    const required = (hopLimit: number) => ({ httpTokens: 'required' as const, hopLimit });
    const optional = (hopLimit: number) => ({ httpTokens: 'optional' as const, hopLimit });
    expect(resolveCredentials(required(2), 'r', 'sdk', 2)).toEqual({ token: 'received', via: 'v2', status: 200 });
    expect(resolveCredentials(required(1), 'r', 'sdk', 2)).toEqual({ token: 'dropped', via: 'denied', status: 401 });
    expect(resolveCredentials(required(1), 'r', 'sdk', 1).via).toBe('v2');
    expect(resolveCredentials(optional(1), 'r', 'sdk', 2)).toEqual({ token: 'dropped', via: 'v1', status: 200 });
    expect(resolveCredentials(required(2), 'r', 'curl', 1).status).toBe(401);
    expect(resolveCredentials(required(2), undefined, 'sdk', 2).status).toBe(404);
  });

  test('health: the grace period must outlast the first healthy verdict', () => {
    expect(healthyAt(180)).toBe(210);
    expect(healthyAt(181)).toBe(225);
    expect(judgeHealth(180, 300, 'ELB')).toEqual({ healthyAt: 210 });
    expect(judgeHealth(180, 60, 'ELB')).toEqual({ replacedAt: 60 });
    expect(judgeHealth(undefined, 300, 'ELB')).toEqual({ replacedAt: 300 });
    expect(judgeHealth(undefined, 60, 'EC2')).toEqual({});
  });
});

describe('boot-to-credentials visualization', () => {
  test('three scenarios, three endings', () => {
    const viz = unit('boot-to-credentials');
    if (viz.kind !== 'visualization') throw new Error('not a visualization');
    const outcomes = Object.fromEntries(viz.scenarios.map((scenario) => [scenario.id, scenario.build().outcome.code]));
    expect(outcomes).toEqual({ 'imdsv2-credentials': 'v2', 'hop-limit-1': 'denied', 'spot-interruption': 'replaced' });
  });
});

describe('healthy fleet lab', () => {
  const found = unit('healthy-fleet');
  if (found.kind !== 'lab') throw new Error('not a lab');
  const lab = found.lab;
  const passing = { ami: 'x86_64', instanceType: 't3.medium', httpTokens: 'required', hopLimit: 2, profile: true, healthCheck: 'ELB', grace: 300 };

  test('the defaults fail: too little memory, IMDSv1 on, no self-healing', () => {
    const { trace, checks } = run(lab, {});
    expect(checks).toEqual({ launch: true, memory: false, credentials: true, 'imdsv2-only': false, 'in-service': false, 'self-heal': false });
    expect(trace.facts?.credentials).toBe('v1');
    expect(trace.outcome.ok).toBe(false);
  });

  test('a matching AMI, enough memory, IMDSv2 with hop limit 2 and ELB checks pass', () => {
    const { trace, checks } = run(lab, passing);
    expect(Object.values(checks).every(Boolean)).toBe(true);
    expect(trace.outcome.ok).toBe(true);
    expect(trace.facts?.healthyAt).toBe(210);
    expect(run(lab, { ...passing, ami: 'arm64', instanceType: 'c7g.large' }).trace.outcome.ok).toBe(true);
    expect(run(lab, { ...passing, grace: MIN_GRACE }).trace.outcome.ok).toBe(true);
  });

  test('an arm64 AMI on an Intel type never launches', () => {
    const { checks, trace } = run(lab, { ...passing, ami: 'arm64' });
    expect(checks.launch).toBe(false);
    expect(trace.outcome.code).toBe('launch-failed');
    expect(Object.values(checks).some(Boolean)).toBe(false);
  });

  test('requiring tokens with hop limit 1 locks the container out', () => {
    const { checks, trace } = run(lab, { ...passing, hopLimit: 1 });
    expect(trace.facts?.credentials).toBe('denied');
    expect(checks).toMatchObject({ credentials: false, 'in-service': false });
  });

  test('no instance profile means 404 and no app', () => {
    expect(run(lab, { ...passing, profile: false }).trace.facts?.credentials).toBe('no-profile');
  });

  test('a grace period shorter than the warm-up makes the group churn', () => {
    const { trace, checks } = run(lab, { ...passing, grace: MIN_GRACE - 15 });
    expect(trace.facts?.replacedAt).toBe(MIN_GRACE - 15);
    expect(checks['in-service']).toBe(false);
  });

  test('EC2 health checks keep a healthy instance but cannot heal it', () => {
    const { checks } = run(lab, { ...passing, healthCheck: 'EC2', grace: 0 });
    expect(checks).toMatchObject({ 'in-service': true, 'self-heal': false });
  });
});

describe('silent user data challenge', () => {
  const found = unit('silent-user-data');
  if (found.kind !== 'challenge') throw new Error('not a challenge');
  const challenge = found.challenge;
  const output = (id: string) => String(challenge.diagnostics.find((diagnostic) => diagnostic.id === id)?.run());

  test('the symptom: replaced at the end of the grace period', () => {
    expect(challenge.symptom().facts).toEqual({ userData: 'x-not-multipart', appRunning: false, healthy: false, replaced: true });
  });

  test('only putting the shebang first solves it', () => {
    const solved = Object.fromEntries(challenge.fixes.map((fix) => [fix.id, challenge.attempt(fix.id).solved]));
    expect(solved).toEqual({ 'grace-900': false, 'bigger-type': false, 'ec2-checks': false, 'stop-start': false, 'shebang-first': true });
    expect(challenge.attempt('ec2-checks').trace.facts).toMatchObject({ replaced: false, healthy: false });
    expect(challenge.attempt('shebang-first').trace.facts).toMatchObject({ userData: 'x-shellscript', appRunning: true, healthy: true });
  });

  test('diagnostics are computed from the broken group', () => {
    expect(output('activities')).toContain('in response to an ELB system health check failure');
    expect(output('activities')).toContain('2026-12-23T08:15:00Z');
    expect(output('user-data').split('\n')[0]).toBe('# orders-app bootstrap - managed by terraform (modules/orders-asg)$');
    expect(output('cloud-init-status')).toContain('status: done');
    expect(output('cloud-init-log')).toContain('Unhandled non-multipart (text/x-not-multipart) userdata');
    expect(output('docker')).toBe('sudo: docker: command not found');
    expect(output('healthz')).toContain('Failed to connect to localhost port 8080');
  });
});
