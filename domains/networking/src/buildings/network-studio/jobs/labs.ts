import { L } from '@techverse/i18n';
import type { Studio } from '../engine/studio';
import { joinByVpn } from '../model/builders';
import { AREA_COLORS, NATIVE_VLAN } from '../model/catalog';
import { addArea, addDevices, assignVlan, dropDevices, freeLanPorts, giveVlan, patchBox, patchHost, rows, type Point } from '../model/edits';
import { cablesOf, EMPTY, find, modelOf, type Device, type Plan } from '../model/plan';
import { edit, have, isComputer, isGateway, isOnline, isSwitch, join, joined, networkOf, online, pinged, siteOf, vlanOf, works, type StudioJob } from './types';

// --- A department from nothing --------------------------------------------------------------

const ROUTER_AT: Point = { x: 0, y: 170 };
const SWITCH_AT: Point = { x: 0, y: 330 };
const PEOPLE_AT: Point = { x: 0, y: 520 };

/** Only the line of the provider is there, and a room with a name on the door. */
function emptyFloor(): Plan {
  const line = addDevices(EMPTY, { model: 'internet', at: [{ x: 0, y: 0 }] }).plan;
  return addArea(line, { name: L('Sales', 'Kinh doanh'), color: AREA_COLORS[0], vlan: null, x: -130, y: 440 }).plan;
}

const theLine = (plan: Plan) => have(plan, (device) => device.model === 'internet', 'internet', { x: 0, y: 0 });

/** Provider, router and a switch, whatever of it is still missing. */
function backbone(plan: Plan): { plan: Plan; router: string; hub: string } {
  const line = theLine(plan);
  const router = have(line.plan, isGateway, 'router', ROUTER_AT);
  const hub = have(join(router.plan, line.id, router.id), isSwitch, 'switch-24', SWITCH_AT);
  return { plan: join(hub.plan, router.id, hub.id), router: router.id, hub: hub.id };
}

/** A switch with a free socket, and with power to give when that is what it is for. */
function socketFor(plan: Plan, poe: boolean): { plan: Plan; hub: string } {
  const base = backbone(plan);
  const fits = (device: Device) => isSwitch(device) && (!poe || modelOf(device).poe !== undefined) && freeLanPorts(base.plan, device).some((port) => port.media === 'copper') && cablesOf(base.plan, device.id).length > 0;
  const known = base.plan.devices.find(fits);
  if (known) return { plan: base.plan, hub: known.id };
  const more = dropDevices(base.plan, 'switch-24', 1, SWITCH_AT);
  return { plan: join(more.plan, base.hub, more.ids[0]), hub: more.ids[0] };
}

/** Plugs in the computers that stand around, and brings more until there are enough. */
function seat(plan: Plan, people: number): Plan {
  let next = plan;
  const wired = () => next.devices.filter((device) => isComputer(device) && cablesOf(next, device.id).length > 0).length;
  for (const device of plan.devices) {
    if (wired() >= people) return next;
    if (device.model !== 'pc' || cablesOf(next, device.id).length > 0) continue;
    const socket = socketFor(next, false);
    next = join(socket.plan, device.id, socket.hub);
  }
  while (wired() < people) {
    const socket = socketFor(next, false);
    const pc = dropDevices(socket.plan, 'pc', 1, PEOPLE_AT);
    const before = wired();
    next = join(pc.plan, pc.ids[0], socket.hub);
    if (wired() === before) return next;
  }
  return next;
}

const withoutCable = (studio: Studio): Device[] => online(studio).filter((device) => studio.wifiOf(device.id) !== null);

