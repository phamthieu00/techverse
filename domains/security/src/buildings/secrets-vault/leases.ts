import { L } from '@techverse/i18n';
import type { TraceLink, TraceNode } from '@techverse/lab-engine';

/**
 * A deterministic model of an application that lives on Vault leases. Two
 * clocks run side by side: the lease of the database credential, and the
 * Vault token that asked for it. When the token ends, Vault revokes every
 * lease the token created, whatever the lease itself still promised.
 *
 * All times are minutes. Simplifications, which the lesson states as well:
 *   - Token and credential are obtained at the same moment, and renewed on
 *     the same schedule.
 *   - A client that replaces its credential does so as soon as a renewal
 *     grants less than it asked for, not at the last moment.
 *   - Revocation takes no time.
 */

export const HOUR = 60;
export const DAY = 24 * HOUR;

/** What the application does when a renewal no longer extends anything. */
export type AtTheCap = 'keep' | 'restart' | 'replace';

export interface Leasing {
  tokenTtl: number;
  tokenMax: number;
  leaseTtl: number;
  leaseMax: number;
  /** Fraction of the TTL after which a renewal is sent. */
  renewAt: number;
  atCap: AtTheCap;
}

export interface Renewal {
  /** Minutes after the login. */
  at: number;
  /** What Vault answers as the new duration. */
  tokenGranted: number;
  leaseGranted: number;
}

/** Vault never grants more than what is left until the maximum. */
export const granted = (ttl: number, max: number, age: number): number => Math.max(0, Math.min(ttl, max - age));

/** The renewals of one login, until one of the two clocks cannot be extended any further. */
export function renewals(l: Leasing): Renewal[] {
  const list: Renewal[] = [];
  const step = Math.min(l.tokenTtl, l.leaseTtl) * l.renewAt;
  for (let at = step; at < Math.min(l.tokenMax, l.leaseMax); at += step) {
    const renewal = { at, tokenGranted: granted(l.tokenTtl, l.tokenMax, at), leaseGranted: granted(l.leaseTtl, l.leaseMax, at) };
    list.push(renewal);
    if (renewal.tokenGranted < l.tokenTtl || renewal.leaseGranted < l.leaseTtl) break;
  }
  return list;
}

export interface CredentialEnd {
  at: number;
  because: 'token' | 'lease';
}

/** The moment at which Postgres stops accepting the login, however diligently it was renewed. */
export function endOfCredential(l: Leasing): CredentialEnd {
  return l.tokenMax < l.leaseMax ? { at: l.tokenMax, because: 'token' } : { at: l.leaseMax, because: 'lease' };
}

export interface Life {
  /** Minutes after the start at which the application can no longer log in; undefined when that never happens. */
  lostAt?: number;
  because?: CredentialEnd['because'];
  /** Credentials taken over during the horizon, the first one included. */
  credentials: number;
  /** Restarts that cut requests in flight. */
  restarts: number;
}

export function live(l: Leasing, horizon: number): Life {
  const end = endOfCredential(l);
  if (l.atCap === 'keep') return end.at < horizon ? { lostAt: end.at, because: end.because, credentials: 1, restarts: 0 } : { credentials: 1, restarts: 0 };
  const handover = renewals(l).at(-1)?.at ?? Math.min(l.tokenTtl, l.leaseTtl) * l.renewAt;
  const credentials = Math.ceil(horizon / handover);
  return { credentials, restarts: l.atCap === 'restart' ? credentials - 1 : 0 };
}

/** Worst case: Vault goes away just before a renewal was due. This much time is left on the clocks. */
export const outageMargin = (l: Leasing): number => Math.min(l.tokenTtl, l.leaseTtl) * (1 - l.renewAt);

// --- Policies -------------------------------------------------------------------------------

/** Vault path matching, for the two forms used here: an exact path, or a prefix that ends in `*`. */
export function pathAllowed(policy: readonly string[], path: string): boolean {
  return policy.some((rule) => (rule.endsWith('*') ? path.startsWith(rule.slice(0, -1)) : rule === path));
}

