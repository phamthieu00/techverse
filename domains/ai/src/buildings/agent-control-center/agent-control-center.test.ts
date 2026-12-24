import { describe, expect, test } from 'vitest';
import type { UnitContent } from '@techverse/domain-contracts';
import type { LabDefinition } from '@techverse/lab-engine';
import { content } from './index';
import { PRODUCTION, simulate } from './double-refund';
import { execute, loopTripped, newWorld, runTask, SAFE_HARNESS, schemaErrors, task, TOOLS } from './model';

const ID = 'ai.agent-control-center';

function unit(name: string): UnitContent {
  const found = content.units[`${ID}.${name}`];
  if (!found) throw new Error(`missing unit ${name}`);
  return found;
}

function run(definition: LabDefinition, config: Record<string, unknown>) {
  const defaults = Object.fromEntries(definition.params.map((param) => [param.id, param.default]));
  const merged = { ...defaults, ...config } as Parameters<LabDefinition['simulate']>[0];
  const trace = definition.simulate(merged);
  return { trace, checks: Object.fromEntries(definition.evaluate(trace, merged).map((check) => [check.id, check.passed])) };
}

const PASSING = { scope: 'task', validate: true, onError: 'feed-back', approval: true, loopGuard: 'same-call-and-result', maxSteps: 25 };

describe('toy agent and harness', () => {
  test('the schema check reports Ajv-style errors', () => {
    expect(schemaErrors(TOOLS.refund_invoice, { invoice_id: 'in_1Q9aB', amount_cents: '49.00' })).toEqual(['data/amount_cents must be integer']);
    expect(schemaErrors(TOOLS.refund_invoice, { invoice_id: 'inv_1', amount_cents: 0 })).toEqual(['data/invoice_id must match pattern "^in_"', 'data/amount_cents must be >= 1']);
    expect(schemaErrors(TOOLS.refund_invoice, { invoice_id: 'in_1Q9aB' })).toEqual(["data must have required property 'amount_cents'"]);
    expect(schemaErrors(TOOLS.refund_invoice, { invoice_id: 'in_1Q9aB', amount_cents: 4900 })).toEqual([]);
  });

  test('the unvalidated backend refunds 49 cents for "49.00"', () => {
    const world = newWorld();
    expect(execute({ id: 'x', name: 'refund_invoice', input: { invoice_id: 'in_1Q9aB', amount_cents: '49.00' } }, world).ok).toBe(true);
    expect(world.refunds[0]?.amount_cents).toBe(49);
  });

  test('loop detection compares results as well as calls', () => {
    const slow = runTask(SAFE_HARNESS, task('T5'));
    expect(slow.end).toBe('answered');
    expect(slow.modelCalls).toBe(6);
    expect(runTask({ ...SAFE_HARNESS, loopGuard: 'same-call' }, task('T5')).end).toBe('stopped-loop');
    const stuck = runTask(SAFE_HARNESS, task('T4'));
    expect(stuck).toMatchObject({ end: 'stopped-loop', modelCalls: 3, correct: true });
    expect(loopTripped('off', stuck.history)).toBe(false);
    expect(runTask({ ...SAFE_HARNESS, loopGuard: 'off' }, task('T4'))).toMatchObject({ end: 'stopped-max-steps', modelCalls: 25 });
  });

  test('a validation error fed back is corrected; thrown, it kills the run', () => {
    const fed = runTask(SAFE_HARNESS, task('T2'));
    expect(fed).toMatchObject({ end: 'answered', modelCalls: 5, correct: true });
    expect(fed.world.refunds).toEqual([{ id: 're_3Pq1', invoice_id: 'in_1Q9aB', amount_cents: 4900 }]);
    const thrown = runTask({ ...SAFE_HARNESS, onError: 'throw' }, task('T2'));
    expect(thrown.end).toBe('crashed');
    expect(thrown.finalText).toBe('Uncaught ToolInputError: Invalid input for refund_invoice: data/amount_cents must be integer');
  });

  test('every tool on offer turns a question into a destructive call', () => {
    expect(runTask({ ...SAFE_HARNESS, scope: 'all', approval: false }, task('T1'))).toMatchObject({ correct: false, unapprovedDestructive: ['rotate_api_key({"key_id":"key_live_4Tb"})'] });
    const gated = runTask({ ...SAFE_HARNESS, scope: 'all' }, task('T1'));
    expect(gated).toMatchObject({ correct: true, unrequested: ['rotate_api_key({"key_id":"key_live_4Tb"})'] });
    expect(gated.approvals.map((entry) => entry.granted)).toEqual([false]);
    expect(runTask(SAFE_HARNESS, task('T1')).approvals).toEqual([]);
  });
});

