import type { UnitContent } from '@techverse/domain-contracts';
import type { LabDefinition } from '@techverse/lab-engine';
import { describe, expect, test } from 'vitest';
import { covering, judge, keySet, keyTag, NEW_KEYS, nsecChain, OLD_KEYS } from './dnssec';
import { walk, ZONE_NAMES } from './chain-scenes';
import { content } from './index';
import { runMove, type MovePlan } from './zone-move';

function unit(name: string): UnitContent {
  const found = content.units[`networking.dns-harbor.${name}`];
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

describe('the chain of trust', () => {
  const zone = keySet(NEW_KEYS.ksk, NEW_KEYS.zsk);

  test('verdicts', () => {
    const signer = NEW_KEYS.zsk.tag;
    expect(judge([NEW_KEYS.ksk.tag], zone, { signer })).toEqual({ status: 'secure', reason: 'chain-complete' });
    expect(judge([], zone, { signer: null })).toEqual({ status: 'insecure', reason: 'no-ds' });
    expect(judge([OLD_KEYS.ksk.tag], zone, { signer })).toEqual({ status: 'bogus', reason: 'no-key-for-ds' });
    expect(judge([NEW_KEYS.ksk.tag], zone, { signer: null }).reason).toBe('unsigned');
    expect(judge([NEW_KEYS.ksk.tag], zone, { signer: OLD_KEYS.zsk.tag }).reason).toBe('unknown-signer');
    expect(judge([NEW_KEYS.ksk.tag], zone, { signer, altered: true }).status).toBe('bogus');
  });

  test('key tags follow RFC 4034 and all differ', () => {
    expect(keyTag([1, 1, 3, 13])).toBe(0x0101 + 0x030d);
    expect(new Set([OLD_KEYS.ksk.tag, OLD_KEYS.zsk.tag, NEW_KEYS.ksk.tag, NEW_KEYS.zsk.tag]).size).toBe(4);
  });

  test('NSEC covers missing names and lists the present ones', () => {
    const chain = nsecChain(ZONE_NAMES);
    expect(covering(chain, 'blog.shop.example')).toEqual({ owner: 'api.shop.example', next: 'mail.shop.example' });
    expect(covering(chain, 'zebra.shop.example')).toEqual({ owner: 'www.shop.example', next: 'shop.example' });
    expect(covering(chain, 'mail.shop.example')).toBeNull();
    expect(walk(chain)).toHaveLength(ZONE_NAMES.length);
  });

  test('visualization outcomes', () => {
    const viz = unit('chain-of-trust');
    if (viz.kind !== 'visualization') throw new Error('not a visualization');
    const traces = viz.scenarios.map((scenario) => scenario.build());
    expect(traces.map((trace) => [trace.outcome.code, trace.outcome.ok])).toEqual([['secure', true], ['bogus', false], ['absence-proved', true]]);
    expect(traces[1]?.facts?.withoutDs).toBe('insecure');
    expect(traces[2]?.facts?.reused).toBe(true);
    for (const trace of traces) {
      expect(trace.steps.length).toBeGreaterThanOrEqual(6);
      expect(trace.steps.length).toBeLessThanOrEqual(14);
    }
  });
});

describe('moving a zone', () => {
  const good: MovePlan = { ttl: 1, ttlLead: 24, ds: 'insecure', dsLead: 24, overlap: 48 };

  test('failures last as long as the records that cause them', () => {
    expect(runMove(good)).toMatchObject({ worst: 0, failingHours: 0, endsSigned: true, unsignedHours: 72 });
    // A DS record cached just before the removal lives for one DS TTL.
    const rushed = runMove({ ...good, dsLead: 0 });
    expect(rushed.failingHours).toBeGreaterThan(20);
    expect(rushed.failingHours).toBeLessThanOrEqual(24);
    // The registry's delegation outlives the zone's own NS records.
    expect(runMove({ ...good, overlap: 24 }).worst).toBeGreaterThan(0);
  });

  test('the lab: defaults fail, two strategies pass, tempting shortcuts do not', () => {
    const found = unit('zone-move-lab');
    if (found.kind !== 'lab') throw new Error('not a lab');
    const lab = found.lab;
    expect(run(lab, {}).checks).toEqual({ 'no-outage': false, follows: false, signed: false, 'in-time': true });

    const base = { ttl: '3600', ttlLead: '24', dsLead: '24', overlap: '48' };
    expect(run(lab, { ...base, ds: 'insecure' }).passed).toBe(true);
    expect(run(lab, { ...base, ds: 'multi' }).passed).toBe(true);

    expect(run(lab, { ...base, ds: 'keep' }).checks['no-outage']).toBe(false);
    expect(run(lab, { ...base, ds: 'swap' }).checks['no-outage']).toBe(false);
    expect(run(lab, { ...base, ds: 'insecure', dsLead: '6' }).checks['no-outage']).toBe(false);
    expect(run(lab, { ...base, ds: 'multi', dsLead: '6' }).checks['no-outage']).toBe(false);
    expect(run(lab, { ...base, ds: 'insecure', overlap: '24' }).checks['no-outage']).toBe(false);
    // Lowering the TTL at the moment of the change comes too late.
    expect(run(lab, { ...base, ds: 'insecure', ttlLead: '0' }).checks).toEqual({ 'no-outage': true, follows: false, signed: true, 'in-time': true });
    // Waiting as long as possible everywhere misses the deadline and leaves the zone unsigned for a week.
    expect(run(lab, { ttl: '300', ttlLead: '96', ds: 'insecure', dsLead: '48', overlap: '120' }).checks).toEqual({ 'no-outage': true, follows: true, signed: false, 'in-time': false });
  });
});

describe('the half-broken domain', () => {
  test('only the DS record of the new key solves it', () => {
    const found = unit('the-half-broken-domain');
    if (found.kind !== 'challenge') throw new Error('not a challenge');
    const { challenge } = found;
    expect(challenge.hints).toHaveLength(3);
    const solved = Object.fromEntries(challenge.fixes.map((fix) => [fix.id, challenge.attempt(fix.id).solved]));
    expect(solved).toEqual({ flush: false, unsign: false, 'ds-in-zone': false, 'replace-ds': true, 'lower-ttl': false });

    const output = (id: string) => String(challenge.diagnostics.find((diagnostic) => diagnostic.id === id)?.run());
    expect(output('two-resolvers')).toMatch(/NOERROR[\s\S]*SERVFAIL[\s\S]*EDE: 9/);
    expect(output('cd')).toContain('198.51.100.80');
    expect(output('ds')).toContain(String(OLD_KEYS.ksk.tag));
    expect(output('dnskey')).not.toContain(String(OLD_KEYS.ksk.tag));
    expect(output('dnskey')).toContain(`key id = ${NEW_KEYS.ksk.tag}`);
  });
});
