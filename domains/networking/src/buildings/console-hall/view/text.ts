import { L } from '@techverse/i18n';
import type { OsId } from '../net/model';

/** Who makes the box, what runs on it, and its colour in every drawing. */
export const VENDOR: Record<OsId, { maker: string; os: string; color: string }> = {
  ios: { maker: 'Cisco', os: 'IOS XE', color: '#56c7f5' },
  vrp: { maker: 'Huawei', os: 'VRP', color: '#ff8a8a' },
  junos: { maker: 'Juniper', os: 'Junos', color: '#8edb7c' },
  routeros: { maker: 'MikroTik', os: 'RouterOS 7', color: '#c3a5ff' },
  fortios: { maker: 'Fortinet', os: 'FortiOS', color: '#ffb454' },
};

export const TEXT = {
  // The drawing
  network: L('The network', 'Sơ đồ mạng'),
  drawing: L('The devices and their cables. Choose a device to open its console.', 'Các thiết bị và dây nối. Chọn một thiết bị để mở console của nó.'),
  works: L('{ok} of {all} connections as they should be', '{ok}/{all} kết nối đúng như mong muốn'),
  device: L('{name}, {maker} {model}. Open the console.', '{name}, {maker} {model}. Mở console.'),
  computer: L('{name}, {address}. Open the command prompt.', '{name}, {address}. Mở dòng lệnh.'),
  isOff: L('off', 'đang tắt'),
  noAddress: L('no address', 'chưa có địa chỉ'),
  legend: L('Green light: the link is up. Amber: there is a signal, but Spanning Tree or the bundle keeps the port out of use. Dark: no signal.', 'Đèn xanh: có kết nối. Đèn vàng: có tín hiệu, nhưng Spanning Tree hoặc bó cáp không cho dùng cổng này. Tối: không có tín hiệu.'),

  // Cables and power
  hands: L('Cables and power', 'Dây cáp và nguồn điện'),
  cables: L('Cables', 'Dây cáp'),
  pull: L('Pull out', 'Rút ra'),
  plug: L('Plug in', 'Cắm lại'),
  cable: L('{a} to {b}', '{a} nối {b}'),
  power: L('Power', 'Nguồn điện'),
  powerNote: L('A device comes back with what it has saved, and with nothing else.', 'Thiết bị bật lên với những gì đã lưu, ngoài ra không còn gì khác.'),
  switchOff: L('Switch off {name}', 'Tắt {name}'),
  switchOn: L('Switch on {name}', 'Bật {name}'),

  // The console
  consoles: L('Consoles', 'Các console'),
  screen: L('What {name} has printed', 'Những gì {name} đã in ra'),
  input: L('Command line of {name}', 'Dòng lệnh của {name}'),
  welcome: L('You are connected to the console port of {name}. It speaks {os}.', 'Bạn đang nối vào cổng console của {name}. Thiết bị này chạy {os}.'),
  welcomePc: L('A command prompt on {name}. Try ipconfig, ping or tracert.', 'Dòng lệnh trên {name}. Thử ipconfig, ping hoặc tracert.'),
  dark: L('{name} is switched off. The screen stays dark.', '{name} đang tắt. Màn hình không hiện gì.'),
  help: L('what can come next', 'xem gõ tiếp được gì'),
  finish: L('finish the word', 'gõ nốt từ'),
  again: L('last command', 'lệnh vừa rồi'),
  clear: L('Clear the screen', 'Xoá màn hình'),

  // The panels
  panels: L('What to show', 'Xem gì'),
  tasks: L('Tasks', 'Việc cần làm'),
  checks: L('Checks', 'Kiểm tra'),
  phrases: L('Phrase book', 'Sổ tay lệnh'),
  now: L('Now', 'Đang làm'),
  restartAsk: L('Every device goes back to how you found it, and what you typed is gone.', 'Mọi thiết bị trở lại như lúc bạn mới đến, và những gì bạn đã gõ sẽ mất.'),

  // Checks
  checksNote: L('Tried again after every change. To see where a packet gets lost, open a computer and use ping and tracert.', 'Được thử lại sau mỗi thay đổi. Muốn biết gói tin mất ở đâu, hãy mở một máy tính rồi dùng ping và tracert.'),
  good: L('works', 'chạy được'),
  bad: L('does not work', 'không chạy'),
  closed: L('blocked, as it should be', 'bị chặn, đúng như mong muốn'),
  open: L('gets through, but should not', 'đi lọt, trong khi không được phép'),
  watched: L('Worked before you came', 'Đã chạy từ trước khi bạn đến'),

  // The phrase book
  language: L('Operating system', 'Hệ điều hành'),
  phrasesNote: L('The same intention in five languages. It follows the console that is open.', 'Cùng một ý định, nói bằng năm thứ tiếng. Trang này đổi theo console đang mở.'),
} as const;

/** `GigabitEthernet1/0/1` does not fit beside a cable. */
export const shortPort = (name: string, os: OsId | 'host'): string => {
  if (os === 'vrp') return name.replace('XGigabitEthernet', 'XGE').replace('GigabitEthernet', 'GE');
  return name.replace('TenGigabitEthernet', 'Te').replace('GigabitEthernet', 'Gi');
};

/** The sticker on the box. The host name is configuration and may change. */
export const sticker = (id: string): string => id.toUpperCase();
