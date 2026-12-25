import { L, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type ChallengeDefinition, type StatePanel, type Trace, type TraceNode } from '@techverse/lab-engine';
import { say } from '../../sim';
import { NEIGHBOUR_FAILURE_MS, solicitedNode, TIMES } from './ipv6';

/**
 * A web server with a new host firewall. Its rules let ICMP for IPv4 in and
 * forget ICMPv6, so the router’s neighbour solicitations are dropped. In IPv4
 * the same rules are harmless, because ARP is not IP and never meets them.
 */
type Icmp6Type = 'errors' | 'echo-request' | 'neighbour-solicit' | 'neighbour-advert' | 'router-advert';

interface ServerWorld {
  accepted: Icmp6Type[];
  /** The router has a permanent neighbour entry for the server. */
  staticEntry: boolean;
  aaaa: boolean;
}

export type OutageFix = 'ping' | 'errors' | 'static' | 'no-aaaa' | 'neighbours';

const SERVER = { v4: '192.0.2.80', v6: '2001:db8:10::80', mac: '52:54:00:2b:77:80' } as const;
const ROUTER = { linkLocal: 'fe80::1', mac: '52:54:00:00:00:01' } as const;
const RTT = 28;

export function worldFor(fix?: string): ServerWorld {
  const world: ServerWorld = { accepted: [], staticEntry: false, aaaa: true };
  switch (fix) {
    case 'ping':
      return { ...world, accepted: ['echo-request'] };
    case 'errors':
      return { ...world, accepted: ['errors', 'echo-request'] };
    case 'static':
      return { ...world, staticEntry: true };
    case 'no-aaaa':
      return { ...world, aaaa: false };
    case 'neighbours':
      return { ...world, accepted: ['errors', 'echo-request', 'neighbour-solicit', 'neighbour-advert', 'router-advert'] };
    default:
      return world;
  }
}

/** The router needs the server’s MAC address, and the server needs the router’s. */
export function neighbours(world: ServerWorld) {
  return { routerFindsServer: world.staticEntry || world.accepted.includes('neighbour-solicit'), serverFindsRouter: world.accepted.includes('neighbour-advert') };
}

const ipv6Works = (world: ServerWorld) => {
  const { routerFindsServer, serverFindsRouter } = neighbours(world);
  return routerFindsServer && serverFindsRouter;
};

export interface Visitor {
  id: 'browser' | 'payments' | 'partner';
  name: LocalizedText;
  ipv4: boolean;
  /** Tries IPv4 in parallel after a short delay (Happy Eyeballs). */
  parallel: boolean;
  /** Gives up after this time. */
  patienceMs: number;
}

export const VISITORS: readonly Visitor[] = [
  { id: 'browser', name: L('Customer’s browser', 'Trình duyệt của khách'), ipv4: true, parallel: true, patienceMs: 30_000 },
  { id: 'payments', name: L('Payment provider', 'Nhà cung cấp thanh toán'), ipv4: true, parallel: false, patienceMs: 2000 },
  { id: 'partner', name: L('Partner’s warehouse', 'Kho hàng của đối tác'), ipv4: false, parallel: false, patienceMs: 10_000 },
];

export interface Visit {
  id: Visitor['id'];
  family: 'IPv6' | 'IPv4' | null;
  ms: number;
}

/** Below this, nobody notices. */
const FAST_MS = 100;

export function visit(visitor: Visitor, world: ServerWorld): Visit {
  if (world.aaaa && ipv6Works(world)) return { id: visitor.id, family: 'IPv6', ms: RTT };
  if (!visitor.ipv4) return { id: visitor.id, family: null, ms: world.aaaa ? NEIGHBOUR_FAILURE_MS + RTT : RTT };
  const waited = !world.aaaa ? 0 : visitor.parallel ? TIMES.attemptDelayMs : NEIGHBOUR_FAILURE_MS + RTT;
  const ms = waited + RTT;
  return ms <= visitor.patienceMs ? { id: visitor.id, family: 'IPv4', ms } : { id: visitor.id, family: null, ms: visitor.patienceMs };
}

