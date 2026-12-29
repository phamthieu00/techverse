/** Work cut into small pieces: a page does a few of them per frame, a test does them all at once. */
export interface Job<T> {
  readonly key: string;
  readonly total: number;
  readonly done: number;
  step(): void;
  /** What there is so far. */
  result(): T;
}

export function jobOf<T>(key: string, total: number, step: (index: number) => void, result: () => T): Job<T> {
  let done = 0;
  return {
    key,
    total,
    get done() {
      return done;
    },
    step() {
      if (done < total) step(done++);
    },
    result,
  };
}

export function finish<T>(job: Job<T>): T {
  while (job.done < job.total) job.step();
  return job.result();
}
