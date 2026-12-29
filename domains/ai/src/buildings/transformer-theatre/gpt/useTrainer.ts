import { useRef } from 'react';
import { useFrames } from '../../../bench';
import { createTrainer, isComplete, work, type Report, type Trainer, type TrainingSpec } from './trainer';

/** Milliseconds of training per frame; the rest of the frame belongs to the page. */
const BUDGET = 8;
/** Milliseconds between two drawings of the curves. */
const REDRAW = 120;
/** Milliseconds per step at the slow pace, so that the first steps can be watched. */
const SLOW = 120;

interface TrainerOptions {
  /** Another name means another model. */
  id: string;
  spec: TrainingSpec;
  running: boolean;
  slow?: boolean;
  /** Stops exactly after this step, with the check and the sample that belong to it. */
  steps?: number;
  /** Keep the models of earlier names, because they may be looked at again. */
  keepAll?: boolean;
  rate: (report: Report) => number;
  onProgress: (trainer: Trainer) => void;
}

export interface Trainers {
  find(id: string): Trainer | undefined;
  /** After starting over, a name must not lead back to the old model. */
  forget(): void;
}

/**
 * Trains while `running`, a few pieces of work per frame. Trainers live beside the state of the page,
 * because each is one large object that changes in place; the page gets its reports.
 * The returned functions are for event handlers: one finds a trainer by name, the other lets all of them go.
 */
export function useTrainer({ id, spec, running, slow = false, steps = Infinity, keepAll = false, rate, onProgress }: TrainerOptions): Trainers {
  const trainers = useRef(new Map<string, Trainer>());
  const clock = useRef({ sinceStep: 0, sinceDrawing: 0 });

  const current = () => {
    const known = trainers.current.get(id);
    if (known) return known;
    if (!keepAll) trainers.current.clear();
    const fresh = createTrainer(spec);
    trainers.current.set(id, fresh);
    return fresh;
  };

  useFrames(running, (elapsed) => {
    const trainer = current();
    if (isComplete(trainer.report, steps)) return;
    const time = clock.current;
    time.sinceStep += elapsed;
    time.sinceDrawing += elapsed;
    const begin = performance.now();
    let news = false;
    do {
      if (slow && trainer.phase === 'train' && trainer.done === 0) {
        if (time.sinceStep < SLOW) break;
        time.sinceStep = 0;
      }
      news = work(trainer, rate(trainer.report));
    } while (!news && performance.now() - begin < BUDGET);
    if (news || time.sinceDrawing > REDRAW) {
      time.sinceDrawing = 0;
      onProgress(trainer);
    }
  });

  return { find: (name) => trainers.current.get(name), forget: () => trainers.current.clear() };
}
