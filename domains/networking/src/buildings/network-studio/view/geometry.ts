import { L } from '@techverse/i18n';
import type { ModelId } from '../model/catalog';
import { addDevices, allBounds, areaAt, connect, connectDevices, dropDevices, duplicate, freeLanPorts, freePorts, inside, moveDevices, PITCH, setPortMode, settleMoved, type Attempt, type Box2, type Point } from '../model/edits';
import { cablesOf, deviceOf, farPort, find, modeSetting, portMedia, portName, type Cable, type Device, type Plan, type PortRef } from '../model/plan';

/** What is chosen, where the learner looks, and how the cables run. Nothing in here knows about React. */

export type Selection =
  | { kind: 'none' }
  /** `port` when one port of a single device was picked. */
  | { kind: 'devices'; ids: ReadonlySet<string>; port?: PortRef }
  | { kind: 'area'; id: string }
  | { kind: 'cable'; id: string };

export const NOTHING: Selection = { kind: 'none' };
export const pick = (id: string, port?: PortRef): Selection => ({ kind: 'devices', ids: new Set([id]), port });

const NOBODY: ReadonlySet<string> = new Set();
/** The devices that a selection speaks of. */
export const chosenIds = (selection: Selection): ReadonlySet<string> => (selection.kind === 'devices' ? selection.ids : NOBODY);

/** The device that one end of a cable belongs to: `d7` for `d7` and for `d7:3`. */
export const ownerOf = (end: string): string => (end.includes(':') ? deviceOf(end) : end);

/** The selection without the things that are no longer there. */
export function alive(plan: Plan, selection: Selection): Selection {
  switch (selection.kind) {
    case 'none':
      return selection;
    case 'area':
      return plan.areas.some(({ id }) => id === selection.id) ? selection : NOTHING;
    case 'cable':
      return plan.cables.some(({ id }) => id === selection.id) ? selection : NOTHING;
    case 'devices': {
      const left = plan.devices.filter(({ id }) => selection.ids.has(id));
      if (left.length === selection.ids.size) return left.length === 0 ? NOTHING : selection;
      return left.length === 0 ? NOTHING : { kind: 'devices', ids: new Set(left.map(({ id }) => id)) };
    }
  }
}

// --- Where the learner looks ------------------------------------------------------------

/** A point of the drawing times `k`, plus `x` and `y`, is a point on the screen. */
export interface View extends Point {
  k: number;
}
export interface Size {
  width: number;
  height: number;
}
/** Either a place somebody chose to look at, or a box that has to fit, however large the window is. */
export type Camera = { centre: Point; k: number } | { around: Box2 | null };

export const viewOf = (camera: Camera, size: Size): View =>
  'around' in camera ? fitView(camera.around, size) : { k: camera.k, x: size.width / 2 - camera.centre.x * camera.k, y: size.height / 2 - camera.centre.y * camera.k };
export const cameraOf = (view: View, size: Size): Camera => ({ centre: toWorld(view, { x: size.width / 2, y: size.height / 2 }), k: view.k });

export const ZOOM = { min: 0.05, max: 2.5 };
/** From here on there is room for names, then for more than coloured spots. */
export const DETAIL = { full: 0.5, some: 0.2 };
export type Detail = 'full' | 'some' | 'spots';
export const detailAt = (k: number): Detail => (k >= DETAIL.full ? 'full' : k >= DETAIL.some ? 'some' : 'spots');

const clamp = (value: number, low: number, high: number): number => Math.min(high, Math.max(low, value));

export const toWorld = ({ x, y, k }: View, point: Point): Point => ({ x: (point.x - x) / k, y: (point.y - y) / k });
export const toScreen = ({ x, y, k }: View, point: Point): Point => ({ x: point.x * k + x, y: point.y * k + y });

/** Closer or further away, while the point under the pointer stays where it is. */
export function zoomAt(view: View, factor: number, at: Point): View {
  const k = clamp(view.k * factor, ZOOM.min, ZOOM.max);
  const still = toWorld(view, at);
  return { k, x: at.x - still.x * k, y: at.y - still.y * k };
}

const AIR = 28;

