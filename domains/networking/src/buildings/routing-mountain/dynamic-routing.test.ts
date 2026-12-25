import { describe, expect, test } from 'vitest';
import type { LabDefinition } from '@techverse/lab-engine';
import { converge, covers, forward, matches, prefix6, validate } from './bgp';
import { dualHomedLab } from './dual-homed-lab';
import { expensiveExit } from './expensive-exit';
import { internet, measure, ROAS, SOUND_POLICY } from './internet';
import { MAP, nextHop, spf, without } from './ospf';
import { egressScenario, hijackScenario, ospfScenario } from './protocol-scenarios';

function run(definition: LabDefinition, config: Record<string, unknown>) {
  const defaults = Object.fromEntries(definition.params.map((param) => [param.id, param.default]));
  const merged = { ...defaults, ...config } as Parameters<LabDefinition['simulate']>[0];
  const trace = definition.simulate(merged);
  const checks = Object.fromEntries(definition.evaluate(trace, merged).map((check) => [check.id, check.passed]));
  return { trace, checks, passed: Object.values(checks).every(Boolean) };
}

const PASSING = { localPrefA: 200, localPrefB: 100, nextHopSelf: true, exportFilter: 'own', announce: 'both', prependB: 2 };

describe('dynamic routing', () => {
  test('prefix arithmetic and origin validation', () => {
    expect(covers(prefix6('2001:db8:a000::/36'), prefix6('2001:db8:ac00::/38'))).toBe(true);
    expect(covers(prefix6('2001:db8:a000::/36'), prefix6('2001:db8:4000::/36'))).toBe(false);
    expect(matches(prefix6('2001:db8:a000::/38'), '2001:db8:a123::10')).toBe(true);
    expect(matches(prefix6('2001:db8:a400::/38'), '2001:db8:a123::10')).toBe(false);
    expect(validate(ROAS, '2001:db8:a000::/36', 64508)).toBe('valid');
    expect(validate(ROAS, '2001:db8:a000::/38', 64508)).toBe('invalid');
    expect(validate(ROAS, '2001:db8:a000::/36', 64511)).toBe('invalid');
    expect(validate(ROAS, '2001:db8:6000::/36', 64506)).toBe('not found');
  });

  test('OSPF: shortest paths before and after the failure', () => {
    expect(spf(MAP, 'r1').r4).toEqual({ cost: 20, path: ['r1', 'r2', 'r4'] });
    expect(nextHop(MAP, 'r3', 'r4')).toBe('r2');
    expect(spf(without(MAP, 'r2', 'r4'), 'r1').r4).toEqual({ cost: 110, path: ['r1', 'r3', 'r4'] });
  });

  test('a customer path is never used as transit between providers unless the shop leaks', () => {
    expect(measure(internet(SOUND_POLICY)).transit).toEqual([]);
    expect(measure(internet({ ...SOUND_POLICY, exportFilter: 'none' })).transit.length).toBeGreaterThan(0);
    const world = internet(SOUND_POLICY);
    expect(forward(world, converge(world), 'campus', '2001:db8:6001::7').hops).toEqual(['campus', 'meridian', 'backbone', 'northline', 'metro']);
  });

  test('visualization outcomes', () => {
    expect(ospfScenario().facts).toEqual({ during: 'black-hole', mixed: 'loop', costBefore: 20, costAfter: 110 });
    expect(egressScenario().facts).toEqual({ normal: 'edge2 edge1 northline backbone partner', backup: 'edge1 edge2 meridian backbone partner' });
    const hijack = hijackScenario();
    expect(hijack.outcome).toMatchObject({ ok: false, code: 'hijacked' });
    expect(hijack.facts).toEqual({ lost: 2, rpki: 'invalid' });
  });

  test('lab: the defaults fail, the sound policy passes', () => {
    expect(run(dualHomedLab, {}).checks).toEqual({ outbound: false, inbound: false, 'no-transit': true, valid: true, failover: false });
    expect(run(dualHomedLab, PASSING).passed).toBe(true);
  });

  test('lab: each tempting shortcut fails for its own reason', () => {
    // Without next-hop-self edge2 cannot use the preferred route, whatever its local preference.
    expect(run(dualHomedLab, { ...PASSING, nextHopSelf: false }).checks).toMatchObject({ outbound: false, failover: false });
    // Two equal maxima are no preference at all.
    expect(run(dualHomedLab, { ...PASSING, localPrefA: 400, localPrefB: 400 }).checks.outbound).toBe(false);
    expect(run(dualHomedLab, { ...PASSING, exportFilter: 'none' }).checks['no-transit']).toBe(false);
    expect(run(dualHomedLab, { ...PASSING, prependB: 0 }).checks.inbound).toBe(false);
    expect(run(dualHomedLab, { ...PASSING, announce: 'a-only' }).checks).toMatchObject({ inbound: true, failover: false });
    expect(run(dualHomedLab, { ...PASSING, announce: 'split', prependB: 0 }).checks).toMatchObject({ inbound: false, valid: false });
  });

  test('challenge: only origin validation fixes the exit and keeps the backup', () => {
    expect(expensiveExit.symptom().outcome).toMatchObject({ ok: false, code: 'wrong-exit' });
    expect(Object.fromEntries(expensiveExit.fixes.map((fix) => [fix.id, expensiveExit.attempt(fix.id).trace.outcome.code]))).toEqual({
      'local-pref': 'wrong-exit',
      'static-route': 'wrong-exit',
      prepend: 'wrong-exit',
      'shut-meridian': 'no-backup',
      rov: 'right-exit',
    });
    expect(expensiveExit.hints).toHaveLength(3);
    const output = (id: string) => String(expensiveExit.diagnostics.find((item) => item.id === id)?.run());
    expect(output('route-get')).toContain('2001:db8:a000::/38 via 2001:db8:4000::2 dev core0');
    expect(output('longer')).toMatch(/^I\*> {2}2001:db8:ac00::\/38/m);
    expect(output('bgp-36')).toContain('localpref 200, valid, internal, best, rpki validation-state: valid');
    expect(output('mtr')).toContain('AS64505');
  });
});
