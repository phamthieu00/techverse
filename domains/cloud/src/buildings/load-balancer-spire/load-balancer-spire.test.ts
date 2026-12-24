import { describe, expect, test } from 'vitest';
import type { UnitContent } from '@techverse/domain-contracts';
import type { LabConfig, LabDefinition } from '@techverse/lab-engine';
import { cpu, placeInstances, shares } from './hot-zone-challenge';
import { content } from './index';
import { CERTS, certCovers, clientIpSeen, cutDuringScaleIn, exportStatus, forwardedFor, keepAlive502s, listenerError, matcherAccepts, targetHealth } from './spire';

const ID = 'cloud.load-balancer-spire';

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

describe('the load balancer model', () => {
  test('certificates: region and names', () => {
    expect(listenerError(CERTS.wildcard)).toBeUndefined();
    expect(listenerError(CERTS.cloudfront)).toContain('(CertificateNotFound) when calling the CreateListener operation');
    expect(certCovers(['*.example.com'], 'shop.example.com')).toBe(true);
    expect(certCovers(['*.example.com'], 'example.com')).toBe(false);
    expect(certCovers(['*.example.com'], 'a.b.example.com')).toBe(false);
    expect(certCovers(['example.com', 'www.example.com'], 'shop.example.com')).toBe(false);
  });

  test('health checks: the matcher decides', () => {
    expect(matcherAccepts('200', 302)).toBe(false);
    expect(matcherAccepts('200-399', 302)).toBe(true);
    expect(matcherAccepts('200,302', 302)).toBe(true);
    expect(targetHealth('/', '200')).toMatchObject({ state: 'unhealthy', reason: 'Target.ResponseCodeMismatch', description: 'Health checks failed with these codes: [302]' });
    expect(targetHealth('/healthz', '200')).toMatchObject({ state: 'healthy', healthyAt: 120 });
  });

  test('keep-alive must outlive the idle timeout', () => {
    expect(keepAlive502s(5, 60)).toBe(87);
    expect(keepAlive502s(60, 60)).toBeGreaterThan(0);
    expect(keepAlive502s(65, 60)).toBe(0);
    expect(keepAlive502s(3, 4)).toBeGreaterThan(0);
    expect(exportStatus(60)).toBe(200);
    expect(exportStatus(30)).toBe(504);
    expect(cutDuringScaleIn(10)).toBe(true);
    expect(cutDuringScaleIn(300)).toBe(false);
  });

  test('X-Forwarded-For: only the rightmost entry is the ALB\'s', () => {
    const forged = forwardedFor('198.51.100.7', '203.0.113.45');
    expect(forged).toBe('198.51.100.7, 203.0.113.45');
    expect(clientIpSeen('xff-first', forged)).toBe('198.51.100.7');
    expect(clientIpSeen('xff-last', forged)).toBe('203.0.113.45');
    expect(clientIpSeen('socket', forged)).toBe('10.0.1.37');
  });

  test('cross-zone: zones get equal shares unless it is on', () => {
    const four = placeInstances(4);
    expect(four.map((target) => target.az)).toEqual(['eu-west-1a', 'eu-west-1b', 'eu-west-1c', 'eu-west-1a']);
    const off = shares(four, false);
    expect(four.map((target) => cpu(off.get(target.id) ?? 0))).toEqual([44.4, 88.9, 88.9, 44.4]);
    expect([...shares(four, true).values()].map(cpu)).toEqual([66.7, 66.7, 66.7, 66.7]);
    expect(Math.max(...[...shares(placeInstances(5), false).values()].map(cpu))).toBe(88.9);
    expect(Math.max(...[...shares(placeInstances(6), false).values()].map(cpu))).toBe(44.4);
  });
});

describe('through-the-alb visualization', () => {
  test('three scenarios, three endings', () => {
    const viz = unit('through-the-alb');
    if (viz.kind !== 'visualization') throw new Error('not a visualization');
    const outcomes = Object.fromEntries(viz.scenarios.map((scenario) => [scenario.id, scenario.build().outcome.code]));
    expect(outcomes).toEqual({ 'https-request': 'served', 'keep-alive-race': '502', 'scale-in': 'drained' });
  });
});

