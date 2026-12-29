import { L, type LocalizedText } from '@techverse/i18n';
import { PARTS, sizeOf, specOf } from '../model/parts';
import { has, partsOf, type PartId, type Plan } from '../model/plan';
import { flow, TARGET, unitsAt, type Flow } from './flow';

/**
 * A design at work. The clock moves only through `advance`, one simulated second
 * at a time: machines fail and start, spares take over, the autoscaler counts,
 * the queue fills and the cache warms up again. Nothing in here is random.
 */

export interface Machine {
  /** Never used twice within a part. */
  id: number;
  /** The room or zone it stands in, from 0. */
  zone: number;
  state: 'up' | 'starting' | 'down';
  /** When the state ends by itself, in seconds on the clock of the world. `null`: only a repair helps. */
  until: number | null;
  /** The pair or shard it belongs to. */
  group: number;
  /** The spare of a pair, or the standby of a shard. */
  spare: boolean;
}

export type Fault =
  /** One machine breaks: the first that is working. For a line, an excavator. */
  | { kind: 'machine'; part: PartId }
  /** The first room or zone is lost. */
  | { kind: 'zone' }
  /** Everything here is lost: the building, or the region. */
  | { kind: 'site' }
  /** Somebody empties the cache. */
  | { kind: 'flush' }
  /** The street goes dark. On-premises only. */
  | { kind: 'mains' };

export interface LogEntry {
  id: number;
  at: number;
  tone: 'good' | 'warn' | 'bad' | 'info';
  part: PartId | null;
  text: LocalizedText;
}

/** A fault that was caused, and what customers have noticed of it so far. */
export interface Incident {
  fault: Fault;
  at: number;
  /** The largest share of failed requests since then, 0..1. */
  worst: number;
  /** Seconds since then in which more than 1 in 100 failed. */
  bad: number;
  /** Until everything is repaired or the design changes. */
  open: boolean;
}

export interface Sample {
  at: number;
  offered: number;
  served: number;
  p95: number;
}

/** Seconds until the spare has taken over. */
const TAKEOVER: Partial<Record<PartId, number>> = { line: 40, firewall: 3, lb: 3, cache: 15, db: 30 };
/** Seconds until a new cloud machine answers, with and without Kubernetes and its warm nodes. */
const START = { bare: 120, cluster: 60 };
/** Seconds a server of your own needs after the power comes back. */
const REBOOT = 240;
/** A technician with a spare part. */
const TECHNICIAN = 4 * 3600;
const COUNT_EVERY = 30;
const SHRINK_AFTER = 300;
const SAMPLE_EVERY = 5;
const SAMPLES = 240;
const WARM_UP = 90;

/** Parts that are rented and run somewhere else, whatever happens here. */
const OUTSIDE: readonly PartId[] = ['dns', 'cdn', 'waf'];

/** Whether the provider looks after the machines, so that there are none to break. */
export function isManaged(plan: Plan, id: PartId): boolean {
  if (OUTSIDE.includes(id) || id === 'power' || id === 'dr' || id === 'pooler') return true;
  if (plan.side === 'onprem') return false;
  return specOf('cloud', id)?.counting === 'one' || (id === 'gateway' && has(plan, id) && sizeOf(plan, id).id === 'managed');
}

/** The parts of a design in which one machine can be broken. */
export const breakable = (plan: Plan): PartId[] => partsOf(plan).filter((id) => !isManaged(plan, id));

/** A majority has to be there, or it stops. */
const votes = (id: PartId): boolean => id === 'queue' || id === 'cluster';

export class World {
  now = 0;
  rps: number;
  bots = 0;
  /** 0..1, see `Conditions`. */
  warmth = 1;
  /** Slow jobs that wait for a worker. */
  backlog = 0;
  mains = true;
  /** `away`: the second site has taken over. */
  site: 'here' | 'lost' | 'away' = 'here';
  lostZone: number | null = null;
  machines = new Map<PartId, Machine[]>();
  flow: Flow;
  history: Sample[] = [];
  log: LogEntry[] = [];
  incidents: Incident[] = [];
  /** Since the start, or since `forget`. Requests of customers. */
  totals = { offered: 0, served: 0, /** Seconds in which more than 1 in 100 failed. */ bad: 0 };
  /** Grows with every change worth drawing. */
  version = 0;

  private seen = '';
  private nextId = 1;
  private lines = 0;
  private battery: number | null = null;
  private moveAt: number | null = null;
  private quietSince = new Map<PartId, number>();
  private promoteAt = new Map<string, number>();
  private trouble = false;

