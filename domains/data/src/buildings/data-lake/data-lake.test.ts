import { describe, expect, test } from 'vitest';
import type { UnitContent } from '@techverse/domain-contracts';
import type { LabDefinition } from '@techverse/lab-engine';
import { content } from './index';
import { planScan } from './lake';

const ID = 'data.data-lake';

function unit(name: string): UnitContent {
  const found = content.units[`${ID}.${name}`];
  if (!found) throw new Error(`missing unit ${name}`);
  return found;
}

function lab(): LabDefinition {
  const found = unit('table-layout');
  if (found.kind !== 'lab') throw new Error('not a lab');
  return found.lab;
}

function run(config: Record<string, string>) {
  const definition = lab();
  const defaults = Object.fromEntries(definition.params.map((param) => [param.id, param.default]));
  const merged = { ...defaults, ...config } as Parameters<LabDefinition['simulate']>[0];
  const trace = definition.simulate(merged);
  return { trace, facts: trace.facts ?? {}, checks: Object.fromEntries(definition.evaluate(trace, merged).map((check) => [check.id, check.passed])) };
}

describe('data lake: table layout lab', () => {
  test('the default (gzipped JSON, unpartitioned, streaming files) fails on bytes, pruning and file size', () => {
    const { trace, facts, checks } = run({});
    expect(trace.outcome.ok).toBe(false);
    expect(facts).toMatchObject({ filesListed: 25920, filesOpened: 25920, filesNeeded: 2016, bytesReadMib: 138240, partitions: 0, pruned: false });
    expect(checks).toEqual({ bytes: false, pruning: false, 'file-size': false, partitions: true });
  });

  test('Parquet, partitioned by dt and compacted, is the only layout that passes every check', () => {
    const passing: string[] = [];
    for (const format of ['json', 'csv', 'parquet']) {
      for (const partitioning of ['none', 'dt', 'dt-hour', 'user']) {
        for (const files of ['stream', 'compacted']) {
          const { trace, checks } = run({ format, partitioning, files });
          const all = Object.values(checks).every(Boolean);
          expect(all, `${format}/${partitioning}/${files}`).toBe(trace.outcome.ok);
          if (all) passing.push(`${format}/${partitioning}/${files}`);
        }
      }
    }
    expect(passing).toEqual(['parquet/dt/compacted']);
    expect(run({ format: 'parquet', partitioning: 'dt', files: 'compacted' }).facts).toMatchObject({ partitionsScanned: 7, listCalls: 7, filesOpened: 28, filesNeeded: 28, bytesReadMib: 431, avgFileMib: 256 });
  });

  test('wrong layouts fail for the right reason', () => {
    // Text formats are pruned fine but read every byte of every column.
    expect(run({ format: 'json', partitioning: 'dt', files: 'compacted' }).checks).toEqual({ bytes: false, pruning: true, 'file-size': true, partitions: true });
    // Statistics keep the bytes low, but without a dt column every object is still opened.
    expect(run({ format: 'parquet', partitioning: 'none', files: 'compacted' }).checks).toEqual({ bytes: true, pruning: false, 'file-size': true, partitions: true });
    // Hourly partitions of a 1 GiB day can only hold 43 MiB files.
    expect(run({ format: 'parquet', partitioning: 'dt-hour', files: 'compacted' }).facts).toMatchObject({ avgFileMib: 42.7, filesOpened: 168 });
    expect(run({ format: 'parquet', partitioning: 'dt', files: 'stream' }).checks).toMatchObject({ pruning: true, 'file-size': false });
    expect(run({ format: 'parquet', partitioning: 'user', files: 'compacted' }).checks).toMatchObject({ partitions: false, pruning: false, 'file-size': false });
  });

  test('a filter on event_time cannot prune a dt-partitioned table', () => {
    const layout = { format: 'parquet', partitioning: 'dt', files: 'compacted' } as const;
    const pruned = planScan(layout, 'dt');
    const unpruned = planScan(layout, 'event_time');
    expect([pruned.partitionsScanned, pruned.filesOpened]).toEqual([7, 28]);
    expect([unpruned.partitionsScanned, unpruned.filesOpened, unpruned.filesSkippedByStats]).toEqual([90, 360, 332]);
  });
});

describe('data lake: the day that counted twice', () => {
  const found = unit('counted-twice');
  if (found.kind !== 'challenge') throw new Error('not a challenge');
  const challenge = found.challenge;
  const output = (id: string) => String(challenge.diagnostics.find((diagnostic) => diagnostic.id === id)?.run());

  test('the symptom: 15 March is exactly double, 14 March matches', () => {
    const symptom = challenge.symptom();
    expect(symptom.outcome.ok).toBe(false);
    const facts = symptom.facts ?? {};
    expect(facts.revenue15).toBe(2 * Number(facts.payments15));
    expect(facts.wrongDays).toBe(1);
  });

  test('only the table format with atomic commits survives the next crash', () => {
    const solved = Object.fromEntries(challenge.fixes.map((fix) => [fix.id, challenge.attempt(fix.id).solved]));
    expect(solved).toEqual({ repair: false, distinct: false, rerun: false, 'delete-small': false, iceberg: true });
    // Deleting the small files repairs 15 March; the crash on 16 March doubles that day instead.
    expect(challenge.attempt('delete-small').trace.facts).toMatchObject({ wrongDays: 1, crashSafe: false });
    expect(challenge.attempt('rerun').trace.facts).toMatchObject({ wrongDays: 2 });
    expect(challenge.attempt('iceberg').trace.facts).toMatchObject({ wrongDays: 0, crashSafe: true });
  });

  test('diagnostics are computed from the broken table', () => {
    expect(output('listing')).toMatch(/dt=2026-03-14\nTotal Objects: 1\n/);
    expect(output('listing')).toMatch(/dt=2026-03-15\nTotal Objects: 289\n/);
    const dupes = output('dupes').split('\n');
    const [, rows14, purchases14] = dupes[2].split('|').map((cell) => Number(cell.trim()));
    const [, rows15, purchases15] = dupes[3].split('|').map((cell) => Number(cell.trim()));
    expect(rows14).toBe(purchases14);
    expect(rows15).toBe(2 * purchases15);
    expect(output('path')).toMatch(/^ part-00000-c7e1\.snappy\.parquet \|\s+\d{4}$/m);
    expect(output('job-log')).toContain('deleting 288 input objects');
  });
});
