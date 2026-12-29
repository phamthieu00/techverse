import { useMemo, useState } from 'react';
import { useT } from '@techverse/i18n';
import { cx } from '@techverse/ui';
import { LineChart, Pick, SERIES, Slider, Stat, StatRow } from '../../../bench';
import { useNumbers } from '../numbers';
import { useJob } from '../useJob';
import { AROUND, aroundFailures, bothSites, DAYS, labelCorrelations, overlapOf, PUMPS, splitRows, startColumnCheck, type Pipeline, type PumpModel } from './pipeline';
import { COLUMN_TEXT, TEXT } from './text';
import { PUMP_COLUMNS, type PumpColumn } from './world';

export function ReportTool({ model }: { model: PumpModel }) {
  const t = useT();
  const { n, percent } = useNumbers();
  const { accuracy, base, averagePrecision, confusion } = model.validation;
  return (
    <StatRow>
      <Stat label={t(TEXT.rowsRight)} value={percent(accuracy, 2)} />
      <Stat label={t(TEXT.never)} value={percent(1 - base, 2)} note={t(TEXT.neverNote)} />
      <Stat label={t(TEXT.ap)} value={n(averagePrecision, 2)} note={t(TEXT.apNote, { base: n(base, 2) })} />
      <Stat label={t(TEXT.caught)} value={n(confusion.tp + confusion.fn)} note={t(TEXT.caughtNote, { tp: n(confusion.tp), fn: n(confusion.fn), fp: n(confusion.fp) })} />
    </StatRow>
  );
}

