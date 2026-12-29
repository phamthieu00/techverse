import { memo } from 'react';
import type { Locale, Translate } from '@techverse/i18n';
import type { World } from '../engine/world';
import type { Side } from '../model/plan';
import { TONES, Unit, ZONES } from './diagram-cards';
import { letterOf, powerOf } from './diagram-look';
import { TEXT } from './diagram-text';
import { portion, short } from './format';
import { clip, placeOf, widthOf, type Layout } from './geometry';
import { WIRE } from './diagram-traffic';

/** Colours and patterns. Two pictures can stand on one page, so the names carry a prefix. */
export function Defs({ ids, side }: { ids: string; side: Side }) {
  const cloud = side === 'cloud';
  const [siteFrom, siteTo] = cloud ? ['#17306f', '#101a4d'] : ['#322a3c', '#1b1730'];
  const [faceFrom, faceTo] = cloud ? ['#20357f', '#172461'] : ['#38314e', '#241f3b'];
  return (
    <defs>
      <linearGradient id={`${ids}-site`} x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stopColor={siteFrom} />
        <stop offset="1" stopColor={siteTo} />
      </linearGradient>
      <linearGradient id={`${ids}-face`} x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stopColor={faceFrom} />
        <stop offset="1" stopColor={faceTo} />
      </linearGradient>
      <pattern id={`${ids}-warn`} width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
        <rect width="2" height="6" fill="#3b2a05" opacity="0.55" />
      </pattern>
      <pattern id={`${ids}-bad`} width="5" height="5" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
        <path d="M0 0h5M0 0v5" stroke="#3d0610" strokeWidth="2" opacity="0.7" />
      </pattern>
      <pattern id={`${ids}-hatch`} width="8" height="8" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
        <rect width="2.5" height="8" fill={TONES.bad} opacity="0.28" />
      </pattern>
    </defs>
  );
}

/** Racks with holes, steel walls and a raised floor. */
function Building({ layout, ids, dark }: { layout: Layout; ids: string; dark: boolean }) {
  const { site, compact } = layout;
  const rail = compact ? 5 : 9;
  const step = compact ? 9 : 14;
  const racks = (['firewall', 'app', 'pooler', 'db'] as const).map((id) => placeOf(layout, id));
  const top = placeOf(layout, 'cluster').y;
  const foot = placeOf(layout, 'worker');
  const holes = Math.floor((site.h - 24) / step);
  const steel = dark ? '#4a4152' : '#9c8878';
  return (
    <>
      <rect x={site.x} y={site.y} width={site.w} height={site.h} rx={3} fill={dark ? '#0a0814' : `url(#${ids}-site)`} stroke={steel} strokeWidth={compact ? 1.6 : 2.4} />
      <path d={`M${site.x - 4} ${site.y}h${site.w + 8}`} stroke={steel} strokeWidth={compact ? 3 : 5} strokeLinecap="round" />
      {[site.x + 1, site.x + site.w - rail - 1].map((x) => (
        <g key={x} opacity={dark ? 0.35 : 0.8}>
          <rect x={x} y={site.y + 8} width={rail} height={site.h - 12} fill="#4a4050" />
          {Array.from({ length: holes }, (_, index) => <rect key={index} x={x + rail / 2 - 1.5} y={site.y + 14 + index * step} width={3} height={compact ? 3 : 4} rx={0.8} fill="#15111f" />)}
        </g>
      ))}
      {racks.map(({ x, w }) => (
        <rect key={x} x={x - (compact ? 3 : 7)} y={top - (compact ? 3 : 6)} width={w + (compact ? 6 : 14)} height={foot.y + foot.h - top + (compact ? 6 : 12)} rx={2} fill="#0e0b1a" fillOpacity={dark ? 0.7 : 0.42} stroke="#8b7a70" strokeOpacity={dark ? 0.2 : 0.38} />
      ))}
      <path d={`M${site.x + rail + 4} ${site.y + site.h - 4}H${site.x + site.w - rail - 4}`} stroke="#8b7a70" strokeWidth={3} strokeDasharray={compact ? '14 2' : '26 3'} opacity={0.5} />
    </>
  );
}

