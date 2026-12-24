import type { Building, DomainManifest, Mission, MissionStep, ProgressConfig, UnitMeta } from '@techverse/domain-contracts';
import type { UnitProgress } from './store';

type Units = Readonly<Record<string, UnitProgress>>;

export interface Mastery {
  /** Weighted share of completed units, 0..1. */
  value: number;
  completed: number;
  total: number;
}

export const isUnitComplete = (units: Units, unitId: string): boolean => units[unitId]?.status === 'completed';

function mastery(metas: readonly UnitMeta[], units: Units, config: ProgressConfig): Mastery {
  let earned = 0;
  let possible = 0;
  let completed = 0;
  for (const meta of metas) {
    const weight = config.weights[meta.kind];
    possible += weight;
    if (isUnitComplete(units, meta.id)) {
      earned += weight;
      completed += 1;
    }
  }
  return { value: possible === 0 ? 0 : earned / possible, completed, total: metas.length };
}

/** Labs and challenges count for more than reading: see the domain's `progress.weights`. */
export function buildingMastery(building: Building, units: Units, config: ProgressConfig): Mastery {
  return mastery(building.units, units, config);
}

export function domainMastery(domain: DomainManifest, units: Units): Mastery {
  const metas = domain.districts.flatMap((district) => district.buildings.flatMap((building) => building.units));
  return mastery(metas, units, domain.progress);
}

export function isBuildingComplete(building: Building, units: Units): boolean {
  return building.units.length > 0 && building.units.every((unit) => isUnitComplete(units, unit.id));
}

/** The next unit in a building the learner has not finished, starting after `after`. */
export function nextUnit(building: Building, units: Units, after?: string): UnitMeta | undefined {
  const start = after ? building.units.findIndex((unit) => unit.id === after) + 1 : 0;
  const ordered = [...building.units.slice(start), ...building.units.slice(0, start)];
  return ordered.find((unit) => !isUnitComplete(units, unit.id) && unit.id !== after);
}

export interface MissionStatus {
  steps: { step: MissionStep; done: boolean; completedUnits: number }[];
  done: number;
  total: number;
  complete: boolean;
  /** The first step still open. */
  next?: MissionStep;
}

/** A mission is derived entirely from unit progress: it stores nothing of its own. */
export function missionStatus(mission: Mission, units: Units): MissionStatus {
  const steps = mission.steps.map((step) => {
    const completedUnits = step.unitIds.filter((id) => isUnitComplete(units, id)).length;
    return { step, completedUnits, done: step.unitIds.length > 0 && completedUnits === step.unitIds.length };
  });
  const done = steps.filter((entry) => entry.done).length;
  return { steps, done, total: steps.length, complete: steps.length > 0 && done === steps.length, next: steps.find((entry) => !entry.done)?.step };
}
