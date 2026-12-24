import { L, type LocalizedText } from '@techverse/i18n';
import type { LabConfig, LabDefinition } from '@techverse/lab-engine';
import { say } from '../../sim';
import { createHost, LAN, type FilterRule, type HostConfig, type Probe } from './host';
import { createPlayer, stageBuilder, type Stage } from './render';
import { bench, BENCH, FORWARD_LOCAL, FORWARD_OUT, FORWARD_REPLIES, MASQUERADE, OUTSIDE } from './scenarios';

type ForwardChoice = 'accept' | 'drop' | 'out' | 'out-replies' | 'out-replies-local';

const FORWARD_CHOICES: Record<ForwardChoice, { policy: 'ACCEPT' | 'DROP'; rules: FilterRule[]; label: LocalizedText }> = {
  accept: { policy: 'ACCEPT', rules: [], label: L('Policy ACCEPT, no rules (the kernel default)', 'Chính sách ACCEPT, không có luật (mặc định của kernel)') },
  drop: { policy: 'DROP', rules: [], label: L('Policy DROP, no rules', 'Chính sách DROP, không có luật') },
  out: { policy: 'DROP', rules: [FORWARD_OUT], label: L('Policy DROP + -i br0 ! -o br0 ACCEPT', 'Chính sách DROP + -i br0 ! -o br0 ACCEPT') },
  'out-replies': { policy: 'DROP', rules: [FORWARD_OUT, FORWARD_REPLIES], label: L('… and -o br0 RELATED,ESTABLISHED ACCEPT', '… và -o br0 RELATED,ESTABLISHED ACCEPT') },
  'out-replies-local': { policy: 'DROP', rules: [FORWARD_OUT, FORWARD_REPLIES, FORWARD_LOCAL], label: L('… and -i br0 -o br0 ACCEPT', '… và -i br0 -o br0 ACCEPT') },
};

export function labHost(config: LabConfig): HostConfig {
  const choice = FORWARD_CHOICES[config.forward as ForwardChoice] ?? FORWARD_CHOICES.accept;
  const base = bench();
  // The kernel refuses a gateway it cannot reach directly, so the wrong choice leaves no default route at all.
  const gateway = config.gateway === 'bridge' ? BENCH.gateway : null;
  return {
    ...base,
    namespaces: base.namespaces.map((ns) => ({ ...ns, gateway, attached: ns.name === 'app' ? config.attach === true : true })),
    ipForward: config.ipForward === true,
    bridgeNf: config.bridgeNf !== false,
    forwardPolicy: choice.policy,
    forward: choice.rules,
    postrouting: config.masquerade === 'not-bridge' ? [MASQUERADE] : config.masquerade === 'ens3' ? [{ ...MASQUERADE, out: 'ens3' }] : [],
  };
}

/** Where a probe ended, as a phrase for the check that failed. */
function whereLost(probe: Probe): LocalizedText {
  const { drop } = probe;
  if (!drop) return L('no answer', 'không có trả lời');
  switch (drop.reason) {
    case 'no-route':
      return L('`Network is unreachable`: the namespace has no route to that address', '`Network is unreachable`: namespace không có tuyến tới địa chỉ đó');
    case 'no-arp':
      return L('`Destination Host Unreachable`: nobody answered ARP', '`Destination Host Unreachable`: không ai trả lời ARP');
    case 'no-forwarding':
      return say('the packet was last seen on `{iface}`, then discarded because `ip_forward` is 0', 'gói được thấy lần cuối trên `{iface}`, rồi bị vứt bỏ vì `ip_forward` bằng 0', { iface: drop.lastSeen ?? '' });
    case 'forward':
      return probe.reached
        ? say('the request arrived, but its reply was last seen on `{iface}` and dropped in FORWARD (`-i {in} -o {out}`)', 'yêu cầu đã tới nơi, nhưng gói trả lời được thấy lần cuối trên `{iface}` rồi bị bỏ ở FORWARD (`-i {in} -o {out}`)', { iface: drop.lastSeen ?? '', in: drop.in ?? '', out: drop.out ?? '' })
        : say('the packet was last seen on `{iface}`, then dropped in FORWARD (`-i {in} -o {out}`)', 'gói được thấy lần cuối trên `{iface}`, rồi bị bỏ ở FORWARD (`-i {in} -o {out}`)', { iface: drop.lastSeen ?? '', in: drop.in ?? '', out: drop.out ?? '' });
    case 'no-way-back':
      return say('the packet left `eth0` with source {src}, an address nobody outside can answer', 'gói rời `eth0` với nguồn {src}, một địa chỉ không ai bên ngoài trả lời được', { src: drop.pkt.src });
  }
}

