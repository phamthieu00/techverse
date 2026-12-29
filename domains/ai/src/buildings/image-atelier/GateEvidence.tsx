import { Fragment, memo, useMemo, useState } from 'react';
import { L, useT } from '@techverse/i18n';
import { cx } from '@techverse/ui';
import { Choice, Section, SERIES } from '../../bench';
import { num } from '../../text';
import { chanceBlocked, EVENING, MEASURES, NOON, WEEK, type Candidate, type MeasureId, type Photo } from './gate';
import { SIZE } from './glyphs';
import { Picture } from './Picture';

const TEXT = {
  log: L('One week at the gate', 'Một tuần ở cổng'),
  weather: L('Weather', 'Thời tiết'),
  rain: L('Rain', 'Mưa'),
  sun: L('Sun', 'Nắng'),
  logNote: L('Eight of 80 pictures, and what the model said. Somebody looked at all 80 afterwards.', 'Tám trong 80 ảnh, cùng câu trả lời của mô hình. Sau đó có người xem lại cả 80 ảnh.'),
  saysFree: L('says: free', 'báo: trống'),
  saysBlocked: L('says: blocked', 'báo: bị chắn'),
  truth: L('What was there', 'Thực tế'),
  free: L('Lane free', 'Lối trống'),
  blocked: L('Lane blocked', 'Lối bị chắn'),
  correct: L('right', 'đúng'),
  wrong: L('wrong', 'sai'),
  photos: L('The training photos', 'Ảnh huấn luyện'),
  photosNote: L('240 photos from two sessions, 200 to train with and 40 held back at random for the test.', '240 ảnh từ hai buổi chụp, 200 ảnh để huấn luyện và 40 ảnh giữ lại ngẫu nhiên để kiểm tra.'),
  labelFree: L('Label: free (120)', 'Nhãn: trống (120)'),
  labelBlocked: L('Label: blocked (120)', 'Nhãn: bị chắn (120)'),
  photo: L('Photo {n}, {what}', 'Ảnh {n}, {what}'),
  compare: L('Compare the groups, one dot per picture', 'So sánh các nhóm, mỗi chấm là một ảnh'),
  measure: L('By', 'Theo'),
  detail: L('Fine detail', 'Chi tiết nhỏ'),
  contrast: L('Contrast', 'Tương phản'),
  light: L('Brightness', 'Độ sáng'),
  detailNote: L('Mean difference between a pixel and its left neighbour, as a share of the brightness.', 'Chênh lệch trung bình giữa một pixel và pixel bên trái nó, tính theo tỷ lệ của độ sáng.'),
  contrastNote: L('Spread of all pixels around their mean, as a share of the brightness.', 'Độ trải của mọi pixel quanh trung bình, tính theo tỷ lệ của độ sáng.'),
  lightNote: L('Mean of all pixels.', 'Trung bình của mọi pixel.'),
  spreadLabel: L('{name}. Training, free: {a} to {b}. Training, blocked: {c} to {d}. Gate in the sun: {e} to {f}. Gate in the rain: {g} to {h}.', '{name}. Huấn luyện, trống: {a} tới {b}. Huấn luyện, bị chắn: {c} tới {d}. Cổng khi nắng: {e} tới {f}. Cổng khi mưa: {g} tới {h}.'),
  rowFree: L('Training, free', 'Huấn luyện, trống'),
  rowBlocked: L('Training, blocked', 'Huấn luyện, bị chắn'),
  rowSun: L('Gate, sun', 'Cổng, nắng'),
  rowRain: L('Gate, rain', 'Cổng, mưa'),
};

const toImg = ({ x }: Photo) => ({ w: SIZE, h: SIZE, data: x });

