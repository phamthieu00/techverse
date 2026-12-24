import { describe, expect, test } from 'vitest';
import type { UnitContent } from '@techverse/domain-contracts';
import type { LabDefinition } from '@techverse/lab-engine';
import { content } from './index';
import { WEB_CONFIG, WEB_SG, provision, webInstance, AMI_NEW } from './story';
import { apply, plan, renderPlan, summaryLine, type Config } from './terraform';

const ID = 'devops.terraform-hall';

function unit(name: string): UnitContent {
  const found = content.units[`${ID}.${name}`];
  if (!found) throw new Error(`missing unit ${name}`);
  return found;
}

function run(config: Record<string, unknown>) {
  const found = unit('refactor-into-module');
  if (found.kind !== 'lab') throw new Error('not a lab');
  const lab: LabDefinition = found.lab;
  const defaults = Object.fromEntries(lab.params.map((param) => [param.id, param.default]));
  const merged = { ...defaults, ...config } as Parameters<LabDefinition['simulate']>[0];
  const trace = lab.simulate(merged);
  return { trace, checks: Object.fromEntries(lab.evaluate(trace, merged).map((check) => [check.id, check.passed])) };
}

const PASSING = { move: 'moved', preventDestroy: true, order: 'cbd', naming: 'name_prefix' };

describe('terraform model', () => {
  test('a fresh apply is followed by a clean plan', () => {
    const { cloud, state } = provision(WEB_CONFIG, 1, 'test');
    expect(state.resources.map((r) => r.address)).toEqual(['aws_security_group.web', 'aws_instance.web']);
    expect(renderPlan(plan(WEB_CONFIG, state, cloud))[0]).toBe('No changes. Your infrastructure matches the configuration.');
  });

  test('a ForceNew argument plans -/+, an ordinary one plans ~', () => {
    const { cloud, state } = provision(WEB_CONFIG, 1, 'test');
    const replace = plan({ resources: [WEB_SG, webInstance({ ami: AMI_NEW })] }, state, cloud);
    expect(summaryLine(replace)).toBe('Plan: 1 to add, 0 to change, 1 to destroy.');
    expect(renderPlan(replace).join('\n')).toContain('# forces replacement');
    expect(renderPlan(replace)).toContain('-/+ resource "aws_instance" "web" {');
    const update = plan({ resources: [WEB_SG, webInstance({ instance_type: 't3.large' })] }, state, cloud);
    expect(summaryLine(update)).toBe('Plan: 0 to add, 1 to change, 0 to destroy.');
  });

  test('a moved block renames state, an import block adopts, a removed block destroys', () => {
    const { cloud, state } = provision(WEB_CONFIG, 1, 'test');
    const renamed = { address: 'aws_instance.frontend', attrs: webInstance().attrs };
    const without: Config = { resources: [WEB_SG, renamed] };
    expect(summaryLine(plan(without, state, cloud))).toBe('Plan: 1 to add, 0 to change, 1 to destroy.');
    const moved = plan({ ...without, moved: [{ from: 'aws_instance.web', to: 'aws_instance.frontend' }] }, state, cloud);
    expect(summaryLine(moved)).toBe('Plan: 0 to add, 0 to change, 0 to destroy.');
    expect(renderPlan(moved)).toContain('  # aws_instance.web has moved to aws_instance.frontend');

    const forgotten = { ...state, resources: state.resources.filter((r) => r.address !== 'aws_instance.web') };
    const id = state.resources.find((r) => r.address === 'aws_instance.web')?.id ?? '';
    const adopted = plan({ ...WEB_CONFIG, imports: [{ to: 'aws_instance.web', id }] }, forgotten, cloud);
    expect(summaryLine(adopted)).toBe('Plan: 1 to import, 0 to add, 0 to change, 0 to destroy.');
    expect(apply(adopted, cloud).log).toContain('Apply complete! Resources: 1 imported, 0 added, 0 changed, 0 destroyed.');
  });

  test('prevent_destroy fails a plan that would replace the resource', () => {
    const { cloud, state } = provision(WEB_CONFIG, 1, 'test');
    const guarded = plan({ resources: [WEB_SG, { ...webInstance({ ami: AMI_NEW }), lifecycle: { preventDestroy: true } }] }, state, cloud);
    expect(guarded.errors[0]?.[0]).toBe('Instance cannot be destroyed');
  });
});