// --- Trace -------------------------------------------------------------------------------

const NODES: TraceNode[] = [
  ...VISITORS.map((visitor, index): TraceNode => ({ id: visitor.id, kind: 'client', label: visitor.name, caption: visitor.ipv4 ? 'IPv4 + IPv6' : L('IPv6 only', 'chỉ có IPv6'), position: { x: 0, y: 20 + index * 130 } })),
  { id: 'router', kind: 'router', label: L('Router', 'Router'), caption: ROUTER.linkLocal, position: { x: 300, y: 150 } },
  { id: 'server', kind: 'server', label: L('Web server', 'Web server'), caption: SERVER.v6, position: { x: 580, y: 150 } },
];
const LINKS = [...VISITORS.map((visitor) => ({ id: `${visitor.id}-r`, a: visitor.id, b: 'router' })), { id: 'r-s', a: 'router', b: 'server' }];

const neighbourPanel = (world: ServerWorld): StatePanel => {
  const { routerFindsServer, serverFindsRouter } = neighbours(world);
  return { id: 'neigh', title: L('Who knows whose MAC address', 'Ai biết địa chỉ MAC của ai'), columns: [L('Question', 'Câu hỏi'), L('Answer', 'Trả lời')], rows: [[L('Router: where is the server?', 'Router: máy chủ ở đâu?'), routerFindsServer ? SERVER.mac : L('no answer', 'không có hồi âm')], [L('Server: where is the router?', 'Máy chủ: router ở đâu?'), serverFindsRouter ? ROUTER.mac : L('no answer', 'không có hồi âm')]] };
};

export function outageTrace(fix?: string): Trace {
  const world = worldFor(fix);
  const t = traceBuilder({ id: `half-the-internet${fix ? `-${fix}` : ''}`, title: L('Three visitors, one web server', 'Ba vị khách, một web server'), nodes: NODES, links: LINKS, lanes: NODES.map((node) => node.id) });
  const visits = VISITORS.map((visitor) => ({ visitor, result: visit(visitor, world) }));
  for (const { visitor, result } of visits) {
    t.phase(visitor.name);
    if (world.aaaa) {
      const works = ipv6Works(world);
      t.hop(visitor.id, 'router', { title: L('SYN over IPv6', 'SYN qua IPv6'), detail: say('To {ip}.', 'Tới {ip}.', { ip: SERVER.v6 }) });
      if (works) t.hop('router', 'server', { title: L('Connected over IPv6', 'Đã kết nối qua IPv6'), detail: say('{ms} ms.', '{ms} ms.', { ms: RTT }), duration: RTT, status: 'success' });
      else if (neighbours(world).routerFindsServer) t.hop('router', 'server', { title: L('The SYN arrives, the answer does not leave', 'SYN tới nơi, câu trả lời không đi được'), detail: L('The server does not know the MAC address of its gateway: the router’s neighbour advertisement was dropped.', 'Máy chủ không biết địa chỉ MAC của gateway: neighbour advertisement của router đã bị bỏ.'), status: 'dropped' });
      else t.local('router', { title: L('No answer from the server', 'Máy chủ không hồi âm'), detail: say('{n} questions, one second apart. Then the router reports the address as unreachable.', '{n} lần hỏi, cách nhau một giây. Sau đó router báo địa chỉ này không tới được.', { n: TIMES.solicitations }), duration: NEIGHBOUR_FAILURE_MS, status: 'error' });
    } else {
      t.local(visitor.id, { title: L('No AAAA record', 'Không có bản ghi AAAA'), detail: visitor.ipv4 ? L('So IPv4 is used from the start.', 'Vì vậy dùng IPv4 ngay từ đầu.') : L('And no IPv4 to use instead.', 'Mà cũng không có IPv4 để dùng thay.'), status: visitor.ipv4 ? 'info' : 'error' });
    }
    if (result.family === 'IPv4') {
      t.hop(visitor.id, 'router', { title: L('SYN over IPv4', 'SYN qua IPv4'), detail: !world.aaaa ? L('The only address it has.', 'Địa chỉ duy nhất nó có.') : say('Started {ms} ms after the first attempt.', 'Bắt đầu {ms} ms sau lần thử đầu tiên.', { ms: result.ms - RTT }) });
      t.hop('router', 'server', { title: say('Connected after {ms} ms', 'Kết nối được sau {ms} ms', { ms: result.ms }), detail: result.ms > FAST_MS ? L('Works, and is slower for every new connection.', 'Chạy được, và mỗi kết nối mới đều chậm hơn.') : L('Fast.', 'Nhanh.'), status: result.ms > FAST_MS ? 'error' : 'success' });
    }
    if (result.family === null) t.local(visitor.id, { title: L('Gives up', 'Bỏ cuộc'), detail: visitor.ipv4 ? say('Its limit is {ms} ms. The attempt over IPv6 has used it up before IPv4 had its turn.', 'Giới hạn của nó là {ms} ms. Lần thử qua IPv6 đã dùng hết trước khi tới lượt IPv4.', { ms: visitor.patienceMs }) : L('This network has no IPv4 at all.', 'Mạng này hoàn toàn không có IPv4.'), status: 'error' });
  }
  const good = visits.filter(({ result }) => result.family !== null && result.ms <= FAST_MS);
  const ok = good.length === VISITORS.length;
  t.phase(undefined);
  t.local('server', { title: ok ? L('Everybody is served quickly', 'Ai cũng được phục vụ nhanh') : say('{n} of {t} visitors are fine', '{n}/{t} vị khách không gặp vấn đề', { n: good.length, t: VISITORS.length }), detail: L('Monitoring checks IPv4 only and reports no problem either way.', 'Hệ thống giám sát chỉ kiểm tra IPv4 và trong cả hai trường hợp đều không báo gì.'), status: ok ? 'success' : 'error', state: [neighbourPanel(world)] });
  return t.build({ ok, code: ok ? 'both-families' : 'ipv6-broken', summary: ok ? L('IPv4 and IPv6 both work, for all three kinds of visitors.', 'Cả IPv4 lẫn IPv6 đều chạy, cho cả ba kiểu khách.') : L('Visitors that prefer IPv6 are slow or locked out.', 'Khách ưu tiên IPv6 bị chậm hoặc không vào được.') }, { fine: good.map(({ visitor }) => visitor.id).join(','), ...Object.fromEntries(visits.map(({ result }) => [result.id, result.family ?? 'none'])) });
}

