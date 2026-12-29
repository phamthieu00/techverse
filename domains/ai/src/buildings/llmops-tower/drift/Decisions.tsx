import { useState } from 'react';
import { L, useT } from '@techverse/i18n';
import { Button, cx, Icon } from '@techverse/ui';
import { Check, Pick, Section, Slider } from '../../../bench';
import { num } from '../../../text';
import { dollars, percent } from '../figures';
import { knownFrauds } from './model';
import { REFERENCES } from './signals';
import { LIMITS, RANGE } from './task';
import { balance, brokenIn, trainingSpan, yardstick, type Decision, type LogEntry, type Monitors, type RingId, type Watch } from './watch';
import { CALENDAR, DECISION_NAME, DECISION_SHORT, REFERENCE_NAME, REFERENCE_NOTE, RING_NAME, TRUTH } from './words';
import { FEATURE_NAME, FEATURES, LABEL_DELAY, ORDERS, WEEKS } from './world';

const TEXT = {
  monitors: L('Monitors', 'Bộ giám sát'),
  threshold: L('Ring when a PSI is above', 'Reo khi PSI vượt'),
  reference: L('Compared with', 'So với'),
  drop: L('Ring when fewer frauds are caught', 'Reo khi bắt được ít gian lận hơn'),
  points: L('{n} points', '{n} điểm %'),
  off: L('off', 'tắt'),
  dropNote: L('Against the training weeks. Known three weeks late.', 'So với các tuần huấn luyện. Biết muộn ba tuần.'),
  rings: L('Week {n}: time has stopped, because something rings', 'Tuần {n}: thời gian dừng lại vì có chuông'),
  quiet: L('Nothing rings. You can still step in.', 'Không có chuông nào. Bạn vẫn có thể can thiệp.'),
  psiRing: L('PSI {n}, limit {limit}', 'PSI {n}, ngưỡng {limit}'),
  outcomeRing: L('{n} points fewer in week {week}, limit {limit}', 'ít hơn {n} điểm % ở tuần {week}, ngưỡng {limit}'),
  decide: L('Your decision', 'Quyết định của bạn'),
  lastWeeks: L('Weeks of data', 'Số tuần dữ liệu'),
  complete: L('Leave out the weeks whose frauds are not all reported', 'Bỏ các tuần mà gian lận chưa được báo hết'),
  span: L('Weeks {from} to {to}: {orders} orders with {frauds} known frauds.', 'Tuần {from} tới {to}: {orders} đơn, có {frauds} vụ gian lận đã biết.'),
  incomplete: L('Reports are still coming in for {n} of these weeks.', 'Còn {n} tuần trong số này vẫn đang nhận báo cáo.'),
  before: L('Weeks up to 0 lie before your time.', 'Tuần 0 trở về trước là thời gian trước khi bạn nhận việc.'),
  models: L('Models', 'Các mô hình'),
  model: L('Model', 'Mô hình'),
  trained: L('Trained on weeks', 'Học từ tuần'),
  caught: L('Caught in training', 'Bắt được khi huấn luyện'),
  weights: L('Weights', 'Trọng số'),
  live: L('in service', 'đang chạy'),
  calendar: L('What the shop knows', 'Điều cửa hàng biết'),
  nothing: L('Nothing special so far.', 'Tới giờ chưa có gì đặc biệt.'),
  week: L('Week {n}', 'Tuần {n}'),
  weeks: L('Weeks {a} to {b}', 'Tuần {a} tới {b}'),
  fromWeek: L('From week {n}', 'Từ tuần {n}'),
  log: L('What you did', 'Những việc bạn đã làm'),
  found: L('A field was missing. Repaired from week {n} on.', 'Có một trường bị thiếu. Đã sửa từ tuần {n}.'),
  clean: L('The data team found nothing wrong.', 'Đội dữ liệu không thấy gì sai.'),
  unprompted: L('without an alarm', 'không có chuông'),
  needless: L('nothing was wrong', 'không có gì sai'),
  justified: L('something was wrong', 'có vấn đề thật'),
  report: L('What was really going on', 'Điều thật sự đã xảy ra'),
  reportCost: L(
    'You paid {total}, of which {work} was work. With perfect knowledge of the odds and no work at all it would have been {best}.',
    'Bạn trả {total}, trong đó {work} là công sức. Nếu biết chính xác xác suất và không tốn công nào thì sẽ là {best}.',
  ),
  reportRest: L(
    'Alarms while nothing was wrong: {needless} (at most {maxNeedless}). Weeks with the broken input: {broken} (at most {maxBroken}). Caught in the last 3 weeks: {caught} (at least {minCaught}).',
    'Chuông khi không có gì sai: {needless} (tối đa {maxNeedless}). Số tuần có đầu vào bị hỏng: {broken} (tối đa {maxBroken}). Bắt được trong 3 tuần cuối: {caught} (ít nhất {minCaught}).',
  ),
};

