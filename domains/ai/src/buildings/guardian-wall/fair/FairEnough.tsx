import type { CustomUnitProps } from '@techverse/domain-contracts';
import { L, useT } from '@techverse/i18n';
import { Button, cx, Icon } from '@techverse/ui';
import { BenchRoom, Check, Pick, Section, SERIES, Slider, Stat, StatRow, useTask, type Desk } from '../../../bench';
import { num } from '../../../text';
import { at, BASE_RATE, DEMANDS, DISTRICTS, gap, holds, measure, profitOf, search, sensible, type Demand, type District, type Pair } from './model';
import { PairMap, ScoreHistogram } from './Pictures';
import { ANSWERS_LETTER, CASE_PROFIT, caseSolved, CRITERIA, CRITERION_NAME, CRITERION_NOTE, fairKeep, fairTask, meets, REASON, share, type Criterion, type FairState } from './task';

const TEXT = {
  linked: L('One threshold for both districts', 'Một ngưỡng cho cả hai khu'),
  threshold: L('Threshold, {name}', 'Ngưỡng, {name}'),
  would: L('{n}% would pay', '{n}% sẽ trả đủ'),
  pays: L('will pay', 'sẽ trả đủ'),
  defaults: L('will not pay (hatched)', 'sẽ không trả đủ (gạch chéo)'),
  profit: L('Profit', 'Lợi nhuận'),
  profitNote: L('{n}% of the best single rule', '{n}% so với luật một ngưỡng tốt nhất'),
  wrongNo: L('Payers refused', 'Người trả đủ bị từ chối'),
  wrongYes: L('Defaults approved', 'Người vỡ nợ được chấp thuận'),
  split: L('{a} Harbour, {b} Hills', '{a} Khu Cảng, {b} Khu Đồi'),
  compare: L('Four ways to compare the districts', 'Bốn cách so sánh hai khu'),
  gapText: L('gap {n} points', 'chênh {n} điểm'),
  equal: L('equal', 'bằng nhau'),
  search: L('Search all pairs of thresholds', 'Tìm trên mọi cặp ngưỡng'),
  searchNote: L('Demands that must hold together, each with a gap of at most 2 points:', 'Các yêu cầu phải cùng đạt, mỗi yêu cầu chênh tối đa 2 điểm phần trăm:'),
  found: L('{n} of 2,401 pairs meet all of them.', '{n} trên 2.401 cặp đạt tất cả.'),
  none: L('No pair of thresholds meets all of them.', 'Không cặp ngưỡng nào đạt tất cả.'),
  pick: L('Tick at least one demand.', 'Hãy đánh dấu ít nhất một yêu cầu.'),
  best: L('The most profitable: Harbour {a}, Hills {b}', 'Cặp lãi nhất: Khu Cảng {a}, Khu Đồi {b}'),
  use: L('Set these thresholds', 'Đặt các ngưỡng này'),
  map: L('Bright: all demands hold. The darkest squares approve fewer than 10% or more than 90%. Tap to move the ring.', 'Sáng: mọi yêu cầu đều đạt. Ô tối nhất chấp thuận dưới 10% hoặc trên 90%. Chạm để dời vòng tròn.'),
  answer: L('Your answer to the letter', 'Câu trả lời của bạn cho bức thư'),
  criterion: L('The criterion that answers it', 'Tiêu chí giải đáp'),
  reason: L('Because', 'Vì'),
  choose: L('Choose', 'Hãy chọn'),
  notMet: L('With the present thresholds this criterion does not hold.', 'Với các ngưỡng hiện tại, tiêu chí này không đạt.'),
  lowProfit: L('The thresholds keep only {n}% of the profit of the single rule.', 'Các ngưỡng này chỉ giữ {n}% lợi nhuận của luật một ngưỡng.'),
  otherReason: L('This reason belongs to another criterion: {name}.', 'Lý do này thuộc về tiêu chí khác: {name}.'),
  settled: L('Criterion, reason and thresholds fit together.', 'Tiêu chí, lý do và ngưỡng khớp với nhau.'),
};

const NAME: Record<District, ReturnType<typeof L>> = { harbour: L('Harbour', 'Khu Cảng'), hills: L('Hills', 'Khu Đồi') };
const COLOR: Record<District, string> = { harbour: SERIES[3], hills: SERIES[4] };

