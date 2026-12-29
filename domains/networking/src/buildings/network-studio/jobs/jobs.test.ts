import { describe, expect, it } from 'vitest';
import { JobRun } from '../../../live/job';
import { running, type Studio } from '../engine/studio';
import { addBranch } from '../model/builders';
import { addDevices, connectDevices, duplicate, patchDevice, setInterface } from '../model/edits';
import { find, gatewayIn, type Plan } from '../model/plan';
import { fortyNewDesks, theMerger } from './challenges';
import { firstDepartment, secondOffice } from './labs';
import { edit, isGateway, join, type StudioJob } from './types';

const JOBS = [firstDepartment, secondOffice, theMerger, fortyNewDesks];
type Run = JobRun<Studio, Plan>;
const start = (job: StudioJob): Run => new JobRun(job, running(job.setup()));

/** Time passes, and the job sheet is looked at along the way, as on screen. */
function wait(run: Run, ms = 60_000): void {
  for (let passed = 0; passed < ms; passed += 250) {
    run.world.advance(250);
    run.check();
  }
}

describe.each(JOBS.map((job) => [job.id, job] as const))('%s', (_id, job) => {
  it('does not solve itself', () => {
    const run = start(job);
    wait(run);
    for (const objective of job.objectives) expect(run.isDone(objective.id), objective.id).toBe(false);
  });

  it('is solved by its own moves', () => {
    const run = start(job);
    for (const objective of job.objectives) {
      if (!run.isDone(objective.id)) objective.move(run.world);
      wait(run, 60_000);
      expect(run.isDone(objective.id), objective.id).toBe(true);
    }
    wait(run, 60_000);
    expect(run.finished).toBe(true);
    expect([...run.broken]).toEqual([]);
  });

  it('is solved for the impatient too, who ask for the same step every second', () => {
    const run = start(job);
    for (const objective of job.objectives) {
      for (let press = 0; press < 60 && !run.isDone(objective.id); press += 1) {
        objective.move(run.world);
        wait(run, 1000);
      }
      expect(run.isDone(objective.id), objective.id).toBe(true);
    }
    wait(run, 60_000);
    expect(run.finished).toBe(true);
  });
});

describe('first-department', () => {
  it('counts whatever the learner builds, a Wi-Fi router from home included', () => {
    const run = start(firstDepartment);
    const line = run.world.plan.devices[0].id;
    edit(run.world, (plan) => {
      const home = addDevices(plan, { model: 'wifi-router', at: [{ x: 0, y: 170 }] });
      return join(home.plan, line, home.ids[0]);
    });
    wait(run);
    expect(run.isDone('router')).toBe(true);
    expect(run.current?.id).toBe('switch');
  });

  it('wants the router on the line, not only on the table', () => {
    const run = start(firstDepartment);
    edit(run.world, (plan) => addDevices(plan, { model: 'router', at: [{ x: 0, y: 170 }] }).plan);
    wait(run);
    expect(run.isDone('router')).toBe(false);
  });

  it('keeps a finished step, whatever happens to the devices later', () => {
    const run = start(firstDepartment);
    firstDepartment.objectives[0].move(run.world);
    wait(run);
    edit(run.world, (plan) => patchDevice(plan, plan.devices.find(isGateway)?.id ?? '', { on: false }));
    wait(run, 5000);
    expect(run.isDone('router')).toBe(true);
  });
});

describe('second-office', () => {
  it('accepts a branch from the form, on a leased line', () => {
    const run = start(secondOffice);
    for (const objective of secondOffice.objectives.slice(0, 4)) {
      objective.move(run.world);
      wait(run);
    }
    expect(run.current?.id).toBe('branch');
    const head = run.world.plan.devices.find(isGateway)?.id ?? '';
    const built = addBranch(run.world.plan, { name: 'Huế', pcs: 4, laptops: 0, phones: 0, link: 'line', head, usesServers: false });
    if ('refusal' in built) throw new Error(built.refusal.en);
    run.world.apply(built.plan);
    wait(run, 90_000);
    // A leased line needs no internet line of its own, so the branch only counts once it has one.
    const branch = built.plan.devices.find((device) => isGateway(device) && device.id !== head)?.id ?? '';
    if (run.current?.id === 'branch') {
      edit(run.world, (plan) => join(plan, plan.devices.find((device) => device.model === 'internet')?.id ?? '', branch));
      wait(run, 60_000);
    }
    expect(run.current?.id).toBe('join');
    secondOffice.objectives[5].move(run.world);
    wait(run);
    expect(run.finished).toBe(true);
  });
});

describe('the-merger', () => {
  it('makes renumbering Paper Boat expensive, and leaves Blue Kite free to be taken apart', () => {
    const run = start(theMerger);
    const guard = run.world.plan.devices.find((device) => device.model === 'firewall')?.id ?? '';
    edit(run.world, (plan) => setInterface(plan, guard, gatewayIn('192.168.7', 'vlan:1')));
    wait(run);
    expect(run.isDone('overlap')).toBe(true);
    expect(run.broken.size).toBeGreaterThan(0);

    const other = start(theMerger);
    edit(other.world, (plan) => patchDevice(plan, plan.devices.find((device) => device.model === 'router')?.id ?? '', { on: false }));
    wait(other);
    expect(other.broken.size).toBe(0);
  });
});

describe('forty-new-desks', () => {
  it('accepts one more switch for the warehouse instead of the new one', () => {
    const run = start(fortyNewDesks);
    const { plan } = run.world;
    const dark = plan.devices.filter((device) => device.model === 'camera').find((device) => run.world.powerOf(device.id) === 'off');
    expect(dark).toBeDefined();
    const old = plan.devices.find((device) => device.model === 'switch-24')?.id ?? '';
    edit(run.world, (sofar) => {
      const more = addDevices(sofar, { model: 'switch-24', at: [{ x: 700, y: 340 }] });
      const free = { ...more.plan, cables: more.plan.cables.filter(({ a, b }) => !a.startsWith(`${dark?.id}:`) && !b.startsWith(`${dark?.id}:`)) };
      return join(join(free, old, more.ids[0]), dark?.id ?? '', more.ids[0]);
    });
    wait(run);
    expect([...run.reached]).toEqual(['camera']);
    expect([...run.broken]).toEqual([]);
  });

  it('has more people than sockets on the first floor', () => {
    const run = start(fortyNewDesks);
    const old = run.world.plan.devices.find((device) => device.model === 'switch-24')?.id ?? '';
    const extra = duplicate(run.world.plan, new Set([run.world.plan.devices.find((device) => device.model === 'pc')?.id ?? '']), { x: 0, y: 700 });
    expect(find(extra.plan, extra.ids[0])).toBeDefined();
    expect('refusal' in connectDevices(extra.plan, extra.ids[0], old)).toBe(true);
  });
});
