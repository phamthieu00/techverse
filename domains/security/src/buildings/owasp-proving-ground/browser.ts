/**
 * The browser side of the proving ground: the decisions a browser makes from
 * the headers a site sends. It reads the literal header text, so what the lab
 * shows is what it evaluates.
 *
 * Simplifications, which the lesson states as well:
 *   - CSP: only `script-src` (falling back to `default-src`) with 'self',
 *     'unsafe-inline' and one nonce. No hashes, hosts or 'strict-dynamic'.
 *   - SameSite: a cookie without the attribute is not modelled, because
 *     browsers disagree about its default.
 *   - HSTS: one site, whole days, and a browser that tries plain HTTP when it
 *     is given an http:// link and has no policy for the host.
 */

export type SameSite = 'None' | 'Lax' | 'Strict';

export interface OutgoingRequest {
  method: 'GET' | 'POST';
  /** Did a page on another site start this request? */
  crossSite: boolean;
  /** Does it change the page in the address bar? */
  topLevel: boolean;
}

/** Does the browser attach the session cookie? Lax means: cross-site only on a top-level safe method. */
export function sendsCookie(sameSite: SameSite, request: OutgoingRequest): boolean {
  if (!request.crossSite || sameSite === 'None') return true;
  if (sameSite === 'Strict') return false;
  return request.topLevel && request.method === 'GET';
}

export interface PageScript {
  /** Inline code, or the origin the file comes from. */
  source: 'inline' | 'self' | 'other';
  nonce?: string;
}

function sourceList(csp: string): string[] | null {
  const directives = new Map(
    csp
      .split(';')
      .map((part) => part.trim().split(/\s+/))
      .filter((words) => words[0])
      .map(([name = '', ...values]) => [name.toLowerCase(), values] as const),
  );
  return directives.get('script-src') ?? directives.get('default-src') ?? null;
}

/** Would the browser run this script under the policy? `null` means no CSP header at all. */
export function scriptRuns(csp: string | null, script: PageScript): boolean {
  const sources = csp === null ? null : sourceList(csp);
  if (sources === null) return true;
  if (script.nonce && sources.includes(`'nonce-${script.nonce}'`)) return true;
  if (script.source === 'inline') return sources.includes("'unsafe-inline'") && !sources.some((source) => source.startsWith("'nonce-"));
  return script.source === 'self' && sources.includes("'self'");
}

export interface HstsPolicy {
  maxAge: number;
  includeSubDomains: boolean;
  preload: boolean;
}

export function parseHsts(header: string | null): HstsPolicy | null {
  if (header === null) return null;
  const parts = header.split(';').map((part) => part.trim().toLowerCase());
  const age = parts.find((part) => part.startsWith('max-age='));
  if (!age) return null;
  return { maxAge: Number(age.slice('max-age='.length)), includeSubDomains: parts.includes('includesubdomains'), preload: parts.includes('preload') };
}

/** What hstspreload.org asks for before it accepts a domain. */
export const PRELOAD_MIN_AGE = 31_536_000;

export function preloadEligible(policy: HstsPolicy | null): boolean {
  return policy !== null && policy.preload && policy.includeSubDomains && policy.maxAge >= PRELOAD_MIN_AGE;
}

export const DAY = 86_400;

/**
 * Does the browser rewrite http:// to https:// before anything leaves the
 * machine? `daysSince` is the time since it last received the header from
 * `site` over HTTPS, or null if it never did.
 */
export function upgrades(policy: HstsPolicy | null, site: string, host: string, daysSince: number | null): boolean {
  if (!policy) return false;
  const covered = host === site || (policy.includeSubDomains && host.endsWith(`.${site}`));
  if (!covered) return false;
  if (preloadEligible(policy)) return true;
  return daysSince !== null && daysSince * DAY < policy.maxAge;
}
