import { L, same, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type ChallengeDefinition, type Label, type StatePanel, type Trace, type TraceLink, type TraceNode } from '@techverse/lab-engine';
import { psqlTable } from '../../psql';
import { digits, join, say } from '../../text';
import { wallClock } from '../microservice-district/services';
import { lsn } from './three-copies';

/**
 * `orders` lives on a PostgreSQL primary `pg-a` in az-a with one streaming
 * standby `pg-b` in az-b. A home-made monitor on `ops-b` (az-b) promotes
 * `pg-b` when it cannot reach `pg-a`. Orders arrive at 40 a second; `edge-lb`
 * spreads them over `orders-api` pods in both zones. Every pod connects with
 * `host=pg-a,pg-b target_session_attrs=read-write`, so it uses the first node
 * it can reach that accepts writes, and keeps that connection while it works.
 *
 * Two incidents are replayed from 20:10 to 20:20, both starting at 20:12:
 * - `partition`: az-a loses its links to the other zones for six minutes, but
 *   everything in it stays up and users still reach it through the edge;
 * - `zone-loss`: az-a loses power for good.
 *
 * Simplified: one step per second with whole batches of orders; asynchronous
 * replication lags by a fixed 400 ms; promotion takes one second; Patroni's
 * loop starts at a fixed phase; the old primary is not restarted during a
 * `zone-loss` replay.
 */

export type FailoverFix = 'more-checks' | 'ssh-stop' | 'uuid-ids' | 'two-votes' | 'quorum-lease';
export type Incident = 'partition' | 'zone-loss';

interface Variant {
  /** Who decides on a failover. */
  arbiter: 'monitor' | 'two-monitors' | 'etcd';
  checks: number;
  sshStop: boolean;
  uuid: boolean;
  /** Commits wait until the standby has the WAL. */
  sync: boolean;
}

const BASE: Variant = { arbiter: 'monitor', checks: 3, sshStop: false, uuid: false, sync: false };
const VARIANTS: Record<FailoverFix, Variant> = {
  'more-checks': { ...BASE, checks: 20 },
  'ssh-stop': { ...BASE, sshStop: true },
  'uuid-ids': { ...BASE, uuid: true },
  'two-votes': { ...BASE, arbiter: 'two-monitors' },
  'quorum-lease': { ...BASE, arbiter: 'etcd', sync: true },
};

type AppZone = 'az-a' | 'az-b';
type Pg = 'pg-a' | 'pg-b';
const HOME: Record<Pg, AppZone> = { 'pg-a': 'az-a', 'pg-b': 'az-b' };

// Seconds after 20:00.
const START = 600;
export const CUT = 720;
export const HEAL = 1_080;
const END = 1_200;

const RATE = 40;
const SHARE: Record<AppZone, number> = { 'az-a': 24, 'az-b': 16 };
const LAG_MS = 400;
const CHECK_PHASE = 3;
const CHECK_PAUSE = 5;
const CHECK_TIMEOUT = 2;
const SSH_TIMEOUT = 5;
const PROMOTE = 1;
const READY_EVERY = 5;
const READY_FAILS = 3;
const READY_PASSES = 2;
/** Patroni's defaults. */
const TTL = 30;
const LOOP_WAIT = 10;
const RETRY_TIMEOUT = 10;
const LOOP_PHASE = 6;
/** Three pods in az-a with a pool of 10 connections each: no more commits than that can be waiting. */
const POOL_IN_A = 30;
export const GAP_LIMIT = 60;

const FIRST_ID = 8_840_000;
/** PostgreSQL logs a sequence 32 values ahead, so one WAL record covers 33 calls of nextval(). */
const SEQUENCE_BATCH = 33;
const HOT_SKU = 'sku-7007';
/** One order in four buys the flash-sale item. */
const HOT_SHARE = 4;
const STOCK_AT_CUT = 3_000;

interface Batch {
  t: number;
  node: Pg;
  zone: AppZone;
  n: number;
  firstId: number;
}

export interface FailoverRun {
  incident: Incident;
  variant: Variant;
  batches: Batch[];
  /** Times at which a monitor check of `pg-a` failed (when it reported back). */
  failedChecks: number[];
  keyExpiresAt: number | undefined;
  demotedAt: number | undefined;
  promotedAt: number | undefined;
  lb: { at: number; zone: AppZone; healthy: boolean }[];
  /** Seconds with two nodes accepting writes. */
  twoPrimaries: number;
  /** Acknowledged orders that exist on one node only. */
  onlyA: number;
  onlyB: number;
  /** Acknowledged orders that go, whichever copy you keep. */
  lost: number;
  sharedIds: { from: number; count: number } | undefined;
  oversold: number;
  sold: Record<Pg, number>;
  failed: number;
  /** Commits that were waiting for the standby when the old primary was stopped. */
  unanswered: number;
  /** Seconds from the cut until every order is accepted again; undefined if that never happens. */
  gap: number | undefined;
}

/** When the monitor's checks of an unreachable `pg-a` report back, and when it would promote. */
function monitorPlan(variant: Variant): { fails: number[]; decidedAt: number } {
  let at = CUT + CHECK_PHASE;
  const fails: number[] = [];
  for (let i = 0; i < variant.checks; i += 1) {
    fails.push(at + CHECK_TIMEOUT);
    at += CHECK_TIMEOUT + CHECK_PAUSE;
  }
  return { fails, decidedAt: (fails[fails.length - 1] as number) + (variant.sshStop ? SSH_TIMEOUT : 0) };
}

/** Patroni on `pg-a` renews the leader key once per loop; `pg-b` may take it once it has expired. */
function leasePlan(): { keyExpiresAt: number; demotesAt: number } {
  const loops = (from: number) => {
    let at = START + LOOP_PHASE;
    while (at + LOOP_WAIT <= from) at += LOOP_WAIT;
    return at;
  };
  const lastRenewal = loops(CUT - 1);
  return { keyExpiresAt: lastRenewal + TTL, demotesAt: lastRenewal + LOOP_WAIT + RETRY_TIMEOUT };
}

const memo = new Map<string, FailoverRun>();

