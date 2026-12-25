import { L, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type ChallengeDefinition, type StatePanel, type Trace, type TraceNode } from '@techverse/lab-engine';
import { say } from '../../sim';
import { ANYCAST, ANYCAST_PREFIX, anycastSite, group, GROUPS, SITE_IDS, type SiteId, SITES } from './sites';

/**
 * Three anycast sites announce the same prefix. In Singapore every application
 * server is down, but the load balancer in front of them is healthy and its
 * routing daemon keeps announcing. The site stays the best route for its
 * catchment and answers it with 503.
 */
interface AnycastWorld {
  announcing: SiteId[];
  prepend: Partial<Record<SiteId, number>>;
  /** Thousand requests per second per site. */
  capacity: Record<SiteId, number>;
  serversUp: Record<SiteId, number>;
}

export type RegionFix = 'ttl' | 'bfd' | 'grow' | 'prepend' | 'service-check';

const SERVERS = 4;

export function worldFor(fix?: string): AnycastWorld {
  const world: AnycastWorld = { announcing: [...SITE_IDS], prepend: {}, capacity: { sin: 60, fra: 60, iad: 60 }, serversUp: { sin: 0, fra: SERVERS, iad: SERVERS } };
  switch (fix) {
    case 'prepend':
      return { ...world, prepend: { sin: 3 } };
    case 'grow':
      return { ...world, capacity: { sin: 60, fra: 120, iad: 120 } };
    case 'service-check':
      return { ...world, announcing: SITE_IDS.filter((site) => world.serversUp[site] > 0) };
    // DNS always returns the same address, and BFD only asks whether the machine is alive, which it is.
    default:
      return world;
  }
}

export interface RegionResult {
  id: string;
  site: SiteId | null;
  status: number;
}

export function regions(world: AnycastWorld): RegionResult[] {
  const where = GROUPS.map((users) => ({ users, site: anycastSite(users, world.announcing, world.prepend) }));
  return where.map(({ users, site }) => {
    if (!site) return { id: users.id, site, status: 0 };
    const load = where.filter((item) => item.site === site).reduce((sum, item) => sum + item.users.load, 0);
    return { id: users.id, site, status: world.serversUp[site] > 0 && load <= world.capacity[site] ? 200 : 503 };
  });
}

// --- Trace -------------------------------------------------------------------------------

const NODES: TraceNode[] = [
  ...GROUPS.map((users, index): TraceNode => ({ id: users.id, kind: 'user', label: users.name, position: { x: 0, y: index * 90 } })),
  ...SITE_IDS.map((id, index): TraceNode => ({ id, kind: 'loadbalancer', label: SITES[id].name, caption: ANYCAST, position: { x: 480, y: 30 + index * 150 } })),
];
const LINKS = GROUPS.flatMap((users) => SITE_IDS.map((site) => ({ id: `${users.id}-${site}`, a: users.id, b: site })));

const sitesPanel = (world: AnycastWorld): StatePanel => ({
  id: 'sites',
  title: L('The three sites', 'Ba site'),
  columns: [L('Site', 'Site'), L('Announces the prefix', 'Quảng bá prefix'), L('Servers up', 'Máy chủ đang chạy')],
  rows: SITE_IDS.map((site) => [SITES[site].name, world.announcing.includes(site) ? L('yes', 'có') : L('no', 'không'), `${world.serversUp[site]}/${SERVERS}`]),
});

