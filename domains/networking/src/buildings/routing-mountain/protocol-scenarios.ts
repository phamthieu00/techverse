import { L, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type Packet, type StatePanel, type Trace, type TraceNode } from '@techverse/lab-engine';
import { say } from '../../sim';
import { converge, forward, validate, type World } from './bgp';
import { ASN, CAMPUS_NODE, candidatePanel, cut, decidedBy, HOST, internet, ISP, linksFor, PARTNER_NODE, pathText, PREFIX, ROAS, SOUND_POLICY } from './internet';
import { MAP, nextHop, ROUTERS, spf, TIMERS, walk, without, type Edge } from './ospf';

// --- OSPF: a link dies behind a switch ---------------------------------------------------

const OSPF_NODES: TraceNode[] = [
  { id: 'r1', kind: 'router', label: L('R1', 'R1'), caption: L('headquarters', 'trụ sở'), position: { x: 0, y: 140 } },
  { id: 'r2', kind: 'router', label: L('R2', 'R2'), caption: '10.0.0.2', position: { x: 260, y: 20 } },
  { id: 'r3', kind: 'router', label: L('R3', 'R3'), caption: '10.0.0.3', position: { x: 260, y: 260 } },
  { id: 'r4', kind: 'router', label: L('R4', 'R4'), caption: '10.40.0.0/16', position: { x: 520, y: 140 } },
];

const routesPanel = (map: Edge[], title: LocalizedText): StatePanel => ({
  id: 'to-r4',
  title,
  columns: [L('router', 'router'), L('next hop', 'next hop'), L('cost', 'cost'), L('path', 'đường đi')],
  rows: ROUTERS.filter((id) => id !== 'r4').map((id) => {
    const best = spf(map, id).r4;
    return [id.toUpperCase(), (nextHop(map, id, 'r4') ?? '-').toUpperCase(), String(best?.cost ?? '-'), (best?.path ?? []).map((hop) => hop.toUpperCase()).join(' > ')];
  }),
});

const lsaPacket = (from: string, seq: string): Packet => ({
  id: `lsu-${from}-${seq}`,
  summary: `IP 10.0.0.${from.slice(1)} > 224.0.0.5: OSPFv2, LS-Update`,
  tone: 'control',
  layers: [
    { name: 'IPv4', fields: [{ name: 'Protocol', value: '89 (OSPF)', note: L('OSPF runs directly on IP, without TCP or UDP.', 'OSPF chạy thẳng trên IP, không qua TCP hay UDP.') }, { name: 'Destination', value: '224.0.0.5', note: L('AllSPFRouters: every OSPF router on this link.', 'AllSPFRouters: mọi router OSPF trên liên kết này.') }] },
    { name: 'OSPF', fields: [{ name: 'Type', value: '4 (Link State Update)' }, { name: 'LSA', value: `Router-LSA from ${from.toUpperCase()}` }, { name: 'LS sequence number', value: seq, note: L('Higher is newer. Routers keep the newest copy and flood it on.', 'Số lớn hơn là mới hơn. Router giữ bản mới nhất rồi flood tiếp.') }] },
  ],
});

