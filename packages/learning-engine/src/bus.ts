import type { UnitMeta } from '@techverse/domain-contracts';
import { createEventBus, isLearningEvent } from '@techverse/event-system';
import type { LabConfig } from '@techverse/lab-engine';
import { useProgress } from './store';

/**
 * The application's event bus. Simulation events (`packet.sent`, …) stay on the
 * bus; learning events are also recorded in the progress store, which queues
 * them for the API.
 */
export const bus = createEventBus();

bus.onAny((event) => {
  if (!isLearningEvent(event)) return;
  const before = useProgress.getState().units;
  useProgress.getState().record(event);
  if (event.type === 'mission.started' || event.type === 'mission.completed') return;
  const { unitId } = event.payload;
  const after = useProgress.getState().units[unitId];
  const previous = before[unitId];
  if (after && (previous?.status !== after.status || previous?.score !== after.score)) {
    bus.emit('progress.updated', {
      unitId,
      domainId: after.domainId,
      kind: after.kind,
      status: after.status,
      ...(after.score !== undefined ? { score: after.score } : {}),
    });
  }
});

const domainOf = (unitId: string) => unitId.split('.')[0] ?? '';
const current = (unitId: string) => useProgress.getState().units[unitId];

/** A theory check was passed or a visualization was watched to the end. */
export function completeLesson(unit: UnitMeta, score?: number): void {
  if (unit.kind !== 'theory' && unit.kind !== 'visualization') return;
  const existing = current(unit.id);
  // Nothing new to say if it is already complete with an equal or better score.
  if (existing?.status === 'completed' && (score === undefined || (existing.score ?? -1) >= score)) return;
  bus.emit('lesson.completed', { unitId: unit.id, domainId: domainOf(unit.id), kind: unit.kind, ...(score !== undefined ? { score } : {}) });
}

export function configureLab(unitId: string, configuration: LabConfig): void {
  bus.emit('lab.configured', { unitId, domainId: domainOf(unitId), configuration });
}

export function completeLab(unitId: string, attempts: number): void {
  if (current(unitId)?.status === 'completed') return;
  bus.emit('lab.completed', { unitId, domainId: domainOf(unitId), attempts });
}

export function failScenario(unitId: string, kind: 'lab' | 'challenge', reason: string): void {
  bus.emit('scenario.failed', { unitId, domainId: domainOf(unitId), kind, reason });
}

export function completeChallenge(unitId: string, result: { score: number; hintsUsed: number; attempts: number }): void {
  const existing = current(unitId);
  if (existing?.status === 'completed' && (existing.score ?? -1) >= result.score) return;
  bus.emit('challenge.completed', { unitId, domainId: domainOf(unitId), ...result });
}

export function startMission(missionId: string): void {
  useProgress.getState().setActiveMission(missionId);
  if (!useProgress.getState().missions[missionId]) bus.emit('mission.started', { missionId });
}

export function completeMission(missionId: string): void {
  if (useProgress.getState().missions[missionId]?.completedAt) return;
  bus.emit('mission.completed', { missionId });
}
