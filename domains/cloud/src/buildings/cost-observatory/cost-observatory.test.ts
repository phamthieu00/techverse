import { describe, expect, test } from 'vitest';
import type { Lesson, UnitContent } from '@techverse/domain-contracts';
import type { LabConfig, LabDefinition } from '@techverse/lab-engine';
import { TARGET } from './commitment-lab';
import { content } from './index';
import { lesson as en } from './lessons/cost-primer.en';
import { lesson as vi } from './lessons/cost-primer.vi';
import { costByTag, EVALUATION_EVERY, noticedAt, RUNAWAY, runawayCost, splitShared, usd, visibleSpend } from './observatory';
import { breakEven, chargeHour, COMMITTED, crossZoneCost, egressCost, HOURS_PER_MONTH, INSTANCES, planBill, PRICE, SPOT_M7G_LARGE, UNIT_ECONOMICS, WASTE, worthCommitting } from './prices';
import { SEARCH_DAY, searchPlan } from './scenarios';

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

const m7g = INSTANCES['m7g.large'].onDemand;
const rates = COMMITTED['m7g.large'];

describe('the price model', () => {
  test('a commitment is charged every hour and does not carry over', () => {
    const quiet = chargeHour(4, 8 * rates.computeSp, rates.computeSp, m7g);
    expect(quiet.unused).toBeCloseTo(4 * rates.computeSp);
    expect(quiet.overflow).toBe(0);
    const busy = chargeHour(16, 8 * rates.computeSp, rates.computeSp, m7g);
    expect(busy.unused).toBeCloseTo(0);
    expect(busy.overflow).toBeCloseTo(8 * m7g);
  });

  test('an instance is worth committing to only above the break-even share of hours', () => {
    expect(breakEven(rates.computeSp, m7g)).toBeCloseTo(0.758, 3);
    const running = (hours: number) => Array.from({ length: 100 }, (_, hour) => (hour < hours ? 1 : 0));
    const saving = (hours: number) => {
      const bill = planBill(running(hours), rates.computeSp, rates.computeSp, m7g);
      return bill.onDemandEquivalent - bill.total;
    };
    expect(saving(75)).toBeLessThan(0);
    expect(saving(76)).toBeGreaterThan(0);
    expect(worthCommitting(running(75), rates.computeSp, m7g)).toBe(0);
    expect(worthCommitting(running(76), rates.computeSp, m7g)).toBe(1);
  });

  test('the cheapest plan for the search service is its baseline, not its average or its peak', () => {
    expect(worthCommitting(SEARCH_DAY, rates.computeSp, m7g)).toBe(4);
    const totals = Array.from({ length: 17 }, (_, instances) => searchPlan(instances).total);
    expect(totals.indexOf(Math.min(...totals))).toBe(4);
    expect(searchPlan(16).total).toBeGreaterThan(searchPlan(0).total);
  });

  test('data transfer: free allowance, tiers, and zones charged on both sides', () => {
    expect(egressCost(100)).toBe(0);
    expect(egressCost(1000)).toBeCloseTo(81);
    expect(egressCost(20_340)).toBeCloseTo(10_240 * 0.09 + 10_000 * 0.085);
    expect(crossZoneCost(1000)).toBeCloseTo(20);
  });
});

describe('who notices, and what a tag explains', () => {
  test('nobody can see more than the billing data shows', () => {
    const at = noticedAt('anomaly');
    expect(visibleSpend(at).excess).toBeLessThan(runawayCost(at));
    expect(visibleSpend(at - EVALUATION_EVERY).excess).toBeLessThan(RUNAWAY.anomalyThreshold);
    expect(noticedAt('anomaly')).toBeLessThan(noticedAt('forecast'));
    expect(noticedAt('forecast')).toBeLessThan(noticedAt('actual'));
  });

  test('a backfill cannot reach behind the day the tag was added', () => {
    expect(costByTag({ days: 20, taggedFrom: 8, activeFrom: 15 }).untagged).toBe(840);
    expect(costByTag({ days: 20, taggedFrom: 8, activeFrom: 1 }).untagged).toBe(420);
    expect(costByTag({ days: 20, taggedFrom: 1, activeFrom: 1 }).untagged).toBe(0);
  });

  test('a split charge moves the shared cost and loses nothing', () => {
    const report = costByTag({ days: 20, taggedFrom: 8, activeFrom: 1 });
    const shares = splitShared(report);
    expect(shares).toEqual({ checkout: 487.5, search: 292.5 });
    expect(shares.checkout + shares.search + report.untagged).toBe(1200);
  });
});

