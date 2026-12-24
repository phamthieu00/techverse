import { create } from 'zustand';
import type { UnitKind } from '@techverse/domain-contracts';
import type { LearningEvent } from '@techverse/event-system';
import type { LabConfig } from '@techverse/lab-engine';
import { useProgress, type MissionProgress, type Preferences, type ProgressData, type ProgressSnapshot, type UnitProgress } from './store';

/**
 * Keeps the browser's progress store in step with the API.
 *
 * The store stays the working copy: everything works without a server, and
 * this client only replays the outbox, merges what other devices recorded and
 * listens for their changes. All merges are commutative (see store.ts), so a
 * replay or an out-of-order update never loses progress.
 */

// --- Wire shapes (apps/api/openapi.yaml) -------------------------------------------------

export interface ApiUnitProgress {
  unitId: string;
  domainId: string;
  kind: UnitKind;
  status: 'in_progress' | 'completed';
  score?: number;
  attempts: number;
  hintsUsed?: number;
  completedAt?: string;
  updatedAt: string;
}

export interface ApiSnapshot {
  units: ApiUnitProgress[];
  labs: { unitId: string; configuration: LabConfig; updatedAt: string }[];
  missions: { missionId: string; status: 'active' | 'completed'; startedAt: string; completedAt?: string }[];
  updatedAt: string;
}

interface IngestResult {
  accepted: number;
  duplicates: number;
  snapshot: ApiSnapshot;
}

/** The API sends arrays; the store keeps records keyed by id. */
export function fromApiSnapshot(snapshot: ApiSnapshot): ProgressSnapshot {
  const units: Record<string, UnitProgress> = {};
  for (const unit of snapshot.units) {
    units[unit.unitId] = {
      domainId: unit.domainId,
      kind: unit.kind,
      status: unit.status,
      attempts: unit.attempts,
      updatedAt: unit.updatedAt,
      ...(unit.score !== undefined ? { score: unit.score } : {}),
      ...(unit.completedAt ? { completedAt: unit.completedAt } : {}),
    };
  }
  const labConfigs: Record<string, LabConfig> = {};
  for (const lab of snapshot.labs) labConfigs[lab.unitId] = lab.configuration;
  const missions: Record<string, MissionProgress> = {};
  for (const mission of snapshot.missions) {
    missions[mission.missionId] = { startedAt: mission.startedAt, ...(mission.completedAt ? { completedAt: mission.completedAt } : {}) };
  }
  return { units, labConfigs, missions };
}

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

/** `events[2]: payload.score must be …` → 2. */
export function rejectedEventIndex(message: string): number | undefined {
  const match = /^events\[(\d+)\]/.exec(message);
  return match ? Number(match[1]) : undefined;
}

// --- Restoring a lost profile ------------------------------------------------------------

const unitDomain = (unitId: string) => unitId.slice(0, unitId.indexOf('.'));

/**
 * Learning events that describe the progress already held in this browser.
 * When the server forgets a profile (its database was reset, say), events it
 * had acknowledged are gone from the outbox, so a new profile would start
 * empty. These events rebuild it. A fact is skipped only if the outbox holds
 * the event that states it: a failed attempt at a unit says nothing about its
 * completion. Timestamps are the original ones, so the server's merge gives
 * the same result as the original history would have.
 *
 * Not restored: failed attempts of units that were never completed, which
 * only raise an attempt counter.
 */