export function runFailover(incident: Incident, fix?: FailoverFix): FailoverRun {
  const key = `${incident}/${fix ?? 'none'}`;
  const cached = memo.get(key);
  if (cached) return cached;
  const variant = fix ? VARIANTS[fix] : BASE;

  const linkUp = (t: number) => incident !== 'partition' || t < CUT || t >= HEAL;
  const zoneUp = (zone: AppZone, t: number) => !(incident === 'zone-loss' && zone === 'az-a' && t >= CUT);
  const reaches = (from: AppZone, to: AppZone, t: number) => zoneUp(from, t) && zoneUp(to, t) && (from === to || linkUp(t));

  // Who takes over, and when.
  let failedChecks: number[] = [];
  let keyExpiresAt: number | undefined;
  let demotedAt: number | undefined;
  let promotedAt: number | undefined;
  if (variant.arbiter === 'etcd') {
    // etcd keeps a majority (az-b and az-c) in both incidents.
    const plan = leasePlan();
    keyExpiresAt = plan.keyExpiresAt;
    if (zoneUp('az-a', CUT)) demotedAt = plan.demotesAt;
    promotedAt = plan.keyExpiresAt + 1 + PROMOTE;
  } else {
    const plan = monitorPlan(variant);
    // A check that starts after the link is back succeeds and resets the count.
    failedChecks = plan.fails.filter((at) => !reaches('az-b', 'az-a', at - CHECK_TIMEOUT));
    const agreed = variant.arbiter === 'monitor' || reaches('az-b', 'az-a', plan.decidedAt);
    if (failedChecks.length === variant.checks && agreed) promotedAt = plan.decidedAt + PROMOTE;
  }

  const writable = (node: Pg, t: number) => (node === 'pg-a' ? zoneUp('az-a', t) && (demotedAt === undefined || t < demotedAt) : promotedAt !== undefined && t >= promotedAt);
  /** With synchronous replication `pg-a` may only acknowledge while its standby confirms. */
  const acknowledges = (node: Pg, t: number) => !(variant.sync && node === 'pg-a' && !reaches('az-a', 'az-b', t));

  const batches: Batch[] = [];
  const lb: FailoverRun['lb'] = [];
  const target: Record<AppZone, Pg> = { 'az-a': 'pg-a', 'az-b': 'pg-a' };
  const healthy: Record<AppZone, boolean> = { 'az-a': true, 'az-b': true };
  const streak: Record<AppZone, number> = { 'az-a': 0, 'az-b': 0 };
  const nextId: Record<Pg, number> = { 'pg-a': FIRST_ID, 'pg-b': 0 };
  const replicaMissing = variant.sync ? 0 : Math.round((RATE * LAG_MS) / 1_000);
  let twoPrimaries = 0;
  let failed = 0;
  let attemptsWithoutAnswer = 0;
  let lastFailure: number | undefined;
  let bFirst: number | undefined;

  for (let t = START; t < END; t += 1) {
    if (writable('pg-a', t) && writable('pg-b', t)) twoPrimaries += 1;
    if (promotedAt === t) {
      // The standby knows the sequence only as far as the WAL it received had logged it.
      const lastReplicated = FIRST_ID + (CUT - START) * RATE - 1 - replicaMissing;
      bFirst = FIRST_ID + (Math.floor((lastReplicated - FIRST_ID) / SEQUENCE_BATCH) + 1) * SEQUENCE_BATCH;
      nextId['pg-b'] = bFirst;
    }
    const canWrite = (zone: AppZone): boolean => {
      const usable = (node: Pg) => writable(node, t) && reaches(zone, HOME[node], t);
      if (!usable(target[zone])) target[zone] = usable('pg-a') ? 'pg-a' : usable('pg-b') ? 'pg-b' : target[zone];
      return usable(target[zone]);
    };
    const zones: AppZone[] = ['az-a', 'az-b'];
    for (const zone of zones) {
      if (t % READY_EVERY !== 0) continue;
      const ready = canWrite(zone) && acknowledges(target[zone], t);
      // `streak` counts consecutive results that disagree with the current state.
      streak[zone] = ready === healthy[zone] ? 0 : streak[zone] + 1;
      if (streak[zone] >= (healthy[zone] ? READY_FAILS : READY_PASSES)) {
        healthy[zone] = !healthy[zone];
        streak[zone] = 0;
        lb.push({ at: t, zone, healthy: healthy[zone] });
      }
    }
    const inService = zones.filter((zone) => healthy[zone]);
    if (inService.length === 0) {
      failed += RATE;
      lastFailure = t;
      continue;
    }
    for (const zone of inService) {
      const n = inService.length === 1 ? RATE : SHARE[zone];
      const ok = canWrite(zone);
      const node = target[zone];
      if (ok && acknowledges(node, t)) {
        batches.push({ t, node, zone, n, firstId: nextId[node] });
        nextId[node] += n;
        continue;
      }
      if (ok) attemptsWithoutAnswer += n;
      failed += n;
      lastFailure = t;
    }
  }

  const count = (node: Pg) => batches.filter((batch) => batch.node === node && batch.t >= CUT).reduce((sum, batch) => sum + batch.n, 0);
  const promoted = promotedAt !== undefined;
  const onlyA = promoted ? count('pg-a') + replicaMissing : 0;
  const onlyB = promoted ? count('pg-b') : 0;
  const sell = (node: Pg) => Math.min(STOCK_AT_CUT, Math.floor(count(node) / HOT_SHARE));
  const sold = { 'pg-a': sell('pg-a'), 'pg-b': sell('pg-b') };
  // `pg-a` hands out ids until the end; the shared range starts where `pg-b` began.
  const shared = promoted && bFirst !== undefined && !variant.uuid ? Math.min(nextId['pg-a'], nextId['pg-b']) - bFirst : 0;
  const run: FailoverRun = {
    incident,
    variant,
    batches,
    failedChecks,
    keyExpiresAt,
    demotedAt,
    promotedAt,
    lb,
    twoPrimaries,
    onlyA,
    onlyB,
    lost: Math.min(onlyA, onlyB),
    sharedIds: shared > 0 && bFirst !== undefined ? { from: bFirst, count: shared } : undefined,
    oversold: Math.max(0, sold['pg-a'] + sold['pg-b'] - STOCK_AT_CUT),
    sold,
    failed,
    unanswered: Math.min(POOL_IN_A, attemptsWithoutAnswer),
    gap: lastFailure === undefined ? 0 : lastFailure === END - 1 ? undefined : lastFailure + 1 - CUT,
  };
  memo.set(key, run);
  return run;
}

export function failoverVerdict(run: FailoverRun) {
  const onePrimary = run.twoPrimaries === 0;
  const durable = run.lost === 0;
  const available = run.gap !== undefined && run.gap <= GAP_LIMIT;
  return { ok: onePrimary && durable && available, onePrimary, durable, available, code: !onePrimary ? 'split-brain' : !available ? 'unavailable' : !durable ? 'lost-writes' : 'fenced' };
}

// --- Diagnostics (always the system as it is at 20:20) -------------------------------------

const DAY = '2026-12-24';
const clock = (seconds: number) => wallClock(seconds, 20);
const baseline = () => runFailover('partition');

const WAL_START = 0xa2 * 2 ** 32 + 0xc1000000;
const WAL_PER_ORDER = 2_400;
const SEGMENT = 16 * 1_024 * 1_024;

/** WAL written by a node at the end of the replay. */
function walPosition(run: FailoverRun, node: Pg): number {
  const shared = (CUT - START) * RATE - Math.round((RATE * LAG_MS) / 1_000);
  const own = run.batches.filter((batch) => batch.node === node && (node === 'pg-a' || batch.t >= CUT)).reduce((sum, batch) => sum + batch.n, 0);
  return WAL_START + (node === 'pg-a' ? own : shared + own) * WAL_PER_ORDER;
}

/** What `pg_walfile_name()` returns: timeline, then the position, eight hex digits each. */
export function walFile(timeline: number, position: number): string {
  const hex = (value: number) => value.toString(16).toUpperCase().padStart(8, '0');
  return hex(timeline) + hex(Math.floor(position / 2 ** 32)) + hex(Math.floor((position % 2 ** 32) / SEGMENT));
}

function rolesOutput(run: FailoverRun): string {
  const row = (node: Pg, timeline: number) => psqlTable(['host', 'is_standby', 'wal_file', 'standbys'], [[node, 'f', walFile(timeline, walPosition(run, node)), 0]]);
  return [
    '$ for h in pg-a pg-b; do psql -h $h -d orders -c "SELECT \'$h\' AS host, pg_is_in_recovery() AS is_standby, pg_walfile_name(pg_current_wal_lsn()) AS wal_file, (SELECT count(*) FROM pg_stat_replication) AS standbys"; done',
    row('pg-a', 1),
    row('pg-b', 2),
  ].join('\n');
}

