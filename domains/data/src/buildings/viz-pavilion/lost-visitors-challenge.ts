import { L, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type ChallengeDefinition, type Label, type Trace, type TraceLink, type TraceNode } from '@techverse/lab-engine';
import { psql } from '../../sim/table';
import { compare, count, errorBar, percent, points, pText, rateOf, splitP, type Arm } from './experiment';

/**
 * A new product page is tested on half of the visitors. It is heavy, and a
 * visitor is only recorded once the page has loaded. On slow connections some
 * people leave before that, so the visitors who did not wait are missing from
 * one side of the comparison.
 */
type FixId = 'longer' | 'downsample' | 'log-at-assignment' | 'strict' | 'new-salt';

interface Segment {
  name: string;
  /** Assigned by the server, per page. */
  assigned: [number, number];
  /** Share that leaves before the page has loaded, per page. */
  lost: [number, number];
  orders: [number, number];
  loadSeconds: [number, number];
}

const SEGMENTS: Segment[] = [
  { name: 'desktop', assigned: [80_112, 79_941], lost: [0.002, 0.003], orders: [4643, 4640], loadSeconds: [0.9, 1.3] },
  { name: 'mobile, fast', assigned: [83_894, 84_070], lost: [0.004, 0.008], orders: [2689, 2701], loadSeconds: [1.6, 2.9] },
  { name: 'mobile, slow', assigned: [36_051, 35_938], lost: [0.02, 0.26], orders: [688, 649], loadSeconds: [3.8, 11.4] },
];
const DAYS = 14;
/** A split this unlikely is not chance. The check runs on every test, so its threshold is strict. */
const SPLIT_LIMIT = 0.0005;

const recorded = (segment: Segment, page: 0 | 1) => Math.round(segment.assigned[page] * (1 - segment.lost[page]));
const total = (visitors: (segment: Segment) => number, page: 0 | 1, factor = 1): Arm => ({ visitors: SEGMENTS.reduce((sum, segment) => sum + visitors(segment), 0) * factor, orders: SEGMENTS.reduce((sum, segment) => sum + segment.orders[page], 0) * factor });
const assignedArms = (): [Arm, Arm] => [total((segment) => segment.assigned[0], 0), total((segment) => segment.assigned[1], 1)];
const recordedArms = (factor = 1): [Arm, Arm] => [total((segment) => recorded(segment, 0), 0, factor), total((segment) => recorded(segment, 1), 1, factor)];

/** The two groups that reach the analysis, and the p-value that counts as a win. */
function analysisOf(fix?: FixId): { a: Arm; b: Arm; alpha: number } {
  if (fix === 'log-at-assignment') { const [a, b] = assignedArms(); return { a, b, alpha: 0.05 }; }
  if (fix === 'longer') { const [a, b] = recordedArms(2); return { a, b, alpha: 0.05 }; }
  const [a, b] = recordedArms();
  if (fix === 'downsample') return { a: { visitors: b.visitors, orders: Math.round(rateOf(a) * b.visitors) }, b, alpha: 0.05 };
  return { a, b, alpha: fix === 'strict' ? 0.01 : 0.05 };
}

const NODES: TraceNode[] = [
  { id: 'server', kind: 'server', label: L('Web server', 'Web server'), caption: L('assigns A or B', 'chia A hoặc B'), position: { x: 0, y: 130 } },
  { id: 'browser', kind: 'client', label: L('Browser', 'Trình duyệt'), caption: L('loads the page', 'tải trang'), position: { x: 260, y: 130 } },
  { id: 'events', kind: 'queue', label: L('Analytics events', 'Sự kiện phân tích'), caption: L('who took part', 'ai đã tham gia'), position: { x: 520, y: 130 } },
  { id: 'report', kind: 'stage', label: L('Experiment report', 'Báo cáo thử nghiệm'), position: { x: 780, y: 130 } },
];
const LINKS: TraceLink[] = [
  { id: 'server-browser', a: 'server', b: 'browser' },
  { id: 'browser-events', a: 'browser', b: 'events' },
  { id: 'server-events', a: 'server', b: 'events' },
  { id: 'events-report', a: 'events', b: 'report' },
];

