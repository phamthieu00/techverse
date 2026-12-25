import { L, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type ChallengeDefinition, type StatePanel, type Trace, type TraceNode } from '@techverse/lab-engine';
import { say } from '../../sim';
import { fdbLines, type HostInfo, NODE_A, NODE_B, NODE_C, outerBytes, OVERHEAD, programmedFdb, VXLAN } from './overlay';

/**
 * All hosts have jumbo frames (MTU 9000), and the pods were sized for them. The
 * switch ports towards the new rack still carry 1500. A switch works on layer 2:
 * it drops an oversized frame without an ICMP message, so nobody is told.
 */
const RACK_2: HostInfo = { ...NODE_C, ip: '192.168.10.23' };
const HOSTS = [NODE_A, NODE_B, RACK_2];

interface Cluster {
  hostMtu: number;
  podMtu: number;
  /** The largest IP packet the ports between the racks let through. */
  interRackMtu: number;
}

const SMALL = 180;
const HEADERS = 40;

export type LargeFix = 'icmp' | 'offload' | 'clamp' | 'pods-1500' | 'pods-1450';

export function clusterFor(fix?: string): Cluster {
  const cluster: Cluster = { hostMtu: 9000, podMtu: 9000 - OVERHEAD, interRackMtu: 1500 };
  if (fix === 'pods-1500') return { ...cluster, podMtu: 1500 };
  if (fix === 'pods-1450') return { ...cluster, podMtu: 1500 - OVERHEAD };
  // Clamping to the path MTU uses the MTU of vxlan1, which is the value the pods already have.
  // ICMP rules and checksum settings change nothing about a frame that a switch refuses.
  return cluster;
}

const pathMtu = (cluster: Cluster, target: HostInfo) => (target.id === RACK_2.id ? Math.min(cluster.hostMtu, cluster.interRackMtu) : cluster.hostMtu);

export const passes = (cluster: Cluster, target: HostInfo, inner: number) => inner <= cluster.podMtu && outerBytes(inner) <= pathMtu(cluster, target);

// --- Trace -------------------------------------------------------------------------------

const NODES: TraceNode[] = [
  { id: 'a', kind: 'server', label: L('node-a', 'node-a'), caption: L('rack 1, pod web', 'rack 1, pod web'), position: { x: 0, y: 160 } },
  { id: 'tor1', kind: 'switch', label: L('Switch, rack 1', 'Switch, rack 1'), position: { x: 220, y: 160 } },
  { id: 'b', kind: 'server', label: L('node-b', 'node-b'), caption: L('rack 1, pod orders', 'rack 1, pod orders'), position: { x: 220, y: 330 } },
  { id: 'tor2', kind: 'switch', label: L('Switch, rack 2', 'Switch, rack 2'), position: { x: 440, y: 160 } },
  { id: 'c', kind: 'server', label: L('node-c', 'node-c'), caption: L('rack 2, pod reports', 'rack 2, pod reports'), position: { x: 660, y: 160 } },
];
const LINKS = [
  { id: 'a-t1', a: 'a', b: 'tor1' },
  { id: 't1-b', a: 'tor1', b: 'b' },
  { id: 't1-t2', a: 'tor1', b: 'tor2' },
  { id: 't2-c', a: 'tor2', b: 'c' },
];

const sizePanel = (cluster: Cluster): StatePanel => ({
  id: 'sizes',
  title: L('One full-size packet', 'Một gói cỡ đầy đủ'),
  columns: [L('Where', 'Ở đâu'), L('Bytes', 'Byte')],
  rows: [
    [L('Inside the pod', 'Bên trong pod'), String(cluster.podMtu)],
    [L('Outer packet between the hosts', 'Gói bên ngoài giữa các host'), String(outerBytes(cluster.podMtu))],
    [L('Accepted by the hosts', 'Host chấp nhận'), String(cluster.hostMtu)],
  ],
});

