import { useSyncExternalStore } from 'react';
import { create } from 'zustand';
import { createJSONStorage, persist, type StateStorage } from 'zustand/middleware';
import type { UnitKind } from '@techverse/domain-contracts';
import type { LearningEvent } from '@techverse/event-system';
import { DEFAULT_LOCALE, type Locale } from '@techverse/i18n';
import type { LabConfig } from '@techverse/lab-engine';

/**
 * The learner's progress. This store, persisted in the browser, is the working
 * copy: the app is fully usable with no server. When the API is reachable the
 * sync client replays `outbox` to it and merges what other devices recorded.
 *
 * Every rule below is commutative and monotonic (completed stays completed,
 * the best score wins), so replays and merges in any order converge. The Go
 * projections in `apps/api/internal/progress` follow the same rules.
 */
export type UnitStatus = 'in_progress' | 'completed';

export interface UnitProgress {
  domainId: string;
  kind: UnitKind;
  status: UnitStatus;
  /** Best score so far, 0–100, where the unit is scored. */
  score?: number;
  attempts: number;
  updatedAt: string;
  completedAt?: string;
}

export interface MissionProgress {
  startedAt: string;
  completedAt?: string;
}

export interface Preferences {
  locale: Locale;
  /** `system` follows the operating system's reduced-motion setting. */
  reducedMotion: 'system' | 'on' | 'off';
}

export interface ProgressData {
  units: Record<string, UnitProgress>;
  labConfigs: Record<string, LabConfig>;
  missions: Record<string, MissionProgress>;
  activeMissionId: string | null;
  preferences: Preferences;
  /** True once the learner has picked a language; until then the browser's is used. */
  localeChosen: boolean;
  /** Learning events not yet acknowledged by the API. */
  outbox: LearningEvent[];
  /** The most recent learning events, newest first, for the logbook. */
  history: LearningEvent[];
  /** Anonymous device profile issued by the API. */
  profile: { id: string; token: string } | null;
}

/** What the API returns from `GET /me/progress`. */
export interface ProgressSnapshot {
  units: Record<string, UnitProgress>;
  labConfigs: Record<string, LabConfig>;
  missions: Record<string, MissionProgress>;
}

export interface ProgressActions {
  record(event: LearningEvent): void;
  /** Queues events for the API without applying them: they describe progress the store already holds. */
  enqueue(events: readonly LearningEvent[]): void;
  acknowledge(eventIds: readonly string[]): void;
  /** Applies preferences another session saved. Does nothing when they match the current ones. */
  applyRemotePreferences(preferences: Preferences): void;
  mergeSnapshot(snapshot: ProgressSnapshot): void;
  setLocale(locale: Locale): void;
  setReducedMotion(value: Preferences['reducedMotion']): void;
  setActiveMission(missionId: string | null): void;
  setProfile(profile: ProgressData['profile']): void;
  resetProgress(): void;
}

export const HISTORY_LIMIT = 60;
/** From this many unsent events on, those that can be spared make room for new ones. */
export const OUTBOX_LIMIT = 500;

/**
 * Keeps the outbox from growing without limit, but never at the cost of
 * progress. Only two kinds of event can be spared, oldest first: a failed
 * attempt, which just raises a counter, and a lab configuration that a later
 * one replaces. Completions and missions are always kept, even above the
 * limit; they are recorded only when something new was achieved, so they stay few.
 */
export function trimOutbox(events: readonly LearningEvent[], limit = OUTBOX_LIMIT): LearningEvent[] {
  let excess = events.length - limit;
  if (excess <= 0) return [...events];
  const lastConfiguration = new Map<string, string>();
  for (const event of events) if (event.type === 'lab.configured') lastConfiguration.set(event.payload.unitId, event.id);
  return events.filter((event) => {
    if (excess <= 0) return true;
    const spare = event.type === 'scenario.failed' || (event.type === 'lab.configured' && lastConfiguration.get(event.payload.unitId) !== event.id);
    if (spare) excess -= 1;
    return !spare;
  });
}

