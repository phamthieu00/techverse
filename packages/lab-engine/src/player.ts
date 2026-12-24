import type { Trace } from './trace';

/**
 * Playback state for a trace. Pure data and a pure reducer, so the timing logic
 * is testable without a browser; the React hook only feeds it clock ticks.
 */
export interface PlayerState {
  /** Index of the current step; -1 before playback starts. */
  stepIndex: number;
  /** 0..1 progress through the current step. */
  progress: number;
  playing: boolean;
  speed: number;
}

export type PlayerAction =
  | { type: 'play' }
  | { type: 'pause' }
  | { type: 'toggle' }
  | { type: 'next' }
  | { type: 'previous' }
  | { type: 'seek'; stepIndex: number }
  | { type: 'restart' }
  | { type: 'speed'; speed: number }
  /** Advance by real elapsed milliseconds. */
  | { type: 'tick'; elapsedMs: number };

export const PLAYER_SPEEDS = [0.5, 1, 2] as const;

/** How long a step stays on screen at 1× speed, independent of simulated time. */
export const MIN_STEP_SCREEN_MS = 900;
export const MAX_STEP_SCREEN_MS = 1800;

export const initialPlayerState: PlayerState = { stepIndex: -1, progress: 0, playing: false, speed: 1 };

/**
 * Simulated durations range from microseconds to seconds, which would make
 * playback either invisible or tedious. Screen time is clamped; the real
 * simulated timestamps are still shown in the timeline.
 */
export function stepScreenMs(trace: Trace, stepIndex: number): number {
  const step = trace.steps[stepIndex];
  if (!step) return MIN_STEP_SCREEN_MS;
  const scaled = step.kind === 'hop' ? 1100 : 900;
  return Math.min(MAX_STEP_SCREEN_MS, Math.max(MIN_STEP_SCREEN_MS, scaled));
}

export function isFinished(state: PlayerState, trace: Trace): boolean {
  return trace.steps.length === 0 || (state.stepIndex === trace.steps.length - 1 && state.progress >= 1);
}

export function playerReducer(state: PlayerState, action: PlayerAction, trace: Trace): PlayerState {
  const last = trace.steps.length - 1;
  switch (action.type) {
    case 'play':
      if (last < 0) return state;
      // Playing from the end starts over, which is what a play button should do.
      if (isFinished(state, trace)) return { ...state, stepIndex: 0, progress: 0, playing: true };
      return { ...state, stepIndex: Math.max(0, state.stepIndex), playing: true };
    case 'pause':
      return { ...state, playing: false };
    case 'toggle':
      return playerReducer(state, { type: state.playing ? 'pause' : 'play' }, trace);
    case 'next':
      if (last < 0) return state;
      if (state.stepIndex >= last) return { ...state, progress: 1, playing: false };
      return { ...state, stepIndex: state.stepIndex + 1, progress: 1, playing: false };
    case 'previous':
      if (state.stepIndex <= 0) return { ...state, stepIndex: last < 0 ? -1 : 0, progress: 1, playing: false };
      return { ...state, stepIndex: state.stepIndex - 1, progress: 1, playing: false };
    case 'seek':
      if (last < 0) return state;
      return {
        ...state,
        stepIndex: Math.min(last, Math.max(0, Math.trunc(action.stepIndex))),
        progress: 1,
        playing: false,
      };
    case 'restart':
      return { ...state, stepIndex: -1, progress: 0, playing: false };
    case 'speed':
      return { ...state, speed: action.speed > 0 ? action.speed : state.speed };
    case 'tick': {
      if (!state.playing || last < 0) return state;
      let stepIndex = Math.max(0, state.stepIndex);
      let progress = state.progress;
      let remaining = action.elapsedMs * state.speed;
      // A long frame may cross several steps; consume the time step by step.
      while (remaining > 0) {
        const screenMs = stepScreenMs(trace, stepIndex);
        const left = (1 - progress) * screenMs;
        if (remaining < left) {
          progress += remaining / screenMs;
          remaining = 0;
        } else if (stepIndex >= last) {
          return { ...state, stepIndex: last, progress: 1, playing: false };
        } else {
          remaining -= left;
          stepIndex += 1;
          progress = 0;
        }
      }
      return { ...state, stepIndex, progress };
    }
  }
}
