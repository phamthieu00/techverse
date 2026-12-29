import { useMemo, useState } from 'react';
import type { CustomUnitProps } from '@techverse/domain-contracts';
import { useT } from '@techverse/i18n';
import { Badge, Button, cx } from '@techverse/ui';
import { BenchRoom, Check, Choice, Section, useTask } from '../../../bench';
import { useNumbers } from '../numbers';
import { useJob } from '../useJob';
import { PlantField } from './PlantField';
import { pipelineKey, SPLITS, startTraining } from './pipeline';
import { honest, pumpKeep, pumpTask, release, releaseOf, useful, verdictOn } from './task';
import { COLUMN_TEXT, JOIN_TEXT, SPLIT_TEXT, TEXT, TOOL_TEXT, TOOLS, type ToolId } from './text';
import { AroundTool, ColumnsTool, RecordsTool, ReportTool, SplitTool } from './Tools';
import { PUMP_COLUMNS } from './world';

/** Challenge: a perfect validation report and a model that has never raised a correct alarm. */
export function PumpStation(props: CustomUnitProps) {
  const t = useT();
  const { n } = useNumbers();
  const desk = useTask(pumpTask, props, pumpKeep);
  const { state, act } = desk;
  const { columns, join, split } = state;
  const [tool, setTool] = useState<ToolId>('report');

  const pipeline = useMemo(() => ({ columns, join, split }), [columns, join, split]);
  const current = state.model?.key === pipelineKey(pipeline) ? state.model : null;
  const job = useMemo(() => (current ? null : startTraining(pipeline)), [current, pipeline]);
  const progress = useJob(job, {
    frames: 30,
    onResult: (model) => act((before) => (pipelineKey(before) === model.key ? { ...before, model } : before)),
  });

  const running = state.releases.at(-1);
  const install = () => {
    if (!current) return;
    const result = releaseOf(current);
    act(release);
    if (!honest(result) || !useful(result)) desk.miss();
  };

  return (
    <BenchRoom desk={desk} tools={<Badge tone={current ? 'good' : 'accent'}>{current ? t(TEXT.ready) : t(TEXT.training, { share: Math.round(progress * 100) })}</Badge>}>
      <div className="flex flex-col gap-6">
        <Section title={t(TEXT.pipeline)}>
          <div className="flex flex-col gap-4">
            <fieldset className="min-w-0">
              <legend className="mb-1.5 text-xs text-ink-dim">{t(TEXT.columns)}</legend>
              <div className="grid gap-x-4 gap-y-2 sm:grid-cols-2">
                {PUMP_COLUMNS.map((name) => (
                  <Check
                    key={name}
                    label={name}
                    note={t(COLUMN_TEXT[name])}
                    checked={columns.includes(name)}
                    disabled={columns.length === 1 && columns[0] === name}
                    onChange={(checked) => act((before) => ({ ...before, columns: PUMP_COLUMNS.filter((other) => (other === name ? checked : before.columns.includes(other))) }))}
                  />
                ))}
              </div>
            </fieldset>
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="min-w-0">
                <Choice
                  label={t(TEXT.join)}
                  value={join}
                  options={(['nearest', 'past'] as const).map((id) => ({ value: id, label: t(JOIN_TEXT[id].name) }))}
                  onChange={(next) => act((before) => ({ ...before, join: next }))}
                />
                <pre className="mt-1.5 overflow-x-auto rounded-lg border border-line bg-night-950/70 px-2.5 py-1.5 font-mono text-[11px] leading-snug text-mint">{JOIN_TEXT[join].code}</pre>
              </div>
              <Choice label={t(TEXT.split)} value={split} options={SPLITS.map((id) => ({ value: id, label: t(SPLIT_TEXT[id].name) }))} onChange={(next) => act((before) => ({ ...before, split: next }))} note={t(SPLIT_TEXT[split].note)} />
            </div>
            <p className="text-[11px] text-ink-mute">{t(TEXT.forest)}</p>
          </div>
        </Section>

        <Section title={t(TEXT.look)}>
          <div className="mb-3 flex flex-wrap gap-1.5" role="group" aria-label={t(TEXT.look)}>
            {TOOLS.map((id) => (
              <button
                key={id}
                type="button"
                aria-pressed={tool === id}
                onClick={() => setTool(id)}
                className={cx('h-8 rounded-lg border px-3 text-xs font-semibold', tool === id ? 'border-fiber/60 bg-fiber/10 text-ink' : 'border-line text-ink-dim hover:text-ink')}
              >
                {t(TOOL_TEXT[id])}
              </button>
            ))}
          </div>
          <div className="min-h-[150px]">
            {(tool === 'report' || tool === 'columns') && !current && <p className="text-xs text-ink-mute">{t(TEXT.training, { share: Math.round(progress * 100) })}</p>}
            {tool === 'report' && current && <ReportTool model={current} />}
            {tool === 'columns' && current && <ColumnsTool model={current} />}
            {tool === 'around' && <AroundTool pipeline={pipeline} />}
            {tool === 'split' && <SplitTool pipeline={pipeline} />}
            {tool === 'records' && <RecordsTool pipeline={pipeline} />}
          </div>
        </Section>

        <Section title={t(TEXT.releases)} className="rounded-2xl border border-line bg-night-950/40 p-3">
          <Button variant="primary" size="sm" icon="flag" disabled={!current || running?.key === current.key || desk.run.finished} onClick={install}>
            {t(TEXT.install)}
          </Button>
          <p className="mt-1 text-[11px] text-ink-mute">{t(TEXT.installNote)}</p>
          <PlantField days={state.days} animated={!props.reducedMotion} />
          <ol className="mt-3 flex flex-col-reverse gap-2" aria-live="polite">
            {state.releases.map((entry, i) => (
              <li key={i} className={cx('rounded-xl border px-3 py-2 text-xs', i === state.releases.length - 1 ? 'border-fiber/40' : 'border-line opacity-75')}>
                <div className="mb-1 font-semibold text-ink">{t(TEXT.installation, { n: i + 1 })}</div>
                <dl className="grid grid-cols-3 gap-2">
                  {[
                    { name: TEXT.promised, value: n(entry.promised, 2) },
                    { name: TEXT.came, value: n(entry.plant.averagePrecision, 2) },
                    { name: TEXT.alarms, value: t(TEXT.alarmsValue, { tp: n(entry.plant.confusion.tp), all: n(entry.plant.confusion.tp + entry.plant.confusion.fn) }) },
                  ].map(({ name, value }) => (
                    <div key={t(name)}>
                      <dt className="text-[11px] text-ink-mute">{t(name)}</dt>
                      <dd className="font-mono text-ink">{value}</dd>
                    </div>
                  ))}
                </dl>
                <p className="mt-1.5 leading-snug text-ink-dim">{t(verdictOn(entry))}</p>
              </li>
            ))}
          </ol>
        </Section>
      </div>
    </BenchRoom>
  );
}
