import { describe, expect, test } from 'vitest';
import type { LabDefinition, Trace } from '@techverse/lab-engine';
import type { UnitContent } from '@techverse/domain-contracts';
import { content } from './index';

const ID = 'networking.routing-mountain';

function unit(name: string): UnitContent {
  const found = content.units[`${ID}.${name}`];
  if (!found) throw new Error(`missing unit ${name}`);
  return found;
}

function lab(name: string): LabDefinition {
  const found = unit(name);
  if (found.kind !== 'lab') throw new Error(`${name} is not a lab`);
  return found.lab;
}

function run(definition: LabDefinition, config: Record<string, unknown>) {
  const defaults = Object.fromEntries(definition.params.map((param) => [param.id, param.default]));
  const merged = { ...defaults, ...config } as Parameters<LabDefinition['simulate']>[0];
  const trace = definition.simulate(merged);
  const checks = definition.evaluate(trace, merged);
  return { trace, checks: Object.fromEntries(checks.map((check) => [check.id, check.passed])) };
}

describe('routing mountain', () => {
  test('every visualization scenario reaches its destination', () => {
    for (const name of ['routed-hop-walk', 'nat-translation']) {
      const viz = unit(name);
      if (viz.kind !== 'visualization') throw new Error(`${name} is not a visualization`);
      for (const scenario of viz.scenarios) {
        const trace: Trace = scenario.build();
        expect(trace.outcome.ok, `${name}/${scenario.id}: ${trace.outcome.summary.en}`).toBe(true);
      }
    }
  });

  test('NAT keeps two devices with the same source port apart', () => {
    const viz = unit('nat-translation');
    if (viz.kind !== 'visualization') throw new Error('not a visualization');
    const trace = viz.scenarios.find((scenario) => scenario.id === 'shared-port')?.build();
    const text = JSON.stringify(trace);
    expect(text).toContain('203.0.113.10:51514');
    expect(text).toContain('203.0.113.10:51515');
  });

  test('subnet calculator: /24 strands the file server, /26 matches the plan, /25 works but is not the plan', () => {
    const subnet = lab('subnet-calculator');
    expect(run(subnet, {}).checks).toEqual({ printer: true, files: false, plan: false });
    expect(run(subnet, { prefix: 26 }).checks).toEqual({ printer: true, files: true, plan: true });
    expect(run(subnet, { prefix: 25 }).checks).toEqual({ printer: true, files: true, plan: false });
  });

  test('routing simulation: the default table loops, a /24 via R3 fixes it, bad rows are rejected', () => {
    const routing = lab('routing-simulation');
    const before = run(routing, {});
    expect(before.trace.facts?.lab).toBe('ttl-exceeded');
    expect(before.checks).toMatchObject({ lab: false, build: true, loop: false });

    const fixed = run(routing, {
      routes: [
        { destination: 'default', via: '203.0.113.1' },
        { destination: '10.20.0.0/16', via: '192.168.10.2' },
        { destination: '10.20.30.0/24', via: '192.168.10.3' },
      ],
    });
    expect(fixed.checks).toEqual({ lab: true, build: true, loop: true });

    const invalid = run(routing, { routes: [{ destination: '10.20.30.0/33', via: '192.168.10.3' }] });
    expect(invalid.trace.facts?.rejected).toBeGreaterThan(0);
    expect(invalid.trace.steps.some((step) => step.status === 'error')).toBe(true);
  });

  test('black-hole challenge: silent timeout, and only the route fixes solve it', () => {
    const challenge = unit('black-hole-route');
    if (challenge.kind !== 'challenge') throw new Error('not a challenge');
    const { challenge: definition } = challenge;
    expect(definition.symptom().outcome.code).toBe('timeout');

    const solved = Object.fromEntries(definition.fixes.map((fix) => [fix.id, definition.attempt(fix.id).solved]));
    expect(solved).toEqual({ 'restart-host': false, 'flush-arp': false, firewall: false, 'host-route': true, 'delete-blackhole': true });

    const output = (id: string) => String(definition.diagnostics.find((diagnostic) => diagnostic.id === id)?.run());
    expect(output('route-get')).toContain('RTNETLINK answers: Invalid argument');
    expect(output('routes-edge')).toContain('blackhole 10.20.30.32/27');
    expect(output('ping12')).toContain(' 0% packet loss');
    expect(output('ping40')).toContain('100% packet loss');
    expect(output('traceroute')).toContain('* * *');
  });
});
