import { describe, expect, it, test } from 'vitest';
import { JobRun } from '../../../live/job';
import { JOBS } from '../index';
import { Lab, refused } from '../lab/lab';
import type { OsId } from '../net/model';
import type { ConsoleJob } from './types';

/** Lines that a device refused, with what it said. */
function refusals(lab: Lab): string[] {
  return [...lab.machines].flatMap(([id, machine]) => (lab.transcripts.get(id) ?? []).filter((entry) => entry.line !== undefined && refused(machine.model.os as OsId, entry.out)).map((entry) => `${id} ${entry.prompt}${entry.line}: ${entry.out.join(' / ')}`));
}

function start(job: ConsoleJob) {
  const lab = new Lab(job.plan);
  return { lab, run: new JobRun(job, lab) };
}

/** Looks as often as the room does: until nothing new turns up. */
function look(run: ReturnType<typeof start>['run']): void {
  while (run.check()) if (run.finished) break;
}

describe.each(JOBS.map((job) => [job.id, job] as const))('%s', (_id, job) => {
  it('is wired up: every name in the plan exists', () => {
    const { plan } = job;
    const names = [...plan.devices, ...plan.hosts].map(({ id }) => id);
    expect(new Set(names).size).toBe(names.length);
    expect(names).toContain(job.first);
    expect(plan.devices.find(({ id }) => id === job.first)?.locked).toBeUndefined();
    const { lab } = start(job);
    for (const { a, b } of lab.links) {
      for (const { device, port } of [a, b]) {
        expect(names).toContain(device);
        const machine = lab.machines.get(device);
        if (machine) expect(machine.model.ports.map(({ name }) => name)).toContain(port);
      }
    }
    for (const check of plan.checks) {
      expect(names).toContain(check.from);
      expect(lab.addressOf(check.to) !== null || names.includes(check.to)).toBe(true);
    }
    expect(new Set(job.objectives.map(({ id }) => id)).size).toBe(job.objectives.length);
  });

  it('is not done before anybody has touched it', () => {
    const { run } = start(job);
    look(run);
    expect(run.finished).toBe(false);
    if (job.mode === 'steps') expect(run.reached.size).toBe(0);
    else expect(run.reached.size).toBeLessThanOrEqual(1);
  });

  it('can be finished the way the hints describe, without a refused line and without breaking anything', () => {
    const { lab, run } = start(job);
    look(run);
    for (const objective of job.objectives) {
      if (run.isDone(objective.id)) continue;
      objective.move(lab);
      look(run);
      expect(run.isDone(objective.id), objective.id).toBe(true);
    }
    expect(run.finished).toBe(true);
    expect([...run.broken]).toEqual([]);
    expect(refusals(lab)).toEqual([]);
    expect(lab.allWell()).toBe(true);
  });

  it('comes back after a reload exactly as it was left', () => {
    const { lab } = start(job);
    for (const objective of job.objectives) objective.move(lab);
    const again = new Lab(job.plan, JSON.parse(JSON.stringify(lab.events)));
    expect([...again.transcripts]).toEqual([...lab.transcripts]);
    for (const [id, machine] of lab.machines) expect(again.machines.get(id)?.text()).toEqual(machine.text());
  });
});

test('the shortcut in the Friday change is punished: without `add` the other VLANs are gone', () => {
  const job = JOBS.find(({ id }) => id === 'the-friday-change') as ConsoleJob;
  const { lab, run } = start(job);
  look(run);
  const core = job.plan.devices.find(({ model }) => model === 'c9300')?.id as string;
  const trunk = lab.machines.get(core)?.text().join('\n').match(/interface (\S+)\n(?:(?!interface )[^\n]*\n)*? switchport trunk allowed vlan/)?.[1];
  expect(trunk).toBeDefined();
  lab.configure(core, [`interface ${trunk}`, 'switchport trunk allowed vlan 30']);
  look(run);
  expect(run.broken.size).toBeGreaterThan(0);
});

test('two providers: letting each router vouch for the way creates the leak that has to be closed next', () => {
  const job = JOBS.find(({ id }) => id === 'two-providers') as ConsoleJob;
  const { lab } = start(job);
  const [announce, either, leak] = job.objectives;
  announce.move(lab);
  either.move(lab);
  expect(either.done(lab)).toBe(true);
  expect(leak.done(lab)).toBe(false);
  leak.move(lab);
  expect(leak.done(lab)).toBe(true);
});
