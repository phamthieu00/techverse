import { L, type LocalizedText } from '@techverse/i18n';

/**
 * A small model of the edge of a web system: which address a request really
 * came from, a token-bucket rate limiter keyed by that address, and a WAF
 * that scores requests with a handful of OWASP CRS-style rules.
 *
 * Simplifications, which the lesson states as well:
 *   - The WAF rules are short regular expressions standing in for CRS rules
 *     941100, 941160 and 942100. The real rules use libinjection and much
 *     larger patterns; the IDs, messages and the scoring scheme are real.
 *   - The limiter is a token bucket with integer arithmetic. nginx's
 *     `limit_req` is a leaky bucket; with `burst=N nodelay` it behaves much the
 *     same, give or take one request.
 */

// --- Addresses ------------------------------------------------------------------------

export function ipToInt(ip: string): number | null {
  const parts = ip.split('.');
  if (parts.length !== 4) return null;
  let value = 0;
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    const octet = Number(part);
    if (octet > 255) return null;
    value = value * 256 + octet;
  }
  return value;
}

export function inCidr(ip: string, cidr: string): boolean {
  const [base = '', bitsText = '32'] = cidr.split('/');
  const address = ipToInt(ip);
  const network = ipToInt(base);
  const bits = Number(bitsText);
  if (address === null || network === null || !Number.isInteger(bits) || bits < 0 || bits > 32) return false;
  const size = 2 ** (32 - bits);
  return Math.floor(address / size) === Math.floor(network / size);
}

export function isTrusted(ip: string, trusted: string[]): boolean {
  return trusted.some((cidr) => inCidr(ip, cidr));
}

export function parseXff(header: string | undefined): string[] {
  return (header ?? '')
    .split(',')
    .map((part) => part.trim())
    .filter((part) => part !== '');
}

/** How the limiter decides who a request belongs to. */
export type KeyMode = 'remote-addr' | 'xff-leftmost' | 'xff-trusted';

/**
 * The client address a server would use.
 *   - `remote-addr`: the TCP peer. Behind a proxy that is the proxy.
 *   - `xff-leftmost`: the first entry of X-Forwarded-For, which the client wrote.
 *   - `xff-trusted`: walk the chain from the right, skipping addresses of
 *     proxies we run, and stop at the first one we do not. This is what nginx
 *     does with `set_real_ip_from` and `real_ip_recursive on`.
 */
export function clientAddress(mode: KeyMode, remoteAddr: string, xff: string | undefined, trusted: string[]): string {
  const chain = parseXff(xff);
  if (mode === 'remote-addr') return remoteAddr;
  if (mode === 'xff-leftmost') return chain[0] ?? remoteAddr;
  const hops = [...chain, remoteAddr];
  for (let index = hops.length - 1; index >= 0; index -= 1) {
    const hop = hops[index] ?? '';
    if (!isTrusted(hop, trusted)) return hop;
  }
  return hops[0] ?? remoteAddr;
}

/** The X-Forwarded-For a proxy sends upstream: what it received, plus the peer it saw. */
export function appendXff(received: string | undefined, peer: string): string {
  return [...parseXff(received), peer].join(', ');
}

// --- Token bucket ---------------------------------------------------------------------

/** One token is this many units, so a refill of `r` per minute adds exactly `r` units per millisecond. */
export const UNITS_PER_TOKEN = 60_000;

export interface Bucket {
  units: number;
  last: number;
}

export interface TakeResult {
  allowed: boolean;
  /** Whole tokens left after this request. */
  remaining: number;
  /** Seconds until one token is available again; 0 when allowed. */
  retryAfter: number;
}

/**
 * Take one token for `key` at time `at` (ms). A new key starts with a full
 * bucket. `capacity` is the burst size; `perMinute` is the refill rate.
 */
export function take(buckets: Map<string, Bucket>, key: string, at: number, capacity: number, perMinute: number): TakeResult {
  const full = capacity * UNITS_PER_TOKEN;
  const bucket = buckets.get(key) ?? { units: full, last: at };
  const units = Math.min(full, bucket.units + Math.max(0, at - bucket.last) * perMinute);
  if (units >= UNITS_PER_TOKEN) {
    const left = units - UNITS_PER_TOKEN;
    buckets.set(key, { units: left, last: at });
    return { allowed: true, remaining: Math.floor(left / UNITS_PER_TOKEN), retryAfter: 0 };
  }
  buckets.set(key, { units, last: at });
  const waitMs = Math.ceil((UNITS_PER_TOKEN - units) / Math.max(1, perMinute));
  return { allowed: false, remaining: 0, retryAfter: Math.max(1, Math.ceil(waitMs / 1000)) };
}

