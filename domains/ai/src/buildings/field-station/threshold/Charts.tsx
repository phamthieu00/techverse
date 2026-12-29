import { useMemo, useRef, type PointerEvent } from 'react';
import { useT, type LocalizedText } from '@techverse/i18n';
import { Legend, SERIES, useWidth } from '../../../bench';
import { num, say } from '../../../text';
import { useNumbers } from '../numbers';
import { logOddsAt, scoredTest, SCORES, STEPS, thresholdAt, type ScoreId } from './payments';
import { SCORE_TEXT, TEXT } from './text';

export const SCORE_COLOUR: Record<ScoreId, string> = { habit: SERIES[0], device: SERIES[1] };
const GOOD = SERIES[3];
const FRAUD = SERIES[2];

/** Small chances get more decimals. */
export function percentText(chance: number): LocalizedText {
  return say('{n}%', '{n}%', { n: num(100 * chance, chance < 0.0995 ? (chance < 0.00995 ? 2 : 1) : 0) });
}

// --- The two histograms ----------------------------------------------------------------------

const H = 250;
const SIDES = { left: 14, right: 14, middle: 128 };
const TALL = 98;
const BINS = 47;
const LOW = logOddsAt(0);
const HIGH = logOddsAt(STEPS - 1);
const MARKS = [0.001, 0.01, 0.05, 0.2, 0.5, 0.8, 0.95, 0.99];

const oddsOf = (chance: number) => Math.log(chance / (1 - chance));

/** Share of the good payments and share of the frauds in every bin of the score. */
function binsOf(id: ScoreId): { good: number[]; fraud: number[] } {
  const { scores, y } = scoredTest()[id];
  const counts = { good: new Array<number>(BINS).fill(0), fraud: new Array<number>(BINS).fill(0) };
  scores.forEach((score, i) => {
    const bin = Math.floor(((oddsOf(Math.min(score, 1 - 1e-12)) - LOW) / (HIGH - LOW)) * BINS);
    counts[y[i] ? 'fraud' : 'good'][Math.min(BINS - 1, Math.max(0, bin))]++;
  });
  const total = (list: number[]) => list.reduce((a, b) => a + b, 0);
  return { good: counts.good.map((n) => n / total(counts.good)), fraud: counts.fraud.map((n) => n / total(counts.fraud)) };
}

/** Good payments grow upwards, frauds downwards, and the threshold can be dragged across both. */
export function ScoreHistogram({ score, step, onStep }: { score: ScoreId; step: number; onStep: (step: number) => void }) {
  const t = useT();
  const { n, exact } = useNumbers();
  const bins = useMemo(() => binsOf(score), [score]);
  const dragging = useRef(false);
  const frame = useRef<HTMLElement>(null);
  const W = useWidth(frame, 560);
  const across = (logOdds: number) => SIDES.left + ((logOdds - LOW) / (HIGH - LOW)) * (W - SIDES.left - SIDES.right);
  const top = Math.max(...bins.good, ...bins.fraud);
  const line = across(logOddsAt(step));
  const { recall, falseAlarms } = scoredTest()[score];

  const move = (event: PointerEvent<SVGSVGElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    if (!dragging.current || box.width === 0) return;
    const x = ((event.clientX - box.left) / box.width) * W;
    onStep(Math.min(STEPS - 1, Math.max(0, Math.round(((x - SIDES.left) / (W - SIDES.left - SIDES.right)) * (STEPS - 1)))));
  };
  const width = (W - SIDES.left - SIDES.right) / BINS;
  return (
    <figure ref={frame} className="min-w-0">
      <svg
        width={W}
        height={H}
        viewBox={`0 0 ${W} ${H}`}
        role="img"
        aria-label={t(TEXT.histogramLabel, { threshold: t(percentText(thresholdAt(step))), recall: n(100 * recall[step]), alarms: n(100 * falseAlarms[step], 1) })}
        className="block max-w-full cursor-ew-resize touch-pan-y select-none"
        onPointerDown={(event) => {
          dragging.current = true;
          event.currentTarget.setPointerCapture?.(event.pointerId);
          move(event);
        }}
        onPointerMove={move}
        onPointerUp={() => (dragging.current = false)}
        onPointerCancel={() => (dragging.current = false)}
      >
        <rect x={line} y={8} width={Math.max(0, W - SIDES.right - line)} height={2 * SIDES.middle - 16} fill="#ffd166" fillOpacity={0.08} />
        {(['good', 'fraud'] as const).map((group) =>
          bins[group].map((share, i) => {
            const height = (share / top) * TALL;
            const x = SIDES.left + i * width;
            const held = x + width / 2 >= line;
            return <rect key={`${group}${i}`} x={x + 0.7} width={width - 1.4} y={group === 'good' ? SIDES.middle - 9 - height : SIDES.middle + 9} height={height} rx={1} fill={group === 'good' ? GOOD : FRAUD} fillOpacity={held ? 1 : 0.42} />;
          }),
        )}
        {MARKS.map((chance) => (
          <text key={chance} x={across(oddsOf(chance))} y={SIDES.middle + 3.5} textAnchor="middle" className="fill-ink-dim font-mono text-[10px]">
            {`${exact(100 * chance)}%`}
          </text>
        ))}
        <text x={SIDES.left} y={18} className="fill-ink-dim text-[11px]">
          {t(TEXT.good)}
        </text>
        <text x={SIDES.left} y={H - 8} className="fill-ink-dim text-[11px]">
          {t(TEXT.fraud)}
        </text>
        <line x1={line} x2={line} y1={6} y2={H - 6} stroke="#ffd166" strokeWidth={2} />
        <circle cx={line} cy={14} r={6} fill="#ffd166" />
        <text x={line + (line > W / 2 ? -11 : 11)} y={18} textAnchor={line > W / 2 ? 'end' : 'start'} className="fill-ink text-[11px]">
          {line > W / 2 ? `${t(TEXT.passed)} ←` : `→ ${t(TEXT.held)}`}
        </text>
      </svg>
      <figcaption className="text-[11px] leading-snug text-ink-mute">
        {t(TEXT.ofGroup)} {t(TEXT.drag)}
      </figcaption>
    </figure>
  );
}

