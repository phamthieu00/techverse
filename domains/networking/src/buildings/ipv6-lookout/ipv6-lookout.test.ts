import { describe, expect, test } from 'vitest';
import type { LabDefinition } from '@techverse/lab-engine';
import { halfTheInternet, VISITORS, visit, worldFor } from './half-the-internet';
import { eui64, formatIp6, fromNat64, opaqueId, parseIp6, solicitedNode, toNat64, withInterfaceId } from './ipv6';
import { lanLab } from './lan-lab';
import { joinScenario, nat64Scenario, tooBigScenario } from './scenarios';

function run(definition: LabDefinition, config: Record<string, unknown>) {
  const defaults = Object.fromEntries(definition.params.map((param) => [param.id, param.default]));
  const merged = { ...defaults, ...config } as Parameters<LabDefinition['simulate']>[0];
  const trace = definition.simulate(merged);
  const failed = definition.evaluate(trace, merged).filter((check) => !check.passed).map((check) => check.id);
  return { trace, failed };
}

const PASSING = { prefix: '64', addresses: 'slaac', dns: 'rdnss', ids: 'temporary', firewall: 'stateful', v4: 'dns64' };

const canonical = (text: string) => {
  const ip = parseIp6(text);
  return ip && formatIp6(ip);
};

describe('IPv6 addresses', () => {
  test.each([
    ['2001:0DB8:4100:0010:0000:0000:0000:0053', '2001:db8:4100:10::53'],
    ['2001:db8:0:0:1:0:0:1', '2001:db8::1:0:0:1'],
    ['2001:db8:0:1:1:1:1:1', '2001:db8:0:1:1:1:1:1'],
    ['::', '::'],
    ['::1', '::1'],
    ['2001:db8::', '2001:db8::'],
  ])('%s is written %s (RFC 5952)', (input, output) => {
    expect(canonical(input)).toBe(output);
  });

  test.each(['', '1::2::3', '1:2:3', '12345::', '1:2:3:4:5:6:7:8:9', 'g::', '1:2:3:4:5:6:7::8', ':1:2:3:4:5:6:7'])('%j is not an address', (input) => {
    expect(parseIp6(input)).toBeNull();
  });

  test('derived addresses', () => {
    expect(withInterfaceId('fe80::', eui64('52:54:00:9c:1e:27'))).toBe('fe80::5054:ff:fe9c:1e27');
    expect(solicitedNode('2001:db8:10::80')).toBe('ff02::1:ff00:80');
    expect(toNat64('198.51.100.7')).toBe('64:ff9b::c633:6407');
    expect(fromNat64('64:ff9b::c633:6407')).toBe('198.51.100.7');
    expect(fromNat64('2001:db8::1')).toBeNull();
    expect(opaqueId('a')).toEqual(opaqueId('a'));
    expect(opaqueId('a')).not.toEqual(opaqueId('b'));
  });
});

describe('ipv6-lookout', () => {
  test('visualization outcomes', () => {
    expect(joinScenario().outcome.ok).toBe(true);
    expect(nat64Scenario().outcome.ok).toBe(true);
    expect(tooBigScenario().outcome).toMatchObject({ ok: false, code: 'black-hole' });
  });

  test('lab: IPv4 habits fail, SLAAC with or without DHCPv6 passes', () => {
    const habits = run(lanLab, {});
    expect(habits.failed).toEqual(['addresses', 'dns', 'bank', 'upload', 'privacy']);
    for (const addresses of ['slaac', 'both']) {
      const good = run(lanLab, { ...PASSING, addresses });
      expect(good.failed).toEqual([]);
      expect(good.trace.outcome.ok).toBe(true);
    }
  });

  test('lab: each shortcut fails for its own reason', () => {
    const failed = (config: Record<string, unknown>) => run(lanLab, { ...PASSING, ...config }).failed;
    expect(failed({ prefix: '56' })).toEqual(['addresses', 'bank', 'privacy']);
    expect(failed({ prefix: '72', addresses: 'both' })).toEqual(['addresses', 'bank', 'privacy']);
    expect(failed({ addresses: 'dhcpv6' })).toEqual(['addresses', 'bank', 'privacy']);
    expect(failed({ dns: 'dhcpv6' })).toEqual(['dns', 'bank']);
    expect(failed({ ids: 'stable' })).toEqual(['privacy']);
    expect(failed({ firewall: 'open' })).toEqual(['closed']);
    expect(failed({ firewall: 'echo-only' })).toEqual(['upload']);
    expect(failed({ v4: 'nat64' })).toEqual(['bank']);
  });

  test('challenge: the fault hits each kind of client differently', () => {
    const [browser, payments, partner] = VISITORS.map((visitor) => visit(visitor, worldFor()));
    expect(browser).toMatchObject({ family: 'IPv4', ms: 278 });
    expect(payments).toMatchObject({ family: null, ms: 2000 });
    expect(partner).toMatchObject({ family: null });
  });

  test('challenge: only the rule with neighbour discovery solves it', () => {
    expect(halfTheInternet.symptom().outcome.ok).toBe(false);
    expect(Object.fromEntries(halfTheInternet.fixes.map((fix) => [fix.id, halfTheInternet.attempt(fix.id).solved]))).toEqual({ ping: false, neighbours: true, static: false, errors: false, 'no-aaaa': false });
    const output = (id: string) => String(halfTheInternet.diagnostics.find((item) => item.id === id)?.run());
    expect(output('neigh')).toContain('2001:db8:10::80 FAILED');
    expect(output('capture').match(/neighbor solicitation/g)).toHaveLength(3);
    expect(output('capture')).not.toContain('advertisement');
    expect(output('curl')).toContain('No route to host');
  });
});
