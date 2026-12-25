import { describe, expect, test } from 'vitest';
import type { UnitContent } from '@techverse/domain-contracts';
import type { LabConfig, LabDefinition } from '@techverse/lab-engine';
import { commit, current, emptyTable, expire, pickForRewrite, removeOrphans, resolve, rewrite, stage, usage, type DataFile, type Table } from './iceberg';
import { content } from './index';

function unit(name: string): UnitContent {
  const found = content.units[`data.data-lake.${name}`];
  if (!found) throw new Error(`missing unit ${name}`);
  return found;
}

const file = (path: string, files: number, mib: number, more: Partial<DataFile> = {}): DataFile => ({ path, content: 'data', partition: 'day=1', files, mib, created: 1, ...more });
const append = (table: Table, at: number, add: DataFile[]): Table => commit(table, { at, operation: 'append', base: current(table).id, add }).table;

describe('the table model', () => {
  test('compaction grows the bucket, expiry shrinks it, a tag holds on', () => {
    const start = append(emptyTable(), 1, [file('small', 100, 400)]);
    const compacted = rewrite(start, pickForRewrite(resolve(start).files), 2).table;
    expect(usage(compacted)).toEqual({ live: 400, history: 400, orphans: 0, stored: 800 });
    expect(usage(expire(compacted, 2).table).stored).toBe(400);
    expect(usage(expire({ ...compacted, tags: { audit: 1 } }, 2).table).stored).toBe(800);
  });

  test('an append is retried, a rewrite of changed input is refused', () => {
    const start = append(emptyTable(), 1, [file('a', 10, 100), file('b', 10, 100)]);
    const base = current(start).id;
    const picked = pickForRewrite(resolve(start).files);
    expect(rewrite(append(start, 2, [file('c', 1, 10)]), picked, 3, base)).toMatchObject({ ok: true, retried: true });
    const merged = commit(start, { at: 2, operation: 'overwrite', base, add: [file('a2', 10, 100)], remove: ['a'] }).table;
    expect(rewrite(merged, picked, 3, base)).toMatchObject({ ok: false, conflict: 'a' });
    const hidden = append(start, 2, [file('a-deletes', 1, 1, { content: 'deletes', hides: 'a' })]);
    expect(rewrite(hidden, picked, 3, base)).toMatchObject({ ok: false, conflict: 'a' });
  });

  test('bin-packing ignores a good file with a delete file unless told otherwise', () => {
    const files = [file('good', 1, 450), file('good-deletes', 1, 1, { content: 'deletes', hides: 'good' })];
    expect(pickForRewrite(files)).toEqual([]);
    expect(pickForRewrite(files, { deleteFileThreshold: 1 }).map((entry) => entry.path)).toEqual(['good']);
  });

  test('orphan cleaning cannot tell a running write from a crashed one', () => {
    const running = stage(emptyTable(), [file('part-1', 1, 512, { created: 5 })]);
    expect(removeOrphans(running, 5).removed).toHaveLength(0);
    expect(removeOrphans(running, 6).removed).toHaveLength(1);
  });
});

test('snapshot-care: growth before expiry, a lost compaction, a bill for the readers', () => {
  const viz = unit('snapshot-care');
  if (viz.kind !== 'visualization') throw new Error('not a visualization');
  const traces = Object.fromEntries(viz.scenarios.map((scenario) => [scenario.id, scenario.build()]));
  expect(traces.life.outcome).toMatchObject({ ok: true, code: 'maintained' });
  expect(traces.life.facts).toEqual({ files: 2, grewTo: 2040, stored: 1020, expired: 3 });
  expect(traces.conflict.outcome).toMatchObject({ ok: false, code: 'commit-conflict' });
  expect(traces.conflict.facts).toMatchObject({ appendRetried: true });
  expect(traces['one-row'].facts).toMatchObject({ opened: 49, after: 2 });
});

describe('maintenance lab', () => {
  const found = unit('maintenance-plan');
  if (found.kind !== 'lab') throw new Error('not a lab');
  const lab: LabDefinition = found.lab;
  const failed = (config: LabConfig) => {
    const merged = { ...Object.fromEntries(lab.params.map((param) => [param.id, param.default])), ...config } as LabConfig;
    const trace = lab.simulate(merged);
    const list = lab.evaluate(trace, merged).filter((check) => !check.passed).map((check) => check.id);
    expect(trace.outcome.ok, JSON.stringify(config)).toBe(list.length === 0);
    return list;
  };
  const passing: LabConfig = { commitMinutes: '5', mode: 'merge-on-read', compaction: 'closed', keepDays: '7', orphanHours: '72', tag: true };

  test('doing nothing fails on freshness and storage', () => {
    expect(failed({})).toEqual(['fresh', 'storage']);
  });

  test('the named plan passes, and each part of it is needed', () => {
    expect(failed(passing)).toEqual([]);
    expect(failed({ ...passing, commitMinutes: '1' })).toEqual(['files']);
    expect(failed({ ...passing, commitMinutes: '15' })).toEqual(['fresh']);
    expect(failed({ ...passing, mode: 'copy-on-write' })).toEqual(['storage']);
    expect(failed({ ...passing, compaction: 'never' })).toEqual(['files']);
    expect(failed({ ...passing, compaction: 'today' })).toEqual(['files']);
    expect(failed({ ...passing, keepDays: '1' })).toEqual(['travel']);
    expect(failed({ ...passing, keepDays: '30' })).toEqual(['storage']);
    expect(failed({ ...passing, orphanHours: '0' })).toEqual(['storage']);
    expect(failed({ ...passing, tag: false })).toEqual(['audit']);
  });

  test('more maintenance is not better', () => {
    expect(failed({ ...passing, compaction: 'all' })).toEqual(['storage']);
    expect(failed({ ...passing, orphanHours: '1' })).toEqual(['intact']);
  });
});

describe('erasure challenge', () => {
  const found = unit('erased-but-found');
  if (found.kind !== 'challenge') throw new Error('not a challenge');
  const challenge = found.challenge;
  const output = (id: string) => String(challenge.diagnostics.find((diagnostic) => diagnostic.id === id)?.run());

  test('only a rewrite with the delete threshold erases the rows', () => {
    const attempts = Object.fromEntries(challenge.fixes.map((fix) => [fix.id, challenge.attempt(fix.id)]));
    expect(Object.fromEntries(Object.entries(attempts).map(([id, attempt]) => [id, attempt.solved]))).toEqual({ 'expire-now': false, 'rewrite-data': true, 'copy-on-write': false, 'rewrite-deletes': false, 'delete-objects': false });
    expect(attempts['expire-now'].trace.facts).toMatchObject({ objects: 2, travel: false });
    expect(attempts['delete-objects'].trace.outcome.code).toBe('table-broken');
  });

  test('the table hides what the bucket still holds', () => {
    expect(output('query')).toContain('|     0|');
    expect(output('scan').split('\n')).toHaveLength(3);
    expect(output('scan')).not.toContain('2026-04-01');
    expect(output('files')).toContain('part-0-deletes.parquet');
    expect(output('nights')).toContain('rewritten_data_files_count=288 added_data_files_count=2');
    expect(output('nights')).not.toContain('deleted_data_files_count=289');
  });
});
