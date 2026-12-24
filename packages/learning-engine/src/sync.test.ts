import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { LearningEvent } from '@techverse/event-system';
import { emptyProgress, OUTBOX_LIMIT, useProgress } from './store';
import { fromApiSnapshot, rejectedEventIndex, restoreEvents, startSync, useSyncState, type ApiSnapshot, type SocketLike, type SyncClient } from './sync';

const UNIT = 'networking.tcp-castle.tcp-fundamentals';
const TOKEN = 'a'.repeat(43);

function lesson(n: number): LearningEvent {
  return {
    id: `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`,
    type: 'lesson.completed',
    occurredAt: '2026-12-23T08:00:00.000Z',
    payload: { unitId: UNIT, domainId: 'networking', kind: 'theory' },
  };
}

const EMPTY: ApiSnapshot = { units: [], labs: [], missions: [], updatedAt: '2026-12-23T08:00:00.000Z' };

/** A tiny in-memory stand-in for the Go API, recording every request. */
function fakeApi() {
  const calls: { method: string; path: string; body?: unknown; auth?: string | undefined }[] = [];
  const state = {
    snapshot: EMPTY,
    known: new Set<string>([TOKEN]),
    down: false,
    rejectIndex: undefined as number | undefined,
    tickets: 0,
  };
  const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
  const fetch = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    const method = init?.method ?? 'GET';
    const headers = (init?.headers ?? {}) as Record<string, string>;
    const body: unknown = init?.body ? JSON.parse(String(init.body)) : undefined;
    calls.push({ method, path: url.pathname, body, auth: headers.Authorization });
    if (state.down) return Promise.reject(new TypeError('Failed to fetch'));
    if (url.pathname === '/api/v1/profiles') return Promise.resolve(json(201, { profile: { id: 'p-1', createdAt: EMPTY.updatedAt }, token: TOKEN }));
    if (!state.known.has(headers.Authorization?.replace('Bearer ', '') ?? '')) {
      return Promise.resolve(json(401, { error: { code: 'unauthorized', message: 'bad token' } }));
    }
    if (url.pathname === '/api/v1/me/events') {
      const events = (body as { events: LearningEvent[] }).events;
      if (state.rejectIndex !== undefined && state.rejectIndex < events.length) {
        const index = state.rejectIndex;
        state.rejectIndex = undefined;
        return Promise.resolve(json(400, { error: { code: 'invalid_event', message: `events[${index}]: payload.kind is not valid` } }));
      }
      state.snapshot = {
        ...state.snapshot,
        units: [{ unitId: UNIT, domainId: 'networking', kind: 'theory', status: 'completed', attempts: 1, completedAt: EMPTY.updatedAt, updatedAt: EMPTY.updatedAt }],
      };
      return Promise.resolve(json(200, { accepted: events.length, duplicates: 0, snapshot: state.snapshot }));
    }
    if (url.pathname === '/api/v1/me/progress' && method === 'GET') return Promise.resolve(json(200, state.snapshot));
    if (url.pathname === '/api/v1/me/progress' && method === 'DELETE') return Promise.resolve(new Response(null, { status: 204 }));
    if (url.pathname === '/api/v1/me/preferences') return Promise.resolve(json(200, body));
    if (url.pathname === '/api/v1/realtime/tickets') {
      state.tickets += 1;
      return Promise.resolve(json(201, { ticket: `t${state.tickets}`, expiresAt: EMPTY.updatedAt }));
    }
    return Promise.resolve(json(404, { error: { code: 'not_found', message: url.pathname } }));
  });
  const sockets: (SocketLike & { url: string })[] = [];
  const openSocket = (url: string) => {
    const socket = { url, onmessage: null, onclose: null, close: vi.fn() } as SocketLike & { url: string };
    sockets.push(socket);
    return socket;
  };
  return { calls, state, fetch, openSocket, sockets };
}

let client: SyncClient | undefined;

beforeEach(() => {
  vi.useFakeTimers();
  useProgress.setState({ ...emptyProgress });
  useSyncState.setState({ status: 'local', pending: 0, lastSyncedAt: null, error: null, realtime: false });
});

afterEach(() => {
  client?.stop();
  client = undefined;
  vi.useRealTimers();
});

async function settle() {
  await vi.advanceTimersByTimeAsync(0);
  await client?.sync();
}