export const firstDepartment: StudioJob = {
  id: 'first-department',
  byHand: true,
  scored: false,
  mode: 'steps',
  setup: emptyFloor,
  brief: L(
    'Paper Boat rents a new floor. So far there is a line from the provider and an empty room for Sales. Order what you need, put it where you like and wire it up: you decide which devices, and how many.',
    'Paper Boat thuê thêm một tầng mới. Hiện mới chỉ có đường dây của nhà mạng và một căn phòng trống cho phòng Kinh doanh. Cần gì cứ lấy, đặt đâu tuỳ bạn, rồi đấu dây: dùng thiết bị nào, bao nhiêu cái, là do bạn quyết định.',
  ),
  debrief: L(
    'Provider, router, switch, people: nearly every office begins like this. The router gives out addresses, the switch gives out sockets, and growing means adding switches, not routers. In the free studio you can now build ten more departments the same way.',
    'Nhà mạng, router, switch, rồi tới người dùng: gần như văn phòng nào cũng bắt đầu như vậy. Router phát địa chỉ, switch cho thêm cổng cắm, và khi đông người thì ta thêm switch chứ không thêm router. Giờ bạn có thể sang xưởng tự do và dựng thêm mười phòng ban nữa theo đúng cách này.',
  ),
  objectives: [
    {
      id: 'router',
      text: L('Take a router and connect it to the provider. It has to get a public address.', 'Lấy một router và nối nó với nhà mạng. Nó phải nhận được một địa chỉ công khai.'),
      hint: L('Click the router in the list of devices, then drag a cable from the provider to it. The studio picks the WAN port by itself. Give the router a few seconds to start.', 'Bấm vào router trong danh sách thiết bị, rồi kéo một sợi dây từ nhà mạng tới nó. Xưởng tự chọn cổng WAN giúp bạn. Chờ router vài giây để khởi động.'),
      done: (studio) => studio.plan.devices.some((device) => isGateway(device) && isOnline(studio, device.id)),
      move: (studio) => edit(studio, (plan) => {
        const line = theLine(plan);
        const router = have(line.plan, isGateway, 'router', ROUTER_AT);
        return join(router.plan, line.id, router.id);
      }),
    },
    {
      id: 'switch',
      text: L('A router has only a few sockets. Add a switch and connect it to the router.', 'Router chỉ có vài cổng. Hãy thêm một switch và nối nó vào router.'),
      hint: L('Any switch will do. The one with 24 ports can also feed devices through their cables (PoE), which will be useful in a moment.', 'Switch nào cũng được. Loại 24 cổng còn cấp được điện cho thiết bị qua dây mạng (PoE), lát nữa sẽ cần tới.'),
      done: (studio) => studio.plan.cables.some(({ a, b }) => studio.isUp(a) && studio.isUp(b) && [[a, b], [b, a]].some(([one, other]) => {
        const [left, right] = [one, other].map((port) => find(studio.plan, port.slice(0, port.indexOf(':'))));
        return left !== undefined && right !== undefined && isSwitch(left) && isGateway(right);
      })),
      move: (studio) => edit(studio, (plan) => backbone(plan).plan),
    },
    {
      id: 'people',
      text: L('Bring in five computers and get all of them online.', 'Đưa vào năm máy tính và cho cả năm lên mạng.'),
      hint: L('Set the quantity to 5 before you click the computer. Then a cable from each one to the switch. You don\'t have to type any address: the router hands them out (DHCP).', 'Đặt số lượng là 5 trước khi bấm vào máy tính. Sau đó nối từng máy vào switch. Bạn không phải gõ địa chỉ nào cả: router tự phát (DHCP).'),
      done: (studio) => online(studio).length >= 5,
      move: (studio) => edit(studio, (plan) => seat(plan, 5)),
    },
    {
      id: 'wifi',
      text: L('Give the room Wi-Fi: a laptop, tablet or phone has to get online without a cable.', 'Phủ Wi-Fi cho căn phòng: phải có một laptop, máy tính bảng hoặc điện thoại lên mạng mà không cần dây.'),
      hint: L('The access point has no power plug. It needs a cable to a switch with PoE: the ones with 24 or 48 ports. Then put a laptop or a mobile near it and don\'t plug it in.', 'Bộ phát Wi-Fi không có phích cắm điện. Nó cần một sợi dây tới switch có PoE: loại 24 hoặc 48 cổng. Sau đó đặt một laptop hoặc thiết bị di động gần nó và đừng cắm dây.'),
      done: (studio) => withoutCable(studio).length > 0,
      move: (studio) => edit(studio, (plan) => {
        const ap = have(plan, (device) => device.model === 'ap', 'ap', { x: 230, y: 330 });
        let next = ap.plan;
        if (cablesOf(next, ap.id).length === 0) {
          const socket = socketFor(next, true);
          next = join(socket.plan, ap.id, socket.hub);
        }
        const { x, y } = find(next, ap.id) as Device;
        const near = (device: Device) => device.model === 'mobile' && Math.hypot(device.x - x, device.y - y) < 300;
        return have(next, near, 'mobile', { x: x + 112, y }).plan;
      }),
    },
    {
      id: 'printer',
      text: L('Add a printer, and let one of the computers print on it.', 'Thêm một máy in, và cho một trong các máy tính in ra đó.'),
      hint: L('Connect the printer to the switch. Then click a computer and tick the printer in the list of what it uses.', 'Nối máy in vào switch. Rồi bấm vào một máy tính và chọn máy in trong danh sách những thứ nó dùng.'),
      done: (studio) => studio.plan.devices.some((device) => device.host?.uses.some((use) => find(studio.plan, use)?.model === 'printer' && works(studio, device.id, use))),
      move: (studio) => edit(studio, (plan) => {
        const printer = have(plan, (device) => device.model === 'printer', 'printer', PEOPLE_AT);
        let next = printer.plan;
        if (cablesOf(next, printer.id).length === 0) {
          const socket = socketFor(next, false);
          next = join(socket.plan, printer.id, socket.hub);
        }
        const reader = next.devices.find((device) => device.model === 'pc' && cablesOf(next, device.id).length > 0);
        if (!reader?.host || reader.host.uses.includes(printer.id)) return next;
        return patchHost(next, reader.id, { uses: [...reader.host.uses, printer.id] });
      }),
    },
    {
      id: 'grow',
      text: L('Sales is doing well. Grow to at least twelve people, and all of them have to be able to work.', 'Phòng Kinh doanh làm ăn tốt. Hãy tăng lên ít nhất mười hai người, và ai cũng phải làm việc được.'),
      hint: L('Select several computers and duplicate them, or add new ones. When the switch is full, connect a second switch to the first one.', 'Chọn nhiều máy tính rồi nhân bản, hoặc thêm máy mới. Khi switch hết cổng, hãy nối thêm một switch thứ hai vào switch thứ nhất.'),
      done: (studio) => studio.tally().people >= 12 && studio.allWell(),
      move: (studio) => edit(studio, (plan) => seat(plan, 12)),
    },
  ],
};

