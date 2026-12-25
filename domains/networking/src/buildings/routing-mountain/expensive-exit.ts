import { L, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type ChallengeDefinition, type StatePanel, type Trace, type TraceNode } from '@techverse/lab-engine';
import { say } from '../../sim';
import { converge, forward, type Journey, lookup, type Rib, type Route, validate, type World } from './bgp';
import { ASN, cut, HOST, internet, ISP, linksFor, PARTNER_NODE, PREFIX, ROAS, SOUND_POLICY } from './internet';

/**
 * A customer of Meridian runs a route optimizer that splits the partner’s /36
 * into four /38 for its own use, and leaks them. Meridian accepts and passes
 * them on. The shop prefers Northline for the /36 and still sends the traffic
 * to Meridian, because a /38 beats a /36 before any BGP attribute is read.
 */
export const LEAKED = ['2001:db8:a000::/38', '2001:db8:a400::/38', '2001:db8:a800::/38', '2001:db8:ac00::/38'] as const;
const DEMAND_GBPS = 3;
const OPTIMIZER_GBPS = 1;

/** One-way delay of each link in ms. */
const DELAY: Record<string, number> = {
  'edge1-edge2': 1,
  'edge1-northline': 3,
  'edge2-meridian': 4,
  'backbone-northline': 5,
  'backbone-meridian': 6,
  'meridian-optimizer': 42,
  'backbone-optimizer': 38,
  'backbone-partner': 4,
};
const delay = (a: string, b: string) => DELAY[`${a}-${b}`] ?? DELAY[`${b}-${a}`] ?? 0;

export type ExitFix = 'local-pref' | 'static-route' | 'prepend' | 'shut-meridian' | 'rov';

export function worldFor(fix?: string): World {
  const base = internet({ ...SOUND_POLICY, ...(fix === 'local-pref' ? { localPrefA: 500 } : {}), ...(fix === 'prepend' ? { prependB: 5 } : {}) });
  const world: World = {
    ...base,
    speakers: [
      ...base.speakers.map((speaker) => (fix === 'rov' && speaker.asn === ASN.shop ? { ...speaker, rov: true } : speaker)),
      { id: 'optimizer', asn: ASN.optimizer, routerId: 80, originates: LEAKED.map((prefix) => ({ prefix, tail: [ASN.backbone, ASN.partner], onlyTo: ['meridian'] })), rov: false },
    ],
    sessions: [...base.sessions, { a: 'meridian', b: 'optimizer', kind: 'customer' }, { a: 'backbone', b: 'optimizer', kind: 'customer' }],
    shop: { ...base.shop, ...(fix === 'static-route' ? { statics: [{ at: 'edge1', prefix: PREFIX.partner, to: 'northline' }, { at: 'edge2', prefix: PREFIX.partner, to: 'edge1' }] } : {}) },
  };
  return fix === 'shut-meridian' ? cut(world, 'meridian', 'edge2') : world;
}

export interface Payment {
  journey: Journey;
  rtt: number;
  loss: number;
}

export function pay(world: World, rib: Rib, from = 'edge1'): Payment {
  const journey = forward(world, rib, from, HOST.partner);
  const oneWay = journey.hops.slice(1).reduce((sum, hop, index) => sum + delay(journey.hops[index] ?? '', hop), 0);
  const congested = journey.hops.includes('optimizer');
  return { journey, rtt: oneWay * 2, loss: journey.outcome !== 'delivered' ? 1 : congested ? 1 - OPTIMIZER_GBPS / DEMAND_GBPS : 0 };
}

const percent = (value: number) => `${Math.round(value * 100)}%`;

const NODES: TraceNode[] = [...ISP, PARTNER_NODE, { id: 'optimizer', kind: 'router', label: L('Small ISP', 'ISP nhỏ'), caption: `AS ${ASN.optimizer}`, position: { x: 520, y: 340 } }];

