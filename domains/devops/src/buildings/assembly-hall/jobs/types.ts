import type { LocalizedText } from '@techverse/i18n';
import { limitOf, type Limit } from '../engine/flow';
import { drill, World, type Drill, type Fault } from '../engine/world';
import { costOf, type Cost } from '../model/cost';
import type { Plan, Side } from '../model/plan';

/** What the learner has in front of them: a design, and the same design at work. */
export interface Bench {
  plan: Plan;
  world: World;
}

export interface Objective {
  id: string;
  text: LocalizedText;
  hint: LocalizedText;
  /** Judged from the design and from what has happened to it, so every way that leads there counts. */
  done(bench: Bench): boolean;
  /** One way to do it, for the button that shows how: the changed design. May also act on the world. */
  move(bench: Bench): Plan;
}

/** A condition that can be read off the drawing board, such as a budget. */
export interface Rule {
  id: string;
  text: LocalizedText;
  ok(plan: Plan): boolean;
  /** Where the design stands now: `$41,200 a month`. */
  measured(plan: Plan): LocalizedText;
}

/** A day the finished design has to live through while nobody can change it. */
export interface Exam {
  /** On the button: `Open the doors`. */
  name: LocalizedText;
  /** Simulated seconds. */
  seconds: number;
  /** Requests per second from customers at a second of that day. */
  load(second: number): number;
  events: { at: number; text: LocalizedText; cause(world: World): void }[];
  checks: { id: string; text: LocalizedText; ok(world: World): boolean; measured(world: World): LocalizedText }[];
}

export interface Job {
  id: string;
  /** Challenges have a score. */
  scored: boolean;
  /**
   * `steps`: one after the other, and a step once done stays done.
   * `state`: in any order, and everything has to be true at the same moment.
   */
  mode: 'steps' | 'state';
  brief: LocalizedText;
  debrief: LocalizedText;
  start: Plan;
  /** The sides the learner may build on. With one, the switch is hidden. */
  sides: Side[];
  /** The load on the bench when the job begins. */
  rps: number;
  /** The designs of `STAGES` can be laid out with one click. */
  presets?: boolean;
  objectives: Objective[];
  rules?: Rule[];
  /** The job is done when every rule holds and this day has gone well. Without one, when the objectives are. */
  exam?: Exam;
}

// --- Measurements that jobs share. A design never changes in place, so each is worked out once. ---

function remember<T>(work: (plan: Plan, extra: string) => T): (plan: Plan, extra?: string) => T {
  const known = new WeakMap<Plan, Map<string, T>>();
  return (plan, extra = '') => {
    let answers = known.get(plan);
    if (!answers) known.set(plan, (answers = new Map()));
    const found = answers.get(extra);
    if (found !== undefined) return found;
    const answer = work(plan, extra);
    answers.set(extra, answer);
    return answer;
  };
}

const limits = remember((plan) => limitOf(plan));
const costs = remember((plan, peak) => costOf(plan, Number(peak)));
const drills = remember((plan, what) => {
  const { fault, rps, seconds } = JSON.parse(what) as { fault: Fault; rps: number; seconds: number };
  return drill(plan, fault, rps, seconds);
});

export const limitFor = (plan: Plan): Limit => limits(plan);
export const costFor = (plan: Plan, peak: number): Cost => costs(plan, String(peak));
export const drillFor = (plan: Plan, fault: Fault, rps: number, seconds = 600): Drill => drills(plan, JSON.stringify({ fault, rps, seconds }));

// --- One learner at one job ---------------------------------------------------------

export class JobRun {
  readonly reached: Set<string>;
  finished: boolean;

  constructor(
    readonly job: Job,
    saved?: { reached: string[]; finished: boolean },
  ) {
    this.reached = new Set(saved?.reached);
    this.finished = saved?.finished ?? false;
  }

  save(): { reached: string[]; finished: boolean } {
    return { reached: [...this.reached], finished: this.finished };
  }

  isDone(id: string): boolean {
    return this.reached.has(id);
  }

  get current(): Objective | undefined {
    return this.job.objectives.find((objective) => !this.isDone(objective.id));
  }

  /** Whether every rule holds, so that the exam may begin. */
  ready(plan: Plan): boolean {
    return (this.job.rules ?? []).every((rule) => rule.ok(plan));
  }

  /** Looks at the bench. Returns whether anything on the job sheet has changed. */
  check(bench: Bench): boolean {
    if (this.finished) return false;
    const before = [...this.reached].join();
    if (this.job.mode === 'state') {
      this.reached.clear();
      for (const objective of this.job.objectives) if (objective.done(bench)) this.reached.add(objective.id);
    } else {
      const next = this.current;
      if (next?.done(bench)) this.reached.add(next.id);
    }
    if (!this.job.exam) this.finished = this.current === undefined && this.ready(bench.plan);
    return this.finished || [...this.reached].join() !== before;
  }

  /** The exam is over. Returns whether it was passed. */
  grade(run: ExamRun): boolean {
    const passed = run.over && run.passed;
    if (passed) this.finished = true;
    return passed;
  }
}

/** The day of an exam, with a world of its own whose design cannot be changed any more. */
export class ExamRun {
  readonly world: World;
  /** What has happened so far, by index in `exam.events`. */
  happened = 0;

  constructor(
    readonly exam: Exam,
    plan: Plan,
  ) {
    this.world = new World(plan, exam.load(0), (second) => exam.load(second));
  }

  get over(): boolean {
    return this.world.now >= this.exam.seconds;
  }

  get passed(): boolean {
    return this.exam.checks.every((check) => check.ok(this.world));
  }

  advance(seconds: number): void {
    const events = [...this.exam.events].sort((a, b) => a.at - b.at);
    for (let step = 0; step < Math.round(seconds) && !this.over; step += 1) {
      this.world.advance(1);
      while (this.happened < events.length && events[this.happened].at <= this.world.now) {
        events[this.happened].cause(this.world);
        this.happened += 1;
      }
    }
  }
}

/** Lives through the whole day at once. */
export function sit(exam: Exam, plan: Plan): ExamRun {
  const run = new ExamRun(exam, plan);
  run.advance(exam.seconds);
  return run;
}
