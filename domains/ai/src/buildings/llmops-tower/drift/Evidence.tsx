import { useState } from 'react';
import { L, useT, type LocalizedText } from '@techverse/i18n';
import { cx, Segmented } from '@techverse/ui';
import { LineChart, Pick, Section, SERIES } from '../../../bench';
import { num, say } from '../../../text';
import { brief, percent } from '../figures';
import { psiParts } from '../math';
import { bySource, histogram, SIGNALS, type SignalId } from './signals';
import { brokenIn, liveModel, yardstick, type Watch } from './watch';
import { REFERENCE_NAME, SIGNAL_NAME } from './words';
import { FEATURE_UNIT, LABEL_DELAY, WEEKS } from './world';

const TEXT = {
  histogram: L('One column, looked at closely', 'Nhìn kỹ một cột dữ liệu'),
  column: L('Column', 'Cột'),
  none: L('No week has finished yet.', 'Chưa có tuần nào kết thúc.'),
  week: L('Week {n}', 'Tuần {n}'),
  picture: L(
    '{name}, week {week} against {reference}. PSI {psi}. The bin {bin} adds most of it: {expected} expected, {actual} found.',
    '{name}, tuần {week} so với {reference}. PSI {psi}. Khoảng {bin} góp nhiều nhất: kỳ vọng {expected}, thực tế {actual}.',
  ),
  upTo: L('up to {n}', 'tới {n}'),
  over: L('over {n}', 'trên {n}'),
  between: L('{a} to {b}', '{a} tới {b}'),
  chance: L('chance of fraud, in %', 'xác suất gian lận, tính bằng %'),
  source: L('Source', 'Nguồn'),
  web: L('Web shop', 'Web'),
  app: L('App', 'Ứng dụng'),
  orders: L('Orders', 'Đơn'),
  median: L('Median', 'Trung vị'),
  zeros: L('Exactly 0', 'Đúng bằng 0'),
  time: L('Week by week', 'Từng tuần'),
  psiTab: L('PSI', 'PSI'),
  caughtTab: L('Caught', 'Bắt được'),
  costTab: L('Cost', 'Chi phí'),
  weeks: L('week', 'tuần'),
  psiLine: L('PSI against {reference}', 'PSI so với {reference}'),
  caughtLine: L('% of frauds caught', '% gian lận bắt được'),
  costLine: L('thousand dollars per week', 'nghìn đô la mỗi tuần'),
  paid: L('What the shop paid', 'Cửa hàng đã trả'),
  best: L('With perfect knowledge of the odds', 'Nếu biết chính xác xác suất'),
  limit: L('limit', 'ngưỡng'),
  late: L('Weeks appear here three weeks later, when all their frauds are reported.', 'Mỗi tuần hiện ra ở đây muộn ba tuần, khi mọi gian lận của nó đã được báo.'),
  chart: L('{name}, weeks 1 to {week}. Latest value: {value}.', '{name}, tuần 1 tới {week}. Giá trị mới nhất: {value}.'),
};

const SIGNAL_COLOR = Object.fromEntries(SIGNALS.map((signal, i) => [signal, SERIES[i]])) as Record<SignalId, string>;
const NOW = SERIES[1];
const THEN = SERIES[0];

/** Short enough for the ends of ten narrow bins. The score is a chance, so it reads better in percent. */
function short(signal: SignalId, raw: number): LocalizedText {
  const value = signal === 'score' ? raw * 100 : raw;
  if (value >= 1_000) return say('{n}k', '{n}k', { n: brief(value / 1_000) });
  return brief(value, value < 10 ? 1 : 0);
}

const share = (value: number) => percent(value, value < 0.1 && value > 0 ? 1 : 0);

