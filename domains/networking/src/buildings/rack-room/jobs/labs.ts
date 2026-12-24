import { L } from '@techverse/i18n';
import { deviceOf, HOST_IDS, IP, isSwitch, SWITCH_IDS, type PortRef } from '../office/hardware';
import { emptyRack, RACK_CABLES, staticAddress, workingOffice } from '../office/setup';
import type { World } from '../office/world';
import { addressOf, configure, farEnd, joined, patch, works, type Job } from './types';

/** Whether a wall socket, or a machine, ends up in a switch port of this kind. */
const landsOn = (world: World, port: PortRef, mode: number | 'trunk'): boolean => {
  const peer = farEnd(world, port);
  return peer !== null && world.isUp(port) && world.modeOf(peer) === mode;
};

export const firstPatch: Job = {
  id: 'first-patch',
  scored: false,
  mode: 'steps',
  setup: workingOffice,
  brief: L(
    'Your first day at Paper Boat, a small company with one rack. There is a free wall socket next to your desk, number 7. Get your laptop online, then find out what decides its IP address.',
    'Ngày đầu tiên của bạn ở Paper Boat, một công ty nhỏ có một tủ rack. Cạnh bàn bạn có một ổ mạng trống trên tường, ổ số 7. Hãy đưa laptop lên mạng, rồi tìm xem điều gì quyết định địa chỉ IP của nó.',
  ),
  debrief: L(
    'The same laptop has had three addresses today and its MAC address never changed. An IP address says where a machine is, not which machine it is: the VLAN of the port decides the network, and DHCP or your own hand fills in the last number.',
    'Hôm nay cùng một chiếc laptop đã có ba địa chỉ, còn địa chỉ MAC thì không hề đổi. Địa chỉ IP cho biết một máy đang ở đâu, không cho biết nó là máy nào: VLAN của cổng quyết định mạng, còn DHCP hoặc chính tay bạn điền con số cuối.',
  ),
  objectives: [
    {
      id: 'socket',
      text: L('Plug your laptop into wall socket 7.', 'Cắm laptop vào ổ tường số 7.'),
      hint: L('Drag from the port of the laptop to the socket marked 7 on the wall. No light comes on, and that is right: a wall socket is only the end of a cable.', 'Kéo từ cổng mạng của laptop tới ổ ghi số 7 trên tường. Không có đèn nào sáng, và thế là đúng: ổ tường chỉ là một đầu dây.'),
      done: (world) => world.cableAt('laptop:eth0') !== undefined && world.cableAt('laptop:eth0') === world.cableAt('panel:j7'),
      move: (world) => patch(world, 'laptop:eth0', 'panel:j7'),
    },
    {
      id: 'patch',
      text: L('In the rack, connect hole 7 of the patch panel to an office port (VLAN 10) on an access switch.', 'Trong tủ rack, nối lỗ 7 của patch panel vào một cổng văn phòng (VLAN 10) trên switch truy cập.'),
      hint: L('The other end of socket 7 is hole 7 of the patch panel. On both access switches ports 1 to 6 belong to VLAN 10, marked in blue. Port 3 is free.', 'Đầu kia của ổ số 7 là lỗ 7 trên patch panel. Trên cả hai switch truy cập, cổng 1 đến 6 thuộc VLAN 10, đánh dấu màu xanh lam. Cổng 3 đang trống.'),
      done: (world) => landsOn(world, 'laptop:eth0', 10),
      move: (world) => patch(world, 'panel:7', 'acc1:3'),
    },
    {
      id: 'online',
      text: L('Watch the laptop ask for an address and open its first website.', 'Xem laptop xin địa chỉ và mở được trang web đầu tiên.'),
      hint: L('Just wait and watch the dots: pink ones ask for an address and bring it, yellow ones look up a neighbour, green ones ask for a name. If the laptop has a fixed address, set it back to automatic.', 'Chỉ cần chờ và nhìn các chấm sáng: chấm hồng đi xin địa chỉ và mang nó về, chấm vàng hỏi tìm hàng xóm, chấm xanh lục hỏi tên miền. Nếu laptop đang đặt địa chỉ cố định, hãy chuyển về tự động.'),
      done: (world) => addressOf(world, 'laptop')?.by === 'dhcp' && works(world, 'laptop', 'web'),
      move: (world) => configure(world, 'laptop', { mode: 'dhcp' }),
    },
    {
      id: 'ping',
      text: L('Ping the printer, `192.168.10.50`, from the laptop.', 'Từ laptop, ping máy in ở `192.168.10.50`.'),
      hint: L('Click the laptop. The ping tool is in its card: pick the printer and press Ping. The white dots never reach the router, because laptop and printer are on the same network.', 'Bấm vào laptop. Công cụ ping nằm trong thẻ của nó: chọn máy in rồi bấm Ping. Các chấm trắng không hề đi qua router, vì laptop và máy in ở cùng một mạng.'),
      done: (world) => world.pings.some((ping) => ping.from === 'laptop' && ping.to === IP.printer && ping.state === 'ok'),
      move: (world) => world.ping('laptop', IP.printer),
    },
    {
      id: 'move',
      text: L('Move the patch cable to a phone port (VLAN 30) and see which address the laptop gets now.', 'Chuyển dây nhảy sang một cổng điện thoại (VLAN 30) và xem giờ laptop nhận địa chỉ nào.'),
      hint: L('Pull the cable out of port 3 and plug it into port 8 of the same switch. The light goes out, the address is gone, and the laptop asks again: this time on another network.', 'Rút dây khỏi cổng 3 rồi cắm vào cổng 8 của chính switch đó. Đèn tắt, địa chỉ mất, và laptop xin lại từ đầu: lần này là trên một mạng khác.'),
      done: (world) => addressOf(world, 'laptop')?.ip.startsWith('192.168.30.') === true,
      move: (world) => {
        const peer = farEnd(world, 'laptop:eth0');
        if (peer && peer !== 'acc1:8') world.pull(peer);
        if (!world.cableAt('panel:j7')) patch(world, 'laptop:eth0', 'panel:j7');
        patch(world, 'panel:7', 'acc1:8');
      },
    },
    {
      id: 'static',
      text: L('Go back to an office port and give the laptop the fixed address `192.168.10.77`. Websites have to open.', 'Quay lại một cổng văn phòng và đặt cho laptop địa chỉ cố định `192.168.10.77`. Trang web phải mở được.'),
      hint: L('First the cable, then the card of the laptop: choose “By hand”, type `192.168.10.77`, gateway `192.168.10.1`, DNS `192.168.20.10`, and apply. With a wrong gateway the laptop would only reach its own network.', 'Chuyển dây trước, rồi mở thẻ của laptop: chọn “Tự đặt”, gõ `192.168.10.77`, gateway `192.168.10.1`, DNS `192.168.20.10`, rồi áp dụng. Gateway mà sai thì laptop chỉ tới được các máy cùng mạng.'),
      done: (world) => addressOf(world, 'laptop')?.ip === '192.168.10.77' && works(world, 'laptop', 'web'),
      move: (world) => {
        patch(world, 'panel:7', 'acc1:3');
        configure(world, 'laptop', staticAddress('192.168.10.77', '192.168.10.1'));
      },
    },
  ],
};

