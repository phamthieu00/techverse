import { memo } from 'react';
import { L, useT } from '@techverse/i18n';
import { DEVICES, VLANS, type DeviceId, type PortRef, type VlanId } from '../office/hardware';
import type { World } from '../office/world';
import { BREAKER, portAt, SPOTS, TRUNKING, wallRuns } from './geometry';
import { Port, type Focus, type SceneProps } from './Gear';
import { addressText, LAMP_COLOR, shortName, TEXT } from './text';

type Mood = 'happy' | 'worried' | 'waiting';

function moodOf(world: World, id: DeviceId): Mood {
  const needs = world.hosts.get(id)?.needs ?? [];
  if (needs.some((need) => need.state === 'bad')) return 'worried';
  return needs.every((need) => need.state === 'ok') ? 'happy' : 'waiting';
}

interface Looks {
  skin: string;
  hair: string;
  shirt: string;
  style: 'long' | 'short' | 'bun' | 'cap';
}

const LOOKS: Partial<Record<DeviceId, Looks>> = {
  pc1: { skin: '#f2c9a5', hair: '#2a1a24', shirt: '#7c8cff', style: 'long' },
  pc2: { skin: '#e3ae84', hair: '#1c1626', shirt: '#3fb8a8', style: 'short' },
  phone: { skin: '#f0c4a0', hair: '#5a3225', shirt: '#ff8ad1', style: 'bun' },
  tablet: { skin: '#eebd96', hair: '#1f1a2c', shirt: '#ffd166', style: 'bun' },
  guest: { skin: '#d79f78', hair: '#3b4a8f', shirt: '#ff9a3d', style: 'cap' },
};

function Person({ x, y, looks, mood }: { x: number; y: number; looks: Looks; mood: Mood }) {
  const { skin, hair, shirt, style } = looks;
  return (
    <g className={`rr-person rr-${mood}`} style={{ transformOrigin: `${x}px ${y + 50}px` }}>
      <path d={`M${x - 21} ${y + 62}c0-19 7-26 21-26s21 7 21 26z`} fill={shirt} />
      <rect x={x - 5} y={y + 26} width={10} height={13} rx={4} fill={skin} />
      {style === 'long' && <path d={`M${x - 16} ${y + 34}V${y + 14}a16 16 0 0 1 32 0v20z`} fill={hair} />}
      {style === 'bun' && <circle cx={x} cy={y - 3} r={6.5} fill={hair} />}
      <circle cx={x} cy={y + 17} r={13} fill={skin} />
      <path d={style === 'cap' ? `M${x - 14} ${y + 13}a14 13 0 0 1 28 0h7v3h-35z` : `M${x - 14} ${y + 16}a14 14 0 0 1 28 0c-6-1-9-4-11-7-4 5-10 7-17 7z`} fill={hair} />
      <g fill="#1c1630">
        <circle cx={x - 5} cy={y + 18} r={1.6} />
        <circle cx={x + 5} cy={y + 18} r={1.6} />
      </g>
      {mood === 'worried' && <path d={`M${x - 8} ${y + 13}l5 2M${x + 8} ${y + 13}l-5 2`} stroke="#1c1630" strokeWidth={1.4} strokeLinecap="round" />}
      <path d={mood === 'happy' ? `M${x - 5} ${y + 23}q5 5 10 0` : mood === 'worried' ? `M${x - 5} ${y + 26}q5-5 10 0` : `M${x - 4} ${y + 24.5}h8`} fill="none" stroke="#1c1630" strokeWidth={1.6} strokeLinecap="round" />
      {mood === 'worried' && <path className="rr-sweat" d={`M${x + 14} ${y + 5}q4 6 0 8q-4-2 0-8z`} fill="#7fd6ff" />}
    </g>
  );
}

