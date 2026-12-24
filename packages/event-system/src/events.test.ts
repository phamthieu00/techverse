import { describe, expect, it } from 'vitest';
import fixtures from '../fixtures/events.json';
import { createEventBus, isLearningEvent, isUnitId, parseLearningEvent, type TechverseEvent } from './index';

describe('event bus', () => {
  const bus = () =>
    createEventBus({ now: () => new Date('2026-01-01T00:00:00Z'), createId: () => '00000000-0000-4000-8000-000000000001' });

  it('builds the envelope and delivers to typed and catch-all handlers', () => {
    const events = bus();
    const typed: string[] = [];
    const any: string[] = [];
    events.on('mission.started', (event) => typed.push(event.payload.missionId));
    events.onAny((event) => any.push(event.type));
    const sent = events.emit('mission.started', { missionId: 'deploy-backend-api' });
    events.emit('mission.completed', { missionId: 'deploy-backend-api' });
    expect(sent).toEqual({
      id: '00000000-0000-4000-8000-000000000001',
      type: 'mission.started',
      occurredAt: '2026-01-01T00:00:00.000Z',
      payload: { missionId: 'deploy-backend-api' },
    });
    expect(typed).toEqual(['deploy-backend-api']);
    expect(any).toEqual(['mission.started', 'mission.completed']);
  });

  it('lets a handler unsubscribe while it is being called', () => {
    const events = bus();
    const calls: string[] = [];
    const off = events.on('mission.started', () => {
      calls.push('first');
      off();
    });
    events.on('mission.started', () => calls.push('second'));
    events.emit('mission.started', { missionId: 'm' });
    events.emit('mission.started', { missionId: 'm' });
    expect(calls).toEqual(['first', 'second', 'second']);
  });
});

describe('learning events', () => {
  it('accepts every shared fixture (the Go tests decode the same file)', () => {
    expect(fixtures.length).toBeGreaterThan(0);
    for (const fixture of fixtures) expect(parseLearningEvent(fixture), JSON.stringify(fixture)).not.toBeNull();
  });

  it('rejects malformed envelopes and identifiers', () => {
    const valid = fixtures[0];
    expect(parseLearningEvent(null)).toBeNull();
    expect(parseLearningEvent({ ...valid, id: 'not-a-uuid' })).toBeNull();
    expect(parseLearningEvent({ ...valid, type: 'packet.sent' })).toBeNull();
    expect(parseLearningEvent({ ...valid, occurredAt: 'yesterday' })).toBeNull();
    expect(parseLearningEvent({ ...valid, payload: { ...valid.payload, unitId: 'networking' } })).toBeNull();
    expect(parseLearningEvent({ ...valid, payload: { ...valid.payload, domainId: 'Networking!' } })).toBeNull();
  });

  it('keeps packet-level events off the persisted stream', () => {
    const packet = {
      id: '00000000-0000-4000-8000-000000000002',
      type: 'packet.sent',
      occurredAt: '2026-01-01T00:00:00.000Z',
      payload: { unitId: 'a.b.c', stepIndex: 0, from: 'a', to: 'b', summary: 'SYN' },
    } satisfies TechverseEvent;
    expect(isLearningEvent(packet)).toBe(false);
  });

  it('recognises unit ids as domain.building.unit', () => {
    expect(isUnitId('networking.tcp-castle.three-way-handshake')).toBe(true);
    expect(isUnitId('networking.tcp-castle')).toBe(false);
    expect(isUnitId('Networking.tcp.x')).toBe(false);
    expect(isUnitId('a.b.c.d')).toBe(false);
  });
});
