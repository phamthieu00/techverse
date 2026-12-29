import { memo, type KeyboardEvent, type ReactNode } from 'react';
import { NodeGlyph } from '@techverse/ui';
import type { TraceNodeKind } from '@techverse/lab-engine';
import type { Side } from '../model/plan';
import type { CardLook, Tone, UnitLook } from './diagram-look';
import { letterOf } from './diagram-look';
import { percent } from './format';
import { clip, widthOf, wrap, type Box } from './geometry';

export const TONES: Record<Tone, string> = { good: '#3ddc97', warn: '#ffd166', bad: '#ff6b6b' };
/** Rooms and zones. Calm, and none of the colours that mean something else. */
export const ZONES = ['#a9b8ff', '#f2b5d4', '#e3cf9a'];
const INK = '#eef0ff';
const DIM = '#b9c0ee';

/** Enter and the space bar do what a click does. SVG has no buttons of its own. */
export const pressable = (act: () => void) => ({
  role: 'button' as const,
  tabIndex: 0,
  onClick: act,
  onKeyDown: (event: KeyboardEvent) => {
    if (event.key !== 'Enter' && event.key !== ' ') return;
    event.preventDefault();
    act();
  },
});

export function Glyph({ kind, x, y, size, color }: { kind: TraceNodeKind; x: number; y: number; size: number; color: string }) {
  return (
    <g transform={`translate(${x} ${y})`} style={{ color }}>
      <NodeGlyph kind={kind} size={size} />
    </g>
  );
}

const Cloudlet = ({ x, y }: { x: number; y: number }) => (
  <path transform={`translate(${x} ${y})`} d="M4 11h8.5a3 3 0 0 0 .4-6A4.4 4.4 0 0 0 4.6 4.2A3.4 3.4 0 0 0 4 11z" fill="none" stroke="#8ecbff" strokeWidth={1.4} strokeLinejoin="round" />
);

const Cross = ({ x, y, r, color = TONES.bad, width = 2 }: { x: number; y: number; r: number; color?: string; width?: number }) => (
  <path d={`M${x - r} ${y - r}l${2 * r} ${2 * r}M${x + r} ${y - r}l${-2 * r} ${2 * r}`} stroke={color} strokeWidth={width} strokeLinecap="round" fill="none" />
);

const Warning = ({ x, y }: { x: number; y: number }) => (
  <g transform={`translate(${x} ${y})`}>
    <path d="M7 0L14 12.5H0z" fill={TONES.bad} stroke={TONES.bad} strokeWidth={1.6} strokeLinejoin="round" />
    <path d="M7 4v4M7 10.4v.3" stroke="#1a0b1c" strokeWidth={1.8} strokeLinecap="round" />
  </g>
);

/** One server: filled when it works, only an outline while it waits, dashed while it starts, crossed out when it is dead. */
export function Unit({ x, y, w, h, look, letter }: { x: number; y: number; w: number; h: number; look: Pick<UnitLook, 'zone' | 'state' | 'spare'>; letter?: string }) {
  const color = ZONES[look.zone] ?? ZONES[0];
  const { state, spare } = look;
  const filled = state === 'up' && !spare;
  const small = w < 9;
  return (
    <g className={state === 'starting' ? 'ah-starting' : undefined}>
      <rect
        x={x + 0.7}
        y={y + 0.7}
        width={w - 1.4}
        height={h - 1.4}
        rx={small ? 1.5 : 3}
        fill={filled ? color : state === 'down' ? '#2a1128' : '#0b1030'}
        stroke={state === 'down' ? TONES.bad : color}
        strokeWidth={1.4}
        strokeDasharray={state === 'starting' ? (small ? '2 1.6' : '3 2.4') : undefined}
        opacity={state === 'down' ? 0.85 : 1}
      />
      {state === 'down' ? (
        <Cross x={x + w / 2} y={y + h / 2} r={small ? 1.8 : 3.6} width={small ? 1.4 : 2} />
      ) : letter ? (
        <text x={x + w / 2} y={y + h / 2 + 4.2} textAnchor="middle" className="ah-letter" fill={filled ? '#0b1030' : color}>{letter}</text>
      ) : (
        <path d={small ? `M${x + 2} ${y + h - 3}h${w - 4}` : `M${x + 3} ${y + 5}h${w - 6}M${x + 3} ${y + h - 5}h${w - 6}`} stroke={filled ? '#0b1030' : color} strokeWidth={1.2} opacity={0.7} />
      )}
    </g>
  );
}