  /** With a `pattern`, the clock decides about the load. */
  constructor(
    public plan: Plan,
    rps: number,
    private readonly pattern?: (second: number) => number,
  ) {
    this.rps = pattern ? pattern(0) : rps;
    this.build();
    this.flow = this.compute();
    this.sample();
  }

  // --- The drawing board ---------------------------------------------------------

  /** Another design takes the place of this one, at once and undamaged: that is what a drawing board is for. */
  setPlan(plan: Plan): void {
    this.plan = plan;
    this.calm();
    this.build();
    if (!has(plan, 'queue')) this.backlog = 0;
    this.refresh();
  }

  setLoad(rps: number): void {
    this.rps = Math.max(0, rps);
    this.refresh();
  }

  setBots(rps: number): void {
    if (rps > 0 && this.bots === 0) this.say('warn', null, L(`Bots arrive: ${Math.round(rps)} requests per second.`, `Bot kéo tới: ${Math.round(rps)} request mỗi giây.`));
    this.bots = Math.max(0, rps);
    this.refresh();
  }

  /** Begins to count lost requests from zero. */
  forget(): void {
    this.totals = { offered: 0, served: 0, bad: 0 };
  }

  private build(): void {
    const { plan } = this;
    this.promoteAt.clear();
    this.quietSince.clear();
    this.machines = new Map();
    for (const id of partsOf(plan)) {
      const spec = specOf(plan.side, id);
      const placed = plan.parts[id];
      if (!spec || !placed || isManaged(plan, id)) continue;
      const list: Machine[] = [];
      const put = (group: number, zone: number, spare = false) => list.push({ id: this.nextId++, zone: zone % plan.zones, state: 'up', until: null, group, spare });
      if (spec.counting === 'pair') {
        for (let index = 0; index < placed.count; index += 1) put(0, index, index > 0);
      } else if (spec.counting === 'shards') {
        for (let group = 0; group < placed.count; group += 1) {
          put(group, group);
          if (placed.standby) put(group, group + 1, true);
        }
      } else if (spec.counting === 'one') {
        for (let index = 0; index < (sizeOf(plan, id).machines ?? 1); index += 1) put(0, index);
      } else {
        const sets = id === 'replica' ? (plan.parts.db?.count ?? 1) : 1;
        const count = (placed.max !== undefined ? unitsAt(plan, id, this.rps) : placed.count) * sets;
        for (let index = 0; index < count; index += 1) put(index, index);
      }
      this.machines.set(id, list);
    }
  }

  // --- What works ----------------------------------------------------------------

  working(id: PartId): Machine[] {
    return (this.machines.get(id) ?? []).filter(({ state }) => state === 'up');
  }

  /** Units in the sense of `Conditions.up`. */
  private units(): Partial<Record<PartId, number>> {
    const up: Partial<Record<PartId, number>> = {};
    if (this.site === 'away') return up;
    for (const [id, list] of this.machines) {
      const counting = specOf(this.plan.side, id)?.counting;
      const alive = list.filter(({ state }) => state === 'up');
      if (counting === 'pair') up[id] = alive.some(({ spare }) => !spare) ? 1 : 0;
      else if (counting === 'shards') up[id] = new Set(alive.filter(({ spare }) => !spare).map(({ group }) => group)).size;
      else if (counting === 'one') up[id] = (votes(id) ? alive.length > list.length / 2 : alive.length >= list.length / 2) ? 1 : 0;
      else if (id === 'replica') up[id] = alive.length / (this.plan.parts.db?.count ?? 1);
      else up[id] = alive.length;
    }
    // A primary that has lost the majority cannot know whether it is still the only one. It stops taking orders.
    if (this.outvoted && this.plan.parts.db?.standby) up.db = 0;
    if (this.site === 'lost') {
      for (const id of partsOf(this.plan)) if (!OUTSIDE.includes(id)) up[id] = 0;
    }
    return up;
  }

  private compute(): Flow {
    return flow(this.plan, { rps: this.rps, bots: this.bots, up: this.units(), warmth: this.warmth });
  }

