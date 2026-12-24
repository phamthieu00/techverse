import { memo, type ReactNode } from 'react';
import { useT } from '@techverse/i18n';
import { deviceOf, DEVICES, isSwitch, POE_BUDGET, portSpec, RACK_IDS, VLANS, type DeviceId, type PortRef, type RackId } from '../office/hardware';
import type { World } from '../office/world';
import { CABLE_BARS, FACE, OUTLET_X, portAt, UNITS } from './geometry';
import { addressText, LAMP_COLOR, shortName, TEXT } from './text';

export interface Focus {
  device: DeviceId;
  port?: PortRef;
}

export interface SceneProps {
  world: World;
  focus: Focus | null;
  /** The port that holds one end of the cable in the learner's hand. */
  held: PortRef | null;
  onKey(event: React.KeyboardEvent, id: DeviceId): void;
}

/** One hole. Its light, its VLAN colour and its number are what the learner reads. */
export function Port({ world, port, focus, held, label, beside = false }: { world: World; port: PortRef; focus: Focus | null; held: PortRef | null; label?: string; beside?: boolean }) {
  const { x, y } = portAt(port);
  const mode = world.modeOf(port);
  const fibre = portSpec(port)?.media === 'fibre';
  const lamp = world.lamp(port);
  const chosen = focus?.port === port;
  const welcome = held !== null && held !== port && world.refusal(held, port) === null;
  return (
    <g data-port={port} className="rr-port">
      <rect x={x - 13} y={y - 17} width={26} height={35} fill="transparent" />
      <rect className={welcome ? 'rr-welcome' : undefined} x={x - 11} y={y - 9} width={22} height={18} rx={2.5} fill="#04061a" stroke={chosen ? '#ffffff' : welcome ? '#7df9c9' : '#4c578f'} strokeWidth={chosen || welcome ? 2 : 1} />
      {fibre ? (
        <>
          <circle cx={x - 4.2} cy={y} r={3} fill="#11183f" stroke="#7d89c9" strokeWidth={0.8} />
          <circle cx={x + 4.2} cy={y} r={3} fill="#11183f" stroke="#7d89c9" strokeWidth={0.8} />
        </>
      ) : (
        <path d={`M${x - 7} ${y - 6}h14v8h-3.5v3.5h-7v-3.5h-3.5z`} fill="#141b46" />
      )}
      {DEVICES[deviceOf(port)].kind !== 'panel' && <rect data-led={port} className="rr-led" x={x - 10} y={y - 15} width={7} height={3.6} rx={1} fill={LAMP_COLOR[lamp]} />}
      {mode !== undefined && <rect x={x - 11} y={y + 11.5} width={22} height={3} rx={1.5} fill={mode === 'trunk' ? 'url(#rr-trunk)' : VLANS[mode].color} />}
      {label && (
        <text x={beside ? x + 16 : x} y={beside ? y + 3.5 : y + (mode === undefined ? 19 : 23.5)} textAnchor={beside ? 'start' : 'middle'} className="rr-tiny" fill="#8089c4">
          {label}
        </text>
      )}
    </g>
  );
}

function Unit({ world, id, focus, onKey, children }: { world: World; id: RackId; focus: Focus | null; onKey: SceneProps['onKey']; children?: ReactNode }) {
  const t = useT();
  const { y, height } = UNITS[id];
  const power = world.powerOf(id);
  const lit = power === 'on';
  const chosen = focus?.device === id;
  const address = addressText(world, id);
  const second = id === 'router' ? '192.168.x.1' : isSwitch(id) ? (POE_BUDGET[id] ? `PoE ${world.poeLoad(id)}/${POE_BUDGET[id]} W` : 'VLAN 10–50') : id === 'panel' ? '1–12' : id === 'ont' ? 'ONT' : address ? t(address.text) : '';
  const state = id === 'panel' ? '' : t(power === 'on' ? TEXT.on : power === 'booting' ? TEXT.booting : TEXT.off);
  return (
    <g data-device={id} role="button" tabIndex={0} aria-pressed={chosen} aria-label={t(TEXT.device, { name: t(DEVICES[id].name), state: [address && t(address.text), state].filter(Boolean).join(', ') })} className="rr-device" onKeyDown={(event) => onKey(event, id)}>
      <rect x={FACE.x} y={y} width={FACE.width} height={height} rx={4} fill={id === 'panel' ? '#1a2048' : 'url(#rr-face)'} stroke={chosen ? '#4fd1ff' : '#39427d'} strokeWidth={chosen ? 2 : 1} />
      {[y + 9, y + height - 9].map((screw) => (
        <g key={screw} fill="#0a0e2c">
          <circle cx={FACE.x + 6} cy={screw} r={2} />
          <circle cx={FACE.x + FACE.width - 6} cy={screw} r={2} />
        </g>
      ))}
      {id !== 'panel' && <circle className={power === 'booting' ? 'rr-pulse' : undefined} cx={FACE.x + 15} cy={y + 15} r={3} fill={lit ? '#3ddc97' : power === 'booting' ? '#ffd166' : '#39427d'} />}
      <text x={FACE.x + (id === 'panel' ? 12 : 22)} y={y + 19} className="rr-name rr-face" opacity={power === 'off' ? 0.5 : 1}>
        {t(shortName(id))}
      </text>
      <text x={FACE.x + 12} y={y + 35} className="rr-mono" fill={address && address.tone !== 'idle' ? '#7df9c9' : '#8089c4'} opacity={power === 'off' ? 0.5 : 1}>
        {second}
      </text>
      {children}
    </g>
  );
}