/** Soft edges, and a private network that leaves out what the provider runs beside it. */
function Region({ layout, ids }: { layout: Layout; ids: string }) {
  const { site, compact } = layout;
  const [entry, worker, queue, storage] = (['gateway', 'worker', 'queue', 'storage'] as const).map((id) => placeOf(layout, id));
  const margin = compact ? 5 : 10;
  const top = placeOf(layout, 'cluster').y - (compact ? 4 : 7);
  const step = queue.y - (compact ? 7 : 10);
  const bottom = worker.y + worker.h + (compact ? 4 : 7);
  const right = storage.x + storage.w + margin - 2;
  const inner = queue.x - margin;
  const puffs = [[0.08, 0.1, 0.13], [0.25, 0.02, 0.16], [0.47, 0.08, 0.2], [0.72, 0.01, 0.17], [0.92, 0.12, 0.14], [0.2, 0.96, 0.16], [0.62, 1, 0.2], [0.9, 0.93, 0.13]];
  return (
    <>
      <clipPath id={`${ids}-region`}>
        <rect x={site.x} y={site.y} width={site.w} height={site.h} rx={compact ? 18 : 32} />
      </clipPath>
      <g clipPath={`url(#${ids}-region)`}>
        <rect x={site.x} y={site.y} width={site.w} height={site.h} fill={`url(#${ids}-site)`} />
        {puffs.map(([x, y, r]) => <ellipse key={`${x} ${y}`} cx={site.x + x * site.w} cy={site.y + y * site.h} rx={r * site.w} ry={r * site.w * 0.55} fill="#8ecbff" opacity={0.055} />)}
      </g>
      <rect x={site.x} y={site.y} width={site.w} height={site.h} rx={compact ? 18 : 32} fill="none" stroke="#7fb9f5" strokeOpacity={0.65} strokeWidth={compact ? 1.4 : 2} />
      <path
        d={`M${entry.x - margin} ${top}H${right}V${step}H${inner}V${bottom}H${entry.x - margin}z`}
        fill="#0b1030"
        fillOpacity={0.28}
        stroke="#7df9c9"
        strokeOpacity={0.45}
        strokeWidth={1.2}
        strokeDasharray="5 5"
        strokeLinejoin="round"
      />
    </>
  );
}

interface ViewProps {
  world: World;
  layout: Layout;
  ids: string;
  t: Translate;
  locale: Locale;
}

