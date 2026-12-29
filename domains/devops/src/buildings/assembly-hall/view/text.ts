import { L, same, useLocale, type Locale, type LocalizedText } from '@techverse/i18n';
import type { Fault } from '../engine/world';
import { PARTS, sizeOf, specOf, type LoadUnit, type Tier } from '../model/parts';
import { PART_IDS, type PartId, type Plan, type Side } from '../model/plan';

/** Everything the workshop says, except the names of the controls that hints quote: those are in `labels.ts`. */
export const TEXT = {
  // The toolbar
  play: L('Go on', 'Chạy tiếp'),
  pause: L('Pause', 'Tạm dừng'),
  speed: L('Speed', 'Tốc độ'),
  side: L('Where the system stands', 'Hệ thống đặt ở đâu'),
  undo: L('Undo', 'Hoàn tác'),
  redo: L('Redo', 'Làm lại thao tác'),
  presets: L('Ready-made designs', 'Thiết kế có sẵn'),
  presetItem: L('{name}, for {n}/s', '{name}, cho {n}/s'),
  close: L('Close', 'Đóng'),
  broken: L('Something is broken here.', 'Có thứ đang hỏng.'),
  clock: L('Simulated time', 'Thời gian mô phỏng'),

  // The numbers
  numbers: L('Key figures', 'Các con số chính'),
  now: L('Now', 'Hiện tại'),
  perSecond: same('{n}/s'),
  atOnce: L('{n} visitors at once', '{n} khách cùng lúc'),
  served: L('Served', 'Phục vụ được'),
  nobodyFails: L('nobody gets an error', 'không ai gặp lỗi'),
  fail: L('{n}/s get an error', '{n}/s gặp lỗi'),
  p95: L('Answer time, p95', 'Độ trễ, p95'),
  p95Note: L('95 of 100 pages are faster', '95 trên 100 trang nhanh hơn'),
  carries: L('Carries up to', 'Chịu được tới'),
  carriesMore: L('over {n}/s', 'hơn {n}/s'),
  perDay: L('{n} visitors a day', '{n} khách mỗi ngày'),
  noWorker: L('Nobody takes the jobs out of the queue.', 'Không ai lấy việc khỏi hàng đợi.'),
  first: L('First to give way: {part}', 'Chịu thua trước: {part}'),
  perMonth: L('Per month', 'Mỗi tháng'),
  busiest: L('with {n}/s in the busiest hour', 'khi giờ cao điểm có {n}/s'),
  upfront: L('To buy first', 'Tiền mua ban đầu'),
  upfrontNote: L('before anything runs', 'phải trả trước'),
  ready: L('Ready in', 'Có hàng sau'),
  readyCloud: L('Ready in', 'Dùng được sau'),
  readyOwn: L('order, deliver, install', 'đặt, giao, lắp đặt'),
  readyRented: L('it only has to be started', 'chỉ cần bật lên'),

  // What the last change has brought
  board: L('This is a drawing board: what you change is there at once. How long the real thing takes stands under “Ready in”.', 'Đây là bàn vẽ: đổi gì là có ngay. Ngoài đời mất bao lâu thì xem ở ô “{ready}”.'),
  more: L('Carries {n}/s more.', 'Chịu thêm được {n}/s.'),
  less: L('Carries {n}/s less.', 'Sức chịu tải giảm {n}/s.'),
  unchanged: L('It carries no more than before. First to give way is still: {part}.', 'Sức chịu tải không đổi. Chịu thua trước vẫn là: {part}.'),
  unchangedOps: L('It carries no more, and that is not what this part is for.', 'Sức chịu tải không đổi, và phần này vốn không dùng để tăng tải.'),
  nextLimit: L('Now the first to give way is: {part}.', 'Giờ thứ chịu thua trước là: {part}.'),
  noLimit: L('Nothing gives way up to {n}/s.', 'Tới {n}/s vẫn chưa có gì chịu thua.'),
  costsMore: L('{n} more a month.', 'Mỗi tháng tốn thêm {n}.'),
  costsLess: L('{n} less a month.', 'Mỗi tháng bớt được {n}.'),
  added: L('{part} added.', 'Đã thêm {part}.'),
  removed: L('{part} removed.', 'Đã gỡ {part}.'),
  altered: L('{part}: {how}.', '{part}: {how}.'),
  changes: L('{n} changes to the design.', 'Thiết kế có {n} thay đổi.'),

  // The load
  loadName: L('Requests per second', 'Số request mỗi giây'),
  loadValue: L('{n} requests per second', '{n} request mỗi giây'),
  limitMark: L('limit', 'giới hạn'),
  surgeLeft: L('Surge: {time} left, then back to {n}/s', 'Cao điểm: còn {time}, rồi về lại {n}/s'),
  surgeStop: L('End the surge', 'Kết thúc cao điểm'),
  climbing: L('The load goes up…', 'Đang tăng tải…'),
  climbStop: L('Stop', 'Dừng'),
  found: L('Good up to about {good}/s. At {n}/s it is too much.', 'Ổn tới khoảng {good}/s. Ở {n}/s thì quá sức.'),
  foundPart: L('First to give way: {part}, at {use}.', 'Chịu thua trước: {part}, ở mức {use}.'),
  foundErrors: L('{n} of the requests fail.', '{n} số request bị lỗi.'),
  foundSlow: L('Pages take too long: p95 is {time}.', 'Trang tải quá lâu: p95 là {time}.'),
  foundQueue: L('Nobody gets an error yet, but the queue grows without end.', 'Chưa ai gặp lỗi, nhưng hàng đợi cứ dài ra mãi.'),
  foundNone: L('Even {n}/s are no problem. The bench cannot send more.', 'Tới {n}/s vẫn không sao. Bàn thử không gửi nhiều hơn được nữa.'),
  back: L('Back to {n}/s', 'Về lại {n}/s'),
  botsName: L('Bot requests per second', 'Số request của bot mỗi giây'),

  // The panels
  tabs: L('Panels', 'Các mục'),
  current: L('Now', 'Đang làm'),
  yourJob: L('Your job', 'Việc của bạn'),
  finished: L('Done', 'Hoàn thành'),
  step: L('Step {n} of {total}', 'Bước {n}/{total}'),
  steps: L('All steps', 'Tất cả các bước'),
  objectives: L('To do', 'Cần làm'),
  together: L('All of these have to be true at the same time.', 'Tất cả những điều này phải đúng cùng một lúc.'),
  done: L('done', 'xong'),
  hint: L('Give me a hint', 'Cho tôi một gợi ý'),
  show: L('Do this step for me', 'Làm giúp tôi bước này'),
  hintCosts: L('Every hint costs points.', 'Mỗi gợi ý đều bị trừ điểm.'),
  rules: L('Rules', 'Điều kiện'),
  met: L('met', 'đạt'),
  unmet: L('not met', 'chưa đạt'),
  progress: L('{done} of {total} done', 'xong {done}/{total} việc'),
  rulesOpen: L('Rules that are not met yet: {n}', 'Số điều kiện chưa đạt: {n}'),
  score: L('Score {score} of 100. Hints: {hints}. Days that went wrong: {failed}.', 'Điểm {score}/100. Gợi ý: {hints}. Số ngày không trót lọt: {failed}.'),
  restart: L('Start over', 'Làm lại từ đầu'),
  restartAsk: L('Forget your designs and everything you did here?', 'Bỏ hết thiết kế và những gì bạn đã làm ở đây?'),
  restartYes: L('Yes, start over', 'Đồng ý, làm lại'),
  restartNo: L('Keep going', 'Làm tiếp'),

  // The day of an exam
  exam: L('The test', 'Bài kiểm tra'),
  examNote: L('The design is locked while the day runs: {time} in about a minute. This is what counts:', 'Thiết kế bị khoá trong lúc chạy: {time} gói trong khoảng một phút. Cần đạt:'),
  examCosts: L('A day that goes wrong costs points.', 'Mỗi ngày không trót lọt đều bị trừ điểm.'),
  examFirst: L('First every rule has to be met.', 'Trước hết phải đạt mọi điều kiện.'),
  examRuns: L('It is running. Nobody can change the design now.', 'Đang chạy. Lúc này không ai sửa được thiết kế.'),
  examFailed: L('Days that went wrong: {n}', 'Số ngày không trót lọt: {n}'),
  examTime: L('{now} of {total}', '{now} / {total}'),
  events: L('What happens', 'Diễn biến'),
  eventsNone: L('Nothing yet.', 'Chưa có gì.'),
  checks: L('What counts', 'Cần đạt'),
  skip: L('Skip to the end', 'Tới thẳng kết quả'),
  passed: L('It held.', 'Hệ thống đã trụ được.'),
  failed: L('It did not hold.', 'Hệ thống không trụ được.'),
  failedNote: L('Your design is still there. Change what gave way, then open again.', 'Thiết kế của bạn vẫn còn nguyên. Sửa chỗ đã chịu thua rồi mở lại.'),
  toBench: L('Back to the drawing board', 'Về lại bàn vẽ'),
  lost: L('Lost so far', 'Đã mất'),
  lostNote: L('requests that got an error', 'request bị lỗi'),
  chart: L('Requests over the day', 'Request trong ngày'),
  chartText: L('Asked for at most {peak}/s. Lost {lost} of {all} requests so far.', 'Cao nhất {peak}/s. Tới giờ đã mất {lost} trên {all} request.'),
  asked: L('asked', 'yêu cầu'),
  answered: L('answered', 'được trả lời'),
  missed: L('failed', 'bị lỗi'),

  // One part
  pick: L('Choose a part in the picture, or add one from the list.', 'Chọn một thành phần trong hình, hoặc thêm từ danh sách.'),
  openParts: L('Show the list', 'Mở danh sách'),
  notThere: L('Not part of the design yet.', 'Chưa có trong thiết kế.'),
  notHere: L('There is nothing to buy or set up here on this side.', 'Ở phía này không có gì để mua hay dựng.'),
  without: L('Without it', 'Nếu không có nó'),
  product: L('What you would use', 'Dùng thứ gì'),
  other: L('On the other side', 'Ở phía bên kia'),
  otherCloud: L('Nothing to buy: the provider has it already, and it is in the price.', 'Không phải mua: nhà cung cấp đã có sẵn và tính trong giá.'),
  setup: L('Setup', 'Thiết lập'),
  locked: L('The design is locked until the day is over.', 'Thiết kế bị khoá cho tới hết ngày.'),
  countLess: L('One less', 'Bớt một'),
  countMore: L('One more', 'Thêm một'),
  most: L('at most {n}', 'tối đa {n}'),
  countPool: L('All of them work.', 'Tất cả cùng làm việc.'),
  countPair: L('The second one waits for the first to fail.', 'Chiếc thứ hai chờ chiếc thứ nhất hỏng.'),
  countShards: L('Shards: each holds a part of the data.', 'Shard: mỗi cái giữ một phần dữ liệu.'),
  countReplica: L('Copies for each shard.', 'Số bản sao cho mỗi shard.'),
  countScaled: L('The group never gets smaller than this.', 'Nhóm không bao giờ nhỏ hơn mức này.'),
  standbyNote: L('Each has a copy that takes over.', 'Mỗi cái có một bản sao để tiếp quản.'),
  autoscale: L('Scale by itself', 'Tự co giãn'),
  busy: L('Load now', 'Tải lúc này'),
  noLoad: L('This part does not carry requests, so there is no load to measure.', 'Phần này không gánh request nên không có tải để đo.'),
  unlimited: L('It grows by itself. There is no limit you could reach here.', 'Nó tự lớn lên. Ở đây không có giới hạn nào để chạm tới.'),
  machines: L('Machines', 'Máy'),
  up: L('{n} working', '{n} đang chạy'),
  starting: L('{n} starting', '{n} đang khởi động'),
  down: L('{n} broken', '{n} hỏng'),
  spare: L('{n} waiting as a spare', '{n} chờ làm dự phòng'),
  managed: L('The provider looks after the machines, so there is none to break.', 'Nhà cung cấp lo phần máy, nên không có máy nào để làm hỏng.'),
  backlog: L('Jobs waiting', 'Việc đang chờ'),
  warmth: L('Filled', 'Đã đầy'),
  price: L('Price', 'Giá'),
  priceEach: L('{price} each', '{price} mỗi cái'),
  priceEachMonth: L('{price} a month each', '{price} mỗi tháng mỗi cái'),
  monthly: L('Per month in this design', 'Mỗi tháng trong thiết kế này'),
  bought: L('To buy first', 'Tiền mua ban đầu'),
  delivery: L('Until it works', 'Bao lâu thì chạy được'),

  // Configuration
  config: L('Configuration', 'Cấu hình'),
  files: L('Files', 'File'),
  copy: L('Copy', 'Sao chép'),
  copied: L('Copied', 'Đã chép'),
  newLines: L('Lines marked with + are new since your last change: {n}.', 'Dòng có dấu + là dòng mới sau thay đổi vừa rồi: {n}.'),
  newLine: L('new', 'mới'),
  notes: L('Lines worth understanding', 'Những dòng nên hiểu'),
  fileText: L('Text of {path}', 'Nội dung {path}'),

  // The list of parts
  catalogue: L('Add a part here, or drag it into the picture.', 'Thêm ở đây, hoặc kéo vào hình.'),
  addPart: same('{add}: {part}'),
  openPart: L('Open: {part}', 'Mở: {part}'),
  open: L('Open', 'Mở'),
  placed: L('in the design', 'đã có'),

  // Review
  reviewNote: L('What an experienced colleague would say, worst first.', 'Một đồng nghiệp nhiều kinh nghiệm sẽ nói gì, nặng nhất trước.'),
  reviewEmpty: L('Nothing to complain about at this load.', 'Với mức tải này thì không có gì để chê.'),
  look: L('Look at it', 'Xem thử'),
  bad: L('This will hurt', 'Sẽ có chuyện'),
  warn: L('Risk', 'Rủi ro'),
  info: L('Worth a thought', 'Nên cân nhắc'),
  faults: L('Break something', 'Thử làm hỏng'),
  faultsNote: L('Break it here, where nobody gets hurt, and watch what customers notice.', 'Làm hỏng ở đây chẳng hại ai. Hãy xem khách nhận ra điều gì.'),
  breakHint: L('To break one machine, open its part:', 'Muốn làm hỏng một máy, hãy mở thành phần đó:'),
  incidents: L('What customers noticed', 'Khách nhận ra điều gì'),
  incidentsEmpty: L('Nothing has been broken yet.', 'Chưa có gì bị làm hỏng.'),
  noticedNothing: L('Nothing. Practically no request failed.', 'Không gì cả. Gần như không request nào bị lỗi.'),
  noticedBlink: L('Hardly anything: at worst {n} of the requests failed, for less than a second.', 'Gần như không: lúc tệ nhất {n} số request bị lỗi, chưa tới một giây.'),
  noticed: L('At worst {n} of the requests failed. It lasted {time}.', 'Lúc tệ nhất {n} số request bị lỗi. Kéo dài {time}.'),
  noticedOpen: L('At worst {n} of the requests failed. So far {time}, and it goes on.', 'Lúc tệ nhất {n} số request bị lỗi. Tới giờ là {time}, và vẫn còn tiếp.'),
  overtaken: L('Ended because you changed the design.', 'Kết thúc vì bạn đã đổi thiết kế.'),

  // Cost
  costSum: L('Together per month', 'Tổng mỗi tháng'),
  costNote: L('Purchases are spread over {months} months.', 'Tiền mua được chia đều cho {months} tháng.'),
  costUpfront: L('To pay before anything runs', 'Phải trả trước khi có gì chạy'),
  costYears: L('Paid after three years', 'Tổng đã trả sau ba năm'),
  costFor: L('With {n}/s in the busiest hour', 'Khi giờ cao điểm có {n}/s'),
  racks: L('Racks', 'Tủ rack'),
  ownMachines: L('Machines of your own', 'Máy của bạn'),
  power: L('Power', 'Điện'),
  people: L('People to run it', 'Người vận hành'),
  assumptions: L('What these numbers assume', 'Những con số này giả định gì'),
  assume: {
    average: L('The average hour has {n} of the load of the busiest one.', 'Một giờ trung bình có tải bằng {n} giờ cao điểm.'),
    months: L('Hardware is written off over {n} months.', 'Phần cứng khấu hao trong {n} tháng.'),
    support: L('Support and spare parts cost {n} of the purchase per year.', 'Bảo hành và linh kiện mỗi năm bằng {n} tiền mua.'),
    power: L('A kilowatt-hour costs ${n}, and cooling needs half as much again.', 'Một kWh giá {n} USD, làm mát tốn thêm một nửa chỗ đó.'),
    rack: L('A rack in a rented room costs {n} a month and holds {m} machines.', 'Một tủ rack trong phòng thuê giá {n} mỗi tháng, chứa được {m} máy.'),
    switches: L('Switches and cables for one rack: {n}.', 'Switch và cáp cho một tủ: {n}.'),
    engineer: L('One engineer costs {n} a month.', 'Một kỹ sư tốn {n} mỗi tháng.'),
    prices: L('Prices are rounded list prices, without discounts.', 'Giá là giá niêm yết đã làm tròn, chưa trừ chiết khấu.'),
  },
  otherSide: L('Your design on the other side ({side}), same load: {month} a month, {upfront} to buy first.', 'Thiết kế của bạn ở phía bên kia ({side}), cùng mức tải: {month} mỗi tháng, tiền mua ban đầu {upfront}.'),

  // Log
  logEmpty: L('Nothing has happened yet.', 'Chưa có chuyện gì xảy ra.'),
  logName: L('What has happened', 'Chuyện đã xảy ra'),
} as const;

