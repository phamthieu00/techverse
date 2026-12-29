import { describe, expect, it } from 'vitest';
import { lessonShape, type Lesson } from '@techverse/domain-contracts';
import { hasInlineMarks, type LocalizedText } from '@techverse/i18n';
import { CPU, flow, KB, limitOf, MIX, queueing, SQL, visitorsAt } from './engine/flow';
import { lesson as anatomyEn } from './lessons/anatomy-of-a-large-system.en';
import { lesson as anatomyVi } from './lessons/anatomy-of-a-large-system.vi';
import { lesson as carryEn } from './lessons/how-much-can-it-carry.en';
import { lesson as carryVi } from './lessons/how-much-can-it-carry.vi';
import { lesson as rentEn } from './lessons/owned-or-rented.en';
import { lesson as rentVi } from './lessons/owned-or-rented.vi';
import { ASSUME, costOf, type CostLine } from './model/cost';
import { PARTS, specOf } from './model/parts';
import { withPart, without, type PartId, type Plan, type Side } from './model/plan';
import { stage, STAGES } from './model/stages';
import { cacheMiss, onPremises } from './request-story';

const LESSONS: Record<string, { en: Lesson; vi: Lesson }> = {
  anatomy: { en: anatomyEn, vi: anatomyVi },
  rent: { en: rentEn, vi: rentVi },
  carry: { en: carryEn, vi: carryVi },
};

/** Every text a lesson shows, one after another. */
function textsOf(value: unknown): string[] {
  if (typeof value === 'string') return [value];
  if (Array.isArray(value)) return value.flatMap(textsOf);
  return value !== null && typeof value === 'object' ? Object.values(value).flatMap(textsOf) : [];
}
const textOf = (lesson: Lesson): string => textsOf(lesson).join('\n');

describe.each(Object.entries(LESSONS))('the lesson %s', (_name, { en, vi }) => {
  it('has the same structure in both languages', () => {
    expect(lessonShape(vi)).toBe(lessonShape(en));
  });

  it('has rectangular tables, plain titles, and answers in different places', () => {
    for (const lesson of [en, vi]) {
      for (const block of lesson.blocks) {
        if (block.type === 'table') for (const row of block.rows) expect(row).toHaveLength(block.head.length);
        if (block.type === 'heading') expect(hasInlineMarks(block.text)).toBe(false);
      }
      expect(lesson.check.length).toBeGreaterThanOrEqual(5);
      expect(new Set(lesson.check.map(({ answer }) => answer)).size).toBeGreaterThanOrEqual(3);
    }
  });
});

// --- Numbers that the lessons quote --------------------------------------------------------------

/** What a lesson says, as it is written in English and in Vietnamese, and what the model says now. */
type Quote = [lesson: keyof typeof LESSONS, en: string, vi: string, now: number];

const numberIn = (text: string, thousands: string, decimal: string): number => Number(text.replaceAll(thousands, '').replace(decimal, '.').replace(/[^0-9.]/g, ''));

const plan = (id: string, side: Side): Plan => stage(id).plans[side];
const cost = (id: string, side: Side, rps = stage(id).rps) => costOf(plan(id, side), rps);
const line = (plan: Plan, rps: number, ...ids: CostLine['id'][]): number => costOf(plan, rps).lines.filter(({ id }) => ids.includes(id)).reduce((sum, { monthly }) => sum + monthly, 0);
const busy = (id: string, side: Side, part: PartId): number => (flow(plan(id, side), { rps: stage(id).rps }).uses[part]?.use ?? 0) * 100;

const mine = plan('cached', 'onprem');
const peak = stage('cached').rps;
const per = { static: peak * MIX.static, read: peak * MIX.read, search: peak * MIX.search, write: peak * MIX.write };
const calls = per.read + per.search + per.write;
const now = flow(mine, { rps: peak });

const cores = (side: Side): number => {
  const small = specOf(side, 'app')!.sizes.find((size) => size.cores === 16)!;
  if (side === 'cloud') return small.price / 16;
  return (small.price / ASSUME.months + (small.price * ASSUME.support) / 12 + ((small.watts ?? 0) / 1000) * ASSUME.cooling * 730 * ASSUME.power) / 16;
};

