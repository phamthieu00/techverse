import { useEffect, useState } from 'react';
import type { Lesson, LessonBlock, UnitContent, UnitMeta } from '@techverse/domain-contracts';
import { useLocale, useT, type Locale } from '@techverse/i18n';
import { Badge, Button, Icon, RichText, cx, type IconName } from '@techverse/ui';
import { completeLesson } from './bus';
import { BitfieldDiagram, SequenceDiagram, StackDiagram } from './diagrams';
import { TEXT } from './text';

const CALLOUT: Record<'info' | 'tip' | 'warn', { icon: IconName; box: string; color: string }> = {
  info: { icon: 'info', box: 'border-fiber/35 bg-fiber/8', color: 'text-fiber' },
  tip: { icon: 'bulb', box: 'border-mint/35 bg-mint/8', color: 'text-mint' },
  warn: { icon: 'warn', box: 'border-warn/40 bg-warn/8', color: 'text-warn' },
};

function Block({ block }: { block: LessonBlock }) {
  switch (block.type) {
    case 'heading':
      return <h3 className="mt-7 mb-2 font-display text-lg font-semibold text-ink first:mt-0"><RichText text={block.text} /></h3>;
    case 'p':
      return (
        <p className="my-3 text-[15px] leading-7 text-ink-dim">
          <RichText text={block.text} />
        </p>
      );
    case 'list': {
      const Tag = block.ordered ? 'ol' : 'ul';
      return (
        <Tag className={cx('my-3 space-y-1.5 pl-5 text-[15px] leading-7 text-ink-dim marker:text-ink-mute', block.ordered ? 'list-decimal' : 'list-disc')}>
          {block.items.map((item, index) => (
            <li key={index}>
              <RichText text={item} />
            </li>
          ))}
        </Tag>
      );
    }
    case 'callout': {
      const tone = CALLOUT[block.tone];
      return (
        <aside className={cx('my-4 flex gap-3 rounded-2xl border px-4 py-3', tone.box)}>
          <Icon name={tone.icon} size={18} className={cx('mt-1 flex-none', tone.color)} />
          <div className="min-w-0 text-sm leading-relaxed text-ink-dim">
            {block.title && <div className={cx('mb-0.5 font-display font-semibold', tone.color)}><RichText text={block.title} /></div>}
            <RichText text={block.text} />
          </div>
        </aside>
      );
    }
    case 'terms':
      return (
        <dl className="my-4 grid gap-2 sm:grid-cols-2">
          {block.items.map((item, index) => (
            <div key={index} className="rounded-xl border border-line bg-night-900/60 px-3.5 py-2.5">
              <dt className="font-display text-sm font-semibold text-ink"><RichText text={item.term} /></dt>
              <dd className="mt-0.5 text-[13px] leading-relaxed text-ink-dim">
                <RichText text={item.definition} />
              </dd>
            </div>
          ))}
        </dl>
      );
    case 'code':
      return (
        <figure className="my-4 overflow-hidden rounded-2xl border border-line bg-night-950/70">
          {block.title && <figcaption className="border-b border-line px-3.5 py-1.5 font-mono text-[11px] text-ink-mute"><RichText text={block.title} /></figcaption>}
          <pre className="overflow-x-auto px-3.5 py-3 font-mono text-[12.5px] leading-relaxed text-ink">{block.code}</pre>
        </figure>
      );
    case 'table':
      return (
        <div className="my-4 overflow-x-auto rounded-2xl border border-line">
          <table className="w-full min-w-[420px] border-collapse text-left text-[13px]">
            <thead>
              <tr className="bg-night-800/70">
                {block.head.map((cell, index) => (
                  <th key={index} scope="col" className="px-3 py-2 font-display font-semibold text-ink">
                    <RichText text={cell} />
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {block.rows.map((row, index) => (
                <tr key={index} className="border-t border-line">
                  {row.map((cell, column) => (
                    <td key={column} className="px-3 py-2 align-top leading-relaxed text-ink-dim">
                      <RichText text={cell} />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
    case 'stack':
      return <StackDiagram block={block} />;
    case 'bitfield':
      return <BitfieldDiagram block={block} />;
    case 'sequence':
      return <SequenceDiagram block={block} />;
  }
}

interface QuizProps {
  lesson: Lesson;
  onPassed: (firstScore: number) => void;
}

function Quiz({ lesson, onPassed }: QuizProps) {
  const t = useT();
  const questions = lesson.check;
  const [answers, setAnswers] = useState<Record<number, number>>({});
  const [submitted, setSubmitted] = useState(false);
  // The score that counts is the first honest attempt, not the corrected one.
  const [firstScore, setFirstScore] = useState<number | null>(null);

  const isCorrect = (index: number) => answers[index] === questions[index]?.answer;
  const correct = questions.filter((_, index) => isCorrect(index)).length;
  const answeredAll = questions.every((_, index) => answers[index] !== undefined);
  const passed = submitted && correct === questions.length;

  const submit = () => {
    const score = Math.round((correct / questions.length) * 100);
    const first = firstScore ?? score;
    setFirstScore(first);
    setSubmitted(true);
    if (correct === questions.length) onPassed(first);
  };

  const retry = () => {
    setAnswers((current) => Object.fromEntries(Object.entries(current).filter(([index]) => isCorrect(Number(index)))));
    setSubmitted(false);
  };

  return (
    <section className="mt-9 rounded-3xl border border-line bg-night-900/70 p-4 sm:p-5">
      <div className="flex flex-wrap items-center gap-2">
        <Icon name="target" size={18} className="text-fiber" />
        <h3 className="font-display text-base font-semibold text-ink">{t(TEXT.check)}</h3>
        {submitted && <Badge tone={passed ? 'good' : 'warn'}>{t(TEXT.score, { correct, total: questions.length })}</Badge>}
      </div>
      <p className="mt-1 text-[13px] text-ink-mute">{t(TEXT.checkHint)}</p>

      <ol className="mt-4 space-y-5">
        {questions.map((question, index) => {
          const locked = submitted;
          const right = isCorrect(index);
          return (
            <li key={index}>
              <fieldset className="min-w-0 wrap-anywhere" disabled={locked}>
                <legend className="text-[15px] leading-relaxed font-medium text-ink">
                  <span className="mr-2 font-mono text-xs text-ink-mute">{t(TEXT.question, { n: index + 1 })}</span>
                  <RichText text={question.question} />
                </legend>
                <div className="mt-2 grid gap-1.5">
                  {question.options.map((option, choice) => {
                    const chosen = answers[index] === choice;
                    const showRight = submitted && choice === question.answer && (right || passed);
                    const showWrong = submitted && chosen && !right;
                    return (
                      <label
                        key={choice}
                        className={cx(
                          'flex cursor-pointer items-start gap-2.5 rounded-xl border px-3 py-2 text-sm leading-relaxed transition-colors',
                          showRight
                            ? 'border-good/60 bg-good/10 text-ink'
                            : showWrong
                              ? 'border-bad/60 bg-bad/10 text-ink'
                              : chosen
                                ? 'border-fiber/70 bg-fiber/10 text-ink'
                                : 'border-line bg-night-950/40 text-ink-dim hover:border-fiber/40',
                          locked && 'cursor-default',
                        )}
                      >
                        <input
                          type="radio"
                          name={`question-${index}`}
                          className="mt-1 accent-[#4fd1ff]"
                          checked={chosen}
                          onChange={() => setAnswers((current) => ({ ...current, [index]: choice }))}
                        />
                        <span className="min-w-0">
                          <RichText text={option} />
                        </span>
                      </label>
                    );
                  })}
                </div>
              </fieldset>
              {submitted && (
                <p className={cx('mt-2 flex items-start gap-2 text-[13px] leading-relaxed', right ? 'text-good' : 'text-warn')}>
                  <Icon name={right ? 'check' : 'info'} size={15} className="mt-0.5 flex-none" />
                  <span>
                    <strong className="font-semibold">{t(right ? TEXT.correct : TEXT.incorrect)}.</strong>{' '}
                    {/* The explanation would give the answer away, so it waits until the answer is right. */}
                    {right && <RichText text={question.explanation} />}
                  </span>
                </p>
              )}
            </li>
          );
        })}
      </ol>

      <div className="mt-5 flex flex-wrap items-center gap-3">
        {!submitted && (
          <Button variant="primary" icon="check" disabled={!answeredAll} onClick={submit}>
            {t(TEXT.submit)}
          </Button>
        )}
        {submitted && !passed && (
          <Button variant="primary" icon="restart" onClick={retry}>
            {t(TEXT.tryAgain)}
          </Button>
        )}
        {passed && (
          <span className="inline-flex items-center gap-2 font-display text-sm font-semibold text-good">
            <Icon name="check" size={18} />
            {t(TEXT.unitDone)}
          </span>
        )}
      </div>
    </section>
  );
}

type Loaded = { locale: Locale; lesson: Lesson } | { locale: Locale; error: true };

export interface LessonViewProps {
  unit: UnitMeta;
  content: Extract<UnitContent, { kind: 'theory' }>;
}

/** Theory mode: a data-driven lesson in the learner's language, then a knowledge check. */
export function LessonView({ unit, content }: LessonViewProps) {
  const t = useT();
  const { locale } = useLocale();
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let live = true;
    content.load(locale).then(
      (lesson) => live && setLoaded({ locale, lesson }),
      () => live && setLoaded({ locale, error: true }),
    );
    return () => {
      live = false;
    };
  }, [content, locale, attempt]);

  // A lesson in the other language stays on screen until the new one arrives.
  if (!loaded) return <p className="py-10 text-center text-sm text-ink-mute">{t(TEXT.loading)}</p>;
  if ('error' in loaded) {
    return (
      <div className="flex flex-col items-center gap-3 py-10 text-center">
        <p className="text-sm text-ink-dim">{t(TEXT.lessonFailed)}</p>
        <Button icon="restart" onClick={() => setAttempt((value) => value + 1)}>
          {t(TEXT.retry)}
        </Button>
      </div>
    );
  }

  const { lesson } = loaded;
  return (
    <article className="mx-auto max-w-[760px]" lang={loaded.locale}>
      {lesson.blocks.map((block, index) => (
        <Block key={index} block={block} />
      ))}
      {lesson.check.length > 0 ? (
        <Quiz lesson={lesson} onPassed={(score) => completeLesson(unit, score)} />
      ) : (
        <div className="mt-8">
          <Button variant="primary" icon="check" onClick={() => completeLesson(unit)}>
            {t(TEXT.completed)}
          </Button>
        </div>
      )}
    </article>
  );
}