export const SIDE_NAME: Record<Side, LocalizedText> = { onprem: L('On-premises', 'On-prem'), cloud: L('Cloud', 'Cloud') };

export const TIER_NAME: Record<Tier, LocalizedText> = {
  edge: L('In front of everything', 'Đứng trước tất cả'),
  entry: L('The entrance', 'Cửa vào'),
  app: L('Your code', 'Mã nguồn của bạn'),
  data: L('Data', 'Dữ liệu'),
  ops: L('Running it', 'Vận hành'),
};

/** What a load is counted in: `{load}` of `{capacity}`. */
export const LOAD_TEXT: Record<LoadUnit, LocalizedText> = {
  rps: L('{load} of {capacity} requests per second', '{load} trên {capacity} request mỗi giây'),
  gbps: L('{load} of {capacity} Gbps', '{load} trên {capacity} Gbps'),
  cores: L('{load} of {capacity} cores busy', '{load} trên {capacity} nhân đang bận'),
  ops: L('{load} of {capacity} operations per second', '{load} trên {capacity} thao tác mỗi giây'),
  msgs: L('{load} of {capacity} messages per second', '{load} trên {capacity} thông điệp mỗi giây'),
  connections: L('{load} of {capacity} connections open', '{load} trên {capacity} kết nối đang mở'),
};