function monitorOutput(run: FailoverRun): string {
  const stamp = (seconds: number) => `Dec 24 ${clock(seconds)} ops-b pg-failover[812]:`;
  return [
    '$ journalctl -u pg-failover --since 20:11:50 --no-pager',
    `${stamp(CUT + CHECK_PHASE - 2 * CHECK_PAUSE)} pg-a:5432 - accepting connections`,
    `${stamp(CUT + CHECK_PHASE - CHECK_PAUSE)} pg-a:5432 - accepting connections`,
    ...run.failedChecks.map((at) => `${stamp(at)} pg-a:5432 - no response`),
    ...(run.promotedAt === undefined ? [] : [`${stamp(run.promotedAt)} t`, `Dec 24 ${clock(run.promotedAt)} ops-b systemd[1]: pg-failover.service: Deactivated successfully.`]),
    '$ cat /opt/ops/pg-failover.sh',
    '#!/usr/bin/env bash',
    'fails=0',
    'while true; do',
    `  if pg_isready -h pg-a -t ${CHECK_TIMEOUT}; then`,
    '    fails=0',
    `  elif [ $((fails += 1)) -ge ${run.variant.checks} ]; then`,
    '    psql -h pg-b -Atc "SELECT pg_promote()"',
    '    exit 0',
    '  fi',
    `  sleep ${CHECK_PAUSE}`,
    'done',
  ].join('\n');
}

function logsOutput(run: FailoverRun): string {
  const promotedAt = run.promotedAt ?? CUT;
  const line = (seconds: number, ms: string, pid: number, text: string) => `${DAY} ${clock(seconds)}.${ms} UTC [${pid}] ${text}`;
  const log = '/var/log/postgresql/postgresql-17-main.log';
  const redo = WAL_START + ((CUT - START) * RATE - Math.round((RATE * LAG_MS) / 1_000)) * WAL_PER_ORDER;
  return [
    '$ psql -h pg-a -d orders -Atc "SELECT pg_postmaster_start_time()"',
    '2026-11-02 03:14:07.518026+00',
    `$ ssh pg-a "grep walsender ${log} | tail -n 1"`,
    line(CUT + 60, '118', 1877, 'LOG:  terminating walsender process due to replication timeout'),
    `$ ssh pg-b "grep -v checkpoint ${log} | tail -n 7"`,
    line(promotedAt - PROMOTE, '204', 1311, 'LOG:  received promote request'),
    line(promotedAt - PROMOTE, '205', 1318, 'FATAL:  terminating walreceiver process due to administrator command'),
    line(promotedAt - PROMOTE, '207', 1311, `LOG:  redo done at ${lsn(redo)}`),
    line(promotedAt - PROMOTE, '207', 1311, `LOG:  last completed transaction was at log time ${DAY} ${clock(CUT - 1)}${String((1_000 - LAG_MS) / 1_000).slice(1)}+00`),
    line(promotedAt - PROMOTE, '219', 1311, 'LOG:  selected new timeline ID: 2'),
    line(promotedAt - PROMOTE, '301', 1311, 'LOG:  archive recovery complete'),
    line(promotedAt - PROMOTE, '322', 1304, 'LOG:  database system is ready to accept connections'),
  ].join('\n');
}

function probesOutput(): string {
  // 2026-12-24T20:20:00Z
  const at = '@[1798143600]';
  const window = END - START;
  const seen = (up: number) => String(Math.round((up / window) * 1_000) / 1_000);
  return [
    `$ promtool query instant http://prometheus:9090 'avg_over_time(probe_success{job="blackbox-tcp",instance="pg-a:5432"}[10m])'`,
    `{instance="pg-a:5432", job="blackbox-tcp", prober="az-a"} => ${seen(window)} ${at}`,
    `{instance="pg-a:5432", job="blackbox-tcp", prober="az-b"} => ${seen(window - (HEAL - CUT))} ${at}`,
    `{instance="pg-a:5432", job="blackbox-tcp", prober="az-c"} => ${seen(window - (HEAL - CUT))} ${at}`,
    `$ promtool query instant http://prometheus:9090 'avg_over_time(probe_success{job="blackbox-tcp",instance="pg-b:5432"}[10m])'`,
    `{instance="pg-b:5432", job="blackbox-tcp", prober="az-a"} => ${seen(window - (HEAL - CUT))} ${at}`,
    `{instance="pg-b:5432", job="blackbox-tcp", prober="az-b"} => ${seen(window)} ${at}`,
    `{instance="pg-b:5432", job="blackbox-tcp", prober="az-c"} => ${seen(window)} ${at}`,
  ].join('\n');
}

function writersOutput(run: FailoverRun): string {
  const table = (node: Pg) => {
    const rows = (['az-a', 'az-b'] as const).flatMap((zone) => {
      const own = run.batches.filter((batch) => batch.node === node && batch.zone === zone && batch.t >= CUT);
      if (own.length === 0) return [];
      return [[zone, own.reduce((sum, batch) => sum + batch.n, 0), clock(own[0]?.t ?? 0), clock(own[own.length - 1]?.t ?? 0)]];
    });
    return psqlTable(['app_zone', 'orders', 'first', 'last'], rows);
  };
  const sql = `SELECT app_zone, count(*) AS orders, min(created_at)::time(0) AS first, max(created_at)::time(0) AS last FROM orders WHERE created_at >= '${DAY} 20:12' GROUP BY app_zone ORDER BY app_zone`;
  return [
    `$ psql -h pg-a -d orders -c "${sql}"`,
    table('pg-a'),
    `$ psql -h pg-b -d orders -c "${sql}"`,
    table('pg-b'),
    "$ kubectl get configmap orders-api -o jsonpath='{.data.DATABASE_URL}'",
    'postgresql://orders@pg-a:5432,pg-b:5432/orders?target_session_attrs=read-write',
  ].join('\n');
}

/** The order that carries `id` on one node. */
function orderRow(run: FailoverRun, node: Pg, id: number): (string | number)[] {
  const batch = run.batches.find((item) => item.node === node && id >= item.firstId && id < item.firstId + item.n);
  return batch ? [id, batch.zone, id % HOT_SHARE === 0 ? HOT_SKU : `sku-${2_000 + ((id * 7 + (node === 'pg-a' ? 11 : 503)) % 900)}`, clock(batch.t)] : [];
}

function overlapOutput(run: FailoverRun): string {
  const shared = run.sharedIds;
  const example = shared ? shared.from + 1_201 : FIRST_ID;
  const one = (node: Pg) => {
    const row = orderRow(run, node, example);
    return psqlTable(['id', 'app_zone', 'sku', 'created'], row.length > 0 ? [row] : []);
  };
  const sold = (node: Pg) => `${node} ${run.sold[node]}`;
  const first = shared?.from ?? FIRST_ID;
  return [
    `$ psql -h pg-b -d orders -Atc "SELECT min(id) FROM orders WHERE created_at >= '${DAY} 20:12'"`,
    String(first),
    `$ ids() { psql -h "$1" -d orders -Atc "SELECT id FROM orders WHERE id >= ${first} ORDER BY id"; }`,
    '$ comm -12 <(ids pg-a) <(ids pg-b) | wc -l',
    String(shared?.count ?? 0),
    `$ for h in pg-a pg-b; do psql -h $h -d orders -c "SELECT id, app_zone, sku, created_at::time(0) AS created FROM orders WHERE id = ${example}"; done`,
    one('pg-a'),
    one('pg-b'),
    `$ for h in pg-a pg-b; do echo "$h $(psql -h $h -d orders -Atc "SELECT ${STOCK_AT_CUT} - on_hand FROM stock WHERE sku = '${HOT_SKU}'")"; done   # ${STOCK_AT_CUT} on hand at 20:12`,
    sold('pg-a'),
    sold('pg-b'),
  ].join('\n');
}

// --- Trace ---------------------------------------------------------------------------------

