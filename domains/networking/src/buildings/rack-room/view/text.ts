import { L, type LocalizedText } from '@techverse/i18n';
import type { Cargo } from '../../../live/cargo';
import { same } from '../../../live/parts';
import { LIVE } from '../../../live/text';
import { DEVICES, VLANS, type DeviceId, type PortMode } from '../office/hardware';
import type { Lamp, World } from '../office/world';

export const TEXT = {
  ...LIVE,

  scene: L('The rack and the office. Drag from one hole to another to plug a cable in, drag a plugged end away to pull it out.', 'Tủ rack và văn phòng. Kéo từ lỗ này sang lỗ khác để cắm dây, kéo đầu dây ra ngoài để rút.'),
  play: L('Go on', 'Chạy tiếp'),
  pause: L('Pause', 'Tạm dừng'),
  speed: L('Speed', 'Tốc độ'),
  storm: L('Broadcast storm', 'Bão broadcast'),
  dark: L('Power cut', 'Cúp điện'),
  calm: L('Everyone can work', 'Ai cũng làm việc được'),
  trouble: L('In trouble: {count}', 'Đang trục trặc: {count}'),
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

  neighbours: L('Neighbours it knows (ARP)', 'Hàng xóm nó đã biết (ARP)'),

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

  restartAsk: L('Put the rack back the way it was and forget what you did?', 'Đưa tủ rack về như ban đầu và bỏ hết những gì bạn đã làm?'),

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

/** The kinds of traffic there are in this office, for the legend. */
export const RACK_CARGO: readonly Cargo[] = ['dhcp', 'arp', 'dns', 'web', 'print', 'voice', 'video', 'ping', 'error'];

/** What stands on the chip under a device. */
export function addressText(world: World, id: DeviceId): { text: LocalizedText; tone: 'good' | 'warn' | 'bad' | 'idle' } | null {
  const host = world.hosts.get(id);
  if (!host) return null;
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