export function regionTrace(fix?: string): Trace {
  const world = worldFor(fix);
  const t = traceBuilder({ id: `stranded-region${fix ? `-${fix}` : ''}`, title: L('One request from every region', 'Mỗi khu vực một request'), nodes: NODES, links: LINKS, lanes: NODES.map((node) => node.id) });
  const results = regions(world);
  for (const { id, site, status } of results) {
    if (!site) continue;
    const users = group(id);
    t.hop(id, site, { title: say('{g}: HTTP {c}', '{g}: HTTP {c}', { g: users.name, c: status }), detail: status === 200 ? say('Served by {s}, {ms} ms away.', '{s} phục vụ, cách {ms} ms.', { s: SITES[site].name, ms: users.rtt[site] }) : say('The best route leads to {s}. The load balancer there accepts the connection and has no server to pass it to.', 'Route tốt nhất dẫn tới {s}. Load balancer ở đó nhận kết nối nhưng không có máy chủ nào để chuyển tiếp.', { s: SITES[site].name }), duration: users.rtt[site], status: status === 200 ? 'success' : 'error' });
  }
  const failing = results.filter((item) => item.status !== 200);
  const ok = failing.length === 0;
  t.local('sin', { title: ok ? L('Nobody is sent here any more', 'Không còn ai bị gửi tới đây') : L('Still attracting users', 'Vẫn hút người dùng tới'), detail: ok ? L('The other two sites answer for the whole world.', 'Hai site còn lại trả lời cho cả thế giới.') : L('As long as the prefix is announced from here, some networks will prefer it.', 'Chừng nào prefix còn được quảng bá từ đây, vẫn có mạng ưu tiên nó.'), status: ok ? 'success' : 'error', state: [sitesPanel(world)] });
  return t.build({ ok, code: ok ? 'all-regions' : 'region-down', summary: ok ? L('Every region gets a page. Two of them come from further away.', 'Khu vực nào cũng nhận được trang. Hai khu vực phải lấy từ xa hơn.') : say('{n} of {t} regions get errors.', '{n}/{t} khu vực nhận lỗi.', { n: failing.length, t: GROUPS.length }) }, { failing: failing.map((item) => item.id).join(',') });
}

// --- Diagnostics -------------------------------------------------------------------------

const broken = () => worldFor();

const curls = () => regions(broken()).map(({ id, site, status }) => [`${id}$ curl -s -o /dev/null -w '%{http_code} %header{x-site}\\n' https://shop.example/`, `${status} ${site ?? '-'}`].join('\n')).join('\n');

const digs = () => GROUPS.map(({ id }) => [`${id}$ dig +noall +answer shop.example A`, `shop.example.\t\t300\tIN\tA\t${ANYCAST}`].join('\n')).join('\n');

function advertised(): string {
  const world = broken();
  return SITE_IDS.flatMap((site) => {
    const line = world.announcing.includes(site) ? [`   Network            Next Hop    LocPrf  Weight  Path`, `*> ${ANYCAST_PREFIX}     0.0.0.0             32768   i`] : [];
    return [`lb-${site}# show bgp ipv4 unicast neighbors edge-${site} advertised-routes`, ...line, `Total number of prefixes ${world.announcing.includes(site) ? 1 : 0}`, ''];
  }).join('\n').trimEnd();
}

/** The best path as the providers of the regions see it. */
function lookingGlass(): string {
  const world = broken();
  return ['hanoi', 'sydney', 'berlin'].flatMap((id) => {
    const users = group(id);
    const best = anycastSite(users, world.announcing, world.prepend);
    return [`provider-${id}> show route ${ANYCAST_PREFIX}   (summary)`, 'via          local-pref  AS-path length', ...world.announcing.map((site) => `${best === site ? '> ' : '  '}${SITES[site].name.en.padEnd(11)}${String(users.routes[site].pref).padEnd(12)}${users.routes[site].path + (world.prepend[site] ?? 0)}`), ''];
  }).join('\n').trimEnd();
}

function haproxy(): string {
  const world = broken();
  return SITE_IDS.flatMap((site) => {
    const up = world.serversUp[site];
    return [
      `lb-${site}$ echo "show stat" | socat stdio /run/haproxy/admin.sock | cut -d, -f1,2,18 | grep ^be_shop`,
      ...Array.from({ length: SERVERS }, (_, index) => `be_shop,app${index + 1},${index < up ? 'UP' : 'DOWN'}`),
      `be_shop,BACKEND,${up > 0 ? 'UP' : 'DOWN'}`,
    ];
  }).join('\n');
}

const hosts = () => SITE_IDS.map((site) => [`lb-${site}$ systemctl is-active haproxy frr; uptime -p`, 'active', 'active', 'up 9 weeks, 2 days, 4 hours'].join('\n')).join('\n');

