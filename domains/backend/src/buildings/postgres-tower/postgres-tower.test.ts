import { describe, expect, test } from 'vitest';
import type { UnitContent } from '@techverse/domain-contracts';
import type { LabConfig, LabDefinition } from '@techverse/lab-engine';
import { runCheckout } from './checkout';
import { content } from './index';

const ID = 'backend.postgres-tower';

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

describe('postgres tower: two checkouts', () => {
  test('read-then-write loses an update; atomic and Repeatable Read with retry do not', () => {
    const viz = unit('lost-update');
    if (viz.kind !== 'visualization') throw new Error('not a visualization');
    const facts = Object.fromEntries(viz.scenarios.map((scenario) => [scenario.id, scenario.build().facts]));
    expect(facts['lost-update']).toMatchObject({ orders: 2, finalStock: 2 });
    expect(facts.atomic).toMatchObject({ orders: 2, finalStock: 1, serializationFailures: 0 });
    expect(facts['repeatable-read']).toMatchObject({ orders: 2, finalStock: 1, serializationFailures: 1, errors: 0 });
  });

  test('the second UPDATE waits for the first one’s row lock', () => {
    const { run: engine } = runCheckout('read-committed', 'atomic', false, 2);
    const wait = engine.events.find((event) => event.kind === 'wait');
    expect(wait).toMatchObject({ pid: 4131, holderPid: 4127, holderXid: 9011 });
  });
});

describe('postgres tower: last units lab', () => {
  const lab = (() => {
    const found = unit('last-units');
    if (found.kind !== 'lab') throw new Error('not a lab');
    return found.lab;
  })();

  test('the default handler oversells and loses updates', () => {
    const { checks, trace } = run(lab, {});
    expect(trace.facts).toMatchObject({ orders: 5, finalStock: 2 });
    expect(checks).toEqual({ 'no-oversell': false, 'books-balance': false, 'no-errors': true, 'sold-out': false });
  });

  test('an atomic UPDATE or FOR UPDATE under Read Committed sells exactly three', () => {
    for (const style of ['atomic', 'for-update']) {
      const { checks, trace } = run(lab, { style });
      expect(trace.facts).toMatchObject({ orders: 3, finalStock: 0, soldOut: 2, errors: 0 });
      expect(Object.values(checks).every(Boolean)).toBe(true);
      expect(trace.outcome.ok).toBe(true);
    }
  });

  test('Repeatable Read is safe but needs the retry', () => {
    const withoutRetry = run(lab, { isolation: 'repeatable-read' });
    expect(withoutRetry.checks).toEqual({ 'no-oversell': true, 'books-balance': true, 'no-errors': false, 'sold-out': false });
    const withRetry = run(lab, { isolation: 'repeatable-read', retry: true });
    expect(Object.values(withRetry.checks).every(Boolean)).toBe(true);
    expect(Number(withRetry.trace.facts?.serializationFailures)).toBeGreaterThan(0);
  });

  test('retrying does not help Read Committed read-modify-write', () => {
    expect(run(lab, { retry: true }).checks['books-balance']).toBe(false);
  });
});

describe('postgres tower: payout deadlock', () => {
  const found = unit('payout-deadlock');
  if (found.kind !== 'challenge') throw new Error('not a challenge');
  const challenge = found.challenge;
  const output = (id: string) => String(challenge.diagnostics.find((diagnostic) => diagnostic.id === id)?.run());

  test('the symptom: two deadlocks and two failed transfers, money still conserved', () => {
    expect(challenge.symptom().facts).toMatchObject({ committed: 3, aborted: 2, deadlocks: 2, totalBalance: 10000 });
  });

  test('only a global lock order solves it', () => {
    const solved = Object.fromEntries(challenge.fixes.map((fix) => [fix.id, challenge.attempt(fix.id).solved]));
    expect(solved).toEqual({ retry: false, 'deadlock-timeout': false, serializable: false, 'lock-timeout': false, 'order-locks': true });
    expect(challenge.attempt('order-locks').trace.facts).toMatchObject({ committed: 5, aborted: 0, totalBalance: 10000 });
    expect(challenge.attempt('retry').trace.facts).toMatchObject({ committed: 5, deadlocks: 2 });
    expect(Number(challenge.attempt('deadlock-timeout').trace.facts?.durationMs)).toBeGreaterThan(10_000);
  });

  test('the diagnostics show the three-way cycle', () => {
    const log = output('server-log');
    expect(log).toContain('ERROR:  deadlock detected');
    expect(log).toContain('Process 4127 waits for ShareLock on transaction 9012; blocked by process 4131.');
    expect(log).toContain('Process 4135 waits for ShareLock on transaction 9011; blocked by process 4127.');
    expect(output('waiting')).toMatch(/4127 \| Lock\s+\| transactionid \| \{4131\}/);
    expect(output('worker-log')).toContain('#8811 debit=1 credit=2 amount=250 → failed: deadlock detected');
  });
});
