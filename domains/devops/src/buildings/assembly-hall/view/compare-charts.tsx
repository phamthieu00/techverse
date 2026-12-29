import { useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { useLocale, useT } from '@techverse/i18n';
import { Segmented } from '@techverse/ui';
import { flow } from '../engine/flow';
import { World } from '../engine/world';
import { costOf } from '../model/cost';
import { SIDES, type Plan, type Side } from '../model/plan';
import { STAGES, type Stage } from '../model/stages';
import { SideMark } from './compare-table';
import { count, dollars, lasting, percent, SIDE_COLOR, SIDE_NAME, TEXT } from './compare-text';
import { short } from './format';

/** The pictures are drawn in real pixels, so that their text stays readable on a phone. */
function useWidth(box: RefObject<HTMLElement | null>, fallback: number): number {
  const [width, setWidth] = useState(fallback);
  useLayoutEffect(() => {
    const element = box.current;
    if (!element) return;
    const measure = () => {
      if (element.clientWidth > 0) setWidth(element.clientWidth);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [box]);
  return width;
}

const path = (points: readonly (readonly [number, number])[]): string => points.map(([x, y], index) => `${index === 0 ? 'M' : 'L'}${x.toFixed(1)} ${y.toFixed(1)}`).join('');

// --- Cost over the five steps ------------------------------------------------------------

export interface CostPoint {
  stage: Stage;
  cost: Record<Side, number>;
}

export const costPoints = (stages: readonly Stage[] = STAGES): CostPoint[] =>
  stages.map((stage) => ({ stage, cost: { onprem: costOf(stage.plans.onprem, stage.rps).monthly, cloud: costOf(stage.plans.cloud, stage.rps).monthly } }));

export interface Crossing {
  /** Index of the step before the lines meet. */
  after: number;
  rps: number;
  dollars: number;
  /** The side that costs less before they meet. */
  cheap: Side;
}

/** Where the two lines meet, when they are drawn straight between the steps on logarithmic scales. */
export function crossingOf(points: readonly CostPoint[]): Crossing | null {
  const lead = ({ cost }: CostPoint) => Math.log(cost.cloud / cost.onprem);
  for (let index = 0; index + 1 < points.length; index += 1) {
    const [from, to] = [points[index], points[index + 1]];
    const [a, b] = [lead(from), lead(to)];
    if (a === 0 || a > 0 === b > 0) continue;
    const share = a / (a - b);
    const between = (left: number, right: number) => Math.exp(Math.log(left) + share * (Math.log(right) - Math.log(left)));
    return { after: index, rps: between(from.stage.rps, to.stage.rps), dollars: between(from.cost.cloud, to.cost.cloud), cheap: a < 0 ? 'cloud' : 'onprem' };
  }
  return null;
}

const COST_HEIGHT = 270;
const COST_PAD = { left: 62, right: 98, top: 16, bottom: 40 };

export function CostChart({ stage }: { stage: Stage }) {
  const t = useT();
  const { locale } = useLocale();
  const box = useRef<HTMLDivElement>(null);
  const width = useWidth(box, 600);
  const points = useMemo(() => costPoints(), []);
  const crossing = useMemo(() => crossingOf(points), [points]);
  const [hovered, setHovered] = useState<string | null>(null);
  const shown = points.find((point) => point.stage.id === (hovered ?? stage.id)) ?? points[0];

  const all = points.flatMap(({ cost }) => [cost.onprem, cost.cloud]);
  const decades = { from: Math.floor(Math.log10(Math.min(...all))), to: Math.log10(Math.max(...all) * 1.25) };
  const loads = { from: Math.log10(points[0].stage.rps), to: Math.log10(points[points.length - 1].stage.rps) };
  const x = (rps: number) => COST_PAD.left + 14 + ((Math.log10(rps) - loads.from) / (loads.to - loads.from)) * (width - COST_PAD.left - COST_PAD.right - 14);
  const y = (amount: number) => COST_HEIGHT - COST_PAD.bottom - ((Math.log10(amount) - decades.from) / (decades.to - decades.from)) * (COST_HEIGHT - COST_PAD.top - COST_PAD.bottom);
  const lines = Array.from({ length: Math.floor(decades.to) - decades.from + 1 }, (_, index) => 10 ** (decades.from + index));
  const last = points[points.length - 1];
  const cheapest: Side = last.cost.cloud < last.cost.onprem ? 'cloud' : 'onprem';

  return (
    <figure className="min-w-0 rounded-2xl border border-line bg-night-900/70 p-4">
      <figcaption>
        <h3 className="font-display text-base font-semibold text-ink">{t(TEXT.costChart)}</h3>
        <p className="mt-0.5 text-xs leading-relaxed text-ink-mute">{t(TEXT.costChartHint)}</p>
      </figcaption>
      <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-[13px] text-ink-dim" data-readout="cost">
        <span>{t(TEXT.costAt, { name: t(shown.stage.name), load: t(TEXT.loadShort, { n: t(count(shown.stage.rps)) }) })}</span>
        {SIDES.map((side) => (
          <span key={side} className="flex items-center gap-1.5">
            <SideMark side={side} />
            {t(SIDE_NAME[side])} <strong className="font-semibold text-ink">{t(dollars(shown.cost[side]))}</strong>
          </span>
        ))}
      </div>
      <div ref={box} className="mt-2 min-w-0">
        <svg width={width} height={COST_HEIGHT} viewBox={`0 0 ${width} ${COST_HEIGHT}`} className="block max-w-full" role="img" aria-label={t(TEXT.costChart)} onPointerLeave={() => setHovered(null)}>
          {lines.map((amount) => (
            <g key={amount}>
              <line x1={COST_PAD.left} x2={width - COST_PAD.right} y1={y(amount)} y2={y(amount)} stroke="var(--color-line)" />
              <text x={COST_PAD.left - 8} y={y(amount) + 4} textAnchor="end" fontSize="11" fill="var(--color-ink-mute)">
                {t(dollars(amount))}
              </text>
            </g>
          ))}
          <line x1={x(shown.stage.rps)} x2={x(shown.stage.rps)} y1={COST_PAD.top} y2={COST_HEIGHT - COST_PAD.bottom} stroke="var(--color-ink-mute)" strokeOpacity="0.55" />
          {SIDES.map((side) => (
            <g key={side} data-line={side}>
              <path d={path(points.map((point) => [x(point.stage.rps), y(point.cost[side])]))} fill="none" stroke={SIDE_COLOR[side]} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
              {points.map((point) => (
                <circle key={point.stage.id} cx={x(point.stage.rps)} cy={y(point.cost[side])} r={point === shown ? 5.5 : 4} fill={SIDE_COLOR[side]} stroke="var(--color-night-900)" strokeWidth="2" />
              ))}
              <text x={x(last.stage.rps) + 11} y={y(last.cost[side]) + (side === cheapest ? 9 : -1)} fontSize="12" fill="var(--color-ink)">
                {t(SIDE_NAME[side])}
              </text>
            </g>
          ))}
          {crossing && (
            <g data-crossing={crossing.after}>
              <circle cx={x(crossing.rps)} cy={y(crossing.dollars)} r="8" fill="none" stroke="var(--color-ink)" strokeWidth="1.5" />
              <text x={x(crossing.rps) - 14} y={y(crossing.dollars) - 12} textAnchor="end" fontSize="12" fill="var(--color-ink)">
                {t(TEXT.crossing)}
              </text>
            </g>
          )}
          {points.map((point, index) => {
            const left = index === 0 ? COST_PAD.left : (x(points[index - 1].stage.rps) + x(point.stage.rps)) / 2;
            const right = index === points.length - 1 ? width : (x(point.stage.rps) + x(points[index + 1].stage.rps)) / 2;
            return (
              <g key={point.stage.id}>
                <text x={x(point.stage.rps)} y={COST_HEIGHT - COST_PAD.bottom + 17} textAnchor="middle" fontSize="11" fill={point === shown ? 'var(--color-ink)' : 'var(--color-ink-mute)'}>
                  {width < 480 ? short(point.stage.rps, locale) : t(count(point.stage.rps))}
                </text>
                <rect x={left} y={0} width={Math.max(0, right - left)} height={COST_HEIGHT} fill="transparent" onPointerEnter={() => setHovered(point.stage.id)} />
              </g>
            );
          })}
          <text x={COST_PAD.left} y={COST_HEIGHT - 6} fontSize="11" fill="var(--color-ink-mute)">
            {t(TEXT.costAxis)}
          </text>
        </svg>
      </div>
      <p className="mt-2 text-[13px] leading-relaxed text-ink-dim">
        {crossing
          ? `${t(TEXT.crosses[crossing.cheap], { before: crossing.after + 1, after: crossing.after + 2 })} ${t(TEXT.crossesWhere)}`
          : t(TEXT.neverCrosses[cheapest])}
      </p>
      <details className="mt-2 text-[13px]">
        <summary className="cursor-pointer rounded-md text-ink-dim">{t(TEXT.asTable)}</summary>
        <table className="mt-2 w-full border-collapse text-left tabular-nums" aria-label={t(TEXT.costChart)}>
          <thead>
            <tr className="border-b border-line text-ink-mute">
              <th scope="col" className="py-1 pr-2 font-normal">
                {t(TEXT.costAxis)}
              </th>
              {SIDES.map((side) => (
                <th key={side} scope="col" className="px-2 py-1 text-right font-normal">
                  {t(SIDE_NAME[side])}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {points.map((point) => (
              <tr key={point.stage.id} data-cost={point.stage.id}>
                <th scope="row" className="py-1 pr-2 font-normal text-ink-dim">
                  {t(count(point.stage.rps))}
                </th>
                {SIDES.map((side) => (
                  <td key={side} className="px-2 py-1 text-right text-ink">
                    {t(dollars(point.cost[side]))}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </figure>
  );
}

// --- Capacity and demand over a day ----------------------------------------------------------

const HOUR = 3600;
const DAY = 24 * HOUR;
/** The message goes out at this hour, and everybody looks at once. */
const MESSAGE = 20 * HOUR;
/** Share of the busiest hour at every full hour, from midnight. Together they give the average that the bill is made with. */
const HOURS = [0.21, 0.13, 0.08, 0.06, 0.06, 0.09, 0.16, 0.26, 0.36, 0.43, 0.48, 0.53, 0.57, 0.49, 0.44, 0.43, 0.45, 0.49, 0.57, 0.67, 0.7, 0.88, 0.6, 0.38];

/** Customers over the day as a share of the busiest hour, 0..1. */
export function shareAt(second: number): number {
  const within = ((second % DAY) + DAY) % DAY;
  if (within >= MESSAGE && within < MESSAGE + 60) return HOURS[20] + ((1 - HOURS[20]) * (within - MESSAGE)) / 60;
  // Elsewhere the load changes once a minute, which saves the world a lot of arithmetic.
  const at = Math.floor(within / 60) / 60;
  const hour = Math.floor(at);
  const from = hour === 20 ? 1 : HOURS[hour];
  return from + (HOURS[(hour + 1) % 24] - from) * (at - hour);
}

export interface Moment {
  /** Seconds since midnight. */
  at: number;
  /** Requests per second: asked for, and possible with the application servers that work. */
  demand: number;
  capacity: number;
}

export interface Day {
  whole: Moment[];
  /** The minutes around the message, every ten seconds. */
  close: Moment[];
}

const CLOSE = { from: MESSAGE - 5 * 60, to: MESSAGE + 15 * 60 };

/** What one application server of this design carries, in requests per second. */
export function eachCarries(plan: Plan, rps: number): number {
  const use = flow(plan, { rps }).uses.app;
  return use && use.load > 0 ? (rps * use.capacity) / use.load / use.units : 0;
}

/** Lets a world live through a day. It pauses after every two hours, so that nobody has to wait for all of it. */
export function* liveADay(plan: Plan, peak: number): Generator<Day, void> {
  const each = eachCarries(plan, peak);
  const world = new World(plan, 0, (second) => peak * shareAt(second));
  const day: Day = { whole: [], close: [] };
  for (let at = 0; at <= DAY; at += 10) {
    if (at > 0) world.advance(10);
    const moment: Moment = { at, demand: world.rps, capacity: world.working('app').length * each };
    if (at % 300 === 0) day.whole.push(moment);
    if (at >= CLOSE.from && at <= CLOSE.to) day.close.push(moment);
    if (at > 0 && at % (2 * HOUR) === 0) yield { whole: [...day.whole], close: [...day.close] };
  }
}

/** How much of what was paid for was used, 0..1. */
export function usedShare(moments: readonly Moment[]): number {
  const paid = moments.reduce((sum, { capacity }) => sum + capacity, 0);
  return paid > 0 ? moments.reduce((sum, { demand, capacity }) => sum + Math.min(demand, capacity), 0) / paid : 0;
}

const lived = new Map<Plan, Day>();

/** The day of a design. It grows while it is being simulated, and is kept afterwards. */
function useDay(plan: Plan, peak: number): { day: Day | null; done: boolean } {
  const [state, setState] = useState<{ plan: Plan; day: Day } | null>(null);
  useEffect(() => {
    if (lived.has(plan)) return;
    const hours = liveADay(plan, peak);
    let latest: Day | null = null;
    let timer = 0;
    const next = () => {
      const { value, done } = hours.next();
      if (value) latest = value;
      if (done && latest) lived.set(plan, latest);
      if (latest) setState({ plan, day: latest });
      if (!done) timer = window.setTimeout(next, 0);
    };
    timer = window.setTimeout(next, 0);
    return () => window.clearTimeout(timer);
  }, [plan, peak]);
  const kept = lived.get(plan);
  if (kept) return { day: kept, done: true };
  return { day: state?.plan === plan ? state.day : null, done: false };
}

type Range = 'whole' | 'close';
const DAY_HEIGHT = 190;
const DAY_PAD = { left: 58, right: 10, top: 12, bottom: 24 };

const clock = (second: number): string => `${String(Math.floor(second / HOUR) % 24).padStart(2, '0')}:${String(Math.floor((second % HOUR) / 60)).padStart(2, '0')}`;

/** A round number a little above the highest value. */
function ceiling(value: number): number {
  const unit = 10 ** Math.floor(Math.log10(value));
  return ([1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10].find((step) => step * unit >= value) ?? 10) * unit;
}

function DayPanel({ side, moments, top, range, note }: { side: Side; moments: Moment[]; top: number; range: Range; note: string }) {
  const t = useT();
  const box = useRef<HTMLDivElement>(null);
  const width = useWidth(box, 420);
  const [hovered, setHovered] = useState<number | null>(null);
  const span = range === 'whole' ? { from: 0, to: DAY } : CLOSE;
  const x = (at: number) => DAY_PAD.left + ((at - span.from) / (span.to - span.from)) * (width - DAY_PAD.left - DAY_PAD.right);
  const y = (rps: number) => DAY_HEIGHT - DAY_PAD.bottom - (rps / top) * (DAY_HEIGHT - DAY_PAD.top - DAY_PAD.bottom);
  const ticks = range === 'whole' ? [0, 6, 12, 18, 24].map((hour) => hour * HOUR) : [-5, 0, 5, 10, 15].map((minute) => MESSAGE + minute * 60);
  const demand = moments.map(({ at, demand }) => [x(at), y(demand)] as const);
  // The number of servers changes at once, so the line has steps.
  const capacity = moments.flatMap((moment, index) => (index === 0 ? [[x(moment.at), y(moment.capacity)] as const] : [[x(moment.at), y(moments[index - 1].capacity)] as const, [x(moment.at), y(moment.capacity)] as const]));
  const floor = moments.map(({ at, demand, capacity }) => [x(at), y(Math.min(demand, capacity))] as const);
  const busiest = moments.reduce((best, moment, index) => (moment.demand > moments[best].demand ? index : best), 0);
  // Without a pointer, the busiest moment is shown.
  const shown: Moment | undefined = moments[Math.min(moments.length - 1, hovered ?? busiest)];

  const point = (clientX: number, left: number) => {
    const at = span.from + ((clientX - left - DAY_PAD.left) / (width - DAY_PAD.left - DAY_PAD.right)) * (span.to - span.from);
    const nearest = moments.reduce((best, moment, index) => (Math.abs(moment.at - at) < Math.abs(moments[best].at - at) ? index : best), 0);
    setHovered(nearest);
  };

  return (
    <div className="min-w-0" data-day={side}>
      <h4 className="flex items-center gap-1.5 font-display text-[13px] font-semibold text-ink">
        <SideMark side={side} />
        {t(SIDE_NAME[side])}
      </h4>
      <p className="min-h-4 text-xs text-ink-dim">
        {shown && (
          <>
            {shown.at === DAY ? '24:00' : clock(shown.at)}: {t(TEXT.capacity).toLowerCase()} <strong className="font-semibold text-ink">{t(count(shown.capacity))}</strong>, {t(TEXT.demand).toLowerCase()} <strong className="font-semibold text-ink">{t(count(shown.demand))}</strong>
          </>
        )}
      </p>
      <div ref={box} className="mt-1 min-w-0">
        <svg
          width={width}
          height={DAY_HEIGHT}
          viewBox={`0 0 ${width} ${DAY_HEIGHT}`}
          className="block max-w-full"
          role="img"
          aria-label={`${t(TEXT.dayChart)}, ${t(SIDE_NAME[side])}`}
          onPointerMove={(event) => moments.length > 0 && point(event.clientX, event.currentTarget.getBoundingClientRect().left)}
          onPointerLeave={() => setHovered(null)}
        >
          {[0, 0.5, 1].map((share) => (
            <g key={share}>
              <line x1={DAY_PAD.left} x2={width - DAY_PAD.right} y1={y(top * share)} y2={y(top * share)} stroke="var(--color-line)" />
              <text x={DAY_PAD.left - 7} y={y(top * share) + 4} textAnchor="end" fontSize="11" fill="var(--color-ink-mute)">
                {t(count(top * share))}
              </text>
            </g>
          ))}
          {ticks.map((at, index) => (
            <text key={at} x={x(at)} y={DAY_HEIGHT - 7} textAnchor={index === 0 ? 'start' : index === ticks.length - 1 ? 'end' : 'middle'} fontSize="11" fill="var(--color-ink-mute)">
              {at === DAY ? '24:00' : clock(at)}
            </text>
          ))}
          {moments.length > 1 && (
            <>
              <path d={`${path(capacity)}${path([...floor].reverse()).replace('M', 'L')}Z`} fill={SIDE_COLOR[side]} fillOpacity="0.14" />
              <path d={path(demand)} fill="none" stroke="var(--color-ink)" strokeWidth="2" strokeLinejoin="round" />
              <path d={path(capacity)} fill="none" stroke={SIDE_COLOR[side]} strokeWidth="2" strokeLinejoin="round" data-capacity={side} />
              <line x1={x(shown.at)} x2={x(shown.at)} y1={DAY_PAD.top} y2={DAY_HEIGHT - DAY_PAD.bottom} stroke="var(--color-ink-mute)" strokeOpacity="0.55" />
              <circle cx={x(shown.at)} cy={y(shown.capacity)} r="4" fill={SIDE_COLOR[side]} stroke="var(--color-night-900)" strokeWidth="2" />
              <circle cx={x(shown.at)} cy={y(shown.demand)} r="4" fill="var(--color-ink)" stroke="var(--color-night-900)" strokeWidth="2" />
            </>
          )}
        </svg>
      </div>
      <p className="mt-1 text-[13px] leading-relaxed text-ink-dim">{note}</p>
    </div>
  );
}

export function DayChart({ stage, orderToWork }: { stage: Stage; /** Seconds until a new cloud server works. `null`: there is no autoscaler. */ orderToWork: number | null }) {
  const t = useT();
  const [range, setRange] = useState<Range>('whole');
  const { cloud, onprem } = stage.plans;
  const { day, done } = useDay(cloud, stage.rps);
  // Nothing changes the number of your own servers, so their day needs no simulation.
  const bought = eachCarries(onprem, stage.rps) * onprem.parts.app.count;
  const own = useMemo((): Day => {
    const at = (second: number): Moment => ({ at: second, demand: stage.rps * shareAt(second), capacity: bought });
    return {
      whole: Array.from({ length: DAY / 300 + 1 }, (_, index) => at(index * 300)),
      close: Array.from({ length: (CLOSE.to - CLOSE.from) / 10 + 1 }, (_, index) => at(CLOSE.from + index * 10)),
    };
  }, [stage, bought]);
  const rented = day ?? { whole: [], close: [] };
  // Room for the cloud at its peak from the beginning, so that the scale does not jump while the day is simulated.
  const peak = eachCarries(cloud, stage.rps) * (flow(cloud, { rps: stage.rps }).uses.app?.units ?? 0);
  const top = ceiling(1.05 * Math.max(bought, peak, ...rented.whole.map(({ capacity }) => capacity), ...rented.close.map(({ capacity }) => capacity)));
  const every = own.whole.filter(({ at }) => at % (2 * HOUR) === 0 || at === MESSAGE + 300);

  return (
    <figure className="min-w-0 rounded-2xl border border-line bg-night-900/70 p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <figcaption className="min-w-0 flex-1 basis-64">
          <h3 className="font-display text-base font-semibold text-ink">{t(TEXT.dayChart)}</h3>
          <p className="mt-0.5 text-xs leading-relaxed text-ink-mute">{t(TEXT.dayHint)}</p>
        </figcaption>
        <Segmented size="sm" label={t(TEXT.range)} value={range} onChange={setRange} options={[{ value: 'whole', label: t(TEXT.whole) }, { value: 'close', label: t(TEXT.close) }]} />
      </div>
      <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-ink-dim">
        <li className="flex items-center gap-1.5">
          <span className="h-0.5 w-4 bg-ink" aria-hidden="true" />
          {t(TEXT.demand)}, {t(TEXT.loadShort, { n: '' }).trim()}
        </li>
        <li className="flex items-center gap-1.5">
          <span className="flex" aria-hidden="true">
            <span className="h-0.5 w-2" style={{ background: SIDE_COLOR.onprem }} />
            <span className="h-0.5 w-2" style={{ background: SIDE_COLOR.cloud }} />
          </span>
          {t(TEXT.capacity)}
        </li>
      </ul>
      <div className="mt-3 grid gap-x-5 gap-y-4 sm:grid-cols-2">
        <DayPanel side="onprem" moments={own[range]} top={top} range={range} note={t(TEXT.flat)} />
        <DayPanel side="cloud" moments={rented[range]} top={top} range={range} note={t(!done && rented[range].length < 2 ? TEXT.counting : orderToWork === null ? TEXT.fixed : TEXT.follows, { time: t(lasting(orderToWork ?? 0)) })} />
      </div>
      <dl className="mt-3 grid gap-x-5 gap-y-1 border-t border-line pt-3 text-[13px] text-ink-dim sm:grid-cols-2" data-readout="used">
        {SIDES.map((side) => (
          <div key={side} className="flex items-start gap-1.5">
            <dt className="flex flex-none items-center gap-1.5 text-ink">
              <SideMark side={side} />
              {t(SIDE_NAME[side])}:
            </dt>
            <dd className="min-w-0">{side === 'cloud' && !done ? t(TEXT.counting) : t(TEXT.idle, { share: t(percent(usedShare((side === 'cloud' ? rented : own).whole))) })}</dd>
          </div>
        ))}
      </dl>
      {done && (
        <details className="mt-2 text-[13px]">
          <summary className="cursor-pointer rounded-md text-ink-dim">{t(TEXT.asTable)}</summary>
          <table className="mt-2 w-full border-collapse text-left tabular-nums" aria-label={t(TEXT.dayChart)}>
            <thead>
              <tr className="border-b border-line text-ink-mute">
                <th scope="col" className="py-1 pr-2 font-normal">{t(TEXT.time)}</th>
                <th scope="col" className="px-2 py-1 text-right font-normal">{t(TEXT.demand)}</th>
                {SIDES.map((side) => (
                  <th key={side} scope="col" className="px-2 py-1 text-right font-normal">{`${t(TEXT.capacity)}, ${t(SIDE_NAME[side])}`}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {every.map(({ at, demand, capacity }) => (
                <tr key={at}>
                  <th scope="row" className="py-1 pr-2 font-normal text-ink-dim">{at === DAY ? '24:00' : clock(at)}</th>
                  <td className="px-2 py-1 text-right text-ink">{t(count(demand))}</td>
                  <td className="px-2 py-1 text-right text-ink">{t(count(capacity))}</td>
                  <td className="px-2 py-1 text-right text-ink">{t(count(rented.whole.find((moment) => moment.at === at)?.capacity ?? 0))}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </details>
      )}
    </figure>
  );
}