export function ospfScenario(): Trace {
  const t = traceBuilder({ id: 'routing-ospf-reroute', title: L('OSPF routes around a dead link', 'OSPF tìm đường vòng khi một liên kết chết'), nodes: OSPF_NODES, links: MAP.map((edge) => ({ id: `${edge.a}-${edge.b}`, a: edge.a, b: edge.b, label: `cost ${edge.cost}` })), lanes: [...ROUTERS] });
  const failed = without(MAP, 'r2', 'r4');
  const before = walk(Object.fromEntries(ROUTERS.map((id) => [id, MAP])), MAP, 'r1', 'r4');
  const during = walk(Object.fromEntries(ROUTERS.map((id) => [id, MAP])), failed, 'r1', 'r4');
  // R2 floods first, so it recomputes while R3 still uses the old map.
  const mixed = walk({ r1: MAP, r2: failed, r3: MAP, r4: failed }, failed, 'r2', 'r4');
  const after = walk(Object.fromEntries(ROUTERS.map((id) => [id, failed])), failed, 'r1', 'r4');

  t.phase(L('One map, four trees', 'Một bản đồ, bốn cây đường đi'));
  t.local('r1', {
    title: L('Dijkstra on the shared map', 'Dijkstra trên bản đồ chung'),
    detail: say('Every router holds the same link-state database and runs Dijkstra with itself as the root. R1 reaches R4 through R2 at cost {c}. Note R3: its own link to R4 costs 100, so it also prefers R2.', 'Mọi router giữ cùng một link-state database và chạy Dijkstra với chính nó làm gốc. R1 tới R4 qua R2 với cost {c}. Để ý R3: liên kết riêng của nó tới R4 có cost 100, nên nó cũng chọn đi qua R2.', { c: spf(MAP, 'r1').r4?.cost ?? 0 }),
    state: [routesPanel(MAP, L('Routes to 10.40.0.0/16', 'Route tới 10.40.0.0/16'))],
  });
  before.hops.slice(1).forEach((hop, index) => {
    t.hop(before.hops[index] ?? 'r1', hop, { title: L('Traffic to 10.40.0.0/16', 'Lưu lượng tới 10.40.0.0/16'), detail: L('Forwarded along the cheapest path.', 'Được chuyển theo đường rẻ nhất.') });
  });

  t.phase(L('The link dies, and nobody notices', 'Liên kết chết, và chưa ai biết'));
  t.local('r2', {
    title: L('R2 keeps sending into the void', 'R2 vẫn gửi vào khoảng không'),
    detail: say('The R2 to R4 link runs through a carrier’s switch. The fibre behind that switch is cut, but R2’s port stays up, so only missing Hello packets can reveal it. Hellos come every {h} s and the neighbour is declared dead after {d} s. Until then packets sent to R4 vanish without an error.', 'Liên kết từ R2 tới R4 đi qua switch của nhà mạng. Sợi quang phía sau switch bị đứt, nhưng cổng của R2 vẫn up, nên chỉ việc thiếu gói Hello mới lộ ra sự cố. Hello gửi mỗi {h} s và láng giềng bị coi là chết sau {d} s. Trong lúc đó gói tin gửi tới R4 biến mất mà không có lỗi nào.', { h: TIMERS.hello, d: TIMERS.dead }),
    status: 'error',
    duration: TIMERS.dead * 1000,
    state: [{ id: 'detect', nodeId: 'r2', title: L('Time to notice', 'Thời gian phát hiện'), columns: [L('mechanism', 'cơ chế'), L('detects after', 'phát hiện sau')], rows: [[L('port goes down', 'cổng chuyển sang down'), L('almost at once', 'gần như ngay lập tức')], ['OSPF dead interval', `${TIMERS.dead} s`], [`BFD ${TIMERS.bfdMultiplier} x ${TIMERS.bfdIntervalMs} ms`, `${(TIMERS.bfdIntervalMs * TIMERS.bfdMultiplier) / 1000} s`]] }],
  });

  t.phase(L('Flood, then recompute', 'Flood, rồi tính lại'));
  t.hop('r2', 'r1', { title: L('LS Update', 'LS Update'), detail: L('R2 issues a new Router-LSA without the link to R4 and floods it to every neighbour.', 'R2 phát một Router-LSA mới không còn liên kết tới R4 và flood tới mọi láng giềng.'), packet: lsaPacket('r2', '0x80000012'), duration: 5 });
  t.local('r2', {
    title: L('A short loop', 'Một vòng lặp ngắn'),
    detail: say('R2 has recomputed and now sends traffic for R4 to R3. R3 has not processed the LSA yet and still thinks the way to R4 is through R2: {hops}. Such a micro-loop lasts until R3 recomputes, and TTL keeps its packets from circling forever.', 'R2 đã tính lại và giờ gửi lưu lượng tới R4 sang R3. R3 chưa xử lý xong LSA và vẫn nghĩ đường tới R4 đi qua R2: {hops}. Vòng lặp nhỏ này (micro-loop) kéo dài tới khi R3 tính lại, và TTL giữ cho gói tin không chạy vòng mãi.', { hops: mixed.hops.map((hop) => hop.toUpperCase()).join(' > ') }),
    status: mixed.outcome === 'loop' ? 'error' : 'info',
  });
  t.hop('r2', 'r3', { title: L('LS Update', 'LS Update'), detail: L('The same LSA reaches R3. R3 acknowledges it, floods it on and runs Dijkstra again.', 'Cùng LSA ấy tới R3. R3 xác nhận, flood tiếp rồi chạy lại Dijkstra.'), packet: lsaPacket('r2', '0x80000012'), duration: 5 });
  t.local('r1', {
    title: L('The same map again', 'Lại cùng một bản đồ'),
    detail: say('All routers agree once more. R1 now goes through R3 at cost {c}.', 'Mọi router lại thống nhất. Giờ R1 đi qua R3 với cost {c}.', { c: spf(failed, 'r1').r4?.cost ?? 0 }),
    status: 'success',
    state: [routesPanel(failed, L('Routes to 10.40.0.0/16 after the failure', 'Route tới 10.40.0.0/16 sau sự cố'))],
  });
  after.hops.slice(1).forEach((hop, index) => {
    t.hop(after.hops[index] ?? 'r1', hop, { title: L('Traffic on the new path', 'Lưu lượng trên đường mới'), detail: L('Nobody typed a route: the protocol found the expensive link by itself.', 'Không ai gõ một route nào: giao thức tự tìm ra liên kết đắt hơn.') });
  });
  return t.build(
    { ok: after.outcome === 'delivered', code: 'rerouted', summary: say('Traffic reaches R4 again over {p}. Detection took {d} s; flooding and recomputing took far less.', 'Lưu lượng lại tới được R4 qua {p}. Riêng việc phát hiện mất {d} s; flood và tính lại nhanh hơn nhiều.', { p: after.hops.map((hop) => hop.toUpperCase()).join(' > '), d: TIMERS.dead }) },
    { during: during.outcome, mixed: mixed.outcome, costBefore: spf(MAP, 'r1').r4?.cost ?? 0, costAfter: spf(failed, 'r1').r4?.cost ?? 0 },
  );
}

