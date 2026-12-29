import { L } from '@techverse/i18n';
import { singlePoints } from '../engine/review';
import type { Placed, Plan, Side } from '../model/plan';
import { STAGES, startPlan } from '../model/stages';
import { ensure, findings, hint, part, twin } from './helpers';
import { costFor, drillFor, limitFor, type Job } from './types';

export { buildInTheCloud } from './in-the-cloud';
export { buildOnPremises } from './on-premises';

/** What the open workshop is measured by: requests per second, and dollars a month for them. */
const GOAL = 50_000;
const BUDGET = 60_000;

/** One complete design per side that reaches every goal. The moves lay it out piece by piece. */
const AFFORDABLE: Record<Side, Plan['parts']> = {
  onprem: {
    dns: part('s'), cdn: part('s'), waf: part('s'), line: part('m', 2), firewall: part('m', 2), lb: part('s', 2), gateway: part('s', 3),
    app: part('m', 12), worker: part('s', 6), cluster: part('s'), cache: twin('s'), pooler: part('s'), db: twin('m'), search: part('s', 6), queue: part('s'), storage: part('s'),
    monitoring: part('s'), backup: part('far'), cicd: part('s'), secrets: part('s'), access: part('s'), power: part('generator'),
  },
  cloud: {
    dns: part('s'), cdn: part('s'), waf: part('s'), firewall: part('s'), lb: part('s'), gateway: part('own', 4),
    app: part('l', 12, 80), worker: part('m', 6, 50), cluster: part('s'), cache: twin('m'), pooler: part('s'), db: twin('l'), search: part('m', 14), queue: part('s'), storage: part('s'),
    monitoring: part('s'), backup: part('far'), cicd: part('s'), secrets: part('s'), access: part('s'),
  },
};

const finished = (side: Side): Plan => ({ side, zones: 3, parts: AFFORDABLE[side] });
const single = ({ standby: _standby, ...placed }: Placed): Placed => placed;
/** Strong enough, but still in the rooms and without the spares that the learner has chosen. */
const strong = (plan: Plan): Plan => {
  const { line, firewall, lb, cache, db, ...pools } = AFFORDABLE[plan.side];
  const alone = { ...(line && { line: { ...line, count: 1 } }), ...(firewall && { firewall: { ...firewall, count: 1 } }), ...(lb && { lb: { ...lb, count: 1 } }), ...(cache && { cache: single(cache) }), ...(db && { db: single(db) }) };
  return ensure(plan, { ...pools, ...alone });
};
const complete = (plan: Plan): Plan => ensure(plan, AFFORDABLE[plan.side], 3);

const byName = (id: string) => {
  const name = STAGES.find((entry) => entry.id === id)?.name ?? L('', '');
  return { en: `“${name.en}”`, vi: `“${name.vi}”` };
};
const ready = byName('no-single-point');

