import { L, type LocalizedText } from '@techverse/i18n';
import { CDN_HITS, flow, KB, MIX } from '../engine/flow';
import { PARTS, sizeOf, specOf } from './parts';
import { has, partsOf, type PartId, type Plan } from './plan';

/**
 * What a design costs. Every assumption stands here by name and is shown to the
 * learner, because the answer to "which side is cheaper" depends on them.
 */
export const ASSUME = {
  /** The average hour has this share of the busiest hour. */
  average: 0.4,
  /** Hardware is written off over so many months. */
  months: 48,
  /** Support and spare parts, per year, as a share of the purchase. */
  support: 0.1,
  /** Dollars for a kilowatt-hour, and the power for cooling on top. */
  power: 0.12,
  cooling: 1.5,
  /** One rack in a rented room, per month; machines that fit; switches and cables for one room. */
  rack: 900,
  perRack: 24,
  switches: 12_000,
  /** One engineer per month. */
  engineer: 3000,
} as const;

const SECONDS = 2_628_000;

export interface CostLine {
  id: PartId | 'traffic' | 'room' | 'electricity' | 'people' | 'support';
  label: LocalizedText;
  /** Dollars per month, with purchases spread over `ASSUME.months`. */
  monthly: number;
  /** Dollars before anything runs. */
  upfront: number;
}

export interface Cost {
  monthly: number;
  upfront: number;
  lines: CostLine[];
  /** Days until everything is delivered and works. 0: minutes. */
  days: number;
  /** Machines of your own, and what they need. */
  machines: number;
  racks: number;
  kilowatts: number;
  engineers: number;
}

/** A price per unit that falls with the amount: [up to, price], … */
function tiered(amount: number, steps: readonly (readonly [number, number])[]): number {
  let paid = 0;
  let from = 0;
  for (const [to, price] of steps) {
    if (amount <= from) break;
    paid += (Math.min(amount, to) - from) * price;
    from = to;
  }
  return paid;
}

/** Dollars per gigabyte. A CDN at volume prices, and data that leaves a cloud directly. */
const CDN_GB = [[10_000, 0.06], [50_000, 0.04], [150_000, 0.03], [500_000, 0.02], [1_000_000, 0.01], [Infinity, 0.008]] as const;
const EGRESS_GB = [[10_000, 0.09], [50_000, 0.085], [150_000, 0.07], [Infinity, 0.05]] as const;
/** Dollars per million requests. */
const WAF_M = [[1000, 0.6], [Infinity, 0.15]] as const;
const GATEWAY_M = [[300, 1], [Infinity, 0.9]] as const;

