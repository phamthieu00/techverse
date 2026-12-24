/**
 * The admin side of the Paperboat shop, reduced to the ways in: accounts log
 * in with a password, but API tokens and webhooks work on their own once they
 * exist. Nothing here ties a token to the password of whoever created it.
 */

export interface ApiToken {
  id: string;
  name: string;
  owner: string;
  scope: 'customers:read' | 'stock:write';
  created: Created;
  lastUsed: string;
  lastUsedFrom: string;
}

export interface Webhook {
  id: string;
  name: string;
  event: 'customer.created' | 'order.created';
  target: string;
  owner: string;
  created: Created;
}

/** `day` is the date shown to people; `at` orders the events of this week in minutes since Monday 00:00. */
export interface Created {
  day: string;
  at?: number;
  from: string;
}

export interface ShopAdmin {
  tokens: ApiToken[];
  webhooks: Webhook[];
  blockedIps: string[];
  passwordResetAt: string;
}

export const MARKETING = 'marketing@paperboat.example';
const WAREHOUSE = 'warehouse@paperboat.example';
export const OFFICE_IP = '192.0.2.50';
export const FIRST_VISIT_IP = '203.0.113.66';
export const EXPORT_IP = '198.51.100.91';
/** Where the intruder calls from once the last address is blocked. */
export const NEXT_IP = '203.0.113.80';
export const LETTERPRESS_IP = '192.0.2.70';
export const STOCK_IP = '10.10.5.30';
export const HOOK_TARGET = 'https://198.51.100.80/in';

const minute = (day: number, hours: number, minutes: number) => day * 1440 + hours * 60 + minutes;
/** From the first login with the stolen password to the reset. */
export const INTRUSION = { from: minute(1, 2, 8), to: minute(4, 17, 5) };
export const INTRUSION_TEXT = 'Tue 02:08 – Fri 17:05';

export const NEWSLETTER_TOKEN = 'tok_2c41';
export const STOCK_TOKEN = 'tok_77b0';
export const INTRUDER_TOKEN = 'tok_e90d';

export function shopAdmin(): ShopAdmin {
  return {
    tokens: [
      { id: STOCK_TOKEN, name: 'Stock sync', owner: WAREHOUSE, scope: 'stock:write', created: { day: '2025-02-03', from: OFFICE_IP }, lastUsed: 'Sun 03:00', lastUsedFrom: STOCK_IP },
      { id: NEWSLETTER_TOKEN, name: 'Newsletter export', owner: MARKETING, scope: 'customers:read', created: { day: '2025-06-11', from: OFFICE_IP }, lastUsed: 'Sun 01:00', lastUsedFrom: LETTERPRESS_IP },
      { id: INTRUDER_TOKEN, name: 'Export helper', owner: MARKETING, scope: 'customers:read', created: { day: 'Tue 02:14', at: minute(1, 2, 14), from: FIRST_VISIT_IP }, lastUsed: 'Sun 03:12', lastUsedFrom: EXPORT_IP },
    ],
    webhooks: [
      { id: 'wh_10', name: 'Parcel labels', event: 'order.created', target: 'https://hooks.parcel.example/new-order', owner: WAREHOUSE, created: { day: '2025-02-03', from: OFFICE_IP } },
      { id: 'wh_23', name: 'Customer copy', event: 'customer.created', target: HOOK_TARGET, owner: MARKETING, created: { day: 'Tue 02:19', at: minute(1, 2, 19), from: FIRST_VISIT_IP } },
    ],
    blockedIps: [],
    passwordResetAt: 'Fri 17:05',
  };
}

export type ReturnFix = 'reset-again' | 'block-ip' | 'revoke-seen' | 'revoke-user' | 'revoke-all' | 'revoke-window';

const inWindow = (created: Created) => created.at !== undefined && created.at >= INTRUSION.from && created.at <= INTRUSION.to;

export function applyFix(fix?: string): ShopAdmin {
  const admin = shopAdmin();
  switch (fix as ReturnFix | undefined) {
    case 'reset-again':
      return { ...admin, passwordResetAt: 'Sun 09:00' };
    case 'block-ip':
      return { ...admin, blockedIps: [EXPORT_IP] };
    case 'revoke-seen':
      return { ...admin, tokens: admin.tokens.filter((token) => token.lastUsedFrom !== EXPORT_IP) };
    case 'revoke-user':
      return { ...admin, tokens: admin.tokens.filter((token) => token.owner !== MARKETING) };
    case 'revoke-all':
      return { ...admin, tokens: [], webhooks: [] };
    case 'revoke-window':
      return {
        ...admin,
        tokens: admin.tokens.filter((token) => token.owner !== MARKETING || !inWindow(token.created)),
        webhooks: admin.webhooks.filter((hook) => hook.owner !== MARKETING || !inWindow(hook.created)),
      };
    default:
      return admin;
  }
}

/** What the API answers. It asks whether the token exists and what it may do, and nothing about passwords. */
export function callApi(admin: ShopAdmin, tokenId: string, needs: ApiToken['scope'], ip: string): 200 | 401 | 403 {
  if (admin.blockedIps.includes(ip)) return 403;
  const token = admin.tokens.find((entry) => entry.id === tokenId);
  if (!token) return 401;
  return token.scope === needs ? 200 : 403;
}

export interface Outcome {
  /** The address the intruder's export still works from. */
  exportFrom?: string;
  /** New customers are still copied to the outside. */
  copied: boolean;
  newsletter: boolean;
  stock: boolean;
  labels: boolean;
}

export function probe(admin: ShopAdmin): Outcome {
  const exportFrom = [EXPORT_IP, NEXT_IP].find((ip) => callApi(admin, INTRUDER_TOKEN, 'customers:read', ip) === 200);
  return {
    ...(exportFrom ? { exportFrom } : {}),
    copied: admin.webhooks.some((hook) => hook.event === 'customer.created' && hook.target === HOOK_TARGET),
    newsletter: callApi(admin, NEWSLETTER_TOKEN, 'customers:read', LETTERPRESS_IP) === 200,
    stock: callApi(admin, STOCK_TOKEN, 'stock:write', STOCK_IP) === 200,
    labels: admin.webhooks.some((hook) => hook.event === 'order.created'),
  };
}
