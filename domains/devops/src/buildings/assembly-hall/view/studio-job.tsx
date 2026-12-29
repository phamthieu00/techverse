import { useState } from 'react';
import { useT } from '@techverse/i18n';
import { Badge, Button, cx, Icon, RichText } from '@techverse/ui';
import type { Objective } from '../jobs/types';
import type { Workshop } from './studio-workshop';
import { TEXT, useNumbers } from './text';

interface JobPanelProps {
  shop: Workshop;
  onHint(id: string): void;
  onHelp(objective: Objective): void;
  onExam(): void;
  onRestart(): void;
}

function Tick({ done }: { done: boolean }) {
  return (
    <span className={cx('mt-0.5 grid h-[18px] w-[18px] flex-none place-items-center rounded-md border', done ? 'border-good/70 bg-good/20 text-good' : 'border-ink-mute/60 text-transparent')} aria-hidden="true">
      <Icon name="check" size={12} />
    </span>
  );
}

/** First the hint, then the offer to do it. Both cost points in a challenge. */
function Help({ shop, objective, onHint, onHelp }: { objective: Objective } & Pick<JobPanelProps, 'shop' | 'onHint' | 'onHelp'>) {
  const t = useT();
  if (!shop.hints.includes(objective.id)) {
    return (
      <Button size="sm" variant="ghost" icon="bulb" className="-ml-3" onClick={() => onHint(objective.id)}>
        {t(TEXT.hint)}
      </Button>
    );
  }
  return (
    <>
      <p className="rounded-xl border border-line bg-night-950/50 p-2.5 text-ink-dim">
        <RichText text={t(objective.hint)} />
      </p>
      <Button size="sm" variant="ghost" icon="play" className="-ml-3 mt-1" onClick={() => onHelp(objective)}>
        {t(TEXT.show)}
      </Button>
    </>
  );
}

