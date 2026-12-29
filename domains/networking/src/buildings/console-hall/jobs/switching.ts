import { L } from '@techverse/i18n';
import type { Lab } from '../lab/lab';
import { portKey } from '../net/fabric';
import { allSaved, consoleJob, ge, gi, port } from './types';

/** Three incidents between switches that do not agree about what is normal. */

const master = (lab: Lab, id: string, group: number): boolean => lab.state().gateways.get(id)?.some((entry) => entry.shared.group === group && entry.role === 'master') === true;
const lease = (lab: Lab, host: string, third: number): boolean => ((lab.state().addressOf(host)?.ip ?? 0) >>> 8) % 256 === third && lab.state().addressOf(host)?.server !== undefined;

// --- The borrowed switch -----------------------------------------------------------------------------------------

export const borrowedSwitch = consoleJob({
  id: 'the-borrowed-switch',
  scored: true,
  mode: 'state',
  first: 'floor2',
  brief: L(
    'The switch on floor 2 died last night. The only spare in the building was a Huawei, so a colleague put it in, copied what they remembered from the old Cisco, and went home. This morning nobody on floor 2 has a network. The core `CORE` is a Cisco that has not been touched, and floor 1 works. Two cables run between the floors, as a bundle. VLAN 10 is staff, 20 is phones, and 99 is management, which travels without a tag on that bundle.',
    'Đêm qua switch tầng 2 chết. Cả toà nhà chỉ còn một con Huawei dự phòng, nên một đồng nghiệp lắp tạm vào, cấu hình lại theo trí nhớ từ con Cisco cũ, rồi về. Sáng nay cả tầng 2 không ai có mạng. Switch lõi `CORE` là Cisco, chưa ai đụng vào, và tầng 1 vẫn chạy. Giữa hai tầng có hai sợi cáp gộp thành một bó. VLAN 10 là nhân viên, 20 là điện thoại, 99 là quản trị, và VLAN này đi trên bó cáp mà không gắn tag.',
  ),
  debrief: L(
    'Five differences, none of them a mistake of the cable. A Huawei bundle is static until you say `mode lacp`, while the Cisco side waits for LACP. A Huawei trunk carries VLAN 1 and nothing else. `native vlan` is called `pvid`. A VLAN that was never created goes nowhere. And what was typed at midnight had never been saved.',
    'Năm khác biệt, không cái nào do sợi cáp. Bó cổng của Huawei là tĩnh cho tới khi bạn gõ `mode lacp`, trong khi phía Cisco chờ LACP. Trunk của Huawei chỉ chở VLAN 1, không gì khác. `native vlan` ở đây gọi là `pvid`. VLAN chưa tạo thì không đi đâu được. Và những gì gõ lúc nửa đêm chưa từng được lưu.',
  ),
  plan: {
    devices: [
      {
        id: 'core',
        model: 'c9300',
        at: [1.2, 0],
        boot: [
          'hostname CORE', 'ip routing', 'lldp run', 'vlan 10', 'name STAFF', 'vlan 20', 'name PHONES', 'vlan 30', 'name SERVERS', 'vlan 99', 'name MGMT',
          ...[10, 20, 30, 99].flatMap((vlan) => port(`Vlan${vlan}`, `ip address 10.0.${vlan}.1 255.255.255.0`, 'no shutdown')),
          'ip dhcp excluded-address 10.0.10.1 10.0.10.50', 'ip dhcp excluded-address 10.0.20.1 10.0.20.50',
          ...[['STAFF', 10], ['PHONES', 20]].flatMap(([name, vlan]) => [`ip dhcp pool ${name}`, `network 10.0.${vlan}.0 255.255.255.0`, `default-router 10.0.${vlan}.1`]),
          ...port(gi(1), 'switchport mode access', 'switchport access vlan 10'),
          ...port(gi(2), 'switchport mode access', 'switchport access vlan 99'),
          ...port(gi(10), 'switchport mode access', 'switchport access vlan 30'),
          ...port(gi(11), 'switchport mode access', 'switchport access vlan 30'),
          ...[23, 24].flatMap((at) => port(gi(at), 'description TO-FLOOR2', 'switchport mode trunk', 'switchport trunk native vlan 99', 'switchport trunk allowed vlan 10,20,99', 'channel-group 1 mode active')),
          ...port('Port-channel1', 'description TO-FLOOR2', 'switchport mode trunk', 'switchport trunk native vlan 99', 'switchport trunk allowed vlan 10,20,99'),
        ],
      },
      {
        id: 'floor2',
        model: 's5735',
        at: [1.2, 1.1],
        boot: ['sysname FLOOR2', 'lldp enable'],
        later: [
          'vlan batch 10 99',
          ...port('Eth-Trunk1', 'description TO-CORE', 'port link-type trunk'),
          ...port(ge(23), 'eth-trunk 1'),
          ...port(ge(24), 'eth-trunk 1'),
          ...port(ge(1), 'description DESKS', 'port link-type access', 'port default vlan 10'),
          ...port(ge(2), 'description PHONES', 'port link-type access'),
          ...port('Vlanif99', 'ip address 10.0.99.12 24'),
          'ip route-static 0.0.0.0 0 10.0.99.1',
        ],
      },
    ],
    hosts: [
      { id: 'desk1', name: 'FLOOR1-PC', at: [0, 0.2], address: 'dhcp' },
      { id: 'admin', name: 'ADMIN-PC', at: [0.2, 1], address: '10.0.99.50/24 via 10.0.99.1' },
      { id: 'files', name: 'FILES', at: [2.5, -0.3], address: '10.0.30.10/24 via 10.0.30.1', kind: 'server', services: [{ proto: 'tcp', port: 445 }] },
      { id: 'pbx', name: 'PBX', at: [2.6, 0.6], address: '10.0.30.20/24 via 10.0.30.1', kind: 'server', services: [{ proto: 'udp', port: 5060 }] },
      { id: 'desk2', name: 'FLOOR2-PC', at: [0.7, 2.2], address: 'dhcp' },
      { id: 'phone2', name: 'FLOOR2-PHONE', at: [1.8, 2.2], address: 'dhcp' },
    ],
    links: [[`core:${gi(23)}`, `floor2:${ge(23)}`], [`core:${gi(24)}`, `floor2:${ge(24)}`], [`core:${gi(1)}`, 'desk1'], [`core:${gi(2)}`, 'admin'], [`core:${gi(10)}`, 'files'], [`core:${gi(11)}`, 'pbx'], [`floor2:${ge(1)}`, 'desk2'], [`floor2:${ge(2)}`, 'phone2']],
    checks: [
      { id: 'desk1-files', label: L('Floor 1 opens files', 'Tầng 1 mở được file'), from: 'desk1', to: 'files', port: 445, watch: true },
      { id: 'desk2-files', label: L('Floor 2 opens files', 'Tầng 2 mở được file'), from: 'desk2', to: 'files', port: 445 },
      { id: 'phone2-pbx', label: L('Floor 2 can make calls', 'Tầng 2 gọi điện được'), from: 'phone2', to: 'pbx', proto: 'udp', port: 5060 },
      { id: 'admin-floor2', label: L('Admin reaches the new switch', 'Quản trị viên tới được switch mới'), from: 'admin', to: '10.0.99.12' },
    ],
  },
  objectives: [
    {
      id: 'bundle',
      text: L('Both cables between the floors carry traffic, as one bundle.', 'Cả hai sợi cáp giữa hai tầng đều chở dữ liệu, như một bó.'),
      hint: L('`show etherchannel summary` on CORE: the letter `s` means suspended. `display eth-trunk 1` on FLOOR2 says which mode it works in. VRP only changes the mode of an empty bundle: `undo eth-trunk` on both ports, `mode lacp` in `Eth-Trunk1`, then put the ports back.', '`show etherchannel summary` trên CORE: chữ `s` nghĩa là bị treo (suspended). `display eth-trunk 1` trên FLOOR2 cho biết nó đang chạy ở chế độ nào. VRP chỉ cho đổi chế độ khi bó trống: `undo eth-trunk` trên cả hai cổng, `mode lacp` trong `Eth-Trunk1`, rồi gắn cổng vào lại.'),
      done: (lab) => [23, 24].every((at) => lab.state().fabric.members.get(portKey('core', gi(at))) === 'bundled' && lab.state().fabric.members.get(portKey('floor2', ge(at))) === 'bundled'),
      move: (lab) => lab.configure('floor2', [...port(ge(23), 'undo eth-trunk'), ...port(ge(24), 'undo eth-trunk'), ...port('Eth-Trunk1', 'mode lacp', 'trunkport gigabitethernet 0/0/23 to 0/0/24')]),
    },
    {
      id: 'staff',
      text: L('The PC on floor 2 gets an address in `10.0.10.0/24` and opens the file server.', 'PC ở tầng 2 nhận địa chỉ trong `10.0.10.0/24` và mở được máy chủ file.'),
      hint: L('The bundle can be up and still carry nothing. `display port vlan` on FLOOR2 lists the VLANs of every trunk. On a Cisco the list starts with everything, on a Huawei with VLAN 1: `port trunk allow-pass vlan 10`.', 'Bó cáp có thể đã lên mà vẫn không chở gì. `display port vlan` trên FLOOR2 liệt kê các VLAN của từng trunk. Trên Cisco danh sách này ban đầu có tất cả, trên Huawei chỉ có VLAN 1: `port trunk allow-pass vlan 10`.'),
      done: (lab) => lease(lab, 'desk2', 10) && lab.reaches('desk2', 'files', undefined, { port: 445 }),
      move: (lab) => lab.configure('floor2', port('Eth-Trunk1', 'port trunk allow-pass vlan 10')),
    },
    {
      id: 'phone',
      text: L('The phone on floor 2, port `GE0/0/2`, gets an address in `10.0.20.0/24` and reaches the call server.', 'Điện thoại ở tầng 2, cổng `GE0/0/2`, nhận địa chỉ trong `10.0.20.0/24` và tới được máy chủ thoại.'),
      hint: L('`display vlan`: is there a VLAN 20 at all? It has to exist, the port has to be in it, and the trunk has to let it through. Three places, one VLAN.', '`display vlan`: đã có VLAN 20 chưa? VLAN phải tồn tại, cổng phải nằm trong nó, và trunk phải cho nó đi qua. Ba chỗ cho một VLAN.'),
      done: (lab) => lease(lab, 'phone2', 20) && lab.reaches('phone2', 'pbx', undefined, { proto: 'udp', port: 5060 }),
      move: (lab) => lab.configure('floor2', ['vlan batch 20', ...port(ge(2), 'port default vlan 20'), ...port('Eth-Trunk1', 'port trunk allow-pass vlan 20')]),
    },
    {
      id: 'mgmt',
      text: L('The admin PC reaches the new switch at `10.0.99.12`.', 'Máy quản trị tới được switch mới ở `10.0.99.12`.'),
      hint: L('CORE sends VLAN 99 without a tag, because it is the native VLAN there. FLOOR2 puts frames without a tag into its own `pvid`, and that is VLAN 1. `port trunk pvid vlan 99`, and allow 99 on the trunk.', 'CORE gửi VLAN 99 không gắn tag, vì ở đó nó là native VLAN. FLOOR2 xếp frame không có tag vào `pvid` của nó, tức VLAN 1. Gõ `port trunk pvid vlan 99`, và cho 99 đi qua trunk.'),
      done: (lab) => lab.reaches('admin', '10.0.99.12'),
      move: (lab) => lab.configure('floor2', port('Eth-Trunk1', 'port trunk pvid vlan 99', 'port trunk allow-pass vlan 99')),
    },
    {
      id: 'cable',
      text: L('One of the two cables may be pulled out, and nobody notices.', 'Rút một trong hai sợi cáp ra mà không ai nhận thấy gì.'),
      hint: L('That is what the bundle is for. You can try it: the cables are listed under the drawing.', 'Bó cáp sinh ra là để làm việc này. Bạn có thể thử: danh sách cáp nằm bên dưới sơ đồ.'),
      done: (lab) => [23, 24].every((at) => lab.allWell({ cut: [`core:${gi(at)}--floor2:${ge(at)}`] })),
      move: () => {},
    },
    {
      id: 'night',
      text: L('The next power cut changes nothing.', 'Lần mất điện tới không làm gì thay đổi.'),
      hint: L('Compare `display saved-configuration` with `display current-configuration` on FLOOR2. Then `save`.', 'So sánh `display saved-configuration` với `display current-configuration` trên FLOOR2. Rồi `save`.'),
      done: (lab) => lab.allWell({ reboot: true }),
      move: (lab) => ['core', 'floor2'].forEach((id) => lab.save(id)),
    },
  ],
});