const fibPanel = (world: World, rib: Rib, at: string): StatePanel => ({
  id: `fib-${at}`,
  nodeId: at,
  title: { en: `${at}: route used for ${HOST.partner}`, vi: `${at}: route được dùng cho ${HOST.partner}` },
  columns: ['prefix', L('to', 'tới')],
  rows: [[lookup(world, rib, at, HOST.partner)?.prefix ?? '-', lookup(world, rib, at, HOST.partner)?.next ?? '-']],
});

export function runExit(fix?: string): Trace {
  const world = worldFor(fix);
  const rib = converge(world);
  const t = traceBuilder({ id: `routing-expensive-exit${fix ? `-${fix}` : ''}`, title: L('Card payments to the partner', 'Thanh toán thẻ tới đối tác'), nodes: NODES, links: linksFor(world, NODES), lanes: NODES.map((node) => node.id) });

  t.phase(L('Payments from the shop', 'Thanh toán từ cửa hàng'));
  const now = pay(world, rib);
  t.local('edge1', { title: L('Route lookup', 'Tra bảng định tuyến'), detail: say('A server behind edge1 opens a connection to {h}.', 'Một máy chủ sau edge1 mở kết nối tới {h}.', { h: HOST.partner }), state: [fibPanel(world, rib, 'edge1')] });
  now.journey.hops.slice(1).forEach((hop, index) => {
    const from = now.journey.hops[index] ?? 'edge1';
    const full = hop === 'optimizer';
    t.hop(from, hop, { title: full ? L('A full link', 'Một liên kết đầy') : L('Payment traffic', 'Lưu lượng thanh toán'), detail: full ? say('{d} Gbit/s arrive at a link that carries {c} Gbit/s.', '{d} Gbit/s dồn vào một liên kết chỉ chở được {c} Gbit/s.', { d: DEMAND_GBPS, c: OPTIMIZER_GBPS }) : say('{ms} ms one way.', '{ms} ms một chiều.', { ms: delay(from, hop) }), status: full ? 'error' : 'delivered', duration: Math.max(1, delay(from, hop)) });
  });
  const viaNorthline = now.journey.hops.includes('northline') && !now.journey.hops.includes('meridian');
  const healthy = viaNorthline && now.loss === 0;
  t.local('edge1', { title: healthy ? L('Payments are healthy', 'Thanh toán ổn định') : L('Slow, lossy and on the wrong bill', 'Chậm, mất gói và tính sai hoá đơn'), detail: say('Round trip {r} ms, {l} of packets lost.', 'Khứ hồi {r} ms, mất {l} số gói.', { r: now.rtt, l: percent(now.loss) }), status: healthy ? 'success' : 'error' });

  t.phase(L('Failover drill: Northline goes down', 'Diễn tập failover: Northline mất'));
  const failed = cut(world, 'northline', 'edge1');
  const later = pay(failed, converge(failed));
  const reachable = later.journey.outcome === 'delivered';
  t.local('edge1', { title: reachable ? L('The backup path answers', 'Đường dự phòng hoạt động') : L('No route left', 'Không còn route nào'), detail: say('Path without Northline: {p}.', 'Đường đi khi không có Northline: {p}.', { p: later.journey.hops.join(' > ') }), status: reachable ? 'success' : 'error', state: [fibPanel(failed, converge(failed), 'edge1')] });

  const ok = healthy && reachable;
  return t.build(
    {
      ok,
      code: ok ? 'right-exit' : healthy ? 'no-backup' : 'wrong-exit',
      summary: ok
        ? say('Payments leave through Northline with a {r} ms round trip, and Meridian still stands by.', 'Thanh toán đi qua Northline với khứ hồi {r} ms, và Meridian vẫn sẵn sàng dự phòng.', { r: now.rtt })
        : healthy
          ? L('Payments are healthy, but the shop now has a single provider.', 'Thanh toán ổn định, nhưng giờ cửa hàng chỉ còn một nhà mạng.')
          : say('Payments leave through Meridian and a small ISP: {r} ms, {l} loss.', 'Thanh toán đi qua Meridian và một ISP nhỏ: {r} ms, mất {l}.', { r: now.rtt, l: percent(now.loss) }),
    },
    { rtt: now.rtt, loss: Number(now.loss.toFixed(2)), viaNorthline, backup: reachable },
  );
}

