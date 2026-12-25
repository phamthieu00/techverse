import { L, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type Packet, type StatePanel, type Trace, type TraceNode } from '@techverse/lab-engine';
import { say } from '../../sim';
import { fdbLines, type HostInfo, NODE_A, NODE_B, outerBytes, OVERHEAD, podRoutes, programmedFdb, VXLAN, vtepIp } from './overlay';

const NODES: TraceNode[] = [
  { id: 'pod-a', kind: 'process', label: L('Pod web', 'Pod web'), caption: NODE_A.pod, position: { x: 0, y: 120 } },
  { id: 'a', kind: 'server', label: L('node-a', 'node-a'), caption: NODE_A.ip, position: { x: 200, y: 120 } },
  { id: 'fabric', kind: 'switch', label: L('Underlay', 'Underlay'), caption: L('knows hosts only', 'chỉ biết các host'), position: { x: 400, y: 120 } },
  { id: 'b', kind: 'server', label: L('node-b', 'node-b'), caption: NODE_B.ip, position: { x: 600, y: 120 } },
  { id: 'pod-b', kind: 'process', label: L('Pod orders', 'Pod orders'), caption: NODE_B.pod, position: { x: 800, y: 120 } },
];
const LINKS = [
  { id: 'pa-a', a: 'pod-a', b: 'a', label: 'veth' },
  { id: 'a-f', a: 'a', b: 'fabric' },
  { id: 'f-b', a: 'fabric', b: 'b' },
  { id: 'b-pb', a: 'b', b: 'pod-b', label: 'veth' },
];
/** The kernel derives the outer source port from the inner flow; one flow keeps one port. */
const FLOW_PORT = 53219;

const terminal = (id: string, nodeId: string, title: LocalizedText, lines: string[]): StatePanel => ({ id, nodeId, title, rows: lines.map((line) => [line]) });

const inner = (id: string, from: HostInfo, to: HostInfo, text: string, bytes: number): Packet => ({
  id,
  summary: `IP ${from.pod} > ${to.pod}: ${text}`,
  tone: text.startsWith('ICMP') ? 'icmp' : 'tcp',
  layers: [{ name: 'IPv4', summary: `${bytes} bytes`, fields: [{ name: 'Source', value: from.pod }, { name: 'Destination', value: to.pod }, { name: 'Total length', value: String(bytes) }] }],
});

const wrapped = (id: string, from: HostInfo, to: HostInfo, outerDst: string, text: string, bytes: number): Packet => ({
  id,
  summary: `IP ${from.ip}.${FLOW_PORT} > ${outerDst}.${VXLAN.port}: VXLAN, flags [I] (0x08), vni ${VXLAN.vni}`,
  tone: 'udp',
  layers: [
    { name: 'IPv4', summary: `outer, ${outerBytes(bytes)} bytes`, fields: [{ name: 'Source', value: from.ip }, { name: 'Destination', value: outerDst }] },
    { name: 'UDP', fields: [{ name: 'Source port', value: String(FLOW_PORT), note: L('A hash of the inner flow, so that routers with several paths keep each flow on one of them.', 'Giá trị băm của luồng bên trong, nhờ đó router có nhiều đường sẽ giữ mỗi luồng trên một đường.') }, { name: 'Destination port', value: String(VXLAN.port) }] },
    { name: 'VXLAN', fields: [{ name: 'VNI', value: String(VXLAN.vni), note: L('Which virtual network the frame belongs to.', 'Frame thuộc mạng ảo nào.') }] },
    { name: 'Ethernet', summary: 'inner', fields: [{ name: 'Source', value: from.vtep }, { name: 'Destination', value: to.vtep }] },
    { name: 'IPv4', summary: `inner: ${text}`, fields: [{ name: 'Source', value: from.pod }, { name: 'Destination', value: to.pod }] },
  ],
});

const start = (id: string, title: LocalizedText) => traceBuilder({ id: `overlay-${id}`, title, nodes: NODES, links: LINKS, lanes: NODES.map((node) => node.id) });