/** The whole box in the middle, as large as possible, but never larger than life. */
export function fitView(box: Box2 | null, { width, height }: Size, most = 1): View {
  if (!box) return { x: width / 2, y: height / 2, k: 1 };
  const k = clamp(Math.min((width - 2 * AIR) / box.width, (height - 2 * AIR) / box.height, most), ZOOM.min, ZOOM.max);
  return { k, x: width / 2 - (box.x + box.width / 2) * k, y: height / 2 - (box.y + box.height / 2) * k };
}

/** Moves the view no further than needed to show the box. */
export function revealIn(view: View, box: Box2, size: Size): View {
  if (box.width * view.k > size.width - 2 * AIR || box.height * view.k > size.height - 2 * AIR) return fitView(box, size, view.k);
  const push = (from: number, length: number, room: number) => (from < AIR ? AIR - from : from + length > room - AIR ? room - AIR - from - length : 0);
  const corner = toScreen(view, box);
  const [dx, dy] = [push(corner.x, box.width * view.k, size.width), push(corner.y, box.height * view.k, size.height)];
  return dx === 0 && dy === 0 ? view : { ...view, x: view.x + dx, y: view.y + dy };
}

/** What one device covers, with its name and address. */
const SPACE = { side: 50, top: 40, bottom: 54 };

export function boxAround(points: readonly Point[]): Box2 | null {
  if (points.length === 0) return null;
  let [left, right, top, bottom] = [Infinity, -Infinity, Infinity, -Infinity];
  for (const { x, y } of points) {
    left = Math.min(left, x);
    right = Math.max(right, x);
    top = Math.min(top, y);
    bottom = Math.max(bottom, y);
  }
  return { x: left - SPACE.side, y: top - SPACE.top, width: right - left + 2 * SPACE.side, height: bottom - top + SPACE.top + SPACE.bottom };
}

export const covers = (a: Box2, b: Box2): boolean => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

export function boundsOfPlan(plan: Plan): Box2 | null {
  const boxes = [...allBounds(plan).values()];
  const loose = boxAround(plan.devices);
  if (loose) boxes.push(loose);
  if (boxes.length === 0) return null;
  const [x, y] = [Math.min(...boxes.map((box) => box.x)), Math.min(...boxes.map((box) => box.y))];
  return { x, y, width: Math.max(...boxes.map((box) => box.x + box.width)) - x, height: Math.max(...boxes.map((box) => box.y + box.height)) - y };
}

/**
 * The part of the drawing that is worth drawing, in steps: a small push of the
 * view changes nothing here, so nothing has to be drawn again.
 */
export function regionOf(view: View, size: Size): Box2 {
  const corner = toWorld(view, { x: 0, y: 0 });
  const [width, height] = [size.width / view.k, size.height / view.k];
  const step = 2 ** Math.round(Math.log2(Math.max(width, height) / 3));
  const [left, top] = [Math.floor(corner.x / step) * step, Math.floor(corner.y / step) * step];
  const [right, bottom] = [Math.ceil((corner.x + width) / step) * step, Math.ceil((corner.y + height) / step) * step];
  return { x: left, y: top, width: right - left, height: bottom - top };
}

export const boxOf = (point: Point): Box2 => ({ x: point.x - SPACE.side, y: point.y - SPACE.top, width: 2 * SPACE.side, height: SPACE.top + SPACE.bottom });

// --- Finding devices ------------------------------------------------------------------------

/** The device under a point, with a little help for unsteady hands. */
export function deviceNear(plan: Plan, point: Point, reach = 40): string | null {
  let best: { id: string; distance: number } | null = null;
  for (const { id, x, y } of plan.devices) {
    const distance = Math.hypot(x - point.x, y - point.y);
    if (distance <= reach && (!best || distance < best.distance)) best = { id, distance };
  }
  return best?.id ?? null;
}

export const ARROWS: Record<string, Point> = { ArrowLeft: { x: -1, y: 0 }, ArrowRight: { x: 1, y: 0 }, ArrowUp: { x: 0, y: -1 }, ArrowDown: { x: 0, y: 1 } };

