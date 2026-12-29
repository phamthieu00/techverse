import { useState } from 'react';
import { useFrames } from '../../bench';
import type { Job } from './engine/job';

/** Milliseconds of work per frame after which the rest waits for the next one. */
const BUDGET = 7;

interface JobOptions<T> {
  /** Over how many frames to spread the work on a fast machine, so that there is something to see. */
  frames: number;
  /** How many times to hand over the state in between, before the final result. */
  previews?: number;
  onResult(result: T, finished: boolean): void;
}

/** Works through a job over several frames. Returns how much is done, from 0 to 1. A new job starts from the beginning. */
export function useJob<T>(job: Job<T> | null, { frames, previews = 0, onResult }: JobOptions<T>): number {
  const [seen, setSeen] = useState<{ job: Job<T>; share: number } | null>(null);
  const share = job && seen?.job === job ? seen.share : 0;
  useFrames(job !== null && share < 1, () => {
    if (!job) return;
    const began = performance.now();
    const goal = Math.min(job.total, job.done + Math.ceil(job.total / frames));
    do job.step();
    while (job.done < goal && performance.now() - began < BUDGET);
    const now = job.done / job.total;
    if (now >= 1 || Math.floor(now * (previews + 1)) > Math.floor(share * (previews + 1))) onResult(job.result(), now >= 1);
    setSeen({ job, share: now });
  });
  return share;
}