const lookups = (fdb: string[]): StatePanel[] => [
  terminal('routes', 'a', L('node-a$ ip route', 'node-a$ ip route'), podRoutes(NODE_A, [NODE_A, NODE_B])),
  terminal('neigh', 'a', L('node-a$ ip neigh show dev vxlan1', 'node-a$ ip neigh show dev vxlan1'), [`${vtepIp(NODE_B)} lladdr ${NODE_B.vtep} PERMANENT`]),
  terminal('fdb', 'a', L('node-a$ bridge fdb show dev vxlan1', 'node-a$ bridge fdb show dev vxlan1'), fdb),
];

const PING = 84;

export function deliveredScenario(): Trace {
  const t = start('delivered', L('A ping between two hosts', 'Một gói ping giữa hai host'));
  t.phase(L('Three lookups', 'Ba lần tra bảng'));
  t.hop('pod-a', 'a', { title: L('Out of the pod', 'Ra khỏi pod'), detail: say('The pod knows only its gateway, {g}. An ordinary packet of {n} bytes.', 'Pod chỉ biết gateway của nó, {g}. Một gói tin bình thường {n} byte.', { g: NODE_A.podNet.replace('.0/24', '.1'), n: PING }), packet: inner('p1', NODE_A, NODE_B, 'ICMP echo request', PING) });
  t.local('a', { title: L('Route, neighbour, forwarding entry', 'Route, neighbour, mục chuyển tiếp'), detail: say('The **route** sends {net} to the next hop {v} on `vxlan1`. The **neighbour** entry gives that next hop a MAC address. The **forwarding entry** (FDB) says behind which physical host this MAC address lives: {ip}. An agent has written all three; nothing had to be asked or learned.', '**Route** gửi {net} tới next hop {v} trên `vxlan1`. Mục **neighbour** cho next hop đó một địa chỉ MAC. **Mục chuyển tiếp** (FDB) cho biết địa chỉ MAC này nằm sau host vật lý nào: {ip}. Một agent đã ghi sẵn cả ba; không phải hỏi hay học gì.', { net: NODE_B.podNet, v: vtepIp(NODE_B), ip: NODE_B.ip }), state: lookups(fdbLines(programmedFdb(NODE_A, [NODE_A, NODE_B]))) });
  t.phase(L('Encapsulation', 'Đóng gói'));
  t.local('a', { title: say('{n} bytes become {o}', '{n} byte thành {o}', { n: PING, o: outerBytes(PING) }), detail: say('The complete inner frame becomes the payload of a UDP packet from {a} to {b}, port {p}. node-a is the **VTEP** (VXLAN tunnel endpoint) at this end.', 'Toàn bộ frame bên trong trở thành payload của một gói UDP từ {a} tới {b}, cổng {p}. Ở đầu này, node-a là **VTEP** (VXLAN tunnel endpoint).', { a: NODE_A.ip, b: NODE_B.ip, p: VXLAN.port }) });
  t.hop('a', 'fabric', { title: L('UDP from host to host', 'UDP từ host tới host'), detail: L('Switches and routers see two ordinary servers talking. They need no route for the pod network.', 'Switch và router chỉ thấy hai máy chủ bình thường đang nói chuyện. Chúng không cần route nào cho mạng pod.'), packet: wrapped('p2', NODE_A, NODE_B, NODE_B.ip, 'ICMP echo request', PING) });
  t.hop('fabric', 'b', { title: L('UDP from host to host', 'UDP từ host tới host'), detail: L('Unchanged, apart from the outer Ethernet header and TTL.', 'Giữ nguyên, trừ header Ethernet bên ngoài và TTL.'), packet: wrapped('p3', NODE_A, NODE_B, NODE_B.ip, 'ICMP echo request', PING) });
  t.phase(L('Decapsulation', 'Mở gói'));
  t.local('b', { title: say('Port {p}, VNI {v}: hand it to vxlan1', 'Cổng {p}, VNI {v}: giao cho vxlan1', { p: VXLAN.port, v: VXLAN.vni }), detail: L('The kernel removes the outer headers. The frame appears on `vxlan1` as if it had come through a cable, and is then routed to the pod. A packet with an unknown VNI would be dropped here.', 'Kernel gỡ các header bên ngoài. Frame xuất hiện trên `vxlan1` như thể vừa đi qua một sợi cáp, rồi được định tuyến tới pod. Gói mang VNI lạ sẽ bị bỏ ở đây.') });
  t.hop('b', 'pod-b', { title: L('ICMP echo request', 'ICMP echo request'), detail: say('The pod sees the real address of the sender, {ip}. No NAT was involved.', 'Pod thấy địa chỉ thật của bên gửi, {ip}. Không có NAT nào tham gia.', { ip: NODE_A.pod }), packet: inner('p4', NODE_A, NODE_B, 'ICMP echo request', PING) });
  t.hop('pod-b', 'b', { title: L('ICMP echo reply', 'ICMP echo reply'), detail: L('The way back uses the tables of node-b.', 'Chiều về dùng các bảng của node-b.'), packet: inner('p5', NODE_B, NODE_A, 'ICMP echo reply', PING) });
  t.hop('b', 'fabric', { title: L('The reply, wrapped', 'Gói trả lời, đã đóng gói'), detail: L('Same port 4789, other direction.', 'Vẫn cổng 4789, chiều ngược lại.'), packet: wrapped('p6', NODE_B, NODE_A, NODE_A.ip, 'ICMP echo reply', PING) });
  t.hop('fabric', 'a', { title: L('The reply, wrapped', 'Gói trả lời, đã đóng gói'), detail: L('Both destination ports are 4789; the source ports are hashes.', 'Cổng đích của cả hai chiều đều là 4789; cổng nguồn là giá trị băm.'), packet: wrapped('p7', NODE_B, NODE_A, NODE_A.ip, 'ICMP echo reply', PING) });
  t.hop('a', 'pod-a', { title: L('ICMP echo reply', 'ICMP echo reply'), detail: L('Unwrapped and delivered.', 'Đã mở gói và giao tới nơi.'), status: 'success', packet: inner('p8', NODE_B, NODE_A, 'ICMP echo reply', PING) });
  return t.build({ ok: true, code: 'delivered', summary: say('The underlay carried UDP between two hosts. Everything about pods happened at the two ends, for {n} extra bytes per packet.', 'Underlay chỉ chở UDP giữa hai host. Mọi chuyện về pod đều diễn ra ở hai đầu, với cái giá {n} byte thêm vào mỗi gói.', { n: OVERHEAD }) }, { outer: outerBytes(PING) });
}