// --- Two departments, then two towns --------------------------------------------------------

const PAYROLL_VLAN = 20;

/** Sales and Accounting on one switch, all in one network, as it happens when nobody has a plan. */
const OFFICE = (() => {
  const line = addDevices(EMPTY, { model: 'internet', at: [{ x: 0, y: 0 }] });
  const router = addDevices(line.plan, { model: 'router', at: [{ x: 0, y: 150 }], name: L('Head office router', 'Router trụ sở') });
  const hub = addDevices(router.plan, { model: 'switch-24', at: [{ x: 0, y: 300 }] });
  const sales = addArea(hub.plan, { name: L('Sales', 'Kinh doanh'), color: AREA_COLORS[0], vlan: null, x: -420, y: 420 });
  const accounting = addArea(sales.plan, { name: L('Accounting', 'Kế toán'), color: AREA_COLORS[3], vlan: null, x: 80, y: 420 });
  const printer = addDevices(accounting.plan, { model: 'printer', at: [{ x: -136, y: 620 }], area: sales.id });
  const sellers = addDevices(printer.plan, { model: 'pc', at: rows(4, { x: -360, y: 508 }, 2), area: sales.id, host: { uses: ['internet', printer.ids[0]] } });
  const server = addDevices(sellers.plan, { model: 'server', at: [{ x: 364, y: 508 }], area: accounting.id, name: L('Payroll server', 'Máy chủ lương') });
  const clerks = addDevices(server.plan, { model: 'pc', at: rows(3, { x: 140, y: 508 }, 2), area: accounting.id, host: { uses: ['internet', server.ids[0]] } });
  let { plan } = clerks;
  plan = join(join(plan, line.ids[0], router.ids[0]), router.ids[0], hub.ids[0]);
  for (const id of [...sellers.ids, ...printer.ids, ...clerks.ids, ...server.ids]) plan = join(plan, id, hub.ids[0]);
  return {
    plan,
    router: router.ids[0],
    printer: printer.ids[0],
    server: server.ids[0],
    clerks: clerks.ids,
    sellers: sellers.ids,
    accounting: accounting.id,
    sales: new Set([...sellers.ids, ...printer.ids]),
    payroll: new Set([...clerks.ids, ...server.ids]),
  };
})();