// --- Diagnostics -------------------------------------------------------------------------

const broken = () => worldFor();

function curls(): string {
  const works = ipv6Works(broken());
  const command = (family: 4 | 6) => `probe$ curl -${family} -sS -o /dev/null -w '%{http_code} %{time_connect}\\n' https://shop.example/`;
  const good = `200 0.0${RTT}`;
  return [command(4), good, command(6), ...(works ? [good] : [`curl: (7) Failed to connect to shop.example port 443 after ${NEIGHBOUR_FAILURE_MS + RTT} ms: No route to host`, '000 0.000000'])].join('\n');
}

const digs = () => ['probe$ dig +short shop.example A', SERVER.v4, 'probe$ dig +short shop.example AAAA', ...(broken().aaaa ? [SERVER.v6] : [])].join('\n');

const NFT_NAME: Record<Icmp6Type, string> = { errors: 'destination-unreachable, packet-too-big, time-exceeded, parameter-problem', 'echo-request': 'echo-request', 'neighbour-solicit': 'nd-neighbor-solicit', 'neighbour-advert': 'nd-neighbor-advert', 'router-advert': 'nd-router-advert' };

function ruleset(): string {
  const { accepted } = broken();
  return [
    'web# nft list chain inet filter input',
    'table inet filter {',
    '\tchain input {',
    '\t\ttype filter hook input priority filter; policy drop;',
    '\t\tiif "lo" accept',
    '\t\tct state established,related accept',
    '\t\tct state invalid drop',
    '\t\tip protocol icmp accept',
    ...(accepted.length > 0 ? [`\t\ticmpv6 type { ${accepted.map((type) => NFT_NAME[type]).join(', ')} } accept`] : []),
    '\t\ttcp dport { 22, 80, 443 } accept',
    '\t}',
    '}',
  ].join('\n');
}

