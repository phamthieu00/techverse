import { memo, useEffect, useEffectEvent, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type FocusEvent, type KeyboardEvent, type MouseEvent, type PointerEvent, type Ref } from 'react';
import { useT } from '@techverse/i18n';
import { Button, cx } from '@techverse/ui';
import { CARGO, cargoOf, isAnswer } from '../../../live/cargo';
import type { Entry } from '../../../live/packets';
import type { Link, Mood, Studio } from '../engine/studio';
import { REACH, vlanColor } from '../model/catalog';
import { allBounds, areaAt, membersOf, type Box2, type Point } from '../model/edits';
import { deviceOf, modelOf, portName, textOf, type Area, type Device, type Plan } from '../model/plan';
import { Art, CableLine, Mark, type Look, type Sign } from './Art';
import {
  alive,
  ARROWS,
  boundsOfPlan,
  boxAround,
  boxOf,
  cameraOf,
  carry,
  chosenIds,
  covers,
  detailAt,
  deviceNear,
  join,
  nextToward,
  NOTHING,
  ownerOf,
  pick,
  regionOf,
  revealIn,
  snap,
  toScreen,
  toWorld,
  trackBetween,
  tracksOf,
  viewOf,
  zoomAt,
  type Camera,
  type Detail,
  type Selection,
  type Size,
  type Track,
  type View,
} from './geometry';
import { chipOf, MOOD_TEXT, portsUsed, TEXT, type ChipTone, type Power } from './text';

/** `move` is the usual one. The other two are for fingers, which have no Shift key and no handle to aim at. */
export type Tool = 'move' | 'cable' | 'select';

export interface CanvasHandle {
  /** Puts every dot where it belongs at this moment. */
  draw(): void;
  zoom(factor: number): void;
  fit(): void;
  /** Shows a box, moving no further than needed. */
  reveal(box: Box2): void;
  /** The middle of what can be seen, in the drawing. */
  centre(): Point;
  /** The place in the drawing under a point of the window, or null beside the board. */
  pointAt(clientX: number, clientY: number): Point | null;
  focus(): void;
}

// --- Areas -----------------------------------------------------------------------------------

/** Large ones first, so that a small one inside another stays within reach. */
function areasOf(plan: Plan): { area: Area; box: Box2 }[] {
  const bounds = allBounds(plan);
  return plan.areas.map((area) => ({ area, box: bounds.get(area.id) as Box2 })).sort((a, b) => b.box.width * b.box.height - a.box.width * a.box.height);
}

const AreaLayer = memo(function AreaLayer({ plan, chosen }: { plan: Plan; chosen: string | null }) {
  return (
    <g pointerEvents="none">
      {areasOf(plan).map(({ area: { id, color }, box }) => (
        <rect key={id} {...box} rx={16} fill={color} fillOpacity={chosen === id ? 0.13 : 0.07} stroke={color} strokeOpacity={chosen === id ? 1 : 0.5} strokeWidth={chosen === id ? 2.5 : 1.5} />
      ))}
    </g>
  );
});

/** How far a title may reach into its area before it covers the first row, and how far out before it covers what stands above. */
const ROOM = { full: { inside: 46, above: 30 }, some: { inside: 46, above: 30 }, spots: { inside: 58, above: 62 } };

/** The titles lie on top of everything else: they are what an area is held by. `size` grows with the distance. */
const TitleLayer = memo(function TitleLayer({ plan, chosen, size, detail }: { plan: Plan; chosen: string | null; size: number; detail: Detail }) {
  const t = useT();
  return (
    <g>
      {areasOf(plan).map(({ area: { id, name, color, vlan }, box }) => {
        const own = t(textOf(name));
        // From far away the name needs the room, and the colour tells the VLAN as well.
        const text = vlan === null || detail === 'spots' ? own : `${own} · VLAN ${vlan}`;
        const count = membersOf(plan, id).length;
        const { inside, above } = ROOM[detail];
        const letters = Math.max(14, Math.min(size, (inside + above) / 1.75, (box.width - 30) / (text.length * 0.54)));
        const height = letters * 1.75;
        // A small title lies in the corner. A large one climbs over the edge instead of growing down to the devices.
        const top = box.y + Math.min(7, inside - height);
        return (
          <g key={id} data-area={id} role="button" tabIndex={0} aria-pressed={chosen === id} aria-label={t(TEXT.area, { name: own, count })} className="ns-title" fontSize={letters}>
            <rect x={box.x + 7} y={top} width={Math.min(box.width - 14, text.length * letters * 0.54 + 20)} height={height} rx={Math.max(8, letters * 0.4)} fill="#0d1338" fillOpacity={0.94} stroke={color} strokeOpacity={0.5} />
            <text x={box.x + 16} y={top + letters * 1.22} fill={color}>
              {text}
            </text>
          </g>
        );
      })}
    </g>
  );
});

// --- Cables ----------------------------------------------------------------------------------

