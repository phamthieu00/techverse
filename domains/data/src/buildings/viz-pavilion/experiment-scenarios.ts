import { L } from '@techverse/i18n';
import { traceBuilder, type Label, type StatePanel, type Trace, type TraceLink, type TraceNode } from '@techverse/lab-engine';
import { compare, constantBoundary, count, crossedBy, errorBar, interval, percent, points, pText, rateOf, sampleSize, simulateDays, Z95, type Arm } from './experiment';

const NODES: TraceNode[] = [
  { id: 'visitors', kind: 'user', label: L('Visitors', 'Khách truy cập'), caption: L('split at random', 'chia ngẫu nhiên'), position: { x: 0, y: 130 } },
  { id: 'test', kind: 'service', label: L('Experiment', 'Thử nghiệm'), caption: L('page A or page B', 'trang A hoặc trang B'), position: { x: 260, y: 130 } },
  { id: 'chart', kind: 'stage', label: L('The chart', 'Biểu đồ'), caption: L('conversion rate', 'tỷ lệ chuyển đổi'), position: { x: 520, y: 130 } },
  { id: 'reader', kind: 'user', label: L('The reader', 'Người đọc'), caption: L('decides', 'ra quyết định'), position: { x: 780, y: 130 } },
];
const LINKS: TraceLink[] = [
  { id: 'visitors-test', a: 'visitors', b: 'test' },
  { id: 'test-chart', a: 'test', b: 'chart' },
  { id: 'chart-reader', a: 'chart', b: 'reader' },
];
const builder = (id: string, title: ReturnType<typeof L>) => traceBuilder({ id, title, nodes: NODES, links: LINKS, lanes: NODES.map((node) => node.id) });
const plot = (id: string, title: ReturnType<typeof L>, head: string, rows: [string, string][]): StatePanel => ({ id, nodeId: 'chart', title, columns: ['', head], rows: rows.map((row): Label[] => [...row]) });
const pp = (value: number, digits = 2) => L(`${points(value, digits)} points`, `${points(value, digits)} điểm phần trăm`);

/** Minutes per order in two warehouses: enough to tell the spread of orders from the uncertainty of a mean. */
const PACKING = { a: { mean: 42, sd: 18 }, b: { mean: 39, sd: 17 }, n: 400 };

