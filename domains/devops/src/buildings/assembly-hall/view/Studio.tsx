import { useEffect, useEffectEvent, useReducer, useRef, useState } from 'react';
import type { CustomUnitProps } from '@techverse/domain-contracts';
import { useT, type LocalizedText } from '@techverse/i18n';
import { cx, FullscreenButton, RichText, useFullscreen } from '@techverse/ui';
import type { Fault } from '../engine/world';
import { limitFor, type Job } from '../jobs/types';
import { LABELS } from '../labels';
import { catalogOf, fresh } from '../model/parts';
import { has, withPart, type PartId, type Plan } from '../model/plan';
import { STAGES } from '../model/stages';
import { Diagram } from './Diagram';
import { Inspector, loadConfig } from './Inspector';
import { LoadBar } from './LoadBar';
import { CostPanel, LogPanel, PartsList, ReviewPanel } from './panels';
import { Day } from './studio-day';
import { DayChart, DayPanel } from './studio-exam';
import { Headline, LiveTiles, LostTile, NewsLine, Tiles } from './studio-headline';
import { JobPanel } from './studio-job';
import { readSaved, writeSaved } from './studio-save';
import { BenchTools, DayTools, type Speed } from './studio-toolbar';
import { samePlan, Workshop } from './studio-workshop';
import { TEXT, useNumbers } from './text';

type Tab = 'job' | 'part' | 'parts' | 'review' | 'cost' | 'log';

/** Simulated seconds in a real one, at normal speed. */
const TIME = 10;
const REPAINT = 160;
/** The clock and the queue go on even when nothing else happens. */
const REPAINT_IDLE = 500;
/** To the end of an exam without waiting: so much work in every frame, in milliseconds. */
const HURRY = 12;

/** A few more bots than customers. */
const swarmOf = (rps: number): number => Math.min(100_000, Math.max(100, Math.round(rps / 80) * 100));

