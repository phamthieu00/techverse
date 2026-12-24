/**
 * The test bench every unit of the Performance Lab runs on: a discrete-event
 * model of requests that wait for a worker (or a pooled connection) and then
 * share the processors of whatever is behind it.
 *
 * - Each pod hands out its connections in arrival order. A request that finds
 *   none waits, is refused when too many wait already, or gives up after
 *   `waitMs`.
 * - A running request first spends `ioMs` off the CPU, then needs `cpuMs` of
 *   processor time. Runnable requests share `cores` evenly, and every one
 *   beyond the number of cores slows all of them down a little (`contention`).
 *
 * Nothing in here knows Little's law, a queueing formula or a good pool size;
 * those have to come out of the replay.
 */

export interface Work {
  id: number;
  pod: number;
  /** When the request reaches the service, in milliseconds. */
  at: number;
  ioMs: number;
  cpuMs: number;
}

export type Status = 'ok' | 'timeout' | 'rejected' | 'cancelled';

export interface Served extends Work {
  /** When it got a connection; undefined if it never did. */
  startedAt: number | undefined;
  doneAt: number;
  status: Status;
}

export interface Plan {
  pods: number;
  /** Connections (or workers) per pod. */
  pool: number;
  /** Requests that may wait for one, per pod. */
  maxWaiting: number;
  /** How long a request waits before it gives up. */
  waitMs: number;
  cores: number;
  /** Extra work per runnable request beyond the number of cores, as a share. */
  contention: number;
  /** Nothing makes progress in this window. */
  freeze?: { from: number; to: number };
  /** A running request is cancelled after this long. */
  statementMs?: number;
}

export interface Replay {
  /** In order of arrival. */
  served: Served[];
  /** Average number of busy cores in each second of the replay. */
  busyCores: number[];
}

/** A binary heap that returns the smallest key first, and equal keys in insertion order. */
class Agenda<T> {
  private items: { key: number; order: number; value: T }[] = [];
  private order = 0;

  get next(): { key: number; value: T } | undefined {
    return this.items[0];
  }

  push(key: number, value: T) {
    this.items.push({ key, order: (this.order += 1), value });
    let child = this.items.length - 1;
    while (child > 0) {
      const parent = (child - 1) >> 1;
      if (!this.before(child, parent)) break;
      this.swap(child, parent);
      child = parent;
    }
  }

  pop(): T | undefined {
    const top = this.items[0];
    const last = this.items.pop();
    if (!top || !last || this.items.length === 0) return top?.value;
    this.items[0] = last;
    let parent = 0;
    for (;;) {
      const left = 2 * parent + 1;
      let least = parent;
      if (left < this.items.length && this.before(left, least)) least = left;
      if (left + 1 < this.items.length && this.before(left + 1, least)) least = left + 1;
      if (least === parent) return top.value;
      this.swap(parent, least);
      parent = least;
    }
  }

  private before(a: number, b: number): boolean {
    const left = this.items[a] as { key: number; order: number };
    const right = this.items[b] as { key: number; order: number };
    return left.key < right.key || (left.key === right.key && left.order < right.order);
  }

  private swap(a: number, b: number) {
    const held = this.items[a] as { key: number; order: number; value: T };
    this.items[a] = this.items[b] as { key: number; order: number; value: T };
    this.items[b] = held;
  }
}

interface Live {
  work: Work;
  startedAt: number | undefined;
  phase: 'waiting' | 'io' | 'cpu' | 'done';
}

/**
 * Replays the arrivals against the plan. `onDone` lets a client react to an
 * answer by sending its next request, which is what a closed load test does.
 */
