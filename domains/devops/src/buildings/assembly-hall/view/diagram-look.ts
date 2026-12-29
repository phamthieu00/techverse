import type { TraceNodeKind } from '@techverse/lab-engine';
import type { Locale, Translate } from '@techverse/i18n';
import type { Use, Wire } from '../engine/flow';
import { isManaged, type Machine, type World } from '../engine/world';
import { PARTS, sizeOf, specOf, type LoadUnit } from '../model/parts';
import { has, partsOf, type PartId } from '../model/plan';
import { PRODUCT, SIZES, TEXT } from './diagram-text';
import { percent, portion, rate, short } from './format';
import type { End } from './geometry';

/** What the picture shows of a world, as plain data: everything that follows from the state is decided here. */

export type Tone = 'good' | 'warn' | 'bad';

export interface UnitLook {
  zone: number;
  state: Machine['state'];
  spare: boolean;
  group: number;
}

export interface CardLook {
  id: PartId;
  name: string;
  product: string;
  glyph: TraceNodeKind;
  /** `lost`: it went down with the whole site. */
  state: 'works' | 'dead' | 'lost';
  /** Share of the limit. `null` when it has none, or when nothing works. */
  use: number | null;
  tone: Tone;
  /** What passes, for a part without a limit. */
  through: string | null;
  /** Takes the place of the product while something is wrong. `brief`: for the small picture, where it says more than a colour. */
  notice: { text: string; tone: Tone; brief?: string } | null;
  units: UnitLook[];
  /** `shards`: what belongs together stands together. */
  shards: number;
  managed: boolean;
  /** What stands there instead of machines: that somebody else runs it, or the size. */
  size: string | null;
  /** Lines below the machines, where there is room. */
  extra: string[];
  /** Jobs that wait in the queue. */
  pile: number;
  /** Below 1: the cache is still filling. */
  warmth: number;
  /** The place where the office line comes in, not a part of the design. */
  ghost: boolean;
  label: string;
}

/** 70% is where answer times begin to grow. */
export const toneOf = (use: number): Tone => (use > 1 ? 'bad' : use >= 0.7 ? 'warn' : 'good');

const OUTSIDE: readonly End[] = ['users', 'dns', 'cdn', 'waf', 'dr'];
export const isOutside = (end: End): boolean => OUTSIDE.includes(end);

function throughput(load: number, unit: LoadUnit, locale: Locale): string {
  if (unit === 'gbps') return rate(load, locale, 'Gbps');
  if (unit === 'msgs') return rate(load, locale, 'msg/s');
  if (unit === 'cores') return rate(load, locale, 'vCPU');
  return rate(load, locale, unit === 'ops' ? 'op/s' : 'rps');
}

/** The wires to draw. On-premises everything passes the office line until a better one is there, and a lost site gets nothing any more. */
export function wiresOf(world: World): Wire[] {
  const { plan, flow, site } = world;
  let wires = flow.wires;
  if (site === 'away') {
    const outside = wires.filter(({ to }) => isOutside(to));
    const inside = wires.filter(({ from, to }) => isOutside(from) && !isOutside(to));
    const source = inside.find(({ to }) => to !== 'storage') ?? inside[0];
    return source ? [...outside, { from: source.from, to: 'dr', kind: 'web', rps: inside.reduce((sum, { rps }) => sum + rps, 0) }] : outside;
  }
  if (plan.side === 'onprem' && !has(plan, 'line')) {
    const crossing = wires.filter(({ from, to }) => isOutside(from) && !isOutside(to));
    if (crossing.length > 0) {
      wires = [
        ...wires.filter((wire) => !crossing.includes(wire)),
        { from: crossing[0].from, to: 'line', kind: 'web', rps: crossing.reduce((sum, { rps }) => sum + rps, 0) },
        ...crossing.map((wire): Wire => ({ ...wire, from: 'line' })),
      ];
    }
  }
  return wires;
}

/** Parts that can refuse a request. A cache cannot: without it the database is asked. And workers are only late. */
const GATES = ['line', 'firewall', 'storage', 'lb', 'gateway', 'app', 'db', 'replica', 'search', 'queue'] as const;

