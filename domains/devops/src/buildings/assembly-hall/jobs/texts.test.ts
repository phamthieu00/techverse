import { isComplete, LOCALES, type LocalizedText } from '@techverse/i18n';
import { describe, expect, it } from 'vitest';
import { flow } from '../engine/flow';
import { LABELS } from '../labels';
import { costOf } from '../model/cost';
import { PARTS } from '../model/parts';
import { PART_IDS, SIDES, type PartId, type Plan } from '../model/plan';
import { STAGES, startPlan } from '../model/stages';
import { inheritedSystem, oneRoomBurns, saleDay, theTender } from './challenges';
import { part } from './helpers';
import { buildInTheCloud, buildOnPremises, openWorkshop } from './labs';
import { benchFor, change, press, upTo } from './testing';
import { limitFor, sit, type Job } from './types';

const JOBS = [buildOnPremises, buildInTheCloud, openWorkshop, saleDay, oneRoomBurns, inheritedSystem, theTender];

describe('texts', () => {
  const all = (job: Job): [string, LocalizedText][] => [
    ['brief', job.brief],
    ['debrief', job.debrief],
    ...job.objectives.flatMap(({ id, text, hint }): [string, LocalizedText][] => [[id, text], [`${id} hint`, hint]]),
    ...(job.rules ?? []).flatMap(({ id, text, measured }): [string, LocalizedText][] => [[id, text], [`${id} measured`, measured(job.start)]]),
    ...(job.exam
      ? [['exam', job.exam.name] as [string, LocalizedText], ...job.exam.events.map(({ text }, index): [string, LocalizedText] => [`event ${index}`, text]), ...job.exam.checks.flatMap(({ id, text, measured }): [string, LocalizedText][] => [[id, text], [`${id} measured`, measured(sit(job.exam!, job.start).world)]])]
      : []),
  ];
  const known = Object.fromEntries(
    LOCALES.map((locale) => [
      locale,
      new Set([
        ...Object.values(LABELS).map((label) => label[locale]),
        ...PART_IDS.map((id) => PARTS[id].name[locale]),
        ...PART_IDS.flatMap((id) => SIDES.flatMap((side) => PARTS[id].sides[side]?.sizes.map(({ label }) => label[locale]) ?? [])),
        ...STAGES.map(({ name }) => name[locale]),
      ]),
    ]),
  );

  it.each(JOBS.map((job) => [job.id, job] as const))('%s: complete, and every quoted control exists', (_id, job) => {
    for (const [where, text] of all(job)) {
      expect(isComplete(text), where).toBe(true);
      for (const locale of LOCALES) {
        expect(text[locale], where).not.toMatch(/[{}]|undefined|NaN/);
        for (const [, name] of text[locale].matchAll(/“([^”]*)”/g)) expect(known[locale].has(name), `${where}: “${name}”`).toBe(true);
      }
    }
  });

  it('quotes as many controls in one language as in the other', () => {
    const quotes = (text: string) => [...text.matchAll(/“/g)].length;
    for (const job of JOBS) for (const [where, { en, vi }] of all(job)) expect(quotes(vi), `${job.id} ${where}`).toBe(quotes(en));
  });

  it('says what the model says', () => {
    const before = (job: Job, id: string) => upTo(job, id).plan;
    const use = (plan: Plan, id: PartId, rps: number) => Math.round((flow(plan, { rps }).uses[id]?.use ?? 0) * 100);
    const bill = (plan: Plan, rps: number, id: string) => costOf(plan, rps).lines.find((line) => line.id === id)?.monthly ?? 0;

    expect(limitFor(buildOnPremises.start).rps).toBe(1230);
    expect(use(buildOnPremises.start, 'app', 1230)).toBe(75);
    expect(use(before(buildOnPremises, 'one-dies'), 'app', 3000)).toBe(73);
    expect(use(before(buildOnPremises, 'cache'), 'app', 6000)).toBe(98);
    expect(use(before(buildOnPremises, 'search'), 'app', 6000)).toBe(76);
    expect(use(before(buildOnPremises, 'search'), 'db', 6000)).toBe(44);
    expect(flow(before(buildOnPremises, 'too-many'), { rps: 24_000 }).p95).toBe(10_000);

    expect(limitFor(buildInTheCloud.start).rps).toBe(390);
    expect(limitFor(before(buildInTheCloud, 'first-day')).rps).toBeCloseTo(800, -1);
    const egress = before(buildInTheCloud, 'egress');
    expect(bill(egress, 1500, 'traffic')).toBeGreaterThan(bill(egress, 1500, 'app') + bill(egress, 1500, 'db'));
    expect(use(before(buildInTheCloud, 'cache'), 'db', 6000)).toBe(113);
    expect(use(before(buildInTheCloud, 'search'), 'db', 6000)).toBe(88);
    const gateway = before(buildInTheCloud, 'gateway');
    expect(Math.round(bill(change(gateway, { gateway: part('managed') }), 20_000, 'gateway') / 100)).toBe(57);
    expect(bill(change(gateway, { gateway: part('own', 3) }), 20_000, 'gateway')).toBe(357);
    expect(use(before(buildInTheCloud, 'evening'), 'search', 20_000)).toBe(75);
    expect(costOf(inheritedSystem.start, 1000).upfront).toBe(198_000);
    expect(costOf(before(buildInTheCloud, 'evening'), 20_000).lines[0].id).toBe('cdn');
    for (const side of SIDES) {
      const bench = benchFor(openWorkshop, startPlan(side));
      for (const objective of openWorkshop.objectives) press(bench, objective);
      expect(costOf(bench.plan, 50_000).lines[0].id, side).toBe('cdn');
    }
  });
});
