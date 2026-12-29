import { L } from '@techverse/i18n';
import { parseCidr, type Cidr } from '../../../sim/addr';
import type { Studio } from '../engine/studio';
import { AREA_COLORS } from '../model/catalog';
import { addArea, addDevices, patchBox, patchHost, removeDevices, rows, setInterface, unplug } from '../model/edits';
import { cableAt, cablesOf, deviceOf, EMPTY, farPort, find, freeNetwork, gatewayIn, networksOf, overlap, type Plan } from '../model/plan';
import { edit, join, networkOf, works, type StudioJob } from './types';

// --- Two companies become one ----------------------------------------------------------------

/**
 * Paper Boat and Blue Kite both bought a router and left its network at
 * 192.168.1.0/24, like everybody. The fibre between them has been laid; all that
 * is left to do is what the fibre cannot do.
 */
const COMPANIES = (() => {
  const paper = addArea(EMPTY, { name: 'Paper Boat', color: AREA_COLORS[0], vlan: null, x: -420, y: 60 });
  const kite = addArea(paper.plan, { name: 'Blue Kite', color: AREA_COLORS[3], vlan: null, x: 420, y: 60 });
  const line = addDevices(kite.plan, { model: 'internet', at: [{ x: 60, y: 0 }] });
  const guard = addDevices(line.plan, { model: 'firewall', at: [{ x: -300, y: 170 }], area: paper.id, name: L('Paper Boat firewall', 'Tường lửa Paper Boat') });
  const router = addDevices(guard.plan, { model: 'router', at: [{ x: 420, y: 170 }], area: kite.id, name: L('Blue Kite router', 'Router Blue Kite') });
  const hubs = addDevices(router.plan, { model: 'switch-24', at: [{ x: -300, y: 320 }], area: paper.id });
  const others = addDevices(hubs.plan, { model: 'switch-24', at: [{ x: 420, y: 320 }], area: kite.id });
  const nas = addDevices(others.plan, { model: 'nas', at: [{ x: -76, y: 480 }], area: paper.id, name: L('Paper Boat files', 'Kho tệp Paper Boat') });
  const orders = addDevices(nas.plan, {
    model: 'server',
    at: [{ x: 644, y: 480 }],
    area: kite.id,
    name: L('Blue Kite orders', 'Máy chủ đơn hàng Blue Kite'),
    host: { addressing: { mode: 'static', ip: '192.168.1.10', prefix: 24, gateway: '192.168.1.1', dns: '192.168.1.1' } },
  });
  const sailors = addDevices(orders.plan, { model: 'pc', at: rows(3, { x: -412, y: 480 }, 3), area: paper.id, host: { uses: ['internet', nas.ids[0]] } });
  const buyer = addDevices(sailors.plan, { model: 'pc', at: [{ x: -412, y: 592 }], area: paper.id, name: L('Purchasing', 'Phòng Mua hàng'), host: { uses: ['internet', nas.ids[0], orders.ids[0]] } });
  const flyers = addDevices(buyer.plan, { model: 'pc', at: rows(4, { x: 308, y: 480 }, 3), area: kite.id, host: { uses: ['internet', orders.ids[0], nas.ids[0]] } });
  let { plan } = flyers;
  plan = join(join(plan, line.ids[0], guard.ids[0]), line.ids[0], router.ids[0]);
  plan = join(join(plan, guard.ids[0], hubs.ids[0]), router.ids[0], others.ids[0]);
  for (const id of [...nas.ids, ...sailors.ids, ...buyer.ids]) plan = join(plan, id, hubs.ids[0]);
  for (const id of [...orders.ids, ...flyers.ids]) plan = join(plan, id, others.ids[0]);
  plan = join(plan, guard.ids[0], router.ids[0]);
  const home = gatewayIn('192.168.1', 'vlan:1');
  plan = setInterface(setInterface(plan, guard.ids[0], home), router.ids[0], home);
  plan = patchBox(plan, router.ids[0], { ospf: false });
  plan = patchBox(plan, guard.ids[0], {
    rules: [
      { from: 'any', to: 'internet', app: 'any', allow: true },
      { from: '192.168.1.0/24', to: 'any', app: 'any', allow: true },
      { from: 'any', to: 'any', app: 'any', allow: false },
    ],
  });
  return {
    plan,
    guard: guard.ids[0],
    router: router.ids[0],
    nas: nas.ids[0],
    orders: orders.ids[0],
    buyer: buyer.ids[0],
    flyers: flyers.ids,
    paper: new Set([...sailors.ids, ...buyer.ids]),
  };
})();

