import { L, same, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type Label, type StatePanel, type StepInput, type Trace, type TraceBuilder, type TraceLink, type TraceNode } from '@techverse/lab-engine';
import { ACCOUNT, clock, REGION, terminalPanel } from '../s3-vaults/vault';

/**
 * A deterministic model of the parts of Amazon RDS this building teaches:
 *
 *   - a Multi-AZ failover on one fixed timeline, and what a Java worker with a
 *     connection pool goes through meanwhile: read timeouts, the JVM's DNS
 *     cache, connection attempts, or RDS Proxy instead of all three;
 *   - the point-in-time restore window of automated backups;
 *   - `max_connections`: its default from instance memory, a parameter group
 *     whose static parameters wait for a reboot, and pools filling the slots.
 *
 * The failover times are fixed and plausible, not measured: AWS documents
 * 60 to 120 seconds as typical, longer when recovery has a lot to replay.
 */

export { ACCOUNT, clock, REGION };

export const DB_ID = 'orders-db';
export const REPLICA_ID = 'orders-db-ro';
export const RESTORED_ID = 'orders-db-pitr';
export const PARAMETER_GROUP = 'orders-pg17';
export const SUBNET_GROUP = 'orders-db-subnets';
export const DB_SECURITY_GROUP = 'sg-0c7e19a4d2b6f8035';
export const INSTANCE_CLASS = 'db.m7g.large';
export const IP = { primary: '10.0.21.37', standby: '10.0.22.58', replica: '10.0.22.91', restored: '10.0.21.114' } as const;

export const endpointOf = (id: string) => `${id}.cx7k2m9qwert.${REGION}.rds.amazonaws.com`;
export const PROXY_ENDPOINT = `orders-proxy.proxy-cx7k2m9qwert.${REGION}.rds.amazonaws.com`;

/** A timestamp as the AWS CLI v2 prints it. */
export const cliTime = (seconds: number) => clock(seconds).replace('Z', '+00:00');

// --- Failover -----------------------------------------------------------------------------

/** Seconds after the primary's host disappears. */
export const FAILOVER = {
  started: 20,
  /** The standby has finished crash recovery and accepts connections. */
  ready: 65,
  dnsChanged: 70,
  completed: 85,
  /** TTL of the endpoint's DNS record. */
  recordTtl: 5,
} as const;

/** What people do when nothing recovers by itself, in seconds after the failure. */
export const RUNBOOK = { paged: 300, decided: 600, promoted: 1080, restarted: 1200, repointed: 1500 } as const;

/** RDS Proxy: when it drops clients that were mid-statement, and when queued requests reach the new primary. */
export const PROXY = { dropsAt: 10, servesAt: 66, borrowTimeout: 120 } as const;

/**
 * The worker: ten threads, one pooled connection each. When the host vanishes,
 * seven inserts have not committed and three have, but their reply is lost.
 */
export const WORKER = { ratePerSecond: 20, pool: 10, uncommitted: 7, lostReply: 3, connectTimeout: 10, retryPause: 1 } as const;

export const REPLICA_LAG_SECONDS = 2;
/** The nightly settlement statement runs this long without sending a byte back. */
export const SETTLEMENT_SECONDS = 12;
export const RECOVERY_TARGET = 120;

export type Deployment = 'replica' | 'multi-az';
export type Connect = 'endpoint' | 'proxy';
export type Delivery = 'delete-first' | 'redeliver' | 'idempotent';

export interface Plan {
  deployment: Deployment;
  connect: Connect;
  /** `networkaddress.cache.ttl`, in seconds; -1 caches for ever. */
  jvmTtl: number;
  /** pgjdbc `socketTimeout`, in seconds; 0 waits for ever. */
  socketTimeout: number;
  delivery: Delivery;
}

export interface Attempt {
  at: number;
  /** The address came from the JVM's cache rather than from a fresh lookup. */
  cached: boolean;
  ok: boolean;
}

export interface Recovery {
  /** When a thread first notices that its connection is dead; undefined when nothing ever tells it. */
  errorAt?: number;
  attempts: Attempt[];
  /** When the worker writes again. */
  resumedAt: number;
  /** What a person had to do. */
  manual: 'none' | 'restart' | 'promote';
  /** Orders the database had acknowledged that no longer exist. */
  lostCommitted: number;
  /** In-flight orders written twice, and in-flight orders written nowhere. */
  duplicates: number;
  dropped: number;
  settlementKilled: boolean;
}

