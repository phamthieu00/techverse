import { useState } from 'react';
import type { UnitMeta } from '@techverse/domain-contracts';
import { plainText, useT } from '@techverse/i18n';
import {
  defaultLabConfig,
  labTransition,
  sanitizeLabConfig,
  type LabConfig,
  type LabDefinition,
  type LabDriverRegistry,
  type LabParam,
  type LabPhase,
  type LabRunResult,
  type LabTableRow,
  type LabValue,
} from '@techverse/lab-engine';
import { Badge, Button, Icon, IconButton, RichText, cx } from '@techverse/ui';
import { completeLab, configureLab, failScenario } from './bus';
import { useProgress } from './store';
import { TEXT } from './text';
import { TraceViewer } from './TraceViewer';

const FIELD = 'h-9 w-full rounded-lg border border-line bg-night-950/70 px-2.5 font-mono text-[12.5px] text-ink outline-none placeholder:text-ink-mute/70 focus:border-fiber/70';

const PHASE_TONE: Record<LabPhase, 'neutral' | 'accent' | 'good' | 'bad'> = {
  idle: 'neutral',
  ready: 'neutral',
  running: 'accent',
  succeeded: 'good',
  failed: 'bad',
};

interface ParamFieldProps {
  param: LabParam;
  value: LabValue | undefined;
  onChange: (value: LabValue) => void;
}