// --- BGP: two providers, one preference --------------------------------------------------

const update = (id: string, prefix: string, path: string, localPref?: number): Packet => ({
  id,
  summary: `BGP UPDATE ${prefix}, AS path ${path}`,
  tone: 'control',
  layers: [
    { name: 'TCP', fields: [{ name: 'Destination port', value: '179' }] },
    {
      name: 'BGP',
      summary: 'UPDATE',
      fields: [
        { name: 'NLRI', value: prefix },
        { name: 'AS_PATH', value: path },
        ...(localPref === undefined ? [] : [{ name: 'LOCAL_PREF', value: String(localPref), note: L('Sent over iBGP only. Neighbouring ASes never see it.', 'Chỉ gửi qua iBGP. Các AS láng giềng không bao giờ thấy nó.') }]),
      ],
    },
  ],
});

export function egressScenario(): Trace {
  const world = internet(SOUND_POLICY);
  const nodes = [...ISP, PARTNER_NODE];
  const rib = converge(world);
  const t = traceBuilder({ id: 'routing-bgp-egress', title: L('Two providers, one preference', 'Hai nhà mạng, một lựa chọn ưu tiên'), nodes, links: linksFor(world, nodes), lanes: nodes.map((node) => node.id) });
  const prefix = PREFIX.partner;
  const offered = (at: string, from: string) => {
    const route = rib[at]?.[prefix]?.candidates.find((item) => item.from === from);
    return route ? pathText(route).replace(/ i$/, '') : '';
  };

  t.phase(L('The prefix spreads', 'Prefix lan đi'));
  t.hop('partner', 'backbone', { title: L('UPDATE', 'UPDATE'), detail: say('The card partner announces {p}. Each AS that passes it on puts its own number in front.', 'Đối tác thẻ quảng bá {p}. Mỗi AS chuyển tiếp nó sẽ thêm số hiệu của mình vào đầu đường đi.', { p: prefix }), packet: update('u1', prefix, offered('backbone', 'partner')) });
  t.hop('northline', 'edge1', { title: L('UPDATE from Northline', 'UPDATE từ Northline'), detail: L('edge1 learns the prefix over eBGP and sets local preference 200 on it.', 'edge1 học prefix qua eBGP và đặt local preference 200 cho nó.'), packet: update('u2', prefix, offered('edge1', 'northline')) });
  t.hop('meridian', 'edge2', { title: L('UPDATE from Meridian', 'UPDATE từ Meridian'), detail: L('edge2 learns the same prefix with an equally long path and gives it local preference 100.', 'edge2 học cùng prefix ấy với đường đi dài bằng nhau và đặt local preference 100.'), packet: update('u3', prefix, offered('edge2', 'meridian')) });
  t.hop('edge1', 'edge2', { title: L('iBGP: my best route', 'iBGP: route tốt nhất của tôi'), detail: L('edge1 tells edge2 about its route. Local preference travels along, the AS path is unchanged, and `next-hop-self` makes edge1 the next hop.', 'edge1 báo route của mình cho edge2. Local preference đi kèm, AS path giữ nguyên, và `next-hop-self` khiến edge1 trở thành next hop.'), packet: update('u4', prefix, offered('edge2', 'edge1'), SOUND_POLICY.localPrefA) });
  t.local('edge2', {
    title: L('edge2 prefers the other router’s exit', 'edge2 chọn lối ra của router kia'),
    detail: say('Decided by: {r}. eBGP over iBGP and the router ID come later in the list, so they are never consulted.', 'Yếu tố quyết định: {r}. Quy tắc eBGP hơn iBGP và router ID nằm phía sau trong danh sách, nên không được xét tới.', { r: decidedBy(world, rib, 'edge2', prefix) }),
    status: 'success',
    state: [candidatePanel(rib, 'edge2', prefix)],
  });
  const normal = forward(world, rib, 'edge2', HOST.partner);
  normal.hops.slice(1).forEach((hop, index) => {
    t.hop(normal.hops[index] ?? 'edge2', hop, { title: L('Payment traffic', 'Lưu lượng thanh toán'), detail: say('To {h}, hop {n}.', 'Tới {h}, chặng {n}.', { h: HOST.partner, n: index + 1 }) });
  });

  const failed = cut(world, 'northline', 'edge1');
  const after = converge(failed);
  t.phase(L('Northline goes away', 'Northline biến mất'));
  t.local('edge1', { title: L('The eBGP session closes', 'Phiên eBGP đóng lại'), detail: L('edge1 withdraws every route it learned from Northline and tells edge2 so over iBGP.', 'edge1 rút lại mọi route học từ Northline và báo cho edge2 qua iBGP.'), status: 'error' });
  t.hop('edge2', 'edge1', { title: L('edge2 now announces its own exit', 'edge2 giờ thông báo lối ra của mình'), detail: L('With the preferred route gone, edge2 picks Meridian and offers that route to edge1.', 'Khi route ưu tiên không còn, edge2 chọn Meridian và gửi route đó cho edge1.'), packet: update('u5', prefix, offered('edge2', 'meridian'), SOUND_POLICY.localPrefB) });
  const backup = forward(failed, after, 'edge1', HOST.partner);
  t.local('edge1', { title: L('Backup path in use', 'Đường dự phòng được dùng'), detail: say('Traffic from edge1 now takes {p}. Local preference only ranks the routes that exist: it never has to be changed for a failover.', 'Lưu lượng từ edge1 giờ đi {p}. Local preference chỉ xếp hạng những route đang tồn tại: không cần đổi nó khi failover.', { p: backup.hops.join(' > ') }), status: backup.outcome === 'delivered' ? 'success' : 'error', state: [candidatePanel(after, 'edge1', prefix)] });
  return t.build({ ok: backup.outcome === 'delivered', code: 'failed-over', summary: L('Local preference chose the exit for both routers; when that route disappeared, the metered provider took over.', 'Local preference đã chọn lối ra cho cả hai router; khi route đó biến mất, nhà mạng tính theo lưu lượng tiếp quản.') }, { normal: normal.hops.join(' '), backup: backup.hops.join(' ') });
}