export const emptyProgress: ProgressData = {
  units: {},
  labConfigs: {},
  missions: {},
  activeMissionId: null,
  preferences: { locale: DEFAULT_LOCALE, reducedMotion: 'system' },
  localeChosen: false,
  outbox: [],
  history: [],
  profile: null,
};

const earliest = (a: string | undefined, b: string | undefined) => (a && b ? (a < b ? a : b) : (a ?? b));
const latest = (a: string, b: string) => (a > b ? a : b);
const best = (a: number | undefined, b: number | undefined) => (a === undefined ? b : b === undefined ? a : Math.max(a, b));

/** Combines two records of the same unit; the order of the arguments never matters. */
export function mergeUnit(a: UnitProgress | undefined, b: UnitProgress): UnitProgress {
  if (!a) return b;
  const completed = a.status === 'completed' || b.status === 'completed';
  const score = best(a.score, b.score);
  const completedAt = earliest(a.completedAt, b.completedAt);
  return {
    domainId: a.domainId,
    kind: a.kind,
    status: completed ? 'completed' : 'in_progress',
    attempts: Math.max(a.attempts, b.attempts),
    updatedAt: latest(a.updatedAt, b.updatedAt),
    ...(score !== undefined ? { score } : {}),
    ...(completedAt ? { completedAt } : {}),
  };
}

export function mergeMission(a: MissionProgress | undefined, b: MissionProgress): MissionProgress {
  if (!a) return b;
  const completedAt = earliest(a.completedAt, b.completedAt);
  return { startedAt: earliest(a.startedAt, b.startedAt) ?? b.startedAt, ...(completedAt ? { completedAt } : {}) };
}

type Projection = Pick<ProgressData, 'units' | 'labConfigs' | 'missions'>;

/** Applies one learning event to the projections. Pure. */
export function applyEvent<T extends Projection>(data: T, event: LearningEvent): T {
  const at = event.occurredAt;
  const touch = (unitId: string, next: UnitProgress): T => ({ ...data, units: { ...data.units, [unitId]: mergeUnit(data.units[unitId], next) } });
  switch (event.type) {
    case 'lesson.completed': {
      const { unitId, domainId, kind, score } = event.payload;
      return touch(unitId, { domainId, kind, status: 'completed', attempts: 1, updatedAt: at, completedAt: at, ...(score !== undefined ? { score } : {}) });
    }
    case 'lab.completed': {
      const { unitId, domainId, attempts } = event.payload;
      return touch(unitId, { domainId, kind: 'lab', status: 'completed', attempts, updatedAt: at, completedAt: at });
    }
    case 'challenge.completed': {
      const { unitId, domainId, attempts, score } = event.payload;
      return touch(unitId, { domainId, kind: 'challenge', status: 'completed', attempts, score, updatedAt: at, completedAt: at });
    }
    case 'scenario.failed': {
      const { unitId, domainId, kind } = event.payload;
      const attempts = (data.units[unitId]?.attempts ?? 0) + 1;
      return touch(unitId, { domainId, kind, status: 'in_progress', attempts, updatedAt: at });
    }
    case 'lab.configured': {
      const { unitId, domainId, configuration } = event.payload;
      const next = touch(unitId, { domainId, kind: 'lab', status: 'in_progress', attempts: 0, updatedAt: at });
      return { ...next, labConfigs: { ...next.labConfigs, [unitId]: configuration as LabConfig } };
    }
    case 'mission.started':
      return { ...data, missions: { ...data.missions, [event.payload.missionId]: mergeMission(data.missions[event.payload.missionId], { startedAt: at }) } };
    case 'mission.completed':
      return {
        ...data,
        missions: { ...data.missions, [event.payload.missionId]: mergeMission(data.missions[event.payload.missionId], { startedAt: at, completedAt: at }) },
      };
  }
}

