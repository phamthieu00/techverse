import { L, type LocalizedText } from '@techverse/i18n';

/** What stands in the rack and on the desks of one small company. All of it is data; `world.ts` makes it work. */

export type RackId = 'ont' | 'router' | 'core' | 'panel' | 'acc1' | 'acc2' | 'srv' | 'nas' | 'ups';
export type OfficeId = 'pc1' | 'pc2' | 'phone' | 'printer' | 'camera' | 'ap' | 'tablet' | 'guest' | 'laptop';
export type DeviceId = 'internet' | RackId | OfficeId;
export type SwitchId = 'core' | 'acc1' | 'acc2';

/** `acc1:3` is port 3 of the first access switch. */
export type PortRef = `${DeviceId}:${string}`;
export const deviceOf = (port: PortRef): DeviceId => port.slice(0, port.indexOf(':')) as DeviceId;
export const portName = (port: PortRef): string => port.slice(port.indexOf(':') + 1);

export type Media = 'copper' | 'fibre' | 'air';

export type VlanId = 10 | 20 | 30 | 40 | 50;
export const VLANS: Record<VlanId, { name: LocalizedText; color: string }> = {
  10: { name: L('Office', 'Văn phòng'), color: '#4fd1ff' },
  20: { name: L('Servers', 'Máy chủ'), color: '#c4a1ff' },
  30: { name: L('Phones', 'Điện thoại'), color: '#8be36b' },
  40: { name: L('Cameras', 'Camera'), color: '#ff9a3d' },
  50: { name: L('Guests', 'Khách'), color: '#ffd166' },
};
export const VLAN_IDS: readonly VlanId[] = [10, 20, 30, 40, 50];

/** How a switch port treats VLANs: it belongs to one, or it is a trunk that carries all of them, each frame with its tag. */
export type PortMode = VlanId | 'trunk';

export type App = 'web' | 'dns' | 'print' | 'voice' | 'video' | 'ping';

export interface PortSpec {
  name: string;
  media: Media;
  /** Looks like a network socket and is not one. */
  console?: boolean;
}

/** Something a person or a machine needs from the network, over and over. */
export interface Need {
  id: string;
  app: App;
  label: LocalizedText;
  /** A name goes through DNS first; an address does not. */
  name?: string;
  ip?: string;
}

export type DeviceKind = 'internet' | 'ont' | 'router' | 'switch' | 'panel' | 'host' | 'ap' | 'ups';

export interface DeviceSpec {
  id: DeviceId;
  kind: DeviceKind;
  name: LocalizedText;
  /** One or two sentences for the inspector. */
  what: LocalizedText;
  ports: PortSpec[];
  /** Where its electricity comes from. `own` is a battery, or somebody else's problem. */
  power: 'ups' | 'mains' | 'poe' | 'own' | 'none';
  watts: number;
  /** Time to start, in milliseconds of simulated time. */
  boot: number;
  mac?: string;
  /** Hosts only. */
  needs?: Need[];
  serves?: App[];
}

const rj45 = (names: string[]): PortSpec[] => names.map((name) => ({ name, media: 'copper' as const }));
const fibre = (names: string[]): PortSpec[] => names.map((name) => ({ name, media: 'fibre' as const }));
const count = (n: number, prefix = ''): string[] => Array.from({ length: n }, (_, index) => `${prefix}${index + 1}`);

export const PANEL_PORTS = 12;
/** Wall sockets that exist; the other holes of the patch panel lead nowhere yet. */
export const JACKS = 8;

export const IP = {
  server: '192.168.20.10',
  nas: '192.168.20.20',
  printer: '192.168.10.50',
  wan: '203.0.113.10',
  isp: '203.0.113.1',
  website: '198.51.100.80',
} as const;

/** The router has one address in every VLAN, always the first one. */
export const gatewayOf = (vlan: VlanId): string => `192.168.${vlan}.1`;

export const NAMES: Record<string, string> = {
  'erp.paperboat.example': IP.server,
  'www.techverse.example': IP.website,
};

const WEB: Need = { id: 'web', app: 'web', name: 'www.techverse.example', label: L('Websites', 'Trang web') };

