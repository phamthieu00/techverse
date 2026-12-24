import { describe, expect, test } from 'vitest';
import type { UnitContent } from '@techverse/domain-contracts';
import type { LabDefinition } from '@techverse/lab-engine';
import { barChart, barLieFactor, croppedMin, excelAutoMin, lieFactor, lineChart, percent, stackedChart } from './chart';
import { asDeuteranope, contrastRatio, difference, inspectPalette, PALETTES } from './color';
import { activeByChannel, AGREED, ANY_ORDER, customersByActiveDays, dailyActive, monthlyActive, summedDaily } from './customers';
import { content } from './index';
import { lesson as lessonEn } from './lessons/chart-primer.en';
import { lesson as lessonVi } from './lessons/chart-primer.vi';
import { adjustedConversion, BRANCHES, conversion, DELIVERY_DAYS, deliveryStats, growthOfTotal, meanOfGrowths, overallConversion, series, weekendDays } from './sales';
import { quarterFigures } from './scenarios';

const ID = 'data.viz-pavilion';

function unit(name: string): UnitContent {
  const found = content.units[`${ID}.${name}`];
  if (!found) throw new Error(`missing unit ${name}`);
  return found;
}

function lab(): LabDefinition {
  const found = unit('weekly-review-chart');
  if (found.kind !== 'lab') throw new Error('not a lab');
  return found.lab;
}

function run(config: Record<string, string>) {
  const definition = lab();
  const defaults = Object.fromEntries(definition.params.map((param) => [param.id, param.default]));
  const merged = { ...defaults, ...config } as Parameters<LabDefinition['simulate']>[0];
  const trace = definition.simulate(merged);
  return { trace, facts: trace.facts ?? {}, checks: Object.fromEntries(definition.evaluate(trace, merged).map((check) => [check.id, check.passed])) };
}

function scenario(id: string) {
  const found = unit('same-data-twice');
  if (found.kind !== 'visualization') throw new Error('not a visualization');
  const built = found.scenarios.find((candidate) => candidate.id === id);
  if (!built) throw new Error(`missing scenario ${id}`);
  return built.build();
}

const GOOD = { bucketing: 'complete-weeks', mark: 'line', baseline: 'zero', headline: 'total', identity: 'safe-direct' };

describe('viz pavilion: charts', () => {
  test('bar lengths follow the axis, and values below it are cut off', () => {
    expect(barChart([{ label: 'a', value: 50 }, { label: 'bb', value: 100 }], { min: 0, max: 100 }, 10)).toEqual(['a   50 |█████', 'bb 100 |██████████']);
    expect(barChart([{ label: 'a', value: 50 }, { label: 'bb', value: 100 }], { min: 60, max: 100 }, 10)).toEqual(['a   50 |', 'bb 100 |██████████']);
    const point = (value: number, mark: string) => ({ mark, value, axis: { min: 0, max: 10 } });
    expect(lineChart([{ label: 'W1', values: [point(0, 'A'), point(5, 'B'), point(5, 'C')] }], 10)).toEqual(['W1 |A    *']);
  });

  test('a cropped stacked bar loses its lower segments', () => {
    const [week] = series('complete-weeks').slice(-1);
    expect(stackedChart([week], { min: 0, max: week.total }, 40)[0]).toMatch(/^W32 \|H+D+S+$/);
    expect(stackedChart([week], { min: 200, max: week.total }, 40)[0]).toMatch(/^W32 \|S+$/);
  });

  test('the lie factor is Tufte’s: his fuel-economy example gives 14.8', () => {
    // Data 18 → 27.5 mpg, drawn as lines of 0.6 and 5.3 inches.
    expect(lieFactor([18, 27.5], [0.6, 5.3])).toBeCloseTo(14.8, 1);
    expect(barLieFactor(50, 52, 48)).toBeCloseTo(25);
    expect(barLieFactor(50, 52, 0)).toBeCloseTo(1);
  });

  test('automatic axes follow the documented rule', () => {
    expect(excelAutoMin([50, 100], 10)).toBe(0);
    expect(excelAutoMin([2610, 2688], 20)).toBe(2560);
    expect(croppedMin([30, 97])).toBe(20);
  });
});

