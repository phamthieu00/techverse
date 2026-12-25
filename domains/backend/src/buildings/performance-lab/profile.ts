import { L } from '@techverse/i18n';
import type { StatePanel } from '@techverse/lab-engine';

/**
 * What a profiler sees of a request. A request is a list of segments, each
 * with a call stack, the processor time it needs and the time it waits. The
 * CPU sampler looks at the running stack once per 10 ms of processor time, as
 * the profiler of Go does; the wall-clock sampler looks once per 10 ms of real
 * time, whether the request computes or waits.
 */

export interface Segment {
  /** Outermost frame first. */
  stack: string[];
  cpuMs: number;
  waitMs: number;
}

export type Clock = 'cpu' | 'wall';

export const SAMPLE_MS = 10;

export const msOf = (segment: Segment, clock: Clock): number => segment.cpuMs + (clock === 'wall' ? segment.waitMs : 0);
export const total = (segments: Segment[], clock: Clock): number => segments.reduce((sum, segment) => sum + msOf(segment, clock), 0);

/** Samples per segment when `requests` identical requests run one after the other. */
export function sample(segments: Segment[], clock: Clock, requests: number): number[] {
  const counts = segments.map(() => 0);
  const length = total(segments, clock);
  for (let at = SAMPLE_MS / 2; at < length * requests; at += SAMPLE_MS) {
    let offset = at % length;
    const hit = segments.findIndex((segment) => {
      offset -= msOf(segment, clock);
      return offset < 0;
    });
    const index = hit < 0 ? segments.length - 1 : hit;
    counts[index] = (counts[index] ?? 0) + 1;
  }
  return counts;
}

const BAR = 30;

/** The widths of a flame graph: one row per frame, indented by depth, children in alphabetical order. */
export function flamePanel(segments: Segment[], clock: Clock, requests: number): StatePanel {
  const counts = sample(segments, clock, requests);
  const all = counts.reduce((sum, count) => sum + count, 0);
  const rows: { path: string[]; samples: number }[] = [];
  segments.forEach((segment, i) => {
    segment.stack.forEach((_, depth) => {
      const path = segment.stack.slice(0, depth + 1);
      const known = rows.find((row) => row.path.join(';') === path.join(';'));
      if (known) known.samples += counts[i] ?? 0;
      else rows.push({ path, samples: counts[i] ?? 0 });
    });
  });
  rows.sort((a, b) => (a.path.join(';') < b.path.join(';') ? -1 : 1));
  return {
    id: `flame-${clock}`,
    title: clock === 'cpu' ? L('Flame graph, on-CPU samples', 'Flame graph, mẫu khi đang chạy trên CPU') : L('Flame graph, wall-clock samples', 'Flame graph, mẫu theo thời gian thực'),
    columns: [L('Frame', 'Frame'), L('Samples', 'Số mẫu'), L('Width', 'Bề rộng')],
    rows: rows
      .filter((row) => row.samples > 0)
      .map((row) => [`${'  '.repeat(row.path.length - 1)}${row.path.at(-1) ?? ''}`, String(row.samples), `${'█'.repeat(Math.max(1, Math.round((row.samples / all) * BAR)))} ${Math.round((row.samples / all) * 100)}%`]),
  };
}

export interface TopRow {
  name: string;
  flat: number;
  cum: number;
}

/** The text report of `go tool pprof -top`. */
export function pprofTop(type: string, unit: 's' | 'MB', rows: TopRow[], whole: number, header: string[] = []): string[] {
  const value = (n: number) => (n === 0 ? '0' : `${n.toFixed(2).replace(/\.00$/, '')}${unit}`);
  // pprof prints shares without a sign, also in a diff.
  const share = (n: number) => (whole === 0 || n === 0 ? '0%' : Math.abs(n / whole) >= 0.9995 ? '100%' : `${(Math.abs(n / whole) * 100).toFixed(2)}%`);
  const shown = rows.reduce((sum, row) => sum + row.flat, 0);
  let sum = 0;
  return [
    `Type: ${type}`,
    ...header,
    `Showing nodes accounting for ${value(shown)}, ${share(shown)} of ${value(whole)} total`,
    '      flat  flat%   sum%        cum   cum%',
    ...rows.map((row) => {
      sum += row.flat;
      return `${value(row.flat).padStart(10)} ${share(row.flat).padStart(6)} ${share(sum).padStart(6)} ${value(row.cum).padStart(10)} ${share(row.cum).padStart(6)}  ${row.name}`;
    }),
  ];
}

// --- One request of the order page --------------------------------------------------------------

const ROOT = 'main.(*API).ListOrders';
export const ORDERS_ON_PAGE = 50;

/** `encoder`: how many times faster the JSON encoding is; `batch`: one query for all customers instead of one each. */
export function orderPage(change: { encoder?: number; batch?: boolean } = {}): Segment[] {
  const lookups = change.batch ? 1 : ORDERS_ON_PAGE;
  return [
    { stack: [ROOT, 'auth.Verify'], cpuMs: 1.1, waitMs: 0 },
    { stack: [ROOT, 'store.(*Orders).List'], cpuMs: 0.8, waitMs: 4 },
    { stack: [ROOT, 'store.(*Customers).Get'], cpuMs: change.batch ? 0.4 : 0.06 * lookups, waitMs: change.batch ? 3 : 1.6 * lookups },
    { stack: [ROOT, 'encoding/json.Marshal'], cpuMs: 7.4 / (change.encoder ?? 1), waitMs: 0 },
    { stack: [ROOT, 'compress/gzip.(*Writer).Write'], cpuMs: 2.9, waitMs: 0 },
  ];
}

// --- A heap that grows --------------------------------------------------------------------------

/** Live megabytes by allocating function, right after a collection. */
export function heapAt(hour: number): TopRow[] {
  const buffers = [24, 71, 45, 58][hour % 4] ?? 24;
  const rows = [
    { name: 'catalog.(*Cache).Load', flat: 182 },
    { name: 'bytes.growSlice', flat: buffers },
    { name: 'visits.(*Tracker).Record', flat: 9 + 37 * hour },
    { name: 'net/http.newBufioReader', flat: 6 },
  ];
  return rows.map((row) => ({ ...row, cum: row.flat })).sort((a, b) => b.flat - a.flat);
}

/** `-diff_base`: what a later snapshot holds more than an earlier one. */
export function heapDiff(from: number, to: number): TopRow[] {
  const before = heapAt(from);
  return heapAt(to)
    .map((row) => {
      const flat = row.flat - (before.find((other) => other.name === row.name)?.flat ?? 0);
      return { name: row.name, flat, cum: flat };
    })
    .filter((row) => row.flat !== 0)
    .sort((a, b) => Math.abs(b.flat) - Math.abs(a.flat));
}
