import { L, type LocalizedText } from '@techverse/i18n';
import type { Placed, Plan, Side, Zones } from './plan';

/**
 * The life of one shop, from a single server to a system for a whole country.
 * Each stage is a complete design on both sides, made for the same load, so the
 * two can be laid next to each other.
 */
export interface Stage {
  id: string;
  name: LocalizedText;
  /** Requests per second in the busiest hour. */
  rps: number;
  /** What has become too small, and what is added because of it. */
  story: LocalizedText;
  plans: Record<Side, Plan>;
}

const one = (size = 's'): Placed => ({ size, count: 1 });
const pair = (size = 's'): Placed => ({ size, count: 2 });
const some = (size: string, count: number, max?: number): Placed => ({ size, count, ...(max !== undefined && { max }) });
const safe = (size: string, count = 1): Placed => ({ size, count, standby: true });
const plan = (side: Side, zones: Zones, parts: Plan['parts']): Plan => ({ side, zones, parts });

export const STAGES: Stage[] = [
  {
    id: 'one-server',
    name: L('One server', 'Một máy chủ'),
    rps: 300,
    story: L(
      'The shop has just opened. Application, database and images live on one machine. That is not a mistake: it is cheap, easy to understand, and carries more than most people think. A backup and a firewall are needed from the first day.',
      'Cửa hàng vừa mở. Ứng dụng, database và ảnh cùng nằm trên một máy. Đó không phải là sai lầm: rẻ, dễ hiểu, và chịu được nhiều hơn người ta tưởng. Sao lưu và tường lửa thì cần ngay từ ngày đầu.',
    ),
    plans: {
      onprem: plan('onprem', 1, { dns: one(), firewall: one(), app: one(), backup: one('far') }),
      cloud: plan('cloud', 1, { dns: one(), firewall: one(), app: one('m'), backup: one('far') }),
    },
  },
  {
    id: 'split',
    name: L('Everyone gets a machine', 'Mỗi phần một máy'),
    rps: 1500,
    story: L(
      'Application and database fight for the same processor. The database moves to a machine of its own, a load balancer spreads the pages over several servers, uploads go to storage that all of them see, and a CDN takes the images off the line.',
      'Ứng dụng và database giành nhau một bộ xử lý. Database chuyển sang máy riêng, load balancer chia các trang cho nhiều máy chủ, file tải lên vào kho mà mọi máy đều thấy, và CDN gánh phần ảnh thay cho đường truyền.',
    ),
    plans: {
      onprem: plan('onprem', 1, { dns: one(), cdn: one(), line: one(), firewall: one(), lb: one(), app: some('s', 2), db: one('s'), storage: one(), monitoring: one(), backup: one('far'), access: one() }),
      cloud: plan('cloud', 2, { dns: one(), cdn: one(), firewall: one(), lb: one(), app: some('m', 2, 8), db: one('m'), storage: one(), monitoring: one(), backup: one('far'), access: one() }),
    },
  },
  {
    id: 'cached',
    name: L('Ask less, wait less', 'Hỏi ít đi, chờ ít đi'),
    rps: 6000,
    story: L(
      'The database is now the narrow place, mostly because of searches and pages that never change. A cache answers nine of ten reads, a search engine takes the searches, and a queue takes the slow work out of the checkout. The database gets a standby, because by now an hour without it costs real money.',
      'Giờ chỗ hẹp là database, chủ yếu vì tìm kiếm và những trang không bao giờ đổi. Cache trả lời chín trên mười lượt đọc, máy tìm kiếm nhận phần tìm kiếm, và hàng đợi đưa việc chậm ra khỏi bước thanh toán. Database có thêm standby, vì đến lúc này một giờ thiếu nó đã tốn tiền thật.',
    ),
    plans: {
      onprem: plan('onprem', 1, { dns: one(), cdn: one(), waf: one(), line: one(), firewall: pair(), lb: pair(), app: some('s', 3), worker: some('s', 2), cache: safe('s'), db: safe('s'), search: some('s', 2), queue: one(), storage: one(), monitoring: one(), backup: one('far'), cicd: one(), secrets: one(), access: one(), power: one('ups') }),
      cloud: plan('cloud', 2, { dns: one(), cdn: one(), waf: one(), firewall: one(), lb: one(), app: some('l', 3, 12), worker: some('m', 2, 6), cache: safe('m'), pooler: one(), db: safe('m'), search: some('m', 2), queue: one(), storage: one(), monitoring: one(), backup: one('far'), cicd: one(), secrets: one(), access: one() }),
    },
  },
  {
    id: 'no-single-point',
    name: L('Nothing may be alone', 'Không gì được đứng một mình'),
    rps: 20_000,
    story: L(
      'Machines break every month now, simply because there are so many. Every part has a second one, the second one stands somewhere else, and nobody has to get up at night. A gateway checks tokens once instead of in every service and turns away what is too much. Kubernetes looks after the containers.',
      'Giờ tháng nào cũng có máy hỏng, đơn giản vì có quá nhiều máy. Phần nào cũng có cái thứ hai, cái thứ hai đứng ở nơi khác, và không ai phải thức dậy giữa đêm. Gateway kiểm tra token một lần thay vì ở từng service và từ chối phần quá sức. Kubernetes trông coi các container.',
    ),
    plans: {
      onprem: plan('onprem', 3, { dns: one(), cdn: one(), waf: one(), line: pair('m'), firewall: pair('m'), lb: pair(), gateway: some('s', 2), app: some('m', 6), worker: some('s', 3), cluster: one(), cache: safe('s'), pooler: one(), db: safe('s'), replica: some('s', 1), search: some('s', 3), queue: one(), storage: one(), monitoring: one(), backup: one('far'), cicd: one(), secrets: one(), access: one(), power: one('generator') }),
      cloud: plan('cloud', 3, { dns: one(), cdn: one(), waf: one(), firewall: one(), lb: one(), gateway: some('own', 3), app: some('l', 6, 40), worker: some('m', 3, 18), cluster: one(), cache: safe('m'), pooler: one(), db: safe('m'), replica: some('m', 1), search: some('m', 6), queue: one(), storage: one(), monitoring: one(), backup: one('far'), cicd: one(), secrets: one(), access: one() }),
    },
  },
  {
    id: 'country',
    name: L('A whole country shops', 'Cả nước mua sắm'),
    rps: 100_000,
    story: L(
      'Twenty million visitors a day. No new kinds of parts, only more of them: the cache is split into shards, the database is the largest you can sensibly buy, and replicas carry the reads. One question is new: what if the whole place is lost? A second site with a small running copy answers it.',
      'Hai mươi triệu lượt khách mỗi ngày. Không có loại linh kiện nào mới, chỉ là nhiều hơn: cache chia thành shard, database là cỡ lớn nhất còn hợp lý, và replica gánh phần đọc. Có một câu hỏi mới: mất cả địa điểm này thì sao? Câu trả lời là địa điểm thứ hai với một bản nhỏ luôn chạy.',
    ),
    plans: {
      onprem: plan('onprem', 3, { dns: one(), cdn: one(), waf: one(), line: pair('m'), firewall: pair('m'), lb: pair('l'), gateway: some('s', 4), app: some('l', 14), worker: some('m', 7), cluster: one(), cache: safe('l', 2), pooler: one(), db: safe('l'), replica: some('m', 2), search: some('m', 4), queue: one(), storage: one(), monitoring: one(), backup: one('far'), cicd: one(), secrets: one(), access: one(), power: one('generator'), dr: one('warm') }),
      cloud: plan('cloud', 3, { dns: one(), cdn: one(), waf: one(), firewall: one(), lb: one(), gateway: some('own', 6), app: some('xl', 12, 90), worker: some('l', 4, 40), cluster: one(), cache: safe('l', 2), pooler: one(), db: safe('l', 2), replica: some('m', 2), search: some('l', 6), queue: one(), storage: one(), monitoring: one(), backup: one('far'), cicd: one(), secrets: one(), access: one(), dr: one('warm') }),
    },
  },
];

export const stage = (id: string): Stage => {
  const found = STAGES.find((entry) => entry.id === id);
  if (!found) throw new Error(`no stage ${id}`);
  return found;
};

/** Where every learner begins: one machine that does everything. */
export const startPlan = (side: Side): Plan => plan(side, 1, { app: one(side === 'cloud' ? 'm' : 's') });
