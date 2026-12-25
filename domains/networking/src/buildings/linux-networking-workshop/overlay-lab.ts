import { L, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type LabConfig, type LabDefinition, type StatePanel, type Trace, type TraceNode } from '@techverse/lab-engine';
import { say } from '../../sim';
import { arpReceivers, fdbLines, FLEET, NODE_A, NODE_B, NODE_C, type OverlayConfig, OVERHEAD, type Path, type Loss, programmedFdb, seenSource, sendPod, VXLAN } from './overlay';

const SMALL = 200;
/** Below this, too many headers travel for the data they carry. */
const LEAST_MTU = 1400;

export function readOverlay(config: LabConfig): OverlayConfig {
  const mtu = typeof config.podMtu === 'number' && Number.isFinite(config.podMtu) ? Math.min(1500, Math.max(1280, Math.round(config.podMtu))) : 1500;
  return {
    mode: config.mode === 'vxlan' || config.mode === 'cross-subnet' ? config.mode : 'routed',
    podMtu: mtu,
    port: config.port === String(VXLAN.port) ? VXLAN.port : VXLAN.linuxPort,
    entries: config.entries === 'flood-list' || config.entries === 'programmed' ? config.entries : 'multicast',
    masquerade: config.masquerade === 'outside' ? 'outside' : 'all',
  };
}

const NODES: TraceNode[] = [
  { id: 'a', kind: 'server', label: L('node-a', 'node-a'), caption: NODE_A.ip, position: { x: 0, y: 160 } },
  { id: 'switch', kind: 'switch', label: L('Switch', 'Switch'), caption: '192.168.10.0/24', position: { x: 230, y: 160 } },
  { id: 'b', kind: 'server', label: L('node-b', 'node-b'), caption: NODE_B.ip, position: { x: 230, y: 340 } },
  { id: 'router', kind: 'router', label: L('Datacenter router', 'Router trung tâm dữ liệu'), caption: L('no route for pods', 'không có route cho pod'), position: { x: 460, y: 160 } },
  { id: 'c', kind: 'server', label: L('node-c', 'node-c'), caption: NODE_C.ip, position: { x: 690, y: 160 } },
];
const LINKS = [
  { id: 'a-s', a: 'a', b: 'switch' },
  { id: 's-b', a: 'switch', b: 'b' },
  { id: 's-r', a: 'switch', b: 'router' },
  { id: 'r-c', a: 'router', b: 'c' },
];

const LOSS_TEXT: Record<Loss, LocalizedText> = {
  'no-route': L('The router has no route for 10.244.0.0/16 and drops the packet. Adding routes on it is not possible here: it belongs to another team.', 'Router không có route cho 10.244.0.0/16 và bỏ gói tin. Ở đây không thể thêm route lên nó: nó thuộc về đội khác.'),
  filtered: say('The firewall rules on the hosts accept tunnels on UDP {ok}. This one uses {p}, the default of the Linux kernel.', 'Luật firewall trên các host chấp nhận tunnel qua UDP {ok}. Tunnel này dùng {p}, mặc định của nhân Linux.', { ok: FLEET.allowedPort, p: VXLAN.linuxPort }),
  'no-peer': L('The ARP request for the pod went to a multicast group. The router does not forward multicast, so node-c never heard the question, and there is no entry for it.', 'ARP request cho pod được gửi vào một multicast group. Router không chuyển tiếp multicast, nên node-c không hề nghe thấy câu hỏi, và không có mục nào cho nó.'),
  'too-big': say('The outer packet is larger than the {m} bytes the network carries. It would have to be cut, and this network drops fragments.', 'Gói bên ngoài lớn hơn {m} byte mà mạng chở được. Nó sẽ phải bị cắt nhỏ, mà mạng này bỏ các fragment.', { m: FLEET.underlayMtu }),
};

