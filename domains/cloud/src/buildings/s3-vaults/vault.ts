import { L, same, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type Label, type Packet, type StatePanel, type StepInput, type Trace, type TraceBuilder, type TraceLink, type TraceNode } from '@techverse/lab-engine';

/**
 * A deterministic model of the parts of Amazon S3 this building teaches,
 * small enough to reason about and close enough to AWS to teach with:
 *
 *   - storage classes with their list price per GB-month, minimum storage
 *     duration, retrieval fee and whether a read needs a restore first;
 *   - a lifecycle rule (one transition, expiration, noncurrent version
 *     expiration, abort of incomplete multipart uploads) applied to a steady
 *     stream of log objects, and the monthly bill it leads to;
 *   - presigned GET URLs, which stop working at their own expiry or when the
 *     credentials that signed them expire, whichever comes first, and which
 *     still need the signer to be allowed to use the object's KMS key.
 *
 * Prices are eu-west-1 list prices for the first 50 TB tier at the time of
 * writing, and lifecycle transition request prices are approximate. Times are
 * fixed, not measured.
 */

export const REGION = 'eu-west-1';
export const ACCOUNT = '123456789012';
export const LOG_BUCKET = `orders-app-logs-${ACCOUNT}`;
export const EXPORT_BUCKET = 'orders-partner-exports';
export const MEDIA_BUCKET = 'orders-media-uploads';
export const ORIGIN = 'https://shop.example.com';
export const KMS_KEY_ID = '0f3c8a2e-6b1d-4e7f-9a25-c4d8e1b3f706';
export const KMS_KEY_ARN = `arn:aws:kms:${REGION}:${ACCOUNT}:key/${KMS_KEY_ID}`;

// --- Storage classes ----------------------------------------------------------------------

export type StorageClass = 'STANDARD' | 'STANDARD_IA' | 'GLACIER_IR' | 'GLACIER' | 'DEEP_ARCHIVE';

export interface ClassInfo {
  id: StorageClass;
  /** USD per GB-month. */
  price: number;
  /** Minimum storage duration in days: leaving earlier is billed as if the object had stayed. */
  minDays: number;
  /** USD per GB read, for the classes that charge retrieval. */
  retrievalPerGB: number;
  /** A GET works directly; otherwise the object must be restored first. */
  instant: boolean;
  /** USD per 1,000 lifecycle transition requests into this class (approximate). */
  transitionPer1000: number;
  /** The earliest `Days` a lifecycle rule may use to transition into this class. */
  minTransitionDays: number;
  /** Per-object overhead, in KB: Glacier Flexible Retrieval and Deep Archive keep 32 KB at their own rate and 8 KB at STANDARD. */
  overheadKB: number;
}

export const CLASSES: Record<StorageClass, ClassInfo> = {
  STANDARD: { id: 'STANDARD', price: 0.023, minDays: 0, retrievalPerGB: 0, instant: true, transitionPer1000: 0, minTransitionDays: 0, overheadKB: 0 },
  STANDARD_IA: { id: 'STANDARD_IA', price: 0.0125, minDays: 30, retrievalPerGB: 0.01, instant: true, transitionPer1000: 0.01, minTransitionDays: 30, overheadKB: 0 },
  GLACIER_IR: { id: 'GLACIER_IR', price: 0.004, minDays: 90, retrievalPerGB: 0.03, instant: true, transitionPer1000: 0.02, minTransitionDays: 0, overheadKB: 0 },
  GLACIER: { id: 'GLACIER', price: 0.0036, minDays: 90, retrievalPerGB: 0, instant: false, transitionPer1000: 0.03, minTransitionDays: 0, overheadKB: 40 },
  DEEP_ARCHIVE: { id: 'DEEP_ARCHIVE', price: 0.00099, minDays: 180, retrievalPerGB: 0, instant: false, transitionPer1000: 0.05, minTransitionDays: 0, overheadKB: 40 },
};

export const CLASS_IDS = Object.keys(CLASSES) as StorageClass[];

