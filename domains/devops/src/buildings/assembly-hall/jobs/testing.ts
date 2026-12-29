import { World } from '../engine/world';
import { withPart, without, type PartId, type Placed, type Plan, type Zones } from '../model/plan';
import type { Bench, Job, JobRun, Objective } from './types';

/** For the tests of the jobs only: a learner who does what the studio lets them do. */

export const benchFor = (job: Job, plan = job.start): Bench => ({ plan, world: new World(plan, job.rps) });

export function draw(bench: Bench, plan: Plan): void {
  if (plan !== bench.world.plan) bench.world.setPlan(plan);
  bench.plan = plan;
}
export const press = (bench: Bench, objective: Objective) => draw(bench, objective.move(bench));

/** Time passes, and the job sheet is looked at along the way. Returns after how many seconds the step was done. */
export function wait(run: JobRun, bench: Bench, id: string, seconds = 300, pace = 5): number {
  for (let passed = 0; passed < seconds; passed += pace) {
    bench.world.advance(pace);
    run.check(bench);
    if (run.isDone(id)) return passed + pace;
  }
  return Infinity;
}

/** The bench as it stands when a step begins, with everything before it done the suggested way. */
export function upTo(job: Job, id: string): Bench {
  const bench = benchFor(job);
  for (const objective of job.objectives) {
    if (objective.id === id) return bench;
    press(bench, objective);
    for (let passed = 0; passed < 300 && !objective.done(bench); passed += 5) bench.world.advance(5);
  }
  throw new Error(`no step ${id}`);
}
export const step = (job: Job, id: string): Objective => {
  const found = job.objectives.find((objective) => objective.id === id);
  if (!found) throw new Error(`no step ${id}`);
  return found;
};

/** A changed design: `null` takes a part away. */
export function change(plan: Plan, parts: Partial<Record<PartId, Placed | null>>, zones: Zones = plan.zones): Plan {
  let next: Plan = { ...plan, zones };
  for (const [id, placed] of Object.entries(parts) as [PartId, Placed | null][]) next = placed ? withPart(next, id, placed) : without(next, id);
  return next;
}