/** What validation loses without a column, and how the column goes with the label. */
export function ColumnsTool({ model }: { model: PumpModel }) {
  const t = useT();
  const { n } = useNumbers();
  const [found, setFound] = useState<{ model: PumpModel; drops: number[] } | null>(null);
  const job = useMemo(() => startColumnCheck(model), [model]);
  useJob(job, { frames: 14, onResult: (drops) => setFound({ model, drops }) });
  const correlations = useMemo(() => labelCorrelations(model.pipeline), [model]);
  if (found?.model !== model) return <p className="text-xs text-ink-mute">{t(TEXT.checking)}</p>;
  const bar = (value: number, colour: string) => <span className="block h-2 rounded-r" style={{ width: `${Math.min(100, Math.max(0, 100 * value))}%`, background: colour }} />;
  return (
    <div>
      <ul className="mb-2 flex flex-col gap-1 text-[11px] text-ink-dim">
        {[TEXT.shuffled, TEXT.correlation].map((text, i) => (
          <li key={i} className="flex items-start gap-1.5">
            <span className="mt-1 h-2 w-4 flex-none rounded-sm" style={{ background: SERIES[i] }} />
            {t(text)}
          </li>
        ))}
      </ul>
      <ul className="flex flex-col gap-2">
        {model.pipeline.columns.map((name, c) => (
          <li key={name} className="grid grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)_3rem] items-center gap-2 text-[11px]">
            <span className="truncate font-mono text-ink-dim" title={name}>
              {name}
            </span>
            <span className="flex flex-col gap-0.5">
              {bar(found.drops[c], SERIES[0])}
              {bar(Math.abs(correlations[c]), SERIES[1])}
            </span>
            <span className="text-right font-mono leading-tight text-ink">
              <span className="block">{n(found.drops[c], 2)}</span>
              <span className="block text-ink-mute">{n(correlations[c], 2)}</span>
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function AroundTool({ pipeline }: { pipeline: Pipeline }) {
  const t = useT();
  const { n, exact } = useNumbers();
  const [column, setColumn] = useState<PumpColumn>('vibration');
  const points = useMemo(() => aroundFailures(column, pipeline.join), [column, pipeline.join]);
  const at = (day: number) => n(points[day - AROUND.from][1], 1);
  return (
    <div className="flex flex-col gap-3">
      <Pick label={t(TEXT.aroundPick)} value={column} options={PUMP_COLUMNS.map((name) => ({ value: name, label: name }))} onChange={setColumn} note={t(COLUMN_TEXT[column])} />
      <LineChart
        label={t(TEXT.aroundLabel, { column, far: at(AROUND.from), near: at(-1), after: at(1) })}
        lines={[{ id: column, name: column, color: SERIES[0], points }]}
        xLabel={t(TEXT.aroundX)}
        yLabel={column}
        formatY={(value) => exact(Number(value.toPrecision(3)))}
        marker={{ value: 0, label: t(TEXT.failure) }}
      />
      <p className="text-[11px] text-ink-mute">{t(TEXT.aroundText)}</p>
    </div>
  );
}

export function SplitTool({ pipeline }: { pipeline: Pipeline }) {
  const t = useT();
  const { n } = useNumbers();
  const overlap = useMemo(() => overlapOf(pipeline.split), [pipeline.split]);
  const range = ([from, to]: [number, number]) => t(TEXT.range, { from, to });
  return (
    <div className="flex flex-col gap-3">
      <table className="w-full max-w-md text-left text-xs">
        <thead className="text-ink-mute">
          <tr>
            <th />
            <th className="py-1 font-normal">{t(TEXT.trainPart)}</th>
            <th className="py-1 font-normal">{t(TEXT.validationPart)}</th>
          </tr>
        </thead>
        <tbody className="font-mono text-ink">
          <tr className="border-t border-line">
            <th className="py-1.5 pr-2 font-sans font-normal text-ink-dim">{t(TEXT.pumps)}</th>
            <td>{overlap.trainPumps}</td>
            <td>{overlap.validationPumps}</td>
          </tr>
          <tr className="border-t border-line">
            <th className="py-1.5 pr-2 font-sans font-normal text-ink-dim">{t(TEXT.days)}</th>
            <td>{range(overlap.trainDays)}</td>
            <td>{range(overlap.validationDays)}</td>
          </tr>
        </tbody>
      </table>
      <div className="grid gap-2 sm:grid-cols-2">
        <Stat label={t(TEXT.shared)} value={t(TEXT.sharedValue, { shared: overlap.sharedPumps, all: overlap.validationPumps })} />
        <Stat label={t(TEXT.neighbours)} value={t(TEXT.sharedValue, { shared: n(overlap.neighbours), all: n(overlap.validationRows) })} />
      </div>
    </div>
  );
}

const SHOWN = 14;

/** Rows of the training table as they are, for one pump. */
export function RecordsTool({ pipeline }: { pipeline: Pipeline }) {
  const t = useT();
  const { n } = useNumbers();
  const [pump, setPump] = useState(1);
  const { rows, tables } = bothSites().old;
  const parts = useMemo(() => {
    const { train, validation } = splitRows(bothSites().old, pipeline.split);
    return { train: new Set(train), validation: new Set(validation) };
  }, [pipeline.split]);
  const first = (pump - 1) * DAYS;
  const failure = rows.slice(first, first + DAYS).findIndex((row) => row.ahead === 0);
  const from = first + Math.min(DAYS - SHOWN, Math.max(0, failure - 9));
  const columns: PumpColumn[] = ['repair_minutes', 'days_since_repair', 'vibration'];
  const table = tables[pipeline.join];
  return (
    <div className="flex flex-col gap-3">
      <Slider label={t(TEXT.pump)} value={pump} min={1} max={PUMPS} step={1} onChange={setPump} />
      <div className="overflow-x-auto" tabIndex={0} role="region" aria-label={t(TEXT.pump)}>
        <table className="w-full whitespace-nowrap text-right font-mono text-[11px]">
          <thead className="text-ink-mute">
            <tr>
              <th className="px-2 py-1 text-left font-normal">{t(TEXT.day)}</th>
              <th className="px-2 py-1 text-left font-normal">{t(TEXT.part)}</th>
              <th className="px-2 py-1 text-left font-normal">{t(TEXT.label)}</th>
              {columns.map((name) => (
                <th key={name} className="px-2 py-1 font-normal">
                  {name}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {Array.from({ length: SHOWN }, (_, i) => from + i).map((row) => (
              <tr key={row} className={cx('border-t border-line/60', rows[row].ahead === 0 ? 'bg-warn/10 text-ink' : 'text-ink-dim')}>
                <td className="px-2 py-0.5 text-left">{rows[row].day + 1}</td>
                <td className="px-2 py-0.5 text-left">{parts.train.has(row) ? 'T' : parts.validation.has(row) ? 'V' : '-'}</td>
                <td className="px-2 py-0.5 text-left">{t(table.y[row] ? TEXT.yes : TEXT.no)}</td>
                {columns.map((name) => (
                  <td key={name} className="px-2 py-0.5">
                    {n(table.columns[PUMP_COLUMNS.indexOf(name)][row], name === 'vibration' ? 2 : 0)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="text-[11px] text-ink-mute">{t(failure < 0 ? TEXT.noFailure : TEXT.recordsText)}</p>
    </div>
  );
}