export function MonitorPanel({ monitors, onChange }: { monitors: Monitors; onChange: (change: Partial<Monitors>) => void }) {
  const t = useT();
  return (
    <Section title={t(TEXT.monitors)}>
      <div className="flex flex-col gap-3">
        <Slider label={t(TEXT.threshold)} value={monitors.psi} {...RANGE.psi} format={(value) => t(num(value, 2))} onChange={(psi) => onChange({ psi })} />
        <Pick label={t(TEXT.reference)} value={monitors.reference} options={REFERENCES.map((value) => ({ value, label: t(REFERENCE_NAME[value]) }))} onChange={(reference) => onChange({ reference })} note={t(REFERENCE_NOTE[monitors.reference])} />
        <Slider label={t(TEXT.drop)} value={monitors.drop} {...RANGE.drop} format={(value) => (value === 0 ? t(TEXT.off) : t(TEXT.points, { n: value }))} onChange={(drop) => onChange({ drop })} note={t(TEXT.dropNote)} />
      </div>
    </Section>
  );
}

const ringText = (id: RingId, value: number) => (id === 'outcome' ? num(-value) : num(value, 2));

/** What rings, and what can be done about it. */
export function DecisionDesk({ watch, onDecide }: { watch: Watch; onDecide: (decision: Decision) => void }) {
  const t = useT();
  const [weeks, setWeeks] = useState(6);
  const [complete, setComplete] = useState(false);
  const { alarm, week, monitors } = watch;
  const { from, to } = trainingSpan(week, weeks, complete);
  const open = Math.max(0, to - Math.max(from - 1, week - LABEL_DELAY));
  const kinds = ['carry-on', 'repair', ...(watch.live > 0 ? (['rollback'] as const) : [])] as const;
  return (
    <section className={cx('min-w-0 rounded-xl border p-3', alarm ? 'border-warn/60 bg-warn/5' : 'border-line bg-night-950/30')}>
      {alarm ? (
        <div role="status">
          <h3 className="flex items-start gap-2 text-[13px] font-semibold text-warn">
            <Icon name="warn" size={16} />
            {t(TEXT.rings, { n: week })}
          </h3>
          <ul className="mt-1.5 flex flex-col gap-0.5 text-xs text-ink">
            {alarm.rings.map((ring) => (
              <li key={ring.id}>
                <span className="font-semibold">{t(RING_NAME[ring.id])}</span>{' '}
                <span className="font-mono text-ink-dim">
                  {ring.id === 'outcome' ? t(TEXT.outcomeRing, { n: t(num(ring.value)), week: week - LABEL_DELAY, limit: monitors.drop }) : t(TEXT.psiRing, { n: t(num(ring.value, 2)), limit: t(num(monitors.psi, 2)) })}
                </span>
              </li>
            ))}
          </ul>
        </div>
      ) : (
        <>
          <h3 className="text-[13px] font-semibold text-ink">{t(TEXT.decide)}</h3>
          <p className="mt-0.5 text-xs text-ink-mute">{t(TEXT.quiet)}</p>
        </>
      )}
      <div className="mt-3 flex flex-wrap gap-2">
        {kinds
          .filter((kind) => alarm || kind !== 'carry-on')
          .map((kind) => (
            <Button key={kind} size="sm" onClick={() => onDecide({ kind })}>
              {t(DECISION_NAME[kind])}
            </Button>
          ))}
      </div>
      <div className="mt-3 rounded-lg border border-line bg-night-950/40 p-3">
        <div className="grid gap-3 sm:grid-cols-2">
          <Slider label={t(TEXT.lastWeeks)} value={weeks} {...RANGE.weeks} onChange={setWeeks} />
          <Check label={t(TEXT.complete)} checked={complete} onChange={setComplete} />
        </div>
        <p className="mt-2 text-xs text-ink-dim">
          {t(TEXT.span, { from, to, orders: t(num((to - from + 1) * ORDERS)), frauds: t(num(knownFrauds(from, to, week))) })} {open > 0 && t(TEXT.incomplete, { n: open })} {from < 1 && t(TEXT.before)}
        </p>
        <Button size="sm" className="mt-2" onClick={() => onDecide({ kind: 'retrain', weeks, complete })}>
          {t(DECISION_NAME.retrain)}
        </Button>
      </div>
    </section>
  );
}

/** All weeks in a row, with a mark where something rang. */
export function WeekStrip({ watch }: { watch: Watch }) {
  const t = useT();
  const rang = new Set([...watch.log.filter((entry) => entry.rings.length > 0).map((entry) => entry.week), ...(watch.alarm ? [watch.week] : [])]);
  return (
    <div className="flex gap-0.5" aria-hidden="true">
      {Array.from({ length: WEEKS }, (_, i) => i + 1).map((week) => (
        <div key={week} className={cx('min-w-0 flex-1 rounded-sm text-center', week === watch.week ? 'bg-fiber text-night-950' : week < watch.week ? 'bg-night-700 text-ink-dim' : 'bg-night-950/60 text-ink-mute')} title={t(TEXT.week, { n: week })}>
          <div className="h-3.5 text-[10px] leading-[14px] font-bold">{rang.has(week) ? '!' : ''}</div>
          <div className={cx('font-mono text-[9px] leading-3', week % 5 !== 0 && week !== watch.week && 'invisible')}>{week}</div>
        </div>
      ))}
    </div>
  );
}

