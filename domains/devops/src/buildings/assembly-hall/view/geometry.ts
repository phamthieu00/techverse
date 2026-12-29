import { PART_IDS, type PartId, type Side } from '../model/plan';

/**
 * Where everything stands. Each part has one place that never changes, and the
 * wires run in the channels between the places, whether a part is there or not.
 */

export interface Point {
  x: number;
  y: number;
}
export interface Box extends Point {
  w: number;
  h: number;
}
/** Where a wire can begin or end. */
export type End = PartId | 'users';

/** The full picture, for those who have to fit it into something. */
export const WIDTH = 1100;
export const HEIGHT = 616;

export interface Layout {
  side: Side;
  compact: boolean;
  width: number;
  height: number;
  users: Box;
  places: Partial<Record<PartId, Box>>;
  /** The building, or the region. */
  site: Box;
  /** Its name and its rooms. */
  header: Box;
  legend: Box;
  /** What Kubernetes looks after. */
  herd: Box;
  /** In the cloud nobody needs a line, so its place is free. */
  free: Box | null;
}

/** Customers, edge, entry, application, and two columns of data. */
const COLUMNS: Partial<Record<End, number>> = {
  users: 0, dns: 1, cdn: 1, waf: 1, line: 2, firewall: 2, lb: 2, gateway: 2,
  cluster: 3, app: 3, worker: 3, cache: 4, pooler: 4, search: 4, queue: 4, replica: 5, db: 5, storage: 5,
};
/** First row, and how many rows. The three in the middle are twice as high: a small system is one straight line. */
const ROWS: Partial<Record<End, [number, number]>> = {
  users: [1, 2], dns: [0, 1], cdn: [1, 1], waf: [2, 1], line: [0, 1], firewall: [1, 1], lb: [2, 1], gateway: [3, 1],
  cluster: [0, 1], app: [1, 2], worker: [3, 1], cache: [0, 1], pooler: [1, 1], search: [2, 1], queue: [3, 1], replica: [0, 1], db: [1, 2], storage: [3, 1],
};
const STRIP: PartId[] = ['monitoring', 'backup', 'cicd', 'secrets', 'access', 'power'];

const MEASURES = {
  full: { width: WIDTH, height: HEIGHT, columns: [[10, 84], [126, 138], [332, 150], [522, 162], [734, 146], [914, 150]], top: 52, row: 96, gap: 20, wall: 300, right: 1090, strip: 524, chip: 74, chips: 10, perRow: 6, head: [12, 28] },
  compact: { width: 560, height: 390, columns: [[2, 62], [78, 62], [170, 90], [274, 84], [388, 76], [480, 70]], top: 36, row: 58, gap: 14, wall: 156, right: 556, strip: 328, chip: 23, chips: 4, perRow: 3, head: [7, 22] },
} as const;

const layouts = new Map<string, Layout>();

export function layoutOf(side: Side, compact = false): Layout {
  const key = `${side} ${compact}`;
  const known = layouts.get(key);
  if (known) return known;
  const m = compact ? MEASURES.compact : MEASURES.full;
  const place = (id: End): Box => {
    const [x, w] = m.columns[COLUMNS[id] ?? 0];
    const [row, rows] = ROWS[id] ?? [0, 1];
    return { x, y: m.top + row * (m.row + m.gap), w, h: rows * m.row + (rows - 1) * m.gap };
  };
  const places: Layout['places'] = {};
  for (const id of PART_IDS) if (ROWS[id] && !(id === 'line' && side === 'cloud')) places[id] = place(id);

  const strip = STRIP.filter((id) => !(id === 'power' && side === 'cloud'));
  const from = m.columns[2][0] - (compact ? 0 : 14);
  const until = m.columns[5][0] + m.columns[5][1] + (compact ? 0 : 10);
  const perRow = Math.min(m.perRow, strip.length);
  const w = (until - from - (perRow - 1) * m.chips) / perRow;
  strip.forEach((id, index) => {
    places[id] = { x: from + (index % perRow) * (w + m.chips), y: m.strip + Math.floor(index / perRow) * (m.chip + m.chips), w, h: m.chip };
  });
  const edge = m.columns[1][0] + m.columns[1][1];
  const stripHeight = compact ? 2 * m.chip + m.chips : m.chip;
  places.dr = { x: m.columns[0][0], y: m.strip, w: edge - m.columns[0][0], h: stripHeight };

  const app = place('app');
  const worker = place('worker');
  const margin = compact ? 4 : 8;
  const layout: Layout = {
    side,
    compact,
    width: m.width,
    height: m.height,
    users: place('users'),
    places,
    site: { x: m.wall, y: 4, w: m.right - m.wall, h: m.strip + stripHeight + (compact ? 7 : 12) - 4 },
    header: { x: from, y: m.head[0], w: until - from, h: m.head[1] },
    legend: { x: m.columns[0][0], y: worker.y, w: edge - m.columns[0][0], h: worker.h },
    herd: { x: app.x - margin, y: app.y - margin, w: app.w + 2 * margin, h: worker.y + worker.h - app.y + 2 * margin },
    free: side === 'cloud' ? place('line') : null,
  };
  layouts.set(key, layout);
  return layout;
}

