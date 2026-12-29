import { L, type LocalizedText } from '@techverse/i18n';
import type { App } from '../../../live/packets';
import { LIVE } from '../../../live/text';
import { parseCidr } from '../../../sim/addr';
import type { Box, RouteSource } from '../engine/box';
import type { Lamp } from '../engine/studio';
import { NATIVE_VLAN, type Media } from '../model/catalog';
import { find, modelOf, networksOf, portMedia, textOf, type Device, type InterfaceKey, type Plan, type PortMode } from '../model/plan';

/** The words of the panels, and how the things in a design are called. */

export const WORDS = {
  ...LIVE,

  // --- Everywhere
  more: L('and {count} more', 'và {count} mục nữa'),
  nothing: L('none', 'không có'),
  add: L('Add', 'Thêm'),
  removeThis: L('Remove: {name}', 'Bỏ: {name}'),
  changeThis: L('Change: {name}', 'Sửa: {name}'),
  close: L('Close', 'Đóng'),
  name: L('Name', 'Tên'),
  needsName: L('It needs a name.', 'Cần có một cái tên.'),
  gone: L('It is not there any more.', 'Nó không còn ở đó nữa.'),

  // --- Nothing chosen, and the cable in the hand
  pick: L('Click anything in the picture: a device, a port, a cable, the title of a department.', 'Bấm vào bất cứ thứ gì trong hình: thiết bị, cổng, dây, tên phòng ban.'),
  troubled: L('Not working right now', 'Đang trục trặc'),
  holding: L('You are holding a cable. One end is in: {port}. Choose a device or a free port for the other end.', 'Bạn đang cầm một sợi dây. Một đầu đang ở: {port}. Hãy chọn một thiết bị hoặc một cổng trống cho đầu kia.'),
  putAway: L('Put the cable away', 'Cất dây đi'),
  plugInto: L('Plug it into {name}', 'Cắm vào {name}'),

  // --- One device
  on: L('on', 'đang bật'),
  off: L('off', 'đang tắt'),
  booting: L('starting up…', 'đang khởi động…'),
  noPower: L('no power', 'không có điện'),
  turnOn: L('Switch on', 'Bật lên'),
  turnOff: L('Switch off', 'Tắt đi'),
  fedBy: L('Fed through its cable by {port}.', 'Lấy điện qua dây mạng từ {port}.'),
  hungry: L('It has no power plug and gets nothing through its cable. It needs a PoE switch with {watts} W to spare.', 'Nó không có phích điện và dây mạng cũng không cấp điện cho nó. Cần một switch PoE còn dư {watts} W.'),
  duplicate: L('Duplicate', 'Nhân bản'),
  delete: L('Delete', 'Xoá'),
  newCable: L('New cable', 'Kéo dây mới'),
  loose: L('Copied, but the other end had no free port left for {count} cables.', 'Đã nhân bản, nhưng đầu bên kia hết cổng trống cho {count} sợi dây.'),
  area: L('Department', 'Phòng ban'),
  noArea: L('none', 'không có'),
  newArea: L('a new one around it…', 'phòng mới quanh nó…'),

  uses: L('What it works with', 'Nó làm việc với ai'),
  usesInternet: L('The internet', 'Internet'),
  usesNothing: L('Nothing. It only waits for others.', 'Không với ai. Nó chỉ chờ người khác.'),
  usesAdd: L('Also with', 'Thêm'),
  usesPick: L('choose a machine', 'chọn một máy'),
  serving: L('Servers, storage, printers', 'Máy chủ, ổ lưu trữ, máy in'),
  others: L('Other machines', 'Máy khác'),
  routers: L('Routers and switches', 'Router và switch'),

  wifi: L('Wi-Fi', 'Wi-Fi'),
  wifiWish: L('Which Wi-Fi it looks for', 'Nó tìm Wi-Fi nào'),
  wifiAny: L('any, the nearest one', 'mạng nào cũng được, gần nhất thì vào'),
  wifiUnknown: L('{name} (nobody sends it)', '{name} (không ai phát)'),
  wifiJoined: L('It is on “{ssid}” of {ap}.', 'Nó đang ở mạng “{ssid}” của {ap}.'),
  wifiNone: L('No access point within reach offers what it looks for.', 'Trong tầm sóng không có bộ phát nào có mạng nó tìm.'),
  wifiCable: L('A cable is plugged in, so it does not need the Wi-Fi.', 'Đang cắm dây nên nó không cần Wi-Fi.'),

  pingPick: L('Fill in the address of', 'Điền địa chỉ của'),
  pingNoAddress: L('{name} has no address yet.', '{name} chưa có địa chỉ.'),
  website: L('a website', 'một trang web'),
  neighbours: L('Neighbours it knows (ARP)', 'Hàng xóm nó đã biết (ARP)'),
  neighboursEmpty: L('None yet.', 'Chưa có ai.'),

  depends: L('What depends on this', 'Ai phụ thuộc vào nó'),
  dependsInternet: L('If it stops, these machines lose their way to the internet: {count}', 'Nếu nó ngừng, số máy mất đường ra Internet: {count}'),
  dependsUsers: L('Machines that work with it: {count}', 'Số máy làm việc với nó: {count}'),
  dependsNobody: L('If it stops, nobody loses the internet.', 'Nếu nó ngừng, không ai mất Internet.'),

  customers: L('Who has a line here', 'Ai thuê đường ở đây'),
  customersEmpty: L('Nobody yet. Plug the WAN port of a router in here.', 'Chưa có ai. Hãy cắm cổng WAN của một router vào đây.'),

  // --- Several devices
  chosen: L('{count} devices', '{count} thiết bị'),
  connectAll: L('Connect all to', 'Nối tất cả vào'),
  connectPick: L('choose a switch or a router', 'chọn một switch hoặc router'),
  connectFree: L('{name} (free: {count})', '{name} (trống: {count})'),
  connectGo: L('Connect', 'Nối'),
  connectNote: L('One cable from each of them, as long as there are free ports.', 'Mỗi máy một sợi dây, chừng nào còn cổng trống.'),
  connectNobody: L('Put a switch into the picture first.', 'Hãy đặt một switch vào hình trước.'),
  connected: L('Connected: {count} of {total}.', 'Đã nối: {count}/{total}.'),
  intoVlan: L('Put them into a VLAN', 'Đưa vào một VLAN'),
  intoVlanNote: L('This sets the switch ports they hang on. An access point gets the VLAN for its networks.', 'Thao tác này đặt cổng switch mà chúng cắm vào. Bộ phát thì đổi VLAN cho các mạng của nó.'),
  vlanMixed: L('choose a VLAN', 'chọn VLAN'),
  intoArea: L('Move them into a department', 'Chuyển vào một phòng ban'),
  areaMixed: L('choose a department', 'chọn phòng ban'),
  noAreaMany: L('none, they stand on their own', 'không thuộc phòng nào'),
  newAreaMany: L('a new one around them…', 'phòng mới quanh chúng…'),
  allOn: L('Switch all on', 'Bật tất cả'),
  allOff: L('Switch all off', 'Tắt tất cả'),
  duplicateAll: L('Duplicate all', 'Nhân bản tất cả'),
  deleteAll: L('Delete all', 'Xoá tất cả'),

  // --- A department
  color: L('Colour', 'Màu'),
  colorNumber: L('Colour {count}', 'Màu {count}'),
  areaVlan: L('Its VLAN', 'VLAN của phòng'),
  areaVlanNote: L('Every wired machine in here gets this VLAN at its switch port, and the Wi-Fi of the department follows.', 'Mọi máy cắm dây trong phòng được đặt VLAN này ở cổng switch, và Wi-Fi của phòng cũng đổi theo.'),
  noVlan: L('none of its own', 'không có VLAN riêng'),
  members: L('What stands in it', 'Trong phòng có gì'),
  membersEmpty: L('Nothing yet. Drag devices in here.', 'Chưa có gì. Hãy kéo thiết bị vào đây.'),
  working: L('{well} of {people} machines have what they need', '{well}/{people} máy có đủ thứ chúng cần'),
  selectAll: L('Choose all its devices', 'Chọn mọi thiết bị trong phòng'),
  duplicateArea: L('Duplicate the whole department', 'Nhân bản cả phòng'),
  removeFrame: L('Remove only the frame', 'Chỉ bỏ khung'),
  removeArea: L('Delete it with its devices ({count})', 'Xoá cả phòng và thiết bị ({count})'),
  homeless: L('No router has an address in VLAN {vlan} yet. Without one nobody there gets an address or finds the way out.', 'Chưa router nào có địa chỉ trong VLAN {vlan}. Thiếu nó thì không ai ở đó xin được địa chỉ hay tìm được đường ra.'),
  homeRouter: L('Which router', 'Router nào'),
  giveHome: L('Give it an address there', 'Cho nó một địa chỉ ở đó'),
  noRouter: L('There is no router yet that could do it.', 'Chưa có router nào làm được việc đó.'),

  // --- A cable
  cable: L('Cable', 'Dây mạng'),
  cableUp: L('Both ends are awake.', 'Cả hai đầu đều đang hoạt động.'),
  cableDown: L('Nothing goes through: one end is off or still starting.', 'Không có gì đi qua: một đầu đang tắt hoặc còn khởi động.'),
  cableBlocked: L('Spanning Tree keeps this cable in reserve, because there is another way round.', 'Spanning Tree để dành sợi dây này, vì đã có đường khác.'),
  cableTrunkMix: L('One end is a trunk, the other belongs to VLAN {vlan} only. Frames with a tag get lost here.', 'Một đầu là trunk, đầu kia chỉ thuộc VLAN {vlan}. Khung tin có nhãn sẽ bị mất ở đây.'),
  cableVlanMix: L('The two ends are in different VLANs, {a} and {b}. This cable makes one network of both.', 'Hai đầu thuộc hai VLAN khác nhau, {a} và {b}. Sợi dây này gộp cả hai thành một mạng.'),
  unplug: L('Pull the cable out', 'Rút dây ra'),
  showCable: L('Show the cable', 'Xem sợi dây'),

  // --- A port
  port: L('Port {name}', 'Cổng {name}'),
  socket: L('Its network socket', 'Cổng mạng của nó'),
  leadsTo: L('Leads to', 'Dẫn tới'),
  noCable: L('no cable', 'không có dây'),
  startCable: L('Plug a cable in here', 'Cắm một sợi dây vào đây'),
  finishCable: L('Plug the other end in here', 'Cắm đầu kia vào đây'),
  portMode: L('What this port is for', 'Cổng này dùng để làm gì'),
  modeAuto: L('Automatic', 'Tự động'),
  modeTrunk: L('Trunk: all VLANs, each frame with a tag', 'Trunk: mọi VLAN, mỗi khung tin có nhãn'),
  modeRouted: L('Its own network, with an address', 'Mạng riêng, có địa chỉ'),
  modeNow: L('Right now', 'Lúc này'),
  nowTrunk: L('trunk, all VLANs', 'trunk, mọi VLAN'),
  nowRouted: L('a network of its own', 'một mạng riêng'),
  autoNote: L('Automatic: a trunk when another switch is at the far end, otherwise an ordinary port in VLAN 1.', 'Tự động: là trunk khi đầu kia là một switch khác, còn không thì là cổng thường ở VLAN 1.'),
  wanPort: L('For the line of the provider. It has an address of its own.', 'Dành cho đường của nhà mạng. Nó có địa chỉ riêng.'),
  portSays: L('Port {name}: {lamp}, {mode}, {far}', 'Cổng {name}: {lamp}, {mode}, {far}'),
  portsHint: L('Click a port to set it up.', 'Bấm vào một cổng để cài đặt.'),

  // --- VLANs
  vlanUsual: L('VLAN 1 (the usual one)', 'VLAN 1 (mặc định)'),
  vlanNumber: L('VLAN number', 'Số VLAN'),
  vlanOther: L('another VLAN…', 'VLAN khác…'),
  badVlan: L('A VLAN is a number from 1 to 4094.', 'VLAN là một số từ 1 đến 4094.'),

  // --- A box, the simple part
  atWork: L('What it does right now', 'Lúc này nó làm gì'),
  publicAddress: L('Public address', 'Địa chỉ công khai'),
  noPublic: L('none, no line to a provider', 'chưa có, chưa nối nhà mạng'),
  portsUsed: L('Cables', 'Dây đang cắm'),
  ofTotal: L('{used} of {total}', '{used}/{total}'),
  networkCount: L('Networks it looks after', 'Số mạng nó trông coi'),
  leaseCount: L('Addresses given out', 'Địa chỉ đã cấp'),
  guestCount: L('On its Wi-Fi', 'Đang dùng Wi-Fi của nó'),
  heard: L('Machines it has heard', 'Số máy nó đã nghe thấy'),
  advanced: L('Everything below is for those who want to know more. It works without touching it.', 'Mọi thứ bên dưới dành cho ai muốn tìm hiểu thêm. Không đụng tới nó vẫn chạy.'),

  // --- Sections
  ports: L('Ports', 'Các cổng'),
  networks: L('Networks and addresses', 'Mạng và địa chỉ'),
  routes: L('Routes', 'Đường đi'),
  rules: L('Firewall rules', 'Quy tắc tường lửa'),
  tunnels: L('Tunnels (VPN)', 'Đường hầm (VPN)'),
  ssids: L('Wi-Fi networks', 'Các mạng Wi-Fi'),
  stp: L('Spanning Tree', 'Spanning Tree'),
  poe: L('Power through cables (PoE)', 'Cấp điện qua dây (PoE)'),
  macTable: L('MAC table', 'Bảng MAC'),
  leases: L('Addresses given out (DHCP)', 'Địa chỉ đã cấp (DHCP)'),
  nat: L('Connections to the internet (NAT)', 'Kết nối ra Internet (NAT)'),

  // --- Networks and addresses
  networksNote: L('One address in every network it looks after. The machines there use it as their gateway.', 'Trong mỗi mạng nó trông coi, nó có một địa chỉ. Máy ở đó lấy địa chỉ này làm gateway.'),
  networksEmpty: L('It has no address yet, so it only passes frames on.', 'Nó chưa có địa chỉ nào, nên chỉ chuyển khung tin.'),
  outside: L('internet side', 'phía Internet'),
  outsideTick: L('This side leads to the internet (NAT)', 'Phía này dẫn ra Internet (NAT)'),
  handsOut: L('DHCP range: {first} to {last}', 'Dải DHCP: {first} đến {last}'),
  handsOutNot: L('hands out no addresses', 'không cấp địa chỉ'),
  dhcpTick: L('Hand out addresses here (DHCP)', 'Cấp địa chỉ ở đây (DHCP)'),
  dhcpFirst: L('First address', 'Địa chỉ đầu'),
  dhcpLast: L('Last address', 'Địa chỉ cuối'),
  dhcpDnsSelf: L('empty: this device', 'để trống: chính nó'),
  addNetwork: L('Give it an address in', 'Cho nó một địa chỉ trong'),
  hasNetwork: L('It already has an address in that VLAN.', 'Nó đã có địa chỉ trong VLAN đó rồi.'),
  isNetwork: L('{ip} is the name of the whole network. Take the next number.', '{ip} là tên của cả mạng. Hãy lấy số kế tiếp.'),
  isBroadcast: L('{ip} reaches everybody in the network at once. Take a smaller number.', '{ip} dùng để gọi tất cả mọi máy trong mạng. Hãy lấy số nhỏ hơn.'),
  sameNetwork: L('This device already has {network} on {place}. It could not tell the two apart.', 'Thiết bị này đã có {network} ở {place}. Nó sẽ không phân biệt được hai bên.'),
  outOfNetwork: L('{ip} is not in the network {network}.', '{ip} không nằm trong mạng {network}.'),
  backwards: L('The last address has to come after the first one.', 'Địa chỉ cuối phải đứng sau địa chỉ đầu.'),

  // --- Routes
  routesNote: L('For every packet it looks for the most exact line. A route typed in by hand beats one that was learned.', 'Với mỗi gói tin, nó tìm dòng khớp nhất. Đường gõ tay được ưu tiên hơn đường học được.'),
  routesEmpty: L('It knows no network yet.', 'Nó chưa biết mạng nào.'),
  routeTable: L('Route table', 'Bảng định tuyến'),
  routeVia: L('via {via}', 'qua {via}'),
  routeTunnel: L('to {name}', 'tới {name}'),
  routesByHand: L('Typed in by hand', 'Đường gõ tay'),
  routeTo: L('To the network', 'Tới mạng'),
  routeHop: L('Next router', 'Router kế tiếp'),
  badNetwork: L('That is not a network. Write it like 192.168.20.0/24.', 'Đó không phải một mạng. Hãy viết như 192.168.20.0/24.'),
  farHop: L('{ip} is in none of its own networks, so it could not hand anything over.', '{ip} không nằm trong mạng nào của nó, nên nó không thể trao gói tin.'),
  ownHop: L('That is its own address.', 'Đó là địa chỉ của chính nó.'),
  knownRoute: L('There is already a route to that network.', 'Đã có một đường tới mạng đó.'),
  ospf: L('Swap routes with other routers (OSPF)', 'Trao đổi đường đi với router khác (OSPF)'),
  ospfAlone: L('No other router has answered yet.', 'Chưa có router nào trả lời.'),
  ospfFriends: L('Its OSPF neighbours', 'Hàng xóm OSPF của nó'),

  // --- Rules
  rulesNote: L('Read from the top. The first line that fits decides. When none fits, the packet may pass.', 'Đọc từ trên xuống. Quy tắc khớp đầu tiên sẽ quyết định. Không quy tắc nào khớp thì gói tin được qua.'),
  rulesEmpty: L('No rules: every network may talk to every other.', 'Chưa có quy tắc nào: mạng nào cũng nói chuyện được với mạng nào.'),
  ruleDoes: L('Rule {count}: allow or block', 'Quy tắc {count}: cho qua hay chặn'),
  allow: L('Allow', 'Cho qua'),
  deny: L('Block', 'Chặn'),
  ruleWhat: L('Rule {count}: what', 'Quy tắc {count}: loại gì'),
  ruleFrom: L('Rule {count}: from', 'Quy tắc {count}: từ'),
  ruleTo: L('Rule {count}: to', 'Quy tắc {count}: tới'),
  from: L('from', 'từ'),
  to: L('to', 'tới'),
  ruleAdd: L('New rule at the top', 'Thêm quy tắc ở trên cùng'),
  ruleUp: L('Move rule {count} up', 'Đưa quy tắc {count} lên'),
  ruleDown: L('Move rule {count} down', 'Đưa quy tắc {count} xuống'),
  ruleRemove: L('Remove rule {count}', 'Bỏ quy tắc {count}'),
  anywhere: L('anywhere', 'bất cứ đâu'),
  anything: L('everything', 'mọi thứ'),
  otherNetwork: L('another network…', 'mạng khác…'),
  networkInput: L('Network, like 192.168.20.0/24', 'Mạng, ví dụ 192.168.20.0/24'),

  // --- Tunnels
  tunnelsNote: L('A tunnel carries private packets through the internet to another site. Both ends have to know of it.', 'Đường hầm chở gói tin riêng xuyên qua Internet tới nơi khác. Cả hai đầu đều phải biết về nó.'),
  tunnelsEmpty: L('No tunnel yet.', 'Chưa có đường hầm nào.'),
  tunnelPick: L('New tunnel to', 'Đường hầm mới tới'),
  tunnelAdd: L('Set up both ends', 'Cài cả hai đầu'),
  tunnelAddHere: L('Only this end', 'Chỉ đầu này'),
  tunnelRepair: L('Set up the other end too', 'Cài cả đầu bên kia'),
  tunnelRemove: L('Take the tunnel down', 'Gỡ đường hầm'),
  tunnelBehind: L('Networks behind it, with commas', 'Các mạng phía sau, cách nhau bằng dấu phẩy'),
  tunnelNobody: L('There is no other router that could be the far end.', 'Không có router nào khác làm được đầu bên kia.'),

  // --- Wi-Fi
  ssidsNote: L('One access point can send several networks, each into a VLAN of its own.', 'Một bộ phát phát được nhiều mạng, mỗi mạng vào một VLAN riêng.'),
  ssidsEmpty: L('It sends nothing, so nobody can join.', 'Nó không phát mạng nào, nên không ai vào được.'),
  ssidName: L('Name of the Wi-Fi', 'Tên Wi-Fi'),
  ssidVlan: L('VLAN of “{name}”', 'VLAN của “{name}”'),
  ssidAdd: L('Another Wi-Fi network', 'Thêm một mạng Wi-Fi'),
  ssidLong: L('A Wi-Fi name has at most 32 letters.', 'Tên Wi-Fi dài tối đa 32 chữ.'),
  ssidTaken: L('It already sends a network with that name.', 'Nó đã phát một mạng tên như vậy rồi.'),

  // --- Spanning tree and PoE
  stpTick: L('Look for circles and close one port in each', 'Tìm các vòng tròn và đóng một cổng trong mỗi vòng'),
  stpOff: L('Off: a circle would go unnoticed, and one broadcast would run in it for ever.', 'Đang tắt: có vòng tròn cũng không ai biết, và một gói broadcast sẽ chạy mãi trong đó.'),
  stpClosed: L('Closed right now: {ports}', 'Đang đóng: {ports}'),
  stpOpen: L('It has not had to close any port.', 'Nó chưa phải đóng cổng nào.'),
  poeFed: L('It feeds', 'Đang cấp điện cho'),
  poeHungry: L('Gets no power: the budget is spent', 'Không được cấp điện: đã hết công suất'),
  poeEmpty: L('Nothing here needs power through its cable.', 'Ở đây không có gì cần điện qua dây.'),

  // --- Live tables
  macNote: L('Who was heard on which port.', 'Nghe thấy ai ở cổng nào.'),
  macEmpty: L('Empty. It fills up as soon as somebody speaks.', 'Trống. Có ai lên tiếng là nó ghi lại ngay.'),
  leasesEmpty: L('Nobody has asked yet.', 'Chưa ai xin.'),
  leasesFull: L('Used up! Whoever comes next gets nothing.', 'Hết sạch! Ai đến sau sẽ không có địa chỉ.'),
  natNote: L('Outside, all of them are {ip}. The port number tells whom an answer belongs to.', 'Nhìn từ bên ngoài, tất cả đều là {ip}. Số cổng cho biết câu trả lời là của ai.'),
  natEmpty: L('None at the moment.', 'Lúc này chưa có.'),
  stranger: L('unknown', 'không rõ'),

  // --- Builders
  newDepartment: L('New department', 'Phòng ban mới'),
  newBranch: L('New branch', 'Chi nhánh mới'),
  departmentNote: L('Switches, cables, VLAN and addresses come with it.', 'Kèm sẵn switch, dây, VLAN và địa chỉ.'),
  branchNote: L('Another site with a router of its own, joined to head office.', 'Một nơi khác có router riêng, nối về trụ sở.'),
  ownVlan: L('A VLAN of its own', 'Có VLAN riêng'),
  pcs: L('Desktop computers', 'Máy tính để bàn'),
  laptops: L('Laptops', 'Laptop'),
  mobiles: L('Tablets, smartphones', 'Máy tính bảng, di động'),
  phones: L('Desk phones', 'Điện thoại bàn'),
  printers: L('Printers', 'Máy in'),
  cameras: L('Cameras', 'Camera'),
  servers: L('Servers', 'Máy chủ'),
  withWifi: L('With Wi-Fi', 'Có Wi-Fi'),
  uplink: L('Plug it into', 'Cắm vào'),
  uplinkAuto: L('whatever suits best', 'chỗ nào hợp nhất'),
  usesServers: L('Its people also work with the servers of the company', 'Người ở đây dùng cả máy chủ của công ty'),
  head: L('Head office', 'Trụ sở'),
  link: L('Joined by', 'Nối bằng'),
  linkVpn: L('Tunnel (VPN)', 'Đường hầm (VPN)'),
  linkLine: L('Its own fibre', 'Cáp quang riêng'),
  needsHead: L('A branch needs a head office. Put a router or a firewall down first, or build a department.', 'Chi nhánh cần có trụ sở. Hãy đặt một router hoặc tường lửa trước, hoặc dựng một phòng ban.'),
  buildDepartment: L('Build the department', 'Dựng phòng ban'),
  buildBranch: L('Build the branch', 'Dựng chi nhánh'),
  badCount: L('A whole number from 0 to {most}. For more, build another one next to it.', 'Một số nguyên từ 0 đến {most}. Muốn nhiều hơn thì dựng thêm một phòng bên cạnh.'),
  nobody: L('An empty department? Give it at least one machine.', 'Phòng trống à? Hãy cho nó ít nhất một máy.'),
  built: L('Built: {name}', 'Đã dựng: {name}'),

  // --- The room
  designs: L('Design', 'Thiết kế'),
  jobs: L('Tasks', 'Nhiệm vụ'),
  goals: L('Three goals', 'Ba mục tiêu'),
  goalsNote: L('Build whatever you like. The lab is done when all three are true at the same time. What came with a template or a file does not count.', 'Bạn muốn dựng gì cũng được. Bài lab hoàn thành khi cả ba điều đúng cùng một lúc. Những gì có sẵn trong mẫu hay trong tệp thì không tính.'),
  goalsDone: L('Done! Go on building as long as you like. There is no limit.', 'Xong rồi! Bạn cứ dựng tiếp thoải mái. Không có giới hạn nào cả.'),
  goalAreas: L('Two departments of your own, in different VLANs', 'Hai phòng ban do bạn dựng, ở hai VLAN khác nhau'),
  goalMachines: L('At least ten machines of your own', 'Ít nhất mười máy do bạn thêm vào'),
  goalWell: L('Everybody can work', 'Ai cũng làm việc được'),
  goalNow: L('now: {count}', 'hiện có: {count}'),
  goalBad: L('in trouble: {count}', 'đang trục trặc: {count}'),
  advice: L('What a colleague would say', 'Lời khuyên của đồng nghiệp'),
  adviceNone: L('Nothing to complain about.', 'Không có gì để chê.'),
  adviceEmpty: L('Start from a template below, or drag the first device into the picture.', 'Hãy bắt đầu từ một mẫu bên dưới, hoặc kéo thiết bị đầu tiên vào hình.'),
  thisDesign: L('Name of this design', 'Tên thiết kế này'),
  saved: L('Saved in this browser by itself.', 'Tự động lưu trong trình duyệt này.'),
  notSaved: L('This browser refuses to store the design. Export it as a file, or it is lost when you leave.', 'Trình duyệt này không chịu lưu thiết kế. Hãy xuất ra tệp, nếu không nó sẽ mất khi bạn rời đi.'),
  myDesigns: L('My designs', 'Thiết kế của tôi'),
  openThis: L('Open: {name}', 'Mở: {name}'),
  openNow: L('open now', 'đang mở'),
  newDesign: L('New design', 'Thiết kế mới'),
  newName: L('My network {count}', 'Mạng của tôi {count}'),
  deleteThis: L('Delete: {name}', 'Xoá: {name}'),
  deleteAsk: L('Delete “{name}” for good?', 'Xoá hẳn “{name}”?'),
  loseAsk: L('“{name}” could not be saved. Leave it and lose it?', 'Không lưu được “{name}”. Bỏ nó để mở cái khác?'),
  loseYes: L('Yes, lose it', 'Đồng ý, bỏ nó'),
  deleteYes: L('Yes, delete it', 'Đồng ý, xoá'),
  keep: L('Keep it', 'Giữ lại'),
  templates: L('Start from a template', 'Bắt đầu từ mẫu có sẵn'),
  templatesNote: L('Opens as a new design. What you have now stays saved.', 'Mẫu mở thành một thiết kế mới. Thiết kế hiện tại vẫn được lưu.'),
  export: L('Export as a file', 'Xuất ra tệp'),
  import: L('Import a file', 'Nhập từ tệp'),
  badFile: L('“{name}” is not a design from this studio, or it is damaged. Nothing was changed.', '“{name}” không phải thiết kế của xưởng này, hoặc đã bị hỏng. Chưa có gì thay đổi.'),
  unreadable: L('“{name}” could not be read any more. It is still in the list.', 'Không đọc được “{name}” nữa. Nó vẫn còn trong danh sách.'),
  restartAsk: L('Put everything back the way it was and forget what you did?', 'Đưa mọi thứ về như ban đầu và bỏ hết những gì bạn đã làm?'),
} as const;

