/**
 * A small model of e-mail authentication as a receiving server performs it:
 * SPF (RFC 7208), DKIM (RFC 6376) and DMARC (RFC 7489). DNS is a plain object,
 * so every verdict in this building is computed from published records.
 *
 * Left out on purpose: IPv6, SPF macros, `exists` and `redirect`, real
 * signatures (a DKIM key is an opaque string here), and the DMARC `pct` tag.
 */

export interface Zone {
  /** TXT records by name. */
  txt: Record<string, string[]>;
  /** Addresses of a domain's MX hosts, already resolved. */
  mx: Record<string, string[]>;
}

// --- Addresses ---------------------------------------------------------------

function ipToNumber(ip: string): number {
  return ip.split('.').reduce((value, octet) => value * 256 + Number(octet), 0);
}

export function inCidr(ip: string, cidr: string): boolean {
  const [base = '', bits = '32'] = cidr.split('/');
  const size = 2 ** (32 - Number(bits));
  return Math.floor(ipToNumber(ip) / size) === Math.floor(ipToNumber(base) / size);
}

export function domainOf(address: string): string {
  return address.slice(address.lastIndexOf('@') + 1).toLowerCase();
}

/**
 * The organizational domain: one label below the public suffix. Every name in
 * this building ends in `.example`, so that is always the last two labels. A
 * real receiver consults the Public Suffix List.
 */
export function organizationalDomain(domain: string): string {
  return domain.split('.').slice(-2).join('.');
}

// --- SPF ---------------------------------------------------------------------

export type SpfResult = 'pass' | 'fail' | 'softfail' | 'neutral' | 'none' | 'permerror';

export interface SpfVerdict {
  result: SpfResult;
  /** The mechanism that decided, e.g. `include:_spf.deskhand.example`. */
  matched?: string;
  /** Mechanisms that cost a DNS lookup. More than ten is a permanent error. */
  lookups: number;
}

export const SPF_LOOKUP_LIMIT = 10;

const QUALIFIER: Record<string, SpfResult> = { '+': 'pass', '-': 'fail', '~': 'softfail', '?': 'neutral' };

export function spfRecord(zone: Zone, domain: string): string[] {
  return (zone.txt[domain] ?? []).filter((record) => record === 'v=spf1' || record.startsWith('v=spf1 '));
}

class PermError extends Error {}

export function checkSpf(zone: Zone, ip: string, domain: string): SpfVerdict {
  const budget = { used: 0 };
  const spend = () => {
    budget.used += 1;
    if (budget.used > SPF_LOOKUP_LIMIT) throw new PermError('too many DNS lookups');
  };

  const evaluate = (name: string): { result: SpfResult; matched?: string } => {
    const records = spfRecord(zone, name);
    if (records.length === 0) return { result: 'none' };
    if (records.length > 1) throw new PermError('more than one SPF record');
    for (const term of (records[0] ?? '').split(/\s+/).slice(1)) {
      const qualifier = QUALIFIER[term[0] ?? ''] ? (term[0] ?? '+') : '+';
      const mechanism = QUALIFIER[term[0] ?? ''] ? term.slice(1) : term;
      const separator = mechanism.indexOf(':');
      const kind = separator === -1 ? mechanism : mechanism.slice(0, separator);
      const argument = separator === -1 ? undefined : mechanism.slice(separator + 1);
      let match: boolean;
      switch (kind) {
        case 'all':
          match = true;
          break;
        case 'ip4':
          match = inCidr(ip, argument ?? '');
          break;
        case 'mx':
          spend();
          match = (zone.mx[argument ?? name] ?? []).includes(ip);
          break;
        case 'include': {
          spend();
          // An include only ever contributes a pass; its own `all` does not leak out.
          const inner = evaluate(argument ?? '').result;
          if (inner === 'none') throw new PermError(`include target ${argument} has no SPF record`);
          match = inner === 'pass';
          break;
        }
        default:
          throw new PermError(`unknown mechanism ${kind}`);
      }
      if (match) return { result: QUALIFIER[qualifier] ?? 'pass', matched: term };
    }
    return { result: 'neutral' };
  };

  try {
    const { result, matched } = evaluate(domain);
    return { result, lookups: budget.used, ...(matched ? { matched } : {}) };
  } catch (error) {
    if (error instanceof PermError) return { result: 'permerror', lookups: budget.used };
    throw error;
  }
}

// --- DKIM --------------------------------------------------------------------

export interface DkimSignature {
  /** `d=`: the domain that takes responsibility for the message. */
  domain: string;
  /** `s=`: which of that domain's keys was used. */
  selector: string;
  /** Stands in for the private key; it verifies against `p=` in DNS. */
  key: string;
}

