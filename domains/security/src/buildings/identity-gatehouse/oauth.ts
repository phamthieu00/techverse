import { L, type LocalizedText } from '@techverse/i18n';
import type { Packet, PacketField, TraceLink, TraceNode } from '@techverse/lab-engine';

/**
 * A deterministic model of one OAuth 2.0 / OpenID Connect deployment:
 *
 *   - the authorization server's redirect URI matching;
 *   - PKCE at the token endpoint;
 *   - a refresh-token family, with rotation, reuse detection and a grace
 *     window for the token that was just replaced;
 *   - the freshness and strength of a login, for step-up authentication;
 *   - which cookies a browser attaches to a cross-site callback.
 *
 * The PKCE pair is the example of RFC 7636, Appendix B. Times are fixed.
 */

export const ISSUER = 'https://login.shop.example';
export const CLIENT_ID = 'shop-web';
export const CALLBACK = 'https://shop.example/callback';
export const API = 'https://api.shop.example';
export const VERIFIER = 'dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk';
export const CHALLENGE = 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM';

// --- Redirect URIs --------------------------------------------------------------------------

export type RedirectRule = 'prefix' | 'wildcard' | 'exact';

/** Callbacks an attacker controls: a lookalike host, and a forgotten subdomain pointing at a service anyone can sign up for. */
export const HOSTILE_CALLBACKS = ['https://shop.example.evil.example/callback', 'https://old-promo.shop.example/callback'] as const;

export function redirectAllowed(rule: RedirectRule, requested: string): boolean {
  switch (rule) {
    case 'exact':
      return requested === CALLBACK;
    case 'prefix':
      return requested.startsWith('https://shop.example');
    case 'wildcard':
      return requested === CALLBACK || /^https:\/\/[^/]+\.shop\.example\//.test(requested);
  }
}

/** The first callback of the attacker that the server would accept, if there is one. */
export const hostileCallback = (rule: RedirectRule): string | undefined => HOSTILE_CALLBACKS.find((uri) => redirectAllowed(rule, uri));

// --- PKCE -----------------------------------------------------------------------------------

export type Pkce = 'none' | 'plain' | 'S256';

/** What the authorization request shows to everyone who can read the URL. */
export const visibleChallenge = (method: Pkce): string | undefined => (method === 'none' ? undefined : method === 'plain' ? VERIFIER : CHALLENGE);

const derive = (method: Exclude<Pkce, 'none'>, verifier: string): string => (method === 'S256' ? (verifier === VERIFIER ? CHALLENGE : `sha256(${verifier})`) : verifier);

/** The token endpoint's PKCE check for a public client: the code is bound to the challenge sent when the login began. */
export function redeemCode(method: Pkce, verifier: string | undefined): 'tokens' | 'invalid_grant' {
  if (method === 'none') return 'tokens';
  return verifier !== undefined && derive(method, verifier) === visibleChallenge(method) ? 'tokens' : 'invalid_grant';
}

// --- Refresh tokens -------------------------------------------------------------------------

export type RefreshMode = 'none' | 'static' | 'rotation';

/** Seconds between the moment a refresh token is replaced and the moment it is presented again. */
export const TWIN_TAB_DELAY = 3;
export const THIEF_DELAY = 120;
export const SHIFT_MINUTES = 480;

/**
 * An already used refresh token is presented again. A static token simply
 * works. With rotation the server cannot tell a thief from a client whose
 * second tab raced the first, so after the grace window it revokes the family.
 */
export function presentUsedToken(mode: RefreshMode, graceSeconds: number, delay: number): 'tokens' | 'family-revoked' | 'no-refresh-token' {
  if (mode === 'none') return 'no-refresh-token';
  if (mode === 'static') return 'tokens';
  return delay <= graceSeconds ? 'tokens' : 'family-revoked';
}

// --- Step-up --------------------------------------------------------------------------------

export interface LoginContext {
  /** Seconds since the user last authenticated: now minus `auth_time`. */
  age: number;
  /** The authentication context class the identity provider reports. */
  acr: 'aal2' | 'phr';
}

export interface StepUpRule {
  acr: LoginContext['acr'];
  maxAge: number;
}

/** RFC 9470: which part of the requirement the access token does not meet. */
export function stepUpGap(login: LoginContext, rule: StepUpRule): 'none' | 'acr' | 'max_age' {
  if (rule.acr === 'phr' && login.acr !== 'phr') return 'acr';
  return login.age <= rule.maxAge ? 'none' : 'max_age';
}

// --- Cookies --------------------------------------------------------------------------------

export interface Cookie {
  name: string;
  sameSite: 'Strict' | 'Lax' | 'None';
  secure: boolean;
  /** Seconds. */
  maxAge: number;
}

export interface CookieRequest {
  method: 'GET' | 'POST';
  crossSite: boolean;
  /** Seconds since the cookie was set. */
  age: number;
}

/** Would the browser attach this cookie to a top-level navigation? */
export function cookieSent(cookie: Cookie, request: CookieRequest): boolean {
  if (request.age > cookie.maxAge) return false;
  // Browsers refuse to store SameSite=None without Secure.
  if (cookie.sameSite === 'None') return cookie.secure;
  if (!request.crossSite) return true;
  return cookie.sameSite === 'Lax' && request.method === 'GET';
}

export function setCookie(cookie: Cookie, value: string): string {
  return `Set-Cookie: ${cookie.name}=${value}; Path=/; Max-Age=${cookie.maxAge}; HttpOnly${cookie.secure ? '; Secure' : ''}; SameSite=${cookie.sameSite}`;
}

// --- The stage ------------------------------------------------------------------------------

type NodeId = 'browser' | 'client' | 'idp' | 'api' | 'attacker';

const NODES: Record<NodeId, TraceNode> = {
  browser: { id: 'browser', kind: 'client', label: L("Linh's browser", 'Trình duyệt của Linh'), caption: 'user agent', position: { x: 0, y: 130 } },
  client: { id: 'client', kind: 'service', label: L('Shop app (client)', 'Ứng dụng shop (client)'), caption: 'shop.example', position: { x: 300, y: 130 } },
  idp: { id: 'idp', kind: 'server', label: L('Authorization server', 'Authorization server'), caption: 'login.shop.example', position: { x: 150, y: 0 } },
  api: { id: 'api', kind: 'server', label: L('Orders API', 'API đơn hàng'), caption: 'api.shop.example', position: { x: 580, y: 130 } },
  attacker: { id: 'attacker', kind: 'user', label: L('Attacker', 'Kẻ tấn công'), caption: '192.0.2.66', position: { x: 300, y: 270 } },
};

const PAIRS: [NodeId, NodeId][] = [
  ['browser', 'client'],
  ['browser', 'idp'],
  ['client', 'idp'],
  ['client', 'api'],
  ['attacker', 'browser'],
  ['attacker', 'idp'],
  ['attacker', 'api'],
];

export function oauthStage(ids: NodeId[]): { nodes: TraceNode[]; links: TraceLink[]; lanes: string[] } {
  return {
    nodes: ids.map((id) => NODES[id]),
    links: PAIRS.filter(([a, b]) => ids.includes(a) && ids.includes(b)).map(([a, b]) => ({ id: `${a}-${b}`, a, b, label: 'HTTPS' })),
    lanes: ids,
  };
}

export function httpPacket(id: string, summary: string, fields: [name: string, value: string, note?: LocalizedText][]): Packet {
  return {
    id,
    summary,
    tone: 'http',
    layers: [{ name: 'HTTP', summary, fields: fields.map(([name, value, note]): PacketField => ({ name, value, ...(note ? { note } : {}) })) }],
  };
}
