import { useState, type PointerEvent } from 'react';
import { useT, type LocalizedText } from '@techverse/i18n';
import { Button, cx, Icon, RichText } from '@techverse/ui';
import type { Day, Moment } from './studio-day';
import { TEXT, useNumbers } from './text';

const WIDTH = 640;
const HEIGHT = 100;

/** The curve of the day: what was asked, what was answered, and in red what lies between the two. */
export function DayChart({ day }: { day: Day; /** The day goes on in place. */ version: number }) {
  const t = useT();
  const { whole, about, percent, clock } = useNumbers();
  const [hovered, setHovered] = useState<Moment | null>(null);
  const { moments, exam } = day;
  const { totals } = day.run.world;
  const peak = Math.max(1, ...moments.map(({ offered }) => offered));
  const x = (at: number) => (at / exam.seconds) * WIDTH;
  const y = (rps: number) => HEIGHT * (1 - rps / peak);
  const line = (of: (moment: Moment) => number, list = moments) => list.map((moment) => `${x(moment.at).toFixed(1)},${y(of(moment)).toFixed(1)}`);
  const first = x(moments[0]?.at ?? 0).toFixed(1);
  const last = x(moments.at(-1)?.at ?? 0).toFixed(1);
  const lost = totals.offered - totals.served;

  const hover = (event: PointerEvent<SVGSVGElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    if (box.width === 0) return;
    const at = ((event.clientX - box.left) / box.width) * exam.seconds;
    setHovered(moments.reduce<Moment | null>((nearest, moment) => (nearest === null || Math.abs(moment.at - at) < Math.abs(nearest.at - at) ? moment : nearest), null));
  };

  return (
    <figure className="min-w-0">
      <figcaption className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-ink-dim">
        <span className="font-display text-[13px] font-semibold text-ink">{t(TEXT.chart)}</span>
        <span className="inline-flex items-center gap-1.5">
          <span className="w-4 border-t-2 border-dashed border-ink" aria-hidden="true" />
          {t(TEXT.asked)}
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2.5 w-4 rounded-sm border-t-2 border-fiber bg-fiber/25" aria-hidden="true" />
          {t(TEXT.answered)}
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2.5 w-4 rounded-sm bg-bad" aria-hidden="true" />
          {t(TEXT.missed)}
        </span>
        <span className="ml-auto font-mono text-[11px] text-ink">{hovered && `${clock(hovered.at)} · ${whole(hovered.offered)}/s · ${percent(hovered.offered > 0 ? hovered.served / hovered.offered : 1)}`}</span>
      </figcaption>
      {/* The curve is stretched to the width there is. Text and marks lie on top of it, so they keep their size. */}
      <div className="relative mt-1 pb-6 pt-5">
        <span className="absolute left-0 top-0 text-[11px] leading-4 text-ink-mute">{whole(peak)}/s</span>
        <svg viewBox={`0 0 ${WIDTH} ${HEIGHT}`} preserveAspectRatio="none" role="img" aria-label={t(TEXT.chartText, { peak: whole(peak), lost: about(lost), all: about(totals.offered) })} className="block h-32 w-full touch-pan-y" onPointerMove={hover} onPointerLeave={() => setHovered(null)}>
          <path d={`M0 0H${WIDTH}M0 ${HEIGHT}H${WIDTH}`} stroke="var(--color-line)" vectorEffect="non-scaling-stroke" />
          <polygon points={[...line(({ served }) => served), `${last},${HEIGHT}`, `${first},${HEIGHT}`].join(' ')} fill="var(--color-fiber)" fillOpacity={0.22} />
          <polygon points={[...line(({ offered }) => offered), ...line(({ served }) => served, moments.toReversed())].join(' ')} fill="var(--color-bad)" fillOpacity={0.85} />
          <polyline points={line(({ served }) => served).join(' ')} fill="none" stroke="var(--color-fiber)" strokeWidth={2} strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
          <polyline points={line(({ offered }) => offered).join(' ')} fill="none" stroke="var(--color-ink)" strokeWidth={1.5} strokeDasharray="4 3" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
          {hovered && <path d={`M${x(hovered.at)} 0V${HEIGHT}`} stroke="var(--color-ink)" strokeOpacity={0.6} vectorEffect="non-scaling-stroke" />}
        </svg>
        <span className="absolute bottom-0 left-0 text-[11px] leading-4 text-ink-mute">0:00</span>
        <span className="absolute bottom-0 right-0 text-[11px] leading-4 text-ink-mute">{clock(exam.seconds)}</span>
        {exam.events.map((event, index) => event.at <= day.run.world.now && <span key={index} className="absolute bottom-3.5 h-0 w-0 -translate-x-1/2 border-x-[5px] border-b-[7px] border-x-transparent border-b-warn" style={{ left: `${(event.at / exam.seconds) * 100}%` }} aria-hidden="true" />)}
      </div>
    </figure>
  );
}

