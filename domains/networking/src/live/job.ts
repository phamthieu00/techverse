import type { LocalizedText } from '@techverse/i18n';

/** Labs and challenges in a network that runs. An objective is a question about its state, not about clicks. */

export interface LiveWorld {
  readonly storming: boolean;
  /** Per machine, what somebody there wants and whether they get it. */
  readonly hosts: ReadonlyMap<string, { readonly needs: readonly { readonly need: { readonly id: string }; readonly state: string }[] }>;
}

export interface Objective<W> {
  id: string;
  text: LocalizedText;
  hint: LocalizedText;
  /** Judged from the network itself, so every way that leads there counts. */
  done(world: W): boolean;
  /** One way to do it, for the button that shows how. */
  move(world: W): void;
}

export interface Job<W, S> {
  id: string;
  scored: boolean;
  /**
   * `steps`: one after the other, and a step once done stays done.
   * `state`: in any order, and everything has to be true at the same moment.
   */
  mode: 'steps' | 'state';
  setup(): S;
  /** Machines that may go down on the way, because the job cannot be done without it. The others cost points. */
  spares?(world: W, device: string): boolean;
  brief: LocalizedText;
  debrief: LocalizedText;
  objectives: Objective<W>[];
}

export interface SavedRun {
  reached: string[];
  broken: string[];
  finished: boolean;
  calm: { device: string; need: string }[];
}

/** One learner at one job: what has been reached, and what was broken on the way. */
export class JobRun<W extends LiveWorld, S = unknown> {
  readonly reached: Set<string>;
  readonly broken: Set<string>;
  finished: boolean;
  /** What worked before anybody touched anything. */
  private readonly calm: { device: string; need: string }[];

  constructor(
    readonly job: Job<W, S>,
    readonly world: W,
    saved?: SavedRun,
  ) {
    this.reached = new Set(saved?.reached);
    this.broken = new Set(saved?.broken);
    this.finished = saved?.finished ?? false;
    const watched = [...world.hosts].filter(([device]) => !job.spares?.(world, device));
    // In a storm nothing is well, even where the trouble has not arrived yet.
    this.calm = saved?.calm ?? (world.storming ? [] : watched.flatMap(([device, host]) => host.needs.filter((entry) => entry.state === 'ok').map((entry) => ({ device, need: entry.need.id }))));
  }

  save(): SavedRun {
    return { reached: [...this.reached], broken: [...this.broken], finished: this.finished, calm: this.calm };
  }

  isDone(id: string): boolean {
    return this.reached.has(id);
  }

  get current(): Objective<W> | undefined {
    return this.job.objectives.find((objective) => !this.isDone(objective.id));
  }

  /** Looks around the network. Returns whether anything on the job sheet has changed. */
  check(): boolean {
    if (this.finished) return false;
    const before = `${[...this.reached].join()}|${this.broken.size}`;
    for (const { device, need } of this.calm) {
      if (this.world.hosts.get(device)?.needs.some((entry) => entry.need.id === need && entry.state === 'bad')) this.broken.add(`${device}.${need}`);
    }
    if (this.job.mode === 'state') {
      this.reached.clear();
      for (const objective of this.job.objectives) if (objective.done(this.world)) this.reached.add(objective.id);
    } else {
      const next = this.current;
      if (next?.done(this.world)) this.reached.add(next.id);
    }
    this.finished = this.current === undefined;
    return `${[...this.reached].join()}|${this.broken.size}` !== before;
  }
}
