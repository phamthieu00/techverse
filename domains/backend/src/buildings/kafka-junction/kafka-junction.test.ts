import { describe, expect, test } from 'vitest';
import type { UnitContent } from '@techverse/domain-contracts';
import type { LabConfig, LabDefinition } from '@techverse/lab-engine';
import { content } from './index';
import { describeGroup } from './kafka';
import { LAG_LIMIT, runStorm } from './poison-storm';

const ID = 'backend.kafka-junction';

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

describe('kafka junction: CLI output', () => {
  test('kafka-consumer-groups --describe lays out columns like Kafka 3.x', () => {
    const lines = describeGroup('ledger-writer', [{ topic: 'payments', partition: 3, current: 40, logEnd: 43, consumerId: 'c-1', host: '/10.0.3.21', clientId: 'c' }]);
    expect(lines[1]).toBe('GROUP         TOPIC    PARTITION  CURRENT-OFFSET  LOG-END-OFFSET  LAG             CONSUMER-ID HOST       CLIENT-ID');
    expect(lines[2]).toBe('ledger-writer payments 3          40              43              3               c-1         /10.0.3.21 c');
    expect(describeGroup('g', [], 'PreparingRebalance')[0]).toBe("Warning: Consumer group 'g' is rebalancing.");
  });
});

describe('kafka junction: commit order', () => {
  const viz = (() => {
    const found = unit('commit-order');
    if (found.kind !== 'visualization') throw new Error('not a visualization');
    return found;
  })();
  const facts = Object.fromEntries(viz.scenarios.map((scenario) => [scenario.id, scenario.build().facts]));

  test('committing first loses the unfinished event', () => {
    expect(facts['commit-first']).toMatchObject({ lost: 1, duplicates: 0, committed: 43 });
  });

  test('committing after processing redelivers and duplicates', () => {
    expect(facts['commit-after']).toMatchObject({ lost: 0, duplicates: 2, ledgerRows: 5 });
  });

  test('an idempotent write absorbs the redelivery', () => {
    expect(facts.idempotent).toMatchObject({ lost: 0, duplicates: 0, ledgerRows: 3 });
  });
});

describe('kafka junction: durable orders lab', () => {
  const lab = (() => {
    const found = unit('durable-orders');
    if (found.kind !== 'lab') throw new Error('not a lab');
    return found.lab;
  })();

  test('the default (acks=1, min.insync.replicas=1, no idempotence) fails', () => {
    const { checks, trace } = run(lab, {});
    expect(trace.facts).toMatchObject({ lost: 1, duplicates: 1, expired: 0, acked: 11, singleCopy: 11 });
    expect(checks).toEqual({ 'no-loss': false, 'two-copies': false, writable: true, 'no-duplicates': false });
    expect(trace.outcome.ok).toBe(false);
  });

  test('acks=0 loses a record silently and cannot duplicate', () => {
    const { checks } = run(lab, { acks: '0' });
    expect(checks).toEqual({ 'no-loss': false, 'two-copies': false, writable: true, 'no-duplicates': true });
  });

  test('min.insync.replicas is ignored unless acks=all', () => {
    const { checks } = run(lab, { acks: '1', minIsr: '2' });
    expect(checks).toEqual({ 'no-loss': false, 'two-copies': false, writable: true, 'no-duplicates': false });
  });

  test('acks=all with min.insync.replicas=1 keeps every record but acknowledges single copies', () => {
    const { checks, trace } = run(lab, { acks: 'all', idempotence: true });
    expect(checks).toEqual({ 'no-loss': true, 'two-copies': false, writable: true, 'no-duplicates': true });
    expect(Number(trace.facts?.singleCopy)).toBe(4);
  });

  test('acks=all with min.insync.replicas=2 but no idempotence duplicates the retried record', () => {
    const { checks } = run(lab, { acks: 'all', minIsr: '2' });
    expect(checks).toEqual({ 'no-loss': true, 'two-copies': true, writable: true, 'no-duplicates': false });
  });

  test('min.insync.replicas=3 on three replicas blocks writers through a restart', () => {
    const { checks, trace } = run(lab, { acks: 'all', minIsr: '3', idempotence: true });
    expect(checks['writable']).toBe(false);
    expect(Number(trace.facts?.expired)).toBe(8);
  });

  test('idempotence without acks=all refuses to start', () => {
    const { checks, trace } = run(lab, { acks: '1', idempotence: true });
    expect(trace.outcome.code).toBe('config-error');
    expect(checks['writable']).toBe(false);
  });

  test('acks=all, min.insync.replicas=2 and idempotence pass every check', () => {
    const { checks, trace } = run(lab, { acks: 'all', minIsr: '2', idempotence: true });
    expect(Object.values(checks).every(Boolean)).toBe(true);
    expect(trace.outcome.ok).toBe(true);
    expect(trace.facts).toMatchObject({ acked: 11, lost: 0, singleCopy: 0, expired: 0, duplicates: 0 });
  });
});

describe('kafka junction: poison storm', () => {
  const challenge = (() => {
    const found = unit('poison-storm');
    if (found.kind !== 'challenge') throw new Error('not a challenge');
    return found.challenge;
  })();
  const output = (id: string) => String(challenge.diagnostics.find((diagnostic) => diagnostic.id === id)?.run());

  test('the symptom: a rebalance storm and runaway lag', () => {
    const facts = challenge.symptom().facts ?? {};
    expect(Number(facts.pollTimeouts)).toBeGreaterThan(3);
    expect(Number(facts.rebalances)).toBeGreaterThan(5);
    expect(Number(facts.maxLag)).toBeGreaterThan(10_000);
    expect(facts.maxLagPartition).toBe(3);
    expect(facts.dropped).toBe(0);
  });

  test('only bounded retries with a dead-letter topic solve it', () => {
    const solved = Object.fromEntries(challenge.fixes.map((fix) => [fix.id, challenge.attempt(fix.id).solved]));
    expect(solved).toEqual({ 'session-timeout': false, 'poll-interval': false, 'scale-out': false, 'skip-offset': false, dlt: true });
    const base = runStorm();
    expect(runStorm('session-timeout').maxLag).toBe(base.maxLag);
    expect(runStorm('session-timeout').rebalances).toBe(base.rebalances);
    const longer = runStorm('poll-interval');
    expect(longer.pollTimeouts).toBe(0);
    expect(longer.maxLag).toBeGreaterThan(LAG_LIMIT);
    expect(runStorm('scale-out').pollTimeouts).toBeGreaterThan(0);
    const skip = runStorm('skip-offset');
    expect(skip.dropped).toBe(1);
    expect(skip.maxLag).toBeGreaterThan(LAG_LIMIT);
    expect(runStorm('dlt')).toMatchObject({ pollTimeouts: 0, deadLettered: 2, dropped: 0 });
    expect(runStorm('dlt').maxLag).toBeLessThan(LAG_LIMIT);
  });

  test('the diagnostics point at the poison record and the poll timeout', () => {
    expect(output('describe')).toContain('LOG-END-OFFSET');
    expect(output('app-log')).toContain('InvalidFormatException');
    expect(output('app-log')).toContain('consumer poll timeout has expired');
    expect(output('record')).toContain('"amount":"12.50"');
    expect(output('record')).toContain('producer:checkout-v2');
    expect(output('config')).toContain('max.poll.interval.ms = 300000');
    expect(output('coordinator-log')).toContain('Preparing to rebalance group ledger-writer');
    expect(output('pods')).toMatch(/RESTARTS/);
  });
});