// --- Lifecycle ------------------------------------------------------------------------------

/** One lifecycle rule on a versioned bucket. A value of 0 days means the action is not configured. */
export interface LifecycleRule {
  transitionClass?: Exclude<StorageClass, 'STANDARD'>;
  transitionDays: number;
  expirationDays: number;
  noncurrentDays: number;
  abortDays: number;
}

/** The error PutBucketLifecycleConfiguration returns for this rule, or nothing. */
export function lifecycleError(rule: LifecycleRule): string | undefined {
  const target = rule.transitionClass;
  if (!target) return undefined;
  const min = CLASSES[target].minTransitionDays;
  if (rule.transitionDays >= min) return undefined;
  return `An error occurred (InvalidArgument) when calling the PutBucketLifecycleConfiguration operation: 'Days' in Transition action must be greater than or equal to ${min} for storageClass '${target}'`;
}

/** The rule as `aws s3api put-bucket-lifecycle-configuration` takes it, one line per row. */
export function lifecycleJson(rule: LifecycleRule): string[] {
  const actions: string[] = [];
  if (rule.transitionClass) actions.push(`    "Transitions": [{ "Days": ${rule.transitionDays}, "StorageClass": "${rule.transitionClass}" }]`);
  if (rule.expirationDays > 0) actions.push(`    "Expiration": { "Days": ${rule.expirationDays} }`);
  if (rule.noncurrentDays > 0) actions.push(`    "NoncurrentVersionExpiration": { "NoncurrentDays": ${rule.noncurrentDays} }`);
  if (rule.abortDays > 0) actions.push(`    "AbortIncompleteMultipartUpload": { "DaysAfterInitiation": ${rule.abortDays} }`);
  const body = actions.map((line, index) => (index < actions.length - 1 ? `${line},` : line));
  return ['{ "Rules": [{', '    "ID": "logs-retention",', '    "Status": "Enabled",', `    "Filter": { "Prefix": "logs/" }${body.length ? ',' : ''}`, ...body, '}] }'];
}

/**
 * The log bucket's workload. Every day the shipper writes 100 GB in 25,000
 * objects of about 4 MB, re-uploads 10 GB of them under the same keys (each
 * re-upload leaves a noncurrent version behind), and abandons 2 GB of
 * multipart parts when it is restarted mid-upload. Dashboards read the last
 * 7 days heavily; incident reviews read 5 GB a day spread over days 7 to 90.
 */
export const WORKLOAD = {
  gbPerDay: 100,
  objectsPerDay: 25_000,
  overwriteGbPerDay: 10,
  abandonedGbPerDay: 2,
  hotDays: 7,
  hotReadGbPerDay: 100,
  warmUntil: 90,
  warmReadGbPerDay: 5,
  retainDays: 365,
  purgeBy: 400,
  budget: 250,
} as const;

/** Days of overlap between `[start, end)` and the ages present on day `day`, which are `[0, day)`. */
function span(start: number, end: number, day: number): number {
  return Math.max(0, Math.min(end, day) - Math.min(start, day));
}

export interface BillLine {
  id: string;
  label: LocalizedText;
  usd: number;
}

export interface Bill {
  day: number;
  /** GB stored, per class, on that day. */
  stored: Record<StorageClass, number>;
  lines: BillLine[];
  total: number;
}

/** What one configured rule does to a log object over its life. */
export interface LifeOfALog {
  /** Age at which the transition happens, if it ever does. */
  transitionAt?: number;
  /** The class the object spends the rest of its life in. */
  restingClass: StorageClass;
  /** Age at which the current version becomes noncurrent behind a delete marker. */
  expiresAt?: number;
  /** Age at which the data is really gone. */
  purgedAt?: number;
  /** Days spent in the resting class before it is purged, when that is shorter than its minimum duration. */
  earlyDeleteDays: number;
}

const INFINITY = Number.POSITIVE_INFINITY;

