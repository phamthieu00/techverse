import { format, L, LOCALES, type Locale, type LocalizedText } from '@techverse/i18n';
import { CDN_HITS, flow, isGood, MIX } from '../engine/flow';
import { review, type Finding } from '../engine/review';
import { World, type Fault, type Incident } from '../engine/world';
import { LABELS } from '../labels';
import { PARTS, specOf } from '../model/parts';
import { has, PART_IDS, withPart, type PartId, type Placed, type Plan, type Zones } from '../model/plan';
import { costFor, type Bench, type Exam, type Rule } from './types';

// --- Hints ------------------------------------------------------------------------

/** What the learner reads on the screen, by the key of `LABELS` or the id of a part, in quotation marks. */
const NAMES = Object.fromEntries(
  LOCALES.map((locale) => [locale, Object.fromEntries([...Object.entries(LABELS).map(([key, label]) => [key, `“${label[locale]}”`]), ...PART_IDS.map((id) => [id, `“${PARTS[id].name[locale]}”`])])]),
) as Record<Locale, Record<string, string>>;

/** A text that quotes controls and parts: `Open {tabParts} and add {cdn}.` */
export const hint = (en: string, vi: string): LocalizedText => L(format(en, NAMES.en), format(vi, NAMES.vi));

// --- Numbers in texts -----------------------------------------------------------

const digits = (value: number, places: number) => value.toLocaleString('en-US', { minimumFractionDigits: places, maximumFractionDigits: places });
/** 1234.5 → 1,234.5 in English and 1.234,5 in Vietnamese. */
export function number(value: number, places = 0): LocalizedText {
  const en = digits(value, places);
  return { en, vi: en.replace(/[.,]/g, (mark) => (mark === ',' ? '.' : ',')) };
}
export function dollars(value: number): LocalizedText {
  const { en, vi } = number(Math.round(value));
  return L(`$${en}`, `${vi} USD`);
}
/** A share such as 0.9987 → `99.87%`. Rounded down, so that 100% means every single one. */
export function percent(share: number, places = 2): LocalizedText {
  const step = 10 ** places;
  const { en, vi } = number(Math.floor(share * 100 * step + 1e-9) / step, places);
  return L(`${en}%`, `${vi}%`);
}

// --- Changing a design ------------------------------------------------------------

export const part = (size: string, count = 1, max?: number): Placed => ({ size, count, ...(max !== undefined && { max }) });
export const twin = (size: string, count = 1): Placed => ({ size, count, standby: true });

/** The larger of two choices, so that a step never takes away what the learner has built. */
function larger(plan: Plan, id: PartId, wanted: Placed): Placed {
  const placed = plan.parts[id];
  if (!placed) return wanted;
  const sizes = specOf(plan.side, id)?.sizes.map((size) => size.id) ?? [];
  const max = Math.max(placed.max ?? 0, wanted.max ?? 0);
  return {
    size: sizes[Math.max(sizes.indexOf(placed.size), sizes.indexOf(wanted.size))] ?? wanted.size,
    count: Math.max(placed.count, wanted.count),
    ...((placed.standby || wanted.standby) && { standby: true }),
    ...(max > 0 && { max }),
  };
}

/** The design with at least these parts. The same object when it has them already. */
export function ensure(plan: Plan, parts: Partial<Record<PartId, Placed>>, zones: Zones = 1): Plan {
  let next = plan;
  for (const [id, wanted] of Object.entries(parts) as [PartId, Placed][]) {
    const placed = plan.parts[id];
    const better = larger(plan, id, wanted);
    if (!placed || placed.size !== better.size || placed.count !== better.count || placed.standby !== better.standby || placed.max !== better.max) next = withPart(next, id, better);
  }
  return next.zones >= zones ? next : { ...next, zones };
}

// --- Looking at the bench ---------------------------------------------------------

/** At least this load is on the bench now, and the design carries it. */
export const carries = ({ world }: Bench, rps: number): boolean => world.rps >= rps && isGood(world.flow);

/** The share of its processors that the primary database needs, however many connections are open. */
export function sqlUse(plan: Plan, rps: number): number {
  return flow(withPart(plan, 'pooler', part('s')), { rps }).uses.db?.use ?? 1;
}

export const findings = (plan: Plan, rps: number, tones: Finding['tone'][]): Finding[] => review(plan, rps).filter(({ tone }) => tones.includes(tone));

/** Dollars a month for the lines of the bill that belong to these parts. */
export const billFor = (plan: Plan, rps: number, ids: string[]): number => costFor(plan, rps).lines.reduce((sum, { id, monthly }) => sum + (ids.includes(id) ? monthly : 0), 0);

const sameFault = (a: Fault, b: Fault): boolean => a.kind === b.kind && (a.kind !== 'machine' || b.kind !== 'machine' || a.part === b.part);

/** The latest fault of this kind that nobody has repaired and after which the design has stayed the same. */
export const lasting = (world: World, fault: Fault): Incident | undefined => world.incidents.findLast((incident) => incident.open && sameFault(incident.fault, fault));

/** The fault happened at least `after` seconds ago, cost at most `bad` seconds, and is over for the customers. */
export function survived({ world }: Bench, fault: Fault, { after, bad }: { after: number; bad: number }): boolean {
  const incident = lasting(world, fault);
  return incident !== undefined && world.now - incident.at >= after && incident.bad <= bad && world.flow.errors <= 0.01;
}