/** What stands for a whole group: dead when all of it is, starting when nothing works yet. */
function together(list: UnitLook[]): UnitLook {
  const best = list.find(({ state, spare }) => state === 'up' && !spare) ?? list.find(({ state }) => state === 'up') ?? list.find(({ state }) => state === 'starting') ?? list[0];
  return best;
}

const Times = ({ x, y, count, compact }: { x: number; y: number; count: number; compact: boolean }) => (
  <text x={x} y={y} className={compact ? 'ah-count-small' : 'ah-count'} fill={INK}>{`×${count}`}</text>
);

/** A few that stand for many, in the same proportions, with those that need attention in front. */
function sample(units: UnitLook[], count: number): UnitLook[] {
  const order = ['down', 'starting', 'up'];
  const sorted = [...units].sort((a, b) => order.indexOf(a.state) - order.indexOf(b.state));
  return Array.from({ length: count }, (_, index) => sorted[Math.floor((index * sorted.length) / count)]);
}

/** The machines of a small part, in one row. */
function UnitRow({ units, x, y, width, zones, compact }: { units: UnitLook[]; x: number; y: number; width: number; zones: number; compact: boolean }) {
  const [w, h, gap] = compact ? [6.5, 10, 2] : [15, 17, 3];
  const most = Math.floor((width + gap) / (w + gap));
  const letter = (zone: number) => (compact || zones === 1 ? undefined : letterOf(zone));
  if (units.length <= most) return units.map((look, index) => <Unit key={index} x={x + index * (w + gap)} y={y} w={w} h={h} look={look} letter={letter(look.zone)} />);
  if (zones === 1 || compact) {
    const shown = sample(units, 3);
    return (
      <>
        {shown.map((look, index) => <Unit key={index} x={x + index * (w + gap)} y={y} w={w} h={h} look={look} />)}
        <Times x={x + 3 * (w + gap) + 2} y={y + h - (compact ? 1 : 3.5)} count={units.length} compact={compact} />
      </>
    );
  }
  const groups = Array.from({ length: zones }, (_, zone) => units.filter((unit) => unit.zone === zone)).filter((group) => group.length > 0);
  const pitch = width / zones;
  return groups.map((group, index) => (
    <g key={group[0].zone}>
      <Unit x={x + index * pitch} y={y} w={w} h={h} look={together(group)} letter={letter(group[0].zone)} />
      <Times x={x + index * pitch + w + 1.5} y={y + h - 3.5} count={group.length} compact={compact} />
    </g>
  ));
}

/** The machines of the application: a shelf for each room. */
function Shelves({ units, x, y, width, zones, compact }: { units: UnitLook[]; x: number; y: number; width: number; zones: number; compact: boolean }) {
  const [w, h, gap, pitch] = compact ? [6.5, 10, 2, 14] : [11, 15, 3, 22];
  const indent = zones > 1 && !compact ? 17 : 0;
  const most = Math.floor((width - indent + gap) / (w + gap));
  const rows: UnitLook[][] = zones === 1
    ? units.length <= most * 3 ? Array.from({ length: Math.ceil(units.length / most) }, (_, row) => units.slice(row * most, (row + 1) * most)) : [units]
    : Array.from({ length: zones }, (_, zone) => units.filter((unit) => unit.zone === zone));
  return rows.map((row, index) => {
    const top = y + index * pitch;
    const crowded = row.length > most;
    const shown = crowded ? sample(row, most - (compact ? 4 : 3)) : row;
    return (
      <g key={index}>
        {indent > 0 && <text x={x} y={top + h - 3} className="ah-letter" fill={ZONES[index]}>{letterOf(index)}</text>}
        {shown.map((look, place) => <Unit key={place} x={x + indent + place * (w + gap)} y={top} w={w} h={h} look={look} />)}
        {crowded && <Times x={x + indent + shown.length * (w + gap) + 2} y={top + h - (compact ? 1 : 2.5)} count={row.length} compact={compact} />}
      </g>
    );
  });
}

