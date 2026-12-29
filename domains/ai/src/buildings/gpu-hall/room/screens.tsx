import { useT } from '@techverse/i18n';
import type { RackUnit } from '@techverse/practice-room';
import { SERIES } from '../../../bench';
import { num } from '../../../text';
import { GIB } from '../engine/hardware';
import { labOf } from '../lab';
import type { GpuRun } from './job';
import { cardsOf, modelServersOf, type CardPicture, type PartKind, type ServerPicture } from './picture';
import { TEXT } from './text';

const GOOD = '#3ddc97';
const WARN = '#ffd166';
const BAD = '#ff6b6b';

const COLOR: Record<PartKind, string> = { weights: SERIES[0], cache: SERIES[1], reserved: SERIES[1], runtime: SERIES[4], other: SERIES[2] };
const KINDS: readonly PartKind[] = ['weights', 'runtime', 'cache', 'reserved', 'other'];

/** The machines of the rack. The light of gpu-1 follows its services. */
export function rackOf(run: GpuRun): RackUnit[] {
  const lab = labOf(run.session);
  const failed = lab.units.names.some((name) => lab.units.state(name).active === 'failed');
  const starting = modelServersOf(lab).some((server) => server.state === 'starting');
  return [
    { id: 'gpu-1', name: 'gpu-1', light: failed ? BAD : starting ? WARN : GOOD, alarm: failed },
    { id: 'app-1', name: 'app-1', light: GOOD, alarm: false },
    { id: 'monitor-1', name: 'monitor-1', light: GOOD, alarm: false },
  ];
}

/** Numbers as the reader's language writes them. */
function useNumbers() {
  const t = useT();
  const n = (value: number, digits = 0) => t(num(value, digits));
  return { t, n, gib: (bytes: number) => n(bytes / GIB, 1), percent: (share: number) => n(share * 100) };
}

function Card({ card, index, y, height }: { card: CardPicture; index: number; y: number; height: number }) {
  const { t, n, gib, percent } = useNumbers();
  const width = 372;
  const bar = height * 0.34;
  const wide = (bytes: number) => (bytes / card.total) * width;
  const parts = card.parts.map((part, at) => ({ ...part, x: 14 + wide(card.parts.slice(0, at).reduce((sum, before) => sum + before.bytes, 0)), wide: wide(part.bytes) }));
  const floor = y + height - 6;
  const tall = height - bar - 34;
  return (
    <g>
      <text x="14" y={y + 11} fontSize="11" fontWeight="600" fontFamily="var(--font-mono)" fill="#eef0ff">
        GPU {index}
      </text>
      <text x="386" y={y + 11} textAnchor="end" fontSize="11" fontFamily="var(--font-mono)" fill="#b9c0ee">
        {t(TEXT.memory, { used: gib(card.used), total: gib(card.total) })}
      </text>
      <rect x="14" y={y + 17} width={width} height={bar} rx="4" fill="#141a4a" />
      {parts.map((part, at) => (
        <g key={at}>
          <rect x={part.x} y={y + 17} width={Math.max(0, part.wide - 1)} height={bar} fill={COLOR[part.kind]} fillOpacity={part.kind === 'reserved' ? 0.22 : 0.92} stroke={part.kind === 'reserved' ? COLOR.reserved : 'none'} strokeOpacity="0.6" strokeDasharray="3 2" />
          {part.name !== undefined && part.wide > 70 && (
            <text x={part.x + 5} y={y + 21 + bar / 2} fontSize="10" fontWeight="600" fill="#070b20">
              {part.name}
            </text>
          )}
        </g>
      ))}
      {card.history.map((load, at) => (
        <rect key={at} x={14 + at * 6} y={floor - Math.max(1, load * tall)} width="4" height={Math.max(1, load * tall)} fill={load > 0.02 ? '#4fd1ff' : '#2b3368'} />
      ))}
      <text x="206" y={floor} fontSize="17" fontWeight="700" fontFamily="var(--font-display)" fill="#4fd1ff">
        {percent(card.load)}%
      </text>
      <text x="252" y={floor} fontSize="10" fill="#b9c0ee">
        {t(TEXT.load)}
      </text>
      <text x="386" y={floor} textAnchor="end" fontSize="11" fontFamily="var(--font-mono)" fill="#b9c0ee">
        {n(card.watts)} W {n(card.celsius)} °C
      </text>
    </g>
  );
}