/** Drives that blink while the machine is running. */
function Drives({ x, y, count, height, lit }: { x: number; y: number; count: number; height: number; lit: boolean }) {
  const width = 236 / count;
  return (
    <g>
      {Array.from({ length: count }, (_, index) => (
        <g key={index}>
          <rect x={x + index * width} y={y} width={width - 5} height={height} rx={2} fill="#0a0e2c" stroke="#333c78" />
          <path d={`M${x + index * width + 5} ${y + height - 6}h${width - 15}`} stroke="#333c78" strokeWidth={2} />
          <circle className={lit ? 'rr-disk' : undefined} style={{ animationDelay: `${(index * 370) % 1100}ms` }} cx={x + index * width + 7} cy={y + 7} r={1.8} fill={lit ? '#4fd1ff' : '#262d5e'} />
        </g>
      ))}
    </g>
  );
}

function Battery({ world }: { world: World }) {
  const t = useT();
  const { y } = UNITS.ups;
  const percent = Math.ceil(world.battery * 100);
  const color = percent > 50 ? '#3ddc97' : percent > 20 ? '#ffd166' : '#ff6b6b';
  const minutes = world.minutesLeft();
  return (
    <g>
      <rect x={178} y={y + 12} width={150} height={38} rx={5} fill="#050817" stroke="#333c78" />
      <rect x={186} y={y + 20} width={58} height={22} rx={3} fill="none" stroke={color} strokeWidth={1.5} />
      <rect x={245.5} y={y + 27} width={3} height={8} rx={1} fill={color} />
      <rect x={188.5} y={y + 22.5} width={53 * world.battery} height={17} rx={1.5} fill={color} opacity={0.85} />
      <text x={288} y={y + 36} textAnchor="middle" className="rr-mono" fill={color}>
        {percent}%
      </text>
      <text x={346} y={y + 28} className="rr-mono" fill="#b9c0ee">
        {t(TEXT.load)}: {world.load()} W
      </text>
      <text x={346} y={y + 44} className="rr-mono" fill={world.setup.mains ? '#8089c4' : color}>
        {t(TEXT.left)}: {Number.isFinite(minutes) ? t(TEXT.minutes, { count: Math.round(minutes) }) : '∞'}
      </text>
    </g>
  );
}

/** The power strip at the side of the rack. Every plug can be pulled. */
function Outlet({ world, id, onToggle }: { world: World; id: RackId; onToggle: (id: DeviceId) => void }) {
  const t = useT();
  const { y, height } = UNITS[id];
  const middle = y + height / 2;
  const plugged = !world.setup.unplugged.includes(id);
  const label = t(plugged ? TEXT.outletPull : TEXT.outletPlug, { name: t(DEVICES[id].name) });
  return (
    <g
      role="button"
      tabIndex={0}
      aria-label={label}
      className="rr-outlet"
      onClick={(event) => {
        event.stopPropagation();
        onToggle(id);
      }}
      onKeyDown={(event) => {
        if (event.key !== 'Enter' && event.key !== ' ') return;
        event.preventDefault();
        onToggle(id);
      }}
    >
      <title>{label}</title>
      <rect x={OUTLET_X - 10} y={middle - 13} width={20} height={26} rx={3} fill="#0a0e2c" stroke="#4c578f" />
      <circle cx={OUTLET_X - 3} cy={middle} r={1.6} fill="#5d679c" />
      <circle cx={OUTLET_X + 3} cy={middle} r={1.6} fill="#5d679c" />
      <g className="rr-plug" transform={plugged ? undefined : 'translate(-7 9) rotate(28)'} style={{ transformOrigin: `${OUTLET_X}px ${middle}px` }}>
        <rect x={OUTLET_X - 7} y={middle - 8} width={14} height={16} rx={4} fill={plugged ? '#e8ecff' : '#8089c4'} />
        <path d={`M${OUTLET_X - 7} ${middle}h-9`} stroke={plugged ? '#e8ecff' : '#8089c4'} strokeWidth={3} strokeLinecap="round" />
      </g>
    </g>
  );
}

