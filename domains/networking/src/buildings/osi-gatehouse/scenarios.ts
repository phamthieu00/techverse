import { L, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type Label, type Packet, type PacketLayer, type StatePanel, type Trace, type TraceLink, type TraceNode } from '@techverse/lab-engine';
import { say } from '../../sim';
import { ENCAP, fragment, ipv4Layer, SITE, transfer, transferTrace, TUNNEL_LANES, TUNNEL_LINKS, TUNNEL_NODES, type PathConfig } from './path';

// --- Scenario 1: down the stack, across two devices, up the stack -----------------------

const MAC = {
  laptop: '02:00:0a:0a:00:14',
  routerLan: '02:00:0a:0a:00:01',
  routerDc: '02:00:0a:14:00:01',
  server: '02:00:0a:14:00:0a',
} as const;

const LAN_NODES: TraceNode[] = [
  { id: 'laptop', kind: 'client', label: L('Laptop', 'Laptop'), caption: SITE.laptop, position: { x: 0, y: 150 } },
  { id: 'switch', kind: 'switch', label: L('Office switch', 'Switch văn phòng'), caption: L('layer 2', 'tầng 2'), position: { x: 240, y: 150 } },
  { id: 'router', kind: 'router', label: L('Router', 'Router'), caption: `${SITE.branchLan} · ${SITE.dcLan}`, position: { x: 480, y: 150 } },
  { id: 'server', kind: 'server', label: L('git.internal', 'git.internal'), caption: SITE.server, position: { x: 720, y: 150 } },
];

const LAN_LINKS: TraceLink[] = [
  { id: 'laptop-switch', a: 'laptop', b: 'switch', label: L('port 7', 'cổng 7') },
  { id: 'switch-router', a: 'switch', b: 'router', label: L('port 1', 'cổng 1') },
  { id: 'router-server', a: 'router', b: 'server', label: 'eth1' },
];

const HTTP_BYTES = 420;
const TLS_RECORD = 5 + HTTP_BYTES + 1 + 16;
const SEGMENT = 20 + TLS_RECORD;
const IP_PACKET = 20 + SEGMENT;
const FRAME = 14 + IP_PACKET + 4;
const ON_WIRE = 8 + FRAME + 12;

const httpLayer: PacketLayer = {
  name: 'HTTP',
  summary: 'GET /platform/monorepo',
  fields: [
    { name: 'Request line', value: 'GET /platform/monorepo HTTP/1.1' },
    { name: 'Host', value: 'git.internal' },
    { name: 'Size', value: `${HTTP_BYTES} bytes`, note: L('Request line, headers and the blank line that ends them.', 'Dòng yêu cầu, các header và dòng trống kết thúc chúng.') },
  ],
};

const tlsLayer: PacketLayer = {
  name: 'TLS',
  summary: 'Application Data',
  fields: [
    { name: 'Content type', value: '23 (application data)' },
    { name: 'Legacy version', value: '0x0303' },
    { name: 'Length', value: String(TLS_RECORD - 5), note: L('The HTTP bytes plus one byte of inner content type, encrypted, then a 16-byte AEAD tag. The 5-byte record header comes on top.', 'Các byte HTTP cộng một byte content type bên trong, đã mã hoá, rồi một tag AEAD 16 byte. Header record 5 byte nằm ở trên cùng.') },
  ],
};

const tcpLayer: PacketLayer = {
  name: 'TCP',
  summary: '[P.]',
  fields: [
    { name: 'Source port', value: '51514' },
    { name: 'Destination port', value: '443', note: L('The port picks the process on the server: here nginx.', 'Port chọn tiến trình trên máy chủ: ở đây là nginx.') },
    { name: 'Flags', value: 'PSH, ACK' },
    { name: 'Header length', value: '20 bytes', note: L('No options in this example. Real segments usually carry 12 bytes of timestamps.', 'Ví dụ này không có option. Segment thật thường mang 12 byte timestamp.') },
    { name: 'Payload', value: `${TLS_RECORD} bytes` },
  ],
};