describe('viz pavilion: colour', () => {
  test('contrast and difference match reference values', () => {
    expect(contrastRatio('#000000', '#FFFFFF')).toBeCloseTo(21);
    // #767676 is the well-known lightest grey that passes 4.5:1 on white.
    expect(contrastRatio('#767676', '#FFFFFF')).toBeCloseTo(4.54, 2);
    expect(difference('#000000', '#FFFFFF')).toBeCloseTo(100, 1);
    // Neutral greys look the same to everyone.
    expect(asDeuteranope('#808080')).toBe('#808080');
  });

  test('red and green collapse with deuteranopia, the Okabe-Ito colours do not', () => {
    expect(inspectPalette('traffic').closestDeuteranope).toBeLessThan(20);
    expect(inspectPalette('safe').closestDeuteranope).toBeGreaterThan(50);
  });

  test('the contrast ratios quoted in both lessons are computed ones', () => {
    const [blue, green, vermillion] = PALETTES.safe.map((hex) => contrastRatio(hex, '#FFFFFF').toFixed(2));
    for (const value of [blue, green, vermillion]) {
      expect(JSON.stringify(lessonEn.blocks)).toContain(`${value}:1`);
      expect(JSON.stringify(lessonVi.blocks)).toContain(`${value.replace('.', ',')}:1`);
    }
    // Orange, sky blue and yellow of the same palette fail on white.
    for (const hex of ['#E69F00', '#56B4E9', '#F0E442']) expect(contrastRatio(hex, '#FFFFFF')).toBeLessThan(3);
  });
});

describe('viz pavilion: the sales data', () => {
  test('time is cut into the periods the calendar gives', () => {
    expect(series('month').map((bucket) => bucket.days)).toEqual([30, 31, 11]);
    expect(series('week').slice(-2).map((bucket) => [bucket.label, bucket.days])).toEqual([['W32', 7], ['W33', 2]]);
    expect(series('complete-weeks')).toHaveLength(10);
    // Every way of cutting covers the same money.
    const total = (kind: 'month' | 'week') => series(kind).reduce((soFar, bucket) => soFar + bucket.total, 0);
    expect(total('month')).toBeCloseTo(total('week'));
    expect(weekendDays('2026-08-01', '2026-08-11')).toBe(4);
  });

  test('the mean of growth rates and the growth of the total have opposite signs', () => {
    const weeks = series('complete-weeks');
    expect(growthOfTotal(weeks)).toBeLessThan(0);
    expect(meanOfGrowths(weeks)).toBeGreaterThan(0);
  });

  test('a running total rises in every branch, whatever the weeks do', () => {
    const running = series('cumulative');
    for (const branch of BRANCHES) for (let index = 1; index < running.length; index += 1) expect(running[index].values[branch]).toBeGreaterThan(running[index - 1].values[branch]);
  });

  test('the checkout table is a real Simpson’s paradox', () => {
    expect(conversion('after', 'mobile')).toBeGreaterThan(conversion('before', 'mobile'));
    expect(conversion('after', 'desktop')).toBeGreaterThan(conversion('before', 'desktop'));
    expect(overallConversion('after')).toBeLessThan(overallConversion('before'));
    expect(adjustedConversion('before')).toBeCloseTo(overallConversion('before'));
    expect(adjustedConversion('after')).toBeGreaterThan(overallConversion('before'));
  });
});