/** What a screen shows depends on what the machine behind it has got. */
function Screen({ world, id, x, y, width, height }: { world: World; id: DeviceId; x: number; y: number; width: number; height: number }) {
  const address = world.hosts.get(id)?.address;
  const mood = moodOf(world, id);
  const on = world.powerOf(id) === 'on';
  const busy = address?.state === 'asking' || address?.state === 'checking';
  const color = !on ? '#05070f' : mood === 'worried' ? '#3a1730' : mood === 'happy' ? '#10395c' : '#1c2560';
  const [middle, line] = [x + width / 2, height / 5];
  return (
    <g>
      <rect x={x} y={y} width={width} height={height} rx={3} fill={color} stroke="#59639f" strokeWidth={1.6} />
      {on && busy && (
        <text x={middle} y={y + height / 2 + 4} textAnchor="middle" className="rr-mono rr-pulse" fill="#ffd166">
          IP?
        </text>
      )}
      {on && !busy && mood === 'happy' && (
        <g strokeLinecap="round" strokeWidth={2.4} fill="none">
          <path d={`M${x + 6} ${y + line * 1.2}h${width * 0.45}`} stroke="#7df9c9" />
          <path className="rr-typing" d={`M${x + 6} ${y + line * 2.4}h${width - 14}M${x + 6} ${y + line * 3.6}h${width * 0.6}`} stroke="#4fd1ff" opacity={0.8} />
        </g>
      )}
      {on && !busy && mood === 'worried' && (
        <text x={middle} y={y + height / 2 + 6} textAnchor="middle" fill="#ff6b6b" fontSize={17} fontWeight={700}>
          !
        </text>
      )}
      {on && !busy && mood === 'waiting' && <circle cx={middle} cy={y + height / 2} r={2.4} fill="#8089c4" className="rr-pulse" />}
    </g>
  );
}

const TONE = { good: '#7df9c9', warn: '#ffd166', bad: '#ff8080', idle: '#8089c4' } as const;

/** Name, address and needs, one under the other. */
function Card({ world, id, x, y, chosen }: { world: World; id: DeviceId; x: number; y: number; chosen: boolean }) {
  const t = useT();
  const address = addressText(world, id);
  const needs = world.hosts.get(id)?.needs ?? [];
  const text = address ? t(address.text) : '';
  const width = Math.max(64, text.length * 7.3 + 14);
  const pills = needs.map((need) => ({ need, label: t(need.need.label), width: t(need.need.label).length * 5.2 + 19 }));
  const total = pills.reduce((sum, pill) => sum + pill.width + 3, -3);
  const starts = pills.map((_, index) => x - total / 2 + pills.slice(0, index).reduce((sum, pill) => sum + pill.width + 3, 0));
  return (
    <g>
      <text x={x} y={y} textAnchor="middle" className="rr-name">
        {t(shortName(id))}
      </text>
      {address && (
        <>
          <rect x={x - width / 2} y={y + 6} width={width} height={18} rx={9} fill="#060918" stroke={chosen ? '#ffffff' : TONE[address.tone]} strokeOpacity={0.75} />
          <text x={x} y={y + 19} textAnchor="middle" className={address.tone === 'warn' ? 'rr-mono rr-pulse' : 'rr-mono'} fill={TONE[address.tone]}>
            {text}
          </text>
        </>
      )}
      {pills.map(({ need, label, width: wide }, index) => {
        const color = need.state === 'ok' ? '#3ddc97' : need.state === 'bad' ? '#ff6b6b' : '#8089c4';
        return (
          <g key={need.need.id}>
            <rect x={starts[index]} y={y + 29} width={wide} height={15} rx={7.5} fill={color} fillOpacity={0.14} />
            <text x={starts[index] + wide / 2} y={y + 40} textAnchor="middle" className="rr-tiny rr-pill" fill={color}>
              {need.state === 'ok' ? '✓' : need.state === 'bad' ? '✕' : '…'} {label}
            </text>
          </g>
        );
      })}
    </g>
  );
}