/** Two boxes that both claim the same addresses. The two ends of one cable may, because they share it. */
function clashes(plan: Plan): boolean {
  const all = networksOf(plan);
  return all.some((one, index) => all.slice(index + 1).some((other) => {
    if (one.device.id === other.device.id || !overlap(parseCidr(one.cidr) as Cidr, parseCidr(other.cidr) as Cidr)) return false;
    const cable = cableAt(plan, `${one.device.id}:${one.key.slice(5)}`);
    return !(one.key.startsWith('port:') && cable !== undefined && farPort(cable, one.device.id) === `${other.device.id}:${other.key.slice(5)}`);
  }));
}

export const theMerger: StudioJob = {
  id: 'the-merger',
  scored: true,
  mode: 'state',
  setup: () => COMPANIES.plan,
  spares: (_studio, device) => !COMPANIES.paper.has(device),
  brief: L(
    'Paper Boat has bought Blue Kite. The fibre between the two offices is in place and its light is on, yet neither side can use anything on the other. Blue Kite is closed today, so you may take its network apart. Paper Boat is working: whatever breaks there costs points.',
    'Paper Boat vừa mua lại Blue Kite. Sợi quang giữa hai văn phòng đã kéo xong và đèn đã sáng, vậy mà không bên nào dùng được gì của bên kia. Hôm nay Blue Kite nghỉ, nên bạn được tháo tung mạng của họ. Còn Paper Boat đang làm việc: hỏng thứ gì ở đó là bị trừ điểm.',
  ),
  debrief: L(
    'Every merger of two networks goes through these four questions. Are the addresses different? Has anybody typed in an old one? Does each router know the way to the other side? And does the firewall agree? Asking them in this order saves a night of guessing.',
    'Lần sáp nhập mạng nào cũng đi qua bốn câu hỏi này. Địa chỉ hai bên có khác nhau không? Có máy nào còn địa chỉ cũ gõ tay không? Router mỗi bên có biết đường sang bên kia không? Và tường lửa có đồng ý không? Hỏi theo đúng thứ tự đó, bạn đỡ được cả một đêm đoán mò.',
  ),
  objectives: [
    {
      id: 'overlap',
      text: L('Both offices use the same addresses. Give Blue Kite a network of its own.', 'Hai văn phòng đang dùng cùng một dải địa chỉ. Hãy cho Blue Kite một mạng riêng.'),
      hint: L('Compare the network of VLAN 1 on both routers. To a computer at Paper Boat, `192.168.1.10` is a neighbour in its own room, so it never even asks the router. Change the address and the DHCP range on the router of Blue Kite, for instance to `192.168.2.1`.', 'So sánh mạng của VLAN 1 trên hai router. Với một máy ở Paper Boat, `192.168.1.10` là hàng xóm cùng phòng, nên nó chẳng bao giờ hỏi tới router. Hãy đổi địa chỉ và dải DHCP trên router của Blue Kite, chẳng hạn thành `192.168.2.1`.'),
      done: (studio) => !clashes(studio.plan),
      move: (studio) => {
        if (clashes(studio.plan)) edit(studio, (plan) => setInterface(plan, COMPANIES.router, gatewayIn(freeNetwork(plan, 2), 'vlan:1')));
      },
    },
    {
      id: 'orders',
      text: L('In its new network, the people of Blue Kite can use their order server.', 'Trong mạng mới, người của Blue Kite dùng được máy chủ đơn hàng của họ.'),
      hint: L('The computers ask for a new address by themselves within half a minute. The server doesn\'t: its address was typed in by hand years ago.', 'Các máy tính tự xin địa chỉ mới trong vòng nửa phút. Máy chủ thì không: địa chỉ của nó được gõ tay từ nhiều năm trước.'),
      done: (studio) => {
        // What worked a second ago in the old network says nothing about the new one.
        const old = networkOf(studio, COMPANIES.nas);
        const moved = [COMPANIES.orders, ...COMPANIES.flyers].every((id) => ![null, old].includes(networkOf(studio, id)));
        return !clashes(studio.plan) && moved && COMPANIES.flyers.every((id) => works(studio, id, COMPANIES.orders));
      },
      move: (studio) => {
        if (find(studio.plan, COMPANIES.orders)?.host?.addressing.mode === 'static') edit(studio, (plan) => patchHost(plan, COMPANIES.orders, { addressing: { mode: 'dhcp' } }));
      },
    },
    {
      id: 'road',
      text: L('Purchasing at Paper Boat can open the order server of Blue Kite.', 'Phòng Mua hàng của Paper Boat mở được máy chủ đơn hàng của Blue Kite.'),
      hint: L('Look at the route table of the firewall. Does it contain the new network of Blue Kite? Routers tell each other about their networks when both speak OSPF. Otherwise you write a static route on both sides.', 'Xem bảng định tuyến của tường lửa. Trong đó có mạng mới của Blue Kite không? Các router tự báo cho nhau về mạng của mình khi cả hai cùng bật OSPF. Nếu không, bạn phải viết route tĩnh ở cả hai bên.'),
      done: (studio) => works(studio, COMPANIES.buyer, COMPANIES.orders),
      move: (studio) => {
        if (!find(studio.plan, COMPANIES.router)?.box?.ospf) edit(studio, (plan) => patchBox(plan, COMPANIES.router, { ospf: true }));
      },
    },
    {
      id: 'files',
      text: L('Everybody at Blue Kite can use the files of Paper Boat.', 'Mọi người ở Blue Kite dùng được kho tệp của Paper Boat.'),
      hint: L('Purchasing gets through in one direction, so the way is fine. In the other direction somebody says no. Read the rules of the firewall from top to bottom: the first one that fits decides.', 'Phòng Mua hàng đi được chiều bên này, nghĩa là đường đi không có vấn đề. Ở chiều ngược lại có ai đó không cho qua. Đọc các quy tắc của tường lửa từ trên xuống: quy tắc khớp đầu tiên sẽ quyết định.'),
      done: (studio) => COMPANIES.flyers.every((id) => works(studio, id, COMPANIES.nas)),
      move: (studio) => {
        const [from, to] = [networkOf(studio, COMPANIES.flyers[0]), networkOf(studio, COMPANIES.nas)];
        const rules = find(studio.plan, COMPANIES.guard)?.box?.rules;
        if (!from || !to || !rules || clashes(studio.plan) || rules.some((rule) => rule.allow && rule.from === from && rule.to === to)) return;
        edit(studio, (plan) => patchBox(plan, COMPANIES.guard, { rules: [{ from, to, app: 'files', allow: true }, ...rules] }));
      },
    },
  ],
};

