/**
 * A design of a whole system: which parts it has, how big each one is, and how
 * many of it there are. It is plain data and never changes in place. How the
 * parts are wired follows from which ones are there (`engine/flow.ts`).
 */

/** Where it stands: in rooms of your own, or in rented ones. */
export type Side = 'onprem' | 'cloud';
export const SIDES: readonly Side[] = ['onprem', 'cloud'];

/** In the order in which a request meets them, then what works behind the scenes. */
export const PART_IDS = [
  'dns', 'cdn', 'waf',
  'line', 'firewall', 'lb', 'gateway',
  'app', 'worker', 'cluster',
  'cache', 'pooler', 'db', 'replica', 'search', 'queue', 'storage',
  'monitoring', 'backup', 'cicd', 'secrets', 'access', 'power', 'dr',
] as const;
export type PartId = (typeof PART_IDS)[number];

export interface Placed {
  /** The id of one of the sizes the part comes in on this side. */
  size: string;
  /** Machines that share the work, shards of a data store, or the two of a pair. */
  count: number;
  /** Shards only: each has a copy that takes over. */
  standby?: boolean;
  /** Cloud only: the autoscaler may go up to this many. */
  max?: number;
}

/** Server rooms on one side, availability zones on the other. */
export type Zones = 1 | 2 | 3;

export interface Plan {
  side: Side;
  zones: Zones;
  /** There is always an application; everything else is a decision. */
  parts: { app: Placed } & Partial<Record<PartId, Placed>>;
}

export const has = (plan: Plan, id: PartId): boolean => plan.parts[id] !== undefined;

/** The parts of a design, in the order of `PART_IDS`. */
export const partsOf = (plan: Plan): PartId[] => PART_IDS.filter((id) => has(plan, id));

export function withPart(plan: Plan, id: PartId, placed: Placed): Plan {
  return { ...plan, parts: { ...plan.parts, [id]: placed } };
}

/** The application cannot be taken away. */
export function without(plan: Plan, id: PartId): Plan {
  if (id === 'app') return plan;
  const parts = { ...plan.parts };
  delete parts[id];
  return { ...plan, parts };
}
