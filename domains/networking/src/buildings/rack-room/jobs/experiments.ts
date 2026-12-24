import { L } from '@techverse/i18n';
import { IP } from '../office/hardware';
import { staticAddress } from '../office/setup';
import { patch, works, type Experiment } from './types';

/** Each one starts from the same normal working day. */
export const EXPERIMENTS: Experiment[] = [
  {
    id: 'plug-in',
    title: L('Plug a laptop in', 'Cắm một chiếc laptop'),
    question: L('A laptop that has never been here goes into a free port of the switch. What does it do first?', 'Một chiếc laptop chưa từng tới đây được cắm vào một cổng trống của switch. Việc đầu tiên nó làm là gì?'),
    options: [
      L('It uses the IP address it was built with.', 'Dùng địa chỉ IP có sẵn từ nhà máy.'),
      L('It calls out to everyone and asks for an address.', 'Gọi to cho tất cả nghe để xin một địa chỉ.'),
      L('It waits until the switch gives it an address.', 'Chờ switch cấp cho một địa chỉ.'),
    ],
    answer: 1,
    run: (world) => world.plug('laptop:eth0', 'acc1:3'),
    shown: (world) => works(world, 'laptop', 'web'),
    explanation: L(
      'The light goes green, and the laptop has no address at all. It shouts “is there a DHCP server here?” to everyone in its VLAN. The router answers with an address, a gateway and a DNS server. Only then can the laptop ask for a name and open a page. The switch passes all of this on without having any part in it.',
      'Đèn bật xanh, mà laptop chưa có địa chỉ nào. Nó gọi to “có máy chủ DHCP nào ở đây không?” cho cả VLAN nghe. Router đáp lại bằng một địa chỉ, một gateway và một máy chủ DNS. Đến lúc đó laptop mới hỏi được tên miền và mở trang. Switch chỉ chuyển giúp, không dự phần gì vào chuyện này.',
    ),
    watch: 'laptop',
  },
  {
    id: 'pull-one',
    title: L('Pull out one desk', 'Rút dây của một bàn'),
    question: L('You pull the patch cable of Lan. Who loses the network?', 'Bạn rút sợi dây nhảy của Lan. Ai mất mạng?'),
    options: [
      L('Everybody on that switch.', 'Tất cả những ai trên switch đó.'),
      L('Lan, and Minh too, because they share a VLAN.', 'Lan, và cả Minh nữa, vì họ chung một VLAN.'),
      L('Only Lan.', 'Chỉ mình Lan.'),
    ],
    answer: 2,
    run: (world) => world.pull('panel:1'),
    shown: (world) => world.need('pc1', 'erp')?.state === 'bad',
    explanation: L(
      'Every device has its own cable to the switch, so one cable is one person. Lan\'s computer notices at once: the light is out, and it throws its IP address away. Plug the cable back in and it gets the same address again, because the router remembers its MAC address.',
      'Mỗi thiết bị có một sợi dây riêng tới switch, nên một sợi dây là một người. Máy của Lan biết ngay: đèn tắt, và nó bỏ luôn địa chỉ IP. Cắm lại thì nó nhận đúng địa chỉ cũ, vì router nhớ địa chỉ MAC của nó.',
    ),
    watch: 'pc1',
  },
  {
    id: 'pull-uplink',
    title: L('Cut the fibre between two switches', 'Cắt sợi quang giữa hai switch'),
    question: L('The fibre from the core to access switch 1 comes out. Four desks hang on that switch. What do they notice?', 'Sợi quang từ switch lõi tới switch truy cập 1 bị rút ra. Có bốn chỗ làm việc trên switch đó. Họ nhận thấy gì?'),
    options: [
      L('A short pause, then everything goes on.', 'Khựng lại một chút, rồi mọi thứ chạy tiếp.'),
      L('They are offline until somebody puts the fibre back.', 'Mất mạng cho tới khi có người cắm lại sợi quang.'),
      L('Nothing at all: the core sends their frames through the air.', 'Không gì cả: switch lõi gửi khung tin của họ qua sóng.'),
    ],
    answer: 0,
    run: (world) => world.pull('core:s1'),
    shown: (world) => world.lamp('acc2:s2') === 'up' && world.allWell(),
    explanation: L(
      'The three switches form a ring, and Spanning Tree keeps one port of it closed: the amber one on access switch 2. When a fibre is lost it opens that port, and the frames take the long way round. This is what the third fibre was bought for.',
      'Ba switch tạo thành một vòng, và Spanning Tree giữ một cổng trong vòng luôn đóng: cổng màu hổ phách trên switch truy cập 2. Khi mất một sợi quang, nó mở cổng đó ra và khung tin đi vòng đường xa. Sợi quang thứ ba được mua chính vì lúc này.',
    ),
    watch: 'acc2',
  },
  {
    id: 'pull-router',
    title: L('Take the router away', 'Bỏ router ra khỏi mạng'),
    question: L('The cable between router and core switch comes out. What still works?', 'Sợi dây giữa router và switch lõi bị rút ra. Cái gì vẫn chạy?'),
    options: [
      L('Nothing. Without a router there is no network.', 'Không gì cả. Không có router thì không có mạng.'),
      L('Printing.', 'In ấn.'),
      L('Accounting, because the server is in the same rack.', 'Phần mềm kế toán, vì máy chủ nằm ngay trong tủ.'),
    ],
    answer: 1,
    run: (world) => world.pull('router:lan'),
    shown: (world) => world.need('pc1', 'erp')?.state === 'bad' && world.need('pc2', 'web')?.state === 'bad' && world.need('camera', 'video')?.state === 'bad',
    explanation: L(
      'Lan and the printer are both on `192.168.10.x`: same network, so the switch alone is enough. The server stands in the same rack, but its address is `192.168.20.10`. That is another network, and between networks everything goes through the router.',
      'Lan và máy in đều ở `192.168.10.x`: cùng mạng, nên chỉ cần switch là đủ. Máy chủ đứng ngay trong tủ, nhưng địa chỉ của nó là `192.168.20.10`. Đó là một mạng khác, và giữa hai mạng thì cái gì cũng phải đi qua router.',
    ),
    watch: 'pc1',
  },
  {
    id: 'wrong-port',
    title: L('Wi-Fi on an ordinary port', 'Cắm Wi-Fi vào cổng thường'),
    question: L('The cable of the Wi-Fi access point moves from port 11, a trunk, to port 3, an office port. What happens?', 'Dây của bộ phát Wi-Fi được chuyển từ cổng 11, một cổng trunk, sang cổng 3, một cổng văn phòng. Chuyện gì xảy ra?'),
    options: [
      L('It goes dark: port 3 gives no power.', 'Nó tắt ngóm: cổng 3 không cấp điện.'),
      L('Nothing changes. A port is a port.', 'Không có gì thay đổi. Cổng nào chẳng là cổng.'),
      L('It lights up, but nobody on Wi-Fi gets an address.', 'Nó sáng đèn, nhưng không ai dùng Wi-Fi xin được địa chỉ.'),
    ],
    answer: 2,
    run: (world) => patch(world, 'panel:6', 'acc1:3'),
    shown: (world) => world.hosts.get('tablet')?.address.state === 'self' && world.hosts.get('guest')?.address.state === 'self',
    explanation: L(
      'Electricity arrives, so the light is on. But the access point puts a VLAN tag on every frame, to keep staff and guests apart, and an office port accepts only frames without a tag. The calls for an address end at the switch. After a while each device makes up an address that starts with `169.254`: the sign that no DHCP server has answered.',
      'Điện vẫn tới, nên đèn vẫn sáng. Nhưng bộ phát Wi-Fi gắn nhãn VLAN lên mọi khung tin để tách nhân viên với khách, còn cổng văn phòng chỉ nhận khung không nhãn. Lời gọi xin địa chỉ dừng lại ở switch. Một lúc sau, mỗi máy tự đặt một địa chỉ bắt đầu bằng `169.254`: dấu hiệu cho biết không máy chủ DHCP nào trả lời.',
    ),
    watch: 'ap',
  },
  {
    id: 'power-cut',
    title: L('Cut the power', 'Cúp điện'),
    question: L('The power goes out in the whole building. The rack has a battery. Who can still work?', 'Cả toà nhà mất điện. Tủ rack có bộ lưu điện. Ai vẫn làm việc được?'),
    options: [
      L('Nobody.', 'Không ai cả.'),
      L('The phone, the camera and everyone on Wi-Fi.', 'Điện thoại, camera và những ai dùng Wi-Fi.'),
      L('Everybody, for as long as the battery lasts.', 'Tất cả mọi người, chừng nào còn pin.'),
    ],
    answer: 1,
    run: (world) => world.setMains(false),
    shown: (world) => world.powerOf('pc1') === 'off' && world.battery < 0.9 && works(world, 'phone', 'voice') && works(world, 'tablet', 'web'),
    explanation: L(
      'The desktop computers and the printer hang on the wall socket and go dark. The phone, the camera and the access point get their electricity from the switch, through the network cable, and the switch lives on the battery. Watch the battery: the server uses most of it. Pull its plug and the rest lasts longer.',
      'Máy tính bàn và máy in sống nhờ ổ điện tường nên tắt hết. Điện thoại, camera và bộ phát Wi-Fi lấy điện từ switch, qua dây mạng, mà switch thì sống nhờ pin. Hãy nhìn mức pin: máy chủ ngốn nhiều nhất. Rút điện của nó thì phần còn lại trụ được lâu hơn.',
    ),
    watch: 'ups',
  },
  {
    id: 'twin-address',
    title: L('Two machines, one address', 'Hai máy, một địa chỉ'),
    question: L('Your laptop gets the fixed address `192.168.10.50`, which the printer already has. What happens?', 'Laptop của bạn được đặt địa chỉ cố định `192.168.10.50`, đúng địa chỉ máy in đang dùng. Chuyện gì xảy ra?'),
    options: [
      L('The laptop notices and stays off the network.', 'Laptop nhận ra và không vào mạng.'),
      L('Both work: their MAC addresses are different.', 'Cả hai đều chạy: địa chỉ MAC khác nhau mà.'),
      L('The switch blocks both ports.', 'Switch khoá cả hai cổng.'),
    ],
    answer: 0,
    run: (world) => {
      world.setAddressing('laptop', staticAddress(IP.printer, '192.168.10.1'));
      patch(world, 'laptop:eth0', 'acc1:3');
    },
    shown: (world) => world.hosts.get('laptop')?.address.state === 'conflict',
    explanation: L(
      'Before it uses an address, the laptop asks around: “does anyone have `192.168.10.50`?” The printer answers, so the laptop leaves the address alone and reports a conflict. Old or simple devices do not ask. Then both answer to one address, and the prints of Lan arrive sometimes at one, sometimes at the other.',
      'Trước khi dùng một địa chỉ, laptop hỏi quanh: “có ai đang giữ `192.168.10.50` không?” Máy in trả lời, nên laptop không đụng vào địa chỉ đó nữa và báo xung đột. Thiết bị cũ hoặc đơn giản thì không hỏi. Khi ấy cả hai cùng nhận một địa chỉ, và bản in của Lan lúc tới máy này, lúc tới máy kia.',
    ),
    watch: 'laptop',
  },
];
