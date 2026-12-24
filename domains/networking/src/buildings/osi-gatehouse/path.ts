import { L, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type Packet, type PacketLayer, type StatePanel, type Trace, type TraceBuilder, type TraceLink, type TraceNode } from '@techverse/lab-engine';
import { say } from '../../sim';

/**
 * A deterministic model of one TCP download across a site-to-site tunnel: the
 * laptop at the branch office fetches from git.internal in the datacenter.
 *
 * It models only what this building teaches: header sizes, the MSS each side
 * advertises, MSS clamping, the tunnel and underlay MTUs, the DF bit, ICMP
 * "fragmentation needed" and whether the server's firewall lets it in. It has
 * no TCP options beyond MSS and no congestion window: the first full-size
 * segment stands for the whole transfer, because if that one cannot cross the
 * path, none of the others can either.
 */

export type Encap = 'gre' | 'vxlan' | 'wireguard';

export const ENCAP: Record<Encap, { overhead: number; name: string; parts: LocalizedText }> = {
  gre: { overhead: 24, name: 'GRE', parts: L('outer IPv4 20 + GRE 4', 'IPv4 bên ngoài 20 + GRE 4') },
  vxlan: { overhead: 50, name: 'VXLAN', parts: L('outer IPv4 20 + UDP 8 + VXLAN 8 + inner Ethernet 14', 'IPv4 bên ngoài 20 + UDP 8 + VXLAN 8 + Ethernet bên trong 14') },
  wireguard: { overhead: 60, name: 'WireGuard', parts: L('outer IPv4 20 + UDP 8 + WireGuard header 16 + auth tag 16', 'IPv4 bên ngoài 20 + UDP 8 + header WireGuard 16 + auth tag 16') },
};

export const SITE = {
  laptop: '10.10.0.20',
  branchLan: '10.10.0.1',
  branchWan: '203.0.113.10',
  branchTun: '10.99.0.2',
  dcWan: '198.51.100.2',
  dcTun: '10.99.0.1',
  dcLan: '10.20.0.1',
  server: '10.20.0.10',
} as const;

/** IPv4 header plus TCP header without options. */
export const IP_TCP = 40;
export const APP_PORT = 3000;
export const CLIENT_PORT = 51514;
const ONE_WAY = 11;
const LINUX_MIN_RTO = 200;
/** `curl -m 30`. */
export const CLIENT_TIMEOUT = 30_000;
/** Linux sends at most 576 bytes of ICMP error for IPv4. */
export const ICMP_ERROR_BYTES = 576;
const REQUEST_BYTES = 120;

export interface PathConfig {
  encap: Encap;
  /** MTU of the internet path between the two sites. */
  underlayMtu: number;
  /** MTU of `wg0` (or `gre1`, `vxlan0`) on both tunnel routers. */
  tunnelMtu: number;
  /** MTU of both office LANs and of the hosts on them. */
  lanMtu: number;
  /** `TCPMSS --clamp-mss-to-pmtu` on both tunnel routers. */
  mssClamp: boolean;
  /** Whether ICMP "fragmentation needed" gets past the server's INPUT chain. */
  serverAcceptsFragNeeded: boolean;
  /** Whether the internet path between the sites loses IP fragments. */
  underlayDropsFragments: boolean;
}

export type DataFate = 'delivered' | 'too-big' | 'fragmented' | 'fragment-lost';

export type WireEvent =
  | { kind: 'syn'; at: number; advertised: number; arrived: number }
  | { kind: 'synack'; at: number; advertised: number; arrived: number }
  | { kind: 'request'; at: number; bytes: number }
  | { kind: 'data'; at: number; total: number; attempt: number; fate: DataFate }
  | { kind: 'icmp'; at: number; mtu: number; accepted: boolean }
  | { kind: 'ack'; at: number }
  | { kind: 'gave-up'; at: number };