/** The place itself: walls or clouds, its name, its rooms, and what has happened to it. */
export function Site({ world, layout, ids, t }: Omit<ViewProps, 'locale'>) {
  const { plan, site: state, mains, lostZone } = world;
  const { site, header, compact, herd, free } = layout;
  const { side } = plan;
  const lost = state !== 'here';
  const power = mains ? null : powerOf(world);
  const dark = lost || power === TEXT.dark;
  const size = compact ? 11.5 : 14.5;
  const base = header.y + header.h / 2 + size * 0.36;
  const [wait, none] = [t(TEXT.siteWait), t(TEXT.siteNone)];
  const alarm = lost
    ? state === 'away' ? t(TEXT.siteAway) : `${t(TEXT.siteLost[side])}.${compact ? '' : ` ${plan.parts.dr ? wait : none}`}`
    : power && t(power);
  const name = t(side === 'cloud' ? (compact ? TEXT.regionShort : TEXT.region) : plan.zones === 1 ? TEXT.room : TEXT.building);
  // The names of the rooms give way to a longer message, on the small picture at once.
  const tiles = plan.zones > 1 && !lost && !(compact && power);
  const from = header.x + (compact ? 118 : alarm ? widthOf(alarm, size) + 46 : 190);
  const pitch = (header.x + header.w - from) / plan.zones;
  return (
    <g pointerEvents="none">
      {side === 'cloud' ? <Region layout={layout} ids={ids} /> : <Building layout={layout} ids={ids} dark={dark} />}
      {dark && <rect x={site.x} y={site.y} width={site.w} height={site.h} rx={side === 'cloud' ? (compact ? 18 : 32) : 3} fill="#05060f" opacity={side === 'cloud' ? 0.55 : 0.3} />}
      {alarm ? (
        <>
          <rect x={header.x} y={header.y + 1} width={widthOf(alarm, size) + (compact ? 16 : 28)} height={header.h - 2} rx={5} fill={dark ? '#4a1428' : '#4a3a12'} stroke={dark ? TONES.bad : TONES.warn} strokeWidth={1.2} />
          <text x={header.x + (compact ? 8 : 14)} y={base} className={compact ? 'ah-name-small' : 'ah-name'} fill={dark ? '#ffd0d0' : '#ffe9b0'}>{clip(alarm, header.w - 16, size)}</text>
        </>
      ) : (
        <text x={header.x + 2} y={base} className={compact ? 'ah-name-small' : 'ah-name'} fill={side === 'cloud' ? '#bfe0ff' : '#ecd9c6'}>{name}</text>
      )}
      {tiles &&
        Array.from({ length: plan.zones }, (_, zone) => {
          const gone = zone === lostZone;
          const letter = letterOf(zone);
          const x = from + zone * pitch;
          const [w, h] = [pitch - (compact ? 4 : 8), header.h - 4];
          return (
            <g key={zone} transform={`translate(${x} ${header.y + 2})`} data-zone={letter} data-lost={gone || undefined}>
              <rect width={w} height={h} rx={side === 'cloud' ? h / 2 : 2} fill={gone ? '#1c0a18' : ZONES[zone]} fillOpacity={gone ? 1 : 0.13} stroke={gone ? TONES.bad : ZONES[zone]} strokeOpacity={gone ? 1 : 0.6} strokeWidth={gone ? 1.8 : 1} />
              {gone && <rect width={w} height={h} rx={side === 'cloud' ? h / 2 : 2} fill={`url(#${ids}-hatch)`} />}
              <Unit x={compact ? 6 : 10} y={(h - (compact ? 10 : 17)) / 2} w={compact ? 6.5 : 15} h={compact ? 10 : 17} look={{ zone, state: gone ? 'down' : 'up', spare: false }} letter={compact ? undefined : letter} />
              <text x={compact ? 17 : 32} y={h / 2 + (compact ? 4 : 4.8)} className={compact ? 'ah-small-c' : 'ah-small'} fill={gone ? '#ffb3b3' : '#eef0ff'}>
                {clip(t(gone && !compact ? TEXT.zoneLost[side] : TEXT.zone[side], { letter }), w - (compact ? 20 : 38), compact ? 11 : 13)}
              </text>
            </g>
          );
        })}
      {free && (
        <>
          <text x={free.x + 6} y={free.y + (compact ? 22 : 40)} className={compact ? 'ah-small-c' : 'ah-small'} fill="#7df9c9">{t(TEXT.vpc)}</text>
          <text x={free.x + 6} y={free.y + (compact ? 37 : 59)} className={compact ? 'ah-count-small' : 'ah-count'} fill="#9fdcc8">10.20.0.0/16</text>
        </>
      )}
      {plan.parts.cluster && <rect x={herd.x} y={herd.y} width={herd.w} height={herd.h} rx={compact ? 6 : 12} fill="#8ea2ff" fillOpacity={0.07} stroke="#8ea2ff" strokeOpacity={0.6} strokeWidth={1.3} strokeDasharray="2 5" strokeLinecap="round" />}
    </g>
  );
}

const Person = ({ x, y, size, color }: { x: number; y: number; size: number; color: string }) => (
  <g transform={`translate(${x} ${y}) scale(${size})`} fill={color} stroke="#0b1030" strokeWidth={1}>
    <path d="M-10 22a10 11 0 0 1 20 0z" />
    <circle cy={5} r={6} />
  </g>
);

/** Those for whom all of this is done, and how many of them get an error. */
export function Customers({ world, layout, t, locale }: Omit<ViewProps, 'ids'>) {
  const { flow, bots } = world;
  const { users, compact } = layout;
  const { x, y, w, h } = users;
  const middle = x + w / 2;
  const failing = flow.errors >= 0.0005;
  const scale = compact ? 0.72 : 1;
  const line = (offset: number) => y + offset * scale;
  return (
    <g pointerEvents="none" textAnchor="middle">
      <rect x={x} y={y} width={w} height={h} rx={compact ? 12 : 18} fill="#141a4a" fillOpacity={0.75} stroke={failing ? TONES.bad : '#4b57a8'} strokeWidth={failing ? 1.6 : 1.1} />
      <Person x={middle - 17 * scale} y={line(30)} size={scale * 0.95} color="#8f9be6" />
      <Person x={middle + 17 * scale} y={line(30)} size={scale * 0.95} color="#8f9be6" />
      <Person x={middle} y={line(36)} size={scale * 1.2} color="#c9d0ff" />
      <text x={middle} y={line(86)} className={compact ? 'ah-small-c' : 'ah-small'} fill="#b9c0ee">{t(compact ? TEXT.customersShort : TEXT.customers)}</text>
      <text x={middle} y={line(112)} className={compact ? 'ah-percent-small' : 'ah-rate'} fill="#eef0ff">{short(flow.offered, locale)}</text>
      <text x={middle} y={line(compact ? 130 : 128)} className={compact ? 'ah-small-c' : 'ah-small'} fill="#8f99d6">rps</text>
      <text x={middle} y={line(compact ? 152 : 153)} className={compact ? 'ah-small-c ah-notice' : 'ah-small ah-notice'} fill={failing ? TONES.bad : TONES.good}>{compact ? portion(flow.errors, locale) : t(TEXT.errors, { errors: portion(flow.errors, locale) })}</text>
      {bots > 0 && <text x={middle} y={line(compact ? 171 : 176)} className={compact ? 'ah-small-c' : 'ah-small'} fill="#ff9ad5">{clip(t(TEXT.bots, { count: short(bots, locale) }), w, compact ? 11 : 13)}</text>}
    </g>
  );
}