export const APP_TEXT: Record<App | 'any', LocalizedText> = {
  any: WORDS.anything,
  web: L('web', 'web'),
  dns: L('names (DNS)', 'tên miền (DNS)'),
  print: L('printing', 'in ấn'),
  voice: L('calls', 'cuộc gọi'),
  video: L('camera pictures', 'hình camera'),
  files: L('files', 'tệp'),
  ping: L('ping', 'ping'),
  vpn: L('tunnels (VPN)', 'đường hầm (VPN)'),
};
export const APPS = Object.keys(APP_TEXT) as (App | 'any')[];

export const LIGHT_TEXT: Record<Lamp, LocalizedText> = {
  dark: L('no light', 'không sáng đèn'),
  waking: L('waking up', 'đang thức dậy'),
  blocked: L('closed by Spanning Tree', 'Spanning Tree đang đóng'),
  up: L('light is on', 'đèn sáng'),
};
export const LIGHT_COLOR: Record<Lamp, string> = { dark: '#2a3163', waking: '#ffd166', blocked: '#ff9a3d', up: '#3ddc97' };

export const SOURCE_TEXT: Record<RouteSource, LocalizedText> = {
  connected: L('its own network', 'mạng của nó'),
  static: L('by hand', 'gõ tay'),
  tunnel: L('tunnel', 'đường hầm'),
  ospf: L('learned (OSPF)', 'học được (OSPF)'),
  provider: L('from the provider', 'từ nhà mạng'),
};

