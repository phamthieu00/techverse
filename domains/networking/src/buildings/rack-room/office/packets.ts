import type { LocalizedText } from '@techverse/i18n';
import { maskOf, parseIp } from '../../../sim/addr';
import type { App, DeviceId, PortRef, VlanId } from './hardware';

export type Mac = string;

/** What DHCP hands out: an address is never given alone. */
export interface Lease {
  ip: string;
  prefix: number;
  gateway: string;
  dns: string;
}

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
  op: 'discover' | 'offer' | 'request' | 'ack';
  client: Mac;
  /** The DHCP server speaking, or the one whose offer is accepted. */
  server?: string;
  lease?: Lease;
}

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
  code?: 'no-way-out' | 'host-silent';
}

export type Packet = ArpPacket | DhcpPacket | IpPacket;

export interface Frame {
  src: Mac;
  dst: Mac | '*';
  /** The VLAN tag, which only trunks carry. */
  vlan?: VlanId;
  packet: Packet;
}

export type Tone = 'info' | 'good' | 'warn' | 'bad';

/** What an endpoint may do to the outside: send a frame, set a timer, say something. */
export interface Net {
  readonly now: number;
  after(ms: number, run: () => void): void;
  send(port: PortRef, frame: Frame): void;
  isUp(port: PortRef): boolean;
  nextFlow(): number;
  /** `aloud` lines appear as a speech bubble. `minor` ones are only shown for the device in focus. */
  say(device: DeviceId, text: LocalizedText, tone?: Tone, how?: 'aloud' | 'minor'): void;
  touch(): void;
}

export function sameNetwork(a: string, b: string, prefix: number): boolean {
  const [left, right] = [parseIp(a), parseIp(b)];
  return left !== null && right !== null && (left & maskOf(prefix)) >>> 0 === (right & maskOf(prefix)) >>> 0;
}

/** The ranges of RFC 1918, and the one a computer picks for itself. None of them means anything on the internet. */
export const isPrivate = (ip: string): boolean => /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|169\.254\.)/.test(ip);
