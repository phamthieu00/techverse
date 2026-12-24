import { L, type LocalizedText } from '@techverse/i18n';
import { DEVICES, VLANS, type DeviceId, type PortMode } from '../office/hardware';
import type { Packet } from '../office/packets';
import type { Lamp, World } from '../office/world';

export const TEXT = {
  scene: L('The rack and the office. Drag from one hole to another to plug a cable in, drag a plugged end away to pull it out.', 'Tủ rack và văn phòng. Kéo từ lỗ này sang lỗ khác để cắm dây, kéo đầu dây ra ngoài để rút.'),
  play: L('Go on', 'Chạy tiếp'),
  pause: L('Pause', 'Tạm dừng'),
  speed: L('Speed', 'Tốc độ'),
  storm: L('Broadcast storm', 'Bão broadcast'),
  dark: L('Power cut', 'Cúp điện'),
  calm: L('Everyone can work', 'Ai cũng làm việc được'),
  trouble: L('In trouble: {count}', 'Đang trục trặc: {count}'),
  legend: L('What the dots carry', 'Chấm sáng chở gì'),
  legendAnswer: L('hollow: an answer', 'chấm rỗng: câu trả lời'),
  breaker: L('Breaker', 'Cầu dao'),
  breakerOff: L('Cut the power of the building', 'Ngắt điện cả toà nhà'),
  breakerOn: L('Switch the power back on', 'Đóng điện trở lại'),
  outletPull: L('Pull the power plug: {name}', 'Rút phích điện: {name}'),
  outletPlug: L('Put the power plug back: {name}', 'Cắm lại phích điện: {name}'),
  device: L('{name}. {state}', '{name}. {state}'),
  street: L('Internet', 'Internet'),

  tabs: L('Panels', 'Các mục'),
  tasks: L('Tasks', 'Nhiệm vụ'),
  experiments: L('Try it', 'Thử xem'),
  inspect: L('Device', 'Thiết bị'),
  log: L('Log', 'Nhật ký'),
  now: L('Now', 'Đang làm'),

  holding: L('You are holding a cable. One end is in: {port}. Click a free hole, or press Esc.', 'Bạn đang cầm một sợi dây. Một đầu đang ở: {port}. Bấm vào một lỗ trống, hoặc nhấn Esc.'),
  putAway: L('Put the cable away', 'Cất dây đi'),
  pull: L('Pull the cable out', 'Rút dây ra'),
  startCable: L('Plug a cable in here', 'Cắm một sợi dây vào đây'),
  finishCable: L('Plug the other end in here', 'Cắm đầu kia vào đây'),
  otherPorts: L('With the keyboard: the arrow keys go from port to port.', 'Dùng bàn phím: phím mũi tên chuyển từ cổng này sang cổng khác.'),

  port: L('Its network port', 'Cổng mạng của nó'),
  leadsTo: L('Leads to', 'Dẫn tới'),
  endsAt: L('ends at: {port}', 'dừng ở: {port}'),
  noCable: L('no cable', 'không có dây'),
  console: L('This is the console port: for a serial cable from a laptop to set the router up. It looks the same and carries no network.', 'Đây là cổng console: để cắm cáp serial từ laptop vào cấu hình router. Trông giống hệt nhưng không chở mạng.'),
  vlan: L('VLAN of this port', 'VLAN của cổng này'),
  trunk: L('Trunk: all VLANs, each frame with a tag', 'Trunk: mọi VLAN, mỗi khung tin có nhãn'),

  address: L('IP address', 'Địa chỉ IP'),
  network: L('network', 'mạng'),
  machine: L('machine', 'máy'),
  mask: L('Subnet mask', 'Subnet mask'),
  gateway: L('Gateway', 'Gateway'),
  dns: L('DNS server', 'Máy chủ DNS'),
  mac: L('MAC address', 'Địa chỉ MAC'),
  source: L('Where from', 'Từ đâu ra'),
  byDhcp: L('given out by {server} (DHCP)', '{server} cấp (DHCP)'),
  byHand: L('typed in by hand', 'gõ tay'),
  bySelf: L('made up by the machine itself, because no DHCP server answered', 'máy tự đặt, vì không có máy chủ DHCP nào trả lời'),
  noAddress: L('none', 'chưa có'),
  asking: L('asking for one…', 'đang xin…'),
  checking: L('is {ip} free?', '{ip} có ai dùng chưa?'),
  conflict: L('{ip} is taken', '{ip} đã có người dùng'),
  takenBy: L('It belongs to {mac}.', 'Nó thuộc về {mac}.'),
  networkPart: L('{network} is the network, the same for everyone in this VLAN. {host} is this one machine.', '{network} là phần mạng, giống nhau cho mọi máy trong VLAN này. {host} là riêng máy này.'),
  neighbours: L('Neighbours it knows (ARP)', 'Hàng xóm nó đã biết (ARP)'),

  needs: L('What it needs', 'Nó cần gì'),
  fine: L('working', 'đang chạy'),
  broken: L('not working', 'đang hỏng'),
  trying: L('trying…', 'đang thử…'),
  idle: L('not connected yet', 'chưa nối mạng'),

  settings: L('Address setting', 'Cách đặt địa chỉ'),
  automatic: L('Automatic (DHCP)', 'Tự động (DHCP)'),
  manual: L('By hand', 'Tự đặt'),
  apply: L('Apply', 'Áp dụng'),
  badAddress: L('That is not an IPv4 address: four numbers from 0 to 255, with dots between them.', 'Đó không phải địa chỉ IPv4: phải là bốn số từ 0 đến 255, cách nhau bằng dấu chấm.'),

  ping: L('Ping', 'Ping'),
  pingTarget: L('Address to ping', 'Địa chỉ cần ping'),
  pingOk: L('answered', 'có trả lời'),
  pingSent: L('waiting…', 'đang chờ…'),
  website: L('a website', 'một trang web'),
  printer: L('printer', 'máy in'),
  server: L('server', 'máy chủ'),

  power: L('Power', 'Điện'),
  on: L('on', 'đang bật'),
  off: L('off', 'đang tắt'),
  booting: L('starting up…', 'đang khởi động…'),
  fedBy: L('through the network cable, from {port}', 'qua dây mạng, từ {port}'),
  fromUps: L('from the battery unit', 'từ bộ lưu điện'),
  fromMains: L('from the wall', 'từ ổ điện tường'),
  fromOwn: L('its own battery', 'pin của chính nó'),
  noPower: L('no electricity', 'không có điện'),
  unplugPower: L('Pull the power plug', 'Rút phích điện'),
  plugPower: L('Put the power plug back', 'Cắm lại phích điện'),

  macTable: L('MAC table: who was heard on which port', 'Bảng MAC: nghe thấy ai ở cổng nào'),
  macEmpty: L('Empty. It fills up as soon as somebody speaks.', 'Trống. Có ai lên tiếng là nó ghi lại ngay.'),
  poe: L('Power given through cables (PoE)', 'Điện cấp qua dây (PoE)'),
  noPoe: L('This switch gives no power through its cables.', 'Switch này không cấp điện qua dây mạng.'),
  stp: L('Spanning Tree', 'Spanning Tree'),
  stpOn: L('On: it looks for circles and closes one port in each.', 'Đang bật: nó tìm các vòng tròn và đóng một cổng trong mỗi vòng.'),
  stpOff: L('Off: a circle would go unnoticed.', 'Đang tắt: có vòng tròn cũng không ai biết.'),
  turnOn: L('Turn on', 'Bật'),
  turnOff: L('Turn off', 'Tắt'),

  interfaces: L('One address in every network', 'Mỗi mạng một địa chỉ'),
  outside: L('Internet side', 'Phía Internet'),
  leases: L('Addresses given out (DHCP)', 'Địa chỉ đã cấp (DHCP)'),
  leasesEmpty: L('Nobody has asked yet.', 'Chưa ai xin.'),
  nat: L('Connections to the internet (NAT)', 'Kết nối ra Internet (NAT)'),
  natNote: L('Outside, all of them are {ip}. The port number tells the router whom an answer belongs to.', 'Nhìn từ bên ngoài, tất cả đều là {ip}. Số cổng cho router biết câu trả lời là của ai.'),
  natEmpty: L('None at the moment.', 'Lúc này chưa có.'),
  policy: L('Who may start a conversation', 'Ai được mở lời với ai'),

  battery: L('Battery', 'Pin'),
  load: L('Load', 'Tải'),
  left: L('Would last', 'Trụ được'),
  minutes: L('{count} min', '{count} phút'),
  drainNote: L('During a power cut the battery drains 30 times faster than in real life, so that you can watch it.', 'Khi cúp điện, pin tụt nhanh gấp 30 lần ngoài đời để bạn kịp nhìn thấy.'),

  pick: L('Click anything in the picture: a machine, a port, a plug.', 'Bấm vào bất cứ thứ gì trong hình: máy, cổng, phích điện.'),
  logEmpty: L('Nothing has happened yet.', 'Chưa có chuyện gì xảy ra.'),
  logName: L('What has happened', 'Chuyện đã xảy ra'),

  yourJob: L('Your job', 'Việc của bạn'),
  finished: L('Done', 'Hoàn thành'),
  objectives: L('To do', 'Cần làm'),
  tickets: L('All of these have to be true at the same time.', 'Tất cả những điều này phải đúng cùng một lúc.'),
  done: L('done', 'xong'),
  hint: L('Give me a hint', 'Cho tôi một gợi ý'),
  show: L('Do this step for me', 'Làm giúp tôi bước này'),
  cost: L('Every hint costs points.', 'Mỗi gợi ý đều bị trừ điểm.'),
  broke: L('Broken on the way: {count}', 'Đã làm hỏng thêm: {count}'),
  score: L('Score {score} of 100. Hints: {hints}. Things broken on the way: {broken}.', 'Điểm {score}/100. Gợi ý: {hints}. Làm hỏng thêm: {broken}.'),
  restart: L('Start over', 'Làm lại từ đầu'),
  restartAsk: L('Put the rack back the way it was and forget what you did?', 'Đưa tủ rack về như ban đầu và bỏ hết những gì bạn đã làm?'),
  restartYes: L('Yes, start over', 'Đồng ý, làm lại'),
  restartNo: L('Keep going', 'Làm tiếp'),

  guessFirst: L('Guess first. Then we do it and watch.', 'Hãy đoán trước. Rồi ta làm thật và xem.'),
  run: L('Do it', 'Làm thử'),
  watching: L('Watch the picture…', 'Nhìn hình nhé…'),
  right: L('That is what you said.', 'Đúng như bạn đoán.'),
  wrong: L('Not what you expected: “{answer}”', 'Không như bạn đoán: “{answer}”'),
  back: L('Put the office back in order', 'Đưa văn phòng về như cũ'),
  next: L('Next one', 'Thử việc tiếp theo'),
  tried: L('{done} of {total} tried', 'Đã thử {done}/{total}'),
  triedMark: L('tried', 'đã thử'),
  free: L('Or do whatever you like: pull, plug, switch off. The button below puts everything back.', 'Hoặc nghịch tuỳ thích: rút, cắm, tắt. Nút bên dưới đưa mọi thứ về như cũ.'),
} as const;

