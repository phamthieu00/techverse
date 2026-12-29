import { L, type LocalizedText } from '@techverse/i18n';
import type { App } from '../../../live/packets';

/** Everything that can be bought here. A design holds as many of each as somebody cares to add. */

export type Media = 'copper' | 'fibre' | 'air';

export interface PortSpec {
  name: string;
  media: Exclude<Media, 'air'>;
}

export type ModelId =
  | 'internet'
  | 'wifi-router'
  | 'router'
  | 'firewall'
  | 'l3-switch'
  | 'switch-8'
  | 'switch-24'
  | 'switch-48'
  | 'ap'
  | 'pc'
  | 'laptop'
  | 'mobile'
  | 'phone'
  | 'printer'
  | 'camera'
  | 'server'
  | 'nas';

/**
 * `box`: anything that passes frames on, from a plain switch to a firewall. They
 * are one kind, because they differ only in what they are allowed to do.
 */
export type Kind = 'internet' | 'box' | 'host';

export interface Model {
  id: ModelId;
  kind: Kind;
  group: 'network' | 'desk' | 'service';
  name: LocalizedText;
  /** Short enough to be numbered: `Switch 4`. */
  short: LocalizedText;
  /** One or two sentences for the inspector. */
  what: LocalizedText;
  ports: PortSpec[];
  /** Milliseconds until it has started. */
  boot: number;
  /** Boxes: ports with an address of their own, towards a provider. */
  wan?: string[];
  /** Boxes: works with IP addresses, not only with MAC addresses. */
  routes?: boolean;
  /** Boxes: sends out Wi-Fi. Hosts: can use it. */
  radio?: boolean;
  /** Boxes: watts it can give away through its cables. */
  poe?: number;
  /** Has no power plug: these watts have to come through the network cable. */
  draws?: number;
  /** Hosts: what others can get here. */
  serves?: App[];
  /** Hosts: what the person at this machine does with a server or the internet. */
  does?: App;
}

const ports = (media: PortSpec['media'], names: string[]): PortSpec[] => names.map((name) => ({ name, media }));
const count = (n: number, prefix = ''): string[] => Array.from({ length: n }, (_, index) => `${prefix}${index + 1}`);
const copper = (n: number) => ports('copper', count(n));
const fibre = (n: number) => ports('fibre', count(n, 's'));
const socket = ports('copper', ['eth0']);

