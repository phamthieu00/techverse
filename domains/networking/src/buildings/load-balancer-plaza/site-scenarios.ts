import { L, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type Packet, type StatePanel, type Trace, type TraceNode } from '@techverse/lab-engine';
import { say } from '../../sim';
import { ANYCAST, ANYCAST_PREFIX, anycastSite, detectSeconds, dnsMoveSeconds, dnsSite, group, SITE_IDS, type SiteId, SITES, type UserGroup } from './sites';

const siteNode = (id: SiteId, y: number, caption: string): TraceNode => ({ id, kind: 'loadbalancer', label: SITES[id].name, caption, position: { x: 560, y } });
const tcp = (id: string, summary: string, flags: string): Packet => ({ id, summary, tone: 'tcp', layers: [{ name: 'IPv4', fields: [{ name: 'Destination', value: ANYCAST }] }, { name: 'TCP', fields: [{ name: 'Flags', value: flags }, { name: 'Destination port', value: '443' }] }] });
const dns = (id: string, summary: string, fields: [string, string][]): Packet => ({ id, summary, tone: 'dns', layers: [{ name: 'DNS', fields: fields.map(([name, value]) => ({ name, value })) }] });

// --- Anycast: catchments, and what a route change does to open connections ---------------

const routesPanel = (users: UserGroup, announcing: readonly SiteId[]): StatePanel => ({
  id: `routes-${users.id}`,
  nodeId: users.id,
  title: say('Routes to {p} at the provider in {g}', 'Route tới {p} tại nhà mạng ở {g}', { p: ANYCAST_PREFIX, g: users.name }),
  columns: [L('Site', 'Site'), 'local pref', 'AS path', 'RTT', L('Chosen', 'Được chọn')],
  rows: SITE_IDS.map((site) => {
    const { pref, path } = users.routes[site];
    if (!announcing.includes(site)) return [SITES[site].name, '-', '-', '-', L('withdrawn', 'đã rút')];
    return [SITES[site].name, String(pref), String(path), `${users.rtt[site]} ms`, anycastSite(users, announcing) === site ? '>' : ''];
  }),
});