export function reportTrace(fix?: string): Trace {
  const cluster = clusterFor(fix);
  const t = traceBuilder({ id: `small-talk-only${fix ? `-${fix}` : ''}`, title: L('web asks two other pods', 'web hỏi hai pod khác'), nodes: NODES, links: LINKS, lanes: NODES.map((node) => node.id) });
  const full = cluster.podMtu;

  t.phase(L('Same rack', 'Cùng rack'));
  t.hop('a', 'tor1', { title: L('GET /export from the pod orders', 'GET /export từ pod orders'), detail: L('A large answer from node-b, shown here as one full-size packet.', 'Một câu trả lời lớn từ node-b, ở đây rút gọn thành một gói cỡ đầy đủ.') });
  const near = passes(cluster, NODE_B, full);
  t.hop('tor1', 'b', { title: near ? L('Works', 'Chạy được') : L('Lost', 'Mất gói'), detail: say('{n} bytes inside, {o} outside.', '{n} byte bên trong, {o} bên ngoài.', { n: full, o: outerBytes(full) }), status: near ? 'success' : 'dropped' });

  t.phase(L('The other rack', 'Rack bên kia'));
  t.hop('a', 'tor1', { title: L('GET /health', 'GET /health'), detail: say('A small request of {n} bytes, {o} outside.', 'Một request nhỏ {n} byte, {o} bên ngoài.', { n: SMALL, o: outerBytes(SMALL) }) });
  t.hop('tor1', 'tor2', { title: L('GET /health', 'GET /health'), detail: L('Between the racks.', 'Giữa hai rack.') });
  t.hop('tor2', 'c', { title: L('200 OK', '200 OK'), detail: L('Health checks are green.', 'Health check đều xanh.'), status: 'success' });
  t.hop('c', 'tor2', { title: L('The answer to GET /report', 'Câu trả lời cho GET /report'), detail: say('The first full segment: {n} bytes inside, {o} outside.', 'Segment đầy đủ đầu tiên: {n} byte bên trong, {o} bên ngoài.', { n: full, o: outerBytes(full) }) });
  const far = passes(cluster, RACK_2, full);
  t.hop('tor2', 'tor1', { title: far ? L('Passed on', 'Được chuyển tiếp') : L('Dropped between the racks', 'Bị bỏ giữa hai rack'), detail: far ? L('It fits.', 'Vừa.') : L('No ICMP message, no log entry on any host. The sender retransmits the same packet at growing intervals.', 'Không có thông điệp ICMP, không có dòng log nào trên host. Bên gửi truyền lại đúng gói đó với khoảng cách ngày càng dài.'), status: far ? 'delivered' : 'dropped' });
  if (far) t.hop('tor1', 'a', { title: L('The report arrives', 'Báo cáo tới nơi'), detail: L('Every following packet has the same size or less.', 'Mọi gói sau đó đều có cỡ này hoặc nhỏ hơn.'), status: 'success' });
  const ok = near && far;
  t.local('a', { title: far ? L('Both answers complete', 'Cả hai câu trả lời đều trọn vẹn') : L('Timeout with 0 bytes received', 'Timeout, nhận được 0 byte'), detail: far ? L('Small and large packets take the same path.', 'Gói nhỏ và gói lớn đi cùng một đường.') : L('The connection is open. Nothing arrives on it.', 'Kết nối vẫn mở. Không có gì tới trên đó.'), status: ok ? 'success' : 'error', duration: far ? 1 : 5000, state: [sizePanel(cluster)] });
  return t.build({ ok, code: ok ? 'all-sizes' : 'large-lost', summary: ok ? L('Large answers arrive from both racks.', 'Câu trả lời lớn tới được từ cả hai rack.') : L('Pods in the other rack answer small requests only.', 'Pod ở rack bên kia chỉ trả lời được những request nhỏ.') }, { near, far, outer: outerBytes(full) });
}

// --- Diagnostics -------------------------------------------------------------------------

