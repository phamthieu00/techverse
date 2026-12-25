import { judge, keySet, NEW_KEYS, OLD_KEYS, type KeySet, type Status } from './dnssec';

/**
 * Moving a signed zone from one DNS provider to another, seen by a population
 * of resolvers with caches of different ages. Time runs in half hours.
 *
 * Simplified on purpose: a resolver keeps the delegation for its full TTL and
 * asks nobody else when a server is gone; three out of four use the TTL of the
 * zone's own NS records, the rest the registry's; 40% validate. Addresses have
 * short TTLs, so every step fetches one from the provider the resolver believes in.
 */

export const PARENT_NS_TTL = 48;
export const DS_TTL = 24;
/** NS and DNSKEY TTL in the zone before anybody touches it, in hours. */
export const ORIGINAL_TTL = 24;
export const STEP = 0.5;
export const RESOLVERS = 48;

export type Provider = 'old' | 'new';
/** What happens to the DS record: nothing, swapped with the NS, removed first, or both keys at once. */
export type DsPlan = 'keep' | 'swap' | 'insecure' | 'multi';

export interface MovePlan {
  /** NS and DNSKEY TTL during the move, in hours. */
  ttl: number;
  /** Hours between lowering the TTL and changing the NS. */
  ttlLead: number;
  ds: DsPlan;
  /** Hours between the first DS change and the NS change; only for `insecure` and `multi`. */
  dsLead: number;
  /** Hours the old provider keeps answering after the NS change. */
  overlap: number;
}

export interface Schedule {
  lower: number;
  dsChange: number;
  move: number;
  off: number;
}

export function schedule(plan: MovePlan): Schedule {
  const prepares = plan.ds === 'insecure' || plan.ds === 'multi';
  const move = Math.max(plan.ttlLead, prepares ? plan.dsLead : 0);
  return { lower: move - plan.ttlLead, dsChange: prepares ? move - plan.dsLead : move, move, off: move + plan.overlap };
}

interface Published {
  ns: Provider;
  ds: number[];
  zones: Record<Provider, { up: boolean; keys: KeySet; signer: number }>;
  ttl: number;
}

const OLD_TAG = OLD_KEYS.ksk.tag;
const NEW_TAG = NEW_KEYS.ksk.tag;

export function publishedAt(plan: MovePlan, when: Schedule, t: number): Published {
  const moved = t >= when.move;
  const finished = t >= when.off;
  const between = t >= when.dsChange && !finished;
  const ds = {
    keep: [OLD_TAG],
    swap: moved ? [NEW_TAG] : [OLD_TAG],
    insecure: finished ? [NEW_TAG] : between ? [] : [OLD_TAG],
    multi: finished ? [NEW_TAG] : between ? [OLD_TAG, NEW_TAG] : [OLD_TAG],
  }[plan.ds];
  const shared = plan.ds === 'multi' && between;
  return {
    ns: moved ? 'new' : 'old',
    ds,
    zones: {
      old: { up: !finished, keys: shared ? keySet(OLD_KEYS.ksk, OLD_KEYS.zsk, NEW_KEYS.zsk) : keySet(OLD_KEYS.ksk, OLD_KEYS.zsk), signer: OLD_KEYS.zsk.tag },
      new: { up: true, keys: shared ? keySet(NEW_KEYS.ksk, NEW_KEYS.zsk, OLD_KEYS.zsk) : keySet(NEW_KEYS.ksk, NEW_KEYS.zsk), signer: NEW_KEYS.zsk.tag },
    },
    ttl: t >= when.lower ? plan.ttl : ORIGINAL_TTL,
  };
}

interface Cached<T> {
  value: T;
  expires: number;
}

export type Result = Status | 'unreachable' | 'unchecked';

export interface Census {
  t: number;
  /** Resolvers that ask the new provider. */
  onNew: number;
  bogus: number;
  unreachable: number;
  /** Validating resolvers that got a fully checked answer. */
  secure: number;
}

export interface MoveRun {
  when: Schedule;
  census: Census[];
  /** Largest share of resolvers failing at the same time, 0..1. */
  worst: number;
  failingHours: number;
  /** Share of resolvers on the new provider two hours after the change. */
  followed: number;
  /** Hours without any DS record at the parent. */
  unsignedHours: number;
  /** Hours from the first change until the old provider is switched off. */
  totalHours: number;
  endsSigned: boolean;
}

export const validates = (index: number) => index % 5 < 2;
const VALIDATORS = Array.from({ length: RESOLVERS }, (_, index) => index).filter(validates).length;

export function runMove(plan: MovePlan): MoveRun {
  const when = schedule(plan);
  const end = when.off + 2 * PARENT_NS_TTL;
  const age = (index: number, factor: number, shift: number) => ((index * factor + shift) % RESOLVERS) / RESOLVERS;
  const start = publishedAt(plan, when, -STEP);
  const resolvers = Array.from({ length: RESOLVERS }, (_, index) => {
    const parentTtl = index % 4 === 0;
    return {
      parentTtl,
      checks: validates(index),
      ns: { value: start.ns, expires: (parentTtl ? PARENT_NS_TTL : ORIGINAL_TTL) * (1 - age(index, 17, 0)) } as Cached<Provider>,
      ds: { value: start.ds, expires: DS_TTL * (1 - age(index, 29, 5)) } as Cached<number[]>,
      keys: { value: start.zones.old.keys, expires: ORIGINAL_TTL * (1 - age(index, 11, 9)) } as Cached<KeySet>,
    };
  });
  const census: Census[] = [];
  for (let t = 0; t <= end; t += STEP) {
    const now = publishedAt(plan, when, t);
    const counts: Census = { t, onNew: 0, bogus: 0, unreachable: 0, secure: 0 };
    for (const resolver of resolvers) {
      if (resolver.ns.expires <= t) resolver.ns = { value: now.ns, expires: t + (resolver.parentTtl ? PARENT_NS_TTL : now.ttl) };
      const provider = resolver.ns.value;
      if (provider === 'new') counts.onNew += 1;
      const zone = now.zones[provider];
      if (!zone.up) {
        counts.unreachable += 1;
        continue;
      }
      if (!resolver.checks) continue;
      if (resolver.ds.expires <= t) resolver.ds = { value: now.ds, expires: t + DS_TTL };
      if (resolver.keys.expires <= t && resolver.ds.value.length > 0) resolver.keys = { value: zone.keys, expires: t + now.ttl };
      const verdict = judge(resolver.ds.value, resolver.keys.value, { signer: zone.signer });
      if (verdict.status === 'bogus') counts.bogus += 1;
      if (verdict.status === 'secure') counts.secure += 1;
    }
    census.push(counts);
  }
  const failing = census.map((entry) => (entry.bogus + entry.unreachable) / RESOLVERS);
  const last = census[census.length - 1] as Census;
  return {
    when,
    census,
    worst: Math.max(...failing),
    failingHours: failing.filter((share) => share > 0).length * STEP,
    followed: at(census, when.move + 2).onNew / RESOLVERS,
    unsignedHours: plan.ds === 'insecure' ? when.off - when.dsChange : 0,
    totalHours: when.off,
    endsSigned: last.secure === VALIDATORS,
  };
}

/** The census at the given hour, or the last one before it. */
export function at(census: readonly Census[], hour: number): Census {
  return census[Math.min(census.length - 1, Math.max(0, Math.floor(hour / STEP)))] as Census;
}
