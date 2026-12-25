import { describe, expect, test } from 'vitest';
import type { UnitContent } from '@techverse/domain-contracts';
import type { LabConfig, LabDefinition } from '@techverse/lab-engine';
import { applyBatch, CHANGES, compare, logBatches, poll, reduceBatch, sourceAt, type ReplicaRow } from './cdc';
import { content } from './index';
import { simulateWeek } from './wal-disk-challenge';

function unit(name: string): UnitContent {
  const found = content.units[`data.etl-factory.${name}`];
  if (!found) throw new Error(`missing unit ${name}`);
  return found;
}

describe('the change log', () => {
  test('the source ends with five orders', () => {
    expect([...sourceAt(110).keys()].sort()).toEqual([1000, 1002, 1003, 1004, 1006]);
  });

  test('a poll skips a row whose transaction committed after the watermark passed it', () => {
    expect(poll('09:16', '08:50').map((entry) => entry.order_id).sort()).toEqual([1002, 1003, 1005]);
    expect(poll('09:30', '09:15').map((entry) => entry.order_id)).toEqual([1002]);
    expect(poll('09:30', '09:00').map((entry) => entry.order_id)).toContain(1006);
  });

  test('updated_at cannot tell two changes of one transaction apart, the LSN can', () => {
    const batch = CHANGES.filter((entry) => entry.lsn === 103 || entry.lsn === 104);
    expect(reduceBatch(batch, 'updated_at').map((entry) => entry.lsn)).toEqual([103]);
    expect(reduceBatch(batch, 'lsn').map((entry) => entry.lsn)).toEqual([104]);
  });

  test('MERGE refuses two changes of one key; a guard refuses old ones', () => {
    const batches = logBatches(true);
    const start = applyBatch([], batches[0].events, { reduce: 'none', write: 'merge', deletes: 'soft' }, new Set()).target;
    expect(applyBatch(start, batches[1].events, { reduce: 'none', write: 'merge', deletes: 'soft' }, new Set()).conflict).toBe(1003);
    const plan = { reduce: 'lsn', write: 'merge-guard', deletes: 'soft' } as const;
    const settled = batches.slice(0, 3).reduce<ReplicaRow[]>((target, batch) => applyBatch(target, batch.events, plan, new Set()).target, []);
    const replayed = applyBatch(settled, batches[3].events, plan, new Set([1001, 1005]));
    expect(replayed).toMatchObject({ refused: 3, regressed: [] });
    expect(compare(replayed.target, sourceAt(109))).toEqual({ missing: [], stale: [], ghosts: [], duplicates: 0 });
  });
});

test('capture-changes: polling drifts, the log does not, a replay is harmless with a guard', () => {
  const viz = unit('capture-changes');
  if (viz.kind !== 'visualization') throw new Error('not a visualization');
  const traces = Object.fromEntries(viz.scenarios.map((scenario) => [scenario.id, scenario.build()]));
  expect(traces.polling.outcome).toMatchObject({ ok: false, code: 'changes-missed' });
  expect(traces.polling.facts).toEqual({ missing: 1, ghosts: 2, stale: 0 });
  expect(traces.log.outcome).toMatchObject({ ok: true, code: 'in-sync' });
  expect(traces.replay.outcome).toMatchObject({ ok: true, code: 'idempotent' });
  expect(traces.replay.facts).toMatchObject({ resurrected: 1 });
});

describe('replica lab', () => {
  const found = unit('faithful-replica');
  if (found.kind !== 'lab') throw new Error('not a lab');
  const lab: LabDefinition = found.lab;
  const run = (config: LabConfig) => {
    const merged = { ...Object.fromEntries(lab.params.map((param) => [param.id, param.default])), ...config } as LabConfig;
    const trace = lab.simulate(merged);
    return { ok: trace.outcome.ok, code: trace.outcome.code, checks: Object.fromEntries(lab.evaluate(trace, merged).map((check) => [check.id, check.passed])) };
  };
  const passing: LabConfig = { capture: 'log', snapshot: true, reduce: 'lsn', write: 'merge-guard', deletes: 'soft' };

  test('the default polls: it loses a late commit and keeps deleted orders', () => {
    expect(run({}).checks).toEqual({ running: true, complete: false, current: true, deleted: false, forward: true });
  });

  test('exactly one configuration passes', () => {
    const passed: LabConfig[] = [];
    const visit = (index: number, config: LabConfig) => {
      const param = lab.params[index];
      if (!param) {
        const result = run(config);
        expect(Object.values(result.checks).every(Boolean), JSON.stringify(config)).toBe(result.ok);
        if (result.ok) passed.push(config);
      } else if (param.kind === 'toggle') [true, false].forEach((value) => visit(index + 1, { ...config, [param.id]: value }));
      else if (param.kind === 'select') param.options.forEach((option) => visit(index + 1, { ...config, [param.id]: option.value }));
    };
    visit(0, {});
    expect(passed).toEqual([passing]);
  });

  test('each tempting choice fails for its own reason', () => {
    expect(run({ ...passing, snapshot: false }).checks.complete).toBe(false);
    expect(run({ ...passing, reduce: 'none' }).code).toBe('stopped');
    expect(run({ ...passing, reduce: 'updated_at' }).checks.current).toBe(false);
    expect(run({ ...passing, write: 'append' }).checks.current).toBe(false);
    expect(run({ ...passing, write: 'merge' }).code).toBe('went-back');
    expect(run({ ...passing, deletes: 'hard' }).code).toBe('went-back');
    expect(run({ ...passing, deletes: 'ignore' }).checks.deleted).toBe(false);
  });
});

describe('WAL challenge', () => {
  const found = unit('disk-full-of-wal');
  if (found.kind !== 'challenge') throw new Error('not a challenge');
  const challenge = found.challenge;
  const output = (id: string) => String(challenge.diagnostics.find((diagnostic) => diagnostic.id === id)?.run());

  test('a quiet database holds back the WAL of a busy one', () => {
    expect(simulateWeek({ disk: 500, heartbeat: false }).fullAt).toBe(41);
    expect(simulateWeek({ disk: 500, heartbeat: true })).toMatchObject({ peak: 16, missed: [] });
  });

  test('only heartbeats keep both the disk and the changes', () => {
    const attempts = Object.fromEntries(challenge.fixes.map((fix) => [fix.id, challenge.attempt(fix.id)]));
    expect(Object.fromEntries(Object.entries(attempts).map(([id, attempt]) => [id, attempt.solved]))).toEqual({ restart: false, cap: false, 'recreate-slot': false, 'bigger-disk': false, heartbeat: true });
    expect(attempts.cap.trace.outcome.code).toBe('changes-lost');
    expect(attempts['bigger-disk'].trace.outcome.code).toBe('disk-full');
    expect(attempts['recreate-slot'].trace.facts).toMatchObject({ missed: 1 });
  });

  test('diagnostics agree with the model', () => {
    expect(output('slots')).toContain('297 GB');
    expect(output('config')).not.toContain('heartbeat');
    expect(output('last-event')).toContain('1 day 09:00:00');
    expect(output('databases')).toMatch(/catalog\s+\|\s+0 \|/);
  });
});