export interface Transfer {
  config: PathConfig;
  /** Bytes the server has to send, headers of the HTTP response included. */
  bytes: number;
  status: 'complete' | 'stalled';
  /** The MSS the server ended up using (the laptop's, after any clamping). */
  mss: number;
  /** IP total length of the server's first data packet. */
  firstPacket: number;
  /** IP total length of the last data packet the server sent. */
  lastPacket: number;
  /** The server's path MTU towards the laptop when the transfer ended. */
  pmtu: number;
  icmpSent: number;
  icmpDropped: number;
  outerFragmented: boolean;
  retransmissions: number;
  elapsed: number;
  events: WireEvent[];
}

export function transfer(config: PathConfig, bytes: number): Transfer {
  const { overhead } = ENCAP[config.encap];
  const events: WireEvent[] = [];
  const lanMss = config.lanMtu - IP_TCP;
  const clamp = (mss: number) => (config.mssClamp ? Math.min(mss, config.tunnelMtu - IP_TCP) : mss);
  let at = 0;
  const synArrived = clamp(lanMss);
  events.push({ kind: 'syn', at, advertised: lanMss, arrived: synArrived });
  at += ONE_WAY;
  events.push({ kind: 'synack', at, advertised: lanMss, arrived: clamp(lanMss) });
  at += ONE_WAY;
  events.push({ kind: 'request', at, bytes: REQUEST_BYTES });
  at += ONE_WAY;

  // The server never sends a segment larger than the MSS that reached it, nor one its route's MTU forbids.
  const mss = Math.min(synArrived, lanMss);
  let pmtu = config.lanMtu;
  const nextPacket = () => Math.min(bytes, mss, pmtu - IP_TCP) + IP_TCP;
  const firstPacket = nextPacket();
  let packet = firstPacket;
  let attempt = 1;
  let rto = LINUX_MIN_RTO;
  let icmpSent = 0;
  let icmpDropped = 0;
  let retransmissions = 0;
  let outerFragmented = false;
  let status: Transfer['status'] = 'stalled';

  for (;;) {
    let fate: DataFate = 'delivered';
    if (packet > config.tunnelMtu) fate = 'too-big';
    else if (packet + overhead > config.underlayMtu) {
      outerFragmented = true;
      fate = config.underlayDropsFragments ? 'fragment-lost' : 'fragmented';
    }
    events.push({ kind: 'data', at, total: packet, attempt, fate });
    if (fate === 'delivered' || fate === 'fragmented') {
      at += ONE_WAY;
      events.push({ kind: 'ack', at });
      at += ONE_WAY;
      status = 'complete';
      break;
    }
    if (fate === 'too-big') {
      icmpSent += 1;
      const accepted = config.serverAcceptsFragNeeded;
      events.push({ kind: 'icmp', at: at + 1, mtu: config.tunnelMtu, accepted });
      if (accepted) {
        // Linux lowers the route's PMTU and retransmits at once with smaller segments.
        pmtu = config.tunnelMtu;
        packet = nextPacket();
        attempt += 1;
        retransmissions += 1;
        at += 2;
        continue;
      }
      icmpDropped += 1;
    }
    if (at + rto > CLIENT_TIMEOUT) {
      at = CLIENT_TIMEOUT;
      events.push({ kind: 'gave-up', at });
      break;
    }
    at += rto;
    rto *= 2;
    attempt += 1;
    retransmissions += 1;
  }

  return { config, bytes, status, mss, firstPacket, lastPacket: packet, pmtu, icmpSent, icmpDropped, outerFragmented, retransmissions, elapsed: at, events };
}

/** Splits an IPv4 packet for a smaller MTU, the way a router does when DF is clear. */
export function fragment(total: number, mtu: number, header = 20): { total: number; payload: number; offset: number; more: boolean }[] {
  const payload = total - header;
  if (total <= mtu) return [{ total, payload, offset: 0, more: false }];
  // Every fragment but the last carries a multiple of 8 bytes: the offset field counts 8-byte units.
  const chunk = Math.floor((mtu - header) / 8) * 8;
  const fragments = [];
  for (let start = 0; start < payload; start += chunk) {
    const size = Math.min(chunk, payload - start);
    fragments.push({ total: size + header, payload: size, offset: start / 8, more: start + size < payload });
  }
  return fragments;
}

// --- Trace rendering -------------------------------------------------------------------

