import { describe, expect, test } from 'vitest';
import { costOf } from '../model/cost';
import { catalogOf, fit, fresh, PARTS, specOf } from '../model/parts';
import { PART_IDS, partsOf, SIDES, withPart, without, type Plan } from '../model/plan';
import { stage, STAGES, startPlan } from '../model/stages';
import { connectionLimit, flow, isGood, limitOf, MIX } from './flow';
import { review, singlePoints } from './review';
import { breakable, drill, World } from './world';

const start = startPlan('cloud');
const grown = stage('no-single-point').plans;

describe('catalogue', () => {
  test('every part is described and has sizes in ascending order', () => {
    for (const id of PART_IDS) {
      expect(PARTS[id].id).toBe(id);
      for (const side of SIDES) {
        const spec = specOf(side, id);
        if (!spec) continue;
        expect(spec.sizes.length, `${side} ${id}`).toBeGreaterThan(0);
        const strength = spec.sizes.map(({ cores, carries }) => cores ?? carries ?? 0);
        if (id !== 'dr') expect([...strength].sort((a, b) => a - b), `${side} ${id}`).toEqual(strength);
      }
    }
    expect(catalogOf('cloud')).not.toContain('power');
    expect(catalogOf('onprem')).toContain('power');
  });

  test('a part is kept within what the catalogue allows', () => {
    expect(fit('onprem', 'lb', { size: 'nonsense', count: 99, standby: true, max: 50 })).toEqual({ size: 's', count: 2 });
    expect(fit('cloud', 'app', { size: 'l', count: 3, max: 2 })).toEqual({ size: 'l', count: 3 });
    expect(fit('cloud', 'app', { size: 'l', count: 3, max: 9999 })).toEqual({ size: 'l', count: 3, max: 400 });
    expect(fit('cloud', 'db', { size: 'm', count: Number.NaN, standby: true })).toEqual({ size: 'm', count: 1, standby: true });
    expect(without(start, 'app')).toBe(start);
  });
});