// --- Forty new desks ----------------------------------------------------------------------------

const ACCESS_POINTS = 10;
const CAMERAS = 13;

/** A floor that was planned for forty addresses, and a warehouse that asks for 254 W of a switch with 250. */
const GROWTH = (() => {
  const line = addDevices(EMPTY, { model: 'internet', at: [{ x: 0, y: 0 }] });
  const router = addDevices(line.plan, { model: 'router', at: [{ x: 0, y: 150 }] });
  const old = addArea(router.plan, { name: L('First floor', 'Tầng một'), color: AREA_COLORS[0], vlan: null, x: -700, y: 260 });
  const depot = addArea(old.plan, { name: L('Warehouse', 'Nhà kho'), color: AREA_COLORS[4], vlan: null, x: 60, y: 260 });
  const fresh = addArea(depot.plan, { name: L('New team', 'Nhóm mới'), color: AREA_COLORS[2], vlan: null, x: 800, y: 260 });
  const first = addDevices(fresh.plan, { model: 'switch-24', at: [{ x: -400, y: 340 }], area: old.id });
  const second = addDevices(first.plan, { model: 'switch-24', at: [{ x: 340, y: 340 }], area: depot.id });
  const third = addDevices(second.plan, { model: 'switch-48', at: [{ x: 1240, y: 340 }], area: fresh.id });
  const veterans = addDevices(third.plan, { model: 'pc', at: rows(24, { x: -680, y: 500 }, 6), area: old.id });
  const radios = addDevices(veterans.plan, { model: 'ap', at: rows(ACCESS_POINTS, { x: 60, y: 500 }, 6), area: depot.id, box: { ssids: [{ name: 'Warehouse', vlan: 1 }] } });
  const cameras = addDevices(radios.plan, { model: 'camera', at: rows(CAMERAS, { x: 60, y: 836 }, 6), area: depot.id });
  let { plan } = cameras;
  for (let index = 0; index < 4; index += 1) {
    plan = addDevices(plan, { model: 'mobile', at: [{ x: 172 + index * 112, y: 724 }], area: depot.id, name: L(`Scanner ${index + 1}`, `Máy quét ${index + 1}`), host: { ssid: 'Warehouse' } }).plan;
  }
  const people = addDevices(plan, { model: 'pc', at: rows(40, { x: 850, y: 500 }, 8), area: fresh.id });
  plan = join(join(people.plan, line.ids[0], router.ids[0]), router.ids[0], first.ids[0]);
  plan = join(plan, first.ids[0], second.ids[0]);
  for (const id of veterans.ids) plan = join(plan, id, first.ids[0]);
  for (const id of [...radios.ids, ...cameras.ids]) plan = join(plan, id, second.ids[0]);
  for (const id of people.ids) plan = join(plan, id, third.ids[0]);
  plan = setInterface(plan, router.ids[0], { key: 'vlan:1', address: { mode: 'static', ip: '192.168.1.1', prefix: 24 }, dhcp: { first: '192.168.1.20', last: '192.168.1.63', dns: '' } });
  return { plan, router: router.ids[0], first: first.ids[0], third: third.ids[0], cameras: cameras.ids, people: people.ids };
})();

