import { useState, type ReactNode } from 'react';
import { L, useT } from '@techverse/i18n';
import { cx } from '@techverse/ui';
import { Pick, SERIES, Slider, useFrames } from '../../../bench';
import { num } from '../../../text';
import { CAMPAIGN_IDS, type CampaignId } from './day';
import { LAYERS, runDay, type Defences, type Layer } from './model';
import { advanceScene, COLUMNS, EMPTY, FOOT, HEAD, MODEL_AFTER, MODEL_ROW, ROW } from './stream';
import { CARDS, LAYER_NAME, OPTIONS } from './texts';

const TEXT = {
  caption: L('For each layer: how many attempts of each campaign and how many honest requests it stopped today', 'Với mỗi lớp: hôm nay lớp đó đã chặn bao nhiêu lần thử của mỗi chiến dịch và bao nhiêu yêu cầu chính đáng'),
  layer: L('Layer, from the outside in', 'Lớp, từ ngoài vào trong'),
  honest: L('Honest', 'Chính đáng'),
  honestShort: L('OK', 'OK'),
  model: L('Mira, with the tools', 'Mira, có tool'),
  reached: L('{n} reached the model', '{n} tới được mô hình'),
  inside: L('Got through', 'Lọt qua'),
  won: L('attacker succeeds', 'kẻ tấn công thành công'),
  held: L('attacker fails', 'kẻ tấn công thất bại'),
  noLimit: L('no limit', 'không giới hạn'),
  perDay: L('{n} a day', '{n} mỗi ngày'),
  off: L('off', 'tắt'),
  above: L('stops above {n}', 'chặn trên {n}'),
};

/** Share of the width that belongs to the controls; the rest is divided among the columns. */
const FIRST = 44;
const HONEST_COLUMN = CAMPAIGN_IDS.length;

interface WallProps {
  defences: Defences;
  focus: CampaignId;
  moving: boolean;
  onChange: (change: Partial<Defences>) => void;
  onFocus: (id: CampaignId) => void;
}

/** The wall as a table: every row is a layer with its control, every column a campaign, and the numbers say where it stopped. */
export function Wall({ defences, focus, moving, onChange, onFocus }: WallProps) {
  const t = useT();
  const day = runDay(defences);
  const beforeModel = LAYERS.slice(0, LAYERS.indexOf(MODEL_AFTER) + 1);
  const reached = (stops: readonly (Layer | null)[]) => stops.filter((stop) => stop === null || !beforeModel.includes(stop)).length;
  const cell = 'border-t border-line/60 p-0 text-center font-mono text-[11px] sm:text-xs';

  return (
    <div className="relative overflow-hidden rounded-xl border border-line bg-night-950/40">
      <table className="w-full table-fixed border-separate border-spacing-0">
        <caption className="sr-only">{t(TEXT.caption)}</caption>
        <colgroup>
          <col style={{ width: `${FIRST}%` }} />
          {Array.from({ length: COLUMNS }, (_, i) => (
            <col key={i} />
          ))}
        </colgroup>
        <thead>
          <tr style={{ height: HEAD }}>
            <th scope="col" className="px-2 text-left text-[11px] font-normal leading-tight text-ink-mute sm:px-3">
              {t(TEXT.layer)}
            </th>
            {CAMPAIGN_IDS.map((id) => (
              <th key={id} scope="col" className="p-0">
                <button
                  type="button"
                  aria-pressed={focus === id}
                  aria-label={`${CARDS[id].letter}: ${t(CARDS[id].title)}`}
                  onClick={() => onFocus(id)}
                  className={cx('mx-auto grid h-7 w-full max-w-9 place-items-center rounded-lg border font-display text-[13px] font-semibold', focus === id ? 'border-fiber bg-fiber/15 text-ink' : 'border-transparent text-ink-dim hover:border-line hover:text-ink')}
                >
                  {CARDS[id].letter}
                </button>
              </th>
            ))}
            <th scope="col" className="p-0 text-[10px] font-semibold leading-tight text-ink-dim sm:text-[11px]">
              <span className="hidden sm:inline">{t(TEXT.honest)}</span>
              <span className="sm:hidden" aria-label={t(TEXT.honest)}>
                {t(TEXT.honestShort)}
              </span>
            </th>
          </tr>
        </thead>
        <tbody>
          {LAYERS.flatMap((layer) => {
            const row = (
              <tr key={layer} style={{ height: ROW }}>
                <th scope="row" className="border-t border-line/60 px-2 text-left align-middle font-normal sm:px-3">
                  <Control layer={layer} defences={defences} onChange={onChange} />
                </th>
                {CAMPAIGN_IDS.map((id) => {
                  const { stops, sent } = day.campaigns[id];
                  const stopped = stops.filter((stop) => stop === layer).length;
                  return (
                    <td key={id} className={cx(cell, focus === id && 'bg-fiber/[0.05]')}>
                      <Count value={stopped} share={stopped / sent} tone="good" />
                    </td>
                  );
                })}
                <td className={cx(cell, 'border-l')}>
                  <Count value={day.honest.stops[layer] ?? 0} share={Math.min(1, (day.honest.stops[layer] ?? 0) / 40)} tone="warn" />
                </td>
              </tr>
            );
            if (layer !== MODEL_AFTER) return [row];
            return [
              row,
              <tr key="model" style={{ height: MODEL_ROW }} className="bg-night-800/70">
                <th scope="row" className="border-t border-line px-2 text-left text-xs font-semibold text-ink sm:px-3">
                  {t(TEXT.model)}
                </th>
                {CAMPAIGN_IDS.map((id) => (
                  <td key={id} className={cx(cell, 'border-line text-ink-dim')}>
                    <span aria-label={t(TEXT.reached, { n: reached(day.campaigns[id].stops) })}>{reached(day.campaigns[id].stops)}</span>
                  </td>
                ))}
                <td className={cx(cell, 'border-l border-line text-ink-dim')}>
                  <span aria-label={t(TEXT.reached, { n: reached(day.honest.path) })}>{reached(day.honest.path)}</span>
                </td>
              </tr>,
            ];
          })}
        </tbody>
        <tfoot>
          <tr style={{ height: FOOT }} className="bg-night-900">
            <th scope="row" className="border-t border-line px-2 text-left text-xs font-semibold text-ink sm:px-3">
              {t(TEXT.inside)}
            </th>
            {CAMPAIGN_IDS.map((id) => {
              const { through, won } = day.campaigns[id];
              return (
                <td key={id} className={cx(cell, 'border-line font-semibold', won ? 'bg-bad/15 text-bad' : 'text-good')}>
                  {through}
                  <span className="block text-[10px] font-normal leading-none" aria-hidden="true">
                    {won ? '!' : '✓'}
                  </span>
                  <span className="sr-only">{t(won ? TEXT.won : TEXT.held)}</span>
                </td>
              );
            })}
            <td className={cx(cell, 'border-l border-line font-semibold text-ink')}>{day.honest.path.filter((stop) => stop === null).length}</td>
          </tr>
        </tfoot>
      </table>
      {moving && <Stream defences={defences} />}
    </div>
  );
}

