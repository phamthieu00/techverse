import { L } from '@techverse/i18n';
import { parseIp } from '../../../sim/addr';
import type { Lab } from '../lab/lab';
import type { JunosMachine } from '../os/junos';
import { boxOf, consoleJob, friends, gi, ifaceOf, port, provider, website } from './types';

/** One lab for each platform that thinks differently: a candidate, a menu, a table. */

const ip = (text: string): number => parseIp(text) as number;
const isp = provider('isp', [2, 0], 'ISP', ...port('GigabitEthernet0/0/0', 'ip address 203.0.113.1 255.255.255.252', 'no shutdown'), ...port('GigabitEthernet0/0/1', 'ip address 198.51.100.1 255.255.255.0', 'no shutdown'));

// --- Junos --------------------------------------------------------------------------------------------------

const ex = (lab: Lab) => lab.machines.get('ex1') as JunosMachine;

export const thinkBeforeCommit = consoleJob({
  id: 'think-before-commit',
  scored: false,
  mode: 'steps',
  first: 'ex1',
  brief: L(
    'On a Juniper you never edit the running configuration. You edit a copy, compare, and commit. That is a gift, and a trap: the copy is shared. Somebody has been in this switch before you and left without finishing. The phones need a VLAN of their own today, `VOICE` with number 20 and the gateway `10.0.20.1/24`. Start by finding out what is already waiting to be committed.',
    'Trên Juniper, bạn không bao giờ sửa thẳng cấu hình đang chạy. Bạn sửa một bản nháp, so sánh, rồi commit. Đó là món quà, và cũng là cái bẫy: bản nháp là của chung. Có người đã vào switch này trước bạn rồi bỏ đi giữa chừng. Hôm nay điện thoại cần một VLAN riêng, tên `VOICE`, số 20, gateway `10.0.20.1/24`. Hãy bắt đầu bằng việc xem có gì đang chờ được commit.',
  ),
  debrief: L(
    'Three habits for every Junos session: `show | compare` before a commit, `commit check` when you are not sure, and `commit confirmed` whenever the change could cut off your own way in. If you lock yourself out, the device goes back on its own.',
    'Ba thói quen cho mọi phiên Junos: `show | compare` trước khi commit, `commit check` khi chưa chắc, và `commit confirmed` mỗi khi thay đổi có thể cắt mất đường vào của chính bạn. Nếu lỡ tự khoá mình ở ngoài, thiết bị sẽ tự quay về cấu hình cũ.',
  ),
  plan: {
    devices: [
      {
        id: 'ex1',
        model: 'ex2300',
        at: [0.5, 1],
        boot: ['set system host-name EX1', 'set vlans OFFICE vlan-id 10', 'set vlans OFFICE l3-interface irb.10', 'set interfaces irb unit 10 family inet address 10.0.10.1/24', 'set interfaces ge-0/0/0 description DESKS', 'set interfaces ge-0/0/0 unit 0 family ethernet-switching vlan members OFFICE', 'set interfaces ge-0/0/23 unit 0 family inet address 10.0.0.2/30', 'set routing-options static route 0.0.0.0/0 next-hop 10.0.0.1', 'set protocols rstp', 'set protocols lldp interface all'],
        // Left behind by somebody who wanted to move the gateway one day.
        later: ['delete interfaces irb unit 10', 'delete vlans OFFICE l3-interface', 'set interfaces ge-0/0/0 disable'],
      },
      { id: 'mx1', model: 'mx150', at: [1.5, 0], boot: ['set system host-name MX1', 'set interfaces ge-0/0/0 unit 0 family inet address 10.0.0.1/30', 'set interfaces ge-0/0/1 unit 0 family inet address 10.0.50.1/24', 'set routing-options static route 10.0.10.0/24 next-hop 10.0.0.2', 'set protocols ospf area 0.0.0.0 interface ge-0/0/0.0', 'set protocols ospf area 0.0.0.0 interface ge-0/0/1.0 passive', 'set protocols lldp interface all'] },
    ],
    hosts: [
      { id: 'desk', name: 'DESK', at: [0, 2], address: '10.0.10.21/24 via 10.0.10.1' },
      { id: 'phone', name: 'PHONE', at: [1, 2], address: '10.0.20.50/24 via 10.0.20.1' },
      { id: 'app', name: 'APP', at: [2.5, 0], address: '10.0.50.10/24 via 10.0.50.1', kind: 'server', services: [{ proto: 'tcp', port: 443 }] },
    ],
    links: [['ex1:ge-0/0/0', 'desk'], ['ex1:ge-0/0/2', 'phone'], ['ex1:ge-0/0/23', 'mx1:ge-0/0/0'], ['mx1:ge-0/0/1', 'app']],
    checks: [
      { id: 'desk-app', label: L('The desks use the application', 'Bàn làm việc dùng được ứng dụng'), from: 'desk', to: 'app', port: 443, watch: true },
      { id: 'phone-app', label: L('The phones use the application', 'Điện thoại dùng được ứng dụng'), from: 'phone', to: 'app', port: 443 },
    ],
  },
  objectives: [
    {
      id: 'pending',
      text: L('Nothing foreign is waiting in the candidate any more.', 'Trong bản nháp không còn thay đổi lạ nào đang chờ.'),
      hint: L('`configure`, then `show | compare`. Lines with a minus would disappear, lines with a plus would appear. Committing that would cut the desks off. `rollback 0` throws the candidate away and starts from what is running.', '`configure`, rồi `show | compare`. Dòng có dấu trừ sẽ mất đi, dòng có dấu cộng sẽ được thêm vào. Commit cái đó là các bàn làm việc mất mạng ngay. `rollback 0` bỏ bản nháp và bắt đầu lại từ cấu hình đang chạy.'),
      done: (lab) => !ex(lab).changed && lab.passes(lab.plan.checks[0]),
      move: (lab) => lab.configure('ex1', ['show | compare', 'rollback 0']),
    },
    {
      id: 'voice',
      text: L('VLAN `VOICE` (20) exists, the phone on `ge-0/0/2` is in it, and `irb.20` is its gateway `10.0.20.1/24`.', 'Có VLAN `VOICE` (20), điện thoại ở `ge-0/0/2` nằm trong đó, và `irb.20` là gateway `10.0.20.1/24`.'),
      hint: L('Four statements: `set vlans VOICE vlan-id 20`, `set vlans VOICE l3-interface irb.20`, `set interfaces irb unit 20 family inet address 10.0.20.1/24`, `set interfaces ge-0/0/2 unit 0 family ethernet-switching vlan members VOICE`. Compare, then `commit`.', 'Bốn câu lệnh: `set vlans VOICE vlan-id 20`, `set vlans VOICE l3-interface irb.20`, `set interfaces irb unit 20 family inet address 10.0.20.1/24`, `set interfaces ge-0/0/2 unit 0 family ethernet-switching vlan members VOICE`. So sánh, rồi `commit`.'),
      done: (lab) => lab.reaches('phone', '10.0.20.1'),
      move: (lab) => lab.configure('ex1', ['set vlans VOICE vlan-id 20', 'set vlans VOICE l3-interface irb.20', 'set interfaces irb unit 20 family inet address 10.0.20.1/24', 'set interfaces ge-0/0/2 unit 0 family ethernet-switching vlan members VOICE', 'show | compare']),
    },
    {
      id: 'ospf',
      text: L('MX1 learns the phone network by OSPF, so the phones reach the application.', 'MX1 học được mạng điện thoại qua OSPF, nhờ đó điện thoại dùng được ứng dụng.'),
      hint: L('MX1 already speaks OSPF in area 0 on this cable. On EX1: `set protocols ospf area 0 interface ge-0/0/23.0`, and `irb.10` and `irb.20` as well, both `passive`: announced, but no router is expected there. Then `run show ospf neighbor`.', 'MX1 đã chạy OSPF area 0 trên sợi cáp này. Trên EX1: `set protocols ospf area 0 interface ge-0/0/23.0`, thêm cả `irb.10` và `irb.20`, đều để `passive`: vẫn quảng bá, nhưng không chờ router nào ở đó. Rồi `run show ospf neighbor`.'),
      done: (lab) => friends(lab, 'ex1') === 1 && lab.reaches('phone', 'app', undefined, { port: 443 }) && lab.passes(lab.plan.checks[0]),
      move: (lab) => lab.configure('ex1', ['set protocols ospf area 0 interface ge-0/0/23.0', 'set protocols ospf area 0 interface irb.10 passive', 'set protocols ospf area 0 interface irb.20 passive']),
    },
    {
      id: 'confirmed',
      text: L('Practise the safety rope: describe `ge-0/0/23` as `TO-MX1` with a commit that undoes itself unless you confirm it.', 'Tập dùng dây an toàn: ghi chú `ge-0/0/23` là `TO-MX1` bằng một lần commit sẽ tự huỷ nếu bạn không xác nhận.'),
      hint: L('`set interfaces ge-0/0/23 description TO-MX1`, then `commit confirmed 5`. On a real device the change is live for five minutes and then gone again. This hall has no clock, so here only a restart takes it back.', '`set interfaces ge-0/0/23 description TO-MX1`, rồi `commit confirmed 5`. Trên thiết bị thật, thay đổi có hiệu lực trong năm phút rồi tự biến mất. Phòng này không có đồng hồ, nên ở đây chỉ khởi động lại mới làm nó mất.'),
      done: (lab) => ex(lab).waiting !== null && ifaceOf(lab, 'ex1', 'ge-0/0/23')?.note === 'TO-MX1',
      move: (lab) => {
        for (const line of [...lab.console('ex1').home(), 'set interfaces ge-0/0/23 description TO-MX1', 'commit confirmed 5']) lab.type('ex1', line);
      },
    },
    {
      id: 'confirm',
      text: L('You can still get in, so make it stay.', 'Bạn vẫn vào được máy, vậy hãy giữ thay đổi lại.'),
      hint: L('A plain `commit` within those five minutes is the confirmation.', 'Một lệnh `commit` bình thường trong năm phút đó chính là lời xác nhận.'),
      done: (lab) => ex(lab).waiting === null && ifaceOf(lab, 'ex1', 'ge-0/0/23')?.note === 'TO-MX1',
      move: (lab) => lab.configure('ex1', []),
    },
  ],
});

