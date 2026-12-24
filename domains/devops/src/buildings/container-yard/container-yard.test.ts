import { describe, expect, test } from 'vitest';
import type { UnitContent } from '@techverse/domain-contracts';
import type { LabDefinition } from '@techverse/lab-engine';
import { buildImage, newHost, newRegistry, parseRef, pruneImages, pushImage, runContainer, type BuildCache } from './docker';
import { content } from './index';
import { CONTEXT_FLOOR, CONTEXT_ROUND, DOCKERFILE_MULTI_STAGE, DOCKERFILE_ORDERED, DOCKERFILE_UNORDERED, quote, REGISTRY_HOST, REPO } from './story';

const ID = 'devops.container-yard';

function unit(name: string): UnitContent {
  const found = content.units[`${ID}.${name}`];
  if (!found) throw new Error(`missing unit ${name}`);
  return found;
}

function run(config: Record<string, unknown>) {
  const found = unit('run-and-connect');
  if (found.kind !== 'lab') throw new Error('not a lab');
  const lab: LabDefinition = found.lab;
  const defaults = Object.fromEntries(lab.params.map((param) => [param.id, param.default]));
  const merged = { ...defaults, ...config } as Parameters<LabDefinition['simulate']>[0];
  const trace = lab.simulate(merged);
  return { trace, checks: Object.fromEntries(lab.evaluate(trace, merged).map((check) => [check.id, check.passed])) };
}

const PASSING = { publish: '8080:3000', bind: '0.0.0.0', network: 'shop-net', mount: 'pgdata:/var/lib/postgresql/data' };

describe('docker model', () => {
  test('the first cache miss reruns the rest of the stage, and only from there', () => {
    const cache: BuildCache = new Map();
    buildImage(DOCKERFILE_ORDERED, CONTEXT_FLOOR, cache, 1);
    const again = buildImage(DOCKERFILE_ORDERED, CONTEXT_FLOOR, cache, 2);
    expect(again.steps.every((step) => step.cached)).toBe(true);

    const edited = buildImage(DOCKERFILE_ORDERED, CONTEXT_ROUND, cache, 3);
    expect(edited.steps.map((step) => step.cached)).toEqual([true, true, true, true, false, false]);
    expect(edited.image.files['/app/dist/total.js']).toContain('Math.round');

    const unorderedCache: BuildCache = new Map();
    buildImage(DOCKERFILE_UNORDERED, CONTEXT_FLOOR, unorderedCache, 1);
    const busted = buildImage(DOCKERFILE_UNORDERED, CONTEXT_ROUND, unorderedCache, 2);
    expect(busted.steps.find((step) => step.text === 'RUN npm ci')?.cached).toBe(false);
  });

  test('multi-stage images carry only the last stage', () => {
    const multi = buildImage(DOCKERFILE_MULTI_STAGE, CONTEXT_ROUND, new Map(), 1).image;
    const single = buildImage(DOCKERFILE_ORDERED, CONTEXT_ROUND, new Map(), 1).image;
    expect(multi.bytes).toBeLessThan(single.bytes);
    expect(Object.keys(multi.files).some((path) => path.startsWith('/app/src/'))).toBe(false);
    expect(Object.keys(single.files).some((path) => path.startsWith('/app/src/'))).toBe(true);
  });

  test('a host only pulls a tag it does not have; a digest always names one image', () => {
    const cache: BuildCache = new Map();
    const registry = newRegistry(REGISTRY_HOST);
    const host = newHost('h');
    const old = buildImage(DOCKERFILE_MULTI_STAGE, CONTEXT_FLOOR, cache, 1).image;
    const fixed = buildImage(DOCKERFILE_MULTI_STAGE, CONTEXT_ROUND, cache, 2).image;
    const tag = `${REPO}:1.4.2`;
    expect(parseRef(tag)).toEqual({ repository: REPO, tag: '1.4.2' });

    pushImage(registry, tag, old);
    expect(runContainer(host, registry, 'a', tag).pulled).toBe(true);
    const second = pushImage(registry, tag, fixed);
    expect(second.uploaded).toBe(1);

    expect(runContainer(host, registry, 'b', tag).container?.imageId).toBe(old.id);
    expect(runContainer(host, registry, 'c', tag, 'always').container?.imageId).toBe(fixed.id);
    expect(runContainer(host, registry, 'd', `${REPO}@${fixed.manifest}`).container?.imageId).toBe(fixed.id);
    expect(pruneImages(host)).toEqual(['Total reclaimed space: 0B']);
    expect(JSON.parse(quote(old, 10.99))).toMatchObject({ gross: 13.07 });
    expect(JSON.parse(quote(fixed, 10.99))).toMatchObject({ gross: 13.08 });
  });
});

