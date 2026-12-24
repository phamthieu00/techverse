import { describe, expect, test } from 'vitest';
import type { Lesson, UnitContent } from '@techverse/domain-contracts';
import type { LabDefinition } from '@techverse/lab-engine';
import { alertSettings, BURNS, HOLDS, LONG_WINDOWS, ruleFile } from './burn-lab';
import { content } from './index';
import { lesson as en } from './lessons/signals-and-slos.en';
import { lesson as vi } from './lessons/signals-and-slos.vi';
import { addSeries, append, bucketQuantile, instantLines, markStale, query, rangeLines, runRule, seconds, valueOf, type Tsdb } from './promql';
import { budgetSpent, burnRate, num, pct } from './story';

const ID = 'devops.observability-tower';

function unit(name: string): UnitContent {
  const found = content.units[`${ID}.${name}`];
  if (!found) throw new Error(`missing unit ${name}`);
  return found;
}

function run(config: Record<string, unknown>) {
  const found = unit('burn-rate');
  if (found.kind !== 'lab') throw new Error('not a lab');
  const lab: LabDefinition = found.lab;
  const defaults = Object.fromEntries(lab.params.map((param) => [param.id, param.default]));
  const merged = { ...defaults, ...config } as Parameters<LabDefinition['simulate']>[0];
  const trace = lab.simulate(merged);
  return { trace, checks: Object.fromEntries(lab.evaluate(trace, merged).map((check) => [check.id, check.passed])) };
}

/** Two counters scraped every 15 seconds at 10 per second; `b` restarts after a minute. */
function twoCounters(): Tsdb {
  const db: Tsdb = new Map();
  const a = addSeries(db, 'hits_total', { job: 'web', pod: 'a' });
  const b = addSeries(db, 'hits_total', { job: 'web', pod: 'b' });
  for (let t = 0; t <= 120; t += 15) {
    append(a, t, 5000 + 10 * t);
    append(b, t, t <= 60 ? 7000 + 10 * t : 10 * (t - 60));
  }
  return db;
}

describe('promql model', () => {
  test('rate corrects the reset of each counter, but not the reset of a sum', () => {
    const db = twoCounters();
    expect(query(db, 'rate(hits_total[1m])', 120).map(({ v }) => v.toFixed(6))).toEqual(['10.000000', '10.000000']);
    expect(valueOf(db, 'sum(rate(hits_total{job="web"}[1m]))', 90)).toBeCloseTo(20, 6);
    expect(valueOf(db, 'rate(sum(hits_total)[1m:15s])', 90)).toBeGreaterThan(100);
    expect(instantLines(db, 'resets(hits_total[2m])', 120)).toEqual(['{job="web", pod="a"} => 0 @[1796083320]', '{job="web", pod="b"} => 1 @[1796083320]']);
  });

  test('a range excludes its left edge and needs two samples', () => {
    const db = twoCounters();
    expect(query(db, 'rate(hits_total[30s])', 120)).toHaveLength(2);
    // 105 < t <= 120 holds one sample.
    expect(query(db, 'rate(hits_total[15s])', 120)).toEqual([]);
  });

  test('a stale series has no value, and an empty result is not zero', () => {
    const db = twoCounters();
    for (const series of db.get('hits_total') ?? []) markStale(series, 135);
    expect(query(db, 'hits_total', 120)).toHaveLength(2);
    expect(query(db, 'hits_total', 135)).toEqual([]);
    expect(query(db, 'sum(hits_total) > 0', 135)).toEqual([]);
    expect(query(db, 'absent(hits_total{job="web", pod=~".+"})', 135)).toEqual([{ labels: { job: 'web' }, v: 1 }]);
    expect(query(db, 'sum(hits_total) or vector(0)', 135)).toEqual([{ labels: {}, v: 0 }]);
    expect(rangeLines(db, 'sum(hits_total)', 105, 150, '15s')).toEqual(['{} =>', '6500 @[1796083305]', '6800 @[1796083320]']);
  });

  test('operators: precedence, matching on labels, filters', () => {
    const db = twoCounters();
    expect(valueOf(db, '1 + 2 * 3', 0)).toBe(7);
    expect(query(db, 'hits_total > (6 * 1000)', 60).map(({ labels }) => labels.pod)).toEqual(['b']);
    expect(query(db, 'hits_total{pod="a"} and hits_total{pod="b"}', 60)).toEqual([]);
    expect(query(db, 'hits_total{pod="a"} or hits_total{pod="b"}', 60)).toHaveLength(2);
    expect(() => query(db, 'rate(hits_total)', 60)).toThrow('expected a range vector');
    expect(() => query(db, 'hits_total[5m]', 60)).toThrow('range vector');
  });

  test('histogram_quantile interpolates inside a bucket and stops at the last finite boundary', () => {
    const buckets = [{ le: 0.1, count: 50 }, { le: 0.5, count: 90 }, { le: 1, count: 98 }, { le: Infinity, count: 100 }];
    expect(bucketQuantile(0.5, buckets)).toBeCloseTo(0.1, 10);
    expect(bucketQuantile(0.7, buckets)).toBeCloseTo(0.3, 10);
    expect(bucketQuantile(0.99, buckets)).toBe(1);
    expect(bucketQuantile(0.9, buckets.slice(0, 3))).toBeNaN();
  });

  test('for: pending until the hold time has passed, and one gap starts over', () => {
    const rule = { active: (now: number) => (now === 180 ? [] : [{ job: 'web' }]), holdFor: seconds('2m') };
    expect(runRule(rule, 60, 480, 60)).toEqual([
      { labels: { job: 'web' }, activeAt: 60, endedAt: 180 },
      { labels: { job: 'web' }, activeAt: 240, firedAt: 360 },
    ]);
  });
});

