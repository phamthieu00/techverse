import { random, type Random } from '../../../bench';
import { backoff, bucket, costOf, take, type Bucket } from '../math';
import { createQueue } from '../queue';
import { DAY, ERROR_SHARE, MODELS, ordersOf, SERVICES, TOKENS_PER_MINUTE, troubleAt, type DayId, type ModelId, type Order, type ServiceId } from './world';

/**
 * One day of work on its way through queue, client library, gateway and provider.
 * Each layer has its own timeout and its own retries, and none of them knows about the others.
 */

export interface Config {
  /** Seconds the gateway waits for a complete answer, on every route. */
  timeout: number;
  /** An exception for the contract reader; 0 means none. */
  contractTimeout: number;
  gatewayRetries: number;
  sdkRetries: number;
  /** How often the queue hands out a contract before it gives up. */
  deliveries: number;
  /** How a route returns to the main provider after it has moved to the spare one. */
  back: 'by-hand' | 'probe';
  contractModel: 'large' | 'small';
  maxSteps: number;
  /** Dollars per day after which the gateway refuses everything; 0 means none. */
  cap: number;
}

export const YESTERDAY: Config = { timeout: 45, contractTimeout: 0, gatewayRetries: 2, sdkRetries: 2, deliveries: 3, back: 'by-hand', contractModel: 'large', maxSteps: 12, cap: 0 };
export const TODAY: Config = { ...YESTERDAY, timeout: 8 };

/**
 * `given-up`: the gateway stopped waiting, the provider finished and billed the answer.
 * `silent`: the provider never answered, and nothing was billed.
 */
export type Status = 'ok' | 'given-up' | 'silent' | 'error' | 'limited' | 'refused';

/** One request to a provider. */
export interface Call {
  step: number;
  delivery: number;
  sdk: number;
  gate: number;
  model: ModelId;
  at: number;
  /** When the gateway had its answer or stopped waiting. */
  end: number;
  /** When the provider was finished. */
  finished: number;
  status: Status;
  input: number;
  cached: number;
  output: number;
  cost: number;
}

export interface Job {
  id: number;
  service: ServiceId;
  at: number;
  end: number;
  steps: number;
  calls: Call[];
  /** `steps`: the agent was stopped by its own limit. */
  result: 'done' | 'steps' | Exclude<Status, 'ok'>;
}

export interface Day {
  id: DayId;
  config: Config;
  jobs: Job[];
  /** Times at which each service worked on the spare provider. */
  away: Record<ServiceId, { from: number; to: number }[]>;
}

const REDELIVERY = 300;
/** So many requests in a row have to fail before a route moves to the spare provider. */
const TRIP = 5;
const PROBE_EVERY = 60;

/** Waits until the yielded moment. */
type Flow<T> = Generator<number, T, number>;

interface Route {
  failures: number;
  away: boolean;
  nextProbe: number;
}