const ip = (ttl: number) => ipv4Layer(SITE.laptop, SITE.server, IP_PACKET, '6 (TCP)', { df: true, ttl, id: 0x3c2a });

const ethernet = (src: string, dst: string): PacketLayer => ({
  name: 'Ethernet',
  fields: [
    { name: 'Destination MAC', value: dst },
    { name: 'Source MAC', value: src },
    { name: 'EtherType', value: '0x0800 (IPv4)', note: L('Tells the receiver which layer-3 protocol is inside.', 'Cho bên nhận biết bên trong là giao thức tầng 3 nào.') },
    { name: 'FCS', value: '4 bytes (CRC-32)', note: L('A trailer, not a header: it is appended after the payload.', 'Là trailer chứ không phải header: nó được nối vào sau payload.') },
  ],
});

const packet = (id: string, summary: string, layers: PacketLayer[]): Packet => ({ id, summary, tone: layers.length > 2 ? 'tcp' : 'tls', layers });

const SEGMENT_SUMMARY = `${SITE.laptop}.51514 > ${SITE.server}.443: Flags [P.], length ${TLS_RECORD}`;

function sizes(rows: [Label, number, number][]): StatePanel {
  return { id: 'sizes', nodeId: 'laptop', title: L('Bytes added per layer', 'Số byte mỗi tầng thêm vào'), columns: [L('layer', 'tầng'), L('adds', 'thêm'), L('total', 'tổng')], rows: rows.map(([layer, adds, total]) => [layer, `+${adds}`, String(total)]) };
}

const SIZE_ROWS: [Label, number, number][] = [
  ['7 HTTP', HTTP_BYTES, HTTP_BYTES],
  ['6 TLS record', TLS_RECORD - HTTP_BYTES, TLS_RECORD],
  ['4 TCP', 20, SEGMENT],
  ['3 IPv4', 20, IP_PACKET],
  ['2 Ethernet', 18, FRAME],
  [L('1 preamble + gap', '1 preamble + khoảng nghỉ'), 20, ON_WIRE],
];

