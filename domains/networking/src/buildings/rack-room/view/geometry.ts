import { deviceOf, DEVICES, JACKS, PANEL_PORTS, portName, type DeviceId, type PortRef, type RackId } from '../office/hardware';
import { AIR, type Cable } from '../office/setup';
import type { Flight, World } from '../office/world';

/** Where everything is drawn. One picture, seen from the front: the rack on the left, the office on the right. */

export interface Point {
  x: number;
  y: number;
}

export const WIDTH = 1120;
export const HEIGHT = 690;

/** The faces of the devices in the rack. */
export const FACE = { x: 34, width: 500 };
export const OUTLET_X = 551;
export const UNITS: Record<RackId, { y: number; height: number }> = {
  ont: { y: 96, height: 44 },
  router: { y: 145, height: 44 },
  core: { y: 194, height: 54 },
  panel: { y: 276, height: 44 },
  acc1: { y: 348, height: 54 },
  acc2: { y: 407, height: 54 },
  srv: { y: 466, height: 48 },
  nas: { y: 519, height: 58 },
  ups: { y: 582, height: 62 },
};
/** Bars with nothing but slots, where the cables disappear. */
export const CABLE_BARS = [253, 325];

const COLUMNS = [660, 788, 915, 1042];
const FIRST_PORT = 178;
const PITCH = 26;

/** The office: where the middle of each device is, and the top of its drawing. */
export const SPOTS: Record<Exclude<DeviceId, RackId | 'internet'>, Point> = {
  pc1: { x: COLUMNS[0], y: 66 },
  pc2: { x: COLUMNS[1], y: 66 },
  phone: { x: COLUMNS[2], y: 66 },
  printer: { x: COLUMNS[3], y: 66 },
  camera: { x: COLUMNS[0], y: 362 },
  ap: { x: COLUMNS[1], y: 362 },
  laptop: { x: 978, y: 362 },
  tablet: { x: 716, y: 520 },
  guest: { x: 872, y: 520 },
};
export const BREAKER: Point = { x: 1050, y: 578 };
export const TRUNKING = { x: 590, y: 256, width: 518, height: 70 };

const ALONG: Partial<Record<DeviceId, Record<string, number>>> = {
  ont: { pon: 196, lan: 262 },
  router: { wan: 196, lan: 262, con: 340 },
  srv: { eth0: 196 },
  nas: { eth0: 196 },
};

/** The middle of a port. */
export function portAt(port: PortRef): Point {
  const [id, name] = [deviceOf(port), portName(port)];
  if (id === 'internet') return { x: 158, y: 70 };
  if (id === 'panel' && name.startsWith('j')) {
    const socket = Number(name.slice(1));
    return socket <= 4 ? { x: COLUMNS[socket - 1], y: 276 } : { x: COLUMNS[socket - 5], y: 307 };
  }
  if (id in UNITS) {
    const { y } = UNITS[id as RackId];
    const x = ALONG[id]?.[name];
    if (x !== undefined) return { x, y: y + 18 };
    if (name.startsWith('s')) return { x: (id === 'core' ? 420 : 494) + (Number(name.slice(1)) - 1) * PITCH, y: y + 24 };
    return { x: FIRST_PORT + (Number(name) - 1) * PITCH, y: y + (id === 'panel' ? 20 : 24) };
  }
  const { x, y } = SPOTS[id as keyof typeof SPOTS];
  if (name === 'air1') return { x: x - 14, y: y + 50 };
  if (name === 'air2') return { x: x + 14, y: y + 50 };
  if (name === 'wlan0') return { x: x + (id === 'tablet' ? 22 : -22), y: y + 34 };
  // The desks of the upper row have their port at the bottom, towards the wall.
  return y < 200 ? { x, y: 216 } : { x, y: 352 };
}

/** Where words come out of a device. */
export function mouthOf(id: DeviceId): Point {
  if (id === 'internet') return { x: 130, y: 30 };
  if (id in UNITS) return { x: 96, y: UNITS[id as RackId].y + 6 };
  const { x, y } = SPOTS[id as keyof typeof SPOTS];
  return { x: id === 'pc1' || id === 'pc2' || id === 'phone' ? x - 20 : x, y: y - 4 };
}

/** The way of one cable, to be drawn and to be travelled. `at` goes from 0 to 1. */
export interface Track {
  d: string;
  at(t: number): Point;
}

function bezier(a: Point, b: Point, c: Point, d: Point): Track {
  return {
    d: `M${a.x} ${a.y}C${b.x} ${b.y} ${c.x} ${c.y} ${d.x} ${d.y}`,
    at(t) {
      const s = 1 - t;
      const mix = (key: 'x' | 'y') => s * s * s * a[key] + 3 * s * s * t * b[key] + 3 * s * t * t * c[key] + t * t * t * d[key];
      return { x: mix('x'), y: mix('y') };
    },
  };
}

