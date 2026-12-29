import { describe, expect, it } from 'vitest';
import { SIDES, type PartId, type Placed, type Plan, type Side, type Zones } from '../model/plan';
import { STAGES, startPlan } from '../model/stages';
import { part, surgeFor, twin } from './helpers';
import { buildInTheCloud, buildOnPremises, openWorkshop } from './labs';
import { benchFor, change, draw, press, step, upTo, wait } from './testing';
import { JobRun, type Bench } from './types';

const STEPS = [buildOnPremises, buildInTheCloud];

// --- Steps ------------------------------------------------------------------------------

describe.each(STEPS.map((job) => [job.id, job] as const))('%s', (_id, job) => {
  it('has 14 to 18 steps', () => {
    expect(job.objectives.length).toBeGreaterThanOrEqual(14);
    expect(job.objectives.length).toBeLessThanOrEqual(18);
  });

  it.each([5, 20, 60])('is finished by its own moves, looking every %i seconds, and no step is done before its move', (pace) => {
    const run = new JobRun(job);
    const bench = benchFor(job);
    for (const objective of job.objectives) {
      for (let look = 0; look < 3; look += 1) {
        bench.world.advance(pace);
        run.check(bench);
      }
      expect(run.isDone(objective.id), `${objective.id} before its move`).toBe(false);
      press(bench, objective);
      expect(wait(run, bench, objective.id, 300, pace), objective.id).toBeLessThanOrEqual(120);
    }
    expect(run.finished).toBe(true);
  });

  it('is finished for the impatient too, who ask for the same step every second', () => {
    const run = new JobRun(job);
    const bench = benchFor(job);
    for (const objective of job.objectives) {
      for (let second = 0; second < 180 && !run.isDone(objective.id); second += 1) {
        press(bench, objective);
        bench.world.advance(1);
        run.check(bench);
      }
      expect(run.isDone(objective.id), objective.id).toBe(true);
    }
  });

  it('has moves that change nothing the second time', () => {
    const bench = benchFor(job);
    for (const objective of job.objectives) {
      press(bench, objective);
      const { plan, world } = bench;
      const incidents = world.incidents.length;
      expect(objective.move(bench), objective.id).toBe(plan);
      expect(world.incidents.length, objective.id).toBe(incidents);
      for (let passed = 0; passed < 300 && !objective.done(bench); passed += 5) world.advance(5);
    }
  });

  it('never takes away what the learner has built', () => {
    const rich = benchFor(job, change(job.start, { app: part('l', 30), db: twin('l', 2), cache: twin('l', 2) }, 3));
    for (const objective of job.objectives) press(rich, objective);
    expect(rich.plan.parts).toMatchObject({ app: { size: 'l', count: 30 }, db: { size: 'l', count: 2, standby: true }, cache: { size: 'l', count: 2, standby: true } });
    expect(rich.plan.zones).toBe(3);
  });
});

describe('another way counts as well', () => {
  type Way = { id: string; how: string; parts: Partial<Record<PartId, Placed | null>>; zones?: Zones; act?: (bench: Bench) => void };
  const breaks = (id: PartId) => (bench: Bench) => void bench.world.cause({ kind: 'machine', part: id });
  const load = (rps: number) => (bench: Bench) => bench.world.setLoad(rps);

  const onprem: Way[] = [
    { id: 'images', how: 'a leased line instead of a CDN', parts: { line: part('m') } },
    { id: 'second-server', how: 'two larger servers', parts: { lb: part('l'), storage: part('l'), app: part('m', 2) } },
    { id: 'one-dies', how: 'two servers that are large enough', parts: { app: part('l', 2) }, act: breaks('app') },
    { id: 'cache', how: 'the larger cache and more servers', parts: { cache: part('l'), app: part('m', 4) }, act: load(6500) },
    { id: 'search', how: 'read replicas', parts: { replica: part('s', 2) } },
    { id: 'line', how: 'a line for 10 Gbps', parts: { line: part('m') }, act: load(9000) },
    { id: 'doors', how: 'the firewall breaks', parts: { line: part('m', 2), firewall: part('m', 2), lb: part('l', 2) }, act: breaks('firewall') },
    { id: 'bots', how: 'a wide line, a gateway and many servers, but no WAF', parts: { line: part('m', 2), firewall: part('m', 2), gateway: part('s', 3), app: part('l', 5), search: part('m', 3), pooler: part('s') }, act: (bench) => bench.world.setBots(10_000) },
    { id: 'country', how: 'fewer, larger servers with replicas', parts: { app: part('l', 5), worker: part('m', 3), search: part('m', 3), db: twin('m'), replica: part('s', 2), pooler: part('s') }, act: load(20_000) },
  ];
  const cloud: Way[] = [
    { id: 'larger', how: 'the largest size at once', parts: { app: part('xl') } },
    { id: 'zones', how: 'many small instances in three zones', parts: { lb: part('s'), app: part('s', 10) }, zones: 3 },
    { id: 'too-slow', how: 'many small instances that always run', parts: { app: part('m', 11, 30) } },
    { id: 'cache', how: 'a small cache and a larger database', parts: { cache: part('s'), db: twin('l') }, act: load(6000) },
    { id: 'search', how: 'read replicas', parts: { replica: part('m', 2) } },
    { id: 'connections', how: 'a larger database instead of a pooler', parts: { db: twin('l'), app: part('xl', 4, 30), worker: part('l', 3, 12) }, act: (bench) => { bench.world.setBots(0); bench.world.setLoad(20_000); } },
    { id: 'bots', how: 'a gateway and much room for the autoscaler', parts: { gateway: part('own', 6), app: part('l', 20, 120), search: part('l', 12), db: twin('l') }, act: (bench) => bench.world.setBots(7500) },
  ];

  it.each([...onprem.map((way) => [buildOnPremises, way] as const), ...cloud.map((way) => [buildInTheCloud, way] as const)].map(([job, way]) => [`${job.id}, ${way.id}: ${way.how}`, job, way] as const))('%s', (_name, job, way) => {
    const bench = upTo(job, way.id);
    const objective = step(job, way.id);
    expect(objective.done(bench)).toBe(false);
    draw(bench, change(bench.plan, way.parts, way.zones));
    way.act?.(bench);
    for (let passed = 0; passed < 400 && !objective.done(bench); passed += 5) bench.world.advance(5);
    expect(objective.done(bench)).toBe(true);
  });
});