const broken = () => clusterFor();

function curls(): string {
  const cluster = broken();
  const one = (target: HostInfo, path: string, bytes: number, packet: number) => {
    const ok = passes(cluster, target, packet);
    return [`web$ curl -sS -m 5 -o /dev/null -w '%{http_code} %{size_download} bytes\\n' http://${target.pod}:8080${path}`, ...(ok ? [`200 ${bytes} bytes`] : ['curl: (28) Operation timed out after 5001 milliseconds with 0 bytes received', '000 0 bytes'])];
  };
  return [...one(NODE_B, '/health', 15, SMALL), ...one(NODE_B, '/export', 2418112, cluster.podMtu), ...one(RACK_2, '/health', 15, SMALL), ...one(RACK_2, '/report', 2097152, cluster.podMtu)].join('\n');
}

function pings(): string {
  const cluster = broken();
  return [1400, 1450, 1451, 1500, cluster.podMtu]
    .flatMap((size) => {
      const ok = passes(cluster, RACK_2, size);
      return [`web$ ping -M do -c 1 -W 1 -s ${size - 28} ${RACK_2.pod}      # ${size} bytes with headers`, ok ? `${size - 20} bytes from ${RACK_2.pod}: icmp_seq=1 ttl=62 time=0.311 ms` : '1 packets transmitted, 0 received, 100% packet loss, time 0ms'];
    })
    .join('\n');
}

function links(): string {
  const cluster = broken();
  return [NODE_A, RACK_2]
    .map((node, index) =>
      [
        `${node.name}$ ip link show eth0; ip -d link show vxlan1`,
        `2: eth0: <BROADCAST,MULTICAST,UP,LOWER_UP> mtu ${cluster.hostMtu} qdisc mq state UP mode DEFAULT group default qlen 1000`,
        `    link/ether 52:54:00:1a:0${index}:21 brd ff:ff:ff:ff:ff:ff`,
        `5: vxlan1: <BROADCAST,MULTICAST,UP,LOWER_UP> mtu ${cluster.hostMtu - OVERHEAD} qdisc noqueue state UNKNOWN mode DEFAULT group default`,
        `    link/ether ${node.vtep} brd ff:ff:ff:ff:ff:ff`,
        `    vxlan id ${VXLAN.vni} local ${node.ip} dev eth0 srcport 0 0 dstport ${VXLAN.port} ttl auto ageing 300 nolearning`,
      ].join('\n'),
    )
    .join('\n');
}

const forwarding = () => [NODE_A, RACK_2].map((node) => [`${node.name}$ bridge fdb show dev vxlan1`, ...fdbLines(programmedFdb(node, HOSTS))].join('\n')).join('\n');

/** The outer packets of one GET /report, on both hosts at once. */
function captures(): string {
  const cluster = broken();
  const wire: { from: HostInfo; to: HostInfo; text: string; size: number; at: string }[] = [
    { from: NODE_A, to: RACK_2, text: 'Flags [S], length 0', size: 60, at: '10:41:07.112' },
    { from: RACK_2, to: NODE_A, text: 'Flags [S.], length 0', size: 60, at: '10:41:07.112' },
    { from: NODE_A, to: RACK_2, text: `Flags [P.], length ${SMALL - HEADERS}`, size: SMALL, at: '10:41:07.113' },
    ...['10:41:07.121', '10:41:07.332', '10:41:07.748'].map((at) => ({ from: RACK_2, to: NODE_A, text: `Flags [.], seq 1:${cluster.podMtu - HEADERS + 1}, length ${cluster.podMtu - HEADERS}`, size: cluster.podMtu, at })),
  ];
  return [NODE_A, RACK_2]
    .map((node) => {
      const seen = wire.filter((packet) => packet.from.id === node.id || passes(cluster, RACK_2, packet.size));
      const port = (host: HostInfo) => (host.id === NODE_A.id ? '40112' : '8080');
      return [`${node.name}# tcpdump -ni eth0 udp port ${VXLAN.port}`, ...seen.flatMap((packet) => [`${packet.at} IP ${packet.from.ip}.53219 > ${packet.to.ip}.${VXLAN.port}: VXLAN, flags [I] (0x08), vni ${VXLAN.vni}`, `IP ${packet.from.pod}.${port(packet.from)} > ${packet.to.pod}.${port(packet.to)}: ${packet.text}`])].join('\n');
    })
    .join('\n\n');
}