/** The machines of the database: whoever waits stands beside the one it waits for. */
function Shards({ units, shards, x, y, zones, compact, words }: { units: UnitLook[]; shards: number; x: number; y: number; zones: number; compact: boolean; words: boolean }) {
  const letter = (zone: number) => (compact || zones === 1 ? undefined : letterOf(zone));
  const [w, h] = compact ? [9, 12] : [16, 18];
  if (words) {
    return units.map((look, index) => (
      <g key={index}>
        <Unit x={x} y={y + index * 23} w={w} h={h} look={look} letter={letter(look.zone)} />
        <text x={x + w + 8} y={y + index * 23 + 13.5} className="ah-small" fill={look.spare ? '#9aa3d8' : DIM}>{look.spare ? 'standby' : 'primary'}</text>
      </g>
    ));
  }
  const groups = Array.from({ length: shards }, (_, group) => units.filter((unit) => unit.group === group).sort((a, b) => Number(a.spare) - Number(b.spare)));
  const pitch = 2 * w + (compact ? 6 : 13);
  const perRow = compact ? 3 : 2;
  return groups.map((group, index) => {
    const left = x + (index % perRow) * (pitch + (compact ? 0 : 16));
    const top = y + Math.floor(index / perRow) * (h + (compact ? 4 : 6));
    return (
      <g key={index}>
        {group.length > 1 && !compact && <path d={`M${left + w} ${top + h / 2}h8`} stroke={DIM} strokeWidth={1.2} strokeDasharray="2 2" />}
        {group.map((look, place) => <Unit key={place} x={left + place * (w + (compact ? 1 : 8))} y={top} w={w} h={h} look={look} letter={letter(look.zone)} />)}
      </g>
    );
  });
}

function Bar({ x, y, w, h, use, tone, ids }: { x: number; y: number; w: number; h: number; use: number; tone: Tone; ids: string }) {
  return (
    <>
      <rect x={x} y={y} width={w} height={h} rx={h / 2} fill="#070a20" stroke="rgb(160 172 255 / 0.25)" strokeWidth={0.8} />
      <rect className="ah-fill" x={x} y={y} width={Math.max(use > 0 ? h : 0, Math.min(1, use) * w)} height={h} rx={h / 2} fill={TONES[tone]} />
      {tone !== 'good' && <rect className="ah-fill" x={x} y={y} width={Math.min(1, use) * w} height={h} rx={h / 2} fill={`url(#${ids}-${tone})`} />}
    </>
  );
}

/** Jobs that nobody has taken yet: a pile that grows by one box for every threefold. */
function Pile({ x, y, count, compact }: { x: number; y: number; count: number; compact: boolean }) {
  const boxes = Math.min(compact ? 9 : 12, 1 + Math.floor(Math.log(Math.max(1, count)) / Math.log(3)));
  const [w, h] = compact ? [5.5, 4] : [8, 6];
  return (
    <g className="ah-pile">
      {Array.from({ length: boxes }, (_, index) => (
        <rect key={index} x={x + Math.floor(index / 3) * (w + 1.5)} y={y - (index % 3) * (h + 1.5)} width={w} height={h} rx={1.2} fill="#c4a1ff" stroke="#2a1d55" strokeWidth={0.8} />
      ))}
    </g>
  );
}

interface CardProps {
  look: CardLook;
  box: Box;
  side: Side;
  zones: number;
  compact: boolean;
  selected: boolean;
  ids: string;
  /** On the ghost of the line: it can be replaced by a real one. */
  offer?: string;
  lit?: boolean;
  /** Has just been added. */
  fresh?: string;
  onPress?(): void;
}

const same = (a: CardProps, b: CardProps): boolean =>
  a.box === b.box && a.side === b.side && a.zones === b.zones && a.compact === b.compact && a.selected === b.selected && a.ids === b.ids && a.offer === b.offer && a.lit === b.lit && a.fresh === b.fresh && Boolean(a.onPress) === Boolean(b.onPress) && JSON.stringify(a.look) === JSON.stringify(b.look);

