/**
 * What a port scan can learn about one host: which process listens on which
 * address, what the host firewall does with a packet before that process sees
 * it, and therefore how a single SYN is answered.
 *
 * Simplifications, which the lesson states as well:
 *   - TCP only, and a firewall that drops instead of rejecting.
 *   - Rules are checked in order and the first match decides, as in ufw.
 */

export type PortState = 'open' | 'closed' | 'filtered';

export interface Listener {
  port: number;
  /** Service name as nmap prints it. */
  service: string;
  /** Process name as `ss -tlnp` prints it. */
  process: string;
  /** Local addresses the socket is bound to; `0.0.0.0` means every address of the host. */
  bind: string[];
  /** What the version probe reads from the service; null when it says nothing useful. */
  version: string | null;
}

export interface FirewallRule {
  port: number;
  action: 'allow' | 'deny';
  /** A CIDR block, a single address, or `any`. */
  from: string;
}

export interface Firewall {
  /** What happens to a packet no rule matches. A disabled firewall is `allow` with no rules. */
  policy: 'allow' | 'deny';
  rules: FirewallRule[];
}

export interface Host {
  name: string;
  firewall: Firewall;
  listeners: Listener[];
}

export function ipToInt(ip: string): number {
  return ip.split('.').reduce((value, part) => value * 256 + Number(part), 0);
}

export function matchesSource(ip: string, from: string): boolean {
  if (from === 'any') return true;
  const [base = '', bitsText = '32'] = from.split('/');
  const size = 2 ** (32 - Number(bitsText));
  return Math.floor(ipToInt(ip) / size) === Math.floor(ipToInt(base) / size);
}

export function firewallAllows(firewall: Firewall, sourceIp: string, port: number): boolean {
  const rule = firewall.rules.find((candidate) => candidate.port === port && matchesSource(sourceIp, candidate.from));
  return (rule?.action ?? firewall.policy) === 'allow';
}

/** The socket that would accept a connection to `address:port`, if there is one. */
export function listenerFor(host: Host, address: string, port: number): Listener | undefined {
  return host.listeners.find((listener) => listener.port === port && (listener.bind.includes('0.0.0.0') || listener.bind.includes(address)));
}

/** One SYN from `sourceIp` to `address:port`, and what its answer means. */
export function probe(host: Host, sourceIp: string, address: string, port: number): PortState {
  const loopback = address === '127.0.0.1';
  // Loopback traffic never crosses the filter in this model; ufw accepts it as well.
  if (!loopback && !firewallAllows(host.firewall, sourceIp, port)) return 'filtered';
  return listenerFor(host, address, port) ? 'open' : 'closed';
}

export interface ScanRow {
  port: number;
  state: PortState;
  service: string;
  version: string;
}

/** Service names nmap prints for a port whose owner it could not ask. */
const WELL_KNOWN: Record<number, string> = { 22: 'ssh', 80: 'http', 443: 'https', 3000: 'ppp', 5432: 'postgresql', 6379: 'redis', 9229: 'unknown' };

export function scan(host: Host, sourceIp: string, address: string, ports: readonly number[]): ScanRow[] {
  return ports.map((port) => {
    const state = probe(host, sourceIp, address, port);
    const listener = state === 'open' ? listenerFor(host, address, port) : undefined;
    return { port, state, service: listener?.service ?? WELL_KNOWN[port] ?? 'unknown', version: listener?.version ?? '' };
  });
}

export function openPorts(host: Host, sourceIp: string, address: string, ports: readonly number[]): number[] {
  return scan(host, sourceIp, address, ports).filter((row) => row.state === 'open').map((row) => row.port);
}

/** The table part of `nmap -sV` output. */
export function nmapTable(rows: readonly ScanRow[]): string[] {
  const line = (port: string, state: string, service: string, version: string) => `${port.padEnd(9)}${state.padEnd(9)}${service.padEnd(12)}${version}`.trimEnd();
  return [line('PORT', 'STATE', 'SERVICE', 'VERSION'), ...rows.map((row) => line(`${row.port}/tcp`, row.state, row.service, row.version))];
}