function nodesFor(variant: Variant): TraceNode[] {
  const arbiter: Record<Variant['arbiter'], TraceNode> = {
    monitor: { id: 'arbiter', kind: 'process', label: L('Failover monitor', 'Monitor failover'), caption: say('ops-b · az-b · {n} failed checks', 'ops-b · az-b · {n} lượt kiểm tra lỗi', { n: variant.checks }), position: { x: 780, y: 130 } },
    'two-monitors': { id: 'arbiter', kind: 'process', label: L('Two failover monitors', 'Hai monitor failover'), caption: L('az-a + az-b · both must agree', 'az-a + az-b · cả hai phải đồng ý'), position: { x: 780, y: 130 } },
    etcd: { id: 'arbiter', kind: 'database', label: same('etcd × 3'), caption: 'az-a · az-b · az-c', position: { x: 780, y: 130 } },
  };
  return [
    { id: 'users', kind: 'user', label: L('Customers', 'Khách hàng'), caption: say('{n} orders/s', '{n} đơn/giây', { n: RATE }), position: { x: 0, y: 130 } },
    { id: 'lb', kind: 'loadbalancer', label: same('edge-lb'), caption: say('/readyz every {n}s', '/readyz mỗi {n} giây', { n: READY_EVERY }), position: { x: 170, y: 130 } },
    { id: 'api-a', kind: 'service', label: same('orders-api (az-a)'), caption: L('3 pods', '3 pod'), position: { x: 360, y: 10 } },
    { id: 'api-b', kind: 'service', label: same('orders-api (az-b)'), caption: L('2 pods', '2 pod'), position: { x: 360, y: 250 } },
    { id: 'pg-a', kind: 'database', label: same('pg-a'), caption: variant.sync ? L('az-a · synchronous', 'az-a · đồng bộ') : L('az-a · asynchronous', 'az-a · bất đồng bộ'), position: { x: 580, y: 10 } },
    { id: 'pg-b', kind: 'database', label: same('pg-b'), caption: 'az-b', position: { x: 580, y: 250 } },
    arbiter[variant.arbiter],
  ];
}

const LINKS: TraceLink[] = [
  { id: 'users-lb', a: 'users', b: 'lb', label: 'HTTPS', logical: true },
  { id: 'lb-api-a', a: 'lb', b: 'api-a', logical: true },
  { id: 'lb-api-b', a: 'lb', b: 'api-b', logical: true },
  { id: 'api-a-pg-a', a: 'api-a', b: 'pg-a', label: 'SQL', logical: true },
  { id: 'api-a-pg-b', a: 'api-a', b: 'pg-b', logical: true },
  { id: 'api-b-pg-a', a: 'api-b', b: 'pg-a', logical: true },
  { id: 'api-b-pg-b', a: 'api-b', b: 'pg-b', label: 'SQL', logical: true },
  { id: 'pg-a-pg-b', a: 'pg-a', b: 'pg-b', label: 'WAL' },
  { id: 'arbiter-pg-a', a: 'arbiter', b: 'pg-a', logical: true },
  { id: 'arbiter-pg-b', a: 'arbiter', b: 'pg-b', logical: true },
];

function ledgerPanel(run: FailoverRun, until: number): StatePanel {
  const accepted = (node: Pg) => run.batches.filter((batch) => batch.node === node && batch.t >= CUT && batch.t < until).reduce((sum, batch) => sum + batch.n, 0);
  const role = (node: Pg): Label => {
    const t = until - 1;
    if (node === 'pg-a') {
      if (run.incident === 'zone-loss' && t >= CUT) return L('no power', 'mất điện');
      if (run.demotedAt !== undefined && t >= run.demotedAt) return t >= HEAL ? 'standby' : L('demoted, read-only', 'đã hạ cấp, chỉ đọc');
      return 'primary';
    }
    return run.promotedAt !== undefined && t >= run.promotedAt ? 'primary' : 'standby';
  };
  const both = role('pg-a') === 'primary' && role('pg-b') === 'primary';
  return {
    id: 'ledger',
    title: say('At {clock}', 'Lúc {clock}', { clock: clock(until) }),
    rows: [
      { label: 'pg-a', value: role('pg-a'), changed: both },
      { label: 'pg-b', value: role('pg-b'), changed: both },
      { label: L('orders accepted by pg-a since 20:12', 'đơn pg-a đã nhận từ 20:12'), value: String(accepted('pg-a')) },
      { label: L('orders accepted by pg-b since 20:12', 'đơn pg-b đã nhận từ 20:12'),value: String(accepted('pg-b')), changed: both },
    ],
  };
}

function resultPanel(run: FailoverRun): StatePanel {
  const verdict = failoverVerdict(run);
  return {
    id: `result-${run.incident}`,
    title: run.incident === 'partition' ? L('Replay: the partition', 'Phát lại: phân vùng mạng') : L('Replay: az-a loses power', 'Phát lại: az-a mất điện'),
    rows: [
      { label: L('seconds with two writable primaries', 'số giây có hai primary cùng nhận ghi'), value: String(run.twoPrimaries), changed: !verdict.onePrimary },
      { label: L('acknowledged orders on pg-a only', 'đơn đã xác nhận chỉ có trên pg-a'), value: String(run.onlyA), changed: run.lost > 0 },
      { label: L('acknowledged orders on pg-b only', 'đơn đã xác nhận chỉ có trên pg-b'), value: String(run.onlyB) },
      { label: L('order ids used on both', 'mã đơn bị dùng ở cả hai'), value: String(run.sharedIds?.count ?? 0), changed: run.sharedIds !== undefined },
      { label: say('{sku} oversold by', '{sku} bán vượt tồn kho', { sku: HOT_SKU }), value: String(run.oversold), changed: run.oversold > 0 },
      { label: L('all orders accepted again after', 'mọi đơn lại được nhận sau'), value: run.gap === undefined ? L('never', 'không bao giờ') : `${run.gap} s`, changed: !verdict.available },
    ],
  };
}

const gapText = (run: FailoverRun): LocalizedText => (run.gap === undefined ? L('never', 'không bao giờ') : say('after {s} s', 'sau {s} giây', { s: run.gap }));

function incidentSummary(run: FailoverRun): LocalizedText {
  return join(
    run.incident === 'partition' ? L('Partition:', 'Phân vùng mạng:') : L('Zone az-a lost:', 'Mất zone az-a:'),
    run.twoPrimaries > 0
      ? say('two writable primaries for {s} s, {a} acknowledged orders only on pg-a and {b} only on pg-b, {ids} ids used twice, the flash-sale item oversold by {over}.', 'hai primary cùng nhận ghi suốt {s} giây, {a} đơn đã xác nhận chỉ có trên pg-a và {b} đơn chỉ có trên pg-b, {ids} mã đơn bị dùng hai lần, món hàng flash sale bị bán lố {over} chiếc.', { s: digits(run.twoPrimaries), a: digits(run.onlyA), b: digits(run.onlyB), ids: digits(run.sharedIds?.count ?? 0), over: digits(run.oversold) })
      : say('never more than one writable primary, {lost} acknowledged orders lost.', 'không lúc nào có hơn một primary nhận ghi, mất {lost} đơn đã xác nhận.', { lost: digits(run.lost) }),
    say('All orders accepted again: {gap}.', 'Mọi đơn được nhận trở lại: {gap}.', { gap: gapText(run) }),
  );
}

