import { L } from '@techverse/i18n';
import { traceBuilder, type Packet, type StatePanel, type Trace, type TraceLink, type TraceNode } from '@techverse/lab-engine';
import { say } from '../../sim';

/**
 * Three journeys through HAProxy in front of three application servers. The
 * first two send the same HTTP/2 connection with three requests through an L4
 * (`mode tcp`) and an L7 (`mode http`) frontend; the third shows an active
 * health check taking a server out, then a drain before a deploy.
 */

export const CLIENT = { ip: '198.51.100.23', port: 50412 } as const;
export const VIP = { ip: '203.0.113.10', port: 443 } as const;
const LB_INSIDE = '10.0.0.5';
export const APPS = [
  { id: 'app1', ip: '10.0.1.11' },
  { id: 'app2', ip: '10.0.1.12' },
  { id: 'app3', ip: '10.0.1.13' },
] as const;
const APP_PORT = 8080;

const NODES: TraceNode[] = [
  { id: 'client', kind: 'client', label: L('Browser', 'Trình duyệt'), caption: CLIENT.ip, position: { x: 0, y: 160 } },
  { id: 'lb', kind: 'loadbalancer', label: L('HAProxy', 'HAProxy'), caption: `${VIP.ip}:${VIP.port}`, position: { x: 260, y: 160 } },
  ...APPS.map((app, index): TraceNode => ({ id: app.id, kind: 'server', label: L(app.id, app.id), caption: `${app.ip}:${APP_PORT}`, position: { x: 540, y: 40 + index * 120 } })),
];

const LINKS: TraceLink[] = [{ id: 'client-lb', a: 'client', b: 'lb' }, ...APPS.map((app): TraceLink => ({ id: `lb-${app.id}`, a: 'lb', b: app.id }))];
const LANES = ['client', 'lb', 'app1', 'app2', 'app3'];

const REQUESTS = [
  { stream: 1, path: '/api/cart', bytes: 1834 },
  { stream: 3, path: '/api/price?sku=8812', bytes: 412 },
  { stream: 5, path: '/api/stock?sku=8812', bytes: 268 },
] as const;

function tcpPacket(id: string, src: string, dst: string, flags: string, note?: ReturnType<typeof L>): Packet {
  const [srcIp, srcPort] = splitEndpoint(src);
  const [dstIp, dstPort] = splitEndpoint(dst);
  return {
    id,
    summary: `IP ${src} > ${dst}: Flags [${flags}], length 0`,
    tone: 'tcp',
    layers: [
      { name: 'IPv4', fields: [{ name: 'Source', value: srcIp }, { name: 'Destination', value: dstIp }] },
      { name: 'TCP', fields: [{ name: 'Source port', value: srcPort }, { name: 'Destination port', value: dstPort, ...(note ? { note } : {}) }, { name: 'Flags', value: flags }] },
    ],
  };
}

function splitEndpoint(endpoint: string): [string, string] {
  const index = endpoint.lastIndexOf('.');
  return [endpoint.slice(0, index), endpoint.slice(index + 1)];
}

const clientEnd = `${CLIENT.ip}.${CLIENT.port}`;
const vipEnd = `${VIP.ip}.${VIP.port}`;

function tlsRecords(id: string, src: string, dst: string, length: number): Packet {
  return {
    id,
    summary: `IP ${src} > ${dst}: Flags [P.], length ${length}`,
    tone: 'tls',
    layers: [
      { name: 'TCP', fields: [{ name: 'Flags', value: 'PSH, ACK' }, { name: 'Payload', value: `${length} bytes` }] },
      { name: 'TLS', fields: [{ name: 'Content type', value: '23 (application_data)', note: L('Everything above this line is encrypted. An L4 balancer that does not hold the key sees record lengths, not requests.', 'Mọi thứ phía trên dòng này đều được mã hoá. Một bộ cân bằng tải L4 không giữ khoá chỉ thấy độ dài bản ghi, không thấy yêu cầu.') }, { name: 'Length', value: String(length - 5) }] },
    ],
  };
}

