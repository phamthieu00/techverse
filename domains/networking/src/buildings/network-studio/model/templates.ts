import { L, type LocalizedText } from '@techverse/i18n';
import { addBranch, addDepartment, freeVlan, usualDepartment, type BranchSpec, type Built, type DepartmentSpec } from './builders';
import { AREA_COLORS, NATIVE_VLAN, type ModelId } from './catalog';
import { addArea, addDevices, allBounds, connectAll, connectDevices, giveVlan, membersOf, patchBox, patchHost, PITCH, rows, setInterface } from './edits';
import { cidrOf, EMPTY, find, type Plan } from './plan';

/** Designs to begin with. They come from the same builders that everybody can use, so each of them can be made by hand as well. */
export interface Template {
  id: string;
  name: LocalizedText;
  what: LocalizedText;
  build(): Plan;
}

/** A template that is refused is a mistake in this file, and the tests build every one of them. */
function sure<T extends object>(made: T | { refusal: LocalizedText }): T {
  if ('refusal' in made) throw new Error((made as { refusal: LocalizedText }).refusal.en);
  return made as T;
}

const wire = (plan: Plan, a: string, b: string): Plan => sure<Extract<ReturnType<typeof connectDevices>, { plan: Plan }>>(connectDevices(plan, a, b)).plan;
type Site = Extract<Built, { plan: Plan }>;
const department = (plan: Plan, name: LocalizedText, spec: Partial<Omit<DepartmentSpec, 'name'>>): Site => sure<Site>(addDepartment(plan, { ...usualDepartment, ...spec, name }));
const branch = (plan: Plan, name: LocalizedText, spec: Omit<BranchSpec, 'name'>): Site => sure<Site>(addBranch(plan, { ...spec, name }));

interface Backbone {
  plan: Plan;
  router: string;
  cores: string[];
}

/** Provider, router or firewall, and the core switches below it, all joined to each other. */
function backbone(model: ModelId, cores: LocalizedText[], name?: LocalizedText): Backbone {
  const line = addDevices(EMPTY, { model: 'internet', at: [{ x: 0, y: 0 }] });
  const gate = addDevices(line.plan, { model, at: [{ x: 0, y: 150 }], name });
  const [router] = gate.ids;
  let plan = wire(gate.plan, line.ids[0], router);
  const ids: string[] = [];
  for (const [index, core] of cores.entries()) {
    const made = addDevices(plan, { model: 'l3-switch', at: [{ x: (index - (cores.length - 1) / 2) * 260, y: 300 }], name: core });
    plan = wire(made.plan, router, made.ids[0]);
    for (const other of ids) plan = wire(plan, other, made.ids[0]);
    ids.push(made.ids[0]);
  }
  return { plan, router, cores: ids };
}

/** One more machine beside the others of an area, on the same switch and in the same VLAN. */
function beside(plan: Plan, area: string, model: ModelId, amount = 1): { plan: Plan; ids: string[] } {
  const members = membersOf(plan, area);
  const hub = members.find((device) => device.model.startsWith('switch'));
  const [left, right, top] = [Math.min(...members.map(({ x }) => x)), Math.max(...members.map(({ x }) => x)), Math.min(...members.map(({ y }) => y))];
  // The gaps in its rows come first, then a new row.
  const columns = Math.round((right - left) / PITCH.x) + 1;
  const free = rows(members.length + amount + columns, { x: left, y: top }, columns).filter((spot) => members.every((device) => Math.hypot(device.x - spot.x, device.y - spot.y) > PITCH.x / 2));
  const added = addDevices(plan, { model, area, at: free.slice(0, amount) });
  const joined = connectAll(added.plan, added.ids, hub?.id ?? '');
  if (joined.refusal) throw new Error(joined.refusal.en);
  return { plan: joined.plan, ids: added.ids };
}

/** Puts the backbone above the middle of the departments, now that it is known where that is. */
function centred(plan: Plan, house: readonly string[]): Plan {
  const frames = [...allBounds(plan)].filter(([id]) => house.includes(id)).map(([, frame]) => frame);
  const loose = plan.devices.filter((device) => device.area === null);
  if (frames.length === 0 || loose.length === 0) return plan;
  const middle = (Math.min(...frames.map((frame) => frame.x)) + Math.max(...frames.map((frame) => frame.x + frame.width))) / 2;
  const by = Math.round(middle - (Math.min(...loose.map((device) => device.x)) + Math.max(...loose.map((device) => device.x))) / 2);
  return { ...plan, devices: plan.devices.map((device) => (device.area === null ? { ...device, x: device.x + by } : device)) };
}

