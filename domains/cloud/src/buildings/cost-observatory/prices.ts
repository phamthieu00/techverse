/**
 * The price table of this building and the arithmetic on top of it. Every bill
 * in the lesson, the scenarios, the lab and the challenge is usage multiplied
 * by a number from here; nothing is typed in twice.
 *
 * Prices are public list prices for eu-west-1 (Ireland), Linux, shared tenancy,
 * in USD without tax, read from the AWS price list files on 24 December 2026.
 * Savings Plans and Reserved Instance rates are for one year, No Upfront. The
 * Spot price moves all the time; this one is a snapshot from the same day.
 */

export const PRICES_AS_OF = '2026-12-24';

/** The average month AWS uses in its own estimates: 365 × 24 / 12. */
export const HOURS_PER_MONTH = 730;
export const HOURS_PER_WEEK = 168;
export const DAYS_PER_MONTH = HOURS_PER_MONTH / 24;

export interface InstancePrice {
  vcpu: number;
  memoryGiB: number;
  /** USD per hour. */
  onDemand: number;
}

export const INSTANCES = {
  'm7g.large': { vcpu: 2, memoryGiB: 8, onDemand: 0.091 },
  'm7g.xlarge': { vcpu: 4, memoryGiB: 16, onDemand: 0.1819 },
  'm7g.2xlarge': { vcpu: 8, memoryGiB: 32, onDemand: 0.3638 },
  'r7g.large': { vcpu: 2, memoryGiB: 16, onDemand: 0.1199 },
  'm8g.large': { vcpu: 2, memoryGiB: 8, onDemand: 0.10004 },
} as const satisfies Record<string, InstancePrice>;

/** What one hour of a `large` costs under each commitment, one year, No Upfront. */
export const COMMITTED = {
  'm7g.large': { computeSp: 0.069, instanceSp: 0.0602, standardRi: 0.0602, computeSp3y: 0.0478, instanceSp3y: 0.0413 },
  'm8g.large': { computeSp: 0.07593, instanceSp: 0.06618 },
} as const;

/** m7g.large, 24 December 2026. */
export const SPOT_M7G_LARGE = 0.0347;

export const PRICE = {
  natHour: 0.048,
  natGB: 0.048,
  /** Charged on the way out of one zone and again on the way into the other. */
  crossZoneGB: 0.01,
  /** To another commercial region such as Frankfurt or Virginia; only the sending side pays. */
  crossRegionGB: 0.02,
  interfaceEndpointHour: 0.011,
  interfaceEndpointGB: 0.01,
  publicIpv4Hour: 0.005,
  albHour: 0.0252,
  lcuHour: 0.008,
  gp3GBMonth: 0.088,
  snapshotGBMonth: 0.05,
  s3StandardGBMonth: 0.023,
  customMetricMonth: 0.3,
} as const;

/** Internet egress: 100 GB a month are free across the account, then prices fall by tier. */
const EGRESS_TIERS = [
  { gb: 100, usd: 0 },
  { gb: 10_240, usd: 0.09 },
  { gb: 40_960, usd: 0.085 },
  { gb: 102_400, usd: 0.07 },
  { gb: Number.POSITIVE_INFINITY, usd: 0.05 },
] as const;

export const round2 = (usd: number) => Math.round(usd * 100) / 100;

export function egressCost(gb: number): number {
  let left = gb;
  let usd = 0;
  for (const tier of EGRESS_TIERS) {
    const part = Math.min(left, tier.gb);
    usd += part * tier.usd;
    left -= part;
  }
  return usd;
}

/** Traffic between two zones pays the same price in both directions, once per side. */
export const crossZoneCost = (gb: number) => gb * 2 * PRICE.crossZoneGB;

// --- Commitments ----------------------------------------------------------------------------

/** The share of hours an instance must run before paying for all of them is cheaper. */
export const breakEven = (committed: number, onDemand: number) => committed / onDemand;