function h2Request(id: string, stream: number, path: string, backend: string): Packet {
  return {
    id,
    summary: `IP ${LB_INSIDE}.41870 > ${backend}.${APP_PORT}: HTTP/2 HEADERS stream ${stream}, GET ${path}`,
    tone: 'http',
    layers: [
      {
        name: 'HTTP/2',
        summary: `HEADERS, stream ${stream}`,
        fields: [
          { name: ':method', value: 'GET' },
          { name: ':path', value: path, note: L('The L7 balancer has decrypted and parsed the request, so it can route on the path, a header or a cookie, and it can balance each stream separately.', 'Bộ cân bằng tải L7 đã giải mã và phân tích yêu cầu, nên nó có thể định tuyến theo path, header hay cookie, và có thể phân tải riêng từng stream.') },
          { name: ':authority', value: 'shop.example' },
          { name: 'x-forwarded-for', value: CLIENT.ip, note: L('The server’s TCP peer is the balancer, so the client’s address travels in a header that `option forwardfor` adds.', 'Peer TCP của máy chủ là bộ cân bằng tải, nên địa chỉ của client đi trong một header do `option forwardfor` thêm vào.') },
        ],
      },
    ],
  };
}

function h2Response(id: string, stream: number, bytes: number, backend: string): Packet {
  return {
    id,
    summary: `IP ${backend}.${APP_PORT} > ${LB_INSIDE}.41870: HTTP/2 HEADERS+DATA stream ${stream}, 200, length ${bytes}`,
    tone: 'http',
    layers: [{ name: 'HTTP/2', fields: [{ name: ':status', value: '200' }, { name: 'content-length', value: String(bytes) }] }],
  };
}

const configPanel = (id: string, lines: string[]): StatePanel => ({ id, nodeId: 'lb', title: L('`/etc/haproxy/haproxy.cfg`', '`/etc/haproxy/haproxy.cfg`'), rows: lines.map((line) => [line]) });
const countPanel = (counts: number[]): StatePanel => ({ id: 'per-server', nodeId: 'lb', title: L('Requests per server', 'Yêu cầu trên mỗi máy chủ'), columns: [L('server', 'máy chủ'), L('requests', 'yêu cầu')], rows: APPS.map((app, index) => [app.id, String(counts[index] ?? 0)]) });

// --- L4: one connection, one backend -----------------------------------------------------

/** Current connections per server when the browser connects; `leastconn` picks the smallest. */
export const L4_CURRENT = [3, 2, 4] as const;

export function leastconnPick(current: readonly number[]): number {
  let best = 0;
  current.forEach((count, index) => {
    if (count < (current[best] ?? Infinity)) best = index;
  });
  return best;
}