export function faultText(fault: Fault, side: Side): LocalizedText {
  const cloud = side === 'cloud';
  switch (fault.kind) {
    case 'machine': {
      const { name } = PARTS[fault.part];
      return fault.part === 'line' ? L('A line was cut', 'Đứt một đường truyền') : L(`One machine broke: ${name.en}`, `Hỏng một máy: ${name.vi}`);
    }
    case 'zone':
      return cloud ? L('Zone A was lost', 'Mất zone A') : L('Room A was lost', 'Mất phòng máy A');
    case 'site':
      return cloud ? L('The whole region was lost', 'Mất cả region') : L('The whole building was lost', 'Mất cả toà nhà');
    case 'flush':
      return L('The cache was emptied', 'Cache bị xoá sạch');
    case 'mains':
      return L('The power was cut', 'Mất điện');
  }
}

/** How big a part is, in a few words: `2 × 16 cores, 64 GB`. */
export function sizeText(plan: Plan, id: PartId): LocalizedText {
  const placed = plan.parts[id];
  const spec = specOf(plan.side, id);
  if (!placed || !spec) return same('');
  const { label } = sizeOf(plan, id);
  const many = placed.max !== undefined ? `${placed.count}–${placed.max} × ` : placed.count > 1 ? `${placed.count} × ` : '';
  return placed.standby ? L(`${many}${label.en}, with standby`, `${many}${label.vi}, có standby`) : L(`${many}${label.en}`, `${many}${label.vi}`);
}

