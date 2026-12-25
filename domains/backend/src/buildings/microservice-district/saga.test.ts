import { describe, expect, test } from 'vitest';
import type { UnitContent } from '@techverse/domain-contracts';
import type { LabConfig } from '@techverse/lab-engine';
import { content } from './index';
import { lastUnit, runSaga, whole, type OrderCase, type SagaDesign } from './saga';
import { sagaLab } from './saga-lab';

function unit(name: string): UnitContent {
  const found = content.units[`backend.microservice-district.${name}`];
  if (!found) throw new Error(`missing unit ${name}`);
  return found;
}

const good: SagaDesign = { flow: 'authorize-first', onTimeout: 'retry-same-id', deadlineS: 45, durable: true, timeoutS: 5 };
const order = (patch: Partial<OrderCase> = {}): OrderCase => ({ id: '1', what: { en: 'x', vi: 'x' }, ...patch });

describe('the saga model', () => {
  test('a definite refusal undoes the steps before it, last one first', () => {
    const run = runSaga(order({ carrierRefuses: true }), good);
    expect(run).toMatchObject({ status: 'REJECTED', captured: 0, refunded: 0, parcels: 0 });
    const undone = run.events.map((event) => event.title.en).filter((title) => /void|DELETE/.test(title));
    expect(undone).toEqual(['POST /payments/void/1', 'DELETE /reservations/1']);
  });

  test('a timeout after the work was done: assumed, repeated blindly, or asked again', () => {
    const slow = order({ carrierS: 9 });
    const refund: SagaDesign = { ...good, flow: 'capture-first' };
    expect(runSaga(slow, { ...refund, onTimeout: 'compensate' })).toMatchObject({ status: 'REJECTED', refunded: 1, parcels: 1 });
    expect(runSaga(slow, { ...refund, onTimeout: 'cancel-first' })).toMatchObject({ status: 'REJECTED', refunded: 1, parcels: 1 });
    expect(runSaga(slow, { ...refund, onTimeout: 'retry-new-id' }).parcels).toBeGreaterThan(1);
    expect(runSaga(slow, refund)).toMatchObject({ status: 'CONFIRMED', refunded: 0, parcels: 1 });
  });

  test('events are in order of time and end with an answer', () => {
    for (const patch of [{}, { carrierS: 9 }, { cardDeclined: true }, { restart: true }]) {
      const { events } = runSaga(order(patch), good);
      expect(events.map((event) => event.at)).toEqual(events.map((event) => event.at).sort((a, b) => a - b));
      expect(events.at(-1)?.to).toBe('customer');
    }
  });

  test('a restart loses a saga that lives in memory', () => {
    expect(runSaga(order({ restart: true }), { ...good, durable: false }).status).toBe('STUCK');
    expect(whole(runSaga(order({ restart: true }), good))).toBe(true);
  });

  test('only a visible hold sells the last unit once in both races', () => {
    expect([true, false].map((pays) => lastUnit('check', pays).sold)).toEqual([2, 1]);
    expect([true, false].map((pays) => lastUnit('deduct', pays).sold)).toEqual([1, 0]);
    expect([true, false].map((pays) => lastUnit('hold', pays).sold)).toEqual([1, 1]);
  });
});

test('order-saga visualization: three endings', () => {
  const viz = unit('order-saga');
  if (viz.kind !== 'visualization') throw new Error('not a visualization');
  const traces = viz.scenarios.map((scenario) => scenario.build());
  expect(traces.map((trace) => trace.outcome.code)).toEqual(['compensated', 'half-done', 'confirmed']);
  for (const trace of traces) expect(trace.steps.length).toBeLessThanOrEqual(14);
});

describe('saga lab', () => {
  const run = (config: LabConfig) => {
    const merged = { ...Object.fromEntries(sagaLab.params.map((param) => [param.id, param.default])), ...config } as LabConfig;
    const trace = sagaLab.simulate(merged);
    return { trace, checks: Object.fromEntries(sagaLab.evaluate(trace, merged).map((check) => [check.id, check.passed])) };
  };
  const pass = { flow: 'authorize-first', onTimeout: 'retry-same-id', deadline: 45, stock: 'hold', state: 'database' };

  test('the default leaves half orders and a stuck one', () => {
    const { trace, checks } = run({});
    expect(trace.outcome.ok).toBe(false);
    expect(checks).toMatchObject({ whole: false, finished: false, refunds: false, outage: false, stock: false });
  });

  test('authorize, book, capture with one id per step passes', () => {
    expect(Object.values(run(pass).checks).every(Boolean)).toBe(true);
    expect(run(pass).trace.outcome.ok).toBe(true);
  });

  test('every other choice fails for its own reason', () => {
    expect(run({ ...pass, flow: 'capture-first' }).checks).toMatchObject({ whole: true, refunds: false });
    expect(run({ ...pass, flow: 'ship-first' }).checks.whole).toBe(false);
    expect(run({ ...pass, onTimeout: 'compensate' }).checks.whole).toBe(false);
    expect(run({ ...pass, onTimeout: 'retry-new-id' }).checks.once).toBe(false);
    expect(run({ ...pass, deadline: 10 }).checks.outage).toBe(false);
    expect(run({ ...pass, deadline: 600 }).checks.answer).toBe(false);
    expect(run({ ...pass, stock: 'deduct' }).checks.stock).toBe(false);
    expect(run({ ...pass, state: 'memory' }).checks.finished).toBe(false);
  });
});

describe('refunded and shipped', () => {
  const found = unit('refunded-and-shipped');
  if (found.kind !== 'challenge') throw new Error('not a challenge');
  const { challenge } = found;
  const output = (id: string) => String(challenge.diagnostics.find((diagnostic) => diagnostic.id === id)?.run());

  test('two orders are refunded and shipped', () => {
    expect(challenge.symptom().facts).toMatchObject({ freeGoods: 2, twoParcels: 0, lost: 3 });
    expect(output('books')).toMatch(/9411 \| REJECTED +\| +1 \| +1/);
    expect(output('carrier')).toContain('{"reference":"9411","status":"BOOKED","took_s":8}');
    expect(output('log')).not.toContain('finishes the booking');
    expect(output('definition')).toContain('timeout: 5s');
  });

  test('only asking again with the same key solves it', () => {
    expect(Object.fromEntries(challenge.fixes.map((fix) => [fix.id, challenge.attempt(fix.id).trace.outcome.code]))).toEqual({
      'longer-timeout': 'free-goods',
      'cancel-first': 'free-goods',
      'blind-retry': 'two-parcels',
      'ship-first': 'free-goods',
      resolve: 'balanced',
    });
  });
});
