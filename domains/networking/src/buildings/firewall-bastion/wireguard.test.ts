import { describe, expect, test } from 'vitest';
import type { LabDefinition } from '@techverse/lab-engine';
import { flows, silentBranch, worldFor } from './silent-branch';
import { tunnelLab } from './tunnel-lab';
import { tunnelScenario } from './tunnel-scenarios';
import { cryptokeyTable, outerSize, OVER_IPV4, OVER_IPV6, peerFor, prefixesOf } from './wireguard';

function run(definition: LabDefinition, config: Record<string, unknown>) {
  const defaults = Object.fromEntries(definition.params.map((param) => [param.id, param.default]));
  const merged = { ...defaults, ...config } as Parameters<LabDefinition['simulate']>[0];
  const trace = definition.simulate(merged);
  const checks = Object.fromEntries(definition.evaluate(trace, merged).map((check) => [check.id, check.passed]));
  return { trace, checks, passed: Object.values(checks).every(Boolean) };
}

const PASSING = { laptopAllowed: '10.8.0.1/32, 10.20.0.0/16', hubAllowed: '10.8.0.2/32', keepalive: 25, mtu: 1380, lanReturn: 'route' };

describe('wireguard', () => {
  test('a prefix belongs to the last peer that claims it, and lookups use the longest match', () => {
    const table = cryptokeyTable([{ id: 'a', allowedIps: ['10.30.0.0/16'] }, { id: 'b', allowedIps: ['10.30.0.0/16', '10.0.0.0/8'] }, { id: 'c', allowedIps: ['10.30.4.0/24'] }]);
    expect(prefixesOf(table, 'a')).toEqual([]);
    expect(peerFor(table, '10.30.1.1')?.peer).toBe('b');
    expect(peerFor(table, '10.30.4.20')?.peer).toBe('c');
    expect(peerFor(table, '192.0.2.1')).toBeNull();
  });

  test('overhead: 60 bytes over IPv4, 80 over IPv6, padding never exceeds the MTU', () => {
    expect([OVER_IPV4, OVER_IPV6]).toEqual([60, 80]);
    expect(outerSize(84, 1420)).toBe(96 + 60);
    expect(outerSize(1420, 1420)).toBe(1480);
  });

  test('visualization outcomes', () => {
    expect(tunnelScenario('ping').outcome).toMatchObject({ ok: true, code: 'delivered' });
    expect(tunnelScenario('roaming').outcome).toMatchObject({ ok: true, code: 'roamed' });
    expect(tunnelScenario('filtered').outcome).toMatchObject({ ok: false, code: 'unallowed-source' });
  });

  test('lab: the defaults fail, a least-privilege split tunnel passes', () => {
    expect(run(tunnelLab, {}).passed).toBe(false);
    const good = run(tunnelLab, PASSING);
    expect(good.checks).toEqual({ request: true, download: true, callback: true, battery: true, split: true, identity: true });
    expect(good.trace.outcome.ok).toBe(true);
  });

  test('lab: each shortcut fails for its own reason', () => {
    expect(run(tunnelLab, { ...PASSING, laptopAllowed: '0.0.0.0/0' }).checks).toMatchObject({ request: true, split: false });
    expect(run(tunnelLab, { ...PASSING, hubAllowed: '10.8.0.0/24' }).checks).toMatchObject({ request: true, identity: false });
    expect(run(tunnelLab, { ...PASSING, hubAllowed: '10.8.0.3/32' }).checks).toMatchObject({ request: false, identity: false });
    expect(run(tunnelLab, { ...PASSING, mtu: 1420 }).checks).toMatchObject({ request: true, download: false });
    expect(run(tunnelLab, { ...PASSING, mtu: 1200 }).checks.download).toBe(false);
    expect(run(tunnelLab, { ...PASSING, keepalive: 0 }).trace.facts?.callback).toBe('nat-closed');
    expect(run(tunnelLab, { ...PASSING, keepalive: 60 }).checks.callback).toBe(false);
    expect(run(tunnelLab, { ...PASSING, keepalive: 5 }).checks).toMatchObject({ callback: true, battery: false });
    expect(run(tunnelLab, { ...PASSING, lanReturn: 'masquerade' }).checks).toMatchObject({ request: true, callback: false });
    expect(run(tunnelLab, { ...PASSING, laptopAllowed: '10.20.0.0/33' }).trace.outcome.code).toBe('bad-config');
  });

  test('challenge: only the corrected warehouse entry connects both sites', () => {
    expect(flows(worldFor()).map((flow) => [flow.out, flow.in])).toEqual([['wrong-peer', 'source-refused'], ['no-route', 'source-refused']]);
    expect(Object.fromEntries(silentBranch.fixes.map((fix) => [fix.id, silentBranch.attempt(fix.id).trace.facts]))).toEqual({
      'restart-branch': { branch: false, warehouse: false },
      'static-route': { branch: false, warehouse: false },
      'readd-branch': { branch: true, warehouse: false },
      wide: { branch: false, warehouse: true },
      'correct-warehouse': { branch: true, warehouse: true },
    });
    const output = (id: string) => String(silentBranch.diagnostics.find((item) => item.id === id)?.run());
    expect(output('wg-show')).toContain('allowed ips: 10.8.0.10/32\n');
    expect(output('wg-show')).toContain('allowed ips: 10.8.0.20/32, 10.30.0.0/16\n');
    expect(output('dmesg')).toContain('Packet has unallowed src IP (10.30.4.20) from peer 7 (203.0.113.30:51820)');
    expect(output('captures')).toMatch(/branch-router# .*\n0 packets captured[\s\S]*warehouse-router# .*\n.*10\.20\.5\.40 > 10\.30\.4\.20/);
    expect(output('routes')).toContain('10.31.2.8 via 203.0.113.1 dev eth0');
  });
});