/** Names short enough for the face of a device. */
const SHORT: Partial<Record<DeviceId, LocalizedText>> = {
  ont: L('Fibre modem', 'Modem quang'),
  router: L('Router', 'Router'),
  srv: L('Server', 'Máy chủ'),
  nas: L('Storage', 'Ổ lưu trữ'),
  ups: L('Battery unit', 'Bộ lưu điện'),
  pc1: L('Lan', 'Lan'),
  pc2: L('Minh', 'Minh'),
  phone: L('Reception', 'Lễ tân'),
  tablet: L('Hà', 'Hà'),
  guest: L('Guest', 'Khách'),
  ap: L('Wi-Fi', 'Wi-Fi'),
};
export const shortName = (id: DeviceId): LocalizedText => SHORT[id] ?? DEVICES[id].name;

export const LAMP_TEXT: Record<Lamp, LocalizedText> = {
  dark: L('No light', 'Không sáng đèn'),
  waking: L('Waking up', 'Đang thức dậy'),
  blocked: L('Blocked by Spanning Tree', 'Spanning Tree đang chặn'),
  up: L('Light is on', 'Đèn sáng'),
};
export const LAMP_COLOR: Record<Lamp, string> = { dark: '#2a3163', waking: '#ffd166', blocked: '#ff9a3d', up: '#3ddc97' };

