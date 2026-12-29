import type { ReactNode } from 'react';
import { useT, type LocalizedText } from '@techverse/i18n';
import { NodeGlyph, RichText } from '@techverse/ui';
import { limitOf, unitsAt, visitorsAt, type Limit } from '../engine/flow';
import { review, singlePoints, type Finding } from '../engine/review';
import { World } from '../engine/world';
import { ASSUME, costOf, type Cost } from '../model/cost';
import { PARTS, sizeOf, specOf } from '../model/parts';
import { has, SIDES, type PartId, type Plan, type Side } from '../model/plan';
import type { Stage } from '../model/stages';
import { amount, count, crowd, decimal, delivery, dollars, lasting, percent, SIDE_COLOR, SIDE_NAME, TEXT } from './compare-text';

/** The mark of a side beside its name. Names themselves keep the colour of text. */
export function SideMark({ side }: { side: Side }) {
  return <span className="h-2.5 w-2.5 flex-none rounded-[3px]" style={{ background: SIDE_COLOR[side] }} aria-hidden="true" />;
}

// --- What the model says about one side of a step ----------------------------------

export interface Figures {
  limit: Limit;
  cost: Cost;
  /** Rented machines that run at the load of the step. */
  instances: number;
  alone: PartId[];
  advice: Finding[];
  /** Seconds until one more application server works. `null`: nobody starts it by itself. */
  oneMore: number | null;
  /** Seconds until a dead application server is replaced. */
  replaced: number;
}

export function figuresOf(plan: Plan, rps: number): Figures {
  const world = new World(plan, rps);
  const instances = [...world.machines.values()].reduce((sum, list) => sum + list.length, 0);

  // How long things take is asked from the world itself: a crowd arrives, and a machine dies.
  const crowded = new World(plan, rps);
  crowded.setLoad(rps * 8);
  let oneMore: number | null = null;
  for (let second = 0; second < 60 && oneMore === null; second += 1) {
    crowded.advance(1);
    const coming = crowded.machines.get('app')?.find(({ state }) => state === 'starting');
    if (coming?.until) oneMore = coming.until - crowded.now;
  }
  world.cause({ kind: 'machine', part: 'app' });
  const dead = world.machines.get('app')?.find(({ state }) => state === 'down');

  return {
    limit: limitOf(plan),
    cost: costOf(plan, rps),
    instances,
    alone: singlePoints(plan),
    advice: review(plan, rps).filter(({ tone }) => tone !== 'info'),
    oneMore,
    replaced: (dead?.until ?? world.now) - world.now,
  };
}

/** Dollars per month for one part; it can have more than one line on the bill. */
export const monthlyOf = (cost: Cost, id: PartId): number => cost.lines.filter((line) => line.id === id).reduce((sum, line) => sum + line.monthly, 0);

// --- The table ------------------------------------------------------------------------

function Advice({ findings }: { findings: Finding[] }) {
  const t = useT();
  if (findings.length === 0) return t(TEXT.adviceNone);
  return (
    <details>
      <summary className="cursor-pointer rounded-md underline decoration-ink-mute/60 underline-offset-4">{t(findings.length === 1 ? TEXT.adviceOne : TEXT.adviceCount, { n: findings.length })}</summary>
      <ul className="mt-1.5 list-disc space-y-1 pl-4 text-xs leading-relaxed text-ink-dim">
        {findings.map(({ id, text }) => (
          <li key={id}>{t(text)}</li>
        ))}
      </ul>
    </details>
  );
}

