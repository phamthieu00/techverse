import { ExamRun, type Exam } from '../jobs/types';
import type { Plan } from '../model/plan';

export interface Moment {
  at: number;
  offered: number;
  served: number;
}

/** A whole day takes about this many real seconds. */
const DAY = 50;
const MOMENTS = 240;

/** An exam that runs, and the curve it draws. */
export class Day {
  readonly run: ExamRun;
  readonly moments: Moment[] = [];
  /** Simulated seconds in a real one. */
  readonly pace: number;
  /** The learner does not want to wait any longer. */
  hurry = false;
  graded = false;
  private readonly every: number;
  private worst: Moment | null = null;

  constructor(
    readonly exam: Exam,
    readonly plan: Plan,
  ) {
    this.run = new ExamRun(exam, plan);
    this.pace = Math.max(1, exam.seconds / DAY);
    this.every = Math.max(1, Math.round(exam.seconds / MOMENTS));
    this.note();
    this.keep();
  }

  /** One second at a time, so that a short outage is not missing in the curve. */
  advance(seconds: number): void {
    for (let step = 0; step < seconds && !this.run.over; step += 1) {
      this.run.advance(1);
      this.note();
      if (this.run.world.now % this.every === 0 || this.run.over) this.keep();
    }
  }

  skip(): void {
    this.hurry = true;
  }

  private note(): void {
    const { now, flow } = this.run.world;
    const { worst } = this;
    if (!worst || flow.offered - flow.served >= worst.offered - worst.served) this.worst = { at: now, offered: flow.offered, served: flow.served };
  }

  private keep(): void {
    if (this.worst) this.moments.push(this.worst);
    this.worst = null;
  }
}