/** The part at which most requests fail, for the picture. */
export function culpritOf(world: World): PartId | null {
  const { flow, plan, site } = world;
  if (flow.errors < 0.0005 || site === 'away') return null;
  let worst: PartId | null = null;
  let most = 1;
  for (const id of GATES) {
    const use = flow.uses[id];
    if (!use) continue;
    const shards = specOf(plan.side, id)?.counting === 'shards' ? (plan.parts[id]?.count ?? 1) : 1;
    const missing = id !== 'replica' && use.units < shards;
    const trouble = missing ? 1000 * (1 - use.units / shards) : use.use;
    if (trouble > most) [worst, most] = [id, trouble];
  }
  return worst;
}

function noticeOf(world: World, id: PartId, use: Use | undefined, dead: boolean, t: Translate, locale: Locale): CardLook['notice'] {
  const list = world.machines.get(id) ?? [];
  const placed = world.plan.parts[id];
  const counting = specOf(world.plan.side, id)?.counting;
  if (dead) return { text: t(list.some(({ state, spare }) => spare && state === 'up') ? TEXT.spareWaits : TEXT.dead), tone: 'bad' };
  if (counting === 'shards' && use && placed && use.units < placed.count) return { text: t(TEXT.shardDown), tone: 'bad' };
  if (use && use.use > 1) return { text: t(use.unit === 'connections' ? TEXT.crowded : TEXT.over), tone: 'bad' };
  if (id === 'queue' && world.backlog >= 1) return { text: t(TEXT.waiting, { count: short(Math.floor(world.backlog), locale) }), tone: 'warn', brief: t(TEXT.waitingShort, { count: short(Math.floor(world.backlog), locale) }) };
  if (id === 'cache' && world.warmth < 0.995) return { text: t(TEXT.warm, { share: percent(world.warmth) }), tone: 'warn', brief: t(TEXT.warmShort, { share: percent(world.warmth) }) };
  const down = list.filter(({ state }) => state === 'down').length;
  if (down > 0) return { text: t(TEXT.someDown, { down, all: list.length }), tone: 'warn' };
  const starting = list.filter(({ state }) => state === 'starting').length;
  return starting > 0 ? { text: t(TEXT.starting, { count: starting }), tone: 'warn' } : null;
}

function lookOf(world: World, id: PartId, wires: Wire[], t: Translate, locale: Locale): CardLook {
  const { plan, flow, site } = world;
  const part = PARTS[id];
  const placed = plan.parts[id];
  const list = world.machines.get(id) ?? [];
  const lost = site !== 'here' && !isOutside(id);
  const use = flow.uses[id];
  const majority = id === 'cluster' ? list.filter(({ state }) => state === 'up').length <= list.length / 2 : list.every(({ state }) => state !== 'up');
  const dead = !lost && (use ? use.units === 0 : list.length > 0 && majority);
  const limited = use !== undefined && Number.isFinite(use.capacity) && use.capacity > 0;
  const load = !lost && !dead && limited ? use.use : null;
  const incoming = wires.filter(({ to }) => to === id).reduce((sum, { rps }) => sum + rps, 0);
  const through = lost || dead || limited || part.tier === 'ops' || id === 'cluster' ? null : use ? throughput(use.load, use.unit, locale) : rate(incoming, locale, id === 'pooler' ? t(TEXT.queries) : 'rps');
  const service = isManaged(plan, id) && (plan.side === 'cloud' || isOutside(id)) && id !== 'dr';
  const taken = id === 'dr' && site === 'away';
  const notice = lost ? { text: t(TEXT.dead), tone: 'bad' as const } : taken ? { text: t(TEXT.serving), tone: 'good' as const } : noticeOf(world, id, use, dead, t, locale);
  const counting = specOf(plan.side, id)?.counting;

  const extra: string[] = [];
  if (id === 'app' && !lost) {
    if (placed?.max !== undefined) extra.push(t(TEXT.scales, { from: placed.count, to: placed.max }));
    const chores = (['db', 'storage', 'queue', 'lb'] as const).filter((other) => !has(plan, other)).map((other) => t(TEXT.chores[other]).replaceAll(' ', '\u00a0'));
    if (chores.length > 0) extra.push(`${t(TEXT.inside)}:`, chores.join(', '));
  }
  if (id === 'db' && (placed?.count ?? 1) > 1) extra.push(t(TEXT.shards, { count: placed?.count ?? 1 }));

  const up = lost ? 0 : list.filter(({ state }) => state === 'up').length;
  const spares = lost ? 0 : list.filter(({ state, spare }) => state === 'up' && spare).length;
  const label = [
    t(part.name),
    lost && t(TEXT.gone),
    load !== null && t(TEXT.load, { share: percent(load) }),
    load !== null && load > 1 && t(TEXT.overloaded),
    through && t(TEXT.through, { rate: through }),
    through && use && t(TEXT.noLimit),
    !lost && notice?.text !== t(TEXT.over) && !(id === 'queue' && notice?.tone === 'warn' && world.backlog >= 1) && notice?.text,
    list.length > 0 && t(id === 'line' ? TEXT.lines : TEXT.working, { up, all: list.length }),
    id === 'queue' && !lost && world.backlog >= 1 && t(TEXT.waitingLong, { count: short(Math.floor(world.backlog), locale) }),
    spares > 0 && t(TEXT.spares, { count: spares }),
    service && t(TEXT.managedLong),
  ];

  return {
    id,
    name: t(part.short),
    product: t(PRODUCT[plan.side][id] ?? specOf(plan.side, id)?.product ?? part.name),
    glyph: part.glyph,
    state: lost ? 'lost' : dead ? 'dead' : 'works',
    use: load,
    tone: notice?.tone === 'bad' ? 'bad' : load !== null ? toneOf(load) : 'good',
    through,
    notice,
    units: list.map(({ zone, state, spare, group }) => ({ zone, state: lost ? 'down' : state, spare, group })),
    shards: counting === 'shards' ? (placed?.count ?? 1) : 0,
    managed: service,
    size: service ? t(TEXT.managed) : list.length === 0 && placed ? t(SIZES[id]?.[placed.size] ?? sizeOf(plan, id).label) : null,
    extra,
    pile: id === 'queue' && !lost ? world.backlog : 0,
    warmth: id === 'cache' && !lost ? world.warmth : 1,
    ghost: false,
    label: label.filter(Boolean).join(', '),
  };
}