function neighbourTables(): string {
  const { routerFindsServer } = neighbours(broken());
  return [
    'router# ip neigh show dev lan0',
    `${SERVER.v4} lladdr ${SERVER.mac} REACHABLE`,
    '192.0.2.90 lladdr 52:54:00:2b:77:90 REACHABLE',
    'router# ip -6 neigh show dev lan0',
    `${SERVER.v6} ${routerFindsServer ? `lladdr ${SERVER.mac} REACHABLE` : 'FAILED'}`,
    '2001:db8:10::90 lladdr 52:54:00:2b:77:90 REACHABLE',
  ].join('\n');
}

/** tcpdump looks at incoming packets before the firewall does. */
function capture(): string {
  const { routerFindsServer } = neighbours(broken());
  const ask = (second: number) => `11:20:0${second}.418 IP6 ${ROUTER.linkLocal} > ${solicitedNode(SERVER.v6)}: ICMP6, neighbor solicitation, who has ${SERVER.v6}, length 32`;
  const answer = `11:20:01.418 IP6 ${SERVER.v6} > ${ROUTER.linkLocal}: ICMP6, neighbor advertisement, tgt is ${SERVER.v6}, length 32`;
  return ['web# timeout 5 tcpdump -ni eth0 icmp6', ...(routerFindsServer ? [ask(1), answer] : Array.from({ length: TIMES.solicitations }, (_, index) => ask(index + 1)))].join('\n');
}

const sockets = () => ['web$ ss -ltn sport = :443', 'State   Recv-Q  Send-Q   Local Address:Port    Peer Address:Port', 'LISTEN  0       511            0.0.0.0:443          0.0.0.0:*', 'LISTEN  0       511               [::]:443             [::]:*', 'web$ curl -6 -sk -o /dev/null -w "%{http_code}\\n" https://[::1]/', '200'].join('\n');

const FEEDBACK: Record<OutageFix, LocalizedText> = {
  ping: L(
    'The most common rule for ICMPv6, and it does not even make ping work. The echo request waits in the router, which still does not know the MAC address of the server. Address resolution comes before every other packet.',
    'Đây là luật ICMPv6 hay gặp nhất, và nó còn không làm cho ping chạy được. Echo request vẫn nằm chờ trong router, vì router vẫn chưa biết địa chỉ MAC của máy chủ. Tìm địa chỉ MAC là bước đi trước mọi gói tin khác.',
  ),
  errors: L(
    'These types belong in every IPv6 rule set, and without `packet-too-big` large transfers would hang one day. But they are errors about packets that already travel. No packet reaches the server yet, because the neighbour solicitation is still dropped.',
    'Bộ luật IPv6 nào cũng phải có những loại này, và nếu thiếu `packet-too-big` thì sớm muộn các lần truyền lớn cũng sẽ treo. Nhưng chúng là lỗi về những gói đã lên đường. Hiện chưa gói nào tới được máy chủ, vì neighbour solicitation vẫn bị bỏ.',
  ),
  static: L(
    'Half of it works: the SYN reaches the server. Now the server wants to answer, asks for the MAC address of its gateway, and its own firewall drops the reply. You would need a second static entry on the server, and both would break silently when a network card is replaced.',
    'Chạy được một nửa: SYN đã tới máy chủ. Giờ máy chủ muốn trả lời, nó hỏi địa chỉ MAC của gateway, và chính firewall của nó bỏ câu trả lời. Bạn sẽ cần thêm một mục tĩnh thứ hai trên máy chủ, và cả hai sẽ âm thầm hỏng khi thay một card mạng.',
  ),
  'no-aaaa': L(
    'Browser and payment provider are fast again, once the old record has left the caches. As an emergency brake this is a fair choice. But the warehouse has neither IPv4 nor a translator, and now it has no address to connect to at all. IPv6 is still broken, only less visible.',
    'Trình duyệt và nhà cung cấp thanh toán nhanh trở lại, sau khi bản ghi cũ ra khỏi các cache. Dùng làm phanh khẩn cấp thì đây là lựa chọn hợp lý. Nhưng kho hàng không có IPv4 mà cũng không có bộ chuyển đổi, và giờ nó chẳng còn địa chỉ nào để kết nối. IPv6 vẫn hỏng, chỉ là khó thấy hơn.',
  ),
  neighbours: L(
    'The server answers the router’s question, and the router’s answer reaches the server. Everything else follows by itself. The error types in the same rule protect you from the next fault of this kind.',
    'Máy chủ trả lời câu hỏi của router, và câu trả lời của router tới được máy chủ. Mọi thứ còn lại tự chạy. Các loại thông báo lỗi trong cùng luật bảo vệ bạn khỏi sự cố kế tiếp thuộc kiểu này.',
  ),
};