describe('viz pavilion: lessons and scenarios quote the model', () => {
  test('text charts and figures in both lessons', () => {
    const quarter = quarterFigures();
    const histogram = barChart(DELIVERY_DAYS.map((row) => ({ label: `${row.days}d`, value: row.orders })), { min: 0, max: 450 });
    expect(deliveryStats()).toMatchObject({ mean: 2.85, median: 2, p90: 6, nearMean: 30 });
    for (const lesson of [lessonEn, lessonVi]) {
      const code = lesson.blocks.flatMap((block) => (block.type === 'code' ? [block.code] : [])).join('\n');
      expect(code).toContain(quarter.cropped.join('\n'));
      expect(code).toContain(quarter.honest.join('\n'));
      expect(code).toContain(`lie factor ${quarter.lie.toFixed(1)}`);
      expect(code).toContain(histogram.join('\n'));
      const text = JSON.stringify(lesson.blocks).replace(/(\d),(\d)/g, '$1.$2');
      expect(text).toContain(percent(quarter.data));
      expect(text).toContain(percent(quarter.shown, 0));
      expect(text).toContain(`**${percent(overallConversion('before'))}**`);
      expect(text).toContain(`**${percent(overallConversion('after'))}**`);
      expect(text).toContain(percent(conversion('after', 'desktop')));
    }
  });

  test('scenario outcomes', () => {
    expect(scenario('axes').facts).toMatchObject({ lieFactor: 52.2, axisMin: 2560, aheadNarrow: 7, aheadWide: 0 });
    expect(scenario('time').facts).toMatchObject({ partialMonth: -64.7, completeWeeks: -0.9, falling: 4 });
    expect(scenario('averages').facts).toMatchObject({ mean: 2.85, median: 2, p90: 6, before: 0.038, after: 0.032, adjusted: 0.0432 });
  });
});

describe('viz pavilion: weekly review lab', () => {
  test('the default chart fails every check', () => {
    const { trace, facts, checks } = run({});
    expect(trace.outcome.ok).toBe(false);
    expect(checks).toEqual({ trend: false, lengths: false, 'common-scale': false, headline: false, contrast: false, 'not-colour-alone': false });
    expect(facts).toMatchObject({ lastPeriodDays: 2, axisMin: 50 });
  });

  test('exactly three configurations pass: lines on any axis, or bars side by side from zero', () => {
    const options = (id: string) => {
      const param = lab().params.find((candidate) => candidate.id === id);
      if (param?.kind !== 'select') throw new Error(`${id} is not a select`);
      return param.options.map((option) => option.value);
    };
    const passing: string[] = [];
    for (const bucketing of options('bucketing')) {
      for (const mark of options('mark')) {
        for (const baseline of options('baseline')) {
          for (const headline of options('headline')) {
            for (const identity of options('identity')) {
              const name = [bucketing, mark, baseline, headline, identity].join('/');
              const { trace, checks } = run({ bucketing, mark, baseline, headline, identity });
              const all = Object.values(checks).every(Boolean);
              expect(all, name).toBe(trace.outcome.ok);
              if (all) passing.push(name);
            }
          }
        }
      }
    }
    expect(passing).toEqual(['complete-weeks/grouped/zero/total/safe-direct', 'complete-weeks/line/cropped/total/safe-direct', 'complete-weeks/line/zero/total/safe-direct']);
  });

  test('each wrong choice fails for its own reason', () => {
    const all = { trend: true, lengths: true, 'common-scale': true, headline: true, contrast: true, 'not-colour-alone': true };
    expect(run(GOOD).checks).toEqual(all);
    // Everything collapses, the headline included.
    expect(run({ ...GOOD, bucketing: 'week' })).toMatchObject({ checks: { ...all, trend: false, headline: false }, facts: { headline: -76.2 } });
    expect(run({ ...GOOD, bucketing: 'month' }).checks).toEqual({ ...all, trend: false, headline: false });
    // Everything rises.
    expect(run({ ...GOOD, bucketing: 'cumulative' })).toMatchObject({ checks: { ...all, trend: false, headline: false }, facts: { headline: 11.4 } });
    // The sign of the headline flips.
    expect(run({ ...GOOD, headline: 'mean' })).toMatchObject({ checks: { ...all, headline: false }, facts: { headline: 1 } });
    expect(run({ ...GOOD, mark: 'grouped', baseline: 'cropped' })).toMatchObject({ checks: { ...all, lengths: false }, facts: { lieFactor: 2 } });
    expect(run({ ...GOOD, mark: 'stacked' }).checks).toEqual({ ...all, 'common-scale': false });
    expect(run({ ...GOOD, mark: 'pie' }).checks).toEqual({ ...all, 'common-scale': false });
    expect(run({ ...GOOD, identity: 'safe-legend' }).checks).toEqual({ ...all, 'not-colour-alone': false });
    expect(run({ ...GOOD, identity: 'pastel-direct' }).checks).toEqual({ ...all, contrast: false });
  });
});

