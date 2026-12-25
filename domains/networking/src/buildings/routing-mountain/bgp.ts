/**
 * A small path-vector model of BGP between a handful of autonomous systems.
 * Every speaker keeps one best route per prefix, applies import policy, the
 * decision process and export policy, and the rounds repeat until nothing
 * changes. Forwarding then uses longest-prefix match over the best routes, so
 * a more specific prefix wins whatever its attributes say.
 *
 * Left out: MED, origin code, communities, timers and equal-cost multipath.
 */

export interface Prefix {
  text: string;
  /** The first 48 bits of the address, enough for every prefix on this page. */
  high: number;
  length: number;
}

/** The first 48 bits of an IPv6 address. Handles `::` after the first groups, which is all we write here. */
export function high48(address: string): number {
  const [head = ''] = address.split('::');
  const groups = head.split(':');
  return [0, 1, 2].reduce((value, index) => value * 65536 + parseInt(groups[index] || '0', 16), 0);
}

export function prefix6(text: string): Prefix {
  const [address = '', length = '48'] = text.split('/');
  return { text, high: high48(address), length: Number(length) };
}

/** The top `length` bits of a 48-bit value. */
const top = (high: number, length: number) => Math.floor(high / 2 ** (48 - length));
export const covers = (outer: Prefix, inner: Prefix) => outer.length <= inner.length && top(outer.high, outer.length) === top(inner.high, outer.length);
export const matches = (prefix: Prefix, address: string) => top(prefix.high, prefix.length) === top(high48(address), prefix.length);

// --- RPKI --------------------------------------------------------------------------------

export interface Roa {
  prefix: string;
  maxLength: number;
  asn: number;
}

export type RpkiState = 'valid' | 'invalid' | 'not found';

/** RFC 6811: covered by no ROA is NotFound; covered but matched by none is Invalid. */
export function validate(roas: readonly Roa[], prefix: string, origin: number): RpkiState {
  const announced = prefix6(prefix);
  const covering = roas.filter((roa) => covers(prefix6(roa.prefix), announced));
  if (covering.length === 0) return 'not found';
  return covering.some((roa) => roa.asn === origin && announced.length <= roa.maxLength) ? 'valid' : 'invalid';
}

// --- Speakers and sessions ---------------------------------------------------------------

export interface Origination {
  prefix: string;
  /** What the announcement claims lies behind this AS. Empty for a genuine prefix. */
  tail?: number[];
  /** Announce to these neighbours only. */
  onlyTo?: string[];
}

export interface Speaker {
  id: string;
  asn: number;
  /** Final tie-breaker: the lowest wins. */
  routerId: number;
  originates: Origination[];
  /** Drops RPKI Invalid routes on import. */
  rov: boolean;
}

/** `b` is the customer of `a`, or both are routers of one AS. */
export interface Session {
  a: string;
  b: string;
  kind: 'customer' | 'ibgp';
}

export type Relation = 'customer' | 'provider' | 'ibgp';

export interface Route {
  prefix: string;
  path: number[];
  localPref: number;
  /** The neighbour this route was learned from, or `self`. */
  from: string;
  learned: 'local' | 'ebgp' | 'ibgp';
  relation?: Relation;
  /** The speaker packets must reach first; an iBGP route may name one this router cannot resolve. */
  nextHop: string;
  usable: boolean;
  /** An announcement whose packets this AS forwards by its less specific route. */
  fabricated: boolean;
}

export interface World {
  speakers: Speaker[];
  sessions: Session[];
  roas: Roa[];
  /** Policy of the shop’s own routers; everyone else follows the money (see `RELATION_PREF`). */
  shop: {
    asn: number;
    localPref: Record<string, number>;
    nextHopSelf: boolean;
    /** `own`: announce only what we originate. `none`: announce every best route. */
    exportFilter: 'own' | 'none';
    prepend: Record<string, number>;
    /** Static routes, one per router: prefix to neighbour. They beat BGP for the same prefix only. */
    statics?: { at: string; prefix: string; to: string }[];
  };
}