export const TUNNEL_TEXT: Record<ReturnType<Box['tunnelState']>, LocalizedText> = {
  up: L('It works.', 'Đang chạy.'),
  'one-sided': L('The other end knows nothing about it, so it throws the packets away.', 'Đầu bên kia không biết gì về nó, nên vứt bỏ các gói tin.'),
  'no-address': L('One of the two ends has no public address yet.', 'Một trong hai đầu chưa có địa chỉ công khai.'),
};

export const MEDIA_TEXT: Record<Media, LocalizedText> = {
  copper: L('Copper (RJ45)', 'Dây đồng (RJ45)'),
  fibre: L('Fibre (SFP)', 'Cáp quang (SFP)'),
  air: L('Radio', 'Sóng'),
};

/** For the names of new departments, in this order. */
export const DEPARTMENTS: LocalizedText[] = [
  L('Accounting', 'Kế toán'),
  L('Sales', 'Kinh doanh'),
  L('Engineering', 'Kỹ thuật'),
  L('Customer care', 'Chăm sóc khách hàng'),
  L('Marketing', 'Marketing'),
  L('Human resources', 'Nhân sự'),
  L('Warehouse', 'Kho'),
  L('Management', 'Ban giám đốc'),
  L('Legal', 'Pháp chế'),
  L('Design', 'Thiết kế'),
];
export const BRANCHES: LocalizedText[] = [L('Đà Nẵng branch', 'Chi nhánh Đà Nẵng'), L('Huế branch', 'Chi nhánh Huế'), L('Cần Thơ branch', 'Chi nhánh Cần Thơ'), L('Hải Phòng branch', 'Chi nhánh Hải Phòng'), L('Nha Trang branch', 'Chi nhánh Nha Trang')];