function Desk({ x, y }: { x: number; y: number }) {
  return (
    <g>
      <rect x={x - 58} y={y + 62} width={116} height={7} rx={2} fill="#8f7355" />
      <path d={`M${x - 50} ${y + 69}v11M${x + 50} ${y + 69}v11`} stroke="#6d573f" strokeWidth={4} />
    </g>
  );
}

function Printer({ x, y, on, busy }: { x: number; y: number; on: boolean; busy: boolean }) {
  return (
    <g>
      <rect x={x - 30} y={y + 24} width={60} height={34} rx={5} fill="#cfd6ff" />
      <rect x={x - 22} y={y + 12} width={44} height={14} rx={2} fill="#9aa5dd" />
      <rect x={x - 22} y={y + 42} width={44} height={5} rx={2} fill="#3c467f" />
      <g className={busy ? 'rr-paper' : undefined}>
        <rect x={x - 17} y={y + 44} width={34} height={16} fill="#ffffff" />
        <path d={`M${x - 12} ${y + 50}h22M${x - 12} ${y + 55}h15`} stroke="#9aa5dd" strokeWidth={1.6} />
      </g>
      <circle cx={x + 22} cy={y + 32} r={2.4} fill={on ? '#3ddc97' : '#59639f'} />
    </g>
  );
}

function Machine({ world, id }: { world: World; id: DeviceId }) {
  const { x, y } = SPOTS[id as keyof typeof SPOTS];
  const on = world.powerOf(id) === 'on';
  const mood = moodOf(world, id);
  switch (id) {
    case 'pc1':
    case 'pc2':
      return (
        <>
          <Person x={x - 24} y={y} looks={LOOKS[id] as Looks} mood={mood} />
          <Desk x={x} y={y} />
          <path d={`M${x + 27} ${y + 50}v11M${x + 17} ${y + 61}h20`} stroke="#59639f" strokeWidth={4} strokeLinecap="round" />
          <Screen world={world} id={id} x={x - 2} y={y + 11} width={58} height={40} />
        </>
      );
    case 'phone':
      return (
        <>
          <Person x={x - 24} y={y} looks={LOOKS.phone as Looks} mood={mood} />
          <Desk x={x} y={y} />
          <path d={`M${x + 4} ${y + 61}l5-18h36l5 18z`} fill="#2c3570" stroke="#59639f" />
          <rect x={x + 15} y={y + 47} width={24} height={8} rx={1.5} fill={on ? '#7df9c9' : '#0a0e2c'} opacity={0.85} />
          <path className={mood === 'happy' ? 'rr-ring' : undefined} style={{ transformOrigin: `${x + 27}px ${y + 40}px` }} d={`M${x + 7} ${y + 43}c0-9 8-9 10-4h20c2-5 10-5 10 4`} fill="none" stroke="#dfe4ff" strokeWidth={5} strokeLinecap="round" />
        </>
      );
    case 'printer': {
      const busy = world.need('pc1', 'print')?.state === 'ok';
      return (
        <>
          <Desk x={x} y={y} />
          <Printer x={x} y={y + 2} on={on} busy={on && busy} />
        </>
      );
    }
    case 'camera':
      return (
        <>
          <path d={`M${x - 26} ${y + 6}h52v7h-52z`} fill="#59639f" />
          <path d={`M${x - 22} ${y + 13}h44a22 24 0 0 1-44 0z`} fill="#dfe4ff" />
          <circle cx={x} cy={y + 23} r={9} fill="#10163f" />
          <circle cx={x} cy={y + 23} r={4} fill={on ? '#4fd1ff' : '#2a3163'} />
          <circle className={mood === 'happy' ? 'rr-pulse' : undefined} cx={x + 38} cy={y + 24} r={4} fill={mood === 'happy' ? '#ff4d4d' : '#39427d'} />
          <text x={x + 46} y={y + 28} className="rr-tiny" fill={mood === 'happy' ? '#ff8080' : '#59639f'}>
            REC
          </text>
        </>
      );
    case 'laptop':
      return (
        <>
          <Screen world={world} id={id} x={x - 32} y={y + 5} width={64} height={42} />
          <path d={`M${x - 42} ${y + 58}l8-10h68l8 10z`} fill="#8f9be0" />
          <path d={`M${x - 28} ${y + 53}h56`} stroke="#59639f" strokeWidth={2} strokeDasharray="5 2" />
        </>
      );
    case 'tablet':
    case 'guest': {
      const side = id === 'tablet' ? 1 : -1;
      return (
        <>
          <Person x={x - 8 * side} y={y} looks={LOOKS[id] as Looks} mood={mood} />
          <Screen world={world} id={id} x={x + 22 * side - 13} y={y + 30} width={26} height={32} />
        </>
      );
    }
    default:
      return null;
  }
}

