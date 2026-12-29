import { L } from '@techverse/i18n';
import { parseIp } from '../../../sim/addr';
import type { Lab, What } from '../lab/lab';
import { lookup } from '../net/routing';
import { allSaved, consoleJob, ge, gi, port, provider, website } from './types';

/** Three incidents between routers: OSPF, BGP and a tunnel. */

const ip = (text: string): number => parseIp(text) as number;
const plainSwitch = L('A plain switch with nothing configured. It does its job.', 'Một switch thường, không cấu hình gì. Nó vẫn làm tốt việc của mình.');

// --- Stuck in ExStart ------------------------------------------------------------------------------------------

export const stuckInExstart = consoleJob({
  id: 'stuck-in-exstart',
  scored: true,
  mode: 'state',
  first: 'hq',
  brief: L(
    'Last night the company moved to a new provider. Every branch has a direct line to headquarters now, and OSPF was supposed to find the way by itself. The lines are up, every router can ping its neighbour, and still no branch reaches headquarters. Headquarters is a Cisco, Saigon a Huawei, Da Nang a Juniper, Can Tho a MikroTik. Three neighbours, three different states, three different reasons. And there is something at headquarters, too.',
    'Đêm qua công ty chuyển sang nhà mạng mới. Giờ mỗi chi nhánh có một đường thẳng về trụ sở, và OSPF đáng lẽ phải tự tìm ra đường đi. Các đường đều sáng, router nào cũng ping được hàng xóm, vậy mà không chi nhánh nào tới được trụ sở. Trụ sở dùng Cisco, Sài Gòn dùng Huawei, Đà Nẵng dùng Juniper, Cần Thơ dùng MikroTik. Ba hàng xóm, ba trạng thái khác nhau, ba lý do khác nhau. Và ở trụ sở cũng có một chỗ sai.',
  ),
  debrief: L(
    'The state tells you where to look. No neighbour at all: the hellos do not match, so compare timers, area and mask. Stuck in ExStart or Exchange: the two agree to talk but not on the size of a packet, so compare the MTU, and remember that Junos counts the Ethernet header and Cisco does not. Full, and still no routes: they disagree about the type of network. And a wildcard of `0.0.0.0` means one address, not one network.',
    'Trạng thái cho bạn biết phải nhìn vào đâu. Không thấy hàng xóm: các gói hello không khớp, hãy so timer, area và mask. Kẹt ở ExStart hoặc Exchange: hai bên đồng ý nói chuyện nhưng không thống nhất cỡ gói tin, hãy so MTU, và nhớ rằng Junos tính cả header Ethernet còn Cisco thì không. Full mà vẫn không có route: hai bên hiểu khác nhau về loại mạng. Và wildcard `0.0.0.0` nghĩa là một địa chỉ, không phải một mạng.',
  ),
  plan: {
    devices: [
      {
        id: 'hq',
        model: 'c9300',
        at: [1.2, 0],
        boot: [
          'hostname HQ', 'ip routing', 'lldp run', 'vlan 10', 'name OFFICE', 'vlan 20', 'name SERVERS',
          ...[['SAIGON', 1], ['DANANG', 2], ['CANTHO', 3]].flatMap(([name, at]) => port(gi(Number(at)), `description TO-${name}`, 'no switchport', `ip address 10.9.${at}.1 255.255.255.252`)),
          ...port(gi(10), 'switchport mode access', 'switchport access vlan 10'),
          ...port(gi(11), 'switchport mode access', 'switchport access vlan 20'),
          ...port('Vlan10', 'ip address 10.1.10.1 255.255.255.0', 'no shutdown'),
          ...port('Vlan20', 'ip address 10.1.20.1 255.255.255.0', 'no shutdown'),
          'router ospf 1', 'router-id 1.1.1.1', 'passive-interface default', ...[1, 2, 3].map((at) => `no passive-interface ${gi(at)}`), 'network 10.9.0.0 0.0.255.255 area 0', 'network 10.1.10.0 0.0.0.255 area 0', 'network 10.1.20.0 0.0.0.0 area 0',
        ],
      },
      { id: 'saigon', model: 'ar651', at: [0, 1.1], boot: ['sysname SAIGON', 'lldp enable', ...port(ge(0), 'description TO-HQ', 'ip address 10.9.1.2 30', 'ospf timer hello 30'), ...port(ge(1), 'description OFFICE', 'ip address 10.2.0.1 24'), 'ospf 1 router-id 2.2.2.2', 'silent-interface GigabitEthernet0/0/1', 'area 0', 'network 10.9.1.0 0.0.0.3', 'network 10.2.0.0 0.0.0.255'] },
      { id: 'danang', model: 'mx150', at: [1.2, 1.3], boot: ['set system host-name DANANG', 'set protocols lldp interface all', 'set interfaces ge-0/0/0 description TO-HQ', 'set interfaces ge-0/0/0 mtu 1500', 'set interfaces ge-0/0/0 unit 0 family inet address 10.9.2.2/30', 'set interfaces ge-0/0/1 description OFFICE', 'set interfaces ge-0/0/1 unit 0 family inet address 10.3.0.1/24', 'set routing-options router-id 3.3.3.3', 'set protocols ospf area 0.0.0.0 interface ge-0/0/0.0', 'set protocols ospf area 0.0.0.0 interface ge-0/0/1.0 passive'] },
      { id: 'cantho', model: 'rb5009', at: [2.4, 1.1], boot: ['/system identity set name=CANTHO', '/interface bridge add name=bridge', '/interface bridge port add bridge=bridge interface=ether2', '/interface ethernet set ether1 comment=TO-HQ', '/ip address add address=10.9.3.2/30 interface=ether1', '/ip address add address=10.4.0.1/24 interface=bridge', '/routing ospf instance add name=main router-id=4.4.4.4', '/routing ospf area add name=backbone instance=main area-id=0.0.0.0', '/routing ospf interface-template add area=backbone interfaces=ether1 type=ptp', '/routing ospf interface-template add area=backbone interfaces=bridge passive'] },
    ],
    hosts: [
      { id: 'hqpc', name: 'HQ-PC', at: [0.1, -0.3], address: '10.1.10.10/24 via 10.1.10.1' },
      { id: 'erp', name: 'ERP', at: [2.3, -0.3], address: '10.1.20.10/24 via 10.1.20.1', kind: 'server', services: [{ proto: 'tcp', port: 8443 }] },
      { id: 'sgpc', name: 'SAIGON-PC', at: [0, 2.2], address: '10.2.0.10/24 via 10.2.0.1' },
      { id: 'dnpc', name: 'DANANG-PC', at: [1.2, 2.4], address: '10.3.0.10/24 via 10.3.0.1' },
      { id: 'ctpc', name: 'CANTHO-PC', at: [2.4, 2.2], address: '10.4.0.10/24 via 10.4.0.1' },
    ],
    links: [[`hq:${gi(1)}`, `saigon:${ge(0)}`], [`hq:${gi(2)}`, 'danang:ge-0/0/0'], [`hq:${gi(3)}`, 'cantho:ether1'], [`hq:${gi(10)}`, 'hqpc'], [`hq:${gi(11)}`, 'erp'], [`saigon:${ge(1)}`, 'sgpc'], ['danang:ge-0/0/1', 'dnpc'], ['cantho:ether2', 'ctpc']],
    checks: [
      { id: 'hq-erp', label: L('Headquarters uses the ERP', 'Trụ sở dùng được ERP'), from: 'hqpc', to: 'erp', port: 8443, watch: true },
      { id: 'sg-hq', label: L('Saigon reaches headquarters', 'Sài Gòn tới được trụ sở'), from: 'sgpc', to: 'hqpc' },
      { id: 'dn-hq', label: L('Da Nang reaches headquarters', 'Đà Nẵng tới được trụ sở'), from: 'dnpc', to: 'hqpc' },
      { id: 'ct-hq', label: L('Can Tho reaches headquarters', 'Cần Thơ tới được trụ sở'), from: 'ctpc', to: 'hqpc' },
      { id: 'sg-erp', label: L('Saigon uses the ERP', 'Sài Gòn dùng được ERP'), from: 'sgpc', to: 'erp', port: 8443 },
      { id: 'dn-erp', label: L('Da Nang uses the ERP', 'Đà Nẵng dùng được ERP'), from: 'dnpc', to: 'erp', port: 8443 },
      { id: 'ct-erp', label: L('Can Tho uses the ERP', 'Cần Thơ dùng được ERP'), from: 'ctpc', to: 'erp', port: 8443 },
    ],
  },
  objectives: [
    {
      id: 'danang',
      text: L('Da Nang (Juniper) reaches the PCs at headquarters.', 'Đà Nẵng (Juniper) tới được các PC ở trụ sở.'),
      hint: L('`show ip ospf neighbor` on HQ stays at EXCHANGE, `show ospf neighbor` on DANANG at ExStart. That is where the routers tell each other their MTU, and the one with the smaller MTU refuses. Compare `show interfaces gi1/0/2` on HQ with `show ospf interface detail` on DANANG. A Junos `mtu` counts the 14 bytes of the Ethernet header: `mtu 1500` leaves 1486 for IP. Delete it, or set 1514.', '`show ip ospf neighbor` trên HQ dừng ở EXCHANGE, còn `show ospf neighbor` trên DANANG dừng ở ExStart. Đó là lúc hai router nói cho nhau MTU của mình, và bên có MTU nhỏ hơn từ chối. So sánh `show interfaces gi1/0/2` trên HQ với `show ospf interface detail` trên DANANG. `mtu` của Junos tính cả 14 byte header Ethernet: `mtu 1500` chỉ chừa 1486 cho IP. Hãy xoá nó, hoặc đặt 1514.'),
      done: (lab) => lab.reaches('dnpc', 'hqpc'),
      move: (lab) => lab.configure('danang', ['delete interfaces ge-0/0/0 mtu']),
    },
    {
      id: 'saigon',
      text: L('Saigon (Huawei) reaches the PCs at headquarters.', 'Sài Gòn (Huawei) tới được các PC ở trụ sở.'),
      hint: L('HQ does not even list Saigon. Hellos are sent and thrown away, because the timers inside do not match. `display ospf interface GigabitEthernet0/0/0` against `show ip ospf interface gi1/0/1`. On Ethernet both default to 10 and 40: `undo ospf timer hello`.', 'HQ thậm chí không thấy Sài Gòn. Hello vẫn được gửi nhưng bị bỏ đi, vì timer bên trong không khớp. So `display ospf interface GigabitEthernet0/0/0` với `show ip ospf interface gi1/0/1`. Trên Ethernet cả hai mặc định là 10 và 40: `undo ospf timer hello`.'),
      done: (lab) => lab.reaches('sgpc', 'hqpc'),
      move: (lab) => lab.configure('saigon', port(ge(0), 'undo ospf timer hello', 'undo ospf timer dead')),
    },
    {
      id: 'cantho',
      text: L('Can Tho (MikroTik) reaches the PCs at headquarters.', 'Cần Thơ (MikroTik) tới được các PC ở trụ sở.'),
      hint: L('The meanest of the three: both say Full, and the table stays empty. One side describes the cable as a network with a designated router, the other as point to point, so the maps do not fit together. Both ends have to use one type: `/routing ospf interface-template set 0 type=broadcast`, or `ip ospf network point-to-point` on HQ.', 'Ca hiểm nhất trong ba ca: hai bên đều báo Full mà bảng định tuyến vẫn trống. Một bên mô tả sợi cáp là mạng có designated router, bên kia mô tả là điểm nối điểm, nên hai tấm bản đồ không ghép được với nhau. Hai đầu phải dùng cùng một loại: `/routing ospf interface-template set 0 type=broadcast`, hoặc `ip ospf network point-to-point` trên HQ.'),
      done: (lab) => lab.reaches('ctpc', 'hqpc'),
      move: (lab) => lab.configure('cantho', ['/routing ospf interface-template set 0 type=broadcast']),
    },
    {
      id: 'erp',
      text: L('All three branches use the ERP server at headquarters.', 'Cả ba chi nhánh dùng được máy chủ ERP ở trụ sở.'),
      hint: L('The branches learn `10.1.10.0/24` but not `10.1.20.0/24`. `show ip ospf interface brief` on HQ: `Vlan20` is missing. A `network` line picks interfaces by their address, and `10.1.20.0 0.0.0.0` only fits an interface that is called exactly `10.1.20.0`.', 'Các chi nhánh học được `10.1.10.0/24` nhưng không học được `10.1.20.0/24`. Xem `show ip ospf interface brief` trên HQ: thiếu `Vlan20`. Dòng `network` chọn interface theo địa chỉ, và `10.1.20.0 0.0.0.0` chỉ khớp với interface có địa chỉ đúng bằng `10.1.20.0`.'),
      done: (lab) => lab.allWell(undefined, ['sg-erp', 'dn-erp', 'ct-erp']),
      move: (lab) => lab.configure('hq', ['router ospf 1', 'no network 10.1.20.0 0.0.0.0 area 0', 'network 10.1.20.0 0.0.0.255 area 0']),
    },
    {
      id: 'between',
      text: L('The branches reach each other, too.', 'Các chi nhánh cũng tới được nhau.'),
      hint: L('With OSPF that comes for free as soon as all three have joined.', 'Với OSPF, điều này tự có ngay khi cả ba đã tham gia.'),
      done: (lab) => lab.reaches('sgpc', 'dnpc') && lab.reaches('dnpc', 'ctpc') && lab.reaches('ctpc', 'sgpc'),
      move: () => {},
    },
    {
      id: 'night',
      text: L('All four routers keep it through a power cut.', 'Cả bốn router vẫn giữ nguyên sau khi mất điện.'),
      hint: L('Juniper and MikroTik have done it already. Cisco and Huawei wait for `write memory` and `save`.', 'Juniper và MikroTik đã tự lưu. Cisco và Huawei còn chờ `write memory` và `save`.'),
      done: (lab) => lab.allWell({ reboot: true }),
      move: (lab) => ['hq', 'saigon'].forEach((id) => lab.save(id)),
    },
  ],
});