/** The first of these names that no department has yet. When all are taken, they start over with a number. */
export function freeName(plan: Plan, names: readonly LocalizedText[]): LocalizedText {
  const taken = new Set(plan.areas.flatMap(({ name }) => Object.values(textOf(name))));
  const free = (name: LocalizedText) => !taken.has(name.en) && !taken.has(name.vi);
  for (let round = 1; ; round += 1) {
    const found = names.map((name) => (round === 1 ? name : L(`${name.en} ${round}`, `${name.vi} ${round}`))).find(free);
    if (found) return found;
  }
}

export const nameOf = (plan: Plan, id: string): LocalizedText => {
  const device = find(plan, id);
  return device ? textOf(device.name) : WORDS.gone;
};

/** `Switch 2, port 14`. A machine with a single socket needs no number. */
export function portText(device: Device | undefined, port: string): LocalizedText {
  if (!device) return WORDS.gone;
  const { en, vi } = textOf(device.name);
  if (modelOf(device).ports.length <= 1) return L(en, vi);
  const label = port.toUpperCase();
  return portMedia(device, port) === 'fibre' ? L(`${en}, fibre port ${label}`, `${vi}, cổng quang ${label}`) : L(`${en}, port ${label}`, `${vi}, cổng ${label}`);
}

interface VlanInfo {
  vlan: number;
  name: LocalizedText;
}

