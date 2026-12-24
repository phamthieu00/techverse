import { describe, expect, it } from 'vitest';
import { OpsRun, type OpsJob } from '../../../ops/room/job';
import { solve } from '../../../ops/room/solve';
import * as LABS from './index';

describe.each(Object.values<OpsJob>(LABS).map((job) => [job.id, job] as const))('%s', (_id, job) => {
  it('is solved by its own commands, without a mistake', () => {
    const { run, text } = solve(job);
    expect(run.current?.id, text.slice(-2500)).toBeUndefined();
    expect(run.finished).toBe(true);
    expect(run.mistakes).toBe(0);
  });

  it('starts with nothing done', () => {
    const run = new OpsRun(job);
    run.send({ kind: 'line', text: 'sleep 30' });
    expect(job.objectives.filter((objective) => run.isDone(objective.id)).map((objective) => objective.id)).toEqual([]);
  });
});
