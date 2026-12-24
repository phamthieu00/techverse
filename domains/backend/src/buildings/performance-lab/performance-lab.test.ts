import { describe, expect, test } from 'vitest';
import type { UnitContent } from '@techverse/domain-contracts';
import { defaultLabConfig, type LabConfig, type LabDefinition } from '@techverse/lab-engine';
import { seeded } from '../kafka-junction/kafka';
import { arrivalTimes, average, averageInside, countAt, erlangC, exponential, latency, percentile, replay, type Plan, type Work } from './engine';
import { content } from './index';
import { lesson as lessonEn } from './lessons/performance-primer.en';
import { CAPACITY, FREEZE, RATES, reportOf, runAt, runStall, TEST_RATE } from './load-tests';
import { choosePath, ERROR_LIMIT, estimatedRows, explain, P99_LIMIT, readRows, requestOf, ROWS, runHistory, SEQ_SCAN_COST, answersOf, type HistoryFix } from './order-history';
import { DB_CAPACITY, runPool } from './pool-size';

const ID = 'backend.performance-lab';

function unit(name: string): UnitContent {
  const found = content.units[`${ID}.${name}`];
  if (!found) throw new Error(`missing unit ${name}`);
  return found;
}

function run(definition: LabDefinition, config: LabConfig) {
  const merged = { ...defaultLabConfig(definition), ...config };
  const trace = definition.simulate(merged);
  return { trace, checks: Object.fromEntries(definition.evaluate(trace, merged).map((check) => [check.id, check.passed])) };
}

const one: Plan = { pods: 1, pool: 1, maxWaiting: Infinity, waitMs: Infinity, cores: 1, contention: 0 };
const work = (id: number, at: number, cpuMs: number, ioMs = 0): Work => ({ id, pod: 0, at, ioMs, cpuMs });

describe('performance lab: the engine', () => {
  test('one worker serves in order of arrival', () => {
    const { served, busyCores } = replay(one, [work(0, 0, 10), work(1, 2, 10), work(2, 30, 10)]);
    expect(served.map(latency)).toEqual([10, 18, 10]);
    expect(busyCores[0]).toBeCloseTo(0.03, 10);
  });

  test('running queries share the cores, and too many of them slow each other down', () => {
    const together = (contention: number) => replay({ ...one, pool: 4, cores: 2, contention }, [0, 1, 2, 3].map((id) => work(id, 0, 10))).served.map(latency);
    together(0).forEach((ms) => expect(ms).toBeCloseTo(20, 6));
    together(0.1).forEach((ms) => expect(ms).toBeCloseTo(24, 6));
  });

  test('waiting for the disk takes no CPU', () => {
    const { served } = replay({ ...one, pool: 2 }, [work(0, 0, 5, 5), work(1, 5, 5, 5)]);
    expect(served.map((item) => item.doneAt)).toEqual([10, 15]);
  });

  test('a full waiting line refuses at once, an impatient request gives up, a slow statement is cancelled', () => {
    const arrivals = [work(0, 0, 100), work(1, 1, 10), work(2, 2, 10)];
    expect(replay({ ...one, maxWaiting: 1, waitMs: 50 }, arrivals).served.map((item) => [item.status, item.doneAt])).toEqual([['ok', 100], ['timeout', 51], ['rejected', 2]]);
    expect(replay({ ...one, statementMs: 30 }, arrivals).served.map((item) => [item.status, item.doneAt])).toEqual([['cancelled', 30], ['ok', 40], ['ok', 50]]);
  });

  test('nothing moves during a freeze', () => {
    expect(replay({ ...one, freeze: { from: 5, to: 105 } }, [work(0, 0, 10), work(1, 50, 10)]).served.map((item) => item.doneAt)).toEqual([110, 120]);
  });

  test('waiting times agree with Erlang C, and Little’s law holds', () => {
    for (const utilisation of [0.5, 0.8, 0.9]) {
      const random = seeded(2_026);
      const rate = utilisation * CAPACITY;
      const until = 120_000;
      const { served } = replay({ ...one, pool: 8, cores: 8 }, arrivalTimes(rate, 0, until, random).map((at, id) => work(id, at, exponential(10, random))));
      const mean = average(served.map(latency));
      const theory = 10 * (1 + erlangC(8, utilisation) / (8 * (1 - utilisation)));
      expect(Math.abs(mean / theory - 1), `${utilisation}`).toBeLessThan(0.05);
      expect(Math.abs(averageInside(served, until, 10) / ((served.length / until) * mean) - 1), `${utilisation}`).toBeLessThan(0.02);
    }
  });

  test('percentiles use the nearest rank', () => {
    const values = [...Array.from({ length: 98 }, () => 20), 2_000, 2_000];
    expect([percentile(values, 0.5), percentile(values, 0.99), Math.round(average(values))]).toEqual([20, 2_000, 60]);
    expect(percentile([], 0.99)).toBe(0);
  });
});