/**
 * Lays out a design, puts a load on it and lets something break. The fault belongs to the design it
 * happened to, so the bench gets the design here, and the caller must not lay it out once more.
 */
export function rehearse({ world }: Bench, plan: Plan, rps: number, fault: Fault): Plan {
  const running = lasting(world, fault);
  // Pressed twice: let the first rehearsal go on, unless it has been failing for long.
  if (plan === world.plan && running && world.rps === rps && world.bots === 0 && (world.now - running.at < 120 || world.flow.errors <= 0.01)) return plan;
  under({ plan, world }, rps, plan);
  world.setPlan(plan);
  world.cause(fault);
  return plan;
}

/** Puts exactly this load on the bench, and no bots that are left over from an earlier step. */
export function under({ world }: Bench, rps: number, plan: Plan, bots = 0): Plan {
  if (world.rps !== rps) world.setLoad(rps);
  if (world.bots !== bots) world.setBots(bots);
  return plan;
}

const surges = new WeakMap<Plan, Map<string, number>>();
/** Seconds with errors when the load jumps from one second to the next. */
export function surgeFor(plan: Plan, from: number, to: number): number {
  let known = surges.get(plan);
  if (!known) surges.set(plan, (known = new Map()));
  const key = `${from}-${to}`;
  const found = known.get(key);
  if (found !== undefined) return found;
  const world = new World(plan, from);
  world.advance(5);
  world.forget();
  world.setLoad(to);
  world.advance(600);
  known.set(key, world.totals.bad);
  return world.totals.bad;
}

// --- Rules ------------------------------------------------------------------------

export function monthlyRule(limit: number, peak: number, text: LocalizedText): Rule {
  const cost = (plan: Plan) => costFor(plan, peak).monthly;
  return { id: 'monthly', text, ok: (plan) => cost(plan) <= limit, measured: (plan) => L(`${dollars(cost(plan)).en} a month`, `${dollars(cost(plan)).vi} mỗi tháng`) };
}

export function daysRule(limit: number, text: LocalizedText): Rule {
  const days = (plan: Plan) => costFor(plan, 1000).days;
  return {
    id: 'days',
    text,
    ok: (plan) => days(plan) <= limit,
    measured: (plan) => (days(plan) === 0 ? L('ready today', 'xong trong hôm nay') : L(`${days(plan)} days`, `${days(plan)} ngày`)),
  };
}

/** What was paid for new machines when `before` became this design. What was bought before is paid, and nobody takes it back. */
export function spent(before: Plan, plan: Plan): number {
  const had = new Map(costFor(before, 1000).lines.map(({ id, upfront }) => [id, upfront]));
  return costFor(plan, 1000).lines.reduce((sum, { id, upfront }) => {
    const bought = plan.parts[id as PartId];
    // A machine of another size is a new machine, also when it is a smaller one.
    const kept = bought && before.parts[id as PartId]?.size !== bought.size ? 0 : (had.get(id) ?? 0);
    return sum + Math.max(0, upfront - kept);
  }, 0);
}

// --- Exams ------------------------------------------------------------------------

/** A load that follows straight lines between [second, requests per second]. */
export function curve(...points: [number, number][]): (second: number) => number {
  return (second) => {
    const next = points.findIndex(([at]) => at > second);
    if (next === 0) return points[0][1];
    if (next < 0) return points[points.length - 1][1];
    const [from, low] = points[next - 1];
    const [to, high] = points[next];
    return Math.round(low + ((high - low) * (second - from)) / (to - from));
  };
}

export const minutes = (count: number): number => count * 60;

/**
 * Orders that were refused, out of all the requests that were. What the CDN answers never fails, so
 * among the requests that reach the servers there are more orders than the three in a hundred at the door.
 */
export function lostOrders({ totals, plan }: World): number {
  const inside = 1 - (has(plan, 'cdn') ? MIX.static * CDN_HITS : 0);
  return Math.round(((totals.offered - totals.served) * MIX.write) / inside);
}

type Check = Exam['checks'][number];

export function ordersCheck(most: number): Check {
  const { en, vi } = number(most);
  return {
    id: 'orders',
    text: L(`At most ${en} orders are lost.`, `Mất nhiều nhất ${vi} đơn hàng.`),
    ok: (world) => lostOrders(world) <= most,
    measured: (world) => L(lostOrders(world) === 1 ? '1 order lost' : `${number(lostOrders(world)).en} orders lost`, `${number(lostOrders(world)).vi} đơn bị mất`),
  };
}

export function secondsCheck(most: number): Check {
  return {
    id: 'seconds',
    text: L(`Customers get errors for at most ${most} seconds in all.`, `Khách gặp lỗi tổng cộng nhiều nhất ${most} giây.`),
    ok: ({ totals }) => totals.bad <= most,
    measured: ({ totals }) => L(totals.bad === 1 ? '1 second with errors' : `${number(totals.bad).en} seconds with errors`, `${number(totals.bad).vi} giây có lỗi`),
  };
}

/** The shop still works when the day is over. */
export const openCheck: Check = {
  id: 'open',
  text: L('In the end the shop still works.', 'Đến cuối cùng cửa hàng vẫn hoạt động.'),
  ok: ({ flow: now }) => now.errors <= 0.01,
  measured: ({ flow: now }) => (now.errors <= 0.01 ? L('customers are served', 'khách vẫn được phục vụ') : L(`${Math.round(now.errors * 100)}% of the requests fail`, `${Math.round(now.errors * 100)}% request bị lỗi`)),
};
