import { L } from '@techverse/i18n';
import { deviceOf, IP, SWITCH_IDS, type PortRef } from '../office/hardware';
import { cable, staticAddress, workingOffice, type Setup } from '../office/setup';
import type { World } from '../office/world';
import { configure, patch, works, type Job } from './types';

/** Takes the cable out of `from` and puts its end somewhere else. */
function move(setup: Setup, keep: PortRef, to: PortRef): void {
  setup.cables = setup.cables.filter((entry) => entry.a !== keep && entry.b !== keep);
  setup.cables.push(cable(keep, to));
}

export const mondayTickets: Job = {
  id: 'monday-tickets',
  scored: true,
  mode: 'state',
  setup: () => {
    const setup = workingOffice();
    move(setup, 'panel:2', 'acc1:10');
    move(setup, 'panel:6', 'core:8');
    setup.addressing.printer = staticAddress('192.168.1.50', '192.168.1.1', '192.168.1.1');
    setup.ports.core['2'] = 10;
    return setup;
  },
  brief: L(
    'Monday, 8:05. Somebody “tidied up” the rack over the weekend and changed a few settings. Four tickets are waiting, and each has its own cause. Whatever still works has to go on working: breaking it costs points.',
    'Thứ Hai, 8 giờ 05. Cuối tuần có người “dọn dẹp” tủ rack và đổi vài thiết lập. Bốn phiếu báo lỗi đang chờ, mỗi phiếu một nguyên nhân riêng. Những gì đang chạy thì phải chạy tiếp: làm hỏng sẽ bị trừ điểm.',
  ),
  debrief: L(
    'Four tickets, four layers of the same question. A closed door behind a good address: wrong VLAN. No light at all: no power over the cable. An address from another network: a setting left behind from the old office. A machine that is fine and yet unreachable: the port, not the machine.',
    'Bốn phiếu, bốn tầng của cùng một câu hỏi. Địa chỉ đẹp mà cửa vẫn đóng: sai VLAN. Không có lấy một ánh đèn: dây không cấp điện. Địa chỉ của một mạng khác: thiết lập sót lại từ văn phòng cũ. Máy khoẻ mà không ai tới được: lỗi ở cổng, không phải ở máy.',
  ),
  objectives: [
    {
      id: 'minh',
      text: L('Minh: “No website opens. My computer says it is connected and it has an IP address!”', 'Minh: “Không mở được trang web nào. Máy tôi báo đã kết nối và có địa chỉ IP hẳn hoi!”'),
      hint: L('Read the address on Minh\'s computer: the third number is the VLAN. Then follow the cable from hole 2 of the patch panel. The router keeps a list of what each network may do.', 'Đọc địa chỉ trên máy của Minh: con số thứ ba chính là VLAN. Rồi lần theo sợi dây từ lỗ 2 của patch panel. Router có một danh sách ghi mạng nào được làm gì.'),
      done: (world) => works(world, 'pc2', 'web'),
      move: (world) => patch(world, 'panel:2', 'acc1:2'),
    },
    {
      id: 'wifi',
      text: L('Hà: “The Wi-Fi is gone. Not slow, gone. And there is a guest here who cannot get online either.”', 'Hà: “Mất Wi-Fi rồi. Không phải chậm, mà mất hẳn. Có khách ngồi đây cũng không vào mạng được.”'),
      hint: L('The access point has no light. It has no power adapter either: its electricity comes from the switch at the other end of the cable. Which switches can give it?', 'Bộ phát Wi-Fi không sáng đèn. Nó cũng không có cục nguồn: điện của nó đến từ switch ở đầu dây bên kia. Những switch nào cấp được điện?'),
      done: (world) => works(world, 'tablet', 'web') && works(world, 'guest', 'web'),
      move: (world) => patch(world, 'panel:6', 'acc1:11'),
    },
    {
      id: 'printer',
      text: L('Lan: “Accounting works, but nothing comes out of the printer. It is switched on!”', 'Lan: “Phần mềm kế toán vẫn chạy, mà máy in không ra tờ nào. Nó đang bật đấy!”'),
      hint: L('Every computer looks for the printer at `192.168.10.50`. Click the printer and compare. Its address was typed in by hand, so DHCP will not correct it.', 'Máy tính nào cũng tìm máy in ở `192.168.10.50`. Bấm vào máy in rồi so sánh. Địa chỉ của nó được gõ tay, nên DHCP sẽ không sửa giúp.'),
      done: (world) => works(world, 'pc1', 'print'),
      move: (world) => configure(world, 'printer', staticAddress(IP.printer, '192.168.10.1')),
    },
    {
      id: 'camera',
      text: L('Security: “The door camera has not recorded anything since Saturday. The picture itself is fine.”', 'Bảo vệ: “Camera cửa không ghi được gì từ thứ Bảy. Bản thân hình ảnh thì vẫn tốt.”'),
      hint: L('The camera records onto the storage box, so check that end too. The storage has the right address and its light is on. Look at the VLAN of its port on the core switch.', 'Camera ghi hình vào ổ lưu trữ, nên hãy xem cả đầu bên đó. Ổ lưu trữ có địa chỉ đúng và đèn vẫn sáng. Hãy nhìn VLAN của cổng nó cắm trên switch lõi.'),
      done: (world) => works(world, 'camera', 'video'),
      move: (world) => world.setPortMode('core:2', 20),
    },
  ],
};