describe('snapshot mapping', () => {
  test('turns the API arrays into the store records', () => {
    const mapped = fromApiSnapshot({
      units: [{ unitId: UNIT, domainId: 'networking', kind: 'theory', status: 'completed', score: 90, attempts: 2, hintsUsed: 1, updatedAt: 'u', completedAt: 'c' }],
      labs: [{ unitId: 'networking.tcp-castle.tcp-lab', configuration: { service: '443' }, updatedAt: 'u' }],
      missions: [
        { missionId: 'deploy-api', status: 'active', startedAt: 's' },
        { missionId: 'other', status: 'completed', startedAt: 's', completedAt: 'c' },
      ],
      updatedAt: 'u',
    });
    expect(mapped).toEqual({
      units: { [UNIT]: { domainId: 'networking', kind: 'theory', status: 'completed', score: 90, attempts: 2, updatedAt: 'u', completedAt: 'c' } },
      labConfigs: { 'networking.tcp-castle.tcp-lab': { service: '443' } },
      missions: { 'deploy-api': { startedAt: 's' }, other: { startedAt: 's', completedAt: 'c' } },
    });
  });

  test('reads the index of a rejected event from the error message', () => {
    expect(rejectedEventIndex('events[2]: payload.score must be an integer')).toBe(2);
    expect(rejectedEventIndex('something else')).toBeUndefined();
  });
});