/** Guests get the internet and nothing else. These two lines come first, so no later rule can let them in. */
function onlyInternet(plan: Plan, router: string, vlan: number): Plan {
  const box = find(plan, router)?.box;
  const address = box?.interfaces.find((entry) => entry.key === `vlan:${vlan}`)?.address;
  if (!box || address?.mode !== 'static') return plan;
  const from = cidrOf(address.ip, address.prefix);
  return patchBox(plan, router, { rules: [{ from, to: 'internet', app: 'any', allow: true }, { from, to: 'any', app: 'any', allow: false }, ...box.rules] });
}

const named = (plan: Plan, name: LocalizedText): Plan => ({ ...plan, name });

// --- The designs --------------------------------------------------------------------------------------

function home(): Plan {
  const line = addDevices(EMPTY, { model: 'internet', at: [{ x: 0, y: 0 }] });
  const router = addDevices(line.plan, { model: 'wifi-router', at: [{ x: 0, y: 150 }], box: { ssids: [{ name: 'Home', vlan: NATIVE_VLAN }] } });
  const room = addArea(router.plan, { name: L('Living room', 'Phòng khách'), color: AREA_COLORS[4], vlan: null, x: -174, y: 240 });
  const printer = addDevices(room.plan, { model: 'printer', at: [{ x: 112, y: 328 }], area: room.id });
  const pc = addDevices(printer.plan, { model: 'pc', at: [{ x: 0, y: 328 }], area: room.id, host: { uses: ['internet', printer.ids[0]] } });
  const laptop = addDevices(pc.plan, { model: 'laptop', at: [{ x: -112, y: 328 }], area: room.id, host: { uses: ['internet', printer.ids[0]] } });
  const mobiles = addDevices(laptop.plan, { model: 'mobile', at: [{ x: -112, y: 440 }, { x: 0, y: 440 }, { x: 112, y: 440 }], area: room.id });
  return [...pc.ids, ...printer.ids].reduce((plan, id) => wire(plan, router.ids[0], id), wire(mobiles.plan, line.ids[0], router.ids[0]));
}

function smallOffice(): Plan {
  const office = department(EMPTY, L('Office', 'Văn phòng'), { pcs: 6, laptops: 4, mobiles: 2, phones: 3, printers: 1, servers: 1 });
  return centred(office.plan, [office.area]);
}

function company(): Plan {
  const { plan: base, router, cores: [uplink] } = backbone('firewall', [L('Core switch', 'Switch lõi')]);
  const machines = department(base, L('Server room', 'Phòng máy chủ'), { vlan: 50, pcs: 0, laptops: 0, printers: 0, servers: 2, cameras: 2, uplink });
  const stored = beside(machines.plan, machines.area, 'nas');
  let plan = stored.plan;
  for (const device of membersOf(plan, machines.area)) if (device.model === 'camera') plan = patchHost(plan, device.id, { uses: stored.ids });
  const house = [machines.area];
  for (const [name, spec] of [
    [L('Sales', 'Kinh doanh'), { vlan: 10, pcs: 6, laptops: 4, phones: 4 }],
    [L('Accounting', 'Kế toán'), { vlan: 20, pcs: 6, laptops: 0, phones: 2 }],
    [L('Engineering', 'Kỹ thuật'), { vlan: 30, pcs: 10, laptops: 5 }],
    [L('Human resources', 'Nhân sự'), { vlan: 40, pcs: 4, laptops: 2, phones: 2 }],
  ] as [LocalizedText, Partial<DepartmentSpec>][]) {
    const made = department(plan, name, { ...spec, uplink, usesServers: true });
    plan = made.plan;
    house.push(made.area);
  }
  const guests = department(plan, L('Guests', 'Khách'), { vlan: 90, pcs: 0, laptops: 3, mobiles: 5, printers: 0, uplink });
  return centred(onlyInternet(guests.plan, router, 90), [...house, guests.area]);
}

