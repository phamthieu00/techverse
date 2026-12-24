import { describe, expect, test } from 'vitest';
import type { UnitContent } from '@techverse/domain-contracts';
import type { LabConfig, LabDefinition } from '@techverse/lab-engine';
import { content } from './index';
import { applyStatus, CLASS_MEMORY_8_GIB, defaultMaxConnections, fillPools, modifyStatic, reboot, restorable, restoreWindow, survive, type Plan } from './reservoir';

const ID = 'cloud.rds-reservoir';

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

const plan = (patch: Partial<Plan>): Plan => ({ deployment: 'multi-az', connect: 'endpoint', jvmTtl: 30, socketTimeout: 30, delivery: 'idempotent', ...patch });

describe('the RDS model', () => {
  test('default max_connections follows instance memory and is capped', () => {
    expect(defaultMaxConnections(CLASS_MEMORY_8_GIB)).toBe(831);
    expect(defaultMaxConnections(64 * 1024 ** 3)).toBe(5000);
  });

  test('a static parameter is saved at once and applied only by a reboot', () => {
    const start = { saved: 200, running: 200 };
    expect(modifyStatic(start, 400, 'immediate')).toMatchObject({ parameter: start, error: expect.stringContaining('cannot use immediate apply method for static parameter') });
    const saved = modifyStatic(start, 400, 'pending-reboot').parameter;
    expect(saved).toEqual({ saved: 400, running: 200 });
    expect(applyStatus(saved)).toBe('pending-reboot');
    expect(applyStatus(reboot(saved))).toBe('in-sync');
  });

  test('pools fill in start order until the slots run out', () => {
    expect(fillPools(12, 15, 200).refused).toBe(0);
    const full = fillPools(20, 15, 200);
    expect(full.granted.slice(11, 15)).toEqual([15, 11, 0, 0]);
    expect(full.refused).toBe(109);
  });

  test('the restore window ends at the last log upload and starts with the retention', () => {
    expect(restoreWindow(39_090, 7)?.latest).toBe(39_000);
    expect(restorable(38_520, 39_090, 7)).toBe(true);
    expect(restorable(39_060, 39_090, 7)).toBe(false);
    expect(restorable(39_090 - 8 * 86_400, 39_090, 7)).toBe(false);
    expect(restorable(38_520, 39_090, 0)).toBe(false);
  });

  test('a lookup made too early is pinned by the JVM cache', () => {
    expect(survive(plan({ jvmTtl: 5, socketTimeout: 13 })).resumedAt).toBe(79);
    expect(survive(plan({ jvmTtl: 30, socketTimeout: 60 })).resumedAt).toBe(93);
    expect(survive(plan({ jvmTtl: 60, socketTimeout: 60 })).resumedAt).toBe(126);
    expect(survive(plan({ jvmTtl: 600, socketTimeout: 30 })).resumedAt).toBeGreaterThan(600);
    // A read timeout that fires after DNS has changed gets the right answer at once, whatever the TTL.
    expect(survive(plan({ jvmTtl: 600, socketTimeout: 80 })).resumedAt).toBe(80);
  });
});

describe('standby, replica, restore visualization', () => {
  const viz = unit('standby-replica-restore');
  if (viz.kind !== 'visualization') throw new Error('not a visualization');
  const traces = Object.fromEntries(viz.scenarios.map((scenario) => [scenario.id, scenario.build()]));

  test('three scenarios, three endings', () => {
    expect(Object.fromEntries(Object.entries(traces).map(([id, trace]) => [id, trace.outcome.code]))).toEqual({ 'multi-az-failover': 'failed-over', 'replica-lag': 'promoted', 'point-in-time': 'rows-restored' });
  });

  test('the facts match the story', () => {
    expect(traces['multi-az-failover']?.facts).toEqual({ lookup: '10.0.22.58', writer: '10.0.22.58' });
    expect(traces['point-in-time']?.facts).toMatchObject({ restorable: true, latest: 39_000 });
  });

  test('no client connection reaches the standby before it is promoted', () => {
    const steps = traces['multi-az-failover']?.steps ?? [];
    const promoted = steps.findIndex((step) => step.kind === 'hop' && step.from === 'rds' && step.to === 'standby');
    const firstUse = steps.findIndex((step) => step.kind === 'hop' && step.from === 'app' && step.to === 'standby');
    expect(promoted).toBeGreaterThan(-1);
    expect(firstUse).toBeGreaterThan(promoted);
  });
});

