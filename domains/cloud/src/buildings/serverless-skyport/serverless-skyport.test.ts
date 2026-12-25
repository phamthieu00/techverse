import { describe, expect, test } from 'vitest';
import type { UnitContent } from '@techverse/domain-contracts';
import type { LabConfig, LabDefinition } from '@techverse/lab-engine';
import { content } from './index';
import { lesson } from './lessons/functions-and-queues.en';
import { lesson as lessonVi } from './lessons/functions-and-queues.vi';
import { computeCost, invoke, monthlyApiCost, runQueue, secondsPerOrder } from './skyport';
import { environmentScenario, gatewayScenario, POISON_BATCH, poisonScenario } from './skyport-scenarios';

function unit(name: string): UnitContent {
  const found = content.units[`cloud.serverless-skyport.${name}`];
  if (!found) throw new Error(`missing unit ${name}`);
  return found;
}

function run(definition: LabDefinition, config: LabConfig) {
  const defaults = Object.fromEntries(definition.params.map((param) => [param.id, param.default])) as LabConfig;
  const merged = { ...defaults, ...config };
  const trace = definition.simulate(merged);
  return { trace, checks: Object.fromEntries(definition.evaluate(trace, merged).map((check) => [check.id, check.passed])) };
}

describe('the function', () => {
  test('memory buys CPU up to one vCPU for one thread', () => {
    expect(secondsPerOrder(512)).toBeLessThan(secondsPerOrder(128));
    expect(secondsPerOrder(3008)).toBe(secondsPerOrder(1769));
    expect(computeCost(3008, secondsPerOrder(3008))).toBeGreaterThan(computeCost(1769, secondsPerOrder(1769)));
  });

  test('both lessons quote the costs of the model', () => {
    const quoted = [128, 512, 1024, 1769, 3008].map((memory) => computeCost(memory, secondsPerOrder(memory)) * 1_000_000);
    const months = [1, 500].flatMap((millions) => Object.values(monthlyApiCost(millions, 512, 0.1)));
    for (const text of [JSON.stringify(lesson), JSON.stringify(lessonVi)]) {
      for (const value of [...quoted, ...months]) expect(text).toContain(`$${value.toFixed(2)}`);
    }
  });
});

describe('the queue', () => {
  test('a batch that hits the timeout deletes nothing, but its work was done', () => {
    const batch = invoke({ ...POISON_BATCH, poison: [], functionTimeout: 4 }, [0, 1, 2, 3, 4, 5], true);
    expect(batch).toMatchObject({ timedOut: true, runs: 4, deleted: [] });
    expect(batch.done).toHaveLength(4);
  });

  test('a poison message drags its batch along unless failures are reported', () => {
    const whole = runQueue(POISON_BATCH);
    expect(whole.effects).toEqual([5, 5, 5, 5, 5, 5, 0, 0, 0, 0]);
    expect(whole.dead).toHaveLength(10);
    const reported = runQueue({ ...POISON_BATCH, partial: true });
    expect(reported.effects).toEqual([1, 1, 1, 1, 1, 1, 0, 1, 1, 1]);
    expect(reported.dead).toEqual([6]);
  });
});

describe('the scenarios', () => {
  test('end as they are meant to', () => {
    expect(environmentScenario().outcome).toMatchObject({ ok: true, code: 'concurrency-two' });
    expect(gatewayScenario().outcome).toMatchObject({ ok: false, code: 'gateway-timeout' });
    expect(poisonScenario().outcome).toMatchObject({ ok: false, code: 'batch-repeated' });
  });
});

describe('the queue lab', () => {
  const found = unit('orders-on-a-queue');
  if (found.kind !== 'lab') throw new Error('not a lab');
  const { lab } = found;
  const SOLUTION: LabConfig = { memory: '1769', batchSize: 10, timeout: 30, visibility: 180, concurrency: 20, partial: true };

  test('the default is a connection storm, the tuned setup passes', () => {
    expect(run(lab, {}).trace.outcome).toMatchObject({ ok: false, code: 'connection-storm' });
    const solved = run(lab, SOLUTION);
    expect(solved.checks).toEqual({ once: true, drained: true, poison: true, connections: true, cost: true });
    expect(solved.trace.outcome.ok).toBe(true);
  });

  test.each<[string, LabConfig, string]>([
    ['too little CPU runs into the timeout', { memory: '128' }, 'once'],
    ['half the CPU is too slow', { memory: '512' }, 'drained'],
    ['a second vCPU costs money for nothing', { memory: '3008' }, 'cost'],
    ['one bad order drags the others along', { partial: false }, 'once'],
    ['no limit exhausts the connections', { concurrency: 1000 }, 'connections'],
    ['two batches at a time are too slow', { concurrency: 2 }, 'drained'],
    ['a timeout shorter than a batch', { timeout: 5 }, 'once'],
    ['a long visibility timeout hides the bad order for hours', { visibility: 5400 }, 'poison'],
    ['everything at its maximum', { memory: '3008', timeout: 900, visibility: 5400, concurrency: 1000 }, 'connections'],
  ])('%s', (_, change, failing) => {
    expect(run(lab, { ...SOLUTION, ...change }).checks[failing]).toBe(false);
  });
});

describe('charged twice', () => {
  const found = unit('charged-twice');
  if (found.kind !== 'challenge') throw new Error('not a challenge');
  const { challenge } = found;

  test('only a longer visibility timeout solves it', () => {
    expect(challenge.symptom().outcome).toMatchObject({ ok: false, code: 'charged-twice' });
    expect(challenge.symptom().facts?.timeouts).toBe(0);
    expect(challenge.fixes.filter((fix) => challenge.attempt(fix.id).solved).map((fix) => fix.id)).toEqual(['visibility']);
    expect(challenge.attempt('one-receive').trace.outcome.code).toBe('stranded');
  });

  test('the diagnostics show the three durations and a clean last week', () => {
    const output = Object.fromEntries(challenge.diagnostics.map((entry) => [entry.id, entry.run()]));
    expect(output.report).toContain('120 s');
    expect(output.function).toContain('"Timeout": 180');
    expect(output.queue).toContain('"VisibilityTimeout": "60"');
    expect(output.messages).toMatch(/2\s+20/);
    expect(output['last-week']).toMatch(/^times\s+orders\n1\s+60$/);
  });
});