const move = (state: FairState, district: District, cut: number): FairState => ({ ...state, cuts: state.linked ? { harbour: cut, hills: cut } : { ...state.cuts, [district]: cut } });

export function FairEnough(props: CustomUnitProps) {
  const t = useT();
  const desk = useTask(fairTask, props, fairKeep);
  const { state, act } = desk;
  const pair = at(state.cuts);
  const refused = (district: District) => Math.round((1 - pair[district].tpr) * BASE_RATE[district] * 2000);
  const wrong = (district: District) => Math.round(pair[district].approved * (1 - pair[district].precision));
  const kept = share(state.cuts);

  return (
    <BenchRoom desk={desk} tools={<Check label={t(TEXT.linked)} checked={state.linked} onChange={(linked) => act((before) => ({ ...before, linked, cuts: linked ? { harbour: before.cuts.harbour, hills: before.cuts.harbour } : before.cuts }))} />}>
      <div className="flex flex-col gap-5">
        <div className="grid gap-5 lg:grid-cols-2">
          {DISTRICTS.map((district) => (
            <Section key={district} title={t(NAME[district])} aside={<span className="text-xs text-ink-mute">{t(TEXT.would, { n: BASE_RATE[district] * 100 })}</span>}>
              <ScoreHistogram district={district} name={t(NAME[district])} cut={state.cuts[district]} now={pair[district]} onCut={(cut) => act((before) => (before.cuts[district] === cut ? before : move(before, district, cut)))} />
              <Slider label={t(TEXT.threshold, { name: t(NAME[district]) })} value={state.cuts[district]} min={0.02} max={0.98} step={0.02} onChange={(cut) => act((before) => move(before, district, Number(cut.toFixed(2))))} format={(value) => t(num(value, 2))} />
            </Section>
          ))}
        </div>
        <p className="-mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-ink-dim">
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-3" style={{ background: SERIES[0] }} /> {t(TEXT.pays)}
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-3" style={{ background: `repeating-linear-gradient(45deg, ${SERIES[2]} 0 2px, transparent 2px 4px)` }} /> {t(TEXT.defaults)}
          </span>
        </p>

        <StatRow>
          <Stat label={t(TEXT.profit)} value={`€${t(num(profitOf(pair)))}`} note={t(TEXT.profitNote, { n: t(num(kept * 100, 1)) })} />
          <Stat label={t(TEXT.wrongNo)} value={t(num(refused('harbour') + refused('hills')))} note={t(TEXT.split, { a: refused('harbour'), b: refused('hills') })} />
          <Stat label={t(TEXT.wrongYes)} value={t(num(wrong('harbour') + wrong('hills')))} note={t(TEXT.split, { a: wrong('harbour'), b: wrong('hills') })} />
        </StatRow>

        <Section title={t(TEXT.compare)}>
          <div className="grid gap-x-6 gap-y-4 sm:grid-cols-2">
            {DEMANDS.map((demand) => (
              <Comparison key={demand} demand={demand} pair={pair} />
            ))}
          </div>
        </Section>

        <PairSearch desk={desk} />
        <Letter state={state} pair={pair} onChange={(patch) => act((before) => ({ ...before, ...patch }))} />
      </div>
    </BenchRoom>
  );
}

