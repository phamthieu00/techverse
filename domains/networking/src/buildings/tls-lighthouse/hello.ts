/**
 * How large a ClientHello is and how many TCP segments it needs. The key share
 * sizes are fixed by the standards (RFC 7748, RFC 10024); `base` is everything
 * else in the hello, which differs from client to client.
 */
export type ShareGroup = 'X25519' | 'X25519MLKEM768' | 'secp256r1';

/** Bytes of public key material the client sends for each group. */
export const CLIENT_SHARE: Record<ShareGroup, number> = { X25519: 32, X25519MLKEM768: 1184 + 32, secp256r1: 65 };
/** And what the server answers with: an ML-KEM ciphertext instead of a key. */
export const SERVER_SHARE: Record<ShareGroup, number> = { X25519: 32, X25519MLKEM768: 1088 + 32, secp256r1: 65 };
/** Group identifier and length in front of every key share entry. */
const SHARE_HEADER = 4;

export const helloBytes = (base: number, shares: readonly ShareGroup[]) => shares.reduce((sum, group) => sum + SHARE_HEADER + CLIENT_SHARE[group], base);

/** Payload sizes of the TCP segments that carry `bytes`. */
export function segments(bytes: number, mss: number): number[] {
  const out: number[] = [];
  for (let left = bytes; left > 0; left -= mss) out.push(Math.min(left, mss));
  return out;
}