/** One data set with three kinds of error bar, then two intervals that overlap although the difference is real. */
export function errorBars(): Trace {
  const t = builder('viz-error-bars', L('The same bar with three lengths', 'Cùng một thanh, ba độ dài'));
  const { a, b, n } = PACKING;
  const bars = (half: (sd: number) => number): [string, string][] => ([['A', a], ['B', b]] as const).map(([name, arm]) => [`${name}  ${arm.mean}`, errorBar(arm.mean - half(arm.sd), arm.mean, arm.mean + half(arm.sd), 20, 62)]);
  const se = (sd: number) => sd / Math.sqrt(n);
  const half = Z95 * Math.sqrt(se(a.sd) ** 2 + se(b.sd) ** 2);
  const packing = { low: b.mean - a.mean - half, high: b.mean - a.mean + half };
  t.phase(L('Minutes to pack an order', 'Số phút đóng gói một đơn'));
  t.hop('test', 'chart', { title: L(`Two ways of packing, ${n} orders each`, `Hai cách đóng gói, mỗi cách ${n} đơn`), detail: L('A takes 42 minutes on average, B takes 39. The chart needs error bars, and the tool offers three kinds.', 'Cách A trung bình mất 42 phút, cách B mất 39. Biểu đồ cần thanh sai số, và công cụ đưa ra ba loại.') });
  t.hop('chart', 'reader', { status: 'error', title: L('Standard deviation: "no difference"', 'Độ lệch chuẩn: "chẳng khác gì"'), detail: L('These bars show how much single **orders** differ from each other. They do not shrink with more data, and they say nothing about how well the average is known.', 'Các thanh này cho thấy từng **đơn hàng** khác nhau bao nhiêu. Chúng không ngắn lại khi có thêm dữ liệu, và không nói gì về việc ta biết giá trị trung bình chính xác tới đâu.'), state: [plot('sd', L('mean ± standard deviation', 'trung bình ± độ lệch chuẩn'), '20 … 62 min', bars((sd) => sd))] });
  t.hop('chart', 'reader', { status: 'error', title: L('Standard error: "clearly different"', 'Sai số chuẩn: "khác nhau rõ ràng"'), detail: L('Now the bars are twenty times shorter. One standard error to each side is only a 68% interval, so this picture looks more certain than it is.', 'Giờ các thanh ngắn đi hai mươi lần. Một sai số chuẩn về mỗi phía chỉ là khoảng 68%, nên hình này trông chắc chắn hơn thực tế.'), state: [plot('se', L('mean ± standard error', 'trung bình ± sai số chuẩn'), '20 … 62 min', bars(se))] });
  t.hop('chart', 'reader', { status: 'success', title: L('95% interval of the difference', 'Khoảng tin cậy 95% của hiệu số'), detail: L(`The question is about the **difference**, so draw that: B is between ${Math.abs(packing.high).toFixed(1)} and ${Math.abs(packing.low).toFixed(1)} minutes faster. Zero is outside.`, `Câu hỏi là về **hiệu số**, vậy hãy vẽ chính nó: B nhanh hơn từ ${Math.abs(packing.high).toFixed(1)} tới ${Math.abs(packing.low).toFixed(1)} phút. Số 0 nằm ngoài khoảng.`), state: [plot('diff', L('B minus A, 95% interval', 'B trừ A, khoảng 95%'), '-8 … +4 min', [['B-A', errorBar(packing.low, b.mean - a.mean, packing.high, -8, 4, 0)]])] });
  t.phase(L('Overlapping intervals', 'Các khoảng chồng lên nhau'));
  const left: Arm = { visitors: 20_000, orders: 800 };
  const right: Arm = { visitors: 20_000, orders: 890 };
  const result = compare(left, right);
  const [ia, ib] = [interval(left), interval(right)];
  t.hop('test', 'chart', { title: L(`Conversion: ${percent(rateOf(left))} against ${percent(rateOf(right))}`, `Chuyển đổi: ${percent(rateOf(left))} so với ${percent(rateOf(right))}`), detail: L(`Two pages, ${count(left.visitors)} visitors each. Each rate has its own 95% interval.`, `Hai trang, mỗi trang ${count(left.visitors)} khách. Mỗi tỷ lệ có khoảng tin cậy 95% riêng.`), state: [plot('each', L('Each rate, 95% interval', 'Từng tỷ lệ, khoảng 95%'), '3.5% … 5.0%', [['A', errorBar(ia.low, rateOf(left), ia.high, 0.035, 0.05)], ['B', errorBar(ib.low, rateOf(right), ib.high, 0.035, 0.05)]])] });
  t.local('reader', { status: 'error', title: L('"They overlap, so there is no difference"', '"Chúng chồng nhau, vậy là không khác biệt"'), detail: L(`A up to ${percent(ia.high)}, B from ${percent(ib.low)}: they do overlap. But both ends would have to be unlucky at once, in opposite directions.`, `A tới ${percent(ia.high)}, B từ ${percent(ib.low)}: đúng là có chồng nhau. Nhưng để vậy thì cả hai phải cùng xui một lúc, theo hai hướng ngược nhau.`) });
  t.hop('chart', 'reader', { status: 'success', title: L(`Difference: ${points(result.low)} to ${points(result.high)} points`, `Hiệu số: từ ${points(result.low)} tới ${points(result.high)} điểm phần trăm`), detail: L(`Zero is outside, p = ${pText(result.p)}. Intervals that do **not** overlap do show a difference. Intervals that overlap leave the question open.`, `Số 0 nằm ngoài, p = ${pText(result.p)}. Các khoảng **không** chồng nhau thì đúng là có khác biệt. Còn chồng nhau thì câu hỏi vẫn bỏ ngỏ.`), state: [plot('rate-diff', L('B minus A, 95% interval', 'B trừ A, khoảng 95%'), '-0.5 … +1.0', [['B-A', errorBar(result.low, result.diff, result.high, -0.005, 0.01, 0)]])] });
  t.phase(undefined);
  return t.build({ ok: true, code: 'difference-shown', summary: L('Name the kind of error bar, and draw the interval of the thing you ask about.', 'Hãy ghi rõ loại thanh sai số, và vẽ khoảng tin cậy của chính điều bạn đang hỏi.') }, { overlap: ia.high > ib.low, p: Number(result.p.toFixed(3)), packingHigh: Number(packing.high.toFixed(1)) });
}