const LIST: Model[] = [
  {
    id: 'internet',
    kind: 'internet',
    group: 'network',
    name: L('Internet provider', 'Nhà mạng'),
    short: L('Internet', 'Internet'),
    what: L('A line to the internet. It gives every router that is plugged in one public address, and it does not know the private ones.', 'Một đường ra Internet. Nhà mạng cấp cho mỗi router cắm vào một địa chỉ công khai, và không biết gì về các địa chỉ riêng.'),
    ports: [...copper(8), ...fibre(8)],
    boot: 0,
  },
  {
    id: 'wifi-router',
    kind: 'box',
    group: 'network',
    name: L('Wi-Fi router', 'Router Wi-Fi'),
    short: L('Wi-Fi router', 'Router Wi-Fi'),
    what: L('Router, switch and Wi-Fi in one box, as at home. Enough for a café or a small office.', 'Router, switch và Wi-Fi gộp trong một hộp, như ở nhà. Đủ cho một quán cà phê hay văn phòng nhỏ.'),
    ports: [...ports('copper', ['wan']), ...copper(4)],
    boot: 3500,
    wan: ['wan'],
    routes: true,
    radio: true,
  },
  {
    id: 'router',
    kind: 'box',
    group: 'network',
    name: L('Router', 'Router'),
    short: L('Router', 'Router'),
    what: L('Joins networks. It hands out addresses, knows the ways to other networks, and hides private addresses behind its public one.', 'Nối các mạng với nhau. Nó phát địa chỉ, biết đường tới các mạng khác, và giấu địa chỉ riêng sau địa chỉ công khai của mình.'),
    ports: [...ports('copper', ['wan1', 'wan2']), ...copper(4), ...fibre(2)],
    boot: 4500,
    wan: ['wan1', 'wan2'],
    routes: true,
  },
  {
    id: 'firewall',
    kind: 'box',
    group: 'network',
    name: L('Firewall', 'Tường lửa'),
    short: L('Firewall', 'Tường lửa'),
    what: L('A router with a rule book. Fresh from the box it lets every network out to the internet and keeps them apart from each other.', 'Một router kèm quyển nội quy. Lúc mới lắp, nó cho mọi mạng ra Internet và ngăn các mạng với nhau.'),
    ports: [...ports('copper', ['wan1', 'wan2']), ...copper(8), ...fibre(4)],
    boot: 5000,
    wan: ['wan1', 'wan2'],
    routes: true,
  },
  {
    id: 'l3-switch',
    kind: 'box',
    group: 'network',
    name: L('Core switch (layer 3)', 'Switch lõi (layer 3)'),
    short: L('Core', 'Core'),
    what: L('The junction of a large building: a switch that can also route between VLANs, without a detour through the router.', 'Ngã tư của một toà nhà lớn: một switch biết định tuyến giữa các VLAN mà không phải vòng qua router.'),
    ports: [...copper(24), ...fibre(8)],
    boot: 4500,
    routes: true,
  },
  {
    id: 'switch-8',
    kind: 'box',
    group: 'network',
    name: L('Switch, 8 ports', 'Switch 8 cổng'),
    short: L('Switch', 'Switch'),
    what: L('Eight more sockets for a room. It gives no power through its cables.', 'Thêm tám ổ cắm mạng cho một phòng. Nó không cấp điện qua dây.'),
    ports: copper(8),
    boot: 3000,
  },
  {
    id: 'switch-24',
    kind: 'box',
    group: 'network',
    name: L('Switch, 24 ports, PoE', 'Switch 24 cổng, PoE'),
    short: L('Switch', 'Switch'),
    what: L('The usual switch for one department. It feeds phones, cameras and access points through their cables, up to 250 W.', 'Loại switch thường dùng cho một phòng ban. Nó cấp điện cho điện thoại, camera và bộ phát Wi-Fi qua dây mạng, tối đa 250 W.'),
    ports: [...copper(24), ...fibre(4)],
    boot: 4000,
    poe: 250,
  },
  {
    id: 'switch-48',
    kind: 'box',
    group: 'network',
    name: L('Switch, 48 ports, PoE', 'Switch 48 cổng, PoE'),
    short: L('Switch', 'Switch'),
    what: L('For a whole floor. It feeds up to 500 W through its cables.', 'Dành cho cả một tầng. Cấp tối đa 500 W qua dây mạng.'),
    ports: [...copper(48), ...fibre(4)],
    boot: 4000,
    poe: 500,
  },
  {
    id: 'ap',
    kind: 'box',
    group: 'network',
    name: L('Wi-Fi access point', 'Bộ phát Wi-Fi'),
    short: L('Wi-Fi', 'Wi-Fi'),
    what: L('Turns a cable into radio. It has no power plug: a PoE switch has to feed it. It can offer several networks, one per VLAN.', 'Biến dây mạng thành sóng. Nó không có phích điện: phải có switch PoE cấp điện. Nó phát được nhiều mạng, mỗi VLAN một mạng.'),
    ports: socket,
    boot: 3000,
    radio: true,
    draws: 15,
  },
  {
    id: 'pc',
    kind: 'host',
    group: 'desk',
    name: L('Desktop computer', 'Máy tính để bàn'),
    short: L('PC', 'PC'),
    what: L('Somebody works here all day.', 'Có người ngồi làm việc ở đây cả ngày.'),
    ports: socket,
    boot: 2500,
    does: 'web',
  },
  {
    id: 'laptop',
    kind: 'host',
    group: 'desk',
    name: L('Laptop', 'Laptop'),
    short: L('Laptop', 'Laptop'),
    what: L('Works with a cable, and without one it looks for the nearest Wi-Fi. Move it around and see.', 'Dùng dây được, còn không có dây thì nó tìm Wi-Fi gần nhất. Cứ dời nó đi rồi xem.'),
    ports: socket,
    boot: 0,
    radio: true,
    does: 'web',
  },
  {
    id: 'mobile',
    kind: 'host',
    group: 'desk',
    name: L('Tablet or smartphone', 'Máy tính bảng, điện thoại di động'),
    short: L('Mobile', 'Di động'),
    what: L('Wi-Fi only. It joins the nearest access point within reach.', 'Chỉ dùng Wi-Fi. Nó vào bộ phát gần nhất trong tầm sóng.'),
    ports: [],
    boot: 0,
    radio: true,
    does: 'web',
  },
  {
    id: 'phone',
    kind: 'host',
    group: 'desk',
    name: L('Desk phone', 'Điện thoại bàn'),
    short: L('Phone', 'Điện thoại'),
    what: L('An IP phone. It has no power plug: a PoE switch has to feed it.', 'Điện thoại IP. Nó không có phích điện: phải có switch PoE cấp điện.'),
    ports: socket,
    boot: 2000,
    draws: 6,
    does: 'voice',
  },
  {
    id: 'printer',
    kind: 'host',
    group: 'service',
    name: L('Printer', 'Máy in'),
    short: L('Printer', 'Máy in'),
    what: L('Waits for others to print something.', 'Chờ người khác in.'),
    ports: socket,
    boot: 2500,
    serves: ['print'],
  },
  {
    id: 'camera',
    kind: 'host',
    group: 'service',
    name: L('Camera', 'Camera'),
    short: L('Camera', 'Camera'),
    what: L('Sends pictures day and night to a server or a storage box. It is fed through its cable.', 'Ngày đêm gửi hình về máy chủ hoặc ổ lưu trữ. Nó lấy điện qua dây mạng.'),
    ports: socket,
    boot: 2000,
    draws: 8,
    does: 'video',
  },
  {
    id: 'server',
    kind: 'host',
    group: 'service',
    name: L('Server', 'Máy chủ'),
    short: L('Server', 'Máy chủ'),
    what: L('Runs the software of the company and its telephone exchange. Others have to be able to reach it.', 'Chạy phần mềm và tổng đài điện thoại của công ty. Người khác phải tới được nó.'),
    ports: socket,
    boot: 4000,
    serves: ['web', 'voice', 'video', 'files'],
  },
  {
    id: 'nas',
    kind: 'host',
    group: 'service',
    name: L('Storage (NAS)', 'Ổ lưu trữ (NAS)'),
    short: L('Storage', 'Ổ lưu trữ'),
    what: L('A box of disks for shared files and for what the cameras record.', 'Một hộp ổ đĩa chứa tệp dùng chung và hình camera ghi lại.'),
    ports: socket,
    boot: 3500,
    serves: ['files', 'video'],
  },
];

