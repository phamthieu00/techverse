import { describe, expect, test } from 'vitest';
import type { UnitContent } from '@techverse/domain-contracts';
import type { LabConfig, LabDefinition } from '@techverse/lab-engine';
import { content } from './index';
import { naclCheck, routeLookup, type Subnet } from './network';

const ID = 'cloud.vpc-citadel';

function unit(name: string): UnitContent {
  const found = content.units[`${ID}.${name}`];
  if (!found) throw new Error(`missing unit ${name}`);
  return found;
}

function lab(): LabDefinition {
  const found = unit('open-the-gates');
  if (found.kind !== 'lab') throw new Error('not a lab');
  return found.lab;
}

function run(definition: LabDefinition, config: LabConfig) {
  const defaults = Object.fromEntries(definition.params.map((param) => [param.id, param.default])) as LabConfig;
  const merged = { ...defaults, ...config };
  const trace = definition.simulate(merged);
  return { trace, checks: Object.fromEntries(definition.evaluate(trace, merged).map((check) => [check.id, check.passed])) };
}

const INTENDED: LabConfig = {
  appRoute: 'nat',
  webSg: [{ ports: '443', source: '0.0.0.0/0' }],
  nacl: [
    { rule: '90', direction: 'in', ports: 'all', cidr: '203.0.113.66/32', action: 'deny' },
    { rule: '100', direction: 'in', ports: '443', cidr: '0.0.0.0/0', action: 'allow' },
    { rule: '120', direction: 'in', ports: '1024-65535', cidr: '0.0.0.0/0', action: 'allow' },
    { rule: '100', direction: 'out', ports: '443', cidr: '0.0.0.0/0', action: 'allow' },
    { rule: '110', direction: 'out', ports: '1024-65535', cidr: '0.0.0.0/0', action: 'allow' },
  ],
};

describe('vpc network model', () => {
  const subnet: Subnet = {
    id: 's',
    name: 'test',
    cidr: '10.0.1.0/24',
    routeTable: 'rtb',
    routes: [
      { destination: '10.0.0.0/16', target: 'local' },
      { destination: '0.0.0.0/0', target: 'igw' },
      { destination: '10.1.0.0/16', target: 'pcx' },
      { destination: '10.1.2.0/24', target: 'vgw' },
    ],
    nacl: {
      id: 'acl',
      rules: [
        { number: 200, direction: 'in', ports: { from: 443, to: 443 }, cidr: '0.0.0.0/0', action: 'allow' },
        { number: 100, direction: 'in', ports: { from: 0, to: 65535 }, cidr: '203.0.113.66/32', action: 'deny' },
      ],
    },
  };

  test('the most specific route wins', () => {
    expect(routeLookup(subnet, '10.1.2.9')?.target).toBe('vgw');
    expect(routeLookup(subnet, '10.1.9.9')?.target).toBe('pcx');
    expect(routeLookup(subnet, '10.0.11.20')?.target).toBe('local');
    expect(routeLookup(subnet, '8.8.8.8')?.target).toBe('igw');
  });

  test('ACL rules are evaluated in number order, with an implicit deny', () => {
    expect(naclCheck(subnet.nacl, 'in', '203.0.113.66', 443)).toMatchObject({ allowed: false, rule: { number: 100 } });
    expect(naclCheck(subnet.nacl, 'in', '192.0.2.44', 443)).toMatchObject({ allowed: true, rule: { number: 200 } });
    expect(naclCheck(subnet.nacl, 'in', '192.0.2.44', 22)).toEqual({ allowed: false });
    expect(naclCheck(subnet.nacl, 'out', '192.0.2.44', 50944)).toEqual({ allowed: false });
  });
});

