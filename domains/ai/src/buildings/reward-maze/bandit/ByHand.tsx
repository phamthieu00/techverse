import { L, useT } from '@techverse/i18n';
import { cx } from '@techverse/ui';
import { Section, SERIES } from '../../../bench';
import { num } from '../../../text';
import { HAND_RATES, HAND_VISITORS, handReport, type Pull } from './task';

/** Four machines and sixty visitors. The true rates stay hidden until the last one has been served. */

export const VERSION = ['A', 'B', 'C', 'D'] as const;
export const VERSION_COLOR = SERIES.slice(0, 4);

const TEXT = {
  title: L('By hand', 'Bằng tay'),
  visitor: L('visitor {n} of {total}', 'khách thứ {n} trên {total}'),
  served: L('all {total} visitors served', 'đã phục vụ đủ {total} khách'),
  show: L('Show version {name}', 'Cho xem bản {name}'),
  score: L('{wins} clicks in {views} views', '{wins} lượt bấm trong {views} lượt xem'),
  measured: L('measured {rate}', 'đo được {rate}'),
  click: L('click', 'bấm'),
  none: L('no click', 'không bấm'),
  truth: L('really {rate}', 'thực ra {rate}'),
  result: L(
    'You got {wins} clicks. Your choices were worth {expected} on average, and always showing {best} would have been worth {ideal}. Your regret is {regret}.',
    'Bạn được {wins} lượt bấm. Các lựa chọn của bạn trung bình đáng giá {expected}, còn luôn cho xem bản {best} thì đáng giá {ideal}. Regret của bạn là {regret}.',
  ),
  history: L('Your {n} choices so far, a filled square is a click', '{n} lựa chọn của bạn tới giờ, ô tô kín là một lượt bấm'),
};

export function ByHand({ hand, onPull }: { hand: readonly Pull[]; onPull: (arm: number) => void }) {
  const t = useT();
  const report = handReport(hand);
  const over = hand.length >= HAND_VISITORS;
  const last = hand[hand.length - 1];
  const n = (value: number, digits = 0) => t(num(value, digits));
  return (
    <Section title={t(TEXT.title)} aside={<span className="text-[11px] text-ink-mute">{over ? t(TEXT.served, { total: HAND_VISITORS }) : t(TEXT.visitor, { n: hand.length + 1, total: HAND_VISITORS })}</span>}>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {VERSION.map((name, arm) => {
          const { views, wins } = report.perArm[arm];
          const fresh = last?.arm === arm;
          return (
            <div key={name} className="flex min-w-0 flex-col items-center gap-2 rounded-xl border border-line bg-night-950/40 p-2.5 text-center">
              <div className="flex w-full items-center justify-between">
                <span className="font-display text-base font-bold text-ink">{name}</span>
                <span className="h-2 w-8 rounded-full" style={{ background: VERSION_COLOR[arm] }} />
              </div>
              <div key={fresh ? hand.length : 'still'} className={cx('grid h-12 w-full place-items-center rounded-lg border-2 bg-night-950 font-display text-sm font-semibold', fresh ? (last.win ? 'border-good text-good' : 'border-line text-ink-mute') : 'border-line/50 text-ink-mute/50')}>
                {fresh ? `${last.win ? '✓' : '·'} ${t(last.win ? TEXT.click : TEXT.none)}` : '– –'}
              </div>
              <button
                type="button"
                disabled={over}
                onClick={() => onPull(arm)}
                className="h-9 w-full rounded-lg border border-line bg-night-800 px-1 font-display text-xs font-semibold text-ink transition-transform hover:border-fiber/60 active:translate-y-0.5 disabled:cursor-not-allowed disabled:opacity-50 motion-reduce:transition-none"
              >
                {t(TEXT.show, { name })}
              </button>
              <div className="text-[11px] leading-snug text-ink-dim">
                <div>{t(TEXT.score, { wins, views })}</div>
                <div>{views > 0 ? t(TEXT.measured, { rate: `${n((wins / views) * 100)}%` }) : '–'}</div>
                {over && <div className="font-semibold text-ink">{t(TEXT.truth, { rate: `${n(HAND_RATES[arm] * 100)}%` })}</div>}
              </div>
            </div>
          );
        })}
      </div>
      {hand.length > 0 && (
        <div role="img" aria-label={t(TEXT.history, { n: hand.length })} className="mt-2.5 flex flex-wrap gap-[3px]">
          {hand.map((entry, index) => (
            <span key={index} className="grid h-4 w-4 place-items-center rounded-[3px] border font-mono text-[9px] font-bold" style={{ borderColor: VERSION_COLOR[entry.arm], background: entry.win ? VERSION_COLOR[entry.arm] : 'transparent', color: entry.win ? '#050817' : '#b9c0ee' }}>
              {VERSION[entry.arm]}
            </span>
          ))}
        </div>
      )}
      {over && (
        <p className="mt-2.5 text-[13px] text-ink-dim">
          {t(TEXT.result, { wins: report.wins, expected: n(report.expected, 1), ideal: n(report.ideal, 1), best: VERSION[HAND_RATES.indexOf(Math.max(...HAND_RATES))], regret: n(report.ideal - report.expected, 1) })}
        </p>
      )}
    </Section>
  );
}