const apart = (studio: Studio): boolean => {
  const [sales, payroll] = [OFFICE.sales, OFFICE.payroll].map((ids) => new Set([...ids].map((id) => vlanOf(studio, id))));
  return !sales.has(null) && !payroll.has(null) && [...sales].every((vlan) => !payroll.has(vlan));
};

const everybodyWorks = (studio: Studio): boolean => OFFICE.sellers.every((id) => works(studio, id, 'internet')) && OFFICE.clerks.every((id) => works(studio, id, 'internet') && works(studio, id, OFFICE.server));

/** The router that looks after Accounting, whichever one that is by now. */
const headOffice = (studio: Studio): Set<string> => {
  const router = studio.plan.devices.find((device) => isGateway(device) && siteOf(studio, device.id).has(OFFICE.server));
  return router ? siteOf(studio, router.id) : new Set();
};

/** Another router that is online, with at least three people behind it who are online too. */
function branchOf(studio: Studio): Set<string> | null {
  const head = headOffice(studio);
  for (const device of studio.plan.devices) {
    if (!isGateway(device) || head.has(device.id) || !isOnline(studio, device.id)) continue;
    const site = siteOf(studio, device.id);
    if (online(studio).filter(({ id }) => site.has(id)).length >= 3) return site;
  }
  return null;
}

function buildBranch(plan: Plan): Plan {
  const line = theLine(plan);
  const known = line.plan.devices.find((device) => isGateway(device) && device.id !== OFFICE.router);
  if (known) {
    // Somebody has begun already: finish it with what is there.
    const hub = have(join(line.plan, line.id, known.id), (device) => isSwitch(device) && joined(line.plan, device.id, known.id), 'switch-8', { x: known.x, y: known.y + 150 });
    const pcs = dropDevices(join(hub.plan, known.id, hub.id), 'pc', 3, { x: known.x, y: known.y + 330 });
    return pcs.ids.reduce((sofar, id) => join(sofar, id, hub.id), pcs.plan);
  }
  const area = addArea(line.plan, { name: L('Đà Nẵng branch', 'Chi nhánh Đà Nẵng'), color: AREA_COLORS[2], vlan: null, x: 620, y: 80 });
  const router = addDevices(area.plan, { model: 'router', at: [{ x: 850, y: 150 }], area: area.id, name: L('Branch router', 'Router chi nhánh') });
  const hub = addDevices(router.plan, { model: 'switch-8', at: [{ x: 850, y: 300 }], area: area.id });
  const pcs = addDevices(hub.plan, { model: 'pc', at: rows(3, { x: 738, y: 460 }, 3), area: area.id });
  const wired = join(join(pcs.plan, line.id, router.ids[0]), router.ids[0], hub.ids[0]);
  return pcs.ids.reduce((sofar, id) => join(sofar, id, hub.ids[0]), wired);
}