const LABELS: Record<string, string> = { pon: 'PON', lan: 'LAN', wan: 'WAN', con: 'CONSOLE', eth0: 'LAN' };

/** The rack with everything screwed into it. The cables come on top of it, elsewhere. */
export const Rack = memo(function Rack({ world, focus, held, onKey, onOutlet }: SceneProps & { version: number; onOutlet: (id: DeviceId) => void }) {
  const t = useT();
  return (
    <g>
      <rect x={12} y={84} width={568} height={576} rx={10} fill="#0a0e2c" stroke="#2b3470" strokeWidth={2} />
      <rect x={24} y={90} width={544} height={562} rx={5} fill="#05081c" />
      <path d="M36 660v12M556 660v12" stroke="#2b3470" strokeWidth={10} strokeLinecap="round" />
      <rect x={OUTLET_X - 14} y={96} width={28} height={548} rx={5} fill="#161d4a" stroke="#333c78" />
      {CABLE_BARS.map((y) => (
        <g key={y}>
          <rect x={FACE.x} y={y} width={FACE.width} height={18} rx={3} fill="#0d1238" stroke="#2b3470" />
          <path d={`M${FACE.x + 14} ${y + 9}h${FACE.width - 28}`} stroke="#1d2557" strokeWidth={6} strokeDasharray="14 7" />
        </g>
      ))}
      {RACK_IDS.map((id) => {
        const { y } = UNITS[id];
        const lit = world.powerOf(id) === 'on';
        return (
          <Unit key={id} world={world} id={id} focus={focus} onKey={onKey}>
            {DEVICES[id].ports
              .filter(({ name }) => !name.startsWith('j'))
              .map(({ name }) => (
                <Port key={name} world={world} port={`${id}:${name}`} focus={focus} held={held} label={LABELS[name] ?? name.toUpperCase()} beside={name in LABELS} />
              ))}
            {id === 'router' && (
              <text x={414} y={y + 27} className="rr-mono" fill="#8089c4">
                DHCP {[...world.router.pools.values()].reduce((sum, pool) => sum + pool.leases.size, 0)} · NAT {[...world.router.connections.values()].filter((entry) => entry.to === 'wan').length}
              </text>
            )}
            {id === 'srv' && <Drives x={284} y={y + 10} count={6} height={28} lit={lit} />}
            {id === 'nas' && <Drives x={284} y={y + 9} count={4} height={40} lit={lit} />}
            {id === 'ups' && <Battery world={world} />}
          </Unit>
        );
      })}
      {RACK_IDS.filter((id) => DEVICES[id].power === 'ups').map((id) => (
        <Outlet key={id} world={world} id={id} onToggle={onOutlet} />
      ))}
      <g data-device="internet" role="button" tabIndex={0} aria-pressed={focus?.device === 'internet'} aria-label={t(DEVICES.internet.name)} className="rr-device" onKeyDown={(event) => onKey(event, 'internet')}>
        <path d="M60 74a22 22 0 0 1 0-43 32 32 0 0 1 58-13 26 26 0 0 1 44 15 21 21 0 0 1 6 41z" fill="#1b2560" stroke={focus?.device === 'internet' ? '#4fd1ff' : '#5a68b8'} strokeWidth={1.6} />
        <text x={106} y={44} textAnchor="middle" className="rr-name">
          {t(TEXT.street)}
        </text>
        <text x={96} y={62} textAnchor="middle" className="rr-mono" fill="#7df9c9">
          203.0.113.1
        </text>
        <Port world={world} port="internet:line" focus={focus} held={held} />
      </g>
    </g>
  );
});