/** The address a fresh lookup returns `at` seconds after the failure. */
export const resolvesToStandby = (at: number) => at >= FAILOVER.dnsChanged + FAILOVER.recordTtl;

function reconnect(plan: Plan, from: number): Attempt[] {
  const attempts: Attempt[] = [];
  let cachedUntil = -1;
  let standby = false;
  for (let at = from; at < RUNBOOK.restarted; at += WORKER.connectTimeout + WORKER.retryPause) {
    const cached = at < cachedUntil;
    if (!cached) {
      standby = resolvesToStandby(at);
      cachedUntil = at + plan.jvmTtl;
    }
    attempts.push({ at, cached, ok: standby });
    if (standby) break;
  }
  return attempts;
}

/** Through the proxy a request waits for the new primary; only the client's own read timeout interrupts it. */
function queueAtProxy(plan: Plan, from: number): Attempt[] {
  const patience = plan.socketTimeout > 0 ? plan.socketTimeout : PROXY.borrowTimeout;
  const attempts: Attempt[] = [];
  let at = from;
  while (at + patience < PROXY.servesAt) {
    attempts.push({ at, cached: false, ok: false });
    at += patience + WORKER.retryPause;
  }
  return [...attempts, { at, cached: false, ok: true }];
}

export function survive(plan: Plan): Recovery {
  const settlementKilled = plan.socketTimeout > 0 && plan.socketTimeout <= SETTLEMENT_SECONDS;
  const timeout = plan.socketTimeout > 0 ? plan.socketTimeout : undefined;
  const errorAt = plan.connect === 'proxy' ? Math.min(PROXY.dropsAt, timeout ?? PROXY.dropsAt) : timeout;
  const noticed = errorAt === undefined ? {} : { errorAt };

  if (plan.deployment === 'replica') {
    return {
      ...noticed,
      attempts: [],
      resumedAt: RUNBOOK.repointed,
      manual: 'promote',
      lostCommitted: REPLICA_LAG_SECONDS * WORKER.ratePerSecond,
      // The three unacknowledged commits never reached the replica either, so redelivery cannot duplicate them.
      duplicates: 0,
      dropped: plan.delivery === 'delete-first' ? WORKER.pool : 0,
      settlementKilled,
    };
  }

  const data = {
    lostCommitted: 0,
    duplicates: plan.delivery === 'redeliver' ? WORKER.lostReply : 0,
    dropped: plan.delivery === 'delete-first' ? WORKER.uncommitted : 0,
    settlementKilled,
  };
  if (plan.connect === 'proxy') {
    const attempts = queueAtProxy(plan, (errorAt ?? PROXY.dropsAt) + WORKER.retryPause);
    return { ...noticed, attempts, resumedAt: Math.max(PROXY.servesAt, attempts[attempts.length - 1]?.at ?? 0), manual: 'none', ...data };
  }
  if (errorAt === undefined || plan.jvmTtl < 0) {
    return { ...noticed, attempts: [], resumedAt: RUNBOOK.restarted, manual: 'restart', ...data };
  }
  const attempts = reconnect(plan, errorAt);
  const last = attempts[attempts.length - 1];
  return last?.ok ? { ...noticed, attempts, resumedAt: last.at, manual: 'none', ...data } : { ...noticed, attempts, resumedAt: RUNBOOK.restarted, manual: 'restart', ...data };
}

// --- Backups ------------------------------------------------------------------------------

export const LOG_UPLOAD_SECONDS = 300;

/** The restorable window: transaction logs reach S3 every five minutes. */
export function restoreWindow(now: number, retentionDays: number): { earliest: number; latest: number } | undefined {
  if (retentionDays === 0) return undefined;
  return { earliest: now - retentionDays * 86_400, latest: Math.floor(now / LOG_UPLOAD_SECONDS) * LOG_UPLOAD_SECONDS };
}

export function restorable(target: number, now: number, retentionDays: number): boolean {
  const window = restoreWindow(now, retentionDays);
  return window !== undefined && target >= window.earliest && target <= window.latest;
}

// --- Parameters and connections -----------------------------------------------------------

/**
 * `DBInstanceClassMemory` for an 8 GiB class. It is less than 8 GiB because the
 * OS and the RDS processes take their share; this value reproduces the example
 * in the RDS User Guide (about 630 connections for MySQL instead of 683).
 */
