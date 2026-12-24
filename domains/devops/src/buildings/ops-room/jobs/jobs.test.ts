import { describe, expect, it } from 'vitest';
import { OpsRun, type OpsJob } from '../../../ops/room/job';
import { solve, transcript } from '../../../ops/room/solve';
import { blackFriday, checkoutDown, fridayRelease, lostNode, onCallNight, silentCluster } from './challenges';
import { drillRange } from './drill-range';
import { firstPage } from './first-page';

const JOBS: OpsJob[] = [firstPage, fridayRelease, checkoutDown, lostNode, silentCluster, blackFriday, onCallNight, drillRange];
const line = (text: string) => ({ kind: 'line', text }) as const;

describe.each(JOBS.map((job) => [job.id, job] as const))('%s', (_id, job) => {
  it('is solved by its own commands, without a mistake', () => {
    const { run, text } = solve(job);
    expect(run.current?.id, text.slice(-2500)).toBeUndefined();
    expect(run.finished).toBe(true);
    expect(run.mistakes).toBe(0);
  });

  it('is not finished by waiting', () => {
    const run = new OpsRun(job);
    for (let round = 0; round < 5; round++) run.send(line('sleep 120'));
    expect(run.finished).toBe(false);
  });
});

describe('a job', () => {
  it('comes back from what was typed, down to the last character', () => {
    const { run } = solve(firstPage);
    const again = new OpsRun(firstPage, run.events);
    expect(transcript(again.session)).toBe(transcript(run.session));
    expect(again.finished).toBe(true);
  });

  it('counts a wrong cause as a mistake', () => {
    const run = new OpsRun(checkoutDown);
    for (const number of [1, 2, 3, 4]) run.send(line(`pager cause ${number}`));
    expect(run.mistakes).toBeGreaterThan(0);
  });
});
