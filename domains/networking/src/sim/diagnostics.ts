import { formatIp, parseIp, type Ip } from './addr';
import { createSim, describeRule, type Sim } from './engine';
import type { Network } from './model';
import type { ConnectResult } from './tcp';

/**
 * Command output computed from a network, never written by hand: a
 * challenge's diagnostics run these against the broken scenario, so what the
 * learner reads is what the simulator actually holds.
 */

const pad = (text: string | number, width: number) => String(text).padEnd(width);
const padLeft = (text: string | number, width: number) => String(text).padStart(width);

export function ipRoute(sim: Sim, device: string): string {
  return [`$ ip route`, ...sim.routeTable(device)].join('\n');
}

export function ipRouteGet(sim: Sim, device: string, target: string): string {
  const ip = parseIp(target);
  const lines = [`$ ip route get ${target}`];
  const route = ip === null ? null : sim.routeGet(device, ip);
  if (!route) lines.push('RTNETLINK answers: Network is unreachable');
  else if (route.blackhole) lines.push('RTNETLINK answers: Invalid argument');
  else lines.push(`${target} ${route.via !== undefined ? `via ${formatIp(route.via)} ` : ''}dev ${route.iface ?? '?'} src ${formatIp(sim.ip(device))} uid 0`, '    cache');
  return lines.join('\n');
}

const human = (bytes: number) => (bytes >= 1_000_000 ? `${Math.round(bytes / 1_000_000)}M` : bytes >= 10_000 ? `${Math.round(bytes / 1000)}K` : String(bytes));

/** `iptables -L <CHAIN> -n -v --line-numbers`, with the counters the simulation produced. */
export function iptables(sim: Sim, device: string, chain: 'input' | 'forward'): string {
  const definition = sim.device(device).firewall?.[chain];
  const name = chain.toUpperCase();
  const header = `$ sudo iptables -L ${name} -n -v --line-numbers`;
  if (!definition) return [header, `Chain ${name} (policy ACCEPT 0 packets, 0 bytes)`, 'num  pkts bytes target  prot  source           destination'].join('\n');
  const counters = sim.counters(device, chain);
  const lines = [
    header,
    `Chain ${name} (policy ${definition.policy === 'allow' ? 'ACCEPT' : 'DROP'} ${counters.policy.packets} packets, ${counters.policy.bytes} bytes)`,
    'num  pkts bytes target  prot  source           destination',
  ];
  definition.rules.forEach((rule, index) => {
    const counter = counters.rules[index] ?? { packets: 0, bytes: 0 };
    const target = rule.action === 'allow' ? 'ACCEPT' : rule.action.toUpperCase();
    const source = rule.source.trim().toLowerCase() === 'any' ? '0.0.0.0/0' : rule.source;
    const destination = !rule.destination || rule.destination.trim().toLowerCase() === 'any' ? '0.0.0.0/0' : rule.destination;
    const extra = [
      rule.state === 'established' ? 'ctstate RELATED,ESTABLISHED' : '',
      rule.port.trim().toLowerCase() !== 'any' && rule.protocol !== 'icmp' ? `${rule.protocol} dpt${rule.port.includes('-') ? 's' : ''}:${rule.port.replace('-', ':')}` : '',
    ]
      .filter(Boolean)
      .join(' ');
    lines.push(`${pad(index + 1, 3)}${padLeft(counter.packets, 5)} ${padLeft(human(counter.bytes), 5)} ${pad(target, 7)} ${pad(rule.protocol === 'any' ? 'all' : rule.protocol, 5)} ${pad(source, 16)} ${pad(destination, 16)}${extra}`.trimEnd());
  });
  return lines.join('\n');
}

export function describeRules(sim: Sim, device: string, chain: 'input' | 'forward'): string[] {
  return (sim.device(device).firewall?.[chain]?.rules ?? []).map((rule, index) => `${index + 1}. ${describeRule(rule)}`);
}

/** `ss -ltn`: listening TCP sockets. */
export function ssListening(network: Network, device: string): string {
  const host = network.devices.find((candidate) => candidate.id === device);
  const lines = ['$ ss -ltnp', 'State   Recv-Q  Send-Q  Local Address:Port   Peer Address:Port  Process'];
  for (const listener of host?.listen?.tcp ?? []) {
    lines.push(`LISTEN  0       511     ${pad(`${listener.address ?? '0.0.0.0'}:${listener.port}`, 20)} 0.0.0.0:*          users:(("${listener.service}"))`);
  }
  return lines.join('\n');
}

/** What `nc -vz -w 5 host port` prints for a connect() result. */
export function ncOutput(target: string, port: number, result: ConnectResult): string {
  const command = `$ nc -vz -w 5 ${target} ${port}`;
  switch (result.status) {
    case 'established':
      return `${command}\nConnection to ${target} ${port} port [tcp/*] succeeded!`;
    case 'refused':
      return `${command}\nnc: connect to ${target} port ${port} (tcp) failed: Connection refused`;
    case 'unreachable':
      return `${command}\nnc: connect to ${target} port ${port} (tcp) failed: ${result.errno === 'ENETUNREACH' ? 'Network is unreachable' : 'No route to host'}`;
    case 'timeout':
      return `${command}\nnc: connect to ${target} port ${port} (tcp) timed out: Operation now in progress`;
  }
}

/**
 * `traceroute -n`: UDP probes with TTL 1, 2, 3… Each probe runs in a fresh
 * simulation of the same network, so every line is what the network does.
 */
export function traceroute(network: Network, from: string, target: string, maxHops = 8): string {
  const dst = parseIp(target);
  const lines = [`$ traceroute -n ${target}`, `traceroute to ${target} (${target}), ${maxHops} hops max, 60 byte packets`];
  if (dst === null) return [...lines, `${target}: Name or service not known`].join('\n');
  for (let ttl = 1; ttl <= maxHops; ttl += 1) {
    const sim = createSim(network);
    const start = sim.now;
    const src: Ip = sim.ip(from);
    const delivery = sim.send(from, { src, dst, ttl, proto: 'udp', sport: 40000 + ttl, dport: 33433 + ttl, length: 32 }, { title: { en: 'probe', vi: 'probe' } });
    const rtt = (ms: number) => `${(ms * 2 + 0.2).toFixed(3)} ms`;
    if (delivery.ok) {
      // The target has no listener on the probe port and answers port unreachable.
      lines.push(`${padLeft(ttl, 2)}  ${target}  ${rtt(sim.now - start)}`);
      break;
    }
    const error = delivery.icmp;
    if (error?.ok && error.packet.icmp) {
      const hop = formatIp(error.packet.src);
      const marker = error.packet.icmp.type === 3 ? (error.packet.icmp.code === 1 ? ' !H' : error.packet.icmp.code === 0 ? ' !N' : '') : '';
      lines.push(`${padLeft(ttl, 2)}  ${hop}  ${rtt((sim.now - start) / 2)}${marker}`);
      if (error.packet.icmp.type === 3) break;
      continue;
    }
    lines.push(`${padLeft(ttl, 2)}  * * *`);
  }
  return lines.join('\n');
}