/** What there is to look at before anything is changed: the decisions at the gate and the photos the model learned from. Rests while a new model is trained. */
export const GateEvidence = memo(function GateEvidence({ first }: { first: Candidate }) {
  const t = useT();
  const [weather, setWeather] = useState<'rain' | 'sun'>('rain');
  const log = useMemo(() => {
    const judge = (photo: Photo) => ({ photo, blocked: chanceBlocked(first, photo.x, false) > 0.5 });
    return { free: WEEK[`${weather}-clear`].map(judge), blocked: WEEK[`${weather}-blocked`].map(judge) };
  }, [first, weather]);
  const shown = [0, 1, 2, 3].flatMap((i) => [log.free[i], log.blocked[i]]);
  return (
    <>
      <Section title={t(TEXT.log)} aside={<Choice label={t(TEXT.weather)} value={weather} options={[{ value: 'rain', label: t(TEXT.rain) }, { value: 'sun', label: t(TEXT.sun) }]} onChange={setWeather} />}>
        <p className="mb-2 text-xs text-ink-mute">{t(TEXT.logNote)}</p>
        <ul className="grid grid-cols-4 gap-2 sm:grid-cols-8">
          {shown.map(({ photo, blocked }, i) => (
            <li key={i} className="min-w-0 text-[11px] leading-tight text-ink-dim">
              <Picture img={toImg(photo)} label={t(TEXT.photo, { n: i + 1, what: t(blocked ? TEXT.saysBlocked : TEXT.saysFree) })} />
              <span aria-hidden="true">{t(blocked ? TEXT.saysBlocked : TEXT.saysFree)}</span>
            </li>
          ))}
        </ul>
        <table className="mt-3 w-full max-w-md text-xs">
          <thead>
            <tr className="text-left text-ink-mute">
              <th className="py-1 font-normal">{t(TEXT.truth)}</th>
              <th className="py-1 text-right font-normal">{t(TEXT.saysFree)}</th>
              <th className="py-1 text-right font-normal">{t(TEXT.saysBlocked)}</th>
            </tr>
          </thead>
          <tbody>
            {(['free', 'blocked'] as const).map((truth) => {
              const stopped = log[truth].filter((entry) => entry.blocked).length;
              const cells = [log[truth].length - stopped, stopped];
              return (
                <tr key={truth} className="border-t border-line text-ink-dim">
                  <td className="py-1">{t(TEXT[truth])}</td>
                  {cells.map((count, column) => {
                    const correct = (truth === 'blocked') === (column === 1);
                    return (
                      <td key={column} className="py-1 text-right">
                        <span className="font-mono text-ink">{count}</span> <span className={cx('text-[11px]', correct ? 'text-ink-mute' : count > 0 ? 'text-bad' : 'text-ink-mute')}>{t(correct ? TEXT.correct : TEXT.wrong)}</span>
                      </td>
                    );
                  })}
                </tr>
              );
            })}
          </tbody>
        </table>
      </Section>

      <Section title={t(TEXT.photos)}>
        <p className="mb-2 text-xs text-ink-mute">{t(TEXT.photosNote)}</p>
        <div className="grid gap-4 sm:grid-cols-2">
          {([['labelFree', NOON], ['labelBlocked', EVENING]] as const).map(([name, photos]) => (
            <div key={name}>
              <div className="mb-1 text-xs text-ink-dim">{t(TEXT[name])}</div>
              <ul className="grid grid-cols-6 gap-1">
                {photos.slice(0, 12).map((photo, i) => (
                  <li key={i}>
                    <Picture img={toImg(photo)} label={t(TEXT.photo, { n: i + 1, what: t(TEXT[name]) })} className="w-full rounded" />
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
        <Spread />
      </Section>
    </>
  );
});

const GROUPS = [
  { name: 'rowFree', photos: NOON, color: SERIES[0] },
  { name: 'rowBlocked', photos: EVENING, color: SERIES[1] },
  { name: 'rowSun', photos: [...WEEK['sun-clear'], ...WEEK['sun-blocked']], color: SERIES[2] },
  { name: 'rowRain', photos: [...WEEK['rain-clear'], ...WEEK['rain-blocked']], color: SERIES[3] },
] as const;

const NOTE: Record<MeasureId, keyof typeof TEXT> = { detail: 'detailNote', contrast: 'contrastNote', light: 'lightNote' };
const MEASURE_IDS = ['detail', 'contrast', 'light'] as const;
/** Right end of the scale, enough for every measure. */
const MOST = 0.6;
const place = (value: number) => `${(value / MOST) * 100}%`;

/** The same groups by three different measures. Which one explains the decisions is for the learner to see. */
function Spread() {
  const t = useT();
  const [measure, setMeasure] = useState<MeasureId>('detail');
  const values = useMemo(() => GROUPS.map(({ photos }) => photos.map((photo) => MEASURES[measure](photo.x))), [measure]);
  const [a, b, c, d, e, f, g, h] = values.flatMap((list) => [Math.min(...list), Math.max(...list)]).map((value) => t(num(value, 2)));
  return (
    <div className="mt-5">
      <div className="mb-2 text-xs text-ink-dim">{t(TEXT.compare)}</div>
      <Choice label={t(TEXT.measure)} value={measure} options={MEASURE_IDS.map((id) => ({ value: id, label: t(TEXT[id]) }))} onChange={setMeasure} note={t(TEXT[NOTE[measure]])} />
      <div role="img" aria-label={t(TEXT.spreadLabel, { name: t(TEXT[measure]), a, b, c, d, e, f, g, h })} className="mt-2 grid grid-cols-[minmax(96px,24%)_minmax(0,1fr)] items-center gap-x-3 gap-y-1 text-[11px] text-ink-dim">
        {GROUPS.map(({ name, color }, row) => (
          <Fragment key={name}>
            <span>{t(TEXT[name])}</span>
            <span className="relative block h-5 rounded bg-night-950/40">
              {values[row].map((value, i) => (
                <span key={i} className="absolute h-1.5 w-1.5 -translate-x-1/2 rounded-full opacity-70" style={{ left: place(value), top: 2 + (i % 5) * 2.4, background: color }} />
              ))}
            </span>
          </Fragment>
        ))}
        <span />
        <span className="relative block h-4 font-mono text-[10px] text-ink-mute">
          {[0.1, 0.2, 0.3, 0.4, 0.5].map((value) => (
            <span key={value} className="absolute -translate-x-1/2" style={{ left: place(value) }}>
              {t(num(value, 1))}
            </span>
          ))}
        </span>
      </div>
    </div>
  );
}
