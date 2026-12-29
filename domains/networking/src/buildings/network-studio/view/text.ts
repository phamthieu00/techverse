import { L, type LocalizedText } from '@techverse/i18n';
import type { Cargo } from '../../../live/cargo';
import { same } from '../../../live/parts';
import type { Mood, Studio } from '../engine/studio';
import type { ModelId } from '../model/catalog';
import type { Device } from '../model/plan';

export const TEXT = {
  board: L('The drawing board. Drag a device to move it, drag from its round handle to another device to connect the two.', 'Bản vẽ. Kéo thiết bị để dời nó, kéo từ tay nắm tròn của nó sang thiết bị khác để nối hai bên.'),
  empty: L('Nothing here yet. Take a device from the row above: an internet provider and a router are a good start.', 'Chưa có gì cả. Hãy lấy một thiết bị ở hàng phía trên: nhà mạng và một router là khởi đầu tốt.'),
  lost: L('Everything is out of sight', 'Mọi thứ đang nằm ngoài khung nhìn'),
  device: L('{name}, {model}. {state}', '{name}, {model}. {state}'),
  area: L('Area {name}, devices: {count}', 'Khu vực {name}, số thiết bị: {count}'),
  handle: L('Drag from here to connect', 'Kéo từ đây để nối dây'),
  keys: L('With the keyboard: arrow keys go from device to device, Shift adds to the selection, Alt moves the device. Enter opens it, C takes a cable, Delete removes it, Ctrl+D duplicates it, Ctrl+Z undoes.', 'Dùng bàn phím: phím mũi tên đi từ thiết bị này sang thiết bị khác, giữ Shift để chọn thêm, giữ Alt để dời thiết bị. Enter để mở, C để cầm dây, Delete để xoá, Ctrl+D để nhân bản, Ctrl+Z để hoàn tác.'),

  // The toolbar
  tools: L('Tools', 'Công cụ'),
  undo: L('Undo', 'Hoàn tác'),
  redo: L('Redo', 'Làm lại'),
  play: L('Go on', 'Chạy tiếp'),
  pause: L('Pause', 'Tạm dừng'),
  speed: L('Speed', 'Tốc độ'),
  zoomIn: L('Zoom in', 'Phóng to'),
  zoomOut: L('Zoom out', 'Thu nhỏ'),
  fit: L('Show everything', 'Xem toàn bộ'),
  hand: L('What the pointer does', 'Con trỏ dùng để làm gì'),
  move: L('Move', 'Di chuyển'),
  cable: L('Cable', 'Nối dây'),
  several: L('Select', 'Chọn nhiều'),
  copy: L('Duplicate', 'Nhân bản'),
  remove: L('Delete', 'Xoá'),

  storm: L('Broadcast storm', 'Bão broadcast'),
  calm: L('All {people} machines work', 'Cả {people} máy đều chạy tốt'),
  tally: L('{well} of {people} machines work', '{well}/{people} máy chạy tốt'),
  troubled: L('Show who is in trouble', 'Xem máy nào đang trục trặc'),

  tabs: L('Panels', 'Các mục'),
  inspect: L('Details', 'Chi tiết'),
  log: L('Log', 'Nhật ký'),
  now: L('Now', 'Đang làm'),
  gone: L('(removed)', '(đã xoá)'),

  // Cables
  holding: L('One end of the cable is in: {name}. Now choose the other device, or press Esc.', 'Một đầu dây đang ở: {name}. Giờ hãy chọn thiết bị kia, hoặc nhấn Esc.'),
  holdingMany: L('You are holding cables from {count} devices. Now choose where they should lead, or press Esc.', 'Bạn đang cầm dây của {count} thiết bị. Giờ hãy chọn nơi chúng dẫn tới, hoặc nhấn Esc.'),
  cableMode: L('Choose the first device, then the second one.', 'Chọn thiết bị thứ nhất, rồi thiết bị thứ hai.'),
  letGo: L('Put the cable away', 'Cất dây đi'),
  someFailed: L('{done} of {count} connected.', 'Đã nối {done}/{count}.'),

  // The row of devices
  devices: L('Devices', 'Thiết bị'),
  listHelp: L('Click to add, or drag one onto the board.', 'Bấm để thêm, hoặc kéo thả vào bản vẽ.'),
  quantity: L('Quantity', 'Số lượng'),
  fewer: L('One fewer', 'Bớt một'),
  more: L('One more', 'Thêm một'),
  add: L('Add {count}: {name}', 'Thêm {count}: {name}'),
  added: L('Added {count}: {name}', 'Đã thêm {count}: {name}'),

  // What the lines and signs mean
  key: L('What dots, lines and keys mean', 'Ý nghĩa của chấm sáng, nét vẽ và phím tắt'),
  plain: L('one network, in the colour of its VLAN', 'một mạng, theo màu của VLAN'),
  trunk: L('trunk: many VLANs in one cable', 'trunk: nhiều VLAN chung một dây'),
  routed: L('routed: from router to router', 'định tuyến: từ router tới router'),
  fibre: L('fibre has a glow', 'cáp quang có viền sáng'),
  radio: L('Wi-Fi', 'Wi-Fi'),
  blocked: L('closed by Spanning Tree', 'Spanning Tree đang đóng'),
  dead: L('no light: one end has no power', 'không sáng đèn: một đầu không có điện'),
} as const;