describe('container yard', () => {
  test('build cache scenarios: ordered and multi-stage reuse npm ci, unordered does not', () => {
    const viz = unit('build-cache');
    if (viz.kind !== 'visualization') throw new Error('not a visualization');
    const results = Object.fromEntries(viz.scenarios.map((scenario) => [scenario.id, scenario.build()]));
    expect(results.ordered?.outcome).toMatchObject({ ok: true, code: 'cache-reused' });
    expect(results.unordered?.outcome).toMatchObject({ ok: false, code: 'cache-busted' });
    expect(Number(results.unordered?.facts?.uploadedBytes)).toBeGreaterThan(100e6);
    expect(Number(results.ordered?.facts?.uploadedBytes)).toBeLessThan(5e6);
    expect(Number(results['multi-stage']?.facts?.imageBytes)).toBeLessThan(Number(results.ordered?.facts?.imageBytes));
  });

  test('run lab: the defaults fail every check, the intended flags pass them all', () => {
    expect(run({}).checks).toEqual({ reachable: false, 'db-by-name': false, 'data-survives': false });
    expect(run({}).trace.facts?.curl).toContain('curl: (7)');

    const intended = run(PASSING);
    expect(intended.checks).toEqual({ reachable: true, 'db-by-name': true, 'data-survives': true });
    expect(intended.trace.outcome.ok).toBe(true);

    // Each wrong choice, alone, breaks exactly the check it is about.
    expect(run({ ...PASSING, publish: '3000:8080' }).checks).toMatchObject({ reachable: false, 'db-by-name': true, 'data-survives': true });
    expect(run({ ...PASSING, bind: '127.0.0.1' }).trace.facts?.curl).toBe('curl: (56) Recv failure: Connection reset by peer');
    expect(run({ ...PASSING, network: 'bridge' }).checks).toMatchObject({ reachable: true, 'db-by-name': false });
    expect(run({ ...PASSING, mount: 'pgdata:/data' }).checks).toMatchObject({ 'data-survives': false });
    expect(run({ ...PASSING, mount: 'none' }).trace.facts?.volumes).toBe(2);
  });

  test('stale tag: only running by digest gets the fix onto staging', () => {
    const found = unit('stale-tag');
    if (found.kind !== 'challenge') throw new Error('not a challenge');
    const challenge = found.challenge;
    expect(challenge.symptom().outcome.code).toBe('old-code-running');

    const solved = Object.fromEntries(challenge.fixes.map((fix) => [fix.id, challenge.attempt(fix.id).solved]));
    expect(solved).toEqual({ restart: false, recreate: false, prune: false, rebuild: false, digest: true });

    const output = (id: string) => String(challenge.diagnostics.find((diagnostic) => diagnostic.id === id)?.run());
    expect(output('quote')).toContain('"gross":13.07');
    expect(output('grep')).toContain('Math.floor');
    const registryDigest = /Digest:\s+(sha256:[0-9a-f]+)/.exec(output('registry'))?.[1];
    expect(registryDigest).toBeDefined();
    expect(output('images')).not.toContain(registryDigest);
    expect(output('images')).toContain('2 days ago');
    expect(output('ps')).toContain('Up 4 minutes');
  });
});
