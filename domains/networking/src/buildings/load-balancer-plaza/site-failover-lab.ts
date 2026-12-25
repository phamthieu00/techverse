import { L, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type LabConfig, type LabDefinition, type StatePanel, type Trace, type TraceNode } from '@techverse/lab-engine';
import { say } from '../../sim';
import { anycastSite, detectSeconds, dnsMoveSeconds, dnsSite, GROUPS, SITE_IDS, type SiteId, SITES, type UserGroup } from './sites';

/** What the plan is measured against. */
export const TARGET = { regionMs: 150, backSeconds: 180, backShare: 0.9, peak: 0.85, budget: 210, dnsQps: 400 } as const;
/** Assumptions about the world: resolvers that ask for the name, a short loss on the monitoring path, BGP convergence. */
const WORLD = { resolvers: 12_000, blipSeconds: 15, convergeSeconds: 20 } as const;
const FAILED: SiteId = 'iad';
const TOTAL = GROUPS.reduce((sum, users) => sum + users.load, 0);

export interface Plan {
  steering: 'dns' | 'dns-ecs' | 'anycast';
  layout: 'active-passive' | 'active-active';
  ttl: number;
  interval: number;
  fails: number;
  /** Thousand requests per second that one site can serve. */
  capacity: number;
}

const whole = (value: unknown, min: number, max: number, fallback: number) => (typeof value === 'number' && Number.isFinite(value) ? Math.min(max, Math.max(min, Math.round(value))) : fallback);

export function readPlan(config: LabConfig): Plan {
  return {
    steering: config.steering === 'dns-ecs' || config.steering === 'anycast' ? config.steering : 'dns',
    layout: config.layout === 'active-active' ? 'active-active' : 'active-passive',
    ttl: whole(config.ttl, 5, 3600, 3600),
    interval: whole(config.interval, 5, 60, 30),
    fails: whole(config.fails, 1, 10, 3),
    capacity: whole(config.capacity, 20, 120, 40),
  };
}

/** In active-passive, Virginia serves everybody and Frankfurt waits. */
const inService = (plan: Plan, down?: SiteId): SiteId[] => (plan.layout === 'active-active' ? SITE_IDS.filter((site) => site !== down) : [down === 'iad' ? 'fra' : 'iad']);

export function placement(plan: Plan, down?: SiteId): Map<string, SiteId> {
  const sites = inService(plan, down);
  return new Map(GROUPS.map((users) => [users.id, plan.steering === 'anycast' ? (anycastSite(users, sites) ?? 'fra') : dnsSite(users, sites, plan.steering === 'dns-ecs')]));
}

export function loads(where: Map<string, SiteId>): Record<SiteId, number> {
  const result: Record<SiteId, number> = { sin: 0, fra: 0, iad: 0 };
  for (const users of GROUPS) {
    const site = where.get(users.id);
    if (site) result[site] += users.load;
  }
  return result;
}

export interface PlanResult {
  normal: Map<string, SiteId>;
  slowest: { users: UserGroup; ms: number };
  detect: number;
  /** Seconds until each affected group is served again. */
  back: { users: UserGroup; seconds: number }[];
  backShare: number;
  /** Highest load of a site, over the normal state and the loss of any one site. */
  peak: number;
  cost: number;
  /** A short loss on the monitoring path is enough to take a healthy site out. */
  falseAlarm: boolean;
  dnsQps: number;
}

export function runPlan(plan: Plan): PlanResult {
  const normal = placement(plan);
  const rtt = (users: UserGroup) => users.rtt[normal.get(users.id) ?? 'fra'];
  const slowest = GROUPS.reduce((worst, users) => (rtt(users) > rtt(worst) ? users : worst));
  const detect = detectSeconds(plan.interval, plan.fails);
  const back = GROUPS.filter((users) => normal.get(users.id) === FAILED).map((users) => ({ users, seconds: plan.steering === 'anycast' ? detect + WORLD.convergeSeconds : dnsMoveSeconds(users, detect, plan.ttl) }));
  const affected = back.reduce((sum, item) => sum + item.users.load, 0);
  const inTime = back.filter((item) => item.seconds <= TARGET.backSeconds).reduce((sum, item) => sum + item.users.load, 0);
  return {
    normal,
    slowest: { users: slowest, ms: rtt(slowest) },
    detect,
    back,
    backShare: affected === 0 ? 1 : inTime / affected,
    peak: Math.max(...[undefined, ...SITE_IDS].map((down) => Math.max(...Object.values(loads(placement(plan, down)))))),
    cost: plan.capacity * (plan.layout === 'active-active' ? SITE_IDS.length : 2),
    falseAlarm: Math.floor(WORLD.blipSeconds / plan.interval) + 1 >= plan.fails,
    dnsQps: plan.steering === 'anycast' ? 0 : Math.round(WORLD.resolvers / plan.ttl),
  };
}

