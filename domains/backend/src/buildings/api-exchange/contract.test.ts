import { describe, expect, test } from 'vitest';
import type { UnitContent } from '@techverse/domain-contracts';
import type { LabConfig } from '@techverse/lab-engine';
import { runPayments, type Checkout } from './idempotency';
import { content } from './index';
import { ORDERS, pagingLab, runExport } from './paging-lab';

function unit(name: string): UnitContent {
  const found = content.units[`backend.api-exchange.${name}`];
  if (!found) throw new Error(`missing unit ${name}`);
  return found;
}

const checkout: Checkout = { order: 'ord-1', customer: 'cus-1', amountCents: 1_000, taps: [0], provider: [500, 500], loses: 'reset' };

describe('idempotent payments', () => {
  test('a lost answer costs a second charge unless the key stays the same', () => {
    const run = (keys: 'none' | 'per-attempt' | 'per-checkout') => runPayments([checkout], { keys, gatewayTimeoutMs: 3_000, autoRetry: true });
    expect(run('none').charges).toHaveLength(2);
    expect(run('per-attempt').charges).toHaveLength(2);
    expect(run('per-checkout').charges).toHaveLength(1);
    expect(run('per-checkout').attempts.map((attempt) => attempt.result)).toEqual(['charged', 'replayed']);
  });

  test('three scenarios: charged twice, replayed, and told to wait', () => {
    const viz = unit('lost-answers');
    if (viz.kind !== 'visualization') throw new Error('not a visualization');
    const traces = Object.fromEntries(viz.scenarios.map((scenario) => [scenario.id, scenario.build()]));
    expect(traces['no-key']?.outcome.code).toBe('charged-twice');
    expect(traces['same-key']?.facts).toMatchObject({ charges: 1, attempts: 2 });
    expect(traces['too-early']?.facts).toMatchObject({ charges: 1, attempts: 3 });
    expect(traces['too-early']?.steps.some((step) => step.title.en === '409 Conflict')).toBe(true);
  });
});

describe('paging lab', () => {
  const run = (config: LabConfig) => {
    const merged = { ...Object.fromEntries(pagingLab.params.map((param) => [param.id, param.default])), ...config } as LabConfig;
    const trace = pagingLab.simulate(merged);
    return { trace, checks: Object.fromEntries(pagingLab.evaluate(trace, merged).map((check) => [check.id, check.passed])) };
  };
  const good = { style: 'cursor', sort: 'created_at_id', compare: 'strict', pageSize: 200, total: false };

  test('the default repeats rows and reads far too much', () => {
    const { trace, checks } = run({});
    expect(checks).toEqual({ 'none-missing': true, 'none-repeated': false, 'newest-first': false, reads: false, requests: false, size: true });
    expect(trace.outcome.ok).toBe(false);
  });

  test('a cursor with a tie-breaker passes for a range of page sizes', () => {
    for (const pageSize of [100, 150, 200, 230]) {
      const { trace, checks } = run({ ...good, pageSize });
      expect(Object.values(checks).every(Boolean)).toBe(true);
      expect(trace.outcome.ok).toBe(true);
    }
  });

  test('each tempting shortcut fails for its own reason', () => {
    expect(run({ ...good, sort: 'created_at' }).checks['none-missing']).toBe(false);
    expect(run({ ...good, sort: 'created_at', compare: 'inclusive' }).checks['none-repeated']).toBe(false);
    expect(run({ ...good, sort: 'created_at', compare: 'inclusive', pageSize: 40 }).trace.outcome.code).toBe('stuck');
    expect(run({ ...good, compare: 'inclusive' }).checks['none-repeated']).toBe(false);
    expect(run({ ...good, sort: 'id' }).checks['newest-first']).toBe(false);
    expect(run({ ...good, total: true }).checks.reads).toBe(false);
    expect(run({ ...good, pageSize: 500 }).checks.size).toBe(false);
    expect(run({ ...good, pageSize: 40 }).checks.requests).toBe(false);
    expect(run({ ...good, style: 'offset' }).checks).toMatchObject({ 'none-repeated': false, reads: false });
  });

  test('a cursor on the timestamp alone loses orders at every page size the budget allows', () => {
    for (let pageSize = 80; pageSize <= 230; pageSize += 10) {
      expect(runExport({ style: 'cursor', sort: 'created_at', inclusive: false, pageSize, total: false }).missing).toBeGreaterThan(0);
    }
    expect(runExport({ style: 'cursor', sort: 'created_at_id', inclusive: false, pageSize: 200, total: false }).reads).toBeLessThanOrEqual(ORDERS);
  });
});

describe('double charge challenge', () => {
  const found = unit('double-charge');
  if (found.kind !== 'challenge') throw new Error('not a challenge');
  const { challenge } = found;
  const output = (id: string) => String(challenge.diagnostics.find((diagnostic) => diagnostic.id === id)?.run());

  test('three of five orders are charged twice', () => {
    expect(challenge.symptom().facts).toMatchObject({ orders: 5, charges: 8, doubled: 3, unpaid: 0 });
    expect(output('charges')).toMatch(/ord-8102 \| cus-377\s+\|\s+2 \|/);
    expect(output('gateway')).toContain('POST /v1/payments 504 3.000s order=ord-8101');
    expect(output('keys')).toContain('(8 rows)');
    expect(output('provider')).toMatch(/4200 \|\s+1\n/);
  });

  test('only a key that belongs to the checkout solves it', () => {
    const solved = Object.fromEntries(challenge.fixes.map((fix) => [fix.id, challenge.attempt(fix.id).solved]));
    expect(solved).toEqual({ 'unique-index': false, 'longer-timeout': false, 'no-retry': false, 'hash-body': false, 'checkout-key': true });
    expect(challenge.attempt('longer-timeout').trace.facts).toMatchObject({ doubled: 2 });
    expect(challenge.attempt('no-retry').trace.facts).toMatchObject({ doubled: 3 });
    expect(challenge.attempt('hash-body').trace.facts).toMatchObject({ doubled: 0, unpaid: 1 });
    expect(challenge.attempt('checkout-key').trace.facts).toMatchObject({ charges: 5, unseen: 0 });
  });
});
