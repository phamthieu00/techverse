import { useEffect, useState, type KeyboardEvent } from 'react';
import { useT } from '@techverse/i18n';
import type { StepStatus, Trace } from '@techverse/lab-engine';
import { Badge, FullscreenButton, Icon, Ladder, PacketInspector, PlayerControls, RichText, Segmented, Timeline, TopologyCanvas, cx, stepColor, useFullscreen } from '@techverse/ui';
import { bus } from './bus';
import { TEXT } from './text';
import { useTracePlayer } from './useTracePlayer';

type View = 'topology' | 'ladder';

const STATUS_TONE: Record<StepStatus, 'accent' | 'bad' | 'neutral' | 'good'> = {
  delivered: 'accent',
  dropped: 'bad',
  info: 'neutral',
  success: 'good',
  error: 'bad',
};

export interface TraceViewerProps {
  trace: Trace;
  /** For the event stream: which unit and scenario this run belongs to. */
  unitId: string;
  scenarioId: string;
  defaultView?: View;
  autoPlay?: boolean;
  reducedMotion: boolean;
  onFinish?: () => void;
}

/**
 * Plays one trace: topology or ladder, a step explanation, transport controls,
 * the packet timeline and the packet inspector. Used unchanged by
 * visualizations, lab runs and challenge replays in every domain.
 *
 * Mount with a `key` per trace.
 */