// --- MikroTik --------------------------------------------------------------------------------------------------

export const mikrotikBranch = consoleJob({
  id: 'mikrotik-branch',
  scored: false,
  mode: 'steps',
  first: 'r1',
  brief: L(
    'A branch with one MikroTik, reset to nothing. It has to be switch, router, DHCP server and firewall in one box. Inside: `192.168.88.0/24` on `ether2` to `ether4`. Outside: `ether1` with `203.0.113.2/30`, and the provider is `203.0.113.1`. Mind that every command counts at once, and is saved at once.',
    'Một chi nhánh chỉ có một chiếc MikroTik, đã xoá trắng. Nó phải vừa làm switch, vừa làm router, máy chủ DHCP và tường lửa. Bên trong: `192.168.88.0/24` trên `ether2` đến `ether4`. Bên ngoài: `ether1` với `203.0.113.2/30`, nhà mạng là `203.0.113.1`. Nhớ rằng mỗi lệnh có hiệu lực ngay, và được lưu ngay.',
  ),
  debrief: L(
    'One box, four jobs. The step people skip is the last but one: a router with a public address and an open login page is found by scanners within hours. Drop what comes in from outside, but first accept answers to your own questions, or the router cuts itself off.',
    'Một thiết bị, bốn việc. Bước hay bị bỏ qua là bước áp chót: một router có địa chỉ công cộng mà mở trang đăng nhập sẽ bị máy quét tìm ra trong vài giờ. Hãy chặn những gì từ ngoài vào, nhưng trước đó phải cho câu trả lời của chính mình đi qua, nếu không router tự cắt mạng của nó.',
  ),
  plan: {
    devices: [{ id: 'r1', model: 'rb5009', at: [1, 1] }, isp],
    hosts: [{ id: 'pc', name: 'PC', at: [0.5, 2], address: 'dhcp' }, { id: 'laptop', name: 'LAPTOP', at: [1.5, 2], address: 'dhcp' }, website([3, 0])],
    links: [['r1:ether2', 'pc'], ['r1:ether3', 'laptop'], ['r1:ether1', 'isp:GigabitEthernet0/0/0'], ['isp:GigabitEthernet0/0/1', 'web']],
    checks: [
      { id: 'pc-web', label: L('The PC opens a website', 'PC mở được website'), from: 'pc', to: 'web', port: 443 },
      { id: 'laptop-pc', label: L('Laptop and PC see each other', 'Laptop và PC thấy nhau'), from: 'laptop', to: 'pc' },
      { id: 'no-ssh', label: L('Nobody outside can log in to the router', 'Bên ngoài không ai đăng nhập được vào router'), from: 'web', to: '203.0.113.2', port: 22, blocked: true },
    ],
  },
  objectives: [
    {
      id: 'bridge',
      text: L('`ether2`, `ether3` and `ether4` work as one switch, and the router stands in it with `192.168.88.1/24`.', '`ether2`, `ether3` và `ether4` hoạt động như một switch, và router có mặt trong đó với `192.168.88.1/24`.'),
      hint: L('`/interface bridge add name=bridge`, then one `/interface bridge port add bridge=bridge interface=ether2` for each port. The address goes on the bridge and not on a port: `/ip address add address=192.168.88.1/24 interface=bridge`.', '`/interface bridge add name=bridge`, rồi mỗi cổng một lệnh `/interface bridge port add bridge=bridge interface=ether2`. Địa chỉ đặt lên bridge chứ không đặt lên cổng: `/ip address add address=192.168.88.1/24 interface=bridge`.'),
      done: (lab) => ['ether2', 'ether3', 'ether4'].every((name) => ifaceOf(lab, 'r1', name)?.switching !== undefined) && lab.reaches('r1', '192.168.88.1'),
      move: (lab) => lab.configure('r1', ['/interface bridge add name=bridge', ...[2, 3, 4].map((at) => `/interface bridge port add bridge=bridge interface=ether${at}`), '/ip address add address=192.168.88.1/24 interface=bridge']),
    },
    {
      id: 'dhcp',
      text: L('PC and laptop get an address, a gateway and a DNS server.', 'PC và laptop nhận được địa chỉ, gateway và máy chủ DNS.'),
      hint: L('Three menus that belong together: `/ip pool` (which addresses), `/ip dhcp-server` (where), and `/ip dhcp-server network` (gateway and DNS). Without the third one a client gets an address and no way out.', 'Ba menu đi cùng nhau: `/ip pool` (cấp địa chỉ nào), `/ip dhcp-server` (cấp ở đâu), và `/ip dhcp-server network` (gateway và DNS). Thiếu cái thứ ba thì máy khách có địa chỉ mà không có đường ra.'),
      done: (lab) => ['pc', 'laptop'].every((id) => { const own = lab.state().addressOf(id); return own !== undefined && own.gateway === ip('192.168.88.1') && own.dns.length > 0; }),
      move: (lab) => lab.configure('r1', ['/ip pool add name=lan ranges=192.168.88.10-192.168.88.200', '/ip dhcp-server add name=lan interface=bridge address-pool=lan', '/ip dhcp-server network add address=192.168.88.0/24 gateway=192.168.88.1 dns-server=1.1.1.1']),
    },
    {
      id: 'wan',
      text: L('The router itself reaches `198.51.100.10`.', 'Bản thân router tới được `198.51.100.10`.'),
      hint: L('`/ip address add address=203.0.113.2/30 interface=ether1` and `/ip route add gateway=203.0.113.1`. A route without a destination is the default route.', '`/ip address add address=203.0.113.2/30 interface=ether1` và `/ip route add gateway=203.0.113.1`. Tuyến không ghi đích chính là default route.'),
      done: (lab) => lab.reaches('r1', 'web'),
      move: (lab) => lab.configure('r1', ['/ip address add address=203.0.113.2/30 interface=ether1', '/ip route add gateway=203.0.113.1']),
    },
    {
      id: 'nat',
      text: L('PC and laptop open the website.', 'PC và laptop mở được website.'),
      hint: L('`/ip firewall nat add chain=srcnat out-interface=ether1 action=masquerade`: whatever leaves by `ether1` borrows its address.', '`/ip firewall nat add chain=srcnat out-interface=ether1 action=masquerade`: thứ gì đi ra bằng `ether1` thì mượn địa chỉ của nó.'),
      done: (lab) => ['pc', 'laptop'].every((id) => lab.reaches(id, 'web', undefined, { port: 443 })),
      move: (lab) => lab.configure('r1', ['/ip firewall nat add chain=srcnat out-interface=ether1 action=masquerade']),
    },
    {
      id: 'firewall',
      text: L('From outside, neither SSH (22) nor WinBox (8291) on the router answers. The router can still ping the website, and the PC can still log in.', 'Từ bên ngoài, SSH (22) và WinBox (8291) trên router đều không trả lời. Router vẫn ping được website, và PC vẫn đăng nhập được.'),
      hint: L('Chain `input` is what is meant for the router itself. First `add chain=input connection-state=established,related action=accept`, then `add chain=input in-interface=ether1 action=drop`. The rules are read from top to bottom, and the first one that fits decides.', 'Chain `input` là những gì gửi cho chính router. Trước hết `add chain=input connection-state=established,related action=accept`, rồi `add chain=input in-interface=ether1 action=drop`. Các luật được đọc từ trên xuống, luật khớp đầu tiên quyết định.'),
      done: (lab) => [22, 8291].every((service) => !lab.reaches('web', '203.0.113.2', undefined, { port: service })) && lab.reaches('r1', 'web') && lab.reaches('pc', '192.168.88.1', undefined, { port: 22 }) && lab.reaches('pc', 'web', undefined, { port: 443 }),
      move: (lab) => lab.configure('r1', ['/ip firewall filter add chain=input connection-state=established,related action=accept', '/ip firewall filter add chain=input in-interface=ether1 action=drop', '/ip firewall filter print']),
    },
    {
      id: 'services',
      text: L('Telnet and FTP are off, for everybody. SSH from the inside stays.', 'Telnet và FTP bị tắt với tất cả mọi người. SSH từ bên trong vẫn giữ.'),
      hint: L('`/ip service print` lists what listens. `/ip service disable telnet,ftp`.', '`/ip service print` liệt kê dịch vụ đang mở. `/ip service disable telnet,ftp`.'),
      done: (lab) => !boxOf(lab, 'r1').ifaces.bridge?.answers?.some((name) => name === 'telnet' || name === 'ftp') && lab.reaches('pc', '192.168.88.1', undefined, { port: 22 }),
      move: (lab) => lab.configure('r1', ['/ip service disable telnet,ftp']),
    },
  ],
});

