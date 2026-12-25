import type { UnitContent } from '@techverse/domain-contracts';
import { defaultLabConfig, type LabConfig } from '@techverse/lab-engine';
import { describe, expect, test } from 'vitest';
import { content } from './index';
import { replayNight, runnerAfter } from './runner-challenge';
import { PRIVILEGED, SOCKET, WALLED } from './wall-scenarios';
import { exposesRuntime, findings, HARDENED, ownsHost, plain, uidOutside, violations } from './workloads';

function unit(name: string): UnitContent {
  const found = content.units[`hacking.root-stairs.${name}`];
  if (!found) throw new Error(`missing unit ${name}`);
  return found;
}

describe('the audit', () => {
  test('a runtime socket counts whatever the flag, and inside a parent directory too', () => {
    for (const path of ['/var/run/docker.sock', '/run/docker.sock', '/var/run', '/run/', '/run/containerd', '/']) {
      for (const readOnly of [true, false]) expect([path, exposesRuntime({ path, readOnly })]).toEqual([path, true]);
    }
    expect(exposesRuntime({ path: '/var/log', readOnly: true })).toBe(false);
    expect(exposesRuntime({ path: '/runner', readOnly: false })).toBe(false);
  });

  test('who owns the host', () => {
    expect([WALLED, PRIVILEGED, SOCKET].map(ownsHost)).toEqual([false, true, true]);
    expect(findings(WALLED)).toEqual([]);
    expect(ownsHost(plain('a', 'b', { mounts: [{ path: '/etc/kubernetes', readOnly: true }] }))).toBe(true);
    expect(ownsHost(plain('a', 'b', { mounts: [{ path: '/var/log', readOnly: true }] }))).toBe(false);
  });

  test('a user namespace disarms capabilities but not a socket', () => {
    expect(ownsHost(plain('a', 'b', { capAdd: ['SYS_ADMIN'] }))).toBe(true);
    expect(ownsHost(plain('a', 'b', { capAdd: ['SYS_ADMIN'], ownUsers: true }))).toBe(false);
    expect(ownsHost({ ...SOCKET, ownUsers: true })).toBe(true);
    expect(uidOutside(plain('a', 'b'))).toBe(0);
    expect(uidOutside(plain('a', 'b', { ownUsers: true }))).toBeGreaterThanOrEqual(65536);
  });

  test('Pod Security Standards', () => {
    const image = plain('shop', 'old', { ...HARDENED, runAsRoot: true });
    expect(violations(image, 'baseline')).toEqual([]);
    expect(violations(image, 'restricted')).toEqual(['runAsNonRoot != true']);
    expect(violations({ ...image, ownUsers: true }, 'restricted')).toEqual([]);
    expect(violations(PRIVILEGED, 'baseline')).toEqual(['privileged', 'seccompProfile']);
    expect(violations(PRIVILEGED, 'privileged')).toEqual([]);
  });
});

test('three containers', () => {
  const viz = unit('three-containers');
  if (viz.kind !== 'visualization') throw new Error('not a visualization');
  const results = viz.scenarios.map((scenario) => {
    const trace = scenario.build();
    expect(trace.steps.length).toBeGreaterThanOrEqual(6);
    expect(trace.steps.length).toBeLessThanOrEqual(14);
    return [scenario.id, trace.outcome.ok, trace.outcome.code];
  });
  expect(results).toEqual([
    ['standing', true, 'contained'],
    ['privileged', false, 'host-lost'],
    ['socket', false, 'host-lost'],
  ]);
});

describe('rules at the door', () => {
  const found = unit('rules-at-the-door');
  if (found.kind !== 'lab') throw new Error('not a lab');
  const { lab } = found;
  const solution: LabConfig = { level: 'baseline', mode: 'enforce', ownUsers: true, agent: 'named', build: 'rootless' };
  const failed = (config: Partial<LabConfig>) => {
    const merged = { ...defaultLabConfig(lab), ...config } as LabConfig;
    const trace = lab.simulate(merged);
    const checks = lab.evaluate(trace, merged);
    expect(checks.every((check) => check.passed)).toBe(trace.outcome.ok);
    return checks.filter((check) => !check.passed).map((check) => check.id);
  };

  test('the default gives way, the solutions hold', () => {
    expect(failed({})).toEqual(['shop-token', 'escape', 'agent-token', 'build']);
    expect(failed(solution)).toEqual([]);
    expect(failed({ ...solution, level: 'restricted', build: 'remote' })).toEqual([]);
  });

  test('every part is needed', () => {
    expect(failed({ ...solution, level: 'privileged' })).toEqual(['shop-token']);
    expect(failed({ ...solution, level: 'restricted', mode: 'warn' })).toEqual(['shop-token']);
    expect(failed({ ...solution, ownUsers: false })).toEqual(['escape']);
    expect(failed({ ...solution, agent: 'open' })).toEqual(['agent-token']);
    for (const build of ['socket', 'socket-ro', 'privileged']) expect(failed({ ...solution, build })).toEqual(['build']);
  });

  test('the strictest rules stop honest work', () => {
    expect(failed({ ...solution, level: 'restricted', ownUsers: false })).toEqual(['shop-runs', 'escape']);
    expect(failed({ ...solution, agent: 'none' })).toEqual(['logs']);
  });
});

describe('the uninvited container', () => {
  const found = unit('uninvited-container');
  if (found.kind !== 'challenge') throw new Error('not a challenge');
  const { challenge } = found;

  test('only a builder without the socket solves it', () => {
    const outcomes = Object.fromEntries(challenge.fixes.map((fix) => [fix.id, challenge.attempt(fix.id).trace.outcome.code]));
    expect(outcomes).toEqual({ 'delete-image': 'host-lost', 'harden-job': 'host-lost', 'get-only': 'builds-broken', 'approve-forks': 'host-lost', 'own-builder': 'separated' });
    expect(replayNight(runnerAfter('approve-forks')).entry).toBe('dependency');
    expect(replayNight(runnerAfter('delete-image')).started?.image).not.toBe(replayNight(runnerAfter()).started?.image);
  });

  test('diagnostics show the clues', () => {
    const output = (id: string) => String(challenge.diagnostics.find((diagnostic) => diagnostic.id === id)?.run());
    expect(output('running')).toContain('/var/run/docker.sock:ro');
    expect(output('running')).toMatch(/cache-warm\s+\S+\s+true/);
    expect(output('audit')).not.toContain('FAIL');
    expect(output('daemon')).toMatch(/POST \/containers\/create\S+\s+job-4471/);
    expect(output('history')).toContain('bot/update-test-utils');
  });
});
