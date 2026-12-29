import { useReducer, useRef, useState, type ReactNode } from 'react';
import type { CustomUnitResult } from '@techverse/domain-contracts';
import { L, useT, type LocalizedText } from '@techverse/i18n';
import { scoreChallenge } from '@techverse/lab-engine';
import { Badge, Button, cx, Icon, RichText } from '@techverse/ui';
import { JobRun, type Job, type LiveWorld, type SavedRun } from './job';
import { read, tab, write } from './storage';
import { LIVE } from './text';

interface SavedJob<S> {
  setup: S;
  run: SavedRun;
  hints: string[];
}

interface JobOptions<W extends LiveWorld, S> {
  job: Job<W, S>;
  /** Where the tab keeps the job, so that a reload does not lose it. */
  storageKey: string;
  /** Brings a network to life and lets it settle. */
  open(setup: S): W;
  /** What has to be kept of it. */
  setupOf(world: W): S;
  restartAsk: LocalizedText;
  onRestart(): void;
  onComplete(result: CustomUnitResult): void;
}

function openJob<W extends LiveWorld, S>({ job, storageKey, open }: JobOptions<W, S>): { run: JobRun<W, S>; hints: string[] } {
  const saved = read<SavedJob<S>>(tab, storageKey);
  try {
    if (saved) return { run: new JobRun(job, open(saved.setup), saved.run), hints: saved.hints };
  } catch {
    // Written by another version of this room: begin again.
  }
  return { run: new JobRun(job, open(job.setup())), hints: [] };
}

export interface JobSheet<W extends LiveWorld, S> {
  run: JobRun<W, S>;
  panel: ReactNode;
  /** One line that stays in sight while another panel is open. */
  now: LocalizedText | null;
  /** Has to be called whenever something may have changed. */
  look(): void;
}

/** A job and its sheet: what is asked, what is done, hints, the score, starting over. */
export function useJobRun<W extends LiveWorld, S>(options: JobOptions<W, S>): JobSheet<W, S> {
  const { job, storageKey, open, setupOf, restartAsk, onRestart, onComplete } = options;
  const t = useT();
  const [opened] = useState(() => openJob(options));
  const [run, setRun] = useState(opened.run);
  /** `minh` for a hint that was read, `minh!` for a step that was done for the learner. */
  const [hints, setHints] = useState(opened.hints);
  const [asking, setAsking] = useState(false);
  const stored = useRef('');
  // The run changes in place; this asks React to look at the job sheet again.
  const [, refresh] = useReducer((count: number) => count + 1, 0);

  const score = scoreChallenge(hints.length, run.broken.size);
  const look = () => {
    const before = run.finished;
    if (run.check()) refresh();
    const saved: SavedJob<S> = { setup: setupOf(run.world), run: run.save(), hints };
    const text = JSON.stringify(saved);
    if (text !== stored.current) write(tab, storageKey, saved);
    stored.current = text;
    if (run.finished && !before) onComplete({ score: job.scored ? score : 100, hintsUsed: hints.length, attempts: run.broken.size + 1 });
  };

  const restart = () => {
    write(tab, storageKey, null);
    stored.current = '';
    setRun(new JobRun(job, open(job.setup())));
    setHints([]);
    setAsking(false);
    onRestart();
  };

  const { current, finished } = run;
  // Tickets can be taken in any order, so each has its own help. Steps come one at a time.
  const isOpen = (id: string) => !finished && !run.isDone(id) && (job.mode === 'state' || id === current?.id);
  const panel = (
    <div className="space-y-4">
      <section aria-live="polite">
        <h3 className={cx('flex items-center gap-2 font-display text-sm font-semibold', finished ? 'text-good' : 'text-fiber')}>
          <Icon name={finished ? 'check' : 'flag'} size={16} />
          {t(finished ? LIVE.finished : LIVE.yourJob)}
        </h3>
        <p className="mt-1.5 text-sm leading-relaxed text-ink">
          <RichText text={t(finished ? job.debrief : job.brief)} />
        </p>
        {finished && job.scored && <p className="mt-2 text-[13px] text-ink-dim">{t(LIVE.score, { score, hints: hints.length, broken: run.broken.size })}</p>}
      </section>
      <section>
        <h3 className="font-display text-sm font-semibold text-ink">{t(LIVE.objectives)}</h3>
        {job.mode === 'state' && !finished && (
          <p className="mt-0.5 text-xs leading-relaxed text-ink-mute">
            {t(LIVE.tickets)} {job.scored && t(LIVE.cost)}
          </p>
        )}
        <ol className="mt-2 space-y-2.5">
          {job.objectives.map((objective) => {
            const done = finished || run.isDone(objective.id);
            const seen = hints.includes(objective.id);
            return (
              <li key={objective.id} className="text-[13px] leading-relaxed">
                <div className="flex gap-2">
                  <span className={cx('mt-0.5 grid h-[18px] w-[18px] flex-none place-items-center rounded-md border', done ? 'border-good/70 bg-good/20 text-good' : 'border-ink-mute/60 text-transparent')} aria-hidden="true">
                    <Icon name="check" size={12} />
                  </span>
                  <span className={cx('min-w-0', done || !isOpen(objective.id) ? 'text-ink-mute' : 'text-ink')}>
                    <RichText text={t(objective.text)} />
                    {done && <span className="sr-only"> ({t(LIVE.done)})</span>}
                  </span>
                </div>
                {isOpen(objective.id) && (
                  <div className="mt-1 pl-[26px]">
                    {seen ? (
                      <p className="rounded-xl border border-line bg-night-950/50 p-2.5 text-ink-dim">
                        <RichText text={t(objective.hint)} />
                      </p>
                    ) : (
                      <Button size="sm" variant="ghost" icon="bulb" className="-ml-3" onClick={() => setHints([...hints, objective.id])}>
                        {t(LIVE.hint)}
                      </Button>
                    )}
                    {seen && (
                      <Button
                        size="sm"
                        variant="ghost"
                        icon="play"
                        className="-ml-3 mt-1"
                        onClick={() => {
                          if (!hints.includes(`${objective.id}!`)) setHints([...hints, `${objective.id}!`]);
                          objective.move(run.world);
                        }}
                      >
                        {t(LIVE.show)}
                      </Button>
                    )}
                  </div>
                )}
              </li>
            );
          })}
        </ol>
        {job.scored && !finished && run.broken.size > 0 && (
          <p className="mt-3">
            <Badge tone="warn">{t(LIVE.broke, { count: run.broken.size })}</Badge>
          </p>
        )}
      </section>
      <div className="flex flex-wrap gap-2 border-t border-line pt-3">
        {asking ? (
          <>
            <span className="basis-full text-[13px] text-ink-dim">{t(restartAsk)}</span>
            <Button size="sm" variant="danger" onClick={restart}>
              {t(LIVE.restartYes)}
            </Button>
            <Button size="sm" onClick={() => setAsking(false)}>
              {t(LIVE.restartNo)}
            </Button>
          </>
        ) : (
          <Button size="sm" icon="restart" onClick={() => setAsking(true)}>
            {t(LIVE.restart)}
          </Button>
        )}
      </div>
    </div>
  );

  const now = finished || !current ? null : job.mode === 'steps' ? current.text : L(`${run.reached.size} of ${job.objectives.length} done`, `xong ${run.reached.size}/${job.objectives.length} việc`);
  return { run, panel, now, look };
}