export const GROUPS: { id: 'network' | 'desk' | 'service'; name: LocalizedText }[] = [
  { id: 'network', name: L('Network', 'Mạng') },
  { id: 'desk', name: L('For people', 'Cho người dùng') },
  { id: 'service', name: L('For everybody', 'Dùng chung') },
];

/** Short enough for a small tile, with a new line where the browser would break Wi-Fi in two. The full names are in the catalog. */
export const TILE: Record<ModelId, LocalizedText> = {
  internet: L('Provider', 'Nhà mạng'),
  'wifi-router': L('Wi-Fi router', 'Router\nWi-Fi'),
  router: L('Router', 'Router'),
  firewall: L('Firewall', 'Tường lửa'),
  'l3-switch': L('Core switch', 'Switch lõi'),
  'switch-8': L('Switch 8', 'Switch 8'),
  'switch-24': L('Switch 24', 'Switch 24'),
  'switch-48': L('Switch 48', 'Switch 48'),
  ap: L('Access point', 'Phát\nWi-Fi'),
  pc: L('Desktop', 'Máy bàn'),
  laptop: L('Laptop', 'Laptop'),
  mobile: L('Mobile', 'Di động'),
  phone: L('Desk phone', 'ĐT bàn'),
  printer: L('Printer', 'Máy in'),
  camera: L('Camera', 'Camera'),
  server: L('Server', 'Máy chủ'),
  nas: L('Storage', 'Lưu trữ'),
};

/** Every kind of traffic there is in the studio, for the legend. */
export const STUDIO_CARGO: readonly Cargo[] = ['dhcp', 'arp', 'dns', 'web', 'files', 'print', 'voice', 'video', 'ping', 'vpn', 'ospf', 'error'];

export type Power = 'off' | 'booting' | 'on';
export type ChipTone = 'good' | 'warn' | 'bad' | 'idle';

/** What stands on the chip under a device. */
export function chipOf(studio: Studio, device: Device, power: Power): { text: LocalizedText; tone: ChipTone } | null {
  if (power === 'off') return device.on ? { text: L('no power', 'không có điện'), tone: 'bad' } : { text: L('off', 'tắt'), tone: 'idle' };
  if (power === 'booting') return { text: L('starting…', 'khởi động…'), tone: 'warn' };
  const address = studio.hosts.get(device.id)?.address;
  if (!address) {
    const ip = studio.addressOf(device.id);
    return ip === null ? null : { text: same(ip), tone: 'good' };
  }
  switch (address.state) {
    case 'bound':
      return { text: same(address.ip), tone: 'good' };
    case 'self':
      return { text: same(address.ip), tone: 'bad' };
    case 'conflict':
      return { text: L(`${address.ip} taken!`, `${address.ip} trùng!`), tone: 'bad' };
    case 'checking':
      return { text: same(`${address.ip}?`), tone: 'warn' };
    case 'asking':
      return { text: L('asking for an IP…', 'đang xin IP…'), tone: 'warn' };
    case 'none':
      return { text: L('no IP address', 'chưa có IP'), tone: 'idle' };
  }
}

export const portsUsed = (used: number, total: number): LocalizedText => L(`${used}/${total} ports`, `${used}/${total} cổng`);

/** The mood in words, for those who listen instead of looking. */
export const MOOD_TEXT: Record<Mood, LocalizedText | null> = {
  good: L('has what it needs', 'có đủ thứ cần'),
  bad: L('something it needs does not work', 'có thứ nó cần đang hỏng'),
  waiting: L('still trying', 'đang thử'),
  idle: null,
};