function Server({ server, y }: { server: ServerPicture; y: number }) {
  const { t, n, percent } = useNumbers();
  const color = server.state === 'ready' ? (server.onHost > 0 ? WARN : GOOD) : WARN;
  const words = server.state === 'ready' ? t(TEXT.requests, { running: n(server.running), waiting: n(server.waiting), cache: percent(server.cache) }) : t(server.state === 'starting' ? TEXT.starting : TEXT.stopping);
  return (
    <g>
      <circle cx="18" cy={y - 4} r="4" fill={color} />
      <text x="28" y={y} fontSize="11" fill="#eef0ff">
        <tspan fontFamily="var(--font-mono)" fontWeight="600">
          {server.name.length > 24 ? `${server.name.slice(0, 23)}…` : server.name}
        </tspan>
      </text>
      <text x="386" y={y} textAnchor="end" fontSize="10" fill={server.onHost > 0 ? WARN : '#b9c0ee'}>
        {server.onHost > 0 && server.state === 'ready' ? `${t(TEXT.onHost, { share: n(server.onHost) })}, ` : ''}
        {words}
      </text>
    </g>
  );
}

/** The screen beside the terminal: who holds the memory of each card, and how busy it is. */
export function GpuScreen({ run }: { run: GpuRun }) {
  const { t, n, gib, percent } = useNumbers();
  const lab = labOf(run.session);
  const cards = cardsOf(lab);
  const servers = modelServersOf(lab);
  const height = cards.length === 1 ? 138 : 92;
  const below = 12 + cards.length * (height + 4);
  const summary = t(TEXT.summary, {
    cards: cards.map((card, index) => t(TEXT.card, { index, used: gib(card.used), total: gib(card.total), load: percent(card.load), watts: n(card.watts), celsius: n(card.celsius) })).join(' '),
    servers: servers.length === 0 ? `${t(TEXT.nothing)}.` : servers.map((server) => `${server.name}: ${server.state === 'ready' ? t(TEXT.requests, { running: n(server.running), waiting: n(server.waiting), cache: percent(server.cache) }) : t(server.state === 'starting' ? TEXT.starting : TEXT.stopping)}.`).join(' '),
  });
  return (
    <svg viewBox="0 0 400 280" className="h-full w-full" role="img" aria-label={summary}>
      <rect width="400" height="280" fill="#070b20" />
      {cards.map((card, index) => (
        <Card key={index} card={card} index={index} y={10 + index * (height + 4)} height={height} />
      ))}
      {KINDS.map((kind, index) => {
        const x = 14 + (index % 3) * 128;
        const y = below + 12 + Math.floor(index / 3) * 15;
        return (
          <g key={kind}>
            <rect x={x} y={y - 8} width="9" height="9" rx="2" fill={COLOR[kind]} fillOpacity={kind === 'reserved' ? 0.22 : 0.92} stroke={kind === 'reserved' ? COLOR.reserved : 'none'} />
            <text x={x + 14} y={y} fontSize="10" fill="#b9c0ee">
              {t(TEXT[kind])}
            </text>
          </g>
        );
      })}
      {servers.length === 0 ? (
        <text x="14" y={below + 48} fontSize="11" fill="#8089c4">
          {t(TEXT.nothing)}
        </text>
      ) : (
        servers.slice(0, 2).map((server, index) => <Server key={`${server.name}-${index}`} server={server} y={below + 47 + index * 16} />)
      )}
    </svg>
  );
}
