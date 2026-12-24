import { describe, expect, it } from 'vitest';
import type { LearningEvent } from '@techverse/event-system';
import { applyEvent, emptyProgress, mergeMission, mergeSnapshot, mergeUnit, resolveReducedMotion, trimOutbox, type UnitProgress } from './store';

const unit = 'networking.tcp-castle.refused-or-silent';
let counter = 0;
function event<T extends LearningEvent['type']>(type: T, payload: Extract<LearningEvent, { type: T }>['payload'], at: string): LearningEvent {
  counter += 1;
  return { id: `00000000-0000-4000-8000-${String(counter).padStart(12, '0')}`, type, occurredAt: at, payload } as LearningEvent;
}

const projection = () => ({ units: emptyProgress.units, labConfigs: emptyProgress.labConfigs, missions: emptyProgress.missions });

describe('mergeUnit', () => {
  const a: UnitProgress = { domainId: 'networking', kind: 'challenge', status: 'completed', score: 65, attempts: 2, updatedAt: '2026-01-02', completedAt: '2026-01-02' };
  const b: UnitProgress = { domainId: 'networking', kind: 'challenge', status: 'in_progress', score: 80, attempts: 3, updatedAt: '2026-01-03' };

  it('is commutative: completed stays completed, best score and most attempts win', () => {
    expect(mergeUnit(a, b)).toEqual(mergeUnit(b, a));
    expect(mergeUnit(a, b)).toEqual({ ...a, score: 80, attempts: 3, updatedAt: '2026-01-03' });
  });

  it('is idempotent, so a replayed event changes nothing', () => {
    expect(mergeUnit(a, a)).toEqual(a);
  });

  it('keeps the earliest completion time', () => {
    const later = { ...a, completedAt: '2026-02-01', updatedAt: '2026-02-01' };
    expect(mergeUnit(later, a).completedAt).toBe('2026-01-02');
  });
});

describe('mergeMission', () => {
  it('keeps the earliest start and completion in either order', () => {
    const x = { startedAt: '2026-01-05' };
    const y = { startedAt: '2026-01-01', completedAt: '2026-01-09' };
    expect(mergeMission(x, y)).toEqual({ startedAt: '2026-01-01', completedAt: '2026-01-09' });
    expect(mergeMission(y, x)).toEqual(mergeMission(x, y));
  });
});

describe('applyEvent', () => {
  it('counts failed attempts and then records the completion with its score', () => {
    let data = projection();
    data = applyEvent(data, event('scenario.failed', { unitId: unit, domainId: 'networking', kind: 'challenge', reason: 'wrong fix' }, '2026-01-01T10:00:00Z'));
    data = applyEvent(data, event('scenario.failed', { unitId: unit, domainId: 'networking', kind: 'challenge', reason: 'wrong fix' }, '2026-01-01T10:01:00Z'));
    expect(data.units[unit]).toMatchObject({ status: 'in_progress', attempts: 2 });
    data = applyEvent(data, event('challenge.completed', { unitId: unit, domainId: 'networking', score: 60, hintsUsed: 0, attempts: 3 }, '2026-01-01T10:02:00Z'));
    expect(data.units[unit]).toMatchObject({ status: 'completed', attempts: 3, score: 60, completedAt: '2026-01-01T10:02:00Z' });
    // A later failure (replaying the challenge) never undoes the completion.
    data = applyEvent(data, event('scenario.failed', { unitId: unit, domainId: 'networking', kind: 'challenge', reason: 'again' }, '2026-01-02T00:00:00Z'));
    expect(data.units[unit].status).toBe('completed');
  });

  it('stores the last lab configuration and mission timestamps', () => {
    const lab = 'networking.routing-mountain.routing-simulation';
    let data = applyEvent(projection(), event('lab.configured', { unitId: lab, domainId: 'networking', configuration: { routes: [] } }, '2026-01-01T00:00:00Z'));
    expect(data.labConfigs[lab]).toEqual({ routes: [] });
    expect(data.units[lab]).toMatchObject({ kind: 'lab', status: 'in_progress' });
    data = applyEvent(data, event('mission.started', { missionId: 'deploy-backend-api' }, '2026-01-01T00:00:00Z'));
    data = applyEvent(data, event('mission.completed', { missionId: 'deploy-backend-api' }, '2026-01-03T00:00:00Z'));
    expect(data.missions['deploy-backend-api']).toEqual({ startedAt: '2026-01-01T00:00:00Z', completedAt: '2026-01-03T00:00:00Z' });
  });
});

