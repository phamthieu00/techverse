import { random, type Random } from '../../../bench';
import { backoff, bucket, costOf, take, type Bucket } from '../math';
import { createQueue, type Queue } from '../queue';
import { active, askQuestion, CLIENTS, CLIENT_IDS, HICCUP, MODELS, MODEL_IDS, NIGHT, NIGHT_LENGTH, rateOf, similarity, SLOWDOWN, SPREAD, TOP_RATE, type ClientId, type Incident, type KindId, type ModelId, type Question } from './world';

/**
 * A gateway as a queue of events: requests arrive, attempts start, attempts end.
 * Every request brings its own random numbers, so two policies meet exactly the same night.
 */

export type Route = ModelId | 'cascade';
export type CacheKind = 'off' | 'exact' | 'semantic';
export type Fallback = 'none' | 'sibling' | 'twin' | 'small';

export interface Policy {
  routes: Record<KindId, Route>;
  cache: CacheKind;
  /** Least cosine similarity for a semantic hit. */
  threshold: number;
  /** Seconds without a first token before an attempt is given up. */
  timeout: number;
  retries: number;
  fallback: Fallback;
  breaker: boolean;
  /** Tokens per minute for each client; 0 means no limit. */
  limit: number;
}

/** One stay of a request at a model, for the picture and for the log. */
export interface Leg {
  model: ModelId;
  from: number;
  to: number;
  ok: boolean;
}

export type Outcome = 'answered' | 'cached' | 'failed' | 'left' | 'limited';

export interface Call {
  id: number;
  client: ClientId;
  kind: KindId;
  at: number;
  input: number;
  output: number;
  question?: Question;
  legs: Leg[];
  cost: number;
  outcome?: Outcome;
  /** Seconds from the request to the first token. */
  first?: number;
  /** When the last token was sent. */
  end?: number;
  /** Chance that the answer solves the task. */
  right: number;
}

export interface WrongHit {
  at: number;
  asked: Question;
  stored: Question;
  similarity: number;
}

interface Entry {
  question: Question;
  right: number;
}

export interface Breaker {
  failures: number;
  openUntil: number;
  probing: boolean;
}

/** What happened in one half minute. */
export interface Slice {
  at: number;
  cost: number;
  arrived: number;
  lost: number;
  firsts: number[];
}
export const SLICE = 30;

export interface Sim {
  now: number;
  /** In force from the next decision on: a request asks at every step. */
  policy: Policy;
  night: boolean;
  incidents: Incident[];
  calls: Call[];
  /** Requests on their way right now, or until a moment ago: what the picture shows. */
  moving: Set<Call>;
  wrongHits: WrongHit[];
  slices: Slice[];
  breakers: Record<ModelId, Breaker>;
  models: Record<ModelId, Bucket>;
  clients: Record<ClientId, Bucket | null>;
  store: Entry[];
  texts: Map<string, Entry>;
  streams: Record<ClientId, Random>;
  queue: Queue;
}

const STORE_SIZE = 500;
const CACHE_SECONDS = 0.05;
export const BREAKER_FAILURES = 5;
export const BREAKER_PAUSE = 30;
/** The check of a cascade reads the small model's answer: half a second, and as much as 300 output tokens of a small model. */
const CHECK_SECONDS = 0.5;
const CHECK_COST = 0.0006;
const CHECK_CATCHES = 0.6;
const CHECK_DOUBTS = 0.1;
/** What the check sends on is harder than the average, for the large model too. */
const HARDER = 0.92;

const byModel = <T,>(make: (id: ModelId) => T) => Object.fromEntries(MODEL_IDS.map((id) => [id, make(id)])) as Record<ModelId, T>;
const byClient = <T,>(make: (id: ClientId) => T) => Object.fromEntries(CLIENT_IDS.map((id) => [id, make(id)])) as Record<ClientId, T>;

