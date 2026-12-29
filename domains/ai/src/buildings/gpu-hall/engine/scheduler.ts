/**
 * Continuous batching with a token budget per step and a KV cache of fixed
 * size. Running answers are served first, prompts fill the rest of the budget,
 * and when the cache is full the youngest request loses its place and is
 * computed again later. One step costs what `Costs.stepMs` says.
 */

export interface EngineRequest {
  id: string;
  prompt: number;
  output: number;
  /** The first tokens of the prompt, if other requests start with the same ones. */
  shared?: { id: string; tokens: number };
}

export interface Finished extends EngineRequest {
  arrived: number;
  firstAt: number;
  endedAt: number;
  /** Longest wait between two tokens, in milliseconds. */
  worstGap: number;
  preemptions: number;
}

interface Live extends EngineRequest {
  arrived: number;
  /** Tokens of this request in the cache. */
  cached: number;
  /** Tokens that must be in the cache before the next one can be made. */
  target: number;
  made: number;
  firstAt: number;
  lastAt: number;
  worstGap: number;
  preemptions: number;
}

export interface Limits {
  tokens: number;
  maxSeqs: number;
  batchedTokens: number;
}

export interface Costs {
  /** Milliseconds of a step, and the part of it in which kernels run on the card. */
  step(cached: number, prefill: number, sequences: number): { ms: number; kernels: number };
}

export interface Totals {
  prompt: number;
  generated: number;
  finished: number;
  preemptions: number;
  /** Milliseconds with work, and with kernels on the card. */
  busy: number;
  kernels: number;
  prefixQueries: number;
  prefixHits: number;
}

const HISTORY = 4_000;

export class Engine {
  now: number;
  readonly limits: Limits;
  readonly running: Live[] = [];
  readonly waiting: Live[] = [];
  readonly finished: Finished[] = [];
  readonly totals: Totals = { prompt: 0, generated: 0, finished: 0, preemptions: 0, busy: 0, kernels: 0, prefixQueries: 0, prefixHits: 0 };
  /** Highest use of the cache so far, in tokens. */
  peak = 0;
  /** Told at the moment a request ends, so that a client can send the next one at once. */
  onFinished: (request: Finished) => void = () => {};
  private readonly costs: Costs;
  /** Beginnings of prompts that are in the cache already. */
  private readonly prefixes = new Set<string>();
  /** Asked before every step; text means the engine cannot go on. */
  private readonly check: (step: { prefill: number }) => string | null;
  private readonly gaps: number[] = [];

  constructor(now: number, limits: Limits, costs: Costs, check: (step: { prefill: number }) => string | null = () => null) {
    this.now = now;
    this.limits = limits;
    this.costs = costs;
    this.check = check;
  }

  get used(): number {
    const shared = new Map<string, number>();
    let sum = 0;
    for (const entry of this.running) {
      sum += entry.cached;
      if (!entry.shared || entry.cached < entry.shared.tokens) continue;
      sum -= entry.shared.tokens;
      shared.set(entry.shared.id, entry.shared.tokens);
    }
    for (const tokens of shared.values()) sum += tokens;
    return sum;
  }

  /** The gaps between tokens of the last steps, for percentiles. */
  get recentGaps(): readonly number[] {
    return this.gaps;
  }

  get idle(): boolean {
    return this.running.length === 0 && this.waiting.length === 0;
  }

  submit(request: EngineRequest, at = this.now): void {
    this.waiting.push({ ...request, arrived: at, cached: 0, target: request.prompt, made: 0, firstAt: 0, lastAt: 0, worstGap: 0, preemptions: 0 });
  }

  /** Works until the clock says `until`, or until there is nothing to do. Returns why it broke, if it did. */
  run(until: number): string | null {
    while (this.now < until && !this.idle) {
      const problem = this.step();
      if (problem !== null) return problem;
    }
    if (this.idle && this.now < until) this.now = until;
    return null;
  }

