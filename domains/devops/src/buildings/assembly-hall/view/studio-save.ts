import type { Job } from '../jobs/types';
import { fit, specOf } from '../model/parts';
import { PART_IDS, type PartId, type Placed, type Plan, type Side } from '../model/plan';
import { startPlan } from '../model/stages';
import { clampLoad, type Saved } from './studio-workshop';

/** What a workshop leaves in the browser, so that it is still there after a look at a lesson. */

type Raw = Record<string, unknown>;
const isRaw = (value: unknown): value is Raw => typeof value === 'object' && value !== null && !Array.isArray(value);
const words = (value: unknown, known: readonly string[]): string[] => (Array.isArray(value) ? [...new Set(value.filter((entry): entry is string => typeof entry === 'string' && known.includes(entry)))] : []);

/** Whatever was stored, only what the catalogue of today knows comes back. */
function planFrom(raw: unknown, side: Side): Plan | null {
  if (!isRaw(raw) || !isRaw(raw.parts) || !isRaw(raw.parts.app)) return null;
  const found: Partial<Record<PartId, Placed>> = {};
  for (const id of PART_IDS) {
    const placed = raw.parts[id];
    if (isRaw(placed) && specOf(side, id)) found[id] = fit(side, id, placed as unknown as Placed);
  }
  const zones = raw.zones === 2 || raw.zones === 3 ? raw.zones : 1;
  return { side, zones, parts: { ...found, app: found.app ?? startPlan(side).parts.app } };
}

export function savedFrom(raw: unknown, job: Job): Saved | null {
  if (!isRaw(raw) || !isRaw(raw.plans) || !isRaw(raw.run)) return null;
  const { plans, run } = raw;
  const design = (side: Side): Plan => planFrom(plans[side], side) ?? (job.start.side === side ? job.start : startPlan(side));
  const ids = job.objectives.map(({ id }) => id);
  const side = job.sides.find((entry) => entry === raw.side) ?? job.start.side;
  const failed = Number(raw.failed);
  const rps = Number(raw.rps);
  return {
    side,
    plans: { onprem: design('onprem'), cloud: design('cloud') },
    rps: Number.isFinite(rps) && rps > 0 ? clampLoad(rps) : job.rps,
    run: { reached: words(run.reached, ids), finished: run.finished === true },
    hints: words(raw.hints, ids.flatMap((id) => [id, `${id}!`])),
    failed: Number.isInteger(failed) && failed > 0 ? failed : 0,
  };
}

export function readSaved(key: string, job: Job): Saved | null {
  try {
    return savedFrom(JSON.parse(sessionStorage.getItem(key) ?? 'null'), job);
  } catch {
    // Written by another version of this room, or no storage at all: begin again.
    return null;
  }
}

export function writeSaved(key: string, text: string | null): void {
  try {
    if (text === null) sessionStorage.removeItem(key);
    else sessionStorage.setItem(key, text);
  } catch {
    // Without storage everything still works; it only starts fresh after a reload.
  }
}
