import { useMemo, useState } from 'react';
import type { CustomUnitProps } from '@techverse/domain-contracts';
import { useT } from '@techverse/i18n';
import { Badge } from '@techverse/ui';
import { BenchRoom, Choice, LineChart, Section, SERIES, Slider, Stat, StatRow, useTask } from '../../../bench';
import { useNumbers } from '../numbers';
import { useJob } from '../useJob';
import { ColumnList, RowSplit, TestEnvelope, Worth } from './BenchParts';
import { LEVELS, MODELS, setupKey, startFit, type Fit } from './fit';
import { MapView } from './MapView';
import { benchKeep, benchTask } from './task';
import { MODEL_TEXT, TEXT } from './text';

/** Lab: choose columns, rows, a family of models and its complexity, and see what validation makes of it. */
export function ModelBench(props: CustomUnitProps) {
  const t = useT();
  const { n, exact } = useNumbers();
  const desk = useTask(benchTask, props, benchKeep);
  const { state, act } = desk;
  const { columns, share, model } = state;
  const level = state.levels[model];
  const [preview, setPreview] = useState<Fit | null>(null);

  const job = useMemo(() => startFit({ columns, share, model }), [columns, share, model]);
  const progress = useJob(job, {
    frames: 36,
    previews: props.reducedMotion ? 0 : 9,
    onResult: (fit, finished) => {
      if (finished) act((before) => (setupKey(before) === fit.key ? { ...before, fit } : before));
      else setPreview(fit);
    },
  });

  const ready = state.fit?.key === job.key ? state.fit : null;
  const shown = ready ?? (preview?.key === job.key ? preview : null);
  const values = LEVELS[model];
  const [train, validation] = [shown?.train[level], shown?.validation[level]];
  const points = (part: Fit['train'] | undefined) => (part ?? []).map((auc, i) => [i, auc.value] as const);
  const dial = t(MODEL_TEXT[model].dial);

  return (
    <BenchRoom desk={desk} tools={<Badge tone={ready ? 'good' : 'accent'}>{ready ? t(TEXT.ready) : t(TEXT.training, { share: Math.round(progress * 100) })}</Badge>}>
      <div className="flex flex-col gap-6">
        <ColumnList columns={columns} onChange={(next) => act((before) => ({ ...before, columns: next }))} />
        <RowSplit share={share} onChange={(next) => act((before) => ({ ...before, share: next }))} />

        <Section title={t(TEXT.model)}>
          <div className="grid gap-3 sm:grid-cols-2">
            <Choice label={t(TEXT.model)} value={model} options={MODELS.map((id) => ({ value: id, label: t(MODEL_TEXT[id].name) }))} onChange={(next) => act((before) => ({ ...before, model: next }))} note={t(MODEL_TEXT[model].note)} />
            <div>
              <Slider label={dial} value={level} min={0} max={values.length - 1} step={1} format={(at) => exact(values[at])} onChange={(next) => act((before) => ({ ...before, levels: { ...before.levels, [model]: next } }))} />
              <div className="flex justify-between text-[11px] text-ink-mute" aria-hidden="true">
                <span>{t(TEXT.rigid)}</span>
                <span>{t(TEXT.flexible)}</span>
              </div>
            </div>
          </div>
        </Section>

        <StatRow>
          <Stat label={t(TEXT.trainScore)} value={train ? n(train.value, 3) : '…'} note={t(TEXT.trainNote)} />
          <Stat label={t(TEXT.validationScore)} value={validation ? n(validation.value, 3) : '…'} note={validation ? t(TEXT.validationNote, { error: n(validation.error, 3) }) : undefined} />
          <Stat label={t(TEXT.guess)} value={n(0.5, 3)} note={t(TEXT.guessNote)} />
        </StatRow>

        <Section title={t(TEXT.curve)}>
          <LineChart
            label={t(TEXT.curveLabel, { dial, level: exact(values[level]), train: train ? n(train.value, 3) : '…', validation: validation ? n(validation.value, 3) : '…' })}
            lines={[
              { id: 'train', name: t(TEXT.train), color: SERIES[0], points: points(shown?.train), dashed: true },
              { id: 'validation', name: t(TEXT.validation), color: SERIES[1], points: points(shown?.validation) },
            ]}
            x={[0, values.length - 1]}
            y={[0.5, 1]}
            xLabel={t(TEXT.curveX, { dial })}
            yLabel={t(TEXT.score)}
            formatX={(at) => (at in values ? exact(values[at]) : '')}
            formatY={(value) => n(value, 2)}
            marker={{ value: level, label: t(TEXT.chosen, { level: exact(values[level]) }) }}
          />
        </Section>

        <div className="grid gap-6 lg:grid-cols-2">
          <MapView fit={ready} columns={columns} level={level} />
          <Worth fit={ready} level={level} />
        </div>

        <TestEnvelope desk={desk} />
      </div>
    </BenchRoom>
  );
}