export function restoreEvents(
  data: Pick<ProgressData, 'units' | 'labConfigs' | 'missions' | 'outbox'>,
  createId: () => string,
): LearningEvent[] {
  const factOf = (event: Pick<LearningEvent, 'type' | 'payload'>) => `${event.type} ${'unitId' in event.payload ? event.payload.unitId : event.payload.missionId}`;
  const queued = new Set(data.outbox.map(factOf));
  const events: LearningEvent[] = [];
  const add = (event: Omit<LearningEvent, 'id'>) => {
    if (!queued.has(factOf(event))) events.push({ id: createId(), ...event } as LearningEvent);
  };

  for (const [unitId, unit] of Object.entries(data.units)) {
    if (unit.status !== 'completed') continue;
    const occurredAt = unit.completedAt ?? unit.updatedAt;
    const attempts = Math.max(1, unit.attempts);
    if (unit.kind === 'lab') {
      add({ type: 'lab.completed', occurredAt, payload: { unitId, domainId: unit.domainId, attempts } });
    } else if (unit.kind === 'challenge') {
      add({ type: 'challenge.completed', occurredAt, payload: { unitId, domainId: unit.domainId, score: unit.score ?? 0, hintsUsed: 0, attempts } });
    } else {
      add({
        type: 'lesson.completed',
        occurredAt,
        payload: { unitId, domainId: unit.domainId, kind: unit.kind, ...(unit.score !== undefined ? { score: unit.score } : {}) },
      });
    }
  }
  for (const [unitId, configuration] of Object.entries(data.labConfigs)) {
    const occurredAt = data.units[unitId]?.updatedAt ?? new Date(0).toISOString();
    add({ type: 'lab.configured', occurredAt, payload: { unitId, domainId: data.units[unitId]?.domainId ?? unitDomain(unitId), configuration } });
  }
  for (const [missionId, mission] of Object.entries(data.missions)) {
    add({ type: 'mission.started', occurredAt: mission.startedAt, payload: { missionId } });
    if (mission.completedAt) add({ type: 'mission.completed', occurredAt: mission.completedAt, payload: { missionId } });
  }
  return events;
}

// --- Status --------------------------------------------------------------------------------

/**
 * - `local`: no API configured; progress lives in this browser only.
 * - `connecting`: first contact in progress.
 * - `syncing`: sending or fetching.
 * - `synced`: everything acknowledged, realtime connected when available.
 * - `offline`: the API could not be reached; retrying with backoff.
 */
export type SyncStatus = 'local' | 'connecting' | 'syncing' | 'synced' | 'offline';

export interface SyncState {
  status: SyncStatus;
  /** Events recorded here and not yet acknowledged by the API. */
  pending: number;
  lastSyncedAt: string | null;
  error: string | null;
  realtime: boolean;
}

export const useSyncState = create<SyncState>(() => ({ status: 'local', pending: 0, lastSyncedAt: null, error: null, realtime: false }));

// --- Client --------------------------------------------------------------------------------

/** The part of the browser WebSocket this client uses, so tests can supply a fake. */
export interface SocketLike {
  onmessage: ((message: { data: unknown }) => void) | null;
  onclose: ((event: { code: number }) => void) | null;
  close(code?: number): void;
}

export interface SyncOptions {
  /** The API origin, e.g. `http://localhost:8088`, or `''` when it is served from the same origin. */
  baseUrl: string;
  fetch?: typeof fetch;
  openSocket?: (url: string) => SocketLike;
  /** Open the realtime WebSocket. Default true. */
  realtime?: boolean;
  now?: () => Date;
  /** Ids for events rebuilt after a lost profile. Default `crypto.randomUUID`. */
  createId?: () => string;
}

export interface SyncClient {
  /** Runs one full cycle now: profile, outbox, snapshot, realtime. */
  sync(): Promise<void>;
  /** Deletes the progress on the server too. Resolves false when the server could not be reached; local progress is reset regardless. */
  reset(): Promise<boolean>;
  stop(): void;
}

export const BATCH_SIZE = 100;
const FIRST_BACKOFF = 1000;
const MAX_BACKOFF = 30_000;
const FLUSH_DELAY = 400;
const PULL_DELAY = 250;