// --- ROC and precision-recall ----------------------------------------------------------------

const BOX = { size: 250, left: 34, right: 8, top: 8, bottom: 32 };

interface SquareProps {
  title: LocalizedText;
  xLabel: LocalizedText;
  yLabel: LocalizedText;
  /** One line per score, from the strictest threshold to the most generous one, values from 0 to 1. */
  curves: Record<ScoreId, readonly (readonly [number, number])[]>;
  areas: Record<ScoreId, number>;
  at: readonly [number, number];
  /** The line of guessing. */
  chance: readonly [readonly [number, number], readonly [number, number]];
}

/** A curve over the unit square, with a dot where the learner stands. */
export function UnitSquare({ title, xLabel, yLabel, curves, areas, at, chance }: SquareProps) {
  const t = useT();
  const { n, exact } = useNumbers();
  const inside = BOX.size - BOX.left - BOX.right;
  const down = BOX.size - BOX.top - BOX.bottom;
  const x = (value: number) => BOX.left + value * inside;
  const y = (value: number) => BOX.top + (1 - value) * down;
  return (
    <figure className="min-w-0">
      <h4 className="mb-1 text-xs text-ink-dim">{t(title)}</h4>
      <svg viewBox={`0 0 ${BOX.size} ${BOX.size}`} role="img" aria-label={t(TEXT.curveLabel, { title: t(title), x: n(at[0], 2), y: n(at[1], 2) })} className="block h-auto w-full max-w-[320px]">
        {[0, 0.5, 1].map((value) => (
          <g key={value} className="fill-ink-mute font-mono text-[9.5px]">
            <line x1={x(0)} x2={x(1)} y1={y(value)} y2={y(value)} stroke="rgb(160 172 255 / 0.14)" />
            <text x={BOX.left - 5} y={y(value) + 3} textAnchor="end">
              {exact(value)}
            </text>
            <text x={x(value)} y={BOX.size - BOX.bottom + 12} textAnchor="middle">
              {exact(value)}
            </text>
          </g>
        ))}
        <text x={x(0.5)} y={BOX.size - 5} textAnchor="middle" className="fill-ink-mute text-[10px]">
          {t(xLabel)}
        </text>
        <text transform={`rotate(-90) translate(${-y(0.5)} 9)`} textAnchor="middle" className="fill-ink-mute text-[10px]">
          {t(yLabel)}
        </text>
        <line x1={x(chance[0][0])} y1={y(chance[0][1])} x2={x(chance[1][0])} y2={y(chance[1][1])} stroke="#b9c0ee" strokeOpacity={0.5} strokeDasharray="3 4" />
        {SCORES.map((id) => (
          <polyline key={id} points={curves[id].map(([px, py]) => `${x(px).toFixed(1)},${y(py).toFixed(1)}`).join(' ')} fill="none" stroke={SCORE_COLOUR[id]} strokeWidth={2} strokeLinejoin="round" strokeDasharray={id === 'device' ? '6 3' : undefined} />
        ))}
        <circle cx={x(at[0])} cy={y(at[1])} r={5} fill="#ffd166" stroke="#0b1030" strokeWidth={2} />
        <text x={x(at[0]) + (at[0] > 0.7 ? -9 : 9)} y={y(at[1]) + (at[1] > 0.9 ? 14 : -6)} textAnchor={at[0] > 0.7 ? 'end' : 'start'} className="fill-ink text-[10.5px]">
          {t(TEXT.you)}
        </text>
      </svg>
      <Legend items={SCORES.map((id) => ({ id, name: t(TEXT.area, { name: t(SCORE_TEXT[id]), value: n(areas[id], 2) }), color: SCORE_COLOUR[id], dashed: id === 'device' }))} />
    </figure>
  );
}
