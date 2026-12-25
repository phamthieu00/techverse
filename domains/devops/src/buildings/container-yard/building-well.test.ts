import { describe, expect, test } from 'vitest';
import { defaultLabConfig, type LabConfig } from '@techverse/lab-engine';
import { deletedLater, leakedCache, secretMount } from './leak-scenarios';
import { dockerfile, runRecipe } from './recipe';
import { recipeLab } from './recipe-lab';
import { wrongBinary } from './wrong-binary';

function run(config: LabConfig) {
  const merged = { ...defaultLabConfig(recipeLab), ...config };
  const trace = recipeLab.simulate(merged);
  return { trace, checks: Object.fromEntries(recipeLab.evaluate(trace, merged).map((check) => [check.id, check.passed])) };
}
const GOOD: LabConfig = { base: 'slim', platforms: 'both', strategy: 'split', secret: 'secret', cache: 'max' };

describe('building images well', () => {
  test('a deleted file stays in its layer, a max cache keeps the build stage, a mount leaves nothing', () => {
    expect(deletedLater()).toMatchObject({ outcome: { ok: false, code: 'leaked-in-image' }, facts: { visible: false, inImage: 1 } });
    expect(leakedCache()).toMatchObject({ outcome: { ok: false, code: 'leaked-in-cache' }, facts: { inImage: 0, inCache: 1 } });
    expect(secretMount()).toMatchObject({ outcome: { ok: true, code: 'clean' }, facts: { inImage: 0, inCache: 0 } });
  });

  test('the add-on follows the architecture its stage runs as', () => {
    const recipe = { base: 'slim', platforms: ['amd64', 'arm64'], secret: 'secret', cache: 'max' } as const;
    const addons = (strategy: 'split' | 'all-native') => runRecipe({ ...recipe, platforms: [...recipe.platforms], strategy }).images.map((image) => image.addon);
    expect(addons('split')).toEqual(['amd64', 'arm64']);
    expect(addons('all-native')).toEqual(['amd64', 'amd64']);
    expect(dockerfile({ ...recipe, platforms: ['amd64'], strategy: 'split' })).toContain('FROM node:22-slim AS deps');
  });

  test('recipe lab: the default fails, slim and distroless pass', () => {
    expect(run({}).trace.outcome.ok).toBe(false);
    expect(run(GOOD).trace.outcome).toMatchObject({ ok: true, code: 'shippable' });
    expect(run({ ...GOOD, base: 'distroless' }).trace.outcome.ok).toBe(true);
  });

  test('recipe lab: tempting choices fail for their own reason', () => {
    expect(run({ ...GOOD, base: 'alpine' }).checks).toMatchObject({ amd64: false, arm64: false, size: true });
    expect(run({ ...GOOD, base: 'node' }).checks.size).toBe(false);
    expect(run({ ...GOOD, platforms: 'amd64' }).checks).toMatchObject({ amd64: true, arm64: false });
    expect(run({ ...GOOD, strategy: 'all-native' }).checks).toMatchObject({ amd64: true, arm64: false });
    expect(run({ ...GOOD, strategy: 'emulate' }).checks.rebuild).toBe(false);
    expect(run({ ...GOOD, cache: 'min' }).checks).toMatchObject({ rebuild: false, token: true });
    expect(run({ ...GOOD, secret: 'copy-rm' }).checks.token).toBe(false);
    expect(run({ ...GOOD, secret: 'arg' }).checks.token).toBe(false);
  });

  test('wrong binary: only passing the target architecture runs all four replicas', () => {
    expect(wrongBinary.symptom().outcome).toMatchObject({ ok: false, code: 'exec-format' });
    expect(Object.fromEntries(wrongBinary.fixes.map((fix) => [fix.id, wrongBinary.attempt(fix.id).trace.outcome.code]))).toEqual({
      'no-cache': 'exec-format',
      'pull-always': 'exec-format',
      'node-selector': 'pending',
      'amd64-only': 'no-platform',
      'target-arch': 'all-running',
    });
    const output = (id: string) => String(wrongBinary.diagnostics.find((diagnostic) => diagnostic.id === id)?.run());
    expect(output('index')).toContain('linux/arm64');
    expect(output('binary').match(/x86-64/g)).toHaveLength(2);
    expect(output('logs')).toContain('exec format error');
    expect(output('dockerfile')).not.toContain('TARGETARCH');
    // digest() already carries its algorithm, and a pod name never contains a colon.
    for (const diagnostic of wrongBinary.diagnostics) expect(String(diagnostic.run())).not.toMatch(/sha256:sha256|label-printer-\S*:/);
  });
});