/** What a cable looks like follows from its two ends: whether they have power, and what they let through. */
function lookOf(studio: Studio, a: string, b: string): { look: Look; color: string } {
  const lamps = [studio.lamp(a), studio.lamp(b)];
  if (lamps.includes('dark')) return { look: 'dead', color: '#59639a' };
  if (lamps.includes('blocked')) return { look: 'blocked', color: '#ff9a3d' };
  if (lamps.includes('waking')) return { look: 'waking', color: '#ffd166' };
  const modes = [studio.modeOf(a), studio.modeOf(b)];
  if (modes.includes('routed')) return { look: 'routed', color: '#8fb0ff' };
  if (modes.includes('trunk')) return { look: 'trunk', color: '#dfe4ff' };
  const vlan = modes.find((mode) => typeof mode === 'number');
  return { look: 'access', color: vlan === undefined ? '#dfe4ff' : vlanColor(vlan) };
}

/** Which port a cable is in, written beside it. */
function PortTag({ at, text }: { at: Point; text: string }) {
  const width = text.length * 6.4 + 10;
  return (
    <g transform={`translate(${at.x} ${at.y})`} pointerEvents="none">
      <rect x={-width / 2} y={-8} width={width} height={16} rx={5} fill="#060918" stroke="#8089c4" />
      <text y={3.8} textAnchor="middle" className="ns-chip" fill="#dfe4ff">
        {text}
      </text>
    </g>
  );
}

/** How long a cable stays bright after something has passed, for those who see no dots. */
const AFTERGLOW = 1500;
/** With more cables than this, the names of their ports would only cover each other. */
const NAMED = 8;

interface LayerProps {
  studio: Studio;
  version: number;
  plan: Plan;
  detail: Detail;
  still: boolean;
  /** The part of the drawing in sight, in plain numbers so that React can compare them. */
  left: number;
  top: number;
  width: number;
  height: number;
}

const CableLayer = memo(function CableLayer({ studio, plan, tracks, places, detail, still, chosen, single, left, top, width, height }: LayerProps & { tracks: ReadonlyMap<string, Track>; places: ReadonlyMap<string, Device>; chosen: string | null; single: string | null }) {
  const region = { x: left, y: top, width, height };
  const seen = ({ a, b }: Track) => covers(region, boxAround([a, b]) as Box2);
  const busy = (a: string, b: string) => still && studio.now - Math.max(studio.activity.get(a as `${string}:${string}`) ?? -Infinity, studio.activity.get(b as `${string}:${string}`) ?? -Infinity) < AFTERGLOW;
  const waves = [...studio.links.values()].filter((link) => link.media === 'air');
  const mine = single === null ? [] : plan.cables.filter(({ a, b }) => deviceOf(a) === single || deviceOf(b) === single);
  const named = plan.cables.filter((cable) => cable.id === chosen || (mine.length <= NAMED && mine.includes(cable)));
  return (
    <g>
      {waves.map(({ id, a, b }) => {
        const track = airTrack(places, a, b);
        if (!track || !seen(track)) return null;
        const mode = [studio.modeOf(a), studio.modeOf(b)].find((entry) => typeof entry === 'number');
        return <CableLine key={id} id={id} d={track.d} look="radio" color={mode === undefined || mode === 1 ? '#7df9c9' : vlanColor(mode)} fibre={false} chosen={false} busy={busy(a, b)} detail={detail} x={0} y={0} />;
      })}
      {plan.cables.map(({ id, a, b, media }) => {
        const track = tracks.get(id);
        if (!track || !seen(track)) return null;
        const { x, y } = track.at(0.5);
        return <CableLine key={id} id={id} d={track.d} {...lookOf(studio, a, b)} fibre={media === 'fibre'} chosen={chosen === id} busy={busy(a, b)} detail={detail} x={x} y={y} />;
      })}
      {detail === 'full' &&
        named.map(({ id, a, b }) => {
          const track = tracks.get(id);
          if (!track) return null;
          // Beside the drawing of the device, however long the cable is.
          const away = Math.min(0.42, 62 / (Math.hypot(track.a.x - track.b.x, track.a.y - track.b.y) || 1));
          return (
            <g key={id}>
              {(single === null || deviceOf(a) === single || chosen === id) && <PortTag at={track.at(away)} text={portName(a)} />}
              {(single === null || deviceOf(b) === single || chosen === id) && <PortTag at={track.at(1 - away)} text={portName(b)} />}
            </g>
          );
        })}
    </g>
  );
});

/** The way through the air, from a machine to its access point. */
function airTrack(places: ReadonlyMap<string, Point>, a: string, b: string): Track | null {
  const [from, to] = [places.get(deviceOf(a)), places.get(deviceOf(b))];
  return from && to ? trackBetween(from, to) : null;
}

// --- Devices ---------------------------------------------------------------------------------

const TONE: Record<ChipTone, string> = { good: '#7df9c9', warn: '#ffd166', bad: '#ff8f8f', idle: '#a4adde' };
const SPOT: Record<Sign, string> = { good: '#3ddc97', bad: '#ff6b6b', waiting: '#ffd166', booting: '#ffd166', off: '#39427d' };
const clip = (text: string, length: number): string => (text.length > length ? `${text.slice(0, length - 1)}…` : text);

interface NodeProps {
  device: Device;
  name: string;
  /** Everything there is to say, for those who listen. */
  label: string;
  power: Power;
  mood: Mood;
  chip: string | null;
  tone: ChipTone;
  detail: Detail;
  chosen: boolean;
  /** The one the Tab key goes to. The arrow keys lead to all the others. */
  active: boolean;
  /** Something is about to be plugged in here, and whether it would fit. */
  welcome: 'yes' | 'no' | null;
}