export const DEVICES: Record<DeviceId, DeviceSpec> = {
  internet: {
    id: 'internet',
    kind: 'internet',
    name: L('Internet provider', 'Nhà mạng'),
    what: L('The other end of the fibre in the street. It owns the public address `203.0.113.1` and leads to every website.', 'Đầu bên kia của sợi quang ngoài phố. Nhà mạng giữ địa chỉ công khai `203.0.113.1` và dẫn tới mọi trang web.'),
    ports: fibre(['line']),
    power: 'own',
    watts: 0,
    boot: 0,
    mac: '02:00:5e:00:01:01',
  },
  ont: {
    id: 'ont',
    kind: 'ont',
    name: L('Fibre modem (ONT)', 'Modem quang (ONT)'),
    what: L('Turns light from the street into electrical signals on copper, and back. It has no say in where packets go.', 'Đổi ánh sáng từ sợi quang ngoài phố thành tín hiệu điện trên dây đồng, và ngược lại. Nó không quyết định gói tin đi đâu.'),
    ports: [...fibre(['pon']), ...rj45(['lan'])],
    power: 'ups',
    watts: 10,
    boot: 3000,
  },
  router: {
    id: 'router',
    kind: 'router',
    name: L('Router and firewall', 'Router kiêm tường lửa'),
    what: L('The way out of every network. It hands out addresses (DHCP), carries packets between VLANs, decides what may pass, and swaps private addresses for the public one (NAT).', 'Lối ra của mọi mạng. Nó phát địa chỉ (DHCP), chuyển gói giữa các VLAN, quyết định gói nào được qua, và đổi địa chỉ riêng thành địa chỉ công khai (NAT).'),
    ports: [...rj45(['wan', 'lan']), { name: 'con', media: 'copper', console: true }],
    power: 'ups',
    watts: 25,
    boot: 4500,
    mac: '02:00:0a:00:00:01',
  },
  core: {
    id: 'core',
    kind: 'switch',
    name: L('Core switch', 'Switch lõi'),
    what: L('The junction of the building. The servers, the router and the access switches all meet here.', 'Ngã tư của cả toà nhà. Máy chủ, router và các switch truy cập đều gặp nhau ở đây.'),
    ports: [...rj45(count(8)), ...fibre(count(4, 's'))],
    power: 'ups',
    watts: 40,
    boot: 4000,
  },
  panel: {
    id: 'panel',
    kind: 'panel',
    name: L('Patch panel', 'Patch panel'),
    what: L('No electronics at all: every hole is the far end of one cable in the wall. Number 3 here is socket 3 in the office.', 'Không có chút điện tử nào: mỗi lỗ là đầu kia của một sợi dây đi trong tường. Số 3 ở đây chính là ổ số 3 ngoài văn phòng.'),
    ports: [...rj45(count(PANEL_PORTS)), ...rj45(count(JACKS, 'j'))],
    power: 'none',
    watts: 0,
    boot: 0,
  },
  acc1: {
    id: 'acc1',
    kind: 'switch',
    name: L('Access switch 1', 'Switch truy cập 1'),
    what: L('Where the desks come together. It reads MAC addresses to pick the port, keeps VLANs apart, and feeds phones, cameras and Wi-Fi with electricity through the cable (PoE).', 'Nơi các bàn làm việc tụ về. Nó đọc địa chỉ MAC để chọn cổng, giữ các VLAN tách nhau, và cấp điện cho điện thoại, camera, Wi-Fi qua chính sợi dây mạng (PoE).'),
    ports: [...rj45(count(12)), ...fibre(count(2, 's'))],
    power: 'ups',
    watts: 30,
    boot: 4000,
  },
  acc2: {
    id: 'acc2',
    kind: 'switch',
    name: L('Access switch 2', 'Switch truy cập 2'),
    what: L('The twin of access switch 1, with the same plan for its ports. When one of them dies, the cables move to the other.', 'Anh em sinh đôi của switch truy cập 1, các cổng được chia giống hệt. Khi một con hỏng, chỉ việc chuyển dây sang con còn lại.'),
    ports: [...rj45(count(12)), ...fibre(count(2, 's'))],
    power: 'ups',
    watts: 30,
    boot: 4000,
  },
  srv: {
    id: 'srv',
    kind: 'host',
    name: L('Company server', 'Máy chủ công ty'),
    what: L('Runs the accounting software, the telephone exchange, and the DNS server that turns names into addresses for the whole office.', 'Chạy phần mềm kế toán, tổng đài điện thoại, và máy chủ DNS đổi tên thành địa chỉ cho cả văn phòng.'),
    ports: rj45(['eth0']),
    power: 'ups',
    watts: 120,
    boot: 5000,
    mac: '02:00:0a:00:14:0a',
    serves: ['dns', 'web', 'voice'],
  },
  nas: {
    id: 'nas',
    kind: 'host',
    name: L('Storage (NAS)', 'Ổ lưu trữ (NAS)'),
    what: L('A box of disks on the network. The camera records onto it.', 'Một hộp ổ đĩa nối mạng. Camera ghi hình vào đây.'),
    ports: rj45(['eth0']),
    power: 'ups',
    watts: 45,
    boot: 4000,
    mac: '02:00:0a:00:14:14',
    serves: ['video'],
  },
  ups: {
    id: 'ups',
    kind: 'ups',
    name: L('Battery (UPS)', 'Bộ lưu điện (UPS)'),
    what: L('A battery between the wall and the rack. In a power cut it keeps the rack running, and with it everything the switches feed through their cables.', 'Một bộ pin nằm giữa ổ điện và tủ rack. Khi cúp điện, nó giữ cho tủ chạy tiếp, và giữ luôn mọi thứ mà switch cấp điện qua dây mạng.'),
    ports: [],
    power: 'own',
    watts: 0,
    boot: 0,
  },
  pc1: {
    id: 'pc1',
    kind: 'host',
    name: L('Lan, accounting', 'Lan, kế toán'),
    what: L('Needs the accounting software on the company server, and the printer.', 'Cần phần mềm kế toán trên máy chủ công ty, và cần máy in.'),
    ports: rj45(['eth0']),
    power: 'mains',
    watts: 0,
    boot: 3000,
    mac: '02:00:0a:00:0a:01',
    needs: [
      { id: 'erp', app: 'web', name: 'erp.paperboat.example', label: L('Accounting', 'Kế toán') },
      { id: 'print', app: 'print', ip: IP.printer, label: L('Printing', 'In ấn') },
    ],
  },
  pc2: {
    id: 'pc2',
    kind: 'host',
    name: L('Minh, sales', 'Minh, kinh doanh'),
    what: L('Works on websites all day, so everything on the way to the internet has to run.', 'Cả ngày làm việc trên trang web, nên mọi thứ trên đường ra Internet đều phải chạy.'),
    ports: rj45(['eth0']),
    power: 'mains',
    watts: 0,
    boot: 3000,
    mac: '02:00:0a:00:0a:02',
    needs: [WEB],
  },
  phone: {
    id: 'phone',
    kind: 'host',
    name: L('Reception phone', 'Điện thoại lễ tân'),
    what: L('An IP phone. It has no power adapter: its electricity comes through the network cable.', 'Điện thoại IP. Nó không có cục nguồn: điện đi vào qua chính dây mạng.'),
    ports: rj45(['eth0']),
    power: 'poe',
    watts: 6,
    boot: 2500,
    mac: '02:00:0a:00:1e:01',
    needs: [{ id: 'voice', app: 'voice', ip: IP.server, label: L('Calls', 'Cuộc gọi') }],
  },
  printer: {
    id: 'printer',
    kind: 'host',
    name: L('Printer', 'Máy in'),
    what: L('Its address was typed in by hand, so that the computers always find it in the same place.', 'Địa chỉ của nó được gõ tay, để các máy tính luôn tìm thấy nó ở đúng một chỗ.'),
    ports: rj45(['eth0']),
    power: 'mains',
    watts: 0,
    boot: 3000,
    mac: '02:00:0a:00:0a:32',
    serves: ['print'],
  },
  camera: {
    id: 'camera',
    kind: 'host',
    name: L('Door camera', 'Camera cửa'),
    what: L('Fed through its network cable, it sends pictures to the storage box day and night.', 'Lấy điện qua dây mạng, ngày đêm gửi hình về ổ lưu trữ.'),
    ports: rj45(['eth0']),
    power: 'poe',
    watts: 8,
    boot: 2500,
    mac: '02:00:0a:00:28:01',
    needs: [{ id: 'video', app: 'video', ip: IP.nas, label: L('Recording', 'Ghi hình') }],
  },
  ap: {
    id: 'ap',
    kind: 'ap',
    name: L('Wi-Fi access point', 'Bộ phát Wi-Fi'),
    what: L('Turns the cable into radio. It offers two networks, one for staff and one for guests, so its port has to carry both VLANs: a trunk.', 'Biến dây mạng thành sóng. Nó phát hai mạng, một cho nhân viên và một cho khách, nên cổng của nó phải chở được cả hai VLAN: một cổng trunk.'),
    ports: [...rj45(['eth0']), { name: 'air1', media: 'air' }, { name: 'air2', media: 'air' }],
    power: 'poe',
    watts: 15,
    boot: 3500,
  },
  tablet: {
    id: 'tablet',
    kind: 'host',
    name: L('Hà, staff Wi-Fi', 'Hà, Wi-Fi nhân viên'),
    what: L('On the staff Wi-Fi, which is the office VLAN without a cable.', 'Dùng Wi-Fi nhân viên, tức là VLAN văn phòng nhưng không có dây.'),
    ports: [{ name: 'wlan0', media: 'air' }],
    power: 'own',
    watts: 0,
    boot: 0,
    mac: '02:00:0a:00:0a:03',
    needs: [WEB],
  },
  guest: {
    id: 'guest',
    kind: 'host',
    name: L('A guest, guest Wi-Fi', 'Khách, Wi-Fi khách'),
    what: L('May use the internet and nothing else: the router keeps guests away from the company.', 'Được dùng Internet và chỉ thế thôi: router không cho khách đụng vào mạng công ty.'),
    ports: [{ name: 'wlan0', media: 'air' }],
    power: 'own',
    watts: 0,
    boot: 0,
    mac: '02:00:0a:00:32:01',
    needs: [WEB],
  },
  laptop: {
    id: 'laptop',
    kind: 'host',
    name: L('Your laptop', 'Laptop của bạn'),
    what: L('Yours to plug in anywhere: a wall socket, a switch, even straight into the fibre modem.', 'Của bạn, muốn cắm đâu thì cắm: ổ tường, switch, thậm chí thẳng vào modem quang.'),
    ports: rj45(['eth0']),
    power: 'own',
    watts: 0,
    boot: 0,
    mac: '02:00:0a:00:0a:77',
    needs: [WEB],
  },
};