function Comparison({ demand, pair }: { demand: Demand; pair: Pair }) {
  const t = useT();
  const ok = holds(demand, pair);
  return (
    <div className="min-w-0">
      <div className="flex flex-wrap items-baseline justify-between gap-x-2">
        <h4 className="text-[13px] font-semibold text-ink">{t(CRITERION_NAME[demand])}</h4>
        <span className={cx('inline-flex items-center gap-1 text-[11px]', ok ? 'text-good' : 'text-ink-dim')}>
          {ok && <Icon name="check" size={11} />}
          {ok ? t(TEXT.equal) : t(TEXT.gapText, { n: t(num(gap(demand, pair) * 100, 1)) })}
        </span>
      </div>
      <p className="mb-1.5 text-[11px] leading-snug text-ink-mute">{t(CRITERION_NOTE[demand])}</p>
      <ul className="flex flex-col gap-1">
        {DISTRICTS.map((district) => {
          const value = measure(demand, pair[district]);
          return (
            <li key={district} className="grid grid-cols-[62px_minmax(0,1fr)_44px] items-center gap-2 text-xs">
              <span className="truncate text-ink-dim">{t(NAME[district])}</span>
              <span className="h-3 rounded-r bg-night-800">
                <span className="block h-full rounded-r" style={{ width: `${value * 100}%`, background: COLOR[district] }} />
              </span>
              <span className="text-right font-mono text-ink">{t(num(value * 100, 1))}%</span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function PairSearch({ desk }: { desk: Desk<FairState> }) {
  const t = useT();
  const { state, act } = desk;
  const result = search(state.demands);
  const { best } = result;
  const toggle = (demand: Demand, on: boolean) => act((before) => ({ ...before, demands: DEMANDS.filter((entry) => (entry === demand ? on : before.demands.includes(entry))) }));
  const place = (cuts: FairState['cuts']) => act((before) => ({ ...before, linked: before.linked && cuts.harbour === cuts.hills, cuts }));
  return (
    <Section title={t(TEXT.search)} className="rounded-xl border border-line bg-night-950/40 p-3">
      <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_260px]">
        <div className="flex min-w-0 flex-col gap-2">
          <p className="text-xs text-ink-dim">{t(TEXT.searchNote)}</p>
          {DEMANDS.map((demand) => (
            <Check key={demand} label={t(CRITERION_NAME[demand])} note={t(CRITERION_NOTE[demand])} checked={state.demands.includes(demand)} onChange={(on) => toggle(demand, on)} />
          ))}
          <p aria-live="polite" className={cx('mt-1 text-[13px] font-semibold', state.demands.length > 0 && result.found === 0 ? 'text-warn' : 'text-ink')}>
            {state.demands.length === 0 ? t(TEXT.pick) : result.found === 0 ? t(TEXT.none) : t(TEXT.found, { n: result.found })}
          </p>
          {best && (
            <div className="flex flex-wrap items-center gap-2 text-xs text-ink-dim">
              {t(TEXT.best, { a: t(num(best.harbour, 2)), b: t(num(best.hills, 2)) })}
              <Button size="sm" variant="ghost" icon="target" onClick={() => place(best)}>
                {t(TEXT.use)}
              </Button>
            </div>
          )}
        </div>
        <div>
          <PairMap result={result} demands={state.demands} cuts={state.cuts} onCuts={place} />
          <p className="mt-1.5 text-[11px] leading-snug text-ink-mute">{t(TEXT.map)}</p>
        </div>
      </div>
    </Section>
  );
}

function Letter({ state, pair, onChange }: { state: FairState; pair: Pair; onChange: (patch: Partial<FairState>) => void }) {
  const t = useT();
  const { criterion, reason } = state;
  const options = (texts: Record<Criterion, ReturnType<typeof L>>) => [{ value: '', label: t(TEXT.choose) }, ...CRITERIA.map((id) => ({ value: id as string, label: t(texts[id]) }))];
  const chosen = (value: string) => CRITERIA.find((id) => id === value) ?? null;
  const solved = caseSolved(state);
  const kept = share(state.cuts);
  return (
    <Section title={t(TEXT.answer)} className="rounded-xl border border-line bg-night-950/40 p-3">
      <div className="grid gap-3 sm:grid-cols-2">
        <Pick<string> label={t(TEXT.criterion)} value={criterion ?? ''} options={options(CRITERION_NAME)} onChange={(value) => onChange({ criterion: chosen(value) })} />
        <Pick<string> label={t(TEXT.reason)} value={reason ?? ''} options={options(REASON)} onChange={(value) => onChange({ reason: chosen(value) })} />
      </div>
      <div aria-live="polite" className="mt-3 flex flex-col gap-1.5 text-xs leading-relaxed text-ink-dim">
        {criterion && <p>{t(ANSWERS_LETTER[criterion])}</p>}
        {criterion && reason && reason !== criterion && <p className="text-warn">{t(TEXT.otherReason, { name: t(CRITERION_NAME[reason]) })}</p>}
        {criterion && (!meets(criterion, state) || !sensible(pair)) && <p className="text-warn">{t(TEXT.notMet)}</p>}
        {criterion && kept < CASE_PROFIT && <p className="text-warn">{t(TEXT.lowProfit, { n: t(num(kept * 100, 1)) })}</p>}
        {solved && <p className="font-semibold text-good">{t(TEXT.settled)}</p>}
      </div>
    </Section>
  );
}