/** One incident, or the partition followed by the loss of the zone. */
export function failoverTrace(runs: FailoverRun[], id: string): Trace {
  const variant = (runs[0] as FailoverRun).variant;
  const t = traceBuilder({ id, title: L('Who is the primary?', 'Ai là primary?'), nodes: nodesFor(variant), links: LINKS, lanes: ['users', 'lb', 'api-a', 'pg-a', 'pg-b', 'api-b', 'arbiter'] });

  for (const run of runs) {
    const offset = t.now;
    const wait = (at: number) => Math.max(0, offset + Math.round((at - START) * 1_000) - t.now);
    const zoneLoss = run.incident === 'zone-loss';
    const label = (time: string) => (runs.length === 1 ? same(time) : zoneLoss ? say('Zone loss · {t}', 'Mất zone · {t}', { t: time }) : say('Partition · {t}', 'Phân vùng · {t}', { t: time }));
    const events: { at: number; order: number; emit: () => void }[] = [];
    const push = (at: number, order: number, emit: () => void) => events.push({ at, order, emit });

    push(START, 0, () => {
      t.hop('users', 'lb', { duration: 20, title: same('POST /api/orders'), detail: say('{n} orders a second during the evening flash sale, spread over both zones.', '{n} đơn mỗi giây trong đợt flash sale buổi tối, chia cho cả hai zone.', { n: RATE }) });
      t.hop('api-b', 'pg-a', { duration: 2, status: 'success', title: same('INSERT INTO orders …; COMMIT'), detail: L('Pods in both zones write to `pg-a`: `target_session_attrs=read-write` skips `pg-b`, which is a standby.', 'Pod ở cả hai zone đều ghi vào `pg-a`: `target_session_attrs=read-write` bỏ qua `pg-b`, vốn là standby.') });
      t.hop('pg-a', 'pg-b', {
        duration: 2,
        title: L('WAL stream', 'Luồng WAL'),
        detail: run.variant.sync ? L('Synchronous: `pg-a` acknowledges a commit only once `pg-b` has flushed it. Each write now pays one round trip between zones.', 'Đồng bộ: `pg-a` chỉ xác nhận một lượt commit sau khi `pg-b` đã flush nó. Mỗi lượt ghi giờ trả thêm một vòng đi về giữa hai zone.') : say('Asynchronous: `pg-b` is about {ms} ms behind.', 'Bất đồng bộ: `pg-b` chậm hơn khoảng {ms} ms.', { ms: LAG_MS }),
        state: [ledgerPanel(run, START + 60)],
      });
    });

    push(CUT, 0, () =>
      t.local('pg-a', {
        wait: wait(CUT),
        status: 'error',
        title: zoneLoss ? L('Zone az-a loses power', 'Zone az-a mất điện') : L('az-a is cut off from the other zones', 'az-a bị cắt khỏi các zone còn lại'),
        detail: zoneLoss
          ? L('This time `pg-a` really is dead. From az-b it looks exactly like the partition: no answer.', 'Lần này `pg-a` chết thật. Nhìn từ az-b thì không khác gì phân vùng mạng: không có câu trả lời.')
          : L('`pg-a` is healthy, and so are the pods next to it. Customers still reach them through the edge. Only the links between az-a and the other zones are down.', '`pg-a` vẫn khoẻ, các pod bên cạnh nó cũng vậy. Khách vẫn tới được chúng qua biên mạng. Chỉ các đường nối giữa az-a và các zone khác bị đứt.'),
      }),
    );

    const lastCheck = run.failedChecks[run.failedChecks.length - 1];
    if (run.variant.arbiter !== 'etcd' && lastCheck !== undefined) {
      push(run.failedChecks[0] as number, 1, () => t.hop('arbiter', 'pg-a', { wait: wait(run.failedChecks[0] as number), duration: 1, status: 'dropped', title: same('pg_isready -h pg-a -t 2 → no response'), detail: L('A timeout says that the monitor cannot reach `pg-a`. It does not say that `pg-a` has stopped.', 'Timeout cho biết monitor không liên lạc được với `pg-a`. Nó không cho biết `pg-a` đã dừng.') }));
      if (run.variant.sshStop) {
        push(lastCheck, 2, () => t.hop('arbiter', 'pg-a', { wait: wait(lastCheck), duration: SSH_TIMEOUT * 1_000 - 1, status: 'dropped', title: same(`ssh -o ConnectTimeout=${SSH_TIMEOUT} pg-a systemctl stop postgresql`), detail: say('`ssh: connect to host pg-a port 22: Connection timed out`. The command that should stop the old primary has to cross the very network that is broken. The script carries on after {s} s.', '`ssh: connect to host pg-a port 22: Connection timed out`. Lệnh dùng để dừng primary cũ lại phải đi qua chính đoạn mạng đang hỏng. Script đi tiếp sau {s} giây.', { s: SSH_TIMEOUT }) }));
      }
      if (run.promotedAt === undefined) {
        push(lastCheck, 3, () => t.local('arbiter', { wait: wait(lastCheck), status: 'info', title: L('No promotion: the other monitor does not answer', 'Không promote: monitor kia không trả lời'), detail: L('Both monitors have to agree, and the one in az-a cannot be reached. Two votes out of two are needed, so losing either zone blocks the decision.', 'Cả hai monitor phải đồng ý, mà monitor ở az-a thì không liên lạc được. Cần đủ hai trên hai phiếu, nên mất zone nào cũng chặn luôn quyết định.') }));
      }
    }
    if (run.variant.sync && !zoneLoss) {
      push(CUT + 1, 1, () => t.hop('api-a', 'pg-a', { wait: wait(CUT + 1), duration: 1, status: 'info', title: L('COMMIT … waiting', 'COMMIT … đang chờ'), detail: L('`pg-a` has written the commit locally but `pg-b` cannot confirm it, so the client gets no answer. Backends show `wait_event = SyncRep`. To drop the standby from the synchronous set, Patroni would first have to write that to etcd, which it cannot reach.', '`pg-a` đã ghi commit xuống đĩa của mình nhưng `pg-b` không xác nhận được, nên client chưa nhận câu trả lời. Các backend hiện `wait_event = SyncRep`. Muốn bỏ standby khỏi danh sách đồng bộ, Patroni phải ghi điều đó vào etcd trước, mà nó thì không tới được etcd.') }));
    }
    if (run.demotedAt !== undefined) {
      const at = run.demotedAt;
      push(at, 1, () =>
        t.hop('pg-a', 'arbiter', {
          wait: wait(at),
          duration: 1,
          status: 'dropped',
          title: L('Leader key not renewed: pg-a demotes itself', 'Không gia hạn được leader key: pg-a tự hạ cấp'),
          detail: say('`demoting self because DCS is not accessible and I was a leader`. The loop failed for `retry_timeout` ({r} s), so Patroni stops PostgreSQL and restarts it read-only at {clock}, before the key can expire. {n} commits that were waiting end with an error: their outcome is unknown to the client, but none was acknowledged.', '`demoting self because DCS is not accessible and I was a leader`. Vòng lặp thất bại hết `retry_timeout` ({r} giây), nên Patroni dừng PostgreSQL và khởi động lại ở chế độ chỉ đọc lúc {clock}, trước khi key kịp hết hạn. {n} lượt commit đang chờ kết thúc bằng lỗi: client không biết kết quả, nhưng chưa lượt nào được xác nhận.', { r: RETRY_TIMEOUT, clock: clock(at), n: run.unanswered }),
          state: [ledgerPanel(run, at + 1)],
        }),
      );
    }
    if (run.keyExpiresAt !== undefined) {
      const at = run.keyExpiresAt;
      push(at, 1, () => t.hop('arbiter', 'pg-b', { wait: wait(at), duration: 1, title: say('Leader key expired · TTL {s} s', 'Leader key hết hạn · TTL {s} giây', { s: TTL }), detail: L('etcd still has two of its three members, in az-b and az-c, so it can agree on a new leader. Whoever holds the key is the primary, and etcd gives it to one node at a time.', 'etcd vẫn còn hai trên ba thành viên, ở az-b và az-c, nên nó đồng thuận được về leader mới. Ai giữ key thì là primary, và etcd chỉ trao key cho một node tại một thời điểm.') }));
    }
    if (run.promotedAt !== undefined) {
      const at = run.promotedAt;
      push(at, 2, () =>
        t.hop('arbiter', 'pg-b', {
          wait: wait(at),
          duration: 1,
          status: run.twoPrimaries > 0 ? 'error' : 'success',
          title: run.variant.arbiter === 'etcd' ? same('promoted self to leader by acquiring session lock') : same('SELECT pg_promote() → t'),
          detail:
            run.twoPrimaries > 0
              ? L('`pg-b` starts timeline 2 and accepts writes. Nobody has told `pg-a`, which is still accepting writes on timeline 1. There are now two primaries and two histories.', '`pg-b` bắt đầu timeline 2 và nhận ghi. Không ai báo cho `pg-a`, vốn vẫn đang nhận ghi trên timeline 1. Giờ có hai primary và hai lịch sử.')
              : zoneLoss
                ? L('`pg-b` starts timeline 2 and accepts writes. `pg-a` is dead, so there is only one primary.', '`pg-b` bắt đầu timeline 2 và nhận ghi. `pg-a` đã chết, nên chỉ có một primary.')
                : L('`pg-b` starts timeline 2 and accepts writes. `pg-a` stopped doing so seconds earlier.', '`pg-b` bắt đầu timeline 2 và nhận ghi. `pg-a` đã thôi nhận ghi từ vài giây trước.'),
          state: [ledgerPanel(run, at + 1)],
        }),
      );
      const first = run.batches.find((batch) => batch.node === 'pg-b');
      if (first && run.twoPrimaries > 0) {
        push(first.t + 1, 3, () => t.hop('api-b', 'pg-b', { wait: wait(first.t + 1), duration: 2, status: 'error', title: run.variant.uuid ? same('INSERT … RETURNING id → a fresh UUID') : same(`INSERT … RETURNING id → ${first.firstId}`), detail: run.variant.uuid ? L('The ids no longer collide. Both databases still sell from their own copy of the same stock.', 'Mã đơn không còn đụng nhau. Hai cơ sở dữ liệu vẫn bán từ bản sao riêng của cùng một kho hàng.') : L('The pods in az-b cannot reach `pg-a`, find that `pg-b` now accepts writes and carry on. Both sequences hand out the same numbers from here.', 'Các pod ở az-b không tới được `pg-a`, thấy `pg-b` giờ nhận ghi nên chạy tiếp. Từ đây hai sequence phát ra cùng những con số.') }));
      }
    }
    for (const change of run.lb) {
      const node = change.zone === 'az-a' ? 'api-a' : 'api-b';
      push(change.at, 4, () =>
        t.hop('lb', node, {
          wait: wait(change.at),
          duration: 1,
          status: change.healthy ? 'success' : 'dropped',
          title: change.healthy ? say('/readyz passes: {zone} back in service', '/readyz đạt: {zone} nhận request trở lại', { zone: change.zone }) : say('/readyz fails: {zone} out of service', '/readyz lỗi: rút {zone} ra', { zone: change.zone }),
          detail: change.healthy
            ? L('Two good checks in a row, and the zone takes traffic again.', 'Hai lượt kiểm tra tốt liên tiếp, và zone lại nhận lưu lượng.')
            : L('`/readyz` commits a small probe row. After three failures in a row the edge sends everyone to the other zone, if that one is ready.', '`/readyz` commit thử một dòng nhỏ. Sau ba lần lỗi liên tiếp, biên mạng chuyển mọi người sang zone kia, nếu zone đó sẵn sàng.'),
        }),
      );
    }
    if (!zoneLoss) {
      push(HEAL, 0, () =>
        run.demotedAt !== undefined
          ? t.hop('pg-a', 'pg-b', { wait: wait(HEAL), duration: 5, status: 'success', title: same('pg_rewind · standby on timeline 2'), detail: L('The link is back. `pg-a` sees that the key belongs to `pg-b`, rewinds its unacknowledged tail and follows the new primary.', 'Đường mạng đã nối lại. `pg-a` thấy key thuộc về `pg-b`, tua lại phần đuôi chưa được xác nhận và đi theo primary mới.'), state: [ledgerPanel(run, HEAL + 1)] })
          : run.promotedAt !== undefined
            ? t.hop('pg-a', 'pg-b', { wait: wait(HEAL), duration: 5, status: 'error', title: L('The link is back, the histories are not', 'Đường mạng đã nối lại, hai lịch sử thì không'), detail: L('Reconnecting does not merge anything. Both nodes are primaries on different timelines, neither follows the other, and pods keep the connections they have.', 'Nối lại mạng không trộn được gì. Cả hai node đều là primary trên hai timeline khác nhau, không node nào đi theo node nào, và các pod giữ nguyên kết nối đang có.'), state: [ledgerPanel(run, HEAL + 1)] })
            : t.hop('pg-a', 'pg-b', { wait: wait(HEAL), duration: 5, status: 'success', title: L('The link is back, the standby catches up', 'Đường mạng đã nối lại, standby đuổi kịp'), detail: L('`pg-a` never stopped being the only primary.', '`pg-a` chưa lúc nào thôi là primary duy nhất.'), state: [ledgerPanel(run, HEAL + 1)] }),
      );
    }

    events.sort((a, b) => a.at - b.at || a.order - b.order);
    for (const event of events) {
      t.phase(label(clock(event.at).slice(0, 5)));
      event.emit();
    }
    const verdict = failoverVerdict(run);
    t.phase(label('20:20'));
    t.local(run.promotedAt === undefined ? 'pg-a' : 'pg-b', { wait: wait(END), status: verdict.ok ? 'success' : 'error', title: L('Ten minutes, counted up', 'Tổng kết mười phút'), detail: incidentSummary(run), state: [ledgerPanel(run, END), resultPanel(run)] });
  }

  const verdicts = runs.map(failoverVerdict);
  const ok = verdicts.every((verdict) => verdict.ok);
  const facts: Record<string, string | number | boolean> = {};
  for (const run of runs) {
    const prefix = run.incident === 'partition' ? 'partition' : 'zone';
    facts[`${prefix}TwoPrimaries`] = run.twoPrimaries;
    facts[`${prefix}Lost`] = run.lost;
    facts[`${prefix}Gap`] = run.gap ?? -1;
    facts[`${prefix}SharedIds`] = run.sharedIds?.count ?? 0;
    facts[`${prefix}Oversold`] = run.oversold;
  }
  return t.build({ ok, code: verdicts.find((verdict) => !verdict.ok)?.code ?? 'fenced', summary: join(...runs.map(incidentSummary)) }, facts);
}

