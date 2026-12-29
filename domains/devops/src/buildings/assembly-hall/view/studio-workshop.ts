import { scoreChallenge } from '@techverse/lab-engine';
import { GOOD, isGood, MOST_RPS, type Flow } from '../engine/flow';
import { World, type Fault, type Incident } from '../engine/world';
import { JobRun, limitFor, type Bench, type Job, type Objective } from '../jobs/types';
import { has, PART_IDS, type PartId, type Placed, type Plan, type Side } from '../model/plan';
import { startPlan } from '../model/stages';
import type { Day } from './studio-day';

/**
 * One learner's workshop: a drawing board for each side, the load on it, and
 * how far the job is. It changes in place, like the world on the bench, and
 * knows nothing of the screen. `Studio.tsx` lets the time pass and draws it.
 */

export const LEAST_RPS = 10;
/** A surge lasts this long on the clock of the world. */
const SURGE = 600;
/** Changes of the same part in quick succession count as one, for the comparison. */
const BURST = 1500;
/** Between two steps while the limit is looked for, in real milliseconds. */
const CLIMB_EVERY = 180;
const CLIMB_STEPS = 24;
const UNDO = 100;

export interface Change {
  from: Plan;
  to: Plan;
  /** Real milliseconds. */
  at: number;
  /** The busiest hour that both were priced for. */
  peak: number;
}

export interface Found {
  /** The last load that was fine. */
  good: number;
  /** Where it was too much. `null`: nowhere. */
  bad: { rps: number; part: PartId | null; use: number; errors: number; p95: number } | null;
  /** The load before the search. */
  back: number;
}

interface Desk extends Bench {
  /** The design this side began with. */
  readonly first: Plan;
  /** The design before the last change, to compare configuration files with. */
  before: Plan | null;
  past: Plan[];
  future: Plan[];
}

export interface Saved {
  side: Side;
  plans: Record<Side, Plan>;
  rps: number;
  run: { reached: string[]; finished: boolean };
  hints: string[];
  failed: number;
}

export const samePlan = (a: Plan, b: Plan): boolean => a === b || (a.side === b.side && a.zones === b.zones && PART_IDS.every((id) => samePart(a.parts[id], b.parts[id])));
const samePart = (a?: Placed, b?: Placed): boolean => a === b || (a !== undefined && b !== undefined && a.size === b.size && a.count === b.count && Boolean(a.standby) === Boolean(b.standby) && a.max === b.max);
const alteredParts = (a: Plan, b: Plan): PartId[] => PART_IDS.filter((id) => !samePart(a.parts[id], b.parts[id]));

export const clampLoad = (rps: number): number => Math.round(Math.min(MOST_RPS, Math.max(LEAST_RPS, rps)));

/** The part that a load is too much for. Workers that cannot keep up hurt nobody at once, but they are the limit all the same. */
export function gaveWay(plan: Plan, flow: Flow): PartId | null {
  if (flow.jobs.in > flow.jobs.out && flow.errors <= GOOD.errors) return has(plan, 'worker') ? 'worker' : 'queue';
  return flow.tightest;
}

export class Workshop {
  side: Side;
  readonly run: JobRun;
  /** `cache` for a hint that was read, `cache!` for a step that was done for the learner. */
  hints: string[];
  /** Exams that were not passed. */
  failed: number;
  change: Change | null = null;
  surge: { until: number; back: number } | null = null;
  climb: { good: number; factor: number; wait: number; back: number } | null = null;
  found: Found | null = null;
  /** Incidents that ended because the design changed, and not because anything was repaired. */
  readonly overtaken = new WeakSet<Incident>();
  private readonly desks: Record<Side, Desk>;
  private helped: { id: string; at: number } | null = null;

  constructor(
    readonly job: Job,
    saved?: Saved | null,
  ) {
    const desk = (side: Side): Desk => {
      const first = job.start.side === side ? job.start : startPlan(side);
      const plan = saved?.plans[side] ?? first;
      return { first, plan, world: new World(plan, saved?.rps ?? job.rps), before: null, past: [], future: [] };
    };
    this.desks = { onprem: desk('onprem'), cloud: desk('cloud') };
    this.side = saved?.side ?? job.start.side;
    this.run = new JobRun(job, saved?.run);
    this.hints = saved?.hints ?? [];
    this.failed = saved?.failed ?? 0;
  }