const Node = memo(function Node({ device, name, label, power, mood, chip, tone, detail, chosen, active, welcome }: NodeProps) {
  const model = modelOf(device);
  const sign: Sign | null = power === 'off' ? 'off' : power === 'booting' ? 'booting' : mood === 'idle' ? null : mood;
  const width = Math.max(40, (chip?.length ?? 0) * 6.1 + 12);
  return (
    <g data-device={device.id} data-sign={sign ?? undefined} role="button" tabIndex={active ? 0 : -1} aria-pressed={chosen} aria-label={label} className={cx('ns-device', chosen && 'ns-chosen')} transform={`translate(${device.x} ${device.y})`}>
      <rect className={cx('ns-plate', welcome && `ns-${welcome}`)} x={-50} y={-38} width={100} height={detail === 'full' ? 92 : 76} rx={14} vectorEffect="non-scaling-stroke" />
      {detail === 'spots' ? (
        <>
          {model.kind === 'host' ? <circle r={24} fill={SPOT[sign ?? 'waiting']} opacity={sign === null ? 0.5 : 1} /> : <rect x={-34} y={-24} width={68} height={48} rx={12} fill={sign === 'off' ? SPOT.off : '#7f8de0'} stroke="#dfe4ff" strokeWidth={4} />}
          {sign === 'bad' && (
            <g transform="translate(22 -20) scale(3)">
              <Mark sign="bad" />
            </g>
          )}
        </>
      ) : (
        <>
          <g transform="translate(0 -6)">
            <Art model={device.model} on={power === 'on'} mood={mood} />
          </g>
          {sign && (
            <g transform={detail === 'full' ? 'translate(30 -27)' : 'translate(28 -26) scale(1.7)'}>
              <Mark sign={sign} />
            </g>
          )}
        </>
      )}
      {detail === 'full' && (
        <>
          <text y={31} textAnchor="middle" className="ns-name">
            {clip(name, 18)}
          </text>
          {chip !== null && (
            <>
              <rect x={-width / 2} y={36} width={width} height={15} rx={7.5} fill="#060918" stroke={TONE[tone]} strokeOpacity={0.6} />
              <text y={46.8} textAnchor="middle" className="ns-chip" fill={TONE[tone]}>
                {chip}
              </text>
            </>
          )}
        </>
      )}
      {model.ports.length > 0 && detail !== 'spots' && (detail === 'full' || chosen) && (
        <g data-handle={device.id} className="ns-handle" transform={detail === 'full' ? 'translate(45 0)' : 'translate(50 0) scale(1.7)'}>
          <circle r={15} fill="transparent" />
          <circle r={8.5} fill="#4fd1ff" stroke="#060918" strokeWidth={1.5} />
          <path d="M-4 0h8M0-4v8" stroke="#04061a" strokeWidth={2.2} strokeLinecap="round" />
        </g>
      )}
    </g>
  );
});

const NodeLayer = memo(function NodeLayer({ studio, plan, detail, chosen, active, held, over, fits, left, top, width, height }: LayerProps & { chosen: ReadonlySet<string>; active: string | null; held: string | null; over: string | null; fits: boolean }) {
  const t = useT();
  const region = { x: left, y: top, width, height };
  const used = new Map<string, number>();
  for (const { a, b } of plan.cables) for (const id of [deviceOf(a), deviceOf(b)]) used.set(id, (used.get(id) ?? 0) + 1);
  return (
    <g>
      {plan.devices.map((device) => {
        // The one with the keyboard on it has to stay, or the keyboard would lose its place.
        if (device.id !== active && !covers(region, boxOf(device))) return null;
        const model = modelOf(device);
        const power = studio.powerOf(device.id);
        const mood = studio.moodOf(device.id);
        const ports = model.kind === 'box' ? t(portsUsed(used.get(device.id) ?? 0, model.ports.length)) : null;
        const chip = chipOf(studio, device, power);
        const text = chip ? t(chip.text) : ports;
        const name = t(textOf(device.name));
        const state = [chip ? t(chip.text) : null, ports, power === 'on' && MOOD_TEXT[mood] ? t(MOOD_TEXT[mood]) : null].filter(Boolean).join(', ');
        return (
          <Node
            key={device.id}
            device={device}
            name={name}
            label={t(TEXT.device, { name, model: t(model.name), state })}
            power={power}
            mood={mood}
            chip={text}
            tone={chip?.tone ?? 'idle'}
            detail={detail}
            chosen={chosen.has(device.id)}
            active={device.id === active}
            welcome={device.id === held ? 'yes' : device.id === over ? (fits ? 'yes' : 'no') : null}
          />
        );
      })}
    </g>
  );
});

/** How far the Wi-Fi goes: around a chosen access point, and around all of them while somebody carries a laptop. */
function Reaches({ plan, chosen, carrying }: { plan: Plan; chosen: ReadonlySet<string>; carrying: ReadonlySet<string> | null }) {
  const wireless = carrying !== null && plan.devices.some((device) => carrying.has(device.id) && device.host && modelOf(device).radio);
  return (
    <g pointerEvents="none">
      {plan.devices
        .filter((device) => device.box && modelOf(device).radio && device.on && (wireless || (chosen.size === 1 && chosen.has(device.id))))
        .map(({ id, x, y }) => (
          <circle key={id} cx={x} cy={y} r={REACH} fill="#7df9c9" fillOpacity={0.05} stroke="#7df9c9" strokeOpacity={0.6} strokeWidth={1.5} strokeDasharray="3 8" vectorEffect="non-scaling-stroke" />
        ))}
    </g>
  );
}

