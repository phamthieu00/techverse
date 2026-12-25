import { describe, expect, test } from 'vitest';
import { defaultLabConfig, type LabConfig } from '@techverse/lab-engine';
import { compressionLab } from './compression-lab';
import { freshArticlesChallenge } from './fresh-articles';
import { bytesPerVector, corpus, measure, migrate, ramGb, type Storage } from './lifecycle';
import { compressAndRescore, forgottenWrites, safeMigration, spaceCheck } from './lifecycle-scenarios';
import { norm } from './vectors';

function run(config: LabConfig) {
  const merged = { ...defaultLabConfig(compressionLab), ...config };
  const trace = compressionLab.simulate(merged);
  return { trace, failed: compressionLab.evaluate(trace, merged).filter((check) => !check.passed).map((check) => check.id) };
}
const GOOD = { dims: '256', renormalize: true, precision: 'int8', oversample: 2, originals: 'disk' };

describe('two embedding spaces', () => {
  test('both models return unit vectors of one size, and only comparisons within a model mean something', () => {
    const { docs } = corpus();
    for (const space of ['embed-a', 'embed-b'] as const) {
      expect(docs[space][5]).toHaveLength(256);
      expect(norm(docs[space][5] ?? [])).toBeCloseTo(1, 6);
    }
    const s = spaceCheck();
    expect(s.aa).toBeGreaterThan(0.7);
    expect(s.bb).toBeGreaterThan(0.7);
    expect(Math.abs(s.ab)).toBeLessThan(0.2);
  });

  test('a backfill without dual writes loses edits behind it and every new article', () => {
    expect(migrate(true)).toMatchObject({ stale: [], missing: [], edits: 60, created: 20 });
    const lossy = migrate(false);
    expect(lossy.stale.length).toBeGreaterThan(0);
    expect(lossy.stale.length).toBeLessThan(lossy.edits);
    expect(lossy.missing).toHaveLength(lossy.created);
  });
});

describe('compression', () => {
  const storage = (change: Partial<Storage>): Storage => ({ dims: 256, renormalize: true, precision: 'float32', oversample: 1, originals: 'disk', ...change });

  test('memory arithmetic', () => {
    expect(['float32', 'int8', 'binary'].map((p) => bytesPerVector(p as 'float32' | 'int8' | 'binary', 1_024))).toEqual([4_096, 1_024, 128]);
    expect(ramGb(storage({}))).toBeCloseTo(84.8, 1);
    expect(ramGb(storage({ precision: 'binary' }))).toBeCloseTo(5.44, 2);
  });

  test('each reduction loses neighbours, normalizing and rescoring bring them back', () => {
    const recall = (change: Partial<Storage>) => measure(storage(change)).recall;
    expect(recall({})).toBe(1);
    expect(recall({ dims: 64, renormalize: false })).toBeLessThan(recall({ dims: 64 }));
    expect(recall({ precision: 'binary' })).toBeLessThan(recall({ precision: 'int8' }));
    expect(recall({ precision: 'binary', oversample: 10 })).toBeGreaterThan(recall({ precision: 'binary' }) + 0.2);
    expect(recall({ precision: 'binary', oversample: 10, originals: 'none' })).toBe(recall({ precision: 'binary' }));
  });

  test('visualization outcomes', () => {
    expect(safeMigration().facts).toMatchObject({ stale: 0, missing: 0 });
    expect(forgottenWrites().outcome).toMatchObject({ ok: false, code: 'lost-writes' });
    const facts = compressAndRescore().facts;
    expect(Number(facts?.rescored)).toBeGreaterThan(Number(facts?.int8));
  });

  test('lab: default too big, strongest compression too lossy, the largest second pass too slow', () => {
    expect(run({}).failed).toEqual(['memory']);
    expect(run(GOOD).failed).toEqual([]);
    expect(run(GOOD).trace.outcome.code).toBe('fits');
    expect(run({ ...GOOD, renormalize: false }).failed).toEqual(['recall']);
    expect(run({ ...GOOD, oversample: 1 }).failed).toEqual(['recall']);
    expect(run({ ...GOOD, oversample: 20 }).failed).toEqual(['reads']);
    expect(run({ ...GOOD, originals: 'none' }).failed).toEqual(['recall']);
    expect(run({ ...GOOD, originals: 'ram' }).failed).toEqual(['memory']);
    expect(run({ ...GOOD, precision: 'binary', dims: '1024', oversample: 3 }).failed).toEqual(['recall']);
    expect(run({ ...GOOD, dims: '128', oversample: 3 }).failed).toEqual(['recall']);
  });
});

describe('fresh articles challenge', () => {
  const challenge = freshArticlesChallenge;

  test('older articles are found and recent ones are not', () => {
    expect(challenge.symptom().facts).toEqual({ oldFound: 1, freshFound: 0 });
  });

  test('only one model for queries and all rows solves it', () => {
    const solved = Object.fromEntries(challenge.fixes.map((fix) => [fix.id, challenge.attempt(fix.id).solved]));
    expect(solved).toEqual({ 'move-queries': false, 'exact-search': false, reindex: false, 'pin-worker': false, 'pin-and-embed': true });
    expect(challenge.attempt('move-queries').trace.outcome.code).toBe('old-lost');
  });

  test('shape checks look healthy, only embedding the text again tells the rows apart', () => {
    const output = (id: string) => String(challenge.diagnostics.find((diagnostic) => diagnostic.id === id)?.run());
    expect(output('stats').match(/1024\s+1\.000\s+1\.000/g)).toHaveLength(4);
    expect(output('reembed')).toMatch(/article-871\s+2026-11\s+1\.000/);
    expect(output('reembed')).not.toMatch(/2026-12\s+1\.000/);
  });
});