export function lifeOfALog(rule: LifecycleRule): LifeOfALog {
  const expiresAt = rule.expirationDays > 0 ? rule.expirationDays : undefined;
  const transitions = rule.transitionClass !== undefined && (expiresAt === undefined || rule.transitionDays < expiresAt);
  const restingClass: StorageClass = transitions && rule.transitionClass ? rule.transitionClass : 'STANDARD';
  const transitionAt = transitions ? rule.transitionDays : undefined;
  const purgedAt = expiresAt !== undefined && rule.noncurrentDays > 0 ? expiresAt + rule.noncurrentDays : undefined;
  const stay = purgedAt === undefined ? INFINITY : purgedAt - (transitionAt ?? 0);
  const earlyDeleteDays = Math.max(0, CLASSES[restingClass].minDays - stay);
  return { ...(transitionAt !== undefined ? { transitionAt } : {}), restingClass, ...(expiresAt !== undefined ? { expiresAt } : {}), ...(purgedAt !== undefined ? { purgedAt } : {}), earlyDeleteDays };
}

const round2 = (usd: number) => Math.round(usd * 100) / 100;
const KB_PER_GB = 1024 * 1024;

/** The monthly bill on day `day`, from the GB stored that day and the month's requests and fees. */
export function monthlyBill(rule: LifecycleRule, day: number): Bill {
  const w = WORKLOAD;
  const life = lifeOfALog(rule);
  const resting = CLASSES[life.restingClass];
  const until = (age: number | undefined) => age ?? INFINITY;
  const restStart = life.transitionAt ?? 0;
  const stored: Record<StorageClass, number> = { STANDARD: 0, STANDARD_IA: 0, GLACIER_IR: 0, GLACIER: 0, DEEP_ARCHIVE: 0 };

  // Current versions: STANDARD until the transition, then the resting class, until expiry;
  // then noncurrent, in the same class, until noncurrent expiration.
  const standardDays = life.transitionAt === undefined ? span(0, until(life.purgedAt), day) : span(0, life.transitionAt, day);
  const restingDays = life.transitionAt === undefined ? 0 : span(restStart, until(life.purgedAt), day);
  stored.STANDARD += w.gbPerDay * standardDays;
  if (life.restingClass !== 'STANDARD') stored[life.restingClass] += w.gbPerDay * restingDays;

  const overheadObjects = resting.overheadKB > 0 ? w.objectsPerDay * restingDays : 0;
  const overheadStandardGB = (overheadObjects * 8) / KB_PER_GB;
  const overheadClassGB = (overheadObjects * 32) / KB_PER_GB;
  stored.STANDARD += overheadStandardGB;
  if (life.restingClass !== 'STANDARD') stored[life.restingClass] += overheadClassGB;

  // Re-uploads leave noncurrent STANDARD versions; abandoned parts are billed as STANDARD.
  const overwriteGB = w.overwriteGbPerDay * span(0, rule.noncurrentDays > 0 ? rule.noncurrentDays : INFINITY, day);
  const partsGB = w.abandonedGbPerDay * span(0, rule.abortDays > 0 ? rule.abortDays : INFINITY, day);
  stored.STANDARD += overwriteGB + partsGB;

  const lines: BillLine[] = [];
  for (const id of CLASS_IDS) {
    if (stored[id] > 0) lines.push({ id: `storage-${id}`, label: L(`Storage, ${id}`, `Lưu trữ, ${id}`), usd: round2(stored[id] * CLASSES[id].price) });
  }
  if (overwriteGB > 0) lines.push({ id: 'of-which-noncurrent', label: L('of which noncurrent re-uploads (STANDARD)', 'trong đó các version noncurrent do tải lại (STANDARD)'), usd: round2(overwriteGB * CLASSES.STANDARD.price) });
  if (partsGB > 0) lines.push({ id: 'of-which-parts', label: L('of which incomplete multipart parts (STANDARD)', 'trong đó part của multipart upload dang dở (STANDARD)'), usd: round2(partsGB * CLASSES.STANDARD.price) });

  if (life.transitionAt !== undefined && day > life.transitionAt) {
    lines.push({ id: 'transitions', label: L('Lifecycle transition requests', 'Request chuyển lớp của lifecycle'), usd: round2(((30 * w.objectsPerDay) / 1000) * resting.transitionPer1000) });
  }
  if (resting.retrievalPerGB > 0 && life.transitionAt !== undefined) {
    const t = life.transitionAt;
    const hotShare = span(t, until(life.expiresAt), w.hotDays) / w.hotDays;
    const warmShare = Math.max(0, Math.min(until(life.expiresAt), w.warmUntil) - Math.max(t, w.hotDays)) / (w.warmUntil - w.hotDays);
    const readGB = 30 * (w.hotReadGbPerDay * hotShare + w.warmReadGbPerDay * warmShare);
    if (readGB > 0) lines.push({ id: 'retrieval', label: L(`Retrieval from ${life.restingClass}`, `Phí truy xuất từ ${life.restingClass}`), usd: round2(readGB * resting.retrievalPerGB) });
  }
  if (life.earlyDeleteDays > 0 && life.purgedAt !== undefined && day > life.purgedAt) {
    lines.push({ id: 'early-delete', label: L(`Minimum-duration charge, ${life.restingClass}`, `Phí thời gian lưu tối thiểu, ${life.restingClass}`), usd: round2(w.gbPerDay * life.earlyDeleteDays * resting.price) });
  }
  const total = round2(lines.filter((line) => !line.id.startsWith('of-which')).reduce((sum, line) => sum + line.usd, 0));
  return { day, stored, lines, total };
}