export interface Difference {
  /** `null`: more than one part, or only the rooms. */
  part: PartId | null;
  text: LocalizedText;
}

/** What somebody who sees both designs would say has changed. */
export function differenceOf(from: Plan, to: Plan, rooms: LocalizedText): Difference {
  const parts = PART_IDS.filter((id) => JSON.stringify(from.parts[id]) !== JSON.stringify(to.parts[id]));
  const fill = (text: LocalizedText, values: Record<string, LocalizedText>): LocalizedText => {
    const put = (locale: Locale) => Object.entries(values).reduce((line, [key, value]) => line.replace(`{${key}}`, value[locale]), text[locale]);
    return L(put('en'), put('vi'));
  };
  const zones = from.zones !== to.zones;
  if (parts.length === 0) return { part: null, text: fill(TEXT.altered, { part: rooms, how: same(String(to.zones)) }) };
  if (parts.length > 1 || zones) return { part: null, text: fill(TEXT.changes, { n: same(String(parts.length + (zones ? 1 : 0))) }) };
  const [part] = parts;
  const { name } = PARTS[part];
  if (!from.parts[part]) return { part, text: fill(TEXT.added, { part: name }) };
  if (!to.parts[part]) return { part, text: fill(TEXT.removed, { part: name }) };
  return { part, text: fill(TEXT.altered, { part: name, how: sizeText(to, part) }) };
}