export function staleScenario(): Trace {
  /** node-b was rebuilt and came back with a new address. node-a missed the update. */
  const rebuilt: HostInfo = { ...NODE_B, ip: '192.168.10.29', vtep: '02:42:0a:f4:02:9e' };
  const [entry] = programmedFdb(NODE_A, [NODE_A, NODE_B]);
  const outerDst = entry?.dst ?? NODE_B.ip;
  const reached = outerDst === rebuilt.ip;
  const t = start('stale', L('A forwarding entry nobody updated', 'Một mục chuyển tiếp không ai cập nhật'));
  t.phase(L('Before', 'Trước đó'));
  t.local('b', { title: say('node-b returns as {ip}', 'node-b trở lại với địa chỉ {ip}', { ip: rebuilt.ip }), detail: L('The machine was replaced overnight. It has a new address and a new VXLAN MAC address. The agent on node-a had lost its connection to the control plane and still has the old entries.', 'Máy này được thay trong đêm. Nó có địa chỉ mới và địa chỉ MAC VXLAN mới. Agent trên node-a đã mất kết nối tới control plane và vẫn giữ các mục cũ.'), state: [terminal('b-addr', 'b', L('node-b$ ip -br addr; ip -br link show vxlan1', 'node-b$ ip -br addr; ip -br link show vxlan1'), [`eth0             UP             ${rebuilt.ip}/24`, `vxlan1           UNKNOWN        ${rebuilt.vtep} <BROADCAST,MULTICAST,UP,LOWER_UP>`])] });
  t.phase(L('A new connection', 'Một kết nối mới'));
  t.hop('pod-a', 'a', { title: L('SYN to the pod orders', 'SYN tới pod orders'), detail: L('Nothing is wrong inside the pod.', 'Bên trong pod không có gì sai.'), packet: inner('s1', NODE_A, NODE_B, 'Flags [S], length 0', 60) });
  t.local('a', { title: L('The three lookups succeed', 'Ba lần tra bảng đều thành công'), detail: say('Route, neighbour and FDB entry all exist, so the kernel has no reason to complain. The entry points to {ip}.', 'Route, neighbour và mục FDB đều có, nên kernel không có lý do gì để báo lỗi. Mục đó trỏ tới {ip}.', { ip: outerDst }), state: lookups(fdbLines([{ mac: NODE_B.vtep, dst: outerDst }])) });
  t.hop('a', 'fabric', { title: L('Encapsulated and sent', 'Đóng gói và gửi đi'), detail: L('A capture on `vxlan1` and one on `eth0` of node-a both look healthy.', 'Bắt gói trên `vxlan1` và trên `eth0` của node-a đều trông khoẻ mạnh.'), packet: wrapped('s2', NODE_A, NODE_B, outerDst, 'Flags [S]', 60) });
  t.local('fabric', { title: reached ? L('Delivered', 'Đã giao') : say('Nobody has {ip}', 'Không ai giữ {ip}', { ip: outerDst }), detail: L('ARP for the old address gets no answer, and the packet is dropped. If another machine had received that address in the meantime, the packet would end there instead.', 'ARP cho địa chỉ cũ không có hồi âm, và gói tin bị bỏ. Nếu trong lúc đó một máy khác đã nhận địa chỉ này, gói tin sẽ kết thúc ở máy đó.'), status: reached ? 'success' : 'error' });
  t.local('pod-a', { title: L('Timeout', 'Timeout'), detail: L('The application sees a silent timeout, and only for pods on this one host.', 'Ứng dụng thấy một lần timeout im lặng, và chỉ với các pod trên đúng host này.'), status: 'error', duration: 3000 });
  t.phase(L('How to find it', 'Cách tìm ra'));
  t.local('a', { title: L('Compare the entry with the host', 'So mục đó với host thật'), detail: say('`bridge fdb show dev vxlan1` says {a}; node-b says {b}, and even the MAC address is different. A capture on **both** hosts shows it as well: packets leave node-a, none arrive at node-b.', '`bridge fdb show dev vxlan1` ghi {a}; node-b ghi {b}, và cả địa chỉ MAC cũng khác. Bắt gói trên **cả hai** host cũng cho thấy điều đó: gói rời node-a, không gói nào tới node-b.', { a: outerDst, b: rebuilt.ip }), state: [terminal('cap-b', 'b', L('node-b# tcpdump -ni eth0 udp port 4789', 'node-b# tcpdump -ni eth0 udp port 4789'), [`${reached ? 1 : 0} packets captured`])] });
  return t.build({ ok: false, code: 'stale-entry', summary: L('With programmed entries the network is only as good as the agent that writes them. A wrong entry fails silently.', 'Với các mục được ghi sẵn, mạng chỉ tốt ngang với agent ghi ra chúng. Một mục sai sẽ hỏng trong im lặng.') }, { reached });
}

