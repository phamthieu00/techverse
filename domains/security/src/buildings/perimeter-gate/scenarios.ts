import { L, same, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type Packet, type StatePanel, type Trace, type TraceBuilder, type TraceLink, type TraceNode } from '@techverse/lab-engine';
import { appendXff, BROKEN_WAF, clientAddress, DEFAULT_THRESHOLD, inspect, queryString, take, WAF_DECISION, type Bucket, type HttpRequest, type WafVerdict } from './edge';

/**
 * One request path through four layers at the edge: a CDN that absorbs
 * floods and terminates TLS, an origin WAF (nginx with ModSecurity and the
 * OWASP CRS), a rate-limiting API gateway, and the application. Three runs:
 * a normal request, an SQL injection probe the WAF stops, and a login burst
 * the rate limiter cuts off.
 */

const HOST = 'shop.example.com';
const CDN_EDGE = '198.51.100.10';
const CDN_RANGE = '198.51.100.0/24';
const WAF_ADDR = '10.0.1.10';
const CUSTOMER = '203.0.113.25';
const ATTACKER = '192.0.2.66';
/** The login limit at the gateway: a burst of 5, refilled at 6 per minute. */
const BURST = 5;
const PER_MINUTE = 6;

const NET_CLIENT = 18;
const NET_ORIGIN = 9;
const NET_INTERNAL = 1;

function topology(client: { label: LocalizedText; caption: string }): { nodes: TraceNode[]; links: TraceLink[]; lanes: string[] } {
  return {
    nodes: [
      { id: 'client', kind: 'client', label: client.label, caption: client.caption, position: { x: 0, y: 120 } },
      { id: 'cdn', kind: 'loadbalancer', label: L('CDN edge', 'Edge của CDN'), caption: `${CDN_EDGE} · TLS · DDoS`, position: { x: 200, y: 120 } },
      { id: 'waf', kind: 'firewall', label: L('WAF', 'WAF'), caption: `nginx + ModSecurity · ${WAF_ADDR}`, position: { x: 400, y: 120 } },
      { id: 'limiter', kind: 'service', label: L('API gateway', 'API gateway'), caption: L('rate limit', 'giới hạn tần suất'), position: { x: 600, y: 120 } },
      { id: 'app', kind: 'server', label: L('Application', 'Ứng dụng'), caption: 'shop-api', position: { x: 800, y: 120 } },
    ],
    links: [
      { id: 'client-cdn', a: 'client', b: 'cdn', label: 'HTTPS' },
      { id: 'cdn-waf', a: 'cdn', b: 'waf', label: 'HTTPS (origin pull)' },
      { id: 'waf-limiter', a: 'waf', b: 'limiter', label: 'HTTP' },
      { id: 'limiter-app', a: 'limiter', b: 'app', label: 'HTTP' },
    ],
    lanes: ['client', 'cdn', 'waf', 'limiter', 'app'],
  };
}

function requestLine(request: HttpRequest): string {
  return request.method === 'GET' && Object.keys(request.args).length > 0 ? `GET ${request.path}?${queryString(request.args)}` : `${request.method} ${request.path}`;
}

function clientPacket(id: string, request: HttpRequest, spoofedXff?: string): Packet {
  return {
    id,
    summary: `${requestLine(request)} HTTP/2 · Host: ${HOST}`,
    tone: 'tls',
    layers: [
      {
        name: 'HTTP/2 (inside TLS)',
        fields: [
          { name: ':method', value: request.method },
          { name: ':path', value: requestLine(request).slice(request.method.length + 1) },
          { name: ':authority', value: HOST },
          ...(spoofedXff
            ? [{ name: 'x-forwarded-for', value: spoofedXff, note: L('Written by the client itself. Any header a client sends can say anything.', 'Do chính client tự ghi. Header nào client gửi lên cũng có thể chứa bất cứ thứ gì.') }]
            : []),
          ...(request.method === 'POST' ? [{ name: 'body', value: queryString(request.args) }] : []),
        ],
      },
    ],
  };
}

