import { L } from '@techverse/i18n';
import type { Lab } from '../lab/lab';
import { hasVlan } from '../net/model';
import { allSaved, boxOf, consoleJob, ge, gi, ifaceOf, port, provider, website } from './types';

/** The first three labs: five consoles, and the same small office built twice. */

// --- Five consoles, one habit --------------------------------------------------------------------------------

const named = (id: string, name: string, iface: string) => (lab: Lab) => {
  const kept = lab.machines.get(id)?.savedBox();
  return kept?.name === name && kept.ifaces[iface]?.note === 'TO-CORE';
};

export const firstLogin = consoleJob({
  id: 'first-login',
  scored: false,
  mode: 'steps',
  first: 'cisco',
  brief: L(
    'A new job, and a rack with five brands in it. Every one of them needs the same three things: a name, a note on the port that leads to the core, and to still know both after a power cut. Click a device to open its console. A question mark lists what you could type, Tab finishes a word.',
    'Ngày đầu đi làm, trước mặt là một tủ rack có thiết bị của năm hãng. Máy nào cũng cần đúng ba việc: một cái tên, một ghi chú trên cổng nối về lõi, và sau khi mất điện vẫn còn nhớ cả hai. Bấm vào thiết bị để mở console. Gõ dấu hỏi để xem có thể gõ gì, nhấn Tab để hoàn thành từ đang gõ.',
  ),
  debrief: L(
    'Five languages, one habit: look, change, look again, save. Notice who needed to be told to save. Cisco and Huawei run a change at once but forget it without a save. Juniper changes nothing before a commit. MikroTik and Fortinet write everything down as you go, so there a mistake is saved too.',
    'Năm thứ tiếng, một thói quen: xem, sửa, xem lại, lưu. Để ý xem máy nào phải nhắc mới lưu. Cisco và Huawei áp dụng ngay nhưng không lưu thì sẽ quên. Juniper không đổi gì cho đến khi commit. MikroTik và Fortinet ghi lại ngay khi bạn gõ, nên gõ sai thì cái sai cũng được lưu.',
  ),
  plan: {
    devices: [
      { id: 'cisco', model: 'c9200', at: [0, 0] },
      { id: 'huawei', model: 's5735', at: [1.3, 0] },
      { id: 'juniper', model: 'ex2300', at: [2.6, 0] },
      { id: 'mikrotik', model: 'rb5009', at: [0.65, 1] },
      { id: 'fortinet', model: 'fg100f', at: [1.95, 1] },
    ],
    hosts: [],
    links: [
      [`cisco:${gi(24)}`, `huawei:${ge(24)}`],
      ['huawei:GigabitEthernet0/0/23', 'juniper:ge-0/0/23'],
      [`cisco:${gi(23)}`, 'mikrotik:ether1'],
      ['juniper:ge-0/0/22', 'fortinet:port1'],
    ],
    checks: [],
  },
  objectives: [
    {
      id: 'cisco',
      text: L('Cisco: call the switch `SW-CISCO`, describe port `Gi1/0/24` as `TO-CORE`, and save.', 'Cisco: đặt tên switch là `SW-CISCO`, ghi chú cổng `Gi1/0/24` là `TO-CORE`, rồi lưu lại.'),
      hint: L('`enable` first, then `configure terminal`. `hostname SW-CISCO`, `interface gi1/0/24`, `description TO-CORE`, `end`. Saving is a command of its own: `write memory`.', 'Gõ `enable` trước, rồi `configure terminal`. Tiếp theo là `hostname SW-CISCO`, `interface gi1/0/24`, `description TO-CORE`, `end`. Lưu là một lệnh riêng: `write memory`.'),
      done: named('cisco', 'SW-CISCO', gi(24)),
      move: (lab) => {
        lab.configure('cisco', ['hostname SW-CISCO', ...port(gi(24), 'description TO-CORE')]);
        lab.save('cisco');
      },
    },
    {
      id: 'huawei',
      text: L('Huawei: name `SW-HUAWEI`, port `GE0/0/24` described as `TO-CORE`, saved.', 'Huawei: tên `SW-HUAWEI`, cổng `GE0/0/24` ghi chú `TO-CORE`, và đã lưu.'),
      hint: L('`system-view` is their `configure terminal`, `sysname` their `hostname`, and `display` their `show`. Go back with `return`, then `save` and answer `y`.', '`system-view` là `configure terminal` của họ, `sysname` là `hostname`, `display` là `show`. Quay ra bằng `return`, rồi `save` và trả lời `y`.'),
      done: named('huawei', 'SW-HUAWEI', ge(24)),
      move: (lab) => {
        lab.configure('huawei', ['sysname SW-HUAWEI', ...port(ge(24), 'description TO-CORE')]);
        lab.save('huawei');
      },
    },
    {
      id: 'juniper',
      text: L('Juniper: name `SW-JUNIPER`, port `ge-0/0/23` described as `TO-CORE`, committed.', 'Juniper: tên `SW-JUNIPER`, cổng `ge-0/0/23` ghi chú `TO-CORE`, và đã commit.'),
      hint: L('`configure`, then `set system host-name SW-JUNIPER` and `set interfaces ge-0/0/23 description TO-CORE`. Look at `show | compare`: nothing has happened yet. `commit` makes it real and saves it.', 'Gõ `configure`, rồi `set system host-name SW-JUNIPER` và `set interfaces ge-0/0/23 description TO-CORE`. Xem `show | compare`: chưa có gì thay đổi cả. `commit` mới biến nó thành thật, và lưu luôn.'),
      done: named('juniper', 'SW-JUNIPER', 'ge-0/0/23'),
      move: (lab) => lab.configure('juniper', ['set system host-name SW-JUNIPER', 'set interfaces ge-0/0/23 description TO-CORE']),
    },
    {
      id: 'mikrotik',
      text: L('MikroTik: name `RT-MIKROTIK`, and the comment `TO-CORE` on `ether1`.', 'MikroTik: tên `RT-MIKROTIK`, và comment `TO-CORE` trên `ether1`.'),
      hint: L('Everything is a menu: `/system identity set name=RT-MIKROTIK` and `/interface ethernet set ether1 comment=TO-CORE`. `print` shows what is in a menu. There is no save.', 'Mọi thứ đều là menu: `/system identity set name=RT-MIKROTIK` và `/interface ethernet set ether1 comment=TO-CORE`. `print` cho xem trong menu có gì. Không có lệnh lưu.'),
      done: named('mikrotik', 'RT-MIKROTIK', 'ether1'),
      move: (lab) => lab.configure('mikrotik', ['/system identity set name=RT-MIKROTIK', '/interface ethernet set ether1 comment=TO-CORE']),
    },
    {
      id: 'fortinet',
      text: L('Fortinet: hostname `FW-FORTI`, and the alias `TO-CORE` on `port1`.', 'Fortinet: hostname `FW-FORTI`, và alias `TO-CORE` trên `port1`.'),
      hint: L('`config system global`, `set hostname FW-FORTI`, `end`. Then `config system interface`, `edit port1`, `set alias TO-CORE`, `end`. Nothing counts before `next` or `end`.', 'Gõ `config system global`, `set hostname FW-FORTI`, `end`. Rồi `config system interface`, `edit port1`, `set alias TO-CORE`, `end`. Chưa `next` hay `end` thì chưa có gì được ghi nhận.'),
      done: named('fortinet', 'FW-FORTI', 'port1'),
      move: (lab) => lab.configure('fortinet', ['config system global', 'set hostname FW-FORTI', 'end', 'config system interface', 'edit port1', 'set alias TO-CORE', 'end']),
    },
  ],
});

