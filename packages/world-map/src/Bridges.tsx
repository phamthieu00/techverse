import { memo } from 'react';
import type { Point } from './iso';

export interface BridgeEnd {
  x: number;
  y: number;
  /** Half-width of the island at this end, in world pixels. */
  radius: number;
  color: string;
}

export interface BridgeShape {
  id: string;
  d: string;
  start: Point;
  end: Point;
  mid: Point;
  piers: Point[];
}

/** A gently arched span from the rim of one island to the rim of another. */
export function bridgeShape(id: string, a: BridgeEnd, b: BridgeEnd, arch = 0.1): BridgeShape {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const length = Math.hypot(dx, dy) || 1;
  const [ux, uy] = [dx / length, dy / length];
  // Islands are twice as wide as they are deep on screen, hence the halved y reach.
  const start: Point = [a.x + ux * a.radius * 0.8, a.y + uy * a.radius * 0.4 + 14];
  const end: Point = [b.x - ux * b.radius * 0.8, b.y - uy * b.radius * 0.4 + 14];
  const span = Math.hypot(end[0] - start[0], end[1] - start[1]);
  const control: Point = [(start[0] + end[0]) / 2, (start[1] + end[1]) / 2 - span * arch];
  const at = (t: number): Point => [
    (1 - t) * (1 - t) * start[0] + 2 * (1 - t) * t * control[0] + t * t * end[0],
    (1 - t) * (1 - t) * start[1] + 2 * (1 - t) * t * control[1] + t * t * end[1],
  ];
  const r = (value: number) => Math.round(value * 10) / 10;
  return {
    id,
    d: `M${r(start[0])} ${r(start[1])} Q${r(control[0])} ${r(control[1])} ${r(end[0])} ${r(end[1])}`,
    start,
    end,
    mid: at(0.5),
    piers: [at(0.28), at(0.5), at(0.72)],
  };
}

export interface BridgeView {
  shape: BridgeShape;
  fromColor: string;
  toColor: string;
  /** `route` bridges carry the active mission. */
  state: 'idle' | 'dim' | 'active' | 'route';
}

interface BridgesProps {
  width: number;
  height: number;
  bridges: BridgeView[];
  /** Mission legs between islands that have no bridge of their own. */
  flights: BridgeShape[];
  onHover: (id: string | null) => void;
  onSelect: (id: string) => void;
}

/** The spans between territories. Their lights run from one domain's colour to the other's. */
export const Bridges = memo(function Bridges({ width, height, bridges, flights, onHover, onSelect }: BridgesProps) {
  return (
    <svg className="tv-bridges" width={width} height={height} viewBox={`0 0 ${width} ${height}`} aria-hidden="true">
      <defs>
        {bridges.map(({ shape, fromColor, toColor }) => (
          <linearGradient
            key={shape.id}
            id={`tv-bridge-${shape.id}`}
            gradientUnits="userSpaceOnUse"
            x1={shape.start[0]}
            y1={shape.start[1]}
            x2={shape.end[0]}
            y2={shape.end[1]}
          >
            <stop offset="0" stopColor={fromColor} />
            <stop offset="1" stopColor={toColor} />
          </linearGradient>
        ))}
      </defs>
      {bridges.map(({ shape, state }) => (
        <g key={shape.id} className={`tv-bridge tv-bridge--${state}`}>
          {shape.piers.map(([x, y], index) => (
            <rect key={index} x={x - 2.5} y={y} width={5} height={70} fill="url(#tv-pier)" />
          ))}
          <path d={shape.d} fill="none" stroke="#0d1030" strokeWidth={15} strokeLinecap="round" />
          <path d={shape.d} fill="none" stroke="#4a5296" strokeWidth={10} strokeLinecap="round" />
          <path d={shape.d} fill="none" stroke="#1b2052" strokeWidth={6} strokeLinecap="round" />
          <path className="tv-bridge-lights" d={shape.d} fill="none" stroke={`url(#tv-bridge-${shape.id})`} strokeWidth={2.4} strokeLinecap="round" strokeDasharray="1 15" />
          {state === 'route' && (
            <path className="tv-route" d={shape.d} fill="none" stroke="#ffd166" strokeWidth={3.2} strokeLinecap="round" strokeDasharray="12 14" />
          )}
          <path
            className="tv-bridge-hit"
            d={shape.d}
            fill="none"
            stroke="transparent"
            strokeWidth={34}
            onPointerEnter={() => onHover(shape.id)}
            onPointerLeave={() => onHover(null)}
            onClick={(event) => {
              event.stopPropagation();
              onSelect(shape.id);
            }}
          />
        </g>
      ))}
      {flights.map((shape) => (
        <path key={shape.id} className="tv-route" d={shape.d} fill="none" stroke="#ffd166" strokeWidth={2.6} strokeLinecap="round" strokeDasharray="2 12" opacity={0.85} />
      ))}
    </svg>
  );
});