describe('the lesson quotes the model', () => {
  const m7gXlarge = INSTANCES['m7g.xlarge'].onDemand * HOURS_PER_MONTH;
  const r7gLarge = INSTANCES['r7g.large'].onDemand * HOURS_PER_MONTH;
  const [september, october, november] = UNIT_ECONOMICS as [(typeof UNIT_ECONOMICS)[number], (typeof UNIT_ECONOMICS)[number], (typeof UNIT_ECONOMICS)[number]];
  const atOctoberCost = (october.perThousand * november.orders) / 1000;

  const tables = (lesson: Lesson) => lesson.blocks.flatMap((block) => (block.type === 'table' ? [block.rows] : []));
  const share = (value: number, locale: 'en' | 'vi') => {
    const text = `${(value * 100).toFixed(1)} %`;
    return locale === 'vi' ? text.replace('.', ',') : text;
  };

  test.each([['en', en], ['vi', vi]] as const)('tables, %s', (locale, lesson) => {
    const [pay, sizes, transfer, , waste, orders] = tables(lesson);
    const price = (rate: number, withBreakEven: boolean) => [`$${rate}`, usd(rate * HOURS_PER_MONTH), withBreakEven ? share(breakEven(rate, m7g), locale) : '-'];
    expect(pay?.map((row) => row.slice(1, 4))).toEqual([
      price(m7g, false),
      price(rates.computeSp, true),
      price(rates.instanceSp, true),
      price(rates.standardRi, true),
      price(rates.computeSp3y, true),
      price(SPOT_M7G_LARGE, false),
    ]);
    expect(sizes?.map((row) => row.slice(1))).toEqual(
      [0, 4, 8, 16].map((count) => {
        const bill = searchPlan(count);
        return [`$${(count * rates.computeSp).toFixed(3)}`, count === 0 ? '-' : share(bill.utilisation, locale), share(bill.coverage, locale), usd(bill.total)];
      }),
    );
    expect(transfer?.map((row) => row[2])).toEqual([0, egressCost(1000), 1000 * PRICE.crossRegionGB, crossZoneCost(1000), 0, 1000 * PRICE.natGB, 1000 * PRICE.interfaceEndpointGB, 0].map(usd));
    expect(waste?.map((row) => row[2])).toEqual([WASTE.unattachedVolume, WASTE.idleAlb, WASTE.idleNat, WASTE.oldSnapshots, WASTE.publicIpv4, WASTE.stagingAtNight].map(usd));
    expect(orders?.map((row) => row.slice(1))).toEqual(UNIT_ECONOMICS.map((row) => [usd(row.usd), String(row.orders / 1000), usd(row.perThousand)]));
  });

  test.each([['en', en], ['vi', vi]] as const)('prose and commands, %s', (_, lesson) => {
    const text = JSON.stringify(lesson.blocks);
    for (const amount of [m7gXlarge, r7gLarge, october.usd - september.usd, atOctoberCost, november.usd - atOctoberCost]) expect(text).toContain(usd(amount));
    const report = lesson.blocks.find((block) => block.type === 'code');
    if (report?.type !== 'code') throw new Error('no report');
    const unitPrice: Record<string, number> = {
      'EU-BoxUsage:m7g.large': m7g,
      'EU-EBS:VolumeUsage.gp3': PRICE.gp3GBMonth,
      'EU-NatGateway-Hours': PRICE.natHour,
      'EU-NatGateway-Bytes': PRICE.natGB,
      'EU-PublicIPv4:InUseAddress': PRICE.publicIpv4Hour,
    };
    const lines = report.code.split('\n').filter((line) => line.startsWith('EU-')).map((line) => line.split(/\s+/));
    expect(lines.map(([type]) => type)).toEqual(Object.keys(unitPrice));
    for (const [type, quantity, amount] of lines) expect(Number(amount)).toBeCloseTo(Number(quantity) * (unitPrice[String(type)] ?? NaN), 2);
  });
});

