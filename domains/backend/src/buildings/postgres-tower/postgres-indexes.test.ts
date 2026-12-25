import { describe, expect, test } from 'vitest';
import type { UnitContent } from '@techverse/domain-contracts';
import type { LabConfig } from '@techverse/lab-engine';
import { content } from './index';
import { indexBudgetLab } from './index-budget';
import { entriesPerOrder, explain, plan, PRIMARY_KEY, QUERIES, type Index } from './planner';

function unit(name: string): UnitContent {
  const found = content.units[`backend.postgres-tower.${name}`];
  if (!found) throw new Error(`missing unit ${name}`);
  return found;
}

const status: Index = { name: 'orders_status_idx', keys: ['status'] };
const pending: Index = { name: 'orders_pending_idx', keys: ['created_at'], pendingOnly: true };

describe('the miniature planner', () => {
  test('a covering index never visits the table', () => {
    const result = plan(QUERIES.history, [PRIMARY_KEY, { name: 'x', keys: ['customer_id', 'created_at'], include: ['total_cents'] }]);
    expect(result.chosen).toMatchObject({ kind: 'index-only', heapPages: 0, rows: 493 });
    expect(explain(QUERIES.history, result).join('\n')).toContain('Heap Fetches: 0');
  });

  test('the partial index serves the queue in order and is no candidate for other values', () => {
    const queue = plan(QUERIES.queue, [PRIMARY_KEY, pending]);
    expect(queue.chosen).toMatchObject({ kind: 'index', entries: 50, sorts: false });
    // The lesson quotes this plan.
    expect(explain(QUERIES.queue, queue).join('\n')).toContain('(cost=0.56..212.72 rows=50 width=16) (actual time=0.021..0.642 rows=50.00 loops=1)');
    expect(explain(QUERIES.queue, plan(QUERIES.queue, [PRIMARY_KEY])).join('\n')).toContain('904.800');
    // A sort is a blocking node: nothing comes out before the scan below it has finished.
    expect(explain(QUERIES.queue, plan(QUERIES.queue, [PRIMARY_KEY])).filter((line) => line.includes('actual time')).map((line) => /actual time=(\S+)/.exec(line)?.[1])).toEqual(['904.780..904.800', '904.780..904.800', '0.021..899.980']);
    expect(plan(QUERIES.delivered, [pending]).considered).toHaveLength(1);
  });

  test('an unselective condition is answered from the table', () => {
    expect(plan(QUERIES.delivered, [PRIMARY_KEY, status]).chosen.kind).toBe('seq');
    expect(plan(QUERIES.queue, [PRIMARY_KEY, status]).chosen.kind).toBe('bitmap');
  });

  test('an index on email does not answer lower(email)', () => {
    expect(plan(QUERIES.lookup, [{ name: 'e', keys: ['email'] }]).chosen.kind).toBe('seq');
    expect(plan(QUERIES.lookup, [{ name: 'e', keys: ['lower(email)'] }]).pages).toBeLessThan(10);
  });

  test('a reference to status ends HOT updates for the whole table', () => {
    const history: Index = { name: 'h', keys: ['customer_id', 'created_at'] };
    expect(entriesPerOrder([PRIMARY_KEY, history])).toBe(2);
    expect(entriesPerOrder([PRIMARY_KEY, history, pending])).toBe(9);
    expect(entriesPerOrder([PRIMARY_KEY, history, status])).toBe(12);
  });
});

describe('index paths visualization', () => {
  test('column order decides, and one query needs no index', () => {
    const viz = unit('index-paths');
    if (viz.kind !== 'visualization') throw new Error('not a visualization');
    const facts = Object.fromEntries(viz.scenarios.map((scenario) => [scenario.id, scenario.build().facts]));
    expect(facts['equality-first']).toMatchObject({ entries: 493, rows: 493 });
    expect(facts['range-first']).toMatchObject({ entries: 986_301, rows: 493 });
    expect(facts['not-selective']).toMatchObject({ kind: 'seq', pages: 150_000 });
    expect(viz.scenarios.map((scenario) => scenario.build().outcome.ok)).toEqual([true, false, true]);
  });
});

describe('index budget lab', () => {
  const run = (config: LabConfig) => {
    const merged = { ...Object.fromEntries(indexBudgetLab.params.map((param) => [param.id, param.default])), ...config } as LabConfig;
    const trace = indexBudgetLab.simulate(merged);
    return { trace, checks: Object.fromEntries(indexBudgetLab.evaluate(trace, merged).map((check) => [check.id, check.passed])) };
  };
  const good = { history: 'customer_created', queue: 'partial', lookup: 'lower_email', gin: false, build: 'concurrently' };

  test('the default fails everywhere', () => {
    expect(Object.values(run({}).checks).some(Boolean)).toBe(false);
  });

  test('three fitting indexes, built online, pass', () => {
    expect(run(good).trace.outcome.ok).toBe(true);
    expect(Object.values(run(good).checks).every(Boolean)).toBe(true);
    expect(run({ ...good, history: 'covering' }).trace.outcome.ok).toBe(true);
  });

  test('each shortcut breaks one budget', () => {
    expect(run({ ...good, history: 'created_customer' }).checks.history).toBe(false);
    expect(run({ ...good, history: 'customer' }).checks.history).toBe(false);
    expect(run({ ...good, queue: 'status' }).checks.queue).toBe(false);
    expect(run({ ...good, queue: 'status_created' }).checks).toMatchObject({ queue: true, writes: false });
    expect(run({ ...good, lookup: 'email' }).checks.lookup).toBe(false);
    expect(run({ ...good, gin: true }).checks.writes).toBe(false);
    expect(run({ ...good, build: 'plain' }).checks).toMatchObject({ writes: true, online: false });
  });
});

describe('unused index challenge', () => {
  const found = unit('unused-index');
  if (found.kind !== 'challenge') throw new Error('not a challenge');
  const { challenge } = found;
  const output = (id: string) => String(challenge.diagnostics.find((diagnostic) => diagnostic.id === id)?.run());

  test('the symptom is a full scan although the index is there', () => {
    expect(challenge.symptom().facts).toMatchObject({ kind: 'seq', pages: 150_000 });
    expect(output('explain')).toContain('Seq Scan on orders');
    expect(output('describe')).toMatch(/orders_pending_created_idx" btree \(created_at\) WHERE status = 'pending'::text INVALID$/);
    expect(output('migration')).toContain('canceling statement due to statement timeout');
    expect(output('usage')).toMatch(/orders_pending_created_idx\s+\|\s+0 \|/);
  });

  test('only a rebuild brings the index into the plan', () => {
    const solved = Object.fromEntries(challenge.fixes.map((fix) => [fix.id, challenge.attempt(fix.id).solved]));
    expect(solved).toEqual({ analyze: false, 'random-page-cost': false, 'seqscan-off': false, 'rerun-migration': false, reindex: true });
    expect(JSON.stringify(challenge.attempt('seqscan-off').trace)).toContain('Disabled: true');
  });
});