export function tooBigScenario(): Trace {
  const t = start('too-big', L('A full-size packet meets the tunnel', 'Một gói cỡ đầy đủ gặp tunnel'));
  const pod = 1500;
  const device = 1500 - OVERHEAD;
  t.phase(L('Small packets', 'Gói nhỏ'));
  t.hop('pod-a', 'a', { title: L('SYN, mss 1460', 'SYN, mss 1460'), detail: say('The pod’s interface has MTU {m}, copied from the host. Nobody thought of the tunnel. The SYN itself is small and passes.', 'Interface của pod có MTU {m}, chép từ host. Không ai nghĩ tới tunnel. Bản thân gói SYN thì nhỏ và đi lọt.', { m: pod }), packet: inner('b1', NODE_A, NODE_B, 'Flags [S], options [mss 1460]', 60) });
  t.hop('a', 'fabric', { title: say('{n} bytes outside', '{n} byte bên ngoài', { n: outerBytes(60) }), detail: L('No problem.', 'Không vấn đề gì.'), packet: wrapped('b2', NODE_A, NODE_B, NODE_B.ip, 'Flags [S]', 60) });
  t.hop('fabric', 'b', { title: L('The connection opens', 'Kết nối được mở'), detail: L('Health checks and short answers work from now on.', 'Từ giờ health check và các câu trả lời ngắn đều chạy.') });
  t.phase(L('The first full segment', 'Segment đầy đủ đầu tiên'));
  t.hop('pod-a', 'a', { title: say('{n} bytes, DF set', '{n} byte, có cờ DF', { n: pod }), detail: L('Linux sets the “don’t fragment” flag on TCP packets.', 'Linux đặt cờ “không phân mảnh” trên các gói TCP.'), packet: inner('b3', NODE_A, NODE_B, 'Flags [.], length 1448', pod) });
  t.local('a', { title: say('Too big for vxlan1, MTU {m}', 'Quá lớn với vxlan1, MTU {m}', { m: device }), detail: say('Wrapped, the packet would have {o} bytes, and the underlay carries 1500. The device knows this: its MTU is {m}. In this network node-a **routes** pod packets, so it can answer with an ICMP error like any router.', 'Đóng gói xong, gói tin sẽ dài {o} byte, mà underlay chỉ chở 1500. Thiết bị biết điều này: MTU của nó là {m}. Trong mạng này node-a **định tuyến** gói của pod, nên nó trả lời được bằng một lỗi ICMP như mọi router.', { o: outerBytes(pod), m: device }), status: 'error', state: [terminal('mtu', 'a', L('node-a$ ip -br link + MTU', 'node-a$ ip -br link + MTU'), ['eth0     mtu 1500', `vxlan1   mtu ${device}`, `cni0     mtu ${pod}`])] });
  t.hop('a', 'pod-a', { title: say('ICMP: fragmentation needed, mtu {m}', 'ICMP: fragmentation needed, mtu {m}', { m: device }), detail: L('The pod remembers this path MTU for the destination. If a network policy drops this ICMP message, or the pods are joined by a plain layer 2 bridge, no such message arrives and the transfer hangs.', 'Pod ghi nhớ path MTU này cho đích đó. Nếu network policy bỏ thông điệp ICMP này, hoặc các pod được nối bằng một bridge tầng 2 thuần, sẽ không có thông điệp nào tới và lần truyền bị treo.') });
  t.phase(L('Second try', 'Lần thử thứ hai'));
  t.hop('pod-a', 'a', { title: say('{n} bytes', '{n} byte', { n: device }), detail: L('The same data in smaller pieces.', 'Vẫn dữ liệu đó, cắt nhỏ hơn.'), packet: inner('b4', NODE_A, NODE_B, 'Flags [.], length 1398', device) });
  t.hop('a', 'fabric', { title: say('Exactly {o} bytes outside', 'Đúng {o} byte bên ngoài', { o: outerBytes(device) }), detail: L('It fits to the byte.', 'Vừa khít từng byte.'), packet: wrapped('b5', NODE_A, NODE_B, NODE_B.ip, 'Flags [.], length 1398', device) });
  t.hop('fabric', 'b', { title: L('Delivered', 'Đã giao'), detail: say('It works, after a loss and a detour for every new destination. The better configuration gives the pods MTU {m} from the start.', 'Vẫn chạy, sau một lần mất gói và một đoạn vòng cho mỗi đích mới. Cấu hình tốt hơn là cho pod MTU {m} ngay từ đầu.', { m: device }), status: 'success' });
  return t.build({ ok: true, code: 'path-mtu', summary: say('An ICMP message saved the transfer. Pods with MTU {m} would not have needed it.', 'Một thông điệp ICMP đã cứu lần truyền. Pod có MTU {m} thì không cần tới nó.', { m: device }) }, { device, outer: outerBytes(device), tooBig: outerBytes(pod) });
}

export const OVERLAY_TEXT: Record<'delivered' | 'stale' | 'tooBig', { label: LocalizedText; description: LocalizedText }> = {
  delivered: { label: L('A ping across', 'Một gói ping băng qua'), description: L('Three lookups, one UDP packet, and back.', 'Ba lần tra bảng, một gói UDP, rồi quay về.') },
  stale: { label: L('A stale entry', 'Một mục đã cũ'), description: L('Every table has an answer, and it is wrong.', 'Bảng nào cũng có câu trả lời, và câu trả lời sai.') },
  tooBig: { label: L('A packet that does not fit', 'Một gói không vừa'), description: L('Pods with the MTU of the host.', 'Pod mang MTU của host.') },
};