// --- Diagnostics: all read the broken world ------------------------------------------------

const broken = () => {
  const world = worldFor();
  return { world, rib: converge(world) };
};

const HOP_NAME: Record<string, string> = { edge1: 'edge1.shop.example', edge2: 'edge2.shop.example', northline: 'core1.northline.example', meridian: 'core4.meridian.example', optimizer: 'gw.smallisp.example', backbone: 'ae2.backbone.example', partner: 'api.cards.example' };
const PEER_ADDRESS: Record<string, string> = { northline: '2001:db8:1:1::1', meridian: '2001:db8:2:1::1', edge1: '2001:db8:4000::1', edge2: '2001:db8:4000::2' };

function mtr(): string {
  const { world, rib } = broken();
  const { journey } = pay(world, rib);
  const lines = [`$ mtr -6 -rwz -c 100 ${HOST.partner}`, 'HOST: pay-1                              Loss%   Snt    Avg'];
  let oneWay = 0;
  let lossy = false;
  journey.hops.forEach((hop, index) => {
    if (index > 0) oneWay += delay(journey.hops[index - 1] ?? '', hop);
    lossy ||= hop === 'optimizer';
    const asn = world.speakers.find((speaker) => speaker.id === hop)?.asn ?? 0;
    lines.push(`${String(index + 1).padStart(3)}. AS${asn}  ${(HOP_NAME[hop] ?? hop).padEnd(26)} ${(lossy ? (1 - OPTIMIZER_GBPS / DEMAND_GBPS) * 100 : 0).toFixed(1).padStart(5)}%   100  ${(oneWay * 2 + 0.3).toFixed(1).padStart(5)}`);
  });
  return lines.join('\n');
}

function describe(world: World, route: Route, best: boolean): string[] {
  const internal = route.learned === 'ibgp';
  return [
    `  ${route.path.join(' ') || 'Local'}`,
    `    ${PEER_ADDRESS[route.from] ?? route.from} from ${PEER_ADDRESS[route.from] ?? route.from}`,
    `      Origin IGP, localpref ${route.localPref}, valid, ${internal ? 'internal' : 'external'}${best ? ', best' : ''}, rpki validation-state: ${validate(world.roas, route.prefix, route.path[route.path.length - 1] ?? world.shop.asn)}`,
  ];
}

function bgpEntry(prefix: string): string {
  const { world, rib } = broken();
  const entry = rib.edge2?.[prefix];
  const lines = [`edge2# show bgp ipv6 unicast ${prefix}`, `BGP routing table entry for ${prefix}`, `Paths: (${entry?.candidates.length ?? 0} available)`];
  for (const route of entry?.candidates ?? []) lines.push(...describe(world, route, route.from === entry?.best?.from));
  return lines.join('\n');
}

function longerPrefixes(): string {
  const { world, rib } = broken();
  const lines = [`edge2# show bgp ipv6 unicast ${PREFIX.partner} longer-prefixes`, '     Network              Next Hop           LocPrf Path'];
  for (const prefix of [PREFIX.partner, ...LEAKED]) {
    const entry = rib.edge2?.[prefix];
    [...(entry?.candidates ?? [])].sort((a, b) => Number(b === entry?.best) - Number(a === entry?.best)).forEach((route, index) => {
      const state = validate(world.roas, prefix, route.path[route.path.length - 1] ?? 0);
      const mark = `${state === 'valid' ? 'V' : state === 'invalid' ? 'I' : 'N'}*${route === entry?.best ? '>' : ' '}${route.learned === 'ibgp' ? 'i' : ' '}`;
      lines.push(`${mark} ${(index === 0 ? prefix : '').padEnd(20)} ${(PEER_ADDRESS[route.from] ?? route.from).padEnd(20)} ${String(route.localPref).padStart(4)} ${route.path.join(' ')} i`);
    });
  }
  return lines.join('\n');
}