/** Everything that stands in the picture, in the order of the catalogue. */
export function looksOf(world: World, wires: Wire[], t: Translate, locale: Locale): CardLook[] {
  const looks = partsOf(world.plan).map((id) => lookOf(world, id, wires, t, locale));
  const office = world.flow.uses.line;
  if (world.plan.side === 'onprem' && !has(world.plan, 'line') && office) {
    const lost = world.site !== 'here';
    const over = office.use > 1;
    looks.push({
      id: 'line', name: t(TEXT.office), product: t(TEXT.officeWidth), glyph: PARTS.line.glyph, state: lost ? 'lost' : 'works', use: lost ? null : office.use, tone: lost ? 'bad' : toneOf(office.use), through: null,
      notice: lost ? { text: t(TEXT.dead), tone: 'bad' } : over ? { text: t(TEXT.over), tone: 'bad' } : null,
      units: [], shards: 0, managed: false, size: null, extra: [], pile: 0, warmth: 1, ghost: true,
      label: [t(TEXT.officeLong), lost ? t(TEXT.gone) : t(TEXT.load, { share: percent(office.use) }), !lost && over && t(TEXT.overloaded)].filter(Boolean).join(', '),
    });
  }
  return looks;
}

/** One sentence for those who do not see the picture. */
export function summaryOf(world: World, t: Translate, locale: Locale): string {
  const { plan, flow, bots, site, lostZone, mains } = world;
  return [
    `${t(TEXT.scene[plan.side])}: ${t(TEXT.asks, { rate: rate(flow.offered, locale), errors: portion(flow.errors, locale) })}`,
    bots > 0 && t(TEXT.botsLong, { rate: rate(bots, locale) }),
    site === 'lost' && t(TEXT.siteLost[plan.side]),
    site === 'away' && t(TEXT.siteAway),
    lostZone !== null && t(TEXT.zoneLost[plan.side], { letter: letterOf(lostZone) }),
    !mains && t(powerOf(world)),
  ].filter(Boolean).join('. ');
}

export const letterOf = (zone: number): string => 'ABC'[zone] ?? '?';

/** What keeps the lights on while the street is dark. */
export function powerOf(world: World): typeof TEXT.battery {
  const alive = [...world.machines.values()].some((list) => list.some(({ state }) => state !== 'down'));
  if (!alive) return TEXT.dark;
  return has(world.plan, 'power') && sizeOf(world.plan, 'power').id === 'generator' ? TEXT.generator : TEXT.battery;
}
