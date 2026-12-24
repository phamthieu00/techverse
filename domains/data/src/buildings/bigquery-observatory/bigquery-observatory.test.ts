import { describe, expect, test } from 'vitest';
import type { UnitContent } from '@techverse/domain-contracts';
import type { LabDefinition } from '@techverse/lab-engine';
import { billedBytes, bqTable, capMessage, COLUMNS, dayNumber, dayString, dryRunMessage, FIRST_DAY, GIB, MIB, planQuery, pruneBlocks, RETAINED_DAYS, TODAY, ALL_COLUMNS } from './bigquery';
import { content } from './index';
import { lesson as lessonEn } from './lessons/bigquery-primer.en';
import { lesson as lessonVi } from './lessons/bigquery-primer.vi';
import { CAP, planPanel } from './panel';
import { firstBadDay, simulateDay } from './quota-challenge';

const ID = 'data.bigquery-observatory';

function unit(name: string): UnitContent {
  const found = content.units[`${ID}.${name}`];
  if (!found) throw new Error(`missing unit ${name}`);
  return found;
}

function lab(): LabDefinition {
  const found = unit('purchases-panel');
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

const GOOD = { projection: 'needed', filter: 'range', partitioning: 'day', clustering: 'event-first' };

describe('bigquery observatory: the table model', () => {
  test('calendar arithmetic round-trips across leap days and year ends', () => {
    expect(dayNumber('1970-01-01')).toBe(0);
    expect(dayString(dayNumber('2024-02-28') + 1)).toBe('2024-02-29');
    expect(dayString(dayNumber('2025-12-31') + 1)).toBe('2026-01-01');
    expect(dayString(FIRST_DAY)).toBe('2024-09-22');
    expect(TODAY - FIRST_DAY + 1).toBe(RETAINED_DAYS);
  });

  test('column sizes follow the documented logical sizes', () => {
    const size = (name: string, event: 'purchase' | 'search' = 'purchase') => COLUMNS.find((column) => column.name === name)?.bytes(event);
    expect([size('event_ts'), size('user_id'), size('country'), size('event_name'), size('revenue'), size('revenue', 'search')]).toEqual([8, 8, 4, 10, 16, 0]);
  });

  test('billing rounds up to the next MiB with a 10 MiB minimum', () => {
    expect(billedBytes(1)).toBe(10 * MIB);
    expect(billedBytes(10 * MIB + 1)).toBe(11 * MIB);
  });

  test('block pruning reads the blocks an event touches, neighbours included', () => {
    const mix = { add_to_cart: 700_000, begin_checkout: 300_000, page_view: 5_600_000, product_view: 2_700_000, purchase: 200_000, search: 500_000 };
    // Purchases are rows 9,300,000 to 9,500,000: inside the block that starts at 9,000,000.
    expect(pruneBlocks(mix, 'purchase')).toEqual({ total: 20, scanned: 1, mix: { add_to_cart: 0, begin_checkout: 0, page_view: 0, product_view: 300_000, purchase: 200_000, search: 0 } });
  });

  test('bq output has the shape the CLI prints', () => {
    expect(bqTable([{ name: 'name', type: 'STRING' }, { name: 'number', type: 'INT64' }, { name: 'share', type: 'FLOAT64' }], [['Robert', 10021, 2]])).toBe(
      ['+--------+--------+-------+', '|  name  | number | share |', '+--------+--------+-------+', '| Robert |  10021 |   2.0 |', '+--------+--------+-------+'].join('\n'),
    );
    expect(dryRunMessage({ estimate: 5, accuracy: 'PRECISE' })).toMatch(/will process 5 bytes of data\.$/);
    expect(dryRunMessage({ estimate: 5, accuracy: 'UPPER_BOUND' })).toMatch(/will process upper bound of 5 bytes of data\.$/);
  });

  test('the byte counts quoted in both lessons are the model’s', () => {
    const star = planQuery({ partitioning: 'day', clustering: 'none' }, { columns: ALL_COLUMNS, from: FIRST_DAY, to: TODAY, prunable: false });
    const panel = planPanel({ projection: 'needed', filter: 'range', partitioning: 'day', clustering: 'event-first' });
    for (const lesson of [lessonEn, lessonVi]) {
      const text = JSON.stringify(lesson.blocks);
      expect(text).toContain(dryRunMessage(star));
      expect(text).toContain(capMessage(CAP, star.estimate).split('Query exceeded')[1]);
      expect(text).toContain(`upper bound of ${panel.estimate} bytes`);
    }
  });
});

describe('bigquery observatory: purchases screen lab', () => {
  test('the default (SELECT *, ISO week filter, plain table) is refused', () => {
    const { trace, facts, checks } = run({});
    expect(trace.outcome.ok).toBe(false);
    expect(checks).toEqual({ table: true, pruned: false, cap: false, monthly: false });
    expect(facts).toMatchObject({ created: true, accepted: false, partitionsTotal: 0 });
  });

  test('only named columns, a prunable filter, daily partitions and event_name first pass every check', () => {
    const passing: string[] = [];
    for (const projection of ['star', 'needed']) {
      for (const filter of ['iso-week', 'date', 'range']) {
        for (const partitioning of ['none', 'day', 'hour']) {
          for (const clustering of ['none', 'user', 'country-first', 'event-first']) {
            const { trace, checks } = run({ projection, filter, partitioning, clustering });
            const all = Object.values(checks).every(Boolean);
            expect(all, `${projection}/${filter}/${partitioning}/${clustering}`).toBe(trace.outcome.ok);
            if (all) passing.push(`${projection}/${filter}/${partitioning}/${clustering}`);
          }
        }
      }
    }
    expect(passing).toEqual(['needed/date/day/event-first', 'needed/range/day/event-first']);
    const { facts } = run(GOOD);
    expect(facts).toMatchObject({ partitionsScanned: 7, partitionsTotal: 540, accepted: true });
    expect(Number(facts.billedBytes)).toBeLessThan(Number(facts.estimateBytes) / 10);
  });

  test('each wrong choice fails for its own reason', () => {
    // Partitions are pruned, but every wide column is still read.
    expect(run({ ...GOOD, projection: 'star' }).checks).toEqual({ table: true, pruned: true, cap: false, monthly: false });
    // A function around the column: all 540 partitions.
    expect(run({ ...GOOD, filter: 'iso-week' }).facts).toMatchObject({ partitionsScanned: 540, accepted: false });
    // 540 × 24 hourly partitions are over the limit of 10,000.
    expect(run({ ...GOOD, partitioning: 'hour' })).toMatchObject({ checks: { table: false }, facts: { partitionsTotal: 12_960, created: false } });
    // Without clustering, or with the wrong first column, the job is accepted but over budget.
    for (const clustering of ['none', 'user', 'country-first']) {
      expect(run({ ...GOOD, clustering }).checks, clustering).toEqual({ table: true, pruned: true, cap: true, monthly: false });
    }
  });

  test('clustering alone is refused, because the limit sees the estimate and not the pruned scan', () => {
    const { facts, checks } = run({ ...GOOD, partitioning: 'none' });
    expect(checks).toMatchObject({ pruned: false, cap: false });
    expect(Number(facts.estimateBytes)).toBeGreaterThan(400 * GIB);
    expect(Number(facts.billedBytes)).toBeLessThan(12 * GIB);
  });
});

describe('bigquery observatory: the quota that runs out by eleven', () => {
  const found = unit('quota-by-eleven');
  if (found.kind !== 'challenge') throw new Error('not a challenge');
  const challenge = found.challenge;
  const output = (id: string) => String(challenge.diagnostics.find((diagnostic) => diagnostic.id === id)?.run());

  test('the symptom: the job grew with the table until its last runs no longer fit', () => {
    const symptom = challenge.symptom();
    expect(symptom.outcome.ok).toBe(false);
    expect(symptom.facts).toMatchObject({ loadsRefused: 3, partitionsScanned: 540 });
    // 04:05 UTC on the 16th is 11:05 in Hanoi, as the brief says.
    expect(output('error')).toMatch(/^2026-03-16 04:05 UTC/);
    const first = firstBadDay();
    expect(simulateDay('broken', first - 1).loadsRefused).toBe(0);
    expect(simulateDay('broken', first).loadsRefused).toBe(1);
    expect(challenge.brief.en).toContain(dayString(first));
    expect(challenge.brief.vi).toContain(dayString(first));
  });

  test('only a constant bound on the partitioning column solves it', () => {
    const solved = Object.fromEntries(challenge.fixes.map((fix) => [fix.id, challenge.attempt(fix.id).solved]));
    expect(solved).toEqual({ 'raise-quota': false, limit: false, cluster: false, 'require-filter': false, bounded: true });
    expect(challenge.attempt('raise-quota').trace.facts).toMatchObject({ loadsRefused: 0, loadsRefusedLater: 1 });
    expect(challenge.attempt('limit').trace.facts?.bytesPerLoad).toBe(challenge.symptom().facts?.bytesPerLoad);
    expect(challenge.attempt('cluster').trace.facts).toMatchObject({ loadsRefused: 3, loadsRefusedLater: 3 });
    expect(challenge.attempt('require-filter').trace.facts).toMatchObject({ loadsRefused: 24, dashboardsRefused: 0 });
    expect(challenge.attempt('bounded').trace.facts).toMatchObject({ loadsRefused: 0, loadsRefusedLater: 0, partitionsScanned: 3 });
  });

  test('diagnostics are computed from the broken job', () => {
    const perRun = output('history').split('\n').slice(3, -1).map((line) => Number(line.split('|')[3]));
    expect(perRun).toHaveLength(6);
    expect([...perRun].sort((a, b) => a - b)).toEqual(perRun);
    const estimate = Number(/will process (\d+) bytes/.exec(output('dry-run'))?.[1]);
    expect(estimate / GIB).toBeCloseTo(perRun[5], 0);
    expect(output('by-account').split('\n')[3]).toContain('load-purchases@');
    expect(JSON.parse(output('table'))).toMatchObject({ timePartitioning: { field: 'event_ts', type: 'DAY' }, clustering: null, numPartitions: '540' });
    expect(output('partitions')).toContain('| 20260315     |');
  });
});