describe('observability tower', () => {
  const blocks = (lesson: Lesson) => JSON.stringify(lesson.blocks);

  test('the rule file in the lessons is the one the lab writes', () => {
    const { yaml, rules } = ruleFile(alertSettings({ long1: '1h', burn1: '14.4', long2: 'none', short: true, holdFor: '0m', absent: false }));
    expect(rules).toBe(3);
    for (const lesson of [en, vi]) expect(lesson.blocks.flatMap((block) => (block.type === 'code' ? [block.code] : []))).toContain(yaml);
  });

  test('the budget arithmetic in the lessons', () => {
    // Error ratio, hours and share of the 30-day budget, as the alert table has them.
    for (const [ratio, hours, burn, spent] of [[0.0144, 1, 14.4, 0.02], [0.006, 6, 6, 0.05], [0.001, 72, 1, 0.1]] as const) {
      expect(burnRate(ratio)).toBeCloseTo(burn, 10);
      expect(budgetSpent(ratio, hours * 3600)).toBeCloseTo(spent, 10);
    }
    for (const [budget, minutes] of [[0.01, 432], [0.001, 43.2], [0.0005, 21.6], [0.0001, 4.32]] as const) {
      expect(budget * 30 * 24 * 60).toBeCloseTo(minutes, 10);
      const failed = num(budget * 30 * 86_400 * 50);
      expect(blocks(en)).toContain(`"${failed.en}"`);
      expect(blocks(vi)).toContain(`"${failed.vi}"`);
    }
  });

  test('scenarios: a trail, a restart and three percentiles', () => {
    const viz = unit('follow-the-signal');
    if (viz.kind !== 'visualization') throw new Error('not a visualization');
    const facts = Object.fromEntries(viz.scenarios.map((scenario) => [scenario.id, scenario.build().facts ?? {}]));

    // Head sampling loses the trace the investigation needs, tail sampling keeps every failure.
    expect(facts.trail).toMatchObject({ headKeptOurs: false, tailKeptOurs: true });
    expect(facts.trail?.failedTail).toBe(facts.trail?.failed);
    expect(Number(facts.trail?.failedHead) / Number(facts.trail?.failed)).toBeLessThan(0.1);

    const { sumRate, rateSum, podsIn30s, podsIn1m } = facts.counter ?? {};
    expect([podsIn30s, podsIn1m]).toEqual([2, 3]);
    const { avgMs, mergedMs, exactMs, p999, withoutBoundary, share, exactShare } = facts.quantile ?? {};
    expect([p999, withoutBoundary]).toEqual([10, 0]);
    expect(Math.abs(Number(mergedMs) - Number(exactMs))).toBeLessThan(Math.abs(Number(avgMs) - Number(exactMs)) / 5);
    expect(Number(share)).toBeCloseTo(Number(exactShare), 2);

    // The lessons quote these numbers.
    for (const [lesson, locale] of [[en, 'en'], [vi, 'vi']] as const) {
      for (const value of [sumRate, rateSum, avgMs, exactMs]) expect(blocks(lesson)).toContain(num(Number(value))[locale]);
    }
  });

  test('burn-rate lab: the defaults page for trifles and miss the missing metrics', () => {
    const { trace, checks } = run({});
    expect(trace.outcome.ok).toBe(false);
    expect(checks).toMatchObject({ quiet: false, blind: false });
  });

  const GOOD = { long1: '1h', burn1: '14.4', long2: '6h', burn2: '6', short: true, holdFor: '0m', absent: true };

  test('burn-rate lab: every step away from the solution costs a check', () => {
    expect(run(GOOD).checks).toEqual({ quiet: true, outage: true, resolved: true, slow: true, blind: true });
    const failing = (change: Record<string, unknown>) => Object.entries(run({ ...GOOD, ...change }).checks).flatMap(([id, passed]) => (passed ? [] : [id]));
    expect(failing({ absent: false })).toEqual(['blind']);
    expect(failing({ long2: 'none' })).toContain('slow');
    expect(failing({ short: false })).toContain('resolved');
    expect(failing({ holdFor: '1h' })).toContain('outage');
    expect(failing({ burn1: '1' })).toContain('quiet');
    expect(failing({ burn1: '6', long1: '5m' })).toContain('quiet');
  });

  test('burn-rate lab: only the two window pairs of the workbook pass, out of all combinations', () => {
    let combinations = 0;
    const passing: string[] = [];
    for (const long1 of LONG_WINDOWS) for (const burn1 of BURNS) for (const long2 of [...LONG_WINDOWS, 'none']) for (const burn2 of long2 === 'none' ? ['6'] : BURNS) for (const short of [false, true]) for (const holdFor of HOLDS) for (const absent of [false, true]) {
      combinations += 1;
      const { trace, checks } = run({ long1, burn1, long2, burn2, short, holdFor, absent });
      expect(Object.values(checks).every(Boolean)).toBe(trace.outcome.ok);
      if (trace.outcome.ok) passing.push([long1, burn1, long2, burn2, short, holdFor, absent].join(' '));
    }
    expect(combinations).toBe(1080);
    expect(passing.sort()).toEqual(['1h 14.4 6h 6 true 0m true', '6h 6 1h 14.4 true 0m true']);
  });

  function challenge() {
    const found = unit('silent-pager');
    if (found.kind !== 'challenge') throw new Error('not a challenge');
    return found.challenge;
  }

  test('silent pager: the diagnostics lead from the empty ratio to the label', () => {
    const { symptom, diagnostics } = challenge();
    expect(symptom().outcome).toMatchObject({ ok: false, code: 'nobody-paged' });
    const output = Object.fromEntries(diagnostics.map((diagnostic) => [diagnostic.id, diagnostic.run()]));
    // 14:05 is the last value of the ratio, and it is already not a number.
    expect(output.sli?.split('\n').slice(-1)).toEqual(['NaN @[1797948300]']);
    expect(output.up).toMatch(/\n3 @\[1797948300\]\n0 @\[1797948900\]\n/);
    expect(output.targets?.match(/down {2}sample limit exceeded/g)).toHaveLength(3);
    expect(output.config).toContain('sample_limit: 5000');
    expect(output.rules).not.toContain('absent');
    expect(output.metrics).toMatch(/http_request_duration_seconds +\d{5} +99\.\d\d%/);
    expect(output.metrics).toMatch(/user_id="\d+"\} 1$/);
    expect(output.alerts?.match(/TargetDown +2026-12-22 14:16:00 UTC/g)).toHaveLength(3);
    expect(output.alerts).toMatch(/severity=warning\nslack-alerts$/);
  });

  test('silent pager: only taking the label off the metric solves it', () => {
    const { attempt, fixes } = challenge();
    const results = Object.fromEntries(fixes.map(({ id }) => [id, attempt(id)]));
    expect(Object.entries(results).flatMap(([id, { solved }]) => (solved ? [id] : []))).toEqual(['remove-label']);
    expect(results['remove-label']?.trace.facts).toEqual({ targetsUp: true, pagedAfterS: 330, noticed: true, samplesPerScrape: 92 });
    expect(results['raise-limit']?.trace).toMatchObject({ outcome: { code: 'exploding' }, facts: { targetsUp: true, pagedAfterS: -1, noticed: false } });
    // The label is gone after relabelling, but every line of the answer still counts.
    for (const id of ['labeldrop', 'or-zero', 'absent-only']) expect(results[id]?.trace).toMatchObject({ outcome: { code: 'still-blind' }, facts: { targetsUp: false, pagedAfterS: -1 } });
    expect(new Set(Object.values(results).map(({ feedback }) => feedback.en)).size).toBe(fixes.length);
  });

  test('numbers are written the way each locale writes them', () => {
    expect(num(54146.6)).toEqual({ en: '54,147', vi: '54.147' });
    expect(pct(0.0144, 2)).toEqual({ en: '1.44%', vi: '1,44%' });
  });
});