export function encapsulationScenario(): Trace {
  const t = traceBuilder({ id: 'osi-encapsulation', title: L('One request through the layers', 'Một yêu cầu đi qua các tầng'), nodes: LAN_NODES, links: LAN_LINKS, lanes: ['laptop', 'switch', 'router', 'server'] });
  t.phase(L('Down the stack on the laptop', 'Đi xuống ngăn xếp trên laptop'));
  t.local('laptop', { title: L('Layer 7: HTTP', 'Tầng 7: HTTP'), detail: say('git opens https://git.internal/platform/monorepo. The request is {n} bytes of text; nothing below this layer cares what it says.', 'git mở https://git.internal/platform/monorepo. Yêu cầu là {n} byte văn bản; không tầng nào bên dưới quan tâm nó nói gì.', { n: HTTP_BYTES }), packet: packet('l7', 'HTTP GET /platform/monorepo', [httpLayer]), state: [sizes(SIZE_ROWS.slice(0, 1))] });
  t.local('laptop', { title: L('TLS: encrypt', 'TLS: mã hoá'), detail: say('TLS encrypts the request into one record of {n} bytes. TLS does not fit neatly into one OSI layer: it runs over TCP and below HTTP, and people call it layer 6 or "layer 4.5".', 'TLS mã hoá yêu cầu thành một record {n} byte. TLS không nằm gọn trong một tầng OSI nào: nó chạy trên TCP và dưới HTTP, và người ta gọi nó là tầng 6 hoặc "tầng 4.5".', { n: TLS_RECORD }), packet: packet('l6', `TLS Application Data, ${TLS_RECORD} bytes`, [tlsLayer, httpLayer]), state: [sizes(SIZE_ROWS.slice(0, 2))] });
  t.local('laptop', { title: L('Layer 4: TCP segment', 'Tầng 4: segment TCP'), detail: L('TCP adds ports (which process), sequence numbers and flags. Its unit is the segment.', 'TCP thêm port (tiến trình nào), số thứ tự và cờ. Đơn vị của nó là segment.'), packet: packet('l4', SEGMENT_SUMMARY, [tcpLayer, tlsLayer, httpLayer]), state: [sizes(SIZE_ROWS.slice(0, 3))] });
  t.local('laptop', { title: L('Layer 3: IP packet', 'Tầng 3: gói IP'), detail: L('IP adds the end-to-end addresses, TTL and DF. Its unit is the packet, and these addresses do not change on the way (no NAT here).', 'IP thêm địa chỉ đầu cuối, TTL và DF. Đơn vị của nó là packet, và các địa chỉ này không đổi trên đường đi (ở đây không có NAT).'), packet: packet('l3', SEGMENT_SUMMARY, [ip(64), tcpLayer, tlsLayer, httpLayer]), state: [sizes(SIZE_ROWS.slice(0, 4))] });
  t.local('laptop', { title: L('Layer 2: Ethernet frame', 'Tầng 2: frame Ethernet'), detail: L('The destination is on another subnet, so the frame goes to the router’s MAC, learned with ARP. 14 bytes of header in front, a 4-byte FCS behind.', 'Đích nằm ở subnet khác, nên frame được gửi tới MAC của router, học được qua ARP. 14 byte header phía trước, 4 byte FCS phía sau.'), packet: packet('l2', SEGMENT_SUMMARY, [ethernet(MAC.laptop, MAC.routerLan), ip(64), tcpLayer, tlsLayer, httpLayer]), state: [sizes(SIZE_ROWS.slice(0, 5))] });
  t.local('laptop', { title: L('Layer 1: bits on the wire', 'Tầng 1: bit trên dây'), detail: say('The NIC sends an 8-byte preamble, the {frame}-byte frame and then keeps a 12-byte inter-frame gap: {wire} byte times of link capacity for {http} bytes of HTTP.', 'Card mạng gửi 8 byte preamble, frame {frame} byte rồi giữ khoảng nghỉ 12 byte giữa các frame: {wire} byte thời gian của đường truyền cho {http} byte HTTP.', { frame: FRAME, wire: ON_WIRE, http: HTTP_BYTES }), state: [sizes(SIZE_ROWS)] });

  t.phase(L('Across the network', 'Băng qua mạng'));
  const frame1 = packet('frame-1', SEGMENT_SUMMARY, [ethernet(MAC.laptop, MAC.routerLan), ip(64), tcpLayer, tlsLayer, httpLayer]);
  t.hop('laptop', 'switch', { title: L('Frame', 'Frame'), detail: L('The frame enters switch port 7.', 'Frame đi vào port 7 của switch.'), packet: frame1, duration: 1 });
  t.local('switch', {
    title: L('Switch: read layer 2 only', 'Switch: chỉ đọc tầng 2'),
    detail: say('The switch reads the destination MAC {mac}, finds it on port 1 in its MAC table and forwards the frame unchanged. It never looks at the IP header.', 'Switch đọc MAC đích {mac}, tìm thấy nó ở port 1 trong bảng MAC rồi chuyển tiếp frame nguyên vẹn. Nó không hề nhìn vào header IP.', { mac: MAC.routerLan }),
    state: [{ id: 'mac-table', nodeId: 'switch', title: L('MAC address table', 'Bảng địa chỉ MAC'), columns: ['MAC', L('port', 'cổng')], rows: [[MAC.laptop, '7'], [MAC.routerLan, '1']] }],
  });
  t.hop('switch', 'router', { title: L('Frame', 'Frame'), detail: L('Same bytes, out of port 1.', 'Vẫn những byte ấy, đi ra port 1.'), packet: frame1, duration: 1 });
  t.local('router', {
    title: L('Router: new frame, same packet', 'Router: frame mới, gói cũ'),
    detail: L('The router checks the FCS and discards the Ethernet header. It reads the IP destination, finds 10.20.0.0/24 on eth1, lowers TTL from 64 to 63 and recomputes the IPv4 header checksum. Then it builds a new Ethernet header with its own eth1 MAC and the server’s MAC. TCP, TLS and HTTP pass through untouched.', 'Router kiểm tra FCS và bỏ header Ethernet. Nó đọc địa chỉ IP đích, thấy 10.20.0.0/24 nằm trên eth1, giảm TTL từ 64 xuống 63 và tính lại checksum của header IPv4. Sau đó nó dựng header Ethernet mới với MAC eth1 của chính nó và MAC của máy chủ. TCP, TLS và HTTP đi qua nguyên vẹn.'),
    state: [{ id: 'rewrite', nodeId: 'router', title: L('What the router changed', 'Router đã đổi những gì'), columns: [L('field', 'trường'), L('before', 'trước'), L('after', 'sau')], rows: [['dst MAC', MAC.routerLan, MAC.server], ['src MAC', MAC.laptop, MAC.routerDc], ['TTL', '64', '63'], [L('IP addresses', 'địa chỉ IP'), L('unchanged', 'không đổi'), L('unchanged', 'không đổi')], [L('TCP ports', 'cổng TCP'), L('unchanged', 'không đổi'), L('unchanged', 'không đổi')]] }],
  });
  t.hop('router', 'server', { title: L('Frame', 'Frame'), detail: L('A new frame carrying the same IP packet.', 'Một frame mới mang cùng gói IP.'), packet: packet('frame-2', SEGMENT_SUMMARY, [ethernet(MAC.routerDc, MAC.server), ip(63), tcpLayer, tlsLayer, httpLayer]), duration: 1 });

  t.phase(L('Up the stack on the server', 'Đi lên ngăn xếp trên máy chủ'));
  t.local('server', { title: L('Layer 2', 'Tầng 2'), detail: L('FCS correct, destination MAC is mine, EtherType 0x0800: hand the payload to IPv4.', 'FCS đúng, MAC đích là của mình, EtherType 0x0800: chuyển payload cho IPv4.') });
  t.local('server', { title: L('Layer 3', 'Tầng 3'), detail: L('Destination 10.20.0.10 is mine, protocol 6: hand the payload to TCP.', 'Đích 10.20.0.10 là của mình, protocol 6: chuyển payload cho TCP.') });
  t.local('server', { title: L('Layer 4', 'Tầng 4'), detail: L('Port 443 belongs to nginx’s socket, and the sequence number is the next one expected: queue the bytes for nginx.', 'Port 443 thuộc socket của nginx, và số thứ tự đúng là số đang chờ: xếp các byte vào hàng đợi cho nginx.') });
  t.local('server', { title: L('TLS and HTTP', 'TLS và HTTP'), detail: say('nginx decrypts the record, checks the tag and reads the {n}-byte request. Of the {wire} byte times sent, {pct}% were headers and framing.', 'nginx giải mã record, kiểm tra tag và đọc yêu cầu {n} byte. Trong {wire} byte thời gian đã gửi, {pct}% là header và khung.', { n: HTTP_BYTES, wire: ON_WIRE, pct: Math.round(((ON_WIRE - HTTP_BYTES) / ON_WIRE) * 100) }), status: 'success' });
  return t.build({ ok: true, code: 'delivered', summary: say('Delivered: {http} bytes of HTTP became a {frame}-byte frame, and only layer 2 changed on the way.', 'Tới nơi: {http} byte HTTP thành một frame {frame} byte, và trên đường đi chỉ tầng 2 thay đổi.', { http: HTTP_BYTES, frame: FRAME }) }, { frame: FRAME, packet: IP_PACKET });
}