export const placeOf = (layout: Layout, end: End): Box => {
  const box = end === 'users' ? layout.users : layout.places[end];
  if (!box) throw new Error(`no place for ${end}`);
  return box;
};

// --- Wires -----------------------------------------------------------------------

export interface Track {
  d: string;
  /** The same way in short straight pieces, with the distance from the start. */
  steps: (Point & { at: number })[];
  length: number;
  end: Point;
  /** The direction at the end, as a unit vector. */
  heading: Point;
  /** Where a number can stand. `null` when there is no room for one. */
  label: (Point & { anchor: 'start' | 'middle'; room: number }) | null;
}

function pointsOf(layout: Layout, from: End, to: End): { points: Point[]; label: Track['label'] } {
  const m = layout.compact ? MEASURES.compact : MEASURES.full;
  const a = placeOf(layout, from);
  const b = placeOf(layout, to);
  const [here, there] = [COLUMNS[from] ?? 0, COLUMNS[to] ?? 0];
  const middle = ({ y, h }: Box) => y + h / 2;
  const center = ({ x, w }: Box) => x + w / 2;
  /** The channel on the right of a column, from 0 at its left edge to 1. */
  const lane = (column: number, share: number) => {
    const left = m.columns[column][0] + m.columns[column][1];
    return left + share * (m.columns[column + 1][0] - left);
  };
  /** The gap above a row; the one below the last row leads to the operations. */
  const gap = (row: number) => (row === 4 ? (m.top + 4 * m.row + 3 * m.gap + m.strip) / 2 : m.top + row * (m.row + m.gap) - m.gap / 2);
  const out = a.x + a.w;
  const lift = layout.compact ? 3.5 : 6;
  const room = (column: number) => m.columns[column + 1][0] - m.columns[column][0] - m.columns[column][1];
  /** A number above the last piece of the wire, in the channel in front of the target. */
  const before = (column: number, y: number): Track['label'] => (room(column) < (layout.compact ? 26 : 30) ? null : { x: lane(column, 0.5), y: y - lift, anchor: 'middle', room: room(column) });
  const way = (label: Track['label'], ...points: [number, number][]) => ({ label, points: points.map(([x, y]) => ({ x, y })) });

  if (to === 'dr') {
    const x = lane(1, 0.25);
    const entrance: [number, number][] = [[x, middle(b)], [b.x + b.w, middle(b)]];
    const label: Track['label'] = layout.compact ? null : { x: b.x + b.w - 12, y: gap(4) + 1, anchor: 'middle', room: 80 };
    if (from !== 'users') return way(label, [out, middle(a) + a.h * 0.25], [x, middle(a) + a.h * 0.25], ...entrance);
    return way(label, [out, a.y + a.h * 0.8], [lane(0, 0.4), a.y + a.h * 0.8], [lane(0, 0.4), gap(3)], [x, gap(3)], ...entrance);
  }
  if (to === 'storage') {
    // Files take the way along the bottom, below everything that works.
    const x = lane(1, 0.7);
    const rest: [number, number][] = [[x, gap(4)], [center(b), gap(4)], [center(b), b.y + b.h]];
    const label: Track['label'] = { x: b.x - (layout.compact ? 8 : 18), y: gap(4) + 4, anchor: 'middle', room: 80 };
    if (from === 'users') return way(label, [out, a.y + a.h * 0.8], [lane(0, 0.4), a.y + a.h * 0.8], [lane(0, 0.4), gap(3)], [x, gap(3)], ...rest);
    const y = middle(a) + a.h * 0.25;
    return way(label, [here === 2 ? a.x : out, y], [x, y], ...rest);
  }
  if (here === there) {
    const down = b.y > a.y;
    const x = center(a);
    const next = Math.abs(down ? b.y - a.y - a.h : a.y - b.y - b.h) <= m.gap + 1;
    if (next) return way({ x: x + (layout.compact ? 6 : 9), y: (down ? b.y : a.y) - m.gap / 2 + 4, anchor: 'start', room: a.w / 2 }, [x, down ? a.y + a.h : a.y], [x, down ? b.y : b.y + b.h]);
    const side = lane(here - 1, 0.9);
    // Below the wire to the storage, which leaves on this side, too.
    const y = middle(a) + a.h * 0.4;
    return way(null, [a.x, y], [side, y], [side, middle(b)], [b.x, middle(b)]);
  }
  if (there < here) return way(null, [a.x, middle(a) + a.h * 0.24], [b.x + b.w, middle(a) + a.h * 0.24]);

  if (from === 'app') {
    if (to === 'replica') {
      const [x, y] = [lane(3, 0.68), gap(1)];
      return way({ x: center(placeOf(layout, 'cache')), y: y + 4, anchor: 'middle', room: 80 }, [out, a.y + a.h * 0.15], [x, a.y + a.h * 0.15], [x, y], [lane(4, 0.5), y], [lane(4, 0.5), middle(b)], [b.x, middle(b)]);
    }
    if (to === 'db') return way(before(3, gap(2)), [out, gap(2)], [b.x, gap(2)]);
    if (to === 'cache' || to === 'queue') {
      const x = lane(3, to === 'cache' ? 0.32 : 0.5);
      const y = a.y + a.h * (to === 'cache' ? 0.07 : 0.93);
      // The way back from the queue to the workers needs room below this one.
      const entrance = middle(b) - (to === 'queue' ? b.h * 0.12 : 0);
      return way(before(3, entrance), [out, y], [x, y], [x, entrance], [b.x, entrance]);
    }
    // Below its wire, because the one to the replica leaves right above it.
    return way(before(3, middle(b) + lift * 2 + (layout.compact ? 8 : 9)), [out, middle(b)], [b.x, middle(b)]);
  }
  if (from === 'pooler') return way(before(4, middle(a)), [out, middle(a)], [b.x, middle(a)]);
  if (from === 'users' && to === 'dns') return way(before(0, middle(b)), [out, a.y + a.h * 0.12], [lane(0, 0.5), a.y + a.h * 0.12], [lane(0, 0.5), middle(b)], [b.x, middle(b)]);

  const within = (y: number, box: Box) => y > box.y + 8 && y < box.y + box.h - 8;
  if (there === here + 1) {
    // Neighbours whose heights overlap are joined by a straight line.
    if (within(middle(b), a)) return way(before(here, middle(b)), [out, middle(b)], [b.x, middle(b)]);
    if (within(middle(a), b)) return way(before(here, middle(a)), [out, middle(a)], [b.x, middle(a)]);
    const x = lane(here, here === 1 ? 0.25 : 0.5);
    const y = b.h > a.h ? b.y + b.h * (b.y > a.y ? 0.1 : 0.9) : middle(b);
    return way(before(here, y), [out, middle(a)], [x, middle(a)], [x, y], [b.x, y]);
  }
  // Past a whole column: through the gap in the middle, on which customers, application and database stand.
  const y = here === 0 ? gap(2) : middle(a);
  const x = lane(1, 0.25);
  const target = to === 'app' ? gap(2) : middle(b);
  return way(before(there - 1, target), [out, y], [x, y], [x, target], [b.x, target]);
}

