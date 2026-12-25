import { L } from '@techverse/i18n';
import type { TraceLink, TraceNode } from '@techverse/lab-engine';

/**
 * A deterministic model of public certificates on autopilot:
 *
 *   - which ACME challenge can prove which names;
 *   - how a CA reads CAA records (RFC 8659 and the parameters of RFC 8657);
 *   - one renewal policy played against a normal lifetime, a mass revocation
 *     and two failures that announce themselves to nobody.
 *
 * Limits are those of Let's Encrypt at the time of writing. The lifetime is
 * the 45 days it plans for its default profile from February 2028.
 */

export const DOMAIN = 'shop.example';
export const ACCOUNT_URI = 'https://acme-v02.api.letsencrypt.org/acme/acct/1234567890';

// --- Challenges -----------------------------------------------------------------------------

export type Challenge = 'http-01' | 'dns-01' | 'tls-alpn-01';

/** A wildcard can be proven only through DNS. */
export const canProve = (challenge: Challenge, identifier: string): boolean => challenge === 'dns-01' || !identifier.startsWith('*.');

// --- CAA ------------------------------------------------------------------------------------

export interface CaaRecord {
  tag: 'issue' | 'issuewild' | 'iodef';
  /** For example `letsencrypt.org; validationmethods=dns-01`, or `;` for nobody. */
  value: string;
}

export interface IssuanceRequest {
  ca: string;
  identifier: string;
  challenge: Challenge;
  account: string;
}

/** The records at the name itself, or at the closest parent that has any. */
export function relevantCaa(zone: Record<string, CaaRecord[]>, identifier: string): { at: string; records: CaaRecord[] } | undefined {
  const labels = identifier.replace(/^\*\./, '').split('.');
  for (let index = 0; index < labels.length; index++) {
    const name = labels.slice(index).join('.');
    const records = zone[name];
    if (records && records.length > 0) return { at: name, records };
  }
  return undefined;
}

export function caaAllows(zone: Record<string, CaaRecord[]>, request: IssuanceRequest): boolean {
  const found = relevantCaa(zone, request.identifier);
  if (!found) return true;
  const wild = found.records.filter((record) => record.tag === 'issuewild');
  const issue = found.records.filter((record) => record.tag === 'issue');
  // issuewild replaces issue for wildcard names, and only for those.
  const applicable = request.identifier.startsWith('*.') && wild.length > 0 ? wild : issue;
  if (applicable.length === 0) return true;
  return applicable.some((record) => {
    const [issuer = '', ...parameters] = record.value.split(';').map((part) => part.trim());
    if (issuer !== request.ca) return false;
    const parameter = (name: string) => parameters.find((part) => part.startsWith(`${name}=`))?.slice(name.length + 1);
    const account = parameter('accounturi');
    const methods = parameter('validationmethods');
    return (account === undefined || account === request.account) && (methods === undefined || methods.split(',').includes(request.challenge));
  });
}

// --- A renewal policy -----------------------------------------------------------------------

export interface RenewalPolicy {
  proof: 'http-01' | 'dns-01-zone' | 'dns-01-delegated';
  trigger: 'fixed-60' | 'every-run' | 'third' | 'ari';
  /** Hours between two runs of the client. */
  everyHours: number;
  reload: 'none' | 'hook';
  watch: 'job-mail' | 'file' | 'served';
  /** Alert when fewer days than this are left. */
  alertDays: number;
}

export const LIFETIME_DAYS = 45;
export const IDENTIFIERS = [DOMAIN, `*.${DOMAIN}`] as const;
/** The CA has to revoke within 24 hours, for example after a key compromise report or a serious mistake of its own. */
export const REVOCATION_HOURS = 24;
/** Certificates per exact set of identifiers and week. */
export const DUPLICATE_LIMIT = 5;
export const REPAIR_DAYS = 7;

