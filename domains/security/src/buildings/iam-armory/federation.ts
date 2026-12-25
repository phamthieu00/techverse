import { ACCOUNT, globMatch } from './iam';

/**
 * A deterministic model of identities that live somewhere else:
 *
 *   - a SAML assertion and the checks a service provider makes on it;
 *   - a role trust policy that accepts OIDC tokens from a CI system;
 *   - what happens to accounts, sessions and API tokens when people leave,
 *     change teams, or cannot reach the identity provider.
 *
 * Times are fixed, not measured. The CI subjects follow the two formats that
 * GitHub Actions uses: by name, and since July 2026 with immutable ids for
 * new repositories.
 */

// --- SAML -----------------------------------------------------------------------------------

/** Seconds on the identity provider's clock. */
export interface Assertion {
  issuer: string;
  signedBy: string;
  audience: string;
  notBefore: number;
  notOnOrAfter: number;
  inResponseTo: string;
}

export interface ServiceProvider {
  issuer: string;
  certificate: string;
  entityId: string;
  /** Tolerated clock difference, in seconds. */
  skew: number;
  /** The id of the request this browser session sent. */
  pendingRequest: string;
}

export type SamlResult = 'ok' | 'bad-signature' | 'wrong-audience' | 'not-yet-valid' | 'expired' | 'unsolicited';

export function validateAssertion(assertion: Assertion, sp: ServiceProvider, now: number): SamlResult {
  if (assertion.issuer !== sp.issuer || assertion.signedBy !== sp.certificate) return 'bad-signature';
  if (assertion.audience !== sp.entityId) return 'wrong-audience';
  if (now + sp.skew < assertion.notBefore) return 'not-yet-valid';
  if (now - sp.skew >= assertion.notOnOrAfter) return 'expired';
  return assertion.inResponseTo === sp.pendingRequest ? 'ok' : 'unsolicited';
}

// --- Trust policies for CI ------------------------------------------------------------------

export const CI_ISSUER = 'token.actions.githubusercontent.com';
export const STS_AUDIENCE = 'sts.amazonaws.com';
export const DEPLOY_ROLE = `arn:aws:iam::${ACCOUNT}:role/deploy-production`;

export interface TrustPolicy {
  /** Absent when the policy does not mention the audience. */
  aud?: string;
  operator: 'StringEquals' | 'StringLike';
  sub: string[];
}

export interface CiToken {
  aud: string;
  sub: string;
}

export function trusts(policy: TrustPolicy, token: CiToken): boolean {
  if (token.aud !== STS_AUDIENCE) return false;
  if (policy.aud !== undefined && policy.aud !== token.aud) return false;
  return policy.sub.some((pattern) => (policy.operator === 'StringEquals' ? pattern === token.sub : globMatch(pattern, token.sub, false)));
}

export function trustDocument(policy: TrustPolicy): string {
  const sub = policy.sub.length === 1 ? policy.sub[0] : policy.sub;
  const condition =
    policy.aud === undefined
      ? { [policy.operator]: { [`${CI_ISSUER}:sub`]: sub } }
      : policy.operator === 'StringEquals'
        ? { StringEquals: { [`${CI_ISSUER}:aud`]: policy.aud, [`${CI_ISSUER}:sub`]: sub } }
        : { StringEquals: { [`${CI_ISSUER}:aud`]: policy.aud }, StringLike: { [`${CI_ISSUER}:sub`]: sub } };
  return JSON.stringify({ Version: '2012-10-17', Statement: [{ Effect: 'Allow', Principal: { Federated: `arn:aws:iam::${ACCOUNT}:oidc-provider/${CI_ISSUER}` }, Action: 'sts:AssumeRoleWithWebIdentity', Condition: condition }] }, null, 2);
}

// --- Joiners, movers, leavers ---------------------------------------------------------------

export interface AccessPolicy {
  provisioning: 'jit' | 'scim';
  onLeave: 'block' | 'revoke' | 'delete';
  sessionHours: number;
  groups: 'additive' | 'authoritative';
  /** Hours an administrator stays elevated; 0 means the role is permanent. */
  elevationHours: number;
  breakGlass: 'none' | 'federated' | 'local';
}

/** Minutes between two provisioning cycles of the identity provider. */
export const SYNC_MINUTES = 40;
/** Linh logged in this many hours before she was disabled; Minh the same before he changed teams. */
export const SESSION_AGE_HOURS = 2;
export const MIGRATION_HOURS = 3;
/** The administrator's laptop is stolen this long after the elevation began. */
export const THEFT_HOURS = 9;
/** The identity provider fails two hours into everybody's session and stays down for two. */
export const OUTAGE = { startsAt: 2, hours: 2 } as const;

const NEVER = Number.POSITIVE_INFINITY;

export interface Aftermath {
  /** Minutes until Linh's open session stops working. */
  leaverSession: number;
  /** Minutes until her personal API token stops working. */
  leaverToken: number;
  historyKept: boolean;
  /** Minutes until Minh loses the role of his old team. */
  moverRole: number;
  migrationFinishes: boolean;
  thiefIsAdmin: boolean;
  staffKeepWorking: boolean;
  onCallGetsIn: boolean;
}

export function aftermath(policy: AccessPolicy): Aftermath {
  const pushed = policy.provisioning === 'scim';
  const sessionLeft = Math.max(0, (policy.sessionHours - SESSION_AGE_HOURS) * 60);
  const ends = pushed && policy.onLeave !== 'block';
  return {
    leaverSession: ends ? Math.min(SYNC_MINUTES, sessionLeft) : sessionLeft,
    leaverToken: ends ? SYNC_MINUTES : NEVER,
    historyKept: !(pushed && policy.onLeave === 'delete'),
    // Without SCIM the app learns the new groups at the next login, when the session runs out.
    moverRole: policy.groups === 'additive' ? NEVER : pushed ? SYNC_MINUTES : sessionLeft,
    migrationFinishes: policy.elevationHours === 0 || policy.elevationHours >= MIGRATION_HOURS,
    thiefIsAdmin: policy.elevationHours === 0 || policy.elevationHours > THEFT_HOURS,
    staffKeepWorking: policy.sessionHours >= OUTAGE.startsAt + OUTAGE.hours,
    onCallGetsIn: policy.breakGlass === 'local',
  };
}

export function minutesText(minutes: number): string {
  if (minutes === NEVER) return '∞';
  return minutes < 60 ? `${minutes} min` : minutes % 60 === 0 ? `${minutes / 60} h` : `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
}
