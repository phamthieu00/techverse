import { memo, useLayoutEffect, useRef, type KeyboardEvent, type MouseEvent, type PointerEvent, type Ref } from 'react';
import { useT } from '@techverse/i18n';
import { deviceOf, VLANS, type DeviceId, type PortRef } from '../office/hardware';
import { AIR, type Cable } from '../office/setup';
import type { Entry, World } from '../office/world';
import { Office } from './Desks';
import { Rack, type Focus } from './Gear';
import { hang, HEIGHT, mouthOf, otherEnd, portAt, portNear, trackOf, TRUNKING, WIDTH, type Point } from './geometry';
import { TEXT } from './text';
import { Traffic, type TrafficHandle } from './Traffic';

const DEAD = '#59639a';
const FIBRE = '#ffe28a';
const TRUNK = '#dfe4ff';

/** The colour of a cable is the VLAN it carries. Grey means that no light is on. */
function lookOf(world: World, cable: Cable): { color: string; blocked: boolean } {
  const [near, far] = [world.follow(cable.b).peer, world.follow(cable.a).peer];
  if (!near || !far || !world.isUp(near)) return { color: DEAD, blocked: false };
  if (world.lamp(near) === 'blocked' || world.lamp(far) === 'blocked') return { color: '#ff9a3d', blocked: true };
  if (cable.media === 'fibre') return { color: FIBRE, blocked: false };
  const mode = world.modeOf(near) ?? world.modeOf(far);
  return { color: mode === undefined || mode === 'trunk' ? TRUNK : VLANS[mode].color, blocked: false };
}

const Cables = memo(function Cables({ world, focus }: { world: World; version: number; focus: Focus | null }) {
  const air = world.powerOf('ap') === 'on';
  return (
    <g pointerEvents="none" fill="none" strokeLinecap="round">
      {air && AIR.map((entry) => <path key={entry.id} d={trackOf(entry).d} stroke="#7df9c9" strokeWidth={1.4} strokeDasharray="1 6" opacity={0.55} />)}
      {world.setup.cables.map((cable) => {
        const { color, blocked } = lookOf(world, cable);
        const { d } = trackOf(cable);
        const chosen = focus?.port === cable.a || focus?.port === cable.b;
        const thin = cable.media === 'fibre';
        return (
          <g key={cable.id} data-cable={cable.id}>
            <path d={d} stroke="#04061a" strokeWidth={thin ? 5 : 6.5} opacity={0.6} />
            {chosen && <path d={d} stroke="#ffffff" strokeWidth={thin ? 6 : 7.5} opacity={0.55} />}
            <path d={d} stroke={color} strokeWidth={thin ? 2.4 : 3.8} strokeDasharray={blocked ? '7 6' : undefined} />
            {[cable.a, cable.b].map((port) => {
              const { x, y } = portAt(port);
              return (
                <g key={port}>
                  <rect x={x - 7} y={y - 6} width={14} height={12} rx={2} fill={color} stroke="#04061a" strokeWidth={0.8} />
                  <path d={`M${x - 3.5} ${y - 3}v5M${x} ${y - 3}v5M${x + 3.5} ${y - 3}v5`} stroke="#04061a" strokeWidth={1} opacity={0.45} />
                </g>
              );
            })}
          </g>
        );
      })}
    </g>
  );
});

/** How long a sentence hangs in the air, in the time of the office. */
const SPOKEN = 3800;

function Bubbles({ world }: { world: World }) {
  const t = useT();
  const latest = new Map<DeviceId, Entry>();
  for (const entry of world.log) if (entry.how === 'aloud' && world.now - entry.at < SPOKEN) latest.set(entry.device, entry);
  return (
    <div className="pointer-events-none absolute inset-0" aria-hidden="true">
      {[...latest.values()].slice(-4).map((entry) => {
        const { x, y } = mouthOf(entry.device);
        const shift = x < 160 ? 12 : x > 960 ? 82 : 50;
        return (
          <div key={entry.id} className={`rr-bubble rr-bubble-${entry.tone}${x > TRUNKING.x && y < 200 ? ' rr-bubble-narrow' : ''}`} style={{ left: `${(x / WIDTH) * 100}%`, top: `${(y / HEIGHT) * 100}%`, transform: `translate(-${shift}%, -100%)` }}>
            {t(entry.text)}
          </div>
        );
      })}
    </div>
  );
}

interface SceneViewProps {
  world: World;
  version: number;
  focus: Focus | null;
  held: PortRef | null;
  still: boolean;
  traffic: Ref<TrafficHandle>;
  onFocus(focus: Focus): void;
  /** Takes one end of a cable in the hand, or puts it away. */
  onHold(port: PortRef | null): void;
  /** `keep`: when it does not fit, the cable stays in the hand. */
  onPlug(from: PortRef, to: PortRef, keep: boolean): void;
  onPull(port: PortRef): void;
  onKey(event: KeyboardEvent, id: DeviceId): void;
  onOutlet(id: DeviceId): void;
  onBreaker(): void;
}