export const DEVICE_IDS = Object.keys(DEVICES) as DeviceId[];
export const RACK_IDS: readonly RackId[] = ['ont', 'router', 'core', 'panel', 'acc1', 'acc2', 'srv', 'nas', 'ups'];
/** In order of priority: the first one that is running becomes the root of the spanning tree. */
export const SWITCH_IDS: readonly SwitchId[] = ['core', 'acc1', 'acc2'];
export const HOST_IDS: readonly DeviceId[] = DEVICE_IDS.filter((id) => DEVICES[id].kind === 'host');
export const isSwitch = (id: DeviceId): id is SwitchId => DEVICES[id].kind === 'switch';

export const portSpec = (port: PortRef): PortSpec | undefined => DEVICES[deviceOf(port)]?.ports.find((entry) => entry.name === portName(port));

/** The other side of a hole in the patch panel. */
export function throughPanel(port: PortRef): PortRef | null {
  const name = portName(port);
  const other: PortRef = `panel:${name.startsWith('j') ? name.slice(1) : `j${name}`}`;
  return portSpec(other) ? other : null;
}

/** Watts one access switch can give away through its cables. The core switch gives none. */
export const POE_BUDGET: Partial<Record<DeviceId, number>> = { acc1: 60, acc2: 60 };

const each = (names: string[], mode: PortMode): Record<string, PortMode> => Object.fromEntries(names.map((name) => [name, mode]));

