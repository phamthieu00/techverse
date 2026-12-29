import { L, type LocalizedText } from '@techverse/i18n';
import type { Use } from '../engine/flow';
import type { World } from '../engine/world';
import { PARTS, sizeOf, specOf } from '../model/parts';
import type { PartId, Plan, Side } from '../model/plan';

/** Colours of the two sides, in pictures only. Text keeps the colours of text, with a mark of the side beside it. */
export const SIDE_COLOR: Record<Side, string> = { onprem: '#ffd166', cloud: '#4fd1ff' };
export const SIDE_NAME: Record<Side, LocalizedText> = { onprem: L('On-premises', 'On-prem'), cloud: L('Cloud', 'Cloud') };

// --- Numbers ---------------------------------------------------------------------

const written = (value: number, digits = 0): LocalizedText => {
  const write = (tag: string) => value.toLocaleString(tag, { maximumFractionDigits: digits });
  return { en: write('en-US'), vi: write('vi-VN') };
};
const around = ({ en, vi }: LocalizedText, before: LocalizedText, after: LocalizedText): LocalizedText => ({ en: `${before.en}${en}${after.en}`, vi: `${before.vi}${vi}${after.vi}` });
const NOTHING = L('', '');

export const count = (value: number): LocalizedText => written(Math.round(value));
export const decimal = (value: number): LocalizedText => written(value, 1);
export const dollars = (value: number): LocalizedText => around(count(value), L('$', '$'), NOTHING);
/** Never rounded up to 100% while something is still failing. */
export const percent = (share: number): LocalizedText => around(written(Math.floor(share * 1000 + 1e-6) / 10, 1), NOTHING, L('%', '%'));
/** Visitors of a day, short enough for a button. */
export const crowd = (value: number): LocalizedText => (value >= 1e6 ? around(written(value / 1e6, 1), NOTHING, L(' million', ' triệu')) : count(value));
export const answerTime = (ms: number): LocalizedText => (ms <= 0 ? L('no answer', 'không trả lời') : ms < 1000 ? around(count(ms), NOTHING, L(' ms', ' ms')) : around(written(ms / 1000, 1), NOTHING, L(' s', ' giây')));
export const delivery = (days: number): LocalizedText => (days === 0 ? L('A few minutes', 'Vài phút') : days === 1 ? L('1 day', '1 ngày') : L(`${days} days`, `${days} ngày`));
/** Minutes or hours, whichever a person would say. */
export function lasting(seconds: number): LocalizedText {
  if (seconds < 90) return L(`${Math.round(seconds)} seconds`, `${Math.round(seconds)} giây`);
  if (seconds < 5400) {
    const minutes = Math.round(seconds / 60);
    return L(minutes === 1 ? '1 minute' : `${minutes} minutes`, `${minutes} phút`);
  }
  return around(written(Math.round(seconds / 1800) / 2, 1), NOTHING, L(' hours', ' giờ'));
}

/** How many of a part there are, in words. */
export function amount(plan: Plan, id: PartId, running: number): LocalizedText {
  const placed = plan.parts[id];
  const counting = specOf(plan.side, id)?.counting;
  if (!placed) return NOTHING;
  if (placed.max !== undefined) return L(`${placed.count} to ${placed.max}, ${running} of them at the load of this step`, `từ ${placed.count} tới ${placed.max}, ở mức tải của bước này là ${running}`);
  if (counting === 'shards' && placed.standby) return placed.count === 1 ? L('1 primary and 1 standby', '1 primary và 1 standby') : L(`${placed.count} shards, each with a standby`, `${placed.count} shard, mỗi shard có một standby`);
  if (counting === 'pair' && placed.count === 2) return L('2, one of them waits', '2, một chiếc đứng chờ');
  if (id === 'replica' && (plan.parts.db?.count ?? 1) > 1) return L(`${placed.count} for each database shard`, `${placed.count} cho mỗi shard của database`);
  return L(`${placed.count}`, `${placed.count}`);
}

// --- What customers notice ----------------------------------------------------------

export interface Notice {
  tone: 'good' | 'fair' | 'bad';
  text: LocalizedText;
  /** What is behind it, if there is anything to say. */
  why: LocalizedText | null;
}