export function anycastScenario(): Trace {
  const hanoi = group('hanoi');
  const sao = group('saopaulo');
  const nodes: TraceNode[] = [
    { id: 'hanoi', kind: 'client', label: hanoi.name, caption: L('file upload', 'đang tải file lên'), position: { x: 0, y: 20 } },
    { id: 'saopaulo', kind: 'client', label: sao.name, position: { x: 0, y: 260 } },
    ...SITE_IDS.map((id, index) => siteNode(id, index * 140, ANYCAST)),
  ];
  const links = ['hanoi', 'saopaulo'].flatMap((client) => SITE_IDS.map((site) => ({ id: `${client}-${site}`, a: client, b: site })));
  const t = traceBuilder({ id: 'anycast', title: L('One address, three sites', 'Một địa chỉ, ba site'), nodes, links, lanes: nodes.map((node) => node.id) });

  t.phase(L('Catchments', 'Catchment'));
  const before = anycastSite(hanoi, SITE_IDS) ?? 'sin';
  t.local('hanoi', { title: L('The provider picks a route', 'Nhà mạng chọn một route'), detail: say('All three sites announce {p}. For the routers of the provider this is one network with three ways to it. They pick one by the usual BGP rules, and Hanoi belongs to the **catchment** of {s}.', 'Cả ba site cùng quảng bá {p}. Với router của nhà mạng, đây là một mạng có ba đường tới. Chúng chọn một đường theo các luật BGP quen thuộc, và Hà Nội thuộc **catchment** của {s}.', { p: ANYCAST_PREFIX, s: SITES[before].name }), state: [routesPanel(hanoi, SITE_IDS)] });
  t.hop('hanoi', before, { title: L('SYN, then an upload', 'SYN, rồi tải file lên'), detail: say('{ms} ms away. The server keeps the state of this connection in its memory.', 'Cách {ms} ms. Máy chủ giữ trạng thái của kết nối này trong bộ nhớ của nó.', { ms: hanoi.rtt[before] }), duration: hanoi.rtt[before], packet: tcp('syn', 'client > 203.0.113.10.443: Flags [S]', 'SYN') });
  const far = anycastSite(sao, SITE_IDS) ?? 'fra';
  const nearest = dnsSite(sao, SITE_IDS, true);
  t.local('saopaulo', { title: L('The shortest AS path is not the shortest way', 'AS path ngắn nhất không phải là đường ngắn nhất'), detail: say('Users in São Paulo end up in {a}, {x} ms away, although {b} is only {y} ms away. BGP counts networks, not milliseconds.', 'Người dùng ở São Paulo lại tới {a}, cách {x} ms, dù {b} chỉ cách {y} ms. BGP đếm số mạng, không đếm mili giây.', { a: SITES[far].name, b: SITES[nearest].name, x: sao.rtt[far], y: sao.rtt[nearest] }), state: [routesPanel(sao, SITE_IDS)] });
  t.hop('saopaulo', far, { title: L('SYN', 'SYN'), detail: L('It works, only slowly.', 'Vẫn chạy, chỉ là chậm.'), duration: sao.rtt[far], packet: tcp('syn-sao', 'client > 203.0.113.10.443: Flags [S]', 'SYN') });

  t.phase(L('A route changes', 'Một route thay đổi'));
  const rest = SITE_IDS.filter((site) => site !== before);
  const after = anycastSite(hanoi, rest) ?? 'fra';
  t.local(before, { title: say('{s} withdraws its route', '{s} rút route', { s: SITES[before].name }), detail: L('Planned maintenance. A cut cable or a new peering agreement of somebody else has the same effect, and nobody tells you beforehand.', 'Bảo trì theo kế hoạch. Một sợi cáp đứt hay một thoả thuận peering mới của bên khác cũng gây ra đúng hiệu ứng này, và không ai báo trước cho bạn.') });
  t.local('hanoi', { title: say('New best route: {s}', 'Route tốt nhất mới: {s}', { s: SITES[after].name }), detail: L('Routing works per packet. No router knows that an upload is under way.', 'Định tuyến làm việc theo từng gói tin. Không router nào biết đang có một lần tải lên dở dang.'), state: [routesPanel(hanoi, rest)] });
  t.hop('hanoi', after, { title: L('The next segment of the upload', 'Segment tiếp theo của lần tải lên'), detail: L('Same addresses, same ports, sequence number in the middle of a file. This site has never seen the handshake.', 'Vẫn địa chỉ đó, cổng đó, số thứ tự ở giữa chừng một file. Site này chưa từng thấy lần bắt tay.'), duration: hanoi.rtt[after], packet: tcp('data', 'client > 203.0.113.10.443: Flags [.], length 1448', 'ACK') });
  t.hop(after, 'hanoi', { title: L('RST', 'RST'), detail: L('No such connection here. The upload is dead, and the client has to open a new connection and, if the application supports it, resume.', 'Ở đây không có kết nối nào như vậy. Lần tải lên bị cắt; client phải mở kết nối mới và tải tiếp, nếu ứng dụng hỗ trợ.'), duration: hanoi.rtt[after], status: 'error', packet: tcp('rst', '203.0.113.10.443 > client: Flags [R]', 'RST') });
  t.hop('hanoi', after, { title: L('SYN: a new connection', 'SYN: một kết nối mới'), detail: say('New connections work at once, {ms} ms away. No DNS record changed and no TTL had to expire. That is the strength of anycast.', 'Kết nối mới chạy được ngay, cách {ms} ms. Không bản ghi DNS nào thay đổi và không TTL nào phải hết hạn. Đó là điểm mạnh của anycast.', { ms: hanoi.rtt[after] }), duration: hanoi.rtt[after], status: 'success', packet: tcp('syn-2', 'client > 203.0.113.10.443: Flags [S]', 'SYN') });
  return t.build({ ok: false, code: 'connection-reset', summary: L('New connections moved within moments. The open one was reset, because TCP state does not move with a route.', 'Kết nối mới chuyển đi chỉ trong chốc lát. Kết nối đang mở bị reset, vì trạng thái TCP không đi theo route.') }, { before, after, saoPaulo: far });
}

// --- DNS steering: whose location does the authoritative server see? ----------------------

