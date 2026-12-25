/**
 * Consent instead of a password: which applications may act for which mailbox,
 * and what ends that right. The identity provider here is a fictional one that
 * keeps its sign-in sessions and the tokens of applications apart, so ending
 * the one does not end the other.
 */

/** An access token is checked by its signature and expiry, so it works until then. */
export const ACCESS_TOKEN_MINUTES = 60;

export type Scope = 'openid' | 'calendar.read' | 'mail.read' | 'mail.send' | 'offline_access';
/** What this organisation has classified as harmless. */
export const LOW_IMPACT: readonly Scope[] = ['openid', 'calendar.read', 'offline_access'];

export interface App {
  id: string;
  name: string;
  /** The provider has checked which company is behind the application. */
  verifiedPublisher: boolean;
  scopes: Scope[];
  registered: string;
}

export const CALENDAR_APP: App = { id: 'app-1180', name: 'Room Planner', verifiedPublisher: true, scopes: ['openid', 'calendar.read', 'offline_access'], registered: '2024-05-11' };
export const EVIL_APP: App = { id: 'app-7f3c', name: 'Invoice Viewer', verifiedPublisher: false, scopes: ['openid', 'mail.read', 'mail.send', 'offline_access'], registered: '2026-12-11' };
const APPS = [CALENDAR_APP, EVIL_APP];
export const appById = (id: string): App | undefined => APPS.find((app) => app.id === id);

export type ConsentPolicy = 'anyone' | 'verified-low' | 'nobody';
export type ConsentDecision = 'user-may-accept' | 'sent-to-admin' | 'refused';

/** What happens when a user presses Accept. Only `verified-low` comes with a review queue. */
export function decideConsent(policy: ConsentPolicy, app: App): ConsentDecision {
  if (policy === 'anyone') return 'user-may-accept';
  if (policy === 'nobody') return 'refused';
  return app.verifiedPublisher && app.scopes.every((scope) => LOW_IMPACT.includes(scope)) ? 'user-may-accept' : 'sent-to-admin';
}

export interface Grant {
  user: string;
  appId: string;
  scopes: Scope[];
  grantedAt: string;
}

export interface Tenant {
  grants: Grant[];
  blockedApps: string[];
  policy: ConsentPolicy;
}

/** A refresh token is worth exactly as much as the grant behind it. Passwords do not appear here. */
export function refreshAccepted(tenant: Tenant, user: string, appId: string): boolean {
  return !tenant.blockedApps.includes(appId) && tenant.grants.some((grant) => grant.user === user && grant.appId === appId && grant.scopes.includes('offline_access'));
}

/** Whether a mailbox call succeeds, given when the token was issued and whether the grant was revoked since. */
export const tokenAccepted = (issuedAt: number, now: number): boolean => now >= issuedAt && now < issuedAt + ACCESS_TOKEN_MINUTES;

export const revokeGrant = (tenant: Tenant, appId: string, user?: string): Tenant => ({ ...tenant, grants: tenant.grants.filter((grant) => grant.appId !== appId || (user !== undefined && grant.user !== user)) });