function AccessPoint({ world }: { world: World }) {
  const t = useT();
  const { x, y } = SPOTS.ap;
  const on = world.powerOf('ap') === 'on';
  return (
    <g>
      <ellipse cx={x} cy={y + 30} rx={30} ry={13} fill="#dfe4ff" />
      <ellipse cx={x} cy={y + 27} rx={30} ry={12} fill="#f7f8ff" />
      <circle cx={x} cy={y + 27} r={3.4} fill={LAMP_COLOR[on ? world.lamp('ap:eth0') : 'dark']} className={world.powerOf('ap') === 'booting' ? 'rr-pulse' : undefined} />
      {on && [0, 1, 2].map((ring) => <path key={ring} className="rr-wave" style={{ animationDelay: `${ring * 500}ms` }} d={`M${x - 16 - ring * 9} ${y + 48 + ring * 7}q${16 + ring * 9} ${13 + ring * 4} ${32 + ring * 18} 0`} fill="none" stroke="#7df9c9" strokeWidth={2} strokeLinecap="round" />)}
      <text x={x + 38} y={y + 24} className="rr-name">
        {t(shortName('ap'))}
      </text>
      <text x={x + 38} y={y + 38} className="rr-tiny" fill="#8089c4">
        {on ? 'VLAN 10 + 50' : t(TEXT.off)}
      </text>
    </g>
  );
}

const OFFICE_IDS = Object.keys(SPOTS) as (keyof typeof SPOTS)[];

/** The VLAN a hole of the patch panel ends up in, for the colour of the cable in the wall. */
function vlanBehind(world: World, port: PortRef): VlanId | 'trunk' | null {
  const { peer } = world.follow(port);
  return peer && world.isUp(peer) ? (world.modeOf(peer) ?? null) : null;
}