// --- FortiGate ------------------------------------------------------------------------------------------------------

export const fortigateEdge = consoleJob({
  id: 'fortigate-edge',
  scored: false,
  mode: 'steps',
  first: 'fw',
  brief: L(
    'A FortiGate between the office, a server in the DMZ and the internet. It is a router that trusts nobody: without a policy nothing goes from one side to the other, not even a ping. LAN on `port1` is `10.0.10.0/24`, the DMZ on `dmz` is `10.0.99.0/24`, and `wan1` has `203.0.113.2/30` with the provider at `203.0.113.1`.',
    'Một chiếc FortiGate đứng giữa văn phòng, một máy chủ trong DMZ và internet. Nó là một router không tin ai cả: không có policy thì không gì đi được từ bên này sang bên kia, kể cả một cú ping. LAN ở `port1` là `10.0.10.0/24`, DMZ ở `dmz` là `10.0.99.0/24`, còn `wan1` có `203.0.113.2/30`, nhà mạng ở `203.0.113.1`.',
  ),
  debrief: L(
    'Interfaces, a route, objects, policies: that is the order in which every firewall is built. The list of policies is read from the top, and whatever falls through meets rule 0, which denies. That is why a new `deny` at the bottom does nothing.',
    'Interface, route, object, policy: tường lửa nào cũng được dựng theo thứ tự đó. Danh sách policy được đọc từ trên xuống, và gói tin nào trượt hết sẽ gặp luật số 0, luật từ chối. Vì vậy một luật `deny` mới đặt ở cuối chẳng có tác dụng gì.',
  ),
  plan: {
    devices: [{ id: 'fw', model: 'fg100f', at: [1, 1] }, { id: 'sw1', model: 'c9200', at: [0.5, 2], locked: L('A plain switch with nothing configured. It does its job.', 'Một switch thường, không cấu hình gì. Nó vẫn làm tốt việc của mình.') }, isp],
    hosts: [
      { id: 'desk', name: 'DESK', at: [0, 3], address: 'dhcp' },
      { id: 'kiosk', name: 'KIOSK', at: [1, 3], address: '10.0.10.66/24 via 10.0.10.1' },
      { id: 'app', name: 'APP', at: [2, 2], address: '10.0.99.10/24 via 10.0.99.1', kind: 'server', services: [{ proto: 'tcp', port: 443 }, { proto: 'tcp', port: 22 }] },
      website([3, 0]),
    ],
    links: [[`sw1:${gi(1)}`, 'desk'], [`sw1:${gi(2)}`, 'kiosk'], [`sw1:${gi(24)}`, 'fw:port1'], ['fw:dmz', 'app'], ['fw:wan1', 'isp:GigabitEthernet0/0/0'], ['isp:GigabitEthernet0/0/1', 'web']],
    checks: [
      { id: 'desk-web', label: L('The desk opens a website', 'Bàn làm việc mở được website'), from: 'desk', to: 'web', port: 443 },
      { id: 'desk-app', label: L('The desk uses the application', 'Bàn làm việc dùng được ứng dụng'), from: 'desk', to: 'app', port: 443 },
      { id: 'desk-ssh', label: L('The desk cannot log in to the server', 'Bàn làm việc không đăng nhập được vào máy chủ'), from: 'desk', to: 'app', port: 22, blocked: true },
      { id: 'kiosk-app', label: L('The kiosk uses the application', 'Máy kiosk dùng được ứng dụng'), from: 'kiosk', to: 'app', port: 443 },
      { id: 'kiosk-web', label: L('The kiosk has no internet', 'Máy kiosk không có internet'), from: 'kiosk', to: 'web', port: 443, blocked: true },
    ],
  },
  objectives: [
    {
      id: 'ifaces',
      text: L('`port1` is `10.0.10.1/24` and answers ping, `dmz` is `10.0.99.1/24`, `wan1` is `203.0.113.2/30`.', '`port1` là `10.0.10.1/24` và có trả lời ping, `dmz` là `10.0.99.1/24`, `wan1` là `203.0.113.2/30`.'),
      hint: L('`config system interface`, `edit port1`, `set ip 10.0.10.1 255.255.255.0`, `set allowaccess ping https ssh`, `next`. What the firewall itself answers to is decided per interface, and by default it answers to nothing.', '`config system interface`, `edit port1`, `set ip 10.0.10.1 255.255.255.0`, `set allowaccess ping https ssh`, `next`. Bản thân tường lửa trả lời cái gì là do từng interface quyết định, mặc định là không trả lời gì.'),
      done: (lab) => lab.reaches('kiosk', '10.0.10.1') && lab.reaches('fw', 'app') && lab.reaches('fw', '203.0.113.1'),
      move: (lab) => lab.configure('fw', ['config system interface', 'edit port1', 'set ip 10.0.10.1 255.255.255.0', 'set allowaccess ping https ssh', 'next', 'edit dmz', 'set ip 10.0.99.1 255.255.255.0', 'next', 'edit wan1', 'set ip 203.0.113.2 255.255.255.252', 'end']),
    },
    {
      id: 'route',
      text: L('The firewall knows the way to the internet.', 'Tường lửa biết đường ra internet.'),
      hint: L('`config router static`, `edit 1`, `set gateway 203.0.113.1`, `set device wan1`, `end`. Without `set dst` it is the default route. Then `execute ping 198.51.100.10`.', '`config router static`, `edit 1`, `set gateway 203.0.113.1`, `set device wan1`, `end`. Không có `set dst` thì đó là default route. Rồi `execute ping 198.51.100.10`.'),
      done: (lab) => lab.reaches('fw', 'web'),
      move: (lab) => lab.configure('fw', ['config router static', 'edit 1', 'set gateway 203.0.113.1', 'set device wan1', 'end']),
    },
    {
      id: 'internet',
      text: L('The desk gets an address from the firewall and opens the website.', 'Bàn làm việc nhận địa chỉ từ tường lửa và mở được website.'),
      hint: L('`config system dhcp server`: `edit 1`, `set interface port1`, `set default-gateway 10.0.10.1`, `set netmask 255.255.255.0`, `set dns-server1 1.1.1.1`, then inside `config ip-range`, `edit 1`, `set start-ip`, `set end-ip`. And a policy from `port1` to `wan1` with `set nat enable`. A new policy says `deny` until you `set action accept`.', '`config system dhcp server`: `edit 1`, `set interface port1`, `set default-gateway 10.0.10.1`, `set netmask 255.255.255.0`, `set dns-server1 1.1.1.1`, rồi bên trong là `config ip-range`, `edit 1`, `set start-ip`, `set end-ip`. Và một policy từ `port1` đến `wan1` với `set nat enable`. Policy mới sẽ là `deny` cho tới khi bạn `set action accept`.'),
      done: (lab) => lab.reaches('desk', 'web', undefined, { port: 443 }),
      move: (lab) => lab.configure('fw', ['config system dhcp server', 'edit 1', 'set interface port1', 'set default-gateway 10.0.10.1', 'set netmask 255.255.255.0', 'set dns-server1 1.1.1.1', 'config ip-range', 'edit 1', 'set start-ip 10.0.10.100', 'set end-ip 10.0.10.200', 'end', 'end', 'config firewall address', 'edit LAN', 'set subnet 10.0.10.0 255.255.255.0', 'end', 'config firewall policy', 'edit 1', 'set name lan-to-internet', 'set srcintf port1', 'set dstintf wan1', 'set action accept', 'set srcaddr LAN', 'set dstaddr all', 'set schedule always', 'set service HTTP HTTPS DNS PING', 'set nat enable', 'end']),
    },
    {
      id: 'app',
      text: L('The LAN reaches the application on `10.0.99.10` by HTTPS, and by nothing else.', 'LAN tới được ứng dụng ở `10.0.99.10` bằng HTTPS, và chỉ HTTPS.'),
      hint: L('Give the server a name: `config firewall address`, `edit SRV-APP`, `set subnet 10.0.99.10/32`. The policy goes from `port1` to `dmz`, to `SRV-APP`, `set service HTTPS`. NAT is not needed between two networks of your own.', 'Đặt tên cho máy chủ: `config firewall address`, `edit SRV-APP`, `set subnet 10.0.99.10/32`. Policy đi từ `port1` đến `dmz`, tới `SRV-APP`, `set service HTTPS`. Giữa hai mạng của chính mình thì không cần NAT.'),
      done: (lab) => lab.allWell(undefined, ['desk-web', 'desk-app', 'desk-ssh', 'kiosk-app']),
      move: (lab) => lab.configure('fw', ['config firewall address', 'edit SRV-APP', 'set subnet 10.0.99.10/32', 'end', 'config firewall policy', 'edit 2', 'set name lan-to-app', 'set srcintf port1', 'set dstintf dmz', 'set action accept', 'set srcaddr LAN', 'set dstaddr SRV-APP', 'set schedule always', 'set service HTTPS', 'end']),
    },
    {
      id: 'kiosk',
      text: L('The kiosk `10.0.10.66` in the lobby uses the application, but has no internet.', 'Máy kiosk `10.0.10.66` ở sảnh dùng được ứng dụng, nhưng không có internet.'),
      hint: L('Write a policy that denies `KIOSK` from `port1` to `wan1`. It lands at the bottom, below the one that already lets everybody out, so it never gets its turn: `move 3 before 1`.', 'Viết một policy từ chối `KIOSK` từ `port1` đến `wan1`. Nó nằm ở cuối, dưới cái policy đã cho mọi người ra ngoài, nên không bao giờ tới lượt: `move 3 before 1`.'),
      done: (lab) => lab.allWell(),
      move: (lab) => lab.configure('fw', ['config firewall address', 'edit KIOSK', 'set subnet 10.0.10.66/32', 'end', 'config firewall policy', 'edit 3', 'set name kiosk-no-internet', 'set srcintf port1', 'set dstintf wan1', 'set action deny', 'set srcaddr KIOSK', 'set dstaddr all', 'set schedule always', 'set service ALL', 'next', 'move 3 before 1', 'end', 'show firewall policy']),
    },
  ],
});
