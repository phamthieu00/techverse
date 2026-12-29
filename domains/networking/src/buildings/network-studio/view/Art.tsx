import { memo, type ReactNode } from 'react';
import type { Mood } from '../engine/studio';
import type { ModelId } from '../model/catalog';
import type { Detail } from './geometry';

/** Drawings of everything in the catalog, 60 wide and 44 high around the point 0, 0. They have to be told apart at half that size. */

const FACE = '#2a3477';
const EDGE = '#7f8de0';
const DARK = '#080c28';
const LIGHT = '#dfe4ff';
const BLUE = '#4fd1ff';
const MINT = '#7df9c9';

interface ArtProps {
  model: ModelId;
  /** Without power everything goes dark. */
  on?: boolean;
  mood?: Mood;
}

/** What a screen shows: the face of whoever sits in front of it. */
function Screen({ x, y, width, height, on, mood }: { x: number; y: number; width: number; height: number; on: boolean; mood: Mood }) {
  const [cx, cy] = [x + width / 2, y + height / 2];
  const color = mood === 'bad' ? '#ff8f8f' : mood === 'good' ? MINT : '#ffd166';
  return (
    <>
      <rect x={x} y={y} width={width} height={height} rx={2.5} fill={!on ? DARK : mood === 'bad' ? '#431a38' : mood === 'good' ? '#0f3f5e' : '#1f2867'} stroke={EDGE} strokeWidth={1.6} />
      {on && mood !== 'idle' && (
        <g fill="none" stroke={color} strokeWidth={1.8} strokeLinecap="round">
          <path d={`M${cx - 4} ${cy - 3.5}v1.4M${cx + 4} ${cy - 3.5}v1.4`} />
          <path d={mood === 'good' ? `M${cx - 5} ${cy + 2}q5 5 10 0` : mood === 'bad' ? `M${cx - 5} ${cy + 5}q5-5 10 0` : `M${cx - 4} ${cy + 3.5}h8`} />
        </g>
      )}
    </>
  );
}

function Waves({ y, on }: { y: number; on: boolean }) {
  return <path d={`M-4 ${y}a5.6 5.6 0 0 1 8 0M-8.5 ${y - 4.5}a12 12 0 0 1 17 0M-13 ${y - 9}a18.4 18.4 0 0 1 26 0`} fill="none" stroke={on ? MINT : '#4a5596'} strokeWidth={2.2} strokeLinecap="round" />;
}

/** Rows of sockets. One dashed line is a whole row, which keeps a room full of switches cheap to draw. */
function Sockets({ rows, count, top, on }: { rows: number; count: number; top: number; on: boolean }) {
  const pitch = 46 / count;
  return (
    <>
      {Array.from({ length: rows }, (_, row) => (
        <g key={row} fill="none">
          <path d={`M-23 ${top + row * 7.4}h46`} stroke={DARK} strokeWidth={4.6} strokeDasharray={`${pitch * 0.72} ${pitch * 0.28}`} />
          <path d={`M-23 ${top + 3.4 + row * 7.4}h46`} stroke={on ? '#3ddc97' : '#46518f'} strokeWidth={1.1} strokeDasharray={`${pitch * 0.36} ${pitch * 0.64}`} />
        </g>
      ))}
    </>
  );
}

function Switch({ size, rows, count, poe, on }: { size: string; rows: number; count: number; poe: boolean; on: boolean }) {
  const height = 13 + rows * 7.4;
  const top = -height / 2;
  return (
    <>
      <rect x={-28} y={top} width={56} height={height} rx={3} fill={FACE} stroke={EDGE} strokeWidth={1.5} />
      <text x={-23} y={top + 8.6} fill={LIGHT} fontSize={8.4} fontWeight={700} className="ns-digits">
        {size}
      </text>
      {poe && <path d={`M20 ${top + 2}l-4 4.4h3l-1.4 3.6 4.4-4.8h-3z`} fill={on ? '#ffd166' : '#59639f'} />}
      <Sockets rows={rows} count={count} top={top + 13} on={on} />
    </>
  );
}