const vlansSeen = new WeakMap<Plan, VlanInfo[]>();

/** Every VLAN that a design speaks of, with the department it belongs to. A design never changes, so this is worked out once for each. */
export function vlansOf(plan: Plan): VlanInfo[] {
  const known = vlansSeen.get(plan);
  if (known) return known;
  const numbers = new Set([NATIVE_VLAN]);
  const homes = new Map<number, LocalizedText>();
  for (const { vlan, name } of plan.areas) {
    if (vlan === null) continue;
    numbers.add(vlan);
    if (!homes.has(vlan)) homes.set(vlan, textOf(name));
  }
  for (const { box } of plan.devices) {
    if (!box) continue;
    for (const { key } of box.interfaces) if (key.startsWith('vlan:')) numbers.add(Number(key.slice(5)));
    for (const mode of Object.values(box.ports)) if (typeof mode === 'number') numbers.add(mode);
    for (const { vlan } of box.ssids) numbers.add(vlan);
  }
  const list = [...numbers]
    .sort((a, b) => a - b)
    .map((vlan) => {
      const home = homes.get(vlan);
      return { vlan, name: vlan === NATIVE_VLAN ? WORDS.vlanUsual : home ? L(`VLAN ${vlan} (${home.en})`, `VLAN ${vlan} (${home.vi})`) : L(`VLAN ${vlan}`, `VLAN ${vlan}`) };
    });
  vlansSeen.set(plan, list);
  return list;
}