export function createSim(night: boolean, policy: Policy): Sim {
  const sim: Sim = {
    now: 0,
    policy,
    night,
    incidents: night ? [...NIGHT] : [],
    calls: [],
    moving: new Set(),
    wrongHits: [],
    slices: [],
    breakers: byModel(() => ({ failures: 0, openUntil: 0, probing: false })),
    models: byModel((id) => bucket(MODELS[id].tokensPerMinute)),
    clients: byClient(() => null),
    store: [],
    texts: new Map(),
    streams: byClient((id) => random(1_000 + CLIENT_IDS.indexOf(id))),
    queue: createQueue(),
  };
  for (const client of CLIENT_IDS) schedule(sim, client, 0);
  return sim;
}

// --- Traffic --------------------------------------------------------------------------------

function sliceAt(sim: Sim, at: number): Slice {
  const index = Math.floor(at / SLICE);
  while (sim.slices.length <= index) sim.slices.push({ at: sim.slices.length * SLICE, cost: 0, arrived: 0, lost: 0, firsts: [] });
  return sim.slices[index];
}

function schedule(sim: Sim, client: ClientId, from: number): void {
  const stream = sim.streams[client];
  const top = TOP_RATE[client];
  const at = from - Math.log(1 - stream.next()) / top;
  if (sim.night && at >= NIGHT_LENGTH) return;
  const kept = stream.next();
  const seed = stream.int(2 ** 31);
  sim.queue.add(at, (now) => {
    schedule(sim, client, now);
    // Requests are drawn at the highest rate and thinned out, so an incident does not shift the others.
    if (kept * top < rateOf(client, sim.incidents, now)) arrive(sim, client, seed, now);
  });
}

function arrive(sim: Sim, client: ClientId, seed: number, now: number): void {
  const { kind, input, output } = CLIENTS[client];
  const draws = random(seed);
  const vary = (mean: number) => Math.round(mean * Math.exp(0.35 * draws.normal() - 0.06));
  const call: Call = { id: seed, client, kind, at: now, input: vary(input), output: vary(output), legs: [], cost: 0, right: 0 };
  if (kind === 'chat') call.question = askQuestion(draws, seed % 1_000_000);
  sim.calls.push(call);
  sim.moving.add(call);
  if (client !== 'sync') sliceAt(sim, now).arrived++;

  const { limit, cache, threshold, routes } = sim.policy;
  if (limit > 0) {
    const known = sim.clients[client];
    const taken = take(known?.capacity === limit ? known : { ...bucket(limit), at: now }, call.input + call.output, now);
    sim.clients[client] = taken.bucket;
    if (!taken.ok) return finish(sim, call, 'limited', now);
  }
  if (call.question && cache !== 'off') {
    const hit = lookUp(sim, call.question, cache, threshold);
    if (hit) {
      const { question, right } = hit.entry;
      const same = question.topic === call.question.topic && question.detail === call.question.detail;
      if (!same) sim.wrongHits.push({ at: now, asked: call.question, stored: question, similarity: hit.similarity });
      call.right = same ? right : 0;
      call.first = CACHE_SECONDS;
      return finish(sim, call, 'cached', now + CACHE_SECONDS);
    }
  }
  const route = routes[kind];
  if (route === 'cascade') runSmallFirst(sim, call, draws, now);
  else attempt(sim, call, draws, { model: route, tries: 0, spare: false }, now);
}

function lookUp(sim: Sim, question: Question, kind: CacheKind, threshold: number): { entry: Entry; similarity: number } | null {
  const same = sim.texts.get(question.text);
  if (same) return { entry: same, similarity: 1 };
  if (kind === 'exact') return null;
  let best: Entry | null = null;
  let most = threshold;
  for (const entry of sim.store) {
    const value = similarity(entry.question.vector, question.vector);
    if (value >= most) {
      most = value;
      best = entry;
    }
  }
  return best && { entry: best, similarity: most };
}

function remember(sim: Sim, question: Question, right: number): void {
  if (sim.texts.has(question.text)) return;
  const entry = { question, right };
  sim.store.push(entry);
  sim.texts.set(question.text, entry);
  if (sim.store.length > STORE_SIZE) {
    const oldest = sim.store.shift();
    if (oldest) sim.texts.delete(oldest.question.text);
  }
}