const NODES: TraceNode[] = [
  ...GROUPS.map((users, index): TraceNode => ({ id: users.id, kind: 'user', label: users.name, caption: `${users.load}k req/s`, position: { x: 0, y: index * 90 } })),
  { id: 'monitor', kind: 'dns', label: L('Health checks', 'Health check'), position: { x: 300, y: 400 } },
  ...SITE_IDS.map((id, index): TraceNode => ({ id, kind: 'loadbalancer', label: SITES[id].name, position: { x: 580, y: 20 + index * 150 } })),
];
const LINKS = [
  ...GROUPS.flatMap((users) => SITE_IDS.map((site) => ({ id: `${users.id}-${site}`, a: users.id, b: site }))),
  ...SITE_IDS.map((site) => ({ id: `monitor-${site}`, a: 'monitor', b: site })),
];

const loadPanel = (id: string, title: LocalizedText, plan: Plan, where: Map<string, SiteId>): StatePanel => ({
  id,
  title,
  columns: [L('Site', 'Site'), L('Load (k req/s)', 'Tải (nghìn req/s)'), L('Capacity', 'Năng lực'), L('Used', 'Đã dùng')],
  rows: Object.entries(loads(where)).map(([site, load]) => [SITES[site as SiteId].name, String(load), String(plan.capacity), `${Math.round((load / plan.capacity) * 100)}%`]),
});

export function planTrace(plan: Plan): Trace {
  const result = runPlan(plan);
  const after = placement(plan, FAILED);
  const t = traceBuilder({ id: 'site-failover-lab', title: L('A normal day, and the loss of Virginia', 'Một ngày bình thường, và lúc mất Virginia'), nodes: NODES, links: LINKS, lanes: NODES.map((node) => node.id) });

  t.phase(L('A normal day', 'Một ngày bình thường'));
  for (const users of GROUPS) {
    const site = result.normal.get(users.id) ?? 'fra';
    const ms = users.rtt[site];
    t.hop(users.id, site, { title: say('{g} to {s}: {ms} ms', '{g} tới {s}: {ms} ms', { g: users.name, s: SITES[site].name, ms }), detail: ms <= TARGET.regionMs ? L('Close enough.', 'Đủ gần.') : L('Too far for a page that needs many round trips.', 'Quá xa với một trang cần nhiều lượt đi về.'), duration: ms, status: ms <= TARGET.regionMs ? 'success' : 'error', ...(users === GROUPS[GROUPS.length - 1] ? { state: [loadPanel('load-normal', L('Load on a normal day', 'Tải trong ngày bình thường'), plan, result.normal)] } : {}) });
  }
  t.local('monitor', { title: say('{n} s of packet loss on the monitoring path', 'Mất gói {n} s trên đường giám sát', { n: WORLD.blipSeconds }), detail: result.falseAlarm ? say('{f} failed probes in a row fit into it. A healthy site is taken out, its users move, and they move back a little later.', 'Khoảng này đủ chứa {f} lần kiểm tra thất bại liên tiếp. Một site khoẻ mạnh bị loại, người dùng của nó bị chuyển đi, rồi lát sau lại chuyển về.', { f: plan.fails }) : say('Fewer than {f} probes in a row fail, so nothing happens.', 'Chưa tới {f} lần kiểm tra liên tiếp thất bại, nên không có gì xảy ra.', { f: plan.fails }), status: result.falseAlarm ? 'error' : 'success' });
  const uploadsBreak = plan.steering === 'anycast';
  t.local('sydney', { title: L('A provider changes a route', 'Một nhà mạng đổi route'), detail: uploadsBreak ? L('The shared address now leads to another site. Uploads that were under way are reset there.', 'Địa chỉ dùng chung giờ dẫn tới site khác. Những lần tải lên đang dở bị reset ở đó.') : L('The address belongs to one site only, so the packets take another way to the same place. Uploads continue.', 'Địa chỉ này chỉ thuộc về một site, nên gói tin đi đường khác tới đúng nơi cũ. Các lần tải lên vẫn tiếp tục.'), status: uploadsBreak ? 'error' : 'success' });

  t.phase(L('Virginia fails', 'Virginia gặp sự cố'));
  const failedAt = t.now;
  t.hop('monitor', FAILED, { title: say('Out of service after {s} s', 'Bị loại sau {s} s', { s: result.detect }), detail: say('{f} probes, {i} s apart.', '{f} lần kiểm tra, cách nhau {i} s.', { f: plan.fails, i: plan.interval }), status: 'dropped', wait: result.detect * 1000 });
  for (const { users, seconds } of result.back) {
    const site = after.get(users.id) ?? 'fra';
    const inTime = seconds <= TARGET.backSeconds;
    t.hop(users.id, site, { title: say('{g} is back after {s} s', '{g} trở lại sau {s} s', { g: users.name, s: seconds }), detail: plan.steering === 'anycast' ? L('The route was withdrawn and the routers have converged.', 'Route đã được rút và các router đã hội tụ.') : users.resolver.minTtl > plan.ttl ? say('This provider’s resolver keeps answers for at least {m} s.', 'Resolver của nhà mạng này giữ câu trả lời ít nhất {m} s.', { m: users.resolver.minTtl }) : say('Detection plus a TTL of {n} s.', 'Thời gian phát hiện cộng với TTL {n} s.', { n: plan.ttl }), status: inTime ? 'success' : 'error', wait: Math.max(0, failedAt + seconds * 1000 - t.now) });
  }
  const fits = result.peak <= plan.capacity * TARGET.peak;
  t.local('fra', { title: fits ? L('The remaining sites carry the load', 'Các site còn lại gánh được tải') : L('The remaining sites are too small', 'Các site còn lại quá nhỏ'), detail: say('The busiest site in the worst single failure gets {p}k req/s.', 'Trong trường hợp mất một site tệ nhất, site bận nhất nhận {p} nghìn req/s.', { p: result.peak }), status: fits ? 'success' : 'error', state: [loadPanel('load-after', L('Load after the loss of Virginia', 'Tải sau khi mất Virginia'), plan, after)] });

  const ok = result.slowest.ms <= TARGET.regionMs && result.backShare >= TARGET.backShare && fits && result.cost <= TARGET.budget && !result.falseAlarm && !uploadsBreak && result.dnsQps <= TARGET.dnsQps;
  return t.build(
    { ok, code: ok ? 'resilient' : 'gaps', summary: ok ? L('Every region is served from nearby, and the loss of a site is a short interruption.', 'Mọi khu vực được phục vụ từ gần, và mất một site chỉ là gián đoạn ngắn.') : L('The plan has gaps.', 'Kế hoạch còn lỗ hổng.') },
    { slowestMs: result.slowest.ms, backShare: Math.round(result.backShare * 100), peakUse: Math.round((result.peak / plan.capacity) * 100), cost: result.cost, falseAlarm: result.falseAlarm, uploadsBreak, dnsQps: result.dnsQps, detect: result.detect },
  );
}