export const TUNNEL_NODES: TraceNode[] = [
  { id: 'laptop', kind: 'client', label: L('Branch laptop', 'Laptop chi nhánh'), caption: SITE.laptop, position: { x: 0, y: 150 } },
  { id: 'branch', kind: 'router', label: L('Branch router', 'Router chi nhánh'), caption: `${SITE.branchLan} · wg0 ${SITE.branchTun}`, position: { x: 220, y: 150 } },
  { id: 'internet', kind: 'internet', label: L('Internet (underlay)', 'Internet (underlay)'), caption: `${SITE.branchWan} ⇄ ${SITE.dcWan}`, position: { x: 440, y: 150 } },
  { id: 'dc', kind: 'router', label: L('Datacenter router', 'Router datacenter'), caption: `wg0 ${SITE.dcTun} · ${SITE.dcLan}`, position: { x: 660, y: 150 } },
  { id: 'server', kind: 'server', label: L('git.internal', 'git.internal'), caption: SITE.server, position: { x: 880, y: 150 } },
];

export const TUNNEL_LINKS: TraceLink[] = [
  { id: 'laptop-branch', a: 'laptop', b: 'branch', label: 'LAN' },
  { id: 'branch-internet', a: 'branch', b: 'internet', label: 'wan0' },
  { id: 'internet-dc', a: 'internet', b: 'dc', label: 'wan0' },
  { id: 'dc-server', a: 'dc', b: 'server', label: 'LAN' },
];

export const TUNNEL_LANES = ['laptop', 'branch', 'internet', 'dc', 'server'];

export function ipv4Layer(src: string, dst: string, total: number, protocol: string, options: { df: boolean; ttl: number; id?: number; offset?: number; more?: boolean }): PacketLayer {
  const flags = [options.df ? 'DF' : '', options.more ? 'MF' : ''].filter(Boolean).join(', ') || 'none';
  return {
    name: 'IPv4',
    summary: `${src} → ${dst}`,
    fields: [
      { name: 'Source', value: src },
      { name: 'Destination', value: dst },
      { name: 'Total length', value: String(total) },
      { name: 'Identification', value: `0x${(options.id ?? 0).toString(16).padStart(4, '0')}` },
      { name: 'Flags', value: flags },
      { name: 'Fragment offset', value: String(options.offset ?? 0), note: L('In 8-byte units', 'Tính theo đơn vị 8 byte') },
      { name: 'TTL', value: String(options.ttl) },
      { name: 'Protocol', value: protocol },
    ],
  };
}

function encapLayers(encap: Encap, inner: number): PacketLayer[] {
  const outer = inner + ENCAP[encap].overhead;
  const toBranch = (proto: string) => ipv4Layer(SITE.dcWan, SITE.branchWan, outer, proto, { df: false, ttl: 64, id: 0x5a10 });
  if (encap === 'gre') return [toBranch('47 (GRE)'), { name: 'GRE', fields: [{ name: 'Protocol type', value: '0x0800 (IPv4)' }] }];
  if (encap === 'vxlan') {
    return [
      toBranch('17 (UDP)'),
      { name: 'UDP', fields: [{ name: 'Destination port', value: '4789' }, { name: 'Length', value: String(outer - 20) }] },
      { name: 'VXLAN', fields: [{ name: 'VNI', value: '42' }] },
      { name: 'Ethernet (inner)', fields: [{ name: 'EtherType', value: '0x0800 (IPv4)' }] },
    ];
  }
  return [
    toBranch('17 (UDP)'),
    { name: 'UDP', fields: [{ name: 'Destination port', value: '51820' }, { name: 'Length', value: String(outer - 20) }] },
    {
      name: 'WireGuard',
      summary: 'transport data',
      fields: [
        { name: 'Type', value: '4 (transport data)' },
        { name: 'Encrypted payload', value: `${inner} bytes`, note: L('The inner IP packet, encrypted. A 16-byte Poly1305 tag follows it.', 'Gói IP bên trong, đã mã hoá. Theo sau là tag Poly1305 dài 16 byte.') },
      ],
    },
  ];
}

interface TcpSpec {
  dir: 'up' | 'down';
  flags: string;
  payload: number;
  mss?: number;
}