describe('terraform hall', () => {
  test('plan-and-apply scenarios: drift reverted, replacement, lock held', () => {
    const viz = unit('plan-and-apply');
    if (viz.kind !== 'visualization') throw new Error('not a visualization');
    const results = Object.fromEntries(viz.scenarios.map((scenario) => [scenario.id, scenario.build()]));
    expect(results.drift?.outcome.code).toBe('drift-reverted');
    expect(results.drift?.facts).toMatchObject({ drift: 1, change: 1, instanceType: 't3.medium' });
    expect(results.replace?.facts).toMatchObject({ add: 1, destroy: 1 });
    expect(results.replace?.facts?.oldId).not.toBe(results.replace?.facts?.newId);
    expect(results.lock?.outcome).toMatchObject({ ok: true, code: 'lock-held' });
  });

  test('refactor lab: the defaults go green and lose the database, the intended settings pass every check', () => {
    // Just moving the code destroys the database and creates an empty one: a green apply and a clean plan.
    const defaults = run({});
    expect(defaults.checks).toEqual({ 'db-kept': false, 'apply-ok': true, 'sg-updated': true, 'clean-plan': true });
    expect(defaults.trace.outcome.ok).toBe(false);
    expect(defaults.trace.facts?.plan).toBe('Plan: 2 to add, 0 to change, 2 to destroy.');

    const intended = run(PASSING);
    expect(intended.checks).toEqual({ 'db-kept': true, 'apply-ok': true, 'sg-updated': true, 'clean-plan': true });
    expect(intended.trace.facts?.plan).toBe('Plan: 1 to add, 1 to change, 1 to destroy.');
    // prevent_destroy is not what saves the database: the moved block is.
    expect(run({ ...PASSING, preventDestroy: false }).checks).toMatchObject({ 'db-kept': true, 'clean-plan': true });

    // Each wrong choice, alone, breaks what it is about.
    expect(run({ ...PASSING, move: 'none' }).checks).toMatchObject({ 'db-kept': false });
    expect(run({ ...PASSING, move: 'import' }).checks).toMatchObject({ 'db-kept': false });
    expect(run({ ...PASSING, move: 'state-rm' }).checks).toMatchObject({ 'db-kept': true, 'apply-ok': false });
    expect(run({ ...PASSING, order: 'default' }).checks).toEqual({ 'db-kept': true, 'apply-ok': false, 'sg-updated': false, 'clean-plan': false });
    expect(run({ ...PASSING, naming: 'name' }).checks).toEqual({ 'db-kept': true, 'apply-ok': false, 'sg-updated': false, 'clean-plan': false });
    expect(run({ ...PASSING, naming: 'name' }).trace.steps.some((step) => step.state?.some((panel) => JSON.stringify(panel.rows).includes('InvalidGroup.Duplicate')))).toBe(true);
    expect(run({ ...PASSING, order: 'default' }).trace.steps.some((step) => step.state?.some((panel) => JSON.stringify(panel.rows).includes('DependencyViolation')))).toBe(true);
  });

  test('forgotten bucket: only importing it and locking the backend solves it', () => {
    const found = unit('forgotten-bucket');
    if (found.kind !== 'challenge') throw new Error('not a challenge');
    const challenge = found.challenge;
    expect(challenge.symptom().outcome.code).toBe('apply-failed');

    const attempts = Object.fromEntries(challenge.fixes.map((fix) => [fix.id, challenge.attempt(fix.id)]));
    expect(Object.fromEntries(Object.entries(attempts).map(([id, attempt]) => [id, attempt.solved]))).toEqual({ rerun: false, 'lock-only': false, rollback: false, recreate: false, import: true });
    expect(attempts.rollback?.trace.outcome.summary.en).toContain('WAFDuplicateItemException');
    expect(attempts.recreate?.trace.outcome.code).toBe('data-lost');
    expect(attempts['lock-only']?.trace.outcome.summary.en).toContain('BucketAlreadyOwnedByYou');

    const output = (id: string) => String(challenge.diagnostics.find((diagnostic) => diagnostic.id === id)?.run());
    expect(output('plan')).toContain('# aws_s3_bucket.invoice_exports will be created');
    expect(output('plan')).toContain('Plan: 1 to add, 0 to change, 0 to destroy.');
    expect(output('state')).not.toContain('aws_s3_bucket.invoice_exports');
    expect(output('state')).toContain('aws_wafv2_ip_set.scrapers');
    expect(output('serials').match(/"serial":42/g)?.length).toBe(2);
    expect(output('backend')).not.toContain('use_lockfile');
    expect(output('bucket')).toContain('Total Objects: 214');
  });
});
