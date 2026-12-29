import { useEffect, useRef, useState, type PointerEvent } from 'react';
import { L, useT } from '@techverse/i18n';
import { cx } from '@techverse/ui';
import { useWidth } from './useWidth';

/**
 * Colours for data series, in fixed order: a series keeps its colour when others come and go.
 * Checked against the panels (#0b1030) for contrast and for colour-blind readers, side by side in this order.
 * Never use them for good and bad; that is what the tones `good`, `warn` and `bad` are for.
 */
export const SERIES = ['#2f9fd6', '#e0569f', '#c98a1b', '#1fa37a', '#8f7bea'] as const;

export interface Line {
  id: string;
  name: string;
  color: string;
  points: readonly (readonly [number, number])[];
  dashed?: boolean;
}

interface LineChartProps {
  /** Read aloud instead of the picture, so it should say what the picture shows. */
  label: string;
  lines: readonly Line[];
  xLabel: string;
  yLabel: string;
  height?: number;
  /** Fixed ends of the axes; otherwise they follow the data. */
  x?: readonly [number, number];
  y?: readonly [number, number];
  formatX?: (value: number) => string;
  formatY?: (value: number) => string;
  /** Horizontal line worth naming, such as a target. */
  target?: { value: number; label: string };
  /** Vertical line at one x, such as the chosen threshold. */
  marker?: { value: number; label: string };
}

const NO_DATA = L('No data yet', 'Chưa có dữ liệu');
const PAD = { left: 46, right: 12, top: 12, bottom: 34 };

/** About `count` round numbers between two ends. */
export function ticks(low: number, high: number, count = 4): number[] {
  if (!(high > low)) return [low];
  const raw = (high - low) / count;
  const power = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((factor) => factor * power).find((size) => size >= raw) ?? raw;
  const first = Math.ceil(low / step - 1e-9);
  const last = Math.floor(high / step + 1e-9);
  return Array.from({ length: last - first + 1 }, (_, index) => Number(((first + index) * step).toPrecision(10)));
}

function rangeOf(values: number[], fixed: readonly [number, number] | undefined): readonly [number, number] {
  if (fixed) return fixed;
  const known = values.filter(Number.isFinite);
  if (known.length === 0) return [0, 1];
  // Not Math.min(...known): a long run has more points than a call may have arguments.
  const low = known.reduce((a, b) => Math.min(a, b));
  const high = known.reduce((a, b) => Math.max(a, b));
  return high > low ? [low, high] : [low - 0.5, high + 0.5];
}

/** Round numbers with their text. Several numbers that read the same after rounding are named once. */
function named(values: readonly number[], format: (value: number) => string): { value: number; text: string }[] {
  const seen = new Set<string>();
  return values.map((value) => {
    const text = format(value);
    if (seen.has(text)) return { value, text: '' };
    seen.add(text);
    return { value, text };
  });
}