/** The world outside: a few lines of a globe, and the name of the place. */
export function Outside({ layout, t }: { layout: Layout; t: Translate }) {
  const { compact, users } = layout;
  const edge = placeOf(layout, 'cdn');
  const x = edge.x + edge.w / 2;
  const y = users.y + users.h / 2;
  const r = compact ? 150 : 268;
  return (
    <g pointerEvents="none">
      <g fill="none" stroke="#6d7bd8" opacity={0.17}>
        <circle cx={x} cy={y} r={r} />
        <ellipse cx={x} cy={y} rx={r * 0.62} ry={r} />
        <ellipse cx={x} cy={y} rx={r * 0.2} ry={r} />
        <path d={`M${x - r} ${y}h${2 * r}M${x - r * 0.86} ${y - r / 2}h${r * 1.72}M${x - r * 0.86} ${y + r / 2}h${r * 1.72}`} />
      </g>
      <text x={compact ? 6 : 14} y={compact ? 22 : 31} className={compact ? 'ah-name-small' : 'ah-name'} fill="#9aa6ea">{t(TEXT.internet)}</text>
    </g>
  );
}

const UNITS = [
  ['up', 'up', false],
  ['spare', 'up', true],
  ['starting', 'starting', false],
  ['down', 'down', false],
] as const;

export const Legend = memo(function Legend({ layout, t }: { layout: Layout; t: Translate }) {
  const { legend: { x, y, h }, compact } = layout;
  const { legend } = TEXT;
  const pitch = compact ? 18 : 23;
  const top = y + (compact ? 13 : (h - 3 * pitch) / 2);
  const kinds = (['web', 'data', 'job'] as const).map((kind, index) => (
    <g key={kind}>
      <path d={`M${x + 4} ${top + index * pitch}h${compact ? 24 : 26}`} stroke={WIRE[kind].color} strokeWidth={compact ? 2.4 : 3.4} strokeDasharray={WIRE[kind].dash} />
      <text x={x + (compact ? 34 : 38)} y={top + index * pitch + 4.5} className={compact ? 'ah-small-c' : 'ah-small'}>{t(legend[kind])}</text>
    </g>
  ));
  return (
    <g role="img" aria-label={t(legend.label)} className="ah-legend" pointerEvents="none" fill="#a3abdf">
      {kinds}
      {!compact && (
        <>
          <circle cx={x + 17} cy={top + 3 * pitch} r={4} fill={TONES.bad} stroke="#0b1030" />
          <text x={x + 38} y={top + 3 * pitch + 4.5} className="ah-small">{t(legend.lost)}</text>
          {UNITS.map(([key, state, spare], index) => (
            <g key={key}>
              <Unit x={x + 132} y={top + index * pitch - 8.5} w={15} h={17} look={{ zone: 0, state, spare }} />
              <text x={x + 154} y={top + index * pitch + 4.5} className="ah-small">{t(legend[key])}</text>
            </g>
          ))}
        </>
      )}
    </g>
  );
});

/** The second site is a place of its own, with the same look in small. */
export function SecondSite({ layout, active }: { layout: Layout; active: boolean }) {
  const { x, y, w, h } = placeOf(layout, 'dr');
  const margin = layout.compact ? 2 : 5;
  return <rect pointerEvents="none" x={x - margin} y={y - margin} width={w + 2 * margin} height={h + 2 * margin} rx={layout.side === 'cloud' ? 18 : 4} fill="none" stroke={active ? TONES.good : layout.side === 'cloud' ? '#7fb9f5' : '#9c8878'} strokeOpacity={active ? 1 : 0.5} strokeWidth={active ? 2 : 1.4} />;
}

