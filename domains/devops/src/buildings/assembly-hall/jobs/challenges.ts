import { L } from '@techverse/i18n';
import type { Plan } from '../model/plan';
import { stage, startPlan } from '../model/stages';
import { curve, daysRule, dollars, minutes, monthlyRule, number, openCheck, ordersCheck, part, secondsCheck, spent } from './helpers';
import { costFor, type Job } from './types';

// --- Sale day ---------------------------------------------------------------------

/** Decent for an ordinary day: it carries far more than 3,000, once the autoscaler has caught up. */
const ordinaryDays: Plan = {
  side: 'cloud',
  zones: 1,
  parts: {
    dns: part('s'),
    cdn: part('s'),
    firewall: part('s'),
    lb: part('s'),
    app: part('l', 2, 12),
    worker: part('m', 1, 6),
    cache: part('m'),
    db: part('m'),
    search: part('m', 2),
    queue: part('s'),
    storage: part('s'),
    monitoring: part('s'),
    backup: part('far'),
    access: part('s'),
  },
};

export const saleDay: Job = {
  id: 'sale-day',
  scored: true,
  mode: 'state',
  start: ordinaryDays,
  sides: ['cloud'],
  rps: 3000,
  brief: L(
    'On Saturday at eight, Paper Boat is on television for thirty seconds. Lan expects eight times the usual 3,000 requests per second, and they will come within one minute. Hoa from accounting has seen what a nervous engineer can do to a cloud bill: an ordinary month may cost $15,000 at most. Prepare the system. When the evening has begun, you can only watch.',
    'Tám giờ tối thứ Bảy, Paper Boat lên tivi ba mươi giây. Lan dự tính tải gấp tám lần mức 3.000 request mỗi giây thường ngày, và sẽ ập tới trong vòng một phút. Chị Hoa kế toán từng thấy một kỹ sư hoảng hốt có thể làm gì với hoá đơn cloud: một tháng bình thường không được quá 15.000 USD. Hãy chuẩn bị hệ thống. Khi buổi tối đã bắt đầu thì bạn chỉ còn đứng nhìn.',
  ),
  debrief: L(
    'An autoscaler follows the load, it does not run ahead of it. In the first minutes only what is already running counts, so the minimum is the real decision, and Kubernetes with warm nodes cuts the wait from 120 to 60 seconds. The rest of the evening is about limits that no processor graph shows: connections to the database, search nodes that nobody scales, bots that look like customers, and one zone that everything stands in. For a date you know in advance, many teams simply raise the minimum an hour before.',
    'Autoscaler chạy theo tải chứ không chạy trước tải. Trong vài phút đầu chỉ những gì đang chạy sẵn mới có ích, nên mức tối thiểu mới là quyết định thật sự, còn Kubernetes với node có sẵn rút thời gian chờ từ 120 xuống 60 giây. Phần còn lại của buổi tối là chuyện của những giới hạn mà biểu đồ CPU không cho thấy: kết nối tới database, node tìm kiếm không ai co giãn, bot trông giống hệt khách, và một zone duy nhất chứa tất cả. Với một ngày đã biết trước, nhiều đội chỉ đơn giản nâng mức tối thiểu lên trước đó một giờ.',
  ),
  objectives: [],
  rules: [monthlyRule(15_000, 3000, L('An ordinary month, with 3,000 requests per second in its busiest hour, costs at most $15,000.', 'Một tháng bình thường, giờ cao điểm 3.000 request mỗi giây, tốn nhiều nhất 15.000 USD.'))],
  exam: {
    name: L('Start the evening', 'Bắt đầu buổi tối'),
    seconds: minutes(60),
    load: curve([0, 3000], [minutes(10), 3000], [minutes(11), 24_000], [minutes(30), 24_000], [minutes(40), 14_000], [minutes(60), 5000]),
    events: [
      { at: minutes(10), text: L('The spot is on the air.', 'Quảng cáo lên sóng.'), cause: () => {} },
      { at: minutes(20), text: L('Bots have noticed the sale, too: 8,000 requests per second, all of them searches.', 'Bot cũng đánh hơi thấy đợt khuyến mãi: 8.000 request mỗi giây, toàn là tìm kiếm.'), cause: (world) => world.setBots(8000) },
      { at: minutes(35), text: L('The bots give up.', 'Bot bỏ cuộc.'), cause: (world) => world.setBots(0) },
      { at: minutes(42), text: L('Zone A loses its cooling and is switched off.', 'Zone A hỏng hệ thống làm mát và bị ngắt.'), cause: (world) => void world.cause({ kind: 'zone' }) },
    ],
    checks: [secondsCheck(120), ordersCheck(20_000), openCheck],
  },
};