// --- Attempts -------------------------------------------------------------------------------

interface Step {
  model: ModelId;
  /** Attempts already made at this model. */
  tries: number;
  /** This is already the fallback. */
  spare: boolean;
  /** The small model has failed on it before. */
  hard?: boolean;
  /** Runs instead of the answer going to the client: the small model's part of a cascade. */
  then?: (now: number) => void;
}

interface Trial {
  ok: boolean;
  ends: number;
  first: number;
  cost: number;
  /** Whether a breaker takes notice. A full token bucket is no sign of a broken model. */
  counts: boolean;
}

/** What an attempt will do. Known to the simulation at once, to the gateway only when it happens. */
function trial(sim: Sim, call: Call, id: ModelId, draws: Random, now: number): Trial {
  const { timeout } = sim.policy;
  const model = MODELS[id];
  const hiccup = draws.next() < HICCUP;
  const noise = Math.exp(SPREAD * draws.normal());
  const room = take(sim.models[id], call.input + call.output, now);
  sim.models[id] = room.bucket;
  if (!room.ok) return { ok: false, ends: now + 0.1, first: 0, cost: 0, counts: false };
  const north = model.provider === 'north';
  if (north && active(sim.incidents, 'outage', now)) return { ok: false, ends: now + timeout, first: 0, cost: 0, counts: true };
  if (hiccup) return { ok: false, ends: now + 0.3, first: 0, cost: 0, counts: true };
  const first = (model.start + call.input / model.reading) * noise * (north && active(sim.incidents, 'slow', now) ? SLOWDOWN : 1);
  // The provider had begun to work, so the prompt is on the bill although nobody saw an answer.
  if (first > timeout) return { ok: false, ends: now + timeout, first, cost: costOf(model.price, { input: call.input, output: 0 }), counts: true };
  return { ok: true, ends: now + first + call.output / model.writing, first, cost: costOf(model.price, call), counts: true };
}

function attempt(sim: Sim, call: Call, draws: Random, step: Step, now: number): void {
  const { patience } = CLIENTS[call.client];
  if (now - call.at >= patience) return finish(sim, call, 'left', now);
  const { breaker, cache } = sim.policy;
  const guard = sim.breakers[step.model];
  if (breaker && (guard.openUntil > now || guard.probing)) return onward(sim, call, draws, { ...step, tries: Infinity }, now);
  // The pause is over: this one request goes ahead to see whether the model is back.
  if (breaker && guard.failures >= BREAKER_FAILURES) guard.probing = true;

  const result = trial(sim, call, step.model, draws, now);
  call.legs.push({ model: step.model, from: now, to: result.ends, ok: result.ok });
  pay(sim, call, result.cost, now);
  // A breaker learns of a success with the first token, and of a failure when the attempt ends.
  sim.queue.add(result.ok ? now + result.first : result.ends, (then) => {
    if (result.counts || guard.probing) report(guard, result.ok, then);
    if (!result.ok) return onward(sim, call, draws, { ...step, tries: step.tries + 1 }, then);
    if (step.then) return sim.queue.add(result.ends, step.then);
    call.first = then - call.at;
    call.right = MODELS[step.model].right[call.kind] * (step.hard ? HARDER : 1);
    if (call.first > patience) return finish(sim, call, 'left', then);
    finish(sim, call, 'answered', result.ends);
    const { question } = call;
    if (question && cache !== 'off') sim.queue.add(result.ends, () => remember(sim, question, call.right));
  });
}

function pay(sim: Sim, call: Call, cost: number, now: number): void {
  call.cost += cost;
  sliceAt(sim, now).cost += cost;
}

function report(guard: Breaker, ok: boolean, now: number): void {
  if (ok) {
    guard.failures = 0;
    guard.openUntil = 0;
  } else if (now >= guard.openUntil) {
    guard.failures++;
    if (guard.failures >= BREAKER_FAILURES) guard.openUntil = now + BREAKER_PAUSE;
  }
  guard.probing = false;
}