/** From here on, hardly anything but files is answered: three of ten requests are pages. */
const NO_PAGES = 0.25;

function feeling({ flow, plan, damaged }: World): Pick<Notice, 'tone' | 'text'> {
  const { errors, p95, uses } = flow;
  const db = plan.parts.db;
  if (errors > 0.9) return { tone: 'bad', text: L('The shop is gone: no page and no image arrives.', 'Cửa hàng biến mất: không trang nào, không ảnh nào tới được.') };
  if (errors >= NO_PAGES && plan.parts.cdn) return { tone: 'bad', text: L('Hardly any page opens. The images still come from the CDN, so the percentage looks better than it is.', 'Hầu như không trang nào mở được. Ảnh vẫn tới từ CDN, nên tỷ lệ phần trăm trông đẹp hơn thực tế.') };
  if (errors > 0.01 && db && plan.parts.cache && (uses.db?.units ?? db.count) < db.count) return { tone: 'bad', text: L('People can look at pages that are in the cache, but many cannot order.', 'Khách xem được những trang có trong cache, nhưng nhiều người không đặt hàng được.') };
  if (errors > 0.01) {
    // In steps of five, so that the sentence does not change with every frame.
    const failing = errors < 0.05 ? Math.round(errors * 100) : Math.round(errors * 20) * 5;
    return { tone: 'bad', text: L(`About ${failing} of 100 requests fail.`, `Cứ 100 request thì khoảng ${failing} request lỗi.`) };
  }
  if (p95 > 1000) return { tone: 'fair', text: L('Everything arrives, but slowly. People get impatient.', 'Cái gì cũng tới, nhưng chậm. Khách bắt đầu sốt ruột.') };
  if (errors > 0.001) return { tone: 'fair', text: L('A few requests fail. Most people reload the page and go on.', 'Vài request lỗi. Phần lớn khách tải lại trang rồi đi tiếp.') };
  if (damaged) return { tone: 'good', text: L('Something is broken, and customers notice nothing.', 'Có thứ đang hỏng, và khách không nhận ra gì.') };
  return { tone: 'good', text: L('Customers notice nothing special. Pages open quickly.', 'Khách không thấy gì khác thường. Trang mở nhanh.') };
}

function power({ plan, incidents, mains, now }: World): LocalizedText | null {
  if (mains) return null;
  const since = incidents.findLast(({ fault, open }) => fault.kind === 'mains' && open)?.at ?? now;
  const minutes = plan.parts.power ? (sizeOf(plan, 'power').carries ?? 0) : 0;
  const left = minutes * 60 - (now - since);
  if (minutes === 0) return L('There is no emergency power, so every machine went dark at once.', 'Không có nguồn dự phòng, nên mọi máy tắt ngay lập tức.');
  if (left <= 0) return L('The batteries are empty, and every machine is off.', 'Bộ lưu điện đã cạn, mọi máy đều tắt.');
  if (minutes > 60) return L('The generator is running and lasts as long as there is diesel.', 'Máy phát đang chạy, còn dầu là còn điện.');
  const rest = lasting(left);
  return L(`The batteries last for another ${rest.en}.`, `Bộ lưu điện còn đủ cho ${rest.vi} nữa.`);
}