const DAYS = 14;
/** Chosen because it crosses the line: about one in five such tests does. */
const SEED = 56;

/** Both arms get the same page, and somebody looks every day. */
export function dailyLooks(): Trace {
  const t = builder('viz-daily-looks', L('Two identical pages, one winner', 'Hai trang giống hệt, một người thắng'));
  const days = simulateDays({ days: DAYS, perArm: 1500, rateA: 0.04, rateB: 0.04, seed: SEED });
  const results = days.map((day) => compare(day.a, day.b));
  const first = results.findIndex((result) => result.p < 0.05);
  const last = results[DAYS - 1];
  const crossing = crossedBy(DAYS, Z95);
  const strict = constantBoundary(DAYS);
  const panel = (until: number): StatePanel => ({
    id: 'days', nodeId: 'chart', title: L('B minus A so far, 95% interval', 'B trừ A tính tới lúc đó, khoảng 95%'), columns: [L('day', 'ngày'), '-1.5 … +1.5', L('points', 'điểm %'), 'p'],
    rows: results.slice(0, until).map((result, index): Label[] => [String(index + 1), errorBar(result.low, result.diff, result.high, -0.015, 0.015, 0), points(result.diff), pText(result.p)]),
  });
  t.phase(L('The plan', 'Kế hoạch'));
  t.hop('visitors', 'test', { title: L(`${DAYS} days, 1,500 visitors per page and day`, `${DAYS} ngày, 1.500 khách mỗi trang mỗi ngày`), detail: L('A secret that the team does not know: a deployment error sends page A to both groups. The true difference is zero.', 'Một bí mật mà cả nhóm không biết: do lỗi triển khai, cả hai nhóm đều nhận trang A. Khác biệt thật sự bằng 0.') });
  t.phase(L('Looking every day', 'Ngày nào cũng xem'));
  t.hop('test', 'chart', { title: L(`Days 1 to ${first}: nothing yet`, `Ngày 1 tới ${first}: chưa có gì`), detail: L('The difference jumps at first and calms down, as it always does when the numbers are small.', 'Lúc đầu hiệu số nhảy lung tung rồi dịu dần, như mọi khi dữ liệu còn ít.'), state: [panel(first)] });
  t.hop('chart', 'reader', { status: 'error', title: L(`Day ${first + 1}: p = ${pText(results[first].p)}`, `Ngày ${first + 1}: p = ${pText(results[first].p)}`), detail: L(`"Significant! ${points(results[first].diff)} points." Somebody stops the test and writes the announcement.`, `"Có ý nghĩa thống kê! ${points(results[first].diff)} điểm phần trăm." Có người dừng thử nghiệm và viết thông báo.`), state: [panel(first + 1)] });
  t.phase(L('If the test had gone on', 'Nếu thử nghiệm được chạy tiếp'));
  t.hop('test', 'chart', { title: L(`Day ${DAYS}: ${points(last.diff)} points, p = ${pText(last.p)}`, `Ngày ${DAYS}: ${points(last.diff)} điểm phần trăm, p = ${pText(last.p)}`), detail: L('The winner is gone. It was a high point of a random walk.', 'Người thắng đã biến mất. Đó chỉ là một đỉnh của một bước đi ngẫu nhiên.'), state: [panel(DAYS)] });
  t.phase(L('How often does this happen?', 'Chuyện này có hay xảy ra không?'));
  t.local('reader', { status: 'error', title: L(`${DAYS} looks: ${percent(crossing[DAYS - 1], 0)} false winners instead of 5%`, `${DAYS} lần xem: ${percent(crossing[DAYS - 1], 0)} người thắng giả thay vì 5%`), detail: L('The 5% are promised for **one** look at a moment fixed in advance. Every further look is another chance to be fooled.', 'Mức 5% chỉ được hứa cho **một** lần xem, vào thời điểm đã định trước. Mỗi lần xem thêm là một cơ hội nữa để bị lừa.'), state: [{ id: 'looks', nodeId: 'reader', title: L('False winners when A and B are equal', 'Người thắng giả khi A và B như nhau'), columns: [L('looks', 'số lần xem'), L('p < 0.05 at some look', 'p < 0.05 ở lần nào đó')], rows: [1, 2, 5, 10, 14].map((looks): Label[] => [String(looks), percent(crossedBy(looks, Z95).at(-1) ?? 0, 1)]) }] });
  t.local('reader', { status: 'success', title: L('Two honest ways out', 'Hai lối ra trung thực'), detail: L(`Fix the end in advance and decide only then. Or use a **sequential test**, which pays for the looks with a stricter line: for ${DAYS} equal looks the z-value has to pass ${strict.toFixed(2)} instead of ${Z95.toFixed(2)}, and the total error stays at 5%.`, `Định trước ngày kết thúc và chỉ quyết định vào lúc đó. Hoặc dùng **kiểm định tuần tự** (sequential test), trả giá cho các lần xem bằng một vạch khắt khe hơn: với ${DAYS} lần xem cách đều, giá trị z phải vượt ${strict.toFixed(2)} thay vì ${Z95.toFixed(2)}, và tổng sai lầm vẫn giữ ở 5%.`) });
  t.phase(undefined);
  return t.build({ ok: false, code: 'false-winner', summary: L('Look often enough, and chance will hand you a winner.', 'Cứ xem đủ nhiều lần, may rủi sẽ trao cho bạn một người thắng.') }, { day: first + 1, pFirst: Number(results[first].p.toFixed(3)), pLast: Number(last.p.toFixed(3)), falseWinners: Number(crossing[DAYS - 1].toFixed(3)) });
}