export const halfTheInternet: ChallengeDefinition = {
  brief: say(
    'On Tuesday the web server of `shop.example` received a host firewall: default deny, with SSH, HTTP, HTTPS and ping allowed. A colleague tested it over IPv4 and IPv6 right after loading the rules, and both worked. Since then three complaints have come in. Some customers say that the shop has become “a little sluggish”. The payment provider reports that its callbacks fail, because it gives up after {p} ms. A partner whose new warehouse network has only IPv6, without a translator to IPv4, cannot open the shop at all. Your monitoring checks every minute, over IPv4, and has never been greener.',
    'Hôm thứ Ba, web server của `shop.example` được gắn firewall trên máy: mặc định từ chối, cho phép SSH, HTTP, HTTPS và ping. Một đồng nghiệp thử qua cả IPv4 lẫn IPv6 ngay sau khi nạp luật, và cả hai đều chạy. Từ đó có ba lời phàn nàn. Một số khách nói cửa hàng “hơi ì”. Nhà cung cấp thanh toán báo rằng callback của họ thất bại, vì họ bỏ cuộc sau {p} ms. Một đối tác có mạng kho hàng mới chỉ dùng IPv6, không có bộ chuyển đổi sang IPv4, thì hoàn toàn không mở được cửa hàng. Hệ thống giám sát của bạn kiểm tra mỗi phút, qua IPv4, và chưa bao giờ xanh hơn thế.',
    { p: 2000 },
  ),
  objective: say('All three visitors connect in under {n} ms, and IPv6 stays switched on.', 'Cả ba vị khách kết nối được trong chưa tới {n} ms, và IPv6 vẫn được bật.', { n: FAST_MS }),
  symptom: () => outageTrace(),
  diagnostics: [
    { id: 'curl', label: L('The same request over IPv4 and IPv6', 'Cùng một request qua IPv4 và IPv6'), command: 'curl -4 https://shop.example/ ; curl -6 https://shop.example/', run: curls },
    { id: 'dig', label: L('The DNS records', 'Các bản ghi DNS'), command: 'dig +short shop.example AAAA', run: digs },
    { id: 'sockets', label: L('What the web server listens on', 'Web server đang lắng nghe ở đâu'), command: 'ss -ltn sport = :443', run: sockets },
    { id: 'neigh', label: L('Neighbour tables on the router', 'Bảng láng giềng trên router'), command: 'ip neigh show dev lan0; ip -6 neigh show dev lan0', run: neighbourTables },
    { id: 'capture', label: L('ICMPv6 on the web server’s interface', 'ICMPv6 trên interface của web server'), command: 'tcpdump -ni eth0 icmp6', run: capture },
    { id: 'ruleset', label: L('The new firewall rules', 'Bộ luật firewall mới'), command: 'nft list chain inet filter input', run: ruleset },
  ],
  fixes: [
    { id: 'ping', label: L('Allow ping for IPv6 too: `icmpv6 type echo-request accept`', 'Cho phép ping cả với IPv6: `icmpv6 type echo-request accept`') },
    { id: 'neighbours', label: L('`icmpv6 type { destination-unreachable, packet-too-big, time-exceeded, parameter-problem, echo-request, nd-neighbor-solicit, nd-neighbor-advert, nd-router-advert } accept`', '`icmpv6 type { destination-unreachable, packet-too-big, time-exceeded, parameter-problem, echo-request, nd-neighbor-solicit, nd-neighbor-advert, nd-router-advert } accept`') },
    { id: 'static', label: L('On the router: `ip -6 neigh replace 2001:db8:10::80 lladdr 52:54:00:2b:77:80 dev lan0 nud permanent`', 'Trên router: `ip -6 neigh replace 2001:db8:10::80 lladdr 52:54:00:2b:77:80 dev lan0 nud permanent`') },
    { id: 'errors', label: L('Allow the ICMPv6 error messages and ping: `icmpv6 type { destination-unreachable, packet-too-big, time-exceeded, parameter-problem, echo-request } accept`', 'Cho phép các thông điệp lỗi ICMPv6 và ping: `icmpv6 type { destination-unreachable, packet-too-big, time-exceeded, parameter-problem, echo-request } accept`') },
    { id: 'no-aaaa', label: L('Remove the AAAA record of `shop.example`', 'Xoá bản ghi AAAA của `shop.example`') },
  ],
  attempt(fixId) {
    const trace = outageTrace(fixId);
    return { solved: trace.outcome.ok, trace, feedback: FEEDBACK[fixId as OutageFix] ?? L('Nothing changed.', 'Không có gì thay đổi.') };
  },
  hints: [
    L('Two of the three visitors have IPv4 and IPv6. What does each of them do when the first address does not answer?', 'Hai trong ba vị khách có cả IPv4 lẫn IPv6. Mỗi bên làm gì khi địa chỉ đầu tiên không trả lời?'),
    L('Compare the two neighbour tables on the router, then look at what arrives at the web server and what leaves it.', 'So hai bảng láng giềng trên router, rồi xem thứ gì tới web server và thứ gì đi ra khỏi nó.'),
    L('ARP is not an IP packet, so the firewall never saw it. What does IPv6 use instead, and which rule lets that in?', 'ARP không phải là gói IP nên firewall chưa từng thấy nó. IPv6 dùng gì thay thế, và luật nào cho thứ đó vào?'),
  ],
  solution: L(
    'The rule `ip protocol icmp accept` covers IPv4 only. All ICMPv6 fell through to the default policy, including the neighbour solicitations with which the router asks for the server’s MAC address. `ct state established,related` does not help, because Linux does not track neighbour discovery. In IPv4 this mistake does not exist: ARP is a protocol of its own next to IP. Right after loading the rules everything worked, since the router still had the old entry; within about a minute it expired. The rest is client behaviour. A browser starts IPv4 after a quarter of a second, a simple client waits until IPv6 has failed, and a network without IPv4 or a translator has nothing to fall back to. Allow neighbour discovery and the ICMPv6 errors on **every** IPv6 host, monitor both address families separately (`curl -4` and `curl -6`), and repeat a firewall test after a few minutes.',
    'Luật `ip protocol icmp accept` chỉ áp dụng cho IPv4. Mọi ICMPv6 rơi xuống chính sách mặc định, kể cả neighbour solicitation mà router dùng để hỏi địa chỉ MAC của máy chủ. `ct state established,related` không giúp được, vì Linux không theo dõi trạng thái của neighbour discovery. Trong IPv4 không có lỗi này: ARP là một giao thức riêng nằm cạnh IP. Ngay sau khi nạp luật mọi thứ vẫn chạy, vì router còn giữ mục cũ; khoảng một phút sau mục đó hết hạn. Phần còn lại là hành vi của client. Trình duyệt thử IPv4 sau một phần tư giây, một client đơn giản chờ tới khi IPv6 thất bại hẳn, còn mạng không có cả IPv4 lẫn bộ chuyển đổi thì chẳng có gì để lùi về. Hãy cho phép neighbour discovery và các lỗi ICMPv6 trên **mọi** máy có IPv6, giám sát riêng từng họ địa chỉ (`curl -4` và `curl -6`), và thử lại firewall sau vài phút.',
  ),
};