describe('performance lab: the tables in the lesson', () => {
  const tables = lessonEn.blocks.filter((block) => block.type === 'table');
  const rowsOf = (head: string) => {
    const found = tables.find((table) => table.head[0] === head);
    if (!found) throw new Error(`no table ${head}`);
    return found.rows;
  };

  test('response time by utilisation comes from Erlang C', () => {
    const shown = rowsOf('Workers sharing one queue');
    const computed = [1, 8, 32].map((servers) => [String(servers), ...[0.5, 0.8, 0.9, 0.95].map((busy) => `${(1 + erlangC(servers, busy) / (servers * (1 - busy))).toFixed(1)} ×`)]);
    expect(shown).toEqual(computed);
  });

  test('throughput by pool size comes from the replay', () => {
    for (const [pool, perSecond, inDatabase] of rowsOf('Connections in total')) {
      const random = seeded(1);
      const backlog = Array.from({ length: 24_000 }, (_, id) => work(id, 0, exponential(2, random), exponential(6, random)));
      const { served } = replay({ ...one, pool: Number(pool), cores: 4, contention: 0.006 }, backlog);
      const measured = served.filter((item) => item.doneAt >= 1_000 && item.doneAt < 11_000);
      const rate = measured.length / 10;
      const ms = average(measured.map((item) => item.doneAt - (item.startedAt ?? 0)));
      const claimedRate = Number((perSecond as string).replace(',', ''));
      const claimedMs = parseFloat(inDatabase as string);
      expect(Math.abs(rate / claimedRate - 1), `${pool}: ${rate} a second`).toBeLessThan(0.03);
      expect(Math.abs(ms / claimedMs - 1), `${pool}: ${ms} ms`).toBeLessThan(0.05);
    }
  });

  test('the fan-out numbers are right', () => {
    expect(Math.round((1 - 0.99 ** 100) * 100)).toBe(63);
    expect(1 - 0.99 ** 10).toBeCloseTo(0.096, 3);
  });
});

describe('performance lab: load tests', () => {
  test('the p99 rises slowly, then steeply, and has no steady state above capacity', () => {
    const runs = RATES.map(runAt);
    runs.slice(1).forEach((after, index) => expect(after.p99).toBeGreaterThan((runs[index] as (typeof runs)[number]).p99));
    const p99 = (rate: number) => runAt(rate).p99;
    expect(p99(640) - p99(400)).toBeLessThan(10);
    expect(p99(784) - p99(760)).toBeGreaterThan(100);
    expect(p99(784) / p99(760)).toBeGreaterThan(2);
    expect(runAt(720).p50 / runAt(400).p50).toBeGreaterThan(1.7);
    expect(p99(880)).toBeGreaterThan(10_000);
  });

  test('the closed test leaves out almost everybody who would have been hurt', () => {
    const planned = ((FREEZE.to - FREEZE.from) / 1_000) * TEST_RATE;
    const during = (model: 'closed' | 'open') => runStall(model).filter((item) => item.at >= FREEZE.from && item.at < FREEZE.to).length;
    expect(during('open')).toBe(planned);
    expect(during('closed')).toBeLessThanOrEqual(20);
    const closed = reportOf(runStall('closed'));
    const open = reportOf(runStall('open'));
    expect(closed.slow).toBe(20);
    expect(closed.p99).toBeLessThan(60);
    expect(closed.max).toBeGreaterThan(2_900);
    expect(open.p99).toBeGreaterThan(2_500);
    expect(open.slow).toBeGreaterThan(1_000);
  });

  test('both tests agree until the freeze, and a connection never has two requests under way', () => {
    const before = (model: 'closed' | 'open') => percentile(runStall(model).filter((item) => item.doneAt < FREEZE.from).map(latency), 0.99);
    expect(Math.abs(before('closed') - before('open'))).toBeLessThan(10);
    for (const t of [1_000, 13_000, 15_050, 29_000]) {
      const { waiting, running } = countAt(runStall('closed'), t);
      expect(waiting + running).toBeLessThanOrEqual(20);
    }
  });

  test('scenario outcomes', () => {
    const viz = unit('load-tests');
    if (viz.kind !== 'visualization') throw new Error('not a visualization');
    expect(viz.scenarios.map((scenario) => [scenario.id, scenario.build().outcome.code])).toEqual([
      ['knee', 'knee'],
      ['closed-loop', 'coordinated-omission'],
      ['open-loop', 'honest'],
    ]);
  });
});