export function startSync(options: SyncOptions): SyncClient {
  const base = options.baseUrl.replace(/\/+$/, '');
  const doFetch = options.fetch ?? ((input: RequestInfo | URL, init?: RequestInit) => globalThis.fetch(input, init));
  const openSocket = options.openSocket ?? ((url: string) => new WebSocket(url) as unknown as SocketLike);
  const realtime = options.realtime ?? true;
  const now = options.now ?? (() => new Date());
  const createId = options.createId ?? (() => crypto.randomUUID());
  const store = useProgress;
  // Preferences arriving from the server must not be sent straight back.
  let applyingRemote = false;
  // While this session's own PUT is on its way, an older pushed value must not undo it.
  let preferenceWrites = 0;

  let stopped = false;
  let backoff = FIRST_BACKOFF;
  let running: Promise<void> | null = null;
  let again = false;
  let socket: SocketLike | null = null;
  let opening = false;
  const timers = new Map<'retry' | 'flush' | 'pull', ReturnType<typeof setTimeout>>();

  const status = (patch: Partial<SyncState>) => useSyncState.setState({ pending: store.getState().outbox.length, ...patch });

  function schedule(name: 'retry' | 'flush' | 'pull', delay: number, task: () => void) {
    if (stopped) return;
    const existing = timers.get(name);
    if (existing !== undefined) clearTimeout(existing);
    timers.set(
      name,
      setTimeout(() => {
        timers.delete(name);
        task();
      }, delay),
    );
  }

  async function request<T>(method: string, path: string, body?: unknown, auth = true): Promise<T> {
    const headers: Record<string, string> = { Accept: 'application/json' };
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    if (auth) {
      const profile = store.getState().profile;
      if (!profile) throw new ApiError(401, 'unauthorized', 'no profile yet');
      headers.Authorization = `Bearer ${profile.token}`;
    }
    const response = await doFetch(`${base}${path}`, { method, headers, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
    if (response.status === 204) return undefined as T;
    const data: unknown = await response.json().catch(() => null);
    if (!response.ok) {
      const error = (data as { error?: { code?: string; message?: string } } | null)?.error;
      throw new ApiError(response.status, error?.code ?? 'http_error', error?.message ?? `HTTP ${response.status}`);
    }
    return data as T;
  }

  async function ensureProfile() {
    if (store.getState().profile) return;
    const created = await request<{ profile: { id: string }; token: string }>('POST', '/api/v1/profiles', undefined, false);
    store.getState().setProfile({ id: created.profile.id, token: created.token });
    // A new profile starts empty on the server. If this browser already holds progress that an
    // earlier profile had acknowledged, queue it again so pushOutbox rebuilds it.
    store.getState().enqueue(restoreEvents(store.getState(), createId));
    // It also starts with the server's default preferences: tell it what this browser already chose.
    await putPreferences(store.getState().preferences);
  }

  async function putPreferences(preferences: Preferences) {
    preferenceWrites += 1;
    try {
      await request('PUT', '/api/v1/me/preferences', preferences);
    } finally {
      preferenceWrites -= 1;
    }
  }

  function applyRemotePreferences(value: unknown) {
    if (preferenceWrites > 0 || typeof value !== 'object' || value === null) return;
    const { locale, reducedMotion } = value as Record<string, unknown>;
    if ((locale !== 'en' && locale !== 'vi') || (reducedMotion !== 'system' && reducedMotion !== 'on' && reducedMotion !== 'off')) return;
    applyingRemote = true;
    try {
      store.getState().applyRemotePreferences({ locale, reducedMotion });
    } finally {
      applyingRemote = false;
    }
  }

  async function pushOutbox() {
    for (;;) {
      const batch: LearningEvent[] = store.getState().outbox.slice(0, BATCH_SIZE);
      if (batch.length === 0) return;
      try {
        const result = await request<IngestResult>('POST', '/api/v1/me/events', { events: batch });
        store.getState().acknowledge(batch.map((event) => event.id));
        store.getState().mergeSnapshot(fromApiSnapshot(result.snapshot));
      } catch (error) {
        const index = error instanceof ApiError && error.code === 'invalid_event' ? rejectedEventIndex(error.message) : undefined;
        const rejected = index === undefined ? undefined : batch[index];
        if (!rejected) throw error;
        // The server will never accept this event. Drop it, or it would block every later one.
        store.getState().acknowledge([rejected.id]);
      }
    }
  }

  async function pull() {
    const snapshot = await request<ApiSnapshot>('GET', '/api/v1/me/progress');
    store.getState().mergeSnapshot(fromApiSnapshot(snapshot));
  }

  function realtimeUrl(ticket: string): string {
    const url = new URL(`${base}/api/v1/realtime`, globalThis.location?.href);
    url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
    url.searchParams.set('ticket', ticket);
    return url.toString();
  }

  async function openRealtime() {
    if (!realtime || socket || opening || stopped) return;
    opening = true;
    try {
      // A ticket is single-use even when the handshake fails, so ask for a fresh one every time.
      const { ticket } = await request<{ ticket: string }>('POST', '/api/v1/realtime/tickets');
      if (stopped) return;
      const opened = openSocket(realtimeUrl(ticket));
      socket = opened;
      status({ realtime: true });
      opened.onmessage = (message) => {
        if (typeof message.data !== 'string') return;
        try {
          const frame = JSON.parse(message.data) as { type?: string; preferences?: unknown };
          // Another device changed something: fetch the merged result rather than patching piecemeal.
          if (frame.type === 'event') schedule('pull', PULL_DELAY, () => void refresh());
          else if (frame.type === 'preferences') applyRemotePreferences(frame.preferences);
        } catch {
          // Not JSON: nothing the protocol sends, so ignore it.
        }
      };
      opened.onclose = () => {
        if (socket === opened) socket = null;
        status({ realtime: false });
        if (!stopped) retryLater();
      };
    } catch {
      // Realtime is a bonus: the next cycle tries again.
    } finally {
      opening = false;
    }
  }

  function retryLater() {
    schedule('retry', backoff, () => void sync());
    backoff = Math.min(backoff * 2, MAX_BACKOFF);
  }

  function describe(error: unknown): string {
    if (error instanceof ApiError) return `${error.code}: ${error.message}`;
    return error instanceof Error ? error.message : String(error);
  }

  async function cycle(): Promise<boolean> {
    status({ status: useSyncState.getState().lastSyncedAt ? 'syncing' : 'connecting' });
    try {
      await ensureProfile();
      await pushOutbox();
      await pull();
      backoff = FIRST_BACKOFF;
      status({ status: 'synced', lastSyncedAt: now().toISOString(), error: null });
      void openRealtime();
      return true;
    } catch (error) {
      if (error instanceof ApiError && (error.status === 401 || error.code === 'profile_not_found')) {
        // The server no longer knows this profile (its database was reset, say). Local progress is
        // kept, a new profile is created on the next attempt and the outbox replays into it.
        store.getState().setProfile(null);
      }
      status({ status: 'offline', error: describe(error) });
      retryLater();
      return false;
    }
  }

  function sync(): Promise<void> {
    if (stopped) return Promise.resolve();
    if (running) {
      again = true;
      return running;
    }
    running = (async () => {
      let ok: boolean;
      do {
        again = false;
        ok = await cycle();
      } while (again && ok && !stopped);
    })().finally(() => {
      running = null;
    });
    return running;
  }

  async function refresh() {
    try {
      await pull();
      status({ status: 'synced', lastSyncedAt: now().toISOString(), error: null });
    } catch {
      void sync();
    }
  }

  const unsubscribe = store.subscribe((state, previous) => {
    if (state.outbox.length !== previous.outbox.length) useSyncState.setState({ pending: state.outbox.length });
    if (state.outbox.length > previous.outbox.length) schedule('flush', FLUSH_DELAY, () => void sync());
    if (state.preferences !== previous.preferences && state.profile && !applyingRemote) {
      putPreferences(state.preferences).catch(() => undefined);
    }
  });

  const online = () => {
    backoff = FIRST_BACKOFF;
    void sync();
  };
  globalThis.addEventListener?.('online', online);

  void sync();

  return {
    sync,
    async reset() {
      let reached = true;
      try {
        await request('DELETE', '/api/v1/me/progress');
      } catch {
        reached = false;
      }
      store.getState().resetProgress();
      return reached;
    },
    stop() {
      stopped = true;
      for (const timer of timers.values()) clearTimeout(timer);
      timers.clear();
      unsubscribe();
      globalThis.removeEventListener?.('online', online);
      socket?.close(1000);
      socket = null;
      useSyncState.setState({ status: 'local', realtime: false });
    },
  };
}
