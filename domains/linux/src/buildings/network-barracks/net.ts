import { same } from '@techverse/i18n';
import type { StatePanel } from '@techverse/lab-engine';

/**
 * A small model of one host's network stack as its own tools report it:
 * which listening socket a packet is delivered to, when bind() fails, what
 * the resolver answers, and the formatters that print sockets and counters
 * the way `ss` and `nstat` (iproute2) do. Formats were checked against
 * iproute2 6.15; only the padding `ss` adds to fill a wide terminal is left
 * out.
 */

// --- Listening sockets --------------------------------------------------------------------------

export interface Listener {
  /** '127.0.0.1', '0.0.0.0', a local address, or '::'. */
  addr: string;
  port: number;
  /** IPV6_V6ONLY. Without it, a socket on '::' also receives IPv4. */
  v6only?: boolean;
  /** Accept queue limit: min(listen() backlog, net.core.somaxconn). */
  backlog: number;
  name: string;
  pid: number;
  fd: number;
}

const isV6 = (addr: string) => addr.includes(':');

/** Whether a listener would take a connection to this local address: an exact match or a wildcard of the right family. */
function covers(listener: Listener, daddr: string): boolean {
  if (listener.addr === daddr) return true;
  if (listener.addr === '0.0.0.0') return !isV6(daddr);
  if (listener.addr === '::') return isV6(daddr) || !listener.v6only;
  return false;
}

/** The kernel's lookup for a SYN: the most specific listener on that port, or none, in which case the answer is a RST. */
export function findListener(listeners: Listener[], daddr: string, port: number): Listener | undefined {
  const matches = listeners.filter((listener) => listener.port === port && covers(listener, daddr));
  return matches.find((listener) => listener.addr === daddr) ?? matches[0];
}

/**
 * The listener that makes bind() fail with EADDRINUSE, if any. Two sockets
 * conflict when some local address would reach both. SO_REUSEADDR does not
 * help while the other one is in LISTEN; SO_REUSEPORT is left out.
 */
export function bindConflict(listeners: Listener[], wanted: Listener): Listener | undefined {
  return listeners.find((listener) => {
    if (listener.port !== wanted.port) return false;
    if (listener.addr === '::' && wanted.addr === '::') return true;
    return covers(listener, wanted.addr) || covers(wanted, listener.addr);
  });
}

// --- ss -----------------------------------------------------------------------------------------

export interface SocketRow {
  /** Left out when `ss` filters on a single state, as in `ss -tn state close-wait`. */
  state?: string;
  recvQ: number;
  sendQ: number;
  local: [addr: string, port: number | '*'];
  peer: [addr: string, port: number | '*'];
  /** users:(("api",pid=2214,fd=7)) with -p, timer:(…) with -o. */
  extra?: string;
}

export const users = (name: string, pid: number, fd: number) => `users:(("${name}",pid=${pid},fd=${fd}))`;

/** `ss -tan`-style table: addresses are right-aligned against the colon, ports left-aligned after it. */
export function ssTable(rows: SocketRow[]): string[] {
  const withState = rows.some((row) => row.state !== undefined);
  const withExtra = rows.some((row) => row.extra !== undefined);
  const table = [
    { state: 'State', recvQ: 'Recv-Q', sendQ: 'Send-Q', la: 'Local Address', lp: 'Port', pa: 'Peer Address', pp: 'Port', extra: 'Process' },
    ...rows.map((row) => ({
      state: row.state ?? '',
      recvQ: String(row.recvQ),
      sendQ: String(row.sendQ),
      la: row.local[0],
      lp: String(row.local[1]),
      pa: row.peer[0],
      pp: String(row.peer[1]),
      extra: row.extra ?? '',
    })),
  ];
  const width = (key: keyof (typeof table)[number]) => Math.max(...table.map((line) => line[key].length));
  return table.map((line) =>
    [
      ...(withState ? [line.state.padEnd(width('state'))] : []),
      line.recvQ.padEnd(width('recvQ')),
      line.sendQ.padEnd(width('sendQ')),
      `${line.la.padStart(width('la'))}:${line.lp.padEnd(width('lp'))}`,
      `${line.pa.padStart(width('pa'))}:${line.pp.padEnd(width('pp'))}`,
      ...(withExtra ? [line.extra] : []),
    ]
      .join(' ')
      .trimEnd(),
  );
}