// --- Words in the air ------------------------------------------------------------------------

/** How long a sentence hangs in the air, in the time of the studio. */
const SPOKEN = 3800;

function Bubbles({ studio, places, view, size }: { studio: Studio; places: ReadonlyMap<string, Device>; view: View; size: Size }) {
  const t = useT();
  if (detailAt(view.k) !== 'full') return null;
  const latest = new Map<string, { entry: Entry; at: Point }>();
  for (let index = studio.log.length - 1; index >= 0 && studio.now - studio.log[index].at < SPOKEN && latest.size < 4; index -= 1) {
    const entry = studio.log[index];
    const device = places.get(entry.device);
    if (entry.how !== 'aloud' || !device || latest.has(entry.device)) continue;
    const at = toScreen(view, { x: device.x, y: device.y - 34 });
    if (at.x > 20 && at.x < size.width - 20 && at.y > 40 && at.y < size.height) latest.set(entry.device, { entry, at });
  }
  return (
    <div className="pointer-events-none absolute inset-0 overflow-hidden" aria-hidden="true">
      {[...latest.values()].map(({ entry, at }) => (
        <div key={entry.id} className={`ns-bubble ns-bubble-${entry.tone}`} style={{ left: at.x, top: at.y, transform: `translate(-${at.x < 130 ? 15 : at.x > size.width - 130 ? 85 : 50}%, -100%)` }}>
          {t(entry.text)}
        </div>
      ))}
    </div>
  );
}

// --- Dots --------------------------------------------------------------------------------------

/** Draws everything that is under way. Thousands of dots are too many for the browser to keep as elements. */
function paint(pen: CanvasRenderingContext2D, studio: Studio, view: View, size: Size, trackOf: (link: Link) => Track | null): void {
  const radius = Math.min(5.5, Math.max(1.8, 4.6 * view.k));
  const ways = new Map<string, Track | null>();
  for (const { frame, link, forward, from, until } of studio.flights) {
    let track = ways.get(link.id);
    if (track === undefined) ways.set(link.id, (track = trackOf(link)));
    if (!track) continue;
    const part = until > from ? Math.min(1, Math.max(0, (studio.now - from) / (until - from))) : 1;
    const { x, y } = toScreen(view, track.at(forward ? part : 1 - part));
    if (x < -10 || y < -10 || x > size.width + 10 || y > size.height + 10) continue;
    const { color } = CARGO[cargoOf(frame.packet)];
    const r = frame.dst === '*' ? radius * 1.2 : radius;
    pen.fillStyle = color;
    pen.globalAlpha = 0.25;
    pen.beginPath();
    pen.arc(x, y, r * 1.9, 0, Math.PI * 2);
    pen.fill();
    pen.globalAlpha = 1;
    pen.beginPath();
    pen.arc(x, y, r, 0, Math.PI * 2);
    // An answer is hollow.
    if (isAnswer(frame.packet)) {
      pen.fillStyle = '#060918';
      pen.fill();
      pen.strokeStyle = color;
      pen.lineWidth = r * 0.55;
      pen.stroke();
    } else {
      pen.fill();
    }
  }
}

// --- The board ----------------------------------------------------------------------------------

type Target = { kind: 'device'; id: string; handle: boolean } | { kind: 'area'; id: string } | { kind: 'cable'; id: string } | { kind: 'empty' };

function targetOf(event: { target: EventTarget }): Target {
  const at = (name: string) => (event.target as Element).closest<SVGElement>(`[data-${name}]`)?.dataset[name];
  const [handle, device, area, cable] = [at('handle'), at('device'), at('area'), at('cable')];
  if (device) return { kind: 'device', id: device, handle: handle !== undefined };
  if (area) return { kind: 'area', id: area };
  if (cable) return { kind: 'cable', id: cable };
  return { kind: 'empty' };
}

type Gesture =
  /** A finger or a button is down, and nobody knows yet what it will become. */
  | { kind: 'press'; on: Target; start: Point; world: Point; pan: boolean; add: boolean; slack: number }
  | { kind: 'pan'; last: Point }
  | { kind: 'pinch'; middle: Point; distance: number }
  | { kind: 'carry'; world: Point; ids: ReadonlySet<string>; area: string | null }
  | { kind: 'band'; world: Point; base: ReadonlySet<string> }
  | { kind: 'wire'; from: string };

interface CanvasProps {
  studio: Studio;
  version: number;
  selection: Selection;
  /** The device or port that holds one end of the cable in the learner's hand. */
  held: string | null;
  tool: Tool;
  still: boolean;
  handle: Ref<CanvasHandle>;
  /** `quiet`: no reason to open the panel. */
  onSelect(selection: Selection, quiet?: boolean): void;
  onHold(from: string | null): void;
  /** `keep`: when it does not fit, the cable stays in the hand. */
  onConnect(from: string, to: string, keep: boolean): void;
  onCarry(ids: ReadonlySet<string>, by: Point, area: string | null): void;
}