export function l4Scenario(): Trace {
  const t = traceBuilder({ id: 'lb-l4', title: L('Layer 4: the connection is the unit', 'Tầng 4: kết nối là đơn vị'), nodes: NODES, links: LINKS, lanes: LANES });
  const pick = leastconnPick(L4_CURRENT);
  const app = APPS[pick] ?? APPS[0];
  const backendEnd = `${app.ip}.${APP_PORT}`;
  const counts = [0, 0, 0];

  t.phase(L('The only decision: which server gets this connection', 'Quyết định duy nhất: máy chủ nào nhận kết nối này'));
  t.hop('client', 'lb', { title: L('SYN', 'SYN'), detail: say('The browser opens a TCP connection to the virtual IP `{vip}:{port}`.', 'Trình duyệt mở một kết nối TCP tới IP ảo `{vip}:{port}`.', { vip: VIP.ip, port: VIP.port }), packet: tcpPacket('syn-1', clientEnd, vipEnd, 'S') });
  t.local('lb', {
    title: L('`balance leastconn`', '`balance leastconn`'),
    detail: say('In `mode tcp` HAProxy sees addresses, ports and bytes, nothing more. It picks the server with the fewest current connections: {app} with {n}.', 'Ở `mode tcp`, HAProxy chỉ thấy địa chỉ, cổng và byte, không hơn. Nó chọn máy chủ có ít kết nối hiện tại nhất: {app} với {n}.', { app: app.id, n: L4_CURRENT[pick] ?? 0 }),
    state: [
      configPanel('l4-conf', ['frontend fe_tls', `    bind ${VIP.ip}:${VIP.port}`, '    mode tcp', '    option tcplog', '    default_backend be_tls', '', 'backend be_tls', '    mode tcp', '    balance leastconn', ...APPS.map((item) => `    server ${item.id} ${item.ip}:${APP_PORT} check`)]),
      { id: 'scur', nodeId: 'lb', title: L('Current connections (`scur`)', 'Kết nối hiện tại (`scur`)'), columns: [L('server', 'máy chủ'), 'scur'], rows: APPS.map((item, index) => [item.id, String((L4_CURRENT[index] ?? 0) + (index === pick ? 1 : 0))]) },
    ],
  });
  t.hop('lb', app.id, { title: L('SYN, a second connection', 'SYN, một kết nối thứ hai'), detail: say('HAProxy is a full proxy even at layer 4: it opens its own connection from `{inside}`. The server sees the balancer as its peer, not `{client}`, unless the balancer sends the PROXY protocol header (`send-proxy-v2`) or runs transparently.', 'HAProxy là full proxy ngay cả ở tầng 4: nó mở kết nối riêng từ `{inside}`. Máy chủ thấy peer của mình là bộ cân bằng tải, không phải `{client}`, trừ khi bộ cân bằng tải gửi header PROXY protocol (`send-proxy-v2`) hoặc chạy ở chế độ transparent.', { inside: LB_INSIDE, client: CLIENT.ip }), packet: tcpPacket('syn-2', `${LB_INSIDE}.41870`, backendEnd, 'S') });

  t.phase(L('Three requests ride the same connection', 'Ba yêu cầu đi chung một kết nối'));
  t.hop('client', 'lb', { title: L('TLS, then HTTP/2', 'TLS, rồi HTTP/2'), detail: L('The TLS handshake and then three HTTP/2 requests on streams 1, 3 and 5, all inside one TCP connection. To the balancer this is a stream of encrypted records.', 'Bắt tay TLS rồi ba yêu cầu HTTP/2 trên stream 1, 3 và 5, tất cả trong một kết nối TCP. Với bộ cân bằng tải, đây chỉ là một dòng bản ghi đã mã hoá.'), packet: tlsRecords('tls-up', clientEnd, vipEnd, 517) });
  t.hop('lb', app.id, { title: L('Bytes, copied', 'Byte, được chép sang'), detail: say('Whatever arrives on the front connection is copied to the back one. There is no second decision to make: every byte of this connection goes to {app}.', 'Mọi thứ tới trên kết nối phía trước được chép sang kết nối phía sau. Không có quyết định thứ hai nào: mọi byte của kết nối này đều tới {app}.', { app: app.id }), packet: tlsRecords('tls-copy', `${LB_INSIDE}.41870`, backendEnd, 517) });
  counts[pick] = REQUESTS.length;
  t.local(app.id, { title: L('Three requests, one server', 'Ba yêu cầu, một máy chủ'), detail: say('{app} terminates TLS and serves `GET {a}`, `GET {b}` and `GET {c}`. A browser keeps this connection open for minutes, and a gRPC client for hours: everything it sends lands here.', '{app} kết thúc TLS và phục vụ `GET {a}`, `GET {b}` và `GET {c}`. Trình duyệt giữ kết nối này mở hàng phút, còn một client gRPC thì hàng giờ: mọi thứ nó gửi đều rơi vào đây.', { app: app.id, a: REQUESTS[0].path, b: REQUESTS[1].path, c: REQUESTS[2].path }), state: [countPanel(counts)] });
  t.hop(app.id, 'lb', { title: L('Responses', 'Các phản hồi'), detail: L('Encrypted responses come back on the server connection.', 'Các phản hồi đã mã hoá quay về trên kết nối phía máy chủ.'), packet: tlsRecords('tls-down', backendEnd, `${LB_INSIDE}.41870`, 2690) });
  t.hop('lb', 'client', { title: L('Responses', 'Các phản hồi'), detail: L('And are copied to the browser.', 'Và được chép sang trình duyệt.'), packet: tlsRecords('tls-down-2', vipEnd, clientEnd, 2690) });
  t.local('lb', {
    title: L('One log line, when the connection closes', 'Một dòng log, khi kết nối đóng'),
    detail: L('`option tcplog` writes one line per connection, and only when it ends: `Tw/Tc/Tt` are queue, connect and total time in ms, then bytes, termination state `--` (normal close), and the connection counters. No method, no path, no status code: the balancer never knew them.', '`option tcplog` ghi một dòng cho mỗi kết nối, và chỉ khi nó kết thúc: `Tw/Tc/Tt` là thời gian chờ hàng đợi, kết nối và tổng thời gian tính bằng ms, rồi số byte, trạng thái kết thúc `--` (đóng bình thường), và các bộ đếm kết nối. Không có method, không có path, không có mã trạng thái: bộ cân bằng tải chưa bao giờ biết chúng.'),
    status: 'success',
    state: [{ id: 'tcplog', nodeId: 'lb', title: L('`journalctl -u haproxy`', '`journalctl -u haproxy`'), rows: [[`Dec 24 10:16:04 lb1 haproxy[1187]: ${CLIENT.ip}:${CLIENT.port} [24/Dec/2026:10:15:02.118] fe_tls be_tls/${app.id} 1/0/61873 5207 -- 10/10/10/${(L4_CURRENT[pick] ?? 0) + 1}/0 0/0`]] }],
  });
  return t.build({ ok: true, code: 'pinned', summary: say('All three requests reached {app}: an L4 balancer decides once per connection.', 'Cả ba yêu cầu đều tới {app}: bộ cân bằng tải L4 quyết định một lần cho mỗi kết nối.', { app: app.id }) }, { app1: counts[0] ?? 0, app2: counts[1] ?? 0, app3: counts[2] ?? 0 });
}