function polyline(points: Point[]): Track {
  const lengths = points.slice(1).map((point, index) => Math.hypot(point.x - points[index].x, point.y - points[index].y));
  const total = lengths.reduce((sum, length) => sum + length, 0);
  return {
    d: points.map(({ x, y }, index) => `${index === 0 ? 'M' : 'L'}${x} ${y}`).join(''),
    at(t) {
      let left = t * total;
      for (const [index, length] of lengths.entries()) {
        if (left <= length || index === lengths.length - 1) {
          const part = length === 0 ? 0 : Math.min(1, left / length);
          return { x: points[index].x + (points[index + 1].x - points[index].x) * part, y: points[index].y + (points[index + 1].y - points[index].y) * part };
        }
        left -= length;
      }
      return points[points.length - 1];
    },
  };
}

/** A little different for every cable, and always the same for the same one. */
const lean = (id: string): number => ([...id].reduce((sum, char) => (sum * 31 + char.charCodeAt(0)) % 997, 7) % 9) - 4;

/** A cable hangs: it leaves each port downwards. */
export function hang(a: Point, b: Point, id = ''): Track {
  const [dx, dy] = [Math.abs(a.x - b.x), Math.abs(a.y - b.y)];
  const sag = 24 + dy * 0.16 + dx * 0.05;
  const side = lean(id) * 5;
  return bezier(a, { x: a.x + side, y: a.y + sag }, { x: b.x + side, y: b.y + sag }, b);
}

function cableTrack({ id, a, b, media }: Cable): Track {
  const [from, to] = [portAt(a), portAt(b)];
  if (media === 'air') return bezier(from, { x: from.x, y: from.y + 40 }, { x: to.x, y: to.y - 50 }, to);
  // A short piece between a desk and the wall, with nothing in the way.
  if (from.x > TRUNKING.x && to.x > TRUNKING.x && Math.abs(from.y - to.y) < 90) {
    const middle = (from.y + to.y) / 2;
    return bezier(from, { x: from.x + lean(id), y: middle }, { x: to.x + lean(id), y: middle }, to);
  }
  return hang(from, to, id);
}

/** Behind the patch panel, out of the rack and along the wall. */
function wallTrack(hole: number): Track {
  const from = portAt(`panel:${hole}`);
  const to = portAt(`panel:j${hole}`);
  const lane = 291 + (hole - (JACKS + 1) / 2) * 3;
  return polyline([from, { x: 572, y: from.y }, { x: TRUNKING.x, y: lane }, { x: to.x, y: lane }, to]);
}

const WALL = new Map<string, Track | null>(Array.from({ length: PANEL_PORTS }, (_, index) => [`wall:${index + 1}`, index < JACKS ? wallTrack(index + 1) : null] as const));
export const wallRuns = Array.from({ length: JACKS }, (_, index) => ({ hole: index + 1, track: WALL.get(`wall:${index + 1}`) as Track }));

const drawn = new Map<string, Track>(AIR.map((entry) => [entry.id, cableTrack(entry)]));

/** The ends of a cable never move, so its way is worked out once. */
export function trackOf(cable: Cable): Track {
  const known = drawn.get(cable.id);
  if (known) return known;
  const track = cableTrack(cable);
  drawn.set(cable.id, track);
  return track;
}

/** Where a frame is at this moment, or null when it is on a stretch that is not drawn. */
export function whereIs(flight: Flight, now: number): Point | null {
  const step = flight.marks.findIndex((mark) => now < mark);
  const index = step < 0 ? flight.marks.length - 1 : step;
  const start = index === 0 ? flight.from : flight.marks[index - 1];
  const part = Math.min(1, Math.max(0, (now - start) / (flight.marks[index] - start)));
  const { id, forward } = flight.wires[index];
  const track = WALL.get(id) ?? drawn.get(id);
  return track ? track.at(forward ? part : 1 - part) : null;
}

/** The port under the pointer, with a little help for unsteady hands. */
export function portNear(point: Point, reach = 17): PortRef | null {
  let best: { port: PortRef; distance: number } | null = null;
  for (const { id, ports } of Object.values(DEVICES)) {
    for (const { name, media } of ports) {
      if (media === 'air') continue;
      const port: PortRef = `${id}:${name}`;
      const at = portAt(port);
      const distance = Math.hypot(at.x - point.x, at.y - point.y);
      if (distance <= reach && (!best || distance < best.distance)) best = { port, distance };
    }
  }
  return best?.port ?? null;
}

/** The other end of a cable that is being held by the end in `port`. */
export const otherEnd = (world: World, port: PortRef): PortRef | null => {
  const found = world.cableAt(port);
  return found ? (found.a === port ? found.b : found.a) : null;
};
