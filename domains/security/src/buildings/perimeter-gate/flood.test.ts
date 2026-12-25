import { describe, expect, test } from 'vitest';
import { defaultLabConfig, type LabConfig } from '@techverse/lab-engine';
import { CONNECTION_SLOTS, CONNTRACK_MAX, CONNTRACK_SYN_HOLD, held, linkShare, passingBots, SLOW_CLIENTS_PER_SECOND, SYN_FLOOD_PPS } from './flood';
import { amplification, slowRequests, synFlood } from './flood-scenarios';
import { originDown } from './origin-down-challenge';
import { saleFloodLab } from './sale-lab';

function run(config: Partial<LabConfig>) {
  const merged = { ...defaultLabConfig(saleFloodLab), ...config } as LabConfig;
  const trace = saleFloodLab.simulate(merged);
  return { trace, failed: saleFloodLab.evaluate(trace, merged).filter((check) => !check.passed).map((check) => check.id) };
}

const GOOD = { front: 'cdn', origin: 'cdn-only', key: 'ip-search', limit: 100, action: 'block', maxInstances: 12 };

describe('flood model', () => {
  test('arrival rate times holding time', () => {
    expect(held(SYN_FLOOD_PPS, CONNTRACK_SYN_HOLD)).toBe(3_000_000);
    expect(held(SYN_FLOOD_PPS, CONNTRACK_SYN_HOLD)).toBeGreaterThan(CONNTRACK_MAX);
    expect(held(SLOW_CLIENTS_PER_SECOND, 60)).toBeGreaterThan(CONNECTION_SLOTS);
    expect(held(SLOW_CLIENTS_PER_SECOND, 10)).toBeLessThan(CONNECTION_SLOTS);
    expect(linkShare(80, 10)).toBe(0.125);
    expect(linkShare(5, 10)).toBe(1);
  });

  test('the numbers quoted in the lesson: throttling 6,667 rps, blocking about 645 rps', () => {
    expect(Math.round(passingBots({ key: 'ip-search', limit: 100, action: 'throttle' }))).toBe(6667);
    expect(Math.round(passingBots({ key: 'ip-search', limit: 100, action: 'block' }))).toBe(645);
    expect(passingBots({ key: 'cookie', limit: 10, action: 'block' })).toBe(20_000);
  });
});

test('visualization outcomes', () => {
  expect(amplification().outcome).toMatchObject({ ok: false, code: 'link-full' });
  expect(synFlood().outcome).toMatchObject({ ok: true, code: 'survived' });
  expect(slowRequests(60).outcome).toMatchObject({ ok: false, code: 'slots-exhausted' });
  expect(slowRequests(10).outcome).toMatchObject({ ok: true });
});

describe('sale lab', () => {
  test('the default fails, the intended configuration passes', () => {
    expect(run({}).failed).toEqual(['link', 'bypass', 'served', 'database']);
    expect(run(GOOD).failed).toEqual([]);
    expect(run(GOOD).trace.outcome.ok).toBe(true);
  });

  test('tempting configurations fail for their own reason', () => {
    expect(run({ ...GOOD, front: 'direct' }).failed).toEqual(['link']);
    expect(run({ ...GOOD, origin: 'host-header' }).failed).toEqual(['bypass', 'served']);
    expect(run({ ...GOOD, key: 'ip' }).failed).toEqual(['carrier']);
    expect(run({ ...GOOD, key: 'ip', limit: 600 }).failed).toEqual(['served']);
    expect(run({ ...GOOD, key: 'cookie' }).failed).toEqual(['served']);
    expect(run({ ...GOOD, limit: 10 }).failed).toEqual(['carrier']);
    expect(run({ ...GOOD, action: 'throttle' }).failed).toEqual(['served']);
    expect(run({ ...GOOD, maxInstances: 200 }).failed).toEqual(['database']);
    expect(run({ ...GOOD, maxInstances: 4 }).failed).toEqual(['served']);
  });
});

describe('origin still down', () => {
  test('only a filter in front of the link solves it', () => {
    expect(originDown.symptom().outcome).toMatchObject({ ok: false, code: 'origin-down' });
    expect(Object.fromEntries(originDown.fixes.map((fix) => [fix.id, originDown.attempt(fix.id).solved]))).toEqual({ 'cdn-strict': false, 'host-firewall': false, 'new-address': false, 'bigger-link': false, 'provider-firewall': true });
    expect(originDown.attempt('new-address').trace.facts).toMatchObject({ addressKnown: true });
  });

  test('diagnostics are computed', () => {
    const output = (id: string) => String(originDown.diagnostics.find((diagnostic) => diagnostic.id === id)?.run());
    expect(output('nic')).toMatch(/122070\.31 .*100\.00/);
    expect(output('dns')).toMatch(/direct\.shop\.example\. +300 +IN +A +203\.0\.113\.10/);
    expect(output('sources')).toMatch(/CDN\) +3\.2%/);
    expect(output('outside')).toContain('3 of 20');
  });
});
