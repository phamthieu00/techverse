import type { LocalizedText } from '@techverse/i18n';
import { maskOf, parseIp } from '../sim/addr';

/** What the machines of a live network say to each other, and what they may ask of the world around them. */

export type Mac = string;

export type App = 'web' | 'dns' | 'print' | 'voice' | 'video' | 'files' | 'ping' | 'vpn';

/** What DHCP hands out: an address is never given alone. */
export interface Lease {
  ip: string;
  prefix: number;
  gateway: string;
  dns: string;
}

export type Addressing = { mode: 'dhcp' } | { mode: 'static'; ip: string; prefix: number; gateway: string; dns: string };

/** `probe` asks whether an address is taken before using it; `announce` tells everyone who has it now. */
export interface ArpPacket {
  kind: 'arp';
  op: 'ask' | 'reply' | 'probe' | 'announce';
  target: string;
  sender: string;
  senderMac: Mac;
}

export interface DhcpPacket {
  kind: 'dhcp';
  op: 'discover' | 'offer' | 'request' | 'ack' | 'nak';
  client: Mac;
  /** The DHCP server speaking, or the one whose offer is accepted. */
  server?: string;
  lease?: Lease;
  /** Renewing: the address the machine would like to keep. */
  wants?: string;
}

/** `no-way-out`: no route. `host-silent`: the last router got no answer to its ARP question. `loop`: the time to live ran out. */
export type Refusal = 'no-way-out' | 'host-silent' | 'loop';

export interface IpPacket {
  kind: 'ip';
  src: string;
  dst: string;
  app: App;
  /** `error` is an ICMP message: a router says why the packet went no further. */
  op: 'ask' | 'reply' | 'error';
  /** Ties an answer to its question, as ports do in real life. */
  flow: number;
  name?: string;
  /** DNS: the address behind the name. */
  answer?: string;
  code?: Refusal;
  ttl?: number;
  /** A tunnel carries a whole packet inside another one. */
  inner?: IpPacket;
}

export type Packet = ArpPacket | DhcpPacket | IpPacket;

export interface Frame<P = Packet> {
  src: Mac;
  dst: Mac | '*';
  /** The VLAN tag, which only trunks carry. */
  vlan?: number;
  packet: P;
}

export type Tone = 'info' | 'good' | 'warn' | 'bad';
/** `aloud` lines appear as a speech bubble. `minor` ones are only shown for the device in focus. */
export type Manner = 'aloud' | 'minor';

/** What a machine may do to the outside: send a frame, set a timer, say something. */
export interface Net {
  readonly now: number;
  after(ms: number, run: () => void): void;
  send(port: string, frame: Frame): void;
  isUp(port: string): boolean;
  nextFlow(): number;
  say(device: string, text: LocalizedText, tone?: Tone, how?: Manner): void;
  touch(): void;
}

export interface Entry<Id extends string = string> {
  id: number;
  at: number;
  device: Id;
  text: LocalizedText;
  tone: Tone;
  how?: Manner;
}

export function sameNetwork(a: string, b: string, prefix: number): boolean {
  const [left, right] = [parseIp(a), parseIp(b)];
  return left !== null && right !== null && (left & maskOf(prefix)) >>> 0 === (right & maskOf(prefix)) >>> 0;
}

/** The ranges of RFC 1918, and the one a computer picks for itself. None of them means anything on the internet. */
export const isPrivate = (ip: string): boolean => /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|169\.254\.)/.test(ip);