function originPacket(id: string, request: HttpRequest, peer: string, receivedXff?: string): Packet {
  return {
    id,
    summary: `${requestLine(request)} HTTP/1.1 · X-Forwarded-For: ${appendXff(receivedXff, peer)}`,
    tone: 'http',
    layers: [
      { name: 'IPv4', fields: [{ name: 'Source', value: CDN_EDGE, note: L('The TCP peer the origin sees is the CDN, not the customer.', 'Peer TCP mà origin nhìn thấy là CDN, không phải khách hàng.') }] },
      {
        name: 'HTTP/1.1',
        fields: [
          { name: 'Request', value: `${requestLine(request)} HTTP/1.1` },
          { name: 'Host', value: HOST },
          { name: 'X-Forwarded-For', value: appendXff(receivedXff, peer), note: L('The CDN appends the address it accepted the connection from.', 'CDN nối thêm địa chỉ mà nó đã nhận kết nối từ đó.') },
        ],
      },
    ],
  };
}

function realIpPanel(xff: string, resolved: string): StatePanel {
  return {
    id: 'real-ip',
    nodeId: 'waf',
    title: L('Real client address', 'Địa chỉ thật của client'),
    rows: [
      { label: '$realip_remote_addr', value: L(`${CDN_EDGE} (in set_real_ip_from ${CDN_RANGE})`, `${CDN_EDGE} (thuộc set_real_ip_from ${CDN_RANGE})`) },
      { label: 'X-Forwarded-For', value: xff },
      { label: 'real_ip_recursive', value: L('on: skip trusted hops from the right', 'on: bỏ qua các hop tin cậy, tính từ bên phải') },
      { label: '$remote_addr', value: resolved, changed: true },
    ],
  };
}

function wafPanel(verdict: WafVerdict): StatePanel {
  return {
    id: 'waf-score',
    nodeId: 'waf',
    title: L('CRS anomaly scoring', 'Chấm điểm bất thường của CRS'),
    columns: ['rule', 'target', L('matched', 'khớp'), L('score', 'điểm')],
    rows: [
      ...verdict.matches.map((match) => [String(match.rule.id), match.target, match.data, `+${match.rule.score}`]),
      ...(verdict.matches.length === 0 ? [['—', '—', L('no rule matched', 'không rule nào khớp'), '0']] : []),
      [L('total', 'tổng'), '', L(`threshold ${DEFAULT_THRESHOLD}`, `ngưỡng ${DEFAULT_THRESHOLD}`), String(verdict.score)],
    ],
  };
}

/** Client → CDN → WAF, including the real-IP step. Returns the address the WAF settled on. */
function edgeIn(t: TraceBuilder, id: string, request: HttpRequest, client: string, spoofedXff?: string): string {
  t.phase(L('At the edge', 'Tại edge'));
  t.hop('client', 'cdn', {
    duration: NET_CLIENT,
    title: same(requestLine(request)),
    detail: {
      en: `The request reaches the nearest CDN point of presence over TLS. Floods of SYNs or UDP never get further than here: the CDN has far more bandwidth than the origin and answers only completed TLS handshakes and well-formed HTTP.`,
      vi: `Yêu cầu tới điểm hiện diện (PoP) gần nhất của CDN qua TLS. Các đợt flood SYN hay UDP không bao giờ đi xa hơn đây: CDN có băng thông lớn hơn origin rất nhiều và chỉ chuyển tiếp các handshake TLS đã hoàn tất cùng HTTP hợp lệ.`,
    },
    packet: clientPacket(`${id}-in`, request, spoofedXff),
  });
  t.hop('cdn', 'waf', {
    duration: NET_ORIGIN,
    title: L('Forward to the origin', 'Chuyển tới origin'),
    detail: {
      en: `The CDN opens its own connection to the origin and adds ${client} to X-Forwarded-For. The origin's firewall accepts port 443 only from the CDN's published ranges, so nobody can go around the CDN.`,
      vi: `CDN mở kết nối riêng tới origin và thêm ${client} vào X-Forwarded-For. Tường lửa của origin chỉ nhận cổng 443 từ các dải địa chỉ CDN công bố, nên không ai đi vòng qua CDN được.`,
    },
    packet: originPacket(`${id}-origin`, request, client, spoofedXff),
  });
  const xff = appendXff(spoofedXff, client);
  const resolved = clientAddress('xff-trusted', CDN_EDGE, xff, [CDN_RANGE]);
  t.local('waf', {
    title: L('Find the real client', 'Tìm client thật'),
    detail: spoofedXff
      ? {
          en: `The header now reads "${xff}". Only the CDN is trusted, so nginx takes the rightmost address the CDN wrote, ${resolved}, and ignores the ${spoofedXff} the client made up.`,
          vi: `Header lúc này là "${xff}". Chỉ CDN được tin cậy, nên nginx lấy địa chỉ ngoài cùng bên phải do CDN ghi, ${resolved}, và bỏ qua ${spoofedXff} mà client tự bịa ra.`,
        }
      : {
          en: `The TCP peer is a CDN address, which is in set_real_ip_from, so nginx believes the last entry of X-Forwarded-For: the client is ${resolved}.`,
          vi: `Peer TCP là một địa chỉ CDN, nằm trong set_real_ip_from, nên nginx tin entry cuối của X-Forwarded-For: client là ${resolved}.`,
        },
    state: [realIpPanel(xff, resolved)],
  });
  return resolved;
}

