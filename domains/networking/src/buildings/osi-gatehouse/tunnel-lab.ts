import { L } from '@techverse/i18n';
import type { LabConfig, LabDefinition } from '@techverse/lab-engine';
import { say } from '../../sim';
import { ENCAP, IP_TCP, transfer, transferTrace, type Encap, type PathConfig } from './path';
import { DOWNLOAD_BYTES } from './scenarios';

/** The smallest MTU IPv6 allows on any link (RFC 8200). A tunnel that carries IPv6 must not go below it. */
export const IPV6_MIN_MTU = 1280;

export function labPath(config: LabConfig): PathConfig {
  const encap: Encap = config.encap === 'gre' || config.encap === 'vxlan' ? config.encap : 'wireguard';
  const underlayMtu = config.underlay === '1492' ? 1492 : 1500;
  const raw = typeof config.tunnelMtu === 'number' && Number.isFinite(config.tunnelMtu) ? Math.round(config.tunnelMtu) : 1500;
  return {
    encap,
    underlayMtu,
    tunnelMtu: Math.min(1500, Math.max(1200, raw)),
    lanMtu: 1500,
    mssClamp: config.mssClamp === true,
    serverAcceptsFragNeeded: config.acceptIcmp === true,
    // The lab's underlay delivers fragments, so oversizing the tunnel "works" and the check has to catch it.
    underlayDropsFragments: false,
  };
}