export const CATALOG = Object.fromEntries(LIST.map((model) => [model.id, model])) as Record<ModelId, Model>;
export const MODEL_IDS = LIST.map((model) => model.id);

/** How far a radio reaches, in the units of the drawing. */
export const REACH = 380;

/** What the internet offers. The addresses are reserved for examples (RFC 5737). */
export const WEBSITE = { name: 'www.techverse.example', ip: '198.51.100.80' } as const;
/** A telephone exchange that is rented online. */
export const CLOUD_PBX = '198.51.100.90';
export const CLOUD_RECORDER = '198.51.100.91';
export const NAMES: Record<string, string> = { [WEBSITE.name]: WEBSITE.ip };

export const NATIVE_VLAN = 1;
export const MAX_VLAN = 4094;

const HUES = ['#4fd1ff', '#c4a1ff', '#8be36b', '#ff9a3d', '#ffd166', '#ff8ad1', '#7df9c9', '#ff7b7b', '#7c8cff', '#d9e36b', '#5fd6c4', '#e7a6ff'];
/** VLAN 1 is what everybody is in before anybody decides anything, so it has no colour of its own. */
export const vlanColor = (vlan: number): string => (vlan === NATIVE_VLAN ? '#dfe4ff' : HUES[(vlan < 100 && vlan % 10 === 0 ? vlan / 10 - 1 : vlan) % HUES.length]);
export const AREA_COLORS = HUES;
