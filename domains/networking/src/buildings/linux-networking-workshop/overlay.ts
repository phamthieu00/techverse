/**
 * Containers on several hosts. The physical network between the hosts (the
 * underlay) knows the hosts’ addresses only. A pod packet therefore travels
 * either as it is, which works where every machine on the way has a route for
 * the pod network, or inside a UDP packet between two hosts (VXLAN).
 */
export const VXLAN = {
  vni: 42,
  /** Assigned by IANA. */
  port: 4789,
  /** What Linux uses when nobody sets a port: older than the IANA assignment. */
  linuxPort: 8472,
} as const;

/** Bytes between the outer IP packet and the inner IP packet, over IPv4. */
export const HEADERS = { innerEthernet: 14, vxlan: 8, udp: 8, outerIpv4: 20 } as const;
export const OVERHEAD = HEADERS.innerEthernet + HEADERS.vxlan + HEADERS.udp + HEADERS.outerIpv4;

/** Size of the outer IP packet, which is what the MTU of the underlay limits. */
export const outerBytes = (inner: number) => inner + OVERHEAD;

export interface HostInfo {
  id: string;
  name: string;
  ip: string;
  /** The pods of this host live here. */
  podNet: string;
  pod: string;
  /** MAC address of the host’s VXLAN device. */
  vtep: string;
}

const host = (id: string, name: string, ip: string, n: number, pod: number): HostInfo => ({ id, name, ip, podNet: `10.244.${n}.0/24`, pod: `10.244.${n}.${pod}`, vtep: `02:42:0a:f4:0${n}:00` });

/** The address of the VXLAN device: the first one of the host’s pod network. */
export const vtepIp = (info: HostInfo) => info.podNet.replace('/24', '');

export interface FdbEntry {
  mac: string;
  dst: string;
}

/** What an agent on `self` writes for every other host: pod network → VXLAN device → physical host. */
export const programmedFdb = (self: HostInfo, hosts: readonly HostInfo[]): FdbEntry[] => hosts.filter((item) => item.id !== self.id).map((item) => ({ mac: item.vtep, dst: item.ip }));

export const fdbLines = (entries: readonly FdbEntry[]) => entries.map((entry) => `${entry.mac} dst ${entry.dst} self permanent`);

export const podRoutes = (self: HostInfo, hosts: readonly HostInfo[]) => hosts.map((item) => (item.id === self.id ? `${item.podNet} dev cni0 proto kernel scope link src ${item.podNet.replace('.0/24', '.1')}` : `${item.podNet} via ${vtepIp(item)} dev vxlan1 onlink`));

export const NODE_A = host('a', 'node-a', '192.168.10.21', 1, 10);
export const NODE_B = host('b', 'node-b', '192.168.10.22', 2, 20);
/** In the lab this host stands in another subnet; in the challenge, in another rack. */
export const NODE_C = host('c', 'node-c', '192.168.20.23', 3, 30);

// --- The lab’s fleet ------------------------------------------------------------------------

export const FLEET = { hosts: 120, underlayMtu: 1500, allowedPort: VXLAN.port, podNetwork: '10.244.0.0/16' } as const;

export interface OverlayConfig {
  mode: 'routed' | 'vxlan' | 'cross-subnet';
  podMtu: number;
  port: number;
  entries: 'multicast' | 'flood-list' | 'programmed';
  masquerade: 'all' | 'outside';
}

export type Loss = 'no-route' | 'filtered' | 'no-peer' | 'too-big';

export interface Path {
  /** Same subnet (node-b) or behind the router (node-c). */
  target: 'b' | 'c';
  encapsulated: boolean;
  outer: number;
  loss: Loss | null;
}

/** One packet of `inner` bytes from a pod on node-a. */
export function sendPod(config: OverlayConfig, target: 'b' | 'c', inner: number): Path {
  const routedSubnet = target === 'c';
  const encapsulated = config.mode === 'vxlan' || (config.mode === 'cross-subnet' && routedSubnet);
  const outer = encapsulated ? outerBytes(inner) : inner;
  const loss = ((): Loss | null => {
    // The router between the subnets has never heard of the pod network.
    if (!encapsulated) return routedSubnet ? 'no-route' : null;
    if (config.port !== FLEET.allowedPort) return 'filtered';
    // Multicast stays inside the subnet: nobody runs multicast routing here.
    if (config.entries === 'multicast' && routedSubnet) return 'no-peer';
    return null;
  })();
  return { target, encapsulated, outer, loss: loss ?? (outer > FLEET.underlayMtu ? 'too-big' : null) };
}

/** How many hosts have to look at one ARP request for a pod on another host. */
export function arpReceivers(config: OverlayConfig): number {
  if (config.mode === 'routed' || config.entries === 'programmed') return 0;
  return FLEET.hosts - 1;
}

/** The source address that a pod on another host sees. */
export const seenSource = (config: OverlayConfig) => (config.masquerade === 'all' ? NODE_A.ip : NODE_A.pod);