describe('performance lab: pool size', () => {
  const lab = (() => {
    const found = unit('pool-size');
    if (found.kind !== 'lab') throw new Error('not a lab');
    return found.lab;
  })();
  const passed = { steady: true, goodput: true, quick: true, recovers: true };

  test('the defaults look fine before the burst and collapse in it', () => {
    const { checks, trace } = run(lab, {});
    expect(checks).toEqual({ steady: true, goodput: false, quick: false, recovers: false });
    expect(trace.outcome).toMatchObject({ ok: false, code: 'wasted-capacity' });
    // Fewer answers than a normal evening needs, so the queue never shrinks.
    expect(Number(trace.facts?.goodput)).toBeLessThan(1_000);
  });

  test('four to eight connections with a short waiting line pass', () => {
    for (const pool of [4, 6, 8]) {
      for (const waiting of ['10', '40']) expect(run(lab, { pool, waiting, timeout: '250' }).checks, `${pool} connections, ${waiting} waiting`).toEqual(passed);
    }
    expect(run(lab, { pool: 6, waiting: '40' }).checks, 'a short line makes the long default timeout harmless').toEqual(passed);
  });

  test('each wrong design fails for its own reason', () => {
    expect(run(lab, { pool: 1, waiting: '40', timeout: '250' }).trace.outcome.code).toBe('starved');
    expect(run(lab, { pool: 3, waiting: '40', timeout: '250' }).checks).toMatchObject({ steady: true, goodput: false });
    expect(run(lab, { pool: 12, waiting: '10', timeout: '250' }).checks).toEqual({ ...passed, goodput: false });
    expect(run(lab, { pool: 6, waiting: '80', timeout: '250' }).trace.outcome.code).toBe('long-queue');
    expect(run(lab, { pool: 6, timeout: '250' }).checks).toEqual({ ...passed, quick: false });
    expect(run(lab, { pool: 6 }).checks).toEqual({ ...passed, quick: false, recovers: false });
    expect(run(lab, { pool: 6, waiting: '0', timeout: '250' }).checks).toMatchObject({ steady: false });
  });

  test('no design beats the database, and every request is accounted for', () => {
    for (const pool of [2, 6, 50]) {
      const result = runPool({ pool, waiting: 40, timeout: 250 });
      expect(result.goodput).toBeLessThan(DB_CAPACITY * 1.05);
      expect(result.served.filter((item) => item.status === 'ok').length + result.refused + result.timedOut).toBe(result.served.length);
    }
  });
});