/** Everything but the database is far too large, so that the database decides. */
const generous = (shards: number, replicas: number): Plan => {
  const one = { size: 's', count: 1 };
  const base: Plan = {
    side: 'cloud',
    zones: 3,
    parts: { app: { size: 'xl', count: 400 }, lb: one, cdn: one, storage: one, gateway: { size: 'own', count: 16 }, pooler: one, search: { size: 'l', count: 40 }, queue: one, worker: { size: 'xl', count: 120 }, cache: { size: 'l', count: 10 }, db: { size: 'l', count: shards } },
  };
  return replicas > 0 ? withPart(base, 'replica', { size: 'l', count: replicas }) : base;
};
const primary = (shards: number, replicas: number): number => (flow(generous(shards, replicas), { rps: 100_000 }).uses.db?.use ?? 0) * 100;

const bare = flow(without(without(mine, 'cache'), 'search'), { rps: peak }).uses.db?.load ?? 0;
const noCdn = flow(without(without(mine, 'cdn'), 'storage'), { rps: peak }).gbps;
const middle = plan('no-single-point', 'cloud');
const middleRps = stage('no-single-point').rps;

const QUOTES: Quote[] = [
  ['anatomy', '75 ms', '75 ms', Number(onPremises().facts?.pageMs)],
  ['anatomy', '1,200', '1.200', limitOf(plan('one-server', 'onprem')).rps],
  ['anatomy', '390', '390', limitOf(plan('one-server', 'cloud')).rps],
  ['anatomy', '4,100', '4.100', limitOf(plan('split', 'onprem')).rps],
  ['anatomy', '4,000', '4.000', limitOf(plan('split', 'cloud')).rps],
  ['anatomy', '9,800', '9.800', limitOf(plan('cached', 'onprem')).rps],
  ['anatomy', '18,000', '18.000', limitOf(plan('cached', 'cloud')).rps],
  ['anatomy', '40,000', '40.000', limitOf(plan('no-single-point', 'onprem')).rps],
  ['anatomy', '33,000', '33.000', limitOf(plan('no-single-point', 'cloud')).rps],
  ['anatomy', '187,000', '187.000', limitOf(plan('country', 'onprem')).rps],
  ['anatomy', '190,000', '190.000', limitOf(plan('country', 'cloud')).rps],
  ['anatomy', '60,000 visitors', '60.000 lượt', visitorsAt(stage('one-server').rps).perDay],
  ['anatomy', '300,000 visitors', '300.000 lượt', visitorsAt(stage('split').rps).perDay],
  ['anatomy', '$61,000', '61.000 USD', cost('country', 'onprem', stage('one-server').rps).monthly],
  ['anatomy', '$61,000', '61.000 USD', cost('country', 'cloud', stage('one-server').rps).monthly],

  ['rent', '$10 per core', '10 USD cho mỗi nhân', cores('onprem')],
  ['rent', '$30', '30 USD', cores('cloud')],
  ['rent', '$191,000', '191.000 USD', cost('cached', 'onprem').upfront],
  ['rent', '$360,000', '360.000 USD', cost('no-single-point', 'onprem').upfront],
  ['rent', '$1,040,000', '1.040.000 USD', cost('country', 'onprem').upfront],
  ['rent', '$20,900', '20.900 USD', cost('cached', 'onprem').monthly],
  ['rent', '$41,800', '41.800 USD', cost('no-single-point', 'onprem').monthly],
  ['rent', '$91,600', '91.600 USD', cost('country', 'onprem').monthly],
  ['rent', '$14,100', '14.100 USD', cost('cached', 'cloud').monthly],
  ['rent', '$29,600', '29.600 USD', cost('no-single-point', 'cloud').monthly],
  ['rent', '$139,900', '139.900 USD', cost('country', 'cloud').monthly],
  ['rent', '$16,200', '16.200 USD', cost('cached', 'onprem', 300).monthly],
  ['rent', '$7,800', '7.800 USD', cost('cached', 'cloud', 300).monthly],
  ['rent', '$6,500', '6.500 USD', line(mine, peak, 'people')],
  ['rent', '$7,900', '7.900 USD', line(plan('no-single-point', 'onprem'), middleRps, 'people')],
  ['rent', '$11,500', '11.500 USD', line(plan('country', 'onprem'), stage('country').rps, 'people')],
  ['rent', '$2,900', '2.900 USD', line(plan('cached', 'cloud'), peak, 'people')],
  ['rent', '$3,900', '3.900 USD', line(middle, middleRps, 'people')],
  ['rent', '$9,200', '9.200 USD', line(plan('country', 'cloud'), stage('country').rps, 'people')],
  ['rent', '2.6 engineers', '2,6 kỹ sư', cost('no-single-point', 'onprem').engineers],
  ['rent', '9,800 / 18,000', '9.800 / 18.000', NaN],
  ['rent', '40,000 / 33,000', '40.000 / 33.000', NaN],
  ['rent', '187,000 / 190,000', '187.000 / 190.000', NaN],
  ['rent', '$12,000', '12.000 USD', line(middle, middleRps, 'cdn', 'waf')],
  ['rent', '$12,000', '12.000 USD', line(plan('no-single-point', 'onprem'), middleRps, 'cdn', 'waf')],
  ['rent', '$25,000', '25.000 USD', costOf(without(middle, 'cdn'), middleRps).lines.find(({ label }) => label.en === 'Data going out')?.monthly ?? 0],
  ['rent', '$10,400', '10.400 USD', line(middle, middleRps, 'cdn')],
  ['rent', '$5,700', '5.700 USD', line(withPart(middle, 'gateway', { size: 'managed', count: 1 }), middleRps, 'gateway')],
  ['rent', '$360', '360 USD', line(middle, middleRps, 'gateway')],
  ['rent', '$3,400', '3.400 USD', line(middle, middleRps, 'traffic')],
  ['rent', '$36,000', '36.000 USD', cost('no-single-point', 'onprem').racks * ASSUME.switches],
  ['rent', '$55,000', '55.000 USD', specOf('onprem', 'power')!.sizes[1].price],
  ['rent', '$3,000 a month', '3.000 USD mỗi tháng', line(plan('no-single-point', 'onprem'), middleRps, 'support')],
  ['rent', '$7,200', '7.200 USD', line(plan('no-single-point', 'onprem'), middleRps, 'line')],

  ['carry', '6,000 requests', '6.000 request', peak],
  ['carry', '4,200', '4.200', per.static],
  ['carry', '1,440', '1.440', per.read],
  ['carry', '1,800', '1.800', calls],
  ['carry', '972 Mbps', '972 Mbps', noCdn * 1000],
  ['carry', '174 Mbps', '174 Mbps', now.gbps * 1000],
  ['carry', '121.6', '121,6', (per.static * KB.static + (per.read + per.search) * KB.read + per.write * KB.write) / 1000],
  ['carry', '15.6 cores', '15,6 nhân', (per.read * 0.9 * CPU.readCached) / 1000],
  ['carry', '29.2 cores', '29,2 nhân', now.uses.app?.load ?? 0],
  ['carry', '51 ms', '51 ms', now.p50],
  ['carry', '106 ms', '106 ms', now.p95],
  ['carry', '91%', '91%', (flow(mine, { rps: peak, up: { app: mine.parts.app.count - 1 } }).uses.app?.use ?? 0) * 100],
  ['carry', '83%', '83%', (flow(mine, { rps: peak, warmth: 0 }).uses.app?.use ?? 0) * 100],
  ['carry', '30 ms', '30 ms', queueing(0.6, 1, 20)],
  ['carry', '0.3 ms', '0,3 ms', queueing(0.6, 16, 20)],
  ['carry', '80 ms', '80 ms', queueing(0.8, 1, 20)],
  ['carry', '2.1 ms', '2,1 ms', queueing(0.8, 16, 20)],
  ['carry', '180 ms', '180 ms', queueing(0.9, 1, 20)],
  ['carry', '7.5 ms', '7,5 ms', queueing(0.9, 16, 20)],
  ['carry', '1,980 ms', '1.980 ms', queueing(0.99, 1, 20)],
  ['carry', '119 ms', '119 ms', queueing(0.99, 16, 20)],
  ['carry', '400 of 800', '400 trên 800', NaN],
  ['carry', '9.0 cores', '9,0 nhân', bare],
  ['carry', '1.7 cores', '1,7 nhân', (per.read * 0.1 * SQL.read + per.write * SQL.write) / 1000],
  ['carry', '61%', '61%', busy('cached', 'onprem', 'app')],
  ['carry', '17%', '17%', busy('cached', 'onprem', 'line')],
  ['carry', '50%', '50%', busy('cached', 'onprem', 'db')],
  ['carry', '23%', '23%', busy('cached', 'onprem', 'worker')],
  ['carry', '7.2 cores', '7,2 nhân', now.uses.worker?.load ?? 0],
  ['carry', '9,800', '9.800', limitOf(mine).rps],
  ['carry', '18,000', '18.000', limitOf(plan('cached', 'cloud')).rps],
  ['carry', '81%', '81%', primary(1, 0)],
  ['carry', '75%', '75%', primary(1, 1)],
  ['carry', '75%', '75%', primary(1, 3)],
  ['carry', '40%', '40%', primary(2, 0)],
  ['carry', '124,000', '124.000', limitOf(generous(1, 0)).rps],
  ['carry', '133,000', '133.000', limitOf(generous(1, 1)).rps],
  ['carry', '133,000', '133.000', limitOf(generous(1, 3)).rps],
  ['carry', '248,000', '248.000', limitOf(generous(2, 0)).rps],
];