export function TraceViewer({ trace, unitId, scenarioId, defaultView = 'topology', autoPlay = false, reducedMotion, onFinish }: TraceViewerProps) {
  const t = useT();
  const [view, setView] = useState<View>(defaultView);
  const { frame, full, toggle } = useFullscreen<HTMLDivElement>();

  // Tell the bus what the simulation is doing. These events never leave the browser.
  const settle = (index: number) => {
    const step = trace.steps[index];
    if (!step) return;
    const summary = step.packet?.summary ?? t(step.title);
    if (step.kind === 'local') {
      // A packet can also die inside a device: a firewall DROP, a failed ARP, a blackhole route.
      if (step.status === 'dropped') bus.emit('packet.dropped', { unitId, stepIndex: index, at: step.nodeId, summary, reason: t(step.detail) });
      return;
    }
    if (step.status === 'dropped') bus.emit('packet.dropped', { unitId, stepIndex: index, at: step.to, summary, reason: t(step.detail) });
    else bus.emit('packet.received', { unitId, stepIndex: index, from: step.from, to: step.to, summary });
  };
  const player = useTracePlayer(trace, {
    onStep: (index, previous) => {
      if (index > previous) settle(previous);
      if (previous === -1 && index === 0) bus.emit('simulation.started', { unitId, scenarioId, source: 'simulation' });
      const step = trace.steps[index];
      if (step?.kind === 'hop' && index > previous) {
        bus.emit('packet.sent', { unitId, stepIndex: index, from: step.from, to: step.to, summary: step.packet?.summary ?? t(step.title) });
      }
    },
    onFinish: () => {
      settle(trace.steps.length - 1);
      onFinish?.();
    },
  });
  const { stepIndex, playing, speed, finished, progress, dispatch } = player;

  useEffect(() => {
    if (autoPlay) dispatch({ type: 'play' });
  }, [autoPlay, dispatch]);

  const step = trace.steps[stepIndex];
  const seek = (index: number) => dispatch({ type: 'seek', stepIndex: index });

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.target !== event.currentTarget) return;
    if (event.key === ' ') dispatch({ type: 'toggle' });
    else if (event.key === 'ArrowRight') dispatch({ type: 'next' });
    else if (event.key === 'ArrowLeft') dispatch({ type: 'previous' });
    else return;
    event.preventDefault();
  };

  const resize = () => {
    toggle();
    // The keys work on the viewer itself; on the button, Space would press it again.
    frame.current?.focus({ preventScroll: true });
  };

  // The side column folds under the stage when the viewer itself is narrow,
  // wherever it is mounted: a container query, not a viewport one.
  return (
    <div
      ref={frame}
      className={cx('@container rounded-2xl outline-none focus-visible:ring-2 focus-visible:ring-fiber/60', full && 'tv-full')}
      tabIndex={0}
      onKeyDown={onKeyDown}
      aria-label={t(TEXT.keys)}
    >
     <div
      className={cx(
        'grid gap-3 @min-[880px]:grid-cols-[minmax(0,1fr)_320px]',
        full && '@min-[880px]:h-full @min-[880px]:grid-rows-[minmax(0,1fr)] @min-[1400px]:grid-cols-[minmax(0,1fr)_400px]',
      )}
     >
      {/* In full screen this column is as high as the window, and the stage takes what the rest of it leaves. */}
      <div className={cx('flex min-w-0 flex-col gap-3', full && 'min-h-[calc(100dvh-24px)] @min-[880px]:min-h-0')}>
        <div className="flex flex-wrap items-center gap-2">
          {/* On a phone the icons make way, so that everything fits on one line. */}
          <div className="@max-[420px]:[&_svg]:hidden">
            <Segmented
              label={t(TEXT.viewAs)}
              size="sm"
              value={view}
              onChange={setView}
              options={[
                { value: 'topology', label: t(TEXT.topology), icon: 'topology' },
                { value: 'ladder', label: t(TEXT.ladder), icon: 'ladder' },
              ]}
            />
          </div>
          <div className="ml-auto flex items-center gap-2">
            <span title={t(TEXT.simulationHint)}>
              <Badge tone="neutral">{t(TEXT.simulation)}</Badge>
            </span>
            <FullscreenButton full={full} onClick={resize} />
          </div>
        </div>

        <div className={full ? 'relative min-h-[280px] flex-1' : 'h-[330px] sm:h-[400px]'}>
          <div className={full ? 'absolute inset-0' : 'h-full'}>
            {view === 'topology' ? (
              <TopologyCanvas trace={trace} stepIndex={stepIndex} progress={progress} reducedMotion={reducedMotion} />
            ) : (
              <Ladder trace={trace} stepIndex={stepIndex} progress={progress} onSeek={seek} reducedMotion={reducedMotion} />
            )}
          </div>
        </div>

        <div aria-live="polite" className="min-h-[92px] rounded-2xl border border-line bg-night-900/70 px-4 py-3">
          {step ? (
            <>
              <div className="flex flex-wrap items-center gap-2">
                <span className="h-2.5 w-2.5 flex-none rounded-full" style={{ background: stepColor(step) }} />
                <h4 className="min-w-0 font-display text-[15px] font-semibold wrap-anywhere text-ink"><RichText text={t(step.title)} /></h4>
                {step.phase && <span className="text-xs text-ink-mute">{t(step.phase)}</span>}
                {step.status !== 'info' && <Badge tone={STATUS_TONE[step.status]}>{t(TEXT[step.status])}</Badge>}
              </div>
              <p className="mt-1.5 text-sm leading-relaxed text-ink-dim"><RichText text={t(step.detail)} /></p>
            </>
          ) : (
            <>
              <h4 className="font-display text-[15px] font-semibold text-ink">{t(trace.title)}</h4>
              <p className="mt-1.5 text-sm leading-relaxed text-ink-mute">{t(TEXT.ready)}</p>
            </>
          )}
          {finished && (
            <p
              className={`mt-2.5 flex items-start gap-2 rounded-xl border px-3 py-2 text-sm leading-relaxed ${
                trace.outcome.ok ? 'border-good/40 bg-good/10 text-good' : 'border-bad/40 bg-bad/10 text-bad'
              }`}
            >
              <Icon name={trace.outcome.ok ? 'check' : 'warn'} size={17} className="mt-0.5 flex-none" />
              <span><RichText text={t(trace.outcome.summary)} /></span>
            </p>
          )}
        </div>

        <PlayerControls trace={trace} stepIndex={stepIndex} playing={playing} speed={speed} progress={progress} dispatch={dispatch} />
      </div>

      <aside className={cx('flex min-w-0 flex-col gap-3', full ? '@min-[880px]:min-h-0' : '@min-[880px]:max-h-[640px]')}>
        <section className={cx('flex max-h-[280px] min-h-0 flex-col rounded-2xl border border-line bg-night-900/60', full && '@min-[880px]:max-h-[45%]')}>
          <h4 className="flex items-center gap-1.5 border-b border-line px-3 py-2 font-display text-xs font-semibold text-ink-dim">
            <Icon name="clock" size={14} />
            {t(TEXT.timeline)}
          </h4>
          <div className="min-h-0 overflow-y-auto p-1.5">
            <Timeline trace={trace} stepIndex={stepIndex} onSeek={seek} />
          </div>
        </section>
        <section className="flex min-h-0 flex-1 flex-col rounded-2xl border border-line bg-night-900/60">
          <h4 className="flex items-center gap-1.5 border-b border-line px-3 py-2 font-display text-xs font-semibold text-ink-dim">
            <Icon name="layers" size={14} />
            {t(TEXT.inspector)}
          </h4>
          <div className="min-h-0 overflow-y-auto p-2.5">
            <PacketInspector step={step} />
          </div>
        </section>
      </aside>
     </div>
    </div>
  );
}
