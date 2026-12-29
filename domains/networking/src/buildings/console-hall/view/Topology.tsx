import type { KeyboardEvent, ReactNode } from 'react';
import { useT } from '@techverse/i18n';
import { formatIp } from '../../../sim/addr';
import type { Lab } from '../lab/lab';
import { MODELS } from '../lab/hardware';
import { portKey } from '../net/fabric';
import type { Plug } from '../net/model';
import { shortPort, sticker, TEXT, VENDOR } from './text';

interface TopologyProps {
  lab: Lab;
  /** The console that is open. */
  open: string;
  onOpen(id: string): void;
}

interface Point {
  x: number;
  y: number;
}

const STEP = { x: 172, y: 92 };
const DEVICE = { x: 62, y: 24 };
const COMPUTER = { x: 57, y: 19 };
const EDGE = 26;
/** How far apart the cables of a bundle run. */
const APART = 13;

const LIGHT = { up: '#6fe3a5', waiting: '#ffb454', dark: '#4a5190' } as const;

/** Where a line that leaves the middle of a box crosses its border. */
function border(from: Point, to: Point, half: Point): Point {
  const [dx, dy] = [to.x - from.x, to.y - from.y];
  const reach = Math.min(dx === 0 ? Infinity : half.x / Math.abs(dx), dy === 0 ? Infinity : half.y / Math.abs(dy));
  return { x: from.x + dx * reach, y: from.y + dy * reach };
}

