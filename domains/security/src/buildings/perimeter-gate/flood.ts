import { L } from '@techverse/i18n';
import type { TraceLink, TraceNode } from '@techverse/lab-engine';

/**
 * A deterministic model of what a flood uses up, one resource at a time:
 *
 *   - the link into the data centre (bits per second);
 *   - the table of half-open and tracked connections (packets per second);
 *   - the connection slots of a web server (slow requests);
 *   - application instances and the database connections behind them.
 *
 * Everything is steady-state arithmetic: arrival rate times holding time.
 * The attack sizes are examples, not measurements.
 */

// --- Bandwidth ------------------------------------------------------------------------------

/** Share of all packets that still gets through a link when more arrives than fits. */
export function linkShare(offeredGbps: number, linkGbps: number): number {
  return offeredGbps <= linkGbps ? 1 : linkGbps / offeredGbps;
}

/** What reflectors send to the victim for each Gbit/s of forged queries. */
export const amplified = (queriesGbps: number, factor: number): number => queriesGbps * factor;

// --- Connection state -----------------------------------------------------------------------

/** Entries a table holds when each one stays for `holdSeconds`. */
export const held = (perSecond: number, holdSeconds: number): number => perSecond * holdSeconds;

export const SYN_FLOOD_PPS = 50_000;
export const SYN_BACKLOG = 1024;
/** tcp_synack_retries = 5: a half-open connection is given up after 63 seconds. */
export const SYN_HOLD = 63;
export const CONNTRACK_MAX = 262_144;
/** nf_conntrack_tcp_timeout_syn_recv */
export const CONNTRACK_SYN_HOLD = 60;

export const SLOW_CLIENTS_PER_SECOND = 200;
/** nginx: worker_processes 4, worker_connections 1024 */
export const CONNECTION_SLOTS = 4 * 1024;

// --- The application behind the edge --------------------------------------------------------

export type LimitKey = 'none' | 'ip' | 'ip-search' | 'cookie';

export interface EdgePolicy {
  front: 'direct' | 'cdn';
  origin: 'open' | 'host-header' | 'cdn-only';
  key: LimitKey;
  /** Requests per minute and key. */
  limit: number;
  action: 'throttle' | 'block';
  maxInstances: number;
}

export const SALE = {
  linkGbps: 10,
  volumetricGbps: 200,
  customersRps: 900,
  bots: 4000,
  /** Search requests per bot and minute. */
  botPerMinute: 300,
  /** A mobile carrier puts 300 customers behind one address. */
  carrierPerMinute: 600,
  carrierSearchPerMinute: 90,
  instanceRps: 250,
  dbPerInstance: 20,
  dbMax: 500,
  blockMinutes: 10,
} as const;

export interface SaleResult {
  linkShare: number;
  /** Bot requests per second that reach the application. */
  botRps: number;
  bypassed: boolean;
  carrierBlocked: boolean;
  needed: number;
  running: number;
  served: boolean;
  dbAtCeiling: number;
}

/** Bot requests per second that pass the limiter. */
export function passingBots(policy: Pick<EdgePolicy, 'key' | 'limit' | 'action'>): number {
  const all = (SALE.bots * SALE.botPerMinute) / 60;
  // A bot that sends no cookie is a new client on every request.
  if (policy.key === 'none' || policy.key === 'cookie' || policy.limit >= SALE.botPerMinute) return all;
  if (policy.action === 'throttle') return (SALE.bots * policy.limit) / 60;
  // Each bot spends its budget, then sits out the block, then starts again.
  const cycleMinutes = policy.limit / SALE.botPerMinute + SALE.blockMinutes;
  return (SALE.bots * policy.limit) / cycleMinutes / 60;
}

export function survive(policy: EdgePolicy): SaleResult {
  const share = policy.front === 'cdn' ? 1 : linkShare(SALE.volumetricGbps, SALE.linkGbps);
  const bypassed = policy.origin !== 'cdn-only';
  const botRps = Math.round(bypassed ? passingBots({ key: 'none', limit: 0, action: 'block' }) : passingBots(policy));
  const carrierRate = policy.key === 'ip' ? SALE.carrierPerMinute : policy.key === 'ip-search' ? SALE.carrierSearchPerMinute : 0;
  const needed = Math.ceil((SALE.customersRps + botRps) / SALE.instanceRps);
  const running = Math.min(needed, policy.maxInstances);
  return {
    linkShare: share,
    botRps,
    bypassed,
    carrierBlocked: carrierRate > policy.limit,
    needed,
    running,
    served: needed <= policy.maxInstances && running * SALE.dbPerInstance <= SALE.dbMax,
    dbAtCeiling: policy.maxInstances * SALE.dbPerInstance,
  };
}

// --- The stage ------------------------------------------------------------------------------

type NodeId = 'attacker' | 'customers' | 'reflectors' | 'cdn' | 'origin' | 'db';

const NODES: Record<NodeId, TraceNode> = {
  attacker: { id: 'attacker', kind: 'user', label: L('Botnet', 'Botnet'), caption: L('thousands of machines', 'hàng nghìn máy'), position: { x: 0, y: 40 } },
  customers: { id: 'customers', kind: 'client', label: L('Customers', 'Khách hàng'), caption: L('ordinary traffic', 'lưu lượng bình thường'), position: { x: 0, y: 220 } },
  reflectors: { id: 'reflectors', kind: 'dns', label: L('Open DNS resolvers', 'Các DNS resolver mở'), caption: L('owned by strangers', 'của người khác'), position: { x: 250, y: 0 } },
  cdn: { id: 'cdn', kind: 'loadbalancer', label: L('CDN edge', 'Biên CDN'), caption: 'anycast', position: { x: 280, y: 130 } },
  origin: { id: 'origin', kind: 'server', label: L('Origin', 'Origin'), caption: '203.0.113.10', position: { x: 540, y: 130 } },
  db: { id: 'db', kind: 'database', label: L('Database', 'Database'), caption: 'max_connections = 500', position: { x: 780, y: 130 } },
};

const PAIRS: [NodeId, NodeId][] = [
  ['attacker', 'reflectors'],
  ['reflectors', 'origin'],
  ['attacker', 'cdn'],
  ['customers', 'cdn'],
  ['cdn', 'origin'],
  ['attacker', 'origin'],
  ['customers', 'origin'],
  ['origin', 'db'],
];

export function floodStage(ids: NodeId[]): { nodes: TraceNode[]; links: TraceLink[]; lanes: string[] } {
  return {
    nodes: ids.map((id) => NODES[id]),
    links: PAIRS.filter(([a, b]) => ids.includes(a) && ids.includes(b)).map(([a, b]) => ({ id: `${a}-${b}`, a, b })),
    lanes: ids,
  };
}

export const percent = (share: number): string => `${Math.round(share * 100)}%`;
/** 20000 → "20,000": the same in both languages, as a tool prints it. */
export const grouped = (value: number): string => Math.round(value).toLocaleString('en-US');
