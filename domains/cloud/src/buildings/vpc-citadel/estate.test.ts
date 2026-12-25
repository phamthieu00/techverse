import { describe, expect, test } from 'vitest';
import type { UnitContent } from '@techverse/domain-contracts';
import type { LabConfig, LabDefinition } from '@techverse/lab-engine';
import { buildEstate, lookup, PAYMENT_IP, policyAllows, roundTrip, S3_IP, s3Call, secretCall, send, SITES } from './estate';
import { endpointScenario, peeringScenario, transitScenario } from './estate-scenarios';
import { content } from './index';

const ID = 'cloud.vpc-citadel';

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

describe('paths between networks', () => {
  test('peering reaches the peer and nothing behind it', () => {
    const estate = buildEstate('peering');
    expect(roundTrip(estate, 'orders', 'shared').ok).toBe(true);
    expect(roundTrip(estate, 'orders', 'search')).toMatchObject({ ok: false, forward: { code: 'not-transitive', at: 'shared' } });
    // The same holds for the VPN of the peer.
    expect(roundTrip(estate, 'office', 'orders').forward.code).toBe('not-transitive');
  });

  test('a transit gateway asks the table of the sender, in both directions', () => {
    expect(roundTrip(buildEstate('tgw-one'), 'staging', 'orders').ok).toBe(true);
    const split = buildEstate('tgw-split');
    expect(roundTrip(split, 'staging', 'shared').ok).toBe(true);
    expect(roundTrip(split, 'staging', 'orders').forward).toMatchObject({ code: 'tgw-no-route', table: { name: 'staging' } });
    expect(roundTrip(split, 'office', 'search').ok).toBe(true);
    const oneWay = roundTrip(buildEstate('tgw-one-way'), 'staging', 'shared');
    expect(oneWay).toMatchObject({ ok: false, forward: { code: 'delivered' }, back: { code: 'tgw-no-route', table: { name: 'shared' } } });
  });

  test('the most specific route wins, and a gateway endpoint is one', () => {
    const estate = buildEstate('tgw-split', 'private', true);
    expect(lookup(estate.routes.orders, S3_IP)?.target).toBe('s3-endpoint');
    expect(lookup(estate.routes.orders, PAYMENT_IP)?.target).toBe('nat');
    expect(lookup(estate.routes.orders, SITES.orders.host)?.target).toBe('local');
    expect(send(estate, 'search', S3_IP).code).toBe('no-route');
  });

  test('an endpoint policy counts only on the road through the endpoint', () => {
    expect(s3Call(buildEstate('peering'), 'org', 'foreign')).toEqual({ path: 'nat', ok: true });
    expect(s3Call(buildEstate('peering', 'private', true), 'org', 'foreign')).toEqual({ path: 'endpoint', ok: false });
    expect(policyAllows('org', 'aws')).toBe(false);
  });

  test('private DNS sends every client to the endpoint, whose security group decides', () => {
    const estate = buildEstate('peering');
    const endpoint = { privateDns: true, allowFrom: ['10.0.11.0/24'] };
    expect(secretCall(estate, endpoint, '10.0.11.20')).toMatchObject({ path: 'private', ok: true });
    expect(secretCall(estate, endpoint, '10.0.12.31')).toMatchObject({ path: 'private', ok: false });
    expect(secretCall(estate, { ...endpoint, privateDns: false }, '10.0.12.31')).toMatchObject({ path: 'nat', ok: true });
  });
});

describe('the scenarios', () => {
  test('end as they are meant to', () => {
    expect(peeringScenario().outcome).toMatchObject({ ok: false, code: 'not-transitive' });
    expect(transitScenario()).toMatchObject({ outcome: { ok: true, code: 'segmented' }, facts: { withoutReturn: false } });
    expect(endpointScenario().outcome).toMatchObject({ ok: true, code: 'private-roads' });
  });

  test('have a readable length', () => {
    for (const build of [peeringScenario, transitScenario, endpointScenario]) {
      const { steps } = build();
      expect(steps.length).toBeGreaterThanOrEqual(6);
      expect(steps.length).toBeLessThanOrEqual(14);
    }
  });
});

describe('the networks lab', () => {
  const found = unit('join-the-networks');
  if (found.kind !== 'lab') throw new Error('not a lab');
  const { lab } = found;
  const SOLUTION: LabConfig = { hub: 'tgw-split', routing: 'private', s3: 'gateway', s3Policy: 'org-and-ecr', secrets: 'endpoint-dns' };

  test('the first design runs and fails, the recommended one passes', () => {
    expect(run(lab, {}).trace.outcome).toMatchObject({ ok: false, code: 'incomplete' });
    const solved = run(lab, SOLUTION);
    expect(solved.trace.outcome).toMatchObject({ ok: true, code: 'connected' });
    expect(Object.values(solved.checks).every(Boolean)).toBe(true);
  });

  test.each<[string, LabConfig, string]>([
    ['peering does not chain', { hub: 'peering' }, 'production'],
    ['one table lets staging into production', { hub: 'tgw-one' }, 'isolated'],
    ['staging gets no replies', { hub: 'tgw-one-way' }, 'shared'],
    ['narrow routes reach shared only', { routing: 'shared' }, 'production'],
    ['a default route to the hub cuts off the internet', { routing: 'all' }, 'outside'],
    ['S3 through NAT costs per GB', { s3: 'nat' }, 's3-road'],
    ['an S3 interface endpoint is bypassed by the public name', { s3: 'interface' }, 'no-leak'],
    ['the default endpoint policy lets data out', { s3Policy: 'full' }, 'no-leak'],
    ['a strict endpoint policy breaks image pulls', { s3Policy: 'org' }, 'outside'],
    ['an endpoint without private DNS is not used', { secrets: 'endpoint' }, 'secret-road'],
  ])('%s', (_, change, failing) => {
    expect(run(lab, { ...SOLUTION, ...change }).checks[failing]).toBe(false);
  });
});

describe('a name that moved', () => {
  const found = unit('private-name-timeout');
  if (found.kind !== 'challenge') throw new Error('not a challenge');
  const { challenge } = found;

  test('the app works, the workers time out', () => {
    expect(challenge.symptom()).toMatchObject({ outcome: { ok: false, code: 'timeout' }, facts: { app: 'private', workers: 'timeout' } });
  });

  test('only the security group rule keeps both on the private road', () => {
    expect(challenge.fixes.filter((fix) => challenge.attempt(fix.id).solved).map((fix) => fix.id)).toEqual(['sg-workers']);
    expect(challenge.attempt('dns-off').trace.outcome.code).toBe('public-path');
  });

  test('the diagnostics show the cause', () => {
    const output = Object.fromEntries(challenge.diagnostics.map((entry) => [entry.id, entry.run()]));
    expect(output.log).toContain('Connect timeout on endpoint URL');
    expect(output.dig).toBe('10.0.21.55');
    expect(output.endpoint).toContain('"PrivateDnsEnabled": true');
    expect(output.group).toContain('10.0.11.0/24');
    expect(output.group).not.toContain('10.0.12.0/24');
  });
});