export function JobRoom({ job, unit, reducedMotion, onComplete }: CustomUnitProps & { job: Job }) {
  const t = useT();
  const { whole } = useNumbers();
  const key = `techverse.assembly-hall.${unit.id}`;
  const [shop, setShop] = useState(() => new Workshop(job, readSaved(key, job)));
  const [day, setDay] = useState<Day | null>(null);
  // Workshop and world change in place; this asks React to look again.
  const [version, repaint] = useReducer((count: number) => count + 1, 0);
  const [focus, setFocus] = useState<PartId | null>(null);
  const [tab, setTab] = useState<Tab>('job');
  const [dragging, setDragging] = useState<PartId | null>(null);
  const [paused, setPaused] = useState(false);
  const [speed, setSpeed] = useState<Speed>('1');
  const [closed, setClosed] = useState<string | null>(null);
  const stored = useRef('');
  const panel = useRef<HTMLDivElement>(null);
  const page = useRef<HTMLDivElement>(null);
  const held = useRef<Element | null>(null);
  const { frame, full, toggle } = useFullscreen<HTMLDivElement>();

  // --- Time ----------------------------------------------------------------------

  const look = () => {
    const done = day ? shop.grade(day) : shop.check();
    const text = JSON.stringify(shop.save());
    if (text !== stored.current) writeSaved(key, text);
    stored.current = text;
    if (done) onComplete({ score: shop.score, hintsUsed: shop.hints.length, attempts: shop.failed + 1 });
  };
  const paint = useEffectEvent(look);

  // Fetched now, so that a connection lost in the middle of a job does not matter. If it fails, the first part opened tries again.
  useEffect(() => {
    loadConfig().catch(() => {});
  }, []);
  useEffect(() => {
    let request = 0;
    let last: number | null = null;
    let painted = -Infinity;
    let seen = -1;
    let rest = 0;
    const tick = (time: number) => {
      // After a pause of the browser the workshop goes on where it was, instead of rushing to catch up.
      const step = last === null ? 0 : Math.min(100, Math.max(0, time - last));
      last = time;
      if (!paused) {
        rest += (step / 1000) * (day ? day.pace : TIME * Number(speed));
        const seconds = Math.floor(rest);
        rest -= seconds;
        if (!day) {
          shop.advance(seconds);
          shop.climbOn(step);
        } else if (day.hurry) {
          const start = performance.now();
          while (!day.run.over && performance.now() - start < HURRY) day.advance(60);
        } else {
          day.advance(seconds);
        }
      }
      const world = day ? day.run.world : shop.world;
      if (time - painted > (world.version === seen ? REPAINT_IDLE : REPAINT)) {
        painted = time;
        seen = world.version;
        paint();
        repaint();
      }
      request = requestAnimationFrame(tick);
    };
    request = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(request);
  }, [shop, day, paused, speed]);

  // --- What the learner does -------------------------------------------------------

  const act = (change: () => void) => {
    change();
    look();
    repaint();
  };
  const design = (plan: Plan) => act(() => shop.apply(plan, performance.now()));
  const open = (id: PartId) => {
    setFocus(id);
    setTab('part');
  };
  const add = (id: PartId) => {
    setDragging(null);
    setFocus(id);
    if (!has(shop.plan, id)) design(withPart(shop.plan, id, fresh(shop.side, id)));
  };
  const cause = (fault: Fault) => act(() => shop.cause(fault));
  const repair = () => act(() => shop.world.repair());
  const sheet = () => {
    setTab('job');
    panel.current?.scrollIntoView?.({ block: 'nearest' });
  };

  const restart = () => {
    writeSaved(key, null);
    stored.current = '';
    setShop(new Workshop(job));
    setDay(null);
    setFocus(null);
    setClosed(null);
  };
  const startDay = () => {
    if (!job.exam) return;
    shop.calmDown();
    setDay(new Day(job.exam, shop.plan));
    setPaused(false);
    setTab('job');
  };

  const escape = useEffectEvent((event: KeyboardEvent) => {
    // A number that is being typed goes first; the field takes care of that itself.
    if (event.key !== 'Escape' || (event.target instanceof HTMLElement && event.target.dataset.draft === 'true')) return;
    event.stopImmediatePropagation();
    if (dragging) setDragging(null);
    else setFocus(null);
  });
  const holding = dragging !== null || focus !== null;
  useEffect(() => {
    if (!holding) return;
    window.addEventListener('keydown', escape, true);
    return () => window.removeEventListener('keydown', escape, true);
  }, [holding]);

  // Some buttons are gone once they have done their work, and the focus with them. The next Tab would start at the top of the page.
  useEffect(() => {
    const last = held.current;
    if (!last || last.isConnected || document.activeElement !== document.body) return;
    const part = last instanceof SVGElement && focus ? frame.current?.querySelector<SVGElement>(`[data-part="${focus}"]`) : null;
    (part ?? page.current)?.focus({ preventScroll: true });
  });

  // --- The picture -----------------------------------------------------------------

  const { plan, side, peak, run } = shop;
  const world = day ? day.run.world : shop.world;
  const stage = job.presets && !day ? STAGES.find((entry) => samePlan(entry.plans[side], plan)) : undefined;
  const rulesOpen = (job.rules ?? []).filter((rule) => !rule.ok(plan)).length;
  const undone = job.objectives.filter(({ id }) => !run.isDone(id)).length;
  const task: LocalizedText | null = run.finished || day ? null : job.mode === 'steps' && run.current ? run.current.text : undone > 0 ? TEXT.progress : rulesOpen > 0 ? TEXT.rulesOpen : null;
  const taskLine = task && t(task, { done: job.objectives.length - undone, total: job.objectives.length, n: rulesOpen });
  const shown: Tab = day && tab !== 'part' && tab !== 'log' ? 'job' : tab;
  const tabs: { value: Tab; label: string }[] = [
    { value: 'job', label: t(LABELS.tabJob) },
    { value: 'part', label: t(LABELS.tabPart) },
    ...(day
      ? []
      : [
          { value: 'parts' as const, label: t(LABELS.tabParts) },
          { value: 'review' as const, label: t(LABELS.tabReview) },
          { value: 'cost' as const, label: t(LABELS.tabCost) },
        ]),
    { value: 'log', label: t(LABELS.tabLog) },
  ];

  const now = (className: string) =>
    taskLine && (
      <button type="button" onClick={sheet} className={cx('w-full border-b border-line bg-night-950/40 px-4 py-2 text-left text-xs leading-relaxed text-ink-dim hover:text-ink', className)}>
        <span className="font-semibold text-fiber">{t(TEXT.current)}:</span> <RichText text={taskLine} />
      </button>
    );

  return (
    <div ref={frame} onFocusCapture={(event) => { held.current = event.target; }} onBlurCapture={() => { held.current = null; }} className={cx(full ? 'tv-full flex flex-col gap-3 xl:flex-row' : 'grid items-start gap-4 xl:grid-cols-[minmax(0,1fr)_372px]')}>
      <div className={cx('min-w-0 rounded-2xl border border-line bg-night-900/70', full && 'xl:min-h-0 xl:flex-1 xl:overflow-y-auto [--ah-width:max(920px,calc((100dvh_-_372px)*1.786))]')}>
        {now('rounded-t-2xl xl:hidden')}
        <div className="flex flex-wrap items-center gap-2 border-b border-line px-3 py-2">
          {day ? (
            <DayTools day={day} paused={paused} onPause={setPaused} onHurry={() => { setPaused(false); day.skip(); }} />
          ) : (
            <BenchTools shop={shop} paused={paused} onPause={setPaused} speed={speed} onSpeed={setSpeed} preset={stage?.id ?? ''} act={act} onDesign={design} />
          )}
          <span className="ml-auto">
            <FullscreenButton full={full} onClick={toggle} />
          </span>
        </div>
        {stage && closed !== stage.id && (
          <div className="flex items-start gap-3 border-b border-line bg-night-950/40 px-3 py-2 text-[13px] leading-relaxed text-ink-dim">
            <p className="min-w-0 flex-1">
              <strong className="font-semibold text-ink">{t(stage.name)}.</strong> <RichText text={t(stage.story)} />
            </p>
            <button type="button" onClick={() => setClosed(stage.id)} className="flex-none text-xs font-semibold text-ink-mute hover:text-ink">
              {t(TEXT.close)}
            </button>
          </div>
        )}
        {day ? (
          <Tiles>
            <LiveTiles world={world} />
            <LostTile world={world} />
          </Tiles>
        ) : (
          <>
            <Headline key={side} plan={plan} world={world} peak={peak} change={shop.change} />
            <NewsLine change={shop.change} world={world} onRepair={repair} />
          </>
        )}
        <div className="border-t border-line">
          <Diagram
            world={world}
            version={version}
            focus={focus}
            onFocus={open}
            offers={day ? undefined : catalogOf(side).filter((id) => !has(plan, id))}
            onAdd={day ? undefined : (id) => { add(id); setTab('part'); }}
            dragging={dragging}
            paused={paused || Boolean(day?.run.over)}
            reducedMotion={reducedMotion}
          />
        </div>
        {day ? (
          <div className={cx('border-t border-line p-3', !full && 'xl:hidden')}>
            <DayChart day={day} version={version} />
          </div>
        ) : (
          <LoadBar
            rps={world.rps}
            limit={limitFor(plan).rps}
            bots={world.bots}
            swarm={swarmOf(world.rps)}
            surge={shop.surge && { left: shop.surge.until - world.now, back: shop.surge.back }}
            climbing={shop.climb !== null}
            found={shop.found}
            onLoad={(rps) => act(() => shop.setLoad(rps))}
            onSurge={() => act(() => shop.startSurge())}
            onClimb={() => {
              setPaused(false);
              act(() => shop.startClimb());
            }}
            onCalm={() => act(() => shop.calmDown())}
            onBots={(rps) => act(() => world.setBots(rps))}
          />
        )}
      </div>

      <div ref={panel} className={cx('min-w-0 rounded-2xl border border-line bg-night-900/70', 'xl:overflow-y-auto', full ? 'xl:w-[372px] xl:flex-none xl:overscroll-contain' : 'xl:sticky xl:top-4 xl:max-h-[calc(100dvh-140px)]')}>
        {/* Long panels scroll under their tabs. In Vietnamese the six names need two rows, so those are equal. */}
        <div className="rounded-t-2xl bg-night-900 xl:sticky xl:top-0 xl:z-10">
          <div role="group" aria-label={t(TEXT.tabs)} className="flex flex-wrap gap-0.5 border-b border-line p-2">
            {tabs.map(({ value, label }) => (
              <button key={value} type="button" aria-pressed={value === shown} onClick={() => setTab(value)} className={cx('h-7 grow whitespace-nowrap rounded-[10px] px-2.5 font-display text-xs font-semibold transition-colors in-[:lang(vi)]:max-sm:basis-[30%] in-[:lang(vi)]:xl:basis-[30%]', value === shown ? 'bg-night-700 text-ink' : 'text-ink-mute hover:text-ink')}>
                {label}
              </button>
            ))}
          </div>
          {shown !== 'job' && now('hidden xl:block')}
        </div>
        <div ref={page} tabIndex={-1} className="p-4 outline-none">
          {shown === 'job' &&
            (day ? (
              <DayPanel day={day} version={version} charted={!full} debrief={job.debrief} score={job.scored ? t(TEXT.score, { score: shop.score, hints: whole(shop.hints.length), failed: whole(shop.failed) }) : null} onLeave={() => setDay(null)} />
            ) : (
              <JobPanel key={job.id} shop={shop} onHint={(id) => act(() => shop.readHint(id))} onHelp={(objective) => act(() => shop.help(objective, performance.now()))} onExam={startDay} onRestart={restart} />
            ))}
          {shown === 'part' && <Inspector plan={plan} world={world} peak={peak} focus={focus} before={shop.desk.before} locked={day !== null} onChange={design} onFault={cause} onBrowse={() => setTab('parts')} />}
          {shown === 'parts' && <PartsList plan={plan} focus={focus} onAdd={add} onOpen={open} onDrag={setDragging} />}
          {shown === 'review' && <ReviewPanel plan={plan} world={world} overtaken={shop.overtaken} onAdd={add} onOpen={open} onFault={cause} onRepair={repair} />}
          {shown === 'cost' && <CostPanel plan={plan} peak={peak} other={shop.other} />}
          {shown === 'log' && <LogPanel world={world} />}
        </div>
      </div>
    </div>
  );
}
