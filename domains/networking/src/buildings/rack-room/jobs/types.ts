import type { LocalizedText } from '@techverse/i18n';
import { deviceOf, type DeviceId, type PortRef } from '../office/hardware';
import type { Addressing, Setup } from '../office/setup';
import type { World } from '../office/world';

/** Who works on a port, straight through the patch panel: the switch port behind a wall socket, for example. */
export const farEnd = (world: World, port: PortRef): PortRef | null => world.follow(port).peer;
export const works = (world: World, id: DeviceId, need: string): boolean => world.need(id, need)?.state === 'ok';
/** The address a host really uses at this moment. */
export function addressOf(world: World, id: DeviceId): { ip: string; by: 'dhcp' | 'hand' } | null {
  const address = world.hosts.get(id)?.address;
  return address?.state === 'bound' ? { ip: address.ip, by: address.by } : null;
}
export const joined = (world: World, a: PortRef, b: DeviceId): boolean => {
  const peer = farEnd(world, a);
  return peer !== null && deviceOf(peer) === b && world.isUp(a);
};
/** Pulls whatever is in either hole, then joins the two. A cable that is there already is left in peace. */
export function patch(world: World, a: PortRef, b: PortRef): void {
  const there = world.cableAt(a);
  if (there && there === world.cableAt(b)) return;
  world.pull(a);
  world.pull(b);
  world.plug(a, b);
}

/** Settings that are right already are left in peace too: applying them again would start the host all over. */
export function configure(world: World, id: DeviceId, addressing: Addressing): void {
  if (JSON.stringify(world.addressing(id)) !== JSON.stringify(addressing)) world.setAddressing(id, addressing);
}

export interface Objective {
  id: string;
  text: LocalizedText;
  hint: LocalizedText;
  /** Judged from the office itself, so every way that leads there counts. */
  done(world: World): boolean;
  /** One way to do it, for the button that shows how. */
  move(world: World): void;
}

export interface Job {
  id: string;
  scored: boolean;
  /**
   * `steps`: one after the other, and a step once done stays done.
   * `state`: in any order, and everything has to be true at the same moment.
   */
  mode: 'steps' | 'state';
  setup(): Setup;
  brief: LocalizedText;
  debrief: LocalizedText;
  objectives: Objective[];
}

/** One learner at one job: what has been reached, and what was broken on the way. */
export class JobRun {
  readonly reached: Set<string>;
  readonly broken: Set<string>;
  finished: boolean;
  /** What worked before anybody touched anything. */
  private readonly calm: { device: DeviceId; need: string }[];

  constructor(
    readonly job: Job,
    readonly world: World,
    saved?: { reached: string[]; broken: string[]; finished: boolean; calm: { device: DeviceId; need: string }[] },
  ) {
    this.reached = new Set(saved?.reached);
    this.broken = new Set(saved?.broken);
    this.finished = saved?.finished ?? false;
    // In a storm nothing is well, even where the trouble has not arrived yet.
    this.calm = saved?.calm ?? (world.storming ? [] : [...world.hosts].flatMap(([device, host]) => host.needs.filter((entry) => entry.state === 'ok').map((entry) => ({ device, need: entry.need.id }))));
  }

  save() {
    return { reached: [...this.reached], broken: [...this.broken], finished: this.finished, calm: this.calm };
  }

  isDone(id: string): boolean {
    return this.reached.has(id);
  }

  get current(): Objective | undefined {
    return this.job.objectives.find((objective) => !this.isDone(objective.id));
  }

  /** Looks around the office. Returns whether anything on the job sheet has changed. */
  check(): boolean {
    if (this.finished) return false;
    const before = `${[...this.reached].join()}|${this.broken.size}`;
    for (const { device, need } of this.calm) {
      if (this.world.need(device, need)?.state === 'bad') this.broken.add(`${device}.${need}`);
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

/** One question for the office: guess first, then let it happen. */
export interface Experiment {
  id: string;
  title: LocalizedText;
  question: LocalizedText;
  options: LocalizedText[];
  answer: number;
  /** What the learner's hands would do. */
  run(world: World): void;
  /** The outcome has become visible. */
  shown(world: World): boolean;
  explanation: LocalizedText;
  /** Which device to keep an eye on. */
  watch: DeviceId;
}