  private refresh(): void {
    const key = JSON.stringify([this.rps, this.bots, this.units(), this.warmth.toFixed(3)]) + this.plan.side + JSON.stringify(this.plan.parts);
    if (key === this.seen) return;
    this.seen = key;
    this.flow = this.compute();
    this.version += 1;
    const bad = this.flow.errors > 0.01;
    if (bad && !this.trouble) {
      const { tightest } = this.flow;
      this.say('bad', tightest, tightest && (this.flow.uses[tightest]?.use ?? 0) > 1 && this.site === 'here' ? L(`Customers get errors. The limit is here: ${PARTS[tightest].name.en}.`, `Khách nhận lỗi. Giới hạn nằm ở đây: ${PARTS[tightest].name.vi}.`) : L('Customers get errors.', 'Khách nhận lỗi.'));
    }
    if (!bad && this.trouble) this.say('good', null, L('Customers are served again.', 'Khách đã được phục vụ trở lại.'));
    this.trouble = bad;
  }

  // --- Time ------------------------------------------------------------------------

  advance(seconds: number): void {
    for (let step = 0; step < Math.round(seconds); step += 1) this.tick();
  }

  private tick(): void {
    this.now += 1;
    if (this.pattern) this.rps = this.pattern(this.now);
    this.power();
    this.moveAway();
    this.wake();
    this.promote();
    if (this.now % COUNT_EVERY === 0) this.count();
    // A cache fills with the answers that arrive, so it fills slowly while most of them fail.
    if (this.warmth < 1) this.warmth = Math.min(1, this.warmth + ((1 - this.warmth) / WARM_UP) * Math.max(0.1, 1 - this.flow.errors) + 0.0005);
    this.refresh();
    const { jobs } = this.flow;
    // Workers that are late take from the queue as fast as they can.
    this.backlog = Math.max(0, this.backlog + jobs.in - jobs.out);
    this.totals.offered += this.flow.offered;
    this.totals.served += this.flow.served;
    const bad = this.flow.errors > 0.01;
    if (bad) this.totals.bad += 1;
    for (const incident of this.incidents) {
      if (!incident.open) continue;
      incident.worst = Math.max(incident.worst, this.flow.errors);
      if (bad) incident.bad += 1;
    }
    if (this.now % SAMPLE_EVERY === 0) this.sample();
  }

  private sample(): void {
    const { offered, served, p95 } = this.flow;
    this.history.push({ at: this.now, offered, served, p95 });
    if (this.history.length > SAMPLES) this.history.shift();
  }

  /** Machines that are ready, or replaced. */
  private wake(): void {
    if (!this.powered) return;
    for (const [id, list] of this.machines) {
      for (const machine of list) {
        if (machine.state === 'up' || machine.until === null || this.now < machine.until) continue;
        if (machine.zone === this.lostZone) continue;
        machine.state = 'up';
        machine.until = null;
        this.version += 1;
        if (id === 'cache' && !machine.spare && !list.some((other) => other.group === machine.group && other.spare)) this.warmth *= 1 - 1 / Math.max(1, this.plan.parts.cache?.count ?? 1);
      }
    }
  }

  /** The spare of a group takes over when the active one has been silent for long enough. */
  private promote(): void {
    for (const [id, list] of this.machines) {
      const wait = TAKEOVER[id];
      if (wait === undefined) continue;
      for (const active of list.filter(({ spare }) => !spare)) {
        const key = `${id}:${active.group}`;
        if (active.state === 'up') {
          this.promoteAt.delete(key);
          continue;
        }
        const spare = list.find((other) => other.group === active.group && other.spare && other.state === 'up');
        if (!spare) continue;
        const at = this.promoteAt.get(key);
        if (at === undefined) {
          this.promoteAt.set(key, this.now + wait);
          if (!this.mayVote(id)) this.say('bad', id, L('The standby is alive, but nobody may appoint it: the room with most of the votes is gone. Somebody has to decide by hand.', 'Standby vẫn sống, nhưng không ai được phép đưa nó lên: căn phòng giữ đa số phiếu đã mất. Phải có người quyết định bằng tay.'));
        } else if (this.now >= at && this.mayVote(id)) {
          active.spare = true;
          spare.spare = false;
          this.promoteAt.delete(key);
          this.version += 1;
          this.say('good', id, L(`The spare has taken over after ${wait} seconds.`, `Máy dự phòng đã tiếp quản sau ${wait} giây.`));
        }
      }
    }
  }

  /**
   * With two rooms, one of them holds the majority of the votes. If that is the
   * one that is lost, the rest cannot know whether it is alone, and does nothing.
   * In the cloud somebody else keeps a third zone.
   */
  private get outvoted(): boolean {
    return this.plan.side === 'onprem' && this.plan.zones < 3 && this.lostZone === 0;
  }