function wafStep(t: TraceBuilder, request: HttpRequest): WafVerdict {
  const verdict = inspect(BROKEN_WAF, request);
  t.phase(L('Web application firewall', 'Tường lửa ứng dụng web'));
  t.local('waf', {
    status: verdict.blocked ? 'error' : 'success',
    title: verdict.blocked
      ? L(`Anomaly score ${verdict.score} ≥ ${DEFAULT_THRESHOLD}`, `Điểm bất thường ${verdict.score} ≥ ${DEFAULT_THRESHOLD}`)
      : L(`Anomaly score ${verdict.score}`, `Điểm bất thường ${verdict.score}`),
    detail: verdict.blocked ? WAF_DECISION.block : WAF_DECISION.pass,
    state: [wafPanel(verdict)],
  });
  return verdict;
}

function respond(t: TraceBuilder, from: 'waf' | 'limiter' | 'app', status: string, detail: LocalizedText, headers: { name: string; value: string }[] = []): void {
  const path: ('client' | 'cdn' | 'waf' | 'limiter' | 'app')[] = ['client', 'cdn', 'waf', 'limiter', 'app'];
  const start = path.indexOf(from);
  t.phase(L('Response', 'Phản hồi'));
  for (let index = start; index > 0; index -= 1) {
    const a = path[index] ?? 'app';
    const b = path[index - 1] ?? 'client';
    t.hop(a, b, {
      duration: b === 'client' ? NET_CLIENT : b === 'cdn' ? NET_ORIGIN : NET_INTERNAL,
      title: same(status),
      detail: index === start ? detail : L('Passed back unchanged.', 'Được chuyển ngược lại nguyên vẹn.'),
      ...(index === start ? { packet: { id: `response-${from}-${status.slice(0, 3)}`, summary: `HTTP/1.1 ${status}`, tone: 'http' as const, layers: [{ name: 'HTTP', fields: [{ name: 'Status', value: status }, ...headers] }] } } : {}),
    });
  }
}

const ORDER_READ: HttpRequest = { method: 'GET', path: '/api/orders/1042', args: {} };
const SQLI_LOGIN: HttpRequest = { method: 'POST', path: '/api/login', args: { username: "admin' OR '1'='1' --", password: 'x' } };