describe('what must not count', () => {
  it('two servers, of which one breaks', () => {
    const bench = upTo(buildOnPremises, 'one-dies');
    bench.world.cause({ kind: 'machine', part: 'app' });
    bench.world.advance(60);
    expect(step(buildOnPremises, 'one-dies').done(bench)).toBe(false);
  });

  it('two rooms, of which the one with the votes is lost', () => {
    const bench = upTo(buildOnPremises, 'room');
    draw(bench, change(bench.plan, { cache: twin('s'), app: part('s', 10) }, 2));
    bench.world.cause({ kind: 'zone' });
    bench.world.advance(120);
    expect(step(buildOnPremises, 'room').done(bench)).toBe(false);
  });

  it('batteries for a power cut of two hours', () => {
    const bench = upTo(buildOnPremises, 'power');
    draw(bench, change(bench.plan, { power: part('ups') }));
    expect(step(buildOnPremises, 'power').done(bench)).toBe(false);
  });

  it('a managed gateway, which is paid by the request', () => {
    const bench = upTo(buildInTheCloud, 'gateway');
    draw(bench, change(bench.plan, { gateway: part('managed') }));
    expect(step(buildInTheCloud, 'gateway').done(bench)).toBe(false);
  });

  it('a minimum of two', () => {
    const bench = upTo(buildInTheCloud, 'too-slow');
    expect(surgeFor(bench.plan, 1500, 4500)).toBeGreaterThan(60);
  });
});

// --- The open workshop ----------------------------------------------------------------------

describe('open-workshop', () => {
  const done = (plan: Plan) => {
    const run = new JobRun(openWorkshop);
    run.check(benchFor(openWorkshop, plan));
    return { finished: run.finished, reached: [...run.reached] };
  };

  it.each(SIDES)('begins with nothing reached, %s', (side) => {
    expect(done(startPlan(side)).reached).toEqual([]);
  });

  it.each(SIDES.flatMap((side) => [[side, 'in order', openWorkshop.objectives], [side, 'backwards', [...openWorkshop.objectives].reverse()]] as const))('is finished by its moves, %s, %s', (side, _order, objectives) => {
    const bench = benchFor(openWorkshop, startPlan(side));
    for (const objective of objectives) {
      press(bench, objective);
      expect(objective.done(bench), objective.id).toBe(true);
      expect(objective.move(bench), objective.id).toBe(bench.plan);
    }
    expect(done(bench.plan).finished).toBe(true);
  });

  it('has a way back for those who have built too much', () => {
    for (const side of SIDES) {
      const bench = benchFor(openWorkshop, STAGES[STAGES.length - 1].plans[side]);
      const cost = step(openWorkshop, 'cost');
      expect(cost.done(bench)).toBe(false);
      press(bench, cost);
      expect(done(bench.plan).finished).toBe(true);
    }
  });

  it('is not finished by any ready-made design', () => {
    for (const { id, plans } of STAGES) for (const side of SIDES) expect(done(plans[side]).finished, `${id} ${side}`).toBe(false);
  });

  it('accepts a different design on either side', () => {
    const others: Record<Side, Plan> = {
      onprem: change(STAGES[3].plans.onprem, { app: part('s', 24), worker: part('m', 3), cache: twin('l'), db: twin('s'), replica: part('s', 2), gateway: null, lb: part('l', 2) }),
      cloud: change(STAGES[3].plans.cloud, { app: part('xl', 8, 40), worker: part('l', 4, 30), search: part('l', 4), db: twin('m', 2), replica: part('m', 2), gateway: part('own', 4) }),
    };
    for (const side of SIDES) expect(done(others[side]), side).toMatchObject({ finished: true });
  });
});