export interface RenewalResult {
  issued: boolean;
  rateLimited: boolean;
  /** Days left when the client replaces the certificate; negative when it is already expired. */
  renewedWithLeft: number;
  servedExpires: boolean;
  /** Worst-case hours until the client has replaced a certificate that will be revoked; undefined when it is never told. */
  replacedAfterHours: number | undefined;
  /** Days of warning before expiry, for each silent failure; 0 when nobody notices. */
  warnTimerGone: number;
  warnReloadRefused: number;
  falseAlarm: boolean;
  zoneExposed: boolean;
}

export function playPolicy(policy: RenewalPolicy): RenewalResult {
  const challenge: Challenge = policy.proof === 'http-01' ? 'http-01' : 'dns-01';
  const issued = IDENTIFIERS.every((identifier) => canProve(challenge, identifier));
  const delayDays = policy.everyHours / 24;
  const rateLimited = policy.trigger === 'every-run' && 168 / policy.everyHours > DUPLICATE_LIMIT;
  const due = policy.trigger === 'fixed-60' ? LIFETIME_DAYS - 60 : policy.trigger === 'every-run' ? LIFETIME_DAYS : LIFETIME_DAYS / 3;
  const renewedWithLeft = due - delayDays;
  const sees = (failure: 'timer' | 'reload'): number => {
    // A job that no longer runs sends no mail, and a job that renewed a file is content with it.
    const noticed = policy.watch === 'served' || (policy.watch === 'file' && failure === 'timer');
    return noticed ? policy.alertDays : 0;
  };
  return {
    issued,
    rateLimited,
    renewedWithLeft,
    servedExpires: renewedWithLeft <= 0 || policy.reload === 'none' || rateLimited,
    replacedAfterHours: policy.trigger === 'ari' || (policy.trigger === 'every-run' && !rateLimited) ? policy.everyHours : undefined,
    warnTimerGone: sees('timer'),
    warnReloadRefused: sees('reload'),
    falseAlarm: policy.watch !== 'job-mail' && policy.alertDays >= renewedWithLeft,
    zoneExposed: policy.proof === 'dns-01-zone',
  };
}

// --- The stage ------------------------------------------------------------------------------

type NodeId = 'client' | 'ca' | 'dns' | 'old-dns' | 'log' | 'customer';

const NODES: Record<NodeId, TraceNode> = {
  client: { id: 'client', kind: 'server', label: L('Web server with ACME client', 'Web server có ACME client'), caption: '203.0.113.10', position: { x: 0, y: 130 } },
  ca: { id: 'ca', kind: 'service', label: L('Certificate authority', 'Tổ chức cấp chứng chỉ (CA)'), caption: 'letsencrypt.org', position: { x: 360, y: 40 } },
  dns: { id: 'dns', kind: 'dns', label: L('Public DNS', 'DNS công khai'), caption: 'ns1.new-dns.example', position: { x: 360, y: 230 } },
  'old-dns': { id: 'old-dns', kind: 'dns', label: L('Former DNS provider', 'Nhà cung cấp DNS cũ'), caption: 'ns1.old-dns.example', position: { x: 0, y: 290 } },
  log: { id: 'log', kind: 'storage', label: L('Certificate Transparency log', 'Nhật ký Certificate Transparency'), caption: 'RFC 6962', position: { x: 640, y: 40 } },
  customer: { id: 'customer', kind: 'client', label: L('Customer', 'Khách hàng'), caption: L('a browser', 'một trình duyệt'), position: { x: 0, y: -20 } },
};

const PAIRS: [NodeId, NodeId, string][] = [
  ['client', 'ca', 'ACME'],
  ['client', 'dns', 'DNS API'],
  ['ca', 'dns', 'DNS'],
  ['ca', 'log', 'HTTPS'],
  ['client', 'old-dns', 'DNS API'],
  ['customer', 'client', 'TLS'],
];

export function acmeStage(ids: NodeId[]): { nodes: TraceNode[]; links: TraceLink[]; lanes: string[] } {
  return {
    nodes: ids.map((id) => NODES[id]),
    links: PAIRS.filter(([a, b]) => ids.includes(a) && ids.includes(b)).map(([a, b, label]) => ({ id: `${a}-${b}`, a, b, label })),
    lanes: ids,
  };
}
