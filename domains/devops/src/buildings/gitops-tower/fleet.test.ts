import { describe, expect, test } from 'vitest';
import { defaultLabConfig, type LabConfig } from '@techverse/lab-engine';
import { AFTER, BEFORE, FLEET, generate, matches, reconcileFleet, runningFleet, runSync, type SyncItem } from './fleet';
import { entriesVanish, hookWaits, inOrder } from './fleet-scenarios';
import { safeFleetLab } from './safe-fleet-lab';
import { vanishedApps } from './vanished-apps';

function run(config: LabConfig) {
  const merged = { ...defaultLabConfig(safeFleetLab), ...config };
  const trace = safeFleetLab.simulate(merged);
  return { ok: trace.outcome.ok, checks: Object.fromEntries(safeFleetLab.evaluate(trace, merged).map((check) => [check.id, check.passed])) };
}
const GOOD: LabConfig = { secrets: 'external', vanish: 'sync', preview: true, project: 'team', migration: 'deadline' };

describe('GitOps at scale', () => {
  test('a pattern matches one level, and exclude beats include', () => {
    expect(matches('apps/*', 'apps/search')).toBe(true);
    expect(matches('apps/*', 'apps/discovery/search')).toBe(false);
    expect(generate([{ path: 'apps/search', exclude: true }, { path: 'apps/*' }], BEFORE).map((app) => app.name)).toEqual(['catalog', 'checkout', 'recommend']);
    expect(generate(FLEET.directories, AFTER).map((app) => app.name)).toEqual(['catalog', 'checkout', 'discovery']);
  });

  test('a vanished entry takes its workloads along, unless the policy says otherwise', () => {
    const change = reconcileFleet(runningFleet(), FLEET, AFTER);
    expect(change.deletedApps.sort()).toEqual(['recommend', 'search']);
    expect(change.deletedWorkloads.map((workload) => workload.kind).sort()).toEqual(['Deployment', 'Deployment', 'PersistentVolumeClaim']);
    const kept = reconcileFleet(runningFleet(), { ...FLEET, applicationsSync: 'create-update' }, AFTER);
    expect(kept.deletedWorkloads).toEqual([]);
    expect(kept.broken).toEqual(expect.arrayContaining(['search', 'recommend']));
    const fleet = runningFleet();
    expect(reconcileFleet(fleet, { ...FLEET, preserve: true }, AFTER).deletedWorkloads).toEqual([]);
    expect(fleet.workloads.filter((workload) => workload.owner === undefined)).toHaveLength(3);
  });

  test('a sync waits for each wave, for ever if nothing limits it', () => {
    const job: SyncItem = { kind: 'Job', name: 'migrate', phase: 'PreSync', wave: 0, readyS: 10, needs: 'db' };
    const secret: SyncItem = { kind: 'Secret', name: 'db', phase: 'Sync', wave: 0, readyS: 1 };
    expect(runSync([job, secret])).toMatchObject({ phase: 'Running', message: 'waiting for completion of hook batch/Job/migrate' });
    expect(runSync([{ ...job, deadlineS: 300 }, secret])).toMatchObject({ phase: 'Failed', endedAt: 300 });
    expect(runSync([{ ...job, phase: 'Sync', wave: 1 }, secret])).toMatchObject({ phase: 'Succeeded', endedAt: 13 });
  });

  test('scenarios: in order, stuck, vanished', () => {
    expect(inOrder().outcome).toMatchObject({ ok: true, code: 'in-order' });
    expect(hookWaits()).toMatchObject({ outcome: { ok: false, code: 'hook-stuck' }, facts: { phase: 'Running', limited: 'Failed' } });
    expect(entriesVanish()).toMatchObject({ outcome: { ok: false, code: 'apps-deleted' }, facts: { deleted: 3 } });
  });

  test('fleet lab: the default fails, a sensible setup passes, and each weaker choice fails its own event', () => {
    expect(run({}).ok).toBe(false);
    expect(run(GOOD).ok).toBe(true);
    expect(run({ ...GOOD, secrets: 'plain' }).checks.unreadable).toBe(false);
    expect(run({ ...GOOD, secrets: 'sealed' }).checks).toMatchObject({ unreadable: true, rebuild: false });
    expect(run({ ...GOOD, preview: false }).checks.rename).toBe(false);
    expect(run({ ...GOOD, project: 'default' }).checks.contained).toBe(false);
    expect(run({ ...GOOD, migration: 'none' }).checks.migration).toBe(false);
    expect(run({ ...GOOD, migration: 'presync' }).checks.migration).toBe(false);
  });

  test('fleet lab: protection against deletion also keeps what should go', () => {
    for (const vanish of ['create-update', 'preserve']) {
      expect(run({ ...GOOD, vanish }).checks).toMatchObject({ rename: true, retired: false });
      expect(run({ ...GOOD, vanish, preview: false }).checks.rename).toBe(false);
    }
  });

  test('vanished apps: only matching both levels solves it', () => {
    expect(vanishedApps.symptom().outcome).toMatchObject({ ok: false, code: 'services-deleted' });
    expect(vanishedApps.fixes.filter((fix) => vanishedApps.attempt(fix.id).solved).map((fix) => fix.id)).toEqual(['both-levels']);
    expect(vanishedApps.attempt('keep-apps').trace.outcome.code).toBe('services-frozen');
    expect(vanishedApps.attempt('preserve').trace.outcome.code).toBe('services-frozen');
    expect(vanishedApps.attempt('deeper').trace.outcome.code).toBe('services-deleted');
    const output = (id: string) => String(vanishedApps.diagnostics.find((diagnostic) => diagnostic.id === id)?.run());
    expect(output('preview')).toContain('discovery');
    expect(output('workloads')).not.toContain('search');
  });
});