describe('open the gates lab', () => {
  test('the default configuration fails where the lesson says it should', () => {
    const { trace, checks } = run(lab(), {});
    expect(checks).toEqual({ 'customer-a-https': false, 'customer-b-https': false, 'scanner-blocked': true, 'ssh-closed': true, 'app-updates': false });
    // The SYN reached the web server; its SYN-ACK to an ephemeral port was denied on the way out.
    expect(trace.facts?.['customer-a-https.droppedBy']).toBe('acl-0f2b4d6a8c1e3a570 outbound (SYN, ACK)');
    // The app has no public address, so routing it straight to the internet gateway cannot work.
    expect(trace.facts?.['app-updates.droppedBy']).toBe('igw-0d3b6a9c2e5f81470 (SYN)');
  });

  test('the intended configuration passes every check', () => {
    const { trace, checks } = run(lab(), INTENDED);
    expect(Object.values(checks).every(Boolean)).toBe(true);
    expect(trace.outcome.ok).toBe(true);
    expect(trace.facts?.skipped).toBe(0);
    expect(trace.facts?.['scanner-blocked.droppedBy']).toBe('acl-0f2b4d6a8c1e3a570 inbound (SYN)');
    expect(trace.facts?.['ssh-closed.droppedBy']).toBe('acl-0f2b4d6a8c1e3a570 inbound (SYN)');
  });

  test('closing SSH in the security group alone is enough when the ACL still allows 22', () => {
    const nacl = [...(INTENDED.nacl as Record<string, string>[]), { rule: '110', direction: 'in', ports: '22', cidr: '0.0.0.0/0', action: 'allow' }];
    const { trace, checks } = run(lab(), { ...INTENDED, nacl });
    expect(checks['ssh-closed']).toBe(true);
    expect(trace.facts?.['ssh-closed.droppedBy']).toBe('sg-0a1f3c5e7b9d2f401 (SYN)');
  });

  test('NAT replies need inbound ephemeral ports on the public ACL', () => {
    const rules = (INTENDED.nacl as Record<string, string>[]).filter((row) => row.rule !== '120');
    const { trace, checks } = run(lab(), { ...INTENDED, nacl: rules });
    expect(checks).toMatchObject({ 'customer-a-https': true, 'app-updates': false });
    expect(trace.facts?.['app-updates.droppedBy']).toBe('acl-0f2b4d6a8c1e3a570 inbound (SYN, ACK)');
  });

  test('a deny rule numbered after the allow never matches', () => {
    const rules = (INTENDED.nacl as Record<string, string>[]).map((row) => (row.rule === '90' ? { ...row, rule: '150' } : row));
    expect(run(lab(), { ...INTENDED, nacl: rules }).checks).toMatchObject({ 'scanner-blocked': false });
  });

  test('a security group cannot block one address while allowing the rest', () => {
    const { checks } = run(lab(), { ...INTENDED, nacl: (INTENDED.nacl as Record<string, string>[]).filter((row) => row.rule !== '90') });
    expect(checks).toMatchObject({ 'scanner-blocked': false, 'customer-b-https': true });
  });

  test('without a default route to the internet gateway the replies cannot leave', () => {
    const { trace } = run(lab(), { ...INTENDED, publicRoute: 'none' });
    expect(trace.facts?.['customer-a-https.droppedBy']).toBe('rtb-0c5a7e9b1d3f20486 (SYN, ACK)');
  });

  test('invalid rows are reported and skipped', () => {
    const { trace } = run(lab(), { ...INTENDED, nacl: [...(INTENDED.nacl as Record<string, string>[]), { rule: '100', direction: 'in', ports: '80', cidr: '0.0.0.0/0', action: 'allow' }, { rule: 'x', direction: 'in', ports: '80', cidr: '10.0.0.0/40', action: 'allow' }] });
    expect(trace.facts?.skipped).toBe(2);
    expect(trace.outcome.ok).toBe(true);
  });
});

describe('no way out challenge', () => {
  const found = unit('no-way-out');
  if (found.kind !== 'challenge') throw new Error('not a challenge');
  const challenge = found.challenge;
  const output = (id: string) => String(challenge.diagnostics.find((diagnostic) => diagnostic.id === id)?.run());

  test('the symptom: customers fine, updates time out at the NAT gateway\'s own route', () => {
    expect(challenge.symptom().facts).toMatchObject({ customer: 'established', updates: 'timeout', dropCode: 'nat-loop', droppedBy: 'rtb-07e1c3a5f9b2d4068' });
  });

  test('only moving the NAT gateway to the public subnet solves it', () => {
    const solved = Object.fromEntries(challenge.fixes.map((fix) => [fix.id, challenge.attempt(fix.id).solved]));
    expect(solved).toEqual({ 'sg-egress': false, 'nacl-ephemeral': false, 'route-igw': false, 'app-eip': false, 'nat-public': true });
    expect(challenge.attempt('route-igw').trace.facts).toMatchObject({ dropCode: 'no-public-ip' });
    expect(challenge.attempt('app-eip').trace.facts).toMatchObject({ dropCode: 'nat-loop' });
  });

  test('diagnostics are computed from the broken VPC', () => {
    expect(output('curl')).toContain('curl: (28) Connection timed out after 10001 milliseconds');
    expect(output('nat-gateways')).toContain('SubnetId    subnet-08d2f4a6c1e3b5970');
    expect(output('route-tables')).toMatch(/rtb-07e1c3a5f9b2d4068[\s\S]*0\.0\.0\.0\/0\s+nat-0b5e8d1c4a7f93620/);
    expect(output('app-sg')).toContain('EGRESS   all');
    const report = output('reachability');
    expect(report).toContain('NetworkPathFound: false');
    expect(report).toContain('NO_ROUTE_TO_DESTINATION  component=rtb-07e1c3a5f9b2d4068');
  });
});