export function runLab(config: LabConfig) {
  const stage: Stage = { config: labHost(config), outside: OUTSIDE };
  const sim = createHost(stage.config, OUTSIDE);
  const t = stageBuilder('workshop-wiring-lab', L('Wiring lab', 'Phòng lab đấu dây mạng'), stage, ['web', 'app', 'bridge', 'host', 'laptop', 'router', 'outside']);
  const player = createPlayer(t, sim, stage);
  t.phase(L('1. web pings app', '1. web ping app'));
  const bridged = sim.ping('web', BENCH.app);
  player.play();
  t.phase(say('2. web connects to {name}:{port}', '2. web kết nối tới {name}:{port}', { name: OUTSIDE.name, port: OUTSIDE.port }));
  const outbound = sim.connect('web', OUTSIDE.ip, OUTSIDE.port);
  player.play();
  t.phase(say('3. A laptop on the LAN tries {ip}:{port} directly', '3. Một laptop trong LAN thử vào thẳng {ip}:{port}', { ip: BENCH.web, port: BENCH.webPort }));
  const inbound = sim.connect('laptop', BENCH.web, BENCH.webPort);
  player.play();
  const ok = bridged.ok && outbound.ok && !inbound.reached;
  const trace = t.build(
    {
      ok,
      code: ok ? 'wired' : 'incomplete',
      summary: ok
        ? L('The namespaces reach each other and the internet, and nothing on the LAN can open a connection into them.', 'Các namespace tới được nhau và ra được Internet, còn không máy nào trong LAN mở được kết nối vào chúng.')
        : say('web → app: {a}. web → outside: {b}. LAN → web: {c}.', 'web → app: {a}. web → bên ngoài: {b}. LAN → web: {c}.', {
            a: bridged.ok ? L('works', 'chạy') : L('fails', 'hỏng'),
            b: outbound.ok ? L('works', 'chạy') : L('fails', 'hỏng'),
            c: inbound.reached ? L('gets in', 'vào được') : L('kept out', 'bị chặn'),
          }),
    },
    { bridged: bridged.ok, outbound: outbound.ok, reachedFromLan: inbound.reached, lostAt: outbound.drop?.lastSeen ?? '' },
  );
  return { trace, bridged, outbound, inbound };
}