describe('flow', () => {
  test('nothing is served that was not asked for, on any stage and at any load', () => {
    for (const { plans } of STAGES) {
      for (const side of SIDES) {
        for (const rps of [0, 1, 50, 3000, 80_000, 500_000]) {
          const { served, errors, p50, p95, uses, wires } = flow(plans[side], { rps, bots: rps / 3 });
          expect(served).toBeGreaterThanOrEqual(0);
          expect(served).toBeLessThanOrEqual(rps);
          expect(errors).toBeGreaterThanOrEqual(0);
          expect(p95).toBeGreaterThanOrEqual(p50);
          for (const value of [...Object.values(uses).flatMap(({ load, use }) => [load, use]), ...wires.map((wire) => wire.rps)]) expect(value).toSatisfy(Number.isFinite);
          const there = ['users', ...partsOf(plans[side])];
          for (const { from, to } of wires) expect([there.includes(from), there.includes(to)]).toEqual([true, true]);
        }
      }
    }
  });

  test('every stage carries the load it was made for, with room to spare', () => {
    for (const { id, rps, plans } of STAGES) {
      for (const side of SIDES) {
        expect(isGood(flow(plans[side], { rps })), `${side} ${id}`).toBe(true);
        expect(limitOf(plans[side]).rps, `${side} ${id}`).toBeGreaterThan(rps * 1.2);
      }
    }
  });

  test('a second server is of no use without a load balancer, nor without a shared database', () => {
    const two = withPart(start, 'app', { size: 'm', count: 2 });
    const balanced = withPart(two, 'lb', fresh('cloud', 'lb'));
    const shared = withPart(balanced, 'db', { size: 'm', count: 1 });
    expect(limitOf(two).rps).toBe(limitOf(start).rps);
    expect(limitOf(balanced).rps).toBeLessThan(limitOf(start).rps * 1.1);
    expect(limitOf(shared).rps).toBeGreaterThan(limitOf(start).rps * 1.8);
  });

  test('a room of your own is limited by its line first', () => {
    const room = startPlan('onprem');
    expect(limitOf(room).first).toBe('line');
    expect(limitOf(withPart(room, 'line', { size: 's', count: 1 })).first).toBe('app');
  });

  test('replicas help with reads, not with orders', () => {
    const plan: Plan = { side: 'cloud', zones: 2, parts: { app: { size: 'xl', count: 60 }, lb: fresh('cloud', 'lb'), db: { size: 's', count: 1 }, pooler: fresh('cloud', 'pooler'), storage: fresh('cloud', 'storage'), search: { size: 'l', count: 10 }, cache: { size: 'l', count: 4 } } };
    const reading = flow({ ...plan, parts: { ...plan.parts, cache: undefined } }, { rps: 5000 }).uses.db?.use ?? 0;
    const relieved = flow({ ...plan, parts: { ...plan.parts, cache: undefined, replica: { size: 'm', count: 2 } } }, { rps: 5000 }).uses.db?.use ?? 0;
    expect(relieved).toBeLessThan(reading / 1.5);
    // Once only orders are left on the primary, ten more replicas change nothing for it.
    expect(flow(withPart(plan, 'replica', { size: 'm', count: 10 }), { rps: 5000 }).uses.db?.load).toBeCloseTo(flow(withPart(plan, 'replica', { size: 'm', count: 1 }), { rps: 5000 }).uses.db?.load ?? 0, 6);
  });

  test('many servers without a pooler use up the connections before the processor is busy', () => {
    const plan: Plan = { side: 'cloud', zones: 2, parts: { app: { size: 'l', count: 30 }, lb: fresh('cloud', 'lb'), db: { size: 'm', count: 1 }, cache: { size: 'l', count: 1 } } };
    const { db } = flow(plan, { rps: 1000 }).uses;
    expect(db).toMatchObject({ unit: 'connections', load: 30 * 8 * 5, capacity: connectionLimit(8) });
    expect(flow(withPart(plan, 'pooler', fresh('cloud', 'pooler')), { rps: 1000 }).errors).toBe(0);
  });

  test('beyond its limit a gateway saves more than nothing at all', () => {
    const plain = stage('split').plans.onprem;
    const guarded = withPart(plain, 'gateway', fresh('onprem', 'gateway'));
    const rps = limitOf(guarded).rps * 2;
    // The files from the CDN arrive either way; what differs are the pages.
    const pages = (plan: Plan) => flow(plan, { rps }).served - rps * MIX.static;
    expect(pages(guarded)).toBeGreaterThan(pages(plain) * 1.2);
  });

  test('bots cost less behind a WAF', () => {
    const open = stage('split').plans.cloud;
    const attack = { rps: 1500, bots: 6000 };
    expect(flow(open, attack).errors).toBeGreaterThan(0.05);
    expect(flow(withPart(open, 'waf', fresh('cloud', 'waf')), attack).errors).toBeLessThan(0.001);
  });
});

describe('cost', () => {
  test('the lines add up, and only a room of your own has to be bought', () => {
    for (const { rps, plans } of STAGES) {
      for (const side of SIDES) {
        const cost = costOf(plans[side], rps);
        expect(cost.lines.reduce((sum, line) => sum + line.monthly, 0)).toBeCloseTo(cost.monthly, 6);
        expect(cost.lines.every((line) => Number.isFinite(line.monthly) && line.monthly > 0)).toBe(true);
        if (side === 'cloud') expect(cost).toMatchObject({ upfront: 0, days: 0, machines: 0 });
        else expect(cost.upfront).toBeGreaterThan(10_000);
      }
    }
  });

  test('renting is cheaper for a small shop, owning for a large steady one', () => {
    const ratio = STAGES.map(({ rps, plans }) => costOf(plans.cloud, rps).monthly / costOf(plans.onprem, rps).monthly);
    expect(ratio[0]).toBeLessThan(0.7);
    expect(ratio.at(-1)).toBeGreaterThan(1.2);
  });

  test('an autoscaler saves money in the quiet hours', () => {
    const always = withPart(grown.cloud, 'app', { size: 'l', count: 40 });
    expect(costOf(grown.cloud, 20_000).monthly).toBeLessThan(costOf(always, 20_000).monthly);
  });
});