describe('survive the failover lab', () => {
  const found = unit('survive-the-failover');
  if (found.kind !== 'lab') throw new Error('not a lab');
  const lab = found.lab;
  const direct = { deployment: 'multi-az', connect: 'endpoint', dnsTtl: '30', socketTimeout: 30, delivery: 'idempotent' };
  const proxied = { deployment: 'multi-az', connect: 'proxy', dnsTtl: '-1', socketTimeout: 0, delivery: 'idempotent' };

  test('the defaults fail: 25 minutes, a person, and 40 lost orders', () => {
    const { trace, checks } = run(lab, {});
    expect(checks).toEqual({ resume: false, 'hands-off': false, durable: false, 'exactly-once': true, settlement: true });
    expect(trace.outcome).toMatchObject({ ok: false, code: 'manual-recovery' });
    expect(trace.facts).toMatchObject({ resumedAt: 1500, lostCommitted: 40 });
  });

  test('Multi-AZ with sane client settings passes, directly or through the proxy', () => {
    for (const config of [direct, { ...direct, dnsTtl: '60' }, { ...direct, dnsTtl: '5', socketTimeout: 13 }, { ...direct, socketTimeout: 100 }, proxied, { ...proxied, socketTimeout: 20 }]) {
      const { trace, checks } = run(lab, config);
      expect(Object.values(checks).every(Boolean), JSON.stringify(config)).toBe(true);
      expect(trace.outcome).toMatchObject({ ok: true, code: 'survived' });
    }
  });

  test('Multi-AZ alone does not save a worker without a read timeout or with an eternal DNS cache', () => {
    for (const config of [{ ...direct, socketTimeout: 0 }, { ...direct, dnsTtl: '-1' }]) {
      const { trace, checks } = run(lab, config);
      expect(checks).toMatchObject({ resume: false, 'hands-off': false, durable: true });
      expect(trace.facts).toMatchObject({ manual: 'restart', resumedAt: 1200 });
    }
  });

  test('a ten-minute DNS cache recovers by itself, but too late', () => {
    const { trace, checks } = run(lab, { ...direct, dnsTtl: '600' });
    expect(checks).toMatchObject({ resume: false, 'hands-off': true });
    expect(trace.outcome.code).toBe('too-slow');
  });

  test('the read timeout and the DNS cache add up', () => {
    expect(run(lab, { ...direct, dnsTtl: '60', socketTimeout: 60 }).checks.resume).toBe(false);
    expect(run(lab, { ...direct, socketTimeout: 150 }).checks.resume).toBe(false);
  });

  test('a read timeout at or below 12 s kills the settlement statement, proxy or not', () => {
    expect(run(lab, { ...direct, socketTimeout: 12 }).checks.settlement).toBe(false);
    expect(run(lab, { ...direct, socketTimeout: 13 }).checks.settlement).toBe(true);
    const { trace } = run(lab, { ...proxied, socketTimeout: 5 });
    expect(trace.outcome.code).toBe('healthy-query-killed');
  });

  test('delivery decides whether orders are lost or duplicated, even behind the proxy', () => {
    for (const base of [direct, proxied]) {
      expect(run(lab, { ...base, delivery: 'redeliver' }).trace.facts).toMatchObject({ duplicates: 3, dropped: 0 });
      expect(run(lab, { ...base, delivery: 'delete-first' }).trace.facts).toMatchObject({ duplicates: 0, dropped: 7 });
      expect(run(lab, { ...base, delivery: 'redeliver' }).checks['exactly-once']).toBe(false);
    }
  });

  test('neither the proxy nor client settings make up for an asynchronous replica', () => {
    expect(run(lab, { ...proxied, deployment: 'replica' }).checks).toMatchObject({ resume: false, 'hands-off': false, durable: false });
    expect(run(lab, { ...direct, deployment: 'replica' }).checks).toMatchObject({ resume: false, 'hands-off': false, durable: false });
  });

  test('nothing is written to the standby before it has taken over', () => {
    for (const config of [direct, { ...direct, socketTimeout: 100 }, proxied, { ...proxied, socketTimeout: 5 }]) {
      const { steps } = run(lab, config).trace;
      const taken = steps.findIndex((step) => step.kind === 'hop' && step.from === 'rds' && step.to === 'standby');
      const written = steps.findIndex((step) => step.kind === 'hop' && (step.from === 'app' || step.from === 'proxy') && step.to === 'standby');
      expect(taken, JSON.stringify(config)).toBeGreaterThan(-1);
      expect(written, JSON.stringify(config)).toBeGreaterThan(taken);
    }
  });

  test('every combination yields a trace whose verdict agrees with the checks', () => {
    for (const deployment of ['replica', 'multi-az']) {
      for (const connect of ['endpoint', 'proxy']) {
        for (const dnsTtl of ['-1', '600', '60', '30', '5']) {
          for (const socketTimeout of [0, 1, 9, 12, 13, 30, 55, 56, 90, 120, 300]) {
            for (const delivery of ['delete-first', 'redeliver', 'idempotent']) {
              const config = { deployment, connect, dnsTtl, socketTimeout, delivery };
              const { trace, checks } = run(lab, config);
              expect(trace.outcome.ok, JSON.stringify(config)).toBe(Object.values(checks).every(Boolean));
            }
          }
        }
      }
    }
  });
});

