import { L, type LocalizedText } from '@techverse/i18n';

/**
 * Lambda behind a queue, small enough to follow by hand:
 *
 *   - memory buys CPU, one full vCPU at 1,769 MB, and one thread cannot use more;
 *   - a batch that fails, times out or outlives the visibility timeout is
 *     delivered again, with everything in it, unless the function reports
 *     which messages failed;
 *   - a message that was received too often moves to the dead-letter queue;
 *   - every environment that runs at the same time holds a database connection.
 *
 * Prices are eu-west-1 list prices for arm64 at the time of writing, without
 * the free tier. Durations, orders and the start at full concurrency are
 * chosen for the exercises: a real event source starts with five batches and
 * adds more every minute.
 */

export const FULL_CPU_MB = 1769;
export const PRICES = { gbSecond: 0.0000133334, requestsPerMillion: 0.2, httpApiPerMillion: 1.11, httpApiPerMillionAfter: 1, restApiPerMillion: 3.5, sqsPerMillion: 0.4 } as const;
/** Request volume a month at which HTTP APIs get cheaper. */
const HTTP_API_TIER = 300;

/** Seconds of work for one order: waiting for others, and computing on one full vCPU. */
export interface Work {
  wait: number;
  cpu: number;
}

export const ORDER_WORK: Work = { wait: 0.4, cpu: 0.25 };

export const secondsPerOrder = (memoryMb: number, work: Work = ORDER_WORK) => work.wait + work.cpu / Math.min(1, memoryMb / FULL_CPU_MB);

export const computeCost = (memoryMb: number, seconds: number) => (memoryMb / 1024) * seconds * PRICES.gbSecond;

/** Monthly cost of an HTTP API in front of a function, for a volume in millions of requests. */
export function monthlyApiCost(millions: number, memoryMb: number, seconds: number): { api: number; requests: number; compute: number; total: number } {
  const api = Math.min(millions, HTTP_API_TIER) * PRICES.httpApiPerMillion + Math.max(0, millions - HTTP_API_TIER) * PRICES.httpApiPerMillionAfter;
  const requests = millions * PRICES.requestsPerMillion;
  const compute = millions * 1_000_000 * computeCost(memoryMb, seconds);
  return { api, requests, compute, total: api + requests + compute };
}

// --- A queue and its function -----------------------------------------------------------------------

export interface QueueSetup {
  messages: number;
  /** Message numbers that make the handler throw, every time. */
  poison: number[];
  secondsPerMessage: number;
  batchSize: number;
  concurrency: number;
  functionTimeout: number;
  visibility: number;
  /** ReportBatchItemFailures, and a handler that returns the failed IDs. */
  partial: boolean;
  /** `maxReceiveCount` of the redrive policy. */
  maxReceives: number;
  /** Connections the database has left. An environment that gets none fails at once. */
  connections: number;
}

export interface QueueResult {
  /** How often each message had its effect. */
  effects: number[];
  repeated: number;
  /** Messages in the dead-letter queue, and when the last one arrived there. */
  dead: number[];
  deadAt: number;
  /** When the last message that can succeed left the queue, or undefined if some never did. */
  drainedAt?: number;
  peak: number;
  timeouts: number;
  invocations: number;
  busySeconds: number;
}

/** Nothing in the exercises needs longer than two hours; what is still queued then is stuck. */
const HORIZON = 7200;

interface Message {
  visibleAt: number;
  receives: number;
  deletedAt: number;
}

interface Batch {
  /** Seconds the invocation runs. */
  runs: number;
  /** Seconds after the start at which each message has its effect; absent if it never does. */
  done: (number | undefined)[];
  /** Positions in the batch that are deleted from the queue when the invocation ends. */
  deleted: number[];
  timedOut: boolean;
}

/** One invocation: what it finishes, and which messages the queue may forget. */
export function invoke(setup: QueueSetup, ids: number[], connected: boolean): Batch {
  if (!connected) return { runs: 1, done: ids.map(() => undefined), deleted: [], timedOut: false };
  const done: (number | undefined)[] = [];
  const failed = new Set<number>();
  let clock = 0;
  for (const [position, id] of ids.entries()) {
    clock += setup.secondsPerMessage;
    // Lambda stops the environment. No response, so nothing in the batch counts as done.
    if (clock > setup.functionTimeout) return { runs: setup.functionTimeout, done, deleted: [], timedOut: true };
    if (!setup.poison.includes(id)) {
      done[position] = clock;
      continue;
    }
    failed.add(position);
    if (!setup.partial) return { runs: clock, done, deleted: [], timedOut: false };
  }
  return { runs: clock, done, deleted: ids.map((_, position) => position).filter((position) => !failed.has(position)), timedOut: false };
}

export function runQueue(setup: QueueSetup): QueueResult {
  const queue: Message[] = Array.from({ length: setup.messages }, () => ({ visibleAt: 0, receives: 0, deletedAt: Number.POSITIVE_INFINITY }));
  const effects = queue.map(() => 0);
  const dead: number[] = [];
  const result: QueueResult = { effects, repeated: 0, dead, deadAt: 0, peak: 0, timeouts: 0, invocations: 0, busySeconds: 0 };
  const freeAt: number[] = Array.from({ length: setup.concurrency }, () => 0);

  for (;;) {
    const worker = freeAt.indexOf(Math.min(...freeAt));
    const now = freeAt[worker] ?? HORIZON;
    if (now >= HORIZON) break;
    const open = queue.flatMap((message, id) => (message.deletedAt > now ? [{ id, message }] : []));
    if (open.length === 0) break;
    const batch: number[] = [];
    for (const { id, message } of open) {
      if (message.visibleAt > now || batch.length === setup.batchSize) continue;
      if (message.receives >= setup.maxReceives) {
        message.deletedAt = now;
        dead.push(id);
        result.deadAt = now;
        continue;
      }
      message.receives += 1;
      message.visibleAt = now + setup.visibility;
      batch.push(id);
    }
    if (batch.length === 0) {
      const next = Math.min(...open.filter(({ message }) => message.visibleAt > now).map(({ message }) => message.visibleAt));
      freeAt[worker] = Number.isFinite(next) ? next : HORIZON;
      continue;
    }
    const busy = freeAt.filter((until) => until > now).length + 1;
    const connected = busy <= setup.connections;
    result.peak = Math.max(result.peak, busy);
    const run = invoke(setup, batch, connected);
    batch.forEach((id, position) => {
      if (run.done[position] !== undefined) effects[id] = (effects[id] ?? 0) + 1;
    });
    for (const position of run.deleted) {
      const message = queue[batch[position] ?? -1];
      if (message) message.deletedAt = Math.min(message.deletedAt, now + run.runs);
    }
    result.invocations += 1;
    result.busySeconds += run.runs;
    result.timeouts += run.timedOut ? 1 : 0;
    freeAt[worker] = now + run.runs;
  }

  result.repeated = effects.filter((count) => count > 1).length;
  const healthy = queue.filter((_, id) => !setup.poison.includes(id));
  if (healthy.every((message) => Number.isFinite(message.deletedAt))) result.drainedAt = Math.max(...healthy.map((message) => message.deletedAt));
  return result;
}

/** Good orders that ended in the dead-letter queue. */
export const strandedOrders = (setup: QueueSetup, result: QueueResult) => result.dead.filter((id) => !setup.poison.includes(id)).length;

export const count = (value: number): LocalizedText => {
  const text = Math.round(value).toLocaleString('en-US');
  return L(text, text.replaceAll(',', '.'));
};

export const FUNCTION = 'charge-orders';
export const QUEUE = 'orders-to-charge';
