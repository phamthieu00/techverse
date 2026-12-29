import { describe, expect, it } from 'vitest';
import { World } from '../engine/world';
import { PARTS } from '../model/parts';
import { PART_IDS, withPart, without, type Plan, type Side } from '../model/plan';
import { STAGES, startPlan } from '../model/stages';
import { inheritedSystem, oneRoomBurns, saleDay, theTender } from './challenges';
import { curve, dollars, ensure, lostOrders, number, part, percent, spent, twin } from './helpers';
import { buildInTheCloud } from './labs';
import { change } from './testing';
import { ExamRun, JobRun, sit, type Job } from './types';

const EXAMS = [saleDay, oneRoomBurns, inheritedSystem, theTender];

// --- Exams -----------------------------------------------------------------------------------

/** What keeps a design from passing: rules first, because the exam does not begin while one is broken. */
function failures(job: Job, plan: Plan): string[] {
  const broken = (job.rules ?? []).filter((rule) => !rule.ok(plan)).map(({ id }) => id);
  if (broken.length > 0 || !job.exam) return broken;
  const run = sit(job.exam, plan);
  return job.exam.checks.filter((check) => !check.ok(run.world)).map(({ id }) => id);
}

const maximal = (side: Side): Plan => {
  let plan: Plan = { ...startPlan(side), zones: 3 };
  for (const id of PART_IDS) {
    const spec = PARTS[id].sides[side];
    if (spec) plan = withPart(plan, id, { size: spec.sizes[spec.sizes.length - 1].id, count: spec.most, ...(spec.standby && { standby: true }) });
  }
  return plan;
};
const onlyServers = (job: Job): Plan => change(job.start, { app: part(job.start.side === 'cloud' ? 'xl' : 'l', 20) });

const evening = change(saleDay.start, { app: part('l', 8, 40), worker: part('m', 2, 20), db: twin('m'), cache: twin('m'), search: part('m', 6), pooler: part('s'), waf: part('s'), cluster: part('s'), gateway: part('own', 2) }, 3);
const insured = change(oneRoomBurns.start, { line: part('s', 2), firewall: part('s', 2), lb: part('s', 2), app: part('s', 8), db: twin('m'), cache: twin('s'), power: part('generator') }, 3);
const repaired = change(inheritedSystem.start, { lb: part('s'), cdn: part('s'), line: part('s'), worker: part('s'), cache: part('s') });
const theatre: Plan = {
  side: 'cloud',
  zones: 2,
  parts: { dns: part('s'), cdn: part('s'), firewall: part('s'), lb: part('s'), storage: part('s'), backup: part('far'), app: part('l', 2, 16), cache: part('s'), search: part('m', 2), db: twin('m'), cluster: part('s') },
};

const PASS: [string, Job, Plan][] = [
  ['gateway, Kubernetes and a middling minimum', saleDay, evening],
  ['no gateway, but more servers that always run', saleDay, change(evening, { gateway: null, app: part('l', 11, 40) })],
  ['two zones, few large instances, and the managed gateway', saleDay, change(evening, { app: part('xl', 4, 20), gateway: part('managed') }, 2)],
  ['many small servers, invoices drawn at once', oneRoomBurns, insured],
  ['a queue, three large servers and a smaller database', oneRoomBurns, change(insured, { app: part('m', 3), db: twin('s'), queue: part('s'), worker: part('s', 2) })],
  ['no cache, but more servers', oneRoomBurns, change(insured, { cache: null, app: part('s', 10), db: twin('s') })],
  ['balancer, line, worker and cache', inheritedSystem, repaired],
  ['a fifth server instead of the cache', inheritedSystem, change(repaired, { cache: null, app: part('s', 5) })],
  ['no queue any more, and more servers', inheritedSystem, change(repaired, { queue: null, worker: null, cache: null, app: part('s', 7) })],
  ['a small minimum, and Kubernetes that starts quickly', theTender, theatre],
  ['a larger minimum without Kubernetes', theTender, change(theatre, { cluster: null, app: part('l', 5, 16) })],
  ['a queue for the slow work', theTender, change(theatre, { cluster: null, app: part('l', 3, 16), queue: part('s'), worker: part('m', 1, 8) })],
];

