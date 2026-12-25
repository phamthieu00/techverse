import type { UnitContent } from '@techverse/domain-contracts';
import type { LabDefinition } from '@techverse/lab-engine';
import { describe, expect, test } from 'vitest';
import { lifetime, mayStore, Tier, type Origin, type Request, type Response } from './cache';
import { BROKEN, notModified, rate, runDay, TARGET, validators, worldFor } from './flapping-etags';
import { content } from './index';

function unit(name: string): UnitContent {
  const found = content.units[`networking.http-exchange.${name}`];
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

const response = (cacheControl: string | null, more: Partial<Response> = {}): Response => ({ body: 'x', bytes: 1000, cacheControl, etag: '"x"', vary: null, ...more });
const get = (headers: Record<string, string> = {}): Request => ({ url: '/', headers });

describe('the cache model', () => {
  test('lifetimes: s-maxage counts for shared caches only, no-cache is never fresh, silence means a guess', () => {
    expect(lifetime(response('max-age=10, s-maxage=60'), true)).toBe(60);
    expect(lifetime(response('max-age=10, s-maxage=60'), false)).toBe(10);
    expect(lifetime(response('no-cache, max-age=10'), false)).toBe(0);
    expect(lifetime(response(null, { sinceModified: 100 * 86_400 }), false)).toBe(10 * 86_400);
  });

  test('storing: private keeps a response out of the CDN, no-store out of both', () => {
    expect([mayStore(response('private'), true), mayStore(response('private'), false)]).toEqual([false, true]);
    expect([mayStore(response('no-store'), true), mayStore(response('no-store'), false)]).toEqual([false, false]);
    expect(mayStore(response('no-cache'), true)).toBe(true);
  });

  test('the age of a copy counts from the origin, also in the browser behind the CDN', () => {
    const cdn = new Tier('cdn', () => response('max-age=60'));
    cdn.handle(get(), 0);
    const browser = new Tier('browser', cdn);
    expect(browser.handle(get(), 50)).toMatchObject({ verdict: 'miss', age: 50, freshFor: 10 });
    expect(browser.handle(get(), 59).verdict).toBe('fresh');
    expect(browser.handle(get(), 60).verdict).toBe('revalidated');
  });

  test('Vary keeps variants apart', () => {
    const origin = (vary: string | null): Origin => (request) => response('max-age=60', { body: request.headers['accept-encoding'] ?? '', vary });
    for (const [vary, expected] of [[null, 'br'], ['Accept-Encoding', 'identity']] as const) {
      const cdn = new Tier('cdn', origin(vary));
      cdn.handle(get({ 'accept-encoding': 'br' }), 0);
      expect(cdn.handle(get({ 'accept-encoding': 'identity' }), 1).response.body).toBe(expected);
    }
  });

  test('stale-while-revalidate ends: after the window the client waits again', () => {
    const cdn = new Tier('cdn', () => response('max-age=60, stale-while-revalidate=300'));
    cdn.handle(get(), 0);
    expect(cdn.handle(get(), 100)).toMatchObject({ verdict: 'stale-served', background: true });
    expect(cdn.handle(get(), 100 + 360)).toMatchObject({ verdict: 'revalidated', background: false });
  });
});

describe('http exchange: caching', () => {
  test('visualization outcomes', () => {
    const viz = unit('inside-the-caches');
    if (viz.kind !== 'visualization') throw new Error('not a visualization');
    const traces = viz.scenarios.map((scenario) => scenario.build());
    expect(traces.map((trace) => [trace.outcome.code, trace.outcome.ok])).toEqual([['validated', true], ['served-stale-once', true], ['leaked', false]]);
    expect(traces[0]?.facts).toMatchObject({ third: 304, fourth: 200 });
    expect(traces[1]?.facts).toEqual({ minhSaw: 'price 1,890,000', nextSaw: 'price 1,690,000' });
    expect(traces[2]?.facts).toEqual({ minhSaw: 'account of Lan' });
    for (const trace of traces) {
      expect(trace.steps.length).toBeGreaterThanOrEqual(6);
      expect(trace.steps.length).toBeLessThanOrEqual(14);
      for (const step of trace.steps) expect(step.detail.en.length).toBeGreaterThan(0);
    }
  });

  test('the policy lab: the defaults fail, one policy per resource passes, extremes do not', () => {
    const found = unit('cache-policy-lab');
    if (found.kind !== 'lab') throw new Error('not a lab');
    const { lab } = found;
    expect(run(lab, {}).checks).toEqual({ private: false, release: false, readable: false, repeat: false, rush: true });

    const good = { html: 'public, max-age=0, s-maxage=60', hashed: true, asset: 'public, max-age=31536000, immutable', account: 'private, max-age=300', vary: 'Accept-Encoding', etag: true };
    expect(run(lab, good).passed).toBe(true);
    expect(run(lab, { ...good, account: 'no-store' }).passed).toBe(true);

    const failing = (change: Record<string, unknown>) => Object.entries(run(lab, { ...good, ...change }).checks).filter(([, passed]) => !passed).map(([id]) => id);
    expect(failing({ hashed: false })).toEqual(['release']);
    expect(failing({ html: 'public, max-age=86400' })).toContain('release');
    expect(failing({ html: 'no-cache' })).toEqual(['rush']);
    expect(failing({ html: 'no-store', asset: 'no-store', account: 'no-store' })).toEqual(['repeat', 'rush']);
    expect(failing({ account: 'public, max-age=300' })).toEqual(['private']);
    expect(failing({ vary: 'none' })).toEqual(['readable']);
    expect(failing({ vary: 'Accept-Encoding, User-Agent' })).toEqual(['rush']);
    expect(failing({ etag: false })).toEqual(['repeat']);
  });

  test('the changing ETag: pods disagree about identical files, and only a common file time helps all day', () => {
    expect(new Set([0, 1, 2, 3].map((pod) => validators(BROKEN, 0, pod).etag)).size).toBe(4);
    expect(new Set([0, 1, 2, 3].flatMap((pod) => [validators(worldFor('mtime'), 0, pod).etag, validators(worldFor('mtime'), 1, pod).etag])).size).toBe(1);
    expect(rate(runDay(BROKEN))).toBeGreaterThan(15);
    expect(rate(runDay(BROKEN))).toBeLessThan(35);
    expect(rate(runDay(worldFor('sticky')))).toBeGreaterThan(rate(runDay(BROKEN)));
    expect(rate(runDay(worldFor('sticky')))).toBeLessThan(TARGET);
    expect(rate(runDay(worldFor('mtime')))).toBe(100);

    // nginx wants both conditions: an acceptable date does not outweigh a different ETag.
    const before = worldFor('ims-before');
    expect(notModified(before, validators(before, 0, 3), validators(before, 0, 0))).toBe(false);
    expect(notModified({ ...before, etag: false }, { modified: 20, etag: null }, { modified: 10, etag: null })).toBe(true);

    const found = unit('the-changing-etag');
    if (found.kind !== 'challenge') throw new Error('not a challenge');
    const { challenge } = found;
    expect(challenge.symptom().outcome.ok).toBe(false);
    expect(challenge.hints).toHaveLength(3);
    const solved = Object.fromEntries(challenge.fixes.map((fix) => [fix.id, challenge.attempt(fix.id).solved]));
    expect(solved).toEqual({ gzip: false, 'etag-off': false, sticky: false, mtime: true, 'ims-before': false });
  });

  test('the diagnostics tell one consistent story', () => {
    const found = unit('the-changing-etag');
    if (found.kind !== 'challenge') throw new Error('not a challenge');
    const output = (id: string) => String(found.challenge.diagnostics.find((diagnostic) => diagnostic.id === id)?.run());
    // Every ETag that curl sees decodes to the file time and size of one of the pods.
    const files = output('files');
    const tags = [...output('curl').matchAll(/W\/"([0-9a-f]+)-([0-9a-f]+)"/g)];
    expect(tags).toHaveLength(6);
    for (const [, time = '', size = ''] of tags) {
      expect(files).toContain(new Date(Number.parseInt(time, 16) * 1000).toISOString().slice(0, 19).replace('T', ' '));
      expect(files).toContain(` ${Number.parseInt(size, 16)} `);
    }
    expect(new Set(files.match(/[0-9a-f]{64}/g)).size).toBe(1);
    // In the log of one phone a 304 means equal validators, and a 200 different ones.
    for (const line of output('client').split('\n').slice(1)) {
      const [, , , , , status, , sent, current] = line.split(/\s+/);
      expect(status).toBe(sent === current ? '304' : '200');
    }
  });
});