const FIX_STEP: Record<FixId, { title: LocalizedText; detail: LocalizedText }> = {
  longer: { title: L(`Run for ${DAYS * 2} days`, `Chạy ${DAYS * 2} ngày`), detail: L('Twice as many visitors, collected in the same way.', 'Gấp đôi số khách, thu thập theo cùng một cách.') },
  downsample: { title: L('Drop random visitors of page A', 'Bỏ ngẫu nhiên bớt khách của trang A'), detail: L('Until both groups have the same size.', 'Tới khi hai nhóm bằng nhau.') },
  'log-at-assignment': { title: L('The server records the assignment', 'Server ghi lại lúc chia nhóm'), detail: L('Before it sends the first byte of the page, and the test starts again with a new split.', 'Trước khi gửi byte đầu tiên của trang, và thử nghiệm bắt đầu lại với một lần chia mới.') },
  strict: { title: L('A win needs p < 0.01', 'Muốn thắng phải có p < 0.01'), detail: L('The same data, a stricter line.', 'Cùng dữ liệu, một vạch khắt khe hơn.') },
  'new-salt': { title: L('A new salt for the hash', 'Salt mới cho hàm băm'), detail: L('Every visitor is assigned again, and the test runs for another two weeks.', 'Mọi khách được chia lại từ đầu, và thử nghiệm chạy thêm hai tuần nữa.') },
};

function run(fix?: FixId): Trace {
  const { a, b, alpha } = analysisOf(fix);
  const result = compare(a, b);
  const [trueA, trueB] = assignedArms();
  const truth = compare(trueA, trueB);
  const split = splitP(a.visitors, b.visitors);
  const balanced = split >= SPLIT_LIMIT;
  const faithful = Math.abs(result.diff - truth.diff) < 0.0005;
  const win = result.p < alpha && result.diff > 0;
  const t = traceBuilder({ id: fix ? `viz-lost-visitors-${fix}` : 'viz-lost-visitors', title: L('The new product page', 'Trang sản phẩm mới'), nodes: NODES, links: LINKS, lanes: NODES.map((node) => node.id) });
  if (fix) {
    t.phase(L('Your change', 'Thay đổi của bạn'));
    t.local(fix === 'log-at-assignment' || fix === 'new-salt' ? 'server' : 'report', FIX_STEP[fix]);
  }
  t.phase(L('The test', 'Thử nghiệm'));
  t.hop('server', 'browser', { title: L('Half of the visitors get page B', 'Một nửa số khách nhận trang B'), detail: L('A hash of the visitor id decides, so a visitor always sees the same page.', 'Mã băm của id khách quyết định, nên mỗi khách luôn thấy cùng một trang.') });
  t.hop(fix === 'log-at-assignment' ? 'server' : 'browser', 'events', { status: balanced ? 'delivered' : 'error', title: L(`${count(a.visitors)} visitors on A, ${count(b.visitors)} on B`, `${count(a.visitors)} khách ở A, ${count(b.visitors)} ở B`), detail: L(`B has ${percent(b.visitors / (a.visitors + b.visitors), 1)} of them.`, `B chiếm ${percent(b.visitors / (a.visitors + b.visitors), 1)}.`) });
  t.phase(L('The result', 'Kết quả'));
  t.hop('events', 'report', {
    title: L(`${percent(rateOf(a))} against ${percent(rateOf(b))}, p = ${pText(result.p)}`, `${percent(rateOf(a))} so với ${percent(rateOf(b))}, p = ${pText(result.p)}`),
    detail: win ? L('The report says: page B wins.', 'Báo cáo nói: trang B thắng.') : L('The report says: no difference shown.', 'Báo cáo nói: chưa thấy khác biệt.'),
    state: [{ id: 'result', nodeId: 'report', title: L('B minus A, 95% interval', 'B trừ A, khoảng 95%'), columns: ['', '-0.5 … +0.5', L('points', 'điểm %')], rows: [['B-A', errorBar(result.low, result.diff, result.high, -0.005, 0.005, 0), points(result.diff)]] as Label[][] }],
  });
  const ok = balanced && faithful;
  t.local('report', { status: ok ? 'success' : 'error', title: ok ? L('The groups are comparable', 'Hai nhóm so sánh được với nhau') : L('After the launch, orders do not rise', 'Sau khi tung ra, số đơn không tăng'), detail: ok ? L('Everyone who was assigned is counted, and the result agrees with what the launch would show: no gain.', 'Mọi người đã được chia nhóm đều được đếm, và kết quả khớp với những gì sẽ thấy khi tung ra: không có mức tăng nào.') : L(`For all visitors the difference is ${points(truth.diff)} points, not ${points(result.diff)}.`, `Tính trên toàn bộ khách, hiệu số là ${points(truth.diff)} điểm phần trăm, không phải ${points(result.diff)}.`) });
  t.phase(undefined);
  return t.build({ ok, code: ok ? 'comparable' : balanced ? 'still-biased' : 'split-broken', summary: ok ? L('Same kind of visitors on both sides, so the comparison means something.', 'Hai bên cùng một kiểu khách, nên phép so sánh có ý nghĩa.') : L('The test compares two different kinds of visitors.', 'Thử nghiệm đang so sánh hai kiểu khách khác nhau.') }, { p: Number(result.p.toFixed(4)), diff: Number((result.diff * 100).toFixed(2)), split: Number(split.toPrecision(2)), win });
}

