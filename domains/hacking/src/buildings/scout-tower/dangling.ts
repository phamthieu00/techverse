/**
 * Names, the things they point at, and who holds those things now. A record
 * says where to go; it knows nothing about whether the owner of the target has
 * changed since it was written. Everything the three units show about a
 * forgotten record is computed here.
 */

export const DOMAIN = 'paperboat.example';
export const PROMO = `promo.${DOMAIN}`;
export const SHOP = `shop.${DOMAIN}`;
/** A label at a fictional hosting provider: free for anyone once it is released. */
export const PAGES_TARGET = 'paperboat-promo.pagehost.example';
export const PAGES_IP = '198.51.100.30';

export type RecordType = 'CNAME' | 'A' | 'NS';
export type Holder = 'paperboat' | 'nobody' | 'stranger';

export interface DnsRecord {
  name: string;
  type: RecordType;
  target: string;
  /** In hours, to keep the arithmetic readable. */
  ttlHours: number;
}

export interface World {
  records: DnsRecord[];
  /** Who holds each target at the provider. A target that is missing is held by nobody. */
  holders: Record<string, Holder>;
  /** The hosting provider asks for a TXT record before it serves a name below this domain. */
  verifiedDomain?: string;
}

export const promoRecord: DnsRecord = { name: PROMO, type: 'CNAME', target: PAGES_TARGET, ttlHours: 1 };

export const healthyWorld = (): World => ({ records: [promoRecord], holders: { [PAGES_TARGET]: 'paperboat' } });

/** `gone` means NXDOMAIN; `empty` means the provider answers that it has no such site. */
export type Answer = 'paperboat' | 'stranger' | 'empty' | 'gone';

export function whoAnswers(world: World, name: string): Answer {
  const record = world.records.find((entry) => entry.name === name);
  if (!record) return 'gone';
  const holder = world.holders[record.target] ?? 'nobody';
  return holder === 'nobody' ? 'empty' : holder;
}

/**
 * Verifying a domain covers the names directly below it, as GitHub Pages
 * documents for its own check. A name two levels down is not covered.
 */
export function coveredByVerification(name: string, verified: string | undefined): boolean {
  if (!verified) return false;
  const [, ...parent] = name.split('.');
  return name === verified || parent.join('.') === verified;
}

/** A stranger asks the provider for a released target and wants it to serve `name`. */
export function claim(world: World, target: string, name: string): { world: World; accepted: boolean } {
  const free = (world.holders[target] ?? 'nobody') === 'nobody';
  if (!free || coveredByVerification(name, world.verifiedDomain)) return { world, accepted: false };
  return { world: { ...world, holders: { ...world.holders, [target]: 'stranger' } }, accepted: true };
}

export const removeRecord = (world: World, name: string): World => ({ ...world, records: world.records.filter((record) => record.name !== name) });
export const releaseTarget = (world: World, target: string): World => ({ ...world, holders: { ...world.holders, [target]: 'nobody' } });

/**
 * Whether a certificate authority would issue for the name. It asks for proof
 * of control over what the name serves, and whoever answers can give it.
 */
export const canGetCertificate = (world: World, name: string): Answer => whoAnswers(world, name);

export interface CookieRule {
  name: string;
  /** Set when the cookie carries a Domain attribute; otherwise it is host-only. */
  domain?: string;
  setBy: string;
}

export const WIDE_COOKIE: CookieRule = { name: 'session', domain: DOMAIN, setBy: SHOP };
export const HOST_COOKIE: CookieRule = { name: '__Host-session', setBy: SHOP };

/** RFC 6265 domain matching: the exact host, or any subdomain when Domain is set. */
export function cookieSentTo(cookie: CookieRule, host: string): boolean {
  if (!cookie.domain) return host === cookie.setBy;
  return host === cookie.domain || host.endsWith(`.${cookie.domain}`);
}

export const setCookieLine = (cookie: CookieRule): string =>
  `Set-Cookie: ${cookie.name}=…; ${cookie.domain ? `Domain=${cookie.domain}; ` : ''}Path=/; Secure; HttpOnly; SameSite=Lax`;

/**
 * How long somebody can still be sent to a target that has already been
 * released. Removing the record first helps only if the caches have forgotten
 * it by the time the target goes.
 */
export function exposedHours(order: 'resource-first' | 'record-first', gapHours: number, ttlHours: number): number {
  return order === 'resource-first' ? gapHours + ttlHours : Math.max(0, ttlHours - gapHours);
}