// --- Scenario 2: IPv4 fragmentation with DF clear ---------------------------------------

export const FRAGMENT_DEMO = { total: 1500, mtu: 1420, id: 0x1c46 } as const;

export function fragmentationScenario(): Trace {
  const t = traceBuilder({ id: 'osi-fragmentation', title: L('A router fragments a datagram', 'Router phân mảnh một datagram'), nodes: TUNNEL_NODES, links: TUNNEL_LINKS, lanes: TUNNEL_LANES });
  const { total, mtu, id } = FRAGMENT_DEMO;
  const pieces = fragment(total, mtu);
  const overhead = ENCAP.wireguard.overhead;
  const udp = (length: number): PacketLayer => ({ name: 'UDP', fields: [{ name: 'Source port', value: '40112' }, { name: 'Destination port', value: '514' }, { name: 'Length', value: String(length) }] });
  const datagram = (ttl: number): Packet => ({
    id: 'datagram',
    summary: `${SITE.laptop}.40112 > ${SITE.server}.514: UDP, length ${total - 28}`,
    tone: 'udp',
    layers: [ipv4Layer(SITE.laptop, SITE.server, total, '17 (UDP)', { df: false, ttl, id }), udp(total - 20)],
  });
  const piece = (index: number, ttl: number): Packet => {
    const p = pieces[index] ?? { total: 0, payload: 0, offset: 0, more: false };
    return {
      id: `fragment-${index + 1}`,
      summary: `${SITE.laptop} > ${SITE.server}: ip-proto-17, frag id ${id} offset ${p.offset * 8}${p.more ? ', flags [+]' : ''}, length ${p.payload}`,
      tone: 'udp',
      layers: [
        ipv4Layer(SITE.laptop, SITE.server, p.total, '17 (UDP)', { df: false, ttl, id, offset: p.offset, more: p.more }),
        index === 0 ? udp(total - 20) : { name: 'Data', fields: [{ name: 'Bytes', value: String(p.payload), note: L('No UDP header in this fragment: no ports for a firewall or NAT to match.', 'Mảnh này không có header UDP: không có port nào để tường lửa hay NAT so khớp.') }] },
      ],
    };
  };

  t.phase(L('One datagram, DF clear', 'Một datagram, DF tắt'));
  t.hop('laptop', 'branch', {
    title: say('UDP, {n} bytes', 'UDP, {n} byte', { n: total }),
    detail: L('A log shipper on the laptop sends a 1472-byte syslog message over UDP. Its socket uses `IP_PMTUDISC_DONT`, so DF is clear and routers are allowed to fragment.', 'Một log shipper trên laptop gửi một thông điệp syslog 1472 byte qua UDP. Socket của nó dùng `IP_PMTUDISC_DONT`, nên DF tắt và router được phép phân mảnh.'),
    packet: datagram(64),
    duration: 1,
  });
  t.local('branch', {
    title: L('Fragment for wg0', 'Phân mảnh cho wg0'),
    detail: say('The packet is {total} bytes and wg0 carries {mtu}. Each fragment repeats the 20-byte IP header and carries a multiple of 8 data bytes: {list}. They share Identification 0x{id}.', 'Gói dài {total} byte còn wg0 mang được {mtu}. Mỗi mảnh lặp lại header IP 20 byte và mang số byte dữ liệu là bội của 8: {list}. Chúng dùng chung Identification 0x{id}.', {
      total,
      mtu,
      list: pieces.map((p) => `${p.payload} @ offset ${p.offset}${p.more ? ' MF' : ''}`).join(', '),
      id: id.toString(16),
    }),
    state: [{ id: 'fragments', nodeId: 'branch', title: L('Fragments', 'Các mảnh'), columns: ['#', L('total', 'tổng'), L('data', 'dữ liệu'), 'offset (×8)', 'MF'], rows: pieces.map((p, index) => [String(index + 1), String(p.total), String(p.payload), `${p.offset} (${p.offset * 8})`, p.more ? '1' : '0']) }],
  });
  pieces.forEach((p, index) => {
    t.phase(say('Fragment {n}', 'Mảnh {n}', { n: index + 1 }));
    t.hop('branch', 'internet', { title: say('Fragment {n} in the tunnel', 'Mảnh {n} trong tunnel', { n: index + 1 }), detail: say('WireGuard wraps the {inner}-byte fragment: {outer} bytes on the underlay, which fits 1500.', 'WireGuard bọc mảnh {inner} byte: {outer} byte trên underlay, vừa với 1500.', { inner: p.total, outer: p.total + overhead }), packet: piece(index, 63), duration: 5 });
    t.hop('internet', 'dc', { title: say('Fragment {n} in the tunnel', 'Mảnh {n} trong tunnel', { n: index + 1 }), detail: L('The underlay carries ordinary WireGuard packets; it never sees that the inside is a fragment.', 'Underlay chỉ mang những gói WireGuard bình thường; nó không hề thấy bên trong là một mảnh.'), packet: piece(index, 63), duration: 5 });
    t.hop('dc', 'server', { title: say('Fragment {n}', 'Mảnh {n}', { n: index + 1 }), detail: L('Routers forward fragments independently. They could even take different paths.', 'Router chuyển tiếp từng mảnh độc lập. Chúng thậm chí có thể đi theo các đường khác nhau.'), packet: piece(index, 62), duration: 1 });
  });
  t.phase(L('Reassembly', 'Ráp lại'));
  t.local('server', {
    title: L('Reassemble at the destination', 'Ráp lại tại đích'),
    detail: L('Only the destination reassembles. It buffers fragments by (source, destination, protocol, Identification) until the one without MF arrives and every offset is covered, then hands one 1480-byte UDP datagram up. Had one fragment been lost, the whole datagram would be gone after the 30-second reassembly timeout (`net.ipv4.ipfrag_time`).', 'Chỉ đích mới ráp lại. Nó giữ các mảnh theo (nguồn, đích, protocol, Identification) cho tới khi mảnh không có MF tới và mọi offset đều đủ, rồi chuyển một datagram UDP 1480 byte lên trên. Nếu mất một mảnh, cả datagram sẽ mất sau thời hạn ráp lại 30 giây (`net.ipv4.ipfrag_time`).'),
    status: 'success',
  });
  return t.build({ ok: pieces.length === 2, code: 'reassembled', summary: say('{n} fragments, reassembled at git.internal: the same bytes, at the cost of an extra header and a single point of loss.', '{n} mảnh, được ráp lại tại git.internal: vẫn những byte ấy, đổi lại một header thừa và nguy cơ mất cả gói chỉ vì một mảnh.', { n: pieces.length }) }, { fragments: pieces.length });
}