function cause(world: World): LocalizedText | null {
  const { plan, flow, machines, lostZone, now } = world;
  const cloud = plan.side === 'cloud';
  const dark = power(world);
  if (dark) return dark;
  const all = [...machines.values()].flat();
  const starting = all.filter(({ state }) => state === 'starting').length;
  const coming = starting === 0 ? null : starting === 1 ? L('One machine is starting.', 'Một máy đang khởi động.') : L(`${starting} machines are starting.`, `${starting} máy đang khởi động.`);
  const uses = Object.entries(flow.uses) as [PartId, Use][];
  const [hottest] = uses.filter(({ 1: { use, units } }) => use > 1 && units > 0).sort(([, a], [, b]) => b.use - a.use);
  if (hottest) {
    const [id, { use }] = hottest;
    const share = Math.min(999, Math.round(use * 100));
    return L(`Too much for this part: ${PARTS[id].name.en}, ${share}% of what it can do. ${coming?.en ?? ''}`.trim(), `Phần này đang quá sức: ${PARTS[id].name.vi}, ${share}% khả năng của nó. ${coming?.vi ?? ''}`.trim());
  }
  if (lostZone !== null) {
    if (plan.zones === 1) return cloud ? L('Everything stood in this one zone.', 'Mọi thứ nằm trong đúng zone này.') : L('Everything stood in this one room.', 'Mọi thứ nằm trong đúng phòng này.');
    const gone = cloud ? L(`One of ${plan.zones} zones is gone`, `Mất một trong ${plan.zones} zone`) : L(`One of ${plan.zones} rooms is gone`, `Mất một trong ${plan.zones} phòng máy`);
    return flow.errors > 0.01 ? L(`${gone.en}, and what is left is not enough at this moment.`, `${gone.vi}, và phần còn lại lúc này chưa đủ sức.`) : L(`${gone.en}. What is left does the work.`, `${gone.vi}. Phần còn lại làm việc thay.`);
  }
  for (const [id, list] of machines) {
    const waiting = list.some(({ state, spare, group }) => state === 'down' && !spare && list.some((other) => other.spare && other.state === 'up' && other.group === group));
    if (waiting) return L(`The spare is about to take over: ${PARTS[id].name.en}.`, `Máy dự phòng sắp tiếp quản: ${PARTS[id].name.vi}.`);
  }
  const back = Math.min(...all.filter(({ state, until }) => state === 'down' && until !== null).map(({ until }) => (until ?? now) - now));
  if (Number.isFinite(back)) {
    const wait = lasting(Math.max(1, back));
    return cloud ? L(`A new instance replaces the broken one in ${wait.en}, without anybody doing anything.`, `Một instance mới thay cái hỏng sau ${wait.vi}, không ai phải làm gì.`) : L(`A technician with a spare part is there in ${wait.en}.`, `Kỹ thuật viên mang linh kiện thay thế tới sau ${wait.vi}.`);
  }
  return coming;
}

/** One sentence for what a customer sees now, and one for the reason. */
export const notice = (world: World): Notice => ({ ...feeling(world), why: cause(world) });

// --- Labels ------------------------------------------------------------------------