function tcpPacket(id: string, spec: TcpSpec, ttl: number): Packet {
  const total = IP_TCP + spec.payload + (spec.mss === undefined ? 0 : 4);
  const [src, dst, sport, dport] = spec.dir === 'up' ? [SITE.laptop, SITE.server, CLIENT_PORT, APP_PORT] : [SITE.server, SITE.laptop, APP_PORT, CLIENT_PORT];
  const options = spec.mss === undefined ? '' : `, options [mss ${spec.mss}]`;
  return {
    id,
    summary: `${src}.${sport} > ${dst}.${dport}: Flags [${spec.flags}]${options}, length ${spec.payload}`,
    tone: 'tcp',
    layers: [
      ipv4Layer(src, dst, total, '6 (TCP)', { df: true, ttl }),
      {
        name: 'TCP',
        summary: `[${spec.flags}]`,
        fields: [
          { name: 'Source port', value: String(sport) },
          { name: 'Destination port', value: String(dport) },
          { name: 'Flags', value: spec.flags },
          ...(spec.mss === undefined ? [] : [{ name: 'Option: MSS', value: String(spec.mss), note: L('The largest TCP payload this side is willing to receive.', 'Payload TCP lớn nhất mà phía này chịu nhận.') }]),
          { name: 'Payload', value: `${spec.payload} bytes` },
        ],
      },
    ],
  };
}

function tunnelled(packet: Packet, encap: Encap, inner: number): Packet {
  return { ...packet, id: `${packet.id}-outer`, summary: `${ENCAP[encap].name} ${SITE.dcWan} > ${SITE.branchWan}, length ${inner + ENCAP[encap].overhead} · ${packet.summary}`, layers: [...encapLayers(encap, inner), ...packet.layers] };
}

function icmpPacket(id: string, mtu: number): Packet {
  return {
    id,
    summary: `${SITE.dcLan} > ${SITE.server}: ICMP ${SITE.laptop} unreachable - need to frag (mtu ${mtu}), length ${ICMP_ERROR_BYTES - 20}`,
    tone: 'icmp',
    layers: [
      ipv4Layer(SITE.dcLan, SITE.server, ICMP_ERROR_BYTES, '1 (ICMP)', { df: false, ttl: 64 }),
      {
        name: 'ICMP',
        summary: 'Destination unreachable: fragmentation needed',
        fields: [
          { name: 'Type', value: '3 (Destination unreachable)' },
          { name: 'Code', value: '4 (Fragmentation needed and DF set)' },
          { name: 'Next-hop MTU', value: String(mtu), note: L('RFC 1191: the router tells the sender the largest packet it can forward.', 'RFC 1191: router cho bên gửi biết gói lớn nhất nó chuyển tiếp được.') },
          { name: 'Original packet', value: `${SITE.server}.${APP_PORT} > ${SITE.laptop}.${CLIENT_PORT} (IP header + start of TCP)` },
        ],
      },
    ],
  };
}