function routeLookup(): string {
  const { world, rib } = broken();
  return ['edge1', 'edge2']
    .map((at) => {
      const hit = lookup(world, rib, at, HOST.partner);
      return [`${at}$ ip -6 route get ${HOST.partner} fibmatch`, `${hit?.prefix ?? '-'} via ${PEER_ADDRESS[hit?.next ?? ''] ?? '-'} dev ${hit?.next === 'edge1' || hit?.next === 'edge2' ? 'core0' : 'wan0'} proto bgp metric 20 pref medium`].join('\n');
    })
    .join('\n\n');
}

function roaTable(): string {
  return ['edge2# show rpki prefix-table', `${'Prefix'.padEnd(40)} Prefix Length  Origin-AS`, ...ROAS.map((roa) => `${(roa.prefix.split('/')[0] ?? '').padEnd(40)}   ${(roa.prefix.split('/')[1] ?? '').padStart(3)} - ${String(roa.maxLength).padStart(3)}   ${roa.asn}`)].join('\n');
}

function routeMap(): string {
  const { world } = broken();
  const pref = world.shop.localPref;
  return [
    "edge1$ vtysh -c 'show running-config' | sed -n '/^route-map FROM-ISP/,/^exit/p'",
    'route-map FROM-ISP permit 10',
    ` set local-preference ${pref.northline ?? 100}`,
    'exit',
    '',
    "edge2$ vtysh -c 'show running-config' | sed -n '/^route-map FROM-ISP/,/^exit/p'",
    'route-map FROM-ISP permit 10',
    ` set local-preference ${pref.meridian ?? 100}`,
    'exit',
  ].join('\n');
}

const FEEDBACK: Record<ExitFix, LocalizedText> = {
  'local-pref': L(
    'Local preference compares routes to the same prefix. The /36 already leaves through Northline at 200, and 500 changes nothing. For the /38 routes there is only one candidate, the one from Meridian, so there is nothing to compare it with, and the router forwards by the longest match.',
    'Local preference so sánh các route tới cùng một prefix. /36 vốn đã đi qua Northline với giá trị 200, nên 500 không thay đổi gì. Với các route /38 chỉ có một ứng viên, từ Meridian, nên không có gì để so sánh, và router chuyển tiếp theo tiền tố dài nhất.',
  ),
  'static-route': L(
    'A static route has a better administrative distance than BGP, but distance too is only compared between routes to the same prefix. Your static /36 replaces the BGP /36 in the table, and the /38 next to it still wins every lookup. A static /38, or something longer, would pull the traffic back, but it would also keep pointing at Northline when Northline’s route is gone.',
    'Static route có administrative distance tốt hơn BGP, nhưng distance cũng chỉ được so giữa các route tới cùng một prefix. /36 tĩnh của bạn thay chỗ /36 của BGP trong bảng, còn /38 bên cạnh vẫn thắng mọi lần tra. Một static /38 hoặc dài hơn sẽ kéo lưu lượng về, nhưng nó cũng cứ trỏ tới Northline kể cả khi route của Northline đã mất.',
  ),
  prepend: L(
    'Prepending changes the path that others see for our prefix, so it moves inbound traffic. The payments are outbound: they follow the routes we receive, and those are the same as before.',
    'Prepending thay đổi đường đi mà người khác thấy cho prefix của ta, nên nó dịch chuyển lưu lượng chiều vào. Thanh toán là lưu lượng chiều ra: nó đi theo những route ta nhận, và những route đó vẫn như cũ.',
  ),
  'shut-meridian': L(
    'The leaked routes leave with the session, and payments are fast again. But the drill shows the price: with Northline down there is no route left. As a first move during an outage this is reasonable. As the fix it trades one incident for the next.',
    'Các route bị rò biến mất cùng phiên BGP, và thanh toán nhanh trở lại. Nhưng bài diễn tập cho thấy cái giá: khi Northline mất thì không còn route nào. Làm bước đầu tiên giữa sự cố thì hợp lý. Làm cách sửa thì là đổi sự cố này lấy sự cố sau.',
  ),
  rov: L(
    'The partner’s ROA allows AS 64508 to announce the /36 and nothing longer, so all four /38 are Invalid even though the origin AS is right. Both edge routers now drop them, the /36 is the best match again, and local preference sends it to Northline. The legitimate /36 from Meridian is Valid and stays as the backup.',
    'ROA của đối tác cho phép AS 64508 quảng bá /36 và không gì dài hơn, nên cả bốn /38 đều Invalid dù AS gốc đúng. Cả hai router biên giờ bỏ chúng, /36 lại là route khớp tốt nhất, và local preference đưa nó sang Northline. Route /36 hợp lệ từ Meridian có trạng thái Valid và vẫn ở lại làm dự phòng.',
  ),
};

