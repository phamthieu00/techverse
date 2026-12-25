import { L, same, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type Label, type StatePanel, type Trace, type TraceBuilder, type TraceLink, type TraceNode } from '@techverse/lab-engine';
import { say } from '../../text';

/**
 * The edge in front of the load balancer: one CloudFront cache and the DNS
 * answers of Route 53.
 *
 *   - the cache key decides who shares an object; what is forwarded to the
 *     origin but is not in the key can change the answer without the cache
 *     noticing;
 *   - a cache policy clamps the lifetime the origin asks for between its
 *     minimum and maximum TTL, and a minimum above 0 wins even over
 *     `private, no-store`;
 *   - errors are cached too, 10 seconds by default, and an expired object is
 *     served again while the origin answers 5xx;
 *   - DNS failover needs a health check that sees the failure, a number of
 *     failed checks in a row, and then the TTL of the old answer.
 *
 * One edge location stands for all of them. Detection takes exactly interval
 * times threshold here; the real one is spread over many checkers. Times are
 * in seconds.
 */

export const SHOP = 'shop.example';
export const ORIGIN_NAME = 'origin.shop.example';
export const DISTRIBUTION = 'E2QWRUHAPOMQZL';

export interface CachePolicy {
  name: string;
  min: number;
  default: number;
  max: number;
  /** Whether the session cookie is part of the cache key. */
  cookieInKey: boolean;
}

const YEAR = 31_536_000;
/** Managed policies, with the settings AWS documents. */
export const OPTIMIZED: CachePolicy = { name: 'CachingOptimized', min: 1, default: 86_400, max: YEAR, cookieInKey: false };
export const DISABLED: CachePolicy = { name: 'CachingDisabled', min: 0, default: 0, max: 0, cookieInKey: false };
export const USE_ORIGIN: CachePolicy = { name: 'UseOriginCacheControlHeaders', min: 0, default: 0, max: YEAR, cookieInKey: true };

export interface OriginAnswer {
  status: number;
  body: string;
  cacheControl?: string;
}

/** How long CloudFront keeps a successful answer. */
export function lifetime(policy: CachePolicy, cacheControl?: string): number {
  if (cacheControl && /private|no-store|no-cache/.test(cacheControl)) return policy.min;
  const asked = cacheControl && (/s-maxage=(\d+)/.exec(cacheControl) ?? /max-age=(\d+)/.exec(cacheControl))?.[1];
  return Math.min(policy.max, Math.max(policy.min, asked ? Number(asked) : policy.default));
}

export interface EdgeRequest {
  path: string;
  session?: string;
}

export interface EdgeAnswer extends OriginAnswer {
  /** The `x-cache` response header. */
  xCache: 'Hit from cloudfront' | 'Miss from cloudfront' | 'Error from cloudfront';
  age: number;
  fromOrigin: boolean;
  /** An expired object, served because the origin is failing. */
  stale: boolean;
}

export type Origin = (at: number, request: EdgeRequest) => OriginAnswer;

export interface Edge {
  get(at: number, request: EdgeRequest): EdgeAnswer;
  invalidate(): void;
}

export const ERROR_TTL = 10;

export function createEdge(policy: CachePolicy, origin: Origin, errorTtl = ERROR_TTL): Edge {
  interface Entry {
    answer: OriginAnswer;
    storedAt: number;
    expires: number;
    /** Until when an expired object may stand in for a failing origin without asking again. */
    staleUntil?: number;
  }
  const cache = new Map<string, Entry>();
  const keyOf = (request: EdgeRequest) => (policy.cookieInKey ? `${request.path}|${request.session ?? ''}` : request.path);
  const reply = (entry: Entry, at: number, stale: boolean, fromOrigin: boolean): EdgeAnswer => ({ ...entry.answer, xCache: entry.answer.status >= 400 ? 'Error from cloudfront' : 'Hit from cloudfront', age: at - entry.storedAt, fromOrigin, stale });
  return {
    get(at, request) {
      const key = keyOf(request);
      const entry = cache.get(key);
      if (entry && at < entry.expires) return reply(entry, at, false, false);
      if (entry?.staleUntil !== undefined && at < entry.staleUntil) return reply(entry, at, true, false);
      const answer = origin(at, request);
      if (answer.status >= 500 && entry && entry.answer.status < 400) {
        cache.set(key, { ...entry, staleUntil: at + errorTtl });
        return reply(entry, at, true, true);
      }
      const keep = answer.status >= 400 ? errorTtl : lifetime(policy, answer.cacheControl);
      if (keep > 0) cache.set(key, { answer, storedAt: at, expires: at + keep });
      else cache.delete(key);
      return { ...answer, xCache: answer.status >= 400 ? 'Error from cloudfront' : 'Miss from cloudfront', age: 0, fromOrigin: true, stale: false };
    },
    invalidate: () => cache.clear(),
  };
}

// --- DNS failover -------------------------------------------------------------------------------

export type HealthSource = 'target-health' | 'ping' | 'checkout';

/**
 * The incident of this building: the database of the primary Region is gone.
 * The web servers run and answer /ping, so the load balancer sees healthy
 * targets; every page that needs data is a 500.
 */
export const primaryAnswer = (path: string): number => (path === '/ping' ? 200 : 500);

export const HEALTH_PATH: Record<HealthSource, string> = { 'target-health': '/ping', ping: '/ping', checkout: '/health/checkout' };

export interface FailoverSetup {
  source: HealthSource;
  interval: 10 | 30;
  threshold: number;
  ttl: number;
}