/** Values over steps, epochs or thresholds, with one readout for all lines under the pointer. */
export function LineChart({ label, lines, xLabel, yLabel, height = 200, x, y, formatX = String, formatY = String, target, marker }: LineChartProps) {
  const t = useT();
  const [at, setAt] = useState<number | null>(null);
  const frame = useRef<HTMLElement>(null);
  const W = useWidth(frame, 420);
  const shown = lines.filter((line) => line.points.length > 0);
  /** Without two points an axis that follows the data follows nothing, and its numbers would mean nothing. */
  const blank = shown.every((line) => line.points.length < (x ? 1 : 2));
  const [x0, x1] = rangeOf(shown.flatMap((line) => line.points.map(([px]) => px)), x);
  const [y0, y1] = rangeOf([...shown.flatMap((line) => line.points.map(([, py]) => py)), ...(target ? [target.value] : [])], y);
  const sx = (value: number) => PAD.left + ((value - x0) / (x1 - x0)) * (W - PAD.left - PAD.right);
  const sy = (value: number) => height - PAD.bottom - ((Math.min(y1, Math.max(y0, value)) - y0) / (y1 - y0)) * (height - PAD.top - PAD.bottom);

  const near = (points: Line['points'], value: number) => points.reduce((best, point) => (Math.abs(point[0] - value) < Math.abs(best[0] - value) ? point : best));
  const focus = at === null || blank ? null : near(shown[0].points, at)[0];
  const move = (event: PointerEvent<SVGSVGElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    if (box.width === 0) return;
    const px = ((event.clientX - box.left) / box.width) * W;
    setAt(x0 + ((px - PAD.left) / (W - PAD.left - PAD.right)) * (x1 - x0));
  };

  return (
    <figure ref={frame} className="min-w-0">
      <div className="relative">
        <svg width={W} height={height} viewBox={`0 0 ${W} ${height}`} role="img" aria-label={label} className="block max-w-full" onPointerMove={move} onPointerLeave={() => setAt(null)}>
          {named(ticks(y0, y1), formatY).map(({ value, text }) => (
            <g key={value}>
              <line x1={PAD.left} x2={W - PAD.right} y1={sy(value)} y2={sy(value)} stroke="rgb(160 172 255 / 0.14)" />
              <text x={PAD.left - 6} y={sy(value) + 3.5} textAnchor="end" className="fill-ink-mute font-mono text-[10px]">
                {(!blank || y) && text}
              </text>
            </g>
          ))}
          {named(ticks(x0, x1, W < 340 ? 3 : 5), formatX).map(({ value, text }) => (
            // A long number in the middle of the last tick would stick out of the picture.
            <text key={value} x={sx(value)} y={height - PAD.bottom + 14} textAnchor={W - sx(value) < 20 ? 'end' : 'middle'} className="fill-ink-mute font-mono text-[10px]">
              {(!blank || x) && text}
            </text>
          ))}
          {blank && (
            <text x={(W + PAD.left) / 2} y={(height - PAD.bottom + PAD.top) / 2 + 4} textAnchor="middle" className="fill-ink-mute text-xs">
              {t(NO_DATA)}
            </text>
          )}
          <text x={(W + PAD.left) / 2} y={height - 5} textAnchor="middle" className="fill-ink-mute text-[10.5px]">
            {xLabel}
          </text>
          <text transform={`rotate(-90) translate(${-(height - PAD.bottom + PAD.top) / 2} 10)`} textAnchor="middle" className="fill-ink-mute text-[10.5px]">
            {yLabel}
          </text>
          {target && (
            <g>
              <line x1={PAD.left} x2={W - PAD.right} y1={sy(target.value)} y2={sy(target.value)} stroke="#b9c0ee" strokeDasharray="4 4" />
              <text x={W - PAD.right} y={sy(target.value) - 4} textAnchor="end" className="fill-ink-dim text-[10.5px]">
                {target.label}
              </text>
            </g>
          )}
          {marker && marker.value >= x0 && marker.value <= x1 && (
            <g>
              <line x1={sx(marker.value)} x2={sx(marker.value)} y1={PAD.top} y2={height - PAD.bottom} stroke="#ffd166" strokeWidth={1.5} />
              <text x={sx(marker.value) + (marker.value > (x0 + x1) / 2 ? -5 : 5)} y={PAD.top + 8} textAnchor={marker.value > (x0 + x1) / 2 ? 'end' : 'start'} className="fill-ink-dim text-[10.5px]">
                {marker.label}
              </text>
            </g>
          )}
          {shown.map((line) => (
            <polyline
              key={line.id}
              points={line.points.filter(([, py]) => Number.isFinite(py)).map(([px, py]) => `${sx(px).toFixed(1)},${sy(py).toFixed(1)}`).join(' ')}
              fill="none"
              stroke={line.color}
              strokeWidth={2}
              strokeLinejoin="round"
              strokeDasharray={line.dashed ? '5 4' : undefined}
            />
          ))}
          {!blank && shown.map((line) => line.points.length === 1 && Number.isFinite(line.points[0][1]) && <circle key={line.id} cx={sx(line.points[0][0])} cy={sy(line.points[0][1])} r={4} fill={line.color} />)}
          {focus !== null && (
            <g>
              <line x1={sx(focus)} x2={sx(focus)} y1={PAD.top} y2={height - PAD.bottom} stroke="rgb(238 240 255 / 0.4)" />
              {shown.map((line) => {
                const [px, py] = near(line.points, focus);
                return Number.isFinite(py) && <circle key={line.id} cx={sx(px)} cy={sy(py)} r={4} fill={line.color} stroke="#0b1030" strokeWidth={2} />;
              })}
            </g>
          )}
        </svg>
        {focus !== null && (
          <div className={cx('pointer-events-none absolute top-1 rounded-lg border border-line bg-night-950/95 px-2 py-1.5 text-[11px] leading-snug', sx(focus) > W / 2 ? 'left-14' : 'right-2')}>
            <div className="text-ink-mute">
              {xLabel}: <span className="font-mono text-ink-dim">{formatX(focus)}</span>
            </div>
            {shown.map((line) => (
              <div key={line.id} className="flex items-center gap-1.5">
                <span className="h-0.5 w-3" style={{ background: line.color }} />
                <span className="font-mono font-semibold text-ink">{formatY(near(line.points, focus)[1])}</span>
                <span className="text-ink-mute">{line.name}</span>
              </div>
            ))}
          </div>
        )}
      </div>
      {lines.length > 1 && <Legend items={lines} />}
    </figure>
  );
}