/** The same table as a state panel with real columns, titled with the command that prints it. */
export function ssPanel(id: string, nodeId: string, command: string, rows: SocketRow[]): StatePanel {
  const withState = rows.some((row) => row.state !== undefined);
  const withExtra = rows.some((row) => row.extra !== undefined);
  return {
    id,
    nodeId,
    title: same(`$ ${command}`),
    columns: [...(withState ? ['State'] : []), 'Recv-Q', 'Send-Q', 'Local Address:Port', 'Peer Address:Port', ...(withExtra ? ['Process'] : [])],
    rows: rows.map((row) => [
      ...(withState ? [row.state ?? ''] : []),
      String(row.recvQ),
      String(row.sendQ),
      row.local.join(':'),
      row.peer.join(':'),
      ...(withExtra ? [row.extra ?? ''] : []),
    ]),
  };
}

/** How ss prints a listener: `*` for a dual-stack '::' socket, `[::]` for an IPv6-only one. */
export function listenRow(listener: Listener, recvQ = 0): SocketRow {
  const any = listener.addr === '::' ? (listener.v6only ? '[::]' : '*') : '0.0.0.0';
  return {
    state: 'LISTEN',
    recvQ,
    sendQ: listener.backlog,
    local: [listener.addr === '::' ? any : listener.addr, listener.port],
    peer: [any, '*'],
    extra: users(listener.name, listener.pid, listener.fd),
  };
}

/** TCP_TIMEWAIT_LEN: how long the side that closed first keeps a connection. A constant in the kernel source, not a sysctl. */
export const TIME_WAIT_S = 60;

// --- nstat --------------------------------------------------------------------------------------

/** `nstat -az NAME…`: "%-32s%-16llu%6.1f" per counter, after a "#kernel" line. */
export function nstat(counters: [name: string, value: number][]): string[] {
  return ['#kernel', ...counters.map(([name, value]) => `${name.padEnd(32)}${String(value).padEnd(16)}${'0.0'.padStart(6)}`)];
}

// --- Name resolution ----------------------------------------------------------------------------

/** Where systemd-resolved's stub listens. */
export const RESOLVED_STUB = '127.0.0.53';

export interface Resolver {
  /** The `hosts:` line of /etc/nsswitch.conf. */
  nsswitch: ('files' | 'dns')[];
  /** /etc/hosts, one [address, names] pair per line. */
  hosts: [addr: string, names: string][];
  /** The nameserver in /etc/resolv.conf. */
  nameserver: string;
  /** What the DNS server answers. */
  zone: Record<string, string>;
}

const fromHosts = (resolver: Resolver, name: string) => resolver.hosts.find(([, names]) => names.split(' ').includes(name))?.[0];

/**
 * `dig`: a DNS client. It sends a query to a server and never opens
 * nsswitch.conf or /etc/hosts itself. If the server is systemd-resolved's
 * stub, though, resolved answers from /etc/hosts first (ReadEtcHosts=yes).
 */
export function dig(resolver: Resolver, name: string, server = resolver.nameserver): string | undefined {
  if (server === RESOLVED_STUB) return fromHosts(resolver, name) ?? resolver.zone[name];
  return resolver.zone[name];
}

/** getaddrinfo(), and so `getent` and almost every program: ask the sources in nsswitch.conf order, stop at the first answer. */
export function lookup(resolver: Resolver, name: string): { addr: string; source: 'files' | 'dns' } | undefined {
  for (const source of resolver.nsswitch) {
    const addr = source === 'files' ? fromHosts(resolver, name) : dig(resolver, name);
    if (addr) return { addr, source };
  }
  return undefined;
}

/** `getent hosts NAME`: the address padded to 15 characters, then the names. Nothing at all (exit status 2) if not found. */
export function getentHosts(resolver: Resolver, name: string): string[] {
  const found = lookup(resolver, name);
  if (!found) return [];
  const names = found.source === 'files' ? resolver.hosts.find(([, candidates]) => candidates.split(' ').includes(name))?.[1] : name;
  return [`${found.addr.padEnd(15)} ${names ?? name}`];
}
