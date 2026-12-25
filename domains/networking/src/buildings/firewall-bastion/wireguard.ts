import { contains, parseCidr, parseIp, type Cidr } from '../../sim';

/**
 * WireGuard’s cryptokey routing table: which prefix belongs to which peer. The
 * same table is read twice, by destination when sending and by source when
 * receiving. A prefix can belong to one peer only, so configuring it for a
 * second peer silently takes it away from the first.
 */
export interface Peer {
  id: string;
  allowedIps: string[];
}

export interface TableEntry {
  prefix: string;
  cidr: Cidr;
  peer: string;
}

export const splitList = (text: string) => text.split(',').map((item) => item.trim()).filter(Boolean);

/** Entries `wg` would refuse to parse. */
export const badEntries = (list: readonly string[]) => list.filter((item) => !/^\d/.test(item) || parseCidr(item) === null);

export function cryptokeyTable(peers: readonly Peer[]): TableEntry[] {
  const table = new Map<string, TableEntry>();
  for (const peer of peers) {
    for (const prefix of peer.allowedIps) {
      const cidr = parseCidr(prefix);
      if (!cidr) continue;
      const key = `${cidr.network}/${cidr.prefix}`;
      table.delete(key);
      table.set(key, { prefix, cidr, peer: peer.id });
    }
  }
  return [...table.values()];
}

/** The peer that owns an address: longest prefix first, like any routing table. */
export function peerFor(table: readonly TableEntry[], address: string): TableEntry | null {
  const ip = parseIp(address);
  if (ip === null) return null;
  return table.filter((entry) => contains(entry.cidr, ip)).reduce<TableEntry | null>((best, entry) => (best && best.cidr.prefix >= entry.cidr.prefix ? best : entry), null);
}

export const prefixesOf = (table: readonly TableEntry[], peer: string) => table.filter((entry) => entry.peer === peer).map((entry) => entry.prefix);

/** Header bytes in front of and behind the inner packet. */
export const OVERHEAD = {
  /** Type, reserved bytes, receiver index, counter (16) and the Poly1305 tag (16). */
  wireguard: 32,
  udp: 8,
  ipv4: 20,
  ipv6: 40,
} as const;
export const OVER_IPV4 = OVERHEAD.wireguard + OVERHEAD.udp + OVERHEAD.ipv4;
export const OVER_IPV6 = OVERHEAD.wireguard + OVERHEAD.udp + OVERHEAD.ipv6;

/** The inner packet is padded to a multiple of 16 bytes, but never beyond the interface MTU. */
export const outerSize = (inner: number, mtu: number) => Math.min(mtu, Math.ceil(inner / 16) * 16) + OVER_IPV4;

/** Constants of the protocol, in seconds (linux/drivers/net/wireguard/messages.h). */
export const TIMERS = { rekeyAfter: 120, rejectAfter: 180, rekeyTimeout: 5, passiveKeepalive: 10 } as const;

/** UDP payload sizes of the two handshake messages. */
export const HANDSHAKE_BYTES = { initiation: 148, response: 92 } as const;