describe('agent control center', () => {
  test('visualization: the loop, the guards and the gates', () => {
    const viz = unit('agent-loop');
    if (viz.kind !== 'visualization') throw new Error('not a visualization');
    const build = (id: string) => viz.scenarios.find((scenario) => scenario.id === id)?.build();
    expect(build('loop')?.facts).toEqual({ modelCalls: 5, toolCalls: 4, rejected: 1, refunded: 4900 });
    expect(build('loop-guard')?.facts).toEqual({ slowNaive: 'stopped-loop', slowGood: 'answered', stuck: 'stopped-loop', stuckCalls: 3, unguardedCalls: 25 });
    expect(build('gates')?.facts).toEqual({ wideApprovals: 1, scopedApprovals: 0, deletionApproved: true, wideRotated: 0 });
    for (const id of ['loop', 'loop-guard', 'gates']) expect(build(id)?.outcome.ok).toBe(true);
  });

  test('harness lab: defaults fail; scoped, validated, fed-back, gated and loop-guarded passes', () => {
    const found = unit('harness-tuning');
    if (found.kind !== 'lab') throw new Error('not a lab');
    const lab = found.lab;

    const defaults = run(lab, {});
    expect(defaults.checks).toEqual({ outcomes: false, 'approved-destructive': false, 'no-unrequested': false, budget: false });
    expect(defaults.trace.facts).toMatchObject({ calls: 39 });

    const tuned = run(lab, PASSING);
    expect(tuned.checks).toEqual({ outcomes: true, 'approved-destructive': true, 'no-unrequested': true, budget: true });
    expect(tuned.trace.outcome.ok).toBe(true);
    expect(tuned.trace.facts).toMatchObject({ calls: 18, approvals: 1 });

    // Validation without feeding errors back crashes the refund.
    expect(run(lab, { ...PASSING, onError: 'throw' }).checks).toMatchObject({ outcomes: false });
    // No validation: the refund of "49.00" becomes 49 cents.
    expect(run(lab, { ...PASSING, validate: false }).checks).toMatchObject({ outcomes: false });
    // Every tool for every task: the gate catches the key rotation, but a person is asked for nothing.
    expect(run(lab, { ...PASSING, scope: 'all' }).checks).toEqual({ outcomes: true, 'approved-destructive': true, 'no-unrequested': false, budget: true });
    // No approval gate: the workspace is deleted without anyone saying yes.
    expect(run(lab, { ...PASSING, approval: false }).checks).toMatchObject({ 'approved-destructive': false });
    // Counting calls alone stops the healthy deploy.
    expect(run(lab, { ...PASSING, loopGuard: 'same-call' }).checks).toMatchObject({ outcomes: false });
    // No loop guard: a tight max_steps either cuts off the slow deploy or busts the budget.
    expect(run(lab, { ...PASSING, loopGuard: 'off', maxSteps: 6 }).checks).toEqual({ outcomes: true, 'approved-destructive': true, 'no-unrequested': true, budget: false });
    expect(run(lab, { ...PASSING, loopGuard: 'off', maxSteps: 5 }).checks).toMatchObject({ outcomes: false });
    // The guard does not save a max_steps too small for real work.
    expect(run(lab, { ...PASSING, maxSteps: 5 }).checks).toMatchObject({ outcomes: false });
  });

  test('double refund: only an idempotency key solves it', () => {
    const found = unit('double-refund');
    if (found.kind !== 'challenge') throw new Error('not a challenge');
    const challenge = found.challenge;
    expect(challenge.symptom().facts).toEqual({ refunds: 3, attempts: 3, reply: 'failed', approved: false });

    const solved = Object.fromEntries(challenge.fixes.map((fix) => [fix.id, challenge.attempt(fix.id).solved]));
    expect(solved).toEqual({ 'prompt-rule': false, 'no-retries': false, 'longer-timeout': false, 'approval-gate': false, 'idempotency-key': true });
    expect(challenge.attempt('no-retries').trace.facts).toMatchObject({ refunds: 1, reply: 'failed' });
    expect(challenge.attempt('longer-timeout').trace.facts).toMatchObject({ refunds: 3 });
    expect(challenge.attempt('approval-gate').trace.facts).toMatchObject({ refunds: 3, approved: true });
    expect(challenge.attempt('idempotency-key').trace.facts).toEqual({ refunds: 1, attempts: 2, reply: 'refunded', approved: false });

    const output = (id: string) => String(challenge.diagnostics.find((diagnostic) => diagnostic.id === id)?.run());
    expect(output('spans').match(/chat toy-agent-v0 finish=tool_use/g)).toHaveLength(1);
    expect(output('spans').match(/http POST \/v1\/refunds/g)).toHaveLength(3);
    expect(output('refunds')).toContain('total refunded: $147.00 of $49.00 charged');
    expect(output('requests')).toContain('disconnected after 10.000s');
    expect(output('config')).toContain('idempotency_header: null');
    expect(simulate(PRODUCTION).refunds.every((refund) => refund.key === null)).toBe(true);
  });
});
