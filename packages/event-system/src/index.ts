/**
 * The typed event model shared by the simulation, the learning engine and the
 * API. The Go backend mirrors `EventEnvelope` and the learning-event payloads;
 * `fixtures/events.json` is decoded by both test suites to keep them in step.
 */
export type UnitKind = 'theory' | 'visualization' | 'lab' | 'challenge';

export interface EventPayloads {
  /** A simulation run began. `source` keeps Simulation apart from Live Capture. */
  'simulation.started': { unitId: string; scenarioId: string; source: 'simulation' | 'live-capture' };
  'packet.sent': { unitId: string; stepIndex: number; from: string; to: string; summary: string };
  'packet.received': { unitId: string; stepIndex: number; from: string; to: string; summary: string };
  'packet.dropped': { unitId: string; stepIndex: number; at: string; summary: string; reason: string };
  /** A theory lesson or a visualization walkthrough was finished. */
  'lesson.completed': { unitId: string; domainId: string; kind: 'theory' | 'visualization'; score?: number };
  /** The learner changed a lab's parameters; the last configuration is kept. */
  'lab.configured': { unitId: string; domainId: string; configuration: Record<string, unknown> };
  'lab.completed': { unitId: string; domainId: string; attempts: number };
  'challenge.completed': { unitId: string; domainId: string; score: number; hintsUsed: number; attempts: number };
  /** A lab run or a challenge attempt did not reach its objective. */
  'scenario.failed': { unitId: string; domainId: string; kind: 'lab' | 'challenge'; reason: string };
  'mission.started': { missionId: string };
  'mission.completed': { missionId: string };
  /** Derived: a unit's stored progress changed (locally or on another device). */
  'progress.updated': { unitId: string; domainId: string; kind: UnitKind; status: 'in_progress' | 'completed'; score?: number };
}

export type EventType = keyof EventPayloads;

export interface EventEnvelope<T extends EventType = EventType> {
  /** UUID, generated where the event happens. The API uses it for idempotency. */
  id: string;
  type: T;
  /** ISO-8601 UTC timestamp. */
  occurredAt: string;
  payload: EventPayloads[T];
}

export type TechverseEvent = { [T in EventType]: EventEnvelope<T> }[EventType];

/** Event types the API persists. Packet-level events stay on the local bus. */
export const LEARNING_EVENT_TYPES = [
  'lesson.completed',
  'lab.configured',
  'lab.completed',
  'challenge.completed',
  'scenario.failed',
  'mission.started',
  'mission.completed',
] as const satisfies readonly EventType[];

export type LearningEventType = (typeof LEARNING_EVENT_TYPES)[number];
export type LearningEvent = { [T in LearningEventType]: EventEnvelope<T> }[LearningEventType];

export function isLearningEvent(event: TechverseEvent): event is LearningEvent {
  return (LEARNING_EVENT_TYPES as readonly string[]).includes(event.type);
}

const UNIT_ID = /^[a-z0-9]+(?:-[a-z0-9]+)*(?:\.[a-z0-9]+(?:-[a-z0-9]+)*){2}$/;
const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** `domain.building.unit`, e.g. `networking.tcp-castle.three-way-handshake`. */
export function isUnitId(value: unknown): value is string {
  return typeof value === 'string' && UNIT_ID.test(value);
}

/**
 * Structural check for data crossing a trust boundary (network, storage).
 * It validates the envelope and the identifiers every learning event carries.
 */
export function parseLearningEvent(value: unknown): LearningEvent | null {
  if (typeof value !== 'object' || value === null) return null;
  const candidate = value as Record<string, unknown>;
  if (typeof candidate.id !== 'string' || !UUID.test(candidate.id)) return null;
  if (typeof candidate.type !== 'string') return null;
  if (!(LEARNING_EVENT_TYPES as readonly string[]).includes(candidate.type)) return null;
  if (typeof candidate.occurredAt !== 'string' || Number.isNaN(Date.parse(candidate.occurredAt))) return null;
  if (typeof candidate.payload !== 'object' || candidate.payload === null) return null;
  const payload = candidate.payload as Record<string, unknown>;
  if (candidate.type === 'mission.started' || candidate.type === 'mission.completed') {
    if (typeof payload.missionId !== 'string' || !SLUG.test(payload.missionId)) return null;
  } else {
    if (!isUnitId(payload.unitId)) return null;
    if (typeof payload.domainId !== 'string' || !SLUG.test(payload.domainId)) return null;
  }
  return candidate as unknown as LearningEvent;
}

export type EventHandler<T extends EventType> = (event: EventEnvelope<T>) => void;
export type AnyEventHandler = (event: TechverseEvent) => void;

export interface EventBus {
  /** Builds the envelope, delivers it to subscribers and returns it. */
  emit<T extends EventType>(type: T, payload: EventPayloads[T]): EventEnvelope<T>;
  /** Delivers an event that already has an envelope (for example from the API). */
  publish(event: TechverseEvent): void;
  on<T extends EventType>(type: T, handler: EventHandler<T>): () => void;
  onAny(handler: AnyEventHandler): () => void;
}

export interface EventBusOptions {
  now?: () => Date;
  createId?: () => string;
}

export function createEventBus(options: EventBusOptions = {}): EventBus {
  const now = options.now ?? (() => new Date());
  const createId = options.createId ?? (() => crypto.randomUUID());
  const typed = new Map<EventType, Set<(event: TechverseEvent) => void>>();
  const any = new Set<AnyEventHandler>();

  function deliver(event: TechverseEvent): void {
    // Copy before iterating so a handler may unsubscribe while being called.
    for (const handler of [...(typed.get(event.type) ?? [])]) handler(event);
    for (const handler of [...any]) handler(event);
  }

  return {
    emit(type, payload) {
      const event = { id: createId(), type, occurredAt: now().toISOString(), payload };
      deliver(event as TechverseEvent);
      return event;
    },
    publish: deliver,
    on(type, handler) {
      const handlers = typed.get(type) ?? new Set();
      typed.set(type, handlers);
      const wrapped = handler as (event: TechverseEvent) => void;
      handlers.add(wrapped);
      return () => handlers.delete(wrapped);
    },
    onAny(handler) {
      any.add(handler);
      return () => any.delete(handler);
    },
  };
}