// --- One room burns -----------------------------------------------------------------

/** One good machine of each kind, in one room. */
const oneOfEach: Plan = {
  side: 'onprem',
  zones: 1,
  parts: {
    dns: part('s'),
    cdn: part('s'),
    line: part('s'),
    firewall: part('s'),
    lb: part('s'),
    app: part('s', 3),
    cache: part('s'),
    db: part('m'),
    search: part('s', 2),
    storage: part('s'),
    monitoring: part('s'),
    backup: part('far'),
    access: part('s'),
  },
};

export const oneRoomBurns: Job = {
  id: 'one-room-burns',
  scored: true,
  mode: 'state',
  start: oneOfEach,
  sides: ['onprem'],
  rps: 4000,
  brief: L(
    'There was a fire in the building next door, and nobody at Paper Boat has slept well since. Mr Phuc from the insurance company will cover the shop, but only if the system passes his test: 90 minutes in which he breaks whatever he likes, a whole room at the end. You have 100 days, and the whole system may cost $260,000 to buy, including what is there already.',
    'Toà nhà bên cạnh vừa bị cháy, và từ đó ở Paper Boat không ai ngủ ngon. Anh Phúc bên công ty bảo hiểm đồng ý bảo hiểm cho cửa hàng, với điều kiện hệ thống vượt qua bài thử của anh: 90 phút anh muốn làm hỏng gì thì hỏng, cuối cùng là cả một phòng máy. Bạn có 100 ngày, và tiền mua toàn bộ hệ thống không được quá 260.000 USD, tính cả những gì đang có.',
  ),
  debrief: L(
    'Two of everything protects against a broken machine and a cut line, and a generator against a dark street. None of that protects against the loss of a room, because the copies have to agree on who takes over, and they need a majority for that. With two rooms the majority stands in one of them, and it may be that one. The third room can be small, a cupboard with one voting machine is enough. The other half is arithmetic: what remains after the loss has to carry the busiest hour alone.',
    'Mỗi thứ hai cái giúp bạn chịu được một máy hỏng hay một đường truyền đứt, và máy phát giúp bạn qua lúc mất điện. Không thứ nào trong đó giúp được khi mất cả phòng, vì các bản sao phải thống nhất xem ai tiếp quản, và muốn thế phải có đa số. Có hai phòng thì đa số nằm ở một trong hai, và có thể chính là phòng vừa mất. Phòng thứ ba có thể rất nhỏ, một cái tủ với một máy bỏ phiếu là đủ. Nửa còn lại là phép tính: những gì còn lại sau khi mất phải tự gánh được giờ cao điểm.',
  ),
  objectives: [],
  rules: [
    {
      id: 'upfront',
      text: L('The whole system costs at most $260,000 to buy.', 'Tiền mua toàn bộ hệ thống nhiều nhất là 260.000 USD.'),
      ok: (plan) => costFor(plan, 12_000).upfront <= 260_000,
      measured: (plan) => dollars(costFor(plan, 12_000).upfront),
    },
    daysRule(100, L('Everything is delivered and works within 100 days.', 'Mọi thứ được giao và chạy được trong vòng 100 ngày.')),
  ],
  exam: {
    name: L('Let Mr Phuc in', 'Mời anh Phúc vào'),
    seconds: minutes(90),
    load: curve([0, 4000], [minutes(30), 6000], [minutes(70), 12_000], [minutes(90), 12_000]),
    events: [
      { at: minutes(10), text: L('Mr Phuc pulls the power cable of the database server.', 'Anh Phúc rút dây nguồn của máy chủ database.'), cause: (world) => void world.cause({ kind: 'machine', part: 'db' }) },
      { at: minutes(25), text: L('Roadworks: the first internet line is cut.', 'Công trình ngoài đường: đường truyền thứ nhất bị đứt.'), cause: (world) => void world.cause({ kind: 'machine', part: 'line' }) },
      { at: minutes(35), text: L('He switches off the mains for the next two hours.', 'Anh ngắt điện lưới trong hai giờ tới.'), cause: (world) => void world.cause({ kind: 'mains' }) },
      { at: minutes(75), text: L('The busiest time of the day. Room A is declared burnt down.', 'Giờ đông khách nhất trong ngày. Phòng máy A được coi như đã cháy.'), cause: (world) => void world.cause({ kind: 'zone' }) },
    ],
    checks: [secondsCheck(120), ordersCheck(12_000), openCheck],
  },
};