export function resolverScenario(): Trace {
  const users = group('sydney');
  const nodes: TraceNode[] = [
    { id: 'sydney', kind: 'client', label: users.name, caption: '198.51.100.77', position: { x: 0, y: 140 } },
    { id: 'resolver', kind: 'dns', label: L('Public resolver', 'Resolver công cộng'), caption: L('node in Virginia', 'node ở Virginia'), position: { x: 240, y: 20 } },
    { id: 'auth', kind: 'dns', label: L('Authoritative DNS', 'DNS có thẩm quyền'), caption: L('latency-based', 'theo độ trễ'), position: { x: 500, y: 20 } },
    { id: 'sin', kind: 'loadbalancer', label: SITES.sin.name, caption: SITES.sin.unicast, position: { x: 500, y: 180 } },
    { id: 'iad', kind: 'loadbalancer', label: SITES.iad.name, caption: SITES.iad.unicast, position: { x: 500, y: 300 } },
  ];
  const links = [['sydney', 'resolver'], ['resolver', 'auth'], ['sydney', 'sin'], ['sydney', 'iad']].map(([a = '', b = '']) => ({ id: `${a}-${b}`, a, b }));
  const t = traceBuilder({ id: 'resolver-location', title: L('Whose location counts?', 'Vị trí của ai mới tính?'), nodes, links, lanes: nodes.map((node) => node.id) });
  const answers: SiteId[] = [];
  for (const ecs of [false, true]) {
    t.phase(ecs ? L('With EDNS Client Subnet', 'Có EDNS Client Subnet') : L('Without EDNS Client Subnet', 'Không có EDNS Client Subnet'));
    const site = dnsSite(users, SITE_IDS, ecs);
    answers.push(site);
    const asked: [string, string][] = ecs ? [['Question', 'shop.example A'], ['ECS', '198.51.100.0/24/0']] : [['Question', 'shop.example A']];
    t.hop('sydney', 'resolver', { title: L('shop.example, A?', 'shop.example, A?'), detail: L('The anycast address of the resolver leads to a node far away from Sydney.', 'Địa chỉ anycast của resolver dẫn tới một node ở rất xa Sydney.'), duration: 205, packet: dns('q', 'A? shop.example.', [['Question', 'shop.example A']]) });
    t.hop('resolver', 'auth', { title: L('The same question, from the resolver', 'Cùng câu hỏi, từ resolver'), detail: ecs ? L('The resolver adds the first 24 bits of the client’s address. The rest is cut off to protect the user’s privacy.', 'Resolver thêm 24 bit đầu trong địa chỉ của client. Phần còn lại bị cắt bỏ để bảo vệ quyền riêng tư của người dùng.') : L('The packet comes from Virginia. Nothing in it says that the user is in Sydney.', 'Gói tin đến từ Virginia. Không có gì trong đó cho biết người dùng ở Sydney.'), packet: dns('q2', 'A? shop.example.', asked) });
    t.local('auth', { title: say('Lowest latency: {s}', 'Độ trễ thấp nhất: {s}', { s: SITES[site].name }), detail: ecs ? L('Measured from the client’s network.', 'Đo từ mạng của client.') : L('Measured from the resolver.', 'Đo từ resolver.'), state: [{ id: `view-${ecs ? 'ecs' : 'plain'}`, nodeId: 'auth', title: L('What the server compares', 'Máy chủ so sánh những gì'), columns: [L('Site', 'Site'), 'RTT'], rows: SITE_IDS.map((id) => [SITES[id].name, `${(ecs ? users.rtt : users.resolver.rtt)[id]} ms`]) }] });
    t.hop('auth', 'resolver', { title: say('A {ip}', 'A {ip}', { ip: SITES[site].unicast }), detail: ecs ? L('Scope /24: the resolver may reuse this answer only for clients in 198.51.100.0/24. Others get a cache entry of their own.', 'Scope /24: resolver chỉ được dùng lại câu trả lời này cho client trong 198.51.100.0/24. Các mạng khác có mục cache riêng.') : L('The resolver caches one answer for everybody who asks it.', 'Resolver cache một câu trả lời dùng chung cho tất cả những ai hỏi nó.'), packet: dns('a', `A ${SITES[site].unicast}`, [['Answer', `60 IN A ${SITES[site].unicast}`], ...(ecs ? [['ECS', '198.51.100.0/24/24'] as [string, string]] : [])]) });
    t.hop('resolver', 'sydney', { title: say('A {ip}', 'A {ip}', { ip: SITES[site].unicast }), detail: L('The client cannot tell that there were other answers.', 'Client không thể biết rằng còn có câu trả lời khác.'), duration: 205 });
    const good = users.rtt[site] <= 100;
    t.hop('sydney', site, { title: say('Every round trip: {ms} ms', 'Mỗi lượt đi về: {ms} ms', { ms: users.rtt[site] }), detail: good ? L('The nearest site.', 'Site gần nhất.') : say('The page works, but every round trip crosses the Pacific. {b} would answer in {ms} ms.', 'Trang vẫn chạy, nhưng mỗi lượt đi về đều băng qua Thái Bình Dương. {b} chỉ mất {ms} ms.', { b: SITES.sin.name, ms: users.rtt.sin }), duration: users.rtt[site], status: good ? 'success' : 'error' });
  }
  const [plain = 'iad', withEcs = 'sin'] = answers;
  return t.build({ ok: true, code: 'steered', summary: say('Without the client subnet the answer fits the resolver: {a} ms. With it, the user: {b} ms.', 'Không có client subnet, câu trả lời hợp với resolver: {a} ms. Có nó thì hợp với người dùng: {b} ms.', { a: users.rtt[plain], b: users.rtt[withEcs] }) }, { plain, ecs: withEcs, plainMs: users.rtt[plain], ecsMs: users.rtt[withEcs] });
}