function draw(model: ModelId, on: boolean, mood: Mood): ReactNode {
  switch (model) {
    case 'internet':
      return (
        <>
          <path d="M-18 17a12.5 12.5 0 0 1-2.5-24.7A16 16 0 0 1 9.5-14.5 13 13 0 0 1 21-7.5 12.4 12.4 0 0 1 18.5 17z" fill="#22308a" stroke="#9aa9ff" strokeWidth={1.7} />
          <g fill="none" stroke={BLUE} strokeWidth={1.6}>
            <circle cx={0} cy={3} r={9} />
            <ellipse cx={0} cy={3} rx={3.8} ry={9} />
            <path d="M-9 3h18" />
          </g>
        </>
      );
    case 'wifi-router':
      return (
        <>
          <path d="M-18 5l-5-23M18 5l5-23" stroke={EDGE} strokeWidth={3} strokeLinecap="round" />
          <Waves y={-1} on={on} />
          <rect x={-25} y={4} width={50} height={15} rx={5} fill={FACE} stroke={EDGE} strokeWidth={1.5} />
          <path d="M-17 11.5h.1M-10 11.5h.1M-3 11.5h.1" stroke={on ? MINT : '#46518f'} strokeWidth={3.4} strokeLinecap="round" />
          <path d="M6 11.5h12" stroke={DARK} strokeWidth={5} strokeDasharray="3.2 1.2" />
        </>
      );
    case 'router':
      return (
        <>
          <path d="M-27-5V8c0 6.6 12 12 27 12S27 14.6 27 8V-5z" fill="#1e2763" stroke={EDGE} strokeWidth={1.5} />
          <ellipse cx={0} cy={-5} rx={27} ry={13} fill="#3a48a6" stroke={EDGE} strokeWidth={1.5} />
          <path d="M-19-5h11m-4-3l4 3-4 3M19-5H8m4-3l-4 3 4 3M0-8v-6m-4 2.5l4-3 4 3M0-2v6m-4-2.5l4 3 4-3" fill="none" stroke={LIGHT} strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round" />
          <path d="M-9 14.5h.1M0 15.5h.1M9 14.5h.1" stroke={on ? MINT : '#46518f'} strokeWidth={3} strokeLinecap="round" />
        </>
      );
    case 'firewall':
      return (
        <>
          <rect x={-26} y={-19} width={52} height={38} rx={3} fill="#a14a3f" stroke="#ff9d84" strokeWidth={1.5} />
          <path d="M-26-9.5h52M-26 0h52M-26 9.5h52M-9-19v9.5M9-19v9.5M-17-9.5V0M17-9.5V0M-9 0v9.5M9 0v9.5M-17 9.5V19M17 9.5V19" stroke="#ffb7a2" strokeWidth={1.2} opacity={0.75} />
          <path d="M0-14l12 4v8c0 8-5 12.5-12 16-7-3.5-12-8-12-16v-8z" fill="#2b1631" stroke="#ffd166" strokeWidth={1.8} />
          <path d="M-5-1l4 4.5 6.5-8" fill="none" stroke={on ? MINT : '#7a6a86'} strokeWidth={2.3} strokeLinecap="round" strokeLinejoin="round" />
        </>
      );
    case 'l3-switch':
      return (
        <>
          <rect x={-29} y={-22} width={58} height={44} rx={3} fill="#33408f" stroke="#a9b8ff" strokeWidth={1.8} />
          <rect x={-29} y={-22} width={58} height={17} rx={3} fill="#4656bd" />
          <path d="M-11-16.5H11m-3.5-2.8l3.5 2.8-3.5 2.8M11-10.5H-11m3.5-2.8l-3.5 2.8 3.5 2.8" fill="none" stroke="#ffffff" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" />
          <Sockets rows={3} count={12} top={0} on={on} />
        </>
      );
    case 'switch-8':
      return <Switch size="8" rows={1} count={8} poe={false} on={on} />;
    case 'switch-24':
      return <Switch size="24" rows={2} count={12} poe on={on} />;
    case 'switch-48':
      return <Switch size="48" rows={4} count={12} poe on={on} />;
    case 'ap':
      return (
        <>
          <Waves y={-2} on={on} />
          <path d="M-22 9c0 6 10 10 22 10s22-4 22-10z" fill="#aab4e8" />
          <ellipse cx={0} cy={8} rx={22} ry={8} fill="#f3f5ff" />
          <circle cx={0} cy={8} r={3} fill={on ? '#3ddc97' : '#7480bd'} />
        </>
      );
    case 'pc':
      return (
        <>
          <path d="M0 8v7M-9 16H9" stroke={EDGE} strokeWidth={3.5} strokeLinecap="round" />
          <Screen x={-21} y={-21} width={42} height={29} on={on} mood={mood} />
          <path d="M-17 20.5h34" stroke={LIGHT} strokeWidth={3} strokeLinecap="round" opacity={0.85} />
        </>
      );
    case 'laptop':
      return (
        <>
          <Screen x={-19} y={-18} width={38} height={27} on={on} mood={mood} />
          <path d="M-28 17l7-7h42l7 7z" fill="#9aa7ee" />
          <path d="M-15 13.5h30" stroke="#4a5596" strokeWidth={2} strokeDasharray="3 1.5" />
        </>
      );
    case 'mobile':
      return (
        <>
          <Screen x={-19} y={-20} width={25} height={38} on={on} mood={mood} />
          <rect x={9} y={-6} width={14} height={25} rx={3} fill={on ? '#16205c' : DARK} stroke={LIGHT} strokeWidth={1.6} />
          <path d="M14.5 15.5h3" stroke={LIGHT} strokeWidth={1.4} strokeLinecap="round" />
        </>
      );
    case 'phone':
      return (
        <>
          <path d="M-21 19l5-21h32l5 21z" fill={FACE} stroke={EDGE} strokeWidth={1.5} strokeLinejoin="round" />
          <rect x={-10} y={1.5} width={20} height={5} rx={1.2} fill={on ? (mood === 'bad' ? '#ff8f8f' : MINT) : DARK} />
          <path d="M-9 10.5h18M-10 14.5h20" stroke={LIGHT} strokeWidth={2} strokeDasharray="3 4.5" />
          <path d="M-24-7c0-14 10-10 11-5h26c1-5 11-9 11 5" fill="none" stroke={LIGHT} strokeWidth={6} strokeLinecap="round" strokeLinejoin="round" />
        </>
      );
    case 'printer':
      return (
        <>
          <path d="M-15-6v-14h30v14" fill="#ffffff" stroke="#9aa5dd" strokeWidth={1.2} />
          <rect x={-26} y={-8} width={52} height={21} rx={4} fill="#c3ccf8" />
          <path d="M-18 6h36" stroke="#3c467f" strokeWidth={4} strokeLinecap="round" />
          <path d="M-14 6h28v14h-28z" fill="#ffffff" />
          <path d="M-9 11.5H8M-9 16H3" stroke="#9aa5dd" strokeWidth={1.8} />
          <circle cx={19.5} cy={-2.5} r={2.2} fill={on ? '#1faf73' : '#59639f'} />
        </>
      );
    case 'camera':
      return (
        <>
          <path d="M-20-20v14M-20-13h10" stroke={EDGE} strokeWidth={4} strokeLinecap="round" />
          <path d="M-14-15l31 7a4 4 0 0 1 3 5l-2.5 10a4 4 0 0 1-5 3l-31-7z" fill={LIGHT} />
          <circle cx={13.5} cy={1} r={7.5} fill={DARK} stroke="#7f8de0" strokeWidth={1.5} />
          <circle cx={13.5} cy={1} r={3.2} fill={on ? BLUE : '#2a3163'} />
          <circle cx={-10} cy={-6} r={2.6} fill={on && mood === 'good' ? '#ff4d4d' : '#8c97d0'} />
        </>
      );
    case 'server':
      return (
        <>
          <rect x={-17} y={-22} width={34} height={44} rx={3} fill={FACE} stroke={EDGE} strokeWidth={1.5} />
          {[-18, -7.5, 3].map((y) => (
            <g key={y}>
              <rect x={-13} y={y} width={26} height={8} rx={1.5} fill={DARK} />
              <path d={`M-9 ${y + 4}h11`} stroke="#59639f" strokeWidth={1.6} />
              <circle cx={8.5} cy={y + 4} r={1.7} fill={on ? '#3ddc97' : '#46518f'} />
            </g>
          ))}
          <path d="M-8 16.5H8" stroke={EDGE} strokeWidth={2} strokeDasharray="2 1.5" />
        </>
      );
    case 'nas':
      return (
        <>
          <rect x={-26} y={-17} width={52} height={35} rx={4} fill="#39306f" stroke="#b99cff" strokeWidth={1.5} />
          {[-21, -10.5, 0, 10.5].map((x) => (
            <g key={x}>
              <rect x={x} y={-12} width={8.5} height={20} rx={1.2} fill={DARK} stroke="#7a69c4" strokeWidth={0.9} />
              <path d={`M${x + 4.25} -8.5v5`} stroke={on ? '#c4a1ff' : '#4d4585'} strokeWidth={2} strokeLinecap="round" />
            </g>
          ))}
          <path d="M-20 13h26" stroke="#7a69c4" strokeWidth={2} strokeLinecap="round" />
          <circle cx={18} cy={13} r={1.8} fill={on ? '#3ddc97' : '#59639f'} />
        </>
      );
  }
}

