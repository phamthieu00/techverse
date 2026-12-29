import { useMemo, useState } from 'react';
import type { CustomUnitProps } from '@techverse/domain-contracts';
import { useT } from '@techverse/i18n';
import { Badge, Button, cx, FullscreenButton, Icon, NodeGlyph, RichText, useFullscreen } from '@techverse/ui';
import { visitorsAt } from '../engine/flow';
import { PARTS } from '../model/parts';
import { PART_IDS, SIDES, type PartId, type Side } from '../model/plan';
import { STAGES } from '../model/stages';
import { CostChart, DayChart } from './compare-charts';
import { Live } from './compare-live';
import { CompareTable, figuresOf, freshParts, grownParts, PartCard } from './compare-table';
import { count, crowd, SIDE_NAME, TEXT } from './compare-text';

const KEY = 'techverse.assembly-hall.compare';

/** The steps that were opened, by id. The learner comes back to the one that was opened last. */
interface Visit {
  seen: string[];
  at: number;
}

function recall(): Visit {
  try {
    const saved = JSON.parse(sessionStorage.getItem(KEY) ?? 'null') as { seen?: unknown; at?: unknown } | null;
    const seen = Array.isArray(saved?.seen) ? saved.seen : [];
    const at = Math.max(0, STAGES.findIndex(({ id }) => id === saved?.at));
    return { seen: STAGES.filter(({ id }, index) => index === at || seen.includes(id)).map(({ id }) => id), at };
  } catch {
    return { seen: [STAGES[0].id], at: 0 };
  }
}

function remember({ seen, at }: Visit): void {
  try {
    sessionStorage.setItem(KEY, JSON.stringify({ seen, at: STAGES[at].id }));
  } catch {
    // Without storage everything still works; it only starts fresh after a reload.
  }
}

const firstPart = (at: number): PartId => freshParts(STAGES[at], STAGES[at - 1], PART_IDS).find(({ id }) => at > 0 || id === 'app')?.id ?? 'app';