export function modeText(mode: PortMode): LocalizedText {
  return mode === 'trunk' ? TEXT.trunk : L(`VLAN ${mode}: ${VLANS[mode].name.en}`, `VLAN ${mode}: ${VLANS[mode].name.vi}`);
}

export type Cargo = 'arp' | 'dhcp' | 'dns' | 'web' | 'print' | 'voice' | 'video' | 'ping' | 'error';
export const CARGO: Record<Cargo, { color: string; name: LocalizedText }> = {
  dhcp: { color: '#ff8ad1', name: L('asking for an address (DHCP)', 'xin địa chỉ (DHCP)') },
  arp: { color: '#ffd166', name: L('looking for a neighbour (ARP)', 'tìm hàng xóm (ARP)') },
  dns: { color: '#7df9c9', name: L('looking up a name (DNS)', 'hỏi tên miền (DNS)') },
  web: { color: '#4fd1ff', name: L('web', 'web') },
  print: { color: '#c4a1ff', name: L('printing', 'in ấn') },
  voice: { color: '#8be36b', name: L('voice', 'cuộc gọi') },
  video: { color: '#ff9a3d', name: L('video', 'hình camera') },
  ping: { color: '#ffffff', name: L('ping', 'ping') },
  error: { color: '#ff6b6b', name: L('refusal', 'báo lỗi') },
};
export const cargoOf = (packet: Packet): Cargo => (packet.kind !== 'ip' ? packet.kind : packet.op === 'error' ? 'error' : packet.app);
export const isAnswer = (packet: Packet): boolean => (packet.kind === 'dhcp' ? packet.op === 'offer' || packet.op === 'ack' : packet.op === 'reply' || packet.op === 'error');

