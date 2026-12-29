import { useMemo, useState } from 'react';
import { useT } from '@techverse/i18n';
import { Button, cx, Icon } from '@techverse/ui';
import { Section, SERIES, Slider, type Desk } from '../../../bench';
import { CUSTOMER_COLUMNS, type CustomerColumn } from '../engine/customers';
import { useNumbers } from '../numbers';
import { useJob } from '../useJob';
import { CUSTOMERS, TEST_ROWS } from './data';
import { LEVELS, startShuffling, type Fit } from './fit';
import { bestOpened, currentScores, modelKey, newTestSet, openTest, SHARES, type BenchState } from './task';
import { COLUMN_TEXT, MODEL_TEXT, TEXT } from './text';

/** The columns with their dictionary: what each one means and where its value comes from. */
export function ColumnList({ columns, onChange }: { columns: readonly CustomerColumn[]; onChange: (columns: CustomerColumn[]) => void }) {
  const t = useT();
  const last = columns.length <= 2;
  return (
    <Section title={t(TEXT.columns)} aside={<span className="text-xs text-ink-mute">{t(TEXT.columnsAside, { n: columns.length })}</span>}>
      <ul className="grid gap-1.5 sm:grid-cols-2">
        {CUSTOMER_COLUMNS.map((name) => {
          const chosen = columns.includes(name);
          return (
            <li key={name}>
              <label className={cx('flex h-full cursor-pointer items-start gap-2 rounded-xl border px-3 py-2', chosen ? 'border-fiber/40 bg-fiber/5' : 'border-line bg-night-950/40')}>
                <input
                  type="checkbox"
                  checked={chosen}
                  disabled={chosen && last}
                  onChange={() => onChange(CUSTOMER_COLUMNS.filter((other) => (other === name ? !chosen : columns.includes(other))))}
                  className="mt-0.5 h-4 w-4 flex-none accent-fiber"
                />
                <span className="min-w-0">
                  <span className="block break-all font-mono text-xs text-ink">{name}</span>
                  <span className="block text-xs text-ink-dim">{t(COLUMN_TEXT[name].means)}</span>
                  <span className="block text-[11px] text-ink-mute">{t(TEXT.source, { from: t(COLUMN_TEXT[name].from) })}</span>
                </span>
              </label>
            </li>
          );
        })}
      </ul>
      {last && <p className="mt-1.5 text-[11px] text-ink-mute">{t(TEXT.atLeastTwo)}</p>}
    </Section>
  );
}

/** One bar for all 2,000 rows. The test part never moves. */
export function RowSplit({ share, onChange }: { share: number; onChange: (share: number) => void }) {
  const t = useT();
  const { n } = useNumbers();
  const open = CUSTOMERS - TEST_ROWS;
  const train = Math.round((open * share) / 100);
  const parts = [
    { id: 'train', name: t(TEXT.train), rows: train, style: { background: SERIES[0] } },
    { id: 'validation', name: t(TEXT.validation), rows: open - train, style: { background: SERIES[1] } },
    { id: 'test', name: `${t(TEXT.test)} (${t(TEXT.sealed)})`, rows: TEST_ROWS, style: { background: 'repeating-linear-gradient(45deg, #39407c 0 6px, #262d66 6px 12px)' } },
  ];
  return (
    <Section title={t(TEXT.rows)}>
      <div className="flex h-5 gap-0.5 overflow-hidden rounded-lg" aria-hidden="true">
        {parts.map((part) => (
          <span key={part.id} className="transition-[width] motion-reduce:transition-none" style={{ ...part.style, width: `${(100 * part.rows) / CUSTOMERS}%` }} />
        ))}
      </div>
      <ul className="mb-3 mt-1.5 flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-ink-dim">
        {parts.map((part) => (
          <li key={part.id} className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-sm" style={part.style} />
            {part.name}: <span className="font-mono text-ink">{n(part.rows)}</span>
          </li>
        ))}
      </ul>
      <Slider label={t(TEXT.share)} value={share} min={SHARES.from} max={SHARES.to} step={SHARES.step} format={(value) => `${value}%`} onChange={onChange} />
    </Section>
  );
}