// --- Who is the gateway? --------------------------------------------------------------------------------------------

export const whoIsTheGateway = consoleJob({
  id: 'who-is-the-gateway',
  scored: true,
  mode: 'state',
  first: 'core1',
  brief: L(
    'The company bought a second core switch so that one may fail. Since it went in, everything is worse. PCs lose the internet at random, and two devices claim to be `10.0.10.1`. `CORE1` is a Cisco with the fast line and should lead. `CORE2` is the new Huawei and should only step in. `ACC1` is an old Juniper access switch that used to be alone here. The edge router is right, and it already knows both ways back.',
    'Công ty mua thêm một switch lõi để lỡ một con hỏng thì vẫn còn con kia. Từ ngày lắp vào, mọi thứ lại tệ hơn. PC mất internet lúc có lúc không, và có hai thiết bị cùng nhận mình là `10.0.10.1`. `CORE1` là Cisco có đường nhanh, phải làm chính. `CORE2` là con Huawei mới, chỉ thay thế khi cần. `ACC1` là switch truy cập Juniper cũ, trước kia chỉ có mình nó ở đây. Router biên đã đúng, và đã biết cả hai đường về.',
  ),
  debrief: L(
    'HSRP is spoken by Cisco only, and VRRP by everybody. Two cores that do not hear each other both think the other one is dead, so both take the address. After that come the finer points: the gateway and the root of Spanning Tree should be the same box, and a gateway that has lost its way out has to step back by itself, or everybody keeps sending packets into a dead end.',
    'HSRP chỉ Cisco nói, còn VRRP thì hãng nào cũng nói được. Hai switch lõi không nghe thấy nhau thì con nào cũng tưởng con kia đã chết, nên cả hai cùng nhận địa chỉ. Sau đó mới tới những điểm tinh hơn: gateway và root của Spanning Tree nên là cùng một thiết bị, và gateway mất đường ra thì phải tự lùi lại, nếu không mọi người cứ gửi gói tin vào ngõ cụt.',
  ),
  plan: {
    devices: [
      { id: 'edge', model: 'isr4331', at: [1, -0.6], locked: L('The edge router is right. Another team looks after it.', 'Router biên đã đúng. Một nhóm khác phụ trách nó.'), boot: ['hostname EDGE', ...port(ge(0), 'ip address 10.0.0.2 255.255.255.252', 'no shutdown'), ...port(ge(1), 'ip address 10.0.0.6 255.255.255.252', 'no shutdown'), ...port(ge(2), 'ip address 198.51.100.1 255.255.255.0', 'no shutdown'), 'ip route 10.0.0.0 255.255.0.0 10.0.0.1', 'ip route 10.0.0.0 255.255.0.0 10.0.0.5 10'] },
      {
        id: 'core1',
        model: 'c9300',
        at: [0.2, 0.5],
        boot: [
          'hostname CORE1', 'ip routing', 'lldp run', 'spanning-tree mode rapid-pvst', 'vlan 10', 'name STAFF', 'vlan 20', 'name LAB',
          ...[1, 23].flatMap((at) => port(gi(at), 'switchport mode trunk', 'switchport trunk allowed vlan 10,20')),
          ...port(gi(24), 'description TO-EDGE', 'no switchport', 'ip address 10.0.0.1 255.255.255.252'),
          ...[10, 20].flatMap((vlan) => port(`Vlan${vlan}`, `ip address 10.0.${vlan}.2 255.255.255.0`, 'no shutdown', `standby ${vlan} ip 10.0.${vlan}.1`, `standby ${vlan} priority 120`, `standby ${vlan} preempt`)),
          'ip route 0.0.0.0 0.0.0.0 10.0.0.2',
        ],
      },
      {
        id: 'core2',
        model: 's5735',
        at: [1.8, 0.5],
        boot: [
          'sysname CORE2', 'lldp enable', 'stp mode rstp', 'vlan batch 10 20 101',
          ...[1, 23].flatMap((at) => port(ge(at), 'port link-type trunk', 'port trunk allow-pass vlan 10 20', 'undo port trunk allow-pass vlan 1')),
          ...port(ge(24), 'description TO-EDGE', 'port link-type access', 'port default vlan 101'),
          ...port('Vlanif101', 'ip address 10.0.0.5 30'),
          ...[10, 20].flatMap((vlan) => port(`Vlanif${vlan}`, `ip address 10.0.${vlan}.3 24`, `vrrp vrid ${vlan} virtual-ip 10.0.${vlan}.1`)),
          'ip route-static 0.0.0.0 0 10.0.0.6',
        ],
      },
      { id: 'acc1', model: 'ex2300', at: [1, 1.5], boot: ['set system host-name ACC1', 'set protocols lldp interface all', 'set protocols rstp bridge-priority 4k', 'set vlans STAFF vlan-id 10', 'set vlans LAB vlan-id 20', 'set interfaces ge-0/0/1 unit 0 family ethernet-switching vlan members STAFF', 'set interfaces ge-0/0/2 unit 0 family ethernet-switching vlan members LAB', ...[22, 23].flatMap((at) => [`set interfaces ge-0/0/${at} unit 0 family ethernet-switching interface-mode trunk`, `set interfaces ge-0/0/${at} unit 0 family ethernet-switching vlan members [ STAFF LAB ]`])] },
    ],
    hosts: [
      { id: 'staff', name: 'STAFF-PC', at: [0.3, 2.5], address: '10.0.10.21/24 via 10.0.10.1' },
      { id: 'labpc', name: 'LAB-PC', at: [1.7, 2.5], address: '10.0.20.21/24 via 10.0.20.1' },
      { id: 'web', name: 'WEBSITE', at: [2.4, -0.6], address: '198.51.100.10/24 via 198.51.100.1', kind: 'cloud', services: [{ proto: 'tcp', port: 443 }] },
    ],
    links: [
      [`core1:${gi(24)}`, `edge:${ge(0)}`],
      [`core2:${ge(24)}`, `edge:${ge(1)}`],
      [`edge:${ge(2)}`, 'web'],
      [`core1:${gi(23)}`, `core2:${ge(23)}`],
      [`core1:${gi(1)}`, 'acc1:ge-0/0/22'],
      [`core2:${ge(1)}`, 'acc1:ge-0/0/23'],
      ['acc1:ge-0/0/1', 'staff'],
      ['acc1:ge-0/0/2', 'labpc'],
    ],
    checks: [
      { id: 'staff-web', label: L('Staff open a website', 'Nhân viên mở được website'), from: 'staff', to: 'web', port: 443 },
      { id: 'lab-web', label: L('The lab opens a website', 'Phòng lab mở được website'), from: 'labpc', to: 'web', port: 443 },
      { id: 'staff-lab', label: L('Staff reach the lab', 'Nhân viên tới được phòng lab'), from: 'staff', to: 'labpc' },
    ],
  },
  objectives: [
    {
      id: 'one',
      text: L('There is exactly one `10.0.10.1` and one `10.0.20.1`, and both VLANs open the website.', 'Chỉ có đúng một `10.0.10.1` và một `10.0.20.1`, và cả hai VLAN đều mở được website.'),
      hint: L('Ask both cores who they think is in charge: `show standby brief` on CORE1, `display vrrp brief` on CORE2. Two protocols, two winners. CORE1 can speak VRRP as well: `no standby 10`, then `vrrp 10 ip 10.0.10.1` and `vrrp 10 priority 120`. The same for 20.', 'Hỏi cả hai xem ai đang làm chủ: `show standby brief` trên CORE1, `display vrrp brief` trên CORE2. Hai giao thức, hai người thắng. CORE1 cũng nói được VRRP: `no standby 10`, rồi `vrrp 10 ip 10.0.10.1` và `vrrp 10 priority 120`. Làm tương tự cho 20.'),
      done: (lab) => lab.allWell(),
      move: (lab) => lab.configure('core1', [10, 20].flatMap((vlan) => port(`Vlan${vlan}`, `no standby ${vlan}`, `vrrp ${vlan} ip 10.0.${vlan}.1`, `vrrp ${vlan} priority 120`))),
    },
    {
      id: 'short',
      text: L('Traffic takes the short way: `CORE1` holds both gateways and is the root of Spanning Tree as well.', 'Dữ liệu đi đường ngắn: `CORE1` giữ cả hai gateway, và cũng là root của Spanning Tree.'),
      hint: L('`show spanning-tree` names the root, and it is the access switch: somebody gave it `bridge-priority 4k` years ago. Take that away on ACC1. Mind the arithmetic on a Cisco: PVST adds the VLAN number to the priority, so 4096 becomes 4097 and loses against a plain 4096. Other brands listen to the tree of VLAN 1, so set that one too: `spanning-tree vlan 1,10,20 priority 4096`.', '`show spanning-tree` cho biết root là ai, và đó là switch truy cập: nhiều năm trước có người đặt cho nó `bridge-priority 4k`. Hãy bỏ dòng đó trên ACC1. Để ý phép tính trên Cisco: PVST cộng số VLAN vào priority, nên 4096 thành 4097 và thua một con 4096 bình thường. Các hãng khác nghe cây của VLAN 1, nên đặt cả VLAN đó: `spanning-tree vlan 1,10,20 priority 4096`.'),
      done: (lab) => lab.state().fabric.tree.root === 'core1' && master(lab, 'core1', 10) && master(lab, 'core1', 20) && lab.allWell(),
      move: (lab) => {
        lab.configure('acc1', ['delete protocols rstp bridge-priority']);
        lab.configure('core1', ['spanning-tree vlan 1,10,20 priority 4096']);
      },
    },
    {
      id: 'dies',
      text: L('Either core may die, and both VLANs still open the website.', 'Một trong hai switch lõi chết thì cả hai VLAN vẫn mở được website.'),
      hint: L('Switch a core off under the drawing and look at the checks. Each core needs its own way out and has to be a member of both VRRP groups.', 'Tắt thử một switch lõi ở bên dưới sơ đồ rồi xem các mục kiểm tra. Mỗi con lõi cần có đường ra riêng và phải là thành viên của cả hai nhóm VRRP.'),
      // With one core off there is no quarrel either, so it has to be well with both of them first.
      done: (lab) => lab.allWell() && lab.allWell({ off: ['core1'] }) && lab.allWell({ off: ['core2'] }),
      move: () => {},
    },
    {
      id: 'uplink',
      text: L('`CORE1` loses only its cable to the edge, and both VLANs still open the website.', '`CORE1` chỉ mất sợi cáp lên router biên, và cả hai VLAN vẫn mở được website.'),
      hint: L('A gateway that lives but has no way out is worse than a dead one. Let it watch its own uplink: `track 1 interface gi1/0/24 line-protocol`, and in both VLANs `vrrp 10 track 1 decrement 30`. 120 minus 30 is less than the 100 of CORE2.', 'Một gateway còn sống nhưng không có đường ra còn tệ hơn một gateway đã chết. Hãy để nó tự canh đường lên của mình: `track 1 interface gi1/0/24 line-protocol`, và trong cả hai VLAN gõ `vrrp 10 track 1 decrement 30`. 120 trừ 30 thì nhỏ hơn 100 của CORE2.'),
      done: (lab) => lab.allWell({ cut: ['core1--edge'] }),
      move: (lab) => lab.configure('core1', ['track 1 interface gi1/0/24 line-protocol', ...[10, 20].flatMap((vlan) => port(`Vlan${vlan}`, `vrrp ${vlan} track 1 decrement 30`))]),
    },
    {
      id: 'night',
      text: L('After a power cut all of that is still true.', 'Sau khi mất điện, tất cả những điều trên vẫn đúng.'),
      hint: L('`write memory` on the Cisco, `save` on the Huawei if you changed it. The Juniper saved with the commit.', '`write memory` trên Cisco, `save` trên Huawei nếu bạn có sửa nó. Juniper đã lưu ngay khi commit.'),
      done: (lab) => allSaved(lab, 'core1', 'core2', 'acc1') && lab.allWell({ reboot: true }) && lab.allWell({ reboot: true, cut: ['core1--edge'] }),
      move: (lab) => ['core1', 'core2'].forEach((id) => lab.save(id)),
    },
  ],
});