export function runDay(id: DayId, config: Config): Day {
  const queue = createQueue();
  const day: Day = { id, config, jobs: [], away: { chat: [], contracts: [], refunds: [] } };
  const routes: Record<ServiceId, Route> = { chat: { failures: 0, away: false, nextProbe: 0 }, contracts: { failures: 0, away: false, nextProbe: 0 }, refunds: { failures: 0, away: false, nextProbe: 0 } };
  let limit: Bucket = bucket(TOKENS_PER_MINUTE);
  let spent = 0;

  /** The gateway talks to a provider once. */
  function* call(job: Job, place: Pick<Call, 'step' | 'delivery' | 'sdk' | 'gate'>, model: ModelId, order: Order, now: number, source: Random): Flow<Status> {
    const main = model !== 'spare-large';
    const input = order.input + place.step * 1_500;
    const cached = place.step > 0 ? input - 1_500 : 0;
    const output = order.outputs[place.step];
    const timeout = job.service === 'contracts' && config.contractTimeout > 0 ? config.contractTimeout : config.timeout;
    const trouble = main ? troubleAt(id, now) : undefined;
    const { price, start, reading, writing } = MODELS[model];
    const needs = (start + (input - cached) / reading + output / writing) * (trouble?.factor ?? 1);

    let status: Status = 'ok';
    let end = now + needs;
    const failed = source.next() < ERROR_SHARE;
    if (config.cap > 0 && spent >= config.cap) [status, end] = ['refused', now];
    else if (trouble?.kind === 'hang') [status, end] = ['silent', now + timeout];
    else if (failed) [status, end] = ['error', now + 0.3];
    else {
      const asked = main ? take(limit, input - cached + output, now) : { bucket: limit, ok: true };
      limit = asked.bucket;
      if (!asked.ok) [status, end] = ['limited', now + 0.1];
      else if (needs > timeout) [status, end] = ['given-up', now + timeout];
    }
    const billed = status === 'ok' || status === 'given-up';
    const cost = billed ? costOf(price, { input, cached, output }) : 0;
    spent += cost;
    job.calls.push({ ...place, model, at: now, end, finished: billed ? now + needs : end, status, input, cached, output: billed ? output : 0, cost });
    yield end;
    return status;
  }

  /** One request at the gateway: the main route with its retries, then the spare one if there is one. */
  function* gateway(job: Job, place: Pick<Call, 'step' | 'delivery' | 'sdk'>, order: Order, from: number, source: Random): Flow<Status> {
    const route = routes[job.service];
    const main: ModelId = job.service === 'chat' || (job.service === 'contracts' && config.contractModel === 'small') ? 'main-small' : 'main-large';
    let now = from;
    let status: Status = 'ok';
    const probing = route.away && config.back === 'probe' && now >= route.nextProbe;
    if (probing) route.nextProbe = now + PROBE_EVERY;
    if (!route.away || probing) {
      const attempts = probing ? 1 : config.gatewayRetries + 1;
      for (let gate = 1; gate <= attempts; gate++) {
        status = yield* call(job, { ...place, gate }, main, order, now, source);
        now = job.calls[job.calls.length - 1].end;
        if (status === 'ok' || status === 'refused') break;
        if (gate < attempts) now = yield now + backoff(gate - 1, source.next());
      }
      if (status === 'refused') return status;
      if (status === 'ok') {
        route.failures = 0;
        if (route.away) {
          route.away = false;
          day.away[job.service][day.away[job.service].length - 1].to = now;
        }
        return status;
      }
      route.failures++;
      if (SERVICES[job.service].spare && !route.away && route.failures >= TRIP) {
        route.away = true;
        route.nextProbe = now + PROBE_EVERY;
        day.away[job.service].push({ from: now, to: DAY });
      }
    }
    if (!SERVICES[job.service].spare) return status;
    return yield* call(job, { ...place, gate: 0 }, 'spare-large', order, now, source);
  }

  /** The client library in front of the gateway tries again as well. */
  function* library(job: Job, place: Pick<Call, 'step' | 'delivery'>, order: Order, from: number, source: Random): Flow<Status> {
    let now = from;
    for (let sdk = 1; ; sdk++) {
      const status = yield* gateway(job, { ...place, sdk }, order, now, source);
      if (status === 'ok' || status === 'refused' || sdk > config.sdkRetries) return status;
      now = yield job.calls[job.calls.length - 1].end + backoff(sdk - 1, source.next());
    }
  }

  function* work(order: Order): Flow<void> {
    const source = random(90_000 + order.id * 7 + { yesterday: 0, today: 1, tomorrow: 2 }[id]);
    const job: Job = { id: order.id, service: order.service, at: order.at, end: order.at, steps: order.outputs.length, calls: [], result: 'done' };
    day.jobs.push(job);
    let now = order.at;
    const deliveries = order.service === 'contracts' ? config.deliveries : 1;
    for (let step = 0; step < order.outputs.length && job.result === 'done'; step++) {
      if (order.service === 'refunds' && step >= config.maxSteps) {
        job.result = 'steps';
        break;
      }
      for (let delivery = 1; delivery <= deliveries; delivery++) {
        const status = yield* library(job, { step, delivery }, order, now, source);
        now = job.calls[job.calls.length - 1].end;
        job.end = now;
        job.result = status === 'ok' ? 'done' : status;
        if (status === 'ok') break;
        if (delivery < deliveries) now = yield now + REDELIVERY;
      }
    }
  }

  const go = (flow: Flow<void>, now: number) => {
    const next = flow.next(now);
    if (!next.done) queue.add(next.value, (then) => go(flow, then));
  };
  for (const order of ordersOf(id)) queue.add(order.at, (now) => go(work(order), now));
  queue.runTo(Infinity);
  return day;
}