describe('the numbers in the lessons', () => {
  it.each(QUOTES)('%s: “%s” is still true', (name, en, vi, actual) => {
    expect(textOf(LESSONS[name].en)).toContain(en);
    expect(textOf(LESSONS[name].vi)).toContain(vi);
    if (Number.isNaN(actual)) return;
    const said = numberIn(en, ',', '.');
    expect(numberIn(vi, '.', ',')).toBe(said);
    // Small numbers are quoted with one decimal, so rounding alone can move them by more than a tenth.
    const rounding = en.includes('.') ? 0.05 : 0;
    expect(Math.abs(said - actual), `the lesson says ${said}, the model ${actual}`).toBeLessThanOrEqual(Math.max(actual * 0.1, rounding));
  });

  it('names the right part as the first to give way', () => {
    expect(limitOf(mine).first).toBe('app');
    expect(limitOf(plan('cached', 'cloud')).first).toBe('search');
  });

  it('counts the connections as the engine does', () => {
    expect(now.uses.db).toMatchObject({ load: 400, capacity: 800, unit: 'connections' });
  });

  it('is right about which side is cheaper', () => {
    expect(cost('cached', 'cloud').monthly).toBeLessThan(cost('cached', 'onprem').monthly);
    expect(cost('country', 'onprem').monthly).toBeLessThan(cost('country', 'cloud').monthly);
    expect(cores('onprem') / cores('cloud')).toBeCloseTo(1 / 3, 1);
  });

  it('gives the delivery times of the catalogue', () => {
    expect(STAGES.filter(({ id }) => ['cached', 'no-single-point', 'country'].includes(id)).map(({ id }) => cost(id, 'onprem').days)).toEqual([90, 90, 120]);
    expect([specOf('onprem', 'app')?.days, specOf('onprem', 'line')?.days, specOf('onprem', 'power')?.days, specOf('onprem', 'dr')?.days]).toEqual([42, 60, 90, 120]);
  });

  it('names the stages as the building does', () => {
    const [en, vi] = [textOf(anatomyEn), textOf(anatomyVi)];
    for (const { name } of STAGES) {
      expect(en).toContain(name.en);
      expect(vi).toContain(name.vi);
    }
  });

  it('shows every part with the product of each side', () => {
    const [en, vi] = [textOf(anatomyEn), textOf(anatomyVi)];
    const said = (text: LocalizedText | undefined) => text === undefined || (en.includes(text.en) && vi.includes(text.vi));
    for (const part of Object.values(PARTS)) expect(said(part.name) && said(part.sides.onprem?.product) && said(part.sides.cloud?.product), part.id).toBe(true);
  });

  it('has a miss that costs more than a hit', () => {
    expect(Number(cacheMiss().facts?.pageMs)).toBeGreaterThan(Number(onPremises().facts?.pageMs));
  });
});