/** The newest week beside its reference, bin by bin, and the same column split by source. */
export function ColumnView({ watch, signal, onSignal, still }: { watch: Watch; signal: SignalId; onSignal: (signal: SignalId) => void; still: boolean }) {
  const t = useT();
  const { week, monitors } = watch;
  const picker = <Pick label={t(TEXT.column)} value={signal} options={SIGNALS.map((entry) => ({ value: entry, label: t(SIGNAL_NAME[entry]) }))} onChange={onSignal} />;
  if (week === 0) {
    return (
      <Section title={t(TEXT.histogram)}>
        {picker}
        <p className="mt-2 text-xs text-ink-mute">{t(TEXT.none)}</p>
      </Section>
    );
  }
  const model = liveModel(watch);
  const broken = brokenIn(watch);
  const { edges, expected, actual } = histogram(week, signal, monitors.reference, model, broken);
  const parts = psiParts(expected, actual);
  const total = parts.reduce((sum, part) => sum + part, 0);
  const worst = parts.indexOf(Math.max(...parts));
  const top = Math.max(...expected, ...actual);
  const flag = signal === 'device';
  const edge = (bin: number) => t(short(signal, edges[bin]));
  const nameOf = (bin: number) => {
    if (flag) return String(bin);
    if (bin === 0) return t(TEXT.upTo, { n: edge(0) });
    if (bin === edges.length) return t(TEXT.over, { n: edge(bin - 1) });
    return t(TEXT.between, { a: edge(bin - 1), b: edge(bin) });
  };
  const reference = t(REFERENCE_NAME[monitors.reference]).toLowerCase();
  const summary = t(TEXT.picture, { name: t(SIGNAL_NAME[signal]), week, reference, psi: t(num(total, total < 0.1 ? 3 : 2)), bin: nameOf(worst), expected: t(share(expected[worst])), actual: t(share(actual[worst])) });

  return (
    <Section title={t(TEXT.histogram)}>
      {picker}
      <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-ink-dim">
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-sm border" style={{ borderColor: THEN, background: `${THEN}40` }} />
          {t(REFERENCE_NAME[monitors.reference])}
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-sm" style={{ background: NOW }} />
          {t(TEXT.week, { n: week })}
        </span>
      </div>
      <div role="img" aria-label={summary} className="mt-1">
        <div className="flex h-36 items-end gap-1 border-b border-line">
          {expected.map((before, bin) => (
            <div key={bin} className="flex h-full min-w-0 flex-1 items-end justify-center gap-px">
              {[before, actual[bin]].map((value, side) => (
                <div
                  key={side}
                  className={cx('w-1/2 max-w-7 rounded-t-sm', side === 0 && 'border border-b-0', !still && 'transition-[height] duration-300')}
                  style={{ height: `${(value / top) * 100}%`, background: side === 0 ? `${THEN}40` : NOW, borderColor: THEN }}
                />
              ))}
            </div>
          ))}
        </div>
        <div className="relative mt-1 h-4 font-mono text-[10px] text-ink-mute" aria-hidden="true">
          {flag
            ? ['0', '1'].map((value, i) => (
                <span key={value} className="absolute -translate-x-1/2" style={{ left: `${25 + i * 50}%` }}>
                  {value}
                </span>
              ))
            : edges.map((end, i) => (
                <span key={end} className="absolute -translate-x-1/2" style={{ left: `${((i + 1) / (edges.length + 1)) * 100}%` }}>
                  {edge(i)}
                </span>
              ))}
        </div>
      </div>
      <p className="text-center text-[11px] text-ink-mute">{t(signal === 'score' ? TEXT.chance : FEATURE_UNIT[signal])}</p>
      <p className="mt-1 text-xs leading-relaxed text-ink-dim">{summary}</p>
      <SourceTable watch={watch} signal={signal} />
    </Section>
  );
}