/** Folds a server snapshot into local progress. */
export function mergeSnapshot<T extends Projection>(data: T, snapshot: ProgressSnapshot): T {
  const units = { ...data.units };
  for (const [id, unit] of Object.entries(snapshot.units)) units[id] = mergeUnit(units[id], unit);
  const missions = { ...data.missions };
  for (const [id, mission] of Object.entries(snapshot.missions)) missions[id] = mergeMission(missions[id], mission);
  // A lab configuration is "last write wins": keep the local one if the learner has one.
  return { ...data, units, missions, labConfigs: { ...snapshot.labConfigs, ...data.labConfigs } };
}

/** `localStorage` in the browser; a throwaway map where there is none (tests, SSR). */
function browserStorage(): StateStorage {
  if (typeof localStorage !== 'undefined') return localStorage;
  const memory = new Map<string, string>();
  return {
    getItem: (key) => memory.get(key) ?? null,
    setItem: (key, value) => void memory.set(key, value),
    removeItem: (key) => void memory.delete(key),
  };
}

const REDUCED_MOTION = '(prefers-reduced-motion: reduce)';
const hasMedia = () => typeof window !== 'undefined' && typeof window.matchMedia === 'function';
const systemReducedMotion = () => hasMedia() && window.matchMedia(REDUCED_MOTION).matches;

function watchSystemReducedMotion(onChange: () => void): () => void {
  if (!hasMedia()) return () => undefined;
  const media = window.matchMedia(REDUCED_MOTION);
  media.addEventListener('change', onChange);
  return () => media.removeEventListener('change', onChange);
}

/** The learner's explicit choice wins; `system` defers to the operating system. */
export function resolveReducedMotion(preference: Preferences['reducedMotion'], system: boolean): boolean {
  return preference === 'system' ? system : preference === 'on';
}

/** True when movement should be cut back: loops off, camera moves immediate, packets step. */
export function useReducedMotionPreference(): boolean {
  const preference = useProgress((state) => state.preferences.reducedMotion);
  const system = useSyncExternalStore(watchSystemReducedMotion, systemReducedMotion, () => false);
  return resolveReducedMotion(preference, system);
}

export const STORAGE_KEY = 'techverse:v1';

export const useProgress = create<ProgressData & ProgressActions>()(
  persist(
    (set) => ({
      ...emptyProgress,
      record: (event) =>
        set((state) => ({
          ...applyEvent(state, event),
          outbox: trimOutbox([...state.outbox, event]),
          history: [event, ...state.history].slice(0, HISTORY_LIMIT),
        })),
      enqueue: (events) => {
        if (events.length > 0) set((state) => ({ outbox: trimOutbox([...events, ...state.outbox]) }));
      },
      applyRemotePreferences: (preferences) =>
        set((state) =>
          state.preferences.locale === preferences.locale && state.preferences.reducedMotion === preferences.reducedMotion
            ? state
            : // A language saved by another session was chosen there, so stop following the browser here.
              { preferences: { locale: preferences.locale, reducedMotion: preferences.reducedMotion }, localeChosen: true },
        ),
      acknowledge: (eventIds) => {
        const done = new Set(eventIds);
        set((state) => ({ outbox: state.outbox.filter((event) => !done.has(event.id)) }));
      },
      mergeSnapshot: (snapshot) => set((state) => mergeSnapshot(state, snapshot)),
      setLocale: (locale) => set((state) => ({ preferences: { ...state.preferences, locale }, localeChosen: true })),
      setReducedMotion: (reducedMotion) => set((state) => ({ preferences: { ...state.preferences, reducedMotion } })),
      setActiveMission: (activeMissionId) => set({ activeMissionId }),
      setProfile: (profile) => set({ profile }),
      resetProgress: () => set({ units: {}, labConfigs: {}, missions: {}, activeMissionId: null, outbox: [], history: [] }),
    }),
    {
      name: STORAGE_KEY,
      version: 1,
      storage: createJSONStorage(browserStorage),
      partialize: ({ units, labConfigs, missions, activeMissionId, preferences, localeChosen, outbox, history, profile }) => ({
        units,
        labConfigs,
        missions,
        activeMissionId,
        preferences,
        localeChosen,
        outbox,
        history,
        profile,
      }),
    },
  ),
);