const FEEDBACK: Record<FixId, LocalizedText> = {
  longer: L('More visitors shrink the interval around the wrong number. The same people are missing in the third week as in the first, so the test is now more certain and still wrong.', 'Nhiều khách hơn chỉ thu hẹp khoảng tin cậy quanh một con số sai. Tuần thứ ba cũng thiếu đúng những người như tuần đầu, nên thử nghiệm giờ chắc chắn hơn mà vẫn sai.'),
  downsample: L('The counts are equal now and the alarm is silent, but the reason for the alarm is still there. You removed random visitors from A. The ones missing from B are not random: they are those who gave up waiting, and hardly any of them would have ordered.', 'Số lượng giờ đã bằng nhau và chuông báo đã im, nhưng lý do khiến chuông kêu vẫn còn đó. Bạn bỏ khách ngẫu nhiên khỏi A. Còn những người thiếu ở B thì không ngẫu nhiên: đó là những người đã bỏ cuộc vì chờ lâu, và gần như không ai trong số họ sẽ đặt hàng.'),
  'log-at-assignment': L('Now everybody who was given a page is counted, whether it loaded or not. The split is even, and the win is gone. That is the true answer: page B does not sell more, and on slow phones it drives people away. Make it lighter and test again.', 'Giờ ai được giao trang nào đều được đếm, dù trang có tải xong hay không. Tỷ lệ chia cân bằng, và chiến thắng biến mất. Đó mới là câu trả lời thật: trang B không bán được nhiều hơn, và trên điện thoại mạng chậm nó còn đuổi khách đi. Hãy làm nó nhẹ hơn rồi thử lại.'),
  strict: L('The p-value passes this line as well. A p-value answers how surprising the data would be if only chance were at work. Here something other than chance is at work, and no threshold repairs that.', 'Giá trị p vượt qua cả vạch này. P-value trả lời rằng dữ liệu bất ngờ tới mức nào nếu chỉ có may rủi tác động. Ở đây có thứ khác ngoài may rủi đang tác động, và không ngưỡng nào sửa được điều đó.'),
  'new-salt': L('A new salt helps when the assignment itself is uneven. It is not: the server gave out A and B equally often. The loss happens later, and it happens again.', 'Đổi salt có ích khi bản thân việc chia nhóm bị lệch. Ở đây thì không: server đã giao A và B số lần ngang nhau. Khách bị mất ở bước sau, và lại mất như cũ.'),
};