// --- L7: the request is the unit ---------------------------------------------------------

export function httpLogLine(app: string, path: string, bytes: number, offset: number, connected: number): string {
  const ms = String(131 + offset).padStart(3, '0');
  return `haproxy[1187]: ${CLIENT.ip}:${CLIENT.port} [24/Dec/2026:10:15:02.${ms}] fe_web~ be_app/${app} 0/0/${connected}/14/15 200 ${bytes} - - ---- 3/3/1/1/0 0/0 "GET ${path} HTTP/2.0"`;
}

export function l7Scenario(): Trace {
  const t = traceBuilder({ id: 'lb-l7', title: L('Layer 7: the request is the unit', 'Tầng 7: yêu cầu là đơn vị'), nodes: NODES, links: LINKS, lanes: LANES });
  const counts = [0, 0, 0];
  const logs: string[][] = [];

  t.phase(L('The balancer terminates TLS', 'Bộ cân bằng tải kết thúc TLS'));
  t.hop('client', 'lb', { title: L('ClientHello', 'ClientHello'), detail: L('SNI `shop.example`, ALPN offering `h2` and `http/1.1`.', 'SNI `shop.example`, ALPN đề nghị `h2` và `http/1.1`.'), packet: tlsRecords('hello', clientEnd, vipEnd, 517) });
  t.local('lb', {
    title: L('`mode http`', '`mode http`'),
    detail: L('HAProxy holds the certificate, completes the handshake, negotiates `h2` and decodes the HTTP/2 frames. Now it can see every request: method, path, headers, cookies. The cost: it spends CPU on TLS and parsing, and it must be trusted with the private key.', 'HAProxy giữ chứng chỉ, hoàn tất bắt tay, thoả thuận `h2` và giải mã các frame HTTP/2. Giờ nó thấy được từng yêu cầu: method, path, header, cookie. Cái giá: nó tốn CPU cho TLS và phân tích, và phải được giao giữ khoá riêng.'),
    state: [configPanel('l7-conf', ['frontend fe_web', `    bind ${VIP.ip}:${VIP.port} ssl crt /etc/haproxy/certs/shop.pem alpn h2,http/1.1`, '    mode http', '    option httplog', '    option forwardfor', '    default_backend be_app', '', 'backend be_app', '    mode http', '    balance roundrobin', ...APPS.map((item) => `    server ${item.id} ${item.ip}:${APP_PORT} check proto h2`)])],
  });

  t.phase(L('Each stream is balanced on its own', 'Mỗi stream được phân tải riêng'));
  REQUESTS.forEach((request, index) => {
    const app = APPS[index % APPS.length] ?? APPS[0];
    counts[index % APPS.length] = (counts[index % APPS.length] ?? 0) + 1;
    t.local('lb', { title: say('Stream {s}: `GET {path}`', 'Stream {s}: `GET {path}`', { s: request.stream, path: request.path }), detail: say('`balance roundrobin` takes the next server in turn: {app}. The client still has one connection, but this request is routed by itself.', '`balance roundrobin` lấy máy chủ kế tiếp theo lượt: {app}. Client vẫn chỉ có một kết nối, nhưng yêu cầu này được định tuyến riêng.', { app: app.id }) });
    t.hop('lb', app.id, { title: say('GET {path}', 'GET {path}', { path: request.path }), detail: say('A new HTTP/2 stream on HAProxy’s own connection to {app}. The connection to the server is reused across requests from many clients (`http-reuse safe`, the default).', 'Một stream HTTP/2 mới trên kết nối riêng của HAProxy tới {app}. Kết nối tới máy chủ được dùng lại cho yêu cầu của nhiều client (`http-reuse safe`, mặc định).', { app: app.id }), packet: h2Request(`req-${request.stream}`, request.stream, request.path, app.ip) });
    t.hop(app.id, 'lb', { title: L('200', '200'), detail: say('{app} answers in 14 ms.', '{app} trả lời trong 14 ms.', { app: app.id }), packet: h2Response(`resp-${request.stream}`, request.stream, request.bytes, app.ip) });
    logs.push([httpLogLine(app.id, request.path, request.bytes, index, index === 0 ? 1 : 0)]);
  });
  t.hop('lb', 'client', { title: L('Three responses', 'Ba phản hồi'), detail: L('Re-encrypted on the browser’s single connection, on streams 1, 3 and 5.', 'Được mã hoá lại trên kết nối duy nhất của trình duyệt, trên stream 1, 3 và 5.'), packet: tlsRecords('l7-down', vipEnd, clientEnd, 2690) });
  t.local('lb', {
    title: L('One log line per request', 'Một dòng log cho mỗi yêu cầu'),
    detail: L('`option httplog` logs every request as it completes: `TR/Tw/Tc/Tr/Ta` timers, status, bytes, termination flags `----`, and the request line. The `~` after `fe_web` means the frontend connection is TLS.', '`option httplog` ghi mỗi yêu cầu khi nó hoàn tất: các bộ đếm thời gian `TR/Tw/Tc/Tr/Ta`, mã trạng thái, số byte, cờ kết thúc `----`, và dòng yêu cầu. Dấu `~` sau `fe_web` nghĩa là kết nối phía frontend dùng TLS.'),
    status: 'success',
    state: [{ id: 'httplog', nodeId: 'lb', title: L('`journalctl -u haproxy`', '`journalctl -u haproxy`'), rows: logs }, countPanel(counts)],
  });
  return t.build({ ok: true, code: 'spread', summary: L('One client connection, three requests, three servers: an L7 balancer decides per request.', 'Một kết nối client, ba yêu cầu, ba máy chủ: bộ cân bằng tải L7 quyết định theo từng yêu cầu.') }, { app1: counts[0] ?? 0, app2: counts[1] ?? 0, app3: counts[2] ?? 0 });
}

