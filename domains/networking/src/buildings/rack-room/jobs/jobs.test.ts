import { describe, expect, it } from 'vitest';
import { workingOffice } from '../office/setup';
import { running } from '../office/world';
import { mondayTickets, theLoop } from './challenges';
import { EXPERIMENTS } from './experiments';
import { firstPatch, wireTheOffice } from './labs';
import { JobRun, patch, type Job } from './types';

const JOBS = [firstPatch, wireTheOffice, mondayTickets, theLoop];
const start = (job: Job) => new JobRun(job, running(job.setup()));

/** Time passes, and the job sheet is looked at along the way, as on screen. */
function wait(run: JobRun, ms = 40_000): void {
  for (let passed = 0; passed < ms; passed += 250) {
    run.world.advance(250);
    run.check();
  }
}

describe.each(JOBS.map((job) => [job.id, job] as const))('%s', (_id, job) => {
  it('does not solve itself', () => {
    const run = start(job);
    wait(run);
    expect(run.finished).toBe(false);
    for (const objective of job.objectives) expect(run.isDone(objective.id), objective.id).toBe(false);
  });

  it('is solved by its own moves', () => {
    const run = start(job);
    for (const objective of job.objectives) {
      if (!run.isDone(objective.id)) objective.move(run.world);
      // With steps the next one starts when this one is done; with a state everything is done first.
      wait(run, job.mode === 'steps' ? 40_000 : 4000);
      if (job.mode === 'steps') expect(run.isDone(objective.id), objective.id).toBe(true);
    }
    wait(run, 60_000);
    expect(run.finished).toBe(true);
    expect([...run.broken]).toEqual([]);
  });

  it('is solved for the impatient too, who ask for the same step every second', () => {
    const run = start(job);
    for (const objective of job.objectives) {
      for (let press = 0; press < 40 && !run.isDone(objective.id); press += 1) {
        objective.move(run.world);
        wait(run, 1000);
      }
      if (job.mode === 'steps') expect(run.isDone(objective.id), objective.id).toBe(true);
    }
    wait(run, 60_000);
    expect(run.finished).toBe(true);
  });
});

describe('first-patch', () => {
  it('keeps a finished step, whatever happens to the cable later', () => {
    const run = start(firstPatch);
    run.world.plug('laptop:eth0', 'panel:j7');
    wait(run, 1000);
    run.world.pull('laptop:eth0');
    wait(run, 1000);
    expect(run.isDone('socket')).toBe(true);
    expect(run.current?.id).toBe('patch');
  });
});

describe('monday-tickets', () => {
  it('has four causes, and repairing one leaves the other three', () => {
    for (const objective of mondayTickets.objectives) {
      const run = start(mondayTickets);
      objective.move(run.world);
      wait(run, 60_000);
      expect([...run.reached]).toEqual([objective.id]);
    }
  });

  it('accepts another way: a different port, or the server put where the port expects it', () => {
    const run = start(mondayTickets);
    patch(run.world, 'panel:2', 'acc2:6');
    patch(run.world, 'panel:6', 'acc2:12');
    patch(run.world, 'nas:eth0', 'core:5');
    mondayTickets.objectives[2].move(run.world);
    wait(run, 60_000);
    expect(run.finished).toBe(true);
  });

  it('remembers what was broken on the way', () => {
    const run = start(mondayTickets);
    run.world.pull('router:lan');
    wait(run);
    expect([...run.broken]).toContain('pc1.erp');
    run.world.plug('router:lan', 'core:7');
    wait(run);
    expect([...run.broken]).toContain('pc1.erp');
    const again = new JobRun(mondayTickets, running(run.world.setup), run.save());
    expect(again.save()).toEqual(run.save());
  });
});

describe('the-loop', () => {
  it('is a storm from the first moment, and turning Spanning Tree on is not the whole answer', () => {
    const run = start(theLoop);
    expect(run.world.storming).toBe(true);
    run.world.setStp('acc2', true);
    wait(run, 60_000);
    expect([...run.reached].sort()).toEqual(['all-well', 'calm', 'stp']);
  });
});

describe('experiments', () => {
  it('spread the right answers', () => {
    expect(new Set(EXPERIMENTS.map((entry) => entry.answer)).size).toBe(3);
  });

  it.each(EXPERIMENTS.map((entry) => [entry.id, entry] as const))('%s shows its outcome, and only after it was run', (_id, experiment) => {
    const world = running(workingOffice());
    world.advance(5000);
    expect(experiment.shown(world)).toBe(false);
    experiment.run(world);
    let waited = 0;
    while (!experiment.shown(world) && waited < 60_000) {
      world.advance(250);
      waited += 250;
    }
    expect(experiment.shown(world)).toBe(true);
    expect(waited).toBeLessThan(35_000);
  });

  it('pull-one leaves everybody else alone, and pull-router leaves the printer', () => {
    const one = running(workingOffice());
    EXPERIMENTS[1].run(one);
    one.advance(30_000);
    expect(one.allWell(['pc1'])).toBe(true);
    const router = running(workingOffice());
    EXPERIMENTS[3].run(router);
    router.advance(30_000);
    expect(router.need('pc1', 'print')?.state).toBe('ok');
  });
});