function counters(): string {
  // Only a router or a host with a smaller MTU on the way would produce ICMP; the drop happens on layer 2.
  const cluster = broken();
  const icmp = cluster.podMtu > cluster.hostMtu - OVERHEAD ? 3 : 0;
  return [RACK_2, NODE_A].flatMap((node) => [`${node.name}# nstat -az IcmpInDestUnreachs IcmpOutDestUnreachs UdpInCsumErrors`, '#kernel', `IcmpInDestUnreachs              ${icmp}                  0.0`, 'IcmpOutDestUnreachs             0                  0.0', 'UdpInCsumErrors                 0                  0.0']).join('\n');
}

const FEEDBACK: Record<LargeFix, LocalizedText> = {
  icmp: L(
    'Good reflex: a path MTU problem usually means that an ICMP message was filtered. But look at the counters. Nobody sent one. The packet is dropped by a switch, and a switch does not speak IP on behalf of the frames it drops. There is nothing for the firewall to let through.',
    'Phản xạ tốt: sự cố path MTU thường là do một thông điệp ICMP bị lọc. Nhưng hãy nhìn các bộ đếm. Không ai gửi thông điệp nào cả. Gói tin bị một switch bỏ, và switch không gửi ICMP cho những frame nó bỏ đi. Firewall chẳng có gì để cho qua.',
  ),
  offload: L(
    'Broken checksum offload on VXLAN devices is a real and well-known fault, but it looks different: the packets **arrive** at the other host and are thrown away there, `UdpInCsumErrors` or a “bad udp cksum” in a capture on the receiver gives it away, and it does not care about size. Here the large packets never arrive. Switching the offload off only costs CPU time.',
    'Lỗi checksum offload trên thiết bị VXLAN là có thật và khá nổi tiếng, nhưng biểu hiện khác: gói tin **tới được** host bên kia rồi bị vứt ở đó, `UdpInCsumErrors` hoặc dòng “bad udp cksum” khi bắt gói ở bên nhận sẽ tố cáo nó, và nó không phân biệt kích thước. Ở đây gói lớn không hề tới nơi. Tắt offload chỉ tốn thêm CPU.',
  ),
  clamp: L(
    'The rule sets the MSS to what the outgoing device allows. That device is `vxlan1`, and its MTU is 8950, just like the pods’. The hosts do not know that something in between is smaller, so nothing is clamped. A fixed value (`--set-mss 1410`) would work for TCP, but not for UDP, and it would be one more rule to remember.',
    'Luật này đặt MSS theo mức thiết bị đầu ra cho phép. Thiết bị đó là `vxlan1`, và MTU của nó là 8950, đúng bằng của pod. Các host không biết ở giữa có chỗ nhỏ hơn, nên không có gì bị hạ xuống. Một giá trị cố định (`--set-mss 1410`) sẽ chạy được với TCP, nhưng không giúp UDP, và lại thêm một luật phải nhớ.',
  ),
  'pods-1500': L(
    'Almost. 1500 is what the ports between the racks carry, but that limit applies to the **outer** packet. A pod packet of 1500 bytes leaves the host with 1550 and is dropped again. The mistake is easy to make, because 1500 is the number everybody finds when they look for the limit.',
    'Gần đúng. 1500 là mức các cổng giữa hai rack chở được, nhưng giới hạn đó áp dụng cho gói **bên ngoài**. Gói 1500 byte của pod rời host với 1550 byte và lại bị bỏ. Lỗi này rất dễ mắc, vì 1500 chính là con số ai cũng tìm thấy khi đi tìm giới hạn.',
  ),
  'pods-1450': L(
    'With 1450 inside, the outer packet has exactly 1500 bytes and fits through every port in both racks. Pods have to be restarted, because the MTU is set when their interface is created. The price is the gain from jumbo frames inside rack 1, until the network team has raised the limit between the racks.',
    'Với 1450 byte bên trong, gói bên ngoài dài đúng 1500 byte và lọt qua mọi cổng ở cả hai rack. Phải khởi động lại các pod, vì MTU được đặt lúc tạo interface. Cái giá là mất lợi ích của jumbo frame trong rack 1, cho tới khi đội mạng nâng giới hạn giữa hai rack.',
  ),
};