export const vlanText = (plan: Plan, vlan: number): LocalizedText => vlansOf(plan).find((entry) => entry.vlan === vlan)?.name ?? L(`VLAN ${vlan}`, `VLAN ${vlan}`);

/** For a number that is offered, yet used nowhere so far. */
export const newVlanText = (vlan: string): LocalizedText => L(`VLAN ${vlan} (new)`, `VLAN ${vlan} (mới)`);

/** What a port does right now, in a few words. */
export function modeText(plan: Plan, mode: PortMode | undefined): LocalizedText {
  if (mode === undefined) return WORDS.nothing;
  if (typeof mode === 'number') return vlanText(plan, mode);
  return mode === 'auto' ? WORDS.modeAuto : mode === 'trunk' ? WORDS.nowTrunk : WORDS.nowRouted;
}

/** Where a box has an address: `VLAN 20 (Sales)`, `Port WAN1`. */
export function placeText(plan: Plan, key: InterfaceKey): LocalizedText {
  if (key.startsWith('vlan:')) return vlanText(plan, Number(key.slice(5)));
  const port = key.slice(5).toUpperCase();
  return L(`Port ${port}`, `Cổng ${port}`);
}

interface NetworkInfo {
  cidr: string;
  name: LocalizedText;
}

const networksSeen = new WeakMap<Plan, NetworkInfo[]>();

/** Every network that some box has an address in, with something to remember it by. The tiny ones between two routers are left out. */
export function knownNetworks(plan: Plan): NetworkInfo[] {
  const known = networksSeen.get(plan);
  if (known) return known;
  const seen = new Map<string, LocalizedText>();
  for (const { key, cidr } of networksOf(plan)) {
    if (seen.has(cidr) || (parseCidr(cidr)?.prefix ?? 32) >= 30) continue;
    const place = placeText(plan, key);
    seen.set(cidr, L(`${cidr}, ${place.en}`, `${cidr}, ${place.vi}`));
  }
  const list = [...seen].map(([cidr, name]) => ({ cidr, name }));
  networksSeen.set(plan, list);
  return list;
}