// --- The inherited system -------------------------------------------------------------

/** Four servers of which one works, a queue that nobody empties, and a firewall for 100 Gbps behind the line of the office. */
const inherited: Plan = {
  side: 'onprem',
  zones: 1,
  parts: {
    dns: part('s'),
    firewall: part('l'),
    app: part('s', 4),
    db: part('l'),
    queue: part('s'),
    monitoring: part('s'),
    backup: part('near'),
    power: part('ups'),
  },
};

export const inheritedSystem: Job = {
  id: 'inherited-system',
  scored: true,
  mode: 'state',
  start: inherited,
  sides: ['onprem'],
  rps: 1000,
  brief: L(
    'Paper Boat has bought another shop, together with its server room. The engineer who built it has left. He was never short of money: the hardware cost $198,000, and still customers complain at 1,000 requests per second. Lan wants to announce the new shop in three months and expects 12,000. She has $20,000 left for new machines. Find out what is wrong before you buy anything.',
    'Paper Boat vừa mua lại một cửa hàng khác, kèm luôn phòng máy của họ. Kỹ sư dựng nó đã nghỉ việc. Anh ta chưa bao giờ thiếu tiền: phần cứng tốn 198.000 USD, vậy mà mới 1.000 request mỗi giây khách đã phàn nàn. Ba tháng nữa Lan muốn công bố cửa hàng mới và dự tính sẽ có 12.000. Cô ấy còn 20.000 USD để mua thêm máy. Hãy tìm xem sai ở đâu trước khi mua bất cứ thứ gì.',
  ),
  debrief: L(
    'The machines were never too weak, they were connected in a way that left them idle. Three of four servers got no request because nothing shared the work out. The firewall can pass 100 Gbps and stood behind an office line of 0.2. Orders went into a queue that nobody emptied, so no customer ever got a mail. And the largest database money can buy answered the same question a thousand times. Read a system from the door to the database and ask at each step how full it is. The narrow place is seldom where the money went.',
    'Máy móc chưa bao giờ quá yếu, chúng chỉ được nối theo cách khiến phần lớn ngồi không. Ba trên bốn máy chủ không nhận request nào vì không có gì chia việc. Tường lửa cho qua được 100 Gbps lại đứng sau đường truyền văn phòng 0,2 Gbps. Đơn hàng đi vào một hàng đợi không ai lấy ra, nên chẳng khách nào nhận được email. Còn database lớn nhất có thể mua thì trả lời cùng một câu hỏi hàng nghìn lần. Hãy đọc một hệ thống từ cửa vào tới database, và ở mỗi bước hỏi xem nó đầy tới đâu. Chỗ hẹp hiếm khi nằm ở nơi tiền đã đổ vào.',
  ),
  objectives: [],
  rules: [
    {
      id: 'spent',
      text: L('New machines cost at most $20,000. What is there already is paid, and nobody takes it back.', 'Máy mua thêm tốn nhiều nhất 20.000 USD. Những gì đang có thì đã trả tiền, và không ai mua lại.'),
      ok: (plan) => spent(inherited, plan) <= 20_000,
      measured: (plan) => L(`${dollars(spent(inherited, plan)).en} spent`, `đã chi ${dollars(spent(inherited, plan)).vi}`),
    },
  ],
  exam: {
    name: L('Announce the shop', 'Công bố cửa hàng'),
    seconds: minutes(45),
    load: curve([0, 3000], [minutes(5), 3000], [minutes(20), 12_000], [minutes(40), 12_000], [minutes(45), 8000]),
    events: [
      { at: minutes(5), text: L('Lan sends the announcement to all customers.', 'Lan gửi thông báo tới toàn bộ khách hàng.'), cause: () => {} },
      { at: minutes(20), text: L('12,000 requests per second, as she expected.', '12.000 request mỗi giây, đúng như cô ấy dự tính.'), cause: () => {} },
    ],
    checks: [
      secondsCheck(60),
      ordersCheck(1000),
      {
        id: 'mails',
        text: L('In the end at most 1,000 orders still wait for their confirmation mail.', 'Cuối cùng còn nhiều nhất 1.000 đơn hàng chờ email xác nhận.'),
        ok: ({ backlog }) => backlog <= 1000,
        measured: ({ backlog }) => L(`${number(Math.round(backlog)).en} still waiting`, `còn ${number(Math.round(backlog)).vi} đơn đang chờ`),
      },
    ],
  },
};