/** Local address and process columns of `ss -tlnp`. */
export function ssTable(host: Host): string[] {
  const rows = host.listeners.flatMap((listener) => listener.bind.map((address) => `LISTEN  ${`${address}:${listener.port}`.padEnd(18)}users:(("${listener.process}"))`));
  return [`State   ${'Local Address:Port'.padEnd(18)}Process`, ...rows];
}

export function ufwStatus(firewall: Firewall): string[] {
  if (firewall.policy === 'allow' && firewall.rules.length === 0) return ['Status: inactive'];
  return [
    'Status: active',
    `Default: ${firewall.policy} (incoming), allow (outgoing)`,
    ...firewall.rules.map((rule) => `${`${rule.port}/tcp`.padEnd(11)}${(rule.action === 'allow' ? 'ALLOW IN' : 'DENY IN').padEnd(12)}${rule.from === 'any' ? 'Anywhere' : rule.from}`),
  ];
}

// --- Paperboat's shop server ------------------------------------------------------------

/** The shop has one leg on the internet and one in the lab network. */
export const PUBLIC_IP = '192.0.2.20';
export const LAB_IP = '10.10.5.20';
export const LAB_NET = '10.10.5.0/24';
export const WORKBENCH = '10.10.5.2';
export const BACKUP = '10.10.5.30';
/** The authorised tester, scanning from outside. */
export const TESTER = '203.0.113.50';

const VERSION = {
  ssh: 'OpenSSH 9.6p1 Ubuntu 3ubuntu13.5 (Ubuntu Linux; protocol 2.0)',
  nginx: 'nginx 1.24.0 (Ubuntu)',
  redis: 'Redis key-value store 7.0.15',
};

/** As the server was installed: whatever a package listens on by default, plus one firewall rule somebody remembered. */
export const AS_INSTALLED: Host = {
  name: 'shop',
  firewall: { policy: 'allow', rules: [{ port: 5432, action: 'deny', from: 'any' }] },
  listeners: [
    { port: 22, service: 'ssh', process: 'sshd', bind: ['0.0.0.0'], version: VERSION.ssh },
    { port: 80, service: 'http', process: 'nginx', bind: ['0.0.0.0'], version: VERSION.nginx },
    { port: 443, service: 'ssl/http', process: 'nginx', bind: ['0.0.0.0'], version: VERSION.nginx },
    { port: 3000, service: 'http', process: 'node', bind: ['127.0.0.1'], version: null },
    { port: 5432, service: 'postgresql', process: 'postgres', bind: ['0.0.0.0'], version: null },
    { port: 6379, service: 'redis', process: 'redis-server', bind: ['0.0.0.0'], version: VERSION.redis },
  ],
};

/** After a morning's work: only the shop answers strangers, and it no longer recites its version. */
export const HARDENED: Host = {
  name: 'shop',
  firewall: {
    policy: 'deny',
    rules: [
      { port: 80, action: 'allow', from: 'any' },
      { port: 443, action: 'allow', from: 'any' },
      { port: 22, action: 'allow', from: LAB_NET },
    ],
  },
  listeners: [
    { port: 22, service: 'ssh', process: 'sshd', bind: [LAB_IP], version: VERSION.ssh },
    { port: 80, service: 'http', process: 'nginx', bind: ['0.0.0.0'], version: 'nginx' },
    { port: 443, service: 'ssl/http', process: 'nginx', bind: ['0.0.0.0'], version: 'nginx' },
    { port: 3000, service: 'http', process: 'node', bind: ['127.0.0.1'], version: null },
    { port: 5432, service: 'postgresql', process: 'postgres', bind: ['127.0.0.1'], version: null },
    { port: 6379, service: 'redis', process: 'redis-server', bind: ['127.0.0.1'], version: VERSION.redis },
  ],
};