describe('mergeSnapshot', () => {
  it('folds server progress in without losing local work', () => {
    const local = applyEvent(projection(), event('lesson.completed', { unitId: 'networking.tcp-castle.tcp-fundamentals', domainId: 'networking', kind: 'theory', score: 50 }, '2026-01-01T00:00:00Z'));
    const merged = mergeSnapshot(
      { ...local, labConfigs: { 'x.y.z': { mine: true } } },
      {
        units: {
          'networking.tcp-castle.tcp-fundamentals': { domainId: 'networking', kind: 'theory', status: 'completed', score: 90, attempts: 1, updatedAt: '2026-01-02T00:00:00Z', completedAt: '2026-01-02T00:00:00Z' },
          'linux.process-yard.process-lifecycle': { domainId: 'linux', kind: 'visualization', status: 'completed', attempts: 1, updatedAt: '2026-01-02T00:00:00Z', completedAt: '2026-01-02T00:00:00Z' },
        },
        labConfigs: { 'x.y.z': { mine: false }, 'a.b.c': { theirs: true } },
        missions: {},
      },
    );
    expect(merged.units['networking.tcp-castle.tcp-fundamentals']).toMatchObject({ score: 90, completedAt: '2026-01-01T00:00:00Z' });
    expect(merged.units['linux.process-yard.process-lifecycle'].status).toBe('completed');
    expect(merged.labConfigs).toEqual({ 'x.y.z': { mine: true }, 'a.b.c': { theirs: true } });
  });
});

describe('trimOutbox', () => {
  const lab = 'networking.routing-mountain.routing-simulation';
  const at = '2026-01-01T00:00:00Z';
  const failed = () => event('scenario.failed', { unitId: unit, domainId: 'networking', kind: 'challenge', reason: 'fix:reboot' }, at);
  const configured = (unitId: string) => event('lab.configured', { unitId, domainId: 'networking', configuration: {} }, at);
  const completed = () => event('lesson.completed', { unitId: 'networking.tcp-castle.tcp-fundamentals', domainId: 'networking', kind: 'theory' }, at);

  it('leaves an outbox within the limit alone', () => {
    const events = [failed(), configured(lab), configured(lab)];
    expect(trimOutbox(events, 3)).toEqual(events);
  });

  it('spares the oldest failed attempts and replaced configurations, and no more than needed', () => {
    const [done, oldFailure, oldConfig, otherLab, newConfig, newFailure] = [completed(), failed(), configured(lab), configured('networking.dns-harbor.dns-failure-lab'), configured(lab), failed()];
    const events = [done, oldFailure, oldConfig, otherLab, newConfig, newFailure];
    expect(trimOutbox(events, 5)).toEqual([done, oldConfig, otherLab, newConfig, newFailure]);
    expect(trimOutbox(events, 4)).toEqual([done, otherLab, newConfig, newFailure]);
    expect(trimOutbox(events, 3)).toEqual([done, otherLab, newConfig]);
  });

  it('exceeds the limit rather than dropping progress', () => {
    const events = [completed(), event('mission.started', { missionId: 'deploy-backend-api' }, at), configured(lab)];
    expect(trimOutbox(events, 1)).toEqual(events);
  });
});

describe('resolveReducedMotion', () => {
  it('lets an explicit choice override the system setting', () => {
    expect(resolveReducedMotion('system', true)).toBe(true);
    expect(resolveReducedMotion('system', false)).toBe(false);
    expect(resolveReducedMotion('on', false)).toBe(true);
    expect(resolveReducedMotion('off', true)).toBe(false);
  });
});