describe('performance lab: slow for some', () => {
  const challenge = (() => {
    const found = unit('slow-for-some');
    if (found.kind !== 'challenge') throw new Error('not a challenge');
    return found.challenge;
  })();
  const output = (id: string) => {
    const found = challenge.diagnostics.find((diagnostic) => diagnostic.id === id);
    if (!found) throw new Error(`no diagnostic ${id}`);
    return found.run();
  };
  const runOf = (fix: HistoryFix) => runHistory(fix);
  const base = runHistory();

  test('only the composite index solves it', () => {
    expect(challenge.fixes.filter((fix) => challenge.attempt(fix.id).solved).map((fix) => fix.id)).toEqual(['shop-time-index']);
    const solved = runOf('shop-time-index');
    expect(solved.p99).toBeLessThan(P99_LIMIT / 10);
    expect(solved.busyCores).toBeLessThan(0.1);
    expect(solved.waitedShare).toBe(0);
  });

  test('the symptom is a healthy median over a terrible tail', () => {
    expect(challenge.symptom().outcome).toMatchObject({ ok: false, code: 'slow-tail' });
    expect(Math.floor(base.p50)).toBe(12);
    expect(base.p99).toBeGreaterThan(2_000);
    expect(percentile(answersOf(base, 'small').map((answer) => answer.ms), 0.5)).toBeGreaterThan(300);
    expect(percentile(answersOf(base, 'busy').map((answer) => answer.ms), 0.5)).toBeLessThan(10);
  });

  test('every wrong fix fails for the reason its feedback gives', () => {
    const pool = runOf('bigger-pool');
    expect(base.waitedShare).toBeGreaterThan(0.1);
    expect(pool.waitedShare).toBe(0);
    expect(pool.p99).toBeGreaterThan(2_000);
    expect(pool.meanExec).toBeGreaterThan(base.meanExec);
    expect(pool.max).toBeGreaterThan(base.max);

    const json = runOf('faster-json');
    expect(base.p50 - json.p50).toBeCloseTo(2.3, 1);
    expect(json.p99).toBeGreaterThan(2_000);

    const timeout = runOf('statement-timeout');
    expect(timeout.errorShare).toBeGreaterThan(ERROR_LIMIT * 10);
    expect(timeout.busyCores).toBeLessThan(base.busyCores);
    for (const kind of ['new', 'closed'] as const) expect(answersOf(timeout, kind).every(({ served }) => served.status === 'cancelled'), kind).toBe(true);

    const shop = runOf('shop-index');
    expect(shop.p95).toBeLessThan(10);
    expect(shop.p99).toBeGreaterThan(500);
    expect(choosePath(requestOf('small').shop, shop.variant.indexes).path).toBe('orders_shop_id_idx');
    expect(choosePath(requestOf('closed').shop, shop.variant.indexes).path).toBe('orders_created_at_idx');
  });

  test('a sequential scan would lose for every kind of shop, so the planner may leave it out', () => {
    for (const kind of ['busy', 'regular', 'small', 'new', 'closed'] as const) expect(choosePath(requestOf(kind).shop, base.variant.indexes).limitCost, kind).toBeLessThan(SEQ_SCAN_COST);
  });

  test('the plans show the wasted rows and the wrong estimate', () => {
    const request = requestOf('small');
    const { rows } = readRows(request, 'orders_created_at_idx');
    expect(rows).toBeGreaterThan(2_000_000);
    expect(rows).toBeLessThanOrEqual(ROWS);
    expect(explain(request, base.variant.indexes).join('\n')).toContain(`Rows Removed by Filter: ${rows - 20}`);
    expect(estimatedRows(request.shop)).toBeGreaterThan(request.shop.orders);
    expect(output('plans').match(/Rows Removed by Filter/g)).toHaveLength(2);
    expect(explain(request, runOf('shop-time-index').variant.indexes).join('\n')).not.toContain('Removed by Filter');
  });

  test('the other diagnostics point the same way', () => {
    const [, first, second] = output('statements').split('\n').slice(1).filter((line) => line.includes('SELECT') || line.startsWith(' calls'));
    expect(first).toMatch(/\|\s+99\.\d \|.*shop_id = \$1/);
    expect(second).toContain('date_trunc');
    // 1.56 s of CPU in 30 s: the pod is waiting, not computing.
    const share = Number(/Total samples = [\d.]+s \(([\d.]+)%\)/.exec(output('profile'))?.[1]);
    expect(share).toBeGreaterThan(1);
    expect(share).toBeLessThan(10);
    expect(output('profile')).toContain('encoding/json');
    expect(output('table')).not.toContain('btree (shop_id');
    expect(output('pool').match(/"max_conns":4/g)).toHaveLength(4);
  });

  test('an unknown fix changes nothing', () => {
    expect(challenge.attempt('reboot').solved).toBe(false);
  });
});