export function Calendar({ week }: { week: number }) {
  const t = useT();
  const known = CALENDAR.filter((entry) => entry.week <= week);
  return (
    <Section title={t(TEXT.calendar)}>
      {known.length === 0 && <p className="text-xs text-ink-mute">{t(TEXT.nothing)}</p>}
      <ul className="flex flex-col gap-1 text-xs text-ink-dim">
        {known.map((entry) => (
          <li key={entry.week}>
            <span className="font-mono text-ink">{t(TEXT.week, { n: entry.week })}</span> {t(entry.text)}
          </li>
        ))}
      </ul>
    </Section>
  );
}

export function Models({ watch }: { watch: Watch }) {
  const t = useT();
  return (
    <Section title={t(TEXT.models)}>
      {/* `relative` keeps the hidden labels inside the box that scrolls. */}
      <div className="relative overflow-x-auto">
        <table className="w-full min-w-[430px] text-left text-xs">
          <thead className="text-[11px] text-ink-mute">
            <tr>
              <th scope="col" className="py-1 pr-2 font-normal">{t(TEXT.model)}</th>
              <th scope="col" className="py-1 pr-2 text-right font-normal">{t(TEXT.trained)}</th>
              <th scope="col" className="py-1 pr-2 text-right font-normal">{t(TEXT.caught)}</th>
              {FEATURES.map((feature) => (
                <th key={feature} scope="col" className="py-1 pr-1 text-right font-normal">
                  <span className="sr-only">{t(TEXT.weights)}: </span>
                  {t(FEATURE_NAME[feature])}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="font-mono">
            {watch.models.map((model, i) => (
              <tr key={model.id} className="border-t border-line/60">
                <th scope="row" className="py-1 pr-2 font-sans font-normal text-ink">
                  {model.id} {i === watch.live && <span className="text-good">{t(TEXT.live)}</span>}
                </th>
                <td className="py-1 pr-2 text-right text-ink-dim">{`${model.from}…${model.to}`}</td>
                <td className="py-1 pr-2 text-right text-ink-dim">{t(percent(yardstick(model, brokenIn(watch))))}</td>
                {FEATURES.map((feature) => (
                  <td key={feature} className="py-1 pr-1 text-right text-ink-dim">
                    {t(num(model.weights[feature], 2))}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Section>
  );
}

function outcome(watch: Watch, entry: LogEntry) {
  if (entry.decision.kind !== 'repair') return null;
  return watch.repairedFrom === entry.week + 1 ? TEXT.found : TEXT.clean;
}

export function Log({ watch }: { watch: Watch }) {
  const t = useT();
  const over = watch.week >= WEEKS && !watch.alarm;
  if (watch.log.length === 0) return null;
  return (
    <Section title={t(TEXT.log)}>
      <ol className="flex flex-col gap-1.5 text-xs text-ink-dim">
        {[...watch.log].reverse().map((entry, i) => {
          const found = outcome(watch, entry);
          return (
            <li key={watch.log.length - i}>
              <span className="font-mono text-ink">{t(TEXT.week, { n: entry.week })}</span>{' '}
              {entry.rings.length > 0 ? entry.rings.map((ring) => `${t(RING_NAME[ring.id])} ${t(ringText(ring.id, ring.value))}`).join(', ') : t(TEXT.unprompted)}: {t(DECISION_SHORT[entry.decision.kind])}.{' '}
              {found && <span className="text-ink">{t(found, { n: entry.week + 1 })} </span>}
              {over && entry.rings.length > 0 && <span className={entry.needless ? 'text-warn' : 'text-good'}>({t(entry.needless ? TEXT.needless : TEXT.justified)})</span>}
            </li>
          );
        })}
      </ol>
    </Section>
  );
}

/** Only when all weeks are over: until then nobody could know it. */
export function Report({ watch }: { watch: Watch }) {
  const t = useT();
  const result = balance(watch);
  return (
    <Section title={t(TEXT.report)} className="rounded-xl border border-fiber/40 bg-fiber/5 p-3">
      <p className="text-xs leading-relaxed text-ink">{t(TEXT.reportCost, { total: t(dollars(result.total, 0)), work: t(dollars(watch.work, 0)), best: t(dollars(result.best, 0)) })}</p>
      <p className="mt-1 text-xs leading-relaxed text-ink">
        {t(TEXT.reportRest, { needless: result.needless, maxNeedless: LIMITS.needless, broken: result.brokenWeeks, maxBroken: LIMITS.brokenWeeks, caught: t(percent(result.caughtLately)), minCaught: t(percent(LIMITS.caughtLately)) })}
      </p>
      <ul className="mt-2 flex flex-col gap-1.5 text-xs text-ink-dim">
        {TRUTH.map((entry) => (
          <li key={entry.week}>
            <span className="font-mono text-ink">{entry.to ? t(TEXT.weeks, { a: entry.week, b: entry.to }) : t(entry.week === TRUTH[0].week ? TEXT.week : TEXT.fromWeek, { n: entry.week })}</span> {t(entry.text)}
          </li>
        ))}
      </ul>
    </Section>
  );
}
