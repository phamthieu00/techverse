import { useEffect, useState, type ReactNode } from 'react';
import { useT, type LocalizedText } from '@techverse/i18n';
import { Badge, Button, cx } from '@techverse/ui';
import { flow, GOOD, MOST_RPS, visitorsAt } from '../engine/flow';
import type { World } from '../engine/world';
import { costFor, limitFor } from '../jobs/types';
import { LABELS } from '../labels';
import { PARTS } from '../model/parts';
import { has, type Plan } from '../model/plan';
import type { Change } from './studio-workshop';
import { differenceOf, TEXT, useNumbers } from './text';

/** How long the numbers show what the last change has done to them. */
const SHOWN = 7000;

/** The last change, for as long as it is news. */
function useNews(change: Change | null): Change | null {
  const [old, setOld] = useState<Change | null>(null);
  useEffect(() => {
    if (!change) return;
    const timer = setTimeout(() => setOld(change), SHOWN);
    return () => clearTimeout(timer);
  }, [change]);
  return change === old ? null : change;
}

interface Delta {
  text: string;
  tone: 'good' | 'bad' | 'plain';
}

/** News takes the place of the small print, so that the picture below does not jump. */
function Tile({ name, value, tone, strong, delta, children }: { name: string; value: string; tone?: string; strong?: boolean; delta?: Delta | null; children?: ReactNode }) {
  const chip = delta && (
    <span data-delta className={cx('whitespace-nowrap rounded-md px-1.5 text-xs font-semibold leading-5', delta.tone === 'good' ? 'bg-good/15 text-good' : delta.tone === 'bad' ? 'bg-warn/15 text-warn' : 'bg-night-700 text-ink-dim')}>
      {delta.text}
    </span>
  );
  return (
    <div className={cx('grow basis-[calc(50%-4px)] sm:max-lg:basis-[calc(25%-6px)] rounded-xl border px-2.5 py-1.5 transition-colors', strong ? 'lg:basis-[182px]' : 'lg:basis-[112px]', delta ? 'border-ink-dim/60' : strong ? 'border-fiber/45' : 'border-line', strong ? 'bg-fiber/5' : 'bg-night-950/40')}>
      <dt className="text-[11px] leading-4 text-ink-mute">{name}</dt>
      <dd>
        <span className="flex flex-wrap items-center gap-x-1.5">
          <span className={cx('whitespace-nowrap font-display text-[17px] font-semibold leading-6', tone ?? 'text-ink')}>{value}</span>
          {strong && chip}
        </span>
        <span className="block text-[11px] leading-4 text-ink-dim">{strong ? children : (chip ?? children)}</span>
      </dd>
    </div>
  );
}

export const Tiles = ({ children }: { children: ReactNode }) => {
  const t = useT();
  return (
    <dl aria-label={t(TEXT.numbers)} className="flex flex-wrap gap-2 p-3">
      {children}
    </dl>
  );
};

/** What customers get at this moment: the same three numbers on the bench and during an exam. */
export function LiveTiles({ world, delta }: { world: World; delta?: Delta | null }) {
  const t = useT();
  const { whole, about, percent, wait } = useNumbers();
  const { offered, served, errors, p95 } = world.flow;
  const visitors = visitorsAt(world.rps);
  const well = errors <= GOOD.errors;
  return (
    <>
      <Tile name={t(TEXT.now)} value={t(TEXT.perSecond, { n: whole(offered) })}>
        {t(TEXT.atOnce, { n: about(visitors.atOnce) })}
      </Tile>
      <Tile name={t(TEXT.served)} value={percent(1 - errors)} tone={well ? 'text-good' : errors > 0.01 ? 'text-bad' : 'text-warn'}>
        {well ? t(TEXT.nobodyFails) : t(TEXT.fail, { n: whole(Math.max(1, offered - served)) })}
      </Tile>
      <Tile name={t(TEXT.p95)} value={p95 > 0 ? wait(p95) : '–'} tone={p95 > GOOD.p95 ? 'text-bad' : undefined} delta={delta}>
        {t(TEXT.p95Note)}
      </Tile>
    </>
  );
}

/** During an exam: what the whole day has cost so far. */
export function LostTile({ world }: { world: World }) {
  const t = useT();
  const { about } = useNumbers();
  const lost = world.totals.offered - world.totals.served;
  return (
    <Tile name={t(TEXT.lost)} value={about(lost)} tone={lost >= 1 ? 'text-warn' : 'text-good'}>
      {t(TEXT.lostNote)}
    </Tile>
  );
}

const signed = (value: number, text: string): string => `${value > 0 ? '+' : '−'}${text}`;