export const tunnelLab: LabDefinition = {
  driver: 'frontend-simulation',
  goal: L(
    'Size the tunnel so that a 10 MB download from git.internal completes, no encapsulated packet is fragmented on the underlay, and the tunnel can still carry IPv6.',
    'Đặt kích thước tunnel sao cho lần tải 10 MB từ git.internal hoàn tất, không gói đã đóng gói nào bị phân mảnh trên underlay, và tunnel vẫn mang được IPv6.',
  ),
  brief: L(
    'Two offices are joined by a site-to-site tunnel. Both LANs use MTU 1500, so every host advertises MSS 1460 and sends 1500-byte packets with DF set. The tunnel routers add encapsulation headers before the packet crosses the internet (the underlay). Choose the encapsulation and the underlay, then set the tunnel interface MTU on both routers. git.internal’s firewall drops all ICMP unless you allow fragmentation-needed. In this model the underlay fragments an oversized outer packet and delivers both pieces; on real paths such fragments are often dropped, so the second check treats them as a failure. The model ignores TCP options such as timestamps, which would make each segment 12 bytes smaller.',
    'Hai văn phòng được nối bằng một tunnel site-to-site. Cả hai LAN dùng MTU 1500, nên mọi máy khai báo MSS 1460 và gửi gói 1500 byte có bật DF. Các router tunnel thêm header đóng gói trước khi gói băng qua Internet (underlay). Hãy chọn kiểu đóng gói và underlay, rồi đặt MTU của interface tunnel trên cả hai router. Tường lửa của git.internal bỏ mọi ICMP trừ khi bạn cho phép fragmentation-needed. Trong mô hình này, underlay phân mảnh gói bên ngoài quá cỡ và vẫn giao cả hai mảnh; trên đường truyền thật những mảnh như vậy thường bị bỏ, nên kiểm tra thứ hai coi đó là thất bại. Mô hình bỏ qua các option TCP như timestamp, vốn làm mỗi segment nhỏ đi 12 byte.',
  ),
  params: [
    {
      id: 'encap',
      kind: 'select',
      label: L('Encapsulation', 'Kiểu đóng gói'),
      help: L('GRE adds 24 bytes, VXLAN 50 (it carries a whole Ethernet frame), WireGuard over IPv4 60.', 'GRE thêm 24 byte, VXLAN 50 (nó mang cả một frame Ethernet), WireGuard trên IPv4 thêm 60.'),
      options: [
        { value: 'wireguard', label: L('WireGuard (UDP 51820)', 'WireGuard (UDP 51820)') },
        { value: 'gre', label: L('GRE (IP protocol 47)', 'GRE (IP protocol 47)') },
        { value: 'vxlan', label: L('VXLAN (UDP 4789)', 'VXLAN (UDP 4789)') },
      ],
      default: 'wireguard',
    },
    {
      id: 'underlay',
      kind: 'select',
      label: L('Underlay between the sites', 'Underlay giữa hai site'),
      options: [
        { value: '1500', label: L('Ethernet, MTU 1500', 'Ethernet, MTU 1500') },
        { value: '1492', label: L('PPPoE, MTU 1492', 'PPPoE, MTU 1492') },
      ],
      default: '1500',
    },
    { id: 'tunnelMtu', kind: 'number', label: L('Tunnel interface MTU', 'MTU của interface tunnel'), help: L('Set with `ip link set dev wg0 mtu <n>`, or `MTU =` in the wg-quick config.', 'Đặt bằng `ip link set dev wg0 mtu <n>`, hoặc `MTU =` trong cấu hình wg-quick.'), min: 1200, max: 1500, step: 1, unit: 'bytes', default: 1500 },
    { id: 'mssClamp', kind: 'toggle', label: L('MSS clamping on both tunnel routers', 'MSS clamping trên cả hai router tunnel'), help: L('`iptables -t mangle -A FORWARD -p tcp --tcp-flags SYN,RST SYN -j TCPMSS --clamp-mss-to-pmtu`', '`iptables -t mangle -A FORWARD -p tcp --tcp-flags SYN,RST SYN -j TCPMSS --clamp-mss-to-pmtu`'), default: false },
    { id: 'acceptIcmp', kind: 'toggle', label: L('git.internal accepts ICMP fragmentation-needed', 'git.internal nhận ICMP fragmentation-needed'), default: false },
  ],
  simulate(config) {
    const path = labPath(config);
    const result = transfer(path, DOWNLOAD_BYTES);
    const trace = transferTrace('osi-tunnel-lab', L('Tunnel MTU lab', 'Phòng lab MTU của tunnel'), result);
    return { ...trace, facts: { ...trace.facts, tunnelMtu: path.tunnelMtu, overhead: ENCAP[path.encap].overhead, underlayMtu: path.underlayMtu, bestMtu: path.underlayMtu - ENCAP[path.encap].overhead } };
  },
  evaluate(trace) {
    const facts = trace.facts ?? {};
    const tunnelMtu = Number(facts.tunnelMtu);
    const best = Number(facts.bestMtu);
    return [
      {
        id: 'download',
        label: L('The 10 MB download completes', 'Lần tải 10 MB hoàn tất'),
        passed: facts.status === 'complete',
        detail:
          facts.status === 'complete'
            ? say('Data packets of {n} bytes got through.', 'Các gói dữ liệu {n} byte đã đi qua.', { n: Number(facts.lastPacket) })
            : say('{n} retransmissions of a {size}-byte packet, none delivered.', '{n} lần gửi lại gói {size} byte, không lần nào tới nơi.', { n: Number(facts.retransmissions), size: Number(facts.lastPacket) }),
      },
      {
        id: 'outer-fits',
        label: L('Encapsulated packets fit the underlay without fragmentation', 'Gói đã đóng gói vừa với underlay mà không bị phân mảnh'),
        passed: tunnelMtu + Number(facts.overhead) <= Number(facts.underlayMtu),
        detail: say('{mtu} + {overhead} = {outer} bytes on a {underlay}-byte underlay. The largest tunnel MTU that fits is {best}.', '{mtu} + {overhead} = {outer} byte trên underlay {underlay} byte. MTU tunnel lớn nhất còn vừa là {best}.', {
          mtu: tunnelMtu,
          overhead: Number(facts.overhead),
          outer: tunnelMtu + Number(facts.overhead),
          underlay: Number(facts.underlayMtu),
          best,
        }),
      },
      {
        id: 'ipv6-minimum',
        label: L('The tunnel MTU is at least 1280, the IPv6 minimum', 'MTU của tunnel tối thiểu 1280, mức tối thiểu của IPv6'),
        passed: tunnelMtu >= IPV6_MIN_MTU,
        detail: say('Tunnel MTU {mtu}; each full TCP segment then carries {mss} bytes.', 'MTU tunnel {mtu}; khi đó mỗi segment TCP đầy mang {mss} byte.', { mtu: tunnelMtu, mss: tunnelMtu - IP_TCP }),
      },
    ];
  },
};