// --- The Friday change --------------------------------------------------------------------------------------------------

export const fridayChange = consoleJob({
  id: 'the-friday-change',
  scored: true,
  mode: 'state',
  first: 'core',
  brief: L(
    'Friday, 16:30. The security company has hung a camera at the back door and wants to leave by five. It is plugged into `ge-0/0/5` of `ACC1`. It needs a VLAN of its own, number 30, all the way through three switches from three brands. The recorder `NVR` is `10.0.40.20` and fetches the picture on port 554. The camera may talk to the recorder and to nobody else. Everybody is still working, so nothing that works now may stop, not even for a moment.',
    'Thứ Sáu, 16:30. Công ty an ninh vừa treo một camera ở cửa sau và muốn về trước năm giờ. Camera cắm vào `ge-0/0/5` của `ACC1`. Nó cần một VLAN riêng, số 30, đi xuyên qua ba switch của ba hãng. Đầu ghi `NVR` ở `10.0.40.20`, lấy hình qua cổng 554. Camera chỉ được nói chuyện với đầu ghi, không với ai khác. Mọi người vẫn đang làm việc, nên thứ gì đang chạy thì không được dừng, dù chỉ một lúc.',
  ),
  debrief: L(
    'One VLAN, and three switches that spell it differently: `allowed vlan add` on Cisco, `allow-pass` on Huawei, a member of the trunk on Juniper. The classic Friday disaster is on the Cisco: without `add` the command replaces the list, and every other VLAN is gone. The second one is the access list: whatever is not permitted is denied, and that includes the DHCP request of the camera.',
    'Một VLAN, ba switch viết theo ba cách: `allowed vlan add` trên Cisco, `allow-pass` trên Huawei, còn trên Juniper là một member của trunk. Tai nạn kinh điển của chiều thứ Sáu nằm ở Cisco: thiếu chữ `add` thì lệnh đó thay luôn cả danh sách, và mọi VLAN khác biến mất. Cái bẫy thứ hai là access list: cái gì không được cho phép thì bị chặn, kể cả yêu cầu DHCP của chính camera.',
  ),
  plan: {
    devices: [
      {
        id: 'core',
        model: 'c9300',
        at: [0.3, 0.3],
        boot: [
          'hostname CORE', 'ip routing', 'lldp run', 'vlan 10', 'name STAFF', 'vlan 20', 'name PHONES', 'vlan 40', 'name SERVERS',
          ...[10, 20, 40].flatMap((vlan) => port(`Vlan${vlan}`, `ip address 10.0.${vlan}.1 255.255.255.0`, 'no shutdown')),
          'ip dhcp excluded-address 10.0.10.1 10.0.10.50', 'ip dhcp excluded-address 10.0.20.1 10.0.20.50',
          ...[['STAFF', 10], ['PHONES', 20]].flatMap(([name, vlan]) => [`ip dhcp pool ${name}`, `network 10.0.${vlan}.0 255.255.255.0`, `default-router 10.0.${vlan}.1`]),
          ...port(gi(1), 'description TO-DIST1', 'switchport mode trunk', 'switchport trunk allowed vlan 10,20'),
          ...[10, 11].flatMap((at) => port(gi(at), 'switchport mode access', 'switchport access vlan 40')),
        ],
      },
      { id: 'dist1', model: 's5735', at: [1.7, 0.3], boot: ['sysname DIST1', 'lldp enable', 'vlan batch 10 20', ...[1, 2].flatMap((at) => port(ge(at), 'port link-type trunk', 'port trunk allow-pass vlan 10 20')), ...port(ge(5), 'port link-type access', 'port default vlan 10')] },
      { id: 'acc1', model: 'ex2300', at: [1.7, 1.3], boot: ['set system host-name ACC1', 'set protocols rstp', 'set protocols lldp interface all', 'set vlans STAFF vlan-id 10', 'set vlans PHONES vlan-id 20', 'set interfaces ge-0/0/0 unit 0 family ethernet-switching vlan members STAFF', 'set interfaces ge-0/0/1 unit 0 family ethernet-switching vlan members PHONES', 'set interfaces ge-0/0/23 description TO-DIST1', 'set interfaces ge-0/0/23 unit 0 family ethernet-switching interface-mode trunk', 'set interfaces ge-0/0/23 unit 0 family ethernet-switching vlan members [ STAFF PHONES ]'] },
    ],
    hosts: [
      { id: 'files', name: 'FILES', at: [-0.9, 0], address: '10.0.40.10/24 via 10.0.40.1', kind: 'server', services: [{ proto: 'tcp', port: 445 }] },
      { id: 'nvr', name: 'NVR', at: [-0.9, 0.7], address: '10.0.40.20/24 via 10.0.40.1', kind: 'server', services: [{ proto: 'tcp', port: 8000 }] },
      { id: 'desk1', name: 'DESK-1', at: [2.9, 0.3], address: 'dhcp' },
      { id: 'desk2', name: 'DESK-2', at: [0.6, 2.3], address: 'dhcp' },
      { id: 'phone', name: 'PHONE', at: [1.7, 2.3], address: 'dhcp' },
      { id: 'camera', name: 'CAMERA', at: [2.8, 2.3], address: 'dhcp', services: [{ proto: 'tcp', port: 554 }] },
    ],
    links: [[`core:${gi(1)}`, `dist1:${ge(1)}`], [`dist1:${ge(2)}`, 'acc1:ge-0/0/23'], [`core:${gi(10)}`, 'files'], [`core:${gi(11)}`, 'nvr'], [`dist1:${ge(5)}`, 'desk1'], ['acc1:ge-0/0/0', 'desk2'], ['acc1:ge-0/0/1', 'phone'], ['acc1:ge-0/0/5', 'camera']],
    checks: [
      { id: 'desk1-files', label: L('Desk 1 opens files', 'Bàn 1 mở được file'), from: 'desk1', to: 'files', port: 445, watch: true },
      { id: 'desk2-files', label: L('Desk 2 opens files', 'Bàn 2 mở được file'), from: 'desk2', to: 'files', port: 445, watch: true },
      { id: 'phone-core', label: L('The phone is online', 'Điện thoại có mạng'), from: 'phone', to: 'files', port: 445, watch: true },
      { id: 'nvr-camera', label: L('The recorder gets the picture', 'Đầu ghi lấy được hình'), from: 'nvr', to: 'camera', port: 554 },
      { id: 'camera-nvr', label: L('The camera reports to the recorder', 'Camera báo được về đầu ghi'), from: 'camera', to: 'nvr', port: 8000 },
      { id: 'camera-files', label: L('The camera cannot open files', 'Camera không mở được file'), from: 'camera', to: 'files', port: 445, blocked: true },
      { id: 'camera-desk', label: L('The camera cannot reach the desks', 'Camera không tới được các bàn'), from: 'camera', to: 'desk1', blocked: true },
    ],
  },
  objectives: [
    {
      id: 'address',
      text: L('The camera gets an address in `10.0.30.0/24` from `CORE`.', 'Camera nhận được địa chỉ trong `10.0.30.0/24` từ `CORE`.'),
      hint: L('Follow the VLAN from the camera to the gateway. ACC1: create it, put `ge-0/0/5` in, add it to the trunk. DIST1: create it, let it through on both trunks. CORE: create it, let it through with `switchport trunk allowed vlan add 30`, and give it `interface vlan 30` and a DHCP pool.', 'Lần theo VLAN từ camera tới gateway. ACC1: tạo VLAN, cho `ge-0/0/5` vào, thêm nó vào trunk. DIST1: tạo VLAN, cho đi qua cả hai trunk. CORE: tạo VLAN, cho đi qua bằng `switchport trunk allowed vlan add 30`, rồi tạo `interface vlan 30` và một pool DHCP.'),
      done: (lab) => lease(lab, 'camera', 30),
      move: (lab) => {
        lab.configure('core', ['vlan 30', 'name CAMERAS', 'ip dhcp excluded-address 10.0.30.1 10.0.30.20', 'ip dhcp pool CAMERAS', 'network 10.0.30.0 255.255.255.0', 'default-router 10.0.30.1', 'interface vlan 30', 'ip address 10.0.30.1 255.255.255.0', 'no shutdown', ...port(gi(1), 'switchport trunk allowed vlan add 30')]);
        lab.configure('dist1', ['vlan batch 30', ...[1, 2].flatMap((at) => port(ge(at), 'port trunk allow-pass vlan 30'))]);
        lab.configure('acc1', ['set vlans CAMERAS vlan-id 30', 'set interfaces ge-0/0/23 unit 0 family ethernet-switching vlan members CAMERAS', 'set interfaces ge-0/0/5 unit 0 family ethernet-switching vlan members CAMERAS', 'show | compare']);
      },
    },
    {
      id: 'record',
      text: L('The recorder gets the picture, and the camera reports to the recorder.', 'Đầu ghi lấy được hình, và camera báo được về đầu ghi.'),
      hint: L('Two directions, two questions. If you already have an access list on `Vlan30`, remember that the answers of the camera pass through it as well.', 'Hai chiều, hai câu hỏi. Nếu bạn đã có access list trên `Vlan30`, nhớ rằng câu trả lời của camera cũng đi qua đó.'),
      done: (lab) => lab.allWell(undefined, ['nvr-camera', 'camera-nvr']),
      move: () => {},
    },
    {
      id: 'nobody',
      text: L('The camera is online and reaches neither the file server nor the desks.', 'Camera có mạng, nhưng không tới được máy chủ file lẫn các bàn làm việc.'),
      hint: L('`ip access-list extended CAMERAS-IN` with `permit udp any eq bootpc any eq bootps` and `permit ip 10.0.30.0 0.0.0.255 host 10.0.40.20`. Then `ip access-group CAMERAS-IN in` on `Vlan30`. Without the first line the camera never gets an address again.', '`ip access-list extended CAMERAS-IN` với `permit udp any eq bootpc any eq bootps` và `permit ip 10.0.30.0 0.0.0.255 host 10.0.40.20`. Rồi `ip access-group CAMERAS-IN in` trên `Vlan30`. Thiếu dòng đầu tiên thì camera sẽ không bao giờ xin được địa chỉ nữa.'),
      done: (lab) => lease(lab, 'camera', 30) && lab.allWell(undefined, ['camera-files', 'camera-desk']),
      move: (lab) => lab.configure('core', ['ip access-list extended CAMERAS-IN', 'permit udp any eq bootpc any eq bootps', 'permit ip 10.0.30.0 0.0.0.255 host 10.0.40.20', 'interface vlan 30', 'ip access-group CAMERAS-IN in']),
    },
    {
      id: 'others',
      text: L('Desks and phones still work.', 'Các bàn làm việc và điện thoại vẫn chạy.'),
      hint: L('If they stopped, look at `show interfaces trunk` on CORE first: is the list of allowed VLANs still 10, 20 and 30?', 'Nếu chúng dừng, hãy xem `show interfaces trunk` trên CORE trước: danh sách VLAN được phép có còn là 10, 20 và 30 không?'),
      done: (lab) => lab.allWell(undefined, ['desk1-files', 'desk2-files', 'phone-core']),
      move: (lab) => lab.configure('core', port(gi(1), 'switchport trunk allowed vlan add 10,20')),
    },
    {
      id: 'night',
      text: L('All of it survives a power cut over the weekend.', 'Cuối tuần có mất điện thì mọi thứ vẫn còn nguyên.'),
      hint: L('Two of the three have to be told: `write memory` and `save`.', 'Hai trong ba máy phải được nhắc: `write memory` và `save`.'),
      done: (lab) => lab.allWell({ reboot: true }),
      move: (lab) => ['core', 'dist1'].forEach((id) => lab.save(id)),
    },
  ],
});
