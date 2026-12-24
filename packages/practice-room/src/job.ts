import type { LocalizedText } from '@techverse/i18n';
import type { IconName } from '@techverse/ui';
import type { InputEvent, Session } from './shell/session';

/** How a phase of a job looks and behaves. The colour also lights the room. */
export interface PhaseStyle {
  label: LocalizedText;
  icon: IconName;
  color: string;
  /** Work that has to last: a tick stays only while the repair holds. */
  holds?: boolean;
}

export interface Objective<S extends Session = Session, P extends string = string> {
  id: string;
  phase: P;
  text: LocalizedText;
  /** The idea, without the command. */
  hint: LocalizedText;
  /** One way to do it, typed line by line. */
  commands: string[];
  /** `since` is when the rest of the phase was finished; only a closing step needs it. */
  done(session: S, since: number): boolean;
  /** Something the learner does once. Without it, a step of a phase that `holds` counts only while it is true. */
  once?: boolean;
  /** The closing step of a phase: counts only after everything else in the phase is done. */
  final?: boolean;
}

export interface Job<S extends Session = Session, P extends string = string> {
  id: string;
  /** Challenges are scored and their hints cost points; labs are guided. */
  scored: boolean;
  phases: Readonly<Record<P, PhaseStyle>>;
  brief: LocalizedText;
  start(): S;
  objectives: Objective<S, P>[];
  /** Prepares the world for a phase, e.g. the client hands over an administrator key. */
  enter?(session: S, phase: P): void;
  /** Told when the learner reaches the second phase. */
  handover: LocalizedText;
  debrief: LocalizedText;
}

/** Replies the lab counts as wrong answers, such as a wrong name in a report. */
export const WRONG = 'wrong:';

/**
 * A job in progress. It feeds input to the session, keeps the checklist, and
 * moves on to the next phase when one is finished.
 */
export class JobRun<S extends Session = Session, P extends string = string, J extends Job<S, P> = Job<S, P>> {
  readonly job: J;
  readonly session: S;
  readonly events: InputEvent[] = [];
  readonly phases: P[];
  phase: P;
  finished = false;
  mistakes = 0;
  private readonly checked = new Set<string>();
  /** When everything but the closing step was finished, or null. */
  private armedAt: number | null = null;

  constructor(job: J, events: readonly InputEvent[] = []) {
    this.job = job;
    this.session = job.start();
    this.phases = [...new Set(job.objectives.map((objective) => objective.phase))];
    this.phase = this.phases[0];
    for (const event of events) this.send(event);
  }

  isDone(id: string): boolean {
    return this.checked.has(id);
  }

  /** The first open objective of the current phase. */
  get current(): Objective<S, P> | undefined {
    return this.job.objectives.find((objective) => objective.phase === this.phase && !this.checked.has(objective.id));
  }

  send(event: InputEvent): void {
    this.events.push(event);
    this.session.send(event);
    if (!this.finished) this.evaluate();
  }

  private evaluate(): void {
    const { facts } = this.session.world;
    for (const fact of [...facts]) {
      if (!fact.startsWith(WRONG)) continue;
      this.mistakes++;
      facts.delete(fact);
    }
    const inPhase = this.job.objectives.filter((objective) => objective.phase === this.phase);
    const regular = inPhase.filter((objective) => !objective.final);
    const closing = inPhase.find((objective) => objective.final);
    for (const objective of regular) {
      const done = objective.done(this.session, 0);
      if (done) this.checked.add(objective.id);
      else if (this.job.phases[this.phase].holds && !objective.once) this.checked.delete(objective.id);
    }
    const ready = regular.every((objective) => this.checked.has(objective.id));
    if (closing) {
      if (!ready) this.armedAt = null;
      else if (this.armedAt === null) {
        // Only what happens from here on proves that the repair works.
        this.armedAt = this.session.world.now;
        facts.clear();
      } else if (closing.done(this.session, this.armedAt)) this.checked.add(closing.id);
    }
    if (!ready || (closing && !this.checked.has(closing.id))) return;

    const next = this.phases[this.phases.indexOf(this.phase) + 1];
    if (next === undefined) {
      this.finished = true;
      return;
    }
    this.phase = next;
    this.armedAt = null;
    facts.clear();
    this.job.enter?.(this.session, next);
    this.evaluate();
  }
}
