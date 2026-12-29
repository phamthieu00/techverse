import type { ReactNode } from 'react';
import { L, useT } from '@techverse/i18n';
import { Badge, Button, cx, FullscreenButton, Icon, RichText, useFullscreen } from '@techverse/ui';
import { currentGoal, type Run } from './task';
import type { Desk } from './useTask';

const TEXT = {
  task: L('Your task', 'Nhiệm vụ của bạn'),
  goals: L('{done} of {total} done', 'Xong {done} trên {total}'),
  together: L('In any order, but all of them have to hold at the same time.', 'Làm theo thứ tự nào cũng được, nhưng tất cả phải cùng đúng một lúc.'),
  hint: L('Hint', 'Gợi ý'),
  show: L('Do this step for me', 'Làm bước này giúp tôi'),
  restart: L('Start over', 'Làm lại từ đầu'),
  finished: L('Done', 'Hoàn thành'),
  score: L('Score {score}', 'Điểm {score}'),
  cost: L('A hint costs 15 points, a wrong answer 20.', 'Mỗi gợi ý trừ 15 điểm, mỗi câu trả lời sai trừ 20.'),
};

function paragraphs(text: string): string[] {
  return text.split('\n\n');
}

/** The job sheet: what to do, how far it has come, hints, and what to remember afterwards. */
export function TaskSheet<S>({ desk }: { desk: Desk<S> }) {
  const t = useT();
  const { task, run } = desk;
  const next = currentGoal(task, run);
  return (
    <div className="flex flex-col gap-4 text-[13px] leading-relaxed text-ink-dim">
      <div>
        <h3 className="mb-1.5 font-display text-sm font-semibold text-ink">{t(TEXT.task)}</h3>
        {paragraphs(t(task.brief)).map((text) => (
          <p key={text} className="mb-2 last:mb-0">
            <RichText text={text} />
          </p>
        ))}
      </div>

      <div>
        <div className="mb-2 flex flex-wrap items-center gap-2" aria-live="polite">
          <Badge tone={run.finished ? 'good' : 'neutral'}>{run.finished ? t(TEXT.finished) : t(TEXT.goals, { done: run.reached.length, total: task.goals.length })}</Badge>
          {task.scored && <Badge tone="accent">{t(TEXT.score, { score: desk.score })}</Badge>}
        </div>
        {task.mode === 'state' && !run.finished && <p className="mb-2 text-xs text-ink-mute">{t(TEXT.together)}</p>}
        <ol className="flex flex-col gap-2">
          {task.goals.map((goal) => {
            const done = run.reached.includes(goal.id);
            const open = !done && !run.finished && (task.mode === 'state' || goal === next);
            return (
              <li key={goal.id} className={cx('rounded-xl border px-3 py-2', done ? 'border-good/30 bg-good/5' : open ? 'border-line bg-night-800/60' : 'border-line/50 opacity-60')}>
                <div className="flex items-start gap-2">
                  <span className={cx('mt-0.5 grid h-4 w-4 flex-none place-items-center rounded-full border', done ? 'border-good bg-good text-night-950' : 'border-ink-mute')}>{done && <Icon name="check" size={11} />}</span>
                  <span className={cx('min-w-0 flex-1', done ? 'text-ink-dim' : 'text-ink')}>
                    <RichText text={t(goal.text)} />
                  </span>
                </div>
                {open && <GoalHelp goal={goal.id} hint={t(goal.hint)} run={run} onHint={() => desk.readHint(goal.id)} onShow={goal.show && !task.scored ? () => desk.showHow(goal.id) : undefined} />}
              </li>
            );
          })}
        </ol>
        {task.scored && !run.finished && <p className="mt-2 text-xs text-ink-mute">{t(TEXT.cost)}</p>}
      </div>

      {run.finished && (
        <div className="rounded-xl border border-good/40 bg-good/10 px-3 py-2.5">
          {paragraphs(t(task.debrief)).map((text) => (
            <p key={text} className="mb-2 last:mb-0">
              <RichText text={text} />
            </p>
          ))}
        </div>
      )}
      <div>
        <Button size="sm" variant="ghost" icon="restart" onClick={desk.restart}>
          {t(TEXT.restart)}
        </Button>
      </div>
    </div>
  );
}

function GoalHelp({ goal, hint, run, onHint, onShow }: { goal: string; hint: string; run: Run; onHint: () => void; onShow?: () => void }) {
  const t = useT();
  const read = run.hints.includes(goal);
  return (
    <div className="mt-1.5 pl-6">
      {read && (
        <p className="mb-1.5 text-xs text-warn">
          <RichText text={hint} />
        </p>
      )}
      <div className="flex flex-wrap gap-1">
        {!read && (
          <Button size="sm" variant="ghost" icon="bulb" onClick={onHint}>
            {t(TEXT.hint)}
          </Button>
        )}
        {read && onShow && (
          <Button size="sm" variant="ghost" icon="play" onClick={onShow}>
            {t(TEXT.show)}
          </Button>
        )}
      </div>
    </div>
  );
}

interface BenchRoomProps<S> {
  desk: Desk<S>;
  /** Buttons above the bench: run, pause, speed. */
  tools?: ReactNode;
  children: ReactNode;
}

/** The frame every live bench shares: the bench on the left, the job sheet on the right, one button for full screen. */
export function BenchRoom<S>({ desk, tools, children }: BenchRoomProps<S>) {
  const { frame, full, toggle } = useFullscreen<HTMLDivElement>();
  return (
    <div ref={frame} className={cx(full ? 'tv-full' : '', 'grid items-start gap-4 xl:grid-cols-[minmax(0,1fr)_340px]')}>
      <div className="min-w-0 rounded-2xl border border-line bg-night-900/70">
        <div className="flex flex-wrap items-center gap-2 border-b border-line px-3 py-2">
          {tools}
          <span className="ml-auto">
            <FullscreenButton full={full} onClick={toggle} />
          </span>
        </div>
        <div className="p-3 sm:p-4">{children}</div>
      </div>
      <aside className="min-w-0 rounded-2xl border border-line bg-night-900/70 p-4 xl:sticky xl:top-4 xl:max-h-[calc(100dvh-140px)] xl:overflow-y-auto">
        <TaskSheet desk={desk} />
      </aside>
    </div>
  );
}