// --- One office on Cisco --------------------------------------------------------------------------------------

const PEOPLE = [
  { id: 'staff', name: 'STAFF-PC', at: [0, 2] as const, address: 'dhcp' },
  { id: 'guest', name: 'GUEST-PC', at: [1, 2] as const, address: 'dhcp' },
];
const REACH = [
  { id: 'staff-web', label: L('Staff open a website', 'Nhân viên mở được website'), from: 'staff', to: 'web', port: 443 },
  { id: 'guest-web', label: L('Guests open a website', 'Khách mở được website'), from: 'guest', to: 'web', port: 443 },
  { id: 'staff-guest', label: L('Staff reach a guest', 'Nhân viên tới được máy khách'), from: 'staff', to: 'guest' },
];
const isp = provider('isp', [2, 0], 'ISP', ...port('GigabitEthernet0/0/0', 'ip address 203.0.113.1 255.255.255.252', 'no shutdown'), ...port('GigabitEthernet0/0/1', 'ip address 198.51.100.1 255.255.255.0', 'no shutdown'));

const online = (lab: Lab) => lab.reaches('staff', 'web', undefined, { port: 443 }) && lab.reaches('guest', 'web', undefined, { port: 443 });
const access = (lab: Lab, id: string, name: string, vlan: number) => hasVlan(boxOf(lab, id).vlans, vlan) && ifaceOf(lab, id, name)?.switching?.untagged === vlan;
const inNet = (lab: Lab, host: string, start: string) => (lab.state().addressOf(host)?.ip ?? 0) >>> 8 === start.split('.').reduce((sum, part) => sum * 256 + Number(part), 0);