/** The lifetime of an answer from an alias record to a load balancer. It cannot be changed. */
export const ALIAS_TTL = 60;
export const answerTtl = (setup: FailoverSetup) => (setup.source === 'target-health' ? ALIAS_TTL : setup.ttl);

/** Seconds from the start of an outage until Route 53 answers with the secondary, if it ever does. */
export function detection(setup: FailoverSetup): number | undefined {
  return primaryAnswer(HEALTH_PATH[setup.source]) === 200 ? undefined : setup.interval * setup.threshold;
}

/** Until the last resolver has forgotten the old address. */
export function recovery(setup: FailoverSetup): number | undefined {
  const detected = detection(setup);
  return detected === undefined ? undefined : detected + answerTtl(setup);
}

/** Whether an interruption this short is long enough for the health check to change its mind. */
export const flapsOn = (setup: FailoverSetup, blip: number) => detection(setup) !== undefined && Math.floor(blip / setup.interval) >= setup.threshold;

// --- Traces -------------------------------------------------------------------------------------

export type EdgeNode = 'anna' | 'ben' | 'dns' | 'edge' | 'origin' | 'primary' | 'secondary' | 'checker';

const NODES: Record<EdgeNode, TraceNode> = {
  anna: { id: 'anna', kind: 'client', label: same('Anna'), caption: '203.0.113.45', position: { x: 0, y: 40 } },
  ben: { id: 'ben', kind: 'client', label: same('Ben'), caption: '198.51.100.7', position: { x: 0, y: 240 } },
  dns: { id: 'dns', kind: 'service', label: same('Route 53'), caption: ORIGIN_NAME, position: { x: 340, y: 300 } },
  edge: { id: 'edge', kind: 'service', label: L('CloudFront edge', 'Điểm biên CloudFront'), caption: SHOP, position: { x: 340, y: 120 } },
  origin: { id: 'origin', kind: 'server', label: L('ALB and app', 'ALB và ứng dụng'), caption: ORIGIN_NAME, position: { x: 700, y: 120 } },
  primary: { id: 'primary', kind: 'server', label: L('Primary ALB', 'ALB chính'), caption: 'eu-west-1', position: { x: 700, y: 40 } },
  secondary: { id: 'secondary', kind: 'server', label: L('Secondary ALB', 'ALB dự phòng'), caption: 'eu-central-1', position: { x: 700, y: 200 } },
  checker: { id: 'checker', kind: 'process', label: L('Health checkers', 'Các bộ health check'), caption: L('several Regions', 'nhiều Region'), position: { x: 700, y: 340 } },
};

const LINKS: [EdgeNode, EdgeNode, Label][] = [
  ['anna', 'edge', 'HTTPS'],
  ['ben', 'edge', 'HTTPS'],
  ['edge', 'origin', L('on a miss', 'khi miss')],
  ['edge', 'dns', 'DNS'],
  ['edge', 'primary', 'HTTPS'],
  ['edge', 'secondary', 'HTTPS'],
  ['checker', 'primary', 'health check'],
  ['checker', 'dns', L('status', 'trạng thái')],
];

export function edgeStage(id: string, title: LocalizedText, names: EdgeNode[]): TraceBuilder {
  const links: TraceLink[] = LINKS.filter(([a, b]) => names.includes(a) && names.includes(b)).map(([a, b, label]) => ({ id: `${a}-${b}`, a, b, label }));
  return traceBuilder({ id, title, nodes: names.map((name) => NODES[name]), links, lanes: names });
}

/** Response headers as `curl -sI` prints them, then the first words of the page. */
export function headerLines(answer: EdgeAnswer): string[] {
  return [
    `HTTP/2 ${answer.status}`,
    ...(answer.cacheControl ? [`cache-control: ${answer.cacheControl}`] : []),
    `x-cache: ${answer.xCache}`,
    ...(answer.fromOrigin && !answer.stale ? [] : [`age: ${Math.floor(answer.age)}`]),
    '',
    answer.body,
  ];
}

export const answerPanel = (nodeId: EdgeNode, answer: EdgeAnswer): StatePanel => ({ id: `answer-${nodeId}`, nodeId, title: L('Response', 'Phản hồi'), columns: ['HTTP'], rows: headerLines(answer).map((line) => [line]) });

/** One request through the edge, with the trip to the origin when there is one. */
export function drawRequest(t: TraceBuilder, who: 'anna' | 'ben', request: EdgeRequest, answer: EdgeAnswer, texts: { title: LocalizedText; detail: LocalizedText; answer: LocalizedText; bad?: boolean }): void {
  t.hop(who, 'edge', { title: texts.title, detail: texts.detail });
  if (answer.fromOrigin) t.hop('edge', 'origin', { status: answer.stale || answer.status >= 500 ? 'error' : 'delivered', title: same(`GET ${request.path}`), detail: answer.stale ? L('The object has expired, and the origin answers 503.', 'Đối tượng đã hết hạn, và origin trả về 503.') : L('Nothing usable under this key, so CloudFront asks the origin.', 'Không có gì dùng được dưới key này, nên CloudFront hỏi origin.') });
  t.hop('edge', who, { status: texts.bad ? 'error' : 'delivered', title: same(`${answer.status} · ${answer.xCache}`), detail: texts.answer, state: [answerPanel(who, answer)] });
}

export const seconds = (value: number | undefined): LocalizedText => (value === undefined ? L('never', 'không bao giờ') : say('{s} s', '{s} giây', { s: value }));

export const finishEdge = (t: TraceBuilder, outcome: Trace['outcome'], facts?: Trace['facts']): Trace => t.build(outcome, facts);
