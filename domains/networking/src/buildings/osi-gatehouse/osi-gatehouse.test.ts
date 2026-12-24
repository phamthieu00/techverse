import { describe, expect, test } from 'vitest';
import type { LabDefinition } from '@techverse/lab-engine';
import type { UnitContent } from '@techverse/domain-contracts';
import { content } from './index';
import { fragment, transfer } from './path';
import { PMTUD_PATH } from './scenarios';

const ID = 'networking.osi-gatehouse';

function unit(name: string): UnitContent {
  const found = content.units[`${ID}.${name}`];
  if (!found) throw new Error(`missing unit ${name}`);
  return found;
}

function run(definition: LabDefinition, config: Record<string, unknown>) {
  const defaults = Object.fromEntries(definition.params.map((param) => [param.id, param.default]));
  const merged = { ...defaults, ...config } as Parameters<LabDefinition['simulate']>[0];
  const trace = definition.simulate(merged);
  const checks = Object.fromEntries(definition.evaluate(trace, merged).map((check) => [check.id, check.passed]));
  return { trace, checks, passed: Object.values(checks).every(Boolean) };
}

describe('osi gatehouse', () => {
  test('fragmentation follows the 8-byte offset rule', () => {
    expect(fragment(1500, 1420)).toEqual([
      { total: 1420, payload: 1400, offset: 0, more: true },
      { total: 100, payload: 80, offset: 175, more: false },
    ]);
    expect(fragment(1500, 576).map((piece) => piece.payload)).toEqual([552, 552, 376]);
    expect(fragment(1400, 1420)).toHaveLength(1);
  });

  test('the model: PMTUD recovers, filtered ICMP stalls, clamping avoids ICMP entirely', () => {
    const working = transfer(PMTUD_PATH, 10_000_000);
    expect(working).toMatchObject({ status: 'complete', firstPacket: 1500, lastPacket: 1420, pmtu: 1420, icmpSent: 1, icmpDropped: 0 });

    const blackHole = transfer({ ...PMTUD_PATH, serverAcceptsFragNeeded: false }, 10_000_000);
    expect(blackHole.status).toBe('stalled');
    expect(blackHole.pmtu).toBe(1500);
    expect(blackHole.icmpDropped).toBe(blackHole.icmpSent);
    expect(blackHole.retransmissions).toBeGreaterThan(5);

    const clamped = transfer({ ...PMTUD_PATH, serverAcceptsFragNeeded: false, mssClamp: true }, 10_000_000);
    expect(clamped).toMatchObject({ status: 'complete', mss: 1380, firstPacket: 1420, icmpSent: 0 });

    const small = transfer({ ...PMTUD_PATH, serverAcceptsFragNeeded: false }, 230);
    expect(small.status).toBe('complete');
  });

  test('every visualization scenario succeeds', () => {
    const viz = unit('encapsulation-walk');
    if (viz.kind !== 'visualization') throw new Error('not a visualization');
    const codes = Object.fromEntries(viz.scenarios.map((scenario) => {
      const trace = scenario.build();
      expect(trace.outcome.ok, `${scenario.id}: ${trace.outcome.summary.en}`).toBe(true);
      return [scenario.id, trace.outcome.code];
    }));
    expect(codes).toEqual({ encapsulation: 'delivered', fragmentation: 'reassembled', pmtud: 'complete' });
  });

  test('tunnel lab: the defaults fail, and only a right-sized tunnel that does not depend on lost ICMP passes', () => {
    const found = unit('tunnel-mtu-lab');
    if (found.kind !== 'lab') throw new Error('not a lab');
    const lab = found.lab;

    // Defaults: a 1500-byte WireGuard tunnel. The download completes, but only because the underlay fragments.
    const defaults = run(lab, {});
    expect(defaults.checks).toEqual({ download: true, 'outer-fits': false, 'ipv6-minimum': true });
    expect(defaults.passed).toBe(false);

    // Right size, but the ICMP is still dropped: a black hole.
    expect(run(lab, { tunnelMtu: 1440 }).checks).toEqual({ download: false, 'outer-fits': true, 'ipv6-minimum': true });

    // Either repair makes it pass.
    expect(run(lab, { tunnelMtu: 1440, mssClamp: true }).passed).toBe(true);
    expect(run(lab, { tunnelMtu: 1420, acceptIcmp: true }).passed).toBe(true);
    expect(run(lab, { encap: 'gre', tunnelMtu: 1476, mssClamp: true }).passed).toBe(true);
    expect(run(lab, { encap: 'vxlan', tunnelMtu: 1450, acceptIcmp: true }).passed).toBe(true);

    // PPPoE leaves 8 bytes less.
    expect(run(lab, { underlay: '1492', tunnelMtu: 1440, mssClamp: true }).checks['outer-fits']).toBe(false);
    expect(run(lab, { underlay: '1492', tunnelMtu: 1432, mssClamp: true }).passed).toBe(true);

    // Too small for IPv6.
    expect(run(lab, { tunnelMtu: 1200, mssClamp: true }).checks).toEqual({ download: true, 'outer-fits': true, 'ipv6-minimum': false });
  });

  test('the stalled clone: only accepting fragmentation-needed fixes it', () => {
    const found = unit('the-stalled-clone');
    if (found.kind !== 'challenge') throw new Error('not a challenge');
    const challenge = found.challenge;
    expect(challenge.symptom().facts).toMatchObject({ status: 'stalled', pmtu: 1500 });
    expect(challenge.diagnostics.length).toBeGreaterThanOrEqual(4);
    expect(challenge.diagnostics.length).toBeLessThanOrEqual(7);
    expect(challenge.hints).toHaveLength(3);

    const solved = Object.fromEntries(challenge.fixes.map((fix) => [fix.id, challenge.attempt(fix.id).solved]));
    expect(solved).toEqual({ 'restart-gitea': false, 'raise-tunnel-mtu': false, 'allow-echo': false, 'laptop-no-pmtu': false, 'accept-frag-needed': true });
    expect(challenge.attempt('accept-frag-needed').trace.facts).toMatchObject({ status: 'complete', pmtu: 1420, lastPacket: 1420 });
    expect(challenge.attempt('raise-tunnel-mtu').trace.facts).toMatchObject({ status: 'stalled', outerFragmented: true, icmpSent: 0 });

    const output = (id: string) => String(challenge.diagnostics.find((diagnostic) => diagnostic.id === id)?.run());
    expect(output('curl-health')).toContain('200 17');
    expect(output('curl-archive')).toContain('curl: (28) Operation timed out after 30000 milliseconds with 0 bytes received');
    expect(output('ping-df')).toContain('Frag needed and DF set (mtu = 1420)');
    expect(output('wg0')).toContain('mtu 1420');
    expect(output('route-cache')).not.toContain('mtu');
    expect(output('tcpdump')).toContain('unreachable - need to frag (mtu 1420)');
    expect(output('tcpdump')).toMatch(/Flags \[\.\], seq 1:1461, ack 121, win 509, length 1460/);
    const iptables = output('iptables');
    expect(iptables).toMatch(/^1\s+[1-9]\d*\s+\S+\s+DROP\s+icmp/m);
    expect(iptables).toMatch(/^2\s+\d+\s+\S+\s+ACCEPT\s+all .*ctstate RELATED,ESTABLISHED/m);
  });
});