export const siteFailoverLab: LabDefinition = {
  driver: 'frontend-simulation',
  goal: L('Plan three sites so that every region is fast on a normal day and the loss of any one site passes almost unnoticed.', 'Lập kế hoạch cho ba site sao cho ngày thường mọi khu vực đều nhanh, và mất bất kỳ site nào cũng gần như không ai nhận ra.'),
  brief: say(
    'The shop runs in Singapore, Frankfurt and Virginia and receives {t}k requests per second from five regions. Customers upload product videos that take up to 40 minutes. Users in Sydney have a public resolver whose nearest node stands in Virginia; it sends the client subnet to servers that support it. The provider in São Paulo keeps every DNS answer for at least 300 s. The monitoring path loses packets for about {b} s on most days. About {r} resolvers ask for your name. In active-passive, Virginia serves everybody and Frankfurt waits; Singapore is closed.',
    'Cửa hàng chạy ở Singapore, Frankfurt và Virginia, nhận {t} nghìn request mỗi giây từ năm khu vực. Khách hàng tải lên video sản phẩm, có lần kéo dài tới 40 phút. Người dùng ở Sydney dùng một resolver công cộng có node gần nhất đặt ở Virginia; nó gửi client subnet cho những máy chủ có hỗ trợ. Nhà mạng ở São Paulo giữ mọi câu trả lời DNS ít nhất 300 s. Đường giám sát hầu như ngày nào cũng mất gói khoảng {b} s. Có khoảng {r} resolver hỏi tên miền của bạn. Với active-passive, Virginia phục vụ tất cả và Frankfurt đứng chờ; Singapore đóng cửa.',
    { t: TOTAL, b: WORLD.blipSeconds, r: L('12,000', '12.000') },
  ),
  params: [
    {
      id: 'steering',
      kind: 'select',
      label: L('How users find a site', 'Người dùng tìm tới site bằng cách nào'),
      options: [
        { value: 'dns', label: L('DNS by latency, seen from the resolver', 'DNS theo độ trễ, tính từ resolver') },
        { value: 'dns-ecs', label: L('DNS by latency, with EDNS Client Subnet', 'DNS theo độ trễ, có EDNS Client Subnet') },
        { value: 'anycast', label: L('Anycast: one address for all sites', 'Anycast: một địa chỉ cho mọi site') },
      ],
      default: 'dns',
    },
    {
      id: 'layout',
      kind: 'select',
      label: L('Layout', 'Cách bố trí'),
      options: [
        { value: 'active-passive', label: L('Active-passive, two sites', 'Active-passive, hai site') },
        { value: 'active-active', label: L('Active-active, three sites', 'Active-active, ba site') },
      ],
      default: 'active-passive',
    },
    { id: 'ttl', kind: 'number', label: L('TTL of the DNS record', 'TTL của bản ghi DNS'), help: L('Not used with anycast.', 'Không dùng khi chọn anycast.'), min: 5, max: 3600, step: 5, unit: 's', default: 3600 },
    { id: 'interval', kind: 'number', label: L('Interval between health checks', 'Khoảng cách giữa các lần health check'), min: 5, max: 60, step: 5, unit: 's', default: 30 },
    { id: 'fails', kind: 'number', label: L('Failures in a row before a site is taken out', 'Số lần thất bại liên tiếp trước khi loại một site'), min: 1, max: 10, step: 1, default: 3 },
    { id: 'capacity', kind: 'number', label: L('Capacity of each site', 'Năng lực mỗi site'), min: 20, max: 120, step: 5, unit: 'k req/s', default: 40 },
  ],
  simulate: (config) => planTrace(readPlan(config)),
  evaluate(trace) {
    const facts = trace.facts ?? {};
    const n = (key: string) => Number(facts[key]);
    return [
      { id: 'latency', label: say('Every region is within {n} ms of its site', 'Mọi khu vực cách site của mình tối đa {n} ms', { n: TARGET.regionMs }), passed: n('slowestMs') <= TARGET.regionMs, detail: say('The slowest region needs {m} ms.', 'Khu vực chậm nhất cần {m} ms.', { m: n('slowestMs') }) },
      { id: 'back', label: say('After the loss of Virginia, {p}% of the affected traffic is back within {s} s', 'Sau khi mất Virginia, {p}% lưu lượng bị ảnh hưởng trở lại trong vòng {s} s', { p: TARGET.backShare * 100, s: TARGET.backSeconds }), passed: n('backShare') >= TARGET.backShare * 100, detail: say('{p}% is back in time. Detection alone takes {d} s.', '{p}% trở lại kịp. Riêng việc phát hiện đã mất {d} s.', { p: n('backShare'), d: n('detect') }) },
      { id: 'capacity', label: say('No site is used above {p}%, whichever single site fails', 'Không site nào bị dùng quá {p}%, dù mất bất kỳ một site nào', { p: TARGET.peak * 100 }), passed: n('peakUse') <= TARGET.peak * 100, detail: say('The busiest site reaches {u}%. The spare capacity has to exist before the failure.', 'Site bận nhất lên tới {u}%. Phần năng lực dự phòng phải có sẵn trước khi sự cố xảy ra.', { u: n('peakUse') }) },
      { id: 'budget', label: say('At most {n}k req/s of capacity in total', 'Tổng năng lực tối đa {n} nghìn req/s', { n: TARGET.budget }), passed: n('cost') <= TARGET.budget, detail: say('You pay for {n}k.', 'Bạn trả tiền cho {n} nghìn.', { n: n('cost') }) },
      { id: 'steady', label: say('{n} s of packet loss on the monitoring path does not move users', 'Mất gói {n} s trên đường giám sát không làm người dùng bị chuyển', { n: WORLD.blipSeconds }), passed: facts.falseAlarm === false, detail: L('The number of failures and the interval together decide how long a disturbance may last.', 'Số lần thất bại và khoảng cách giữa các lần cùng quyết định một nhiễu loạn được phép kéo dài bao lâu.') },
      { id: 'uploads', label: L('Long uploads survive a route change on the internet', 'Các lần tải lên dài vẫn sống khi Internet đổi route'), passed: facts.uploadsBreak === false, detail: L('A TCP connection lives in the memory of one site.', 'Một kết nối TCP sống trong bộ nhớ của một site.') },
      { id: 'dns', label: say('At most {n} DNS queries per second', 'Tối đa {n} truy vấn DNS mỗi giây', { n: TARGET.dnsQps }), passed: n('dnsQps') <= TARGET.dnsQps, detail: say('{n} per second. Each query is billed, and each one also makes some user wait.', '{n} mỗi giây. Mỗi truy vấn đều bị tính tiền, và mỗi lần cũng khiến một người dùng nào đó phải chờ.', { n: n('dnsQps') }) },
    ];
  },
};
