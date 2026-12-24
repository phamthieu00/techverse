import { useCallback, useEffect, useRef, useState } from 'react';
import { useAnimationFrame, useMotionValue, type MotionValue } from 'motion/react';
import { initialPlayerState, isFinished, playerReducer, type PlayerAction, type PlayerState, type Trace } from '@techverse/lab-engine';

export interface TracePlayer {
  /** Current step; -1 before playback starts. */
  stepIndex: number;
  playing: boolean;
  speed: number;
  finished: boolean;
  /** 0..1 through the current step. A motion value: it changes every frame without re-rendering. */
  progress: MotionValue<number>;
  dispatch: (action: PlayerAction) => void;
}

interface Options {
  /** Called once each time playback reaches the end of the trace. */
  onFinish?: () => void;
  /** Called when the current step changes; `previous` is -1 at the start. */
  onStep?: (stepIndex: number, previous: number) => void;
}

/**
 * Drives the pure `playerReducer` from the animation clock. React state holds
 * only what changes per step; per-frame progress lives in a motion value so a
 * moving packet does not re-render the tree.
 *
 * Mount one per trace (give the owner a `key`): the hook does not reset itself.
 */
export function useTracePlayer(trace: Trace, options: Options = {}): TracePlayer {
  const progress = useMotionValue(0);
  const state = useRef<PlayerState>(initialPlayerState);
  const [view, setView] = useState({ stepIndex: -1, playing: false, speed: 1, finished: false });
  const callbacks = useRef(options);
  useEffect(() => {
    callbacks.current = options;
  });

  const dispatch = useCallback(
    (action: PlayerAction) => {
      const previous = state.current;
      const next = playerReducer(previous, action, trace);
      if (next === previous) return;
      state.current = next;
      progress.set(next.progress);
      const finished = isFinished(next, trace);
      setView((current) =>
        current.stepIndex === next.stepIndex && current.playing === next.playing && current.speed === next.speed && current.finished === finished
          ? current
          : { stepIndex: next.stepIndex, playing: next.playing, speed: next.speed, finished },
      );
      if (next.stepIndex !== previous.stepIndex) callbacks.current.onStep?.(next.stepIndex, previous.stepIndex);
      if (finished && !isFinished(previous, trace)) callbacks.current.onFinish?.();
    },
    [progress, trace],
  );

  const tick = useCallback(
    (_time: number, delta: number) => {
      // A background tab can deliver one huge frame; do not skip half the trace because of it.
      if (state.current.playing) dispatch({ type: 'tick', elapsedMs: Math.min(delta, 120) });
    },
    [dispatch],
  );
  useAnimationFrame(tick);

  return { ...view, progress, dispatch };
}