describe('production listener lab', () => {
  const found = unit('production-listener');
  if (found.kind !== 'lab') throw new Error('not a lab');
  const lab = found.lab;
  const passing = { cert: 'wildcard', healthPath: '/healthz', matcher: '200', clientIp: 'xff-last', idleTimeout: 60, keepAlive: 65, deregistrationDelay: 300 };

  test('the defaults fail: wrong certificate, 302 health checks, ALB addresses, keep-alive 502s, a short delay', () => {
    const { trace, checks } = run(lab, {});
    expect(checks).toEqual({ listener: true, hostname: false, healthy: false, 'client-ip': false, 'no-502': false, export: true, draining: false });
    expect(trace.outcome.ok).toBe(false);
  });

  test('a regional wildcard, /healthz, the rightmost XFF, keep-alive above the idle timeout and a long delay pass', () => {
    const { trace, checks } = run(lab, passing);
    expect(Object.values(checks).every(Boolean)).toBe(true);
    expect(trace.outcome.ok).toBe(true);
    expect(run(lab, { ...passing, healthPath: '/', matcher: '200-399' }).trace.outcome.ok).toBe(true);
    expect(run(lab, { ...passing, deregistrationDelay: 40 }).trace.outcome.ok).toBe(true);
  });

  test('a certificate from us-east-1 never makes a listener', () => {
    const { checks, trace } = run(lab, { ...passing, cert: 'cloudfront' });
    expect(trace.outcome.code).toBe('no-listener');
    expect(Object.values(checks).some(Boolean)).toBe(false);
  });

  test('the leftmost XFF entry can be forged', () => {
    expect(run(lab, { ...passing, clientIp: 'xff-first' }).trace.facts?.clientIp).toBe('spoofable');
  });

  test('lowering the idle timeout below the keep-alive trades 502s for 504s', () => {
    const { checks } = run(lab, { ...passing, keepAlive: 5, idleTimeout: 4 });
    expect(checks).toMatchObject({ 'no-502': true, export: false });
  });

  test('equal timeouts still race', () => {
    expect(run(lab, { ...passing, keepAlive: 60 }).checks['no-502']).toBe(false);
  });

  test('a deregistration delay shorter than the in-flight export cuts it off', () => {
    expect(run(lab, { ...passing, deregistrationDelay: 30 }).checks.draining).toBe(false);
  });
});

describe('hot zone challenge', () => {
  const found = unit('hot-zone');
  if (found.kind !== 'challenge') throw new Error('not a challenge');
  const challenge = found.challenge;
  const output = (id: string) => String(challenge.diagnostics.find((diagnostic) => diagnostic.id === id)?.run());

  test('the symptom: two instances near 90 % CPU', () => {
    expect(challenge.symptom().facts).toEqual({ crossZone: false, instances: 4, hottest: 88.9, broken: false });
  });

  test('only cross-zone load balancing solves it', () => {
    const solved = Object.fromEntries(challenge.fixes.map((fix) => [fix.id, challenge.attempt(fix.id).solved]));
    expect(solved).toEqual({ 'scale-5': false, lor: false, stickiness: false, 'proxy-protocol': false, 'cross-zone': true });
    expect(challenge.attempt('scale-5').trace.facts).toMatchObject({ instances: 5, hottest: 88.9 });
    expect(challenge.attempt('proxy-protocol').trace.outcome.code).toBe('handshake-failed');
    expect(challenge.attempt('cross-zone').trace.facts).toMatchObject({ hottest: 66.7 });
  });

  test('diagnostics are computed from the broken setup', () => {
    expect(output('instances').split('\n').map((line) => line.split('\t')[1])).toEqual(['eu-west-1a', 'eu-west-1b', 'eu-west-1c', 'eu-west-1a']);
    expect(output('target-health')).not.toContain('unhealthy');
    expect(output('cpu')).toContain('88.9');
    expect(output('dns').split('\n')).toHaveLength(3);
    expect(output('flows')).toContain('eu-west-1c\t12000');
    expect(output('attributes')).toContain('"Value": "false"');
  });
});