const FAIL: [string, Job, Plan, string[]][] = [
  ['a minimum that is too low', saleDay, change(evening, { app: part('l', 2, 40) }), ['seconds', 'orders']],
  ['no pooler', saleDay, change(evening, { pooler: null }), ['seconds', 'orders']],
  ['nothing against bots', saleDay, change(evening, { waf: null, gateway: null }), ['seconds', 'orders']],
  ['one zone', saleDay, change(evening, {}, 1), ['seconds', 'orders', 'open']],
  ['two rooms', oneRoomBurns, change(insured, { app: part('s', 10) }, 2), ['seconds', 'orders', 'open']],
  ['batteries only', oneRoomBurns, change(insured, { power: part('ups') }), ['seconds', 'orders', 'open']],
  ['one line', oneRoomBurns, change(insured, { line: part('s') }), ['seconds', 'orders', 'open']],
  ['too few servers for two rooms of three', oneRoomBurns, change(insured, { app: part('s', 5) }), ['seconds', 'orders', 'open']],
  ['a second site', oneRoomBurns, change(oneRoomBurns.start, { dr: part('active') }), ['days']],
  ['a balancer alone', inheritedSystem, change(inheritedSystem.start, { lb: part('s') }), ['seconds', 'orders', 'mails']],
  ['no worker', inheritedSystem, change(repaired, { worker: null }), ['mails']],
  ['four new servers in place of the old ones', inheritedSystem, change(repaired, { app: part('m', 4) }), ['spent']],
  ['servers of your own', theTender, STAGES[2].plans.onprem, ['days', 'monthly']],
  ['the smallest system of your own', theTender, startPlan('onprem'), ['days']],
  ['one small instance', theTender, startPlan('cloud'), ['seconds', 'orders', 'open']],
  ['a minimum of two without Kubernetes', theTender, change(theatre, { cluster: null }), ['seconds', 'orders']],
];

describe.each(EXAMS.map((job) => [job.id, job] as const))('%s', (_id, job) => {
  const exam = job.exam!;

  it('is failed by the design it begins with, and by the lazy ones', () => {
    expect(failures(job, job.start)).not.toEqual([]);
    expect(failures(job, onlyServers(job))).not.toEqual([]);
    for (const side of job.sides) expect(failures(job, maximal(side)), side).not.toEqual([]);
    if (job.presets) for (const { id, plans } of STAGES) for (const side of job.sides) expect(failures(job, plans[side]), `${id} ${side}`).not.toEqual([]);
  });

  it('lasts 30 to 90 minutes, and every event lies within', () => {
    expect(exam.seconds).toBeGreaterThanOrEqual(1800);
    expect(exam.seconds).toBeLessThanOrEqual(5400);
    for (const { at } of exam.events) expect(at).toBeLessThan(exam.seconds);
    for (let second = 0; second <= exam.seconds; second += 60) expect(exam.load(second)).toBeGreaterThan(0);
  });

  it('is over quickly when nobody watches', () => {
    const before = performance.now();
    sit(exam, maximal(job.start.side));
    expect(performance.now() - before).toBeLessThan(1500);
  });

  it('gives the same result watched or not', () => {
    const watched = new ExamRun(exam, job.start);
    while (!watched.over) watched.advance(7);
    expect(watched.world.totals).toEqual(sit(exam, job.start).world.totals);
  });
});

describe('exams', () => {
  it.each(PASS.map(([how, job, plan]) => [`${job.id}: ${how}`, job, plan] as const))('passes %s', (_name, job, plan) => {
    expect(failures(job, plan)).toEqual([]);
    const run = new JobRun(job);
    expect(run.ready(plan)).toBe(true);
    expect(run.grade(sit(job.exam!, plan))).toBe(true);
    expect(run.finished).toBe(true);
  });

  it.each(FAIL.map(([how, job, plan, why]) => [`${job.id}: ${how}`, job, plan, why] as const))('fails %s', (_name, job, plan, why) => {
    expect(failures(job, plan)).toEqual(why);
  });
});

// --- Helpers -----------------------------------------------------------------------------------

describe('helpers', () => {
  it('writes numbers the way each language does', () => {
    expect(number(1234567.5, 1)).toEqual({ en: '1,234,567.5', vi: '1.234.567,5' });
    expect(dollars(41_200)).toEqual({ en: '$41,200', vi: '41.200 USD' });
    expect(percent(0.99999)).toEqual({ en: '99.99%', vi: '99,99%' });
  });

  it('draws a load as straight lines', () => {
    const load = curve([0, 100], [10, 200], [20, 0]);
    expect([0, 5, 10, 15, 20, 99].map(load)).toEqual([100, 150, 200, 100, 0, 0]);
  });

  it('keeps a design that needs no change', () => {
    const plan = buildInTheCloud.start;
    expect(ensure(plan, { app: part('s') })).toBe(plan);
    expect(ensure(plan, { app: part('l', 1, 4) }).parts.app).toEqual({ size: 'l', count: 1, max: 4 });
  });

  it('counts every new machine, also when it replaces an old one, and gives nothing back', () => {
    const { start } = inheritedSystem;
    expect(spent(start, start)).toBe(0);
    expect(spent(start, without(start, 'firewall'))).toBe(0);
    expect(spent(start, change(start, { app: part('s', 5) }))).toBe(4500);
    expect(spent(start, change(start, { app: part('l', 1) }))).toBe(15_000);
  });

  it('counts lost orders as the engine refuses them', () => {
    // Everything that reaches the servers fails, so every order is lost.
    const world = new World(change(evening, {}), 1000);
    world.cause({ kind: 'site' });
    world.forget();
    world.advance(100);
    expect(lostOrders(world)).toBe(3000);
  });
});