export const ciscoFromTheBox = consoleJob({
  id: 'cisco-from-the-box',
  scored: false,
  mode: 'steps',
  first: 'sw1',
  brief: L(
    'A small office with a new Catalyst switch and an ISR router, both straight out of the box. Staff and guests have to be apart, everybody needs an address, and everybody wants the internet. The provider gave you `203.0.113.2/30`, and their side is `203.0.113.1`.',
    'Một văn phòng nhỏ với switch Catalyst và router ISR mới bóc hộp. Nhân viên và khách phải tách riêng, ai cũng cần có địa chỉ, ai cũng muốn vào internet. Nhà mạng cấp cho bạn `203.0.113.2/30`, đầu bên họ là `203.0.113.1`.',
  ),
  debrief: L(
    'That is a whole office: two VLANs on one switch, one cable that carries both, one router that stands in each of them with a sub-interface, gives out addresses and hides everybody behind one public address. The next lab builds exactly the same thing on Huawei.',
    'Vậy là xong cả một văn phòng: hai VLAN trên một switch, một sợi cáp chở cả hai, một router có mặt trong từng VLAN bằng sub-interface, cấp địa chỉ và giấu mọi người sau một địa chỉ công cộng. Lab kế tiếp dựng đúng văn phòng này trên Huawei.',
  ),
  plan: {
    devices: [{ id: 'sw1', model: 'c9200', at: [0.5, 1] }, { id: 'r1', model: 'isr4331', at: [1, 0] }, isp],
    hosts: [...PEOPLE, website([3, 0])],
    links: [
      [`sw1:${gi(1)}`, 'staff'],
      [`sw1:${gi(2)}`, 'guest'],
      [`sw1:${gi(24)}`, 'r1:GigabitEthernet0/0/0'],
      ['r1:GigabitEthernet0/0/1', 'isp:GigabitEthernet0/0/0'],
      ['isp:GigabitEthernet0/0/1', 'web'],
    ],
    checks: REACH,
  },
  objectives: [
    {
      id: 'vlans',
      text: L('On the switch: VLAN 10 for staff on `Gi1/0/1`, VLAN 20 for guests on `Gi1/0/2`.', 'Trên switch: VLAN 10 cho nhân viên ở `Gi1/0/1`, VLAN 20 cho khách ở `Gi1/0/2`.'),
      hint: L('`vlan 10` and `name STAFF` make one. On the port: `switchport mode access` and `switchport access vlan 10`. Check with `show vlan brief`.', '`vlan 10` rồi `name STAFF` là tạo xong một VLAN. Trên cổng: `switchport mode access` và `switchport access vlan 10`. Kiểm tra bằng `show vlan brief`.'),
      done: (lab) => access(lab, 'sw1', gi(1), 10) && access(lab, 'sw1', gi(2), 20),
      move: (lab) => lab.configure('sw1', ['vlan 10', 'name STAFF', 'vlan 20', 'name GUEST', ...port(gi(1), 'switchport mode access', 'switchport access vlan 10', 'spanning-tree portfast'), ...port(gi(2), 'switchport mode access', 'switchport access vlan 20', 'spanning-tree portfast')]),
    },
    {
      id: 'trunk',
      text: L('Port `Gi1/0/24` to the router carries both VLANs with tags.', 'Cổng `Gi1/0/24` lên router chở cả hai VLAN, có gắn tag.'),
      hint: L('`switchport mode trunk` on that port. A Cisco trunk lets every VLAN through until somebody says otherwise. `show interfaces trunk` shows it.', 'Gõ `switchport mode trunk` trên cổng đó. Trunk của Cisco cho mọi VLAN đi qua cho tới khi có ai nói khác. `show interfaces trunk` cho bạn xem.'),
      done: (lab) => {
        const sw = ifaceOf(lab, 'sw1', gi(24))?.switching;
        return sw !== undefined && hasVlan(sw.carries, 10) && hasVlan(sw.carries, 20);
      },
      move: (lab) => lab.configure('sw1', port(gi(24), 'switchport mode trunk')),
    },
    {
      id: 'subs',
      text: L('On the router: `Gi0/0/0` up, with `10.0.10.1/24` in VLAN 10 and `10.0.20.1/24` in VLAN 20.', 'Trên router: bật `Gi0/0/0`, có `10.0.10.1/24` trong VLAN 10 và `10.0.20.1/24` trong VLAN 20.'),
      hint: L('Router ports are shut down in the box: `no shutdown`. Then `interface gi0/0/0.10`, `encapsulation dot1q 10`, `ip address 10.0.10.1 255.255.255.0`, and the same with 20.', 'Cổng router mới bóc hộp đang tắt: gõ `no shutdown`. Rồi `interface gi0/0/0.10`, `encapsulation dot1q 10`, `ip address 10.0.10.1 255.255.255.0`, và làm tương tự với 20.'),
      done: (lab) => ['10.0.10.1', '10.0.20.1'].every((ip) => lab.reaches('r1', ip)),
      move: (lab) => lab.configure('r1', ['hostname R1', ...port('gi0/0/0', 'no shutdown'), ...port('gi0/0/0.10', 'encapsulation dot1q 10', 'ip address 10.0.10.1 255.255.255.0'), ...port('gi0/0/0.20', 'encapsulation dot1q 20', 'ip address 10.0.20.1 255.255.255.0')]),
    },
    {
      id: 'dhcp',
      text: L('The router gives out addresses in both VLANs, but never the ones from `.1` to `.20`.', 'Router cấp địa chỉ trong cả hai VLAN, nhưng không bao giờ cấp các địa chỉ từ `.1` đến `.20`.'),
      hint: L('`ip dhcp excluded-address 10.0.10.1 10.0.10.20` keeps some back. `ip dhcp pool STAFF`, `network 10.0.10.0 255.255.255.0`, `default-router 10.0.10.1`, `dns-server 1.1.1.1`. One pool per VLAN. Ask `ipconfig` on the computers.', '`ip dhcp excluded-address 10.0.10.1 10.0.10.20` để giữ lại vài địa chỉ. Rồi `ip dhcp pool STAFF`, `network 10.0.10.0 255.255.255.0`, `default-router 10.0.10.1`, `dns-server 1.1.1.1`. Mỗi VLAN một pool. Gõ `ipconfig` trên máy tính để kiểm tra.'),
      done: (lab) => inNet(lab, 'staff', '10.0.10') && inNet(lab, 'guest', '10.0.20') && lab.reaches('staff', 'guest') && ((lab.state().addressOf('staff')?.ip ?? 0) & 255) > 20 && ((lab.state().addressOf('guest')?.ip ?? 0) & 255) > 20,
      move: (lab) => lab.configure('r1', ['ip dhcp excluded-address 10.0.10.1 10.0.10.20', 'ip dhcp excluded-address 10.0.20.1 10.0.20.20', 'ip dhcp pool STAFF', 'network 10.0.10.0 255.255.255.0', 'default-router 10.0.10.1', 'dns-server 1.1.1.1', 'ip dhcp pool GUEST', 'network 10.0.20.0 255.255.255.0', 'default-router 10.0.20.1', 'dns-server 1.1.1.1']),
    },
    {
      id: 'wan',
      text: L('`Gi0/0/1` has the address from the provider, and the router reaches `198.51.100.10`.', '`Gi0/0/1` có địa chỉ nhà mạng cấp, và router tới được `198.51.100.10`.'),
      hint: L('`ip address 203.0.113.2 255.255.255.252`, `no shutdown`, and a way for everything unknown: `ip route 0.0.0.0 0.0.0.0 203.0.113.1`. Then `ping 198.51.100.10`.', '`ip address 203.0.113.2 255.255.255.252`, `no shutdown`, và một lối đi cho mọi nơi chưa biết: `ip route 0.0.0.0 0.0.0.0 203.0.113.1`. Rồi `ping 198.51.100.10`.'),
      done: (lab) => lab.reaches('r1', 'web'),
      move: (lab) => lab.configure('r1', [...port('gi0/0/1', 'ip address 203.0.113.2 255.255.255.252', 'no shutdown'), 'ip route 0.0.0.0 0.0.0.0 203.0.113.1']),
    },
    {
      id: 'nat',
      text: L('Staff and guests open the website.', 'Nhân viên và khách đều mở được website.'),
      hint: L('The provider has no way back to `10.0.x.x`, so they have to leave as `203.0.113.2`. An access list says who: `access-list 1 permit 10.0.0.0 0.0.255.255`. `ip nat inside` on both sub-interfaces, `ip nat outside` on `Gi0/0/1`, then `ip nat inside source list 1 interface gi0/0/1 overload`.', 'Nhà mạng không có đường về `10.0.x.x`, nên mọi người phải ra ngoài dưới tên `203.0.113.2`. Access list nói ai được đổi: `access-list 1 permit 10.0.0.0 0.0.255.255`. `ip nat inside` trên cả hai sub-interface, `ip nat outside` trên `Gi0/0/1`, rồi `ip nat inside source list 1 interface gi0/0/1 overload`.'),
      done: online,
      move: (lab) => lab.configure('r1', ['access-list 1 permit 10.0.0.0 0.0.255.255', ...port('gi0/0/0.10', 'ip nat inside'), ...port('gi0/0/0.20', 'ip nat inside'), ...port('gi0/0/1', 'ip nat outside'), 'ip nat inside source list 1 interface gi0/0/1 overload']),
    },
    {
      id: 'save',
      text: L('A power cut tonight changes nothing.', 'Đêm nay có mất điện thì cũng không có gì thay đổi.'),
      hint: L('`write memory` on the switch and on the router. You can test it: switch a device off and on again under the drawing.', 'Gõ `write memory` trên switch và trên router. Bạn có thể thử thật: tắt rồi bật lại một thiết bị ở bên dưới sơ đồ.'),
      done: (lab) => allSaved(lab, 'sw1', 'r1') && online(lab),
      move: (lab) => ['sw1', 'r1'].forEach((id) => lab.save(id)),
    },
  ],
});

