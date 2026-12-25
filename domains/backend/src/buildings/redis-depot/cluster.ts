/**
 * Redis Cluster key placement: CRC16 (XMODEM) of the key, or of its hash tag,
 * modulo 16384, and a cluster of equal slot ranges.
 */

export const SLOTS = 16_384;

export function crc16(text: string): number {
  let crc = 0;
  for (const byte of new TextEncoder().encode(text)) {
    crc ^= byte << 8;
    for (let bit = 0; bit < 8; bit += 1) crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
  }
  return crc;
}

/** The part of a key that is hashed: what stands between the first `{` and the next `}`, unless that is empty. */
export function hashed(key: string): string {
  const open = key.indexOf('{');
  if (open === -1) return key;
  const close = key.indexOf('}', open + 1);
  return close <= open + 1 ? key : key.slice(open + 1, close);
}

export const keySlot = (key: string): number => crc16(hashed(key)) % SLOTS;

export interface Shard {
  name: string;
  address: string;
  from: number;
  to: number;
}

export function shards(count: number): Shard[] {
  return Array.from({ length: count }, (_, index) => ({
    name: `redis-${index + 1}`,
    address: `192.0.2.${21 + index}:6379`,
    from: Math.round((index * SLOTS) / count),
    to: Math.round(((index + 1) * SLOTS) / count) - 1,
  }));
}

export function shardOf(cluster: Shard[], slot: number): Shard {
  const found = cluster.find((shard) => slot >= shard.from && slot <= shard.to);
  if (!found) throw new Error(`no shard serves slot ${slot}`);
  return found;
}