export const smallTalkOnly: ChallengeDefinition = {
  brief: L(
    'The cluster has grown. A second rack arrived last week, its nodes joined, and all health checks are green. Since then the pod `web` on node-a cannot load reports: `GET /report` from the pod `reports` on node-c, in the new rack, hangs until it times out. `GET /health` from the same pod answers in a millisecond. A large export from the pod `orders` on node-b, in the old rack, works as always. The application team has already rolled back `reports` twice. The network between the racks belongs to another team, and their next change window is in three weeks.',
    'Cụm máy đã lớn thêm. Tuần trước rack thứ hai về tới, các node của nó đã gia nhập, và mọi health check đều xanh. Từ đó pod `web` trên node-a không tải được báo cáo: `GET /report` từ pod `reports` trên node-c, ở rack mới, treo tới khi timeout. `GET /health` từ chính pod đó trả lời trong một mili giây. Một file export lớn từ pod `orders` trên node-b, ở rack cũ, vẫn chạy như mọi khi. Đội ứng dụng đã rollback `reports` hai lần. Mạng giữa hai rack thuộc về đội khác, và lịch thay đổi gần nhất của họ là ba tuần nữa.',
  ),
  objective: L('Large answers arrive from pods in both racks, today, and without a change on the switches.', 'Câu trả lời lớn tới được từ pod ở cả hai rack, ngay hôm nay, và không phải thay đổi gì trên switch.'),
  symptom: () => reportTrace(),
  diagnostics: [
    { id: 'curl', label: L('Small and large requests to both racks', 'Request nhỏ và lớn tới cả hai rack'), command: 'curl -sS -m 5 http://10.244.3.30:8080/report', run: curls },
    { id: 'links', label: L('The tunnel devices on both hosts', 'Thiết bị tunnel trên cả hai host'), command: 'ip -d link show vxlan1', run: links },
    { id: 'fdb', label: L('Forwarding entries on both hosts', 'Các mục chuyển tiếp trên cả hai host'), command: 'bridge fdb show dev vxlan1', run: forwarding },
    { id: 'tcpdump', label: L('Captures on both hosts during GET /report', 'Bắt gói trên cả hai host trong lúc GET /report'), command: 'tcpdump -ni eth0 udp port 4789', run: captures },
    { id: 'ping', label: L('Pings of different sizes to the pod in rack 2', 'Ping với nhiều kích thước tới pod ở rack 2'), command: 'ping -M do -c 1 -s … 10.244.3.30', run: pings },
    { id: 'nstat', label: L('ICMP and checksum counters', 'Bộ đếm ICMP và checksum'), command: 'nstat -az IcmpInDestUnreachs UdpInCsumErrors', run: counters },
  ],
  fixes: [
    { id: 'icmp', label: L('Allow ICMP type 3 between all hosts and pods, so that Path MTU Discovery works', 'Cho phép ICMP type 3 giữa mọi host và pod để Path MTU Discovery hoạt động') },
    { id: 'pods-1500', label: L('Set the pod MTU in the CNI configuration to `1500`, the value of the switch ports, and restart the pods', 'Đặt MTU của pod trong cấu hình CNI thành `1500`, đúng bằng giá trị của cổng switch, rồi khởi động lại các pod') },
    { id: 'offload', label: L('On all hosts: `ethtool -K vxlan1 tx-checksum-ip-generic off`', 'Trên mọi host: `ethtool -K vxlan1 tx-checksum-ip-generic off`') },
    { id: 'pods-1450', label: L('Set the pod MTU in the CNI configuration to `1450` and restart the pods', 'Đặt MTU của pod trong cấu hình CNI thành `1450` rồi khởi động lại các pod') },
    { id: 'clamp', label: L('On all hosts: `iptables -t mangle -A FORWARD -p tcp --tcp-flags SYN,RST SYN -j TCPMSS --clamp-mss-to-pmtu`', 'Trên mọi host: `iptables -t mangle -A FORWARD -p tcp --tcp-flags SYN,RST SYN -j TCPMSS --clamp-mss-to-pmtu`') },
  ],
  attempt(fixId) {
    const trace = reportTrace(fixId);
    return { solved: trace.outcome.ok, trace, feedback: FEEDBACK[fixId as LargeFix] ?? L('Nothing changed.', 'Không có gì thay đổi.') };
  },
  hints: [
    L('What do the requests that fail have in common? Compare rack, port and size.', 'Những request thất bại có điểm gì chung? Hãy so rack, cổng và kích thước.'),
    L('Look at the two captures side by side. Which packets leave node-c and never reach node-a?', 'Đặt hai lần bắt gói cạnh nhau. Những gói nào rời node-c mà không bao giờ tới node-a?'),
    L('The pings show the exact limit for the inner packet. Add the 50 bytes of VXLAN: which well-known number comes out, and what does it say about the way between the racks?', 'Các gói ping cho thấy đúng giới hạn của gói bên trong. Cộng thêm 50 byte của VXLAN: ra con số quen thuộc nào, và nó nói gì về đoạn đường giữa hai rack?'),
  ],
  solution: L(
    'The hosts have MTU 9000, and the pods got 8950. The switch ports between the racks still carry packets of 1500 bytes. Small requests fit; the first full segment of a report does not. A router would answer with an ICMP message, but a switch works on layer 2 and drops the frame in silence, so Path MTU Discovery has nothing to work with and the sender repeats the same large packet. A pod MTU of 1450 makes the outer packet exactly 1500 bytes. The lasting repair is the same MTU on **every** port between the hosts, and then the pods can go back to 8950. Add a test to the procedure for new hosts: `ping -M do -s 8972` from host to host, to every rack. For TCP, `net.ipv4.tcp_mtu_probing=1` in the pods would have softened the fault, because the sender then tries smaller segments by itself after repeated losses.',
    'Các host có MTU 9000, và pod nhận 8950. Các cổng switch giữa hai rack vẫn chỉ chở gói 1500 byte. Request nhỏ thì vừa; segment đầy đủ đầu tiên của báo cáo thì không. Router sẽ trả lời bằng một thông điệp ICMP, còn switch làm việc ở tầng 2 và lặng lẽ bỏ frame, nên Path MTU Discovery không có gì để dựa vào và bên gửi cứ lặp lại đúng gói lớn đó. MTU 1450 cho pod khiến gói bên ngoài dài đúng 1500 byte. Cách chữa lâu dài là đặt cùng một MTU trên **mọi** cổng giữa các host, sau đó pod có thể trở lại 8950. Hãy thêm một bước kiểm tra vào quy trình đưa host mới vào: `ping -M do -s 8972` từ host tới host, tới từng rack. Với TCP, `net.ipv4.tcp_mtu_probing=1` trong pod sẽ làm sự cố nhẹ đi, vì sau nhiều lần mất gói, bên gửi tự thử segment nhỏ hơn.',
  ),
};