/** Both access switches use one plan, and so do the labels on them. */
const ACCESS_PLAN: Record<string, PortMode> = { ...each(count(6), 10), 7: 30, 8: 30, 9: 40, 10: 40, 11: 'trunk', 12: 'trunk', ...each(count(2, 's'), 'trunk') };
export const PORT_PLAN: Record<SwitchId, Record<string, PortMode>> = {
  core: { ...each(count(6), 20), 7: 'trunk', 8: 'trunk', ...each(count(4, 's'), 'trunk') },
  acc1: ACCESS_PLAN,
  acc2: ACCESS_PLAN,
};

/** `Access switch 1, port 3`, `Wall socket 3`; just the name for a device with a single socket. */
export function portLabel(port: PortRef): LocalizedText {
  const [id, name] = [deviceOf(port), portName(port)];
  const { en, vi } = DEVICES[id].name;
  if (id === 'panel') return name.startsWith('j') ? L(`Wall socket ${name.slice(1)}`, `Ổ tường ${name.slice(1)}`) : L(`Patch panel, hole ${name}`, `Patch panel, lỗ ${name}`);
  if (DEVICES[id].ports.length === 1) return DEVICES[id].name;
  const shown = name.length <= 2 ? name.toUpperCase() : { wan: 'WAN', lan: 'LAN', con: 'Console', pon: L('Fibre', 'Quang') }[name] ?? name;
  return typeof shown === 'string' ? L(`${en}, port ${shown}`, `${vi}, cổng ${shown}`) : L(`${en}, fibre port`, `${vi}, cổng quang`);
}