const FEEDBACK: Record<RegionFix, LocalizedText> = {
  ttl: L(
    'Every region already gets the right address, because there is only one. With anycast the site is chosen by routing, long after DNS has done its job. A shorter TTL gives the same answer more often.',
    'Khu vực nào cũng đã nhận đúng địa chỉ, vì chỉ có một địa chỉ. Với anycast, site được chọn bằng định tuyến, rất lâu sau khi DNS xong việc. TTL ngắn hơn chỉ khiến cùng một câu trả lời lặp lại thường xuyên hơn.',
  ),
  bfd: L(
    'BFD notices within a second when the **machine** or the path to it dies. The load balancer in Singapore is alive and its routing daemon answers every BFD packet. The thing that died stands behind it, and BFD does not look there.',
    'BFD nhận ra trong vòng một giây khi **máy** hoặc đường tới nó chết. Load balancer ở Singapore vẫn sống và tiến trình định tuyến của nó trả lời mọi gói BFD. Thứ đã chết nằm phía sau nó, và BFD không nhìn tới đó.',
  ),
  grow: L(
    'Frankfurt and Virginia were never short of capacity. The requests from Hanoi do not reach them. Spare capacity is needed for a failover, but it does not cause one.',
    'Frankfurt và Virginia chưa bao giờ thiếu năng lực. Request từ Hà Nội không tới được chúng. Năng lực dự phòng là điều kiện để failover, nhưng nó không tự gây ra failover.',
  ),
  prepend: L(
    'Sydney has moved, because its provider compared path lengths. Hanoi has not: its provider peers with you in Singapore and gives that route a higher local preference, which is compared first. Prepending is a hint. To empty a site you have to stop announcing it.',
    'Sydney đã chuyển đi, vì nhà mạng ở đó so độ dài đường. Hà Nội thì không: nhà mạng ở đây peering với bạn tại Singapore và đặt local preference cao hơn cho route đó, mà giá trị này được so trước. Prepend chỉ là lời gợi ý. Muốn làm trống một site, bạn phải ngừng quảng bá nó.',
  ),
  'service-check': L(
    'The announcement now says what it should always have said: “this site can serve you”. Singapore withdraws the prefix, and Hanoi and Sydney move to the next best route without any change in DNS. Frankfurt and Virginia have room for them.',
    'Lời quảng bá giờ nói đúng điều nó luôn phải nói: “site này phục vụ được bạn”. Singapore rút prefix, còn Hà Nội và Sydney chuyển sang route tốt thứ nhì mà không cần đổi gì trong DNS. Frankfurt và Virginia đủ chỗ cho họ.',
  ),
};