/** Two opinions on every column: what validation loses without it, and how much the trees used it on their own rows. */
export function Worth({ fit, level }: { fit: Fit | null; level: number }) {
  const t = useT();
  const { n, percent } = useNumbers();
  const [found, setFound] = useState<{ fit: Fit; drops: number[][] } | null>(null);
  const job = useMemo(() => (fit ? startShuffling(fit) : null), [fit]);
  useJob(job, { frames: 24, onResult: (drops) => fit && setFound({ fit, drops }) });
  const drops = fit && found?.fit === fit ? found.drops : null;
  const gains = fit?.gains(level) ?? null;
  const most = Math.max(0.02, ...(drops ?? []).map((list) => list[level]));
  const mostGain = Math.max(0.01, ...(gains ?? []));
  const bar = (value: number, top: number, colour: string) => <span className="block h-2 rounded-r" style={{ width: `${Math.max(0, Math.min(100, (100 * value) / top))}%`, background: colour }} />;
  return (
    <Section title={t(TEXT.worth)}>
      <ul className="mb-2 flex flex-col gap-1 text-[11px] leading-snug text-ink-dim">
        {[TEXT.shuffled, ...(gains || !fit ? [TEXT.gained] : [])].map((text, i) => (
          <li key={i} className="flex items-start gap-1.5">
            <span className="mt-1 h-2 w-4 flex-none rounded-sm" style={{ background: SERIES[i + 2] }} />
            {t(text)}
          </li>
        ))}
        {fit && !gains && <li className="text-ink-mute">{t(TEXT.gainOnlyTrees)}</li>}
      </ul>
      {drops && fit ? (
        <ul className="flex flex-col gap-2">
          {fit.setup.columns.map((name, c) => (
            <li key={name} className="grid grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)_3.2rem] items-center gap-2 text-[11px]">
              <span className="truncate font-mono text-ink-dim" title={name}>
                {name}
              </span>
              <span className="flex flex-col gap-0.5">
                {bar(drops[c][level], most, SERIES[2])}
                {gains && bar(gains[c], mostGain, SERIES[3])}
              </span>
              <span className="text-right font-mono leading-tight text-ink">
                <span className="block">{n(drops[c][level], 3)}</span>
                {gains && <span className="block text-ink-mute">{percent(gains[c])}</span>}
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-xs text-ink-mute">{t(TEXT.shuffling)}</p>
      )}
    </Section>
  );
}

/** The sealed rows, and an honest record of how often they were opened. */
export function TestEnvelope({ desk }: { desk: Desk<BenchState> }) {
  const t = useT();
  const { n, exact } = useNumbers();
  const { state, act, run } = desk;
  const best = bestOpened(state);
  const current = modelKey(state);
  const known = state.opened.some((entry) => entry.key === current);
  return (
    <Section title={t(TEXT.envelope)} className="rounded-2xl border border-line bg-night-950/40 p-3">
      <p className="mb-3 text-xs leading-snug text-ink-dim">{t(TEXT.envelopeText)}</p>
      <Button size="sm" variant="primary" icon="lock" disabled={currentScores(state) === null || known} onClick={() => act(openTest)}>
        {t(TEXT.open)}
      </Button>
      <div aria-live="polite">
        {state.opened.length > 0 && (
          <>
            <h4 className="mb-1 mt-3 text-xs text-ink-mute">{t(TEXT.opened)}</h4>
            <ol className="flex flex-col gap-1">
              {state.opened.map((entry) => (
                <li key={entry.key} className={cx('rounded-lg border px-3 py-1.5 text-xs', entry.key === current ? 'border-fiber/50' : 'border-line')}>
                  <span className="flex flex-wrap items-baseline justify-between gap-x-3">
                    <span className="text-ink-dim">{t(TEXT.openedRow, { model: t(MODEL_TEXT[entry.model].name), level: exact(LEVELS[entry.model][entry.level]) })}</span>
                    <span className="font-mono text-ink">{n(entry.test.value, 3)}</span>
                  </span>
                  {run.finished && state.opened.length === 1 && <span className="block text-ink-mute">{t(TEXT.later, { later: n(entry.later.value, 3) })}</span>}
                </li>
              ))}
            </ol>
          </>
        )}
        {best && (
          <p className="mt-2 flex items-start gap-2 rounded-lg border border-warn/40 bg-warn/10 px-3 py-2 text-xs leading-snug text-ink">
            <Icon name="warn" size={15} className="mt-0.5 flex-none text-warn" />
            {t(TEXT.peeked, { n: state.opened.length, test: n(best.test.value, 3), later: n(best.later.value, 3) })}
          </p>
        )}
      </div>
      {state.opened.length > 0 && !run.finished && (
        <div className="mt-3">
          <Button size="sm" icon="restart" onClick={() => act(newTestSet)}>
            {t(TEXT.fresh)}
          </Button>
          <p className="mt-1 text-[11px] leading-snug text-ink-mute">{t(TEXT.freshNote)}</p>
        </div>
      )}
    </Section>
  );
}