function TableField({ param, rows, onChange }: { param: Extract<LabParam, { kind: 'table' }>; rows: LabTableRow[]; onChange: (rows: LabTableRow[]) => void }) {
  const t = useT();
  const max = param.maxRows ?? 12;
  const setCell = (row: number, column: string, value: string) => onChange(rows.map((entry, index) => (index === row ? { ...entry, [column]: value } : entry)));
  const emptyRow = (): LabTableRow => Object.fromEntries(param.columns.map((column) => [column.id, column.options?.[0]?.value ?? '']));

  return (
    <div className="overflow-x-auto">
      <table className="w-full border-separate border-spacing-x-1 border-spacing-y-1">
        <thead>
          <tr>
            <th scope="col" className="w-5 text-left font-mono text-[10px] font-normal text-ink-mute">
              #
            </th>
            {param.columns.map((column) => (
              <th key={column.id} scope="col" className="text-left text-[11px] font-semibold text-ink-mute">
                <RichText text={t(column.label)} />
              </th>
            ))}
            <th className="w-8" />
          </tr>
        </thead>
        <tbody>
          {rows.map((row, index) => (
            <tr key={index}>
              <td className="font-mono text-[11px] text-ink-mute">{index + 1}</td>
              {param.columns.map((column) => (
                <td key={column.id} className="min-w-[84px]">
                  {column.options ? (
                    <select
                      className={FIELD}
                      aria-label={`${plainText(t(column.label))} ${index + 1}`}
                      value={row[column.id] ?? ''}
                      onChange={(event) => setCell(index, column.id, event.target.value)}
                    >
                      {column.options.map((option) => (
                        <option key={option.value} value={option.value}>
                          {plainText(t(option.label))}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <input
                      className={FIELD}
                      aria-label={`${plainText(t(column.label))} ${index + 1}`}
                      value={row[column.id] ?? ''}
                      placeholder={column.placeholder}
                      spellCheck={false}
                      autoComplete="off"
                      maxLength={120}
                      onChange={(event) => setCell(index, column.id, event.target.value)}
                    />
                  )}
                </td>
              ))}
              <td>
                <IconButton icon="trash" size="sm" label={t(TEXT.removeRow, { n: index + 1 })} onClick={() => onChange(rows.filter((_, entry) => entry !== index))} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <Button size="sm" variant="ghost" icon="plus" className="mt-1" disabled={rows.length >= max} onClick={() => onChange([...rows, emptyRow()])}>
        {t(TEXT.addRow)}
      </Button>
    </div>
  );
}

function ParamField({ param, value, onChange }: ParamFieldProps) {
  const t = useT();
  // Inline code is rendered where it is seen, and spoken as plain words where it is not.
  const label = plainText(t(param.label));
  const visibleLabel = <RichText text={t(param.label)} />;
  let control;
  switch (param.kind) {
    case 'toggle': {
      const on = value === true;
      control = (
        <button
          type="button"
          role="switch"
          aria-checked={on}
          aria-label={label}
          onClick={() => onChange(!on)}
          className={cx('relative h-6 w-11 flex-none rounded-full border transition-colors', on ? 'border-fiber/70 bg-fiber/30' : 'border-line bg-night-950/70')}
        >
          <span className={cx('absolute top-0.5 h-[18px] w-[18px] rounded-full transition-[left,background-color]', on ? 'left-[22px] bg-fiber' : 'left-0.5 bg-ink-mute')} />
        </button>
      );
      return (
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="text-[13px] font-semibold text-ink">{visibleLabel}</div>
            {param.help && <p className="mt-0.5 text-xs leading-relaxed text-ink-mute"><RichText text={t(param.help)} /></p>}
          </div>
          <span className="flex items-center gap-2 text-xs text-ink-mute">
            {t(on ? TEXT.on : TEXT.off)}
            {control}
          </span>
        </div>
      );
    }
    case 'select':
      control = (
        <select className={FIELD} aria-label={label} value={typeof value === 'string' ? value : param.default} onChange={(event) => onChange(event.target.value)}>
          {param.options.map((option) => (
            <option key={option.value} value={option.value}>
              {plainText(t(option.label))}
            </option>
          ))}
        </select>
      );
      break;
    case 'number': {
      const current = typeof value === 'number' ? value : param.default;
      control = (
        <div className="flex items-center gap-3">
          <input
            type="range"
            className="min-w-0 flex-1 accent-[#4fd1ff]"
            aria-label={label}
            min={param.min}
            max={param.max}
            step={param.step ?? 1}
            value={current}
            onChange={(event) => onChange(Number(event.target.value))}
          />
          <output className="w-20 text-right font-mono text-[12.5px] text-ink">
            {current}
            {param.unit ? ` ${param.unit}` : ''}
          </output>
        </div>
      );
      break;
    }
    case 'text':
      control = (
        <input
          className={FIELD}
          aria-label={label}
          value={typeof value === 'string' ? value : param.default}
          placeholder={param.placeholder}
          spellCheck={false}
          autoComplete="off"
          maxLength={200}
          onChange={(event) => onChange(event.target.value)}
        />
      );
      break;
    case 'table':
      control = <TableField param={param} rows={Array.isArray(value) ? value : param.default} onChange={onChange} />;
      break;
  }
  return (
    <div>
      <div className="mb-1 text-[13px] font-semibold text-ink">{visibleLabel}</div>
      {control}
      {param.help && <p className="mt-1 text-xs leading-relaxed text-ink-mute"><RichText text={t(param.help)} /></p>}
    </div>
  );
}

export interface LabViewProps {
  unit: UnitMeta;
  lab: LabDefinition;
  drivers: LabDriverRegistry;
  reducedMotion: boolean;
}

/**
 * Lab mode. The parameter form is generated from the lab's schema and the run
 * goes through whichever driver the lab names, so the same screen serves a
 * browser simulation today and a container or cluster runner later.
 */
export function LabView({ unit, lab, drivers, reducedMotion }: LabViewProps) {
  const t = useT();
  const [config, setConfig] = useState<LabConfig>(() => sanitizeLabConfig(lab, useProgress.getState().labConfigs[unit.id]));
  const [phase, setPhase] = useState<LabPhase>('idle');
  const [run, setRun] = useState<{ id: number; result: LabRunResult } | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [attempts, setAttempts] = useState(0);

  const driver = drivers.get(lab.driver);
  const settled = phase === 'succeeded' || phase === 'failed';

  const change = (id: string, value: LabValue) => {
    setConfig((current) => ({ ...current, [id]: value }));
    setPhase((current) => labTransition(current, { type: 'configure' }));
  };

  const finish = (result: LabRunResult, attempt: number) => {
    if (phase !== 'running') return;
    setPhase(labTransition('running', { type: 'finish', passed: result.passed }));
    if (result.passed) completeLab(unit.id, attempt);
    else failScenario(unit.id, 'lab', `checks:${result.checks.filter((check) => !check.passed).map((check) => check.id).join(',')}`);
  };

  const start = async () => {
    if (!driver || phase === 'running') return;
    const attempt = attempts + 1;
    setAttempts(attempt);
    setFailure(null);
    setPhase((current) => labTransition(current, { type: 'run' }));
    // The configuration that was actually run is the one worth remembering.
    configureLab(unit.id, config);
    try {
      const result = await driver.run(lab, config);
      setRun({ id: attempt, result });
    } catch (error) {
      setRun(null);
      setFailure(error instanceof Error ? error.message : String(error));
      setPhase(labTransition('running', { type: 'finish', passed: false }));
      failScenario(unit.id, 'lab', 'simulation-error');
    }
  };

  const reset = () => {
    const defaults = defaultLabConfig(lab);
    setConfig(defaults);
    setRun(null);
    setFailure(null);
    setPhase((current) => labTransition(current, { type: 'reset' }));
    configureLab(unit.id, defaults);
  };

  return (
    <div className="grid gap-4 xl:grid-cols-[360px_minmax(0,1fr)]">
      <div className="flex min-w-0 flex-col gap-3">
        <section className="rounded-2xl border border-line bg-night-900/70 p-4">
          <h3 className="flex items-center gap-2 font-display text-sm font-semibold text-ink">
            <Icon name="target" size={16} className="text-fiber" />
            {t(TEXT.goal)}
          </h3>
          <p className="mt-1.5 text-sm leading-relaxed text-ink">
            <RichText text={t(lab.goal)} />
          </p>
          <p className="mt-2 text-[13px] leading-relaxed text-ink-dim">
            <RichText text={t(lab.brief)} />
          </p>
        </section>

        <section className="rounded-2xl border border-line bg-night-900/70 p-4">
          <div className="flex items-center gap-2">
            <h3 className="flex items-center gap-2 font-display text-sm font-semibold text-ink">
              <Icon name="settings" size={16} className="text-fiber" />
              {t(TEXT.configuration)}
            </h3>
            <Badge tone={PHASE_TONE[phase]} className="ml-auto">
              {t(TEXT.phase[phase])}
            </Badge>
          </div>
          {/* A fieldset is never narrower than its content by default, which would stop wide tables from scrolling. */}
          <fieldset className="mt-3 flex min-w-0 flex-col gap-4" disabled={phase === 'running'}>
            {lab.params.map((param) => (
              <ParamField key={param.id} param={param} value={config[param.id]} onChange={(value) => change(param.id, value)} />
            ))}
          </fieldset>
          <div className="mt-4 flex flex-wrap gap-2">
            <Button variant="primary" icon="play" disabled={!driver || phase === 'running'} onClick={() => void start()}>
              {t(run || failure ? TEXT.rerun : TEXT.run)}
            </Button>
            <Button icon="restart" disabled={phase === 'running'} onClick={reset}>
              {t(TEXT.reset)}
            </Button>
          </div>
          {!driver && <p className="mt-3 text-[13px] leading-relaxed text-warn">{t(TEXT.driverMissing, { driver: lab.driver })}</p>}
        </section>

        <section className="rounded-2xl border border-line bg-night-900/70 p-4" aria-live="polite">
          <h3 className="flex items-center gap-2 font-display text-sm font-semibold text-ink">
            <Icon name="list" size={16} className="text-fiber" />
            {t(TEXT.expected)}
          </h3>
          {run ? (
            <>
              <ul className="mt-2.5 space-y-2">
                {run.result.checks.map((check) => (
                  <li key={check.id} className="flex items-start gap-2.5 text-[13px] leading-relaxed">
                    <span
                      className={cx(
                        'mt-0.5 grid h-[18px] w-[18px] flex-none place-items-center rounded-full border',
                        !settled ? 'border-line text-transparent' : check.passed ? 'border-good/60 bg-good/15 text-good' : 'border-bad/60 bg-bad/15 text-bad',
                      )}
                    >
                      <Icon name={check.passed ? 'check' : 'close'} size={12} />
                    </span>
                    <span className="min-w-0">
                      <span className={settled ? 'text-ink' : 'text-ink-dim'}><RichText text={t(check.label)} /></span>
                      {settled && check.detail && <span className="mt-0.5 block text-xs text-ink-mute"><RichText text={t(check.detail)} /></span>}
                    </span>
                  </li>
                ))}
              </ul>
              {settled ? (
                <p className={cx('mt-3 text-[13px] font-semibold', phase === 'succeeded' ? 'text-good' : 'text-warn')}>{t(phase === 'succeeded' ? TEXT.labPassed : TEXT.labFailed)}</p>
              ) : (
                <div className="mt-3 flex flex-wrap items-center gap-2 text-xs text-ink-mute">
                  <span>{t(TEXT.expectedPending)}</span>
                  <Button size="sm" variant="ghost" icon="next" onClick={() => finish(run.result, run.id)}>
                    {t(TEXT.skip)}
                  </Button>
                </div>
              )}
            </>
          ) : (
            <p className="mt-2 text-[13px] leading-relaxed text-ink-mute">{failure ? t(TEXT.labError, { message: failure }) : t(TEXT.labIdle)}</p>
          )}
        </section>
      </div>

      <div className="min-w-0">
        {run ? (
          <TraceViewer
            key={run.id}
            trace={run.result.trace}
            unitId={unit.id}
            scenarioId={`run-${run.id}`}
            autoPlay
            reducedMotion={reducedMotion}
            onFinish={() => finish(run.result, run.id)}
          />
        ) : (
          <div className="grid h-full min-h-[320px] place-items-center rounded-2xl border border-dashed border-line bg-night-900/40 p-8 text-center">
            <div className="max-w-[360px]">
              <Icon name="flask" size={30} className="mx-auto text-ink-mute" />
              <p className="mt-3 text-sm leading-relaxed text-ink-mute">{failure ? t(TEXT.labError, { message: failure }) : t(TEXT.labIdle)}</p>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