/** Round corners, as a path for the eye and as steps for what travels on it. */
function smooth(points: Point[], radius: number): Pick<Track, 'd' | 'steps' | 'length' | 'end' | 'heading'> {
  const path = points.filter((point, index) => index === 0 || Math.hypot(point.x - points[index - 1].x, point.y - points[index - 1].y) > 0.5);
  const towards = (from: Point, to: Point, distance: number): Point => {
    const length = Math.hypot(to.x - from.x, to.y - from.y) || 1;
    return { x: from.x + ((to.x - from.x) / length) * distance, y: from.y + ((to.y - from.y) / length) * distance };
  };
  const text = ({ x, y }: Point) => `${x.toFixed(1)} ${y.toFixed(1)}`;
  const dots: Point[] = [path[0]];
  let d = `M${text(path[0])}`;
  for (let index = 1; index < path.length - 1; index += 1) {
    const [before, corner, after] = [path[index - 1], path[index], path[index + 1]];
    const r = Math.min(radius, Math.hypot(corner.x - before.x, corner.y - before.y) / 2, Math.hypot(after.x - corner.x, after.y - corner.y) / 2);
    const start = towards(corner, before, r);
    const stop = towards(corner, after, r);
    d += `L${text(start)}Q${text(corner)} ${text(stop)}`;
    for (let step = 0; step <= 4; step += 1) {
      const t = step / 4;
      dots.push({ x: (1 - t) ** 2 * start.x + 2 * t * (1 - t) * corner.x + t ** 2 * stop.x, y: (1 - t) ** 2 * start.y + 2 * t * (1 - t) * corner.y + t ** 2 * stop.y });
    }
  }
  const end = path[path.length - 1];
  d += `L${text(end)}`;
  dots.push(end);
  let at = 0;
  const steps = dots.map((point, index) => {
    if (index > 0) at += Math.hypot(point.x - dots[index - 1].x, point.y - dots[index - 1].y);
    return { ...point, at };
  });
  const last = path[path.length - 2] ?? end;
  const length = Math.hypot(end.x - last.x, end.y - last.y) || 1;
  return { d, steps, length: at, end, heading: { x: (end.x - last.x) / length, y: (end.y - last.y) / length } };
}