export const Art = memo(function Art({ model, on = true, mood = 'idle' }: ArtProps) {
  return <g opacity={on ? 1 : 0.45}>{draw(model, on, mood)}</g>;
});

/** The same drawing on its own, for lists and buttons. */
export function ArtIcon({ model, size = 40 }: { model: ModelId; size?: number }) {
  return (
    <svg width={size} height={(size * 48) / 64} viewBox="-32 -24 64 48" aria-hidden="true" focusable="false">
      <Art model={model} mood="good" />
    </svg>
  );
}

export type Sign = 'good' | 'bad' | 'waiting' | 'booting' | 'off';

/** The state of a device in one sign. Each has a shape of its own, for everybody who cannot tell the colours apart. */
export const Mark = memo(function Mark({ sign }: { sign: Sign }) {
  switch (sign) {
    case 'good':
      return (
        <g>
          <circle r={7.5} fill="#3ddc97" stroke="#060918" strokeWidth={1.5} />
          <path d="M-3.5 0l2.5 3 4.5-5.5" fill="none" stroke="#04140d" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round" />
        </g>
      );
    case 'bad':
      return (
        <g>
          <path d="M0-10L10.5 8h-21z" fill="#ff6b6b" stroke="#060918" strokeWidth={1.5} strokeLinejoin="round" />
          <path d="M0-4v5.5M0 5v.1" fill="none" stroke="#2a0509" strokeWidth={2.4} strokeLinecap="round" />
        </g>
      );
    case 'waiting':
      return (
        <g>
          <circle r={7} fill="#0b1030" stroke="#ffd166" strokeWidth={1.8} />
          <path className="ns-turn" d="M0-3.8V0l2.8 1.8" fill="none" stroke="#ffd166" strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round" />
        </g>
      );
    case 'booting':
      return (
        <g className="ns-pulse">
          <rect x={-8} y={-5} width={16} height={10} rx={5} fill="#ffd166" stroke="#060918" strokeWidth={1.5} />
          <path d="M-3.5 0h.1M0 0h.1M3.5 0h.1" stroke="#2c2203" strokeWidth={2.2} strokeLinecap="round" />
        </g>
      );
    case 'off':
      return (
        <g>
          <rect x={-7} y={-7} width={14} height={14} rx={3} fill="#1b2150" stroke="#9aa5dd" strokeWidth={1.5} />
          <path d="M0-4.5V0M-2.7-2.8a4 4 0 1 0 5.4 0" fill="none" stroke="#dfe4ff" strokeWidth={1.6} strokeLinecap="round" />
        </g>
      );
  }
});