/** Names the colours. The text keeps the ink colour, so it can be read whatever the series looks like. */
export function Legend({ items }: { items: readonly { id: string; name: string; color: string; dashed?: boolean }[] }) {
  return (
    <figcaption className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-ink-dim">
      {items.map((item) => (
        <span key={item.id} className="inline-flex items-center gap-1.5">
          <span className="w-4 border-t-2" style={{ borderColor: item.color, borderStyle: item.dashed ? 'dashed' : 'solid' }} />
          {item.name}
        </span>
      ))}
    </figcaption>
  );
}

export interface Bar {
  id: string;
  name: string;
  value: number;
  /** What stands at the end of the bar. */
  text: string;
  color?: string;
}

/** Horizontal bars with their names and values, for a handful of things to compare. */
export function Bars({ label, bars, max }: { label: string; bars: readonly Bar[]; max?: number }) {
  const top = max ?? bars.reduce((most, bar) => Math.max(most, bar.value), 0);
  return (
    <ul aria-label={label} className="flex flex-col gap-1.5">
      {bars.map((bar) => (
        <li key={bar.id} className="grid grid-cols-[minmax(70px,30%)_minmax(0,1fr)_auto] items-center gap-2 text-xs">
          <span className="truncate text-ink-dim" title={bar.name}>
            {bar.name}
          </span>
          <span className="h-3.5">
            <span className="block h-full rounded-r" style={{ width: `${top > 0 ? Math.min(100, Math.max(0, (bar.value / top) * 100)) : 0}%`, background: bar.color ?? SERIES[0] }} />
          </span>
          <span className="font-mono text-ink">{bar.text}</span>
        </li>
      ))}
    </ul>
  );
}

interface PixelsProps {
  label: string;
  /** Size of the picture in its own pixels; the screen size comes from `className`. */
  width: number;
  height: number;
  /** Called again whenever this function changes, so wrap it in `useCallback` or `useMemo`. */
  paint: (context: CanvasRenderingContext2D) => void;
  className?: string;
  /** Large, sharp pixels instead of smooth ones. */
  crisp?: boolean;
}

/** A canvas that repaints when its data changes: decision surfaces, attention maps, small images. */
export function Pixels({ label, width, height, paint, className, crisp = true }: PixelsProps) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    // jsdom has no 2D context, and an old device may run out of them.
    const context = canvas.current?.getContext?.('2d');
    if (context) paint(context);
  }, [paint, width, height]);
  return <canvas ref={canvas} width={width} height={height} role="img" aria-label={label} className={cx('block', className)} style={crisp ? { imageRendering: 'pixelated' } : undefined} />;
}

type Rgb = readonly [number, number, number];

const mix = (a: Rgb, b: Rgb, share: number): Rgb => [a[0] + (b[0] - a[0]) * share, a[1] + (b[1] - a[1]) * share, a[2] + (b[2] - a[2]) * share];
const SURFACE: Rgb = [20, 26, 74];
const BLUE: Rgb = [63, 178, 235];
const PINK: Rgb = [236, 98, 170];

/** Amount: from the panel colour to a bright blue. `share` is 0..1. */
export function amount(share: number): Rgb {
  return mix(SURFACE, BLUE, Math.min(1, Math.max(0, share)));
}

/** Sign and size: pink below zero, the panel colour at zero, blue above. `value` is -1..1. */
export function signed(value: number): Rgb {
  const clamped = Math.min(1, Math.max(-1, value));
  return mix(SURFACE, clamped < 0 ? PINK : BLUE, Math.abs(clamped));
}

export function css([r, g, b]: Rgb): string {
  return `rgb(${Math.round(r)} ${Math.round(g)} ${Math.round(b)})`;
}