// --- Challenge -----------------------------------------------------------------------------

type Runs = Record<Incident, FailoverRun>;

const FEEDBACK: Record<FailoverFix, (runs: Runs) => LocalizedText> = {
  'more-checks': ({ partition, 'zone-loss': zone }) =>
    say(
      'More patience only moves the moment of the mistake. The partition outlasts {n} checks as well: `pg-b` is promoted at {clock} instead of about 20:12, and there are still two primaries for {two} s and {ids} ids used twice. And when az-a really dies, nobody can order for {gap} s, over the 60 s limit. No timeout, however long, can tell “dead” from “unreachable”.',
      'Kiên nhẫn hơn chỉ dời thời điểm mắc lỗi. Phân vùng mạng vẫn dài hơn {n} lượt kiểm tra: `pg-b` được promote lúc {clock} thay vì khoảng 20:12, vẫn có hai primary suốt {two} giây và {ids} mã đơn bị dùng hai lần. Còn khi az-a chết thật, suốt {gap} giây không ai đặt hàng được, vượt giới hạn 60 giây. Không timeout nào, dù dài đến đâu, phân biệt được “đã chết” với “không liên lạc được”.',
      { n: partition.variant.checks, clock: clock(partition.promotedAt ?? 0), two: partition.twoPrimaries, ids: digits(partition.sharedIds?.count ?? 0), gap: zone.gap ?? 0 },
    ),
  'ssh-stop': ({ partition }) =>
    say(
      'Fencing the old primary before promoting is the right idea, but this fence crosses the broken network: SSH times out after {s} s, the script promotes anyway, and there are two primaries for {two} s. If it refused to go on without SSH, it could never fail over from a dead zone either. A fence has to work when the old primary cannot be reached: it must stop by itself (a lease it cannot renew, a watchdog), or something every write passes through must reject it (a fencing token).',
      'Rào chắn (fencing) primary cũ trước khi promote là ý tưởng đúng, nhưng rào chắn này lại phải đi qua đoạn mạng đang hỏng: SSH timeout sau {s} giây, script vẫn promote, và có hai primary suốt {two} giây. Nếu nó từ chối đi tiếp khi SSH thất bại, nó cũng không bao giờ failover được khỏi một zone đã chết. Rào chắn phải hoạt động ngay cả khi không liên lạc được với primary cũ: hoặc nó tự dừng (một lease không gia hạn được, một watchdog), hoặc thứ mà mọi lượt ghi đi qua phải từ chối nó (fencing token).',
      { s: SSH_TIMEOUT, two: partition.twoPrimaries },
    ),
  'uuid-ids': ({ partition }) =>
    say(
      'The ids stop colliding, so the two sets of rows could be copied into one table. But there are still two primaries for {two} s, each enforcing its rules against its own copy only: {over} units of `{sku}` were sold that do not exist. Unique constraints, balances and stock all need one history. UUIDs make a merge possible; they do not make it correct.',
      'Mã đơn không còn đụng nhau, nên có thể chép hai tập dòng vào chung một bảng. Nhưng vẫn có hai primary suốt {two} giây, mỗi bên chỉ kiểm tra quy tắc trên bản sao của riêng mình: {over} chiếc `{sku}` không tồn tại đã được bán ra. Ràng buộc unique, số dư và tồn kho đều cần một lịch sử duy nhất. UUID khiến việc trộn trở nên khả thi, chứ không khiến nó đúng.',
      { two: partition.twoPrimaries, over: digits(partition.oversold), sku: HOT_SKU },
    ),
  'two-votes': ({ partition, 'zone-loss': zone }) =>
    say(
      'The partition is now harmless: the monitors cannot agree, nobody is promoted, and the edge moves everyone to az-a within {gap} s. But the vote needs two out of two. When az-a loses power its monitor goes with it, so `pg-b` is never promoted and orders are {zone} accepted again. Two voters tolerate zero failures, exactly like one. A majority that survives losing a zone needs three voters in three zones; the third can be a small witness with no data.',
      'Phân vùng mạng giờ trở nên vô hại: hai monitor không thống nhất được, không ai được promote, và biên mạng chuyển mọi người sang az-a trong {gap} giây. Nhưng cuộc bỏ phiếu cần đủ hai trên hai. Khi az-a mất điện, monitor ở đó cũng mất theo, nên `pg-b` không bao giờ được promote và đơn hàng {zone} được nhận trở lại. Hai phiếu không chịu được lỗi nào, y như một phiếu. Muốn có đa số sau khi mất một zone thì cần ba phiếu ở ba zone; phiếu thứ ba có thể là một witness nhỏ không chứa dữ liệu.',
      { gap: partition.gap ?? 0, zone: gapText(zone) },
    ),
  'quorum-lease': ({ partition, 'zone-loss': zone }) =>
    say(
      'One key in etcd now decides who is the primary, and etcd needs two of its three members to change it. Cut off, `pg-a` cannot renew the key and makes itself read-only at {demoted}; the key expires at {expired} and `pg-b` takes over at {promoted}. The two are never writable together. `synchronous_mode` covers the seconds in between: `pg-a` could not acknowledge what `pg-b` had not received, so no acknowledged order is lost in either replay. The price is stated in the numbers: {gap} s without orders in the partition and {zoneGap} s when the zone dies, plus one round trip between zones on every commit. You chose consistency over availability during a partition, on purpose.',
      'Giờ một key trong etcd quyết định ai là primary, và etcd cần hai trên ba thành viên để đổi key đó. Khi bị cắt rời, `pg-a` không gia hạn được key nên tự chuyển sang chỉ đọc lúc {demoted}; key hết hạn lúc {expired} và `pg-b` tiếp quản lúc {promoted}. Không lúc nào cả hai cùng nhận ghi. `synchronous_mode` lo những giây ở giữa: `pg-a` không thể xác nhận thứ mà `pg-b` chưa nhận được, nên cả hai lần phát lại đều không mất đơn nào đã xác nhận. Cái giá hiện rõ trong các con số: {gap} giây không nhận được đơn khi mạng bị phân vùng và {zoneGap} giây khi zone chết, cộng thêm một vòng đi về giữa hai zone cho mỗi lượt commit. Bạn đã chủ động chọn nhất quán thay vì sẵn sàng khi có phân vùng.',
      { demoted: clock(partition.demotedAt ?? 0), expired: clock(partition.keyExpiresAt ?? 0), promoted: clock(partition.promotedAt ?? 0), gap: partition.gap ?? 0, zoneGap: zone.gap ?? 0 },
    ),
};