// --- Two providers ---------------------------------------------------------------------------------------------------

const OURS = ip('203.0.113.0');
const heard = (lab: Lab, isp: 'ispa' | 'ispb', what?: What): string[] => {
  const state = what ? lab.what(what) : lab.state();
  const from = isp === 'ispa' ? ip('198.18.1.2') : ip('198.18.2.2');
  return (state.bgp.get(isp)?.received.get(from) ?? []).map(({ net }) => (net.network === OURS && net.prefix === 24 ? 'ours' : 'foreign'));
};
const announced = (lab: Lab): boolean => heard(lab, 'ispa').includes('ours') && heard(lab, 'ispb').includes('ours');
const via = (lab: Lab, router: string, dst: string): number | null | undefined => lookup(lab.state().tableOf(router), ip(dst))?.hops[0]?.via;

export const twoProviders = consoleJob({
  id: 'two-providers',
  scored: true,
  mode: 'state',
  first: 'r1',
  brief: L(
    'The shop owns `203.0.113.0/24` and pays two providers, so that one may fail. Provider A (`AS 64496`) is a fast fibre on `R1`, a Cisco. Provider B (`AS 64497`) is a slow radio link on `R2`, a Juniper. Both BGP sessions are up, and everybody was content, until a test last week: with A unplugged the shop was gone from the internet. Make the second line a real one, and do not become a road between the two providers on the way.',
    'Cửa hàng sở hữu `203.0.113.0/24` và trả tiền cho hai nhà mạng, để lỡ một bên hỏng thì vẫn còn bên kia. Nhà mạng A (`AS 64496`) là cáp quang nhanh trên `R1`, một con Cisco. Nhà mạng B (`AS 64497`) là đường vô tuyến chậm trên `R2`, một con Juniper. Cả hai phiên BGP đều đã lên, ai cũng yên tâm, cho tới lần thử tuần trước: rút A ra là cửa hàng biến mất khỏi internet. Hãy biến đường thứ hai thành đường dự phòng thật, và đừng để công ty thành con đường nối giữa hai nhà mạng.',
  ),
  debrief: L(
    'A BGP session that is up proves nothing. Junos announces only what a policy lets out, Cisco announces everything it knows, so one needs a permission and the other a leash. Inside the company, a route is worth nothing if nobody knows the way to its next hop. And `local-preference` is how you say which line you like: the higher number wins, in every router of your AS.',
    'Phiên BGP đã lên chưa chứng minh được gì. Junos chỉ quảng bá những gì policy cho ra, còn Cisco quảng bá mọi thứ nó biết, nên một bên cần được cho phép, bên kia cần được giữ lại. Bên trong công ty, một route sẽ vô dụng nếu không ai biết đường tới next hop của nó. Và `local-preference` là cách nói bạn thích đường nào hơn: số lớn hơn thắng, trên mọi router trong AS của bạn.',
  ),
  plan: {
    devices: [
      provider('ispa', [0, 0], 'PROVIDER-A', ...port(ge(0), 'ip address 198.18.1.1 255.255.255.252', 'no shutdown'), ...port(ge(1), 'ip address 198.51.100.1 255.255.255.0', 'no shutdown'), ...port(ge(2), 'ip address 198.18.3.1 255.255.255.252', 'no shutdown'), 'router bgp 64496', 'neighbor 198.18.1.2 remote-as 64500', 'neighbor 198.18.3.2 remote-as 64497', 'network 198.51.100.0 mask 255.255.255.0'),
      provider('ispb', [2.4, 0], 'PROVIDER-B', ...port(ge(0), 'ip address 198.18.2.1 255.255.255.252', 'no shutdown'), ...port(ge(1), 'ip address 192.0.2.1 255.255.255.0', 'no shutdown'), ...port(ge(2), 'ip address 198.18.3.2 255.255.255.252', 'no shutdown'), 'router bgp 64497', 'neighbor 198.18.2.2 remote-as 64500', 'neighbor 198.18.3.1 remote-as 64496', 'network 192.0.2.0 mask 255.255.255.0'),
      { id: 'r1', model: 'isr4331', at: [0, 1], boot: ['hostname R1', 'lldp run', ...port(ge(0), 'description PROVIDER-A', 'ip address 198.18.1.2 255.255.255.252', 'no shutdown'), ...port(ge(2), 'description INSIDE', 'ip address 203.0.113.2 255.255.255.0', 'no shutdown', 'vrrp 1 ip 203.0.113.1', 'vrrp 1 priority 120'), 'router bgp 64500', 'neighbor 198.18.1.1 remote-as 64496', 'neighbor 198.18.1.1 description PROVIDER-A', 'neighbor 203.0.113.3 remote-as 64500', 'neighbor 203.0.113.3 description R2', 'network 203.0.113.0 mask 255.255.255.0'] },
      { id: 'r2', model: 'mx150', at: [2.4, 1], boot: ['set system host-name R2', 'set protocols lldp interface all', 'set interfaces ge-0/0/0 description PROVIDER-B', 'set interfaces ge-0/0/0 unit 0 family inet address 198.18.2.2/30', 'set interfaces ge-0/0/2 description INSIDE', 'set interfaces ge-0/0/2 unit 0 family inet address 203.0.113.3/24 vrrp-group 1 virtual-address 203.0.113.1', 'set interfaces ge-0/0/2 unit 0 family inet address 203.0.113.3/24 vrrp-group 1 accept-data', 'set routing-options autonomous-system 64500', 'set protocols bgp group PROVIDER-B type external', 'set protocols bgp group PROVIDER-B neighbor 198.18.2.1 peer-as 64497', 'set protocols bgp group INSIDE type internal', 'set protocols bgp group INSIDE local-address 203.0.113.3', 'set protocols bgp group INSIDE neighbor 203.0.113.2'] },
      { id: 'sw1', model: 'c9200', at: [1.2, 1], locked: plainSwitch },
    ],
    hosts: [
      { id: 'custa', name: 'CUSTOMER-A', at: [-1, 0], address: '198.51.100.10/24 via 198.51.100.1', kind: 'cloud', services: [{ proto: 'tcp', port: 443 }] },
      { id: 'custb', name: 'CUSTOMER-B', at: [3.4, 0], address: '192.0.2.10/24 via 192.0.2.1', kind: 'cloud', services: [{ proto: 'tcp', port: 443 }] },
      { id: 'shop', name: 'SHOP', at: [1.2, 2], address: '203.0.113.10/24 via 203.0.113.1', kind: 'server', services: [{ proto: 'tcp', port: 443 }] },
    ],
    links: [[`r1:${ge(0)}`, `ispa:${ge(0)}`], ['r2:ge-0/0/0', `ispb:${ge(0)}`], [`ispa:${ge(2)}`, `ispb:${ge(2)}`], [`ispa:${ge(1)}`, 'custa'], [`ispb:${ge(1)}`, 'custb'], [`r1:${ge(2)}`, `sw1:${gi(1)}`], ['r2:ge-0/0/2', `sw1:${gi(2)}`], [`sw1:${gi(3)}`, 'shop']],
    checks: [
      { id: 'a-shop', label: L('A customer of provider A opens the shop', 'Khách của nhà mạng A mở được cửa hàng'), from: 'custa', to: 'shop', port: 443, watch: true },
      { id: 'b-shop', label: L('A customer of provider B opens the shop', 'Khách của nhà mạng B mở được cửa hàng'), from: 'custb', to: 'shop', port: 443, watch: true },
      { id: 'shop-a', label: L('The shop reaches provider A', 'Cửa hàng tới được nhà mạng A'), from: 'shop', to: 'custa', port: 443, watch: true },
      { id: 'shop-b', label: L('The shop reaches provider B', 'Cửa hàng tới được nhà mạng B'), from: 'shop', to: 'custb', port: 443, watch: true },
    ],
  },
  objectives: [
    {
      id: 'announce',
      text: L('Both providers hear `203.0.113.0/24` from us directly.', 'Cả hai nhà mạng đều nghe `203.0.113.0/24` trực tiếp từ mình.'),
      hint: L('`show route advertising-protocol bgp 198.18.2.1` on R2 prints nothing. Without an export policy Junos keeps what is not BGP to itself. `set policy-options prefix-list OUR-NET 203.0.113.0/24`, a `policy-statement TO-B` with a term that has `from prefix-list OUR-NET` and `then accept`, and `set protocols bgp group PROVIDER-B export TO-B`.', '`show route advertising-protocol bgp 198.18.2.1` trên R2 không in ra gì. Không có export policy thì Junos giữ lại những gì không phải BGP. Gõ `set policy-options prefix-list OUR-NET 203.0.113.0/24`, một `policy-statement TO-B` có term gồm `from prefix-list OUR-NET` và `then accept`, rồi `set protocols bgp group PROVIDER-B export TO-B`.'),
      done: announced,
      move: (lab) => lab.configure('r2', ['set policy-options prefix-list OUR-NET 203.0.113.0/24', 'set policy-options policy-statement TO-B term ours from prefix-list OUR-NET', 'set policy-options policy-statement TO-B term ours then accept', 'set policy-options policy-statement TO-B term rest then reject', 'set protocols bgp group PROVIDER-B export TO-B', 'show | compare']),
    },
    {
      id: 'either',
      text: L('Either line may fail, and the shop still reaches everybody and is reached by everybody.', 'Một trong hai đường hỏng thì cửa hàng vẫn tới được mọi nơi, và mọi nơi vẫn tới được cửa hàng.'),
      hint: L('Pull the cable to A and ask R1 for `show ip bgp`: routes from R2 are there but not valid, because R1 does not know the way to `198.18.2.1`. Each router has to put itself in as the next hop towards the other: `neighbor 203.0.113.3 next-hop-self` on R1, and on R2 a policy with `then next-hop self`, exported to the group `INSIDE`.', 'Rút cáp tới A rồi xem `show ip bgp` trên R1: route từ R2 có đó nhưng không hợp lệ, vì R1 không biết đường tới `198.18.2.1`. Mỗi router phải tự đặt mình làm next hop cho router kia: `neighbor 203.0.113.3 next-hop-self` trên R1, còn trên R2 là một policy có `then next-hop self`, export cho group `INSIDE`.'),
      done: (lab) => lab.allWell({ cut: ['r1--ispa'] }) && lab.allWell({ cut: ['r2--ispb'] }),
      move: (lab) => {
        lab.configure('r1', ['router bgp 64500', 'neighbor 203.0.113.3 next-hop-self']);
        lab.configure('r2', ['set policy-options policy-statement SELF then next-hop self', 'set protocols bgp group INSIDE export SELF']);
      },
    },
    {
      id: 'leak',
      text: L('We announce our own network and nothing else, even on a day when the two providers lose the line between them.', 'Mình chỉ quảng bá mạng của mình, không gì khác, kể cả vào ngày hai nhà mạng mất đường nối trực tiếp với nhau.'),
      hint: L('Pull the cable between the providers and look at `show ip bgp neighbors 198.18.1.1 advertised-routes` on R1. If `192.0.2.0/24` is in it, the traffic of a whole provider will come through your office. `ip prefix-list OUR-NET permit 203.0.113.0/24`, a `route-map TO-A permit 10` that matches it, and `neighbor 198.18.1.1 route-map TO-A out`.', 'Rút cáp giữa hai nhà mạng rồi xem `show ip bgp neighbors 198.18.1.1 advertised-routes` trên R1. Nếu có `192.0.2.0/24` trong đó, lưu lượng của cả một nhà mạng sẽ chạy qua văn phòng bạn. Gõ `ip prefix-list OUR-NET permit 203.0.113.0/24`, một `route-map TO-A permit 10` khớp với nó, và `neighbor 198.18.1.1 route-map TO-A out`.'),
      done: (lab) => announced(lab) && lab.allWell({ cut: ['r1--ispa'] }) && [undefined, { cut: ['ispa--ispb'] }].every((what) => !heard(lab, 'ispa', what).includes('foreign') && !heard(lab, 'ispb', what).includes('foreign')),
      move: (lab) => lab.configure('r1', ['ip prefix-list OUR-NET permit 203.0.113.0/24', 'route-map TO-A permit 10', 'match ip address prefix-list OUR-NET', 'router bgp 64500', 'neighbor 198.18.1.1 route-map TO-A out']),
    },
    {
      id: 'prefer',
      text: L('As long as the fibre works, everything leaves by provider A, also what `R2` sends.', 'Chừng nào cáp quang còn chạy, mọi thứ đi ra bằng nhà mạng A, kể cả những gì `R2` gửi.'),
      hint: L('R2 finds its own provider closer to `192.0.2.0/24`. Give everything that comes from A a higher `local-preference`: `route-map FROM-A permit 10`, `set local-preference 200`, and `neighbor 198.18.1.1 route-map FROM-A in`. It is passed on inside the AS, so R2 obeys as well.', 'R2 thấy nhà mạng của nó gần `192.0.2.0/24` hơn. Hãy cho mọi route từ A một `local-preference` cao hơn: `route-map FROM-A permit 10`, `set local-preference 200`, và `neighbor 198.18.1.1 route-map FROM-A in`. Giá trị này được truyền trong nội bộ AS, nên R2 cũng nghe theo.'),
      done: (lab) => ['198.51.100.10', '192.0.2.10'].every((dst) => via(lab, 'r1', dst) === ip('198.18.1.1') && via(lab, 'r2', dst) === ip('203.0.113.2')),
      move: (lab) => lab.configure('r1', ['route-map FROM-A permit 10', 'set local-preference 200', 'router bgp 64500', 'neighbor 198.18.1.1 route-map FROM-A in']),
    },
    {
      id: 'night',
      text: L('Both routers keep it through a power cut.', 'Cả hai router vẫn giữ nguyên sau khi mất điện.'),
      hint: L('`write memory` on R1. R2 saved with the commit.', '`write memory` trên R1. R2 đã lưu khi commit.'),
      done: (lab) => allSaved(lab, 'r1', 'r2') && lab.allWell({ reboot: true, cut: ['r1--ispa'] }),
      move: (lab) => lab.save('r1'),
    },
  ],
});

