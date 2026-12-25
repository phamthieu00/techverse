import { describe, expect, test } from 'vitest';
import type { LabDefinition } from '@techverse/lab-engine';
import { NODE_A, NODE_B, NODE_C, outerBytes, OVERHEAD, programmedFdb } from './overlay';
import { overlayLab } from './overlay-lab';
import { deliveredScenario, staleScenario, tooBigScenario } from './overlay-scenarios';
import { clusterFor, passes, smallTalkOnly } from './small-talk-only';

function run(definition: LabDefinition, config: Record<string, unknown>) {
  const defaults = Object.fromEntries(definition.params.map((param) => [param.id, param.default]));
  const merged = { ...defaults, ...config } as Parameters<LabDefinition['simulate']>[0];
  const trace = definition.simulate(merged);
  const checks = Object.fromEntries(definition.evaluate(trace, merged).map((check) => [check.id, check.passed]));
  return { trace, checks, passed: Object.values(checks).every(Boolean) };
}

const PASSING = { mode: 'cross-subnet', podMtu: 1450, port: '4789', entries: 'programmed', masquerade: 'outside' };

describe('overlay networks', () => {
  test('VXLAN over IPv4 costs 50 bytes, and the agent writes one entry per other host', () => {
    expect(OVERHEAD).toBe(50);
    expect(outerBytes(1450)).toBe(1500);
    expect(programmedFdb(NODE_A, [NODE_A, NODE_B, NODE_C]).map((entry) => entry.dst)).toEqual([NODE_B.ip, NODE_C.ip]);
  });

  test('visualization outcomes', () => {
    expect(deliveredScenario()).toMatchObject({ outcome: { ok: true, code: 'delivered' }, facts: { outer: 134 } });
    expect(staleScenario()).toMatchObject({ outcome: { ok: false, code: 'stale-entry' }, facts: { reached: false } });
    expect(tooBigScenario()).toMatchObject({ outcome: { ok: true, code: 'path-mtu' }, facts: { device: 1450, outer: 1500, tooBig: 1550 } });
  });

  test('lab: the defaults fail, both designs with a tunnel across subnets pass', () => {
    expect(run(overlayLab, {}).passed).toBe(false);
    expect(run(overlayLab, PASSING).passed).toBe(true);
    expect(run(overlayLab, PASSING).trace.outcome.ok).toBe(true);
    expect(run(overlayLab, { ...PASSING, mode: 'vxlan' }).passed).toBe(true);
  });

  test('lab: each shortcut fails for its own reason', () => {
    const only = (config: Record<string, unknown>) => Object.entries(run(overlayLab, { ...PASSING, ...config }).checks).filter(([, passed]) => !passed).map(([id]) => id);
    expect(only({ mode: 'routed' })).toEqual(['far']);
    expect(only({ podMtu: 1500 })).toEqual(['far']);
    expect(only({ podMtu: 1500, mode: 'vxlan' })).toEqual(['near', 'far']);
    expect(only({ podMtu: 1280 })).toEqual(['size']);
    expect(only({ port: '8472' })).toEqual(['far']);
    expect(only({ entries: 'multicast' })).toEqual(['far', 'quiet']);
    expect(only({ entries: 'flood-list' })).toEqual(['quiet']);
    expect(only({ masquerade: 'all' })).toEqual(['identity']);
  });

  test('challenge: only a pod MTU that leaves room for the tunnel lets reports through', () => {
    expect(passes(clusterFor(), NODE_B, 8950)).toBe(true);
    expect(Object.fromEntries(smallTalkOnly.fixes.map((fix) => [fix.id, smallTalkOnly.attempt(fix.id).solved]))).toEqual({ icmp: false, 'pods-1500': false, offload: false, 'pods-1450': true, clamp: false });
    const output = (id: string) => String(smallTalkOnly.diagnostics.find((item) => item.id === id)?.run());
    expect(output('ping')).toMatch(/# 1450 bytes with headers\n1430 bytes from/);
    expect(output('ping')).toMatch(/# 1451 bytes with headers\n1 packets transmitted, 0 received/);
    const [sender = '', receiver = ''] = output('tcpdump').split('\n\n').reverse();
    expect(sender.match(/length 8910/g)).toHaveLength(3);
    expect(receiver).not.toContain('length 8910');
    expect(output('nstat')).toContain('IcmpInDestUnreachs              0');
  });
});