export type DkimResult = 'pass' | 'fail' | 'none';

export function dkimName(signature: Pick<DkimSignature, 'domain' | 'selector'>): string {
  return `${signature.selector}._domainkey.${signature.domain}`;
}

export function checkDkim(zone: Zone, signature: DkimSignature | undefined, altered = false): DkimResult {
  if (!signature) return 'none';
  const published = (zone.txt[dkimName(signature)] ?? []).some((record) => record.split(/;\s*/).includes(`p=${signature.key}`));
  return published && !altered ? 'pass' : 'fail';
}

// --- DMARC -------------------------------------------------------------------

export type Policy = 'none' | 'quarantine' | 'reject';
export type Alignment = 'r' | 's';

export interface DmarcRecord {
  policy: Policy;
  adkim: Alignment;
  aspf: Alignment;
  /** The name the record was found at. */
  at: string;
}

/** Looks at the exact domain first, then at the organizational domain. */
export function findDmarc(zone: Zone, fromDomain: string): DmarcRecord | undefined {
  const organization = organizationalDomain(fromDomain);
  for (const domain of new Set([fromDomain, organization])) {
    const record = (zone.txt[`_dmarc.${domain}`] ?? []).find((text) => text.startsWith('v=DMARC1'));
    if (!record) continue;
    const tags = Object.fromEntries(record.split(/;\s*/).filter(Boolean).map((tag) => tag.split('=').map((part) => part.trim()) as [string, string]));
    // A subdomain without its own record follows `sp`, and `p` when `sp` is absent.
    const policy = (domain !== fromDomain && tags.sp ? tags.sp : tags.p) as Policy;
    return { policy, adkim: tags.adkim === 's' ? 's' : 'r', aspf: tags.aspf === 's' ? 's' : 'r', at: `_dmarc.${domain}` };
  }
  return undefined;
}

export function aligned(fromDomain: string, authenticated: string, mode: Alignment): boolean {
  return mode === 's' ? fromDomain === authenticated : organizationalDomain(fromDomain) === organizationalDomain(authenticated);
}

// --- One message at the receiving server ---------------------------------------

export interface Message {
  /** The address in the visible From: header (RFC5322.From). */
  from: string;
  /** The envelope sender given in MAIL FROM (RFC5321.MailFrom). SPF checks this one. */
  mailFrom: string;
  /** The address the connection came from. */
  ip: string;
  signature?: DkimSignature;
  /** Changed on the way, which breaks any signature. */
  altered?: boolean;
}

export type Disposition = 'inbox' | 'spam' | 'rejected';

export interface MailVerdict {
  spf: SpfVerdict;
  spfAligned: boolean;
  dkim: DkimResult;
  dkimAligned: boolean;
  /** `none` when the From: domain publishes no policy. */
  dmarc: 'pass' | 'fail' | 'none';
  record?: DmarcRecord;
  disposition: Disposition;
}

/**
 * DMARC passes when at least one of SPF and DKIM both passes and is aligned
 * with the From: domain. Only then does the published policy matter.
 */
export function judge(zone: Zone, message: Message): MailVerdict {
  const fromDomain = domainOf(message.from);
  const envelope = domainOf(message.mailFrom);
  const record = findDmarc(zone, fromDomain);
  const spf = checkSpf(zone, message.ip, envelope);
  const dkim = checkDkim(zone, message.signature, message.altered);
  const spfAligned = spf.result === 'pass' && aligned(fromDomain, envelope, record?.aspf ?? 'r');
  const dkimAligned = dkim === 'pass' && message.signature !== undefined && aligned(fromDomain, message.signature.domain, record?.adkim ?? 'r');
  const dmarc = !record ? 'none' : spfAligned || dkimAligned ? 'pass' : 'fail';
  const disposition: Disposition = dmarc !== 'fail' || record?.policy === 'none' ? 'inbox' : record?.policy === 'reject' ? 'rejected' : 'spam';
  return { spf, spfAligned, dkim, dkimAligned, dmarc, disposition, ...(record ? { record } : {}) };
}

/** The header a receiver adds, in the format of RFC 8601. */
export function authenticationResults(receiver: string, message: Message, verdict: MailVerdict): string[] {
  const { signature } = message;
  return [
    `Authentication-Results: ${receiver};`,
    `  spf=${verdict.spf.result} smtp.mailfrom=${domainOf(message.mailFrom)};`,
    signature ? `  dkim=${verdict.dkim} header.d=${signature.domain} header.s=${signature.selector};` : '  dkim=none;',
    verdict.record
      ? `  dmarc=${verdict.dmarc} (p=${verdict.record.policy}) header.from=${domainOf(message.from)}`
      : `  dmarc=none header.from=${domainOf(message.from)}`,
  ];
}