interface Gesture {
  port: PortRef;
  x: number;
  y: number;
  /** The end that stays in its hole, once the pointer has moved. */
  from: PortRef | null;
}

/** The picture, and what hands can do in it. */
export function Scene({ world, version, focus, held, still, traffic, onFocus, onHold, onPlug, onPull, onKey, onOutlet, onBreaker }: SceneViewProps) {
  const t = useT();
  const svg = useRef<SVGSVGElement>(null);
  const loose = useRef<SVGPathElement>(null);
  const tip = useRef<SVGRectElement>(null);
  const gesture = useRef<Gesture | null>(null);
  const dragged = useRef(false);
  /** Where the pointer was last seen, for a cable that has just been picked up. */
  const pointer = useRef<Point | null>(null);

  const pointOf = (event: MouseEvent): Point => {
    const box = svg.current?.getBoundingClientRect();
    if (!box || box.width === 0) return { x: -1000, y: -1000 };
    return { x: ((event.clientX - box.left) / box.width) * WIDTH, y: ((event.clientY - box.top) / box.height) * HEIGHT };
  };
  const portUnder = (event: MouseEvent): PortRef | null =>
    ((event.target as Element).closest<SVGElement>('[data-port]')?.dataset.port as PortRef | undefined) ?? portNear(pointOf(event), 14);

  /** The free end follows the pointer without waiting for React. */
  const dangle = (from: PortRef, point: Point) => {
    loose.current?.setAttribute('d', hang(portAt(from), point).d);
    tip.current?.setAttribute('transform', `translate(${point.x} ${point.y})`);
  };

  useLayoutEffect(() => {
    if (held && pointer.current) dangle(held, pointer.current);
  }, [held]);

  const down = (event: PointerEvent) => {
    dragged.current = false;
    if (event.button !== 0 || held) return;
    const port = portUnder(event);
    gesture.current = port ? { port, x: event.clientX, y: event.clientY, from: null } : null;
  };

  const drag = (event: PointerEvent) => {
    const now = gesture.current;
    if (now && now.from === null && Math.hypot(event.clientX - now.x, event.clientY - now.y) > 6) {
      now.from = otherEnd(world, now.port) ?? now.port;
      dragged.current = true;
      svg.current?.setPointerCapture?.(event.pointerId);
      if (now.from !== now.port) onPull(now.port);
      onHold(now.from);
    }
    pointer.current = pointOf(event);
    const from = now?.from ?? held;
    if (from) dangle(from, pointer.current);
  };

  const drop = (event: PointerEvent) => {
    const from = gesture.current?.from;
    gesture.current = null;
    if (!from) return;
    const target = portNear(pointOf(event), 22);
    if (target && target !== from) onPlug(from, target, false);
    else onHold(null);
  };

  const cancel = () => {
    if (gesture.current?.from) onHold(null);
    gesture.current = null;
  };

  const click = (event: MouseEvent) => {
    if (dragged.current) {
      dragged.current = false;
      return;
    }
    const port = portUnder(event);
    if (port && held && port !== held) {
      onPlug(held, port, true);
      return;
    }
    if (port) {
      onFocus({ device: deviceOf(port), port });
      return;
    }
    const device = (event.target as Element).closest<SVGElement>('[data-device]')?.dataset.device as DeviceId | undefined;
    if (device) onFocus({ device });
  };

  const hand = held ? portAt(held) : null;
  return (
    <div className="rr-view">
      <svg ref={svg} viewBox={`0 0 ${WIDTH} ${HEIGHT}`} role="group" aria-label={t(TEXT.scene)} fill="#eef0ff" className={held ? 'rr-scene rr-holding' : 'rr-scene'} onPointerDown={down} onPointerMove={drag} onPointerUp={drop} onPointerCancel={cancel} onClick={click}>
        <defs>
          <linearGradient id="rr-face" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#242c66" />
            <stop offset="1" stopColor="#181e4c" />
          </linearGradient>
          <linearGradient id="rr-trunk">
            {Object.values(VLANS).flatMap(({ color }, index) => [
              <stop key={`${color}a`} offset={index / 5} stopColor={color} />,
              <stop key={`${color}b`} offset={(index + 1) / 5} stopColor={color} />,
            ])}
          </linearGradient>
        </defs>
        <Office world={world} version={version} focus={focus} held={held} onKey={onKey} onBreaker={onBreaker} />
        <Rack world={world} version={version} focus={focus} held={held} onKey={onKey} onOutlet={onOutlet} />
        <Cables world={world} version={version} focus={focus} />
        {hand && (
          <g pointerEvents="none">
            <path ref={loose} d={hang(hand, { x: hand.x + 26, y: hand.y + 30 }).d} fill="none" stroke="#ffffff" strokeWidth={3.8} strokeLinecap="round" />
            <rect ref={tip} x={-7} y={-6} width={14} height={12} rx={2} fill="#ffffff" stroke="#04061a" transform={`translate(${hand.x + 26} ${hand.y + 30})`} />
          </g>
        )}
        <Traffic handle={traffic} still={still} />
      </svg>
      <Bubbles world={world} />
    </div>
  );
}