export function replay(plan: Plan, arrivals: Work[], onDone?: (served: Served) => Work | undefined): Replay {
  /** The given requests in order of arrival. Requests that `onDone` adds later go through the agenda; on a tie the given ones go first. */
  const schedule = [...arrivals].sort((a, b) => a.at - b.at);
  let scheduleHead = 0;
  const followUps = new Agenda<Work>();
  const io = new Agenda<Live>();
  /** Runnable requests, keyed by the point on the virtual clock at which they have had enough CPU. */
  const cpu = new Agenda<Live>();
  const pods = Array.from({ length: plan.pods }, () => ({ free: plan.pool, waiting: [] as Live[], head: 0 }));
  /** Started requests in order; with one common timeout the first one is always due first. */
  const statements: Live[] = [];
  let statementHead = 0;
  const served: Served[] = [];
  const busy: number[] = [];
  let now = 0;
  let virtual = 0;
  let runnable = 0;

  const frozen = () => plan.freeze !== undefined && now >= plan.freeze.from && now < plan.freeze.to;
  const speed = () => (frozen() ? 0 : Math.min(1, plan.cores / Math.max(1, runnable)) / (1 + plan.contention * Math.max(0, runnable - plan.cores)));

  const advance = (to: number) => {
    const rate = speed();
    virtual += (to - now) * rate;
    const cores = rate === 0 ? 0 : Math.min(runnable, plan.cores);
    while (now < to) {
      const second = Math.floor(now / 1_000);
      const until = Math.min(to, (second + 1) * 1_000);
      busy[second] = (busy[second] ?? 0) + (cores * (until - now)) / 1_000;
      now = until;
    }
  };

  const finish = (live: Live, status: Status) => {
    if (live.phase === 'cpu') runnable -= 1;
    const held = live.startedAt !== undefined;
    live.phase = 'done';
    const result: Served = { ...live.work, startedAt: live.startedAt, doneAt: now, status };
    served.push(result);
    const next = onDone?.(result);
    if (next) followUps.push(next.at, next);
    if (held) release(live.work.pod);
  };

  const start = (live: Live) => {
    live.startedAt = now;
    live.phase = 'io';
    io.push(now + live.work.ioMs, live);
    if (plan.statementMs !== undefined) statements.push(live);
  };

  const release = (index: number) => {
    const pod = pods[index];
    if (!pod) return;
    const waiter = pod.waiting[pod.head];
    if (waiter) {
      pod.head += 1;
      start(waiter);
    } else pod.free += 1;
  };

  const arrive = (work: Work) => {
    const pod = pods[work.pod];
    if (!pod) return;
    const live: Live = { work, startedAt: undefined, phase: 'waiting' };
    if (pod.free > 0) {
      pod.free -= 1;
      start(live);
    } else if (pod.waiting.length - pod.head < plan.maxWaiting) pod.waiting.push(live);
    else finish(live, 'rejected');
  };

  for (;;) {
    while (cpu.next?.value.phase === 'done') cpu.pop();
    while (io.next?.value.phase === 'done') io.pop();
    while (statements[statementHead]?.phase === 'done') statementHead += 1;

    // Pick the earliest event. On a tie the first one below wins, so the comparisons are strict.
    // A load test replays hundreds of thousands of requests, so this loop allocates nothing.
    let at = Infinity;
    let event: 'answer' | 'read' | 'arrival' | 'wait-over' | 'statement-over' | undefined;

    const ready = cpu.next;
    const rate = speed();
    if (ready && rate > 0) {
      const time = Math.max(now, now + (ready.key - virtual) / rate);
      if (time < at) {
        at = time;
        event = 'answer';
      }
    }
    const read = io.next;
    if (read) {
      const time = Math.max(now, read.key);
      if (time < at) {
        at = time;
        event = 'read';
      }
    }
    const scheduled = schedule[scheduleHead];
    const followUp = followUps.next;
    const fromSchedule = scheduled !== undefined && (!followUp || scheduled.at <= followUp.key);
    const arrival = fromSchedule ? scheduled : followUp?.value;
    if (arrival) {
      const time = Math.max(now, arrival.at);
      if (time < at) {
        at = time;
        event = 'arrival';
      }
    }
    let impatient: (typeof pods)[number] | undefined;
    for (const pod of pods) {
      const first = pod.waiting[pod.head];
      if (!first) continue;
      const time = Math.max(now, first.work.at + plan.waitMs);
      if (time < at) {
        at = time;
        event = 'wait-over';
        impatient = pod;
      }
    }
    const statement = statements[statementHead];
    if (statement && plan.statementMs !== undefined) {
      const time = Math.max(now, (statement.startedAt ?? 0) + plan.statementMs);
      if (time < at) {
        at = time;
        event = 'statement-over';
      }
    }

    // The freeze changes the speed of everything, so its edges are events too, even when every client is stuck waiting.
    const edge = plan.freeze ? [plan.freeze.from, plan.freeze.to].find((time) => time > now && time < at) : undefined;
    if (edge !== undefined && (event || runnable > 0)) {
      advance(edge);
      continue;
    }
    if (!event) break;
    advance(at);
    if (event === 'answer' && ready) {
      cpu.pop();
      virtual = Math.max(virtual, ready.key);
      finish(ready.value, 'ok');
    } else if (event === 'read' && read) {
      io.pop();
      read.value.phase = 'cpu';
      runnable += 1;
      cpu.push(virtual + read.value.work.cpuMs, read.value);
    } else if (event === 'arrival' && arrival) {
      if (fromSchedule) scheduleHead += 1;
      else followUps.pop();
      arrive(arrival);
    } else if (event === 'wait-over' && impatient) {
      const first = impatient.waiting[impatient.head] as Live;
      impatient.head += 1;
      finish(first, 'timeout');
    } else if (event === 'statement-over' && statement) finish(statement, 'cancelled');
  }

  return { served: served.sort((a, b) => a.at - b.at || a.id - b.id), busyCores: Array.from(busy, (value) => value ?? 0) };
}