/** The corners of a wire, before they are made round. */
export const cornersOf = (layout: Layout, from: End, to: End): Point[] => pointsOf(layout, from, to).points;

const tracks = new Map<string, Track>();

export function trackOf(layout: Layout, from: End, to: End): Track {
  const key = `${layout.side} ${layout.compact} ${from} ${to}`;
  let track = tracks.get(key);
  if (!track) {
    const { points, label } = pointsOf(layout, from, to);
    track = { ...smooth(points, layout.compact ? 6 : 10), label };
    tracks.set(key, track);
  }
  return track;
}

/** The point at a distance from the start. */
export function along({ steps, end }: Track, distance: number): Point {
  for (let index = 1; index < steps.length; index += 1) {
    const [from, to] = [steps[index - 1], steps[index]];
    if (distance > to.at) continue;
    const share = to.at > from.at ? Math.max(0, distance - from.at) / (to.at - from.at) : 0;
    return { x: from.x + (to.x - from.x) * share, y: from.y + (to.y - from.y) * share };
  }
  return end;
}

/** How thick a wire is: one step for every ten times as much. */
export const thickness = (rps: number, compact: boolean): number => (rps <= 0 ? 1.2 : (1.3 + 0.75 * Math.log10(1 + rps)) * (compact ? 0.72 : 1));

/** Dots per second that pass any point of a wire. Twice as many requests are not twice as many dots. */
export const frequency = (rps: number): number => (rps <= 0 ? 0 : 0.2 + 0.36 * Math.log10(1 + rps));

// --- Text ------------------------------------------------------------------------

const NARROW = /[iljtfrI1.,:;'’!|()\s/-]/;
const WIDE = /[mwMWÐ@%—]/;
/** Roughly how wide a text is. The picture cannot ask the browser before it is drawn. */
export const widthOf = (text: string, size: number): number =>
  [...text.normalize('NFC')].reduce((sum, letter) => sum + (NARROW.test(letter) ? 0.34 : WIDE.test(letter) ? 0.88 : letter !== letter.toLowerCase() ? 0.68 : 0.565), 0) * size;

/** Breaks a text into lines that fit. */
export function wrap(text: string, width: number, size: number): string[] {
  const lines: string[] = [];
  for (const word of text.split(' ')) {
    const longer = lines.length > 0 ? `${lines[lines.length - 1]} ${word}` : word;
    if (lines.length > 0 && widthOf(longer, size) <= width) lines[lines.length - 1] = longer;
    else lines.push(word);
  }
  return lines;
}

/** Cuts a text at a word where possible, so that it fits. */
export function clip(text: string, width: number, size: number): string {
  if (widthOf(text, size) <= width) return text;
  let kept = text;
  while (kept.length > 1 && widthOf(`${kept}…`, size) > width) kept = kept.slice(0, -1);
  const word = kept.replace(/[\s,+/·]+\S*$/, '');
  return `${(word.length >= kept.length * 0.6 ? word : kept).replace(/[\s,+/·]+$/, '')}…`;
}
