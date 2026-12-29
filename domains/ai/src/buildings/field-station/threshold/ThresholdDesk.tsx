import { useMemo } from 'react';
import type { CustomUnitProps } from '@techverse/domain-contracts';
import { useT } from '@techverse/i18n';
import { cx } from '@techverse/ui';
import { BenchRoom, Choice, LineChart, Section, Slider, Stat, StatRow, useTask } from '../../../bench';
import { useNumbers } from '../numbers';
import { percentText, SCORE_COLOUR, ScoreHistogram, UnitSquare } from './Charts';
import { logOddsAt, outcomeOf, PAYMENTS, scoredTest, SCORES, STEPS, thresholdAt, type Month, type ScoreId } from './payments';
import { deskKeep, deskTask, lowestSeen, MONTHS, moveTo, outcomeAt, SITUATION_TEXT, SITUATIONS } from './task';
import { SCORE_TEXT, TEXT } from './text';

const steps = Array.from({ length: STEPS }, (_, step) => step);

/** Precision depends on how common fraud is, so its curve and its area are computed again for every month. */
function precisionCurve(id: ScoreId, month: Month) {
  const points = steps.toReversed().map((step) => outcomeOf(scoredTest()[id], step, month)).filter(({ held }) => held > 0).map(({ recall, precision }) => [recall, precision] as const);
  const area = points.reduce((sum, [recall, precision], i) => sum + (recall - (points[i - 1]?.[0] ?? 0)) * precision, 0);
  return { points, area };
}

/** Lab: one threshold, two kinds of mistakes, and four months that weigh them differently. */
export function ThresholdDesk(props: CustomUnitProps) {
  const t = useT();
  const { n, exact } = useNumbers();
  const desk = useTask(deskTask, props, deskKeep);
  const { state, act } = desk;
  const { at } = state;
  const { score, step, seen } = state.seats[at];
  const month = MONTHS[at];
  const scored = scoredTest();
  const now = outcomeAt(state);
  const setStep = (next: number) => act((before) => moveTo(before, { step: next }));

  const roc = useMemo(() => {
    const curve = (id: ScoreId) => [[0, 0] as const, ...steps.toReversed().map((i) => [scoredTest()[id].falseAlarms[i], scoredTest()[id].recall[i]] as const), [1, 1] as const];
    return { habit: curve('habit'), device: curve('device') };
  }, []);
  const pr = useMemo(() => ({ habit: precisionCurve('habit', month), device: precisionCurve('device', month) }), [month]);

  const trail = SCORES.map((id) => {
    const range = seen[id];
    const points = range ? steps.slice(range[0], range[1] + 1).map((i) => [logOddsAt(i), outcomeOf(scored[id], i, month).cost] as const) : [];
    return { id, name: t(SCORE_TEXT[id]), color: SCORE_COLOUR[id], points, dashed: id === 'device' };
  });
  const dearest = Math.max(...trail.flatMap(({ points }) => points.map(([, cost]) => cost)));

  const cells = [
    { id: 'tp', text: TEXT.tp, value: now.tp, right: true },
    { id: 'fn', text: TEXT.fn, value: now.fn, right: false },
    { id: 'fp', text: TEXT.fp, value: now.fp, right: false },
    { id: 'tn', text: TEXT.tn, value: now.tn, right: true },
  ];

  return (
    <BenchRoom desk={desk}>
      <div className="flex flex-col gap-6">
        <div className="grid gap-3 sm:grid-cols-2">
          <Choice label={t(TEXT.month)} value={at} options={SITUATIONS.map((id) => ({ value: id, label: t(SITUATION_TEXT[id]) }))} onChange={(next) => act((before) => ({ ...before, at: next }))} />
          <Choice label={t(TEXT.score)} value={score} options={SCORES.map((id) => ({ value: id, label: t(SCORE_TEXT[id]) }))} onChange={(next) => act((before) => moveTo(before, { score: next }))} />
        </div>
        <p className="text-xs text-ink-dim">{t(TEXT.facts, { fraud: n(PAYMENTS * month.fraud), falseAlarm: n(month.falseAlarm), missed: n(month.missed) })}</p>

        <Section title={t(TEXT.histogram)}>
          <ScoreHistogram score={score} step={step} onStep={setStep} />
          <div className="mt-3">
            <Slider label={t(TEXT.threshold)} value={step} min={0} max={STEPS - 1} step={1} format={(value) => t(percentText(thresholdAt(value)))} onChange={setStep} />
          </div>
        </Section>

        <StatRow>
          <Stat label={t(TEXT.cost)} value={`$${n(now.cost)}`} note={t(TEXT.costSplit, { alarms: n(now.fp * month.falseAlarm), missed: n(now.fn * month.missed) })} />
          <Stat label={t(TEXT.lowest)} value={`$${n(lowestSeen(state, at))}`} />
          <Stat label={t(TEXT.precision)} value={n(now.precision, 2)} note={t(TEXT.precisionNote)} />
          <Stat label={t(TEXT.recall)} value={n(now.recall, 2)} note={t(TEXT.recallNote)} />
        </StatRow>

        <div className="grid gap-6 lg:grid-cols-2">
          <Section title={t(TEXT.matrix)}>
            <ul className="grid grid-cols-2 gap-2">
              {cells.map((cell) => (
                <li key={cell.id} className={cx('rounded-xl border px-3 py-2', cell.right ? 'border-good/30 bg-good/5' : 'border-bad/40 bg-bad/10')}>
                  <span className="block font-display text-lg font-semibold leading-tight text-ink">{n(cell.value)}</span>
                  <span className="block text-[11px] text-ink-dim">
                    <span aria-hidden="true">{cell.right ? '✓ ' : '✕ '}</span>
                    {t(cell.text)}
                  </span>
                </li>
              ))}
            </ul>
          </Section>
          <Section title={t(TEXT.trail)}>
            <LineChart
              label={t(TEXT.trailLabel, { cost: n(now.cost) })}
              lines={trail}
              x={[logOddsAt(0), logOddsAt(STEPS - 1)]}
              y={[0, dearest]}
              xLabel={t(TEXT.trailX)}
              yLabel={t(TEXT.trailY)}
              formatX={(value) => t(percentText(1 / (1 + Math.exp(-value))))}
              formatY={(value) => (value >= 1_000 ? `${exact(Math.round(value / 100) / 10)}k` : n(value))}
              marker={{ value: logOddsAt(step), label: t(TEXT.now) }}
              height={190}
            />
          </Section>
        </div>

        <div className="grid gap-6 sm:grid-cols-2">
          <UnitSquare title={TEXT.roc} xLabel={TEXT.rocX} yLabel={TEXT.recall} curves={roc} areas={{ habit: scored.habit.rocAuc, device: scored.device.rocAuc }} at={[scored[score].falseAlarms[step], now.recall]} chance={[[0, 0], [1, 1]]} />
          <UnitSquare
            title={TEXT.pr}
            xLabel={TEXT.recall}
            yLabel={TEXT.precision}
            curves={{ habit: pr.habit.points, device: pr.device.points }}
            areas={{ habit: pr.habit.area, device: pr.device.area }}
            at={[now.recall, now.precision]}
            chance={[[0, month.fraud], [1, month.fraud]]}
          />
        </div>
      </div>
    </BenchRoom>
  );
}