export const lostVisitorsChallenge: ChallengeDefinition = {
  brief: L(
    `A new product page with large pictures was tested for ${DAYS} days on half of the visitors. The report was clear: ${percent(rateOf(recordedArms()[1]))} of the visitors on page B ordered, against ${percent(rateOf(recordedArms()[0]))} on page A, p = ${pText(compare(...recordedArms()).p)}. Nobody looked early, there was one metric, and the length was fixed in advance. The page went live for everyone, and the number of orders did not move. You have the data of the test. Find out why the report was wrong and what has to change before the next one.`,
    `Một trang sản phẩm mới với ảnh lớn được thử trong ${DAYS} ngày trên một nửa số khách. Báo cáo rất rõ ràng: ${percent(rateOf(recordedArms()[1]))} khách ở trang B đặt hàng, so với ${percent(rateOf(recordedArms()[0]))} ở trang A, p = ${pText(compare(...recordedArms()).p)}. Không ai xem trước kết quả, chỉ có một metric, và độ dài được định từ đầu. Trang mới được bật cho mọi người, và số đơn không nhúc nhích. Bạn có dữ liệu của thử nghiệm. Hãy tìm xem vì sao báo cáo sai và phải thay đổi gì trước lần thử tiếp theo.`,
  ),
  objective: L('Both groups contain the same kind of visitors, and the measured difference is the one that a launch would show.', 'Hai nhóm gồm cùng một kiểu khách, và hiệu số đo được chính là thứ sẽ thấy khi tung ra.'),
  symptom: () => run(),
  diagnostics: [
    {
      id: 'split',
      label: L('Compare the sizes of the two groups with the plan', 'So kích thước hai nhóm với kế hoạch'),
      command: "SELECT variant, COUNT(DISTINCT visitor_id) AS visitors, COUNT(DISTINCT order_id) AS orders FROM exposures LEFT JOIN orders USING (visitor_id) WHERE test = 'product-page' GROUP BY variant",
      run: () => { const [a, b] = recordedArms(); return `${psql(['variant', 'visitors', 'orders'], [['A', a.visitors, a.orders], ['B', b.visitors, b.orders]])}\n\nplan 50/50, chi-square test of the split: p = ${splitP(a.visitors, b.visitors).toExponential(1)}`; },
    },
    {
      id: 'segments',
      label: L('Split the groups by device and connection', 'Tách hai nhóm theo thiết bị và kết nối'),
      command: "SELECT segment, SUM(CASE WHEN variant = 'A' THEN 1 END) AS a, SUM(CASE WHEN variant = 'B' THEN 1 END) AS b, ROUND(100.0 * AVG(CASE WHEN variant = 'B' THEN 1 ELSE 0 END), 1) AS b_share FROM exposures WHERE test = 'product-page' GROUP BY segment",
      run: () => psql(['segment', 'a', 'b', 'b_share'], SEGMENTS.map((segment) => [segment.name, recorded(segment, 0), recorded(segment, 1), percent(recorded(segment, 1) / (recorded(segment, 0) + recorded(segment, 1)), 1)])),
    },
    {
      id: 'server-log',
      label: L('Count the assignments in the log of the web server', 'Đếm số lần chia nhóm trong log của web server'),
      command: "SELECT variant, COUNT(DISTINCT visitor_id) FROM server_log WHERE event = 'assigned' AND test = 'product-page' GROUP BY variant",
      run: () => { const [a, b] = assignedArms(); return psql(['variant', 'count'], [['A', a.visitors], ['B', b.visitors]]); },
    },
    {
      id: 'load-time',
      label: L('Look at the loading times', 'Xem thời gian tải trang'),
      command: 'SELECT segment, median_load_a, median_load_b FROM page_timing ORDER BY median_load_b',
      run: () => psql(['segment', 'median_load_a', 'median_load_b'], SEGMENTS.map((segment) => [segment.name, `${segment.loadSeconds[0].toFixed(1)} s`, `${segment.loadSeconds[1].toFixed(1)} s`])),
    },
    {
      id: 'code',
      label: L('Read where a visitor is recorded', 'Đọc xem khách được ghi nhận ở đâu'),
      command: 'grep -n -A2 exposure web/experiment.js',
      run: () => ["18:window.addEventListener('load', () => {", "19-  send('exposure', { test: 'product-page', variant, visitorId });", '20-});'].join('\n'),
    },
  ],
  fixes: [
    { id: 'longer', label: L('Run the test for twice as long, so that chance plays a smaller part', 'Chạy thử nghiệm lâu gấp đôi để may rủi bớt ảnh hưởng') },
    { id: 'downsample', label: L('Remove random visitors from page A until both groups are equally large', 'Bỏ ngẫu nhiên khách khỏi trang A tới khi hai nhóm lớn bằng nhau') },
    { id: 'new-salt', label: L('Assign the visitors again with a new salt and repeat the test', 'Chia lại khách với một salt mới rồi thử lại') },
    { id: 'log-at-assignment', label: L('Record every visitor on the server at the moment of assignment, and repeat the test', 'Ghi nhận mọi khách trên server ngay lúc chia nhóm, rồi thử lại') },
    { id: 'strict', label: L('Require p < 0.01 before a page wins', 'Yêu cầu p < 0.01 thì mới công nhận trang thắng') },
  ],
  attempt(fixId) {
    const known = (Object.keys(FEEDBACK) as FixId[]).find((id) => id === fixId);
    const trace = run(known);
    return { solved: trace.outcome.ok, trace, feedback: known ? FEEDBACK[known] : L('Nothing changed.', 'Không có gì thay đổi.') };
  },
  hints: [
    L('Before you read the result of a test, count the people in it. How many should each group have?', 'Trước khi đọc kết quả thử nghiệm, hãy đếm số người trong đó. Mỗi nhóm đáng lẽ có bao nhiêu?'),
    L('The server assigned the visitors evenly. Somewhere between the assignment and the report, one group lost more people than the other. Which people?', 'Server đã chia khách đều nhau. Đâu đó giữa lúc chia nhóm và báo cáo, một nhóm mất nhiều người hơn nhóm kia. Họ là những ai?'),
    L('A visitor counts only after the `load` event. What happens to someone who leaves after eight seconds of waiting?', 'Khách chỉ được tính sau sự kiện `load`. Chuyện gì xảy ra với người bỏ đi sau tám giây chờ?'),
  ],
  solution: L(
    `This is a **sample ratio mismatch**. The plan was 50/50, and the report had ${percent(recordedArms()[1].visitors / (recordedArms()[0].visitors + recordedArms()[1].visitors), 1)} of its visitors on B. That sounds close, but with almost 400,000 people it cannot be chance. The heavy page took more than ten seconds on slow connections, a quarter of those visitors left, and because a visitor was recorded only after \`load\`, they vanished from B. People who leave do not buy. Taking them out of the denominator raises the rate without one additional order. The number of missing visitors is not the problem, their **kind** is, so equal group sizes after trimming prove nothing. Record the assignment where it happens, analyse everyone who was assigned, and test the split automatically before anyone sees a result. If the check fails, do not read the result; look for the cause.`,
    `Đây là **sample ratio mismatch** (tỷ lệ mẫu bị lệch). Kế hoạch là 50/50, còn trong báo cáo B chỉ có ${percent(recordedArms()[1].visitors / (recordedArms()[0].visitors + recordedArms()[1].visitors), 1)} số khách. Nghe thì gần bằng, nhưng với gần 400.000 người thì đó không thể là may rủi. Trang nặng mất hơn mười giây trên kết nối chậm, một phần tư số khách đó bỏ đi, và vì khách chỉ được ghi nhận sau \`load\` nên họ biến mất khỏi B. Người bỏ đi thì không mua hàng. Loại họ khỏi mẫu số làm tỷ lệ tăng lên mà không có thêm một đơn nào. Vấn đề không phải là thiếu bao nhiêu khách, mà là thiếu **kiểu** khách nào, nên cắt bớt cho hai nhóm bằng nhau chẳng chứng minh được gì. Hãy ghi nhận việc chia nhóm ngay tại nơi nó xảy ra, phân tích tất cả những ai đã được chia, và tự động kiểm tra tỷ lệ chia trước khi ai đó thấy kết quả. Nếu kiểm tra thất bại, đừng đọc kết quả; hãy đi tìm nguyên nhân.`,
  ),
};