export const expensiveExit: ChallengeDefinition = {
  brief: L(
    'The shop (AS 64500) has two providers: Northline at a flat rate, and Meridian, billed by volume and meant as a backup. Local preference has favoured Northline for a year. Since 02:10 card payments to the partner at `2001:db8:a123::10` time out in large numbers, and at the same time Meridian’s port went from idle to 3 Gbit/s. Nobody changed anything on edge1 or edge2, and other destinations are fine. The route validator that both routers connect to is already in place, but so far its verdict is only displayed.',
    'Cửa hàng (AS 64500) có hai nhà mạng: Northline giá cố định, và Meridian tính tiền theo lưu lượng, dùng làm dự phòng. Local preference đã ưu tiên Northline suốt một năm nay. Từ 02:10, rất nhiều lượt thanh toán thẻ tới đối tác tại `2001:db8:a123::10` bị timeout, cùng lúc đó cổng Meridian từ chỗ rảnh rỗi tăng lên 3 Gbit/s. Không ai thay đổi gì trên edge1 hay edge2, và các đích khác vẫn ổn. Bộ kiểm tra route (route validator) mà cả hai router nối tới đã có sẵn, nhưng đến nay kết quả của nó mới chỉ được hiển thị.',
  ),
  objective: L('Payments leave through Northline without loss, and still reach the partner when Northline is down.', 'Thanh toán đi qua Northline không mất gói, và vẫn tới được đối tác khi Northline mất.'),
  symptom: () => runExit(),
  diagnostics: [
    { id: 'mtr', label: L('Path and loss from a payment server', 'Đường đi và tỷ lệ mất gói từ một máy chủ thanh toán'), command: `mtr -6 -rwz -c 100 ${HOST.partner}`, run: mtr },
    { id: 'bgp-36', label: L('What edge2 knows about the partner’s prefix', 'edge2 biết gì về prefix của đối tác'), command: `show bgp ipv6 unicast ${PREFIX.partner}`, run: () => bgpEntry(PREFIX.partner) },
    { id: 'route-get', label: L('The route the kernel really uses', 'Route mà kernel thực sự dùng'), command: `ip -6 route get ${HOST.partner} fibmatch`, run: routeLookup },
    { id: 'longer', label: L('Everything inside the partner’s prefix (columns shortened)', 'Mọi thứ nằm trong prefix của đối tác (đã rút gọn cột)'), command: `show bgp ipv6 unicast ${PREFIX.partner} longer-prefixes`, run: longerPrefixes },
    { id: 'rpki', label: L('Origin authorizations from the validator', 'Các uỷ quyền AS gốc từ validator'), command: 'show rpki prefix-table', run: roaTable },
    { id: 'route-map', label: L('Import policy on both routers', 'Chính sách nhận route trên cả hai router'), command: "vtysh -c 'show running-config' | sed -n '/^route-map FROM-ISP/,/^exit/p'", run: routeMap },
  ],
  fixes: [
    { id: 'local-pref', label: L('Raise local preference for Northline from 200 to 500', 'Tăng local preference của Northline từ 200 lên 500') },
    { id: 'static-route', label: say('Add a static route for `{p}` through Northline on both routers', 'Thêm static route cho `{p}` qua Northline trên cả hai router', { p: PREFIX.partner }) },
    { id: 'prepend', label: L('Prepend our AS number five times towards Meridian', 'Lặp thêm số AS của ta năm lần về phía Meridian') },
    { id: 'shut-meridian', label: L('Shut down the BGP session to Meridian', 'Đóng phiên BGP tới Meridian') },
    { id: 'rov', label: L('Reject RPKI Invalid routes on import, on both routers', 'Từ chối route RPKI Invalid khi nhận, trên cả hai router'), detail: L('`route-map FROM-ISP deny 5` with `match rpki invalid`.', '`route-map FROM-ISP deny 5` với `match rpki invalid`.') },
  ],
  attempt(fixId) {
    const trace = runExit(fixId);
    return { solved: trace.outcome.ok, trace, feedback: FEEDBACK[fixId as ExitFix] ?? L('Nothing changed.', 'Không có gì thay đổi.') };
  },
  hints: [
    L('Compare two outputs: the best route BGP shows for the /36, and the route the kernel uses for the address. Do they name the same prefix?', 'So sánh hai kết quả: route tốt nhất mà BGP hiển thị cho /36, và route mà kernel dùng cho địa chỉ đó. Chúng có cùng một prefix không?'),
    L('Local preference, AS path and administrative distance all choose between routes to one prefix. What is decided before any of them?', 'Local preference, AS path và administrative distance đều chọn giữa các route tới cùng một prefix. Điều gì được quyết định trước tất cả những thứ đó?'),
    L('Look at the first letter of each line in the list of longer prefixes, then at the maximum length in the partner’s ROA. You want a rule that removes these routes without naming them one by one.', 'Hãy nhìn chữ cái đầu mỗi dòng trong danh sách prefix dài hơn, rồi nhìn độ dài tối đa trong ROA của đối tác. Bạn cần một quy tắc loại bỏ các route này mà không phải liệt kê từng cái.'),
  ],
  solution: L(
    'AS 64505, a small ISP that buys from Meridian and Backbone, runs software that splits received prefixes into halves and quarters to steer its own traffic. Those routes should never leave its network. It leaked them to Meridian, and Meridian accepted them from a customer without a filter. The shop’s routers then held a /36 through Northline and four /38 through Meridian. Longest-prefix match is applied before any BGP attribute, so payments went through a 1 Gbit/s link that was offered 3 Gbit/s. The partner’s ROA has maximum length 36, which makes the /38 routes Invalid, and rejecting Invalid routes on import removes them for good, for this prefix and for every other one with a ROA. Two jobs remain: ask Meridian to filter its customer, because its own forwarding still follows the leak when you fail over to it, and set a maximum-prefix limit on both sessions.',
    'AS 64505, một ISP nhỏ mua đường truyền từ Meridian và Backbone, chạy phần mềm chia nhỏ các prefix nhận được để điều hướng lưu lượng của chính nó. Những route đó đáng lẽ không bao giờ được ra khỏi mạng của nó. Nó để rò chúng sang Meridian, và Meridian nhận từ khách hàng mà không lọc. Khi đó router của cửa hàng có một /36 qua Northline và bốn /38 qua Meridian. Longest-prefix match được áp dụng trước mọi thuộc tính BGP, nên thanh toán đi qua một liên kết 1 Gbit/s đang phải gánh 3 Gbit/s. ROA của đối tác có độ dài tối đa 36, khiến các route /38 là Invalid, và việc từ chối route Invalid khi nhận sẽ loại bỏ chúng triệt để, cho prefix này và mọi prefix khác có ROA. Còn hai việc phải làm: yêu cầu Meridian lọc khách hàng của họ, vì khi bạn failover sang thì việc chuyển tiếp của chính Meridian vẫn đi theo route rò, và đặt giới hạn maximum-prefix trên cả hai phiên.',
  ),
};
