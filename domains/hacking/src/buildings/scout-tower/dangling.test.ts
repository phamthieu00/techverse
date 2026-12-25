import type { UnitContent } from '@techverse/domain-contracts';
import { defaultLabConfig, type LabConfig } from '@techverse/lab-engine';
import { describe, expect, test } from 'vitest';
import { canGetCertificate, claim, cookieSentTo, coveredByVerification, DOMAIN, exposedHours, healthyWorld, HOST_COOKIE, PAGES_TARGET, PROMO, releaseTarget, removeRecord, SHOP, whoAnswers, WIDE_COOKIE } from './dangling';
import { content } from './index';
import { judgeYear } from './retire-lab';
import { incidentAfter, inspectIncident } from './takeover-challenge';

function unit(name: string): UnitContent {
  const found = content.units[`hacking.scout-tower.${name}`];
  if (!found) throw new Error(`missing unit ${name}`);
  return found;
}

describe('names and who holds them', () => {
  test('a stranger only gets a released target, and only without verification', () => {
    expect(claim(healthyWorld(), PAGES_TARGET, PROMO).accepted).toBe(false);
    const released = releaseTarget(healthyWorld(), PAGES_TARGET);
    expect(whoAnswers(released, PROMO)).toBe('empty');
    const taken = claim(released, PAGES_TARGET, PROMO).world;
    expect(whoAnswers(taken, PROMO)).toBe('stranger');
    expect(canGetCertificate(taken, PROMO)).toBe('stranger');
    expect(whoAnswers(removeRecord(taken, PROMO), PROMO)).toBe('gone');
    expect(claim({ ...released, verifiedDomain: DOMAIN }, PAGES_TARGET, PROMO).accepted).toBe(false);
  });

  test('verification reaches one level down', () => {
    expect(coveredByVerification(PROMO, DOMAIN)).toBe(true);
    expect(coveredByVerification(`tickets.events.${DOMAIN}`, DOMAIN)).toBe(false);
    expect(coveredByVerification(PROMO, undefined)).toBe(false);
  });

  test('cookies follow their Domain attribute', () => {
    expect(cookieSentTo(WIDE_COOKIE, PROMO)).toBe(true);
    expect(cookieSentTo(WIDE_COOKIE, `evil${DOMAIN}`)).toBe(false);
    expect(cookieSentTo(HOST_COOKIE, PROMO)).toBe(false);
    expect(cookieSentTo(HOST_COOKIE, SHOP)).toBe(true);
  });

  test('exposure depends on order and TTL', () => {
    expect(exposedHours('resource-first', 0, 48)).toBe(48);
    expect(exposedHours('record-first', 12, 48)).toBe(36);
    expect(exposedHours('record-first', 48, 48)).toBe(0);
  });
});

test('three endings of the same campaign', () => {
  const viz = unit('name-left-behind');
  if (viz.kind !== 'visualization') throw new Error('not a visualization');
  const results = viz.scenarios.map((scenario) => {
    const trace = scenario.build();
    expect(trace.steps.length).toBeGreaterThanOrEqual(6);
    expect(trace.steps.length).toBeLessThanOrEqual(14);
    return [scenario.id, trace.outcome.ok, trace.outcome.code, trace.facts?.cookieLeaked];
  });
  expect(results).toEqual([
    ['orderly', true, 'retired', false],
    ['dangling', false, 'taken-over', true],
    ['verified', true, 'claim-refused', false],
  ]);
});

describe('retirement policy lab', () => {
  const found = unit('retire-in-order');
  if (found.kind !== 'lab') throw new Error('not a lab');
  const { lab } = found;
  const solution: LabConfig = { order: 'record-first', gap: 48, source: 'zone-ct', interval: 24, reaction: 'ticket', verified: true };
  const failed = (config: Partial<LabConfig>) => {
    const merged = { ...defaultLabConfig(lab), ...config } as LabConfig;
    const trace = lab.simulate(merged);
    const checks = lab.evaluate(trace, merged);
    expect(checks.every((check) => check.passed)).toBe(trace.outcome.ok);
    return checks.filter((check) => !check.passed).map((check) => check.id);
  };

  test('the default leaves names behind, the solution none', () => {
    expect(failed({})).toEqual(['planned', 'status', 'demo', 'tickets']);
    expect(failed(solution)).toEqual([]);
  });

  test('every part of the solution is needed', () => {
    expect(failed({ ...solution, order: 'resource-first' })).toEqual(['planned']);
    expect(failed({ ...solution, gap: 24 })).toEqual(['planned']);
    expect(failed({ ...solution, gap: 336 })).toEqual(['cost']);
    expect(failed({ ...solution, source: 'zone' })).toEqual(['tickets']);
    expect(failed({ ...solution, verified: false })).toEqual(['status']);
    expect(failed({ ...solution, interval: 48 })).toEqual(['demo', 'tickets']);
    expect(failed({ ...solution, reaction: 'monthly-report' })).toEqual(['demo', 'tickets']);
  });

  test('checking all the time or deleting automatically harms the shop', () => {
    expect(failed({ ...solution, interval: 1 })).toEqual(['shop']);
    expect(judgeYear({ ...solution, interval: 1 }).alarms).toBe(156);
    expect(failed({ ...solution, reaction: 'auto-delete' })).toEqual(['shop']);
  });
});

describe('the page that came back', () => {
  const found = unit('name-that-came-back');
  if (found.kind !== 'challenge') throw new Error('not a challenge');
  const { challenge } = found;

  test('only the full response closes all three', () => {
    expect(challenge.fixes.filter((fix) => challenge.attempt(fix.id).solved).map((fix) => fix.id)).toEqual(['full-response']);
    expect(inspectIncident(incidentAfter('delete-record'))).toEqual({ pageLive: false, cookieCollected: false, oldSessionsWork: true });
    expect(inspectIncident(incidentAfter('host-cookie'))).toEqual({ pageLive: true, cookieCollected: false, oldSessionsWork: false });
  });

  test('diagnostics show the clues', () => {
    const output = (id: string) => String(challenge.diagnostics.find((diagnostic) => diagnostic.id === id)?.run());
    expect(output('dig')).toContain(`CNAME\t${PAGES_TARGET}`);
    expect(output('resources')).toMatch(/SITES\s+0/);
    expect(output('certificates')).toContain('2026-12-14');
    expect(output('headers')).toContain(`Domain=${DOMAIN}`);
    expect(output('sessions')).toContain('203.0.113.71');
  });
});
