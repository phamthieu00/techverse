/**
 * A small model of a private PKI for service-to-service mTLS: a root kept
 * offline, issuing intermediates that rotate, short-lived leaf certificates
 * renewed by cert-manager, and a server that verifies client certificates the
 * way Go's `crypto/tls` does with `RequireAndVerifyClientCert`.
 *
 * Simplifications, which the lesson states as well:
 *   - Times are whole minutes on a simulated clock that starts at
 *     2026-01-01T00:00Z. There is no `Date` anywhere, so every run is the same.
 *   - Chain building follows one path (a leaf has one issuer). Real verifiers
 *     can try several candidate paths, for example through cross-signed CAs.
 *   - Every certificate in the pool is a trust anchor, as in Go's
 *     `x509.CertPool`. OpenSSL only accepts a non-self-signed anchor with
 *     `X509_V_FLAG_PARTIAL_CHAIN`.
 */

import { L } from '@techverse/i18n';
import type { Label } from '@techverse/lab-engine';

// --- Simulated clock -------------------------------------------------------------------

const EPOCH_YEAR = 2026;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export const HOUR = 60;
export const DAY = 24 * HOUR;

function isLeap(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

function monthDays(year: number): number[] {
  return [31, isLeap(year) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
}

/** Minutes since 2026-01-01T00:00Z. */
export function at(year: number, month: number, day: number, hour = 0, minute = 0): number {
  let days = 0;
  for (let y = EPOCH_YEAR; y < year; y += 1) days += isLeap(y) ? 366 : 365;
  for (let y = year; y < EPOCH_YEAR; y += 1) days -= isLeap(y) ? 366 : 365;
  const lengths = monthDays(year);
  for (let m = 1; m < month; m += 1) days += lengths[m - 1] ?? 0;
  return (days + day - 1) * DAY + hour * HOUR + minute;
}

interface Parts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
}

function parts(time: number): Parts {
  let days = Math.floor(time / DAY);
  let rest = time - days * DAY;
  let year = EPOCH_YEAR;
  while (days < 0) {
    year -= 1;
    days += isLeap(year) ? 366 : 365;
  }
  while (days >= (isLeap(year) ? 366 : 365)) {
    days -= isLeap(year) ? 366 : 365;
    year += 1;
  }
  let month = 1;
  for (const length of monthDays(year)) {
    if (days < length) break;
    days -= length;
    month += 1;
  }
  const hour = Math.floor(rest / HOUR);
  rest -= hour * HOUR;
  return { year, month, day: days + 1, hour, minute: rest };
}

const two = (value: number) => String(value).padStart(2, '0');

/** 2026-12-23T10:00:00Z, as Go and Kubernetes print times. */
export function iso(time: number): string {
  const p = parts(time);
  return `${p.year}-${two(p.month)}-${two(p.day)}T${two(p.hour)}:${two(p.minute)}:00Z`;
}

/** 2026/12/23 10:00:00, as Go's log package prints them. */
export function goLogTime(time: number, second = 0): string {
  const p = parts(time);
  return `${p.year}/${two(p.month)}/${two(p.day)} ${two(p.hour)}:${two(p.minute)}:${two(second)}`;
}

/** Dec 23 10:00:00 2026 GMT, as `openssl x509 -dates` prints them. */
export function opensslTime(time: number): string {
  const p = parts(time);
  return `${MONTHS[p.month - 1] ?? 'Jan'} ${String(p.day).padStart(2, ' ')} ${two(p.hour)}:${two(p.minute)}:00 ${p.year} GMT`;
}

/** 2026-12-23 10:00, for prose. */
export function short(time: number): string {
  const p = parts(time);
  return `${p.year}-${two(p.month)}-${two(p.day)} ${two(p.hour)}:${two(p.minute)}`;
}

/** 9h, 2d 4h, 90d: a duration for prose and tables. */
export function span(minutes: number): string {
  if (minutes < HOUR) return `${minutes}m`;
  const days = Math.floor(minutes / DAY);
  const hours = Math.floor((minutes - days * DAY) / HOUR);
  const mins = minutes - days * DAY - hours * HOUR;
  const out = [days > 0 ? `${days}d` : '', hours > 0 ? `${hours}h` : '', mins > 0 ? `${mins}m` : ''].filter((part) => part !== '');
  return out.join(' ');
}

// --- Certificate authorities -------------------------------------------------------------

export type CaId = 'root-r1' | 'g3' | 'g4' | 'g5' | 'forged';

export interface CaCert {
  id: CaId;
  cn: string;
  /** The CA that signed this one; itself for a self-signed root. */
  issuer: CaId;
  notBefore: number;
  notAfter: number;
  /** basicConstraints pathlen. */
  pathLen: number;
  serial: string;
}

export const ORG = 'Example Corp';
export const TRUST_DOMAIN = 'prod.example.internal';

export const CAS: Record<CaId, CaCert> = {
  'root-r1': { id: 'root-r1', cn: 'Example Root CA R1', issuer: 'root-r1', notBefore: at(2024, 3, 1), notAfter: at(2044, 3, 1), pathLen: 1, serial: '01' },
  g3: { id: 'g3', cn: 'Example Issuing CA G3', issuer: 'root-r1', notBefore: at(2025, 6, 30), notAfter: at(2027, 6, 30), pathLen: 0, serial: '1003' },
  g4: { id: 'g4', cn: 'Example Issuing CA G4', issuer: 'root-r1', notBefore: at(2026, 12, 20), notAfter: at(2028, 12, 20), pathLen: 0, serial: '1004' },
  g5: { id: 'g5', cn: 'Example Issuing CA G5', issuer: 'root-r1', notBefore: at(2027, 6, 15), notAfter: at(2029, 6, 15), pathLen: 0, serial: '1005' },
  /** What an attacker can make with `openssl req -x509` in one line. */
  forged: { id: 'forged', cn: 'orders', issuer: 'forged', notBefore: at(2026, 12, 23), notAfter: at(2027, 12, 23), pathLen: 0, serial: '7f' },
};

export function dn(cn: string, org = ORG): string {
  return `CN = ${cn}, O = ${org}`;
}

/** When the ClusterIssuer was switched to each intermediate. */
export const ROTATIONS: { from: number; ca: CaId }[] = [
  { from: at(2025, 7, 1), ca: 'g3' },
  { from: at(2026, 12, 22, 14, 0), ca: 'g4' },
  { from: at(2027, 6, 20), ca: 'g5' },
];

/** The intermediate the ClusterIssuer signs with at `time`. */
export function activeIssuer(time: number): CaId {
  let current: CaId = 'g3';
  for (const rotation of ROTATIONS) if (time >= rotation.from) current = rotation.ca;
  return current;
}

// --- Leaf certificates -----------------------------------------------------------------

export type Eku = 'serverAuth' | 'clientAuth';

export interface Leaf {
  workload: string;
  namespace: string;
  spiffe: string;
  issuer: CaId;
  /** Intermediates sent after the leaf in the Certificate message. */
  chain: CaId[];
  serial: string;
  notBefore: number;
  notAfter: number;
  eku: Eku[];
}

export function spiffeId(namespace: string, serviceAccount: string): string {
  return `spiffe://${TRUST_DOMAIN}/ns/${namespace}/sa/${serviceAccount}`;
}

/** A deterministic 8-byte serial derived from the inputs (an FNV-style hash; real CAs use random serials). */
export function serialFor(...inputs: (string | number)[]): string {
  let a = 0x811c9dc5;
  let b = 0x01000193;
  for (const char of inputs.join('|')) {
    const code = char.charCodeAt(0);
    a = Math.imul(a ^ code, 0x01000193) >>> 0;
    b = Math.imul(b + code, 0x85ebca6b) >>> 0;
  }
  const hex = (a.toString(16).padStart(8, '0') + b.toString(16).padStart(8, '0')).slice(0, 16);
  return (hex.match(/../g) ?? []).join(':');
}

/** cert-manager's defaults: `duration: 2160h`, renew when a third of the lifetime is left. */
export const DEFAULT_DURATION = 90 * DAY;
export const DEFAULT_RENEW_BEFORE = 30 * DAY;

export interface Workload {
  name: string;
  namespace: string;
  /** When the current chain of renewals started. */
  firstIssued: number;
}

export interface IssuedLeaf extends Leaf {
  renewalTime: number;
}

/**
 * The leaf a workload holds at `time`, following cert-manager: each
 * certificate is renewed at notAfter − renewBefore, by whichever intermediate
 * the issuer uses at that moment. `issuerAt` lets a fix pin the issuer.
 */
export function leafAt(workload: Workload, time: number, issuerAt: (when: number) => CaId = activeIssuer, renewals: number[] = []): IssuedLeaf {
  let issued = workload.firstIssued;
  const forced = [...renewals].sort((a, b) => a - b);
  for (;;) {
    const scheduled = issued + DEFAULT_DURATION - DEFAULT_RENEW_BEFORE;
    const early = forced.find((when) => when > issued && when < scheduled);
    const next = early ?? scheduled;
    if (next > time) break;
    issued = next;
  }
  const issuer = issuerAt(issued);
  return {
    workload: workload.name,
    namespace: workload.namespace,
    spiffe: spiffeId(workload.namespace, workload.name),
    issuer,
    chain: [issuer],
    serial: serialFor(workload.name, issued),
    notBefore: issued,
    notAfter: issued + DEFAULT_DURATION,
    renewalTime: issued + DEFAULT_DURATION - DEFAULT_RENEW_BEFORE,
    eku: ['serverAuth', 'clientAuth'],
  };
}

export function forgedLeaf(spiffe: string, issuedAt: number): Leaf {
  return {
    workload: 'orders',
    namespace: 'orders',
    spiffe,
    issuer: 'forged',
    chain: [],
    serial: CAS.forged.serial,
    notBefore: issuedAt,
    notAfter: issuedAt + 365 * DAY,
    eku: ['clientAuth'],
  };
}

// --- Verifying a client certificate --------------------------------------------------------

/** Go's `tls.ClientAuthType` values that matter here. */
export type ClientAuth = 'RequireAndVerifyClientCert' | 'RequireAnyClientCert';

export interface VerifierConfig {
  clientAuth: ClientAuth;
  /** The `ClientCAs` pool: every certificate in it is a trust anchor. */
  pool: CaId[];
  /** Serials on the CRL the server last downloaded. */
  revoked?: string[];
  /** SPIFFE IDs allowed to call the route. */
  allowed: string[];
}

export type VerifyCode = 'ok' | 'unknown-authority' | 'expired' | 'bad-usage' | 'revoked' | 'forbidden';

export interface ChainLink {
  depth: number;
  subject: string;
  issuer: Label;
  notAfter: number;
  verdict: Label;
}

export interface VerifyResult {
  code: VerifyCode;
  /** The handshake succeeds; the request may still get 403. */
  handshake: boolean;
  /** The request reaches the handler. */
  accepted: boolean;
  chain: ChainLink[];
  /** The error string Go's server logs, or '' when the handshake succeeds. */
  error: string;
  /** The TLS alert the server sends: 48 unknown_ca, 45 certificate_expired, 42 bad_certificate. */
  alert: number;
}

function expiredError(now: number, notAfter: number): string {
  return `x509: certificate has expired or is not yet valid: current time ${iso(now)} is after ${iso(notAfter)}`;
}

/**
 * What `crypto/tls` and the handler do with a client certificate: build a
 * chain from the leaf through the intermediates the client sent to an anchor
 * in `ClientCAs`, check dates and the clientAuth EKU, then the CRL check in
 * `VerifyConnection`, then the handler's SPIFFE ID allow-list.
 */
export function verifyClient(config: VerifierConfig, leaf: Leaf, now: number): VerifyResult {
  const chain: ChainLink[] = [];
  const leafIssuer = CAS[leaf.issuer];
  const fail = (code: VerifyCode, error: string, alert: number): VerifyResult => ({ code, handshake: false, accepted: false, chain, error: `tls: failed to verify certificate: ${error}`, alert });

  if (config.clientAuth === 'RequireAndVerifyClientCert') {
    chain.push({ depth: 0, subject: `URI:${leaf.spiffe}`, issuer: leafIssuer.cn, notAfter: leaf.notAfter, verdict: L('leaf', 'chứng chỉ lá') });
    if (now >= leaf.notAfter || now < leaf.notBefore) return fail('expired', expiredError(now, leaf.notAfter), 45);
    if (leaf.issuer === 'forged') {
      // Self-signed: the leaf is its own issuer, and it is not in the pool.
      chain[0] = { depth: 0, subject: `URI:${leaf.spiffe}`, issuer: L(`${CAS.forged.cn} (self-signed)`, `${CAS.forged.cn} (tự ký)`), notAfter: leaf.notAfter, verdict: L('not in ClientCAs', 'không có trong ClientCAs') };
      return fail('unknown-authority', 'x509: certificate signed by unknown authority', 48);
    }
    let current: CaId = leaf.issuer;
    let depth = 1;
    for (;;) {
      const ca: CaCert = CAS[current];
      const anchored = config.pool.includes(current);
      const sent = leaf.chain.includes(current);
      if (!anchored && !sent) {
        chain.push({ depth, subject: ca.cn, issuer: '', notAfter: ca.notAfter, verdict: L('not in ClientCAs, not sent', 'không có trong ClientCAs, không được gửi kèm') });
        return fail('unknown-authority', 'x509: certificate signed by unknown authority', 48);
      }
      if (now >= ca.notAfter || now < ca.notBefore) {
        chain.push({ depth, subject: ca.cn, issuer: CAS[ca.issuer].cn, notAfter: ca.notAfter, verdict: L('expired', 'đã hết hạn') });
        return fail('expired', expiredError(now, ca.notAfter), 45);
      }
      if (anchored) {
        chain.push({ depth, subject: ca.cn, issuer: CAS[ca.issuer].cn, notAfter: ca.notAfter, verdict: L('anchor in ClientCAs', 'anchor trong ClientCAs') });
        break;
      }
      chain.push({ depth, subject: ca.cn, issuer: CAS[ca.issuer].cn, notAfter: ca.notAfter, verdict: L('sent by the client', 'do client gửi') });
      if (ca.issuer === current) {
        // A self-signed certificate the client sent itself is not an anchor.
        return fail('unknown-authority', 'x509: certificate signed by unknown authority', 48);
      }
      current = ca.issuer;
      depth += 1;
    }
    if (!leaf.eku.includes('clientAuth')) return fail('bad-usage', 'x509: certificate specifies an incompatible key usage', 42);
    if ((config.revoked ?? []).includes(leaf.serial)) {
      return { code: 'revoked', handshake: false, accepted: false, chain, error: `client certificate serial ${leaf.serial} is revoked (CRL of ${leafIssuer.cn})`, alert: 42 };
    }
  } else {
    chain.push({ depth: 0, subject: `URI:${leaf.spiffe}`, issuer: leafIssuer.cn, notAfter: leaf.notAfter, verdict: L('accepted without verification', 'được chấp nhận mà không xác minh') });
  }
  if (!config.allowed.includes(leaf.spiffe)) return { code: 'forbidden', handshake: true, accepted: false, chain, error: '', alert: 0 };
  return { code: 'ok', handshake: true, accepted: true, chain, error: '', alert: 0 };
}

export const ALERT_TEXT: Record<number, string> = {
  42: 'sslv3 alert bad certificate',
  45: 'sslv3 alert certificate expired',
  48: 'tlsv1 alert unknown ca',
};

/** How OpenSSL 3 based curl reports an alert that arrives after its side of the TLS 1.3 handshake. */
export function curlAlert(alert: number): string {
  const codes: Record<number, string> = { 42: '0A000412', 45: '0A000415', 48: '0A000418' };
  return `curl: (56) OpenSSL SSL_read: OpenSSL/3.0.13: error:${codes[alert] ?? '0A000410'}:SSL routines::${ALERT_TEXT[alert] ?? 'sslv3 alert handshake failure'}, errno 0`;
}

// --- Rotation policy for a fleet (the lab) --------------------------------------------------

export type Issuance = 'root' | 'intermediate';
export type Revocation = 'none' | 'crl' | 'ocsp-soft' | 'ocsp-hard';

export interface Policy {
  issuance: Issuance;
  /** Leaf lifetime, minutes. */
  lifetime: number;
  /** renewBeforePercentage: renew when this share of the lifetime is left. */
  renewPercent: number;
  revocation: Revocation;
}

export const FLEET = 600;
/** Signing requests per hour the issuing CA's quota allows. */
export const CA_QUOTA = 300;
/** The issuing CA is down from 22:00 to 08:00: Vault sealed after a node restart. */
export const OUTAGE = 10 * HOUR;
/** From a key leaking to its serial being revoked. */
export const DETECTION = 6 * HOUR;
/** CRL: published every 12 hours, each valid for 24. */
export const CRL_PUBLISH = 12 * HOUR;
export const CRL_VALIDITY = 24 * HOUR;
/** OCSP responses: signed every hour, each valid for 4. */
export const OCSP_REFRESH = 1 * HOUR;
export const OCSP_VALIDITY = 4 * HOUR;
/** How long a stolen key may stay usable. */
export const EXPOSURE_BUDGET = 24 * HOUR;
/** cert-manager's backoff after a failed issuance: 1h, 2h, 4h, … up to 32h. */
export const BACKOFF_START = 1 * HOUR;
export const BACKOFF_MAX = 32 * HOUR;

export function renewBefore(policy: Policy): number {
  return Math.round((policy.lifetime * policy.renewPercent) / 100);
}

export function signingsPerHour(policy: Policy): number {
  const cycle = policy.lifetime - renewBefore(policy);
  return Math.round(((FLEET * HOUR) / Math.max(1, cycle)) * 10) / 10;
}

/**
 * When a renewal that first runs at `first` succeeds, given the CA is down in
 * [`outageStart`, `outageStart + OUTAGE`). Returns the success time and the
 * attempts made.
 */
export function renewWithBackoff(first: number, outageStart: number): { success: number; attempts: number[] } {
  const attempts: number[] = [];
  let attempt = first;
  let delay = BACKOFF_START;
  for (;;) {
    attempts.push(attempt);
    if (attempt < outageStart || attempt >= outageStart + OUTAGE) return { success: attempt, attempts };
    attempt += delay;
    delay = Math.min(BACKOFF_MAX, delay * 2);
  }
}

export interface OutageResult {
  /** Workloads whose certificate expired before a renewal got through. */
  expired: number;
  /** The longest time any workload spent without a valid certificate. */
  worstGap: number;
  /** The workload whose renewal started closest after the outage began. */
  worst: { first: number; success: number; notAfter: number; attempts: number[] } | null;
}

/**
 * The fleet's renewals are spread evenly over one renewal cycle. The CA goes
 * down at time 0 for `OUTAGE`. Count the workloads whose certificate lapses.
 */
export function outage(policy: Policy): OutageResult {
  const before = renewBefore(policy);
  const cycle = Math.max(1, policy.lifetime - before);
  let expired = 0;
  let worstGap = 0;
  let worst: OutageResult['worst'] = null;
  for (let index = 0; index < FLEET; index += 1) {
    // Workload `index` next renews this many minutes after the outage starts, in [-cycle, 0).
    let renewal = -cycle + Math.floor(((index + 1) * cycle) / FLEET);
    let notAfter = renewal + before;
    while (renewal < OUTAGE) {
      const { success, attempts } = renewWithBackoff(renewal, 0);
      if (renewal >= 0 && (worst === null || renewal < worst.first)) worst = { first: renewal, success, notAfter, attempts };
      if (success > notAfter) {
        expired += 1;
        worstGap = Math.max(worstGap, success - notAfter);
      }
      renewal = success + cycle;
      notAfter = success + policy.lifetime;
    }
  }
  return { expired, worstGap, worst };
}

/** How long a key stolen just after issuance keeps working. */
export function exposure(policy: Policy): number {
  switch (policy.revocation) {
    case 'crl':
      return Math.min(policy.lifetime, DETECTION + CRL_VALIDITY);
    case 'ocsp-hard':
      return Math.min(policy.lifetime, DETECTION + OCSP_VALIDITY);
    case 'none':
    case 'ocsp-soft':
      return policy.lifetime;
  }
}

/**
 * Whether handshakes keep working while the CA, which also serves the CRL and
 * the OCSP responder, is down. Returns the time into the outage at which
 * verification starts failing, or null.
 */
export function revocationBreaks(policy: Policy): number | null {
  if (policy.revocation === 'crl') {
    const left = CRL_VALIDITY - CRL_PUBLISH;
    return left < OUTAGE ? left : null;
  }
  if (policy.revocation === 'ocsp-hard') {
    const left = OCSP_VALIDITY - OCSP_REFRESH;
    return left < OUTAGE ? left : null;
  }
  return null;
}
