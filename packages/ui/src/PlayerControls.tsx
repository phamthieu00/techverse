import { motion, useTransform, type MotionValue } from 'motion/react';
import { L, plainText, useT } from '@techverse/i18n';
import { PLAYER_SPEEDS, type PlayerAction, type Trace } from '@techverse/lab-engine';
import { IconButton } from './primitives';
import { cx, stepColor } from './tones';

const TEXT = {
  play: L('Play', 'Phát'),
  pause: L('Pause', 'Tạm dừng'),
  next: L('Next step', 'Bước tiếp'),
  previous: L('Previous step', 'Bước trước'),
  restart: L('Restart', 'Chạy lại từ đầu'),
  speed: L('Playback speed', 'Tốc độ phát'),
  step: L('Step {n} of {total}', 'Bước {n} trên {total}'),
  ready: L('Ready', 'Sẵn sàng'),
  goTo: L('Go to step {n}: {title}', 'Đến bước {n}: {title}'),
};

function Fill({ progress, color }: { progress: MotionValue<number>; color: string }) {
  const width = useTransform(progress, (value) => `${Math.round(value * 100)}%`);
  return <motion.span className="block h-full rounded-full" style={{ width, background: color }} />;
}

export interface PlayerControlsProps {
  trace: Trace;
  stepIndex: number;
  playing: boolean;
  speed: number;
  progress: MotionValue<number>;
  dispatch: (action: PlayerAction) => void;
}

/** Transport controls and a scrubber with one segment per step. */
export function PlayerControls({ trace, stepIndex, playing, speed, progress, dispatch }: PlayerControlsProps) {
  const t = useT();
  const total = trace.steps.length;
  return (
    <div className="flex flex-col gap-2">
      <div className="flex h-3 items-center gap-[3px]" role="group" aria-label={t(TEXT.step, { n: Math.max(0, stepIndex + 1), total })}>
        {trace.steps.map((step, index) => (
          <button
            key={index}
            type="button"
            title={plainText(t(step.title))}
            aria-label={t(TEXT.goTo, { n: index + 1, title: plainText(t(step.title)) })}
            onClick={() => dispatch({ type: 'seek', stepIndex: index })}
            className={cx('h-1.5 min-w-0 flex-1 overflow-hidden rounded-full transition-[height] hover:h-2.5', index > stepIndex ? 'bg-night-600/70' : 'bg-night-600')}
          >
            {index < stepIndex && <span className="block h-full rounded-full" style={{ background: stepColor(step) }} />}
            {index === stepIndex && <Fill progress={progress} color={stepColor(step)} />}
          </button>
        ))}
      </div>
      <div className="flex items-center gap-1.5">
        <IconButton icon="restart" label={t(TEXT.restart)} size="sm" onClick={() => dispatch({ type: 'restart' })} />
        <IconButton icon="previous" label={t(TEXT.previous)} size="sm" disabled={stepIndex <= 0} onClick={() => dispatch({ type: 'previous' })} />
        <IconButton
          icon={playing ? 'pause' : 'play'}
          label={t(playing ? TEXT.pause : TEXT.play)}
          active
          onClick={() => dispatch({ type: 'toggle' })}
          disabled={total === 0}
        />
        <IconButton icon="next" label={t(TEXT.next)} size="sm" disabled={total === 0} onClick={() => dispatch({ type: 'next' })} />
        <span className="ml-1.5 font-mono text-[11px] text-ink-mute" aria-live="off">
          {stepIndex < 0 ? t(TEXT.ready) : t(TEXT.step, { n: stepIndex + 1, total })}
        </span>
        <div className="ml-auto inline-flex rounded-lg border border-line bg-night-950/60 p-0.5" role="group" aria-label={t(TEXT.speed)}>
          {PLAYER_SPEEDS.map((option) => (
            <button
              key={option}
              type="button"
              aria-pressed={speed === option}
              onClick={() => dispatch({ type: 'speed', speed: option })}
              className={cx('h-6 rounded-md px-2 font-mono text-[11px] font-semibold transition-colors', speed === option ? 'bg-night-700 text-ink' : 'text-ink-mute hover:text-ink')}
            >
              {option}×
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