// --- The tender ------------------------------------------------------------------------

const reverse = { onprem: costFor(stage('country').plans.onprem, 100_000), cloud: costFor(stage('country').plans.cloud, 100_000) };

export const theTender: Job = {
  id: 'the-tender',
  scored: true,
  mode: 'state',
  start: startPlan('onprem'),
  sides: ['onprem', 'cloud'],
  rps: 1000,
  presets: true,
  brief: L(
    'Your first customer besides Paper Boat: Ms Thu runs a small theatre and wants to sell tickets online. The season opens in three weeks, the poster is printed. She expects 1,000 requests per second in a busy hour, but when a famous singer is announced it could be anything. She can pay $7,000 a month and does not care where the machines stand. Offer her a system that works on opening day.',
    'Khách hàng đầu tiên của bạn ngoài Paper Boat: chị Thu điều hành một nhà hát nhỏ và muốn bán vé qua mạng. Ba tuần nữa mở màn, áp phích đã in xong. Chị dự tính giờ đông khách có 1.000 request mỗi giây, nhưng khi công bố một ca sĩ nổi tiếng thì bao nhiêu cũng có thể xảy ra. Chị trả được 7.000 USD mỗi tháng và không quan tâm máy đặt ở đâu. Hãy đưa ra một hệ thống chạy được trong ngày mở bán.',
  ),
  debrief: L(
    `The calendar decided, not the price. A server of your own takes 42 days and a leased line 60, so no design with a room of its own could open in time. The unknown demand points the same way: the autoscaler rents for one evening what you would otherwise buy for four years. Now turn the case round. A shop that has 100,000 requests per second in every busy hour, for years, pays ${dollars(reverse.cloud.monthly).en} a month in the cloud and ${dollars(reverse.onprem.monthly).en} with machines of its own, second site included on both sides. For that it needs ${dollars(reverse.onprem.upfront).en} at the start, ${reverse.onprem.days} days of patience and people who like hardware. Ask for the date, the shape of the load and the money at hand before you ask for the size.`,
    `Tờ lịch đã quyết định, không phải giá tiền. Máy chủ của riêng bạn mất 42 ngày, kênh thuê riêng mất 60 ngày, nên không thiết kế nào có phòng máy riêng kịp mở màn. Nhu cầu không đoán được cũng chỉ về cùng một phía: autoscaler thuê cho đúng một buổi tối thứ mà nếu không bạn phải mua cho bốn năm. Giờ hãy lật ngược đề bài. Một cửa hàng giờ cao điểm nào cũng có 100.000 request mỗi giây, năm này qua năm khác, trả ${dollars(reverse.cloud.monthly).vi} mỗi tháng trên cloud và ${dollars(reverse.onprem.monthly).vi} với máy của riêng mình, cả hai bên đều tính luôn địa điểm thứ hai. Đổi lại, nó cần ${dollars(reverse.onprem.upfront).vi} ngay từ đầu, ${reverse.onprem.days} ngày kiên nhẫn và những người thích phần cứng. Hãy hỏi về thời hạn, hình dạng của tải và số tiền đang có trước khi hỏi về kích cỡ.`,
  ),
  objectives: [],
  rules: [
    daysRule(21, L('Everything works in 21 days at the latest.', 'Chậm nhất 21 ngày nữa mọi thứ phải chạy được.')),
    monthlyRule(7000, 1000, L('A month with 1,000 requests per second in its busiest hour costs at most $7,000.', 'Một tháng có giờ cao điểm 1.000 request mỗi giây tốn nhiều nhất 7.000 USD.')),
  ],
  exam: {
    name: L('Open the box office', 'Mở bán vé'),
    seconds: minutes(60),
    load: curve([0, 400], [minutes(10), 1000], [minutes(15), 8000], [minutes(30), 8000], [minutes(40), 2000], [minutes(60), 1000]),
    events: [
      { at: minutes(10), text: L('The theatre announces the singer.', 'Nhà hát công bố tên ca sĩ.'), cause: () => {} },
      { at: minutes(22), text: L('One application server dies.', 'Một máy ứng dụng chết.'), cause: (world) => void world.cause({ kind: 'machine', part: 'app' }) },
      { at: minutes(45), text: L('The disk of the database server fails.', 'Ổ đĩa của máy chủ database hỏng.'), cause: (world) => void world.cause({ kind: 'machine', part: 'db' }) },
    ],
    checks: [secondsCheck(120), ordersCheck(3000), openCheck],
  },
};