/** A TCP packet's whole crossing, hop by hop, with encapsulation in the middle. */
function cross(t: TraceBuilder, config: PathConfig, id: string, spec: TcpSpec, title: LocalizedText, notes: { atEntry?: LocalizedText; wait?: number; mssBeforeClamp?: number }) {
  const before: TcpSpec = notes.mssBeforeClamp === undefined ? spec : { ...spec, mss: notes.mssBeforeClamp };
  const inner = IP_TCP + spec.payload + (spec.mss === undefined ? 0 : 4);
  const outerSize = inner + ENCAP[config.encap].overhead;
  const tunnelText = say('{encap} wraps the {inner}-byte packet in {overhead} bytes of new headers ({parts}): {outer} bytes on the underlay.', '{encap} bọc gói {inner} byte trong {overhead} byte header mới ({parts}): {outer} byte trên underlay.', {
    encap: ENCAP[config.encap].name,
    inner,
    overhead: ENCAP[config.encap].overhead,
    parts: ENCAP[config.encap].parts,
    outer: outerSize,
  });
  const entryText = notes.atEntry ? { en: `${notes.atEntry.en} ${tunnelText.en}`, vi: `${notes.atEntry.vi} ${tunnelText.vi}` } : tunnelText;
  const wait = notes.wait ?? 0;
  if (spec.dir === 'up') {
    t.hop('laptop', 'branch', { title, detail: L('The laptop sends the packet to its default gateway.', 'Laptop gửi gói tới default gateway của nó.'), packet: tcpPacket(id, before, 64), duration: 1, wait });
    t.hop('branch', 'internet', { title, detail: entryText, packet: tunnelled(tcpPacket(id, spec, 63), config.encap, inner), duration: 5 });
    t.hop('internet', 'dc', { title, detail: L('Routers on the internet see only the outer header.', 'Các router trên Internet chỉ thấy header bên ngoài.'), packet: tunnelled(tcpPacket(id, spec, 63), config.encap, inner), duration: 5 });
    t.hop('dc', 'server', { title, detail: L('The datacenter router strips the tunnel headers and forwards the original packet.', 'Router datacenter gỡ các header của tunnel và chuyển tiếp gói ban đầu.'), packet: tcpPacket(id, spec, 62), duration: 1 });
    return;
  }
  t.hop('server', 'dc', { title, detail: L('git.internal sends the packet to its default gateway.', 'git.internal gửi gói tới default gateway của nó.'), packet: tcpPacket(id, before, 64), duration: 1, wait });
  t.hop('dc', 'internet', { title, detail: entryText, packet: tunnelled(tcpPacket(id, spec, 63), config.encap, inner), duration: 5 });
  t.hop('internet', 'branch', { title, detail: L('Routers on the internet see only the outer header.', 'Các router trên Internet chỉ thấy header bên ngoài.'), packet: tunnelled(tcpPacket(id, spec, 63), config.encap, inner), duration: 5 });
  t.hop('branch', 'laptop', { title, detail: L('The branch router strips the tunnel headers and delivers the original packet.', 'Router chi nhánh gỡ các header của tunnel và giao gói ban đầu.'), packet: tcpPacket(id, spec, 62), duration: 1 });
}

export function serverPanel(result: Transfer): StatePanel {
  return {
    id: 'server-path',
    nodeId: 'server',
    title: L('git.internal: what TCP knows about the path', 'git.internal: TCP biết gì về đường đi'),
    columns: ['', ''],
    rows: [
      [L('MSS (from the SYN)', 'MSS (lấy từ SYN)'), String(result.mss)],
      [L('first data packet', 'gói dữ liệu đầu tiên'), say('{n} bytes, DF', '{n} byte, DF', { n: result.firstPacket })],
      [L('path MTU (route cache)', 'path MTU (cache định tuyến)'), String(result.pmtu)],
      [L('ICMP frag-needed sent / dropped', 'ICMP frag-needed đã gửi / bị bỏ'), `${result.icmpSent} / ${result.icmpDropped}`],
      [L('retransmissions', 'số lần truyền lại'), String(result.retransmissions)],
    ],
  };
}

