import { describe, expect, test } from 'vitest';
import { defaultLabConfig, type LabConfig } from '@techverse/lab-engine';
import { apply, plan, summaryLine } from './terraform';
import { AT_APPLY, AT_REVIEW, DATABASE, denied, isStale, orphans, prodConfig, production, twoAtOnce, unseen, WEB } from './pipeline';
import { freshPlan, savedPlan, stalePlan } from './pipeline-scenarios';
import { pipelineWeekLab } from './pipeline-week-lab';
import { unseenChange } from './unseen-change';

function run(config: LabConfig) {
  const merged = { ...defaultLabConfig(pipelineWeekLab), ...config };
  const trace = pipelineWeekLab.simulate(merged);
  return { ok: trace.outcome.ok, checks: Object.fromEntries(pipelineWeekLab.evaluate(trace, merged).map((check) => [check.id, check.passed])) };
}
const GOOD: LabConfig = { layout: 'directories', locking: true, applyWhat: 'saved', policy: 'data', drift: 'report' };

describe('terraform pipelines', () => {
  test('a second plan picks up the new module and the new image', () => {
    const { cloud, state } = production();
    const reviewed = plan(prodConfig('t3.large', AT_REVIEW), state, cloud);
    const later = plan(prodConfig('t3.large', AT_APPLY), state, cloud);
    expect(summaryLine(reviewed)).toBe('Plan: 0 to add, 1 to change, 0 to destroy.');
    expect(summaryLine(later)).toBe('Plan: 2 to add, 0 to change, 2 to destroy.');
    expect(unseen(reviewed, later).map((change) => change.address)).toEqual([WEB, DATABASE]);
    expect(unseen(reviewed, reviewed)).toEqual([]);
    expect(denied(later, 'data')).toEqual([DATABASE]);
    expect(denied(later, 'all')).toEqual([WEB, DATABASE]);
  });

  test('a plan is stale once the state was written, and only then', () => {
    const { cloud, state } = production();
    const saved = plan(prodConfig('t3.large', AT_REVIEW), state, cloud);
    const server = cloud.objects.find((object) => object.type === 'aws_instance');
    if (server) server.attrs.instance_type = 't3.nano';
    expect(isStale(saved, state)).toBe(false);
    expect(isStale(saved, apply(saved, cloud).state)).toBe(true);
  });

  test('without a lock the state forgets one of two new resources', () => {
    expect(orphans(twoAtOnce(production(), false))).toEqual(['shop-prod-invoices']);
    expect(orphans(twoAtOnce(production(), true))).toEqual([]);
  });

  test('scenarios: as reviewed, unseen, replanned', () => {
    expect(savedPlan().outcome).toMatchObject({ ok: true, code: 'as-reviewed' });
    expect(freshPlan()).toMatchObject({ outcome: { ok: false, code: 'unseen-change' }, facts: { unseen: 2, destroyed: 2 } });
    expect(stalePlan()).toMatchObject({ outcome: { ok: true, code: 'replanned' }, facts: { stale: true, unseen: 0 } });
  });

  test('week lab: the default fails, a sensible pipeline passes, no single change is enough', () => {
    expect(run({}).ok).toBe(false);
    expect(run(GOOD).ok).toBe(true);
    for (const [id, value] of Object.entries(GOOD)) expect(run({ [id]: value }).ok).toBe(false);
  });

  test('week lab: every weaker or stricter setting fails its own day', () => {
    expect(run({ ...GOOD, layout: 'workspaces' }).checks.contained).toBe(false);
    expect(run({ ...GOOD, layout: 'one-state' }).checks.contained).toBe(false);
    expect(run({ ...GOOD, locking: false }).checks.recorded).toBe(false);
    expect(run({ ...GOOD, applyWhat: 'fresh' }).checks.reviewed).toBe(false);
    expect(run({ ...GOOD, policy: 'off' }).checks).toMatchObject({ data: false, patch: true });
    expect(run({ ...GOOD, policy: 'all' }).checks).toMatchObject({ data: true, patch: false });
    expect(run({ ...GOOD, drift: 'never' }).checks.drift).toBe(false);
    expect(run({ ...GOOD, drift: 'auto-apply' }).checks.drift).toBe(false);
  });

  test('unseen change: only applying the saved plan solves it', () => {
    expect(unseenChange.symptom().outcome).toMatchObject({ ok: false, code: 'unseen-change' });
    expect(unseenChange.fixes.filter((fix) => unseenChange.attempt(fix.id).solved).map((fix) => fix.id)).toEqual(['saved-plan']);
    expect(unseenChange.attempt('pin-module').trace.facts?.unseen).toBe(1);
    expect(unseenChange.attempt('prevent-destroy').trace.outcome.code).toBe('blocked');
    const output = (id: string) => String(unseenChange.diagnostics.find((diagnostic) => diagnostic.id === id)?.run());
    expect(output('comment')).toContain('0 to add, 1 to change, 0 to destroy');
    expect(output('job')).toContain('2 to add, 0 to change, 2 to destroy');
  });
});