describe('sync client', () => {
  test('creates a profile, sends preferences, flushes the outbox in batches and merges the result', async () => {
    const api = fakeApi();
    useProgress.setState({ outbox: Array.from({ length: 150 }, (_, index) => lesson(index)) });
    client = startSync({ baseUrl: 'http://api.test', fetch: api.fetch, openSocket: api.openSocket });
    await settle();

    expect(useProgress.getState().profile).toEqual({ id: 'p-1', token: TOKEN });
    expect(api.calls.map((call) => `${call.method} ${call.path}`).slice(0, 4)).toEqual([
      'POST /api/v1/profiles',
      'PUT /api/v1/me/preferences',
      'POST /api/v1/me/events',
      'POST /api/v1/me/events',
    ]);
    const sizes = api.calls.filter((call) => call.path === '/api/v1/me/events').map((call) => (call.body as { events: unknown[] }).events.length);
    expect(sizes).toEqual([100, 50]);
    expect(useProgress.getState().outbox).toEqual([]);
    expect(useProgress.getState().units[UNIT]?.status).toBe('completed');
    expect(useSyncState.getState()).toMatchObject({ status: 'synced', pending: 0, error: null });
    expect(api.sockets[0]?.url).toBe('ws://api.test/api/v1/realtime?ticket=t1');
  });

  test('keeps the outbox while offline and delivers it once the API is back', async () => {
    const api = fakeApi();
    api.state.down = true;
    useProgress.setState({ profile: { id: 'p-1', token: TOKEN } });
    client = startSync({ baseUrl: 'http://api.test', fetch: api.fetch, openSocket: api.openSocket, realtime: false });
    await settle();
    useProgress.getState().record(lesson(1));
    await settle();
    expect(useSyncState.getState()).toMatchObject({ status: 'offline', pending: 1 });
    expect(useProgress.getState().outbox).toHaveLength(1);

    api.state.down = false;
    await vi.advanceTimersByTimeAsync(30_000);
    await client.sync();
    expect(useProgress.getState().outbox).toHaveLength(0);
    expect(useSyncState.getState().status).toBe('synced');
  });

  test('starts a new profile when the server no longer knows the token, and replays the outbox into it', async () => {
    const api = fakeApi();
    useProgress.setState({ profile: { id: 'gone', token: 'b'.repeat(43) }, outbox: [lesson(7)] });
    client = startSync({ baseUrl: 'http://api.test', fetch: api.fetch, openSocket: api.openSocket, realtime: false });
    await settle();
    expect(api.calls.map((call) => `${call.method} ${call.path}`).slice(0, 3)).toEqual(['POST /api/v1/me/events', 'POST /api/v1/profiles', 'PUT /api/v1/me/preferences']);
    expect(api.calls[0]?.auth).toBe(`Bearer ${'b'.repeat(43)}`);
    expect(useProgress.getState().profile?.id).toBe('p-1');
    expect(useProgress.getState().outbox).toHaveLength(0);
  });

  test('rebuilds progress the lost profile had already acknowledged', async () => {
    const api = fakeApi();
    const lab = 'networking.routing-mountain.routing-simulation';
    useProgress.setState({
      profile: { id: 'gone', token: 'b'.repeat(43) },
      units: {
        [UNIT]: { domainId: 'networking', kind: 'theory', status: 'completed', score: 100, attempts: 1, updatedAt: 'u', completedAt: '2026-12-20T10:00:00.000Z' },
        [lab]: { domainId: 'networking', kind: 'lab', status: 'completed', attempts: 2, updatedAt: '2026-12-21T10:00:00.000Z', completedAt: '2026-12-21T10:00:00.000Z' },
      },
      labConfigs: { [lab]: { routes: [] } },
      missions: { 'deploy-backend-api': { startedAt: '2026-12-19T10:00:00.000Z' } },
    });
    let n = 0;
    client = startSync({
      baseUrl: 'http://api.test',
      fetch: api.fetch,
      openSocket: api.openSocket,
      realtime: false,
      createId: () => `00000000-0000-4000-9000-${String(++n).padStart(12, '0')}`,
    });
    await settle();
    const sent = api.calls
      .filter((call) => call.path === '/api/v1/me/events')
      .flatMap((call) => (call.body as { events: LearningEvent[] }).events.map((event) => `${event.type} ${event.occurredAt}`));
    expect(sent).toEqual([
      'lesson.completed 2026-12-20T10:00:00.000Z',
      'lab.completed 2026-12-21T10:00:00.000Z',
      'lab.configured 2026-12-21T10:00:00.000Z',
      'mission.started 2026-12-19T10:00:00.000Z',
    ]);
    expect(useProgress.getState().outbox).toEqual([]);
  });

  test('a completion reaches the server however much was recorded after it while offline', async () => {
    const api = fakeApi();
    const failed = (n: number): LearningEvent => ({
      id: `00000000-0000-4000-a000-${String(n).padStart(12, '0')}`,
      type: 'scenario.failed',
      occurredAt: '2026-12-23T09:00:00.000Z',
      payload: { unitId: 'networking.tcp-castle.refused-or-silent', domainId: 'networking', kind: 'challenge', reason: 'fix:reboot' },
    });
    useProgress.getState().record(lesson(1));
    for (let n = 0; n < OUTBOX_LIMIT + 50; n += 1) useProgress.getState().record(failed(n));
    client = startSync({ baseUrl: 'http://api.test', fetch: api.fetch, openSocket: api.openSocket, realtime: false });
    await settle();
    const sent = api.calls.filter((call) => call.path === '/api/v1/me/events').flatMap((call) => (call.body as { events: LearningEvent[] }).events);
    expect(sent.filter((event) => event.type === 'lesson.completed').map((event) => event.id)).toEqual([lesson(1).id]);
    expect(sent).toHaveLength(OUTBOX_LIMIT);
  });

  test('rebuilds a completion even when the outbox still holds other events of the same unit', () => {
    const lab = 'networking.routing-mountain.routing-simulation';
    const at = '2026-12-23T09:00:00.000Z';
    const rebuilt = restoreEvents(
      {
        units: { [lab]: { domainId: 'networking', kind: 'lab', status: 'completed', attempts: 2, updatedAt: at, completedAt: at } },
        labConfigs: { [lab]: { routes: [] } },
        missions: { 'deploy-backend-api': { startedAt: at, completedAt: at } },
        outbox: [
          { id: 'a', type: 'lab.configured', occurredAt: at, payload: { unitId: lab, domainId: 'networking', configuration: { routes: [] } } },
          { id: 'b', type: 'mission.completed', occurredAt: at, payload: { missionId: 'deploy-backend-api' } },
        ],
      },
      () => 'id',
    );
    expect(rebuilt.map((event) => event.type)).toEqual(['lab.completed', 'mission.started']);
  });

  test('does not rebuild what the outbox is about to send anyway', () => {
    const rebuilt = restoreEvents(
      {
        units: { [UNIT]: { domainId: 'networking', kind: 'theory', status: 'completed', attempts: 1, updatedAt: 'u', completedAt: 'c' } },
        labConfigs: {},
        missions: {},
        outbox: [lesson(1)],
      },
      () => 'id',
    );
    expect(rebuilt).toEqual([]);
  });

  test('preferences pushed by another session are applied without being sent back', async () => {
    const api = fakeApi();
    useProgress.setState({ profile: { id: 'p-1', token: TOKEN } });
    client = startSync({ baseUrl: 'http://api.test', fetch: api.fetch, openSocket: api.openSocket });
    await settle();
    const puts = () => api.calls.filter((call) => call.method === 'PUT').length;
    const before = puts();

    api.sockets[0]?.onmessage?.({ data: JSON.stringify({ type: 'preferences', preferences: { locale: 'vi', reducedMotion: 'on' } }) });
    expect(useProgress.getState()).toMatchObject({ preferences: { locale: 'vi', reducedMotion: 'on' }, localeChosen: true });
    // Garbage is ignored.
    api.sockets[0]?.onmessage?.({ data: JSON.stringify({ type: 'preferences', preferences: { locale: 'fr', reducedMotion: 'on' } }) });
    expect(useProgress.getState().preferences.locale).toBe('vi');
    await vi.advanceTimersByTimeAsync(0);
    expect(puts()).toBe(before);

    // A local change is still sent.
    useProgress.getState().setLocale('en');
    await vi.advanceTimersByTimeAsync(0);
    expect(puts()).toBe(before + 1);
  });

  test('drops an event the server rejects so later events still go through', async () => {
    const api = fakeApi();
    api.state.rejectIndex = 1;
    useProgress.setState({ profile: { id: 'p-1', token: TOKEN }, outbox: [lesson(1), lesson(2), lesson(3)] });
    client = startSync({ baseUrl: 'http://api.test', fetch: api.fetch, openSocket: api.openSocket, realtime: false });
    await settle();
    const batches = api.calls.filter((call) => call.path === '/api/v1/me/events').map((call) => (call.body as { events: LearningEvent[] }).events.map((event) => event.id.slice(-1)));
    expect(batches).toEqual([['1', '2', '3'], ['1', '3']]);
    expect(useProgress.getState().outbox).toEqual([]);
  });

  test('a realtime event from another device pulls the merged snapshot', async () => {
    const api = fakeApi();
    useProgress.setState({ profile: { id: 'p-1', token: TOKEN } });
    client = startSync({ baseUrl: 'http://api.test', fetch: api.fetch, openSocket: api.openSocket });
    await settle();
    expect(useProgress.getState().units[UNIT]).toBeUndefined();

    api.state.snapshot = { ...EMPTY, units: [{ unitId: UNIT, domainId: 'networking', kind: 'theory', status: 'completed', attempts: 1, updatedAt: EMPTY.updatedAt }] };
    api.sockets[0]?.onmessage?.({ data: JSON.stringify({ type: 'event', event: { type: 'progress.updated' } }) });
    await vi.advanceTimersByTimeAsync(300);
    expect(useProgress.getState().units[UNIT]?.status).toBe('completed');
  });

  test('a closed socket is reopened with a fresh ticket', async () => {
    const api = fakeApi();
    useProgress.setState({ profile: { id: 'p-1', token: TOKEN } });
    client = startSync({ baseUrl: 'http://api.test', fetch: api.fetch, openSocket: api.openSocket });
    await settle();
    api.sockets[0]?.onclose?.({ code: 1001 });
    expect(useSyncState.getState().realtime).toBe(false);
    await vi.advanceTimersByTimeAsync(1000);
    await client.sync();
    await vi.advanceTimersByTimeAsync(0);
    expect(api.sockets.map((socket) => socket.url.split('ticket=')[1])).toEqual(['t1', 't2']);
  });

  test('reset deletes server progress and local progress', async () => {
    const api = fakeApi();
    useProgress.setState({ profile: { id: 'p-1', token: TOKEN }, units: { [UNIT]: { domainId: 'networking', kind: 'theory', status: 'completed', attempts: 1, updatedAt: 'u' } } });
    client = startSync({ baseUrl: 'http://api.test', fetch: api.fetch, openSocket: api.openSocket, realtime: false });
    await settle();
    expect(await client.reset()).toBe(true);
    expect(api.calls.some((call) => call.method === 'DELETE' && call.path === '/api/v1/me/progress')).toBe(true);
    expect(useProgress.getState().units).toEqual({});
  });
});
