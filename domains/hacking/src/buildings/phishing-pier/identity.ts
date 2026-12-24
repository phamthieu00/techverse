/**
 * One mailbox account at an identity provider, reduced to what matters after
 * a session was stolen: which sessions exist, what the intruder left behind,
 * and which kinds of sign-in the provider still accepts.
 */

export const REAL_LOGIN = 'login.paperboat.example';
export const FAKE_LOGIN = 'login.paperb0at.example';
/** Passkeys are bound to this name, not to what the page looks like. */
export const RP_ID = 'paperboat.example';

export const OFFICE_IP = '192.0.2.50';
export const PROXY_IP = '203.0.113.40';
export const INTRUDER_IP = '198.51.100.77';
/** The same person a day later, on another connection. */
export const INTRUDER_NEXT_IP = '198.51.100.91';

export interface Session {
  id: string;
  /** Address the session was created from. */
  createdFrom: string;
  createdAt: string;
  holder: 'colleague' | 'intruder';
}

export interface Method {
  id: string;
  kind: 'totp' | 'sms' | 'passkey';
  addedAt: string;
  addedFrom: string;
  holder: 'colleague' | 'intruder';
}

export interface InboxRule {
  name: string;
  match: string;
  action: string;
  createdAt: string;
  createdFrom: string;
}

export interface Account {
  sessions: Session[];
  methods: Method[];
  rules: InboxRule[];
  blockedIps: string[];
  /** `phishing-resistant` accepts passkeys only: no fallback to a code. */
  accepts: 'any-second-factor' | 'phishing-resistant';
  passwordChangedAt: string;
}

/** The account as it stands on Wednesday morning, after the password change. */
export function compromisedAccount(): Account {
  return {
    sessions: [
      { id: 's-51c0', createdFrom: OFFICE_IP, createdAt: 'Wed 08:02', holder: 'colleague' },
      { id: 's-9f2e', createdFrom: PROXY_IP, createdAt: 'Tue 09:12', holder: 'intruder' },
    ],
    methods: [
      { id: 'authenticator app', kind: 'totp', addedAt: '2025-03-04', addedFrom: OFFICE_IP, holder: 'colleague' },
      { id: 'authenticator app (2)', kind: 'totp', addedAt: 'Tue 09:21', addedFrom: INTRUDER_IP, holder: 'intruder' },
    ],
    rules: [{ name: '.', match: 'subject contains "invoice"', action: 'forward to m.archive@post-hold.example, mark as read', createdAt: 'Tue 09:25', createdFrom: INTRUDER_IP }],
    blockedIps: [],
    accepts: 'any-second-factor',
    passwordChangedAt: 'Tue 16:40',
  };
}

export type SessionFix = 'longer-password' | 'sms-codes' | 'block-ip' | 'passkey-only' | 'revoke-only' | 'full-cleanup';

export function applyFix(fix?: string): Account {
  const account = compromisedAccount();
  const passkey: Method = { id: 'passkey (laptop)', kind: 'passkey', addedAt: 'Wed 09:30', addedFrom: OFFICE_IP, holder: 'colleague' };
  switch (fix as SessionFix | undefined) {
    case 'longer-password':
      return { ...account, passwordChangedAt: 'Wed 09:30' };
    case 'sms-codes':
      return { ...account, methods: [{ id: 'SMS to the work phone', kind: 'sms', addedAt: 'Wed 09:30', addedFrom: OFFICE_IP, holder: 'colleague' }] };
    case 'block-ip':
      return { ...account, blockedIps: [INTRUDER_IP] };
    case 'passkey-only':
      return { ...account, methods: [...account.methods, passkey], accepts: 'phishing-resistant' };
    case 'revoke-only':
      return { ...account, sessions: [] };
    case 'full-cleanup':
      return { ...account, sessions: [], rules: [], methods: [passkey], accepts: 'phishing-resistant' };
    default:
      return account;
  }
}

/**
 * A session cookie is checked for one thing: does the session still exist?
 * Neither the password nor the second factor is asked for again.
 */
export function cookieAccepted(account: Account, sessionId: string, ip: string): boolean {
  return !account.blockedIps.includes(ip) && account.sessions.some((session) => session.id === sessionId);
}

/** The first address the intruder can still read the mailbox from, if any. */
export function intruderAddress(account: Account): string | undefined {
  const stolen = compromisedAccount().sessions.find((session) => session.holder === 'intruder');
  return [INTRUDER_IP, INTRUDER_NEXT_IP].find((ip) => stolen !== undefined && cookieAccepted(account, stolen.id, ip));
}

/** A browser only offers a passkey when the page's host is the RP ID or a subdomain of it. */
export function passkeyOffered(host: string): boolean {
  return host === RP_ID || host.endsWith(`.${RP_ID}`);
}

export type SignIn = 'session' | 'no-passkey' | 'refused';

/** The colleague signs in at `host`, willing to type anything the page asks for. */
export function signInAt(account: Account, host: string): SignIn {
  if (account.accepts === 'phishing-resistant') {
    if (!account.methods.some((method) => method.kind === 'passkey' && method.holder === 'colleague')) return 'refused';
    return passkeyOffered(host) ? 'session' : 'no-passkey';
  }
  // A code is just text: whoever receives it first can use it, including a page in the middle.
  return account.methods.some((method) => method.holder === 'colleague') ? 'session' : 'refused';
}

export interface Findings {
  intruderReads: boolean;
  intruderIp?: string;
  forwards: boolean;
  phishedAgain: boolean;
  colleagueWorks: boolean;
}

export function inspectAccount(account: Account): Findings {
  const ip = intruderAddress(account);
  return {
    intruderReads: ip !== undefined,
    ...(ip ? { intruderIp: ip } : {}),
    forwards: account.rules.some((rule) => rule.action.startsWith('forward')),
    phishedAgain: signInAt(account, FAKE_LOGIN) === 'session',
    colleagueWorks: signInAt(account, REAL_LOGIN) === 'session',
  };
}