// --- BGP: a more specific prefix from someone else ---------------------------------------

export const HIJACK_PREFIX = '2001:db8:4100::/48';

export function hijackWorld(): World {
  const world = internet({ ...SOUND_POLICY, prependB: 0 });
  return {
    ...world,
    speakers: [...world.speakers, { id: 'hijacker', asn: ASN.hijacker, routerId: 80, originates: [{ prefix: HIJACK_PREFIX }], rov: false }],
    sessions: [...world.sessions, { a: 'meridian', b: 'hijacker', kind: 'customer' }],
  };
}

export function hijackScenario(): Trace {
  const world = hijackWorld();
  const rib = converge(world);
  const nodes: TraceNode[] = [...ISP, CAMPUS_NODE, PARTNER_NODE, { id: 'hijacker', kind: 'server', label: L('Someone else', 'Kẻ khác'), caption: `AS ${ASN.hijacker}`, position: { x: 260, y: 400 } }];
  const t = traceBuilder({ id: 'routing-bgp-hijack', title: L('A more specific prefix steals the traffic', 'Một prefix cụ thể hơn cướp lưu lượng'), nodes, links: linksFor(world, nodes), lanes: nodes.map((node) => node.id) });
  const state = validate(ROAS, HIJACK_PREFIX, ASN.hijacker);

  t.phase(L('The real announcement', 'Quảng bá thật'));
  t.hop('edge2', 'meridian', { title: L('UPDATE for our /36', 'UPDATE cho /36 của ta'), detail: say('The shop announces {p}. Its ROA says: origin AS {a}, maximum length 36.', 'Cửa hàng quảng bá {p}. ROA của nó ghi: AS gốc {a}, độ dài tối đa 36.', { p: PREFIX.shop, a: ASN.shop }), packet: update('h1', PREFIX.shop, String(ASN.shop)) });

  t.phase(L('The false one', 'Quảng bá giả'));
  t.hop('hijacker', 'meridian', { title: L('UPDATE for a /48 inside it', 'UPDATE cho một /48 nằm trong đó'), detail: say('AS {a} announces {p}, which belongs to the shop. Meridian does not filter what its customers announce and does not check RPKI, so it accepts.', 'AS {a} quảng bá {p}, vốn thuộc về cửa hàng. Meridian không lọc những gì khách hàng quảng bá và không kiểm tra RPKI, nên nó chấp nhận.', { a: ASN.hijacker, p: HIJACK_PREFIX }), packet: update('h2', HIJACK_PREFIX, String(ASN.hijacker)), status: 'error' });
  t.hop('meridian', 'backbone', { title: L('Passed on, and rejected', 'Chuyển tiếp, và bị từ chối'), detail: say('Backbone validates: a ROA covers this prefix, but neither the origin nor the length fits, so the state is {s} and the route is dropped.', 'Backbone kiểm tra: có một ROA phủ prefix này, nhưng cả AS gốc lẫn độ dài đều không khớp, nên trạng thái là {s} và route bị bỏ.', { s: state }), packet: update('h3', HIJACK_PREFIX, `${ASN.meridian} ${ASN.hijacker}`), status: 'dropped' });

  t.phase(L('Where do packets go?', 'Gói tin đi về đâu?'));
  const campus = forward(world, rib, 'campus', HOST.shop);
  t.local('meridian', {
    title: L('Two routes match', 'Hai route cùng khớp'),
    detail: say('For {h} Meridian has the /36 to the shop and the /48 to AS {a}. BGP never compares them, because they are different prefixes. Longest-prefix match does, and the /48 wins.', 'Với {h}, Meridian có /36 tới cửa hàng và /48 tới AS {a}. BGP không hề so sánh chúng, vì đó là hai prefix khác nhau. Longest-prefix match thì có, và /48 thắng.', { h: HOST.shop, a: ASN.hijacker }),
    status: 'error',
    state: [{ id: 'fib', nodeId: 'meridian', title: L('Meridian: routes that match the shop’s server', 'Meridian: các route khớp với máy chủ của cửa hàng'), columns: ['prefix', 'AS path', L('used', 'được dùng')], rows: [PREFIX.shop, HIJACK_PREFIX].map((prefix) => [prefix, (rib.meridian?.[prefix]?.best?.path ?? []).join(' '), prefix === HIJACK_PREFIX ? L('yes', 'có') : L('no', 'không')]) }],
  });
  campus.hops.slice(1).forEach((hop, index) => {
    t.hop(campus.hops[index] ?? 'campus', hop, { title: L('A customer of Campus Net', 'Một khách của Campus Net'), detail: L('The packet for the shop goes to the wrong AS.', 'Gói tin gửi cho cửa hàng đi tới sai AS.'), status: hop === 'hijacker' ? 'error' : 'delivered' });
  });
  const partner = forward(world, rib, 'partner', HOST.shop);
  const hopStatus = (hop: string) => (hop === 'hijacker' ? 'error' as const : 'delivered' as const);
  partner.hops.slice(1).forEach((hop, index) => {
    t.hop(partner.hops[index] ?? 'partner', hop, { title: L('The card partner', 'Đối tác thẻ'), detail: L('Backbone rejected the /48 and still loses this traffic: its best path to the /36 runs through Meridian, and Meridian looks up the packet again.', 'Backbone đã từ chối /48 mà vẫn mất lưu lượng này: đường tốt nhất của nó tới /36 đi qua Meridian, và Meridian lại tra bảng cho gói tin.'), status: hopStatus(hop) });
  });
  const metro = forward(world, rib, 'metro', HOST.shop);
  t.local('northline', { title: L('Who is spared', 'Ai thoát nạn'), detail: say('Customers of Northline still arrive: {p}. That is why such an incident is reported as “some users cannot reach us”.', 'Khách của Northline vẫn tới nơi: {p}. Vì vậy sự cố kiểu này thường được báo là “một số người dùng không vào được”.', { p: metro.hops.join(' > ') }), status: 'success' });
  const lost = [campus, partner, metro].filter((journey) => journey.hops.includes('hijacker')).length;
  return t.build({ ok: false, code: 'hijacked', summary: say('{n} of 3 networks send the shop’s traffic to AS {a}. The /48 is RPKI {s}; it works because Meridian does not check.', '{n}/3 mạng gửi lưu lượng của cửa hàng tới AS {a}. Prefix /48 có trạng thái RPKI {s}; nó vẫn lọt vì Meridian không kiểm tra.', { n: lost, a: ASN.hijacker, s: state }) }, { lost, rpki: state });
}