describe('watching-the-money visualization', () => {
  const viz = unit('watching-the-money');
  if (viz.kind !== 'visualization') throw new Error('not a visualization');
  const scenario = (id: string) => {
    const found = viz.scenarios.find((entry) => entry.id === id);
    if (!found) throw new Error(`missing scenario ${id}`);
    return found.build();
  };

  test('three scenarios, three endings', () => {
    const outcomes = Object.fromEntries(viz.scenarios.map((entry) => [entry.id, entry.build().outcome.code]));
    expect(outcomes).toEqual({ 'commitment-day': 'baseline-wins', 'runaway-fleet': 'stopped-by-hand', 'tag-timeline': 'explained' });
  });

  test('the forgotten fleet is reported three times and stopped once, by a person', () => {
    const trace = scenario('runaway-fleet');
    expect(trace.outcome.ok).toBe(false);
    expect(trace.facts).toMatchObject({ anomalyHours: 22, forecastHours: 46, actualHours: 86 });
    expect(Number(trace.facts?.cost)).toBeCloseTo(1266.02);
  });

  test('commitment and tag facts follow the model', () => {
    expect(scenario('commitment-day').facts).toMatchObject({ baseline: 4, average: 8 });
    expect(scenario('tag-timeline').facts).toMatchObject({ untaggedBefore: 840, untaggedAfter: 420, checkout: 487.5, search: 292.5 });
  });
});

describe('commit to the baseline lab', () => {
  const found = unit('commit-to-the-baseline');
  if (found.kind !== 'lab') throw new Error('not a lab');
  const lab = found.lab;
  const passing = { plan: 'compute', commitment: 0.69, spot: 'batch', staging: 'office' };

  test('the defaults fail: everything On-Demand saves nothing and misses the target', () => {
    const { trace, checks } = run(lab, {});
    expect(checks).toEqual({ 'checkout-capacity': true, 'used-january': true, 'used-april': true, saves: false, target: false });
    expect(trace.outcome).toMatchObject({ ok: false, code: 'over-target' });
  });

  test('a Compute plan for the baseline, the batch on Spot and staging asleep at night passes', () => {
    for (const commitment of [0.64, 0.69, 0.76, 0.83]) {
      const { trace, checks } = run(lab, { ...passing, commitment });
      expect(Object.values(checks).every(Boolean), `$${commitment}`).toBe(true);
      expect(trace.outcome).toMatchObject({ ok: true, code: 'on-target' });
      expect(Number(trace.facts?.april)).toBeLessThanOrEqual(TARGET);
    }
  });

  test('a commitment that is too small misses the target, one that is too large is wasted', () => {
    expect(run(lab, { ...passing, commitment: 0.6 }).checks).toMatchObject({ 'used-january': true, saves: true, target: false });
    expect(run(lab, { ...passing, commitment: 0.84 }).checks).toMatchObject({ 'used-january': false, saves: true, target: true });
    expect(run(lab, { ...passing, commitment: 1.8 }).checks).toMatchObject({ 'used-january': false, 'used-april': false, saves: false, target: false });
  });

  test('an EC2 Instance plan for m7g is the best deal in January and pays for nothing in April', () => {
    const instance = run(lab, { ...passing, plan: 'instance', commitment: 0.6 });
    expect(Number(instance.trace.facts?.january)).toBeLessThan(Number(run(lab, passing).trace.facts?.january));
    expect(instance.trace.facts?.aprilUtilisation).toBe(0);
    expect(instance.checks).toMatchObject({ 'used-january': true, 'used-april': false, saves: false, target: false });
  });

  test('the whole web fleet on Spot is the cheapest answer and the wrong one', () => {
    const { trace, checks } = run(lab, { plan: 'none', spot: 'batch-web', staging: 'office' });
    expect(checks).toMatchObject({ 'checkout-capacity': false, target: true });
    expect(trace.outcome).toMatchObject({ ok: false, code: 'fragile' });
  });

  test('no commitment makes up for staging at night or a batch that stays On-Demand', () => {
    for (const patch of [{ staging: 'always' }, { spot: 'none' }]) {
      for (let cents = 0; cents <= 300; cents += 1) {
        const { trace } = run(lab, { ...passing, ...patch, commitment: cents / 100 });
        expect(trace.outcome.ok, `${JSON.stringify(patch)} $${cents / 100}`).toBe(false);
      }
    }
  });
});

