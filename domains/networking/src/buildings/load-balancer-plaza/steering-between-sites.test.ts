import { describe, expect, test } from 'vitest';
import type { LabDefinition } from '@techverse/lab-engine';
import { siteFailoverLab } from './site-failover-lab';
import { anycastScenario, failoverScenario, resolverScenario } from './site-scenarios';
import { anycastSite, dnsSite, group, SITE_IDS } from './sites';
import { regions, strandedRegion, worldFor } from './stranded-region';

function run(definition: LabDefinition, config: Record<string, unknown>) {
  const defaults = Object.fromEntries(definition.params.map((param) => [param.id, param.default]));
  const merged = { ...defaults, ...config } as Parameters<LabDefinition['simulate']>[0];
  const trace = definition.simulate(merged);
  const checks = Object.fromEntries(definition.evaluate(trace, merged).map((check) => [check.id, check.passed]));
  return { trace, checks, passed: Object.values(checks).every(Boolean) };
}

const PASSING = { steering: 'dns-ecs', layout: 'active-active', ttl: 60, interval: 10, fails: 3, capacity: 65 };

describe('steering between sites', () => {
  test('anycast follows preference and path length, not latency', () => {
    expect(anycastSite(group('saopaulo'), SITE_IDS)).toBe('fra');
    expect(dnsSite(group('saopaulo'), SITE_IDS, false)).toBe('iad');
    expect(anycastSite(group('hanoi'), SITE_IDS, { sin: 9 })).toBe('sin');
    expect(anycastSite(group('hanoi'), [])).toBeNull();
  });

  test('DNS steering sees the resolver unless the client subnet is sent, and fails open', () => {
    expect(dnsSite(group('sydney'), SITE_IDS, false)).toBe('iad');
    expect(dnsSite(group('sydney'), SITE_IDS, true)).toBe('sin');
    expect(dnsSite(group('berlin'), [], false)).toBe('fra');
  });

  test('visualization outcomes', () => {
    expect(anycastScenario()).toMatchObject({ outcome: { ok: false, code: 'connection-reset' }, facts: { before: 'sin', after: 'fra' } });
    expect(resolverScenario()).toMatchObject({ outcome: { ok: true }, facts: { plainMs: 205, ecsMs: 95 } });
    expect(failoverScenario()).toMatchObject({ outcome: { ok: false, code: 'partly-moved' }, facts: { detect: 30, newYork: 90, saoPaulo: 330 } });
  });

  test('lab: the defaults fail, a balanced plan passes', () => {
    expect(run(siteFailoverLab, {}).passed).toBe(false);
    const good = run(siteFailoverLab, PASSING);
    expect(good.checks).toEqual({ latency: true, back: true, capacity: true, budget: true, steady: true, uploads: true, dns: true });
    expect(good.trace.outcome.ok).toBe(true);
  });

  test('lab: each shortcut fails for its own reason', () => {
    const only = (config: Record<string, unknown>) => Object.entries(run(siteFailoverLab, { ...PASSING, ...config }).checks).filter(([, passed]) => !passed).map(([id]) => id);
    expect(only({ capacity: 120 })).toEqual(['budget']);
    expect(only({ capacity: 40 })).toEqual(['capacity']);
    expect(only({ ttl: 5 })).toEqual(['dns']);
    expect(only({ ttl: 600 })).toEqual(['back']);
    expect(only({ fails: 1 })).toEqual(['steady']);
    expect(only({ steering: 'dns' })).toEqual(['latency', 'capacity']);
    expect(only({ steering: 'anycast' })).toEqual(['latency', 'uploads']);
    expect(only({ layout: 'active-passive', capacity: 95 })).toEqual(['latency']);
  });

  test('challenge: only an announcement tied to the service empties the broken site', () => {
    expect(regions(worldFor()).map((item) => [item.id, item.status])).toEqual([['hanoi', 503], ['sydney', 503], ['berlin', 200], ['newyork', 200], ['saopaulo', 200]]);
    expect(Object.fromEntries(strandedRegion.fixes.map((fix) => [fix.id, strandedRegion.attempt(fix.id).trace.facts?.failing]))).toEqual({
      ttl: 'hanoi,sydney',
      bfd: 'hanoi,sydney',
      grow: 'hanoi,sydney',
      prepend: 'hanoi',
      'service-check': '',
    });
    const output = (id: string) => String(strandedRegion.diagnostics.find((item) => item.id === id)?.run());
    expect(output('haproxy')).toContain('be_shop,BACKEND,DOWN');
    expect(output('advertised')).toMatch(/lb-sin#[\s\S]*?203\.0\.113\.0\/24[\s\S]*?Total number of prefixes 1/);
    expect(output('looking-glass')).toContain('> Singapore  200');
  });
});