/** One shop grows from a single server to a system for a whole country, on both sides at the same time. */
export function Compare({ reducedMotion, onComplete }: CustomUnitProps) {
  const t = useT();
  const [visit, setVisit] = useState(recall);
  const [focus, setFocus] = useState<PartId>(() => firstPart(visit.at));
  const [paused, setPaused] = useState(false);
  const [shown, setShown] = useState<Side>('onprem');
  const { frame, full, toggle } = useFullscreen<HTMLDivElement>();

  const { at, seen } = visit;
  const stage = STAGES[at];
  const before = STAGES[at - 1];
  const figures = useMemo(() => ({ onprem: figuresOf(stage.plans.onprem, stage.rps), cloud: figuresOf(stage.plans.cloud, stage.rps) }), [stage]);
  const fresh = useMemo(() => freshParts(stage, before, PART_IDS), [stage, before]);
  const grown = useMemo(() => grownParts(stage, before, PART_IDS), [stage, before]);

  const go = (to: number) => {
    if (to === at || to < 0 || to >= STAGES.length) return;
    const { id } = STAGES[to];
    const next: Visit = { at: to, seen: seen.includes(id) ? seen : [...seen, id] };
    setVisit(next);
    setFocus(firstPart(to));
    remember(next);
    if (next.seen.length === STAGES.length && seen.length < STAGES.length) onComplete();
  };

  const load = (rps: number) => t(TEXT.loadShort, { n: t(count(rps)) });
  const visitors = (rps: number) => t(TEXT.visitors, { n: t(crowd(visitorsAt(rps).perDay)) });
  const heading = at === 0 ? TEXT.first : TEXT.fresh;

  return (
    <div ref={frame} className={cx('space-y-4 text-ink', full && 'tv-full')}>
      <div className="flex flex-wrap items-center gap-2">
        <Badge tone={seen.length === STAGES.length ? 'good' : 'neutral'}>{t(TEXT.seen, { done: seen.length, total: STAGES.length })}</Badge>
        <span className="ml-auto">
          <FullscreenButton full={full} onClick={toggle} />
        </span>
      </div>

      <nav aria-label={t(TEXT.steps)}>
        <ol className="grid grid-cols-5 gap-1.5 sm:gap-2">
          {STAGES.map(({ id, name, rps }, index) => {
            const current = index === at;
            const done = seen.includes(id);
            return (
              <li key={id} className="min-w-0">
                <button
                  type="button"
                  aria-current={current ? 'step' : undefined}
                  aria-label={`${t(TEXT.stepName, { n: index + 1, name: t(name), load: load(rps), visitors: visitors(rps) })}${done && !current ? ` (${t(TEXT.seenMark)})` : ''}`}
                  onClick={() => go(index)}
                  className={cx('flex h-full w-full min-w-0 flex-col items-center gap-0.5 rounded-xl border px-1.5 py-2 text-center transition-colors md:items-start md:px-3 md:text-left', current ? 'border-mint/70 bg-mint/10' : 'border-line bg-night-900/70 hover:border-mint/40')}
                >
                  <span className="flex items-center gap-1 text-xs text-ink-mute">
                    <span className="hidden md:inline">{t(TEXT.step, { n: index + 1 })}</span>
                    <span className="font-display text-sm font-semibold text-ink md:hidden">{index + 1}</span>
                    {done && !current && <Icon name="check" size={13} className="text-good" />}
                  </span>
                  <span className="hidden font-display text-sm leading-tight font-semibold text-ink md:block">{t(name)}</span>
                  <span className="hidden text-xs text-ink-dim md:block">{load(rps)}</span>
                  <span className="hidden text-xs text-ink-mute md:block">{visitors(rps)}</span>
                </button>
              </li>
            );
          })}
        </ol>
      </nav>

      <section className="rounded-2xl border border-line bg-night-900/70 p-4">
        <div className="flex flex-wrap items-start gap-x-6 gap-y-3">
          <div aria-live="polite" className="min-w-0 flex-1 basis-[420px]">
            <h2 className="font-display text-lg font-semibold text-ink">{t(stage.name)}</h2>
            <p className="mt-0.5 text-[13px] text-ink-mute">
              {load(stage.rps)}, {visitors(stage.rps)}
            </p>
            <p className="mt-2 max-w-[860px] text-sm leading-relaxed text-ink">
              <RichText text={t(stage.story)} />
            </p>
          </div>
          <div className="flex gap-2">
            {/* Not `disabled`: at the end of the row the focus would get lost. */}
            <Button size="sm" icon="chevron-left" aria-disabled={at === 0} className="aria-disabled:cursor-not-allowed aria-disabled:opacity-50" onClick={() => go(at - 1)}>
              {t(TEXT.back)}
            </Button>
            <Button size="sm" variant="primary" icon="chevron-right" aria-disabled={at === STAGES.length - 1} className="aria-disabled:cursor-not-allowed aria-disabled:opacity-50" onClick={() => go(at + 1)}>
              {t(TEXT.next)}
            </Button>
          </div>
        </div>
        {fresh.length > 0 && (
          <div className="mt-3 flex flex-wrap items-center gap-1.5">
            <span className="mr-1 text-[13px] text-ink-mute">{t(heading)}:</span>
            {fresh.map(({ id }) => (
              <button
                key={id}
                type="button"
                aria-pressed={focus === id}
                onClick={() => setFocus(id)}
                className={cx('inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-semibold transition-colors', focus === id ? 'border-mint bg-mint/15 text-ink' : 'border-mint/40 text-ink-dim hover:border-mint/70 hover:text-ink')}
              >
                <Icon name="plus" size={12} className="text-mint" />
                {t(PARTS[id].name)}
              </button>
            ))}
          </div>
        )}
        {grown.length > 0 && <p className="mt-2 text-xs leading-relaxed text-ink-mute">{t(TEXT.grown, { parts: grown.map((id) => t(PARTS[id].name)).join(', ') })}</p>}
      </section>

      <Live key={stage.id} stage={stage} fresh={at === 0 ? [] : fresh.map(({ id }) => id)} focus={focus} onFocus={setFocus} paused={paused} onPause={setPaused} shown={shown} onShow={setShown} reducedMotion={reducedMotion} />

      <div className="grid items-start gap-4 min-[1100px]:grid-cols-2">
        <PartCard id={focus} stage={stage} figures={figures} />
        {fresh.length > 0 && (
          <section className="min-w-0 rounded-2xl border border-line bg-night-900/70 p-4">
            <h3 className="font-display text-base font-semibold text-ink">{t(at === 0 ? TEXT.first : TEXT.why)}</h3>
            <ul className="mt-2 space-y-2.5">
              {fresh.map(({ id, sides }) => (
                <li key={id} className="flex gap-2.5 text-[13px] leading-relaxed">
                  <span className="mt-0.5 flex-none text-mint">
                    <NodeGlyph kind={PARTS[id].glyph} size={18} />
                  </span>
                  <p className="min-w-0 text-ink-dim">
                    <span className="font-semibold text-ink">{t(PARTS[id].name)}</span>{' '}
                    {sides.length < SIDES.length && <Badge className="mr-1">{t(TEXT.onlyOn, { side: t(SIDE_NAME[sides[0]]) })}</Badge>}
                    <RichText text={t(at === 0 ? PARTS[id].what : PARTS[id].without)} />
                  </p>
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>

      <CompareTable stage={stage} figures={figures} />

      <div className="grid items-start gap-4 min-[1100px]:grid-cols-2">
        <CostChart stage={stage} />
        <DayChart stage={stage} orderToWork={figures.cloud.oneMore} />
      </div>
    </div>
  );
}