  /** A virtual address needs no vote. */
  private mayVote(id: PartId): boolean {
    return !this.outvoted || (id !== 'db' && id !== 'cache');
  }

  private count(): void {
    if (this.site !== 'here') return;
    for (const id of ['app', 'worker'] as const) {
      const placed = this.plan.parts[id];
      const list = this.machines.get(id);
      if (!placed || !list || placed.max === undefined) continue;
      const up = list.filter(({ state }) => state === 'up').length;
      const coming = list.filter(({ state }) => state === 'starting').length;
      // The processor cannot be more than busy, so the group grows in steps, however large the crowd is.
      const busy = Math.min(1, id === 'worker' && this.backlog > 60 * Math.max(1, this.flow.jobs.in) ? 1 : (this.flow.uses[id]?.use ?? 0));
      const wanted = Math.min(placed.max, Math.max(placed.count, Math.ceil((up * busy) / TARGET - 0.05)));
      if (wanted > up + coming) {
        const zones = Array.from({ length: this.plan.zones }, (_, zone) => zone).filter((zone) => zone !== this.lostZone);
        if (zones.length === 0) continue;
        const wait = has(this.plan, 'cluster') ? START.cluster : START.bare;
        for (let index = up + coming; index < wanted; index += 1) list.push({ id: this.nextId++, zone: zones[index % zones.length], state: 'starting', until: this.now + wait, group: index, spare: false });
        this.quietSince.delete(id);
        this.version += 1;
        this.say('info', id, L(`The autoscaler starts ${wanted - up - coming} more. They need ${wait} seconds.`, `Autoscaler khởi động thêm ${wanted - up - coming} máy. Chúng cần ${wait} giây.`));
      } else if (wanted < up && coming === 0) {
        const since = this.quietSince.get(id);
        if (since === undefined) this.quietSince.set(id, this.now);
        else if (this.now - since >= SHRINK_AFTER) {
          const go = Math.max(1, Math.ceil((up - wanted) / 4));
          const leaving = new Set(list.filter(({ state }) => state === 'up').slice(-go).map((machine) => machine.id));
          this.machines.set(id, list.filter((machine) => !leaving.has(machine.id)));
          this.version += 1;
        }
      } else {
        this.quietSince.delete(id);
      }
    }
  }

  private get powered(): boolean {
    return this.mains || this.battery === null || this.now < this.battery;
  }

  private power(): void {
    if (this.mains || this.battery === null || this.now !== this.battery) return;
    this.say('bad', 'power', L('The batteries are empty. Everything goes dark.', 'Bộ lưu điện đã cạn. Mọi thứ tắt ngấm.'));
    this.stopAll();
  }

  private moveAway(): void {
    if (this.site !== 'lost' || this.moveAt === null || this.now < this.moveAt) return;
    this.site = 'away';
    this.version += 1;
    this.say('good', 'dr', L('The second site has taken over.', 'Địa điểm thứ hai đã tiếp quản.'));
  }

  private stopAll(): void {
    for (const list of this.machines.values()) {
      for (const machine of list) {
        machine.state = 'down';
        machine.until = null;
      }
    }
    this.warmth = 0;
    this.version += 1;
  }

  // --- Trouble ---------------------------------------------------------------------

