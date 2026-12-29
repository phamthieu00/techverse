import { SERIES } from '../../../../bench';
import type { Flow, Kind, Places } from '../flow';
import { blockOf } from '../flow';
import { curve, entryPoint, exitPoint, heightOf, pointAt } from '../geometry';
import type { StreamRun, Visit } from '../stream';

export const KIND_COLOR: Readonly<Record<Kind, string>> = { question: SERIES[0], order: SERIES[2], dispute: SERIES[4] };

/** Every kind has a shape as well as a colour, and a wrong draft is crossed out. */
export function Mark({ kind, wrong = false, x = 0, y = 0 }: { kind: Kind; wrong?: boolean; x?: number; y?: number }) {
  const look = { fill: wrong ? '#0b1030' : KIND_COLOR[kind], stroke: wrong ? '#ff6b6b' : '#060918', strokeWidth: wrong ? 1.6 : 1 };
  return (
    <g transform={`translate(${x.toFixed(1)} ${y.toFixed(1)})`}>
      {kind === 'question' && <circle r={5} {...look} />}
      {kind === 'order' && <rect x={-4.6} y={-4.6} width={9.2} height={9.2} rx={1} {...look} />}
      {kind === 'dispute' && <path d="M0 -5.8 L5.6 4.4 L-5.6 4.4 Z" {...look} />}
      {wrong && <path d="M-2 -2 L2 2 M2 -2 L-2 2" stroke="#ff6b6b" strokeWidth={1.4} />}
    </g>
  );
}

/** Seconds a request is seen on its wire, at most. It then sits at the block until the block is done. */
const TRAVEL_S = 1.2;
const HOLD = 9;

interface Props {
  run: StreamRun;
  flow: Flow;
  places: Places;
  now: number;
}

/** The requests that are under way at this moment. */
export function Requests({ run, flow, places, now }: Props) {
  const moving: { visit: Visit; share: number }[] = [];
  const sitting = new Map<string, Visit[]>();
  for (const visit of run.visits) {
    if (visit.start - 0.2 > now) continue;
    const arrives = visit.start + Math.min(TRAVEL_S, Math.max(0.6, (visit.end - visit.start) / 2));
    if (now < arrives) moving.push({ visit, share: (now - visit.start + 0.2) / (arrives - visit.start + 0.2) });
    else if (now < visit.end) sitting.set(visit.block, [...(sitting.get(visit.block) ?? []), visit]);
  }
  const keyOf = (visit: Visit) => `${visit.task}${visit.copy}-${visit.block}-${visit.start}`;
  return (
    <g>
      {moving.map(({ visit, share }) => {
        const from = blockOf(flow, visit.from);
        const to = blockOf(flow, visit.block);
        if (!from || !to || !places[from.id] || !places[to.id]) return null;
        const at = pointAt(curve(exitPoint(places[from.id], from, visit.port), entryPoint(places[to.id], to)), share);
        return <Mark key={keyOf(visit)} kind={visit.kind} wrong={visit.carries === 'wrong'} x={at.x} y={at.y} />;
      })}
      {[...sitting].map(([id, visits]) => {
        const block = blockOf(flow, id);
        const place = places[id];
        if (!block || !place) return null;
        const y = place.y + heightOf(block) + 9;
        return (
          <g key={id}>
            {visits.slice(0, HOLD).map((visit, index) => (
              <Mark key={keyOf(visit)} kind={visit.kind} wrong={visit.carries === 'wrong'} x={place.x + 10 + index * 12} y={y} />
            ))}
            {visits.length > HOLD && (
              <text x={place.x + 10 + HOLD * 12 - 4} y={y + 4} className="fill-ink font-mono text-[11px]">
                +{visits.length - HOLD}
              </text>
            )}
          </g>
        );
      })}
    </g>
  );
}