function SourceTable({ watch, signal }: { watch: Watch; signal: SignalId }) {
  const t = useT();
  const rows = bySource(watch.week, signal, liveModel(watch), brokenIn(watch)(watch.week));
  return (
    <table className="mt-3 w-full text-left text-xs">
      <thead className="text-[11px] text-ink-mute">
        <tr>
          <th scope="col" className="py-1 pr-2 font-normal">{t(TEXT.source)}</th>
          <th scope="col" className="py-1 pr-2 text-right font-normal">{t(TEXT.orders)}</th>
          <th scope="col" className="py-1 pr-2 text-right font-normal">{t(TEXT.median)}</th>
          <th scope="col" className="py-1 text-right font-normal">{t(TEXT.zeros)}</th>
        </tr>
      </thead>
      <tbody className="font-mono">
        {rows.map((row) => (
          <tr key={String(row.app)} className="border-t border-line/60">
            <th scope="row" className="py-1 pr-2 font-sans font-normal text-ink-dim">{t(row.app ? TEXT.app : TEXT.web)}</th>
            <td className="py-1 pr-2 text-right text-ink-dim">{t(num(row.orders))}</td>
            <td className="py-1 pr-2 text-right text-ink">{t(short(signal, row.median))}</td>
            <td className="py-1 text-right text-ink">{t(share(row.zeros))}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

type Tab = 'psi' | 'caught' | 'cost';

export function WeekChart({ watch }: { watch: Watch }) {
  const t = useT();
  const [tab, setTab] = useState<Tab>('psi');
  const { rows, monitors, week } = watch;
  const x = [1, WEEKS] as const;
  const latest = (value: number | undefined, text: (value: number) => string) => (value === undefined ? '–' : text(value));
  const thousands = (value: number) => t(brief(value / 1_000));

  let chart;
  if (tab === 'psi') {
    const name = t(TEXT.psiLine, { reference: t(REFERENCE_NAME[monitors.reference]).toLowerCase() });
    const shifts = rows.map((row) => row.shift[monitors.reference]);
    const top = Math.max(monitors.psi * 1.4, ...shifts.flatMap((shift) => Object.values(shift)));
    chart = (
      <LineChart
        label={t(TEXT.chart, { name, week, value: latest(shifts.at(-1) && Math.max(...Object.values(shifts.at(-1)!)), (value) => t(num(value, 2))) })}
        lines={SIGNALS.map((signal) => ({ id: signal, name: t(SIGNAL_NAME[signal]), color: SIGNAL_COLOR[signal], points: rows.map((row) => [row.week, row.shift[monitors.reference][signal]] as const) }))}
        xLabel={t(TEXT.weeks)}
        yLabel={name}
        x={x}
        y={[0, top]}
        formatY={(value) => t(num(value, 2))}
        target={{ value: monitors.psi, label: `${t(TEXT.limit)} ${t(num(monitors.psi, 2))}` }}
      />
    );
  } else if (tab === 'caught') {
    const settled = rows.filter((row) => row.week <= week - LABEL_DELAY);
    const name = t(TEXT.caughtLine);
    const floor = yardstick(liveModel(watch), brokenIn(watch)) * 100 - monitors.drop;
    chart = (
      <>
        <LineChart
          label={t(TEXT.chart, { name, week: settled.length, value: latest(settled.at(-1)?.result.caught, (value) => t(percent(value))) })}
          lines={[{ id: 'caught', name, color: SERIES[0], points: settled.map((row) => [row.week, row.result.caught * 100] as const) }]}
          xLabel={t(TEXT.weeks)}
          yLabel={name}
          x={x}
          y={[0, 100]}
          formatY={(value) => t(brief(value))}
          target={monitors.drop > 0 ? { value: floor, label: `${t(TEXT.limit)} ${t(num(floor))}%` } : undefined}
        />
        <p className="mt-1 text-[11px] text-ink-mute">{t(TEXT.late)}</p>
      </>
    );
  } else {
    const name = t(TEXT.costLine);
    chart = (
      <LineChart
        label={t(TEXT.chart, { name, week, value: latest(rows.at(-1)?.result.cost, thousands) })}
        lines={[
          { id: 'paid', name: t(TEXT.paid), color: SERIES[0], points: rows.map((row) => [row.week, row.result.cost] as const) },
          // Nobody in the shop could draw this line, so it comes only when the half year is over.
          ...(week >= WEEKS ? [{ id: 'best', name: t(TEXT.best), color: SERIES[3], dashed: true, points: rows.map((row) => [row.week, row.best] as const) }] : []),
        ]}
        xLabel={t(TEXT.weeks)}
        yLabel={name}
        x={x}
        y={[0, Math.max(15_000, ...rows.map((row) => row.result.cost))]}
        formatY={thousands}
      />
    );
  }
  return (
    <Section
      title={t(TEXT.time)}
      aside={
        <Segmented
          size="sm"
          label={t(TEXT.time)}
          value={tab}
          options={[
            { value: 'psi', label: t(TEXT.psiTab) },
            { value: 'caught', label: t(TEXT.caughtTab) },
            { value: 'cost', label: t(TEXT.costTab) },
          ]}
          onChange={setTab}
        />
      }
    >
      {chart}
    </Section>
  );
}