// --- The branch tunnel ---------------------------------------------------------------------------------------------------

export const branchTunnel = consoleJob({
  id: 'the-branch-tunnel',
  scored: true,
  mode: 'state',
  first: 'hq',
  brief: L(
    'Headquarters has a FortiGate, the new branch a MikroTik, and between them is the internet. Two people configured the tunnel, one at each end, over the phone. Both say their side is right. `10.1.10.0/24` and `10.2.0.0/24` have to reach each other through it. Find out how far the two get, and what they disagree on next.',
    'Trụ sở có FortiGate, chi nhánh mới có MikroTik, giữa hai bên là internet. Hai người cấu hình tunnel, mỗi người một đầu, qua điện thoại. Ai cũng nói bên mình đúng. `10.1.10.0/24` và `10.2.0.0/24` phải tới được nhau qua tunnel. Hãy tìm xem hai bên đi được tới đâu, và bất đồng tiếp theo là gì.',
  ),
  debrief: L(
    'IPsec fails in an order, and each stage has its own list to compare. Phase 1: version, encryption, hash, Diffie-Hellman group, key. Phase 2: the networks as a mirror image, encryption, hash, PFS group. After that the tunnel is up and still nothing goes through, because it needs a route on one side, policies in both directions, and no NAT on what goes in.',
    'IPsec hỏng theo thứ tự, và mỗi giai đoạn có danh sách riêng để so. Phase 1: phiên bản, mã hoá, hash, nhóm Diffie-Hellman, khoá. Phase 2: hai mạng phải là ảnh soi gương của nhau, mã hoá, hash, nhóm PFS. Qua được hết thì tunnel lên mà vẫn chưa có gì đi qua, vì còn cần route ở một đầu, policy cho cả hai chiều, và không được NAT những gì đi vào tunnel.',
  ),
  plan: {
    devices: [
      {
        id: 'hq',
        model: 'fg100f',
        at: [0.2, 1],
        boot: [
          'config system global', 'set hostname HQ-FW', 'end',
          'config system interface', 'edit port1', 'set ip 10.1.10.1 255.255.255.0', 'set allowaccess ping https ssh', 'next', 'edit wan1', 'set ip 203.0.113.2 255.255.255.252', 'set allowaccess ping', 'end',
          'config firewall address', 'edit HQ-LAN', 'set subnet 10.1.10.0 255.255.255.0', 'next', 'edit BRANCH-LAN', 'set subnet 10.2.0.0 255.255.255.0', 'end',
          'config vpn ipsec phase1-interface', 'edit TO-BRANCH', 'set interface wan1', 'set ike-version 2', 'set proposal aes256-sha256', 'set dhgrp 14', 'set remote-gw 203.0.113.6', 'set psksecret Tre-Xanh-Viet-Nam', 'end',
          'config vpn ipsec phase2-interface', 'edit TO-BRANCH-P2', 'set phase1name TO-BRANCH', 'set proposal aes256-sha256', 'set pfs enable', 'set dhgrp 14', 'set src-subnet 10.1.10.0 255.255.255.0', 'set dst-subnet 10.2.0.0 255.255.255.0', 'end',
          'config router static', 'edit 1', 'set gateway 203.0.113.1', 'set device wan1', 'end',
          'config firewall policy',
          'edit 1', 'set name internet', 'set srcintf port1', 'set dstintf wan1', 'set action accept', 'set srcaddr HQ-LAN', 'set dstaddr all', 'set schedule always', 'set service ALL', 'set nat enable', 'next',
          'edit 2', 'set name hq-to-branch', 'set srcintf port1', 'set dstintf TO-BRANCH', 'set action accept', 'set srcaddr HQ-LAN', 'set dstaddr BRANCH-LAN', 'set schedule always', 'set service ALL', 'end',
        ],
      },
      provider('isp', [1.3, 0], 'INTERNET', ...port(ge(0), 'ip address 203.0.113.1 255.255.255.252', 'no shutdown'), ...port(ge(1), 'ip address 203.0.113.5 255.255.255.252', 'no shutdown'), ...port(ge(2), 'ip address 198.51.100.1 255.255.255.0', 'no shutdown')),
      {
        id: 'branch',
        model: 'rb5009',
        at: [2.4, 1],
        boot: [
          '/system identity set name=BRANCH', '/interface bridge add name=bridge', ...[2, 3].map((at) => `/interface bridge port add bridge=bridge interface=ether${at}`),
          '/ip address add address=10.2.0.1/24 interface=bridge', '/ip address add address=203.0.113.6/30 interface=ether1', '/ip route add gateway=203.0.113.5',
          '/ip ipsec profile add name=hq hash-algorithm=sha256 enc-algorithm=aes-256 dh-group=modp1024',
          '/ip ipsec peer add name=hq address=203.0.113.2/32 exchange-mode=ike2 profile=hq',
          '/ip ipsec identity add peer=hq secret=Tre-Xanh-Viet-Nam',
          '/ip ipsec proposal add name=hq auth-algorithms=sha256 enc-algorithms=aes-256-cbc pfs-group=modp1024',
          '/ip ipsec policy add peer=hq tunnel=yes src-address=10.2.0.0/24 dst-address=10.1.0.0/16 proposal=hq',
          '/ip firewall filter add chain=input action=accept connection-state=established,related', '/ip firewall filter add chain=input action=accept protocol=udp dst-port=500,4500 comment="IKE"', '/ip firewall filter add chain=input action=accept protocol=ipsec-esp', '/ip firewall filter add chain=input action=drop in-interface=ether1 ipsec-policy=in,none',
          '/ip firewall nat add chain=srcnat out-interface=ether1 action=masquerade',
        ],
      },
      { id: 'sw1', model: 'c9200', at: [0.2, 2], locked: plainSwitch },
    ],
    hosts: [
      { id: 'hqpc', name: 'HQ-PC', at: [-0.35, 3], address: '10.1.10.50/24 via 10.1.10.1' },
      { id: 'files', name: 'HQ-FILES', at: [0.75, 3], address: '10.1.10.10/24 via 10.1.10.1', kind: 'server', services: [{ proto: 'tcp', port: 445 }] },
      { id: 'brpc', name: 'BRANCH-PC', at: [1.85, 2], address: '10.2.0.50/24 via 10.2.0.1' },
      { id: 'till', name: 'TILL', at: [2.95, 2], address: '10.2.0.60/24 via 10.2.0.1', services: [{ proto: 'tcp', port: 9100 }] },
      website([2.6, 0]),
    ],
    links: [[`hq:wan1`, `isp:${ge(0)}`], [`branch:ether1`, `isp:${ge(1)}`], [`isp:${ge(2)}`, 'web'], ['hq:port1', `sw1:${gi(1)}`], [`sw1:${gi(2)}`, 'hqpc'], [`sw1:${gi(3)}`, 'files'], ['branch:ether2', 'brpc'], ['branch:ether3', 'till']],
    checks: [
      { id: 'hq-web', label: L('Headquarters opens websites', 'Trụ sở mở được website'), from: 'hqpc', to: 'web', port: 443, watch: true },
      { id: 'br-web', label: L('The branch opens websites', 'Chi nhánh mở được website'), from: 'brpc', to: 'web', port: 443, watch: true },
      { id: 'br-files', label: L('The branch opens files at headquarters', 'Chi nhánh mở được file ở trụ sở'), from: 'brpc', to: 'files', port: 445 },
      { id: 'hq-till', label: L('Headquarters reaches the till at the branch', 'Trụ sở tới được máy tính tiền ở chi nhánh'), from: 'hqpc', to: 'till', port: 9100 },
    ],
  },
  objectives: [
    {
      id: 'phase1',
      text: L('Phase 1: the two ends recognise each other.', 'Phase 1: hai đầu nhận ra nhau.'),
      hint: L('Let both sides complain: `diagnose debug application ike -1` and `diagnose debug enable` on the FortiGate, `/log print` on the MikroTik. No proposal in common. FortiGate says group 14, and MikroTik calls that one `modp2048`: `/ip ipsec profile set hq dh-group=modp2048`.', 'Hãy để cả hai bên lên tiếng: `diagnose debug application ike -1` và `diagnose debug enable` trên FortiGate, `/log print` trên MikroTik. Không có proposal chung. FortiGate nói nhóm 14, còn MikroTik gọi nhóm đó là `modp2048`: `/ip ipsec profile set hq dh-group=modp2048`.'),
      done: (lab) => lab.state().tunnelOf('hq', 'TO-BRANCH')?.met === true && lab.state().tunnelOf('branch', 'hq')?.met === true,
      move: (lab) => lab.configure('branch', ['/ip ipsec profile set hq dh-group=modp2048']),
    },
    {
      id: 'phase2',
      text: L('Phase 2: they agree on which networks go through, and how.', 'Phase 2: hai bên thống nhất mạng nào đi qua, và đi thế nào.'),
      hint: L('The networks have to be mirror images: `dst-subnet` of one is `src-address` of the other. The MikroTik promises `10.1.0.0/16`, the FortiGate only offers `10.1.10.0/24`. After that comes the PFS group in `/ip ipsec proposal`, the same story as in phase 1.', 'Hai mạng phải là ảnh soi gương: `dst-subnet` bên này là `src-address` bên kia. MikroTik khai `10.1.0.0/16`, còn FortiGate chỉ đưa ra `10.1.10.0/24`. Sau đó tới nhóm PFS trong `/ip ipsec proposal`, câu chuyện y như ở phase 1.'),
      done: (lab) => lab.state().tunnelOf('hq', 'TO-BRANCH')?.up === true && lab.state().tunnelOf('branch', 'hq')?.up === true,
      move: (lab) => lab.configure('branch', ['/ip ipsec policy set 0 dst-address=10.1.10.0/24', '/ip ipsec proposal set hq pfs-group=modp2048']),
    },
    {
      id: 'hq-branch',
      text: L('Headquarters reaches the till at the branch.', 'Trụ sở tới được máy tính tiền ở chi nhánh.'),
      hint: L('The FortiGate treats a tunnel like an interface, so it needs a route: `config router static`, `edit 2`, `set dst 10.2.0.0/24`, `set device TO-BRANCH`. Look at `get router info routing-table all` before and after.', 'FortiGate coi tunnel như một interface, nên cần có route: `config router static`, `edit 2`, `set dst 10.2.0.0/24`, `set device TO-BRANCH`. Xem `get router info routing-table all` trước và sau.'),
      done: (lab) => lab.reaches('hqpc', 'till', undefined, { port: 9100 }),
      move: (lab) => lab.configure('hq', ['config router static', 'edit 2', 'set dst 10.2.0.0 255.255.255.0', 'set device TO-BRANCH', 'end']),
    },
    {
      id: 'branch-hq',
      text: L('The branch opens the file server at headquarters.', 'Chi nhánh mở được máy chủ file ở trụ sở.'),
      hint: L('Two things stand in the way. The MikroTik translates before it encrypts, so the packet no longer fits the tunnel: put an exception first, `/ip firewall nat add chain=srcnat action=accept src-address=10.2.0.0/24 dst-address=10.1.10.0/24 place-before=0`. And the FortiGate has a policy from headquarters to the branch, but none the other way round.', 'Có hai thứ cản đường. MikroTik đổi địa chỉ trước khi mã hoá, nên gói tin không còn khớp với tunnel: hãy đặt một ngoại lệ lên đầu, `/ip firewall nat add chain=srcnat action=accept src-address=10.2.0.0/24 dst-address=10.1.10.0/24 place-before=0`. Còn FortiGate có policy từ trụ sở tới chi nhánh, nhưng chưa có chiều ngược lại.'),
      done: (lab) => lab.reaches('brpc', 'files', undefined, { port: 445 }),
      move: (lab) => {
        lab.configure('branch', ['/ip firewall nat add chain=srcnat action=accept src-address=10.2.0.0/24 dst-address=10.1.10.0/24 place-before=0']);
        lab.configure('hq', ['config firewall policy', 'edit 3', 'set name branch-to-hq', 'set srcintf TO-BRANCH', 'set dstintf port1', 'set action accept', 'set srcaddr BRANCH-LAN', 'set dstaddr HQ-LAN', 'set schedule always', 'set service ALL', 'end']);
      },
    },
    {
      id: 'internet',
      text: L('Both sides still open websites, directly and not through the tunnel.', 'Cả hai bên vẫn mở được website, đi thẳng chứ không qua tunnel.'),
      hint: L('If that broke, somebody switched off the masquerading instead of making an exception.', 'Nếu chỗ này hỏng, tức là có ai đã tắt hẳn masquerade thay vì đặt một ngoại lệ.'),
      done: (lab) => lab.allWell(undefined, ['hq-web', 'br-web']),
      move: () => {},
    },
  ],
});