// --- WAF ------------------------------------------------------------------------------

export interface WafRule {
  id: number;
  msg: string;
  /** Short form of the rule's tags, e.g. attack-xss. */
  tag: string;
  pattern: RegExp;
  score: number;
}

/** CRS's default anomaly score for a CRITICAL rule is 5, and the default inbound threshold is 5. */
export const CRITICAL = 5;
export const DEFAULT_THRESHOLD = 5;

export const RULES: WafRule[] = [
  { id: 941100, msg: 'XSS Attack Detected via libinjection', tag: 'attack-xss', pattern: /<script\b|\bon[a-z]+\s*=|javascript:/i, score: CRITICAL },
  { id: 941160, msg: 'NoScript XSS InjectionChecker: HTML Injection', tag: 'attack-xss', pattern: /<script\b|<[a-z][^>]*\bon[a-z]+\s*=/i, score: CRITICAL },
  { id: 942100, msg: 'SQL Injection Attack Detected via libinjection', tag: 'attack-sqli', pattern: /'\s*(or|and)\s+'?\w+'?\s*=\s*'?\w+|\bunion\s+select\b|;\s*drop\s+table\b/i, score: CRITICAL },
];

export interface HttpRequest {
  method: 'GET' | 'POST';
  path: string;
  /** Query-string and body arguments, as ModSecurity's ARGS collection sees them. */
  args: Record<string, string>;
}

/** Removes rules for some targets (or all targets) on requests whose path starts with `path`. */
export interface Exclusion {
  ruleIds: number[];
  /** Applies to every path when absent. */
  path?: string;
  /** e.g. `ARGS:body`. Every target when absent. */
  target?: string;
}

export interface WafConfig {
  engine: 'On' | 'DetectionOnly';
  threshold: number;
  exclusions: Exclusion[];
}

export interface RuleMatch {
  rule: WafRule;
  target: string;
  data: string;
}

export interface WafVerdict {
  matches: RuleMatch[];
  score: number;
  /** Over the threshold, whatever the engine mode. */
  exceeded: boolean;
  /** Only when the engine is On. */
  blocked: boolean;
}

function excluded(config: WafConfig, request: HttpRequest, rule: WafRule, target: string): boolean {
  return config.exclusions.some(
    (exclusion) => exclusion.ruleIds.includes(rule.id) && (exclusion.path === undefined || request.path.startsWith(exclusion.path)) && (exclusion.target === undefined || exclusion.target === target),
  );
}

/** Each rule scores at most once per request, as in CRS, against the first argument it matches. */
export function inspect(config: WafConfig, request: HttpRequest): WafVerdict {
  const matches: RuleMatch[] = [];
  for (const rule of RULES) {
    for (const [name, value] of Object.entries(request.args)) {
      const target = `ARGS:${name}`;
      if (excluded(config, request, rule, target)) continue;
      const found = rule.pattern.exec(value);
      if (found) {
        matches.push({ rule, target, data: found[0] });
        break;
      }
    }
  }
  const score = matches.reduce((sum, match) => sum + match.rule.score, 0);
  const exceeded = score >= config.threshold;
  return { matches, score, exceeded, blocked: exceeded && config.engine === 'On' };
}

export const BROKEN_WAF: WafConfig = { engine: 'On', threshold: DEFAULT_THRESHOLD, exclusions: [] };

export function queryString(args: Record<string, string>): string {
  return Object.entries(args)
    .map(([name, value]) => `${name}=${encodeURIComponent(value)}`)
    .join('&');
}

export const WAF_DECISION: Record<'pass' | 'block' | 'detect', LocalizedText> = {
  pass: L('Below the threshold: the request goes on.', 'Dưới ngưỡng: yêu cầu được đi tiếp.'),
  block: L('At or over the threshold: rule 949110 blocks the request with 403.', 'Bằng hoặc vượt ngưỡng: rule 949110 chặn yêu cầu với 403.'),
  detect: L('Over the threshold, but the engine is in DetectionOnly: logged, not blocked.', 'Vượt ngưỡng, nhưng engine đang ở DetectionOnly: chỉ ghi log, không chặn.'),
};