function twoBranches(): Plan {
  const { plan: base, router, cores: [uplink] } = backbone('router', [L('Core switch', 'Switch lõi')], L('Head office router', 'Router trụ sở'));
  const machines = department(base, L('Server room', 'Phòng máy chủ'), { vlan: 30, pcs: 0, laptops: 0, printers: 0, servers: 2, uplink });
  const sales = department(machines.plan, L('Sales', 'Kinh doanh'), { vlan: 10, pcs: 8, laptops: 3, phones: 3, uplink, usesServers: true });
  const office = department(sales.plan, L('Accounting', 'Kế toán'), { vlan: 20, pcs: 6, laptops: 0, phones: 2, uplink, usesServers: true });
  const middle = centred(office.plan, [machines.area, sales.area, office.area]);
  const north = branch(middle, L('Đà Nẵng branch', 'Chi nhánh Đà Nẵng'), { pcs: 6, laptops: 3, phones: 2, link: 'vpn', head: router, usesServers: true });
  return branch(north.plan, L('Hải Phòng branch', 'Chi nhánh Hải Phòng'), { pcs: 5, laptops: 2, phones: 2, link: 'line', head: router, usesServers: true }).plan;
}

function campus(): Plan {
  const { plan: base, cores } = backbone('router', [L('Core switch A', 'Switch lõi A'), L('Core switch B', 'Switch lõi B')]);
  const [uplink, spare] = cores;
  let plan = base;
  const house: string[] = [];
  for (const [name, spec] of [
    [L('Data centre', 'Phòng máy chủ'), { vlan: 50, pcs: 0, laptops: 0, printers: 0, servers: 3 }],
    [L('Administration', 'Phòng hành chính'), { vlan: 10, pcs: 8, laptops: 2, phones: 5, usesServers: true }],
    [L('Library', 'Thư viện'), { vlan: 20, pcs: 10, laptops: 8, mobiles: 4, cameras: 2, usesServers: true }],
    [L('Computer lab', 'Phòng thực hành'), { vlan: 30, pcs: 30, laptops: 0, usesServers: true }],
    [L('Lecture halls', 'Giảng đường'), { vlan: 40, pcs: 3, laptops: 18, mobiles: 12, cameras: 4, printers: 0, usesServers: true }],
  ] as [LocalizedText, Partial<DepartmentSpec>][]) {
    const made = department(plan, name, { ...spec, uplink });
    plan = made.plan;
    house.push(made.area);
    // Every building hangs on both core switches. Spanning tree keeps one of the two ways closed until it is needed.
    for (const device of membersOf(plan, made.area)) if (device.model.startsWith('switch')) plan = wire(plan, spare, device.id);
  }
  return centred(plan, house);
}

function enterprise(): Plan {
  const { plan: base, router, cores: [uplink] } = backbone('firewall', [L('Core switch', 'Switch lõi')], L('Head office firewall', 'Tường lửa trụ sở'));
  // The core switch routes between the departments itself, and learns the way out from the firewall by OSPF.
  let plan = setInterface(base, uplink, { key: `vlan:${NATIVE_VLAN}`, address: { mode: 'static', ip: '192.168.1.2', prefix: 24 } });
  // Guests are different: their network ends at the firewall, and the core switch only passes it on.
  plan = giveVlan(plan, router, 90);
  const house: string[] = [];
  const add = (name: LocalizedText, spec: Partial<DepartmentSpec>): string => {
    const made = department(plan, name, { vlan: freeVlan(plan), usesServers: house.length > 0, ...spec, uplink });
    plan = made.plan;
    house.push(made.area);
    return made.area;
  };
  const machines = add(L('Data centre', 'Trung tâm dữ liệu'), { pcs: 0, laptops: 0, printers: 0, servers: 8 });
  plan = beside(plan, machines, 'nas', 2).plan;
  add(L('Sales', 'Kinh doanh'), { pcs: 30, laptops: 10, phones: 12, printers: 2 });
  add(L('Accounting', 'Kế toán'), { pcs: 24, laptops: 0, phones: 6, printers: 2 });
  add(L('Engineering', 'Kỹ thuật'), { pcs: 44, laptops: 16, printers: 2 });
  add(L('Customer service', 'Chăm sóc khách hàng'), { pcs: 24, laptops: 0, phones: 24, printers: 1 });
  add(L('Human resources', 'Nhân sự'), { pcs: 10, laptops: 6, phones: 4, printers: 1 });
  add(L('Warehouse', 'Nhà kho'), { pcs: 4, laptops: 0, mobiles: 10, cameras: 12, printers: 1 });
  add(L('Guests', 'Khách'), { vlan: 90, pcs: 0, laptops: 4, mobiles: 12, printers: 0, usesServers: false });
  plan = centred(onlyInternet(plan, router, 90), house);
  plan = branch(plan, L('Đà Nẵng branch', 'Chi nhánh Đà Nẵng'), { pcs: 12, laptops: 4, phones: 4, link: 'vpn', head: router, usesServers: true }).plan;
  plan = branch(plan, L('Cần Thơ branch', 'Chi nhánh Cần Thơ'), { pcs: 8, laptops: 3, phones: 2, link: 'vpn', head: router, usesServers: true }).plan;
  return branch(plan, L('Factory', 'Nhà máy'), { pcs: 10, laptops: 2, phones: 4, link: 'line', head: router, usesServers: true }).plan;
}