/** The next device in a direction. One that lies straight ahead is worth a longer way. */
export function nextToward(plan: Plan, from: Device, { x: dx, y: dy }: Point): string | null {
  let best: { id: string; cost: number } | null = null;
  for (const device of plan.devices) {
    const [along, across] = [(device.x - from.x) * dx + (device.y - from.y) * dy, Math.abs((device.x - from.x) * dy) + Math.abs((device.y - from.y) * dx)];
    if (along < 1 || across > along * 3) continue;
    const cost = along + across * 2.5;
    if (!best || cost < best.cost) best = { id: device.id, cost };
  }
  return best?.id ?? null;
}

/** Things move in small steps, so that rows stay rows. A device takes up eight of them. */
const STEP = PITCH.x / 8;
export const snap = (value: number): number => Math.round(value / STEP) * STEP;

/** Devices carried somewhere else. An area that is carried as a whole takes its devices along, and they stay its own. */
export function carry(plan: Plan, ids: ReadonlySet<string>, by: Point, area: string | null): Plan {
  if (by.x === 0 && by.y === 0) return plan;
  const moved = moveDevices(plan, ids, by.x, by.y);
  return area === null ? settleMoved(moved, ids) : { ...moved, areas: moved.areas.map((entry) => (entry.id === area ? { ...entry, x: entry.x + by.x, y: entry.y + by.y } : entry)) };
}

const apart = (a: Point, b: Point): boolean => Math.abs(a.x - b.x) >= PITCH.x * 0.85 || Math.abs(a.y - b.y) >= PITCH.y * 0.85;

/** New devices around a point. A single one stands exactly where it was put, if there is room. */
export function putDown(plan: Plan, model: ModelId, amount: number, { x, y }: Point): { plan: Plan; ids: string[] } {
  const at = { x: snap(x), y: snap(y) };
  if (amount === 1 && plan.devices.every((device) => apart(device, at))) return addDevices(plan, { model, at: [at], area: areaAt(plan, at) });
  return dropDevices(plan, model, amount, at);
}

/** How far a copy has to move until it covers nothing. */
function freeOffset(plan: Plan, ids: ReadonlySet<string>): Point {
  const chosen = plan.devices.filter((device) => ids.has(device.id));
  const box = boxAround(chosen);
  if (!box) return { x: 0, y: 0 };
  const hop = { x: Math.ceil((box.width + 12) / PITCH.x) * PITCH.x, y: Math.ceil((box.height + 12) / PITCH.y) * PITCH.y };
  const areas = [...allBounds(plan)];
  // A copy stays in the area of its original, so it must not stand in somebody else's.
  const abroad = (device: Device, point: Point) => areas.some(([id, area]) => id !== device.area && inside(area, point));
  const free = ({ x, y }: Point) => chosen.every((mine) => !abroad(mine, { x: mine.x + x, y: mine.y + y }) && plan.devices.every((other) => apart(other, { x: mine.x + x, y: mine.y + y })));
  for (let ring = 1; ring < 12; ring += 1) {
    const tries: Point[] = [{ x: ring, y: 0 }, { x: 0, y: ring }, { x: -ring, y: 0 }, { x: 0, y: -ring }];
    for (let index = 1; index <= ring; index += 1) tries.push({ x: ring, y: index }, { x: index, y: ring }, { x: -ring, y: index }, { x: -index, y: ring });
    const found = tries.map(({ x, y }) => ({ x: x * hop.x, y: y * hop.y })).find(free);
    if (found) return found;
  }
  return { x: 12 * hop.x, y: 0 };
}

// --- Cables ------------------------------------------------------------------------------------

/** The way of one cable, to be drawn and to be travelled. `at` goes from 0 to 1. */
export interface Track {
  a: Point;
  b: Point;
  d: string;
  at(t: number): Point;
}

const short = (value: number): string => String(Math.round(value * 10) / 10);