export function cleanRequest(): Trace {
  const t = traceBuilder({ id: 'security-edge-clean', title: L('A normal request', 'Một yêu cầu bình thường'), ...topology({ label: L('Customer', 'Khách hàng'), caption: CUSTOMER }) });
  const client = edgeIn(t, 'clean', ORDER_READ, CUSTOMER);
  const verdict = wafStep(t, ORDER_READ);
  t.hop('waf', 'limiter', {
    duration: NET_INTERNAL,
    title: L('Pass on, with X-Real-IP', 'Chuyển tiếp, kèm X-Real-IP'),
    detail: {
      en: `nginx overwrites X-Real-IP with ${client}. The gateway trusts that header only on connections from ${WAF_ADDR}.`,
      vi: `nginx ghi đè X-Real-IP bằng ${client}. Gateway chỉ tin header này trên các kết nối đến từ ${WAF_ADDR}.`,
    },
  });
  const buckets = new Map<string, Bucket>();
  const result = take(buckets, client, 0, 60, 600);
  t.phase(L('Rate limit', 'Giới hạn tần suất'));
  t.local('limiter', {
    status: 'success',
    title: L('A token is available', 'Còn token'),
    detail: L('Reads have a generous limit: 600 per minute per client, with a burst of 60. This client has used one.', 'Thao tác đọc có giới hạn rộng rãi: 600 mỗi phút cho mỗi client, burst 60. Client này mới dùng một.'),
    state: [{ id: 'bucket', nodeId: 'limiter', title: L('Token bucket', 'Token bucket'), rows: [{ label: L('key', 'khoá'), value: client }, { label: L('limit', 'giới hạn'), value: L('600/min, burst 60', '600/phút, burst 60') }, { label: L('tokens left', 'token còn lại'), value: String(result.remaining), changed: true }] }],
  });
  t.phase(L('Application', 'Ứng dụng'));
  t.hop('limiter', 'app', { duration: NET_INTERNAL, title: same('GET /api/orders/1042'), detail: L('Only now does the application see the request, and it still checks the session and who owns order 1042.', 'Đến lúc này ứng dụng mới thấy yêu cầu, và nó vẫn kiểm tra session cùng việc ai sở hữu đơn 1042.') });
  t.local('app', { status: 'success', title: L('Authorize and read', 'Phân quyền và đọc'), detail: L('None of the layers in front decided who may read this order. That is the application\'s job, and it does it on every request.', 'Không lớp nào phía trước quyết định ai được đọc đơn hàng này. Đó là việc của ứng dụng, và nó làm việc đó ở mọi yêu cầu.') });
  respond(t, 'app', '200 OK', L('Order 1042, as JSON.', 'Đơn hàng 1042, dạng JSON.'), [{ name: 'X-RateLimit-Remaining', value: String(result.remaining) }]);
  return t.build({ ok: !verdict.blocked && result.allowed, code: 'served', summary: L('Every layer let it through, and the application still made its own access decision.', 'Mọi lớp đều cho đi qua, và ứng dụng vẫn tự đưa ra quyết định truy cập của nó.') }, { status: 200, score: verdict.score });
}

export function sqlInjection(): Trace {
  const t = traceBuilder({ id: 'security-edge-sqli', title: L('An SQL injection probe', 'Một lần dò SQL injection'), ...topology({ label: L('Scanner', 'Máy quét'), caption: ATTACKER }) });
  edgeIn(t, 'sqli', SQLI_LOGIN, ATTACKER);
  const verdict = wafStep(t, SQLI_LOGIN);
  respond(
    t,
    'waf',
    '403 Forbidden',
    L(
      'The WAF answers by itself. The gateway and the application never see the request. The login code must still use parameterised queries: a WAF catches known shapes of attack, not every possible one.',
      'WAF tự trả lời. Gateway và ứng dụng không bao giờ thấy yêu cầu này. Mã đăng nhập vẫn phải dùng truy vấn tham số hoá: WAF bắt được những dạng tấn công đã biết, chứ không phải mọi dạng có thể có.',
    ),
  );
  return t.build({ ok: verdict.blocked, code: 'waf-blocked', summary: { en: `Rule 942100 scored ${verdict.score}, which reaches the threshold of ${DEFAULT_THRESHOLD}: 403 at the WAF.`, vi: `Rule 942100 cho ${verdict.score} điểm, chạm ngưỡng ${DEFAULT_THRESHOLD}: 403 ngay tại WAF.` } }, { status: 403, score: verdict.score });
}

