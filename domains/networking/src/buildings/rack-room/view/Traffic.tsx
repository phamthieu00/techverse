import { useImperativeHandle, useRef, type Ref } from 'react';
import { CARGO, cargoOf, isAnswer } from '../../../live/cargo';
import type { PortRef } from '../office/hardware';
import type { World } from '../office/world';
import { whereIs } from './geometry';

export interface TrafficHandle {
  /** Puts every dot and every blinking light where it belongs at this moment. */
  draw(world: World): void;
}

const SPACE = 'http://www.w3.org/2000/svg';
/** How long a light flickers after a frame has passed. */
const FLICKER = 130;

interface Dot {
  node: SVGCircleElement;
  look: string;
}

/**
 * The moving part of the picture. Dozens of dots change place sixty times a
 * second, so they are moved by hand, past React.
 */
export function Traffic({ handle, still }: { handle: Ref<TrafficHandle>; still: boolean }) {
  const layer = useRef<SVGGElement>(null);
  const dots = useRef<Dot[]>([]);
  const lamps = useRef<{ node: SVGElement; port: PortRef; busy: boolean }[] | null>(null);

  useImperativeHandle(
    handle,
    () => ({
      draw(world) {
        const group = layer.current;
        if (!group) return;
        // The holes are always the same ones, so they are looked up once.
        lamps.current ??= [...(group.ownerSVGElement?.querySelectorAll<SVGElement>('[data-led]') ?? [])].map((node) => ({ node, port: node.dataset.led as PortRef, busy: false }));
        for (const lamp of lamps.current) {
          const busy = !still && world.now - (world.activity.get(lamp.port) ?? -Infinity) < FLICKER;
          if (busy === lamp.busy) continue;
          lamp.busy = busy;
          lamp.node.classList.toggle('rr-busy', busy);
        }

        let used = 0;
        if (!still) {
          for (const flight of world.flights) {
            const point = whereIs(flight, world.now);
            if (!point) continue;
            let dot = dots.current[used];
            if (!dot) {
              dot = { node: document.createElementNS(SPACE, 'circle'), look: '' };
              group.append(dot.node);
              dots.current.push(dot);
            }
            used += 1;
            const { packet, dst } = flight.frame;
            const look = `${CARGO[cargoOf(packet)].color} ${isAnswer(packet) ? 'answer' : 'ask'} ${dst === '*' ? 5.6 : 4.6}`;
            if (look !== dot.look) {
              const [color, kind, size] = look.split(' ');
              dot.look = look;
              dot.node.setAttribute('r', size);
              dot.node.setAttribute('stroke', kind === 'answer' ? color : '#060918');
              dot.node.setAttribute('stroke-width', kind === 'answer' ? '2.6' : '1.2');
              dot.node.setAttribute('fill', kind === 'answer' ? '#060918' : color);
              dot.node.style.color = color;
            }
            dot.node.setAttribute('transform', `translate(${point.x.toFixed(1)} ${point.y.toFixed(1)})`);
            dot.node.style.display = '';
          }
        }
        for (const dot of dots.current.slice(used)) dot.node.style.display = 'none';
        group.classList.toggle('rr-crowded', used > 50);
      },
    }),
    [still],
  );

  return <g ref={layer} className="rr-traffic" aria-hidden="true" />;
}