/** Plays a transfer as a trace on the tunnel topology. */
export function transferTrace(id: string, title: LocalizedText, result: Transfer): Trace {
  const { config } = result;
  const t = traceBuilder({ id, title, nodes: TUNNEL_NODES, links: TUNNEL_LINKS, lanes: TUNNEL_LANES });
  const waitUntil = (at: number) => Math.max(0, at - t.now);
  let shown = 0;
  for (const event of result.events) {
    switch (event.kind) {
      case 'syn':
        t.phase(L('Handshake: each side states its MSS', 'Bắt tay: mỗi bên khai báo MSS'));
        cross(t, config, 'syn', { dir: 'up', flags: 'S', payload: 0, mss: event.arrived }, L('SYN', 'SYN'), {
          mssBeforeClamp: event.advertised,
          atEntry:
            event.arrived !== event.advertised
              ? say('MSS clamping rewrites the SYN on its way into the tunnel: MSS {from} becomes {to}, so that a full segment plus 40 bytes of headers fits the {mtu}-byte tunnel.', 'MSS clamping sửa gói SYN khi nó đi vào tunnel: MSS {from} thành {to}, để một segment đầy cộng 40 byte header vừa với tunnel {mtu} byte.', { from: event.advertised, to: event.arrived, mtu: config.tunnelMtu })
              : say('The laptop advertises MSS {mss}: its own MTU {mtu} minus 20 bytes of IPv4 and 20 of TCP.', 'Laptop khai báo MSS {mss}: MTU của chính nó là {mtu} trừ 20 byte IPv4 và 20 byte TCP.', { mss: event.advertised, mtu: config.lanMtu }),
        });
        break;
      case 'synack':
        cross(t, config, 'synack', { dir: 'down', flags: 'S.', payload: 0, mss: event.arrived }, L('SYN-ACK', 'SYN-ACK'), {
          wait: waitUntil(event.at),
          mssBeforeClamp: event.advertised,
          ...(event.arrived !== event.advertised
            ? { atEntry: say('The datacenter router clamps the SYN-ACK the same way: MSS {from} becomes {to}.', 'Router datacenter cũng clamp gói SYN-ACK như vậy: MSS {from} thành {to}.', { from: event.advertised, to: event.arrived }) }
            : {}),
        });
        break;
      case 'request':
        t.phase(L('Request', 'Yêu cầu'));
        cross(t, config, 'request', { dir: 'up', flags: 'P.', payload: event.bytes }, L('GET request', 'Yêu cầu GET'), { wait: waitUntil(event.at) });
        break;
      case 'data': {
        shown += 1;
        if (shown > 3) break;
        t.phase(event.attempt === 1 ? L('Response', 'Phản hồi') : say('Retransmission {n}', 'Gửi lại lần {n}', { n: event.attempt - 1 }));
        const spec: TcpSpec = { dir: 'down', flags: '.', payload: event.total - IP_TCP };
        const title = say('Data, {size} bytes', 'Dữ liệu, {size} byte', { size: event.total });
        if (event.fate === 'delivered' || event.fate === 'fragmented') {
          cross(t, config, `data-${event.attempt}`, spec, title, {
            wait: waitUntil(event.at),
            atEntry:
              event.fate === 'fragmented'
                ? say('The tunnel MTU allowed {inner} bytes, but with {overhead} bytes of encapsulation the outer packet is {outer} bytes, more than the {underlay}-byte underlay. The router fragments the outer packet: it arrives, as two pieces that many paths drop.', 'MTU của tunnel cho phép {inner} byte, nhưng thêm {overhead} byte đóng gói thì gói bên ngoài dài {outer} byte, vượt underlay {underlay} byte. Router phân mảnh gói bên ngoài: nó vẫn tới nơi, nhưng thành hai mảnh mà nhiều đường truyền sẽ vứt bỏ.', { inner: event.total, overhead: ENCAP[config.encap].overhead, outer: event.total + ENCAP[config.encap].overhead, underlay: config.underlayMtu })
                : undefined,
          });
          if (event.fate === 'fragmented') t.annotate({ status: 'error' });
          break;
        }
        t.hop('server', 'dc', { title, detail: L('A full-size segment with DF set: Linux sets DF on TCP so that the path can tell it the MTU.', 'Một segment đầy với cờ DF: Linux bật DF cho TCP để đường đi có thể báo lại MTU.'), packet: tcpPacket(`data-${event.attempt}`, spec, 64), duration: 1, wait: waitUntil(event.at) });
        if (event.fate === 'too-big') {
          t.local('dc', {
            title: L('Too big for wg0', 'Quá lớn cho wg0'),
            detail: say('The packet is {size} bytes, wg0 carries at most {mtu}, and DF forbids fragmenting. The router drops it and answers with ICMP type 3 code 4.', 'Gói dài {size} byte, wg0 chỉ mang tối đa {mtu} byte, và DF cấm phân mảnh. Router bỏ gói và trả lời bằng ICMP type 3 code 4.', { size: event.total, mtu: config.tunnelMtu }),
            status: 'dropped',
          });
        } else {
          t.hop('dc', 'internet', {
            title,
            detail: say('Encapsulated, the packet is {outer} bytes: too big for the {underlay}-byte underlay. It is fragmented, and this path drops fragments. No ICMP comes back to anyone.', 'Sau khi đóng gói, gói dài {outer} byte: quá lớn cho underlay {underlay} byte. Nó bị phân mảnh, và đường này vứt bỏ mảnh. Không có ICMP nào gửi về cho ai cả.', { outer: event.total + ENCAP[config.encap].overhead, underlay: config.underlayMtu }),
            status: 'dropped',
            duration: 5,
          });
        }
        break;
      }
      case 'icmp':
        if (shown > 3) break;
        t.hop('dc', 'server', { title: L('ICMP fragmentation needed', 'ICMP fragmentation needed'), detail: say('“Fragmentation needed and DF set, next-hop MTU {mtu}.” This message is the only way the server can learn the path MTU.', '“Fragmentation needed and DF set, next-hop MTU {mtu}.” Thông điệp này là cách duy nhất để máy chủ biết MTU của đường đi.', { mtu: event.mtu }), packet: icmpPacket(`icmp-${shown}`, event.mtu), duration: 1, wait: waitUntil(event.at) });
        if (event.accepted) {
          t.local('server', {
            title: L('Path MTU lowered', 'Hạ path MTU'),
            detail: say('The kernel caches MTU {mtu} for this destination (`ip route get` shows it for 10 minutes) and retransmits at once with {seg}-byte segments.', 'Kernel lưu MTU {mtu} cho đích này (`ip route get` hiện nó trong 10 phút) và gửi lại ngay với segment {seg} byte.', { mtu: event.mtu, seg: event.mtu - IP_TCP }),
            status: 'success',
          });
        } else {
          t.local('server', { title: L('INPUT drops the ICMP', 'INPUT bỏ gói ICMP'), detail: L('A firewall rule drops every ICMP packet, so TCP never hears why its segment vanished. It waits for its retransmission timer and sends the same size again.', 'Một luật tường lửa bỏ mọi gói ICMP, nên TCP không bao giờ biết vì sao segment của nó biến mất. Nó chờ hết bộ định thời gửi lại rồi gửi lại đúng kích thước cũ.'), status: 'dropped' });
        }
        break;
      case 'ack':
        t.local('laptop', { title: L('Data arrives', 'Dữ liệu tới nơi'), detail: say('The laptop receives a {size}-byte packet and ACKs it. Every later segment has the same size, so the rest of the download flows the same way.', 'Laptop nhận gói {size} byte và gửi ACK. Mọi segment sau đều cùng kích thước, nên phần còn lại của việc tải diễn ra y như vậy.', { size: result.lastPacket }), status: 'success', state: [serverPanel(result)] });
        break;
      case 'gave-up':
        t.local('laptop', {
          title: L('The client gives up', 'Client bỏ cuộc'),
          detail: say('{n} retransmissions of the same {size}-byte segment, each lost in the same place. The handshake and the request went through, so nothing reports an error: the download just hangs until curl’s 30-second limit.', '{n} lần gửi lại cùng một segment {size} byte, lần nào cũng mất ở cùng một chỗ. Bắt tay và yêu cầu đều đã qua, nên không gì báo lỗi: việc tải cứ treo cho tới giới hạn 30 giây của curl.', { n: result.retransmissions, size: result.lastPacket }),
          status: 'error',
          wait: waitUntil(event.at),
          state: [serverPanel(result)],
        });
        break;
    }
  }
  const ok = result.status === 'complete' && !result.outerFragmented;
  return t.build(
    {
      ok,
      code: result.status,
      summary:
        result.status === 'stalled'
          ? say('Stalled: {n} retransmissions of a {size}-byte packet, none delivered.', 'Bị treo: {n} lần gửi lại gói {size} byte, không lần nào tới nơi.', { n: result.retransmissions, size: result.lastPacket })
          : result.outerFragmented
            ? say('Delivered, but every full-size packet was fragmented on the underlay.', 'Tới nơi, nhưng mọi gói đầy kích thước đều bị phân mảnh trên underlay.')
            : say('Delivered in {size}-byte packets.', 'Tới nơi bằng các gói {size} byte.', { size: result.lastPacket }),
    },
    { status: result.status, mss: result.mss, pmtu: result.pmtu, firstPacket: result.firstPacket, lastPacket: result.lastPacket, icmpSent: result.icmpSent, icmpDropped: result.icmpDropped, outerFragmented: result.outerFragmented, retransmissions: result.retransmissions },
  );
}