export const openWorkshop: Job = {
  id: 'open-workshop',
  scored: false,
  mode: 'state',
  start: startPlan('onprem'),
  sides: ['onprem', 'cloud'],
  rps: 300,
  presets: true,
  brief: L(
    'Your own drawing board. Build whatever you like, in your own rooms or in the cloud, load it and break it. If you want a goal: Lan needs a system for 50,000 requests per second that survives the loss of a room, and Hoa pays at most $60,000 a month for it. Do it on both sides and compare what you had to think about.',
    'Bàn vẽ của riêng bạn. Muốn xây gì cũng được, trong phòng máy của mình hay trên cloud, rồi dồn tải và làm hỏng nó. Nếu cần một mục tiêu: Lan muốn có hệ thống chịu 50.000 request mỗi giây và vẫn sống khi mất một phòng máy, còn chị Hoa trả nhiều nhất 60.000 USD mỗi tháng. Hãy làm ở cả hai phía rồi so sánh xem bạn đã phải nghĩ về những gì.',
  ),
  debrief: L(
    'The two designs look alike on paper. The difference is in who does the work and when you pay. On-premises you bought for the busiest hour and the hour after a fire, months ahead. In the cloud you pay for each hour and each gigabyte, and you had to know which limits the provider has set. In both bills the largest line is the same: sending the data to the customers.',
    'Trên giấy, hai thiết kế trông giống nhau. Khác nhau ở chỗ ai làm việc và khi nào bạn trả tiền. Ở on-premises, bạn mua sẵn từ nhiều tháng trước cho giờ cao điểm và cho cả giờ sau vụ cháy. Trên cloud, bạn trả theo từng giờ, từng gigabyte, và phải biết nhà cung cấp đã đặt ra những giới hạn nào. Ở cả hai hoá đơn, dòng lớn nhất giống nhau: gửi dữ liệu tới khách hàng.',
  ),
  objectives: [
    {
      id: 'load',
      text: L('The design carries 50,000 requests per second.', 'Thiết kế chịu được 50.000 request mỗi giây.'),
      hint: hint(
        `Begin with the ready-made design ${ready.en} and press {findLimit}. The result names the part that gives way first. Make that one larger or add another, and measure again. It takes a few rounds, and the narrow place moves every time.`,
        `Bắt đầu từ thiết kế có sẵn ${ready.vi} rồi bấm {findLimit}. Kết quả cho biết thành phần nào chịu thua trước. Tăng cỡ hoặc thêm cái nữa cho thành phần đó, rồi đo lại. Mất vài vòng, và lần nào chỗ hẹp cũng dời đi.`,
      ),
      done: ({ plan }) => limitFor(plan).rps >= GOAL,
      move: ({ plan }) => strong(plan),
    },
    {
      id: 'alone',
      text: L('No single broken machine stops the shop.', 'Không một máy hỏng đơn lẻ nào làm cửa hàng dừng lại.'),
      hint: hint(
        '{tabReview} lists every part on which everything depends. Give pairs a {count} of 2 and data stores a {standby}. In the cloud, most of these parts are a service that has no single machine.',
        '{tabReview} liệt kê từng thành phần mà mọi thứ đang phụ thuộc vào. Với các cặp, đặt {count} là 2; với nơi giữ dữ liệu, bật {standby}. Trên cloud, phần lớn các thành phần này là dịch vụ, không có máy đơn lẻ nào.',
      ),
      done: ({ plan }) => singlePoints(plan).length === 0,
      move: ({ plan }) => complete(plan),
    },
    {
      id: 'room',
      text: L('Two minutes after a room or zone is lost at 50,000 requests per second, less than 1% of the requests fail.', 'Hai phút sau khi mất một phòng máy hay một zone ở mức 50.000 request mỗi giây, chưa tới 1% request bị lỗi.'),
      hint: hint(
        'Set the load to 50,000 and press {loseRoom} or {loseZone} in {tabReview}. Three rooms, a {standby} for cache and database, and half as many servers again as the load needs. On-premises the rest has to be enough at once. In the cloud, {cluster} brings new ones within a minute.',
        'Đặt tải 50.000 rồi bấm {loseRoom} hoặc {loseZone} trong {tabReview}. Cần ba phòng, {standby} cho cache và database, và số máy gấp rưỡi mức tải cần. Ở on-premises, phần còn lại phải đủ ngay lập tức. Trên cloud, {cluster} đưa máy mới vào trong vòng một phút.',
      ),
      done: ({ plan }) => drillFor(plan, { kind: 'zone' }, GOAL, 120).recovered,
      move: ({ plan }) => complete(plan),
    },
    {
      id: 'review',
      text: L('At 50,000 requests per second the review has no red finding.', 'Ở mức 50.000 request mỗi giây, phần rà soát không có mục đỏ nào.'),
      hint: hint(
        'Set the load to 50,000 and read {tabReview} from the top. Red means that it will hurt: something is overloaded, unprotected, or connected to nothing.',
        'Đặt tải 50.000 rồi đọc {tabReview} từ trên xuống. Màu đỏ nghĩa là chắc chắn sẽ đau: có thứ đang quá tải, không được bảo vệ, hoặc nối vào chỗ chẳng có gì.',
      ),
      done: ({ plan }) => findings(plan, GOAL, ['bad']).length === 0,
      move: ({ plan }) => complete(plan),
    },
    {
      id: 'cost',
      text: L('It does all this for at most $60,000 a month, at 50,000 requests per second in the busiest hour.', 'Làm được tất cả với nhiều nhất 60.000 USD mỗi tháng, tính cho giờ cao điểm 50.000 request mỗi giây.'),
      hint: hint(
        'Open {tabCost} and start with the longest line. The CDN has its price. But a second site, a line for 100 Gbps, or a database twice as large as needed are decisions you can take back. In the cloud, look at the minimum of the autoscaler as well: it runs all night.',
        'Mở {tabCost} và bắt đầu từ dòng dài nhất. CDN thì phải chịu. Nhưng địa điểm thứ hai, đường truyền 100 Gbps, hay database lớn gấp đôi mức cần thiết là những quyết định có thể rút lại. Trên cloud, xem thêm mức tối thiểu của autoscaler: nó chạy suốt đêm.',
      ),
      done: ({ plan }) => limitFor(plan).rps >= GOAL && costFor(plan, GOAL).monthly <= BUDGET,
      move: ({ plan }) => {
        const next = complete(plan);
        return costFor(next, GOAL).monthly <= BUDGET ? next : finished(plan.side);
      },
    },
  ],
};