/** A name at the beginning of a sentence stays as it is; the first sentence of an explanation fits a list. */
export const firstSentence = (text: string): string => /^.*?[.!?](?=\s|$)/.exec(text)?.[0] ?? text;

// --- Numbers ------------------------------------------------------------------------

export interface Numbers {
  /** 19,680 or 19.680. */
  whole(value: number): string;
  /** At most `digits` behind the comma. */
  upTo(value: number, digits: number): string;
  /** Three digits are enough: 814,000, then 8 million. */
  about(value: number): string;
  money(value: number): string;
  /** A share, 0..1. Never 100% while something is missing, and never 0% while something is there. */
  percent(value: number): string;
  /** How full something is. Beyond its limit it is never `100%`, and far beyond the exact number says nothing. */
  use(value: number): string;
  /** Milliseconds. */
  wait(ms: number): string;
  /** `12:05`, or `3:12:05`. */
  clock(seconds: number): string;
  /** `40 seconds`, `12 minutes`. */
  span(seconds: number): string;
  /** Days until something is delivered; 0 are minutes. */
  delivery(days: number): string;
}

function numbersOf(locale: Locale): Numbers {
  const tag = locale === 'vi' ? 'vi-VN' : 'en-US';
  const vi = locale === 'vi';
  const cached = [0, 1, 2].map((digits) => new Intl.NumberFormat(tag, { maximumFractionDigits: digits }));
  const upTo = (value: number, digits: number) => cached[digits].format(value);
  const whole = (value: number) => upTo(Math.round(value), 0);
  const plural = (count: number, one: string, many: string, local: string) => `${whole(count)} ${vi ? local : count === 1 ? one : many}`;
  return {
    whole,
    upTo,
    about: (value) => {
      if (value >= 1e6) return `${upTo(value / 1e6, value < 1e7 ? 1 : 0)} ${vi ? 'triệu' : 'million'}`;
      const step = 10 ** Math.max(0, Math.floor(Math.log10(Math.max(1, value))) - 2);
      return whole(Math.round(value / step) * step);
    },
    money: (value) => (vi ? `${whole(value)} USD` : `${value < 0 ? '−' : ''}$${whole(Math.abs(value))}`),
    percent: (value) => {
      const percent = value * 100;
      if (percent > 0 && percent < 0.01) return `<${upTo(0.01, 2)}%`;
      const digits = percent >= 99 || percent < 1 ? 2 : percent < 10 ? 1 : 0;
      const step = 10 ** digits;
      return `${upTo(percent < 100 && percent > 99 ? Math.floor(percent * step) / step : percent, digits)}%`;
    },
    use: (value) => (value > 9.99 ? '>999%' : `${whole(value > 1 ? Math.ceil(value * 100) : value * 100)}%`),
    wait: (ms) => (ms < 1000 ? `${whole(ms)} ms` : `${upTo(ms / 1000, 1)} ${vi ? 'giây' : 's'}`),
    clock: (seconds) => {
      const total = Math.max(0, Math.floor(seconds));
      const [h, m, s] = [Math.floor(total / 3600), Math.floor((total % 3600) / 60), total % 60];
      const two = (value: number) => String(value).padStart(2, '0');
      return h > 0 ? `${h}:${two(m)}:${two(s)}` : `${m}:${two(s)}`;
    },
    span: (seconds) => {
      if (seconds < 120) return plural(Math.round(seconds), 'second', 'seconds', 'giây');
      if (seconds < 7200) return plural(Math.round(seconds / 60), 'minute', 'minutes', 'phút');
      return `${upTo(seconds / 3600, 1)} ${vi ? 'giờ' : 'hours'}`;
    },
    delivery: (days) => {
      if (days === 0) return vi ? 'vài phút' : 'minutes';
      if (days < 14) return plural(days, 'day', 'days', 'ngày');
      return plural(Math.round(days / 7), 'week', 'weeks', 'tuần');
    },
  };
}

const NUMBERS: Record<Locale, Numbers> = { en: numbersOf('en'), vi: numbersOf('vi') };

export const useNumbers = (): Numbers => NUMBERS[useLocale().locale];