export function CompareTable({ stage, figures }: { stage: Stage; figures: Record<Side, Figures> }) {
  const t = useT();
  const names = (ids: PartId[]) => ids.map((id) => t(PARTS[id].name)).join(', ');
  const rows: { id: string; label: LocalizedText; hint?: string; cell: (side: Side, figures: Figures) => ReactNode }[] = [
    {
      id: 'carries',
      label: TEXT.carries,
      cell: (_, { limit }) => (
        <>
          <strong className="font-semibold text-ink">{t(TEXT.loadShort, { n: t(count(limit.rps)) })}</strong>
          <span className="block text-xs text-ink-mute">{t(TEXT.visitors, { n: t(crowd(visitorsAt(limit.rps).perDay)) })}</span>
        </>
      ),
    },
    { id: 'gives', label: TEXT.gives, cell: (_, { limit }) => t(limit.first ? PARTS[limit.first].name : TEXT.givesNone) },
    { id: 'cost', label: TEXT.cost, hint: t(TEXT.costHint, { n: ASSUME.months }), cell: (_, { cost }) => <strong className="font-semibold text-ink">{t(dollars(cost.monthly))}</strong> },
    { id: 'upfront', label: TEXT.upfront, cell: (_, { cost }) => t(dollars(cost.upfront)) },
    { id: 'wait', label: TEXT.wait, cell: (_, { cost }) => t(delivery(cost.days)) },
    { id: 'machines', label: TEXT.machines, cell: (side, { cost, instances }) => (side === 'onprem' ? t(count(cost.machines)) : t(instances === 1 ? TEXT.rentedOne : TEXT.rented, { n: t(count(instances)) })) },
    { id: 'people', label: TEXT.people, cell: (_, { cost }) => t(TEXT.peopleValue, { n: t(decimal(cost.engineers)) }) },
    {
      id: 'one-more',
      label: TEXT.oneMore,
      cell: (side, { oneMore }) => (side === 'onprem' ? t(TEXT.oneMoreOwn, { n: Math.round((specOf('onprem', 'app')?.days ?? 0) / 7) }) : oneMore === null ? t(TEXT.oneMoreByHand) : t(TEXT.oneMoreRented, { time: t(lasting(oneMore)) })),
    },
    { id: 'disk', label: TEXT.disk, cell: (side, { replaced }) => t(side === 'onprem' ? TEXT.diskOwn : TEXT.diskRented, { time: t(lasting(replaced)) }) },
    { id: 'alone', label: TEXT.alone, cell: (_, { alone }) => (alone.length === 0 ? t(TEXT.aloneNone) : names(alone)) },
    { id: 'advice', label: TEXT.advice, cell: (_, { advice }) => <Advice findings={advice} /> },
  ];

  return (
    <section className="min-w-0 rounded-2xl border border-line bg-night-900/70 p-4">
      <table className="w-full table-fixed border-collapse text-left text-[13px] leading-snug">
        <caption className="pb-3 text-left">
          <span className="block font-display text-base font-semibold text-ink">{t(TEXT.table)}</span>
          <span className="text-xs text-ink-mute">{t(TEXT.tableFor, { n: t(count(stage.rps)) })}</span>
        </caption>
        <colgroup>
          <col className="w-[30%]" />
          <col />
          <col />
        </colgroup>
        <thead>
          <tr className="border-b border-line">
            <th scope="col" className="py-2 pr-2 font-normal text-ink-mute">
              {t(TEXT.row)}
            </th>
            {SIDES.map((side) => (
              <th key={side} scope="col" className="px-2 py-2 font-display font-semibold text-ink">
                <span className="flex items-center gap-1.5">
                  <SideMark side={side} />
                  {t(SIDE_NAME[side])}
                </span>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map(({ id, label, hint, cell }) => (
            <tr key={id} data-row={id} className="border-b border-line/60 align-top last:border-b-0">
              <th scope="row" className="py-2 pr-2 font-normal text-ink-dim">
                {t(label)}
                {hint && <span className="block text-xs text-ink-mute">{hint}</span>}
              </th>
              {SIDES.map((side) => (
                <td key={side} data-side={side} className="px-2 py-2 break-words text-ink">
                  {cell(side, figures[side])}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      <p className="mt-3 border-t border-line pt-3 text-xs leading-relaxed text-ink-dim">{t(TEXT.honest, { months: ASSUME.months, average: t(percent(ASSUME.average)), engineer: t(dollars(ASSUME.engineer)) })}</p>
    </section>
  );
}

// --- One part, on both sides -------------------------------------------------------------

function PartSide({ id, side, stage, cost }: { id: PartId; side: Side; stage: Stage; cost: Cost }) {
  const t = useT();
  const plan = stage.plans[side];
  const spec = specOf(side, id);
  const placed = plan.parts[id];
  const monthly = monthlyOf(cost, id);
  return (
    <div data-part-side={side} className="min-w-0 rounded-xl border border-line bg-night-950/40 p-3">
      <h4 className="flex items-center gap-1.5 text-xs text-ink-mute">
        <SideMark side={side} />
        {t(SIDE_NAME[side])}
      </h4>
      {!spec ? (
        <p className="mt-2 text-[13px] leading-relaxed text-ink-dim">{t(TEXT.notHere)}</p>
      ) : (
        <>
          <p className="mt-1.5 font-display text-sm font-semibold text-ink">{t(spec.product)}</p>
          {placed ? (
            <dl className="mt-2 grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 text-[13px] leading-snug">
              <dt className="text-ink-mute">{t(TEXT.size)}</dt>
              <dd className="text-ink">{t(sizeOf(plan, id).label)}</dd>
              <dt className="text-ink-mute">{t(TEXT.number)}</dt>
              <dd className="text-ink">{t(amount(plan, id, unitsAt(plan, id, stage.rps)))}</dd>
              <dt className="text-ink-mute">{t(TEXT.arrives)}</dt>
              <dd className="text-ink">{t(delivery(spec.days))}</dd>
              <dt className="text-ink-mute">{t(TEXT.monthly)}</dt>
              <dd className="text-ink">{monthly > 0 ? t(dollars(monthly)) : t(TEXT.included)}</dd>
            </dl>
          ) : (
            <p className="mt-2 text-[13px] text-ink-dim">{t(TEXT.notYet)}</p>
          )}
          <p className="mt-2 text-[13px] leading-relaxed text-ink-dim">
            <RichText text={t(spec.note)} />
          </p>
        </>
      )}
    </div>
  );
}

export function PartCard({ id, stage, figures }: { id: PartId; stage: Stage; figures: Record<Side, Figures> }) {
  const t = useT();
  const part = PARTS[id];
  return (
    <section aria-label={t(TEXT.part)} className="min-w-0 rounded-2xl border border-line bg-night-900/70 p-4">
      <div aria-live="polite">
        <h3 className="flex items-center gap-2 font-display text-base font-semibold text-ink">
          <span className="text-mint">
            <NodeGlyph kind={part.glyph} size={22} />
          </span>
          {t(part.name)}
        </h3>
        <p className="mt-1 text-[13px] leading-relaxed text-ink-dim">
          <RichText text={t(part.what)} />
        </p>
      </div>
      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        {SIDES.map((side) => (
          <PartSide key={side} id={id} side={side} stage={stage} cost={figures[side].cost} />
        ))}
      </div>
      <p className="mt-3 text-xs text-ink-mute">{t(TEXT.partHint)}</p>
    </section>
  );
}

/** The parts of a step that the step before did not have, on either side. */
export function freshParts(stage: Stage, before: Stage | undefined, ids: readonly PartId[]): { id: PartId; sides: Side[] }[] {
  return ids.map((id) => ({ id, sides: SIDES.filter((side) => has(stage.plans[side], id) && !(before && has(before.plans[side], id))) })).filter(({ sides }) => sides.length > 0);
}

/** Parts that were there before and have another size or number now. */
export const grownParts = (stage: Stage, before: Stage | undefined, ids: readonly PartId[]): PartId[] =>
  before ? ids.filter((id) => SIDES.some((side) => has(stage.plans[side], id) && has(before.plans[side], id) && JSON.stringify(stage.plans[side].parts[id]) !== JSON.stringify(before.plans[side].parts[id]))) : [];