function configPanels(config: OverlayConfig): StatePanel[] {
  const hosts = [NODE_A, NODE_B, NODE_C];
  const terminal = (id: string, title: LocalizedText, lines: string[]): StatePanel => ({ id, nodeId: 'a', title, rows: lines.map((line) => [line]) });
  const viaTunnel = (id: string) => config.mode === 'vxlan' || (config.mode === 'cross-subnet' && id === 'c');
  const routes = hosts.filter((item) => item.id !== 'a').map((item) => (viaTunnel(item.id) ? `${item.podNet} dev vxlan1` : `${item.podNet} via ${item.ip} dev eth0`));
  if (config.mode === 'routed') return [terminal('routes', L('node-a$ ip route', 'node-a$ ip route'), routes)];
  const fdb =
    config.entries === 'programmed'
      ? fdbLines(programmedFdb(NODE_A, hosts))
      : config.entries === 'flood-list'
        ? hosts.filter((item) => item.id !== 'a').map((item) => `00:00:00:00:00:00 dst ${item.ip} self permanent`)
        : ['00:00:00:00:00:00 dst 239.1.1.42 via eth0 self permanent'];
  return [
    terminal('routes', L('node-a$ ip route', 'node-a$ ip route'), routes),
    terminal('link', L('node-a$ ip -d link show vxlan1', 'node-a$ ip -d link show vxlan1'), [`vxlan1: mtu ${FLEET.underlayMtu - OVERHEAD} state UNKNOWN`, `    vxlan id ${VXLAN.vni} ${config.entries === 'multicast' ? 'group 239.1.1.42 ' : ''}local ${NODE_A.ip} dev eth0 srcport 0 0 dstport ${config.port}${config.entries === 'programmed' ? ' nolearning' : ''}`]),
    terminal('fdb', L('node-a$ bridge fdb show dev vxlan1', 'node-a$ bridge fdb show dev vxlan1'), fdb),
  ];
}

export function overlayTrace(config: OverlayConfig): Trace {
  const t = traceBuilder({ id: 'overlay-lab', title: L('Pods on three hosts', 'Pod trên ba host'), nodes: NODES, links: LINKS, lanes: NODES.map((node) => node.id) });
  t.phase(L('Configuration', 'Cấu hình'));
  t.local('a', { title: L('The tables on node-a', 'Các bảng trên node-a'), detail: say('Pods get MTU {m}. The agent sets up every one of the {n} hosts the same way.', 'Pod nhận MTU {m}. Agent thiết lập cả {n} host theo cùng một cách.', { m: config.podMtu, n: FLEET.hosts }), state: configPanels(config) });
  const receivers = arpReceivers(config);
  t.local('a', { title: receivers === 0 ? L('No question asked', 'Không phải hỏi gì') : say('One ARP request, {n} listeners', 'Một ARP request, {n} máy phải nghe', { n: receivers }), detail: receivers === 0 ? L('Every table already has its answer.', 'Bảng nào cũng đã có sẵn câu trả lời.') : config.entries === 'multicast' ? L('Unknown destinations go to the multicast group, and every member unpacks and examines the frame.', 'Đích chưa biết được gửi vào multicast group, và mọi thành viên phải mở ra xem xét frame.') : L('Unknown destinations are copied to every host in the list, one packet each. The entry then ages out after 300 s without traffic, and the question is asked again.', 'Đích chưa biết được sao chép tới từng host trong danh sách, mỗi host một gói. Sau đó mục học được sẽ hết hạn sau 300 s không có lưu lượng, và câu hỏi lại được đặt ra.'), status: receivers === 0 ? 'success' : 'error' });

  const facts: Record<string, string | number> = {};
  const probe = (target: 'b' | 'c', size: number, name: string): Path => {
    const path = sendPod(config, target, size);
    const label = say('{n} bytes{o}', '{n} byte{o}', { n: size, o: path.encapsulated ? say(', {o} outside', ', {o} bên ngoài', { o: path.outer }) : '' });
    const lost = path.loss ? LOSS_TEXT[path.loss] : undefined;
    t.hop('a', 'switch', { title: label, detail: path.encapsulated ? L('Wrapped in UDP between the hosts.', 'Bọc trong UDP giữa các host.') : L('The pod packet as it is, sent to the other host as next hop.', 'Gói của pod giữ nguyên, gửi tới host kia làm next hop.'), status: path.loss === 'too-big' || path.loss === 'filtered' ? 'dropped' : 'delivered' });
    if (path.loss === 'too-big' || path.loss === 'filtered') t.local('switch', { title: L('Lost', 'Mất gói'), detail: lost ?? L('Lost.', 'Mất gói.'), status: 'error' });
    else if (target === 'b') t.hop('switch', 'b', { title: L('Delivered to node-b', 'Giao tới node-b'), detail: L('Same subnet: no router involved.', 'Cùng subnet: không có router nào tham gia.'), status: 'success' });
    else {
      t.hop('switch', 'router', { title: label, detail: L('node-c stands in another subnet.', 'node-c nằm ở subnet khác.'), status: path.loss ? 'dropped' : 'delivered' });
      if (path.loss) t.local('router', { title: L('Lost', 'Mất gói'), detail: lost ?? L('Lost.', 'Mất gói.'), status: 'error' });
      else t.hop('router', 'c', { title: L('Delivered to node-c', 'Giao tới node-c'), detail: L('The router saw the addresses of two hosts.', 'Router chỉ thấy địa chỉ của hai host.'), status: 'success' });
    }
    facts[name] = path.loss ?? 'ok';
    return path;
  };

  t.phase(L('To a pod in the same subnet', 'Tới pod trong cùng subnet'));
  probe('b', SMALL, 'smallB');
  probe('b', config.podMtu, 'largeB');
  t.phase(L('To a pod in another subnet', 'Tới pod ở subnet khác'));
  probe('c', SMALL, 'smallC');
  probe('c', config.podMtu, 'largeC');

  const source = seenSource(config);
  t.phase(L('Who is calling?', 'Ai đang gọi?'));
  t.local('b', { title: say('Source {ip}', 'Nguồn {ip}', { ip: source }), detail: source === NODE_A.pod ? L('The real address of the pod. A network policy that names pods can be applied.', 'Địa chỉ thật của pod. Có thể áp dụng một network policy chỉ định theo pod.') : L('The address of node-a. All pods on that host look the same, so a policy that allows only `web` cannot work.', 'Địa chỉ của node-a. Mọi pod trên host đó trông giống hệt nhau, nên một policy chỉ cho phép `web` không thể hoạt động.'), status: source === NODE_A.pod ? 'success' : 'error' });

  const reached = ['smallB', 'largeB', 'smallC', 'largeC'].every((key) => facts[key] === 'ok');
  const ok = reached && receivers === 0 && source === NODE_A.pod && config.podMtu >= LEAST_MTU;
  return t.build(
    { ok, code: ok ? 'overlay-works' : reached ? 'policy' : 'unreachable', summary: ok ? L('Pods reach each other on every host, with their own addresses and without a flood of questions.', 'Pod trên mọi host tới được nhau, bằng địa chỉ của chính mình và không cần phát tràn câu hỏi.') : L('The pod network is not finished.', 'Mạng pod chưa hoàn chỉnh.') },
    { ...facts, receivers, source, podMtu: config.podMtu },
  );
}