export function Topology({ lab, open, onOpen }: TopologyProps) {
  const t = useT();
  const { plan } = lab;
  const state = lab.state();
  const { fabric } = state;
  const devices = new Map(plan.devices.map((spec) => [spec.id, spec]));
  const spots = [...plan.devices, ...plan.hosts];
  const left = Math.min(...spots.map(({ at }) => at[0]));
  const top = Math.min(...spots.map(({ at }) => at[1]));
  const middle = (id: string): Point => {
    const [x, y] = spots.find((spot) => spot.id === id)?.at ?? [0, 0];
    return { x: EDGE + DEVICE.x + (x - left) * STEP.x, y: EDGE + DEVICE.y + (y - top) * STEP.y };
  };
  const width = (Math.max(...spots.map(({ at }) => at[0])) - left) * STEP.x + 2 * (EDGE + DEVICE.x);
  const height = (Math.max(...spots.map(({ at }) => at[1])) - top) * STEP.y + 2 * (EDGE + DEVICE.y);
  const halfOf = (id: string): Point => (devices.has(id) ? DEVICE : COMPUTER);

  const lightOf = ({ device, port }: Plug): keyof typeof LIGHT => {
    if (!fabric.signal.get(portKey(device, port))) return 'dark';
    const member = fabric.boxes.get(device)?.ifaces[port]?.member;
    return fabric.members.get(portKey(device, port)) === 'suspended' || fabric.blocked(device, member?.of ?? port) ? 'waiting' : 'up';
  };

  const pairOf = (link: Lab['links'][number]) => [link.a.device, link.b.device].sort().join('|');
  const cables = lab.links.map((link) => {
    const beside = lab.links.filter((other) => pairOf(other) === pairOf(link));
    const [a, b] = [middle(link.a.device), middle(link.b.device)];
    const length = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    // The sideways direction must not depend on which end was written down first.
    const turn = link.a.device < link.b.device ? 1 : -1;
    const side = { x: (-(b.y - a.y) / length) * turn, y: ((b.x - a.x) / length) * turn };
    const shift = (beside.indexOf(link) - (beside.length - 1) / 2) * APART;
    const move = (point: Point): Point => ({ x: point.x + side.x * shift, y: point.y + side.y * shift });
    const start = move(border(a, b, halfOf(link.a.device)));
    const end = move(border(b, a, halfOf(link.b.device)));
    // Labels stand on the outside of a bundle.
    const out = shift < 0 ? -1 : 1;
    const label = (at: Point, plug: Plug, towards: 1 | -1) => {
      const along = { x: ((b.x - a.x) / length) * towards, y: ((b.y - a.y) / length) * towards };
      const steep = Math.abs(along.y) > 0.4;
      // A steep cable has its label on the side it leans to, a flat one below or above. The members of a bundle keep to the outside.
      const lean = Math.abs(along.x) > 0.15 && Math.abs(shift) < 1 ? Math.sign(along.x) : Math.sign(side.x * out) || 1;
      const gap = Math.hypot(end.x - start.x, end.y - start.y);
      // Between two boxes that stand close, one label goes above the cable and the other one below.
      const tight = !steep && gap < 130;
      const up = tight ? -along.x : side.y * out;
      const far = steep ? 15 / Math.abs(along.y) : tight ? Math.max(gap / 2, 24) : 32;
      const spot = steep ? { x: at.x + along.x * far + lean * (6 + 5 * Math.abs(along.x / along.y)), y: at.y + along.y * far + 3 } : { x: at.x + along.x * far, y: at.y + along.y * far + Math.sign(up) * 9 + 3 };
      const os = devices.has(plug.device) ? MODELS[(devices.get(plug.device) as (typeof plan.devices)[number]).model].os : 'host';
      return { ...spot, text: os === 'host' ? '' : shortPort(plug.port, os), anchor: steep ? (lean > 0 ? ('start' as const) : ('end' as const)) : ('middle' as const) };
    };
    return { link, start, end, cut: lab.cut.has(link.id), live: fabric.signal.get(portKey(link.a.device, link.a.port)) === true, ends: [{ plug: link.a, at: start, label: label(start, link.a, 1) }, { plug: link.b, at: end, label: label(end, link.b, -1) }] };
  });

  return (
    <div className="overflow-x-auto overscroll-x-contain">
      <svg viewBox={`0 0 ${width} ${height}`} role="group" aria-label={t(TEXT.drawing)} className="mx-auto block w-full min-w-[540px]" style={{ maxWidth: width * 1.05 }}>
        <g aria-hidden="true">
          {cables.map(({ link, start, end, cut, live }) =>
            cut ? (
              <line key={link.id} x1={start.x} y1={start.y} x2={end.x} y2={end.y} stroke="#4a5190" strokeWidth={1.5} strokeDasharray="2 8" strokeLinecap="round" />
            ) : (
              <line key={link.id} x1={start.x} y1={start.y} x2={end.x} y2={end.y} stroke={live ? '#8f9be0' : '#4a5190'} strokeWidth={live ? 2.2 : 1.6} />
            ),
          )}
        </g>
        {plan.devices.map((spec) => {
          const model = MODELS[spec.model];
          const { maker, color } = VENDOR[model.os];
          const off = lab.off.has(spec.id);
          return (
            <Box key={spec.id} at={middle(spec.id)} half={DEVICE} color={off ? '#6b73ad' : color} chosen={open === spec.id} label={`${t(TEXT.device, { name: sticker(spec.id), maker, model: model.name })}${off ? ` (${t(TEXT.isOff)})` : ''}`} onOpen={() => onOpen(spec.id)}>
              <text textAnchor="middle" y={-3} fontSize={14} fontWeight={700} fill={off ? '#8089c4' : '#eef0ff'}>
                {sticker(spec.id)}
              </text>
              <text textAnchor="middle" y={13} fontSize={10} fill={off ? '#8089c4' : color}>
                {off ? t(TEXT.isOff) : `${maker} ${/^[A-Za-z]+\d*/.exec(model.name)?.[0]}`}
              </text>
            </Box>
          );
        })}
        {plan.hosts.map((spec) => {
          const address = state.addressOf(spec.id);
          const text = address ? formatIp(address.ip) : t(lab.off.has(spec.id) ? TEXT.isOff : TEXT.noAddress);
          return (
            <Box key={spec.id} at={middle(spec.id)} half={COMPUTER} color="#8089c4" chosen={open === spec.id} round label={t(TEXT.computer, { name: spec.name, address: text })} onOpen={() => onOpen(spec.id)}>
              <text textAnchor="middle" y={-2} fontSize={11.5} fontWeight={600} fill="#eef0ff">
                {spec.name}
              </text>
              <text textAnchor="middle" y={12} fontSize={10} fill={address ? '#b9c0ee' : '#ffb454'} className="font-mono">
                {text}
              </text>
            </Box>
          );
        })}
        <g aria-hidden="true" className="pointer-events-none">
          {cables.flatMap(({ link, ends }) =>
            ends.map(({ plug, at, label }) => (
              <g key={`${link.id}${plug.device}`}>
                <circle cx={at.x} cy={at.y} r={4} fill={LIGHT[lightOf(plug)]} stroke="#0b1030" strokeWidth={1.5} />
                {label.text && (
                  <text x={label.x} y={label.y} textAnchor={label.anchor} fontSize={9.5} fill="#b9c0ee" stroke="#0b1030" strokeWidth={3} paintOrder="stroke" className="font-mono">
                    {label.text}
                  </text>
                )}
              </g>
            )),
          )}
        </g>
      </svg>
    </div>
  );
}

interface BoxProps {
  at: Point;
  half: Point;
  color: string;
  chosen: boolean;
  round?: boolean;
  label: string;
  onOpen(): void;
  children: ReactNode;
}

function Box({ at, half, color, chosen, round = false, label, onOpen, children }: BoxProps) {
  const key = (event: KeyboardEvent) => {
    if (event.key !== 'Enter' && event.key !== ' ') return;
    event.preventDefault();
    onOpen();
  };
  return (
    <g transform={`translate(${at.x} ${at.y})`} role="button" tabIndex={0} aria-label={label} aria-pressed={chosen} onClick={onOpen} onKeyDown={key} className="group cursor-pointer outline-none">
      <rect x={-half.x - 5} y={-half.y - 5} width={2 * half.x + 10} height={2 * half.y + 10} rx={round ? 24 : 14} fill="none" stroke={chosen ? '#5ad1ff' : 'transparent'} strokeWidth={2} className="group-focus-visible:stroke-[#eef0ff]" />
      <rect x={-half.x} y={-half.y} width={2 * half.x} height={2 * half.y} rx={round ? 19 : 10} fill="#141a4a" stroke={color} strokeWidth={1.6} className="transition-[fill] group-hover:fill-[#1d2560]" />
      {children}
    </g>
  );
}