/** Seven login attempts 200 ms apart, each with a forged X-Forwarded-For. */
export function loginBurst(): Trace {
  const t = traceBuilder({ id: 'security-edge-burst', title: L('A burst of logins', 'Một loạt đăng nhập dồn dập'), ...topology({ label: L('Credential-stuffing bot', 'Bot dò mật khẩu'), caption: ATTACKER }) });
  const buckets = new Map<string, Bucket>();
  let allowed = 0;
  let limited = 0;
  let retryAfter = 0;
  for (let index = 0; index < 7; index += 1) {
    const at = index * 200;
    const spoofed = `10.0.${index}.${7 + index}`;
    const request: HttpRequest = { method: 'POST', path: '/api/login', args: { username: `user${1000 + index}@mail.example`, password: '••••••••' } };
    const xff = appendXff(spoofed, ATTACKER);
    const key = clientAddress('xff-trusted', CDN_EDGE, xff, [CDN_RANGE]);
    const result = take(buckets, key, at, BURST, PER_MINUTE);
    if (result.allowed) allowed += 1;
    else {
      limited += 1;
      retryAfter = result.retryAfter;
    }
    t.phase({ en: `Attempt ${index + 1}`, vi: `Lần thử ${index + 1}` });
    t.hop('client', 'cdn', {
      duration: NET_CLIENT,
      wait: index === 0 ? 0 : 200 - NET_CLIENT - NET_ORIGIN - NET_INTERNAL - 1,
      title: same(`POST /api/login · ${request.args.username}`),
      detail: {
        en: `A leaked e-mail and password pair, tried against our login. The bot sets X-Forwarded-For: ${spoofed} on every attempt, hoping each one is counted as a different client.`,
        vi: `Một cặp e-mail và mật khẩu bị lộ, được thử với trang đăng nhập của ta. Bot đặt X-Forwarded-For: ${spoofed} ở mỗi lần thử, mong mỗi lần được tính là một client khác.`,
      },
      packet: clientPacket(`burst-${index}`, request, spoofed),
    });
    t.hop('cdn', 'waf', { duration: NET_ORIGIN, title: same(`X-Forwarded-For: ${xff}`), detail: L('The CDN appends the real peer address after the forged one.', 'CDN nối địa chỉ peer thật vào sau địa chỉ giả.') });
    t.hop('waf', 'limiter', {
      duration: NET_INTERNAL,
      title: same(`X-Real-IP: ${key}`),
      detail: L('No rule matches a plain login, so the WAF passes it on, with the address it resolved from the right.', 'Không rule nào khớp một lần đăng nhập bình thường, nên WAF chuyển tiếp, kèm địa chỉ nó đã xác định từ bên phải.'),
    });
    t.local('limiter', {
      status: result.allowed ? 'success' : 'error',
      title: result.allowed ? L(`allow · ${result.remaining} left`, `cho qua · còn ${result.remaining}`) : same('429 Too Many Requests'),
      detail: result.allowed
        ? { en: `One token taken from the bucket for ${key}.`, vi: `Lấy một token từ bucket của ${key}.` }
        : {
            en: `The bucket for ${key} is empty. At ${PER_MINUTE} per minute the next token arrives in ${result.retryAfter} s, and the forged addresses never made a second bucket.`,
            vi: `Bucket của ${key} đã cạn. Với ${PER_MINUTE} mỗi phút, token kế tiếp sẽ có sau ${result.retryAfter} giây, và các địa chỉ giả chưa bao giờ tạo ra được bucket thứ hai.`,
          },
      state: [
        {
          id: 'bucket',
          nodeId: 'limiter',
          title: L('Login bucket', 'Bucket đăng nhập'),
          rows: [
            { label: L('key', 'khoá'), value: key },
            { label: L('limit', 'giới hạn'), value: L(`${PER_MINUTE}/min, burst ${BURST}`, `${PER_MINUTE}/phút, burst ${BURST}`) },
            { label: L('tokens left', 'token còn lại'), value: String(result.remaining), changed: true },
            { label: L('allowed / limited', 'cho qua / bị giới hạn'), value: `${allowed} / ${limited}` },
          ],
        },
      ],
    });
    if (result.allowed) t.hop('limiter', 'app', { duration: NET_INTERNAL, title: L('Check the password', 'Kiểm tra mật khẩu'), detail: L('The application compares the password hash. Most attempts fail, but each one costs a bcrypt computation.', 'Ứng dụng so sánh hash mật khẩu. Hầu hết các lần thử thất bại, nhưng mỗi lần tốn một phép tính bcrypt.') });
  }
  respond(
    t,
    'limiter',
    '429 Too Many Requests',
    { en: `The gateway answers 429 with Retry-After: ${retryAfter}. A legitimate client backs off; the bot gets five guesses a burst and six a minute after that.`, vi: `Gateway trả 429 kèm Retry-After: ${retryAfter}. Client hợp lệ sẽ lùi lại; bot chỉ có năm lần đoán trong một đợt và sáu lần mỗi phút sau đó.` },
    [{ name: 'Retry-After', value: String(retryAfter) }],
  );
  return t.build(
    { ok: allowed === BURST && limited === 2, code: 'rate-limited', summary: { en: `${allowed} attempts allowed, ${limited} refused with 429: all seven counted against ${ATTACKER}.`, vi: `${allowed} lần thử được cho qua, ${limited} lần bị từ chối với 429: cả bảy đều bị tính cho ${ATTACKER}.` } },
    { allowed, limited, retryAfter },
  );
}