/** The cost of a design whose busiest hour has `peak` requests per second. */
export function costOf(plan: Plan, peak: number): Cost {
  const cloud = plan.side === 'cloud';
  const mean = peak * ASSUME.average;
  const month = mean * SECONDS;
  const quiet = flow(plan, { rps: mean });
  const pagesM = (month * (1 - MIX.static)) / 1e6;
  const cdnGb = has(plan, 'cdn') ? (month * (MIX.static * KB.static * CDN_HITS + MIX.read * KB.read + MIX.search * KB.search + MIX.write * KB.write)) / 1e6 : 0;
  const allGb = (quiet.gbps / 8) * SECONDS;

  const lines: CostLine[] = [];
  const add = (id: CostLine['id'], label: LocalizedText, monthly: number, upfront = 0) => {
    if (monthly > 0 || upfront > 0) lines.push({ id, label, monthly: monthly + upfront / ASSUME.months, upfront });
  };

  let machines = 0;
  let watts = 0;
  let days = 0;
  let bought = 0;
  for (const id of partsOf(plan)) {
    const spec = specOf(plan.side, id);
    const placed = plan.parts[id];
    if (!spec || !placed || id === 'dr') continue;
    const size = sizeOf(plan, id);
    days = Math.max(days, spec.days);
    const copies = placed.standby ? 2 : 1;
    // Replicas are counted per shard.
    const sets = id === 'replica' ? (plan.parts.db?.count ?? 1) : 1;
    const paid = placed.max !== undefined ? (quiet.uses[id]?.units ?? placed.count) : placed.count;
    let monthly: number;
    if (cloud) {
      monthly = size.price * paid * copies * sets;
      if (id === 'firewall') monthly = size.price * plan.zones;
      if (id === 'waf') monthly += tiered(pagesM, WAF_M);
      if (id === 'cdn') monthly += tiered(cdnGb, CDN_GB);
      if (id === 'gateway' && size.id === 'managed') monthly = tiered(pagesM, GATEWAY_M);
      // Capacity units of the balancer: one for each gigabyte in an hour.
      if (id === 'lb') monthly += 5.84 * (((quiet.uses.lb?.load ?? 0) * KB.read * 3600) / 1e6);
      if (id === 'queue') monthly = 1 + ((month * MIX.write) / 1e6) * 3 * 0.4;
      if (id === 'pooler') monthly = has(plan, 'db') ? 11 * (sizeOf(plan, 'db').cores ?? 2) * (plan.parts.db?.count ?? 1) : 0;
    } else {
      const each = size.machines ?? 1;
      const count = placed.count * copies * sets;
      machines += each * count;
      watts += (size.watts ?? 0) * each * count;
      monthly = (size.rent ?? 0) * placed.count;
      if (id === 'cdn') monthly += tiered(cdnGb, CDN_GB);
      if (id === 'waf') monthly += tiered(pagesM, WAF_M);
      bought += size.price * placed.count * copies * sets;
      add(id, PARTS[id].name, monthly, size.price * placed.count * copies * sets);
      continue;
    }
    add(id, PARTS[id].name, monthly);
  }

  let racks = 0;
  let kilowatts = 0;
  let engineers: number;
  if (cloud) {
    // With a CDN in front, only pages leave through it, and those are in its price already.
    if (!has(plan, 'cdn')) add('traffic', L('Data going out', 'Dữ liệu đi ra'), tiered(allGb, EGRESS_GB));
    // Zones talk to each other for a cent per gigabyte in each direction.
    if (plan.zones > 1) add('traffic', L('Data between zones', 'Dữ liệu giữa các zone'), ((month * (1 - MIX.static) * 40) / 1e6) * 0.02 * (1 - 1 / plan.zones));
    const running = lines.reduce((sum, line) => sum + line.monthly, 0);
    if (has(plan, 'monitoring')) add('monitoring', L('Metrics and logs by volume', 'Metric và log theo dung lượng'), running * 0.05);
    engineers = 0.25 + partsOf(plan).length * 0.03 + running / 60_000;
  } else {
    racks = Math.max(plan.zones, Math.ceil(machines / ASSUME.perRack));
    const switches = racks * ASSUME.switches * (machines > 2 ? 1 : 0.1);
    add('room', L('Racks, cooling, switches', 'Tủ rack, làm mát, switch'), racks * ASSUME.rack * (machines > 2 ? 1 : 0.25), switches);
    bought += switches;
    kilowatts = watts / 1000;
    add('electricity', L('Electricity', 'Điện'), kilowatts * ASSUME.cooling * 730 * ASSUME.power);
    add('support', L('Support and spare parts', 'Bảo hành và linh kiện thay thế'), (bought * ASSUME.support) / 12);
    engineers = 0.5 + partsOf(plan).length * 0.05 + machines / 40;
    days = Math.max(days, 42);
  }
  // A second site repeats a part of the first one.
  if (has(plan, 'dr')) {
    const share = { pilot: 0.15, warm: 0.45, active: 1 }[sizeOf(plan, 'dr').id] ?? 0.15;
    // The edge serves both sites and is not bought twice.
    const site = lines.filter(({ id }) => id !== 'cdn' && id !== 'waf' && id !== 'dns');
    add('dr', PARTS.dr.name, site.reduce((sum, line) => sum + line.monthly - line.upfront / ASSUME.months, 0) * share, site.reduce((sum, line) => sum + line.upfront, 0) * share);
    days = Math.max(days, specOf(plan.side, 'dr')?.days ?? 0);
    engineers *= 1 + share / 2;
  }
  add('people', L('People who run it', 'Người vận hành'), engineers * ASSUME.engineer);

  return {
    monthly: lines.reduce((sum, line) => sum + line.monthly, 0),
    upfront: lines.reduce((sum, line) => sum + line.upfront, 0),
    lines: lines.sort((a, b) => b.monthly - a.monthly),
    days,
    machines,
    racks,
    kilowatts,
    engineers,
  };
}