// --- DNS failover: who moves, and when -----------------------------------------------------

export const FAILOVER = { interval: 10, fails: 3, ttl: 60 } as const;

export function failoverScenario(): Trace {
  const nodes: TraceNode[] = [
    { id: 'browser', kind: 'client', label: L('Browser in New York', 'Trình duyệt ở New York'), position: { x: 0, y: 0 } },
    { id: 'saopaulo', kind: 'client', label: L('Browser in São Paulo', 'Trình duyệt ở São Paulo'), caption: L('resolver: TTL at least 300 s', 'resolver: TTL tối thiểu 300 s'), position: { x: 0, y: 140 } },
    { id: 'partner', kind: 'process', label: L('Partner’s service', 'Dịch vụ của đối tác'), caption: L('resolves once, at start', 'chỉ phân giải lúc khởi động'), position: { x: 0, y: 280 } },
    { id: 'auth', kind: 'dns', label: L('DNS with health checks', 'DNS có health check'), caption: `TTL ${FAILOVER.ttl}`, position: { x: 280, y: 300 } },
    { id: 'iad', kind: 'loadbalancer', label: SITES.iad.name, caption: SITES.iad.unicast, position: { x: 560, y: 60 } },
    { id: 'fra', kind: 'loadbalancer', label: SITES.fra.name, caption: SITES.fra.unicast, position: { x: 560, y: 240 } },
  ];
  const links = [['browser', 'iad'], ['browser', 'fra'], ['browser', 'auth'], ['saopaulo', 'iad'], ['saopaulo', 'fra'], ['saopaulo', 'auth'], ['partner', 'iad'], ['auth', 'iad']].map(([a = '', b = '']) => ({ id: `${a}-${b}`, a, b }));
  const t = traceBuilder({ id: 'dns-failover', title: L('Virginia goes down', 'Virginia ngừng hoạt động'), nodes, links, lanes: nodes.map((node) => node.id) });
  const detect = detectSeconds(FAILOVER.interval, FAILOVER.fails);
  const movedAt = (id: string) => dnsMoveSeconds(group(id), detect, FAILOVER.ttl);
  const clients = (seconds: number): StatePanel => ({
    id: 'clients',
    title: say('{s} s after the failure', '{s} s sau sự cố', { s: seconds }),
    columns: [L('Client', 'Client'), L('Uses', 'Đang dùng')],
    rows: [
      [L('Browser in New York', 'Trình duyệt ở New York'), seconds >= movedAt('newyork') ? SITES.fra.name : SITES.iad.name],
      [L('Browser in São Paulo', 'Trình duyệt ở São Paulo'), seconds >= movedAt('saopaulo') ? SITES.fra.name : SITES.iad.name],
      [L('Partner’s service', 'Dịch vụ của đối tác'), SITES.iad.name],
    ],
  });
  /** Moves the simulated clock to a moment after the failure. */
  const until = (seconds: number) => Math.max(0, seconds * 1000 - t.now);

  t.phase(L('Detection', 'Phát hiện'));
  t.local('iad', { title: L('The site stops answering', 'Site ngừng trả lời'), detail: L('Every client still has its address in a cache.', 'Mọi client vẫn còn địa chỉ của nó trong cache.'), status: 'error', state: [clients(0)] });
  for (let probe = 1; probe <= FAILOVER.fails; probe += 1) {
    t.hop('auth', 'iad', { title: say('Probe {n} of {f} fails', 'Lần kiểm tra {n}/{f} thất bại', { n: probe, f: FAILOVER.fails }), detail: say('One probe every {i} s. A single lost probe is not a failure.', 'Mỗi {i} s một lần kiểm tra. Mất một lần thì chưa phải là sự cố.', { i: FAILOVER.interval }), status: 'dropped', wait: until(probe * FAILOVER.interval) });
  }
  t.local('auth', { title: L('Virginia leaves the answers', 'Virginia bị loại khỏi câu trả lời'), detail: say('{d} s have passed. From now on every **new** question is answered with {ip}. Nobody is told; the clients have to ask.', 'Đã {d} s trôi qua. Từ giờ mọi câu hỏi **mới** được trả lời bằng {ip}. Không ai được thông báo; client phải tự hỏi lại.', { d: detect, ip: SITES.fra.unicast }), state: [clients(detect)] });
  t.phase(L('Caches run out, or not', 'Cache hết hạn, hoặc không'));
  t.hop('browser', 'auth', { title: L('The cached answer expires', 'Câu trả lời trong cache hết hạn'), detail: say('At the latest {s} s after the failure the browser’s resolver asks again.', 'Muộn nhất {s} s sau sự cố, resolver của trình duyệt sẽ hỏi lại.', { s: movedAt('newyork') }), wait: until(movedAt('newyork')) });
  t.hop('browser', 'fra', { title: say('Connected, {ms} ms away', 'Đã kết nối, cách {ms} ms', { ms: group('newyork').rtt.fra }), detail: L('Slower than before, but it works.', 'Chậm hơn trước, nhưng chạy được.'), status: 'success', state: [clients(movedAt('newyork'))] });
  t.hop('saopaulo', 'iad', { title: L('Still the old address', 'Vẫn địa chỉ cũ'), detail: say('This provider’s resolver keeps every answer for at least {m} s, whatever the TTL says.', 'Resolver của nhà mạng này giữ mọi câu trả lời ít nhất {m} s, bất kể TTL ghi gì.', { m: group('saopaulo').resolver.minTtl }), status: 'dropped' });
  t.hop('saopaulo', 'fra', { title: say('Moved after {s} s', 'Chuyển sau {s} s', { s: movedAt('saopaulo') }), detail: L('You cannot shorten this from your side.', 'Từ phía mình, bạn không thể rút ngắn khoảng này.'), status: 'success', wait: until(movedAt('saopaulo')), state: [clients(movedAt('saopaulo'))] });
  t.hop('partner', 'iad', { title: L('One hour later', 'Một giờ sau'), detail: L('The partner’s service looked the name up when it started and keeps the address until it is restarted. No TTL reaches it. Its operators have to fix the client; until then, only the return of Virginia helps.', 'Dịch vụ của đối tác phân giải tên khi khởi động và giữ địa chỉ đó tới lần khởi động lại. Không TTL nào chạm tới nó. Bên vận hành nó phải sửa client; còn tới lúc đó, chỉ khi Virginia trở lại mới ổn.'), status: 'dropped', wait: until(3600), state: [clients(3600)] });
  return t.build({ ok: false, code: 'partly-moved', summary: say('Most users moved after {a} s, some after {b} s, and one client never did.', 'Phần lớn người dùng chuyển sau {a} s, một số sau {b} s, và một client không bao giờ chuyển.', { a: movedAt('newyork'), b: movedAt('saopaulo') }) }, { detect, newYork: movedAt('newyork'), saoPaulo: movedAt('saopaulo') });
}

export const SITE_SCENARIO_TEXT: Record<'anycast' | 'resolver' | 'failover', { label: LocalizedText; description: LocalizedText }> = {
  anycast: { label: L('Anycast and a route change', 'Anycast và một lần đổi route'), description: L('New connections move at once, open ones are reset.', 'Kết nối mới chuyển ngay, kết nối đang mở bị reset.') },
  resolver: { label: L('The resolver in the wrong place', 'Resolver ở sai chỗ'), description: L('The same user, with and without the client subnet.', 'Cùng một người dùng, có và không có client subnet.') },
  failover: { label: L('DNS failover', 'Failover bằng DNS'), description: L('Detection, TTL, and the clients that ignore it.', 'Phát hiện, TTL, và những client bỏ qua nó.') },
};