describe('NAT surcharge challenge', () => {
  const found = unit('nat-surcharge');
  if (found.kind !== 'challenge') throw new Error('not a challenge');
  const challenge = found.challenge;
  const output = (id: string) => String(challenge.diagnostics.find((diagnostic) => diagnostic.id === id)?.run());
  const facts = (id: string) => challenge.attempt(id).trace.facts;

  test('the symptom: the network costs almost eight times as much as in November', () => {
    expect(challenge.symptom().outcome.ok).toBe(false);
    expect(challenge.symptom().facts).toMatchObject({ network: 923.21, november: 117.77, natGBPerDay: 415, exposed: 0 });
  });

  test('only associating the endpoint with every private route table solves it', () => {
    const solved = Object.fromEntries(challenge.fixes.map((fix) => [fix.id, challenge.attempt(fix.id).solved]));
    expect(solved).toEqual({ 'savings-plan': false, 'nat-per-zone': false, 'interface-endpoint': false, 'public-subnets': false, associate: true });
    expect(facts('savings-plan')).toMatchObject({ network: 923.21 });
    expect(facts('nat-per-zone')).toMatchObject({ network: 757.25, natGBPerDay: 415 });
    expect(facts('interface-endpoint')).toMatchObject({ network: 302.46, natGBPerDay: 15 });
    expect(facts('public-subnets')).toMatchObject({ network: 117.77, exposed: 6 });
    expect(facts('associate')).toMatchObject({ network: 95.87, natGBPerDay: 15, exposed: 0 });
  });

  test('every wrong fix gets its own feedback', () => {
    const feedback = challenge.fixes.map((fix) => challenge.attempt(fix.id).feedback.en);
    expect(new Set(feedback).size).toBe(challenge.fixes.length);
    expect(challenge.hints).toHaveLength(3);
  });

  test('diagnostics are computed from the broken network', () => {
    expect(challenge.diagnostics).toHaveLength(7);
    const [november, december] = output('usage-types').split('# ').slice(1);
    expect(november).toContain('EU-NatGateway-Bytes\t300.0\t14.40');
    expect(december).toContain('EU-NatGateway-Bytes\t8300.0\t398.40');
    expect(december).toContain('EU-DataTransfer-Regional-Bytes\t17600.0\t176.00');
    expect(output('nat-metric')).toContain('2026-11-30T00:00:00+00:00\t12000000000.0');
    expect(output('nat-metric')).toContain('2026-12-01T00:00:00+00:00\t372000000000.0');
    expect(output('flow-logs')).toContain('subnet-0a71c3e9d5b2f4860,7,');
    expect(output('flow-logs')).toContain('subnet-0b82d4fae6c305971,1,');
    const tables = JSON.parse(output('route-tables')) as { Id: string; Routes: [string, string][] }[];
    const withS3 = tables.filter((table) => table.Routes.some(([destination]) => destination.startsWith('pl-'))).map((table) => table.Id);
    const endpoints = JSON.parse(output('endpoints')) as { Type: string; RouteTables: string[] }[];
    expect(tables).toHaveLength(3);
    expect(withS3).toHaveLength(1);
    expect(endpoints[0]).toMatchObject({ Type: 'Gateway', RouteTables: withS3 });
    expect(output('nat-gateways').split('\n')).toHaveLength(1);
  });
});
