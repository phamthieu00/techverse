/**
 * Event-time windows, second by second. Each source partition has its own
 * watermark, the largest timestamp seen so far minus the bound. The operator
 * follows the smallest one, and a window is due when the watermark reaches
 * its end. That minimum is the whole story of an idle partition.
 */
export interface StreamEvent {
  id: number;
  partition: number;
  /** When it happened, in seconds. */
  eventTime: number;
  /** When it reached the stream, in seconds. */
  arrival: number;
}

export interface StreamOptions {
  size: number;
  /** How far the watermark stays behind the newest event of a partition. */
  bound: number;
  allowedLateness: number;
  /** A partition without records for longer than this no longer holds the watermark back. */
  idleAfter?: number;
  partitions: number;
  from: number;
  until: number;
  /** While the job is down nothing is processed; the records wait in the topic. */
  outage?: { from: number; to: number };
  /** The job is stopped and started from a savepoint, perhaps changed. State survives, watermarks do not. */
  restart?: { at: number; idleAfter?: number; partitions?: number };
  /** Windows by the clock of the machine instead of the time in the event. */
  processingTime?: boolean;
}

export interface Firing {
  start: number;
  end: number;
  count: number;
  at: number;
  /** A late event changed a result that had already been published. */
  update: boolean;
}

export interface StreamRun {
  firings: Firing[];
  /** Events whose window was already gone. */
  tooLate: StreamEvent[];
  watermark: number;
  partitionWatermarks: number[];
  /** Windows kept in state at the end, and the most at any time. */
  open: number;
  maxOpen: number;
}

export function runStream(events: readonly StreamEvent[], options: StreamOptions): StreamRun {
  const { size, bound, allowedLateness, partitions, from, until, outage, restart } = options;
  let { idleAfter } = options;
  const processedAt = (event: StreamEvent) => (outage && event.arrival >= outage.from && event.arrival < outage.to ? outage.to : event.arrival);
  const queue = events.map((event) => ({ event, at: processedAt(event) })).sort((a, b) => a.at - b.at || a.event.id - b.event.id);
  let newest: number[] = Array.from({ length: partitions }, () => -Infinity);
  let lastRecord: number[] = Array.from({ length: partitions }, () => from);
  const windows = new Map<number, { count: number; fired: boolean }>();
  const firings: Firing[] = [];
  const tooLate: StreamEvent[] = [];
  let watermark = -Infinity;
  let maxOpen = 0;
  let next = 0;
  for (let now = from; now <= until; now += 1) {
    if (outage && now >= outage.from && now < outage.to) continue;
    if (restart && now === restart.at) {
      newest = Array.from({ length: restart.partitions ?? partitions }, () => -Infinity);
      lastRecord = newest.map(() => now);
      watermark = -Infinity;
      idleAfter = restart.idleAfter ?? idleAfter;
    }
    while (next < queue.length && queue[next].at <= now) {
      const { event } = queue[next];
      next += 1;
      const time = options.processingTime ? now : event.eventTime;
      newest[event.partition] = Math.max(newest[event.partition], time);
      lastRecord[event.partition] = now;
      const start = Math.floor(time / size) * size;
      if (watermark >= start + size + allowedLateness) {
        tooLate.push(event);
        continue;
      }
      const window = windows.get(start) ?? { count: 0, fired: false };
      window.count += 1;
      windows.set(start, window);
      if (watermark >= start + size) {
        firings.push({ start, end: start + size, count: window.count, at: now, update: window.fired });
        window.fired = true;
      }
    }
    if (options.processingTime) watermark = now;
    else {
      const active = newest.filter((_, partition) => idleAfter === undefined || now - lastRecord[partition] <= idleAfter);
      if (active.length > 0) watermark = Math.max(watermark, Math.min(...active) - bound);
    }
    for (const [start, window] of [...windows].sort((a, b) => a[0] - b[0])) {
      const end = start + size;
      if (!window.fired && watermark >= end) {
        window.fired = true;
        firings.push({ start, end, count: window.count, at: now, update: false });
      }
      if (watermark >= end + allowedLateness) windows.delete(start);
    }
    maxOpen = Math.max(maxOpen, windows.size);
  }
  return { firings, tooLate, watermark, partitionWatermarks: newest.map((value) => value - bound), open: windows.size, maxOpen };
}

/** The windows of one event, for each kind of window. Sessions are built from the whole sorted list. */
export function slidingStarts(time: number, size: number, slide: number): number[] {
  const last = Math.floor(time / slide) * slide;
  return Array.from({ length: Math.ceil(size / slide) }, (_, index) => last - index * slide).filter((start) => start > time - size).reverse();
}

export function sessions(times: readonly number[], gap: number): { start: number; end: number; count: number }[] {
  const result: { start: number; end: number; count: number }[] = [];
  for (const time of [...times].sort((a, b) => a - b)) {
    const last = result.at(-1);
    if (last && time <= last.end) {
      last.end = time + gap;
      last.count += 1;
    } else result.push({ start: time, end: time + gap, count: 1 });
  }
  return result;
}

/** Seconds since midnight as a clock. */
export function clock(seconds: number): string {
  if (!Number.isFinite(seconds)) return '-';
  const part = (value: number) => String(Math.floor(value)).padStart(2, '0');
  return `${part((seconds / 3600) % 24)}:${part((seconds / 60) % 60)}:${part(seconds % 60)}`;
}
export const minute = (seconds: number) => clock(seconds).slice(0, 5);

/** A repeatable sequence of numbers from 0 to 1 (Lehmer generator). */
export function sequence(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state * 48_271) % 2_147_483_647;
    return state / 2_147_483_647;
  };
}

/** How long an event is on its way: most arrive within seconds, a few phones were offline. */
export function delayFor(value: number): number {
  if (value < 0.9) return 1 + Math.floor(value * 3);
  if (value < 0.98) return 3 + Math.floor((value - 0.9) * 70);
  if (value < 0.995) return 20 + Math.floor((value - 0.98) * 5400);
  return 300 + Math.floor((value - 0.995) * 60_000);
}