/** Cables that leave a switch and come straight back into it. */
const roundTrips = (world: World) => world.setup.cables.filter((entry) => {
  const far = world.follow(entry.a).peer;
  const near = world.follow(entry.b).peer;
  return far !== null && near !== null && deviceOf(far) === deviceOf(near) && SWITCH_IDS.some((id) => id === deviceOf(far));
});

export const theLoop: Job = {
  id: 'the-loop',
  scored: true,
  mode: 'state',
  setup: () => {
    const setup = workingOffice();
    setup.cables.push(cable('acc2:3', 'acc2:5'));
    setup.stp.acc2 = false;
    return setup;
  },
  brief: L(
    '9:05. The whole company went offline within a second, and every light in the rack is flickering like mad. Nothing is broken and nothing was switched off. Somebody says they found a loose cable and “plugged it back in”.',
    '9 giờ 05. Cả công ty mất mạng chỉ trong một giây, và mọi đèn trên tủ rack nhấp nháy điên cuồng. Không thiết bị nào hỏng, cũng không ai tắt gì. Có người kể là thấy một sợi dây tuột ra và đã “cắm lại giúp”.',
  ),
  debrief: L(
    'One cable, a metre long, stopped a whole company. A frame for everyone enters the circle and is copied on every round, because Ethernet frames have no TTL that would end them. Spanning Tree finds such circles and closes one port. That is why it stays on, even where nobody plans a loop.',
    'Một sợi dây dài một mét đã làm cả công ty tê liệt. Khung tin gửi cho mọi người lọt vào vòng tròn và cứ mỗi vòng lại được nhân bản, vì khung Ethernet không có TTL để tự kết thúc. Spanning Tree tìm ra những vòng như vậy và đóng bớt một cổng. Vì thế nó luôn được bật, kể cả ở nơi không ai định tạo vòng.',
  ),
  objectives: [
    {
      id: 'cable',
      text: L('Find the cable that goes round in a circle, and pull it out.', 'Tìm sợi dây chạy thành vòng tròn và rút nó ra.'),
      hint: L('Follow the cables on the access switches with your eyes. Every one of them should lead to another device. One of them starts and ends on the same switch.', 'Dùng mắt lần theo các sợi dây trên hai switch truy cập. Sợi nào cũng phải dẫn tới một thiết bị khác. Có một sợi bắt đầu và kết thúc trên cùng một switch.'),
      done: (world) => roundTrips(world).length === 0,
      move: (world) => {
        for (const { id } of roundTrips(world)) world.unplug(id);
      },
    },
    {
      id: 'calm',
      text: L('The storm is over.', 'Cơn bão đã tan.'),
      hint: L('It dies out by itself a few seconds after the circle is cut.', 'Nó tự tắt vài giây sau khi vòng tròn bị cắt.'),
      done: (world) => !world.storming,
      move: () => {},
    },
    {
      id: 'stp',
      text: L('Make sure the next cable like this one does no harm: Spanning Tree on, on every switch.', 'Để lần sau có sợi dây như vậy cũng vô hại: bật Spanning Tree trên mọi switch.'),
      hint: L('Click each switch and look for Spanning Tree in its card. One of them has it switched off.', 'Bấm vào từng switch và tìm mục Spanning Tree trong thẻ của nó. Có một con đang tắt.'),
      done: (world) => SWITCH_IDS.every((id) => world.setup.stp[id]),
      move: (world) => {
        for (const id of SWITCH_IDS) world.setStp(id, true);
      },
    },
    {
      id: 'all-well',
      text: L('Everybody can work again.', 'Mọi người làm việc lại được.'),
      hint: L('Give them a few seconds. If one face stays unhappy, click it: you may have pulled one cable too many.', 'Chờ họ vài giây. Nếu vẫn còn ai chưa vui, hãy bấm vào người đó: có thể bạn đã rút nhầm thêm một sợi.'),
      done: (world) => world.allWell(),
      move: () => {},
    },
  ],
};