const same = (a: Point, b: Point): boolean => a.x === b.x && a.y === b.y;

/** The drawing board, and what hands can do on it. */
export function Canvas({ studio, version, selection, held, tool, still, handle, onSelect, onHold, onConnect, onCarry }: CanvasProps) {
  const t = useT();
  const { plan } = studio;
  const stage = useRef<HTMLDivElement>(null);
  const svg = useRef<SVGSVGElement>(null);
  const surface = useRef<HTMLCanvasElement>(null);
  const pen = useRef<CanvasRenderingContext2D | null | undefined>(undefined);
  const painted = useRef(false);
  const loose = useRef<SVGPathElement>(null);

  const [size, setSize] = useState<Size>({ width: 900, height: 560 });
  const [camera, setCamera] = useState<Camera>(() => ({ around: boundsOfPlan(plan) }));
  const [seen, setSeen] = useState(studio);
  const [load, setLoad] = useState<{ ids: ReadonlySet<string>; by: Point; area: string | null } | null>(null);
  const [band, setBand] = useState<Box2 | null>(null);
  /** The device under the end of the cable. */
  const [over, setOver] = useState<string | null>(null);
  const [cursor, setCursor] = useState<string | null>(null);
  if (seen !== studio) {
    setSeen(studio);
    setCamera({ around: boundsOfPlan(plan) });
    setLoad(null);
    setBand(null);
    setOver(null);
  }

  const gesture = useRef<Gesture | null>(null);
  const pointers = useRef(new Map<number, Point>());
  const dragged = useRef(false);
  const space = useRef(false);
  const hovering = useRef(false);
  /** Where the pointer was last seen, for a cable that has just been picked up. */
  const pointer = useRef<Point | null>(null);
  /** The device that gets the keyboard as soon as it is drawn. */
  const wish = useRef<string | null>(null);

  // What is being carried is drawn where it would land, areas and cables included.
  const shown = useMemo(() => (load ? carry(plan, load.ids, load.by, load.area) : plan), [plan, load]);
  const tracks = useMemo(() => tracksOf(shown), [shown]);
  const places = useMemo(() => new Map(shown.devices.map((device) => [device.id, device])), [shown]);
  const view = viewOf(camera, size);
  const detail = detailAt(view.k);
  const region = regionOf(view, size);
  const chosen = chosenIds(selection);
  const active = cursor !== null && places.has(cursor) ? cursor : ([...chosen].find((id) => places.has(id)) ?? plan.devices[0]?.id ?? null);
  const hand = held === null ? undefined : places.get(ownerOf(held));
  const around = boundsOfPlan(shown);
  const lost = around !== null && !covers({ ...toWorld(view, { x: 0, y: 0 }), width: size.width / view.k, height: size.height / view.k }, around);

  const steer = (change: (view: View) => View) =>
    setCamera((before) => {
      const now = viewOf(before, size);
      const next = change(now);
      return next === now ? before : cameraOf(next, size);
    });

  /** A point of the window, seen from the corner of the board. */
  const spot = (event: { clientX: number; clientY: number }): Point => {
    const box = stage.current?.getBoundingClientRect();
    return { x: event.clientX - (box?.left ?? 0), y: event.clientY - (box?.top ?? 0) };
  };

  useImperativeHandle(
    handle,
    () => ({
      draw() {
        const board = surface.current;
        if (!board) return;
        // Where there is nothing to draw with, everything else still works.
        if (pen.current === undefined) pen.current = board.getContext?.('2d') ?? null;
        const context = pen.current;
        if (!context) return;
        const ratio = Math.min(2, window.devicePixelRatio || 1);
        const [width, height] = [Math.round(size.width * ratio), Math.round(size.height * ratio)];
        if (board.width !== width || board.height !== height) {
          board.width = width;
          board.height = height;
        } else if (painted.current) {
          context.setTransform(1, 0, 0, 1, 0, 0);
          context.clearRect(0, 0, width, height);
        }
        painted.current = !still && studio.flights.size > 0;
        if (!painted.current) return;
        context.setTransform(ratio, 0, 0, ratio, 0, 0);
        paint(context, studio, viewOf(camera, size), size, ({ id, a, b }) => tracks.get(id) ?? airTrack(places, a, b));
      },
      zoom(factor) {
        setCamera((before) => cameraOf(zoomAt(viewOf(before, size), factor, { x: size.width / 2, y: size.height / 2 }), size));
      },
      fit() {
        setCamera({ around: boundsOfPlan(studio.plan) });
      },
      reveal(box) {
        setCamera((before) => cameraOf(revealIn(viewOf(before, size), box, size), size));
      },
      centre: () => toWorld(viewOf(camera, size), { x: size.width / 2, y: size.height / 2 }),
      pointAt(clientX, clientY) {
        const box = stage.current?.getBoundingClientRect();
        if (!box || clientX < box.left || clientY < box.top || clientX > box.left + box.width || clientY > box.top + box.height) return null;
        return toWorld(viewOf(camera, size), { x: clientX - box.left, y: clientY - box.top });
      },
      focus: () => stage.current?.focus({ preventScroll: true }),
    }),
    [studio, camera, size, still, tracks, places],
  );

  useEffect(() => {
    if (!stage.current) return;
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      if (width > 0 && height > 0) setSize({ width, height });
    });
    observer.observe(stage.current);
    return () => observer.disconnect();
  }, []);

  // --- The wheel, and two fingers on a touchpad

  /** Turning that began beside the board scrolls the page on, or nobody would ever get past it. */
  const elsewhere = useRef(-Infinity);
  const rolled = useRef<{ at: number; zoom: boolean }>({ at: -Infinity, zoom: false });
  const wheel = useEffectEvent((event: WheelEvent) => {
    if (event.timeStamp - elsewhere.current < 250) {
      elsewhere.current = event.timeStamp;
      return;
    }
    event.preventDefault();
    const pinch = event.ctrlKey || event.metaKey;
    // A mouse wheel turns in large steps and only up and down. One movement stays what it was at its beginning.
    const zoom = pinch || (event.timeStamp - rolled.current.at < 250 ? rolled.current.zoom : event.deltaMode !== 0 || (event.deltaX === 0 && Math.abs(event.deltaY) >= 40));
    rolled.current = { at: event.timeStamp, zoom };
    const unit = event.deltaMode === 0 ? 1 : 24;
    const at = spot(event);
    if (zoom) steer((now) => zoomAt(now, Math.exp(-event.deltaY * unit * (pinch && Math.abs(event.deltaY) < 40 ? 0.01 : 0.0016)), at));
    else steer((now) => ({ ...now, x: now.x - event.deltaX, y: now.y - event.deltaY }));
  });
  useEffect(() => {
    const board = stage.current;
    if (!board) return;
    const roll = (event: WheelEvent) => wheel(event);
    const outside = (event: WheelEvent) => {
      if (!board.contains(event.target as globalThis.Node)) elsewhere.current = event.timeStamp;
    };
    board.addEventListener('wheel', roll, { passive: false });
    window.addEventListener('wheel', outside, { passive: true, capture: true });
    return () => {
      board.removeEventListener('wheel', roll);
      window.removeEventListener('wheel', outside, { capture: true });
    };
  }, []);

  // --- Fingers and buttons

  /** The free end follows the pointer without waiting for React. */
  const dangle = (from: Point, to: Point) => loose.current?.setAttribute('d', trackBetween(from, to).d);
  useLayoutEffect(() => {
    if (hand && pointer.current) dangle(hand, pointer.current);
  }, [hand]);
  useLayoutEffect(() => {
    // Somebody put the cable away while it was being dragged.
    if (held === null && gesture.current?.kind === 'wire') gesture.current = null;
  }, [held]);

  const drop = () => {
    gesture.current = null;
    setLoad(null);
    setBand(null);
    setOver(null);
  };

  const pinchOf = (): { middle: Point; distance: number } => {
    const [a, b] = [...pointers.current.values()];
    return { middle: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, distance: Math.hypot(a.x - b.x, a.y - b.y) };
  };

  const down = (event: PointerEvent) => {
    if (event.button > 1) return;
    const at = spot(event);
    pointers.current.set(event.pointerId, at);
    dragged.current = false;
    if (pointers.current.size === 2) {
      if (gesture.current?.kind === 'wire') onHold(null);
      drop();
      dragged.current = true;
      gesture.current = { kind: 'pinch', ...pinchOf() };
      return;
    }
    gesture.current = { kind: 'press', on: targetOf(event), start: at, world: toWorld(view, at), pan: event.button === 1 || space.current, add: event.shiftKey, slack: event.pointerType === 'touch' ? 9 : 5 };
  };

  /** What a press becomes once it moves. */
  const begin = ({ on, start, world, pan, add }: Extract<Gesture, { kind: 'press' }>): Gesture => {
    if (pan) return { kind: 'pan', last: start };
    if (on.kind === 'device' && (on.handle || tool === 'cable')) {
      // From one of several chosen devices, the cable starts at all of them.
      onHold(on.id);
      return { kind: 'wire', from: on.id };
    }
    if (tool === 'select' || (add && on.kind !== 'device')) return { kind: 'band', world, base: add ? chosen : new Set() };
    if (on.kind === 'device') {
      const ids = chosen.has(on.id) ? chosen : new Set([on.id]);
      if (ids !== chosen) onSelect(pick(on.id), true);
      return { kind: 'carry', world, ids, area: null };
    }
    if (on.kind === 'area') return { kind: 'carry', world, ids: new Set(membersOf(plan, on.id).map((device) => device.id)), area: on.id };
    return { kind: 'pan', last: start };
  };

  const drag = (event: PointerEvent) => {
    const at = spot(event);
    const world = toWorld(view, at);
    if (pointers.current.has(event.pointerId)) pointers.current.set(event.pointerId, at);
    pointer.current = world;
    let now = gesture.current;
    if (now?.kind === 'press') {
      if (Math.hypot(at.x - now.start.x, at.y - now.start.y) <= now.slack) return;
      now = begin(now);
      gesture.current = now;
      dragged.current = true;
      svg.current?.setPointerCapture?.(event.pointerId);
    }
    if (now?.kind === 'pinch') {
      const next = pinchOf();
      const { middle, distance } = now;
      steer((before) => {
        const zoomed = zoomAt(before, next.distance / (distance || 1), middle);
        return { ...zoomed, x: zoomed.x + next.middle.x - middle.x, y: zoomed.y + next.middle.y - middle.y };
      });
      gesture.current = { kind: 'pinch', ...next };
    } else if (now?.kind === 'pan') {
      const { last } = now;
      steer((before) => ({ ...before, x: before.x + at.x - last.x, y: before.y + at.y - last.y }));
      gesture.current = { kind: 'pan', last: at };
    } else if (now?.kind === 'carry') {
      const { ids, area } = now;
      const by = { x: snap(world.x - now.world.x), y: snap(world.y - now.world.y) };
      setLoad((before) => (before && same(before.by, by) ? before : { ids, area, by }));
    } else if (now?.kind === 'band') {
      const from = now.world;
      setBand({ x: Math.min(from.x, world.x), y: Math.min(from.y, world.y), width: Math.abs(from.x - world.x), height: Math.abs(from.y - world.y) });
    } else if (hand || now?.kind === 'wire') {
      const from = hand ?? places.get((now as { from: string }).from);
      if (from) dangle(from, world);
      const near = deviceNear(plan, world, Math.max(44, 20 / view.k));
      setOver(near !== null && near !== from?.id ? near : null);
    }
  };

  const release = (event: PointerEvent) => {
    pointers.current.delete(event.pointerId);
    const now = gesture.current;
    if (!now || now.kind === 'press') {
      gesture.current = null;
      return;
    }
    if (now.kind === 'pinch') {
      // One finger stays on the board and goes on pushing it.
      const [rest] = [...pointers.current.values()];
      gesture.current = rest ? { kind: 'pan', last: rest } : null;
      return;
    }
    const world = toWorld(view, spot(event));
    drop();
    if (now.kind === 'carry') {
      const by = { x: snap(world.x - now.world.x), y: snap(world.y - now.world.y) };
      if (by.x !== 0 || by.y !== 0) onCarry(now.ids, by, now.area);
    } else if (now.kind === 'band') {
      const [low, high] = [{ x: Math.min(now.world.x, world.x), y: Math.min(now.world.y, world.y) }, { x: Math.max(now.world.x, world.x), y: Math.max(now.world.y, world.y) }];
      const caught = plan.devices.filter(({ x, y }) => x >= low.x && x <= high.x && y >= low.y && y <= high.y).map(({ id }) => id);
      const ids = new Set([...now.base, ...caught]);
      onSelect(ids.size === 0 ? NOTHING : { kind: 'devices', ids });
    } else if (now.kind === 'wire') {
      const to = deviceNear(plan, world, Math.max(44, 20 / view.k));
      if (to !== null && to !== now.from) onConnect(now.from, to, false);
      else onHold(null);
    }
  };

  /** A quick hand is beyond the edge, or over the badge in the corner, before a single move was reported in here. */
  const leave = (event: PointerEvent) => {
    if (gesture.current?.kind === 'press') drag(event);
  };

  const abort = (event: PointerEvent) => {
    pointers.current.delete(event.pointerId);
    if (gesture.current?.kind === 'wire') onHold(null);
    drop();
  };

  /** With a cable in the hand every device is a place to plug it in. */
  const touch = (id: string) => {
    if (held !== null && ownerOf(held) !== id) onConnect(held, id, true);
    else onHold(held === null ? id : null);
  };
  const choose = (id: string, add: boolean) => {
    if (!add) {
      onSelect(pick(id));
      return;
    }
    const ids = new Set(chosen);
    if (!ids.delete(id)) ids.add(id);
    onSelect(ids.size === 0 ? NOTHING : { kind: 'devices', ids });
  };

  const click = (event: MouseEvent) => {
    // The browser reports a click at the end of every drag as well.
    if (dragged.current) {
      dragged.current = false;
      return;
    }
    const on = targetOf(event);
    if (on.kind === 'device') {
      if (held !== null || tool === 'cable' || (on.handle && event.detail > 0)) touch(on.id);
      else choose(on.id, tool === 'select' || event.shiftKey || event.ctrlKey || event.metaKey);
    } else if (held !== null || tool === 'cable') {
      return;
    } else if (on.kind === 'empty') {
      const area = areaAt(plan, toWorld(view, spot(event)));
      onSelect(area === null || tool === 'select' ? NOTHING : { kind: 'area', id: area });
    } else {
      onSelect(on);
    }
  };

  // --- Keys

  const key = (event: KeyboardEvent) => {
    const on = targetOf(event);
    const enter = event.key === 'Enter' || event.key === ' ';
    if (on.kind === 'area' && enter) {
      event.preventDefault();
      onSelect({ kind: 'area', id: on.id });
      return;
    }
    const device = on.kind === 'device' ? places.get(on.id) : undefined;
    if (!device) return;
    const arrow = ARROWS[event.key];
    if (arrow) {
      event.preventDefault();
      if (event.altKey) {
        const by = { x: arrow.x * 28, y: arrow.y * 28 };
        onCarry(chosen.has(device.id) ? chosen : new Set([device.id]), by, null);
        steer((now) => revealIn(now, boxOf({ x: device.x + by.x, y: device.y + by.y }), size));
        return;
      }
      const next = nextToward(plan, device, arrow);
      const to = next === null ? undefined : places.get(next);
      if (!to) return;
      wish.current = to.id;
      setCursor(to.id);
      steer((now) => revealIn(now, boxOf(to), size));
      // Somebody on the way to the other end of a cable does not want to hear about every device in between.
      if (held === null) onSelect(event.shiftKey ? { kind: 'devices', ids: new Set([...chosen, device.id, to.id]) } : pick(to.id));
    } else if (enter) {
      event.preventDefault();
      if (held !== null || tool === 'cable') touch(device.id);
      else choose(device.id, event.shiftKey);
    } else if (event.key.toLowerCase() === 'c' && !event.ctrlKey && !event.metaKey && !event.altKey) {
      event.preventDefault();
      onHold(device.id);
    }
  };
  useLayoutEffect(() => {
    if (wish.current === null) return;
    svg.current?.querySelector<SVGElement>(`[data-device="${wish.current}"]`)?.focus({ preventScroll: true });
    wish.current = null;
  }, [cursor]);
  const focus = (event: FocusEvent) => {
    const on = targetOf(event);
    if (on.kind === 'device') setCursor(on.id);
  };

  /** The space bar turns the pointer into a hand that pushes the board. */
  const bar = useEffectEvent((event: globalThis.KeyboardEvent) => {
    if (event.key !== ' ') return;
    if (event.type === 'keyup') {
      space.current = false;
      return;
    }
    if (!hovering.current || (event.target as Element).closest?.('input, textarea, select, button, a')) return;
    space.current = true;
    event.preventDefault();
  });
  const escape = useEffectEvent((event: globalThis.KeyboardEvent) => {
    if (event.key !== 'Escape') return;
    event.stopImmediatePropagation();
    dragged.current = true;
    drop();
  });
  const dragging = load !== null || band !== null;
  useEffect(() => {
    const press = (event: globalThis.KeyboardEvent) => bar(event);
    window.addEventListener('keydown', press);
    window.addEventListener('keyup', press);
    return () => {
      window.removeEventListener('keydown', press);
      window.removeEventListener('keyup', press);
    };
  }, []);
  useEffect(() => {
    if (!dragging) return;
    const press = (event: globalThis.KeyboardEvent) => escape(event);
    window.addEventListener('keydown', press, true);
    return () => window.removeEventListener('keydown', press, true);
  }, [dragging]);

  const fits = held !== null && over !== null && !('refusal' in join(plan, held, over));
  const area = selection.kind === 'area' ? selection.id : null;
  const shared = { studio, version, plan: shown, detail, still, left: region.x, top: region.y, width: region.width, height: region.height };
  const current = alive(plan, selection);
  const grid = 28 * view.k * (detail === 'full' ? 1 : detail === 'some' ? 4 : 16);
  return (
    <div
      ref={stage}
      tabIndex={-1}
      className={cx('ns-stage', `ns-tool-${held !== null ? 'cable' : tool}`)}
      style={{ backgroundSize: `${grid}px ${grid}px`, backgroundPosition: `${view.x}px ${view.y}px` }}
      onPointerEnter={() => {
        hovering.current = true;
      }}
      onPointerLeave={() => {
        hovering.current = false;
      }}
    >
      <svg
        ref={svg}
        role="group"
        aria-label={t(TEXT.board)}
        aria-description={t(TEXT.keys)}
        className="ns-board"
        onPointerDown={down}
        onPointerMove={drag}
        onPointerLeave={leave}
        onPointerUp={release}
        onPointerCancel={abort}
        onClick={click}
        onKeyDown={key}
        onFocus={focus}
        onMouseDown={(event) => event.button === 1 && event.preventDefault()}
        onContextMenu={(event) => event.ctrlKey && event.preventDefault()}
      >
        <g data-view="" transform={`translate(${view.x} ${view.y}) scale(${view.k})`}>
          <AreaLayer plan={shown} chosen={area} />
          <Reaches plan={shown} chosen={chosen} carrying={load?.ids ?? null} />
          <CableLayer {...shared} tracks={tracks} places={places} chosen={current.kind === 'cable' ? current.id : null} single={current.kind === 'devices' && current.ids.size === 1 ? [...current.ids][0] : null} />
          <NodeLayer {...shared} chosen={chosen} active={active} held={hand?.id ?? null} over={over} fits={fits} />
          <TitleLayer plan={shown} chosen={area} size={Math.round(13 / view.k)} detail={detail} />
          {hand && <path ref={loose} d={trackBetween(hand, { x: hand.x + 62, y: hand.y + 34 }).d} fill="none" stroke="#ffffff" strokeWidth={3.4} strokeLinecap="round" strokeDasharray="1 7" pointerEvents="none" className="ns-loose" />}
          {band && <rect {...band} className="ns-band" vectorEffect="non-scaling-stroke" />}
        </g>
      </svg>
      <canvas ref={surface} className="ns-dots" aria-hidden="true" />
      <Bubbles studio={studio} places={places} view={view} size={size} />
      {plan.devices.length === 0 && plan.areas.length === 0 && <p className="pointer-events-none absolute inset-0 grid place-items-center p-8 text-center text-sm leading-relaxed text-ink-dim">{t(TEXT.empty)}</p>}
      {lost && (
        <div className="absolute inset-x-0 bottom-4 grid justify-items-center gap-2 text-[13px] text-ink-dim">
          {t(TEXT.lost)}
          <Button size="sm" icon="expand" onClick={() => setCamera({ around: boundsOfPlan(plan) })}>
            {t(TEXT.fit)}
          </Button>
        </div>
      )}
    </div>
  );
}