// --- Cables ----------------------------------------------------------------------------------

export type Look = 'dead' | 'waking' | 'blocked' | 'radio' | 'routed' | 'trunk' | 'access';

const DASH: Partial<Record<Look, string>> = { waking: '2 7', blocked: '6 7', radio: '0.5 8', routed: '15 5 2 5' };

interface CableProps {
  id: string;
  d: string;
  look: Look;
  color: string;
  fibre: boolean;
  chosen: boolean;
  /** Something passed a moment ago. Only used when there are no moving dots. */
  busy: boolean;
  detail: Detail;
  /** Where the sign of a closed cable goes. */
  x: number;
  y: number;
}

export const CableLine = memo(function CableLine({ id, d, look, color, fibre, chosen, busy, detail, x, y }: CableProps) {
  const wide = detail === 'full' ? 1 : detail === 'some' ? 1.25 : 2.6;
  const width = (look === 'trunk' ? 5.4 : look === 'dead' || look === 'radio' ? 2.4 : 3.2) * wide;
  return (
    <g data-cable={look === 'radio' ? undefined : id} data-look={look} data-busy={busy || undefined} fill="none" strokeLinecap="round">
      {look !== 'radio' && <path d={d} className="ns-grab" vectorEffect="non-scaling-stroke" />}
      {(chosen || busy) && <path d={d} stroke={chosen ? '#ffffff' : color} strokeWidth={width + 6 * wide} opacity={chosen ? 0.6 : 0.4} />}
      {fibre && look !== 'dead' && <path d={d} stroke="#ffe28a" strokeWidth={width + 5 * wide} opacity={0.3} />}
      {detail === 'full' && look !== 'radio' && <path d={d} stroke="#04061a" strokeWidth={width + 2} opacity={0.6} />}
      <path d={d} stroke={color} strokeWidth={width} strokeDasharray={DASH[look]} opacity={look === 'dead' || look === 'waking' ? 0.7 : 1} />
      {look === 'trunk' && detail !== 'spots' && <path d={d} stroke="#141a4a" strokeWidth={1.8 * wide} />}
      {look === 'blocked' && (
        <g transform={`translate(${x} ${y}) scale(${wide})`}>
          <circle r={8} fill="#2a1609" stroke="#ff9a3d" strokeWidth={2} />
          <path d="M-4 0h8" stroke="#ff9a3d" strokeWidth={3} />
        </g>
      )}
    </g>
  );
});