const verdict = (facts: Record<string, unknown>, keys: string[]): LocalizedText => {
  const lost = keys.map((key) => facts[key]).find((value) => value !== 'ok');
  return lost === undefined ? L('Both directions work.', 'Cả hai chiều đều chạy.') : (LOSS_TEXT[lost as Loss] ?? L('Lost.', 'Mất gói.'));
};

export const overlayLab: LabDefinition = {
  driver: 'frontend-simulation',
  goal: say('Give {n} hosts one pod network on top of a datacenter network that you may not change.', 'Cho {n} host một mạng pod chung, bên trên một mạng trung tâm dữ liệu mà bạn không được thay đổi.', { n: FLEET.hosts }),
  brief: say(
    'Every host has its own piece of `{pod}`. node-a and node-b share a subnet; node-c stands behind a router that belongs to another team and knows nothing about pods. The network carries packets of up to {mtu} bytes, drops fragments and does not route multicast. The firewall rules on the hosts accept packets from pods, and from tunnels only UDP {port}. Agents on all hosts receive every change of hosts and pods within a second. VXLAN over IPv4 costs {o} bytes per packet.',
    'Mỗi host có một phần riêng của `{pod}`. node-a và node-b chung một subnet; node-c đứng sau một router của đội khác, và router này không biết gì về pod. Mạng chở được gói tối đa {mtu} byte, bỏ các fragment và không định tuyến multicast. Luật firewall trên các host chấp nhận gói từ pod, còn với tunnel thì chỉ nhận UDP {port}. Agent trên mọi host nhận được mọi thay đổi về host và pod trong vòng một giây. VXLAN trên IPv4 tốn {o} byte mỗi gói.',
    { pod: FLEET.podNetwork, mtu: FLEET.underlayMtu, port: FLEET.allowedPort, o: OVERHEAD },
  ),
  params: [
    {
      id: 'mode',
      kind: 'select',
      label: L('How pod packets travel between hosts', 'Gói của pod đi giữa các host bằng cách nào'),
      options: [
        { value: 'routed', label: L('Routed: the other host is the next hop', 'Định tuyến: host kia là next hop') },
        { value: 'vxlan', label: L('VXLAN between all hosts', 'VXLAN giữa mọi host') },
        { value: 'cross-subnet', label: L('Routed inside a subnet, VXLAN across subnets', 'Định tuyến trong cùng subnet, VXLAN khi qua subnet khác') },
      ],
      default: 'routed',
    },
    { id: 'podMtu', kind: 'number', label: L('MTU of the pods', 'MTU của pod'), min: 1280, max: 1500, step: 10, unit: 'bytes', default: 1500 },
    {
      id: 'port',
      kind: 'select',
      label: L('Destination port of the tunnel', 'Cổng đích của tunnel'),
      options: [
        { value: String(VXLAN.linuxPort), label: L('Not set: kernel default 8472', 'Không đặt: mặc định 8472 của kernel') },
        { value: String(VXLAN.port), label: L('dstport 4789', 'dstport 4789') },
      ],
      default: String(VXLAN.linuxPort),
    },
    {
      id: 'entries',
      kind: 'select',
      label: L('Where forwarding entries come from', 'Các mục chuyển tiếp đến từ đâu'),
      options: [
        { value: 'multicast', label: L('Learned, unknown destinations go to a multicast group', 'Tự học, đích chưa biết gửi vào multicast group') },
        { value: 'flood-list', label: L('Learned, unknown destinations are copied to every host', 'Tự học, đích chưa biết sao chép tới mọi host') },
        { value: 'programmed', label: L('Written by the agent, learning off', 'Do agent ghi, tắt tự học') },
      ],
      default: 'multicast',
    },
    {
      id: 'masquerade',
      kind: 'select',
      label: L('Masquerade pod traffic', 'Masquerade lưu lượng của pod'),
      options: [
        { value: 'all', label: L('Whenever it leaves the host', 'Mỗi khi ra khỏi host') },
        { value: 'outside', label: L('Only when it leaves 10.244.0.0/16', 'Chỉ khi ra khỏi 10.244.0.0/16') },
      ],
      default: 'all',
    },
  ],
  simulate: (config) => overlayTrace(readOverlay(config)),
  evaluate(trace) {
    const facts = trace.facts ?? {};
    const mtu = Number(facts.podMtu);
    return [
      { id: 'near', label: L('Small and large packets reach a pod in the same subnet', 'Gói nhỏ và gói lớn tới được pod trong cùng subnet'), passed: facts.smallB === 'ok' && facts.largeB === 'ok', detail: verdict(facts, ['smallB', 'largeB']) },
      { id: 'far', label: L('Small and large packets reach a pod behind the router', 'Gói nhỏ và gói lớn tới được pod phía sau router'), passed: facts.smallC === 'ok' && facts.largeC === 'ok', detail: verdict(facts, ['smallC', 'largeC']) },
      { id: 'size', label: say('Pods can send packets of at least {n} bytes', 'Pod gửi được gói ít nhất {n} byte', { n: LEAST_MTU }), passed: mtu >= LEAST_MTU, detail: say('Pods have MTU {m}. Smaller packets mean more packets, and more CPU time, for the same data.', 'Pod có MTU {m}. Gói nhỏ hơn nghĩa là nhiều gói hơn, và tốn CPU hơn, cho cùng một lượng dữ liệu.', { m: mtu }) },
      { id: 'quiet', label: L('A question about one pod does not bother every host', 'Câu hỏi về một pod không làm phiền mọi host'), passed: Number(facts.receivers) === 0, detail: say('{n} hosts have to process each ARP request.', '{n} host phải xử lý mỗi ARP request.', { n: Number(facts.receivers) }) },
      { id: 'identity', label: L('The receiving pod sees the address of the sending pod', 'Pod nhận thấy địa chỉ của pod gửi'), passed: facts.source === NODE_A.pod, detail: say('It sees {ip}.', 'Nó thấy {ip}.', { ip: String(facts.source) }) },
    ];
  },
};