/** A cable that hangs a little. `bow` pushes it aside, for a second one between the same two. */
export function trackBetween(a: Point, b: Point, bow = 0): Track {
  const [dx, dy] = [b.x - a.x, b.y - a.y];
  const length = Math.hypot(dx, dy) || 1;
  const sag = Math.min(26, Math.abs(dx) * 0.09);
  // Pushed to the same side, whichever end comes first.
  const side = a.x < b.x || (a.x === b.x && a.y < b.y) ? 1 : -1;
  const middle = { x: (a.x + b.x) / 2 - (dy / length) * bow * side, y: (a.y + b.y) / 2 + (dx / length) * bow * side + sag };
  return {
    a,
    b,
    d: `M${short(a.x)} ${short(a.y)}Q${short(middle.x)} ${short(middle.y)} ${short(b.x)} ${short(b.y)}`,
    at(t) {
      const s = 1 - t;
      return { x: s * s * a.x + 2 * s * t * middle.x + t * t * b.x, y: s * s * a.y + 2 * s * t * middle.y + t * t * b.y };
    },
  };
}

const BOW = 34;

/** The ways of all cables. Those between the same two devices lie side by side. */
export function tracksOf(plan: Plan): Map<string, Track> {
  const places = new Map(plan.devices.map((device) => [device.id, device]));
  const bundles = new Map<string, Cable[]>();
  for (const cable of plan.cables) {
    const key = [deviceOf(cable.a), deviceOf(cable.b)].sort().join('~');
    const bundle = bundles.get(key);
    if (bundle) bundle.push(cable);
    else bundles.set(key, [cable]);
  }
  const tracks = new Map<string, Track>();
  for (const bundle of bundles.values()) {
    bundle.forEach((cable, index) => {
      const [a, b] = [places.get(deviceOf(cable.a)), places.get(deviceOf(cable.b))];
      if (a && b) tracks.set(cable.id, trackBetween(a, b, (index - (bundle.length - 1) / 2) * BOW));
    });
  }
  return tracks;
}

/** Joins two ends, each of them a device or one of its ports. */
export function join(plan: Plan, from: string, to: string): Attempt {
  const [mine, theirs] = [from.includes(':'), to.includes(':')];
  if (!mine && !theirs) return connectDevices(plan, from, to);
  if (mine && theirs) return connect(plan, from as PortRef, to as PortRef);
  const [port, id] = (mine ? [from, to] : [to, from]) as [PortRef, string];
  const [near, far] = [find(plan, deviceOf(port)), find(plan, id)];
  const media = near && portMedia(near, portName(port));
  // Towards the internet the first ports are the right ones; everybody else belongs in the house.
  const free = far ? [...(near?.model === 'internet' ? [] : freeLanPorts(plan, far)), ...freePorts(plan, far)].find((entry) => entry.media === media) : undefined;
  if (free) return connect(plan, port, `${id}:${free.name}`);
  const attempt = connectDevices(plan, deviceOf(port), id);
  return 'refusal' in attempt ? attempt : { refusal: media === 'fibre' ? L('This end is for fibre, and no fibre port is free over there.', 'Đầu này dành cho cáp quang, mà bên kia không còn cổng quang nào trống.') : L('This end is for copper, and no copper port is free over there.', 'Đầu này dành cho dây đồng, mà bên kia không còn cổng đồng nào trống.') };
}

/** The same devices once more, in the nearest free place, plugged into the same neighbours as long as there are ports. */
export function copyDevices(plan: Plan, ids: ReadonlySet<string>): { plan: Plan; ids: string[]; loose: number } {
  const originals = plan.devices.filter((device) => ids.has(device.id));
  const copy = duplicate(plan, ids, freeOffset(plan, ids));
  let next = copy.plan;
  let loose = 0;
  originals.forEach((device, index) => {
    for (const cable of cablesOf(plan, device.id)) {
      const far = farPort(cable, device.id);
      const other = find(plan, deviceOf(far));
      if (!other || ids.has(other.id)) continue;
      const attempt = connectDevices(next, copy.ids[index], other.id);
      if ('refusal' in attempt) {
        loose += 1;
        continue;
      }
      next = attempt.plan;
      // The port at the other end is meant for the same as the one beside it.
      const mode = device.host ? modeSetting(other, portName(far)) : 'auto';
      if (typeof mode === 'number') next = setPortMode(next, farPort(attempt.cable, copy.ids[index]), mode);
    }
  });
  return { plan: settleMoved(next, new Set(copy.ids)), ids: copy.ids, loose };
}
