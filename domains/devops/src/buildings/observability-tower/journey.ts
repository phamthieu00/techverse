import { table } from '../cluster-harbor/kube';
import { hex } from '../terraform-hall/terraform';
import { roll } from './story';

/**
 * One checkout as spans: the API answers, a relay publishes the order from
 * the outbox table, and a worker makes the invoice some seconds later. Then
 * the Collectors that decide which traces are kept. Behaviour of
 * `tail_sampling` as documented for collector-contrib v0.167.0.
 *
 * Simplified: spans arrive when they end, traffic is even, the hash of the
 * probabilistic policy is `roll`, and a Collector that runs out of room loses
 * every trace, because each one is evicted before its decision.
 */

/** What travels with the message: nothing, the relay's own context, or the one stored with the order. */
export type Carry = 'none' | 'relay' | 'row';

export interface Span {
  request: number;
  traceId: string;
  spanId: string;
  parentId?: string;
  service: 'checkout-api' | 'outbox-relay' | 'invoice-worker' | 'pdf-service';
  name: string;
  /** Seconds since the request arrived. */
  start: number;
  duration: number;
  error: boolean;
}

/** Requests per second of the whole shop, and how many of them the model follows. */
export const RATE = 600;
export const REQUESTS = 4000;
export const COLLECTORS = 3;
export const NUM_TRACES = 50_000;
export const SLOW_S = 2;
const BATCH = 20;

export type Fate = 'ok' | 'slow' | 'card' | 'pdf';
export function fateOf(request: number): Fate {
  const dice = roll(`fate-${request}`);
  if (dice < 0.003) return 'card';
  if (dice < 0.008) return 'pdf';
  return dice < 0.016 ? 'slow' : 'ok';
}
export const failed = (request: number) => ['card', 'pdf'].includes(fateOf(request));

export const traceIdOf = (request: number) => hex(`checkout-${request}`, 32);
const spanIdOf = (request: number, name: string) => hex(`${request}:${name}`, 16);
/** How long the message waits: most orders a few seconds, some three quarters of a minute. */
const queueTime = (request: number) => Math.round((1 + 44 * roll(`queue-${request}`) ** 3) * 10) / 10;

export function spansOf(request: number, carry: Carry): Span[] {
  const fate = fateOf(request);
  const own = traceIdOf(request);
  const id = (name: string) => spanIdOf(request, name);
  const answer = fate === 'slow' ? 3.4 : 0.18;
  const spans: Span[] = [{ request, traceId: own, spanId: id('checkout'), service: 'checkout-api', name: 'POST /checkout', start: 0, duration: answer, error: fate === 'card' }];
  if (fate === 'card') return spans;
  spans.push({ request, traceId: own, spanId: id('insert'), parentId: id('checkout'), service: 'checkout-api', name: 'INSERT orders', start: answer - 0.03, duration: 0.02, error: false });
  // The relay's loop has a trace of its own, shared by all orders of one poll.
  const poll = Math.floor(request / BATCH);
  const sent = answer + 0.4;
  const send = carry === 'row' ? { traceId: own, parentId: id('checkout') } : { traceId: hex(`poll-${poll}`, 32), parentId: hex(`poll-span-${poll}`, 16) };
  spans.push({ request, ...send, spanId: id('send'), service: 'outbox-relay', name: 'send orders', start: sent, duration: 0.01, error: false });
  const worker = carry === 'none' ? { traceId: hex(`worker-${request}`, 32) } : { traceId: send.traceId, parentId: id('send') };
  const from = sent + queueTime(request);
  const bad = fate === 'pdf';
  spans.push({ request, ...worker, spanId: id('process'), service: 'invoice-worker', name: 'process orders', start: from, duration: 0.6, error: bad });
  spans.push({ request, traceId: worker.traceId, spanId: id('render'), parentId: id('process'), service: 'invoice-worker', name: 'POST /render', start: from + 0.05, duration: 0.5, error: bad });
  spans.push({ request, traceId: worker.traceId, spanId: id('pdf'), parentId: id('render'), service: 'pdf-service', name: 'POST /render', start: from + 0.06, duration: 0.48, error: bad });
  return spans;
}

export const traceparent = (span: Pick<Span, 'traceId' | 'spanId'>) => `00-${span.traceId}-${span.spanId}-01`;

// --- Sampling ------------------------------------------------------------------------------------

export interface Sampler {
  kind: 'head' | 'tail';
  /** The share of ordinary traces, 0 to 1. For head sampling: of all traces. */
  share: number;
  /** Tail only: does a Collector get all spans of a trace, or whatever arrives? */
  routing: 'any' | 'trace';
  /** `decision_wait` in seconds. */
  wait: number;
}

