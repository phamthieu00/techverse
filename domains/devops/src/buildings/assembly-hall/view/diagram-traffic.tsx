import { memo, useEffect, useRef } from 'react';
import type { Wire } from '../engine/flow';
import type { PartId } from '../model/plan';
import { along, frequency, thickness, trackOf, widthOf, type Layout, type Track } from './geometry';

/** Kinds of traffic differ in colour and in the line itself. */
export const WIRE: Record<Wire['kind'], { color: string; dot: string; dash?: string }> = {
  web: { color: '#4fd1ff', dot: '#d3f4ff' },
  data: { color: '#7df9c9', dot: '#e2fff4' },
  job: { color: '#c4a1ff', dot: '#efe4ff', dash: '7 5' },
};
const LOST = '#ff6b6b';

interface WiresProps {
  wires: Wire[];
  layout: Layout;
  focus: PartId | null;
  /** Requests are turned away where this wire ends. */
  culprit: PartId | null;
  /** Numbers and arrows instead of dots. */
  still: boolean;
  /** The rate of each wire, without a unit. */
  labels: string[];
}

/** Copies for a replica and jobs for a worker wait. Everything else that does not fit is turned away. */
const refused = ({ to, kind }: Wire, culprit: PartId | null): boolean => to === culprit && (kind !== 'job' || to === 'queue');

const key = ({ from, to, kind }: Wire) => `${from}~${to}~${kind}`;

/** The wires themselves. They change with the load, a few times a second at most. */
export const Wires = memo(function Wires({ wires, layout, focus, culprit, still, labels }: WiresProps) {
  const { compact } = layout;
  const tip = compact ? 5 : 8;
  return (
    <g pointerEvents="none" fill="none" strokeLinejoin="round">
      {wires.map((wire, index) => {
        const { from, to, kind, rps } = wire;
        const track = trackOf(layout, from, to);
        const { color, dash } = WIRE[kind];
        const width = thickness(rps, compact);
        const near = focus !== null && (from === focus || to === focus);
        const { end, heading } = track;
        const side = tip * 0.62;
        const back = { x: end.x - heading.x * tip, y: end.y - heading.y * tip };
        const { label } = track;
        const number = labels[index];
        const longer = `${number}/s`;
        return (
          <g key={key(wire)} data-wire={`${from}~${to}`} data-kind={kind} opacity={rps > 0 ? 1 : 0.45}>
            <path d={track.d} stroke="#0b0d24" strokeWidth={width + (compact ? 2.5 : 4)} opacity={0.75} />
            <path d={track.d} stroke={color} strokeWidth={width} strokeDasharray={dash} opacity={near ? 1 : 0.5} />
            <path d={`M${end.x} ${end.y}L${back.x - heading.y * side} ${back.y + heading.x * side}L${back.x + heading.y * side} ${back.y - heading.x * side}z`} fill={refused(wire, culprit) ? LOST : color} stroke="#0b0d24" strokeWidth={0.8} />
            {(still || near) && label && rps > 0 && <text x={label.x} y={label.y} textAnchor={label.anchor} className={compact ? 'ah-flow ah-flow-small' : 'ah-flow'} fill={WIRE[kind].dot}>{label.room >= widthOf(longer, compact ? 11 : 12.5) + 9 ? longer : number}</text>}
          </g>
        );
      })}
    </g>
  );
});

const SPACE = 'http://www.w3.org/2000/svg';
/** How far a request that is turned away gets back, before it is gone. */
const TURN = 46;

/** Spread evenly, and the same every time: of ten dots, the share that fails is the share of failed requests. */
const fails = (dot: number, errors: number): boolean => (((dot * 0.618034) % 1) + 1) % 1 < errors;

interface DotsProps {
  wires: Wire[];
  layout: Layout;
  /** Where requests fail, and how many of them, 0..1. */
  culprit: PartId | null;
  errors: number;
}

/**
 * The moving part. Up to a hundred dots change place sixty times a second, so
 * they are moved by hand, past React. Each wire has a phase that only grows:
 * when the load changes, the dots move closer together and none of them jumps.
 */
export function Dots(props: DotsProps) {
  const layer = useRef<SVGGElement>(null);
  const latest = useRef(props);
  useEffect(() => {
    latest.current = props;
  });

  useEffect(() => {
    const phases = new Map<string, number>();
    const pool: { node: SVGCircleElement; color: string; opacity: string }[] = [];
    let before: number | null = null;
    let frame = 0;

    const draw = (now: number) => {
      frame = requestAnimationFrame(draw);
      const group = layer.current;
      if (!group) return;
      const { wires, layout, culprit, errors } = latest.current;
      const elapsed = before === null ? 0 : Math.min(0.1, (now - before) / 1000);
      before = now;
      const speed = layout.compact ? 48 : 92;
      const radius = layout.compact ? 2.1 : 3.3;
      let used = 0;

      const put = (x: number, y: number, color: string, opacity: number) => {
        let dot = pool[used];
        if (!dot) {
          dot = { node: document.createElementNS(SPACE, 'circle'), color: '', opacity: '' };
          dot.node.setAttribute('r', String(radius));
          group.append(dot.node);
          pool.push(dot);
        }
        used += 1;
        if (dot.color !== color) {
          dot.color = color;
          dot.node.setAttribute('fill', color);
        }
        const seen = opacity.toFixed(2);
        if (dot.opacity !== seen) {
          dot.opacity = seen;
          dot.node.setAttribute('opacity', seen);
        }
        dot.node.setAttribute('transform', `translate(${x.toFixed(1)} ${y.toFixed(1)})`);
      };

      for (const wire of wires) {
        if (wire.rps <= 0) continue;
        const often = frequency(wire.rps);
        const phase = (phases.get(key(wire)) ?? 0.5) + often * elapsed;
        phases.set(key(wire), phase);
        const spacing = speed / often;
        const track: Track = trackOf(layout, wire.from, wire.to);
        const turning = refused(wire, culprit) && errors > 0;
        const reach = track.length + (turning ? TURN : 0);
        for (let index = 0; ; index += 1) {
          const distance = ((phase % 1) + index) * spacing;
          if (distance > reach) break;
          const lost = turning && fails(Math.floor(phase) - index, errors);
          if (distance <= track.length) {
            const { x, y } = along(track, distance);
            put(x, y, lost && distance > track.length - (layout.compact ? 24 : 44) ? LOST : WIRE[wire.kind].dot, 1);
          } else if (lost) {
            const share = (distance - track.length) / TURN;
            const { end, heading } = track;
            const size = layout.compact ? 0.55 : 1;
            // Back and to the side, faster and faster, like something that bounces off.
            const [back, aside] = [(4 + 16 * share) * size, 36 * share * size];
            put(end.x - heading.x * back - heading.y * aside, end.y - heading.y * back + heading.x * aside, LOST, 1 - share ** 4);
          }
        }
      }
      for (const dot of pool.splice(used)) dot.node.remove();
    };
    frame = requestAnimationFrame(draw);
    return () => {
      cancelAnimationFrame(frame);
      for (const { node } of pool) node.remove();
    };
  }, []);

  return <g ref={layer} className="ah-dots" pointerEvents="none" aria-hidden="true" />;
}