/** Whether logs up to `warmUntil` days old can be read with a plain GET. */
export function fastReads(rule: LifecycleRule): boolean {
  const life = lifeOfALog(rule);
  return CLASSES[life.restingClass].instant || (life.transitionAt ?? 0) >= WORKLOAD.warmUntil;
}

export const usd = (amount: number) => `$${amount.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
export const gb = (amount: number) => `${Math.round(amount).toLocaleString('en-US')} GB`;

// --- Presigned URLs -------------------------------------------------------------------------

/** SigV4 query-string authentication allows at most seven days. */
export const MAX_PRESIGN_SECONDS = 604_800;

export interface Signer {
  /** `ASIA…` for temporary credentials, `AKIA…` for an IAM user's access key. */
  accessKeyId: string;
  /** When the signing credentials expire, in seconds on the scenario clock; undefined for long-term keys. */
  expiresAt?: number;
  /** Whether the key policy of the object's KMS key lets this principal decrypt. */
  kmsDecrypt: boolean;
  /** The principal, for error messages. */
  arn: string;
}

export interface PresignedUrl {
  signer: Signer;
  signedAt: number;
  expiresIn: number;
}

export type GetResult =
  | { status: 200; code: 'OK' }
  | { status: 400; code: 'AuthorizationQueryParametersError' }
  | { status: 400; code: 'ExpiredToken' }
  | { status: 403; code: 'AccessDenied'; reason: 'expired' | 'kms' };

/** What S3 answers to a GET on a presigned URL at time `now` (seconds on the scenario clock). */
export function getPresigned(url: PresignedUrl, now: number): GetResult {
  if (url.expiresIn > MAX_PRESIGN_SECONDS) return { status: 400, code: 'AuthorizationQueryParametersError' };
  if (now > url.signedAt + url.expiresIn) return { status: 403, code: 'AccessDenied', reason: 'expired' };
  if (url.signer.expiresAt !== undefined && now >= url.signer.expiresAt) return { status: 400, code: 'ExpiredToken' };
  if (!url.signer.kmsDecrypt) return { status: 403, code: 'AccessDenied', reason: 'kms' };
  return { status: 200, code: 'OK' };
}

/** The scenario clock starts at 2026-12-21T00:00:00Z. */
export function clock(seconds: number): string {
  const day = 21 + Math.floor(seconds / 86_400);
  const rest = seconds % 86_400;
  const pad = (n: number) => String(n).padStart(2, '0');
  return `2026-12-${pad(day)}T${pad(Math.floor(rest / 3600))}:${pad(Math.floor(rest / 60) % 60)}:${pad(rest % 60)}Z`;
}

/** The same instant in the `X-Amz-Date` format. */
export const amzDate = (seconds: number) => clock(seconds).replace(/[-:]/g, '');

const REQUEST_ID = 'R7XQ2M9KD4B1HZ6C';
const HOST_ID = 'q3Vt7nY0bJ2mX8kR5wP1sL9dF6hA4cE0uG3iO7zK2xN5vB8yM1tQ6rS9wU4eI7aD';

/** The XML body S3 returns for a failed GET, one line per element as curl prints it after `xmllint --format`. */
export function errorXml(result: GetResult, url: PresignedUrl, now: number): string[] {
  const open = ['<?xml version="1.0" encoding="UTF-8"?>', '<Error>'];
  const close = [`  <RequestId>${REQUEST_ID}</RequestId>`, `  <HostId>${HOST_ID}</HostId>`, '</Error>'];
  switch (result.code) {
    case 'OK':
      return [];
    case 'AuthorizationQueryParametersError':
      return [...open, '  <Code>AuthorizationQueryParametersError</Code>', `  <Message>X-Amz-Expires must be less than a week (in seconds) that is ${MAX_PRESIGN_SECONDS}</Message>`, ...close];
    case 'ExpiredToken':
      return [...open, '  <Code>ExpiredToken</Code>', '  <Message>The provided token has expired.</Message>', '  <Token-0>IQoJb3JpZ2luX2VjEJr//////////wEaCWV1LXdlc3QtMSJHMEUCIQD…</Token-0>', ...close];
    case 'AccessDenied':
      if (result.reason === 'expired') {
        return [...open, '  <Code>AccessDenied</Code>', '  <Message>Request has expired</Message>', `  <X-Amz-Expires>${url.expiresIn}</X-Amz-Expires>`, `  <Expires>${clock(url.signedAt + url.expiresIn)}</Expires>`, `  <ServerTime>${clock(now)}</ServerTime>`, ...close];
      }
      return [
        ...open,
        '  <Code>AccessDenied</Code>',
        `  <Message>User: ${url.signer.arn} is not authorized to perform: kms:Decrypt on the resource associated with this ciphertext because the resource does not exist in this Region, no resource-based policies allow access, or a resource-based policy explicitly denies access</Message>`,
        ...close,
      ];
  }
}

// --- Traces -------------------------------------------------------------------------------

export type NodeId = 'browser' | 'partner' | 'shipper' | 'app' | 'job' | 'sts' | 's3' | 'kms' | 'lifecycle' | 'billing';

const LANES: NodeId[] = ['browser', 'partner', 'shipper', 'app', 'job', 'sts', 's3', 'kms', 'lifecycle', 'billing'];

export interface VaultStage {
  t: TraceBuilder;
  hop(from: NodeId, to: NodeId, step: StepInput): void;
  local(node: NodeId, step: StepInput): void;
}

export interface VaultInit {
  id: string;
  title: LocalizedText;
  nodes: NodeId[];
  bucket: string;
  /** Captions that differ per trace, e.g. the app's role or the KMS key's alias. */
  captions?: Partial<Record<NodeId, string>>;
  labels?: Partial<Record<NodeId, LocalizedText>>;
}

export function vaultStage(init: VaultInit): VaultStage {
  const present = new Set(init.nodes);
  const caption = (id: NodeId, fallback: Label): Label => init.captions?.[id] ?? fallback;
  const all: Record<NodeId, TraceNode> = {
    browser: { id: 'browser', kind: 'client', label: L('Browser', 'Trình duyệt'), caption: caption('browser', ORIGIN), position: { x: 0, y: 40 } },
    partner: { id: 'partner', kind: 'user', label: L('Partner', 'Đối tác'), caption: caption('partner', 'ops@acme-logistics.example'), position: { x: 0, y: 260 } },
    shipper: { id: 'shipper', kind: 'process', label: L('Log shipper', 'Log shipper'), caption: caption('shipper', 'fluent-bit · orders-app'), position: { x: 0, y: 140 } },
    app: { id: 'app', kind: 'server', label: init.labels?.app ?? L('orders-app API', 'API orders-app'), caption: caption('app', 'api.shop.example.com'), position: { x: 300, y: 40 } },
    job: { id: 'job', kind: 'process', label: L('Export job', 'Job export'), caption: caption('job', 'role exports-job'), position: { x: 300, y: 260 } },
    sts: { id: 'sts', kind: 'service', label: same('AWS STS'), caption: `sts.${REGION}.amazonaws.com`, position: { x: 300, y: 400 } },
    s3: { id: 's3', kind: 'storage', label: same('Amazon S3'), caption: `${init.bucket}.s3.${REGION}.amazonaws.com`, position: { x: 620, y: 140 } },
    kms: { id: 'kms', kind: 'service', label: same('AWS KMS'), caption: caption('kms', 'alias/orders-exports'), position: { x: 900, y: 260 } },
    lifecycle: { id: 'lifecycle', kind: 'service', label: L('S3 Lifecycle', 'S3 Lifecycle'), caption: caption('lifecycle', L('runs once a day, asynchronously', 'chạy mỗi ngày một lần, bất đồng bộ')), position: { x: 900, y: 40 } },
    billing: { id: 'billing', kind: 'service', label: L('Billing', 'Billing'), caption: caption('billing', 'Cost and Usage Report'), position: { x: 900, y: 140 } },
  };
  const candidates: TraceLink[] = [
    { id: 'browser-app', a: 'browser', b: 'app', label: 'HTTPS' },
    { id: 'browser-s3', a: 'browser', b: 's3', label: 'HTTPS, presigned' },
    { id: 'partner-app', a: 'partner', b: 'app', label: 'HTTPS' },
    { id: 'partner-s3', a: 'partner', b: 's3', label: 'HTTPS, presigned' },
    { id: 'job-partner', a: 'job', b: 'partner', label: 'email', logical: true },
    { id: 'shipper-s3', a: 'shipper', b: 's3', label: 'S3 API' },
    { id: 'app-s3', a: 'app', b: 's3', label: 'S3 API' },
    { id: 'job-s3', a: 'job', b: 's3', label: 'S3 API' },
    { id: 'job-sts', a: 'job', b: 'sts', label: 'AssumeRole' },
    { id: 's3-kms', a: 's3', b: 'kms', label: 'GenerateDataKey / Decrypt', logical: true },
    { id: 'lifecycle-s3', a: 'lifecycle', b: 's3', label: L('lifecycle actions', 'action của lifecycle'), logical: true },
    { id: 's3-billing', a: 's3', b: 'billing', label: L('usage', 'lượng sử dụng'), logical: true },
  ];
  const lanes = LANES.filter((id) => present.has(id));
  const t = traceBuilder({
    id: init.id,
    title: init.title,
    nodes: lanes.map((id) => all[id]),
    links: candidates.filter((link) => present.has(link.a as NodeId) && present.has(link.b as NodeId)),
    lanes,
  });
  return {
    t,
    hop: (from, to, step) => void t.hop(from, to, step),
    local: (node, step) => void t.local(node, step),
  };
}

/** What a command printed, one row per line. */
export function terminalPanel(id: string, nodeId: NodeId, command: string, lines: string[]): StatePanel {
  return { id, nodeId, title: L('Terminal', 'Terminal'), columns: [`$ ${command}`], rows: (lines.length ? lines : ['(no output)']).map((line) => [line]) };
}

/** An HTTP request or response as it crosses the wire. */
export function httpPacket(id: string, summary: string, headers: { name: string; value: string; note?: LocalizedText }[]): Packet {
  return { id, summary, tone: 'http', layers: [{ name: 'HTTP', summary, fields: headers }] };
}

export function finish(stage: VaultStage, outcome: Trace['outcome'], facts?: Trace['facts']): Trace {
  return stage.t.build(outcome, facts);
}