/** What stands on the chip under a device. */
export function addressText(world: World, id: DeviceId): { text: LocalizedText; tone: 'good' | 'warn' | 'bad' | 'idle' } | null {
  const host = world.hosts.get(id);
  if (!host) return null;
  const same = (text: string) => L(text, text);
  switch (host.address.state) {
    case 'bound':
      return { text: same(host.address.ip), tone: 'good' };
    case 'self':
      return { text: same(host.address.ip), tone: 'bad' };
    case 'conflict':
      return { text: L(`${host.address.ip} taken!`, `${host.address.ip} trùng!`), tone: 'bad' };
    case 'checking':
      return { text: same(`${host.address.ip}?`), tone: 'warn' };
    case 'asking':
      return { text: L('asking for an IP…', 'đang xin IP…'), tone: 'warn' };
    case 'none':
      return { text: world.powerOf(id) === 'on' ? L('no IP address', 'chưa có IP') : L('off', 'tắt'), tone: 'idle' };
  }
}

/** Whoever has a need that does not work right now. */
export function unhappy(world: World): DeviceId[] {
  return [...world.hosts].filter(([id, host]) => (id !== 'laptop' || world.cableAt('laptop:eth0')) && host.needs.some((need) => need.state === 'bad')).map(([id]) => id);
}