// --- Transit keys ---------------------------------------------------------------------------

export interface TransitKey {
  latest: number;
  minDecryption: number;
}

export const versionOf = (ciphertext: string): number => Number(/^vault:v(\d+):/.exec(ciphertext)?.[1] ?? 0);

/** The error text is the one of the transit engine. */
export function transitDecrypt(key: TransitKey, ciphertext: string): { ok: boolean; error?: string } {
  return versionOf(ciphertext) >= key.minDecryption ? { ok: true } : { ok: false, error: 'ciphertext or signature version is disallowed by policy (too old)' };
}

// --- Writing times --------------------------------------------------------------------------

/** 480 → `8h0m0s`, as Vault prints durations. */
export function duration(minutes: number): string {
  const seconds = Math.round(minutes * 60);
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  return `${h > 0 ? `${h}h` : ''}${h > 0 || m > 0 ? `${m}m` : ''}${seconds % 60}s`;
}

/** Minutes after midnight on `day` of December 2026, as a UTC timestamp. */
export function stamp(day: number, minutes: number): string {
  const two = (value: number) => String(value).padStart(2, '0');
  const whole = Math.floor(minutes);
  return `2026-12-${two(day + Math.floor(whole / DAY))}T${two(Math.floor((whole % DAY) / 60))}:${two(whole % 60)}:${two(Math.round((minutes - whole) * 60))}Z`;
}

// --- The stage ------------------------------------------------------------------------------

type NodeId = 'platform' | 'app' | 'fresh' | 'vault' | 'db' | 'thief' | 'operators';

const NODES: Record<NodeId, TraceNode> = {
  platform: { id: 'platform', kind: 'stage', label: L('Deployment tool', 'Công cụ triển khai'), caption: L('starts new servers', 'khởi tạo server mới'), position: { x: 0, y: 40 } },
  app: { id: 'app', kind: 'process', label: L('orders-app', 'orders-app'), caption: L('with Vault Agent', 'kèm Vault Agent'), position: { x: 0, y: 160 } },
  fresh: { id: 'fresh', kind: 'process', label: L('A new pod', 'Một pod mới'), caption: L('has nothing yet', 'chưa có gì'), position: { x: 0, y: 290 } },
  vault: { id: 'vault', kind: 'service', label: L('Vault', 'Vault'), caption: 'vault.shop.example:8200', position: { x: 320, y: 160 } },
  db: { id: 'db', kind: 'database', label: L('Postgres', 'Postgres'), caption: 'orders-db:5432', position: { x: 620, y: 160 } },
  thief: { id: 'thief', kind: 'user', label: L('Someone reading the job log', 'Kẻ đọc log của job'), caption: L('same network', 'cùng mạng'), position: { x: 320, y: -10 } },
  operators: { id: 'operators', kind: 'user', label: L('Three key holders', 'Ba người giữ khoá'), caption: L('of five', 'trong số năm người'), position: { x: 320, y: 320 } },
};

const PAIRS: [NodeId, NodeId, string][] = [
  ['platform', 'vault', 'HTTPS'],
  ['platform', 'app', 'SSH'],
  ['app', 'vault', 'HTTPS'],
  ['fresh', 'vault', 'HTTPS'],
  ['vault', 'db', 'SQL'],
  ['app', 'db', 'TCP 5432'],
  ['thief', 'vault', 'HTTPS'],
  ['operators', 'vault', 'HTTPS'],
];

export function vaultStage(ids: NodeId[]): { nodes: TraceNode[]; links: TraceLink[]; lanes: string[] } {
  return {
    nodes: ids.map((id) => NODES[id]),
    links: PAIRS.filter(([a, b]) => ids.includes(a) && ids.includes(b)).map(([a, b, label]) => ({ id: `${a}-${b}`, a, b, label })),
    lanes: ids,
  };
}