/** The numbers of the design, and for a moment what the last change has done to each of them. */
export function Headline({ plan, world, peak, change }: { plan: Plan; world: World; peak: number; change: Change | null }) {
  const t = useT();
  const { whole, about, money, wait, delivery } = useNumbers();
  const news = useNews(change);
  const limit = limitFor(plan);
  const cost = costFor(plan, peak);
  const old = news && { limit: limitFor(news.from), cost: costFor(news.from, peak), p95: flow(plan, { rps: world.rps }).p95 - flow(news.from, { rps: world.rps }).p95 };
  const delta = (difference: number, text: (value: number) => string, better: 'more' | 'less' | null): Delta | null => (Math.abs(difference) < 1 ? null : { text: signed(difference, text(Math.abs(difference))), tone: better === null ? 'plain' : difference > 0 === (better === 'more') ? 'good' : 'bad' });
  return (
    <Tiles>
      <LiveTiles world={world} delta={old && Math.abs(old.p95) >= 3 ? delta(old.p95, wait, 'less') : null} />
      <Tile strong name={t(TEXT.carries)} value={limit.first === null ? t(TEXT.carriesMore, { n: whole(MOST_RPS) }) : t(TEXT.perSecond, { n: whole(limit.rps) })} delta={old && delta(limit.rps - old.limit.rps, (n) => t(TEXT.perSecond, { n: whole(n) }), 'more')}>
        {limit.first === 'queue' && !has(plan, 'worker') ? t(TEXT.noWorker) : t(TEXT.perDay, { n: about(visitorsAt(limit.rps).perDay) })}
        {limit.first && <span className="block text-ink">{t(TEXT.first, { part: t(PARTS[limit.first].name) })}</span>}
      </Tile>
      <Tile name={t(TEXT.perMonth)} value={money(cost.monthly)} delta={old && delta(cost.monthly - old.cost.monthly, money, 'less')}>
        {t(TEXT.busiest, { n: whole(peak) })}
      </Tile>
      {plan.side === 'onprem' && (
        <Tile name={t(TEXT.upfront)} value={money(cost.upfront)} delta={old && delta(cost.upfront - old.cost.upfront, money, 'less')}>
          {t(TEXT.upfrontNote)}
        </Tile>
      )}
      <Tile name={t(plan.side === 'cloud' ? TEXT.readyCloud : TEXT.ready)} value={delivery(cost.days)} delta={old && delta(cost.days - old.cost.days, delivery, 'less')}>
        {t(plan.side === 'cloud' ? TEXT.readyRented : TEXT.readyOwn)}
      </Tile>
    </Tiles>
  );
}

/** The last change in a sentence: what it has brought, or why it has brought nothing. */
function ChangeLine({ change, side }: { change: Change | null; side: Plan['side'] }) {
  const t = useT();
  const { whole, money } = useNumbers();
  // The live region is there from the beginning, or its first news would go unheard.
  const line = 'min-w-0 flex-1 basis-64 text-[13px] leading-relaxed text-ink-dim';
  if (!change) {
    return (
      <p role="status" className={line}>
        {t(TEXT.board, { ready: t(side === 'cloud' ? TEXT.readyCloud : TEXT.ready) })}
      </p>
    );
  }
  const { from, to, peak } = change;
  const [before, after] = [limitFor(from), limitFor(to)];
  const difference = differenceOf(from, to, side === 'cloud' ? LABELS.zones : LABELS.rooms);
  const more = after.rps - before.rps;
  const month = costFor(to, peak).monthly - costFor(from, peak).monthly;
  const say = (text: LocalizedText, values?: Record<string, string>) => t(text, values);
  const name = after.first && t(PARTS[after.first].name);
  const moved = Math.abs(more) > Math.max(1, before.rps * 0.004);
  return (
    <p role="status" className={line}>
      <strong className="font-semibold text-ink">{t(difference.text)}</strong>{' '}
      {moved ? (
        <>
          <span className={more > 0 ? 'font-semibold text-good' : 'font-semibold text-warn'}>{say(more > 0 ? TEXT.more : TEXT.less, { n: whole(Math.abs(more)) })}</span> {name ? after.first !== before.first && say(TEXT.nextLimit, { part: name }) : say(TEXT.noLimit, { n: whole(MOST_RPS) })}
        </>
      ) : difference.part && PARTS[difference.part].tier === 'ops' ? (
        say(TEXT.unchangedOps)
      ) : (
        name && say(TEXT.unchanged, { part: name })
      )}{' '}
      {Math.abs(month) >= 1 && say(month > 0 ? TEXT.costsMore : TEXT.costsLess, { n: money(Math.abs(month)) })}
    </p>
  );
}

/** Under the numbers: the last change, and a way out when something is broken. */
export function NewsLine({ change, world, onRepair }: { change: Change | null; world: World; onRepair(): void }) {
  const t = useT();
  return (
    <div className="flex min-h-12 flex-wrap items-center gap-x-3 gap-y-1.5 border-t border-line px-3 py-1.5">
      <ChangeLine change={change} side={world.plan.side} />
      {world.damaged && (
        <span className="inline-flex flex-wrap items-center gap-2">
          <Badge tone="bad">{t(TEXT.broken)}</Badge>
          <Button size="sm" icon="sync" onClick={onRepair}>
            {t(LABELS.repair)}
          </Button>
        </span>
      )}
    </div>
  );
}