/** Customers pay, providers are paid: the usual local preference outside the shop. */
export const RELATION_PREF: Record<Relation, number> = { customer: 200, provider: 100, ibgp: 100 };

export type Rib = Record<string, Record<string, { best: Route | null; candidates: Route[] }>>;

export function neighboursOf(world: World, id: string): { id: string; relation: Relation }[] {
  return world.sessions.flatMap((session): { id: string; relation: Relation }[] => {
    if (session.a === id) return [{ id: session.b, relation: session.kind === 'ibgp' ? 'ibgp' : 'customer' }];
    if (session.b === id) return [{ id: session.a, relation: session.kind === 'ibgp' ? 'ibgp' : 'provider' }];
    return [];
  });
}

/** The step of the decision process that separates two routes. */
export type Reason = 'only route' | 'next hop reachable' | 'local preference' | 'local origin' | 'AS path length' | 'eBGP over iBGP' | 'router ID';

export function compareRoutes(a: Route, b: Route, routerId: (id: string) => number): { winner: Route; reason: Reason } {
  const steps: [Reason, number, number][] = [
    ['next hop reachable', a.usable ? 0 : 1, b.usable ? 0 : 1],
    ['local preference', -a.localPref, -b.localPref],
    ['local origin', a.learned === 'local' ? 0 : 1, b.learned === 'local' ? 0 : 1],
    ['AS path length', a.path.length, b.path.length],
    ['eBGP over iBGP', a.learned === 'ibgp' ? 1 : 0, b.learned === 'ibgp' ? 1 : 0],
    ['router ID', routerId(a.from), routerId(b.from)],
  ];
  for (const [reason, left, right] of steps) if (left !== right) return { winner: left < right ? a : b, reason };
  return { winner: a, reason: 'router ID' };
}

const speakerOf = (world: World, id: string): Speaker => {
  const found = world.speakers.find((speaker) => speaker.id === id);
  if (!found) throw new Error(`unknown speaker ${id}`);
  return found;
};

function exported(world: World, sender: Speaker, receiver: string, relation: Relation, route: Route): { path: number[]; localPref: number; nextHop: string } | null {
  if (relation === 'ibgp') {
    // A router passes on over iBGP only what it did not learn over iBGP.
    if (route.learned === 'ibgp') return null;
    return { path: route.path, localPref: route.localPref, nextHop: route.learned === 'local' || world.shop.nextHopSelf ? sender.id : route.nextHop };
  }
  if (route.learned === 'local') {
    const origination = sender.originates.find((item) => item.prefix === route.prefix);
    if (origination?.onlyTo && !origination.onlyTo.includes(receiver)) return null;
  } else if (sender.asn === world.shop.asn) {
    if (world.shop.exportFilter === 'own' && route.path.length > 0) return null;
  } else if (relation !== 'customer' && route.relation !== 'customer') {
    // What a provider told us is only for our customers. Breaking this rule is a route leak.
    return null;
  }
  const extra = sender.asn === world.shop.asn && route.path.length === 0 ? (world.shop.prepend[receiver] ?? 0) : 0;
  return { path: [...new Array<number>(1 + extra).fill(sender.asn), ...route.path], localPref: 100, nextHop: sender.id };
}