/** Which Collector a span is sent to. */
export function collectorOf(span: Span, routing: Sampler['routing']): number {
  return Math.floor(roll(routing === 'trace' ? `ring-${span.traceId}` : `pod-${span.service}-${span.request}`) * COLLECTORS);
}

export interface Fragment {
  collector: number;
  traceId: string;
  spans: Span[];
  /** Spans that had arrived when the decision was made. */
  seen: Span[];
  reason: 'error' | 'slow' | 'share' | 'not sampled' | 'evicted';
}

/** Groups spans as the Collectors see them and decides on each group. */
export function judge(spans: Span[], sampler: Sampler, newTracesPerSecond = 0): Fragment[] {
  const groups = new Map<string, Fragment>();
  for (const span of spans) {
    const collector = collectorOf(span, sampler.routing);
    const key = `${collector}/${span.traceId}`;
    const group = groups.get(key) ?? { collector, traceId: span.traceId, spans: [], seen: [], reason: 'not sampled' };
    group.spans.push(span);
    groups.set(key, group);
  }
  const evicted = newTracesPerSecond * sampler.wait > NUM_TRACES;
  for (const group of groups.values()) {
    const arrival = (span: Span) => span.start + span.duration;
    const first = Math.min(...group.spans.map(arrival));
    group.seen = group.spans.filter((span) => arrival(span) <= first + sampler.wait);
    const length = Math.max(...group.seen.map(arrival)) - Math.min(...group.seen.map((span) => span.start));
    if (evicted) group.reason = 'evicted';
    else if (group.seen.some((span) => span.error)) group.reason = 'error';
    // A duration policy on the whole trace would count the time in the queue, so the rule looks at single spans.
    else if (length > SLOW_S && group.seen.some((span) => span.duration > SLOW_S)) group.reason = 'slow';
    else if (roll(`share-${group.traceId}`) < sampler.share) group.reason = 'share';
  }
  return [...groups.values()];
}

const kept = (fragment: Fragment) => fragment.reason !== 'not sampled' && fragment.reason !== 'evicted';

export interface Day {
  spans: number;
  stored: number;
  failed: number;
  /** Failed requests whose spans are all there, under one trace id. */
  explained: number;
  /** Traces one Collector has to hold while it waits. */
  waiting: number;
}

export function runDay(carry: Carry, sampler: Sampler): Day {
  const requests = Array.from({ length: REQUESTS }, (_, index) => spansOf(index, carry));
  const all = requests.flat();
  let store: Set<Span>;
  let waiting = 0;
  if (sampler.kind === 'head') store = new Set(all.filter((span) => roll(`share-${span.traceId}`) < sampler.share));
  else {
    const perSecond = (judge(all, sampler).length / REQUESTS) * (RATE / COLLECTORS);
    waiting = Math.round(perSecond * sampler.wait);
    store = new Set(judge(all, sampler, perSecond).filter(kept).flatMap((fragment) => fragment.spans));
  }
  const bad = requests.filter((_, index) => failed(index));
  return {
    spans: all.length,
    stored: store.size,
    failed: bad.length,
    explained: bad.filter((spans) => spans.every((span) => store.has(span) && span.traceId === spans[0]?.traceId)).length,
    waiting,
  };
}

/** The first request that failed while the invoice was made. */
export const LOST_INVOICE = Array.from({ length: REQUESTS }, (_, index) => index).find((index) => fateOf(index) === 'pdf' && queueTime(index) > 12) ?? 0;

// --- Showing a trace -----------------------------------------------------------------------------

/** The spans of one trace as an indented list, the way a trace viewer draws them. */
export function traceLines(spans: Span[], traceId: string): string[] {
  const mine = spans.filter((span) => span.traceId === traceId);
  const rows: string[][] = [['SPAN', 'SERVICE', 'START', 'DURATION', 'STATUS']];
  const walk = (span: Span, depth: number) => {
    rows.push([`${'  '.repeat(depth)}${span.name}`, span.service, `+${span.start.toFixed(2)}s`, `${Math.round(span.duration * 1000)}ms`, span.error ? 'ERROR' : 'OK']);
    for (const child of mine.filter((one) => one.parentId === span.spanId)) walk(child, depth + 1);
  };
  for (const root of mine.filter((span) => !mine.some((one) => one.spanId === span.parentId))) walk(root, 0);
  return table(rows);
}