export const CLASS_MEMORY_8_GIB = 7_927_214_400;

/** The RDS for PostgreSQL default: LEAST({DBInstanceClassMemory/9531392}, 5000). */
export const defaultMaxConnections = (classMemory: number) => Math.min(Math.floor(classMemory / 9_531_392), 5000);

/** Slots an ordinary role cannot use: superuser_reserved_connections and the RDS reserves. */
export const RESERVED_SLOTS = 9;

export interface StaticParameter {
  /** What the parameter group says. */
  saved: number;
  /** What the engine read when it last started. */
  running: number;
}

export type ApplyMethod = 'immediate' | 'pending-reboot';

export const applyStatus = (parameter: StaticParameter) => (parameter.saved === parameter.running ? 'in-sync' : 'pending-reboot');

/** `modify-db-parameter-group` on a static parameter. */
export function modifyStatic(parameter: StaticParameter, value: number, method: ApplyMethod): { parameter: StaticParameter; error?: string } {
  if (method === 'immediate') {
    return { parameter, error: 'An error occurred (InvalidParameterCombination) when calling the ModifyDBParameterGroup operation: cannot use immediate apply method for static parameter' };
  }
  return { parameter: { ...parameter, saved: value } };
}

/** A reboot is the only thing that makes the engine read a static parameter again. */
export const reboot = (parameter: StaticParameter): StaticParameter => ({ ...parameter, running: parameter.saved });

/** Pods open their pools in the order they started, until the slots run out. */
export function fillPools(pods: number, pool: number, maxConnections: number): { granted: number[]; refused: number } {
  let free = maxConnections - RESERVED_SLOTS;
  const granted = Array.from({ length: pods }, () => {
    const take = Math.max(0, Math.min(pool, free));
    free -= take;
    return take;
  });
  return { granted, refused: pods * pool - granted.reduce((sum, count) => sum + count, 0) };
}

// --- Traces -------------------------------------------------------------------------------

export type NodeId = 'operator' | 'queue' | 'app' | 'app-new' | 'dns' | 'proxy' | 'primary' | 'standby' | 'replica' | 'restored' | 'rds' | 'backups';

const LANES: NodeId[] = ['operator', 'queue', 'app', 'app-new', 'dns', 'proxy', 'primary', 'standby', 'replica', 'restored', 'rds', 'backups'];

export interface ReservoirStage {
  t: TraceBuilder;
  hop(from: NodeId, to: NodeId, step: StepInput): void;
  local(node: NodeId, step: StepInput): void;
  /** Makes the present moment second 0 for `at`. */
  mark(): void;
  /** The next step starts this many seconds after the mark, or at once if that has passed. */
  at(seconds: number): void;
}

export interface ReservoirInit {
  id: string;
  title: LocalizedText;
  nodes: NodeId[];
  labels?: Partial<Record<NodeId, LocalizedText>>;
  captions?: Partial<Record<NodeId, string>>;
}

const MANAGES = L('manages', 'quản lý');

