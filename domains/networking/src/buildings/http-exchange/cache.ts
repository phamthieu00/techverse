/**
 * An HTTP cache after RFC 9111, small enough to read: what may be stored, how
 * long it stays fresh, and what a validation costs. A private cache (a browser)
 * and a shared cache (a CDN) are the same code with one flag. Tiers are chained:
 * browser, CDN, origin.
 *
 * Simplified on purpose: only `GET` and 200 responses; time in whole seconds;
 * background revalidation finishes at once; a validator is an ETag, and a cache
 * that has a different ETag than its client answers with the full response.
 */

export interface Directives {
  has(name: string): boolean;
  seconds(name: string): number | null;
}

export function parseCacheControl(header: string | null): Directives {
  const found = new Map<string, string>();
  for (const part of (header ?? '').split(',')) {
    const [name = '', value = ''] = part.trim().split('=');
    if (name) found.set(name.toLowerCase(), value);
  }
  return {
    has: (name) => found.has(name),
    seconds: (name) => {
      const value = found.get(name);
      return value !== undefined && /^\d+$/.test(value) ? Number(value) : null;
    },
  };
}

export interface Request {
  url: string;
  /** Request headers in lower case, as far as they matter here. */
  headers: Record<string, string>;
}

export interface Response {
  /** What the body is about: a release number, a user, … */
  body: string;
  bytes: number;
  cacheControl: string | null;
  etag: string | null;
  vary: string | null;
  /** Seconds between the last change and the response; only used for heuristic freshness. */
  sinceModified?: number;
}

export type Origin = (request: Request, now: number) => Response;

interface Entry {
  response: Response;
  /** Values of the request headers that `Vary` names, as they were when the entry was stored. */
  selecting: Record<string, string>;
  /** The time at which the origin generated or last confirmed the response. */
  generatedAt: number;
}

export type TierName = 'browser' | 'cdn' | 'origin';
export type Verdict = 'fresh' | 'stale-served' | 'revalidated' | 'replaced' | 'miss' | 'generated';

/** What one tier did with a request, and what it asked the next one. */
export interface Answer {
  tier: TierName;
  verdict: Verdict;
  response: Response;
  /** Status sent to the tier that asked. */
  status: 200 | 304;
  /** Bytes of the body sent to the tier that asked. */
  bytes: number;
  age: number;
  /** Seconds the stored copy may still be used without asking. Negative: stale for that long. */
  freshFor: number;
  upstream?: Answer;
  /** The ETag this tier sent upstream in `If-None-Match`, or null when it had nothing to ask about. */
  validator: string | null;
  /** The upstream request ran while the old copy was already on its way. */
  background: boolean;
}

/** Freshness lifetime in seconds (RFC 9111, 4.2.1), with the usual 10% heuristic when nothing is said. */
export function lifetime(response: Response, shared: boolean): number {
  const directives = parseCacheControl(response.cacheControl);
  if (directives.has('no-cache')) return 0;
  if (shared) {
    const own = directives.seconds('s-maxage');
    if (own !== null) return own;
  }
  return directives.seconds('max-age') ?? Math.floor((response.sinceModified ?? 0) / 10);
}

export function mayStore(response: Response, shared: boolean): boolean {
  const directives = parseCacheControl(response.cacheControl);
  if (directives.has('no-store')) return false;
  return !(shared && directives.has('private'));
}

const selectingHeaders = (vary: string | null) => (vary ?? '').split(',').map((name) => name.trim().toLowerCase()).filter(Boolean);

export class Tier {
  private readonly entries = new Map<string, Entry[]>();
  readonly name: 'browser' | 'cdn';
  readonly shared: boolean;
  private readonly next: Tier | Origin;

  constructor(name: 'browser' | 'cdn', next: Tier | Origin) {
    this.name = name;
    this.shared = name === 'cdn';
    this.next = next;
  }

  private find(request: Request): Entry | undefined {
    return this.entries.get(request.url)?.find((entry) => Object.entries(entry.selecting).every(([name, value]) => (request.headers[name] ?? '') === value));
  }

  private store(request: Request, response: Response, generatedAt: number) {
    const old = this.find(request);
    const others = (this.entries.get(request.url) ?? []).filter((entry) => entry !== old);
    const selecting = Object.fromEntries(selectingHeaders(response.vary).map((name) => [name, request.headers[name] ?? '']));
    this.entries.set(request.url, mayStore(response, this.shared) ? [...others, { response, selecting, generatedAt }] : others);
  }

  private ask(request: Request, etag: string | null, now: number): Answer {
    const headers = { ...request.headers };
    delete headers['if-none-match'];
    if (etag) headers['if-none-match'] = etag;
    const forward = { ...request, headers };
    return this.next instanceof Tier ? this.next.handle(forward, now) : originAnswer(this.next, forward, now);
  }

  handle(request: Request, now: number): Answer {
    const entry = this.find(request);
    const finish = (response: Response, generatedAt: number, verdict: Verdict, upstream: Answer | undefined, background: boolean): Answer => {
      const matches = response.etag !== null && request.headers['if-none-match'] === response.etag;
      const age = now - generatedAt;
      return { tier: this.name, verdict, response, status: matches ? 304 : 200, bytes: matches ? 0 : response.bytes, age, freshFor: lifetime(response, this.shared) - age, validator: upstream ? (entry?.response.etag ?? null) : null, background, ...(upstream ? { upstream } : {}) };
    };
    const refresh = (): Answer => {
      const answer = this.ask(request, entry?.response.etag ?? null, now);
      this.store(request, answer.response, now - answer.age);
      return answer;
    };
    if (!entry) {
      const answer = refresh();
      return finish(answer.response, now - answer.age, 'miss', answer, false);
    }
    const staleBy = now - entry.generatedAt - lifetime(entry.response, this.shared);
    const directives = parseCacheControl(entry.response.cacheControl);
    if (staleBy < 0) return finish(entry.response, entry.generatedAt, 'fresh', undefined, false);
    if (!directives.has('no-cache') && staleBy < (directives.seconds('stale-while-revalidate') ?? 0)) {
      return finish(entry.response, entry.generatedAt, 'stale-served', refresh(), true);
    }
    const answer = refresh();
    return finish(answer.response, now - answer.age, answer.status === 304 ? 'revalidated' : 'replaced', answer, false);
  }
}

function originAnswer(origin: Origin, request: Request, now: number): Answer {
  const response = origin(request, now);
  const matches = response.etag !== null && request.headers['if-none-match'] === response.etag;
  return { tier: 'origin', verdict: 'generated', response, status: matches ? 304 : 200, bytes: matches ? 0 : response.bytes, age: 0, freshFor: 0, validator: null, background: false };
}

/** Whether the client had to wait for the origin. */
export function waitedForOrigin(answer: Answer): boolean {
  if (answer.tier === 'origin') return true;
  return answer.upstream !== undefined && !answer.background && waitedForOrigin(answer.upstream);
}
