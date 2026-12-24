import { describe, expect, test } from 'vitest';
import type { LabDefinition } from '@techverse/lab-engine';
import type { UnitContent } from '@techverse/domain-contracts';
import { content } from './index';
import { BROKEN, COMMAND_TIMES, simulate, stamp, worldFor } from './missed-commands';
import { FLEET, hashUnit, retryInterval, runFleet } from './retry';
import { playout } from './stream';

const ID = 'networking.udp-outpost';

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

describe('udp outpost', () => {
  test('every visualization scenario succeeds', () => {
    const viz = unit('datagram-journeys');
    if (viz.kind !== 'visualization') throw new Error('not a visualization');
    const codes = Object.fromEntries(
      viz.scenarios.map((scenario) => {
        const trace = scenario.build();
        expect(trace.outcome.ok, `${scenario.id}: ${trace.outcome.summary.en}`).toBe(true);
        return [scenario.id, trace.outcome.code];
      }),
    );
    expect(codes).toEqual({ probe: 'scanned', retry: 'exactly-once', jitter: 'played' });
  });

  test('the port probe: a reply is open, port unreachable is closed, silence is ambiguous', () => {
    const viz = unit('datagram-journeys');
    if (viz.kind !== 'visualization') throw new Error('not a visualization');
    const trace = viz.scenarios.find((scenario) => scenario.id === 'probe')?.build();
    expect(trace?.facts).toMatchObject({ open: 1, closed: 1, ambiguous: 2 });
    const report = trace?.steps.at(-1)?.state?.find((panel) => panel.id === 'nmap')?.rows;
    expect(report).toEqual([
      ['123/udp', 'open', 'ntp'],
      ['161/udp', 'open|filtered', 'snmp'],
      ['514/udp', 'open|filtered', 'syslog'],
      ['8125/udp', 'closed', 'unknown'],
    ]);
    // The ICMP error crosses the edge router's NAT back to the laptop.
    expect(trace?.steps.some((step) => step.kind === 'hop' && step.from === 'edge' && step.to === 'laptop' && step.packet?.tone === 'icmp')).toBe(true);
  });

  test('the jitter buffer: one lost, one reordered but in time, one too late', () => {
    const frames = playout();
    expect(frames.map((frame) => frame.fate)).toEqual(['played', 'played', 'played', 'lost', 'played', 'played', 'played', 'played', 'late', 'played']);
    const late = frames[8];
    expect(late && late.arrived !== null && late.arrived > late.playAt).toBe(true);
    // A deeper buffer saves the late frame; a lost frame stays lost.
    expect(playout(undefined, 80).filter((frame) => frame.fate !== 'played').map((frame) => frame.fate)).toEqual(['lost']);
  });

  test('the retry model is deterministic and jitter stays within half to all of the interval', () => {
    expect(hashUnit(1, 2, 3)).toBe(hashUnit(1, 2, 3));
    for (let kiosk = 0; kiosk < 50; kiosk += 1) {
      const value = retryInterval({ timeout: 200, attempts: 5, backoff: true, jitter: true, dedupe: true }, kiosk, 3);
      expect(value).toBeGreaterThanOrEqual(400);
      expect(value).toBeLessThanOrEqual(800);
    }
    expect(retryInterval({ timeout: 2000, attempts: 5, backoff: true, jitter: false, dedupe: true }, 0, 4)).toBe(FLEET.cap);
    expect(JSON.stringify(runFleet({ timeout: 200, attempts: 6, backoff: true, jitter: true, dedupe: true }))).toBe(JSON.stringify(runFleet({ timeout: 200, attempts: 6, backoff: true, jitter: true, dedupe: true })));
  });

  test('retry storm lab: the defaults fail every check, and only spread-out idempotent retries pass', () => {
    const found = unit('retry-storm-lab');
    if (found.kind !== 'lab') throw new Error('not a lab');
    const lab = found.lab;

    // 50 ms, 10 attempts, no backoff, no jitter, no request IDs: synchronized waves, overflow, double charges.
    const defaults = run(lab, {});
    expect(defaults.checks).toEqual({ confirmed: false, 'exactly-once': false, 'no-overflow': false });

    const good = { timeout: 200, attempts: 6, backoff: true, jitter: true, dedupe: true };
    expect(run(lab, good).passed).toBe(true);
    expect(run(lab, { ...good, timeout: 1000, attempts: 4 }).passed).toBe(true);

    // Without request IDs, the lost replies become double charges.
    expect(run(lab, { ...good, dedupe: false }).checks).toEqual({ confirmed: true, 'exactly-once': false, 'no-overflow': true });
    // Backoff without jitter: every kiosk retries at the same instant and the queue overflows.
    expect(run(lab, { ...good, jitter: false }).checks['no-overflow']).toBe(false);
    // Too few attempts to outlast the restart.
    expect(run(lab, { ...good, attempts: 3 }).checks.confirmed).toBe(false);
  });

  test('the missed commands: the model loses exactly the commands that come more than 30 s after the last outbound packet', () => {
    const broken = simulate(BROKEN);
    expect(broken.commands.map((command) => command.ackedAt !== null)).toEqual([true, false, true, true, false, true, false]);
    expect(broken.mappings.map((mapping) => mapping.port)).toEqual([31744, 31745, 31746, 31747]);
    expect(broken.drops.every((drop) => drop.reason === 'carrier-no-mapping')).toBe(true);
    expect(simulate(worldFor('heartbeat-25')).mappings).toHaveLength(1);
    expect(COMMAND_TIMES).toHaveLength(7);
    expect(stamp(63_042)).toBe('21:01:03.042');
  });

  test('the missed commands: only a keepalive shorter than the carrier timeout fixes it', () => {
    const found = unit('the-missed-commands');
    if (found.kind !== 'challenge') throw new Error('not a challenge');
    const challenge = found.challenge;
    expect(challenge.symptom().facts).toMatchObject({ delivered: 4, lost: 3, mappings: 4 });
    expect(challenge.diagnostics.length).toBeGreaterThanOrEqual(4);
    expect(challenge.diagnostics.length).toBeLessThanOrEqual(7);
    expect(challenge.hints).toHaveLength(3);
    expect(challenge.fixes.length).toBeGreaterThanOrEqual(4);
    expect(challenge.fixes.length).toBeLessThanOrEqual(5);

    const solved = Object.fromEntries(challenge.fixes.map((fix) => [fix.id, challenge.attempt(fix.id).solved]));
    expect(solved).toEqual({ 'router-timeouts': false, 'server-retries': false, 'port-forward': false, 'heartbeat-45': false, 'heartbeat-25': true });
    expect(challenge.attempt('heartbeat-45').trace.facts).toMatchObject({ lost: 2 });
    expect(challenge.attempt('server-retries').trace.facts).toMatchObject({ lost: 3 });

    const output = (id: string) => String(challenge.diagnostics.find((diagnostic) => diagnostic.id === id)?.run());
    expect(output('server-log')).toContain('command 2: no ack after 2000 ms (attempt 1/1), giving up');
    expect(output('server-log')).toContain('address changed (was :31744)');
    // The command leaves the server at 21:00:50 but never shows up on the router's LTE interface.
    expect(output('server-tcpdump')).toContain('21:00:50.000 IP 198.51.100.40.7400 > 203.0.113.77.31744: UDP, length 96');
    expect(output('router-tcpdump')).not.toMatch(/21:00:5\d\.\d+ IP 198\.51\.100\.40\.7400 > 100\.64\.37\.14\.40001: UDP, length 96/);
    expect(output('conntrack')).toMatch(/^udp\s+17 81 src=192\.168\.8\.20 .*\[ASSURED\]/m);
    expect(output('wwan-addr')).toContain('inet 100.64.37.14/30');
    expect(output('sysctl')).toContain('nf_conntrack_udp_timeout = 30');
  });
});
