import { random } from '../../../bench';
import type { Table } from '../engine/table';

/**
 * Water pumps, one row per pump and morning. The question: will this pump fail within the next seven days?
 * Two sites: the old one, whose records train the model, and a new one where the model has to work.
 */
export const PUMP_COLUMNS = ['vibration', 'motor_temp', 'pressure', 'days_since_repair', 'altitude_m', 'running_hours', 'repair_minutes'] as const;
export type PumpColumn = (typeof PUMP_COLUMNS)[number];

/** How the table finds the repair order that belongs to a row: the nearest one in time, or the last one already closed. */
export type Join = 'nearest' | 'past';
export const HORIZON = 7;
/** How much of today's load, weather and wear is still there tomorrow. */
const STAY = 0.95;

export interface PumpRow {
  pump: number;
  day: number;
  /** Days until the next failure; the label is a yes below the horizon. */
  ahead: number;
}

export interface Site {
  rows: PumpRow[];
  /** The same rows once per way of joining the repair orders; only `repair_minutes` differs. */
  tables: Record<Join, Table>;
}

interface SitePlan {
  pumps: number;
  days: number;
  seed: number;
  altitude: number;
  hours: number;
}

export function drawSite({ pumps, days, seed, altitude, hours }: SitePlan): Site {
  const source = random(seed);
  const rows: PumpRow[] = [];
  const values: number[][] = [];
  const nearest: number[] = [];
  for (let pump = 0; pump < pumps; pump++) {
    // A few pumps are badly mounted and fail again and again. No column says so.
    const pace = source.next() < 0.3 ? 14 : 55;
    const height = altitude + Math.round(260 * source.next());
    const started = hours + Math.round(9_000 * source.next());
    const usual = 2 + 0.3 * source.normal();
    // One order in twenty-five never makes it into the system.
    const minutes = () => (source.next() < 0.04 ? 0 : 60 + 30 * source.int(9));
    const repairs: { day: number; minutes: number; strength: number }[] = [];
    let last = -1 - Math.floor(pace * source.next());
    repairs.push({ day: last, minutes: minutes(), strength: 0 });
    while (last < days + HORIZON) {
      last += 9 + Math.floor(pace * Math.sqrt(-2 * Math.log(1 - source.next())));
      repairs.push({ day: last, minutes: minutes(), strength: 0.3 + 0.9 * source.next() });
    }
    const drift = [source.normal(), source.normal(), source.normal()];
    for (let day = 0; day < days; day++) {
      for (let d = 0; d < drift.length; d++) drift[d] = STAY * drift[d] + Math.sqrt(1 - STAY ** 2) * source.normal();
      const next = repairs.findIndex((repair) => repair.day >= day);
      const [before, coming] = [repairs[next - 1], repairs[next]];
      const ahead = coming.day - day;
      const since = day - before.day;
      const wear = coming.strength * Math.max(0, 1 - ahead / 9);
      const past = since <= HORIZON ? before.minutes : 0;
      rows.push({ pump, day, ahead });
      values.push([
        usual + 1.1 * wear + 0.32 * drift[0] + 0.05 * source.normal(),
        58 + 6 * wear + 4 * drift[1] + 0.6 * source.normal(),
        6 - 0.4 * wear + 0.45 * drift[2] + 0.05 * source.normal(),
        since,
        height,
        started + 22 * day + source.int(12),
        past,
      ]);
      nearest.push(ahead < HORIZON && ahead <= since ? coming.minutes : past);
    }
  }
  const columns = PUMP_COLUMNS.map((_, c) => Float64Array.from(values, (row) => row[c]));
  const past: Table = { columns, y: Uint8Array.from(rows, (row) => (row.ahead < HORIZON ? 1 : 0)), rows: rows.length };
  return { rows, tables: { past, nearest: { ...past, columns: [...columns.slice(0, -1), Float64Array.from(nearest)] } } };
}