export function converge(world: World): Rib {
  const prefixes = [...new Set(world.speakers.flatMap((speaker) => speaker.originates.map((item) => item.prefix)))];
  const routerId = (id: string) => (id === 'self' ? 0 : speakerOf(world, id).routerId);
  // Speakers take turns and see each other's latest choice. Updating all at once could swing for ever
  // between two stable outcomes, which a leaking customer of two providers really can create.
  const rib: Rib = Object.fromEntries(world.speakers.map((speaker) => [speaker.id, {}]));
  for (let round = 0; round < 40; round += 1) {
    const before = JSON.stringify(rib);
    for (const speaker of world.speakers) {
      const table: Rib[string] = {};
      for (const prefix of prefixes) {
        const candidates: Route[] = [];
        const own = speaker.originates.find((item) => item.prefix === prefix);
        if (own) candidates.push({ prefix, path: own.tail ?? [], localPref: 100, from: 'self', learned: 'local', nextHop: speaker.id, usable: true, fabricated: own.tail !== undefined });
        for (const neighbour of neighboursOf(world, speaker.id)) {
          const offered = rib[neighbour.id]?.[prefix]?.best;
          if (!offered) continue;
          const back = neighboursOf(world, neighbour.id).find((item) => item.id === speaker.id);
          const update = exported(world, speakerOf(world, neighbour.id), speaker.id, back?.relation ?? 'provider', offered);
          if (!update) continue;
          if (neighbour.relation !== 'ibgp') {
            if (update.path.includes(speaker.asn)) continue;
            // The shop never accepts its own address space from outside, as every edge router should not.
            if (speaker.asn === world.shop.asn && speaker.originates.some((item) => covers(prefix6(item.prefix), prefix6(prefix)))) continue;
            if (speaker.rov && validate(world.roas, prefix, update.path[update.path.length - 1] ?? 0) === 'invalid') continue;
          }
          const shopPref = speaker.asn === world.shop.asn ? world.shop.localPref[neighbour.id] : undefined;
          candidates.push({
            prefix,
            path: update.path,
            localPref: neighbour.relation === 'ibgp' ? update.localPref : (shopPref ?? RELATION_PREF[neighbour.relation]),
            from: neighbour.id,
            learned: neighbour.relation === 'ibgp' ? 'ibgp' : 'ebgp',
            relation: neighbour.relation,
            nextHop: update.nextHop,
            // The link to a provider is known only to the router that holds it.
            usable: update.nextHop === neighbour.id,
            fabricated: false,
          });
        }
        const usable = candidates.filter((route) => route.usable);
        const best = usable.reduce<Route | null>((current, route) => (current ? compareRoutes(current, route, routerId).winner : route), null);
        table[prefix] = { best, candidates };
      }
      rib[speaker.id] = table;
    }
    if (JSON.stringify(rib) === before) return rib;
  }
  throw new Error('BGP model did not converge');
}

// --- Forwarding --------------------------------------------------------------------------

export interface Journey {
  /** Speakers visited, the first one included. */
  hops: string[];
  outcome: 'delivered' | 'no-route' | 'loop';
  /** The prefix the first router matched. */
  matched?: string;
}

export function lookup(world: World, rib: Rib, at: string, address: string): { prefix: string; next: string | null } | null {
  const table = Object.values(rib[at] ?? {})
    .map((entry) => entry.best)
    .filter((route): route is Route => route !== null && !route.fabricated && matches(prefix6(route.prefix), address))
    .map((route) => ({ prefix: route.prefix, next: route.learned === 'local' ? null : route.from, admin: 1 }));
  for (const item of world.shop.statics ?? []) if (item.at === at && matches(prefix6(item.prefix), address)) table.push({ prefix: item.prefix, next: item.to, admin: 0 });
  table.sort((a, b) => prefix6(b.prefix).length - prefix6(a.prefix).length || a.admin - b.admin);
  return table[0] ? { prefix: table[0].prefix, next: table[0].next } : null;
}

export function forward(world: World, rib: Rib, from: string, address: string): Journey {
  const hops = [from];
  let matched: string | undefined;
  for (let at = from; hops.length <= 12; ) {
    const hit = lookup(world, rib, at, address);
    matched ??= hit?.prefix;
    if (!hit) return { hops, outcome: 'no-route', matched };
    if (hit.next === null) return { hops, outcome: 'delivered', matched };
    hops.push(hit.next);
    at = hit.next;
  }
  return { hops, outcome: 'loop', matched };
}