export const Office = memo(function Office({ world, focus, held, onKey, onBreaker }: SceneProps & { version: number; onBreaker: () => void }) {
  const t = useT();
  const { mains } = world.setup;
  const label = (id: DeviceId, chosen: Focus | null) => {
    const address = addressText(world, id);
    const bad = (world.hosts.get(id)?.needs ?? []).filter((need) => need.state === 'bad').map((need) => `${t(need.need.label)}: ${t(TEXT.broken)}`);
    return { 'aria-pressed': chosen?.device === id, 'aria-label': t(TEXT.device, { name: t(DEVICES[id].name), state: [address ? t(address.text) : t(world.powerOf(id) === 'on' ? TEXT.on : TEXT.off), ...bad].join(', ') }) };
  };
  return (
    <g>
      <rect x={TRUNKING.x} y={8} width={TRUNKING.width} height={672} rx={12} fill={mains ? '#1a2159' : '#0b0f2b'} stroke="#2b3470" className="rr-room" />
      <path d={`M${TRUNKING.x + 1} 500h${TRUNKING.width - 2}v168a12 12 0 0 1-12 12h-${TRUNKING.width - 26}a12 12 0 0 1-12-12z`} fill={mains ? '#232c70' : '#0e1338'} className="rr-room" />
      {mains && (
        <g opacity={0.5}>
          <path d="M700 8l-26 60h74l-26-60z M960 8l-26 60h74l-26-60z" fill="#ffe9a8" opacity={0.16} />
          <path d="M698 9h26M958 9h26" stroke="#ffe9a8" strokeWidth={5} strokeLinecap="round" />
        </g>
      )}
      <rect {...TRUNKING} fill="#2a3377" stroke="#3b4693" />
      {wallRuns.map(({ hole, track }) => {
        const vlan = vlanBehind(world, `panel:j${hole}`);
        return <path key={hole} d={track.d} fill="none" stroke={vlan === null ? '#4a558f' : vlan === 'trunk' ? '#dfe4ff' : VLANS[vlan].color} strokeWidth={1.4} opacity={vlan === null ? 0.35 : 0.5} strokeDasharray="5 3" />;
      })}
      {wallRuns.map(({ hole }) => {
        const { x, y } = portAt(`panel:j${hole}`);
        return (
          <g key={hole} data-device="panel">
            <rect x={x - 17} y={y - 13} width={34} height={26} rx={4} fill="#eef0ff" />
            <Port world={world} port={`panel:j${hole}`} focus={focus} held={held} />
            <text x={x + 24} y={y + 4} className="rr-tiny" fill="#dfe4ff">
              {hole}
            </text>
          </g>
        );
      })}
      {OFFICE_IDS.map((id) => {
        const { x, y } = SPOTS[id];
        const chosen = focus?.device === id;
        return (
          <g key={id} data-device={id} role="button" tabIndex={0} {...label(id, focus)} className="rr-device" onKeyDown={(event) => onKey(event, id)}>
            <rect x={x - 62} y={y - 10} width={id === 'ap' ? 138 : 124} height={y < 200 ? 150 : id === 'ap' ? 60 : 142} rx={10} fill={chosen ? '#4fd1ff' : 'transparent'} fillOpacity={0.08} stroke={chosen ? '#4fd1ff' : 'none'} strokeOpacity={0.7} />
            <Machine world={world} id={id} />
            {id === 'ap' ? <AccessPoint world={world} /> : <Card world={world} id={id} x={x} y={y + (y < 200 ? 94 : y < 500 ? 78 : 84)} chosen={chosen} />}
            {DEVICES[id].ports[0].media !== 'air' && <Port world={world} port={`${id}:eth0`} focus={focus} held={held} />}
          </g>
        );
      })}
      <g
        role="button"
        tabIndex={0}
        aria-label={t(mains ? TEXT.breakerOff : TEXT.breakerOn)}
        className="rr-outlet"
        onClick={(event) => {
          event.stopPropagation();
          onBreaker();
        }}
        onKeyDown={(event) => {
          if (event.key !== 'Enter' && event.key !== ' ') return;
          event.preventDefault();
          onBreaker();
        }}
      >
        <title>{t(mains ? TEXT.breakerOff : TEXT.breakerOn)}</title>
        <rect x={BREAKER.x - 30} y={BREAKER.y - 42} width={60} height={84} rx={6} fill="#c9d0f5" stroke="#59639f" strokeWidth={2} />
        <rect x={BREAKER.x - 14} y={BREAKER.y - 28} width={28} height={56} rx={4} fill="#10163f" />
        <rect className="rr-lever" x={BREAKER.x - 10} y={mains ? BREAKER.y - 24 : BREAKER.y + 2} width={20} height={22} rx={3} fill={mains ? '#3ddc97' : '#ff6b6b'} />
        <text x={BREAKER.x} y={BREAKER.y + 58} textAnchor="middle" className="rr-name">
          {t(TEXT.breaker)}
        </text>
      </g>
      {!mains && (
        <text x={TRUNKING.x + TRUNKING.width - 14} y={30} textAnchor="end" className="rr-name rr-pulse" fill="#ff8080">
          {t(L('POWER CUT', 'CÚP ĐIỆN'))}
        </text>
      )}
    </g>
  );
});
