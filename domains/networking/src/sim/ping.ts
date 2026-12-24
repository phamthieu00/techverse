import type { LocalizedText } from '@techverse/i18n';
import { formatIp, type Ip } from './addr';
import type { Delivery, Sim } from './engine';
import { plain, say } from './text';

export type PingOutcome = 'reply' | 'timeout' | 'ttl-exceeded' | 'unreachable' | 'no-route';

export interface PingResult {
  sequence: number;
  outcome: PingOutcome;
  /** Round-trip time in simulated milliseconds, for replies. */
  rtt?: number;
  /** Who answered: the target, or the router that reported an error. */
  from?: Ip;
  ttl?: number;
  request: Delivery;
}

export interface PingOptions {
  count?: number;
  /** Narration for the first request. */
  detail?: LocalizedText;
  /** Identifier, as `ping` derives it from its process id. */
  id?: number;
}

/** ICMP echo, as `ping` does it: one request per second, each answered by an echo reply or an error. */
export function ping(sim: Sim, from: string, target: Ip, options: PingOptions = {}): PingResult[] {
  const results: PingResult[] = [];
  const id = options.id ?? 1;
  const count = options.count ?? 1;
  const own = sim.ip(from);
  let previous: number | undefined;
  for (let sequence = 1; sequence <= count; sequence += 1) {
    // ping sends one request per second: wait out what is left of the interval since the last one.
    const wait = previous === undefined ? 0 : Math.max(0, 1000 - (sim.now - previous));
    const sentAt = sim.now + wait;
    previous = sentAt;
    const request = sim.send(
      from,
      { src: own, dst: target, proto: 'icmp', icmp: { type: 8, code: 0, id, sequence }, length: 56 },
      {
        title: say('Echo request {n}', 'Echo request {n}', { n: sequence }),
        ...(sequence === 1 && options.detail ? { detail: options.detail } : {}),
        ...(wait > 0 ? { wait } : {}),
      },
    );
    if (request.ok) {
      const reply = sim.send(
        request.at,
        { src: request.packet.dst, dst: request.packet.src, proto: 'icmp', icmp: { type: 0, code: 0, id, sequence }, length: 56 },
        {
          title: say('Echo reply {n}', 'Echo reply {n}', { n: sequence }),
          detail: say('{name} answers the echo request with an echo reply carrying the same identifier and sequence number.', '{name} trả lời echo request bằng một echo reply mang cùng mã định danh và số thứ tự.', { name: sim.device(request.at).label }),
        },
      );
      results.push(reply.ok ? { sequence, outcome: 'reply', rtt: sim.now - sentAt, from: request.packet.dst, ttl: reply.packet.ttl, request } : { sequence, outcome: 'timeout', request });
      continue;
    }
    if (request.at === from && (request.code === 'host-unreachable' || request.code === 'no-route')) {
      // The sender itself gave up: no ARP answer for the next hop, or no route at all.
      results.push({ sequence, outcome: request.code === 'no-route' ? 'no-route' : 'unreachable', from: own, request });
      continue;
    }
    const error = request.icmp;
    if (error?.ok && error.packet.icmp) {
      results.push({ sequence, outcome: error.packet.icmp.type === 11 ? 'ttl-exceeded' : 'unreachable', from: error.packet.src, request });
    } else {
      results.push({ sequence, outcome: 'timeout', request });
    }
  }
  return results;
}

/** The output `ping -c N` would print for these results. */
export function pingOutput(target: Ip, results: PingResult[]): string {
  if (results.some((result) => result.outcome === 'no-route')) return `ping: connect: Network is unreachable`;
  const lines = [`PING ${formatIp(target)} (${formatIp(target)}) 56(84) bytes of data.`];
  for (const result of results) {
    if (result.outcome === 'reply') lines.push(`64 bytes from ${formatIp(result.from ?? target)}: icmp_seq=${result.sequence} ttl=${result.ttl ?? 64} time=${(result.rtt ?? 0).toFixed(1)} ms`);
    else if (result.outcome === 'ttl-exceeded') lines.push(`From ${formatIp(result.from ?? 0)} icmp_seq=${result.sequence} Time to live exceeded`);
    else if (result.outcome === 'unreachable') lines.push(`From ${formatIp(result.from ?? 0)} icmp_seq=${result.sequence} Destination Host Unreachable`);
  }
  const received = results.filter((result) => result.outcome === 'reply').length;
  const errors = results.filter((result) => result.outcome === 'ttl-exceeded' || result.outcome === 'unreachable').length;
  lines.push('', `--- ${formatIp(target)} ping statistics ---`);
  lines.push(`${results.length} packets transmitted, ${received} received,${errors ? ` +${errors} errors,` : ''} ${Math.round(((results.length - received) / Math.max(1, results.length)) * 100)}% packet loss`);
  return lines.join('\n');
}

export const pingTitle = plain('ping');
