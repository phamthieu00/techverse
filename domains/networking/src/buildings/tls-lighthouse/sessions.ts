/**
 * What a returning visitor costs, and what a stolen ticket key reveals, for a
 * TLS 1.3 service on two edge servers. Tickets are stateless: the server
 * encrypts the resumption secret with its ticket key and hands it to the
 * client, so whoever holds that key can open the ticket.
 */
export type Group = 'X25519' | 'X25519MLKEM768';

export interface SessionPolicy {
  /** `per-server`: each server makes up its own key at start-up. `shared`: both read the same key file. */
  ticketKeys: 'per-server' | 'shared';
  /** Hours between key changes, with the previous key kept for decryption. 0 means never. */
  rotateHours: number;
  lifetimeHours: number;
  pskMode: 'psk_ke' | 'psk_dhe_ke';
  earlyData: 'off' | 'safe' | 'all';
  group: Group;
}

/** RFC 8446, section 4.6.1: servers must not use a longer lifetime. */
export const MAX_LIFETIME_HOURS = 168;
/** How long the attacker has been recording when the ticket key is stolen. */
export const RECORDED_HOURS = 720;

export interface Visit {
  /** Hour at which the ticket was issued, and hours until the visitor returns. */
  issued: number;
  gap: number;
  /** The load balancer sends every second visitor to the other server. */
  otherServer: boolean;
  method: 'GET' | 'POST';
}

const GAPS = [0.1, 0.3, 0.5, 1, 1.5, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 16, 26, 40, 90];
export const VISITS: Visit[] = GAPS.map((gap, index) => ({ issued: (index * 5) % 24, gap, otherServer: index % 2 === 1, method: index % 10 === 7 ? 'POST' : 'GET' }));

export type Miss = 'expired' | 'unknown-key' | 'key-rotated';

/** Can the server that gets the returning visitor open the ticket? */
export function openTicket(policy: SessionPolicy, visit: Visit): Miss | null {
  if (visit.gap > policy.lifetimeHours) return 'expired';
  if (policy.ticketKeys === 'per-server' && visit.otherServer) return 'unknown-key';
  if (policy.rotateHours > 0) {
    const generations = Math.floor((visit.issued + visit.gap) / policy.rotateHours) - Math.floor(visit.issued / policy.rotateHours);
    // Two keys are kept: the current one and the one before it.
    if (generations > 1) return 'key-rotated';
  }
  return null;
}

export const usesEarlyData = (policy: SessionPolicy, visit: Visit) => openTicket(policy, visit) === null && (policy.earlyData === 'all' || (policy.earlyData === 'safe' && visit.method === 'GET'));

export interface SessionReport {
  policy: SessionPolicy;
  resumed: number;
  early: number;
  /** Orders that a replayed first flight would place a second time. */
  duplicated: number;
  misses: Record<Miss, number>;
  /** Hours of recorded tickets the stolen key opens. */
  exposedHours: number;
  /** What the opened tickets reveal: whole sessions, early requests only, or nothing. */
  exposed: 'sessions' | 'early-requests' | 'nothing';
  /** Would recorded traffic open if X25519 were broken one day? */
  quantumSafe: boolean;
}

export function assess(policy: SessionPolicy): SessionReport {
  const misses: Record<Miss, number> = { expired: 0, 'unknown-key': 0, 'key-rotated': 0 };
  for (const visit of VISITS) {
    const miss = openTicket(policy, visit);
    if (miss) misses[miss] += 1;
  }
  const early = VISITS.filter((visit) => usesEarlyData(policy, visit));
  return {
    policy,
    resumed: VISITS.length - misses.expired - misses['unknown-key'] - misses['key-rotated'],
    early: early.length,
    duplicated: early.filter((visit) => visit.method === 'POST').length,
    misses,
    exposedHours: policy.rotateHours === 0 ? RECORDED_HOURS : Math.min(RECORDED_HOURS, policy.rotateHours * 2),
    exposed: policy.pskMode === 'psk_ke' ? 'sessions' : policy.earlyData === 'off' ? 'nothing' : 'early-requests',
    quantumSafe: policy.group === 'X25519MLKEM768',
  };
}