export const strandedRegion: ChallengeDefinition = {
  brief: say(
    '`shop.example` runs in Singapore, Frankfurt and Virginia behind one anycast address, {ip}. On each site a load balancer runs HAProxy and FRR, which announces {p}. At 09:10 a release to the application servers in Singapore went wrong. At 09:50 support reports that customers in Vietnam and Australia see `503`, while the uptime monitor, which runs in Frankfurt, has been green all morning. “Isn’t anycast supposed to fail over by itself?” asks the on-call engineer.',
    '`shop.example` chạy ở Singapore, Frankfurt và Virginia sau một địa chỉ anycast duy nhất, {ip}. Tại mỗi site, một load balancer chạy HAProxy và FRR, và FRR quảng bá {p}. Lúc 09:10, một bản phát hành lên các máy chủ ứng dụng ở Singapore gặp lỗi. Lúc 09:50, bộ phận hỗ trợ báo khách ở Việt Nam và Úc thấy `503`, trong khi hệ thống giám sát uptime, vốn chạy ở Frankfurt, xanh suốt buổi sáng. “Anycast phải tự failover chứ?”, kỹ sư trực hỏi.',
    { ip: ANYCAST, p: ANYCAST_PREFIX },
  ),
  objective: L('All five regions get a page, now and the next time all servers of a site fail, without anybody having to log in.', 'Cả năm khu vực đều nhận được trang, lần này và cả lần sau khi mọi máy chủ của một site hỏng, mà không ai phải đăng nhập vào xử lý.'),
  symptom: () => regionTrace(),
  diagnostics: [
    { id: 'curl', label: L('One request from every region', 'Mỗi khu vực một request'), command: 'curl -s -o /dev/null -w "%{http_code} %header{x-site}" https://shop.example/', run: curls },
    { id: 'dig', label: L('DNS answer in every region', 'Câu trả lời DNS ở mỗi khu vực'), command: 'dig +noall +answer shop.example A', run: digs },
    { id: 'hosts', label: L('State of the three load balancers', 'Trạng thái của ba load balancer'), command: 'systemctl is-active haproxy frr; uptime -p', run: hosts },
    { id: 'haproxy', label: L('Servers behind each load balancer', 'Các máy chủ sau mỗi load balancer'), command: 'echo "show stat" | socat stdio /run/haproxy/admin.sock', run: haproxy },
    { id: 'advertised', label: L('What each site announces', 'Mỗi site đang quảng bá gì'), command: 'show bgp ipv4 unicast neighbors … advertised-routes', run: advertised },
    { id: 'looking-glass', label: L('How three providers see the prefix', 'Ba nhà mạng nhìn thấy prefix thế nào'), command: `show route ${ANYCAST_PREFIX}`, run: lookingGlass },
  ],
  fixes: [
    { id: 'ttl', label: L('Lower the TTL of `shop.example` from 300 to 30 seconds', 'Hạ TTL của `shop.example` từ 300 xuống 30 giây') },
    { id: 'bfd', label: L('Run BFD between each load balancer and its edge router, so that a dead site is noticed in under a second', 'Chạy BFD giữa mỗi load balancer và router biên của nó, để site chết bị phát hiện trong chưa đầy một giây') },
    { id: 'prepend', label: L('Prepend the AS path three times in Singapore, so that the other sites look closer', 'Prepend AS path ba lần tại Singapore, để các site khác trông gần hơn') },
    { id: 'service-check', label: L('On every site, announce the prefix only while a request through the local HAProxy returns 200', 'Ở mọi site, chỉ quảng bá prefix khi một request qua HAProxy tại chỗ trả về 200') },
    { id: 'grow', label: L('Double the servers in Frankfurt and Virginia, so that they can take over', 'Tăng gấp đôi số máy chủ ở Frankfurt và Virginia để chúng gánh thay') },
  ],
  attempt(fixId) {
    const trace = regionTrace(fixId);
    return { solved: trace.outcome.ok, trace, feedback: FEEDBACK[fixId as RegionFix] ?? L('Nothing changed.', 'Không có gì thay đổi.') };
  },
  hints: [
    L('Which site answers each region? Compare that with what the monitor in Frankfurt can see.', 'Site nào trả lời từng khu vực? Hãy so với những gì hệ thống giám sát ở Frankfurt nhìn thấy được.'),
    L('Anycast moves users when a **route** disappears. What did Singapore do with its route when the servers went down?', 'Anycast chuyển người dùng khi một **route** biến mất. Singapore đã làm gì với route của mình khi các máy chủ ngừng chạy?'),
    L('The load balancer is alive, and so is its routing daemon. Which check would have noticed that nothing behind it works?', 'Load balancer vẫn sống, tiến trình định tuyến cũng vậy. Kiểm tra nào sẽ nhận ra rằng phía sau nó không còn gì chạy?'),
  ],
  solution: L(
    'Anycast fails over when a route is withdrawn, and only then. Here the route was tied to the life of the load balancer, not to the health of the service. So Singapore kept saying “send me your users” with nothing left to serve them, and providers that prefer Singapore obeyed. The fix ties the announcement to a check that takes the path of a real request, through the local HAProxy to an application server. A small script or a tool such as ExaBGP with its health-check module can do this. Three things belong to it. Demand several failures in a row, because each change of route resets open connections. Do not include dependencies that all sites share in the check: if one global database fails, all sites would withdraw at once and nothing would be left. And monitor from every region, since a probe in Frankfurt only ever tests Frankfurt.',
    'Anycast chỉ failover khi route bị rút. Ở đây route gắn với sự sống của load balancer, không gắn với sức khoẻ của dịch vụ. Vì thế Singapore cứ nói “hãy gửi người dùng cho tôi” khi chẳng còn gì để phục vụ họ, và những nhà mạng ưu tiên Singapore làm theo. Cách sửa gắn việc quảng bá với một kiểm tra đi đúng đường của request thật, qua HAProxy tại chỗ tới một máy chủ ứng dụng. Một script nhỏ hoặc công cụ như ExaBGP với module health check làm được việc này. Có ba điều đi kèm. Hãy đòi hỏi nhiều lần thất bại liên tiếp, vì mỗi lần đổi route đều reset các kết nối đang mở. Đừng đưa vào kiểm tra những phụ thuộc mà mọi site dùng chung: nếu một cơ sở dữ liệu toàn cục hỏng, mọi site sẽ cùng rút route và không còn lại gì. Và hãy giám sát từ mọi khu vực, vì một điểm đo ở Frankfurt chỉ luôn kiểm tra Frankfurt.',
  ),
};