/** Only the presence of `onPress` is compared, so it must not close over anything that changes. */
export const Card = memo(function Card({ look, box, side, zones, compact, selected, ids, offer, lit, fresh, onPress }: CardProps) {
  const { w, h } = box;
  const { state, tone, notice, use } = look;
  const off = state !== 'works';
  const radius = side === 'cloud' ? (compact ? 9 : 14) : compact ? 3 : 4;
  const pad = compact ? 6 : 10;
  const chip = compact && h < 30;
  const big = h > (compact ? 100 : 150);
  const alarm = tone === 'bad' || off;
  const edge = lit ? '#ffd166' : off ? '#7d4a63' : tone === 'bad' ? TONES.bad : tone === 'warn' || notice?.tone === 'warn' ? '#b8964e' : notice?.tone === 'good' ? TONES.good : side === 'cloud' ? '#4a6cc0' : '#75698a';
  const bright = off ? '#a79bb8' : INK;
  const markWidth = alarm && !compact && big ? 18 : 0;

  let body: ReactNode;
  if (chip) {
    body = (
      <>
        <Glyph kind={look.glyph} x={6} y={4} size={15} color={off ? '#8b7f9c' : '#ffb870'} />
        <text x={26} y={15.5} className="ah-name-small" fill={bright}>{clip(look.name, w - 32 - (off ? 12 : 0), 11.5)}</text>
        {off && <Cross x={w - 11} y={h / 2} r={3.5} />}
      </>
    );
  } else if (compact) {
    const wide = look.id === 'dr';
    const texts = wide ? wrap(notice?.text ?? look.size ?? '', w - 2 * pad, 11) : notice?.brief ? [notice.brief] : [];
    body = (
      <>
        <Glyph kind={look.glyph} x={pad} y={5} size={16} color={off ? '#8b7f9c' : '#ffb870'} />
        {off ? <Cross x={w - 12} y={13} r={4} /> : use !== null && <text x={w - pad} y={17} textAnchor="end" className="ah-percent-small" fill={TONES[tone]}>{percent(use)}</text>}
        {wide ? (
          <text x={27} y={17.5} className="ah-name-small" fill={bright}>{clip(look.name, w - 32, 11.5)}</text>
        ) : (
          <text x={pad} y={33} className="ah-name-small" fill={bright}>{clip(look.name, w - 2 * pad + 2, 11.5)}</text>
        )}
        {use !== null && <Bar x={pad} y={37.5} w={w - 2 * pad} h={4} use={use} tone={tone} ids={ids} />}
        {texts.length > 0 ? (
          texts.map((line, index) => <text key={line} x={pad} y={wide ? 38 + (index - (texts.length - 1) / 2) * 13 : 53} className="ah-small-c" fill={notice ? TONES[notice.tone] : DIM}>{line}</text>)
        ) : look.managed ? (
          <Cloudlet x={pad - 3} y={41} />
        ) : big && look.shards > 0 ? (
          <Shards units={look.units} shards={look.shards} x={pad} y={48} zones={zones} compact words={false} />
        ) : big ? (
          <Shelves units={look.units} x={pad} y={48} width={w - 2 * pad} zones={zones} compact />
        ) : (
          look.units.length > 0 && <UnitRow units={look.units} x={pad} y={44.5} width={w - 2 * pad} zones={zones} compact />
        )}
        {look.pile >= 1 && <Pile x={26} y={16} count={look.pile} compact />}
      </>
    );
  } else {
    const ops = h < 90;
    const glyph = big ? 25 : ops ? 18 : 20;
    const lines = look.extra.flatMap((line) => wrap(line, w - 2 * pad + 3, 13));
    const text = notice?.text ?? look.product;
    const bottom = big ? 80 : ops ? 49 : 68;
    const measured = use !== null ? percent(use) : '';
    const words = big && look.shards > 0 && look.units.length <= 4;
    // A dead part says so, but keeps its name and its machines, so that it is clear what is missing.
    body = (
      <>
        <Glyph kind={look.glyph} x={pad} y={big ? 9 : 8} size={glyph} color={off ? '#8b7f9c' : '#ffb870'} />
        <text x={pad + glyph + (ops ? 5 : 6)} y={big ? 27 : 23.5} className={big ? 'ah-name ah-name-big' : 'ah-name'} fill={bright}>{clip(look.name, w - 2 * pad - glyph - (ops ? 1 : 4) - markWidth, big ? 16 : 14.5)}</text>
        {/* Beside a long name there is no room for a sign, so it stands where the percentage would be. */}
        {off ? <Cross x={w - (ops ? 15 : 17)} y={ops ? h - 16 : big ? 18 : 56} r={5} width={2.6} /> : alarm && <Warning x={w - 25} y={big ? 10 : 30} />}
        <text x={pad} y={big ? 50 : 42} className={notice ? 'ah-small ah-notice' : 'ah-small'} fill={notice ? TONES[notice.tone] : '#a3abdf'}>{clip(text, w - 2 * pad + 3, notice ? 13.6 : 13)}</text>
        {use !== null && (
          <>
            <Bar x={pad} y={big ? 60 : 50.5} w={w - 2 * pad - Math.max(38, widthOf(measured, 13.5) + 12)} h={8} use={use} tone={tone} ids={ids} />
            <text x={w - pad} y={big ? 69 : 59.5} textAnchor="end" className="ah-percent" fill={TONES[tone]}>{measured}</text>
          </>
        )}
        {look.through && <text x={pad} y={60} className="ah-count" fill={DIM}>{look.through}</text>}
        {look.warmth < 0.995 && <rect className="ah-fill" x={pad} y={45.5} width={(w - 2 * pad) * look.warmth} height={2} rx={1} fill="#ffb870" />}
        {look.managed ? (
          <>
            <Cloudlet x={pad - 2} y={bottom + 2} />
            <text x={pad + 18} y={bottom + 13} className="ah-small" fill="#8ecbff">{look.size}</text>
          </>
        ) : look.size ? !(ops && off) && (
          <text x={pad} y={bottom + 12} className="ah-small" fill={DIM}>{clip(look.size, w - 2 * pad + 3, 13)}</text>
        ) : big && look.shards > 0 ? (
          <Shards units={look.units} shards={look.shards} x={pad} y={bottom} zones={zones} compact={false} words={words} />
        ) : big ? (
          <Shelves units={look.units} x={pad} y={bottom} width={w - 2 * pad} zones={zones} compact={false} />
        ) : (
          <UnitRow units={look.units} x={pad} y={bottom} width={w - 2 * pad} zones={zones} compact={false} />
        )}
        {lines.map((line, index) => (
          <text key={line} x={pad} y={h - 12 - (lines.length - 1 - index) * 17} className="ah-small" fill={DIM}>{line}</text>
        ))}
        {look.pile >= 1 && !alarm && <Pile x={w - pad - 37} y={bottom + 9} count={look.pile} compact={false} />}
      </>
    );
  }

  return (
    <g
      transform={`translate(${box.x} ${box.y})`}
      className={onPress ? 'ah-card ah-press' : 'ah-card'}
      data-part={look.ghost ? undefined : look.id}
      data-ghost={look.ghost ? look.id : undefined}
      data-state={state}
      aria-label={offer ? `${offer}. ${look.label}` : fresh ? `${look.label}, ${fresh}` : look.label}
      {...(onPress ? { ...pressable(onPress), 'aria-pressed': offer ? undefined : selected } : { role: 'img' })}
    >
      <rect className="ah-ring" x={-4} y={-4} width={w + 8} height={h + 8} rx={radius + 4} />
      {selected && <rect x={-3} y={-3} width={w + 6} height={h + 6} rx={radius + 3} fill="none" stroke="#ffffff" strokeWidth={compact ? 2 : 2.6} />}
      <rect className="ah-body" width={w} height={h} rx={radius} fill={off ? '#17112a' : look.ghost ? '#17163a' : `url(#${ids}-face)`} stroke={edge} strokeWidth={alarm || lit ? 1.8 : 1.2} strokeDasharray={look.ghost ? '6 4' : undefined} />
      {side === 'onprem' && !chip && !look.ghost && (
        // The ears with which it is screwed into the rack.
        <path d={`M4 ${compact ? 5 : 8}v3M4 ${h - (compact ? 8 : 11)}v3M${w - 4} ${compact ? 5 : 8}v3M${w - 4} ${h - (compact ? 8 : 11)}v3`} stroke="#a08f86" strokeWidth={1.6} strokeLinecap="round" opacity={0.7} />
      )}
      {body}
      {fresh && (
        <g>
          <rect x={-1.5} y={-1.5} width={w + 3} height={h + 3} rx={radius + 1.5} fill="none" stroke={TONES.good} strokeWidth={compact ? 1.8 : 2.4} />
          <circle cx={w - 1} cy={1} r={compact ? 6 : 8} fill={TONES.good} stroke="#0b0d24" strokeWidth={1.4} />
          <path d={compact ? `M${w - 4} 1h6M${w - 1} -2v6` : `M${w - 5} 1h8M${w - 1} -3v8`} stroke="#0b0d24" strokeWidth={2} strokeLinecap="round" />
        </g>
      )}
      {offer && <Plus x={w - (compact ? 13 : 18)} y={h - (compact ? 11 : 17)} r={compact ? 4 : 6} />}
    </g>
  );
}, same);

const Plus = ({ x, y, r }: { x: number; y: number; r: number }) => <path d={`M${x - r} ${y}h${2 * r}M${x} ${y - r}v${2 * r}`} stroke="#ffd166" strokeWidth={2.2} strokeLinecap="round" fill="none" />;

/** A place where something could stand. */
export function Place({ box, name, label, lit, onPress }: { box: Box; name: string; label: string; lit: boolean; onPress?(): void }) {
  const { x, y, w, h } = box;
  const line = clip(name, w - 40, 13.5);
  const left = (w - widthOf(line, 13.5) - 20) / 2;
  return (
    <g transform={`translate(${x} ${y})`} className={lit ? 'ah-place ah-lit' : 'ah-place'} aria-label={label} {...(onPress ? pressable(onPress) : { role: 'img' })}>
      <rect className="ah-ring" x={-4} y={-4} width={w + 8} height={h + 8} rx={14} />
      <rect className="ah-body" width={w} height={h} rx={10} />
      <Plus x={left + 6} y={h / 2} r={6} />
      <text x={left + 20} y={h / 2 + 4.8} className="ah-place-name">{line}</text>
    </g>
  );
}