export const wiringLab: LabDefinition = {
  driver: 'frontend-simulation',
  goal: L(
    'Make web and app reach each other, let web open connections to the internet, and keep the office LAN from opening connections into the namespaces.',
    'Làm cho web và app tới được nhau, cho web mở kết nối ra Internet, và không để LAN văn phòng mở kết nối vào các namespace.',
  ),
  brief: L(
    'The host `forge` (192.168.10.30 on `eth0`) has a bridge `br0` with address 10.66.0.1/24 and two network namespaces: web (10.66.0.11, a small web server on port 80) and app (10.66.0.12). The veth pair of web is already plugged into `br0`; the rest of the commands are yours. A container runtime on this host has loaded `br_netfilter`, as many Kubernetes nodes do. Each run sends three probes: web pings app, web connects to api.techverse.example:443, and a laptop on the LAN that has added a route to 10.66.0.0/24 via forge tries port 80 on web. Every step shows what `tcpdump -ni any` has seen so far, so watch for the interface where a packet appears last. The model covers IPv4 only, and the trace rounds each step inside the host up to 1 ms, although the kernel needs only microseconds.',
    'Host `forge` (192.168.10.30 trên `eth0`) có một bridge `br0` với địa chỉ 10.66.0.1/24 và hai network namespace: web (10.66.0.11, một web server nhỏ ở cổng 80) và app (10.66.0.12). Cặp veth của web đã được cắm vào `br0`; các lệnh còn lại là của bạn. Một container runtime trên host này đã nạp `br_netfilter`, giống như trên nhiều node Kubernetes. Mỗi lần chạy gửi ba phép thử: web ping app, web kết nối tới api.techverse.example:443, và một laptop trong LAN đã thêm tuyến tới 10.66.0.0/24 qua forge thử vào cổng 80 của web. Mỗi bước hiện những gì `tcpdump -ni any` đã thấy tới lúc đó, nên hãy để ý interface cuối cùng mà gói xuất hiện. Mô hình chỉ có IPv4, và trace làm tròn mỗi bước bên trong host lên 1 ms, dù kernel chỉ cần vài micro giây.',
  ),
  params: [
    { id: 'attach', kind: 'toggle', label: L('Plug app into the bridge', 'Cắm app vào bridge'), help: L('`ip link set veth-app master br0 up`', '`ip link set veth-app master br0 up`'), default: false },
    {
      id: 'gateway',
      kind: 'select',
      label: L('Default route inside both namespaces', 'Default route bên trong cả hai namespace'),
      help: L('Set with `ip -n web route add default via …`. A next hop must be on a network the namespace is directly connected to; otherwise `ip` answers `Error: Nexthop has invalid gateway.`', 'Đặt bằng `ip -n web route add default via …`. Next hop phải nằm trên một mạng mà namespace nối trực tiếp; nếu không, `ip` trả lời `Error: Nexthop has invalid gateway.`'),
      options: [
        { value: 'none', label: L('None', 'Không có') },
        { value: 'bridge', label: L('via 10.66.0.1 (br0 on the host)', 'via 10.66.0.1 (br0 trên host)') },
        { value: 'office', label: L('via 192.168.10.1 (the office router)', 'via 192.168.10.1 (router văn phòng)') },
      ],
      default: 'none',
    },
    { id: 'ipForward', kind: 'toggle', label: L('Let forge forward packets', 'Cho forge chuyển tiếp gói'), help: L('`sysctl -w net.ipv4.ip_forward=1`. The kernel default is 0.', '`sysctl -w net.ipv4.ip_forward=1`. Mặc định của kernel là 0.'), default: false },
    {
      id: 'masquerade',
      kind: 'select',
      label: L('nat table, POSTROUTING', 'Bảng nat, POSTROUTING'),
      help: L('The second rule was copied from an older server.', 'Luật thứ hai được chép từ một máy chủ cũ.'),
      options: [
        { value: 'none', label: L('No rule', 'Không có luật') },
        { value: 'ens3', label: L('-s 10.66.0.0/24 -o ens3 -j MASQUERADE', '-s 10.66.0.0/24 -o ens3 -j MASQUERADE') },
        { value: 'not-bridge', label: L('-s 10.66.0.0/24 ! -o br0 -j MASQUERADE', '-s 10.66.0.0/24 ! -o br0 -j MASQUERADE') },
      ],
      default: 'none',
    },
    {
      id: 'forward',
      kind: 'select',
      label: L('filter table, FORWARD', 'Bảng filter, FORWARD'),
      help: L('Each option from the third on adds one rule to the previous one.', 'Từ lựa chọn thứ ba trở đi, mỗi lựa chọn thêm một luật vào lựa chọn trước.'),
      options: (Object.keys(FORWARD_CHOICES) as ForwardChoice[]).map((value) => ({ value, label: FORWARD_CHOICES[value].label })),
      default: 'accept',
    },
    {
      id: 'bridgeNf',
      kind: 'toggle',
      label: L('bridge-nf-call-iptables = 1', 'bridge-nf-call-iptables = 1'),
      help: L('With `br_netfilter` loaded and `net.bridge.bridge-nf-call-iptables` at 1, frames switched between two bridge ports pass the iptables FORWARD chain too.', 'Khi `br_netfilter` được nạp và `net.bridge.bridge-nf-call-iptables` bằng 1, các frame chuyển giữa hai port của bridge cũng đi qua chain FORWARD của iptables.'),
      default: true,
    },
  ],
  simulate(config) {
    return runLab(config).trace;
  },
  evaluate(_trace, config) {
    const { bridged, outbound, inbound } = runLab(config);
    const failed = (probe: Probe) => say('Failed: {why}.', 'Hỏng: {why}.', { why: whereLost(probe) });
    return [
      {
        id: 'bridged',
        label: L('web can ping app', 'web ping được app'),
        passed: bridged.ok,
        detail: bridged.ok ? L('Switched by `br0`; the host only had to let it.', '`br0` chuyển frame; host chỉ cần không cản.') : failed(bridged),
      },
      {
        id: 'outbound',
        label: L('web can connect to api.techverse.example:443', 'web kết nối được tới api.techverse.example:443'),
        passed: outbound.ok,
        detail: outbound.ok ? say('Seen from outside, the connection comes from {ip}.', 'Nhìn từ bên ngoài, kết nối đến từ {ip}.', { ip: LAN.host }) : failed(outbound),
      },
      {
        id: 'isolated',
        label: L('The LAN cannot open a connection into the namespaces', 'LAN không mở được kết nối vào các namespace'),
        passed: !inbound.reached,
        detail: inbound.reached
          ? L('The laptop’s SYN reached web. With `ip_forward` on and nothing filtering FORWARD, this host routes for anyone who points a route at it.', 'SYN của laptop đã tới web. Khi `ip_forward` bật và không có gì lọc ở FORWARD, host này định tuyến cho bất kỳ ai trỏ một tuyến về nó.')
          : say('The laptop got nowhere: {why}.', 'Laptop không vào được: {why}.', { why: whereLost(inbound) }),
      },
    ];
  },
};