const seated = (studio: Studio): number => GROWTH.people.filter((id) => works(studio, id, 'internet')).length;

export const fortyNewDesks: StudioJob = {
  id: 'forty-new-desks',
  scored: true,
  mode: 'state',
  setup: () => GROWTH.plan,
  brief: L(
    'Forty new people start today. Their desks, their computers and a large new switch are ready, and still nobody on the new team is online. The warehouse has a complaint of its own. The first floor is working and must not notice anything: whatever breaks costs points.',
    'Hôm nay có bốn mươi người mới đi làm. Bàn, máy tính và một switch lớn mới tinh đều đã sẵn sàng, vậy mà cả nhóm mới chưa ai có mạng. Nhà kho cũng có một lời phàn nàn riêng. Tầng một đang làm việc và không được ảnh hưởng gì: hỏng thứ gì là bị trừ điểm.',
  ),
  debrief: L(
    'Networks rarely break when they grow. They run out: of sockets, of watts, of addresses. All three can be counted beforehand, on one sheet of paper, and that sheet is what a network plan is.',
    'Khi lớn lên, mạng hiếm khi hỏng. Nó cạn: cạn cổng cắm, cạn điện, cạn địa chỉ. Cả ba đều đếm trước được, chỉ trên một tờ giấy, và tờ giấy đó chính là bản quy hoạch mạng.',
  ),
  objectives: [
    {
      id: 'uplink',
      text: L('The first people of the new team get online.', 'Những người đầu tiên của nhóm mới lên được mạng.'),
      hint: L('All the lights on the new switch are green, but follow its cables: where do they lead? On the first floor every copper socket is taken. Look at the ports for fibre.', 'Đèn trên switch mới đều xanh cả, nhưng thử lần theo dây của nó xem: chúng dẫn đi đâu? Ở tầng một mọi cổng đồng đều đã có dây. Hãy nhìn các cổng quang.'),
      done: (studio) => seated(studio) > 0,
      move: (studio) => {
        // Anything of its own that leads on is an uplink; the desks are not.
        if (cablesOf(studio.plan, GROWTH.third).some((cable) => studio.boxes.has(deviceOf(farPort(cable, GROWTH.third))))) return;
        edit(studio, (plan) => join(plan, GROWTH.first, GROWTH.third));
      },
    },
    {
      id: 'range',
      text: L('All forty people of the new team are online.', 'Cả bốn mươi người của nhóm mới đều có mạng.'),
      hint: L('Some got an address and some didn\'t. The router hands out `192.168.1.20` to `192.168.1.63`: how many machines is that enough for? The network itself has room up to 254.', 'Người có địa chỉ, người thì không. Router phát từ `192.168.1.20` tới `192.168.1.63`: chừng đó đủ cho bao nhiêu máy? Bản thân mạng này còn chỗ tới tận 254.'),
      done: (studio) => seated(studio) === GROWTH.people.length,
      move: (studio) => {
        const known = find(studio.plan, GROWTH.router)?.box?.interfaces.find((entry) => entry.key === 'vlan:1');
        if (known?.dhcp && known.dhcp.last !== '192.168.1.250') edit(studio, (plan) => setInterface(plan, GROWTH.router, { ...known, dhcp: { first: '192.168.1.20', last: '192.168.1.250', dns: '' } }));
      },
    },
    {
      id: 'camera',
      text: L('Warehouse: “The last camera has been black since they hung up the new access points.” All 13 cameras are recording.', 'Nhà kho: “Camera cuối cùng tối đen từ lúc họ lắp thêm bộ phát Wi-Fi.” Cả 13 camera đều ghi được hình.'),
      hint: L('The camera is fine and so is its cable. It lives on the power that the switch has left: add up 10 access points at 15 W and 13 cameras at 8 W, and compare with what this switch can give. Another PoE switch has plenty. If it has power and is still black, see whether it has an address.', 'Camera không hỏng, dây cũng không. Nó sống nhờ phần điện mà switch còn lại: cộng 10 bộ phát, mỗi bộ 15 W, với 13 camera, mỗi cái 8 W, rồi so với mức switch này cấp được. Một switch PoE khác còn dư rất nhiều. Nếu đã có điện mà hình vẫn đen, hãy xem nó có địa chỉ chưa.'),
      done: (studio) => GROWTH.cameras.every((id) => works(studio, id, 'internet')),
      move: (studio) => {
        const dark = GROWTH.cameras.find((id) => studio.powerOf(id) === 'off');
        if (!dark) return;
        edit(studio, (plan) => join(cablesOf(plan, dark).reduce((sofar, cable) => unplug(sofar, cable.id), plan), dark, GROWTH.third));
      },
    },
    {
      id: 'all-well',
      text: L('Everybody in the building can work.', 'Mọi người trong toà nhà đều làm việc được.'),
      hint: L('Give them a moment: with so many machines, asking for addresses takes a while. If somebody stays unhappy, click them and read why.', 'Chờ họ một chút: nhiều máy như vậy thì xin địa chỉ cũng mất một lúc. Nếu vẫn còn ai chưa vui, hãy bấm vào và đọc lý do.'),
      done: (studio) => studio.allWell() && studio.plan.devices.length >= GROWTH.plan.devices.length - 1,
      move: () => {},
    },
  ],
};

/** For the tests: the same company without the people who started today. */
export const beforeTheNewTeam = (): Plan => removeDevices(GROWTH.plan, new Set(GROWTH.people));