  get desk(): Desk {
    return this.desks[this.side];
  }
  get plan(): Plan {
    return this.desk.plan;
  }
  get world(): World {
    return this.desk.world;
  }
  /** What the design has to be paid for. */
  get peak(): number {
    return Math.max(this.world.rps, this.job.rps);
  }
  get score(): number {
    return this.job.scored ? scoreChallenge(this.hints.length, this.failed) : 100;
  }
  get canUndo(): boolean {
    return this.desk.past.length > 0;
  }
  get canRedo(): boolean {
    return this.desk.future.length > 0;
  }
  /** The design on the other side, once the learner has worked on it. */
  get other(): Plan | null {
    const { plan, first } = this.desks[this.side === 'cloud' ? 'onprem' : 'cloud'];
    return this.job.sides.length > 1 && !samePlan(plan, first) ? plan : null;
  }

  save(): Saved {
    return {
      side: this.side,
      plans: { onprem: this.desks.onprem.plan, cloud: this.desks.cloud.plan },
      rps: this.climb?.back ?? this.surge?.back ?? this.world.rps,
      run: this.run.save(),
      hints: this.hints,
      failed: this.failed,
    };
  }

  // --- The design ------------------------------------------------------------------

  /** Returns whether anything is different now. */
  apply(plan: Plan, at: number): boolean {
    const { desk } = this;
    if (samePlan(plan, desk.plan)) return false;
    this.record();
    this.lay(plan, at);
    return true;
  }

  private record(): void {
    const { desk } = this;
    desk.past = [...desk.past, desk.plan].slice(-UNDO);
    desk.future = [];
  }

  private lay(plan: Plan, at: number): void {
    const { desk, change } = this;
    const open = desk.world.incidents.filter((incident) => incident.open);
    if (desk.world.plan !== plan) desk.world.setPlan(plan);
    this.settled(desk.plan, plan, open, at, change);
  }

  /** The world has the new design already; this writes down what it replaced. */
  private settled(old: Plan, plan: Plan, open: Incident[], at: number, change: Change | null): void {
    const { desk } = this;
    for (const incident of open) if (!incident.open) this.overtaken.add(incident);
    const parts = alteredParts(old, plan);
    const burst = change !== null && change.to === old && at - change.at < BURST && parts.length === 1 && alteredParts(change.from, change.to).join() === parts[0];
    const from = burst ? change.from : old;
    desk.plan = plan;
    desk.before = from;
    this.change = samePlan(from, plan) ? null : { from, to: plan, at, peak: this.peak };
    this.found = null;
    this.endClimb();
  }

  undo(at: number): void {
    const { desk } = this;
    const plan = desk.past.at(-1);
    if (!plan) return;
    desk.past = desk.past.slice(0, -1);
    desk.future = [...desk.future, desk.plan];
    this.lay(plan, at);
  }

  redo(at: number): void {
    const { desk } = this;
    const plan = desk.future.at(-1);
    if (!plan) return;
    desk.future = desk.future.slice(0, -1);
    desk.past = [...desk.past, desk.plan];
    this.lay(plan, at);
  }

  /** Each side keeps its own design, with everything that has happened to it. The load goes along. */
  go(side: Side): void {
    if (side === this.side) return;
    this.calmDown();
    const { rps, bots } = this.world;
    this.side = side;
    this.change = null;
    this.found = null;
    const { world } = this;
    if (world.rps !== rps) {
      world.setLoad(rps);
      this.catchUp();
    }
    if (world.bots !== bots) world.setBots(bots);
  }

  /** A ready-made design, with the load it was made for. */
  preset(plan: Plan, rps: number, at: number): void {
    this.setLoad(rps);
    if (!this.apply(plan, at)) this.catchUp();
  }

  // --- The load --------------------------------------------------------------------

  setLoad(rps: number): void {
    this.surge = null;
    this.climb = null;
    this.found = null;
    this.world.setLoad(clampLoad(rps));
  }

  /** Ten times the load for ten minutes, then as before. */
  startSurge(): void {
    this.calmDown();
    const { world } = this;
    this.surge = { until: world.now + SURGE, back: world.rps };
    world.setLoad(clampLoad(world.rps * 10));
  }

