import { useCallback, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { useT } from '@techverse/i18n';
import { Pixels, SERIES, useWidth } from '../../../bench';
import { assign } from '../engine/kmeans';
import { useNumbers } from '../numbers';
import { PLANE, SHOPPERS, VIEWS, type Shopper } from './shoppers';
import type { GroupState } from './task';
import { TEXT } from './text';

const PAD = { left: 52, right: 10, top: 10, bottom: 34 };
const GRID = { across: 64, up: 44 };
export const NAMES = ['A', 'B', 'C', 'D', 'E'] as const;

/** A shape for each group, so that nobody has to tell them apart by colour. */
const SHAPES = [
  'M-3.6 0a3.6 3.6 0 1 0 7.2 0a3.6 3.6 0 1 0 -7.2 0z',
  'M-3.2 -3.2h6.4v6.4h-6.4z',
  'M0 -4.2l4 7h-8z',
  'M0 -4.6l4.6 4.6l-4.6 4.6l-4.6 -4.6z',
  'M-1.4 -4.2h2.8v2.8h2.8v2.8h-2.8v2.8h-2.8v-2.8h-2.8v-2.8h2.8z',
] as const;

export function GroupMark({ group }: { group: number }) {
  return (
    <svg viewBox="-6 -6 12 12" className="h-4 w-4 flex-none" aria-hidden="true">
      <path d={SHAPES[group]} fill={SERIES[group]} />
    </svg>
  );
}

const rgb = (hex: string) => [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16));

interface PlaneProps {
  state: GroupState;
  reducedMotion: boolean;
  onMove: (index: number, to: Shopper) => void;
}

/** All customers on one plane. The tinted areas belong to the nearest centre, as the algorithm measures distance. */
export function Plane({ state, reducedMotion, onMove }: PlaneProps) {
  const t = useT();
  const { n } = useNumbers();
  const { centres, groups, scaled } = state;
  const picture = useRef<SVGSVGElement>(null);
  const frame = useRef<HTMLDivElement>(null);
  const W = useWidth(frame, 560);
  const H = Math.round(Math.min(440, Math.max(280, 0.7 * W)));
  const x = (visits: number) => PAD.left + (visits / PLANE.visits) * (W - PAD.left - PAD.right);
  const y = (spend: number) => H - PAD.bottom - (spend / PLANE.spend) * (H - PAD.top - PAD.bottom);
  const [held, setHeld] = useState<number | null>(null);

  const paint = useCallback(
    (context: CanvasRenderingContext2D) => {
      const { see } = VIEWS[scaled ? 'scaled' : 'plain'];
      const cells = Array.from({ length: GRID.across * GRID.up }, (_, i) =>
        see({ visits: (((i % GRID.across) + 0.5) / GRID.across) * PLANE.visits, spend: (1 - (Math.floor(i / GRID.across) + 0.5) / GRID.up) * PLANE.spend }),
      );
      const image = context.createImageData(GRID.across, GRID.up);
      assign(cells, centres.map(see)).forEach((group, i) => image.data.set([...rgb(SERIES[group]), 46], i * 4));
      context.putImageData(image, 0, 0);
    },
    [centres, scaled],
  );

  const drag = (event: PointerEvent) => {
    const box = picture.current?.getBoundingClientRect();
    if (held === null || !box || box.width === 0) return;
    const px = ((event.clientX - box.left) / box.width) * W;
    const py = ((event.clientY - box.top) / box.height) * H;
    onMove(held, { visits: ((px - PAD.left) / (W - PAD.left - PAD.right)) * PLANE.visits, spend: ((H - PAD.bottom - py) / (H - PAD.top - PAD.bottom)) * PLANE.spend });
  };
  const nudge = (index: number) => (event: KeyboardEvent) => {
    const far = event.shiftKey ? 4 : 1;
    const step = { ArrowLeft: [-0.5, 0], ArrowRight: [0.5, 0], ArrowUp: [0, 150], ArrowDown: [0, -150] }[event.key];
    if (!step) return;
    event.preventDefault();
    onMove(index, { visits: centres[index].visits + far * step[0], spend: centres[index].spend + far * step[1] });
  };
  const said = (centre: Shopper) => t(TEXT.centreAt, { visits: n(centre.visits, 1), spend: n(centre.spend) });

  return (
    <div ref={frame} className="relative min-w-0">
      <div className="absolute" style={{ left: `${(100 * PAD.left) / W}%`, right: `${(100 * PAD.right) / W}%`, top: `${(100 * PAD.top) / H}%`, bottom: `${(100 * PAD.bottom) / H}%` }}>
        <Pixels label={t(TEXT.planeLabel, { k: centres.length })} width={GRID.across} height={GRID.up} paint={paint} className="h-full w-full rounded" />
      </div>
      <svg ref={picture} width={W} height={H} viewBox={`0 0 ${W} ${H}`} className="relative block max-w-full touch-pan-y select-none" onPointerMove={drag} onPointerUp={() => setHeld(null)} onPointerCancel={() => setHeld(null)}>
        <g aria-hidden="true" className="fill-ink-mute font-mono text-[10px]">
          {[0, 5, 10, 15, 20].map((visits) => (
            <text key={visits} x={x(visits)} y={H - PAD.bottom + 14} textAnchor="middle">
              {visits}
            </text>
          ))}
          {[0, 2_000, 4_000, 6_000].map((spend) => (
            <text key={spend} x={PAD.left - 6} y={y(spend) + 3.5} textAnchor="end">
              {n(spend)}
            </text>
          ))}
          <text x={(W + PAD.left) / 2} y={H - 5} textAnchor="middle" className="font-sans text-[11px]">
            {t(TEXT.visitsAxis)}
          </text>
          <text transform={`rotate(-90) translate(${-(H - PAD.bottom + PAD.top) / 2} 10)`} textAnchor="middle" className="font-sans text-[11px]">
            {t(TEXT.spendAxis)}
          </text>
          {SHOPPERS.map((shopper, i) => (
            <path key={i} d={SHAPES[groups[i]]} transform={`translate(${x(shopper.visits).toFixed(1)} ${y(shopper.spend).toFixed(1)})`} fill={SERIES[groups[i]]} fillOpacity={0.9} />
          ))}
        </g>
        {centres.map((centre, i) => (
          <g
            key={i}
            role="slider"
            tabIndex={0}
            aria-label={t(TEXT.centre, { name: NAMES[i] })}
            aria-valuenow={Math.round(centre.visits)}
            aria-valuemin={0}
            aria-valuemax={PLANE.visits}
            aria-valuetext={said(centre)}
            className="cursor-grab touch-none outline-none [&:focus-visible>circle]:stroke-ink"
            style={{ transform: `translate(${x(centre.visits)}px, ${y(centre.spend)}px)`, transition: reducedMotion || held !== null ? undefined : 'transform 0.35s ease' }}
            onPointerDown={(event) => {
              picture.current?.setPointerCapture?.(event.pointerId);
              setHeld(i);
            }}
            onKeyDown={nudge(i)}
          >
            <circle r={20} fill="transparent" />
            <circle r={12} fill="#0b1030" stroke={SERIES[i]} strokeWidth={3} />
            <text y={4} textAnchor="middle" className="fill-ink font-display text-[12px] font-bold">
              {NAMES[i]}
            </text>
          </g>
        ))}
      </svg>
    </div>
  );
}