export function JobPanel({ shop, onHint, onHelp, onExam, onRestart }: JobPanelProps) {
  const t = useT();
  const { span } = useNumbers();
  const [asking, setAsking] = useState(false);
  const { job, run, plan, hints, failed } = shop;
  const { finished, current } = run;
  const steps = job.mode === 'steps';
  const ready = run.ready(plan);
  const at = current ? job.objectives.indexOf(current) + 1 : job.objectives.length;

  return (
    <div className="space-y-4">
      <section aria-live="polite">
        <h3 className={cx('flex items-center gap-2 font-display text-sm font-semibold', finished ? 'text-good' : 'text-fiber')}>
          <Icon name={finished ? 'check' : 'flag'} size={16} />
          {t(finished ? TEXT.finished : TEXT.yourJob)}
        </h3>
        <p className="mt-1.5 text-sm leading-relaxed text-ink">
          <RichText text={t(finished ? job.debrief : job.brief)} />
        </p>
        {finished && job.scored && <p className="mt-2 text-[13px] text-ink-dim">{t(TEXT.score, { score: shop.score, hints: hints.length, failed })}</p>}
      </section>

      {steps && !finished && current && (
        <section aria-live="polite" className="rounded-xl border border-fiber/50 bg-fiber/5 p-3">
          <h3 className="font-display text-xs font-semibold text-fiber">{t(TEXT.step, { n: at, total: job.objectives.length })}</h3>
          <p className="mt-1 text-[15px] leading-relaxed text-ink">
            <RichText text={t(current.text)} />
          </p>
          <div className="mt-1.5 text-[13px] leading-relaxed">
            <Help shop={shop} objective={current} onHint={onHint} onHelp={onHelp} />
          </div>
        </section>
      )}

      {job.objectives.length > 0 && (
        <section>
          <h3 className="font-display text-sm font-semibold text-ink">{t(steps ? TEXT.steps : TEXT.objectives)}</h3>
          {!steps && !finished && (
            <p className="mt-0.5 text-xs leading-relaxed text-ink-mute">
              {t(TEXT.together)} {job.scored && t(TEXT.hintCosts)}
            </p>
          )}
          <ol className="mt-2 space-y-2">
            {job.objectives.map((objective) => {
              const done = finished || run.isDone(objective.id);
              const open = !done && (!steps || objective === current);
              return (
                <li key={objective.id} aria-current={steps && open ? 'step' : undefined} className="text-[13px] leading-relaxed">
                  <div className="flex gap-2">
                    <Tick done={done} />
                    <span className={cx('min-w-0', open ? 'text-ink' : 'text-ink-mute')}>
                      <RichText text={t(objective.text)} />
                      {done && <span className="sr-only"> ({t(TEXT.done)})</span>}
                    </span>
                  </div>
                  {open && !steps && (
                    <div className="mt-1 pl-[26px]">
                      <Help shop={shop} objective={objective} onHint={onHint} onHelp={onHelp} />
                    </div>
                  )}
                </li>
              );
            })}
          </ol>
        </section>
      )}

      {job.rules && job.rules.length > 0 && (
        <section>
          <h3 className="font-display text-sm font-semibold text-ink">{t(TEXT.rules)}</h3>
          <ul className="mt-2 space-y-2">
            {job.rules.map((rule) => {
              const ok = rule.ok(plan);
              return (
                <li key={rule.id} className="flex gap-2 text-[13px] leading-relaxed">
                  <span className={cx('mt-0.5 grid h-[18px] w-[18px] flex-none place-items-center rounded-full', ok ? 'bg-good/20 text-good' : 'bg-bad/20 text-bad')} aria-hidden="true">
                    <Icon name={ok ? 'check' : 'close'} size={12} />
                  </span>
                  <span className="min-w-0">
                    <span className="text-ink">
                      <RichText text={t(rule.text)} />
                    </span>
                    <span className={cx('block', ok ? 'text-good' : 'text-bad')}>
                      {t(rule.measured(plan))} <span className="text-xs">({t(ok ? TEXT.met : TEXT.unmet)})</span>
                    </span>
                  </span>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      {job.exam && (
        <section className="rounded-xl border border-line bg-night-950/50 p-3 text-[13px] leading-relaxed text-ink-dim">
          <h3 className="font-display text-sm font-semibold text-ink">{t(TEXT.exam)}</h3>
          <p className="mt-1">{t(TEXT.examNote, { time: span(job.exam.seconds) })}</p>
          <ul className="mt-1 list-disc space-y-0.5 pl-4">
            {job.exam.checks.map((check) => (
              <li key={check.id}>
                <RichText text={t(check.text)} />
              </li>
            ))}
          </ul>
          {job.scored && !finished && <p className="mt-1 text-xs text-ink-mute">{t(TEXT.examCosts)}</p>}
          <Button variant="primary" icon="play" className="mt-3 w-full" disabled={!ready} aria-describedby={ready ? undefined : 'exam-reason'} onClick={onExam}>
            {t(job.exam.name)}
          </Button>
          {!ready && (
            <p id="exam-reason" className="mt-1.5 text-xs text-warn">
              {t(TEXT.examFirst)}
            </p>
          )}
          {failed > 0 && !finished && (
            <p className="mt-2">
              <Badge tone="warn">{t(TEXT.examFailed, { n: failed })}</Badge>
            </p>
          )}
        </section>
      )}

      <div className="flex flex-wrap gap-2 border-t border-line pt-3">
        {asking ? (
          <>
            <span className="basis-full text-[13px] text-ink-dim">{t(TEXT.restartAsk)}</span>
            <Button size="sm" variant="danger" onClick={onRestart}>
              {t(TEXT.restartYes)}
            </Button>
            <Button size="sm" onClick={() => setAsking(false)}>
              {t(TEXT.restartNo)}
            </Button>
          </>
        ) : (
          <Button size="sm" icon="restart" onClick={() => setAsking(true)}>
            {t(TEXT.restart)}
          </Button>
        )}
      </div>
    </div>
  );
}
