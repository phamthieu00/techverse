import { L, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type StatePanel, type TraceBuilder, type TraceLink, type TraceNode } from '@techverse/lab-engine';

/**
 * How a remote MCP server judges an access token. The signature is assumed to
 * be checked with real cryptography; here a token is its decoded claims plus
 * the issuer that signed it. Claim names follow RFC 9068, the answers follow
 * the authorization chapter of MCP revision 2026-07-28.
 */

export const ISSUER = 'https://login.shop.example';
export const ORDERS = 'https://mcp.shop.example/orders';
/** Another MCP server of the same shop, run by a partner. */
export const WISHLIST = 'https://mcp.shop.example/wishlist';
export const API = 'https://api.shop.example';
export const METADATA_URL = 'https://mcp.shop.example/.well-known/oauth-protected-resource/orders';

export interface AccessToken {
  iss: string;
  sub: string;
  aud: string;
  client_id: string;
  scope: string;
  /** Seconds on the clock of the simulation. */
  iat: number;
  exp: number;
}

export type AudienceRule = 'none' | 'prefix' | 'exact';

export interface TokenRules {
  audience: AudienceRule;
  /** Checks the scope of the tool that is called. */
  scopes: boolean;
  blockedClients: string[];
}

export interface Verdict {
  status: 200 | 401 | 403;
  why: 'accepted' | 'missing' | 'issuer' | 'expired' | 'audience' | 'client' | 'scope';
}

export function judge(token: AccessToken | null, needed: string, rules: TokenRules, now: number): Verdict {
  if (!token) return { status: 401, why: 'missing' };
  if (token.iss !== ISSUER) return { status: 401, why: 'issuer' };
  if (now >= token.exp) return { status: 401, why: 'expired' };
  if (rules.audience === 'exact' && token.aud !== ORDERS) return { status: 401, why: 'audience' };
  if (rules.audience === 'prefix' && !token.aud.startsWith('https://mcp.shop.example')) return { status: 401, why: 'audience' };
  if (rules.blockedClients.includes(token.client_id)) return { status: 401, why: 'client' };
  if (rules.scopes && !token.scope.split(' ').includes(needed)) return { status: 403, why: 'scope' };
  return { status: 200, why: 'accepted' };
}

// --- Trace pieces ---------------------------------------------------------------------------

const NODES: TraceNode[] = [
  { id: 'browser', kind: 'user', label: L('User and browser', 'Người dùng và trình duyệt'), position: { x: 0, y: 0 } },
  { id: 'host', kind: 'client', label: L('Host with MCP client', 'Host có MCP client'), caption: 'desk-host', position: { x: 0, y: 200 } },
  { id: 'attacker', kind: 'client', label: L('Attacker', 'Kẻ tấn công'), caption: 'evil.example', position: { x: 0, y: 360 } },
  { id: 'auth', kind: 'service', label: L('Authorization server', 'Authorization server'), caption: 'login.shop.example', position: { x: 360, y: 0 } },
  { id: 'wishlist', kind: 'server', label: L('Wishlist MCP server', 'MCP server danh sách yêu thích'), caption: L('run by a partner', 'do đối tác vận hành'), position: { x: 360, y: 360 } },
  { id: 'orders', kind: 'server', label: L('Orders MCP server', 'MCP server đơn hàng'), caption: 'mcp.shop.example/orders', position: { x: 360, y: 200 } },
  { id: 'proxy', kind: 'server', label: L('MCP proxy', 'MCP proxy'), caption: 'mcp-proxy.example', position: { x: 360, y: 200 } },
  { id: 'thirdparty', kind: 'service', label: L('Calendar service', 'Dịch vụ lịch'), caption: 'calendar.example', position: { x: 720, y: 60 } },
  { id: 'api', kind: 'database', label: L('Order API', 'API đơn hàng'), caption: 'api.shop.example', position: { x: 720, y: 200 } },
];

const LINKS: TraceLink[] = [
  { id: 'browser-host', a: 'browser', b: 'host', logical: true },
  { id: 'browser-auth', a: 'browser', b: 'auth' },
  { id: 'browser-proxy', a: 'browser', b: 'proxy' },
  { id: 'browser-thirdparty', a: 'browser', b: 'thirdparty' },
  { id: 'browser-attacker', a: 'browser', b: 'attacker', logical: true },
  { id: 'host-auth', a: 'host', b: 'auth' },
  { id: 'host-orders', a: 'host', b: 'orders', label: 'MCP' },
  { id: 'host-wishlist', a: 'host', b: 'wishlist', label: 'MCP' },
  { id: 'attacker-proxy', a: 'attacker', b: 'proxy' },
  { id: 'attacker-wishlist', a: 'attacker', b: 'wishlist' },
  { id: 'attacker-orders', a: 'attacker', b: 'orders' },
  { id: 'proxy-thirdparty', a: 'proxy', b: 'thirdparty' },
  { id: 'orders-api', a: 'orders', b: 'api' },
];

export function remoteStage(id: string, title: LocalizedText, used: string[]): TraceBuilder {
  const nodes = NODES.filter((node) => used.includes(node.id));
  return traceBuilder({ id, title, nodes, links: LINKS.filter((link) => used.includes(link.a) && used.includes(link.b)), lanes: used });
}

export function claimsPanel(id: string, nodeId: string, title: LocalizedText, token: AccessToken): StatePanel {
  return { id, nodeId, title, rows: Object.entries(token).map(([label, value]) => ({ label, value: String(value) })) };
}