export const secondOffice: StudioJob = {
  id: 'second-office',
  scored: false,
  mode: 'steps',
  setup: () => OFFICE.plan,
  // Accounting has to go down for a moment on its way into a VLAN of its own.
  spares: (_studio, device) => OFFICE.payroll.has(device),
  brief: L(
    'Sales and Accounting share one switch and one network, so everybody can reach the payroll server. Separate the two departments, then open a branch in Đà Nẵng and connect it to head office.',
    'Phòng Kinh doanh và phòng Kế toán dùng chung một switch và một mạng, nên ai cũng tới được máy chủ lương. Hãy tách hai phòng ra, rồi mở một chi nhánh ở Đà Nẵng và nối nó về trụ sở.',
  ),
  debrief: L(
    'A VLAN separates, a router joins, and a rule decides who may pass. Between towns it is the same story with a longer cable: a tunnel through the internet or a leased line. Larger companies repeat these four ideas, only more often.',
    'VLAN để tách, router để nối, và quy tắc quyết định ai được qua. Giữa hai thành phố cũng vẫn là câu chuyện đó, chỉ khác là sợi dây dài hơn: một đường hầm qua Internet hoặc một đường thuê riêng. Công ty lớn cũng chỉ lặp lại bốn ý này, nhiều lần hơn mà thôi.',
  ),
  objectives: [
    {
      id: 'see',
      text: L('See the problem: ping the payroll server from a computer in Sales.', 'Nhìn tận mắt vấn đề: từ một máy tính ở phòng Kinh doanh, ping máy chủ lương.'),
      hint: L('Click a computer in Sales, find the ping tool in its card and choose the payroll server. It answers, although nobody in Sales has any business there.', 'Bấm vào một máy tính ở phòng Kinh doanh, tìm công cụ ping trong thẻ của nó và chọn máy chủ lương. Máy chủ trả lời, dù phòng Kinh doanh chẳng có việc gì ở đó.'),
      done: (studio) => pinged(studio, OFFICE.sales, OFFICE.payroll, 'ok'),
      move: (studio) => studio.ping(OFFICE.sellers[0], studio.addressOf(OFFICE.server) ?? ''),
    },
    {
      id: 'vlan',
      text: L('Put Accounting in a VLAN of its own, computers and server.', 'Đưa phòng Kế toán vào một VLAN riêng, cả máy tính lẫn máy chủ.'),
      hint: L('Click the title of the Accounting area and give it VLAN 20: that sets the switch ports of all its machines. You can also click the switch and set the ports one by one.', 'Bấm vào tên khu vực Kế toán và đặt VLAN 20 cho nó: mọi cổng switch của các máy trong đó sẽ đổi theo. Bạn cũng có thể bấm vào switch và đặt từng cổng một.'),
      done: apart,
      move: (studio) => edit(studio, (plan) => assignVlan(plan, OFFICE.accounting, PAYROLL_VLAN)),
    },
    {
      id: 'gateway',
      text: L('Now Accounting is alone and has no address. Let the router serve the new VLAN too, until everybody can work again.', 'Giờ phòng Kế toán bị cô lập và không có địa chỉ. Hãy để router phục vụ cả VLAN mới, cho tới khi mọi người làm việc lại được.'),
      hint: L('Click the router and add a network for VLAN 20, with DHCP. The cable between router and switch carries both VLANs by itself: with `auto` at both ends it becomes a trunk.', 'Bấm vào router và thêm một mạng cho VLAN 20, có bật DHCP. Sợi dây giữa router và switch tự chở được cả hai VLAN: khi hai đầu đều để `auto`, nó thành đường trunk.'),
      done: (studio) => apart(studio) && everybodyWorks(studio) && networkOf(studio, OFFICE.server) !== null && networkOf(studio, OFFICE.server) !== networkOf(studio, OFFICE.printer),
      move: (studio) => edit(studio, (plan) => [...new Set([...OFFICE.payroll].map((id) => vlanOf(studio, id)))].reduce<Plan>((sofar, vlan) => (vlan === null || vlan === NATIVE_VLAN ? sofar : giveVlan(sofar, OFFICE.router, vlan)), plan)),
    },
    {
      id: 'guard',
      text: L('The router joins what the VLANs keep apart. Add a rule so that Sales can no longer reach Accounting, and check it with a ping.', 'Router lại nối những gì VLAN vừa tách. Hãy thêm một quy tắc để phòng Kinh doanh không tới được phòng Kế toán nữa, rồi kiểm tra bằng một lệnh ping.'),
      hint: L('Click the router and open its rules: from the network of Sales to the network of Accounting, any kind of traffic, block. Then ping the payroll server from Sales again. This time it has to fail, while both departments still have the internet.', 'Bấm vào router và mở phần quy tắc: từ mạng của Kinh doanh tới mạng của Kế toán, mọi loại dữ liệu, chặn. Rồi lại ping máy chủ lương từ phòng Kinh doanh. Lần này phải thất bại, còn Internet thì cả hai phòng vẫn dùng được.'),
      done: (studio) => studio.plan.devices.some((device) => device.box?.rules.some((rule) => !rule.allow)) && pinged(studio, OFFICE.sales, OFFICE.payroll, 'lost') && everybodyWorks(studio),
      move: (studio) => {
        const [from, to] = [networkOf(studio, OFFICE.sellers[0]), networkOf(studio, OFFICE.server)];
        const rules = find(studio.plan, OFFICE.router)?.box?.rules;
        if (!from || !to || !rules) return;
        if (!rules.some((rule) => !rule.allow && rule.from === from && rule.to === to)) edit(studio, (plan) => patchBox(plan, OFFICE.router, { rules: [{ from, to, app: 'any', allow: false }, ...rules] }));
        studio.ping(OFFICE.sellers[0], studio.addressOf(OFFICE.server) ?? '');
      },
    },
    {
      id: 'branch',
      text: L('Open the branch: a router of its own on the internet, and at least three computers behind it that are online.', 'Mở chi nhánh: một router riêng nối ra Internet, và sau nó ít nhất ba máy tính đang có mạng.'),
      hint: L('Build it like the first department: provider, router, switch, computers. The form “New branch” does it in one go, and joins it to head office as well.', 'Dựng giống như phòng ban đầu tiên: nhà mạng, router, switch, máy tính. Biểu mẫu “Chi nhánh mới” làm hết trong một lần, và nối luôn về trụ sở.'),
      done: (studio) => branchOf(studio) !== null,
      move: (studio) => {
        // Three computers that are still starting are on their way: no need for three more.
        const waiting = studio.plan.devices.filter(isComputer).length - online(studio).length;
        const begun = studio.plan.devices.some((device) => isGateway(device) && device.id !== OFFICE.router);
        if (!begun || waiting < 3) edit(studio, buildBranch);
      },
    },
    {
      id: 'join',
      text: L('Join the two offices. From the branch, ping a machine at head office by its private address.', 'Nối hai văn phòng. Từ chi nhánh, hãy ping một máy ở trụ sở bằng địa chỉ riêng của nó.'),
      hint: L('Two ways. A VPN: on each of the two routers, add a tunnel to the other one with the networks behind it. Or a leased line: a fibre from router to router, where OSPF tells each side about the other. Then ping the printer in Sales.', 'Có hai cách. VPN: trên mỗi router, thêm một đường hầm tới router kia cùng các mạng phía sau nó. Hoặc đường thuê riêng: một sợi quang từ router này sang router kia, OSPF sẽ báo cho mỗi bên biết về bên còn lại. Rồi ping máy in ở phòng Kinh doanh.'),
      done: (studio) => {
        const branch = branchOf(studio);
        return branch !== null && pinged(studio, branch, headOffice(studio), 'ok');
      },
      move: (studio) => {
        const branch = branchOf(studio);
        const router = studio.plan.devices.find((device) => isGateway(device) && branch?.has(device.id));
        const caller = branch && online(studio).find(({ id }) => branch.has(id));
        if (!router || !caller) return;
        const linked = joined(studio.plan, router.id, OFFICE.router) || router.box?.tunnels.some((tunnel) => tunnel.peer === OFFICE.router);
        if (!linked) edit(studio, (plan) => joinByVpn(plan, OFFICE.router, router.id));
        studio.ping(caller.id, studio.addressOf(OFFICE.printer) ?? '');
      },
    },
  ],
};
