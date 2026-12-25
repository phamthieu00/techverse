import { describe, expect, test } from 'vitest';
import type { UnitContent } from '@techverse/domain-contracts';
import type { LabConfig, LabDefinition } from '@techverse/lab-engine';
import { billLines, byAccount, isUsageCharge, MONTHS, report, usageCost, type Query } from './bill-lines';
import { countedTwiceScenario, GOOD_QUERY, hourLines, oneHourScenario, threeMonthsScenario } from './bill-scenarios';
import { content } from './index';
import { lesson } from './lessons/reading-the-bill.en';
import { lesson as lessonVi } from './lessons/reading-the-bill.vi';
import { usd } from './observatory';

const ID = 'cloud.cost-observatory';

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

const variant = (change: Partial<Query>) => MONTHS.map((month) => report({ ...GOOD_QUERY, ...change }, month));

describe('the lines of the export', () => {
  test('both views of one hour have the same sum', () => {
    for (const instances of [0, 8, 20, 28, 40]) {
      const lines = hourLines(instances);
      const sum = (index: 1 | 2) => lines.reduce((total, line) => total + line[index], 0);
      expect(sum(1)).toBeCloseTo(sum(2), 9);
    }
  });

  test('negations cancel covered usage, and unblended equals amortized except for the reservation', () => {
    for (const month of MONTHS) {
      const lines = billLines(month);
      const sum = (types: string[]) => lines.filter((line) => types.includes(line.type)).reduce((total, line) => total + line.unblended, 0);
      expect(sum(['SavingsPlanCoveredUsage', 'SavingsPlanNegation'])).toBeCloseTo(0, 6);
      const reservation = lines.filter((line) => line.type === 'DiscountedUsage').reduce((total, line) => total + line.effective, 0);
      const unblended = Object.values(byAccount(month, (line) => (isUsageCharge(line) ? line.unblended : 0))).reduce((a, b) => a + b, 0);
      expect(usageCost(month)).toBeCloseTo(unblended - sum(['Fee']) + reservation, 6);
    }
  });

  test('the recommended report reconciles, leaves nothing over and shows only the real change', () => {
    const [, october, november] = variant({});
    if (!october || !november) throw new Error('missing month');
    expect(november.total).toBeCloseTo(usageCost('2026-11'), 6);
    expect(november.unallocated).toBeCloseTo(0, 6);
    expect(november.checkout + november.search).toBeCloseTo(november.total, 6);
    expect(Math.abs(november.unit.checkout / october.unit.checkout - 1)).toBeLessThan(0.05);
    expect(november.unit.search / october.unit.search).toBeCloseTo(1.196, 2);
  });

  test('both lessons quote the numbers of the model', () => {
    const november = (change: Partial<Query>) => report({ ...GOOD_QUERY, ...change }, '2026-11');
    const tag = november({ owner: 'tag' });
    const account = november({ owner: 'account' });
    const good = november({});
    const quoted = [tag.own.checkout, tag.own.search, tag.unallocated, account.own.search, account.own.platform, good.own.checkout, good.own.search, good.own.platform];
    const units = [...variant({}).flatMap((entry) => [entry.unit.checkout, entry.unit.search]), ...variant({ column: 'unblended' }).map((entry) => entry.unit.checkout)];
    for (const text of [JSON.stringify(lesson), JSON.stringify(lessonVi)]) {
      for (const value of [...quoted, ...units]) expect(text).toContain(usd(value));
      for (const value of [good.checkout, good.search]) expect(text).toContain(value.toFixed(2));
    }
  });
});

describe('the scenarios', () => {
  test('end as they are meant to', () => {
    expect(oneHourScenario().outcome).toMatchObject({ ok: true, code: 'same-sum' });
    expect(threeMonthsScenario().outcome).toMatchObject({ ok: true, code: 'regression-found' });
    const twice = countedTwiceScenario();
    expect(twice.outcome).toMatchObject({ ok: false, code: 'does-not-reconcile' });
    expect(Number(twice.facts?.wrong) - Number(twice.facts?.right)).toBeCloseTo(Number(twice.facts?.used), 6);
  });
});

describe('the allocation lab', () => {
  const found = unit('cost-allocation-query');
  if (found.kind !== 'lab') throw new Error('not a lab');
  const { lab } = found;
  const SOLUTION: LabConfig = { column: 'amortized', charges: 'usage-only', owner: 'tag-then-account', split: 'proportional', shareUnused: true };

  test('the first query runs and fails, the recommended one passes', () => {
    expect(run(lab, {}).trace.outcome).toMatchObject({ ok: false, code: 'does-not-reconcile' });
    const solved = run(lab, SOLUTION);
    expect(solved.trace.outcome).toMatchObject({ ok: true, code: 'trusted' });
    expect(Object.values(solved.checks).every(Boolean)).toBe(true);
  });

  test.each<[string, LabConfig, string]>([
    ['unblended cost raises a false alarm', { column: 'unblended' }, 'no-false-alarm'],
    ['effective cost alone misses most of the bill', { column: 'effective-only' }, 'reconciles'],
    ['the whole fee counts the plan twice', { column: 'amortized-plus-fee' }, 'reconciles'],
    ['everything on the bill includes tax', { charges: 'all' }, 'reconciles'],
    ['a credit hides the rise of search', { charges: 'no-tax' }, 'regression'],
    ['tags alone leave money over', { owner: 'tag' }, 'allocated'],
    ['accounts alone charge the volumes to platform', { owner: 'account' }, 'volumes'],
    ['an even split is unfair', { split: 'even' }, 'fair-share'],
    ['shared cost without an owner', { split: 'none' }, 'allocated'],
    ['unused commitment without an owner', { shareUnused: false }, 'allocated'],
  ])('%s', (_, change, failing) => {
    expect(run(lab, { ...SOLUTION, ...change }).checks[failing]).toBe(false);
  });
});

describe('two totals for one month', () => {
  const found = unit('two-totals');
  if (found.kind !== 'challenge') throw new Error('not a challenge');
  const { challenge } = found;

  test('the totals are one percent apart, the accounts are not', () => {
    const { facts, outcome } = challenge.symptom();
    expect(outcome.ok).toBe(false);
    expect(Math.abs(Number(facts?.platform) / Number(facts?.finance) - 1)).toBeLessThan(0.015);
    expect(Number(facts?.apart)).toBeGreaterThan(150);
  });

  test('only the amortized expression makes the accounts agree', () => {
    expect(challenge.fixes.filter((fix) => challenge.attempt(fix.id).solved).map((fix) => fix.id)).toEqual(['effective-cost']);
  });

  test('the diagnostics show the cause', () => {
    const output = Object.fromEntries(challenge.diagnostics.map((entry) => [entry.id, entry.run()]));
    expect(output.query).toContain("LIKE '%Usage'");
    expect(output.types).toMatch(/DiscountedUsage\s+\$0\.00\s+\$0\.00\s+\$147\.95/);
    expect(output.plan).toContain('$198.72');
    expect(output.copies).toContain('(0 rows)');
  });
});
