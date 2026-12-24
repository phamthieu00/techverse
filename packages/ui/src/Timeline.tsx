import { Fragment, useEffect, useRef } from 'react';
import { L, localize, useLocale, useT } from '@techverse/i18n';
import type { Trace, TraceStep } from '@techverse/lab-engine';
import { Icon } from './icons';
import { RichText } from './RichText';
import { cx, formatSimTime, revealWithin, stepColor } from './tones';

const TEXT = {
  timeline: L('Packet timeline', 'Dòng thời gian gói tin'),
  start: L('Press play to send the first packet.', 'Nhấn phát để gửi gói tin đầu tiên.'),
  dropped: L('dropped', 'bị loại bỏ'),
  failed: L('failed', 'thất bại'),
};

export interface TimelineProps {
  trace: Trace;
  stepIndex: number;
  onSeek: (stepIndex: number) => void;
}

/** Every step of the trace in order, with simulated timestamps. Click to jump. */
export function Timeline({ trace, stepIndex, onSeek }: TimelineProps) {
  const t = useT();
  const { locale } = useLocale();
  const current = useRef<HTMLButtonElement>(null);
  const names = new Map(trace.nodes.map((node) => [node.id, localize(node.label, locale)]));

  useEffect(() => {
    revealWithin(current.current);
  }, [stepIndex]);

  const route = (step: TraceStep) =>
    step.kind === 'hop' ? `${names.get(step.from) ?? step.from} → ${names.get(step.to) ?? step.to}` : (names.get(step.nodeId) ?? step.nodeId);

  return (
    <ol aria-label={t(TEXT.timeline)} className="flex flex-col gap-0.5">
      {stepIndex < 0 && <li className="px-2 pb-1 text-xs text-ink-mute">{t(TEXT.start)}</li>}
      {trace.steps.map((step, index) => {
        const label = step.phase ? t(step.phase) : undefined;
        const previous = trace.steps[index - 1]?.phase;
        const heading = label !== (previous ? t(previous) : undefined) ? label : undefined;
        const failed = step.status === 'dropped' || step.status === 'error';
        const isCurrent = index === stepIndex;
        return (
          <Fragment key={index}>
            {heading && <li className="px-2 pt-2.5 pb-1 text-[10px] font-semibold uppercase tracking-[0.1em] text-ink-mute">{heading}</li>}
            <li>
              <button
                ref={isCurrent ? current : undefined}
                type="button"
                aria-current={isCurrent ? 'step' : undefined}
                onClick={() => onSeek(index)}
                className={cx(
                  'grid w-full grid-cols-[52px_12px_1fr] items-center gap-x-2 rounded-lg px-2 py-1.5 text-left transition-colors',
                  isCurrent ? 'bg-fiber/12 ring-1 ring-fiber/50' : 'hover:bg-night-700/50',
                  index > stepIndex && 'opacity-45',
                )}
              >
                <span className="text-right font-mono text-[10.5px] text-ink-mute">{formatSimTime(step.at)}</span>
                <span className="h-2.5 w-2.5 rounded-full" style={{ background: stepColor(step) }} />
                <span className="min-w-0">
                  <span className="flex items-center gap-1.5 text-[12.5px] font-semibold leading-tight text-ink">
                    <span className="truncate"><RichText text={t(step.title)} /></span>
                    {failed && (
                      <span className="inline-flex items-center gap-0.5 text-[10px] font-semibold text-bad">
                        <Icon name="close" size={11} />
                        {t(step.status === 'dropped' ? TEXT.dropped : TEXT.failed)}
                      </span>
                    )}
                  </span>
                  <span className="block truncate text-[11px] leading-tight text-ink-mute">{route(step)}</span>
                </span>
              </button>
            </li>
          </Fragment>
        );
      })}
    </ol>
  );
}