interface DayPanelProps {
  day: Day;
  version: number;
  debrief: LocalizedText;
  /** What the job was worth, once the day was passed. `null`: it has no score. */
  score: string | null;
  /** The chart stands here when there is room beside the picture, and under the picture otherwise. */
  charted: boolean;
  onLeave(): void;
}

/** What happened so far, and how each check stands. */
export function DayPanel({ day, version, debrief, score, charted, onLeave }: DayPanelProps) {
  const t = useT();
  const { clock } = useNumbers();
  const { run, exam } = day;
  const { over, world } = run;
  const passed = over && run.passed;
  const events = [...exam.events].sort((a, b) => a.at - b.at).slice(0, run.happened);
  return (
    <div className="space-y-4 text-[13px] leading-relaxed">
      <section>
        <h3 className={cx('flex items-center gap-2 font-display text-sm font-semibold', !over ? 'text-fiber' : passed ? 'text-good' : 'text-bad')}>
          <Icon name={!over ? 'clock' : passed ? 'check' : 'warn'} size={16} />
          {t(TEXT.exam)}
        </h3>
        <div role="status">
          {over ? (
            <>
              <p className={cx('mt-1.5 text-[15px] font-semibold', passed ? 'text-good' : 'text-bad')}>{t(passed ? TEXT.passed : TEXT.failed)}</p>
              <p className={passed ? 'mt-1.5 text-sm text-ink' : 'mt-0.5 text-ink-dim'}>
                <RichText text={t(passed ? debrief : TEXT.failedNote)} />
              </p>
              {passed && score && <p className="mt-2 text-ink-dim">{score}</p>}
            </>
          ) : (
            <p className="mt-1.5 text-ink-dim">{t(TEXT.examRuns)}</p>
          )}
        </div>
      </section>
      {charted && (
        <div className="hidden xl:block">
          <DayChart day={day} version={version} />
        </div>
      )}
      <section>
        <h4 className="font-display text-[13px] font-semibold text-ink">{t(TEXT.checks)}</h4>
        <ul className="mt-1.5 space-y-2">
          {exam.checks.map((check) => {
            const ok = check.ok(world);
            return (
              <li key={check.id} className="flex gap-2">
                <span className={cx('mt-0.5 grid h-[18px] w-[18px] flex-none place-items-center rounded-full', !over ? 'bg-night-700 text-ink-mute' : ok ? 'bg-good/20 text-good' : 'bg-bad/20 text-bad')} aria-hidden="true">
                  <Icon name={!over ? 'clock' : ok ? 'check' : 'close'} size={12} />
                </span>
                <span className="min-w-0">
                  <span className="text-ink">
                    <RichText text={t(check.text)} />
                  </span>
                  <span className={cx('block', over ? (ok ? 'text-good' : 'text-bad') : 'text-ink-dim')}>
                    {t(check.measured(world))} {over && <span className="text-xs">({t(ok ? TEXT.met : TEXT.unmet)})</span>}
                  </span>
                </span>
              </li>
            );
          })}
        </ul>
      </section>
      {over && (
        <Button variant="primary" className="w-full" onClick={onLeave}>
          {t(TEXT.toBench)}
        </Button>
      )}
      <section aria-live="polite" className="border-t border-line pt-3">
        <h4 className="font-display text-[13px] font-semibold text-ink">{t(TEXT.events)}</h4>
        {events.length === 0 ? (
          <p className="mt-1 text-ink-dim">{t(TEXT.eventsNone)}</p>
        ) : (
          <ol className="mt-1.5 space-y-1.5">
            {events.map((event, index) => (
              <li key={index} className="flex gap-2">
                <span className="w-12 flex-none text-right font-mono text-[11px] leading-[20px] text-ink-mute">{clock(event.at)}</span>
                <span className="min-w-0 text-warn">
                  <RichText text={t(event.text)} />
                </span>
              </li>
            ))}
          </ol>
        )}
      </section>
    </div>
  );
}