const FIX_IDS = Object.keys(FEEDBACK) as FailoverFix[];

export const twoPrimaries: ChallengeDefinition = {
  brief: L(
    'During the 20:00 flash sale the network between `az-a` and the other zones failed for six minutes, from 20:12 to 20:18. The dashboards stayed mostly green: orders kept coming in, and the on-call engineer was relieved to see that the failover script had “worked”. At 20:20 the warehouse reports two different orders with the same number, and the flash-sale item has sold more units than were ever in stock. Orders are frozen while you find out what happened. PostgreSQL runs as `pg-a` (primary, `az-a`) with one streaming standby `pg-b` (`az-b`).',
    'Trong đợt flash sale 20:00, mạng giữa `az-a` và các zone khác bị đứt sáu phút, từ 20:12 tới 20:18. Các dashboard gần như vẫn xanh: đơn vẫn đổ về, và kỹ sư trực thở phào khi thấy script failover đã “hoạt động”. Lúc 20:20, kho báo có hai đơn khác nhau mang cùng một số, và món hàng flash sale đã bán nhiều hơn số từng có trong kho. Việc nhận đơn bị đóng băng trong lúc bạn tìm hiểu chuyện gì đã xảy ra. PostgreSQL chạy `pg-a` (primary, `az-a`) cùng một streaming standby `pg-b` (`az-b`).',
  ),
  objective: L(
    'Change the failover so that replaying the same partition, **and** a real loss of `az-a`, never leaves two writable primaries, never loses an acknowledged order, and accepts every order again within 60 s.',
    'Thay đổi cơ chế failover sao cho khi phát lại đúng phân vùng mạng đó **và** một lần mất `az-a` thật sự, không lúc nào có hai primary cùng nhận ghi, không mất đơn nào đã xác nhận, và mọi đơn lại được nhận trong vòng 60 giây.',
  ),
  symptom: () => failoverTrace([baseline()], 'backend-sda-two-primaries'),
  diagnostics: [
    { id: 'roles', label: L('Role and timeline of each node', 'Vai trò và timeline của từng node'), command: 'psql -c "SELECT pg_is_in_recovery(), pg_walfile_name(pg_current_wal_lsn()), …"', run: () => rolesOutput(baseline()) },
    { id: 'monitor', label: L('The failover monitor: journal and script', 'Monitor failover: journal và script'), command: 'journalctl -u pg-failover; cat /opt/ops/pg-failover.sh', run: () => monitorOutput(baseline()) },
    { id: 'logs', label: L('PostgreSQL logs on both nodes', 'Log PostgreSQL trên cả hai node'), command: 'tail /var/log/postgresql/postgresql-17-main.log', run: () => logsOutput(baseline()) },
    { id: 'probes', label: L('Reachability of each node, seen from each zone', 'Khả năng kết nối tới từng node, nhìn từ mỗi zone'), command: 'promtool query instant … avg_over_time(probe_success[10m])', run: () => probesOutput() },
    { id: 'writers', label: L('Who wrote where since 20:12', 'Ai đã ghi vào đâu từ 20:12'), command: 'psql -c "SELECT app_zone, count(*) … GROUP BY app_zone"', run: () => writersOutput(baseline()) },
    { id: 'overlap', label: L('Order ids and stock on both nodes', 'Mã đơn và tồn kho trên cả hai node'), command: 'comm -12 <(ids pg-a) <(ids pg-b) | wc -l', run: () => overlapOutput(baseline()) },
  ],
  fixes: [
    { id: 'more-checks', label: L('Promote only after 20 failed checks instead of 3', 'Chỉ promote sau 20 lượt kiểm tra lỗi thay vì 3') },
    { id: 'ssh-stop', label: L('Before promoting, have the script stop PostgreSQL on `pg-a` over SSH, and carry on if SSH fails', 'Trước khi promote, cho script dừng PostgreSQL trên `pg-a` qua SSH, và đi tiếp nếu SSH thất bại') },
    { id: 'uuid-ids', label: L('Generate order ids as UUIDs so the two databases can be merged afterwards', 'Sinh mã đơn bằng UUID để sau đó trộn được hai cơ sở dữ liệu') },
    { id: 'two-votes', label: L('Run a second monitor in `az-a` and promote only when both agree', 'Chạy thêm một monitor ở `az-a` và chỉ promote khi cả hai đồng ý') },
    { id: 'quorum-lease', label: L('Replace the script with Patroni on both nodes, a three-member etcd (one per zone) holding the leader key, and `synchronous_mode: true`', 'Thay script bằng Patroni trên cả hai node, một cụm etcd ba thành viên (mỗi zone một) giữ leader key, và `synchronous_mode: true`') },
  ],
  attempt(fixId) {
    const fix = FIX_IDS.find((id) => id === fixId);
    const runs: Runs = { partition: runFailover('partition', fix), 'zone-loss': runFailover('zone-loss', fix) };
    const trace = failoverTrace([runs.partition, runs['zone-loss']], `backend-sda-two-primaries-${fix ?? 'none'}`);
    return { solved: trace.outcome.ok, trace, feedback: fix ? FEEDBACK[fix](runs) : L('Nothing changed.', 'Không có gì thay đổi.') };
  },
  hints: [
    L('Ask both nodes whether they are standbys, and compare the first eight digits of their WAL file names. That is the timeline.', 'Hãy hỏi cả hai node xem chúng có phải standby không, rồi so tám chữ số đầu trong tên file WAL. Đó chính là timeline.'),
    L('How long had `pg-a` been running when the monitor declared it dead, and who could still reach it? What does a timeout prove?', 'Khi monitor tuyên bố `pg-a` đã chết thì nó đã chạy được bao lâu, và ai vẫn tới được nó? Một lần timeout chứng minh được điều gì?'),
    L('Two things have to hold: only a majority may choose a new primary, and the old one must stop **on its own** when it loses touch with that majority. How many voters does a majority need if one zone may disappear?', 'Phải bảo đảm hai điều: chỉ đa số mới được chọn primary mới, và primary cũ phải **tự** dừng khi mất liên lạc với đa số đó. Nếu một zone có thể biến mất thì cần bao nhiêu phiếu để vẫn còn đa số?'),
  ],
  solution: L(
    'This is a **split brain**. The monitor sat in `az-b` and treated “I cannot reach `pg-a`” as “`pg-a` is dead”. During the partition `pg-a` was healthy and still took orders from the pods in its own zone, so promoting `pg-b` created a second primary. Each had its own timeline, its own sequence and its own stock, and `target_session_attrs=read-write` led each zone’s pods to whichever primary they could reach. When the link came back nothing merged, because PostgreSQL cannot merge two timelines: one side has to be rewound, and its acknowledged orders replayed by hand. No timeout can separate a dead node from an unreachable one, so the decision needs two properties. **Only a majority may decide**: with three voters in three zones, at most one side of any partition can elect a leader, and losing one zone still leaves two votes. **The old leader must stop without being told**: Patroni’s leader key expires after `ttl` (30 s), and a primary that cannot renew it demotes itself first, since `loop_wait + 2 × retry_timeout` may not exceed `ttl`. A hardware or kernel watchdog covers the case where Patroni itself hangs. `synchronous_mode` then makes sure that whatever was acknowledged exists on the node that takes over. Where a stale leader might still reach shared storage, add a **fencing token**: number the leases and have the storage refuse a number lower than the highest it has seen. Finally, clean up tonight’s damage: keep the timeline with more to lose, export the other side’s orders since 20:12, re-enter them with new ids, cancel what was oversold, and rebuild the losing node with `pg_rewind` or a new base backup.',
    'Đây là **split brain**. Monitor nằm ở `az-b` và coi “tôi không tới được `pg-a`” là “`pg-a` đã chết”. Trong lúc mạng bị phân vùng, `pg-a` vẫn khoẻ và vẫn nhận đơn từ các pod cùng zone, nên việc promote `pg-b` tạo ra một primary thứ hai. Mỗi bên có timeline riêng, sequence riêng và tồn kho riêng, còn `target_session_attrs=read-write` dẫn pod của mỗi zone tới primary nào chúng với tới được. Khi mạng nối lại, không có gì được trộn, vì PostgreSQL không thể trộn hai timeline: một bên phải bị tua lại, và các đơn đã xác nhận của bên đó phải được nhập lại bằng tay. Không timeout nào tách được node đã chết khỏi node không liên lạc được, nên quyết định này cần hai tính chất. **Chỉ đa số mới được quyết định**: với ba phiếu ở ba zone, nhiều nhất một phía của bất kỳ phân vùng nào bầu được leader, và mất một zone vẫn còn hai phiếu. **Leader cũ phải tự dừng mà không cần ai báo**: leader key của Patroni hết hạn sau `ttl` (30 giây), và một primary không gia hạn được sẽ tự hạ cấp trước đó, vì `loop_wait + 2 × retry_timeout` không được vượt quá `ttl`. Một watchdog phần cứng hoặc của kernel lo trường hợp chính Patroni bị treo. Sau đó `synchronous_mode` bảo đảm mọi thứ đã được xác nhận đều có mặt trên node tiếp quản. Ở những nơi leader cũ vẫn có thể chạm tới storage dùng chung, hãy thêm **fencing token**: đánh số các lease và để storage từ chối số nào nhỏ hơn số lớn nhất nó từng thấy. Cuối cùng, dọn dẹp thiệt hại tối nay: giữ lại timeline mà nếu mất sẽ thiệt hại nhiều hơn, xuất các đơn của phía kia từ 20:12, nhập lại với mã mới, huỷ phần bán lố, và dựng lại node bị loại bằng `pg_rewind` hoặc một base backup mới.',
  ),
};