export function reservoirStage(init: ReservoirInit): ReservoirStage {
  const present = new Set(init.nodes);
  const node = (id: NodeId, kind: TraceNode['kind'], label: LocalizedText, caption: Label, x: number, y: number): TraceNode => ({ id, kind, label: init.labels?.[id] ?? label, caption: init.captions?.[id] ?? caption, position: { x, y } });
  const all: Record<NodeId, TraceNode> = {
    operator: node('operator', 'user', L('On-call engineer', 'Kỹ sư trực'), 'aws rds · psql', 0, 380),
    queue: node('queue', 'queue', same('Amazon SQS'), 'orders-incoming', 0, 140),
    app: node('app', 'server', same('orders-app'), 'pgjdbc · 10.0.11.20', 280, 140),
    'app-new': node('app-new', 'server', L('New pods', 'Các pod mới'), 'orders-app', 280, 280),
    dns: node('dns', 'dns', L('VPC DNS resolver', 'DNS resolver của VPC'), '10.0.0.2', 540, 20),
    proxy: node('proxy', 'loadbalancer', same('RDS Proxy'), 'orders-proxy', 540, 140),
    primary: node('primary', 'database', L('Primary, eu-west-1a', 'Primary, eu-west-1a'), `${DB_ID} · ${IP.primary}`, 820, 80),
    standby: node('standby', 'database', L('Standby, eu-west-1b', 'Standby, eu-west-1b'), IP.standby, 820, 240),
    replica: node('replica', 'database', L('Read replica, eu-west-1b', 'Read replica, eu-west-1b'), `${REPLICA_ID} · ${IP.replica}`, 820, 240),
    restored: node('restored', 'database', L('Restored instance', 'Instance khôi phục'), `${RESTORED_ID} · ${IP.restored}`, 820, 240),
    rds: node('rds', 'service', L('RDS control plane', 'Control plane của RDS'), `rds.${REGION}.amazonaws.com`, 540, 380),
    backups: node('backups', 'storage', L('Backup storage', 'Kho sao lưu'), L('snapshots + WAL in Amazon S3', 'snapshot + WAL trong Amazon S3'), 1080, 160),
  };
  const link = (a: NodeId, b: NodeId, label: Label, logical = false): TraceLink => ({ id: `${a}-${b}`, a, b, label, ...(logical ? { logical } : {}) });
  const candidates: TraceLink[] = [
    link('operator', 'rds', 'RDS API'),
    link('operator', 'app', L('deploy', 'triển khai'), true),
    link('operator', 'primary', 'psql'),
    link('operator', 'replica', 'psql'),
    link('operator', 'restored', 'psql'),
    link('queue', 'app', 'SQS API'),
    link('app', 'dns', 'DNS :53'),
    link('app', 'proxy', 'PostgreSQL :5432'),
    link('app', 'primary', 'PostgreSQL :5432'),
    link('app', 'standby', 'PostgreSQL :5432'),
    link('app', 'replica', 'PostgreSQL :5432'),
    link('app-new', 'primary', 'PostgreSQL :5432'),
    link('proxy', 'primary', 'PostgreSQL :5432'),
    link('proxy', 'standby', 'PostgreSQL :5432'),
    link('primary', 'standby', L('synchronous', 'đồng bộ')),
    link('primary', 'replica', L('asynchronous', 'bất đồng bộ')),
    link('primary', 'backups', L('every 5 min', 'mỗi 5 phút'), true),
    link('backups', 'restored', L('restore', 'khôi phục'), true),
    link('restored', 'primary', L('copy rows', 'chép các dòng'), true),
    link('rds', 'primary', MANAGES, true),
    link('rds', 'standby', MANAGES, true),
    link('rds', 'replica', MANAGES, true),
    link('rds', 'restored', MANAGES, true),
    link('rds', 'dns', L('updates', 'cập nhật'), true),
  ];
  const lanes = LANES.filter((id) => present.has(id));
  const t = traceBuilder({
    id: init.id,
    title: init.title,
    nodes: lanes.map((id) => all[id]),
    links: candidates.filter((entry) => present.has(entry.a as NodeId) && present.has(entry.b as NodeId)),
    lanes,
  });
  let epoch = 0;
  let due: number | undefined;
  const take = (step: StepInput): StepInput => {
    const wait = due === undefined ? 0 : Math.max(0, epoch + due * 1000 - t.now);
    due = undefined;
    return wait > 0 ? { ...step, wait: wait + (step.wait ?? 0) } : step;
  };
  return {
    t,
    hop: (from, to, step) => void t.hop(from, to, take(step)),
    local: (id, step) => void t.local(id, take(step)),
    mark: () => {
      epoch = t.now;
    },
    at: (seconds) => {
      due = seconds;
    },
  };
}

/** The island's terminal panel, on one of this building's nodes. */
export const terminal = (id: string, nodeId: NodeId, command: string, lines: string[]): StatePanel => ({ ...terminalPanel(id, 's3', command, lines), nodeId });

export interface RdsEvent {
  at: number;
  message: string;
}

export const eventLines = (events: RdsEvent[]) => events.map((event) => `${cliTime(event.at)}\t${event.message}`);

export const eventsCommand = (sourceType: string, sourceId: string, minutes: number) => `aws rds describe-events --source-type ${sourceType} --source-identifier ${sourceId} --duration ${minutes} --query 'Events[].[Date,Message]' --output text`;

export function finish(stage: ReservoirStage, outcome: Trace['outcome'], facts?: Trace['facts']): Trace {
  return stage.t.build(outcome, facts);
}
