import { useCallback, useId, type PointerEvent } from 'react';
import { L, useT } from '@techverse/i18n';
import { css, Pixels, SERIES } from '../../../bench';
import { num } from '../../../text';
import { BINS, CUTS, cutIndex, histogram, POPULATION, type Cuts, type Demand, type District, type Rates, type Search } from './model';

const TEXT = {
  histogram: L('{name}: people by score. At threshold {cut} the model approves {yes} of 2,000; {bad} of them will not pay.', '{name}: số người theo điểm. Ở ngưỡng {cut}, mô hình chấp thuận {yes} trên 2.000; {bad} người trong đó sẽ không trả đủ.'),
  refused: L('refused', 'từ chối'),
  approved: L('approved', 'chấp thuận'),
  map: L('Map of all pairs of thresholds, Harbour across and Hills upwards. {found} pairs meet all chosen demands.', 'Bản đồ mọi cặp ngưỡng, Khu Cảng theo chiều ngang và Khu Đồi theo chiều dọc. {found} cặp đạt mọi yêu cầu đã chọn.'),
  across: L('Harbour threshold', 'Ngưỡng Khu Cảng'),
  up: L('Hills threshold', 'Ngưỡng Khu Đồi'),
};

const W = 520;
const H = 156;
const BASE = 126;
const PAD = 10;

const nearestCut = (value: number): number => CUTS[cutIndex(value)];

/** People as stacked columns over the score. The threshold can be dragged; the slider below does the same with keys. */
export function ScoreHistogram({ district, name, cut, now, onCut }: { district: District; name: string; cut: number; now: Rates; onCut: (cut: number) => void }) {
  const t = useT();
  const hatch = useId();
  const bins = histogram(POPULATION[district]);
  const top = Math.max(...bins.map((bin) => bin.pays + bin.defaults));
  const width = (W - 2 * PAD) / BINS;
  const x = (score: number) => PAD + score * (W - 2 * PAD);
  const height = (people: number) => (people / top) * (BASE - 28);

  const drag = (event: PointerEvent<SVGSVGElement>) => {
    if (event.type === 'pointermove' && event.buttons === 0) return;
    const box = event.currentTarget.getBoundingClientRect();
    if (box.width > 0) onCut(nearestCut((((event.clientX - box.left) / box.width) * W - PAD) / (W - 2 * PAD)));
  };

  const bad = Math.round(now.approved * (1 - now.precision));
  return (
    <svg
      viewBox={`0 0 ${W} ${H}`}
      role="img"
      aria-label={t(TEXT.histogram, { name, cut: t(num(cut, 2)), yes: now.approved, bad })}
      className="block h-auto w-full cursor-ew-resize touch-pan-y select-none"
      onPointerDown={drag}
      onPointerMove={drag}
    >
      <defs>
        <pattern id={hatch} width="5" height="5" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
          <rect width="5" height="5" fill={SERIES[2]} fillOpacity="0.35" />
          <line x1="0" x2="0" y1="0" y2="5" stroke={SERIES[2]} strokeWidth="3" />
        </pattern>
      </defs>
      {bins.map((bin, index) => {
        const left = PAD + index * width + 0.75;
        const payHeight = height(bin.pays);
        const badHeight = height(bin.defaults);
        return (
          <g key={index}>
            <rect x={left} width={width - 1.5} y={BASE - payHeight} height={payHeight} fill={SERIES[0]} />
            <rect x={left} width={width - 1.5} y={BASE - payHeight - badHeight} height={badHeight} fill={`url(#${hatch})`} />
          </g>
        );
      })}
      <rect x={PAD} y={0} width={Math.max(0, x(cut) - PAD)} height={BASE} fill="#060918" fillOpacity="0.62" />
      <line x1={PAD} x2={W - PAD} y1={BASE} y2={BASE} stroke="rgb(160 172 255 / 0.35)" />
      <line x1={x(cut)} x2={x(cut)} y1={4} y2={BASE + 4} stroke="#ffd166" strokeWidth={2} />
      <circle cx={x(cut)} cy={BASE + 4} r={5} fill="#ffd166" />
      <text x={x(cut) - 7} y={16} textAnchor="end" className="fill-ink-mute text-[14px]">
        {cut > 0.25 ? `${t(TEXT.refused)} ←` : ''}
      </text>
      <text x={x(cut) + 7} y={16} className="fill-ink-dim text-[14px]">
        {cut < 0.75 ? `→ ${t(TEXT.approved)}` : ''}
      </text>
      {[0, 0.25, 0.5, 0.75, 1].map((value) => (
        <text key={value} x={x(value)} y={H - 4} textAnchor={value === 0 ? 'start' : value === 1 ? 'end' : 'middle'} className="fill-ink-mute font-mono text-[13px]">
          {t(num(value, 2))}
        </text>
      ))}
    </svg>
  );
}

const CLOSED = '#0d1236';
const FULL = css([125, 249, 201]);
/** From nothing met to all but one. */
const PARTLY = ['#1a2158', '#26407f', '#3563a3', '#457fbb'];

/** Every pair of thresholds as one square. Where all demands hold it is bright. */
export function PairMap({ result, demands, cuts, onCuts }: { result: Search; demands: readonly Demand[]; cuts: Cuts; onCuts: (cuts: Cuts) => void }) {
  const t = useT();
  const size = CUTS.length;
  const wanted = demands.length;
  const paint = useCallback(
    (context: CanvasRenderingContext2D) => {
      result.met.forEach((count, index) => {
        context.fillStyle = count < 0 ? CLOSED : wanted > 0 && count === wanted ? FULL : PARTLY[Math.min(PARTLY.length - 1, count)];
        context.fillRect(index % size, size - 1 - Math.floor(index / size), 1, 1);
      });
    },
    [result, wanted, size],
  );
  const choose = (event: PointerEvent<HTMLDivElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    if (box.width === 0) return;
    const place = (share: number) => CUTS[Math.min(size - 1, Math.max(0, Math.floor(share * size)))];
    onCuts({ harbour: place((event.clientX - box.left) / box.width), hills: place(1 - (event.clientY - box.top) / box.height) });
  };
  const percent = (cut: number) => ((cutIndex(cut) + 0.5) / size) * 100;
  return (
    <div className="mx-auto w-full max-w-[260px]">
      <div className="relative cursor-crosshair overflow-hidden rounded-lg border border-line" onPointerDown={choose}>
        <Pixels label={t(TEXT.map, { found: result.found })} width={size} height={size} paint={paint} className="aspect-square w-full" />
        <span aria-hidden="true" className="absolute h-3.5 w-3.5 -translate-x-1/2 translate-y-1/2 rounded-full border-2 border-warn shadow-[0_0_0_2px_#060918]" style={{ left: `${percent(cuts.harbour)}%`, bottom: `${percent(cuts.hills)}%` }} />
      </div>
      <div className="mt-1 flex justify-between text-[11px] text-ink-mute">
        <span>↑ {t(TEXT.up)}</span>
        <span>{t(TEXT.across)} →</span>
      </div>
    </div>
  );
}