export const TEMPLATES: Template[] = [
  {
    id: 'empty',
    name: L('Empty floor', 'Mặt bằng trống'),
    what: L('Nothing at all: every device is up to you.', 'Chưa có gì cả: mọi thiết bị đều do bạn chọn.'),
    build: () => EMPTY,
  },
  {
    id: 'home',
    name: L('Home or café', 'Nhà ở hoặc quán cà phê'),
    what: L('One Wi-Fi router does everything for a computer, a printer and a few phones.', 'Một router Wi-Fi lo tất cả cho một máy tính, một máy in và vài chiếc điện thoại.'),
    build: () => named(home(), L('Home or café', 'Nhà ở hoặc quán cà phê')),
  },
  {
    id: 'small-office',
    name: L('Small office', 'Văn phòng nhỏ'),
    what: L('A router, one switch with PoE and a dozen people who share a printer and a server.', 'Một router, một switch có PoE và khoảng chục người dùng chung một máy in và một máy chủ.'),
    build: () => named(smallOffice(), L('Small office', 'Văn phòng nhỏ')),
  },
  {
    id: 'company',
    name: L('Company with four departments', 'Công ty bốn phòng ban'),
    what: L('Every department has its own VLAN, a firewall decides who may use the servers, and guests get nothing but the internet.', 'Mỗi phòng ban một VLAN riêng, tường lửa quyết định ai được dùng máy chủ, còn khách thì chỉ có Internet.'),
    build: () => named(company(), L('Company with four departments', 'Công ty bốn phòng ban')),
  },
  {
    id: 'branches',
    name: L('Head office and two branches', 'Trụ sở và hai chi nhánh'),
    what: L('One branch is joined by a VPN through the internet, the other by a fibre of its own.', 'Một chi nhánh nối về bằng VPN qua Internet, chi nhánh kia bằng một sợi quang riêng.'),
    build: () => named(twoBranches(), L('Head office and two branches', 'Trụ sở và hai chi nhánh')),
  },
  {
    id: 'campus',
    name: L('School with a double core', 'Trường học có lõi kép'),
    what: L('Every building hangs on two core switches, so you can switch one of them off and watch spanning tree open the other way.', 'Mỗi khu nhà nối vào cả hai switch lõi, nên bạn có thể tắt một cái và xem Spanning Tree mở đường còn lại.'),
    build: () => named(campus(), L('School with a double core', 'Trường học có lõi kép')),
  },
  {
    id: 'enterprise',
    name: L('Enterprise', 'Tập đoàn'),
    what: L('Seven departments, a data centre, guests, two branches by VPN and a factory by fibre: more than 300 machines in one picture.', 'Bảy bộ phận, một trung tâm dữ liệu, mạng cho khách, hai chi nhánh qua VPN và một nhà máy qua cáp quang: hơn 300 máy trong một bức hình.'),
    build: () => named(enterprise(), L('Enterprise', 'Tập đoàn')),
  },
];