// --- Traffic -------------------------------------------------------------------------------

/** A draw from an exponential distribution: mostly short, now and then long. */
export function exponential(mean: number, random: () => number): number {
  return -mean * Math.log(1 - random());
}

/** Arrival times of independent users: random gaps with the given average rate per second. */
export function arrivalTimes(rate: number, from: number, to: number, random: () => number): number[] {
  const times: number[] = [];
  for (let at = from + exponential(1_000 / rate, random); at < to; at += exponential(1_000 / rate, random)) times.push(at);
  return times;
}

// --- Reading the results -------------------------------------------------------------------

export const latency = (served: Served): number => served.doneAt - served.at;

/** The smallest value that at least a share `q` of all values do not exceed (nearest rank). */
export function percentile(values: readonly number[], q: number): number {
  const sorted = Float64Array.from(values).sort();
  return sorted[Math.max(0, Math.ceil(q * sorted.length) - 1)] ?? 0;
}

export function average(values: readonly number[]): number {
  return values.length === 0 ? 0 : values.reduce((sum, value) => sum + value, 0) / values.length;
}

/** What is inside the service at one moment. */
export function countAt(served: readonly Served[], t: number): { waiting: number; running: number } {
  let waiting = 0;
  let running = 0;
  for (const item of served) {
    if (item.at > t || item.doneAt <= t) continue;
    if (item.startedAt !== undefined && item.startedAt <= t) running += 1;
    else waiting += 1;
  }
  return { waiting, running };
}

/** The number of requests inside the service, counted every `everyMs` and averaged. */
export function averageInside(served: readonly Served[], until: number, everyMs: number): number {
  const arrivals = Float64Array.from(served, (item) => item.at).sort();
  const departures = Float64Array.from(served, (item) => item.doneAt).sort();
  let arrived = 0;
  let left = 0;
  let sum = 0;
  let samples = 0;
  for (let t = everyMs / 2; t < until; t += everyMs) {
    while ((arrivals[arrived] ?? Infinity) <= t) arrived += 1;
    while ((departures[left] ?? Infinity) <= t) left += 1;
    sum += arrived - left;
    samples += 1;
  }
  return samples === 0 ? 0 : sum / samples;
}

/**
 * Erlang C: the chance that a request has to wait when requests arrive at
 * random, service times are exponential and `servers` workers share one queue.
 * Used to check the replay and the table in the lesson, never to run a replay.
 */
export function erlangC(servers: number, utilisation: number): number {
  const load = servers * utilisation;
  let term = 1;
  let sum = 1;
  for (let k = 1; k < servers; k += 1) {
    term *= load / k;
    sum += term;
  }
  const last = (term * load) / servers / (1 - utilisation);
  return last / (sum + last);
}