// --- The same office on Huawei -----------------------------------------------------------------------------------

export const sameOfficeHuawei = consoleJob({
  id: 'same-office-huawei',
  scored: false,
  mode: 'steps',
  first: 'sw1',
  brief: L(
    'The same office again, on Huawei, and drawn the way larger offices do it: the switch is the gateway of both VLANs, and the router only knows the way out. Between them runs a small network of its own, `10.0.100.0/30`: the router is `.1`, the switch is `.2`.',
    'Vẫn văn phòng đó, nhưng trên Huawei, và theo cách các văn phòng lớn hơn hay làm: switch làm gateway cho cả hai VLAN, còn router chỉ lo đường ra ngoài. Giữa hai máy là một mạng nhỏ riêng, `10.0.100.0/30`: router là `.1`, switch là `.2`.',
  ),
  debrief: L(
    'Same office, other words. `display` for `show`, `undo` for `no`, `Vlanif` for `interface vlan`. Two things are not only other words: the router needs a route back to the networks behind the switch, and NAT is switched on at the port that leads out, with nothing to say about the inside.',
    'Vẫn văn phòng đó, chỉ khác từ. `display` thay cho `show`, `undo` thay cho `no`, `Vlanif` thay cho `interface vlan`. Có hai điều không chỉ là khác từ: router cần đường về các mạng nằm sau switch, và NAT được bật ngay tại cổng đi ra, không cần khai báo gì cho phía trong.',
  ),
  plan: {
    devices: [{ id: 'sw1', model: 's5735', at: [0.5, 1] }, { id: 'r1', model: 'ar651', at: [1, 0] }, isp],
    hosts: [...PEOPLE, website([3, 0])],
    links: [
      [`sw1:${ge(1)}`, 'staff'],
      [`sw1:${ge(2)}`, 'guest'],
      [`sw1:${ge(24)}`, `r1:${ge(0)}`],
      [`r1:${ge(1)}`, 'isp:GigabitEthernet0/0/0'],
      ['isp:GigabitEthernet0/0/1', 'web'],
    ],
    checks: REACH,
  },
  objectives: [
    {
      id: 'vlans',
      text: L('On the switch: VLANs 10, 20 and 100. `GE0/0/1` in VLAN 10, `GE0/0/2` in 20, `GE0/0/24` in 100.', 'Trên switch: VLAN 10, 20 và 100. `GE0/0/1` thuộc VLAN 10, `GE0/0/2` thuộc 20, `GE0/0/24` thuộc 100.'),
      hint: L('`vlan batch 10 20 100` makes three at once. A port is told its type first: `port link-type access`, then `port default vlan 10`. Check with `display vlan`.', '`vlan batch 10 20 100` tạo ba VLAN một lần. Phải khai kiểu cổng trước: `port link-type access`, rồi `port default vlan 10`. Kiểm tra bằng `display vlan`.'),
      done: (lab) => access(lab, 'sw1', ge(1), 10) && access(lab, 'sw1', ge(2), 20) && access(lab, 'sw1', ge(24), 100),
      move: (lab) => lab.configure('sw1', ['sysname SW1', 'vlan batch 10 20 100', ...[[1, 10], [2, 20], [24, 100]].flatMap(([at, vlan]) => port(ge(at), 'port link-type access', `port default vlan ${vlan}`))]),
    },
    {
      id: 'gateways',
      text: L('The switch is `10.0.10.1/24` in VLAN 10 and `10.0.20.1/24` in VLAN 20, and gives out addresses in both.', 'Switch là `10.0.10.1/24` trong VLAN 10 và `10.0.20.1/24` trong VLAN 20, đồng thời cấp địa chỉ trong cả hai.'),
      hint: L('`interface Vlanif10`, `ip address 10.0.10.1 24`, `dhcp select interface`. The last one is refused until `dhcp enable` was typed in the system view. `dhcp server dns-list 1.1.1.1` tells clients whom to ask for names.', '`interface Vlanif10`, `ip address 10.0.10.1 24`, `dhcp select interface`. Lệnh cuối bị từ chối cho tới khi bạn gõ `dhcp enable` ở system view. `dhcp server dns-list 1.1.1.1` cho máy khách biết hỏi tên miền ở đâu.'),
      done: (lab) => inNet(lab, 'staff', '10.0.10') && inNet(lab, 'guest', '10.0.20') && lab.reaches('staff', 'guest'),
      move: (lab) => lab.configure('sw1', ['dhcp enable', ...[10, 20].flatMap((vlan) => port(`Vlanif${vlan}`, `ip address 10.0.${vlan}.1 24`, 'dhcp select interface', 'dhcp server dns-list 1.1.1.1'))]),
    },
    {
      id: 'between',
      text: L('Switch and router see each other: `10.0.100.2` in `Vlanif100`, `10.0.100.1` on `GE0/0/0` of the router.', 'Switch và router thấy nhau: `10.0.100.2` trong `Vlanif100`, `10.0.100.1` trên `GE0/0/0` của router.'),
      hint: L('On the switch `interface Vlanif100` and `ip address 10.0.100.2 30`. On the router the port itself takes the address. Then `ping 10.0.100.1` from the switch.', 'Trên switch: `interface Vlanif100` và `ip address 10.0.100.2 30`. Trên router, chính cổng đó nhận địa chỉ. Rồi từ switch gõ `ping 10.0.100.1`.'),
      done: (lab) => lab.reaches('sw1', '10.0.100.1') && lab.reaches('r1', '10.0.100.2'),
      move: (lab) => {
        lab.configure('sw1', port('Vlanif100', 'ip address 10.0.100.2 30'));
        lab.configure('r1', ['sysname R1', ...port(ge(0), 'ip address 10.0.100.1 30')]);
      },
    },
    {
      id: 'routes',
      text: L('The router reaches the website and both VLANs, and the switch sends everything unknown to the router.', 'Router tới được website và cả hai VLAN, còn switch gửi mọi thứ chưa biết lên router.'),
      hint: L('Three machines, three questions: where to? The switch: `ip route-static 0.0.0.0 0 10.0.100.1`. The router outwards: `ip address 203.0.113.2 30` on `GE0/0/1` and `ip route-static 0.0.0.0 0 203.0.113.1`. And back inside: `ip route-static 10.0.10.0 24 10.0.100.2`, the same for 20.', 'Mỗi máy đều phải biết đi đâu. Switch: `ip route-static 0.0.0.0 0 10.0.100.1`. Router ra ngoài: `ip address 203.0.113.2 30` trên `GE0/0/1` và `ip route-static 0.0.0.0 0 203.0.113.1`. Và đường về phía trong: `ip route-static 10.0.10.0 24 10.0.100.2`, làm tương tự cho 20.'),
      done: (lab) => lab.reaches('r1', 'web') && lab.reaches('r1', '10.0.10.1') && lab.reaches('r1', '10.0.20.1') && lab.reaches('sw1', '203.0.113.2') && lab.state().tableOf('sw1').some((route) => route.net.prefix === 0),
      move: (lab) => {
        lab.configure('sw1', ['ip route-static 0.0.0.0 0 10.0.100.1']);
        lab.configure('r1', [...port(ge(1), 'ip address 203.0.113.2 30'), 'ip route-static 0.0.0.0 0 203.0.113.1', 'ip route-static 10.0.10.0 24 10.0.100.2', 'ip route-static 10.0.20.0 24 10.0.100.2']);
      },
    },
    {
      id: 'nat',
      text: L('Staff and guests open the website.', 'Nhân viên và khách đều mở được website.'),
      hint: L('An access list names the inside: `acl 2000`, `rule permit source 10.0.0.0 0.0.255.255`. Then on the port that leads out, and only there: `nat outbound 2000`.', 'Access list nêu tên phía trong: `acl 2000`, `rule permit source 10.0.0.0 0.0.255.255`. Rồi ở cổng đi ra, và chỉ ở đó: `nat outbound 2000`.'),
      done: online,
      move: (lab) => lab.configure('r1', ['acl 2000', 'rule permit source 10.0.0.0 0.0.255.255', 'quit', ...port(ge(1), 'nat outbound 2000')]),
    },
    {
      id: 'save',
      text: L('Both devices keep it through a power cut.', 'Cả hai thiết bị vẫn giữ nguyên sau khi mất điện.'),
      hint: L('`return` to the user view, `save`, and `y`. On both.', '`return` về user view, gõ `save`, rồi `y`. Làm trên cả hai máy.'),
      done: (lab) => allSaved(lab, 'sw1', 'r1') && online(lab),
      move: (lab) => ['sw1', 'r1'].forEach((id) => lab.save(id)),
    },
  ],
});