/** Too small to see anything, large enough to see everything, and just right. */
export function sizeMatters(): Trace {
  const t = builder('viz-size', L('Three results, three sentences', 'Ba kết quả, ba câu kết luận'));
  const WORTH = 0.004;
  const story = (visitors: number, orders: [number, number]) => { const [a, b] = orders.map((value) => ({ visitors, orders: value })); return { a, b, visitors, result: compare(a, b) }; };
  const small = story(3000, [120, 129]);
  const huge = story(4_000_000, [160_000, 161_600]);
  const right = story(40_000, [1600, 1880]);
  const view = (id: string, entry: typeof small): StatePanel => plot(id, L('B minus A, 95% interval', 'B trừ A, khoảng 95%'), '-1.0 … +1.5', [['B-A', errorBar(entry.result.low, entry.result.diff, entry.result.high, -0.01, 0.015, 0)]]);
  const need = sampleSize(0.04, WORTH);
  const range = (entry: typeof small) => L(`${points(entry.result.low)} to ${points(entry.result.high)} points`, `từ ${points(entry.result.low)} tới ${points(entry.result.high)} điểm phần trăm`);
  t.phase(L('Before the test', 'Trước thử nghiệm'));
  t.local('reader', { title: L(`What would be worth it? ${pp(WORTH, 1).en}`, `Bao nhiêu thì đáng? ${pp(WORTH, 1).vi}`), detail: L(`Below that the new page does not pay for its maintenance. To find such an effect on top of 4% in 80 of 100 cases, the test needs ${count(need)} visitors **per page**. Half the effect needs about four times as many: ${count(sampleSize(0.04, WORTH / 2))}.`, `Dưới mức đó trang mới không bù nổi công bảo trì. Để tìm ra một hiệu ứng như vậy trên nền 4% trong 80 trên 100 trường hợp, thử nghiệm cần ${count(need)} khách **mỗi trang**. Hiệu ứng nhỏ một nửa thì cần gấp khoảng bốn lần: ${count(sampleSize(0.04, WORTH / 2))}.`) });
  t.phase(L('Too small', 'Quá nhỏ'));
  t.hop('test', 'chart', { title: L(`${count(small.visitors)} visitors per page, p = ${pText(small.result.p)}`, `${count(small.visitors)} khách mỗi trang, p = ${pText(small.result.p)}`), detail: L(`The interval goes from ${range(small).en}.`, `Khoảng tin cậy trải ${range(small).vi}.`), state: [view('small', small)] });
  t.hop('chart', 'reader', { status: 'error', title: L('"It makes no difference"', '"Chẳng khác gì cả"'), detail: L('That is not what the data say. A gain worth having and a painful loss are both inside the interval. The honest sentence: **we do not know yet**.', 'Dữ liệu không nói vậy. Cả một mức tăng đáng giá lẫn một mức giảm đau đớn đều nằm trong khoảng. Câu trung thực là: **chúng ta chưa biết**.') });
  t.phase(L('Huge', 'Khổng lồ'));
  t.hop('test', 'chart', { title: L(`${count(huge.visitors)} visitors per page, p = ${pText(huge.result.p)}`, `${count(huge.visitors)} khách mỗi trang, p = ${pText(huge.result.p)}`), detail: L(`The interval goes from ${range(huge).en}. Zero is excluded.`, `Khoảng tin cậy trải ${range(huge).vi}. Số 0 bị loại.`), state: [view('huge', huge)] });
  t.hop('chart', 'reader', { status: 'error', title: L('"Highly significant, ship it"', '"Rất có ý nghĩa, tung ra thôi"'), detail: L(`Significant means "probably not zero". The whole interval is far below the ${pp(WORTH, 1).en} that would be worth it. The honest sentence: **real, and too small to matter**.`, `Có ý nghĩa thống kê nghĩa là "nhiều khả năng khác 0". Cả khoảng tin cậy nằm thấp hơn hẳn mức ${pp(WORTH, 1).vi} đáng để làm. Câu trung thực là: **có thật, và quá nhỏ để đáng quan tâm**.`) });
  t.phase(L('Planned', 'Có kế hoạch'));
  t.hop('test', 'chart', { title: L(`${count(right.visitors)} visitors per page, p = ${pText(right.result.p)}`, `${count(right.visitors)} khách mỗi trang, p = ${pText(right.result.p)}`), detail: L(`The interval goes from ${range(right).en}.`, `Khoảng tin cậy trải ${range(right).vi}.`), state: [view('right', right)] });
  t.hop('chart', 'reader', { status: 'success', title: L('"Worth it, even in the cautious case"', '"Đáng làm, kể cả trong trường hợp dè dặt"'), detail: L(`Even the lower end is no less than ${pp(WORTH, 1).en}. The honest sentence gives the range, not only the middle.`, `Ngay cả đầu dưới cũng không thấp hơn ${pp(WORTH, 1).vi}. Câu trung thực đưa ra cả khoảng, không chỉ con số ở giữa.`) });
  t.phase(undefined);
  return t.build({ ok: true, code: 'three-sentences', summary: L('Compare the interval with zero and with the smallest effect that would matter.', 'Hãy so khoảng tin cậy với số 0 và với hiệu ứng nhỏ nhất đáng quan tâm.') }, { need, smallP: Number(small.result.p.toFixed(2)), hugeHigh: Number(huge.result.high.toFixed(4)), rightLow: Number(right.result.low.toFixed(4)) });
}

