import { L, type LocalizedText } from '@techverse/i18n';
import type { OsId } from '../net/model';

/** The same intentions in five languages. A test types every line of this into the consoles. */

export interface Phrase {
  what: LocalizedText;
  /** Lines to type, or a sentence where there is nothing to type. */
  how: Record<OsId, readonly string[] | LocalizedText>;
}

export interface Chapter {
  title: LocalizedText;
  /** Lines that are typed in configuration mode. */
  configuring: boolean;
  phrases: Phrase[];
}

const atOnce = L('Not needed: every line works at once.', 'Không cần: gõ dòng nào là có hiệu lực ngay dòng đó.');
const nowhere = L('This box has nothing of the kind.', 'Thiết bị này không có phần đó.');
const notHere = L('Exists on the real device, but not in this hall.', 'Thiết bị thật có, nhưng phòng này không mô phỏng.');

export const PHRASES: Chapter[] = [
  {
    title: L('Look around', 'Nhìn quanh'),
    configuring: false,
    phrases: [
      {
        what: L('The whole configuration', 'Toàn bộ cấu hình'),
        how: { ios: ['show running-config'], vrp: ['display current-configuration'], junos: ['show configuration | display set'], routeros: ['/export'], fortios: ['show'] },
      },
      {
        what: L('Interfaces and their addresses', 'Các interface và địa chỉ'),
        how: { ios: ['show ip interface brief'], vrp: ['display ip interface brief'], junos: ['show interfaces terse'], routeros: ['/interface print', '/ip address print'], fortios: ['get system interface'] },
      },
      {
        what: L('VLANs and trunks', 'VLAN và trunk'),
        how: { ios: ['show vlan brief', 'show interfaces trunk'], vrp: ['display vlan', 'display port vlan'], junos: ['show vlans'], routeros: ['/interface bridge vlan print'], fortios: nowhere },
      },
      {
        what: L('Where a MAC address was seen', 'Đã thấy địa chỉ MAC ở cổng nào'),
        how: { ios: ['show mac address-table'], vrp: ['display mac-address'], junos: ['show ethernet-switching table'], routeros: ['/interface bridge host print'], fortios: nowhere },
      },
      {
        what: L('Who is at the other end of the cable', 'Ai ở đầu dây bên kia'),
        how: { ios: ['show cdp neighbors', 'show lldp neighbors'], vrp: ['display lldp neighbor brief'], junos: ['show lldp neighbors'], routeros: ['/ip neighbor print'], fortios: notHere },
      },
      {
        what: L('The routing table', 'Bảng định tuyến'),
        how: { ios: ['show ip route'], vrp: ['display ip routing-table'], junos: ['show route'], routeros: ['/ip route print'], fortios: ['get router info routing-table all'] },
      },
      {
        what: L('OSPF neighbours', 'Hàng xóm OSPF'),
        how: { ios: ['show ip ospf neighbor'], vrp: ['display ospf peer brief'], junos: ['show ospf neighbor'], routeros: ['/routing ospf neighbor print'], fortios: notHere },
      },
      {
        what: L('BGP neighbours', 'Hàng xóm BGP'),
        how: { ios: ['show ip bgp summary'], vrp: notHere, junos: ['show bgp summary'], routeros: notHere, fortios: notHere },
      },
    ],
  },
  {
    title: L('Change something', 'Thay đổi'),
    configuring: false,
    phrases: [
      {
        what: L('Begin to configure', 'Bắt đầu cấu hình'),
        how: { ios: ['enable', 'configure terminal'], vrp: ['system-view'], junos: ['configure'], routeros: L('Not needed: you are always there.', 'Không cần: bạn luôn ở sẵn đó.'), fortios: L('Open the part you want to change, such as `config system interface`.', 'Mở phần muốn sửa, ví dụ `config system interface`.') },
      },
      {
        what: L('Take one line back', 'Bỏ một dòng'),
        how: { ios: L('`no` in front of it', 'thêm `no` ở trước'), vrp: L('`undo` in front of it', 'thêm `undo` ở trước'), junos: L('`delete` instead of `set`', '`delete` thay cho `set`'), routeros: L('`remove` and the number from `print`', '`remove` kèm số thứ tự trong `print`'), fortios: L('`unset` for a value, `delete` for an entry', '`unset` cho một giá trị, `delete` cho cả mục') },
      },
      {
        what: L('Make it count', 'Cho nó có hiệu lực'),
        how: { ios: atOnce, vrp: atOnce, junos: L('`commit`, or `commit confirmed 5` when you could lock yourself out', '`commit`, hoặc `commit confirmed 5` khi có thể tự khoá mình ở ngoài'), routeros: atOnce, fortios: L('`next` or `end`', '`next` hoặc `end`') },
      },
      {
        what: L('Keep it after a power cut', 'Giữ lại sau khi mất điện'),
        how: { ios: L('`write memory`, or `copy running-config startup-config`', '`write memory`, hoặc `copy running-config startup-config`'), vrp: L('`save`, outside of the system view, and answer `y`', '`save` khi đã ra khỏi system view, rồi trả lời `y`'), junos: L('Done by `commit`.', '`commit` đã làm luôn việc này.'), routeros: L('Done already.', 'Đã tự lưu.'), fortios: L('Done by `end`.', '`end` đã làm luôn việc này.') },
      },
    ],
  },
  {
    title: L('Configure', 'Cấu hình'),
    configuring: true,
    phrases: [
      {
        what: L('Give the device a name', 'Đặt tên thiết bị'),
        how: { ios: ['hostname SW1'], vrp: ['sysname SW1'], junos: ['set system host-name SW1'], routeros: ['/system identity set name=SW1'], fortios: ['config system global', 'set hostname FW1', 'end'] },
      },
      {
        what: L('A port for a computer in VLAN 10', 'Cổng cho máy tính ở VLAN 10'),
        how: {
          ios: ['vlan 10', 'interface GigabitEthernet1/0/5', 'switchport mode access', 'switchport access vlan 10'],
          vrp: ['vlan batch 10', 'interface GigabitEthernet0/0/5', 'port link-type access', 'port default vlan 10'],
          junos: ['set vlans STAFF vlan-id 10', 'set interfaces ge-0/0/5 unit 0 family ethernet-switching vlan members STAFF'],
          routeros: ['/interface bridge add name=bridge', '/interface bridge port add bridge=bridge interface=ether5 pvid=10', '/interface bridge vlan add bridge=bridge tagged=bridge vlan-ids=10', '/interface bridge set bridge vlan-filtering=yes'],
          fortios: nowhere,
        },
      },
      {
        what: L('A trunk that carries VLAN 10 and 20', 'Trunk chở VLAN 10 và 20'),
        how: {
          ios: ['interface GigabitEthernet1/0/24', 'switchport mode trunk', 'switchport trunk allowed vlan 10,20'],
          vrp: ['interface GigabitEthernet0/0/24', 'port link-type trunk', 'port trunk allow-pass vlan 10 20'],
          junos: ['set vlans STAFF vlan-id 10', 'set vlans GUEST vlan-id 20', 'set interfaces ge-0/0/23 unit 0 family ethernet-switching interface-mode trunk', 'set interfaces ge-0/0/23 unit 0 family ethernet-switching vlan members [ STAFF GUEST ]'],
          routeros: ['/interface bridge add name=bridge', '/interface bridge port add bridge=bridge interface=ether8', '/interface bridge vlan add bridge=bridge tagged=bridge,ether8 vlan-ids=10,20'],
          fortios: ['config system interface', 'edit STAFF', 'set interface port1', 'set vlanid 10', 'set ip 10.0.10.1 255.255.255.0', 'end'],
        },
      },
      {
        what: L('A gateway address for VLAN 10', 'Địa chỉ gateway cho VLAN 10'),
        how: {
          ios: ['ip routing', 'vlan 10', 'interface Vlan10', 'ip address 10.0.10.1 255.255.255.0', 'no shutdown'],
          vrp: ['vlan batch 10', 'interface Vlanif10', 'ip address 10.0.10.1 24'],
          junos: ['set vlans STAFF vlan-id 10', 'set vlans STAFF l3-interface irb.10', 'set interfaces irb unit 10 family inet address 10.0.10.1/24'],
          routeros: ['/interface bridge add name=bridge', '/interface vlan add interface=bridge name=staff vlan-id=10', '/ip address add address=10.0.10.1/24 interface=staff'],
          fortios: L('Give the VLAN interface an address, as above.', 'Đặt địa chỉ cho interface VLAN, như ở trên.'),
        },
      },
      {
        what: L('A default route', 'Tuyến mặc định'),
        how: {
          ios: ['ip route 0.0.0.0 0.0.0.0 203.0.113.1'],
          vrp: ['ip route-static 0.0.0.0 0 203.0.113.1'],
          junos: ['set routing-options static route 0.0.0.0/0 next-hop 203.0.113.1'],
          routeros: ['/ip route add dst-address=0.0.0.0/0 gateway=203.0.113.1'],
          fortios: ['config router static', 'edit 1', 'set gateway 203.0.113.1', 'set device wan1', 'end'],
        },
      },
      {
        what: L('OSPF on 10.0.12.0/30, area 0', 'OSPF trên 10.0.12.0/30, area 0'),
        how: {
          ios: ['router ospf 1', 'network 10.0.12.0 0.0.0.3 area 0'],
          vrp: ['ospf 1', 'area 0', 'network 10.0.12.0 0.0.0.3'],
          junos: ['set protocols ospf area 0.0.0.0 interface ge-0/0/0.0'],
          routeros: ['/routing ospf instance add name=main router-id=1.1.1.1', '/routing ospf area add name=backbone instance=main area-id=0.0.0.0', '/routing ospf interface-template add area=backbone interfaces=ether1'],
          fortios: notHere,
        },
      },
    ],
  },
];