/** The planned cable between two holes. */
const planned = (...ports: PortRef[]) => (world: World) => {
  for (const { a, b } of RACK_CABLES) if (ports.includes(a) || ports.includes(b)) patch(world, a, b);
};

export const wireTheOffice: Job = {
  id: 'wire-the-office',
  scored: false,
  mode: 'state',
  setup: emptyRack,
  brief: L(
    'Paper Boat has moved. The rack is standing, everything in it has power, and every desk reaches a wall socket. Only the patch cables are missing, so nobody is online. Wire it up, in whatever order you like.',
    'Paper Boat vừa chuyển văn phòng. Tủ rack đã đứng đó, thiết bị nào trong tủ cũng có điện, và bàn nào cũng đã nối tới một ổ tường. Chỉ thiếu dây nhảy, nên chưa ai có mạng. Hãy đấu dây, theo thứ tự nào tuỳ bạn.',
  ),
  debrief: L(
    'That is a complete small company network: one way out, one core, access switches at the edge, one VLAN for each kind of device, and a spare fibre that waits until it is needed. Pull any uplink now and see who notices.',
    'Đó là mạng hoàn chỉnh của một công ty nhỏ: một lối ra, một lõi, các switch truy cập ở rìa, mỗi loại thiết bị một VLAN, và một sợi quang dự phòng nằm chờ đến lúc cần. Giờ hãy thử rút một đường uplink bất kỳ xem có ai nhận ra không.',
  ),
  objectives: [
    {
      id: 'internet',
      text: L('Internet: the fibre from the street into the modem, and the modem into the WAN port of the router.', 'Internet: sợi quang ngoài phố vào modem, rồi modem vào cổng WAN của router.'),
      hint: L('Two cables. The fibre starts at the cloud, top left, and only fits the round fibre port of the modem. Then copper from the LAN port of the modem to the WAN port of the router.', 'Hai sợi dây. Sợi quang bắt đầu từ đám mây ở góc trên bên trái và chỉ vừa cổng quang của modem. Sau đó là dây đồng từ cổng LAN của modem tới cổng WAN của router.'),
      done: (world) => joined(world, 'ont:pon', 'internet') && joined(world, 'router:wan', 'ont'),
      move: planned('ont:pon', 'router:wan'),
    },
    {
      id: 'router',
      text: L('The LAN port of the router into a trunk port of the core switch.', 'Cổng LAN của router vào một cổng trunk của switch lõi.'),
      hint: L('The router serves all five VLANs through one cable, so the port has to be a trunk: 7 or 8 on the core switch, striped in all colours.', 'Router phục vụ cả năm VLAN qua đúng một sợi dây, nên cổng đó phải là trunk: cổng 7 hoặc 8 trên switch lõi, có vạch đủ màu.'),
      done: (world) => joined(world, 'router:lan', 'core') && landsOn(world, 'router:lan', 'trunk'),
      move: planned('router:lan'),
    },
    {
      id: 'servers',
      text: L('The company server and the storage into server ports (VLAN 20).', 'Máy chủ công ty và ổ lưu trữ vào các cổng máy chủ (VLAN 20).'),
      hint: L('Ports 1 to 6 on the core switch, marked in purple.', 'Cổng 1 đến 6 trên switch lõi, đánh dấu màu tím.'),
      done: (world) => landsOn(world, 'srv:eth0', 20) && landsOn(world, 'nas:eth0', 20),
      move: planned('srv:eth0', 'nas:eth0'),
    },
    {
      id: 'ring',
      text: L('Three fibres that join the three switches in a ring, so that any one of them may break.', 'Ba sợi quang nối ba switch thành một vòng, để đứt một sợi bất kỳ vẫn không sao.'),
      hint: L('Core S1 to access switch 1, core S2 to access switch 2, and one more fibre between the two access switches. One end turns amber: Spanning Tree keeps it closed, because a circle that is open all the way round would be a disaster.', 'S1 của switch lõi tới switch truy cập 1, S2 tới switch truy cập 2, và thêm một sợi giữa hai switch truy cập. Một đầu sẽ chuyển màu hổ phách: Spanning Tree giữ nó đóng, vì một vòng tròn thông suốt sẽ là thảm hoạ.'),
      done: (world) => {
        const pairs = new Set<string>();
        for (const id of SWITCH_IDS) {
          for (const name of ['s1', 's2', 's3', 's4']) {
            const peer = farEnd(world, `${id}:${name}`);
            if (peer && isSwitch(deviceOf(peer)) && deviceOf(peer) !== id && world.isUp(peer)) pairs.add([id, deviceOf(peer)].sort().join());
          }
        }
        return pairs.size === 3;
      },
      move: planned('core:s1', 'core:s2', 'acc1:s2'),
    },
    {
      id: 'desks',
      text: L('Lan, Minh and the printer into office ports (VLAN 10).', 'Lan, Minh và máy in vào các cổng văn phòng (VLAN 10).'),
      hint: L('Their wall sockets are 1, 2 and 4, so take holes 1, 2 and 4 of the patch panel to any of the blue ports 1 to 6 on an access switch.', 'Ổ tường của họ là 1, 2 và 4, vậy hãy nối lỗ 1, 2 và 4 của patch panel tới các cổng xanh lam 1 đến 6 trên một switch truy cập.'),
      done: (world) => (['pc1:eth0', 'pc2:eth0', 'printer:eth0'] as const).every((port) => landsOn(world, port, 10)),
      move: planned('panel:1', 'panel:2', 'panel:4'),
    },
    {
      id: 'phone-camera',
      text: L('The phone into VLAN 30 and the camera into VLAN 40. Both start as soon as the cable gives them power.', 'Điện thoại vào VLAN 30 và camera vào VLAN 40. Cả hai khởi động ngay khi sợi dây cấp điện cho chúng.'),
      hint: L('Holes 3 and 5 of the patch panel. Ports 7 and 8 of an access switch are for phones, 9 and 10 for cameras.', 'Lỗ 3 và lỗ 5 của patch panel. Trên switch truy cập, cổng 7 và 8 dành cho điện thoại, 9 và 10 dành cho camera.'),
      done: (world) => landsOn(world, 'phone:eth0', 30) && landsOn(world, 'camera:eth0', 40),
      move: planned('panel:3', 'panel:5'),
    },
    {
      id: 'wifi',
      text: L('The Wi-Fi access point into a trunk port that also gives power.', 'Bộ phát Wi-Fi vào một cổng trunk có cấp điện.'),
      hint: L('Hole 6 of the patch panel to port 11 or 12 of an access switch. The core switch has trunk ports too, but it gives no power.', 'Lỗ 6 của patch panel tới cổng 11 hoặc 12 của switch truy cập. Switch lõi cũng có cổng trunk, nhưng nó không cấp điện.'),
      done: (world) => landsOn(world, 'ap:eth0', 'trunk'),
      move: planned('panel:6'),
    },
    {
      id: 'all-well',
      text: L('Everybody has an address and can work.', 'Ai cũng có địa chỉ và làm việc được.'),
      hint: L('Look for a face that is not smiling and click it: its card says what is wrong. New cables need a few seconds.', 'Tìm khuôn mặt nào chưa cười rồi bấm vào: thẻ của người đó cho biết điều gì chưa ổn. Dây mới cắm cần vài giây.'),
      done: (world) => world.allWell(),
      move: (world) => {
        for (const id of HOST_IDS) if (id !== 'laptop' && world.powerOf(id) === 'off') world.setPlug(id, true);
        world.setMains(true);
      },
    },
  ],
};
