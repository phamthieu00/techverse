import type { Session } from '@techverse/practice-room';
import type { GpuLab } from '../lab';
import { GpuRun, type GpuJob } from './job';

/** What stands on the screen, in English, from a line on. */
export const transcript = (session: Session, after = 0): string =>
  session.lines
    .filter((line) => line.id > after)
    .map((line) => `${line.prompt ?? (line.kind === 'err' ? '! ' : line.kind === 'note' ? '# ' : '')}${typeof line.text === 'string' ? line.text : line.text.en}`)
    .join('\n');

/** Types lines and returns what they printed. For tests. */
export function typeIn(lab: Pick<GpuLab, 'session'>, ...lines: string[]): string {
  const from = lab.session.lines.at(-1)?.id ?? 0;
  for (const text of lines) lab.session.send({ kind: 'line', text });
  const shown = lab.session.lines.filter((line) => line.kind !== 'command' && line.id > from);
  return shown.map((line) => (typeof line.text === 'string' ? line.text : line.text.en)).join('\n');
}

/** Types the worked solution of a job, step by step. For tests: a step that cannot be solved ends the run. */
export function solve(job: GpuJob): { run: GpuRun; text: string } {
  const run = new GpuRun(job);
  for (let guard = 0; !run.finished && guard < 60; guard++) {
    const { current } = run;
    if (!current) break;
    for (const line of current.commands) run.send({ kind: 'line', text: line });
    if (!run.isDone(current.id) && !run.finished && run.current?.id === current.id) break;
  }
  return { run, text: transcript(run.session) };
}