  private preempt(): void {
    const victim = this.running.pop();
    if (!victim) return;
    victim.cached = 0;
    victim.target = victim.prompt + victim.made;
    victim.preemptions++;
    this.totals.preemptions++;
    this.waiting.unshift(victim);
  }

  private step(): string | null {
    const { limits } = this;
    // Every answer that goes on needs room for one more token.
    while (this.running.length > 1 && this.used + this.running.length > limits.tokens) this.preempt();

    let budget = limits.batchedTokens;
    let prefill = 0;
    const decoding = this.running.filter((entry) => entry.cached >= entry.target);
    budget -= decoding.length;
    const compute = (entry: Live) => {
      const tokens = Math.min(budget, entry.target - entry.cached);
      entry.cached += tokens;
      budget -= tokens;
      prefill += tokens;
    };
    for (const entry of this.running) if (budget > 0 && entry.cached < entry.target) compute(entry);
    while (budget > 0 && this.waiting.length > 0 && this.running.length < limits.maxSeqs) {
      const [next] = this.waiting;
      const hit = next.shared && this.prefixes.has(next.shared.id) ? next.shared.tokens : 0;
      const needed = next.target - (hit && this.running.some((entry) => entry.shared?.id === next.shared?.id) ? hit : 0);
      const reserved = this.running.reduce((sum, entry) => sum + (entry.target - entry.cached), 0);
      if (this.running.length > 0 && this.used + reserved + needed + this.running.length + 1 > limits.tokens) break;
      this.waiting.shift();
      this.totals.prefixQueries += next.target;
      this.totals.prefixHits += hit;
      next.cached = hit;
      this.running.push(next);
      compute(next);
    }

    const problem = this.check({ prefill });
    if (problem !== null) return problem;
    const { ms, kernels } = this.costs.step(this.used, prefill, this.running.length);
    this.now += ms;
    this.totals.busy += ms;
    this.totals.kernels += kernels;
    this.totals.prompt += prefill;
    this.peak = Math.max(this.peak, this.used);

    for (const entry of [...this.running]) {
      if (entry.cached < entry.target) continue;
      if (entry.shared) this.prefixes.add(entry.shared.id);
      // The step made one token, which has to be read back in the next one.
      entry.made++;
      entry.cached = Math.min(entry.cached + 1, entry.prompt + entry.made);
      entry.target = entry.cached;
      this.totals.generated++;
      if (entry.firstAt === 0) entry.firstAt = this.now;
      else {
        const gap = this.now - entry.lastAt;
        entry.worstGap = Math.max(entry.worstGap, gap);
        this.gaps.push(gap);
      }
      entry.lastAt = this.now;
      if (entry.made >= entry.output) this.finish(entry);
    }
    if (this.gaps.length > 2 * HISTORY) this.gaps.splice(0, this.gaps.length - HISTORY);
    return null;
  }

  private finish(entry: Live): void {
    this.running.splice(this.running.indexOf(entry), 1);
    this.totals.finished++;
    const { id, prompt, output, arrived, firstAt, worstGap, preemptions, shared } = entry;
    const done: Finished = { id, prompt, output, arrived, firstAt, endedAt: this.now, worstGap, preemptions, ...(shared ? { shared } : {}) };
    this.finished.push(done);
    if (this.finished.length > 2 * HISTORY) this.finished.splice(0, this.finished.length - HISTORY);
    this.onFinished(done);
  }

  /** Gives up a request, as when the client goes away. */
  abort(id: string): void {
    for (const list of [this.running, this.waiting]) {
      const at = list.findIndex((entry) => entry.id === id);
      if (at >= 0) list.splice(at, 1);
    }
  }
}

/** The value below which `share` percent of the numbers lie, between neighbours where needed. */
export function percentile(values: readonly number[], share: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const at = ((sorted.length - 1) * share) / 100;
  const low = Math.floor(at);
  return sorted[low] + (sorted[Math.min(low + 1, sorted.length - 1)] - sorted[low]) * (at - low);
}

export const mean = (values: readonly number[]): number => (values.length === 0 ? 0 : values.reduce((sum, value) => sum + value, 0) / values.length);