  /** Ends whatever drives the load, and goes back to the load before it. */
  calmDown(): void {
    const back = this.climb?.back ?? this.surge?.back;
    this.climb = null;
    this.surge = null;
    this.found = null;
    if (back !== undefined) this.world.setLoad(back);
  }

  /** Raises the load step by step until something gives way. */
  startClimb(): void {
    this.calmDown();
    const { world } = this;
    const limit = limitFor(this.plan).rps;
    const back = world.rps;
    const from = clampLoad(isGood(world.flow) ? Math.min(back, limit * 0.4) : limit * 0.05);
    this.climb = { good: 0, factor: Math.max(1.03, ((limit * 1.05) / from) ** (1 / CLIMB_STEPS)), wait: CLIMB_EVERY, back };
    world.setLoad(from);
    this.catchUp();
  }

  private endClimb(): void {
    const { climb } = this;
    this.climb = null;
    if (climb) this.world.setLoad(climb.back);
  }

  /** Real time, because the search is something to watch. */
  climbOn(ms: number): void {
    const { climb, world, plan } = this;
    if (!climb) return;
    climb.wait -= ms;
    if (climb.wait > 0) return;
    climb.wait = CLIMB_EVERY;
    const { rps, flow } = world;
    const well = isGood(flow);
    if (well) climb.good = rps;
    if (!well || rps >= MOST_RPS) {
      const part = gaveWay(plan, flow);
      // The steps are coarse. What the design carries is known more exactly, as long as nothing is broken and no bots are about.
      const good = world.damaged || world.bots > 0 ? climb.good : Math.min(rps, limitFor(plan).rps);
      this.found = { good, bad: well ? null : { rps, part, use: (part && flow.uses[part]?.use) || 0, errors: flow.errors, p95: flow.p95 }, back: climb.back };
      this.climb = null;
      return;
    }
    const next = rps * climb.factor;
    const step = 10 ** Math.max(0, Math.floor(Math.log10(next)) - 2);
    world.setLoad(clampLoad(Math.max(rps + 1, Math.round(next / step) * step)));
    this.catchUp();
  }

  /** Each step of the search waits for the autoscaler. It is laid out anew instead, which takes no time. */
  private catchUp(): void {
    const { world, plan } = this;
    const scales = plan.parts.app.max !== undefined || plan.parts.worker?.max !== undefined;
    if (scales && !world.damaged && !world.incidents.some(({ open }) => open)) world.setPlan(plan);
  }

  // --- Time and trouble --------------------------------------------------------------

  advance(seconds: number): void {
    this.world.advance(seconds);
    if (this.surge && this.world.now >= this.surge.until) this.calmDown();
  }

  cause(fault: Fault): boolean {
    return this.world.cause(fault);
  }

  // --- The job ---------------------------------------------------------------------

  /** Returns whether the job has been finished just now. */
  check(): boolean {
    const before = this.run.finished;
    this.run.check(this.desk);
    return this.run.finished && !before;
  }

  readHint(id: string): void {
    if (!this.hints.includes(id)) this.hints = [...this.hints, id];
  }

  /** Does a step for the learner. A second press right after the first does nothing. */
  help(objective: Objective, at: number): void {
    if (this.run.finished || this.run.isDone(objective.id)) return;
    if (this.helped?.id === objective.id && at - this.helped.at < BURST) return;
    this.helped = { id: objective.id, at };
    this.readHint(`${objective.id}!`);
    this.calmDown();
    const { desk, change } = this;
    const old = desk.plan;
    const open = desk.world.incidents.filter((incident) => incident.open);
    const next = objective.move(desk);
    // Some steps lay out the design themselves and then break something. Laying it out again would mend it.
    if (next !== desk.world.plan) desk.world.setPlan(next);
    if (samePlan(next, old)) {
      desk.plan = next;
      return;
    }
    this.record();
    this.settled(old, next, open, at, change);
  }

  /** Once the day is over, it is judged, and only once. Returns whether the job has been finished by it. */
  grade(day: Day): boolean {
    if (!day.run.over || day.graded) return false;
    day.graded = true;
    const before = this.run.finished;
    const passed = this.run.grade(day.run);
    if (!passed && !before) this.failed += 1;
    return passed && !before;
  }
}