// --- Health checks and draining ----------------------------------------------------------

export const CHECK = { inter: 2000, fall: 3, rise: 2 } as const;

export function healthScenario(): Trace {
  const t = traceBuilder({ id: 'lb-health', title: L('A failing server, then a drain', 'Một máy chủ hỏng, rồi một lần drain'), nodes: NODES, links: LINKS, lanes: LANES });
  const state = (rows: [string, string, string][]): StatePanel => ({ id: 'servers', nodeId: 'lb', title: L('`show servers state` (simplified)', '`show servers state` (rút gọn)'), columns: ['server', 'state', 'scur'], rows });
  const healthCheck = (n: number): Packet => ({ id: `chk-${n}`, summary: `IP ${LB_INSIDE}.39${String(n).padStart(3, '0')} > ${APPS[2].ip}.${APP_PORT}: HTTP GET /healthz`, tone: 'http', layers: [{ name: 'HTTP/1.1', fields: [{ name: 'Request', value: 'GET /healthz HTTP/1.1' }, { name: 'User-Agent', value: 'haproxy-check' }] }] });
  const unavailable = (n: number): Packet => ({ id: `chk-${n}-503`, summary: `IP ${APPS[2].ip}.${APP_PORT} > ${LB_INSIDE}.39${String(n).padStart(3, '0')}: HTTP/1.1 503 Service Unavailable`, tone: 'http', layers: [{ name: 'HTTP/1.1', fields: [{ name: 'Status', value: '503 Service Unavailable' }, { name: 'Body', value: '{"db":"timeout"}' }] }] });

  t.phase(L('Active checks: three failures in a row', 'Kiểm tra chủ động: ba lần lỗi liên tiếp'));
  t.local('lb', {
    title: L('The check', 'Cơ chế kiểm tra'),
    detail: say('Every {inter} ms HAProxy sends `GET /healthz` to each server, whether or not users are sending traffic. `fall {fall}` marks a server DOWN after {fall} consecutive failures; `rise {rise}` needs {rise} successes to bring it back.', 'Cứ mỗi {inter} ms HAProxy gửi `GET /healthz` tới từng máy chủ, dù người dùng có gửi lưu lượng hay không. `fall {fall}` đánh dấu máy chủ DOWN sau {fall} lần lỗi liên tiếp; `rise {rise}` cần {rise} lần thành công để đưa nó trở lại.', CHECK),
    state: [configPanel('health-conf', ['backend be_app', '    balance roundrobin', '    option httpchk', '    http-check send meth GET uri /healthz', '    http-check expect status 200', `    default-server inter ${CHECK.inter / 1000}s fall ${CHECK.fall} rise ${CHECK.rise}`, ...APPS.map((item) => `    server ${item.id} ${item.ip}:${APP_PORT} check`)]), state([['app1', 'UP', '1'], ['app2', 'UP', '0'], ['app3', 'UP', '0']])],
  });
  for (let n = 1; n <= CHECK.fall; n += 1) {
    t.hop('lb', 'app3', { title: L('`GET /healthz`', '`GET /healthz`'), detail: say('Check {n} of app3.', 'Lần kiểm tra thứ {n} của app3.', { n }), packet: healthCheck(n), wait: n === 1 ? 0 : Math.max(0, (n - 1) * CHECK.inter - t.now) });
    t.hop('app3', 'lb', { title: L('503', '503'), detail: L('app3 has lost its database connection pool and says so.', 'app3 đã mất pool kết nối tới cơ sở dữ liệu và báo đúng như vậy.'), packet: unavailable(n), status: 'error' });
    if (n < CHECK.fall) {
      t.local('lb', { title: say('Failure {n}/{fall}: still UP', 'Lỗi {n}/{fall}: vẫn UP', { n, fall: CHECK.fall }), detail: L('One failure is not enough. Until the third, roundrobin keeps sending one request in three to app3, and those users get the 503. Passive checks (`observe layer7` with `error-limit` and `on-error mark-down`) watch that real traffic and can react sooner.', 'Một lần lỗi chưa đủ. Cho tới lần thứ ba, roundrobin vẫn gửi một trên ba yêu cầu tới app3, và những người dùng đó nhận 503. Kiểm tra thụ động (`observe layer7` với `error-limit` và `on-error mark-down`) theo dõi chính lưu lượng thật đó và có thể phản ứng sớm hơn.'), status: 'error' });
    }
  }
  t.local('lb', {
    title: L('app3 is DOWN', 'app3 bị DOWN'),
    detail: say('After {fall} failures {inter} ms apart, about {s} s after the first, app3 leaves the rotation. HAProxy logs the reason exactly like this.', 'Sau {fall} lần lỗi cách nhau {inter} ms, khoảng {s} s sau lần đầu, app3 rời khỏi vòng phân tải. HAProxy ghi lý do đúng như thế này.', { fall: CHECK.fall, inter: CHECK.inter, s: ((CHECK.fall - 1) * CHECK.inter) / 1000 }),
    status: 'error',
    state: [
      { id: 'down-log', nodeId: 'lb', title: L('`journalctl -u haproxy`', '`journalctl -u haproxy`'), rows: [['Dec 24 10:20:04 lb1 haproxy[1187]: Server be_app/app3 is DOWN, reason: Layer7 wrong status, code: 503, info: "Service Unavailable", check duration: 3ms. 2 active and 0 backup servers left. 0 sessions active, 0 requeued, 0 left in queue.']] },
      state([['app1', 'UP', '1'], ['app2', 'UP', '0'], ['app3', 'DOWN', '0']]),
    ],
  });

  t.phase(L('Drain app1 before a deploy', 'Drain app1 trước khi triển khai'));
  t.local('lb', {
    title: L('`set server be_app/app1 state drain`', '`set server be_app/app1 state drain`'),
    detail: L('Sent on the admin socket: `echo "set server be_app/app1 state drain" | socat stdio /run/haproxy/admin.sock`. A draining server gets no new connections (except ones pinned to it by a persistence cookie), but what it is already doing is left alone. app1 is in the middle of a 40 MB upload.', 'Gửi qua admin socket: `echo "set server be_app/app1 state drain" | socat stdio /run/haproxy/admin.sock`. Một máy chủ đang drain không nhận kết nối mới (trừ những kết nối được cookie persistence gắn vào nó), nhưng việc nó đang làm thì được để yên. app1 đang giữa chừng một lần tải lên 40 MB.'),
    state: [state([['app1', 'DRAIN', '1'], ['app2', 'UP', '0'], ['app3', 'DOWN', '0']])],
  });
  t.hop('client', 'lb', { title: L('A new request', 'Một yêu cầu mới'), detail: L('`GET /api/cart` from another user.', '`GET /api/cart` từ một người dùng khác.'), packet: tlsRecords('new-req', '198.51.100.77.61022', vipEnd, 380) });
  t.local('lb', { title: L('Only app2 is eligible', 'Chỉ còn app2 hợp lệ'), detail: L('app1 is draining and app3 is down, so roundrobin has one candidate. Taking two of three servers out at once tripled app2’s load: check capacity before you drain.', 'app1 đang drain và app3 đang down, nên roundrobin chỉ còn một ứng viên. Đưa hai trên ba máy chủ ra cùng lúc làm tải của app2 tăng gấp ba: hãy kiểm tra năng lực trước khi drain.') });
  t.hop('lb', 'app2', { title: L('GET /api/cart', 'GET /api/cart'), detail: L('Served by app2.', 'Do app2 phục vụ.'), packet: h2Request('drain-req', 1, '/api/cart', APPS[1].ip) });
  t.hop('app1', 'lb', { title: L('201 Created', '201 Created'), detail: L('The upload that was in flight finishes normally on app1. Stopping the process now instead of waiting would have cut it off with a reset.', 'Lần tải lên đang dở dang hoàn tất bình thường trên app1. Nếu dừng tiến trình ngay thay vì chờ, nó đã bị cắt ngang bằng một reset.'), wait: 1500, duration: 20 });
  t.local('lb', {
    title: L('`scur` is 0: safe to stop', '`scur` bằng 0: dừng an toàn'),
    detail: L('Poll `show stat` until app1’s current sessions reach 0, or until a deadline you choose, then `set server be_app/app1 state maint` and deploy. Clients holding idle keep-alive connections must be told to go away: HTTP/1.1 `Connection: close` on the next response, HTTP/2 `GOAWAY`.', 'Theo dõi `show stat` cho tới khi số phiên hiện tại của app1 về 0, hoặc tới một hạn chót bạn chọn, rồi `set server be_app/app1 state maint` và triển khai. Client đang giữ kết nối keep-alive rảnh phải được bảo rời đi: HTTP/1.1 dùng `Connection: close` ở phản hồi kế tiếp, HTTP/2 dùng `GOAWAY`.'),
    status: 'success',
    state: [state([['app1', 'MAINT', '0'], ['app2', 'UP', '0'], ['app3', 'DOWN', '0']])],
  });
  return t.build({ ok: true, code: 'drained', summary: L('app3 was taken out by its health check and app1 was drained without cutting off a single request.', 'app3 bị health check đưa ra ngoài và app1 được drain mà không cắt ngang yêu cầu nào.') }, { failedChecks: CHECK.fall, detectMs: (CHECK.fall - 1) * CHECK.inter });
}