describe('world', () => {
  test('is the same every time', () => {
    const run = () => {
      const world = new World(grown.cloud, 5000);
      world.advance(30);
      world.setLoad(60_000);
      world.cause({ kind: 'machine', part: 'db' });
      world.advance(900);
      return JSON.stringify([world.history, world.log, world.totals]);
    };
    expect(run()).toBe(run());
  });

  test('customers notice nothing when one machine of a grown system dies', () => {
    for (const side of SIDES) {
      for (const part of breakable(grown[side])) {
        const { bad, recovered } = drill(grown[side], { kind: 'machine', part }, 20_000, 300);
        expect(bad, `${side} ${part}`).toBeLessThanOrEqual(45);
        expect(recovered, `${side} ${part}`).toBe(true);
      }
    }
    expect(singlePoints(grown.onprem)).toEqual([]);
    expect(singlePoints(startPlan('onprem'))).toEqual(['app']);
  });

  test('a database without a standby stays away, one with a standby is back in half a minute', () => {
    const alone = withPart(grown.onprem, 'db', { size: 's', count: 1 });
    expect(drill(alone, { kind: 'machine', part: 'db' }, 20_000, 600).recovered).toBe(false);
    expect(drill(grown.onprem, { kind: 'machine', part: 'db' }, 20_000, 600)).toMatchObject({ bad: 30, recovered: true });
  });

  test('two rooms are not enough for a vote, three are', () => {
    const lost = (zones: 2 | 3) => drill({ ...grown.onprem, zones }, { kind: 'zone' }, 10_000, 600);
    expect(lost(2).recovered).toBe(false);
    expect(lost(3).recovered).toBe(true);
    // In the cloud the provider keeps the deciding vote.
    expect(drill({ ...grown.cloud, zones: 2 }, { kind: 'zone' }, 10_000, 900).recovered).toBe(true);
  });

  test('with two rooms, a primary that has moved to the second one does not survive the first either', () => {
    const after = (zones: 2 | 3) => {
      const world = new World({ ...grown.onprem, zones }, 5000);
      world.cause({ kind: 'machine', part: 'db' });
      world.advance(60);
      expect(world.flow.errors).toBe(0);
      world.cause({ kind: 'zone' });
      world.advance(120);
      return world.flow.uses.db?.units;
    };
    expect(after(2)).toBe(0);
    expect(after(3)).toBe(1);
  });

  test('a new design starts undamaged, and can be damaged again', () => {
    const world = new World(without(grown.onprem, 'power'), 5000);
    world.cause({ kind: 'zone' });
    world.cause({ kind: 'mains' });
    world.setPlan(grown.onprem);
    expect(world.damaged).toBe(false);
    expect(world).toMatchObject({ mains: true, lostZone: null, site: 'here' });
    expect(world.incidents.some(({ open }) => open)).toBe(false);
    expect(world.cause({ kind: 'zone' })).toBe(true);
    world.advance(1);
    expect(world.flow.errors).toBeGreaterThan(0);
  });

  test('batteries last for a while, a generator for the night', () => {
    const cut = (size: string | null) => drill(size ? withPart(grown.onprem, 'power', { size, count: 1 }) : without(grown.onprem, 'power'), { kind: 'mains' }, 10_000, 1800);
    expect(cut(null).bad).toBeGreaterThan(1790);
    expect(cut('ups').bad).toBeGreaterThan(850);
    expect(cut('ups').bad).toBeLessThan(950);
    expect(cut('generator').bad).toBe(0);
  });

  test('a second site takes over after the time that was paid for', () => {
    const lost = (size: string) => drill(withPart(grown.cloud, 'dr', { size, count: 1 }), { kind: 'site' }, 10_000, 1200);
    expect(lost('active').bad).toBeLessThan(150);
    expect(lost('warm').bad).toBeGreaterThan(500);
    expect(lost('warm').recovered).toBe(true);
    expect(drill(grown.cloud, { kind: 'site' }, 10_000, 1200).recovered).toBe(false);
  });

  test('the autoscaler follows the crowd, but not at once', () => {
    const world = new World(grown.cloud, 3000);
    const before = world.working('app').length;
    world.setLoad(24_000);
    world.advance(20);
    expect(world.flow.errors).toBeGreaterThan(0.05);
    world.advance(900);
    expect(world.working('app').length).toBeGreaterThan(before * 2);
    expect(isGood(world.flow)).toBe(true);
    world.setLoad(3000);
    world.advance(3600);
    expect(world.working('app').length).toBe(before);
  });

  test('nothing is served when no application server is left', () => {
    const world = new World(startPlan('cloud'), 200);
    world.cause({ kind: 'machine', part: 'app' });
    expect(world.flow.served).toBe(0);
    expect(world.flow.errors).toBe(1);
    expect(Number.isFinite(world.flow.p95)).toBe(true);
    expect(world.flow.uses.app?.use).toBe(99);
  });

  test('errors are blamed on a part that refuses somebody, not on workers or a cache', () => {
    const rush = new World(withPart(grown.cloud, 'worker', { size: 'm', count: 1, max: 18 }), 3000);
    rush.setLoad(16_000);
    rush.advance(5);
    expect(rush.flow.uses.worker?.use ?? 0).toBeGreaterThan(rush.flow.uses.app?.use ?? 0);
    expect(rush.flow.tightest).toBe('app');
    const cold = new World(withPart(stage('cached').plans.cloud, 'cache', { size: 'm', count: 1 }), 6000);
    cold.cause({ kind: 'zone' });
    expect(cold.flow.errors).toBeGreaterThan(0.01);
    expect(cold.flow.tightest).not.toBe('cache');
  });

  test('jobs pile up without workers and are worked off when they come', () => {
    const plan = stage('cached').plans.onprem;
    const world = new World(without(plan, 'worker'), 6000);
    world.advance(600);
    const pile = world.backlog;
    expect(pile).toBeGreaterThan(50_000);
    world.setPlan(plan);
    world.advance(300);
    expect(world.backlog).toBeLessThan(pile);
  });

  test('an emptied cache fills again', () => {
    const world = new World(grown.cloud, 20_000);
    expect(world.cause({ kind: 'flush' })).toBe(true);
    expect(world.flow.uses.db?.use ?? 0).toBeGreaterThan(0);
    world.advance(600);
    expect(world.warmth).toBeGreaterThan(0.95);
  });

  test('what was broken can be repaired, and an incident remembers what customers noticed', () => {
    const world = new World(startPlan('onprem'), 100);
    expect(world.cause({ kind: 'machine', part: 'app' })).toBe(true);
    world.advance(60);
    expect(world.damaged).toBe(true);
    expect(world.incidents).toMatchObject([{ bad: 60, open: true }]);
    world.repair();
    world.advance(60);
    expect(world.damaged).toBe(false);
    expect(world.flow.errors).toBe(0);
    expect(world.incidents).toMatchObject([{ bad: 60, open: false }]);
    expect(new World(startPlan('cloud'), 10).cause({ kind: 'mains' })).toBe(false);
  });
});

test('the review names the classic mistakes', () => {
  const ids = (plan: Plan, rps: number) => review(plan, rps).map(({ id }) => id);
  expect(ids(withPart(start, 'app', { size: 'm', count: 3 }), 100)).toEqual(expect.arrayContaining(['idle', 'two-truths', 'uploads', 'no-backup']));
  expect(ids(without(grown.onprem, 'worker'), 1000)).toContain('no-worker');
  expect(ids(without(grown.onprem, 'queue'), 1000)).toContain('no-queue');
  for (const { rps, plans } of STAGES) for (const side of SIDES) expect(review(plans[side], rps).filter(({ tone }) => tone === 'bad')).toEqual([]);
});