/** After a failure: again, somewhere else, or not at all. */
function onward(sim: Sim, call: Call, draws: Random, step: Step, now: number): void {
  const { retries, fallback } = sim.policy;
  if (step.tries <= retries) {
    return sim.queue.add(now + backoff(step.tries - 1, draws.next()), (then) => attempt(sim, call, draws, step, then));
  }
  const spare = step.spare ? null : spareFor(step.model, fallback);
  if (!spare) return finish(sim, call, 'failed', now);
  attempt(sim, call, draws, { ...step, model: spare, tries: 0, spare: true }, now);
}

export function spareFor(model: ModelId, fallback: Fallback): ModelId | null {
  const { provider, large } = MODELS[model];
  const other = provider === 'north' ? 'south' : 'north';
  switch (fallback) {
    case 'none':
      return null;
    case 'sibling':
      return `${provider}-${large ? 'small' : 'large'}`;
    case 'twin':
      return `${other}-${large ? 'large' : 'small'}`;
    case 'small':
      return `${other}-small`;
  }
}

/** Cascade: nothing is shown until the small answer is complete and checked. */
function runSmallFirst(sim: Sim, call: Call, draws: Random, now: number): void {
  const luck = draws.next();
  const verdict = draws.next();
  const solved = MODELS['north-small'].right[call.kind];
  const then = (written: number) => {
    pay(sim, call, CHECK_COST, written);
    const checked = written + CHECK_SECONDS;
    const passes = luck < solved ? verdict >= CHECK_DOUBTS : verdict >= CHECK_CATCHES;
    if (!passes) return sim.queue.add(checked, (later) => attempt(sim, call, draws, { model: 'north-large', tries: 0, spare: false, hard: true }, later));
    call.first = checked - call.at;
    // Among the answers that pass, this share is right.
    const good = solved * (1 - CHECK_DOUBTS);
    call.right = good / (good + (1 - solved) * (1 - CHECK_CATCHES));
    finish(sim, call, call.first > CLIENTS[call.client].patience ? 'left' : 'answered', checked);
    const { question } = call;
    if (question && sim.policy.cache !== 'off') sim.queue.add(checked, () => remember(sim, question, call.right));
  };
  attempt(sim, call, draws, { model: 'north-small', tries: 0, spare: false, then }, now);
}

function finish(sim: Sim, call: Call, outcome: Outcome, at: number): void {
  call.outcome = outcome;
  call.end = at;
  if (call.client === 'sync') return;
  const slice = sliceAt(sim, call.at);
  if (outcome !== 'answered' && outcome !== 'cached') slice.lost++;
  else if (call.kind === 'chat') slice.firsts.push(call.first ?? 0);
}

// --- Running --------------------------------------------------------------------------------

/** Plays everything up to `to`. Asking twice for the same moment changes nothing. */
export function runTo(sim: Sim, policy: Policy, to: number): Sim {
  sim.policy = policy;
  const end = sim.night ? Math.min(to, NIGHT_LENGTH) : to;
  sim.queue.runTo(end);
  sim.now = Math.max(sim.now, end);
  sliceAt(sim, Math.min(sim.now, sim.night ? NIGHT_LENGTH - 1 : sim.now));
  for (const call of sim.moving) if (call.end !== undefined && call.end < sim.now - 90) sim.moving.delete(call);
  // Practice has no end, so it forgets what is older than half an hour.
  if (!sim.night && sim.calls.length > 0 && sim.calls[0].at < sim.now - 2 * NIGHT_LENGTH) sim.calls = sim.calls.filter((call) => call.at >= sim.now - NIGHT_LENGTH);
  return sim;
}

/** The night ends at 02:30, but requests that are still running are allowed to finish. */
export function closeNight(sim: Sim, policy: Policy): Sim {
  runTo(sim, policy, NIGHT_LENGTH);
  sim.queue.runTo(Infinity);
  return sim;
}