export const TEXT = {
  steps: L('The five steps', 'Năm bước'),
  step: L('Step {n}', 'Bước {n}'),
  stepName: L('Step {n}: {name}. {load}, {visitors}', 'Bước {n}: {name}. {load}, {visitors}'),
  load: L('{n} requests per second', '{n} request mỗi giây'),
  loadShort: L('{n} requests/s', '{n} request/giây'),
  visitors: L('{n} visitors a day', '{n} lượt khách mỗi ngày'),
  seen: L('{done} of {total} steps seen', 'Đã xem {done}/{total} bước'),
  seenMark: L('seen', 'đã xem'),
  back: L('Back', 'Quay lại'),
  next: L('Next step', 'Bước tiếp'),
  /** The frame is drawn by `Live`. */
  fresh: L('New in this step, with a green frame in the pictures', 'Mới ở bước này, có viền xanh lá trong hình'),
  first: L('What every shop needs from the first day', 'Thứ cửa hàng nào cũng cần từ ngày đầu'),
  onlyOn: L('only {side}', 'chỉ {side}'),
  grown: L('Larger, or more of it: {parts}.', 'Lớn hơn, hoặc nhiều hơn: {parts}.'),
  why: L('Why now', 'Vì sao cần lúc này'),

  clock: L('Simulated time {time}, ten times faster than real time', 'Thời gian mô phỏng {time}, nhanh gấp mười lần thật'),
  play: L('Go on', 'Chạy tiếp'),
  pause: L('Pause', 'Tạm dừng'),
  shared: L('Customers, the same for both sides', 'Lượng khách, giống nhau cho cả hai bên'),
  slider: L('Load', 'Tải'),
  events: L('What happens to both sides', 'Chuyện xảy ra với cả hai bên'),
  breakOne: L('One machine breaks: {part}', 'Hỏng một máy: {part}'),
  zone: L('A room or a zone is lost', 'Mất một phòng máy hoặc một zone'),
  rush: L('Eight times the customers in one minute', 'Khách tăng gấp tám trong một phút'),
  rushOver: L('The crowd goes home', 'Đám đông ra về'),
  mains: L('The street loses power', 'Khu phố mất điện'),
  picture: L('Which picture', 'Xem bên nào'),
  managed: L('The provider runs this part, so there is no machine of yours that could break: {part}.', 'Nhà cung cấp vận hành phần này, nên không có máy nào của bạn để hỏng: {part}.'),
  noMachine: L('This side has no such machine: {part}.', 'Bên này không có máy nào như vậy: {part}.'),
  ownPower: L('Nothing happens here. The provider has batteries and generators of its own.', 'Ở đây không có gì xảy ra. Nhà cung cấp có bộ lưu điện và máy phát của riêng họ.'),
  status: L('{side}: what customers notice', '{side}: khách nhận ra điều gì'),
  served: L('Served', 'Phục vụ được'),
  p95: L('95 of 100 pages within', '95/100 trang trong vòng'),
  servers: L('App servers', 'Máy ứng dụng'),
  serversComing: L('{up}, {coming} starting', '{up}, thêm {coming} đang khởi động'),
  last: L('Last event', 'Vừa xảy ra'),

  part: L('The selected part on both sides', 'Thành phần đang chọn ở hai bên'),
  partHint: L('Click a part in one of the pictures to see it on both sides.', 'Bấm vào một thành phần trong hình để xem nó ở cả hai bên.'),
  size: L('Size', 'Cỡ'),
  number: L('How many', 'Số lượng'),
  arrives: L('Delivered in', 'Bao lâu thì có'),
  monthly: L('Per month', 'Mỗi tháng'),
  included: L('included elsewhere', 'đã tính ở phần khác'),
  notYet: L('Not part of this step.', 'Bước này chưa có.'),
  notHere: L('There is nothing to buy or set up here. The provider brings it along.', 'Ở đây không phải mua hay cài gì. Nhà cung cấp đã lo sẵn.'),

  table: L('The two sides in numbers', 'Hai bên qua các con số'),
  tableFor: L('For {n} requests per second in the busiest hour', 'Cho {n} request mỗi giây trong giờ cao điểm'),
  row: L('Question', 'Câu hỏi'),
  carries: L('Carries up to', 'Chịu được tới'),
  gives: L('Gives way first', 'Phần đuối sức trước'),
  givesNone: L('Nothing, as far as we measured', 'Chưa thấy, trong khoảng đã đo'),
  cost: L('Cost per month', 'Chi phí mỗi tháng'),
  costHint: L('purchases spread over {n} months', 'tiền mua máy chia đều cho {n} tháng'),
  upfront: L('To pay before it starts', 'Phải trả trước khi chạy'),
  wait: L('Until everything is delivered', 'Bao lâu thì có đủ mọi thứ'),
  machines: L('Machines you look after', 'Số máy bạn phải chăm sóc'),
  rented: L('None. {n} rented instances run on hardware of the provider.', 'Không có. {n} instance thuê chạy trên phần cứng của nhà cung cấp.'),
  rentedOne: L('None. One rented instance runs on hardware of the provider.', 'Không có. Một instance thuê chạy trên phần cứng của nhà cung cấp.'),
  people: L('People who run it', 'Người vận hành'),
  peopleValue: L('{n} full-time', '{n} người toàn thời gian'),
  oneMore: L('One more server takes', 'Thêm một máy chủ mất bao lâu'),
  oneMoreOwn: L('About {n} weeks from the order', 'Khoảng {n} tuần từ lúc đặt hàng'),
  oneMoreRented: L('About {time}, and nobody has to do it', 'Khoảng {time}, không ai phải làm gì'),
  oneMoreByHand: L('Minutes, but somebody has to start it', 'Vài phút, nhưng phải có người bật'),
  disk: L('Who replaces a broken disk', 'Ai thay ổ đĩa hỏng'),
  diskOwn: L('You. A technician with a spare part is there after about {time}.', 'Bạn. Kỹ thuật viên mang linh kiện tới sau khoảng {time}.'),
  diskRented: L('The provider. A new instance has taken over after about {time}.', 'Nhà cung cấp. Sau khoảng {time} đã có instance mới thay thế.'),
  alone: L('Parts of which only one exists', 'Phần chỉ có đúng một chiếc'),
  aloneNone: L('None that would stop the shop', 'Không có phần nào làm dừng cửa hàng'),
  advice: L('What a colleague would criticise', 'Đồng nghiệp sẽ góp ý gì'),
  adviceCount: L('{n} points', '{n} điểm'),
  adviceOne: L('1 point', '1 điểm'),
  adviceNone: L('Nothing serious', 'Không có gì nghiêm trọng'),
  honest: L(
    'Prices are rounded list prices without any discount. Three assumptions decide most of it: bought hardware is used for {months} months, the average hour has {average} of the load of the busiest one, and one engineer costs {engineer} a month. Change one of them, and the answer can change, too.',
    'Giá là giá niêm yết đã làm tròn, chưa có chiết khấu nào. Ba giả định quyết định phần lớn kết quả: phần cứng mua về dùng trong {months} tháng, giờ trung bình có tải bằng {average} giờ cao điểm, và một kỹ sư tốn {engineer} mỗi tháng. Đổi một trong ba, câu trả lời có thể đổi theo.',
  ),

  costChart: L('Cost per month over the five steps', 'Chi phí mỗi tháng qua năm bước'),
  costChartHint: L('Both scales grow tenfold from line to line, so equal distances mean equal ratios.', 'Cả hai trục đều tăng gấp mười qua mỗi vạch, nên khoảng cách bằng nhau nghĩa là tỷ lệ bằng nhau.'),
  costAxis: L('Requests per second in the busiest hour', 'Request mỗi giây trong giờ cao điểm'),
  costAt: L('{name}, {load}', '{name}, {load}'),
  crossing: L('About the same', 'Xấp xỉ nhau'),
  /** By the side that costs less before the lines meet. */
  crosses: {
    cloud: L('Up to step {before} the cloud costs less, from step {after} on the machines of your own do.', 'Tới bước {before}, cloud rẻ hơn. Từ bước {after} trở đi, máy của chính bạn rẻ hơn.'),
    onprem: L('Up to step {before} the machines of your own cost less, from step {after} on the cloud does.', 'Tới bước {before}, máy của chính bạn rẻ hơn. Từ bước {after} trở đi, cloud rẻ hơn.'),
  },
  crossesWhere: L('Where exactly the lines meet depends on the assumptions. Between the steps they are simply drawn straight.', 'Điểm gặp nhau chính xác tuỳ vào các giả định. Giữa hai bước, đường chỉ được nối thẳng.'),
  neverCrosses: {
    cloud: L('With these assumptions the cloud costs less in all five steps.', 'Với các giả định này, cloud rẻ hơn ở cả năm bước.'),
    onprem: L('With these assumptions the machines of your own cost less in all five steps.', 'Với các giả định này, máy của chính bạn rẻ hơn ở cả năm bước.'),
  },
  asTable: L('Show the numbers as a table', 'Xem số liệu dạng bảng'),

  dayChart: L('Application servers over one day', 'Máy chủ ứng dụng trong một ngày'),
  dayHint: L('At 20:00 the shop sends a message to all customers. The shaded area is capacity that is paid for and not used.', 'Lúc 20:00 cửa hàng gửi tin nhắn cho mọi khách hàng. Phần tô màu là sức chứa đã trả tiền mà không dùng tới.'),
  range: L('Part of the day', 'Khoảng thời gian'),
  whole: L('24 hours', '24 giờ'),
  close: L('Around 20:00', 'Quanh 20:00'),
  demand: L('Customers', 'Khách'),
  capacity: L('Capacity', 'Sức chứa'),
  idle: L('{share} of the paid capacity is used on this day.', 'dùng tới {share} sức chứa đã trả tiền trong ngày này.'),
  flat: L('Bought for the busiest hour, and there at night, too.', 'Mua cho giờ cao điểm, và ban đêm vẫn nằm đó.'),
  follows: L('The autoscaler follows the customers. New servers answer {time} after it has ordered them.', 'Autoscaler bám theo lượng khách. Máy mới trả lời được {time} sau khi được gọi.'),
  fixed: L('One instance without an autoscaler: here the cloud is a flat line, too.', 'Một instance, chưa có autoscaler: ở bước này cloud cũng là một đường thẳng.'),
  counting: L('The day is being simulated…', 'Đang mô phỏng một ngày…'),
  time: L('Time', 'Giờ'),
} as const;
