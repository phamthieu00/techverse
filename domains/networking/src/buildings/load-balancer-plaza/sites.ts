import { L, type LocalizedText } from '@techverse/i18n';

/**
 * Three sites, five groups of users, and the two ways to steer one to the
 * other. Anycast leaves the choice to BGP, which compares preference and path
 * length and never measures latency. DNS steering picks the fastest site for
 * the address it can see, which is the resolver’s unless the query carries the
 * client’s subnet.
 */
export type SiteId = 'sin' | 'fra' | 'iad';
export const SITE_IDS: readonly SiteId[] = ['sin', 'fra', 'iad'];

export interface Site {
  id: SiteId;
  name: LocalizedText;
  /** The site’s own address, used when DNS does the steering. */
  unicast: string;
}

export const SITES: Record<SiteId, Site> = {
  sin: { id: 'sin', name: L('Singapore', 'Singapore'), unicast: '192.0.2.10' },
  fra: { id: 'fra', name: L('Frankfurt', 'Frankfurt'), unicast: '192.0.2.20' },
  iad: { id: 'iad', name: L('Virginia', 'Virginia'), unicast: '192.0.2.30' },
};

/** The address that all three sites announce when anycast does the steering. */
export const ANYCAST = '203.0.113.10';
export const ANYCAST_PREFIX = '203.0.113.0/24';

type PerSite<T> = Record<SiteId, T>;

export interface UserGroup {
  id: string;
  name: LocalizedText;
  /** Thousand requests per second. */
  load: number;
  rtt: PerSite<number>;
  resolver: {
    /** Round-trip times from the resolver: all that DNS steering can see without ECS. */
    rtt: PerSite<number>;
    sendsEcs: boolean;
    /** Some resolvers raise short TTLs to a minimum of their own, in seconds. */
    minTtl: number;
  };
  /** How the users’ provider sees the anycast prefix from each site. */
  routes: PerSite<{ pref: number; path: number }>;
}

const perSite = <T>(sin: T, fra: T, iad: T): PerSite<T> => ({ sin, fra, iad });
const route = (path: number, pref = 100) => ({ pref, path });

/** A group whose resolver stands next to its users. */
const local = (rtt: PerSite<number>, minTtl = 0): UserGroup['resolver'] => ({ rtt, sendsEcs: false, minTtl });

const HANOI = perSite(45, 210, 250);
const BERLIN = perSite(165, 12, 95);
const NEW_YORK = perSite(235, 85, 10);
const SAO_PAULO = perSite(330, 200, 120);

export const GROUPS: readonly UserGroup[] = [
  // This provider peers directly with the Singapore site and prefers that route whatever its length.
  { id: 'hanoi', name: L('Hanoi', 'Hà Nội'), load: 18, rtt: HANOI, resolver: local(HANOI), routes: perSite(route(1, 200), route(3), route(4)) },
  // These users have a public resolver whose nearest node is in Virginia. It does send the client subnet.
  { id: 'sydney', name: L('Sydney', 'Sydney'), load: 8, rtt: perSite(95, 270, 205), resolver: { rtt: perSite(235, 90, 2), sendsEcs: true, minTtl: 0 }, routes: perSite(route(2), route(3), route(3)) },
  { id: 'berlin', name: L('Berlin', 'Berlin'), load: 22, rtt: BERLIN, resolver: local(BERLIN), routes: perSite(route(4), route(2), route(3)) },
  { id: 'newyork', name: L('New York', 'New York'), load: 27, rtt: NEW_YORK, resolver: local(NEW_YORK), routes: perSite(route(4), route(3), route(2)) },
  // Two routes: a short AS path to far-away Frankfurt, a longer one to Virginia.
  { id: 'saopaulo', name: L('São Paulo', 'São Paulo'), load: 3, rtt: SAO_PAULO, resolver: local(SAO_PAULO, 300), routes: perSite(route(5), route(2), route(3)) },
];

export function group(id: string): UserGroup {
  const found = GROUPS.find((item) => item.id === id);
  if (!found) throw new Error(`unknown group ${id}`);
  return found;
}

/** Best path: highest preference, then shortest AS path, then the nearer exit. Null when nobody announces the prefix. */
export function anycastSite(users: UserGroup, announcing: readonly SiteId[], prepend: Partial<PerSite<number>> = {}): SiteId | null {
  const length = (site: SiteId) => users.routes[site].path + (prepend[site] ?? 0);
  const ranked = [...announcing].sort((a, b) => users.routes[b].pref - users.routes[a].pref || length(a) - length(b) || users.rtt[a] - users.rtt[b]);
  return ranked[0] ?? null;
}

/** The answer of an authoritative server that knows latencies. With no healthy site left it fails open and uses all of them. */
export function dnsSite(users: UserGroup, healthy: readonly SiteId[], ecs: boolean): SiteId {
  const seen = ecs && users.resolver.sendsEcs ? users.rtt : users.resolver.rtt;
  const candidates = healthy.length > 0 ? healthy : SITE_IDS;
  return candidates.reduce((best, site) => (seen[site] < seen[best] ? site : best), candidates[0] ?? 'fra');
}

/** Worst case: the site dies just after a probe, and `fails` probes in a row have to fail. */
export const detectSeconds = (interval: number, fails: number) => interval * fails;

/** Worst case for a client that asks again when its answer expires. */
export const dnsMoveSeconds = (users: UserGroup, detect: number, ttl: number) => detect + Math.max(ttl, users.resolver.minTtl);