describe('pending reboot challenge', () => {
  const found = unit('pending-reboot');
  if (found.kind !== 'challenge') throw new Error('not a challenge');
  const challenge = found.challenge;
  const output = (id: string) => String(challenge.diagnostics.find((diagnostic) => diagnostic.id === id)?.run());

  test('the symptom: 400 saved, 200 running, 109 connections refused', () => {
    expect(challenge.symptom().facts).toMatchObject({ saved: 400, running: 200, refused: 109 });
  });

  test('only the reboot solves it', () => {
    const solved = Object.fromEntries(challenge.fixes.map((fix) => [fix.id, challenge.attempt(fix.id).solved]));
    expect(solved).toEqual({ immediate: false, 'bigger-pool': false, 'maintenance-window': false, 'read-replica': false, reboot: true });
    expect(challenge.attempt('immediate').trace.facts).toMatchObject({ rejected: true, running: 200 });
    expect(challenge.attempt('bigger-pool').trace.facts).toMatchObject({ refused: 309 });
    expect(challenge.attempt('maintenance-window').trace.facts).toMatchObject({ running: 200, refused: 109 });
    expect(challenge.attempt('reboot').trace.facts).toMatchObject({ running: 400, refused: 0 });
  });

  test('diagnostics are computed from the broken instance', () => {
    expect(output('show')).toBe('200');
    expect(JSON.parse(output('parameters'))).toEqual([{ Name: 'max_connections', Value: '400', ApplyType: 'static', ApplyMethod: 'pending-reboot' }]);
    expect(JSON.parse(output('instance'))).toMatchObject({ PendingModifiedValues: {}, ParameterGroups: [{ ParameterApplyStatus: 'pending-reboot' }] });
    expect(output('events')).toContain('2026-12-24T15:10:00+00:00\torders-pg17\tUpdated parameter max_connections to 400 with apply method pending-reboot.');
    expect(output('events')).not.toContain('restarted');
    expect(output('connections').split('\n').map((line) => line.split('\t')[1])).toEqual(['180.0', '180.0', '191.0', '191.0', '191.0']);
    expect(output('activity')).toContain('(13 rows)');
    const missing = output('logs').split('\n').map((line) => Number(line.trim().split(' ')[0]));
    expect(missing).toHaveLength(8);
    expect(missing.reduce((sum, count) => sum + count, 0)).toBe(109);
  });
});