describe('viz pavilion: two dashboards, two answers', () => {
  const found = unit('two-dashboards');
  if (found.kind !== 'challenge') throw new Error('not a challenge');
  const challenge = found.challenge;
  const output = (id: string) => String(challenge.diagnostics.find((diagnostic) => diagnostic.id === id)?.run());

  test('the sum of daily distinct counts exceeds the number of customers who exist', () => {
    const symptom = challenge.symptom();
    expect(symptom.outcome.ok).toBe(false);
    expect(symptom.facts).toMatchObject({ marketing: summedDaily(ANY_ORDER), finance: monthlyActive(AGREED) });
    expect(summedDaily(ANY_ORDER)).toBeGreaterThan(monthlyActive(ANY_ORDER));
    expect(dailyActive(ANY_ORDER)).toHaveLength(31);
    // Channels overlap, so a correct breakdown adds up to more than its total.
    expect(activeByChannel(AGREED).reduce((soFar, row) => soFar + Number(row.active_customers), 0)).toBeGreaterThan(monthlyActive(AGREED));
    for (const locale of ['en', 'vi'] as const) {
      expect(challenge.brief[locale]).toContain(`**${summedDaily(ANY_ORDER)}**`);
      expect(challenge.brief[locale]).toContain(`**${monthlyActive(AGREED)}**`);
    }
  });

  test('only one shared definition solves it', () => {
    const solved = Object.fromEntries(challenge.fixes.map((fix) => [fix.id, challenge.attempt(fix.id).solved]));
    expect(solved).toEqual({ refresh: false, average: false, 'add-filter': false, 'copy-sql': false, semantic: true });
    const facts = (id: string) => challenge.attempt(id).trace.facts ?? {};
    expect(facts('refresh').marketing).toBe(challenge.symptom().facts?.marketing);
    expect(Number(facts('add-filter').marketing)).toBeGreaterThan(Number(facts('add-filter').finance));
    expect(Number(facts('average').marketing)).toBeLessThan(Number(facts('average').finance));
    // The copy is right today and wrong after the definition changes.
    expect(facts('copy-sql').marketing).toBe(facts('copy-sql').finance);
    expect(facts('copy-sql').marketingLater).not.toBe(facts('copy-sql').financeLater);
    expect(facts('semantic').marketingLater).toBe(facts('semantic').financeLater);
    expect(facts('semantic').financeLater).not.toBe(facts('semantic').finance);
  });

  test('diagnostics are computed from the orders', () => {
    const added = customersByActiveDays(ANY_ORDER);
    expect(added.reduce((soFar, row) => soFar + Number(row.added_to_sum), 0)).toBe(summedDaily(ANY_ORDER));
    expect(added.reduce((soFar, row) => soFar + Number(row.customers), 0)).toBe(monthlyActive(ANY_ORDER));
    expect(output('days').split('\n')).toHaveLength(added.length + 3);
    expect(output('status')).toMatch(new RegExp(`paid +\\| +\\d+ \\| +${monthlyActive(AGREED)}`));
    expect(output('marketing')).toContain('y: sum(active_customers)');
    expect(output('finance')).toContain("status = 'paid'");
    expect(output('refresh').match(/2026-08-03 06:00/g)).toHaveLength(2);
  });
});
