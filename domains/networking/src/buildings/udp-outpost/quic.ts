/**
 * Small deterministic pieces of QUIC version 1 (RFC 9000, RFC 9001, RFC 9114)
 * that the HTTP/3 units share: when a byte becomes readable after a loss, how
 * many round trips a handshake needs under the anti-amplification limit, and
 * how a connection ID looks.
 *
 * Simplified on purpose: every datagram is 1,200 bytes, acknowledgements are
 * free, the ClientHello fits in one datagram (browsers that send a hybrid
 * post-quantum key share need two, which also doubles the server's first
 * budget), and nothing but the named packet is ever lost.
 */

export const DATAGRAM = 1200;
/** RFC 9000, section 8.1: before the address is validated, at most three times the bytes received. */
export const AMPLIFICATION = 3;
/** Room for CRYPTO data in one datagram, after packet headers, frame headers and the authentication tag. */
const CRYPTO_ROOM = 1140;

export interface Chain {
  /** Certificates as sent, in DER bytes. */
  bytes: number;
  /** The signature in CertificateVerify. */
  signature: number;
}

export const CHAINS = {
  /** An RSA leaf, an RSA intermediate and a cross-signed root that no current client needs. */
  long: { bytes: 4600, signature: 264 },
  /** An ECDSA leaf and an ECDSA intermediate. */
  short: { bytes: 2000, signature: 80 },
} as const satisfies Record<string, Chain>;

/** ServerHello, EncryptedExtensions, Certificate, CertificateVerify and Finished. */
export const serverFlightBytes = (chain: Chain) => 122 + 100 + chain.bytes + chain.signature + 36;
export const serverDatagrams = (chain: Chain) => Math.ceil(serverFlightBytes(chain) / CRYPTO_ROOM);

export interface Handshake {
  /** Datagrams the server needs for its flight. */
  needed: number;
  /** Datagrams it may send before the client's address is validated. */
  allowed: number;
  /** Round trips until the client can send a 1-RTT request. */
  roundTrips: number;
  blocked: boolean;
}

/** A Retry costs a round trip and validates the address, so afterwards the limit no longer applies. */
export function handshake(chain: Chain, retry: boolean): Handshake {
  const needed = serverDatagrams(chain);
  const allowed = AMPLIFICATION;
  const blocked = !retry && needed > allowed;
  return { needed, allowed, roundTrips: 1 + (retry ? 1 : 0) + (blocked ? 1 : 0), blocked };
}

// --- Streams and loss -------------------------------------------------------------------------------

export interface StreamPacket {
  number: number;
  stream: number;
  /** Which piece of the stream it carries, from 0. */
  part: number;
  last: boolean;
}

/** Three responses share one connection. Client-initiated bidirectional streams are numbered 0, 4, 8. */
export const PACKETS: readonly StreamPacket[] = [
  { number: 1, stream: 0, part: 0, last: false },
  { number: 2, stream: 4, part: 0, last: false },
  { number: 3, stream: 8, part: 0, last: false },
  { number: 4, stream: 0, part: 1, last: true },
  { number: 5, stream: 4, part: 1, last: true },
  { number: 6, stream: 8, part: 1, last: false },
  { number: 7, stream: 8, part: 2, last: true },
];

export type Transport = 'quic' | 'tcp';

/** Packets whose data the application can read, given the set that has arrived. */
export function readable(arrived: ReadonlySet<number>, transport: Transport): number[] {
  return PACKETS.filter((packet) => {
    const before = transport === 'quic' ? PACKETS.filter((other) => other.stream === packet.stream && other.part <= packet.part) : PACKETS.filter((other) => other.number <= packet.number);
    return before.every((other) => arrived.has(other.number));
  }).map((packet) => packet.number);
}

/** Streams that are complete for the application. */
export function finished(arrived: ReadonlySet<number>, transport: Transport): number[] {
  const ready = new Set(readable(arrived, transport));
  return PACKETS.filter((packet) => packet.last && ready.has(packet.number)).map((packet) => packet.stream);
}

// --- Connection IDs and hashing ----------------------------------------------------------------------

/** FNV-1a with a final mix, so that neighbouring ports spread out. */
export function hash(text: string): number {
  let h = 0x811c9dc5;
  for (let index = 0; index < text.length; index += 1) h = Math.imul(h ^ text.charCodeAt(index), 0x01000193) >>> 0;
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b) >>> 0;
  return (h ^ (h >>> 13)) >>> 0;
}

const hex = (value: number, digits: number) => value.toString(16).padStart(digits, '0').slice(-digits);

/**
 * An 8-byte connection ID. With a server ID, the first byte names the
 * configuration and the second the server, in the spirit of the QUIC-LB draft;
 * without one, all eight bytes are random to anybody but the server.
 */
export function connectionId(seed: string, serverId: number | null): string {
  const random = `${hex(hash(`${seed}/a`), 8)}${hex(hash(`${seed}/b`), 8)}`;
  return serverId === null ? random : `40${hex(serverId, 2)}${random.slice(4)}`;
}
