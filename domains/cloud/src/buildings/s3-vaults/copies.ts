import { L, type LocalizedText } from '@techverse/i18n';
import type { StatePanel } from '@techverse/lab-engine';

/**
 * What happens to an object after the PUT: whether it is copied to a second
 * bucket, whether the copy can be deleted, and in which order a consumer
 * hears about it.
 *
 *   - a live replication rule copies what arrives after the rule exists; old
 *     objects need a Batch Replication job, objects under SSE-KMS need an
 *     opt-in with a key of the destination Region, delete markers an opt-in;
 *   - deletes that name a version are never replicated;
 *   - Object Lock protects versions, not names: a plain DELETE still adds a
 *     marker, and only compliance mode holds against an administrator;
 *   - event notifications arrive at least once and in any order; `sequencer`
 *     orders the events of one key.
 *
 * The object counts and the delivery order are invented for the exercises.
 */

export const SOURCE_BUCKET = 'orders-invoices-123456789012';
export const COPY_BUCKET = 'orders-invoices-copy-123456789012';
export const COPY_REGION = 'eu-central-1';

// --- Replication ------------------------------------------------------------------------------

export type Backfill = 'none' | 'new-rule' | 'batch';
export type KmsSetup = 'skip' | 'source-key' | 'replica-key';
export type LockMode = 'none' | 'governance' | 'compliance';

export interface Protection {
  backfill: Backfill;
  kms: KmsSetup;
  deleteMarkers: boolean;
  timeControl: boolean;
  lock: LockMode;
  lockDays: number;
}

/** Invoices in the source bucket: from before the rule, and one day of new ones, part of them under SSE-KMS. */
export const INVOICES = { existing: 120_000, daily: 1000, dailyKms: 400 } as const;

export interface CopyState {
  /** Old invoices that reached the copy. */
  existing: number;
  /** New invoices that reached it. */
  plain: number;
  kms: number;
}

export function replicate({ backfill, kms }: Protection): CopyState {
  return {
    // Changing the rule does not touch objects that are already there; a batch job copies with the same rule.
    existing: backfill === 'batch' ? INVOICES.existing : 0,
    plain: INVOICES.daily - INVOICES.dailyKms,
    kms: kms === 'replica-key' ? INVOICES.dailyKms : 0,
  };
}

/** What a GET without a version ID finds in the copy after every object was deleted by name in the source. */
export const visibleAfterMassDelete = (protection: Protection, copy: CopyState) => (protection.deleteMarkers ? 0 : copy.existing + copy.plain + copy.kms);

/** Versions left in the copy after an administrator's credentials were used to delete each version. */
export const survivesAdmin = ({ lock }: Protection) => lock === 'compliance';

// --- Events --------------------------------------------------------------------------------------

export interface ObjectEvent {
  /** Order of arrival at the consumer. */
  arrival: number;
  /** The batch of queue messages it came in. */
  batch: number;
  key: string;
  versionId: string;
  /** Milliseconds after 18:00:00 at which S3 finished the PUT. */
  at: number;
  sequencer: string;
  status: 'paid' | 'shipped' | 'refunded';
}

/** Six notifications for three objects that were each written twice, one of them delivered twice. */
export const EVENTS: ObjectEvent[] = [
  // Both writes in one batch, the later one first.
  { arrival: 1, batch: 1, key: 'orders/1041.json', versionId: 'v2', at: 900, sequencer: '65A1F09C3E77D2', status: 'shipped' },
  { arrival: 2, batch: 1, key: 'orders/1041.json', versionId: 'v1', at: 100, sequencer: '65A1F09B0412AA', status: 'paid' },
  // The later write in an earlier batch, with a shorter sequencer than neighbours of other keys.
  { arrival: 3, batch: 1, key: 'orders/1042.json', versionId: 'v2', at: 1400, sequencer: '65A1F09CFF0B', status: 'refunded' },
  { arrival: 4, batch: 1, key: 'orders/1043.json', versionId: 'v1', at: 300, sequencer: '65A1F09B77C0', status: 'paid' },
  { arrival: 5, batch: 2, key: 'orders/1042.json', versionId: 'v1', at: 700, sequencer: '65A1F09BC2E9', status: 'paid' },
  { arrival: 6, batch: 2, key: 'orders/1043.json', versionId: 'v2', at: 1900, sequencer: '65A1F09E51D4', status: 'shipped' },
  // The first message of 1043, delivered once more.
  { arrival: 7, batch: 3, key: 'orders/1043.json', versionId: 'v1', at: 300, sequencer: '65A1F09B77C0', status: 'paid' },
];

export const KEYS = [...new Set(EVENTS.map((event) => event.key))].sort();

/** The documented comparison: pad the shorter value with zeros on the left, then compare as text. */
export function isNewer(a: string, b: string): boolean {
  const width = Math.max(a.length, b.length);
  return a.padStart(width, '0') > b.padStart(width, '0');
}

export type Consumer = 'last-arrival' | 'sort-batch' | 'dedupe' | 'sequencer';

/** The catalogue after all messages, for four ways to write the consumer. */
export function consume(consumer: Consumer): Map<string, ObjectEvent> {
  const table = new Map<string, ObjectEvent>();
  const seen = new Set<string>();
  const batches = [...new Set(EVENTS.map((event) => event.batch))];
  for (const batch of batches) {
    const messages = EVENTS.filter((event) => event.batch === batch);
    if (consumer === 'sort-batch') messages.sort((a, b) => a.at - b.at);
    for (const event of messages) {
      const id = `${event.key}@${event.versionId}`;
      if (consumer === 'dedupe' && seen.has(id)) continue;
      seen.add(id);
      const stored = table.get(event.key);
      if (consumer === 'sequencer' && stored && !isNewer(event.sequencer, stored.sequencer)) continue;
      table.set(event.key, event);
    }
  }
  return table;
}

/** What the bucket itself holds: the write that S3 finished last. */
export function truth(key: string): ObjectEvent {
  const writes = EVENTS.filter((event) => event.key === key);
  return writes.reduce((last, event) => (event.at > last.at ? event : last));
}

export const staleKeys = (table: Map<string, ObjectEvent>) => KEYS.filter((key) => table.get(key)?.versionId !== truth(key).versionId);

/** Lambda stops a chain after about this many invocations, if the SDK passes the trace header on. */
export const LOOP_STOPS_AFTER = 16;

/** How many times the function runs for one upload. */
export const runsForOneUpload = (writesWhereItListens: boolean) => (writesWhereItListens ? LOOP_STOPS_AFTER : 1);

// --- Panels ---------------------------------------------------------------------------------------

export const eventTime = (at: number) => `2026-12-21T18:00:${(at / 1000).toFixed(3).padStart(6, '0')}Z`;

/** The versions of one object in one bucket, newest first. */
export function versionsPanel(id: string, nodeId: string, title: LocalizedText, rows: [version: string, what: LocalizedText | string][]): StatePanel {
  return { id, nodeId, title, columns: ['VersionId', L('What it is', 'Là gì')], rows: rows.length ? rows : [['-', L('nothing', 'không có gì')]] };
}