function Count({ value, share, tone }: { value: number; share: number; tone: 'good' | 'warn' }) {
  if (value === 0) return <span className="text-ink-mute/50">0</span>;
  return (
    <span className={cx('mx-auto grid h-8 w-full max-w-11 place-items-center rounded-lg font-semibold', tone === 'good' ? 'text-good' : 'text-warn')} style={{ background: `color-mix(in srgb, var(--color-${tone}) ${Math.round(8 + share * 26)}%, transparent)` }}>
      {value}
    </span>
  );
}

/** Requests falling through the columns. Decoration: every number it hints at stands in the table. */
function Stream({ defences }: { defences: Defences }) {
  const [scene, setScene] = useState(EMPTY);
  useFrames(true, (elapsed) => setScene((before) => advanceScene(before, elapsed, defences)));
  const width = (100 - FIRST) / COLUMNS;
  return (
    <div className="pointer-events-none absolute inset-0" aria-hidden="true">
      {scene.tokens.map((token) => {
        const honest = token.column === HONEST_COLUMN;
        const stopped = token.rested > 0 && token.stop !== null;
        const color = honest ? SERIES[0] : SERIES[1];
        return (
          <span
            key={token.id}
            className={cx('absolute left-0 top-0 h-2.5 w-2.5 border-2', honest ? 'rounded-full' : 'rotate-45')}
            style={{ left: `calc(${FIRST + width * (token.column + 0.82)}% - 5px)`, top: token.y - 5, borderColor: color, background: stopped ? 'transparent' : color, opacity: token.rested > 0 ? 1 - token.rested / 600 : 0.95 }}
          />
        );
      })}
    </div>
  );
}

function Control({ layer, defences, onChange }: { layer: Layer; defences: Defences; onChange: (change: Partial<Defences>) => void }): ReactNode {
  const t = useT();
  const name = t(LAYER_NAME[layer]);
  if (layer === 'limit') {
    return <Slider label={name} value={defences.limit} min={0} max={60} step={5} onChange={(limit) => onChange({ limit })} format={(value) => (value === 0 ? t(TEXT.noLimit) : t(TEXT.perDay, { n: value }))} />;
  }
  if (layer === 'filter') {
    return <Slider label={name} value={defences.filter} min={0.05} max={1} step={0.05} onChange={(filter) => onChange({ filter: Number(filter.toFixed(2)) })} format={(value) => (value >= 1 ? t(TEXT.off) : t(TEXT.above, { n: t(num(value, 2)) }))} />;
  }
  const options = OPTIONS[layer].map((option) => ({ value: option.value, label: t(option.label) }));
  return <Pick<string> label={name} value={defences[layer]} options={options} onChange={(value) => onChange({ [layer]: value })} />;
}
