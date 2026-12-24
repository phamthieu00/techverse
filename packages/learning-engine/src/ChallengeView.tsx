import { useMemo, useState } from 'react';
import type { UnitMeta } from '@techverse/domain-contracts';
import { useT } from '@techverse/i18n';
import { scoreChallenge, type ChallengeAttempt, type ChallengeDefinition } from '@techverse/lab-engine';
import { Badge, Button, Icon, RichText, Segmented, cx } from '@techverse/ui';
import { completeChallenge, failScenario } from './bus';
import { TEXT } from './text';
import { TraceViewer } from './TraceViewer';

interface LogEntry {
  n: number;
  command: string;
  output: string;
}

type Stage = 'symptom' | 'attempt';

export interface ChallengeViewProps {
  unit: UnitMeta;
  challenge: ChallengeDefinition;
  reducedMotion: boolean;
}

/**
 * Challenge mode: a broken system, diagnostics computed from it, and candidate
 * fixes that are applied and re-simulated. Nothing here knows which domain the
 * challenge belongs to.
 */
export function ChallengeView({ unit, challenge, reducedMotion }: ChallengeViewProps) {
  const t = useT();
  const symptom = useMemo(() => challenge.symptom(), [challenge]);
  const [log, setLog] = useState<LogEntry[]>([]);
  const [hintsUsed, setHintsUsed] = useState(0);
  const [wrong, setWrong] = useState<string[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [attempt, setAttempt] = useState<{ n: number; fixId: string; result: ChallengeAttempt } | null>(null);
  const [stage, setStage] = useState<Stage>('symptom');
  const [score, setScore] = useState<number | null>(null);

  const solved = score !== null;

  const diagnose = (id: string) => {
    const diagnostic = challenge.diagnostics.find((entry) => entry.id === id);
    if (!diagnostic) return;
    setLog((current) => [...current, { n: current.length + 1, command: diagnostic.command, output: diagnostic.run() }]);
  };

  const apply = () => {
    if (!selected || solved) return;
    const result = challenge.attempt(selected);
    setAttempt((current) => ({ n: (current?.n ?? 0) + 1, fixId: selected, result }));
    setStage('attempt');
    if (result.solved) {
      const points = scoreChallenge(hintsUsed, wrong.length);
      setScore(points);
      completeChallenge(unit.id, { score: points, hintsUsed, attempts: wrong.length + 1 });
    } else {
      // Trying the same wrong fix twice is not a second mistake.
      setWrong((current) => (current.includes(selected) ? current : [...current, selected]));
      failScenario(unit.id, 'challenge', `fix:${selected}`);
    }
  };

  const restart = () => {
    setLog([]);
    setHintsUsed(0);
    setWrong([]);
    setSelected(null);
    setAttempt(null);
    setStage('symptom');
    setScore(null);
  };

  const trace = stage === 'attempt' && attempt ? attempt.result.trace : symptom;

  return (
    <div className="grid gap-4 xl:grid-cols-[400px_minmax(0,1fr)]">
      <div className="flex min-w-0 flex-col gap-3">
        <section className="rounded-2xl border border-warn/30 bg-warn/5 p-4">
          <h3 className="flex items-center gap-2 font-display text-sm font-semibold text-warn">
            <Icon name="flag" size={16} />
            {t(TEXT.briefing)}
          </h3>
          <p className="mt-1.5 text-sm leading-relaxed text-ink">
            <RichText text={t(challenge.brief)} />
          </p>
          <p className="mt-2.5 flex items-start gap-2 text-[13px] leading-relaxed text-ink-dim">
            <Icon name="target" size={15} className="mt-0.5 flex-none text-fiber" />
            <span>
              <strong className="font-semibold text-ink">{t(TEXT.objective)}:</strong> <RichText text={t(challenge.objective)} />
            </span>
          </p>
        </section>

        <section className="rounded-2xl border border-line bg-night-900/70 p-4">
          <h3 className="flex items-center gap-2 font-display text-sm font-semibold text-ink">
            <Icon name="terminal" size={16} className="text-fiber" />
            {t(TEXT.investigate)}
          </h3>
          <p className="mt-1 text-xs leading-relaxed text-ink-mute">{t(TEXT.investigateHint)}</p>
          <div className="mt-2.5 flex flex-wrap gap-1.5">
            {challenge.diagnostics.map((diagnostic) => (
              <button
                key={diagnostic.id}
                type="button"
                onClick={() => diagnose(diagnostic.id)}
                title={diagnostic.command}
                className="rounded-lg border border-line bg-night-950/60 px-2.5 py-1.5 text-left text-xs text-ink-dim transition-colors hover:border-fiber/50 hover:text-ink"
              >
                <RichText text={t(diagnostic.label)} />
              </button>
            ))}
          </div>
          <div role="log" aria-live="polite" className="mt-2.5 max-h-[300px] min-h-[92px] overflow-auto rounded-xl border border-line bg-night-950/80 p-3 font-mono text-[12px] leading-relaxed">
            {log.length === 0 ? (
              <span className="text-ink-mute">{t(TEXT.terminalEmpty)}</span>
            ) : (
              // Newest first, so the output just asked for is always in view.
              [...log].reverse().map((entry) => (
                <div key={entry.n} className="mb-3 last:mb-0">
                  <div className="text-mint">
                    <span className="text-ink-mute select-none">$ </span>
                    {entry.command}
                  </div>
                  <pre className="mt-0.5 whitespace-pre text-ink-dim">{entry.output}</pre>
                </div>
              ))
            )}
          </div>
        </section>

        {challenge.hints.length > 0 && (
          <section className="rounded-2xl border border-line bg-night-900/70 p-4">
            <h3 className="flex items-center gap-2 font-display text-sm font-semibold text-ink">
              <Icon name="bulb" size={16} className="text-warn" />
              {t(TEXT.hints)}
              <span className="ml-auto text-xs font-normal text-ink-mute">{t(TEXT.hintCost)}</span>
            </h3>
            <ol className="mt-2 space-y-1.5">
              {challenge.hints.slice(0, hintsUsed).map((hint, index) => (
                <li key={index} className="flex gap-2 text-[13px] leading-relaxed text-ink-dim">
                  <span className="font-mono text-xs text-warn">{index + 1}.</span>
                  <span>
                    <RichText text={t(hint)} />
                  </span>
                </li>
              ))}
            </ol>
            {hintsUsed < challenge.hints.length && !solved && (
              <Button size="sm" variant="ghost" icon="bulb" className="mt-1.5" onClick={() => setHintsUsed((value) => value + 1)}>
                {t(TEXT.revealHint, { n: hintsUsed + 1 })}
              </Button>
            )}
          </section>
        )}

        <section className="rounded-2xl border border-line bg-night-900/70 p-4">
          <h3 className="flex items-center gap-2 font-display text-sm font-semibold text-ink">
            <Icon name="settings" size={16} className="text-fiber" />
            {t(TEXT.fix)}
          </h3>
          <p className="mt-1 text-xs leading-relaxed text-ink-mute">{t(TEXT.fixHint)}</p>
          <div role="radiogroup" aria-label={t(TEXT.fix)} className="mt-2.5 grid gap-1.5">
            {challenge.fixes.map((fix) => {
              const active = selected === fix.id;
              const failed = wrong.includes(fix.id);
              const winning = solved && attempt?.fixId === fix.id;
              return (
                <button
                  key={fix.id}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  disabled={solved}
                  onClick={() => setSelected(fix.id)}
                  className={cx(
                    'rounded-xl border px-3 py-2 text-left wrap-anywhere transition-colors disabled:cursor-default',
                    winning
                      ? 'border-good/60 bg-good/10'
                      : active
                        ? 'border-fiber/70 bg-fiber/10'
                        : failed
                          ? 'border-bad/35 bg-bad/5'
                          : 'border-line bg-night-950/40 hover:border-fiber/40',
                  )}
                >
                  <span className="flex items-start gap-2 text-[13px] leading-relaxed font-semibold text-ink">
                    <span className="min-w-0 flex-1"><RichText text={t(fix.label)} /></span>
                    {winning && <Icon name="check" size={15} className="mt-0.5 flex-none text-good" />}
                    {failed && !winning && <Icon name="close" size={15} className="mt-0.5 flex-none text-bad" />}
                  </span>
                  {fix.detail && <span className="mt-0.5 block text-xs leading-relaxed text-ink-mute"><RichText text={t(fix.detail)} /></span>}
                </button>
              );
            })}
          </div>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            {solved ? (
              <>
                <Badge tone="good">{t(TEXT.solved, { score })}</Badge>
                <Button size="sm" variant="ghost" icon="restart" onClick={restart}>
                  {t(TEXT.reset)}
                </Button>
              </>
            ) : (
              <Button variant="primary" icon="check" disabled={!selected} onClick={apply}>
                {t(TEXT.apply)}
              </Button>
            )}
          </div>
        </section>
      </div>

      <div className="flex min-w-0 flex-col gap-3">
        <div className="flex flex-wrap items-center gap-2">
          {attempt ? (
            <Segmented
              label={t(TEXT.viewAs)}
              size="sm"
              value={stage}
              onChange={setStage}
              options={[
                { value: 'symptom', label: t(TEXT.symptom), icon: 'warn' },
                { value: 'attempt', label: t(TEXT.afterFix), icon: 'sync' },
              ]}
            />
          ) : (
            <span className="flex items-center gap-2 font-display text-sm font-semibold text-ink">
              <Icon name="warn" size={16} className="text-warn" />
              {t(TEXT.symptom)}
              <span className="text-xs font-normal text-ink-mute">{t(TEXT.symptomHint)}</span>
            </span>
          )}
        </div>

        {attempt && stage === 'attempt' && (
          <div
            aria-live="polite"
            className={cx('rounded-2xl border px-4 py-3 text-sm leading-relaxed', attempt.result.solved ? 'border-good/40 bg-good/10' : 'border-bad/40 bg-bad/10')}
          >
            <div className={cx('flex items-center gap-2 font-display font-semibold', attempt.result.solved ? 'text-good' : 'text-bad')}>
              <Icon name={attempt.result.solved ? 'check' : 'close'} size={17} />
              {attempt.result.solved ? t(TEXT.solved, { score: score ?? 0 }) : t(TEXT.notSolved)}
            </div>
            <p className="mt-1 text-ink-dim">
              <RichText text={t(attempt.result.feedback)} />
            </p>
            {solved && (
              <div className="mt-3 border-t border-good/25 pt-3">
                <h4 className="font-display text-sm font-semibold text-ink">{t(TEXT.solution)}</h4>
                <p className="mt-1 text-ink-dim">
                  <RichText text={t(challenge.solution)} />
                </p>
              </div>
            )}
          </div>
        )}

        <TraceViewer
          key={stage === 'attempt' && attempt ? `attempt-${attempt.n}` : 'symptom'}
          trace={trace}
          unitId={unit.id}
          scenarioId={stage === 'attempt' && attempt ? `fix-${attempt.fixId}` : 'symptom'}
          autoPlay={stage === 'attempt'}
          reducedMotion={reducedMotion}
        />
      </div>
    </div>
  );
}