// --- Scenario 3: Path MTU Discovery working --------------------------------------------

export const PMTUD_PATH: PathConfig = { encap: 'wireguard', underlayMtu: 1500, tunnelMtu: 1420, lanMtu: 1500, mssClamp: false, serverAcceptsFragNeeded: true, underlayDropsFragments: true };
export const DOWNLOAD_BYTES = 10_485_760;

export function pmtudScenario(): Trace {
  return transferTrace('osi-pmtud', L('Path MTU Discovery', 'Path MTU Discovery'), transfer(PMTUD_PATH, DOWNLOAD_BYTES));
}

export const SCENARIO_TEXT: Record<'encapsulation' | 'fragmentation' | 'pmtud', { label: LocalizedText; description: LocalizedText }> = {
  encapsulation: { label: L('Encapsulation', 'Đóng gói'), description: L('An HTTPS request goes down five headers and up again.', 'Một yêu cầu HTTPS đi xuống qua năm header rồi đi lên lại.') },
  fragmentation: { label: L('Fragmentation (DF clear)', 'Phân mảnh (DF tắt)'), description: L('A 1500-byte datagram meets a 1420-byte tunnel.', 'Một datagram 1500 byte gặp tunnel 1420 byte.') },
  pmtud: { label: L('Path MTU Discovery (DF set)', 'Path MTU Discovery (DF bật)'), description: L('TCP learns the tunnel’s MTU from one ICMP message.', 'TCP biết MTU của tunnel nhờ một thông điệp ICMP.') },
};