export interface HourCharge {
  /** Usage the commitment paid for, valued at the committed rate. */
  used: number;
  /** Commitment nobody used in this hour. It does not carry over to the next one. */
  unused: number;
  /** Instances the commitment covered, which may be a fraction. */
  covered: number;
  /** What the rest cost at the On-Demand price. */
  overflow: number;
}

/** One hour of a Savings Plan: the commitment covers usage at `rate` until it runs out. */
export function chargeHour(instances: number, commitment: number, rate: number, onDemand: number): HourCharge {
  const covered = rate > 0 ? Math.min(instances, commitment / rate) : 0;
  const used = covered * rate;
  return { used, unused: commitment - used, covered, overflow: (instances - covered) * onDemand };
}

export interface PlanBill {
  /** USD a month. */
  commitment: number;
  overflow: number;
  total: number;
  /** What the same hours would have cost without the plan. */
  onDemandEquivalent: number;
  /** Used commitment ÷ commitment. 1 when there is no commitment. */
  utilisation: number;
  /** Covered usage ÷ eligible usage, both at On-Demand prices. */
  coverage: number;
}

/** A month of the same `profile` over and over: running instances for each hour of a day or a week. */
export function planBill(profile: readonly number[], commitment: number, rate: number, onDemand: number): PlanBill {
  const hours = profile.map((instances) => chargeHour(instances, commitment, rate, onDemand));
  const sum = (pick: (hour: HourCharge) => number) => hours.reduce((total, hour) => total + pick(hour), 0);
  const scale = HOURS_PER_MONTH / profile.length;
  const running = profile.reduce((total, instances) => total + instances, 0);
  const paid = commitment * HOURS_PER_MONTH;
  const overflow = sum((hour) => hour.overflow) * scale;
  return {
    commitment: paid,
    overflow,
    total: paid + overflow,
    onDemandEquivalent: running * onDemand * scale,
    utilisation: commitment > 0 ? sum((hour) => hour.used) / (commitment * profile.length) : 1,
    coverage: running > 0 ? sum((hour) => hour.covered) / running : 0,
  };
}

/** The share of hours in which at least `instances` are running. */
export const shareOfHours = (profile: readonly number[], instances: number) => profile.filter((running) => running >= instances).length / profile.length;

/**
 * How many instances are worth committing to: the largest number that is
 * running for more of the time than the break-even share.
 */
export function worthCommitting(profile: readonly number[], rate: number, onDemand: number): number {
  let best = 0;
  while (shareOfHours(profile, best + 1) > breakEven(rate, onDemand)) best += 1;
  return best;
}

// --- Small bills the lesson quotes ------------------------------------------------------------

/** Weekdays 08:00 to 20:00. */
export const OFFICE_HOURS_PER_WEEK = 60;

/** What each piece of common waste costs for a month. */
export const WASTE = {
  /** 500 GiB of gp3 that no instance has attached. */
  unattachedVolume: round2(500 * PRICE.gp3GBMonth),
  /** An Application Load Balancer with no targets, without LCUs. */
  idleAlb: round2(PRICE.albHour * HOURS_PER_MONTH),
  idleNat: round2(PRICE.natHour * HOURS_PER_MONTH),
  /** 2,000 GB of changed blocks in old snapshots. */
  oldSnapshots: round2(2000 * PRICE.snapshotGBMonth),
  publicIpv4: round2(PRICE.publicIpv4Hour * HOURS_PER_MONTH),
  /** Eight m7g.large of a staging environment, outside office hours. */
  stagingAtNight: round2(8 * INSTANCES['m7g.large'].onDemand * HOURS_PER_MONTH * (1 - OFFICE_HOURS_PER_WEEK / HOURS_PER_WEEK)),
} as const;

export interface UnitCost {
  month: string;
  usd: number;
  orders: number;
  /** USD per thousand orders. */
  perThousand: number;
}

export const UNIT_ECONOMICS: UnitCost[] = [
  { month: '2026-09', usd: 9600, orders: 320_000 },
  { month: '2026-10', usd: 11_700, orders: 450_000 },
  { month: '2026-11', usd: 12_900, orders: 430_000 },
].map((row) => ({ ...row, perThousand: round2((row.usd / row.orders) * 1000) }));