  /** Returns whether there was anything to break. */
  cause(fault: Fault): boolean {
    const cloud = this.plan.side === 'cloud';
    switch (fault.kind) {
      case 'machine': {
        const list = this.machines.get(fault.part);
        const victim = list?.find(({ state, spare }) => state === 'up' && !spare) ?? list?.find(({ state }) => state === 'up');
        if (!victim) return false;
        this.fail(victim);
        const { name } = PARTS[fault.part];
        this.say('warn', fault.part, fault.part === 'line' ? L('An excavator has cut a line.', 'Một chiếc máy xúc đã làm đứt đường truyền.') : L(`One machine is dead: ${name.en}.`, `Một máy đã chết: ${name.vi}.`));
        break;
      }
      case 'zone':
        if (this.lostZone !== null) return false;
        this.lostZone = 0;
        for (const list of this.machines.values()) for (const machine of list) if (machine.zone === 0) this.fail(machine);
        this.say('bad', null, cloud ? L('Zone A is gone, with everything in it.', 'Zone A biến mất, cùng mọi thứ trong đó.') : L('Room A is gone, with everything in it.', 'Phòng máy A biến mất, cùng mọi thứ trong đó.'));
        if (this.outvoted && this.plan.parts.db?.standby && this.working('db').some(({ spare }) => !spare)) {
          this.say('bad', 'db', L('The primary is alive, but the room with most of the votes is gone. It cannot know whether another one has been appointed, so it takes no more orders.', 'Primary vẫn sống, nhưng căn phòng giữ đa số phiếu đã mất. Nó không biết liệu có máy khác đã được đưa lên hay chưa, nên ngừng nhận đơn.'));
        }
        break;
      case 'site': {
        if (this.site !== 'here') return false;
        this.site = 'lost';
        const minutes = has(this.plan, 'dr') ? (sizeOf(this.plan, 'dr').carries ?? 60) : null;
        this.moveAt = minutes === null ? null : this.now + minutes * 60;
        this.say('bad', null, cloud ? L('The whole region is down.', 'Cả region ngừng hoạt động.') : L('The building is lost.', 'Cả toà nhà không còn dùng được.'));
        break;
      }
      case 'flush':
        if (!has(this.plan, 'cache')) return false;
        this.warmth = 0;
        this.say('warn', 'cache', L('Somebody has emptied the cache.', 'Có người vừa xoá sạch cache.'));
        break;
      case 'mains': {
        if (cloud || !this.mains) return false;
        this.mains = false;
        const minutes = has(this.plan, 'power') ? (sizeOf(this.plan, 'power').carries ?? 0) : 0;
        this.battery = this.now + minutes * 60;
        this.say('warn', 'power', L('The street has no power.', 'Khu phố mất điện.'));
        if (minutes === 0) this.stopAll();
        else if (minutes > 60) this.say('good', 'power', L('The generator has started.', 'Máy phát đã nổ.'));
        break;
      }
    }
    this.version += 1;
    this.refresh();
    this.incidents.push({ fault, at: this.now, worst: this.flow.errors, bad: 0, open: true });
    return true;
  }

  private fail(machine: Machine): void {
    machine.state = 'down';
    // In the cloud a group replaces what is missing. On-premises somebody has to come, and first notice.
    machine.until = this.plan.side === 'cloud' ? this.now + 2 * START.bare : this.now + TECHNICIAN + (has(this.plan, 'monitoring') ? 60 : 1800);
  }

  /** Whether anything is still broken. */
  get damaged(): boolean {
    return !this.mains || this.site !== 'here' || this.lostZone !== null || [...this.machines.values()].some((list) => list.some(({ state }) => state === 'down'));
  }

  /** Everything that was broken is mended. Your own servers still have to start. */
  repair(): void {
    const dark = !this.mains;
    this.calm();
    const wait = this.plan.side === 'cloud' || !dark ? 30 : REBOOT;
    for (const list of this.machines.values()) {
      for (const machine of list) {
        if (machine.state !== 'down') continue;
        machine.state = 'starting';
        machine.until = this.now + wait;
      }
    }
    this.say('info', null, L('Repaired. The machines are starting.', 'Đã sửa xong. Các máy đang khởi động.'));
    this.version += 1;
    this.refresh();
  }

  /** Nothing is wrong with the place any more. The machines are another matter. */
  private calm(): void {
    for (const incident of this.incidents) incident.open = false;
    this.mains = true;
    this.battery = null;
    this.site = 'here';
    this.moveAt = null;
    this.lostZone = null;
  }

  private say(tone: LogEntry['tone'], part: PartId | null, text: LocalizedText): void {
    this.lines += 1;
    this.log.push({ id: this.lines, at: this.now, tone, part, text });
    if (this.log.length > 100) this.log.shift();
    this.version += 1;
  }
}

export interface Drill {
  /** The largest share of failed requests in any second, 0..1. */
  worst: number;
  /** Seconds in which more than 1 in 100 requests failed. */
  bad: number;
  /** Requests that were lost. */
  lost: number;
  /** Customers are served at the end. */
  recovered: boolean;
}

/** Lets a fault happen to a design under load and reports what customers noticed. */
export function drill(plan: Plan, fault: Fault, rps: number, seconds = 900): Drill {
  const world = new World(plan, rps);
  world.advance(5);
  world.forget();
  world.cause(fault);
  let worst = world.flow.errors;
  for (let second = 0; second < seconds; second += 1) {
    world.advance(1);
    worst = Math.max(worst, world.flow.errors);
  }
  return { worst, bad: world.totals.bad, lost: Math.round(world.totals.offered - world.totals.served), recovered: world.flow.errors <= 0.01 };
}
